// Gera texto para o editor oficial do Google Ads. A autorização ocorre na conta do anunciante.
// https://developers.google.com/google-ads/scripts/docs/concepts/mutate
import "server-only";
import { createHash } from "node:crypto";
import { activationScript } from "./ads-activate";
import { videoCampaign } from "./ads-copy";
import { crc32 } from "node:zlib";
import type { AdsOrder } from "./ads-types";
import { ApiError } from "./errors";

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

function campaignData(order: AdsOrder, logo?: string, mode: "campaign" | "both" | "activate" = "campaign") {
  const both = mode === "both";
  const { customerId, product, business, country, title, description, videoId, domain, page } = order;
  if (
    (mode === "campaign" && (!order.complete.includes("goals") || !order.complete.includes("billing"))) ||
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

// Trechos fixos. Nunca interpolar texto do cartão em uma expressão JavaScript ou consulta GAQL.
const accountCheck = String.raw`
  const preview = AdsApp.getExecutionInfo().isPreview();
  function checkAccount() {
    const account = AdsApp.currentAccount();
    if (account.getCustomerId().replace(/-/g, "") !== plan.customerId || account.getCurrencyCode() !== "BRL")
      throw Error("Abra a conta de anunciante em BRL indicada na ordem.");
  }
  checkAccount();
  const base = "customers/" + plan.customerId;
`;

const common = String.raw`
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
    "customer.conversion_tracking_setting.conversion_tracking_id, " +
    "customer.conversion_tracking_setting.google_ads_conversion_customer FROM customer LIMIT 1");
  const c = customers.length === 1 && customers[0].customer;
  if (!c || String(c.id) !== plan.customerId || c.manager !== false || c.status !== "ENABLED" ||
      c.currencyCode !== "BRL" || !c.conversionTrackingSetting || c.conversionTrackingSetting.googleAdsConversionCustomer !== base)
    throw Error("Confira a conta habilitada em BRL e as conversões locais. Não use uma conta gerente.");

  function readGoals(allowPageViewChange = false) {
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
          a.type !== "WEBPAGE" || typeof a.primaryForGoal !== "boolean" ||
          (key === "purchase" ? !a.primaryForGoal : a.primaryForGoal && !allowPageViewChange))
        throw Error("Revise as ações de site sem duplicá-las. Compra deve ser primária e Visualização de página, secundária.");
      if (key === "pageView" && a.primaryForGoal) result.primaryPageView = a.resourceName;
      result[key] = match[2];
    }
    if (result.purchase && result.purchase === result.pageView) throw Error("Confira as conversões.");
    return result;
  }
`;

const goalsScript = String.raw`
  const actions = [];
  if (!goals.purchase) actions.push({name:"Onerundred - Compra", category:"PURCHASE", primaryForGoal:true, countingType:"MANY_PER_CLICK"});
  if (!goals.pageView) actions.push({name:"Onerundred - Visualização de página", category:"PAGE_VIEW", primaryForGoal:false, countingType:"ONE_PER_CLICK"});
  const operations = actions.map(action => ({conversionActionOperation:{create:{...action, type:"WEBPAGE", status:"ENABLED"}}}));
  if (goals.primaryPageView) operations.push({conversionActionOperation:{
    update:{resourceName:goals.primaryPageView, primaryForGoal:false}, updateMask:"primary_for_goal"
  }});
  if (operations.length) {
    if (rows("SELECT campaign.id FROM campaign WHERE campaign.status = 'ENABLED' LIMIT 1").length)
      throw Error("Conta com campanha ativa. Confira as metas manualmente para não afetar os lances.");
    if (preview) return;
    commit(operations);
  }
  const saved = operations.length ? readGoals() : goals;
  if (!saved.purchase || !saved.pageView || (goals.purchase && goals.purchase !== saved.purchase) ||
      (goals.pageView && goals.pageView !== saved.pageView))
    throw Error("Confira as ações no Google Ads antes de repetir.");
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
            ...plan.creative, videos:[{asset:video}], logoImages:[{asset:logo}]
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

export function buildAdsScript(order: AdsOrder, action: "goals" | "campaign", logo?: string): string {
  validateOrder(order);
  if (action !== "goals" && action !== "campaign") throw invalid();
  const data = {
    orderId: order.id,
    customerId: order.customerId,
    ...(action === "campaign" && campaignData(order, logo)),
  };
  const intro =
    action === "campaign"
      ? "// Oferta comercial sem publicidade política na UE. Campanha pausada, média diária de R$ 30."
      : "// Cria as conversões ausentes e torna a Visualização de página secundária. Não registra eventos.";
  return [
    intro,
    "// Use a conta indicada. O modo de visualização não grava nem emite comprovante.",
    "function main() {",
    "  const plan = " + JSON.stringify(data) + ";",
    accountCheck,
    common,
    action === "goals" ? "  const goals = readGoals(true);" : "  const goals = readGoals();",
    action === "goals" ? goalsScript : campaignScript,
    receipt,
  ].join("\n");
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

const automaticStart = String.raw`
  if (preview !== false) return;
  function post(action, token, data) {
    try {
      const response = UrlFetchApp.fetch("https://app.onerundred.com/api/agentes/google-ads/execucao", {
        method:"post", contentType:"application/json", headers:{Authorization:"Bearer " + token},
        payload:JSON.stringify({...binding, action, ...data}),
        followRedirects:false, muteHttpExceptions:true, validateHttpsCertificates:true
      });
      const code = response.getResponseCode();
      if (code >= 200 && code < 300) {
        const body = response.getContentText();
        if (body.length <= 7000000) {
          const value = JSON.parse(body);
          if (value && typeof value === "object" && !Array.isArray(value)) return value;
        }
      }
    } catch (_) {}
    throw Error("Resposta não confirmada pelo Onerundred. Confira o cartão antes de tentar novamente.");
  }
  const start = post("start", ticket, {ticket});
  const {runToken, stage} = start;
  if (start.orderId !== binding.cardId || start.customerId !== binding.customerId ||
      start.profileNo !== binding.profileNo || typeof runToken !== "string" ||
      !/^[\w-]{43}$/.test(runToken) || runToken === ticket)
    throw Error("Esta sessão não corresponde à ordem do Onerundred.");
  function execute(stage, runToken, data, allowedCampaignId, previous) {
    const result = {};
    try {
      // Uma segunda etapa só pode usar a campanha pausada que esta execução acabou de conferir.
      if (previous) {
        if (!autoActivate || start.stage !== "both" || stage !== "activate" || previous.status !== "PAUSED" ||
            data.orderId !== binding.cardId || data.customerId !== binding.customerId ||
            data.campaignId !== previous.campaignId || data.dailyBudget !== 30 ||
            data.pageViewConversionId !== previous.pageViewConversionId || data.pageViewLabel !== previous.pageViewLabel ||
            AdsApp.getExecutionInfo().isPreview() !== false) throw Error();
        checkAccount();
        data = {...start.plan, campaignId:previous.campaignId, purchase:previous.purchase, pageView:previous.pageView,
          pageViewConversionId:previous.pageViewConversionId, pageViewLabel:previous.pageViewLabel};
      }
`;

// Extrair somente dados conhecidos. A resposta não define conta, orçamento, comandos ou consultas.
const automaticPlan = String.raw`
    function validId(id) {
      return typeof id === "string" && /^[1-9]\d{0,18}$/.test(id);
    }
    function asset(a, max) {
      if (!a || typeof a.text !== "string" || !a.text.trim() || Array.from(a.text).length > max ||
          /[<>\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(a.text)) throw Error();
      return {text:a.text};
    }
    function assets(items, max) {
      if (!Array.isArray(items) || items.length !== 5) throw Error();
      return items.map(a => asset(a, max));
    }
    function loadPlan(p) {
      if (!p || p.customerId !== undefined || p.orderId !== undefined ||
          p.marker !== marker || typeof p.name !== "string" || !p.name.startsWith(marker) ||
          p.name.length > 140 || typeof p.country !== "string" || !/^[A-Z]{2}$/.test(p.country) ||
          typeof p.videoId !== "string" || !/^[\w-]{11}$/.test(p.videoId) ||
          typeof p.url !== "string" || p.url.length > 267 ||
          !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}[a-z]{2,63}\/store$/.test(p.url) ||
          /\.(?:local|internal|localhost)\/store$/.test(p.url)) throw Error();
      const {businessName, headlines, longHeadlines, descriptions} = p.creative;
      plan.creative = {
        businessName:asset(businessName, 25), headlines:assets(headlines, 40),
        longHeadlines:assets(longHeadlines, 90), descriptions:assets(descriptions, 90)
      };
      plan.marker = marker;
      plan.name = p.name;
      plan.country = p.country;
      plan.videoId = p.videoId;
      plan.url = p.url;
      if (stage !== "both") {
        if (!validId(p.purchase) || !validId(p.pageView) || p.purchase === p.pageView) throw Error();
        plan.purchase = p.purchase;
        plan.pageView = p.pageView;
      }
      if (stage === "activate") {
        if (!validId(p.campaignId) || p.campaignId !== allowedCampaignId) throw Error();
        plan.campaignId = p.campaignId;
      } else {
        if (typeof p.logo !== "string" || p.logo.length < 76 || p.logo.length > 6666668 ||
            !/^iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(p.logo)) throw Error();
        plan.logo = p.logo;
      }
    }
    function receipt(r) {
      if (r.orderId !== plan.orderId || r.customerId !== plan.customerId) throw Error();
      if (r.action === "goals") {
        if (!validId(r.purchase) || !validId(r.pageView) || r.purchase === r.pageView) throw Error();
        plan.purchase = goals.purchase = r.purchase;
        plan.pageView = goals.pageView = r.pageView;
      } else {
        if (!validId(r.campaignId) || (stage === "activate"
            ? r.action !== "activate" || r.status !== "ENABLED" || r.campaignId !== plan.campaignId
            : r.action !== "campaign" || r.status !== "PAUSED")) throw Error();
        result.campaignId = r.campaignId;
        result.status = r.status;
      }
    }
    if ((stage === "activate") !== !!allowedCampaignId) throw Error();
    if (stage === "goals") {
      if (data !== undefined) throw Error();
    } else if (stage === "campaign" || stage === "both" || stage === "activate") {
      loadPlan(data);
    } else throw Error();
`;

// https://developers.google.com/google-ads/api/reference/rpc/v26/TagSnippet
// https://support.google.com/google-ads/answer/7548399
// O ID da tag AW não é o ID da ação nem o do cliente. Nunca executar ou enviar o snippet.
const pageViewTag = String.raw`
    function readPageViewTag() {
      if (goals.purchase !== plan.purchase || goals.pageView !== plan.pageView || !validId(plan.pageView)) throw Error();
      const ref = base + "/conversionActions/" + plan.pageView;
      const query = "SELECT conversion_action.resource_name, conversion_action.owner_customer, conversion_action.type, " +
        "conversion_action.origin, conversion_action.category, conversion_action.primary_for_goal, conversion_action.status, " +
        "conversion_action.tag_snippets FROM conversion_action WHERE conversion_action.resource_name = '" + ref +
        "' AND conversion_action.category = 'PAGE_VIEW' AND conversion_action.status = 'ENABLED' LIMIT 2";
      const trackingId = String(c.conversionTrackingSetting.conversionTrackingId);
      if (!validId(trackingId)) throw Error();
      // Somente na criação, dar tempo para o Google preencher o campo de saída. Jamais repetir mutações.
      for (let attempt = 0; attempt < (stage === "both" ? 3 : 1); attempt++) {
        if (attempt) Utilities.sleep(1500);
        const matches = rows(query);
        if (!matches.length) continue;
        const a = matches.length === 1 && matches[0].conversionAction;
        if (!a || a.resourceName !== ref || a.ownerCustomer !== base || a.category !== "PAGE_VIEW" ||
            a.origin !== "WEBSITE" || a.status !== "ENABLED" || a.type !== "WEBPAGE" || a.primaryForGoal !== false)
          throw Error();
        const tags = (a.tagSnippets || []).filter(t => t.type === "WEBPAGE" && t.pageFormat === "HTML");
        if (!tags.length) continue;
        if (tags.length !== 1) throw Error();
        const {eventSnippet, globalSiteTag} = tags[0];
        if (!eventSnippet) continue;
        if (typeof eventSnippet !== "string" || eventSnippet.length > 32768 ||
            (eventSnippet.match(/["']send_to["']\s*:/g) || []).length !== 1) throw Error();
        const target = /\bgtag\s*\(\s*["']event["']\s*,\s*["']conversion["']\s*,\s*\{[^{}]*?["']send_to["']\s*:\s*(["'])AW-([1-9]\d{0,18})\/([\w-]{1,60})\1/.exec(eventSnippet);
        if (!target || target[2] !== trackingId) throw Error();
        if (globalSiteTag && (globalSiteTag.match(/AW-\d+/g) || []).some(id => id !== "AW-" + trackingId))
          throw Error();
        return {pageViewConversionId:trackingId, pageViewLabel:target[3]};
      }
      throw Error();
    }
`;

const automaticFinish = String.raw`
    if (stage === "goals" || stage === "both") ensureGoals();
    if (stage === "campaign" || stage === "both") {
      Object.assign(result, readPageViewTag());
      ensureCampaign();
    }
    if (stage === "activate") {
      const tag = readPageViewTag();
      if (tag.pageViewConversionId !== data.pageViewConversionId || tag.pageViewLabel !== data.pageViewLabel)
        throw Error();
      activateCampaign();
    }
    if (!plan.purchase || !plan.pageView || (stage !== "goals" && !result.campaignId)) throw Error();
    result.purchase = plan.purchase;
    result.pageView = plan.pageView;
    } catch (_) {
      try { post("failed", runToken, {runToken}); } catch (_) {}
      throw Error("Execução interrompida. Confira as metas e a campanha no Google Ads antes de prosseguir.");
    }
    // Uma resposta perdida não permite repetir nem invalidar uma operação já gravada.
    const response = post("finish", runToken, {runToken, ...result});
    if (response.ok !== true) throw Error("Confira o resultado no cartão do Onerundred.");
    return {result, activation:response.activation};
  }

  const {result, activation} = execute(stage, runToken, start.plan, approvedCampaignId);
  if (activation === undefined) return;
  if (!activation || typeof activation.runToken !== "string" || !/^[\w-]{43}$/.test(activation.runToken) ||
      activation.runToken === ticket || activation.runToken === runToken)
    throw Error("Confira a autorização de ativação no cartão do Onerundred.");
  execute("activate", activation.runToken, activation, result.campaignId, result);
}`;

function automaticActivation(order: AdsOrder) {
  return order.autoActivate === true && order.automatic === true && order.commercial === true;
}

// Vincular o script à campanha aprovada no cartão sem levar dados da aprovação ao editor.
function approvedCampaign(order: AdsOrder): string {
  const { campaign, activationApproval: approval, complete } = order;
  if (!campaign && !complete.includes("campaign") && !approval) return "";
  if (
    !campaign || typeof campaign.id !== "string" || !/^[1-9]\d{0,18}$/.test(campaign.id) ||
    campaign.status !== "PAUSED" || order.activationFlow !== true || order.commercial !== true ||
    !complete.includes("goals") || !complete.includes("campaign") || complete.includes("activate")
  )
    throw invalid();

  // Se o Easefy só confirmou o PageView em uma tentativa posterior, o primeiro script já terminou.
  if (automaticActivation(order) && order.pageViewInstalled === true && approval === undefined) return campaign.id;
  if (
    !complete.includes("billing") || !approval || approval.campaignId !== campaign.id ||
    approval.dailyBudget !== 30 || typeof approval.confirmedAt !== "string" || !Number.isFinite(Date.parse(approval.confirmedAt))
  )
    throw invalid();
  return campaign.id;
}

export function buildAutomaticAdsScript(order: AdsOrder, ticket: string): string {
  validateAutomaticOrder(order);
  if (typeof ticket !== "string" || !/^[\w-]{43}$/.test(ticket)) throw invalid();
  const binding = { cardId: order.id, customerId: order.customerId, profileNo: order.profileNo };
  const marker = "Onerundred-" + createHash("sha256").update(order.id).digest("hex").slice(0, 20) + "-";
  const script = [
    "// Onerundred · Google Ads",
    "// Autorize no Google Ads. A visualização não grava nem consome o ticket.",
    "function main() {",
    "  const binding = " + JSON.stringify(binding) + ";",
    "  const ticket = " + JSON.stringify(ticket) + ";",
    "  const autoActivate = " + JSON.stringify(automaticActivation(order)) + ";",
    "  const approvedCampaignId = " + JSON.stringify(approvedCampaign(order)) + ";",
    "  const marker = " + JSON.stringify(marker) + ";",
    "  const plan = {orderId:binding.cardId, customerId:binding.customerId};",
    accountCheck,
    automaticStart,
    automaticPlan,
    common,
    '    const goals = readGoals(stage === "goals" || stage === "both");',
    pageViewTag,
    "    function ensureGoals() {",
    goalsScript,
    "    }",
    "    function ensureCampaign() {",
    campaignScript,
    "    }",
    "    function activateCampaign() {",
    activationScript,
    "    }",
    automaticFinish,
  ].join("\n");
  if (script.length > 150000) throw invalid();
  return script;
}
