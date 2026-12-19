import { randomUUID, randomInt } from "node:crypto";
import { ApiError } from "./errors";
import { domainToUnicode } from "node:url";
import { shortText } from "./organizer-input";
import { validDomain, type EaseModel } from "./ads-page";
import { type AdsOrder, type AdsStep, adsSteps } from "./ads-types";
import { remember } from "./mind-undo";
import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;
export type Input = Record<string, unknown>;
export const privateMap = (userId: string) => ({
  userId,
  type: "mindmap",
  members: { none: {} },
  invites: { none: { status: "pending" } },
});
export function field(v: unknown, label: string, length: number) {
  const s = shortText(v, label, length);
  if (/[<>\p{Cc}]/u.test(s) || /(?:\d[ -]?){13,19}/.test(s))
    throw new ApiError(400, "Revise " + label + ". Não inclua dados de cartão.");
  return s;
}
export function channel(value: unknown) {
  if (!value) return "";
  const id = field(value, "canal", 120)
    .replace(/^https:\/\/(?:www\.)?youtube\.com\/channel\//, "")
    .replace(/\/$/, "");
  if (!/^UC[\w-]{22}$/.test(id))
    throw new ApiError(400, "Use o ID do canal que começa com UC ou o link /channel/ do YouTube.");
  return id;
}
export function video(value: unknown) {
  const id = shortText(value, "vídeo", 256);
  if (/^[\w-]{11}$/.test(id)) return id;
  if (URL.canParse(id)) {
    const u = new URL(id);
    const v =
      u.hostname === "youtu.be"
        ? u.pathname.slice(1)
        : ["www.youtube.com", "youtube.com"].includes(u.hostname)
          ? u.pathname === "/watch"
            ? u.searchParams.get("v")
            : u.pathname.startsWith("/shorts/")
              ? u.pathname.slice(8)
              : ""
          : "";
    if (u.protocol === "https:" && !u.username && !u.password && !u.port && v && /^[\w-]{11}$/.test(v)) return v;
  }
  throw new ApiError(400, "Confira o link do vídeo no YouTube.");
}
const languages: Record<string, [string, string]> = {
  BR: ["Conheça", "Veja os detalhes de"],
  PT: ["Conheça", "Veja os detalhes de"],
  DE: ["Entdecke", "Entdecke die Details von"],
  FR: ["Découvrez", "Découvrez les détails de"],
  ES: ["Descubre", "Descubre los detalles de"],
  IT: ["Scopri", "Scopri i dettagli di"],
};
export function chooseModel(models: EaseModel[], selected: unknown, queued: Set<string>) {
  if (selected !== undefined && selected !== "") {
    const found = models.find((m) => m.id === selected);
    if (!found) throw new ApiError(400, "Escolha um modelo disponível no Easefy.");
    return found;
  }
  if (!models.length) throw new ApiError(409, "Não há modelos disponíveis no Easefy.");
  const unused = models.filter((m) => m.uses === 0);
  const pool = unused.length ? unused : models;
  const free = pool.filter((m) => !queued.has(m.id));
  const candidates = free.length ? free : pool;
  return candidates[randomInt(candidates.length)];
}
export function makePlan(body: Input, id = "ads-" + randomUUID(), model?: EaseModel): AdsOrder {
  const profileNo = body.profileNo === undefined ? undefined : shortText(body.profileNo, "perfil do AdsPower", 10);
  if (profileNo && !/^[1-9]\d{0,9}$/.test(profileNo))
    throw new ApiError(400, "Informe o número do perfil do AdsPower.");
  const customerId = profileNo ? "" : shortText(body.customerId, "ID da conta", 14).replace(/[- ]/g, "");
  const product = field(model?.name.slice(0, 80) ?? body.product, "página", 80);
  const country = field(body.country, "país", 2).toUpperCase();
  const domain = field(body.domain, "subdomínio", 253).toLowerCase();
  if ((!profileNo || customerId) && !/^\d{10}$/.test(customerId))
    throw new ApiError(400, "O ID da conta Google Ads tem 10 dígitos.");
  if (!/^[A-Z]{2}$/.test(country) || !new Intl.DisplayNames(["pt"], { type: "region", fallback: "none" }).of(country))
    throw new ApiError(400, "Informe um país válido com duas letras.");
  if (!validDomain(domain)) throw new ApiError(400, "Informe um subdomínio completo, como guia.minhaloja.com.br.");
  const pageName = domainToUnicode(domain.split(".")[1]).replace(/(^|-)(\p{L})/gu, (part) => part.toUpperCase());
  const business = field(model ? pageName.slice(0, 25) : body.business, "nome da página", 25);
  const [intro, details] = languages[country] ?? ["Discover", "Explore the details of"];
  const cut = (value: string, n: number) =>
    value.length <= n
      ? value
      : value
          .slice(0, n - 1)
          .replace(/\s+\S*$/, "")
          .trimEnd() + "…";
  return {
    id,
    profileNo,
    customerId,
    product,
    business,
    country,
    domain,
    channelId: profileNo ? "" : channel(body.channelId),
    modelName: model?.name,
    modelId: model?.id ?? (body.modelId ? field(body.modelId, "modelo", 128) : ""),
    branchId: body.branchId ? field(body.branchId, "ramo", 150) : "",
    rootId: "",
    title: cut(model?.title ?? intro + " " + product, 40),
    description: cut(model?.intro ?? details + " " + product + " · " + business, 90),
    videoTitle: cut((model?.title ?? product) + " | " + business, 100),
    complete: ["brief"],
  };
}

// Não modifica ramos existentes nem restaura nós removidos pelo dono do mapa.
export async function recordStep(tx: Tx, userId: string, order: AdsOrder, step: AdsStep) {
  if (!order.branchId) return;
  const where = { id: order.branchId, locked: false, drawing: "", board: privateMap(userId) };
  const branch = await tx.mindNode.findFirst({ where });
  const missing = () => {
    if (step === "brief") throw new ApiError(409, "Escolha um ramo disponível em um mapa privado.");
    order.mapIssue = true;
  };
  if (!branch) return missing();
  const lock = await tx.board.updateMany({
    where: { id: branch.boardId, ...privateMap(userId) },
    data: { position: { increment: 0 } },
  });
  if (!lock.count || !(await tx.mindNode.findFirst({ where }))) return missing();
  const boardId = branch.boardId;
  const positions = await tx.mindNode.findMany({
    where: { boardId },
    select: { x: true, y: true, textHeight: true, imageHeight: true },
  });
  function place(x: number, y: number) {
    const others = positions.filter((node) => Math.abs(node.x - x) < 385);
    for (const row of others.sort((a, b) => a.y - b.y)) {
      const gap = Math.max(100, (row.textHeight ?? row.imageHeight) / 2 + 60);
      if (Math.abs(row.y - y) < gap) y = Math.ceil(row.y + gap);
    }
    return { x, y };
  }
  const root =
    step === "brief"
      ? await tx.mindNode.create({
          data: {
            boardId,
            parentId: branch.id,
            title: order.product + " · " + order.country + "\nAgente Google Ads",
            color: "blue",
            ...place(branch.x + 420, branch.y),
          },
        })
      : await tx.mindNode.findFirst({ where: { id: order.rootId, boardId, parentId: branch.id, locked: false } });
  if (!root) return missing();
  order.rootId = root.id;
  const node = await tx.mindNode.create({
    data: {
      boardId,
      parentId: root.id,
      title:
        "✓ " +
        adsSteps[step] +
        "\n" +
        (step === "billing" || step === "channel" || (step === "video" && order.videoSource === "manual")
          ? "Confirmado por você"
          : "Agente Google Ads"),
      color: "green",
      ...place(root.x + 420, root.y + Math.max(0, order.complete.length - 1) * 120),
      link:
        step === "publish"
          ? order.page?.link
          : step === "video"
            ? "https://youtu.be/" + order.videoId
            : step === "campaign"
              ? order.campaign?.url
              : "",
    },
  });
  await remember(tx, boardId, userId, { kind: "create", nodes: step === "brief" ? [root, node] : [node] });
}
