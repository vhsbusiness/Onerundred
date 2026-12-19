// A execução ocorre em contexto isolado com AdsApp e Logger locais. Nenhum serviço real.
/* eslint-disable @typescript-eslint/no-require-imports -- Teste CommonJS autônomo do Node 24. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const sharp = require("sharp");
const hook = require("node:module").registerHooks({
  resolve(name, context, next) {
    if (name === "server-only") return { url: "data:text/javascript,export%20{};", shortCircuit: true };
    return next(name === "./errors" || name === "./ads-activate" || name.startsWith("./ads-copy") ? name + ".ts" : name, context);
  },
});
const { buildAdsScript, buildAutomaticAdsScript, automaticCampaignPlan } = require("../src/lib/ads-script.ts");
/* eslint-enable @typescript-eslint/no-require-imports */
hook.deregister();

const order = {
  id: "ads-851b6353-c4fb-4b17-84b4-f6abb407ed92", customerId: "1234567890", product: "Camisa",
  business: "Exemplo", country: "BR", videoId: "abcDEF_21-P", domain: "guia.exemplo.test",
  title: "Camisa", description: "Detalhes da camisa", page: { link: "https://guia.exemplo.test/store", prompt: "privado" },
  channelId: "canal-privado", profile: "perfil-privado", branchId: "ramo-privado",
  complete: ["brief", "account", "page", "dns", "publish", "video", "goals", "billing"],
  purchase: "100", pageView: "200",
};
const account = "customers/" + order.customerId;
const keys = { orderId: order.id, customerId: order.customerId };
const goals = [
  { category: "PURCHASE", primaryForGoal: true, resourceName: account + "/conversionActions/100" },
  { category: "PAGE_VIEW", primaryForGoal: false, resourceName: account + "/conversionActions/200" },
].map(action => ({ ...action, origin: "WEBSITE", ownerCustomer: account, type: "WEBPAGE", status: "ENABLED" }));
async function logo(width = 128, height = width) {
  const png = await sharp({ create: { width, height, channels: 3, background: "black" } }).png().toBuffer();
  return "data:image/png;base64," + png.toString("base64");
}

const pageTag = { pageViewConversionId: "123456789", pageViewLabel: "AbC-D_efG-h12_34-567" };
const pageSnippet = {
  type: "WEBPAGE", pageFormat: "HTML", globalSiteTag: "gtag('config', 'AW-123456789');",
  eventSnippet: "<script>gtag('event', 'conversion', {'send_to': 'AW-123456789/AbC-D_efG-h12_34-567'});</script>",
};

function simulator(overrides = {}) {
  const state = {
    preview: false, customer: { id: order.customerId, status: "ENABLED", manager: false, currencyCode: "BRL",
      conversionTrackingSetting: { googleAdsConversionCustomer: account, conversionTrackingId: pageTag.pageViewConversionId } },
    tags: [pageSnippet], slowTag: 0, waits: [],
    actions: structuredClone(goals), active: false, campaigns: [], minimum: "29000000", failed: false, ...overrides,
  };
  const logs = [], calls = [], batches = [];
  const app = {
    currentAccount: () => ({
      getCustomerId: () => state.customerId ?? "123-456-7890",
      getCurrencyCode: () => state.currency ?? "BRL",
    }),
    getExecutionInfo: () => ({ isPreview: () => state.preview }),
    search(query, options) {
      calls.push({ query, options });
      let rows;
      const resource=query.match(/FROM (\w+) /)?.[1];
      if (state.launch?.[resource]) rows=state.launch[resource];
      else if (query.includes("FROM customer ")) rows = [{ customer: state.customer }];
      else if (query.includes("conversion_action.tag_snippets")) {
        const action = state.tagAction || state.actions.find(a => a.category === "PAGE_VIEW");
        rows = action ? [{ conversionAction: { ...action, tagSnippets: state.slowTag-- > 0 ? [] : state.tags } }] : [];
      } else if (query.includes("FROM conversion_action ")) rows = state.actions.map(conversionAction => ({ conversionAction }));
      else if (query.includes("FROM campaign ")) {
        if (query.includes("LIKE")) rows = state.campaigns;
        else rows = state.active ? [{ campaign: { id: "19" } }] : [];
      } else if (query.includes("FROM currency_constant ")) {
        rows = [{ currencyConstant: { code: "BRL", demandGenInfo: { minimumBudgetPerDayMicros: state.minimum } } }];
      } else if (query.includes("FROM geo_target_constant ")) {
        rows = [{ geoTargetConstant: {
          countryCode: state.country || "BR", targetType: "Country", status: "ENABLED", resourceName: "geoTargetConstants/2076",
        } }];
      } else throw Error("Consulta inesperada");
      let i = 0;
      return { hasNext: () => i < rows.length, next: () => rows[i++] };
    },
    mutateAll(batch, options) {
      batches.push(structuredClone({ batch, options }));
      if (state.launch && !state.failed) {
        for (const type of ["campaign","ad_group","ad_group_ad"])
          Object.values(state.launch[type][0])[0].status="ENABLED";
      }
      return batch.map(op => {
        const campaign = op.campaignOperation?.create, action = op.conversionActionOperation?.create;
        if (campaign && !state.failed) state.campaigns.push({
          campaign: { ...campaign, id: "789", resourceName: account + "/campaigns/789" },
          campaignBudget: { amountMicros: "30000000" },
        });
        const update = op.conversionActionOperation?.update;
        if (update && !state.failed && !state.ignoreUpdate) {
          const target = state.actions.find(a => a.resourceName === update.resourceName);
          target.primaryForGoal = update.primaryForGoal;
        }
        const goal = goals.find(g => g.category === action?.category);
        if (goal && !state.failed) state.actions.push({ ...goal, ...action });
        return { isSuccessful: () => !state.failed, getResourceName: () => goal?.resourceName || account + "/campaigns/789" };
      });
    },
  };
  function run(script, UrlFetchApp) {
    vm.runInNewContext(script + "\nmain();", { AdsApp: app, UrlFetchApp, Utilities: { sleep: ms => state.waits.push(ms) }, Logger: { log: s => logs.push(s) } },
      { timeout: 1500, contextCodeGeneration: { strings: false, wasm: false } });
    for (const call of calls) assert.equal(call.options.apiVersion, "v26");
    for (const b of batches) assert.deepEqual(b.options, { apiVersion: "v26", partialFailure: false });
  }
  return { run, state, logs, batches, calls };
}

