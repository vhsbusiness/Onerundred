// A execução ocorre em contexto isolado com AdsApp e Logger locais. Nenhum serviço real.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const sharp = require("sharp");
const hook = require("node:module").registerHooks({
  resolve(name, context, next) {
    if (name === "server-only") return { url: "data:text/javascript,export%20{};", shortCircuit: true };
    return next(name === "./errors" || name.startsWith("./ads-copy") ? name + ".ts" : name, context);
  },
});
const { buildAdsScript } = require("../src/lib/ads-script.ts");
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

function simulator(overrides = {}) {
  const state = {
    preview: false, customer: { id: order.customerId, status: "ENABLED", manager: false, currencyCode: "BRL",
      conversionTrackingSetting: { googleAdsConversionCustomer: account } },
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
      if (query.includes("FROM customer ")) rows = [{ customer: state.customer }];
      else if (query.includes("FROM conversion_action ")) rows = state.actions.map(conversionAction => ({ conversionAction }));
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
      return batch.map(op => {
        const campaign = op.campaignOperation?.create, action = op.conversionActionOperation?.create;
        if (campaign && !state.failed) state.campaigns.push({
          campaign: { ...campaign, id: "789", resourceName: account + "/campaigns/789" },
          campaignBudget: { amountMicros: "30000000" },
        });
        const goal = goals.find(g => g.category === action?.category);
        if (goal && !state.failed) state.actions.push({ ...goal, ...action });
        return { isSuccessful: () => !state.failed, getResourceName: () => goal?.resourceName || account + "/campaigns/789" };
      });
    },
  };
  function run(script) {
    vm.runInNewContext(script + "\nmain();", { AdsApp: app, Logger: { log: s => logs.push(s) } },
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
    { actions: [{ ...goals[1], primaryForGoal: true }] },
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
