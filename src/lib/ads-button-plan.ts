// Dados validados para preencher os formulários do Google Ads no perfil da ordem.
import "server-only";
import { videoCampaign } from "./ads-copy";
import { crc32 } from "node:zlib";
import type { AdsOrder } from "./ads-types";
import { ApiError } from "./errors";

const invalid = () => new ApiError(400, "Confira a ordem, a conta e as etapas anteriores antes de abrir a campanha.");
const invalidLogo = () => new ApiError(400, "Confira o logo PNG quadrado da página no Easefy.");
const text = (s: string, max: number) =>
  typeof s === "string" && s.trim() && s.length <= max && !/[<>\p{Cc}\p{Zp}\p{Zl}]/u.test(s);

// Apenas o PNG local do Easefy. Conferir estrutura, dimensões e integridade sem abrir URLs.
export function pngData(logo?: string) {
  const prefix = "data:image/png;base64,";
  if (typeof logo !== "string" || !logo.startsWith(prefix) || logo.length > 7_000_000) throw invalidLogo();
  const data = logo.slice(prefix.length);
  const bytes = Buffer.from(data, "base64");
  if (
    bytes.length < 57 ||
    bytes.length > 5_000_000 ||
    bytes.toString("base64") !== data ||
    bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
    bytes.readUInt32BE(8) !== 13 ||
    bytes.toString("latin1", 12, 16) !== "IHDR"
  )
    throw invalidLogo();
  const size = bytes.readUInt32BE(16);
  if (size < 128 || size > 4096 || bytes.readUInt32BE(20) !== size) throw invalidLogo();
  let pixels = false;
  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length || crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) throw invalidLogo();
    const tag = bytes.toString("latin1", offset + 4, offset + 8);
    if (tag === "acTL" || (tag === "IHDR" && offset !== 8)) throw invalidLogo();
    if (tag === "IDAT" && length) pixels = true;
    if (tag === "IEND") {
      if (!pixels || length !== 0 || end + 4 !== bytes.length) throw invalidLogo();
      return data;
    }
    offset = end + 4;
  }
  throw invalidLogo();
}

function campaignData(order: AdsOrder, logo?: string, mode: "campaign" | "both" | "activate" = "campaign") {
  const both = mode === "both";
  const { customerId, product, business, country, title, description, videoId, domain, page } = order;
  if (
    (mode === "campaign" && (!order.complete.includes("goals") || (!order.complete.includes("billing") && !(order.activationFlow && order.pageViewInstalled)))) ||
    !text(product, 80) ||
    !text(business, 25) ||
    !text(title, 40) ||
    !text(description, 90) ||
    typeof country !== "string" ||
    !/^[A-Z]{2}$/.test(country) ||
    typeof videoId !== "string" ||
    !/^[\w-]{11}$/.test(videoId) ||
    typeof domain !== "string" ||
    domain.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}[a-z]{2,63}$/.test(domain) ||
    /\.(?:local|internal|localhost)$/.test(domain) ||
    page?.link !== "https://" + domain + "/store"
  )
    throw invalid();
  const goalId = (value?: string) => {
    const prefix = "customers/" + customerId + "/conversionActions/";
    const id = typeof value === "string" && value.startsWith(prefix) ? value.slice(prefix.length) : value;
    if (typeof id !== "string" || !/^[1-9]\d{0,18}$/.test(id)) throw invalid();
    return id;
  };
  const purchase = both ? undefined : goalId(order.purchase),
    pageView = both ? undefined : goalId(order.pageView);
  if (!both && purchase === pageView) throw invalid();
  if (!logo) throw invalidLogo();
  const image = pngData(logo);
  return {
    ...videoCampaign({
      orderId: order.id, modelId: order.modelId, product, country, title, description,
      videoId, url: page.link, logoUrl: logo,
    }),
    url: page.link,
    videoId,
    purchase,
    pageView,
    logo: image,
  };
}

function validateOrder(order: AdsOrder) {
  if (
    !order ||
    typeof order.id !== "string" ||
    !/^ads-[\w-]{1,120}$/.test(order.id) ||
    typeof order.customerId !== "string" ||
    !/^\d{10}$/.test(order.customerId) ||
    !Array.isArray(order.complete) ||
    !order.complete.includes("video")
  )
    throw invalid();
}

function validateAutomaticOrder(order: AdsOrder) {
  validateOrder(order);
  if (typeof order.profileNo !== "string" || !/^[1-9]\d{0,9}$/.test(order.profileNo)) throw invalid();
}

// Somente o servidor monta os dados após validar o ticket e o vínculo da ordem.
// No lote conjunto, as metas ainda não existem. Os IDs vêm da releitura da conta.
export function automaticCampaignPlan(order: AdsOrder, logo: string) {
  validateAutomaticOrder(order);
  const mode = approvedCampaign(order) ? "activate" : order.complete.includes("goals") ? "campaign" : "both";
  return campaignData(order, logo, mode);
}

function automaticActivation(order: AdsOrder) {
  return order.autoActivate === true && order.automatic === true && order.commercial === true;
}

// Vincular a execução à campanha aprovada no cartão sem levar dados da aprovação ao editor.
function approvedCampaign(order: AdsOrder): string {
  const { campaign, activationApproval: approval, complete } = order;
  if (!campaign && !complete.includes("campaign") && !approval) return "";
  if (
    !campaign || typeof campaign.id !== "string" || !/^[1-9]\d{0,18}$/.test(campaign.id) ||
    campaign.status !== "PAUSED" || order.activationFlow !== true || order.commercial !== true ||
    !complete.includes("goals") || !complete.includes("campaign") || complete.includes("activate")
  )
    throw invalid();

  // Se o Easefy só confirmou o PageView em uma tentativa posterior, o primeiro envio já terminou.
  if (automaticActivation(order) && order.pageViewInstalled === true && approval === undefined) return campaign.id;
  if (
    !complete.includes("billing") || !approval || approval.campaignId !== campaign.id ||
    approval.dailyBudget !== 30 || typeof approval.confirmedAt !== "string" || !Number.isFinite(Date.parse(approval.confirmedAt))
  )
    throw invalid();
  return campaign.id;
}
