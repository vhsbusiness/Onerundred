// Gera texto para o editor oficial do Google Ads. A autorização ocorre na conta do anunciante.
// https://developers.google.com/google-ads/scripts/docs/concepts/mutate
import "server-only";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import type { AdsOrder } from "./ads-types";
import { ApiError } from "./errors";

const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 20);
const invalid = () => new ApiError(400, "Confira a ordem, a conta e as etapas anteriores antes de gerar o script.");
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

function campaignData(order: AdsOrder, logo?: string) {
  const { customerId, product, business, country, title, description, videoId, domain, page } = order;
  if (
    !order.complete.includes("goals") ||
    !order.complete.includes("billing") ||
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
  const purchase = goalId(order.purchase),
    pageView = goalId(order.pageView);
  if (purchase === pageView) throw invalid();
  const marker = "Onerundred-" + digest(order.id) + "-";
  // Mesmo nome da integração REST, inclusive ao retomar por outro método.
  const signature = digest(
    JSON.stringify([country, product, title, description, business, videoId, page.link, logo, 30_000_000]),
  );
  const name = marker + signature + " " + country + " " + Array.from(product).slice(0, 40).join("").trim();
  return {
    marker,
    name,
    title,
    description,
    business,
    country,
    url: page.link,
    videoId,
    purchase,
    pageView,
    logo: pngData(logo),
  };
}

// Trechos fixos. Nunca interpolar texto do cartão em uma expressão JavaScript ou consulta GAQL.
const common = String.raw`
  const preview = AdsApp.getExecutionInfo().isPreview();
  const account = AdsApp.currentAccount();
  if (account.getCustomerId().replace(/-/g, "") !== plan.customerId || account.getCurrencyCode() !== "BRL")
    throw Error("Abra a conta de anunciante em BRL indicada na ordem.");
  const base = "customers/" + plan.customerId;

  function rows(query) {
    const it = AdsApp.search(query, {apiVersion: "v26"});
    const result = [];
    while (it.hasNext()) {
      if (result.length >= 100) throw Error("Muitas ações para conferir automaticamente.");
      result.push(it.next());
    }
    return result;
  }

  function commit(operations) {
    const results = AdsApp.mutateAll(operations, {apiVersion: "v26", partialFailure: false});
    if (results.length !== operations.length || results.some(r => !r.isSuccessful()))
      throw Error("O Google não confirmou o lote. Confira a conta antes de tentar novamente.");
    return results;
  }

  const customers = rows("SELECT customer.id, customer.status, customer.currency_code, customer.manager, " +
    "customer.conversion_tracking_setting.google_ads_conversion_customer FROM customer LIMIT 1");
  const c = customers.length === 1 && customers[0].customer;
  if (!c || String(c.id) !== plan.customerId || c.manager !== false || c.status !== "ENABLED" ||
      c.currencyCode !== "BRL" || !c.conversionTrackingSetting || c.conversionTrackingSetting.googleAdsConversionCustomer !== base)
    throw Error("Confira a conta habilitada em BRL e as conversões locais. Não use uma conta gerente.");

  function readGoals() {
    const result = {};
    const actions = rows("SELECT conversion_action.resource_name, conversion_action.owner_customer, conversion_action.type, " +
      "conversion_action.origin, conversion_action.category, conversion_action.primary_for_goal, conversion_action.status " +
      "FROM conversion_action WHERE conversion_action.category IN ('PURCHASE','PAGE_VIEW') AND conversion_action.status = 'ENABLED' LIMIT 101");
    for (const row of actions) {
      const a = row.conversionAction;
      if (!a || !a.origin || a.status !== "ENABLED") throw Error("Confira as conversões.");
      if (a.origin !== "WEBSITE") continue;
      const match = /^customers\/(\d{10})\/conversionActions\/([1-9]\d{0,18})$/.exec(a.resourceName);
      const key = a.category === "PURCHASE" ? "purchase" : a.category === "PAGE_VIEW" ? "pageView" : "";
      if (!key || result[key] || !match || match[1] !== plan.customerId || a.ownerCustomer !== base ||
          a.type !== "WEBPAGE" || a.primaryForGoal !== (key === "purchase"))
        throw Error("Revise as ações de site sem duplicá-las. Compra deve ser primária e Visualização de página, secundária.");
      result[key] = match[2];
    }
    return result;
  }
  const goals = readGoals();
`;

const goalsScript = String.raw`
  const actions = [];
  if (!goals.purchase) actions.push({name:"Onerundred - Compra", category:"PURCHASE", primaryForGoal:true, countingType:"MANY_PER_CLICK"});
  if (!goals.pageView) actions.push({name:"Onerundred - Visualização de página", category:"PAGE_VIEW", primaryForGoal:false, countingType:"ONE_PER_CLICK"});
  if (actions.length) {
    if (rows("SELECT campaign.id FROM campaign WHERE campaign.status = 'ENABLED' LIMIT 1").length)
      throw Error("Conta com campanha ativa. Confira as metas manualmente para não afetar os lances.");
    if (preview) return;
    commit(actions.map(action => ({conversionActionOperation:{create:{...action, type:"WEBPAGE", status:"ENABLED"}}})));
  }
  const saved = actions.length ? readGoals() : goals;
  if (!saved.purchase || !saved.pageView) throw Error("Confira as ações no Google Ads antes de repetir.");
  receipt({orderId:plan.orderId, customerId:plan.customerId, action:"goals", purchase:saved.purchase, pageView:saved.pageView});
`;

const campaignScript = String.raw`
  if (goals.purchase !== plan.purchase || goals.pageView !== plan.pageView)
    throw Error("As ações de conversão mudaram. Revise a ordem.");
  if (!/^Onerundred-[0-9a-f]{20}-$/.test(plan.marker) || !/^[A-Z]{2}$/.test(plan.country))
    throw Error("Confira o identificador e o país.");
  const budgetMicros = "30000000";
  function findCampaign() {
    const matches = rows("SELECT campaign.resource_name, campaign.status, campaign.name, campaign.advertising_channel_type, " +
      "campaign_budget.amount_micros FROM campaign WHERE campaign.name LIKE '" + plan.marker +
      "%' AND campaign.status IN ('PAUSED','ENABLED','REMOVED') LIMIT 2");
    if (!matches.length) return "";
    const ad = matches[0].campaign;
    const match = /^customers\/(\d{10})\/campaigns\/([1-9]\d{0,18})$/.exec(ad.resourceName);
    if (matches.length !== 1 || !match || match[1] !== plan.customerId || ad.name !== plan.name || ad.status !== "PAUSED" ||
        ad.advertisingChannelType !== "DEMAND_GEN" || String(matches[0].campaignBudget.amountMicros) !== budgetMicros)
      throw Error("Já há uma campanha diferente para esta ordem. Confira o Google Ads.");
    return match[2];
  }

  let campaignId = findCampaign();
  if (!campaignId) {
    const currencies = rows("SELECT currency_constant.code, currency_constant.demand_gen_info.minimum_budget_per_day_micros " +
      "FROM currency_constant WHERE currency_constant.code = 'BRL'");
    const brl = currencies.length === 1 && currencies[0].currencyConstant;
    const minimum = brl && brl.demandGenInfo && Number(brl.demandGenInfo.minimumBudgetPerDayMicros);
    if (!brl || brl.code !== "BRL" || !Number.isSafeInteger(minimum) || minimum <= 0 || minimum > Number(budgetMicros))
      throw Error("O Google não confirmou o orçamento médio diário de R$ 30.");
    const regions = rows("SELECT geo_target_constant.resource_name, geo_target_constant.country_code, geo_target_constant.status, " +
      "geo_target_constant.target_type FROM geo_target_constant WHERE geo_target_constant.country_code = '" + plan.country +
      "' AND geo_target_constant.target_type = 'Country' AND geo_target_constant.status = 'ENABLED' LIMIT 2");
    const geo = regions.length === 1 && regions[0].geoTargetConstant;
    if (!geo || geo.countryCode !== plan.country || geo.status !== "ENABLED" || geo.targetType !== "Country" ||
        !/^geoTargetConstants\/[1-9]\d{0,18}$/.test(geo.resourceName)) throw Error("Confira o país da campanha.");
    if (preview) return;
    const budget = base + "/campaignBudgets/-1";
    const campaign = base + "/campaigns/-2";
    const group = base + "/adGroups/-3";
    const video = base + "/assets/-4";
    const logo = base + "/assets/-5";
    const results = commit([
      {campaignBudgetOperation:{create:{
        resourceName:budget, amountMicros:budgetMicros, deliveryMethod:"STANDARD", explicitlyShared:false
      }}},
      {campaignOperation:{create:{
        resourceName:campaign, name:plan.name, status:"PAUSED", advertisingChannelType:"DEMAND_GEN",
        campaignBudget:budget, maximizeConversions:{}, demandGenCampaignSettings:{upgradedTargeting:true},
        containsEuPoliticalAdvertising:"DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING"
      }}},
      {adGroupOperation:{create:{
        resourceName:group, name:plan.name, campaign:campaign, status:"PAUSED",
        demandGenAdGroupSettings:{channelControls:{selectedChannels:{
          youtubeInFeed:true, youtubeInStream:true, youtubeShorts:true, gmail:false, display:false, discover:false, maps:false
        }}}
      }}},
      {adGroupCriterionOperation:{create:{adGroup:group, location:{geoTargetConstant:geo.resourceName}}}},
      {assetOperation:{create:{resourceName:video, youtubeVideoAsset:{youtubeVideoId:plan.videoId}}}},
      {assetOperation:{create:{resourceName:logo, name:plan.marker+"logo", imageAsset:{data:plan.logo}}}},
      {adGroupAdOperation:{create:{
        adGroup:group, status:"PAUSED", ad:{name:plan.marker+"video", finalUrls:[plan.url],
          demandGenVideoResponsiveAd:{
            businessName:{text:plan.business}, headlines:[{text:plan.title}], longHeadlines:[{text:plan.title}],
            descriptions:[{text:plan.description}], videos:[{asset:video}], logoImages:[{asset:logo}]
          }
        }
      }}}
    ]);
    campaignId = findCampaign();
    if (!campaignId || results[1].getResourceName() !== base + "/campaigns/" + campaignId)
      throw Error("Aguarde e confira a campanha no Google Ads. Só prossiga com a campanha pausada.");
  }
  receipt({orderId:plan.orderId, customerId:plan.customerId, action:"campaign", campaignId:campaignId, status:"PAUSED"});
`;

const receipt = String.raw`
  function receipt(result) {
    if (!preview) Logger.log("ONERUNDRED:" + JSON.stringify(result));
  }
}`;

export function buildAdsScript(order: AdsOrder, action: "goals" | "campaign", logo?: string): string {
  if (
    !order ||
    typeof order.id !== "string" ||
    !/^ads-[\w-]{1,120}$/.test(order.id) ||
    typeof order.customerId !== "string" ||
    !/^\d{10}$/.test(order.customerId) ||
    !Array.isArray(order.complete) ||
    !order.complete.includes("video") ||
    (action !== "goals" && action !== "campaign")
  )
    throw invalid();
  const data = {
    orderId: order.id,
    customerId: order.customerId,
    ...(action === "campaign" && campaignData(order, logo)),
  };
  const intro =
    action === "campaign"
      ? "// Oferta comercial sem publicidade política na UE. Campanha pausada, média diária de R$ 30."
      : "// Confere as conversões do site e cria apenas as ações ausentes. Não registra eventos.";
  return [
    intro,
    "// Use a conta indicada. O modo de visualização não grava nem emite comprovante.",
    "function main() {",
    "  const plan = " + JSON.stringify(data) + ";",
    common,
    action === "goals" ? goalsScript : campaignScript,
    receipt,
  ].join("\n");
}