test("Scripts Ads · perfil, dados e permissões limitados à conta atual, sem rede e sem sucesso no Preview", async () => {
  for (const action of ["goals", "campaign"]) {
    const script = buildAdsScript(order, action, await logo());
    assert.doesNotMatch(script, /UrlFetchApp|OAuth|fetch\(|access_token|privado|AdsManagerApp/);
    const preview = simulator({ preview: true, actions: action === "goals" ? [] : goals });
    preview.run(script);
    assert.deepEqual(preview.logs, []);
    assert.deepEqual(preview.batches, []);
    for (const overrides of [{ customerId: "765-432-1098" }, { currency: "USD" }]) {
      const s = simulator(overrides);
      assert.throws(() => s.run(script));
      assert.equal(s.batches.length, 0);
      assert.equal(s.logs.length, 0);
    }
    for (const wrong of [{ manager: true }, { status: "CANCELED" }, { id: "9876543210" }, { conversionTrackingSetting: {} }]) {
      const s = simulator();
      Object.assign(s.state.customer, wrong);
      assert.throws(() => s.run(script));
      assert.equal(s.batches.length, 0);
      assert.equal(s.logs.length, 0);
    }
  }
});

test("Scripts Ads · só cria ações web ausentes, sem mexer nas existentes, e retorna os IDs uma vez por execução", () => {
  const script = buildAdsScript(order, "goals");
  const s = simulator({ actions: [] });
  s.run(script);
  assert.equal(s.batches.length, 1);
  const ops = s.batches[0].batch.map(op => op.conversionActionOperation.create);
  assert.deepEqual(ops.map(a => [a.type, a.category, a.primaryForGoal]), [["WEBPAGE", "PURCHASE", true], ["WEBPAGE", "PAGE_VIEW", false]]);
  const line = "ONERUNDRED:" + JSON.stringify({ ...keys, action: "goals", purchase: "100", pageView: "200" });
  assert.deepEqual(s.logs, [line]);
  s.run(script);
  assert.deepEqual(s.logs, [line, line]);
  assert.equal(s.batches.length, 1);
  const partial = simulator({ actions: [goals[1]] });
  partial.run(script);
  assert.equal(partial.batches[0].batch.length, 1);
  assert.deepEqual(partial.logs, [line]);
});

test("Scripts Ads · bloqueia alteração de metas ambíguas e de conta em uso", () => {
  const script = buildAdsScript(order, "goals");
  for (const overrides of [
    { actions: [...goals, goals[0]] },
    { actions: [{ ...goals[0], primaryForGoal: false }] },
    { actions: [{ ...goals[1], primaryForGoal: true }], active: true },
    { actions: [goals[1], { ...goals[1], primaryForGoal: true }] },
    { actions: [{ ...goals[1], primaryForGoal: undefined }] },
    { actions: [{ ...goals[1], ownerCustomer: "customers/9876543210" }] },
    { actions: [], active: true },
  ]) {
    const s = simulator(overrides);
    assert.throws(() => s.run(script));
    assert.deepEqual(s.logs, []);
    assert.deepEqual(s.batches, []);
  }
});

test("Scripts Ads · campanha, grupo e anúncio pausados, sem duplicação, apenas YouTube a R$ 30", async () => {
  const png = await logo();
  const title = 'Teste";Logger.log(7);//';
  const script = buildAdsScript({ ...order, title }, "campaign", png);
  const s = simulator();
  s.run(script);
  const line = "ONERUNDRED:" + JSON.stringify({ ...keys, action: "campaign", campaignId: "789", status: "PAUSED" });
  assert.deepEqual(s.logs, [line]);
  const ops = s.batches[0].batch;
  const create = key => ops.find(op => op[key])[key].create;
  for (const key of ["campaignOperation", "adGroupOperation", "adGroupAdOperation"]) assert.equal(create(key).status, "PAUSED");
  assert.equal(create("campaignBudgetOperation").amountMicros, "30000000");
  assert.equal(create("campaignBudgetOperation").explicitlyShared, false);
  assert.equal(create("campaignOperation").advertisingChannelType, "DEMAND_GEN");
  assert.equal(create("campaignOperation").containsEuPoliticalAdvertising, "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING");
  const selected = create("adGroupOperation").demandGenAdGroupSettings.channelControls.selectedChannels;
  assert.deepEqual(Object.keys(selected).filter(k => selected[k]).sort(), ["youtubeInFeed", "youtubeInStream", "youtubeShorts"]);
  assert.equal(create("adGroupCriterionOperation").location.geoTargetConstant, "geoTargetConstants/2076");
  assert.ok(ops.some(op => op.assetOperation?.create.imageAsset?.data === png.split(",")[1]));
  assert.ok(ops.some(op => op.assetOperation?.create.youtubeVideoAsset?.youtubeVideoId === order.videoId));
  const ad = create("adGroupAdOperation").ad;
  assert.deepEqual(ad.finalUrls, [order.page.link]);
  assert.equal(ad.demandGenVideoResponsiveAd.headlines[0].text, title);
  s.run(script);
  assert.equal(s.batches.length, 1);
  assert.deepEqual(s.logs, [line, line]);
  s.state.campaigns[0].campaign.status = "ENABLED";
  assert.throws(() => s.run(script));
  assert.equal(s.batches.length, 1);
  assert.equal(s.logs.length, 2);
});

test("Scripts Ads · recusa material inválido, metas divergentes e mínimo acima do autorizado", async () => {
  const png = await logo();
  for (const bad of ["https://outro.test", "data:image/png;base64,AAAA", await logo(64), await logo(128, 256), png.slice(0, -4)])
    assert.throws(() => buildAdsScript(order, "campaign", bad));
  for (const change of [
    { id: "a';" }, { customerId: "abc" }, { videoId: "123" }, { complete: ["goals"] },
    { page: { link: "https://outro.test" } }, { title: "x".repeat(41) }, { country: "AA'" },
  ]) assert.throws(() => buildAdsScript({ ...order, ...change }, "campaign", png));
  for (const state of [{ minimum: 31000000 }, { country: "AU" }, { actions: [] }, { actions: [{ ...goals[0], resourceName: account + "/conversionActions/123" }, goals[1]] }]) {
    const s = simulator(state);
    assert.throws(() => s.run(buildAdsScript(order, "campaign", png)));
    assert.equal(s.batches.length, 0);
    assert.equal(s.logs.length, 0);
  }
});

test("Scripts Ads · falha atômica não emite comprovante nem repete a gravação", async () => {
  for (const action of ["goals", "campaign"]) {
    const s = simulator({ failed: true, actions: action === "goals" ? [] : goals });
    const script = buildAdsScript(order, action, await logo());
    assert.throws(() => s.run(script));
    assert.equal(s.batches.length, 1);
    assert.equal(s.logs.length, 0);
  }
});

const assertCopy = ad => {
  const values = [];
  for (const [key,limit] of [["headlines",40],["longHeadlines",90],["descriptions",90]]) {
    assert.equal(ad[key].length,5,key);
    for (const {text} of ad[key]) {
      assert.ok(text.trim().length && text.length <= limit && !text.includes("…"),text);
      values.push(text.toLowerCase());
    }
  }
  assert.equal(new Set(values).size,15);
};

test("Scripts Ads · converte UK para GB e preenche os 15 textos e a empresa da página na ordem existente", async () => {
  const data = { ...order, country: "UK", profileNo: "115", modelId: "fotografia-noturna",
    title:"Let the light define the scene",description:"Choose a familiar, well-lit public place or a view from indoors. A single lamp,…",
    business:"Marca antiga",domain:"learn.veldraston.shop",page:{link:"https://learn.veldraston.shop/store"} };
  const s = simulator({country:"GB"});
  const script = buildAdsScript(data,"campaign",await logo());
  s.run(script);
  s.run(script);
  assert.equal(s.batches.length,1);
  const ops = s.batches[0].batch;
  const campaign = ops.find(op=>op.campaignOperation).campaignOperation.create;
  assert.deepEqual(campaign.maximizeConversions,{});
  assert.equal(campaign.status,"PAUSED");
  assert.ok(s.calls.some(c => c.query.includes("geo_target_constant.country_code = 'GB'")));
  const ad = ops.find(op=>op.adGroupAdOperation).adGroupAdOperation.create.ad.demandGenVideoResponsiveAd;
  assert.equal(ad.businessName.text,"Veldraston");
  assertCopy(ad);
  assert.ok(ad.headlines.some(h=>/night/i.test(h.text)));
});

const ticket = "T".repeat(43);
const runToken = "R".repeat(43);
const binding = { cardId: order.id, customerId: order.customerId, profileNo: "115" };
const source = { ...order, profileNo: binding.profileNo };
const beforeGoals = { ...source, complete: order.complete.slice(0, -2), purchase: undefined, pageView: undefined };
const session = { ...keys, profileNo: binding.profileNo, runToken };
const endpoint = "https://app.onerundred.com/api/agentes/google-ads/execucao";

function connection(start, finish = { ok: true }) {
  const requests = [];
  const fetch = (url, options) => {
    const body = JSON.parse(options.payload);
    requests.push({ url, options: structuredClone(options), body });
    const result = body.action === "start" ? start : typeof finish === "function" ? finish(body) : finish;
    if (result instanceof Error) throw result;
    return {
      getResponseCode: () => typeof result === "number" ? result : 200,
      getContentText: () => JSON.stringify(result),
    };
  };
  return { requests, fetch };
}

for (const stage of ["goals", "campaign", "both"]) {
  test("Script automático · " + stage + " envia comprovante sem logs nem cópia manual", async () => {
    const o = stage === "campaign" ? source : beforeGoals;
    const image = await logo();
    const plan = stage === "goals" ? undefined : automaticCampaignPlan(o, image);
    const script = buildAutomaticAdsScript(o, ticket);
    assert.ok(script.startsWith("// Onerundred · Google Ads\n") && script.length <= 150000);
    assert.doesNotMatch(script, /OAuth|access_token|privado|AdsManagerApp|Logger|eval\(|new Function|iVBORw0KGgo[A-Za-z0-9+/]{10}/);
    const s = simulator(stage === "campaign" ? {} : { actions: [] });
    const api = connection({ ...session, stage, plan });
    s.run(script, api);
    assert.deepEqual(s.logs, []);
    assert.equal(s.batches.length, stage === "both" ? 2 : 1);
    assert.equal(s.state.actions.length, 2);
    assert.deepEqual(s.state.campaigns.map(c => c.campaign.status), stage === "goals" ? [] : ["PAUSED"]);
    assert.deepEqual(api.requests.map(r => r.body), [
      { ...binding, ticket, action: "start" },
      { ...binding, runToken, action: "finish", purchase: "100", pageView: "200",
        ...(stage !== "goals" && { campaignId: "789", status: "PAUSED", ...pageTag }) },
    ]);
    for (const { url, options, body } of api.requests) {
      assert.equal(url, endpoint);
      assert.equal(options.method, "post");
      assert.equal(options.contentType, "application/json");
      assert.equal(options.followRedirects, false);
      assert.equal(options.muteHttpExceptions, true);
      assert.equal(options.headers.Authorization, "Bearer " + (body.ticket || body.runToken));
    }
    const replay = connection(409);
    assert.throws(() => s.run(script, replay));
    assert.equal(replay.requests.length, 1);
    const second = connection({ ...session, stage, plan });
    s.run(buildAutomaticAdsScript(o, "U".repeat(43)), second);
    assert.equal(s.batches.length, stage === "both" ? 2 : 1);
    assert.deepEqual(second.requests[1].body, api.requests[1].body);
  });
}

test("Script automático · valida vínculo, dados e autorização antes de executar", async () => {
  for (const bad of [null, "", ticket + "x", "!".repeat(43)]) assert.throws(() => buildAutomaticAdsScript(source, bad));
  for (const patch of [{ profileNo: "" }, { profileNo: "foo" }, { customerId: "000" }, { complete: [] }])
    assert.throws(() => buildAutomaticAdsScript({ ...source, ...patch }, ticket));
  const image = await logo();
  for (const patch of [{ purchase: "" }, { pageView: "100" }, { complete: source.complete.slice(0, -1) }])
    assert.throws(() => automaticCampaignPlan({ ...source, ...patch }, image));
  const script = buildAutomaticAdsScript(beforeGoals, ticket);
  for (const patch of [{ preview: true }, { customerId: "000-000-0000" }, { currency: "USD" }]) {
    const s = simulator(patch);
    const api = connection({ ...session, stage: "goals" });
    if (patch.preview) s.run(script, api);
    else assert.throws(() => s.run(script, api));
    assert.deepEqual(api.requests, []);
    assert.deepEqual(s.batches, []);
  }
  for (const bad of [401, 302, new Error(ticket), ...[
    { orderId: "ads-other" }, { profileNo: "116" }, { customerId: "1231231234" }, { runToken: "" }, { runToken: ticket },
  ].map(patch => ({ ...session, stage: "goals", ...patch }))]) {
    const api = connection(bad), s = simulator({ actions: [] });
    assert.throws(() => s.run(script, api), e => !e.message.includes(ticket));
    assert.deepEqual(s.batches, []);
    assert.equal(api.requests.length, 1);
  }
});

test("Script automático · rejeita planos inválidos antes de criar metas e informa falha sem dados extras", async () => {
  const plan = automaticCampaignPlan(beforeGoals, await logo());
  for (const bad of [
    { stage: "other" }, { stage: "goals", plan }, { stage: "both" }, { stage: "campaign", plan },
    ...[{ customerId: "9999999999" }, { country: "BR'" }, { url: "http://localhost/store" }, { creative: {} },
      { marker: "Onerundred-12345678901234567890-" }, { logo: "x" }].map(patch => ({ stage: "both", plan: { ...plan, ...patch } })),
  ]) {
    const api = connection({ ...session, ...bad }), s = simulator({ actions: [] });
    assert.throws(() => s.run(buildAutomaticAdsScript(beforeGoals, ticket), api));
    assert.deepEqual(s.batches, []);
    assert.deepEqual(api.requests.map(r => r.body.action), ["start", "failed"]);
    assert.equal(api.requests[1].options.headers.Authorization, "Bearer " + runToken);
    assert.deepEqual(api.requests[1].body, { ...binding, runToken, action: "failed" });
  }
});

test("Script automático · lote com falha, metas alteradas ou retorno incerto nunca repetem operações", async () => {
  const plan = automaticCampaignPlan(source, await logo());
  for (const [patch, response, action, total] of [
    [{ failed: true }, 503, "failed", 1], [{ actions: [] }, { ok: true }, "failed", 0],
    [{}, new Error(runToken), "finish", 1], [{}, { ok: false }, "finish", 1], [{}, 302, "finish", 1],
  ]) {
    const s = simulator(patch);
    const api = connection({ ...session, stage: "campaign", plan }, response);
    assert.throws(() => s.run(buildAutomaticAdsScript(source, ticket), api), e => !e.message.includes(runToken));
    assert.deepEqual(api.requests.map(r => r.body.action), ["start", action]);
    assert.equal(s.batches.length, total);
    assert.deepEqual(s.logs, []);
  }
});

test("Script automático · sem a autorização do Google, não cria metas nem envia resultado", () => {
  const s = simulator({ actions: [] });
  const api = connection(new Error("Autorização do Google necessária"));
  assert.throws(() => s.run(buildAutomaticAdsScript(beforeGoals, ticket), api));
  assert.deepEqual(api.requests.map(r => r.body.action), ["start"]);
  assert.deepEqual(s.batches, []);
  assert.deepEqual(s.logs, []);
});

test("Script automático · etapa conjunta usa os IDs lidos na conta e mantém todo o anúncio pausado", async () => {
  const plan = automaticCampaignPlan(beforeGoals, await logo());
  const s = simulator({ actions: [] });
  const api = connection({ ...session, stage: "both", plan: { ...plan, purchase: "888", pageView: "999" } });
  s.run(buildAutomaticAdsScript(beforeGoals, ticket), api);
  const batch = s.batches[1].batch;
  assert.equal(batch[1].campaignOperation.create.status, "PAUSED");
  assert.equal(batch[2].adGroupOperation.create.status, "PAUSED");
  assert.equal(batch[6].adGroupAdOperation.create.status, "PAUSED");
  assert.deepEqual(api.requests[1].body, {
    ...binding, runToken, action: "finish", purchase: "100", pageView: "200", campaignId: "789", status: "PAUSED", ...pageTag,
  });
});

const approvedOrder = {
  ...source, commercial: true, activationFlow: true,
  complete: [...source.complete, "campaign"], campaign: { id: "789", status: "PAUSED" },
  activationApproval: { campaignId: "789", confirmedAt: "2026-10-01T13:00:00.000Z", dailyBudget: 30 },
};

test("Script automático · só prepara ativação da campanha pausada após a aprovação específica no cartão", () => {
  const o = approvedOrder;
  for (const patch of [
    { commercial: false }, { activationFlow: false }, { activationApproval: undefined }, { campaign: { id: "789", status: "ENABLED" } },
    ...["goals", "billing", "campaign"].map(name => ({ complete: o.complete.filter(step => step !== name) })),
    ...[{ campaignId: "111" }, { dailyBudget: 31 }, { confirmedAt: "" }, { confirmedAt: "inválido" }].map(value => ({
      activationApproval: { ...o.activationApproval, ...value },
    })),
  ]) assert.throws(() => buildAutomaticAdsScript({ ...o, ...patch }, ticket));
});

test("Script automático · separa o ticket de ativação da etapa de criação", async () => {
  const plan = automaticCampaignPlan(approvedOrder, await logo());
  for (const [o, stage] of [[approvedOrder, "goals"], [approvedOrder, "both"], [approvedOrder, "campaign"], [source, "activate"]]) {
    const api = connection({ ...session, stage, plan: stage === "goals" ? undefined : { ...plan, campaignId: "789" } });
    const s = simulator();
    assert.throws(() => s.run(buildAutomaticAdsScript(o, ticket), api));
    assert.deepEqual(s.calls, []);
    assert.deepEqual(s.batches, []);
    assert.deepEqual(api.requests.map(r => r.body.action), ["start", "failed"]);
  }
});

test("Script automático · aceita ordem com confirmação e impede ativação com identificador inválido", async () => {
  const o = approvedOrder;
  const script = buildAutomaticAdsScript(o, ticket);
  const plan = automaticCampaignPlan(o, await logo());
  const preview = simulator({ preview: true });
  const api = connection({ ...session, stage: "activate", plan: { ...plan, campaignId: "789" } });
  preview.run(script, api);
  assert.deepEqual(api.requests, []);
  assert.deepEqual(preview.batches, []);
  for (const campaignId of [undefined, "", "9999", 789, "789'"]) {
    const s = simulator();
    const bad = connection({ ...session, stage: "activate", plan: { ...plan, campaignId } });
    assert.throws(() => s.run(script, bad));
    assert.deepEqual(s.calls, []);
    assert.deepEqual(s.batches, []);
    assert.deepEqual(bad.requests.map(r => r.body.action), ["start", "failed"]);
  }
});

test("PageView · consulta só a ação correta, aguarda os dados e não transmite código ou metadados", async () => {
  const plan = automaticCampaignPlan(beforeGoals, await logo());
  const api = connection({ ...session, stage: "both", plan });
  const s = simulator({ actions: [], slowTag: 2, tags: [
    { ...pageSnippet, type: "WEBPAGE_ONCLICK", eventSnippet: "não usar clique" },
    { ...pageSnippet, pageFormat: "AMP", eventSnippet: "não usar AMP" },
    { ...pageSnippet, eventSnippet: '<script>gtag( "event", "conversion", { "send_to" : "AW-123456789/AbC-D_efG-h12_34-567" });</script>' },
  ] });
  s.run(buildAutomaticAdsScript(beforeGoals, ticket), api);
  const tagCalls = s.calls.filter(({ query }) => query.includes("conversion_action.tag_snippets"));
  assert.equal(tagCalls.length, 3);
  for (const { query } of tagCalls) {
    assert.match(query, /conversion_action\.resource_name = 'customers\/1234567890\/conversionActions\/200'/);
    assert.match(query, /conversion_action\.category = 'PAGE_VIEW'/);
    assert.doesNotMatch(query, /PURCHASE|conversionActions\/100/);
  }
  assert.equal(s.batches.length, 2);
  assert.equal(s.state.waits.length, 2);
  assert.deepEqual(api.requests[1].body, {
    ...binding, runToken, action: "finish", purchase: "100", pageView: "200",
    campaignId: "789", status: "PAUSED", ...pageTag,
  });
  assert.doesNotMatch(JSON.stringify(api.requests), /<script|eventSnippet|globalSiteTag|gtag\(/);
});

test("PageView · sem correspondência inequívoca não cria campanha nem retorna sucesso", async () => {
  const plan = automaticCampaignPlan(source, await logo());
  for (const patch of [
    { tags: [] }, { tags: [pageSnippet, pageSnippet] }, { tags: [{ ...pageSnippet, pageFormat: "AMP" }] },
    { tags: [{ ...pageSnippet, type: "WEBPAGE_ONCLICK" }] }, { tagAction: goals[0] },
    { tagAction: { ...goals[1], ownerCustomer: "customers/0000000000" } },
    { tagAction: { ...goals[1], resourceName: account + "/conversionActions/201" } },
    ...["AW-123456788/page", "AW-123456789/", "AW-123456789/" + "x".repeat(61),
      "AW-123456789/page<script>", "AW-123456789/page','send_to':'AW-123456789/other",
    ].map(value => ({ tags: [{ ...pageSnippet, eventSnippet: "gtag('event','conversion',{'send_to':'" + value + "'});" }] })),
  ]) {
    const api = connection({ ...session, stage: "campaign", plan });
    const s = simulator(patch);
    assert.throws(() => s.run(buildAutomaticAdsScript(source, ticket), api));
    assert.deepEqual(s.batches, []);
    assert.deepEqual(s.logs, []);
    assert.deepEqual(api.requests.map(r => r.body.action), ["start", "failed"]);
    assert.deepEqual(api.requests[1].body, { ...binding, runToken, action: "failed" });
  }
});

test("PageView · alteração do rótulo entre criação e aprovação bloqueia a ativação antes de consultar a campanha", async () => {
  const plan = { ...automaticCampaignPlan(approvedOrder, await logo()), campaignId: "789", ...pageTag, pageViewLabel: "outro" };
  const api = connection({ ...session, stage: "activate", plan });
  const s = simulator();
  assert.throws(() => s.run(buildAutomaticAdsScript(approvedOrder, ticket), api));
  assert.ok(s.calls.some(r => r.query.includes("conversion_action.tag_snippets")));
  assert.ok(s.calls.every(r => !r.query.includes("FROM campaign ")));
  assert.deepEqual(s.batches, []);
  assert.deepEqual(api.requests.map(r => r.body.action), ["start", "failed"]);
});

function launchData(plan) {
  const campaign = {campaign:{resourceName:account+"/campaigns/789",status:"PAUSED",advertisingChannelType:"DEMAND_GEN",
    biddingStrategyType:"MAXIMIZE_CONVERSIONS",name:plan.name},campaignBudget:{amountMicros:"30000000", explicitlyShared:false}};
  const channels={youtubeInFeed:true,youtubeInStream:true,youtubeShorts:true};
  const group={adGroup:{id:"321",campaign:campaign.campaign.resourceName,name:plan.name,resourceName:account+"/adGroups/321",status:"PAUSED",
    demandGenAdGroupSettings:{channelControls:{selectedChannels:channels}}}};
  const item={adGroupAd:{adGroup:group.adGroup.resourceName,resourceName:account+"/adGroupAds/321~123",status:"PAUSED",
    ad:{name:plan.marker+"video",finalUrls:[plan.url],demandGenVideoResponsiveAd:{...plan.creative,videos:[{asset:account+"/assets/454"}]}}}};
  return {campaign:[campaign],ad_group:[group],ad_group_ad:[item],
    asset:[{asset:{resourceName:account+"/assets/454",youtubeVideoAsset:{youtubeVideoId:plan.videoId}}}],
    ad_group_criterion:[{adGroupCriterion:{negative:false,status:"ENABLED",location:{geoTargetConstant:"geoTargetConstants/2076"}}}]};
}
test("Ativação autorizada · somente a campanha, grupo e anúncio conferidos, em lote único",async()=>{
  const script=buildAutomaticAdsScript(approvedOrder,ticket);
  const plan={...automaticCampaignPlan(approvedOrder,await logo()),campaignId:"789",...pageTag};
  for (const bad of [
    m=>m.campaign[0].campaignBudget.amountMicros="40000000",m=>m.campaign[0].campaign.name="Outra",
    m=>m.ad_group_ad[0].adGroupAd.ad.finalUrls=["https://diferente.test/store"],
    m=>m.ad_group.push(m.ad_group[0]),m=>m.asset[0].asset.youtubeVideoAsset.youtubeVideoId="Diferente",
    m=>m.ad_group_criterion[0].adGroupCriterion.location.geoTargetConstant="geoTargetConstants/2840",
    m=>m.ad_group[0].adGroup.demandGenAdGroupSettings.channelControls.selectedChannels.gmail=true,
    m=>m.ad_group[0].adGroup.status="ENABLED",
  ]) {
    const launch=launchData(plan);
    bad(launch);
    const sim=simulator({launch}),api=connection({...session,stage:"activate",plan});
    assert.throws(()=>sim.run(script,api));
    assert.deepEqual(sim.batches,[]);
    assert.equal(api.requests.at(-1).body.action,"failed");
  }
  const sim=simulator({launch:launchData(plan)});
  const api=connection({...session,stage:"activate",plan});
  sim.run(script,api);
  assert.equal(sim.batches.length,1);
  const batch=sim.batches[0].batch;
  assert.equal(batch.length,3);
  assert.deepEqual(batch.map(op=>Object.keys(op)[0]),["adGroupAdOperation","adGroupOperation","campaignOperation"]);
  for(const item of batch) {
    const op=Object.values(item)[0];
    assert.equal(op.updateMask,"status");
    assert.equal(op.update.status,"ENABLED");
    assert.deepEqual(Object.keys(op.update).sort(),["resourceName","status"]);
  }
  assert.equal(api.requests.at(-1).body.status,"ENABLED");
  const again=connection({...session,stage:"activate",plan});
  sim.run(script,again);
  assert.equal(sim.batches.length,1);
  assert.equal(again.requests.at(-1).body.action,"finish");
});

const sameScriptOrder = { ...beforeGoals, autoActivate: true, automatic: true, commercial: true };
const activationGrant = { ...keys, runToken: "A".repeat(43), campaignId: "789", dailyBudget: 30, ...pageTag };

async function singleScript({ order = sameScriptOrder, stage = "both", grant = activationGrant,
  beforeActivation, first, last = { ok: true } } = {}) {
  const plan = automaticCampaignPlan(order, await logo());
  const script = buildAutomaticAdsScript(order, ticket);
  const sim = simulator(stage === "both" ? { actions: [] } : {});
  const api = connection({ ...session, stage, plan: stage === "goals" ? undefined : plan }, body => {
    if (body.status === "PAUSED") {
      sim.state.launch = launchData(plan);
      beforeActivation?.(sim.state);
      if (first !== undefined) return first;
    }
    if (body.action === "failed" || body.status === "ENABLED") return last;
    return { ok: true, activation: grant };
  });
  return { ...sim, requests: api.requests, execute: () => sim.run(script, api) };
}

test("Ativação no mesmo script · dois comprovantes, um início e uma nova conferência do Google Ads", async () => {
  const s = await singleScript();
  s.execute();
  assert.deepEqual(s.requests.map(r => r.body), [
    { ...binding, action: "start", ticket },
    { ...binding, action: "finish", runToken, purchase: "100", pageView: "200", campaignId: "789", status: "PAUSED", ...pageTag },
    { ...binding, action: "finish", runToken: activationGrant.runToken, purchase: "100", pageView: "200", campaignId: "789", status: "ENABLED" },
  ]);
  assert.equal(s.requests[2].options.headers.Authorization, "Bearer " + activationGrant.runToken);
  assert.deepEqual(s.batches.map(r => r.batch.length), [2, 7, 3]);
  assert.equal(s.calls.filter(r => r.query.includes("conversion_action.tag_snippets")).length, 2);
  assert.equal(s.calls.filter(r => r.query.includes("FROM customer ")).length, 2);
  assert.equal(s.state.launch.campaign[0].campaign.status, "ENABLED");
  assert.deepEqual(s.logs, []);
});

test("Ativação no mesmo script · exige a escolha local explícita, etapa conjunta e autorização do servidor", async () => {
  const paused = await singleScript({ first: { ok: true } });
  paused.execute();
  assert.equal(paused.requests.length, 2);
  assert.equal(paused.state.launch.campaign[0].campaign.status, "PAUSED");
  for (const opts of [
    ...[{ autoActivate: undefined }, { autoActivate: false }, { autoActivate: "true" },
      { commercial: false }, { automatic: false }].map(patch => ({ order: { ...sameScriptOrder, ...patch } })),
    { stage: "campaign", order: { ...sameScriptOrder, ...source } }, { stage: "goals" },
  ]) {
    const s = await singleScript(opts);
    assert.throws(s.execute);
    assert.ok(!s.batches.some(r => r.batch.some(op => op.campaignOperation?.update)));
    assert.deepEqual(s.requests.at(-1).body, { ...binding, action: "failed", runToken: activationGrant.runToken });
  }
});

test("Ativação no mesmo script · bloqueia autorização divergente ou conta, meta, tag e orçamento alterados", async () => {
  const changes = [
    state => state.currency = "USD", state => state.customerId = "123-000-0099", state => state.preview = true,
    state => state.customer.currencyCode = "USD", state => state.actions = [goals[1]], state => state.tags = [],
    state => state.launch.campaign[0].campaignBudget.amountMicros = "35000000",
    state => state.launch.ad_group_ad[0].adGroupAd.ad.finalUrls = ["https://outra.exemplo.test/store"],
  ];
  for (const opts of [
    ...[{ customerId: "9999999999" }, { orderId: "ads-outra" }, { campaignId: "101" },
      { campaignId: 789 }, { dailyBudget: 60 }, { dailyBudget: "30" }, { pageViewConversionId: "11" },
      { pageViewLabel: "outro" }].map(patch => ({ grant: { ...activationGrant, ...patch } })),
    ...changes.map(beforeActivation => ({ beforeActivation })),
  ]) {
    const s = await singleScript(opts);
    assert.throws(s.execute);
    assert.deepEqual(s.batches.map(r => r.batch.length), [2, 7]);
    assert.deepEqual(s.requests.map(r => r.body.action), ["start", "finish", "failed"]);
    assert.deepEqual(s.requests[2].body, { ...binding, action: "failed", runToken: activationGrant.runToken });
    assert.equal(s.requests[2].options.headers.Authorization, "Bearer " + activationGrant.runToken);
    assert.deepEqual(s.logs, []);
  }
});

test("Ativação no mesmo script · token inválido ou resposta perdida não repete operações ou comprovantes", async () => {
  for (const patch of [
    ...[ticket, runToken, "x".repeat(42), null].map(value => ({ grant: { ...activationGrant, runToken: value } })),
    { first: new Error(runToken) }, { first: { ok: false, activation: activationGrant } },
    { last: new Error(activationGrant.runToken) }, { last: 503 }, { last: { ok: false } },
  ]) {
    const s = await singleScript(patch);
    assert.throws(s.execute, e => !e.message.includes(activationGrant.runToken));
    const sentActivation = patch.last !== undefined;
    assert.deepEqual(s.batches.map(r => r.batch.length), sentActivation ? [2, 7, 3] : [2, 7]);
    assert.deepEqual(s.requests.map(r => r.body.action), sentActivation ? ["start", "finish", "finish"] : ["start", "finish"]);
    assert.deepEqual(s.logs, []);
  }
  const failed = await singleScript({ beforeActivation: s => s.failed = true, last: 502 });
  assert.throws(failed.execute);
  assert.deepEqual(failed.requests.map(r => r.body.action), ["start", "finish", "failed"]);
  assert.deepEqual(failed.batches.map(r => r.batch.length), [2, 7, 3]);
});

test("Retomada com PageView · somente a ordem automática aprovada pode prescindir do aceite manual", async () => {
  const o = {
    ...sameScriptOrder, ...source, complete: [...source.complete.filter(s => s !== "billing"), "campaign"],
    activationFlow: true, pageViewInstalled: true, campaign: { id: "789", status: "PAUSED" },
  };
  const image = await logo();
  const plan = { ...automaticCampaignPlan(o, image), ...pageTag, campaignId: "789" };
  const script = buildAutomaticAdsScript(o, ticket);
  const sim = simulator({ launch: launchData(plan) });
  const api = connection({ ...session, stage: "activate", plan });
  sim.run(script, api);
  assert.equal(sim.batches.length, 1);
  assert.equal(sim.batches[0].batch.length, 3);
  assert.deepEqual(api.requests.at(-1).body, {
    ...binding, action: "finish", runToken, campaignId: "789", status: "ENABLED", purchase: "100", pageView: "200",
  });
  assert.throws(() => buildAdsScript(o, "campaign", image));
  for (const patch of [
    { autoActivate: false }, { automatic: undefined }, { commercial: false }, { pageViewInstalled: false },
    { activationFlow: false }, { campaign: { id: "789", status: "ENABLED" } }, { campaign: undefined },
    { activationApproval: { ...approvedOrder.activationApproval, campaignId: "321" } },
    { complete: [...o.complete, "activate"] }, ...["goals","campaign"].map(k => ({ complete: o.complete.filter(x => x !== k) })),
  ]) {
    assert.throws(() => buildAutomaticAdsScript({ ...o, ...patch }, ticket));
    assert.throws(() => automaticCampaignPlan({ ...o, ...patch }, image));
  }
});

test("Metas · reaproveita PageView primária como secundária sem duplicá-la ou alterar a Compra", async () => {
  const plan = automaticCampaignPlan(beforeGoals, await logo());
  const script = buildAutomaticAdsScript(beforeGoals, ticket);
  for (const hasPurchase of [true, false]) {
    const page = { ...goals[1], primaryForGoal: true, name: "Visita existente" };
    const s = simulator({ actions: [...(hasPurchase ? [{ ...goals[0] }] : []), page] });
    const api = connection({ ...session, stage: "both", plan });
    s.run(script, api);
    const ops = s.batches[0].batch.map(op => op.conversionActionOperation);
    assert.deepEqual(ops.filter(op => op.update), [{
      update: { resourceName: goals[1].resourceName, primaryForGoal: false }, updateMask: "primary_for_goal",
    }]);
    assert.deepEqual(ops.filter(op => op.create).map(op => [op.create.category, op.create.primaryForGoal]),
      hasPurchase ? [] : [["PURCHASE", true]]);
    assert.deepEqual(page, { ...goals[1], name: "Visita existente" });
    assert.equal(s.state.actions.length, 2);
    assert.deepEqual(api.requests[1].body, {
      ...binding, action: "finish", runToken, purchase: "100", pageView: "200", ...pageTag, campaignId: "789", status: "PAUSED",
    });
    s.run(buildAdsScript(order, "goals"));
    assert.equal(s.batches.length, 2);
    assert.equal(s.calls.filter(call => call.query.includes("conversion_action.tag_snippets")).length, 1);
  }
});

test("Metas · mudança de PageView sem confirmação não permite criar ou ativar campanha", async () => {
  const image = await logo();
  const page = { ...goals[1], primaryForGoal: true };
  for (const patch of [{ failed: true }, { ignoreUpdate: true }]) {
    const s = simulator({ ...patch, actions: [goals[0], { ...page }] });
    const api = connection({ ...session, stage: "both", plan: automaticCampaignPlan(beforeGoals, image) });
    assert.throws(() => s.run(buildAutomaticAdsScript(beforeGoals, ticket), api));
    assert.deepEqual(s.batches.map(item => item.batch.length), [1]);
    assert.deepEqual(api.requests.map(item => item.body.action), ["start", "failed"]);
    assert.deepEqual(s.state.campaigns, []);
    assert.ok(s.calls.every(call => !call.query.includes("conversion_action.tag_snippets")));
  }
  const preview = simulator({ preview: true, actions: [goals[0], { ...page }] });
  preview.run(buildAdsScript(order, "goals"));
  assert.deepEqual(preview.batches, []);
  for (const stage of ["campaign", "activate"]) {
    const o = stage === "activate" ? approvedOrder : source;
    const plan = { ...automaticCampaignPlan(o, image), campaignId: "789", ...pageTag };
    const s = simulator({ actions: [goals[0], { ...page }] });
    const api = connection({ ...session, stage, plan });
    assert.throws(() => s.run(buildAutomaticAdsScript(o, ticket), api));
    assert.deepEqual(s.batches, []);
    assert.deepEqual(api.requests.map(item => item.body.action), ["start", "failed"]);
  }
});
