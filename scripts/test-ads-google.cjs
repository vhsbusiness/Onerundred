// Testes isolados. As credenciais são fictícias e todo fetch é interceptado.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const hook = require("node:module").registerHooks({
  resolve(name, context, next) {
    if (name === "server-only") return { url: "data:text/javascript,export%20{};", shortCircuit: true };
    return next(name === "./errors" || name.startsWith("./ads-copy") ? name + ".ts" : name, context);
  },
});
const { googleConfigured, checkGoogleAccount, ensureGoogleGoals, createPausedCampaign } = require("../src/lib/ads-google.ts");
const { campaignCopy, videoCampaign } = require("../src/lib/ads-copy.ts");
const { homeCopy } = require("../src/lib/ads-copy-home.ts");
const { practiceCopy } = require("../src/lib/ads-copy-practice.ts");
const { observationCopy } = require("../src/lib/ads-copy-observation.ts");
hook.deregister();

const customerId = "1234567890";
const base = "customers/" + customerId;
const secret = "test-not-a-secret";
const input = {
  customerId, product: "Camisa", country: "AU", url: "https://ofertas.example.com/camisa",
  videoId: "A1b2c3d4e_5", logoUrl: "123", title: "Camisa", description: "Algodão", orderId: "tarefa-1",
  business: "Exemplo", dailyBudget: 30,
};
async function logo(width = 128, height = width) {
  const data = await sharp({ create: { width, height, channels: 3, background: "white" } }).png().toBuffer();
  return "data:image/png;base64," + data.toString("base64");
}

const originalFetch = global.fetch;
let account, calls, goals, campaigns, active, failure, minimum;
const actions = [
  { resourceName: base + "/conversionActions/11", category: "PURCHASE", primaryForGoal: true },
  { resourceName: base + "/conversionActions/22", category: "PAGE_VIEW", primaryForGoal: false },
].map(goal => ({ ...goal, status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ownerCustomer: base }));
const mutations = () => calls.filter(call => call.url.endsWith(":mutate"));
const writes = () => mutations().filter(call => !call.body.validateOnly);
beforeEach(() => {
  Object.assign(process.env, {
    GOOGLE_ADS_CUSTOMER_IDS: customerId, GOOGLE_ADS_LOGIN_CUSTOMER_ID: "2345678901",
    GOOGLE_ADS_CLIENT_ID: "client", GOOGLE_ADS_CLIENT_SECRET: secret,
    GOOGLE_ADS_REFRESH_TOKEN: "refresh",
  });
  calls = [];
  goals = structuredClone(actions);
  campaigns = [];
  active = false;
  minimum = "10000000";
  failure = null;
  account = { id: customerId, descriptiveName: "Teste", status: "ENABLED", currencyCode: "BRL", manager: false,
    conversionTrackingSetting: { googleAdsConversionCustomer: base } };
  global.fetch = async (url, options) => {
    if (url === "https://oauth2.googleapis.com/token") {
      calls.push({ url, options });
      return Response.json({ access_token: "test-oauth", token_type: "Bearer" });
    }
    const body = JSON.parse(options.body);
    calls.push({ url, body, options });
    if (url.endsWith(":search")) {
      const rows = results => Response.json({ results });
      if (body.query.includes("FROM customer ")) return rows([{ customer: account }]);
      if (body.query.includes("FROM conversion_action ")) return rows(goals.map(conversionAction => ({ conversionAction })));
      if (body.query.includes("FROM campaign ")) {
        if (body.query.includes("LIKE")) return rows(campaigns.map(campaign => ({ campaign })));
        return rows(active ? [{ campaign: { id: "17" } }] : []);
      }
      if (body.query.includes("FROM geo_target_constant ")) return rows([{ geoTargetConstant: {
        resourceName: "geoTargetConstants/2036", targetType: "Country", countryCode: "AU", status: "ENABLED",
      } }]);
      if (body.query.includes("FROM currency_constant ")) return rows([{ currencyConstant: {
        code: "BRL", demandGenInfo: { minimumBudgetPerDayMicros: minimum },
      } }]);
      if (body.query.includes("FROM asset ")) return rows([{ asset: { resourceName: base + "/assets/123",
        type: "IMAGE", imageAsset: { mimeType: "IMAGE_PNG", fullSize: { widthPixels: "128", heightPixels: "128" } } } }]);
    }
    if (url.endsWith(":mutate")) {
      if (failure) return failure(body);
      if (body.validateOnly) return Response.json({});
      if (url.endsWith("conversionActions:mutate")) {
        goals = structuredClone(actions);
        return Response.json({ results: body.operations.map(op => goals.find(g => g.category === op.create.category)) });
      }
      const name = body.mutateOperations.find(op => op.campaignOperation).campaignOperation.create.name;
      campaigns.push({ id: "12345", name, status: "PAUSED", advertisingChannelType: "DEMAND_GEN" });
      return Response.json({ mutateOperationResponses: body.mutateOperations.map(op => op.campaignOperation
        ? { campaignResult: { resourceName: base + "/campaigns/12345" } } : {}) });
    }
    throw Error("Requisição inesperada");
  };
});
afterEach(() => { global.fetch = originalFetch; });

test("somente contas autorizadas e habilitadas em BRL", async () => {
  assert.equal(googleConfigured(), true);
  await assert.rejects(checkGoogleAccount("1111111111"));
  await assert.rejects(checkGoogleAccount("1234567890/../../"));
  assert.equal(calls.length, 0);
  assert.deepEqual(await checkGoogleAccount("123-456-7890"), { name: "Teste", currency: "BRL" });
  for (const { url, options } of calls) {
    assert.equal(options.redirect, "error");
    if (url.includes("oauth2")) continue;
    assert.ok(url.startsWith("https://googleads.googleapis.com/v26/" + base + "/"));
    assert.equal(options.headers["developer-token"], undefined);
    assert.equal(options.headers["login-customer-id"], "2345678901");
    assert.equal(options.headers.Authorization, "Bearer test-oauth");
  }
  const initial = account;
  for (const bad of [{ id: "123" }, { currencyCode: "USD" }, { manager: true }, { status: "CANCELED" }]) {
    account = { ...initial, ...bad };
    await assert.rejects(checkGoogleAccount(customerId));
  }
  delete process.env.GOOGLE_ADS_REFRESH_TOKEN;
  assert.equal(googleConfigured(), false);
  await assert.rejects(checkGoogleAccount(customerId));
  assert.equal(writes().length, 0);
});

test("reutiliza ações compatíveis e impede conflitos, alterações de contas compartilhadas e duplicações", async () => {
  const resources = await ensureGoogleGoals(customerId);
  assert.equal(resources.purchase, goals[0].resourceName);
  assert.equal(resources.pageView, goals[1].resourceName);
  goals[1].primaryForGoal = true;
  await assert.rejects(ensureGoogleGoals(customerId));
  goals = [];
  active = true;
  await assert.rejects(ensureGoogleGoals(customerId));
  active = false;
  account.conversionTrackingSetting.googleAdsConversionCustomer = "customers/7777777777";
  await assert.rejects(ensureGoogleGoals(customerId));
  assert.equal(mutations().length, 0);
});

test("valida e cria apenas ações web ausentes, sem conversões sintéticas", async () => {
  goals = [];
  await ensureGoogleGoals(customerId);
  await ensureGoogleGoals(customerId);
  assert.equal(mutations().length, 2);
  assert.equal(writes().length, 1);
  const { url, body } = writes()[0];
  assert.ok(url.endsWith("/conversionActions:mutate"));
  assert.equal(body.partialFailure, false);
  assert.deepEqual(body.operations.map(op => [op.create.type, op.create.category, op.create.primaryForGoal]),
    [["WEBPAGE", "PURCHASE", true], ["WEBPAGE", "PAGE_VIEW", false]]);
  assert.deepEqual(mutations()[0].body, { ...body, validateOnly: true });
});

test("orçamento fixo, vídeos, textos, URLs e PNG validados antes da API", async () => {
  for (const change of [
    { dailyBudget: 31 }, { country: "ABC" }, { url: "http://loja.test" }, { url: "https://a@b.test" },
    { title: "x".repeat(41) }, { business: "x".repeat(26) }, { videoId: "fake" },
    { logoUrl: "https://127.0.0.1/logo" }, { logoUrl: "customers/2222222222/assets/123" },
    { logoUrl: "data:image/png;base64,AAAA" }, { logoUrl: await logo(100) }, { logoUrl: await logo(130, 150) },
  ]) await assert.rejects(createPausedCampaign({ ...input, ...change }));
  assert.equal(calls.length, 0);
});

test("cria uma campanha pausada em lote atômico, apenas no YouTube, com meta e teto verificados", async () => {
  const data = { ...input, logoUrl: await logo() };
  const result = await createPausedCampaign(data);
  assert.equal(result.id, "12345");
  assert.equal(new URL(result.url).hostname, "ads.google.com");
  assert.deepEqual(await createPausedCampaign(data), result);
  await assert.rejects(createPausedCampaign({ ...data, title: "Outro" }));
  assert.equal(writes().length, 1);
  const { url, body } = writes()[0];
  assert.ok(url.endsWith("/googleAds:mutate"));
  assert.equal(body.partialFailure, false);
  assert.deepEqual(mutations()[0].body, { ...body, validateOnly: true });
  const ops = body.mutateOperations;
  const create = type => ops.find(op => op[type])[type].create;
  assert.equal(create("campaignBudgetOperation").amountMicros, "30000000");
  assert.equal(create("campaignBudgetOperation").explicitlyShared, false);
  assert.equal(create("campaignOperation").status, "PAUSED");
  assert.equal(create("campaignOperation").advertisingChannelType, "DEMAND_GEN");
  const selected = create("adGroupOperation").demandGenAdGroupSettings.channelControls.selectedChannels;
  assert.deepEqual(Object.keys(selected).filter(k => selected[k]).sort(), ["youtubeInFeed", "youtubeInStream", "youtubeShorts"]);
  assert.equal(create("adGroupCriterionOperation").location.geoTargetConstant, "geoTargetConstants/2036");
  const assets = ops.flatMap(op => op.assetOperation ? [op.assetOperation.create] : []);
  assert.ok(assets.some(a => a.imageAsset?.data === data.logoUrl.split(",")[1]));
  assert.ok(assets.some(a => a.youtubeVideoAsset?.youtubeVideoId === data.videoId));
  const ad = create("adGroupAdOperation").ad;
  assert.deepEqual(ad.finalUrls, [data.url]);
  assert.equal(ad.demandGenVideoResponsiveAd.businessName.text, "Example");
});

test("permite recurso de logo existente, confere mínimo BRL e não repete gravação ambígua", async () => {
  minimum = "31000000";
  await assert.rejects(createPausedCampaign(input));
  assert.equal(mutations().length, 0);
  minimum = "10000000";
  failure = () => Response.json({ error: { message: secret } }, { status: 403 });
  await assert.rejects(createPausedCampaign(input), err => !err.message.includes(secret));
  assert.equal(writes().length, 0);
  failure = body => {
    if (body.validateOnly) return Response.json({});
    throw Error(secret);
  };
  await assert.rejects(createPausedCampaign(input), err => !err.message.includes(secret));
  assert.equal(writes().length, 1);
  assert.equal(writes()[0].body.mutateOperations.filter(op => op.assetOperation).length, 1);
});

test("evita dupla gravação em chamadas simultâneas", async () => {
  goals = [];
  const conversions = await Promise.allSettled([ensureGoogleGoals(customerId), ensureGoogleGoals(customerId)]);
  assert.deepEqual(conversions.map(r => r.status), ["fulfilled", "rejected"]);
  assert.equal(writes().length, 1);
  const orders = await Promise.allSettled([createPausedCampaign(input), createPausedCampaign(input)]);
  assert.deepEqual(orders.map(r => r.status), ["fulfilled", "rejected"]);
  assert.equal(writes().length, 2);
  assert.ok(writes()[1].body.mutateOperations.every(op =>
    Object.values(op).every(v => !v.create.status || v.create.status === "PAUSED")));
});

test("não cria campanhas com ações de conversão incertas nem altera campanhas veiculadas", async () => {
  goals.push(goals[0]);
  await assert.rejects(createPausedCampaign(input));
  goals = structuredClone(actions);
  await createPausedCampaign(input);
  campaigns[0].status = "ENABLED";
  await assert.rejects(createPausedCampaign(input));
  assert.equal(writes().length, 1);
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

test("Google Ads · o fluxo REST também envia 15 textos distintos para vídeo e prioriza conversões",async()=>{
  await createPausedCampaign({...input, url:"https://shop.veldraston.shop/store",modelId:"fotografia-noturna",title:"Let the light define the scene"});
  const ops=writes()[0].body.mutateOperations;
  const ad=ops.find(op=>op.adGroupAdOperation).adGroupAdOperation.create.ad.demandGenVideoResponsiveAd;
  assert.equal(ad.businessName.text,"Veldraston");
  assertCopy(ad);
  assert.deepEqual(ops.find(op=>op.campaignOperation).campaignOperation.create.maximizeConversions,{});
});

test("Google Ads · 40 páginas do Easefy têm 15 textos próprios, distintos e dentro dos limites", () => {
  const models = ["polos","ceramica","jardim","cafe","trilha","mesa","luz","papel","linho","discos","cha","oficina","mar","flores","pao","camera","cadeira","movimento","leitura","viagem","escritorio","bicicleta","temperos","massas","frutas","bordado","aquarela","costura","varanda","arquitetura","relogio","terrario","piquenique","mapas","organizacao","chuva","desenho","fotografia-noturna","cestos","caminhada-urbana"];
  const catalog = { ...homeCopy, ...practiceCopy, ...observationCopy };
  assert.deepEqual(Object.keys(catalog).sort(), models.sort());
  for (const [modelId, lines] of Object.entries(catalog)) {
    assert.equal(lines.length, 15, modelId);
    const copy = campaignCopy({ domain: "learn.exemplo.com.br", title: lines[0], description: "Texto cortado…", modelId });
    assert.equal(copy.business, "Exemplo");
    assert.deepEqual([...copy.headlines, ...copy.longHeadlines, ...copy.descriptions], lines, modelId);
    assert.ok(copy.headlines.some(h => h.length <= 30));
    assert.ok(copy.longHeadlines.every(h => h.length > 40));
    const plan = videoCampaign({ ...input, modelId, title: lines[0], description: "Texto cortado…" });
    assertCopy(plan.creative);
  }
});

test("Google Ads · modelos novos usam textos da página, respeitam edição e preservam o país da ordem", () => {
  const source = { ...input, modelId: "novo-tema", domain: "learn.meu-site.com.br", title: "A new guide", description: "A guide to photography." };
  const preview = campaignCopy(source);
  assert.equal(preview.headlines[0],source.title);
  assert.equal(preview.descriptions[0],source.description);
  assert.equal(preview.business, "Meu-Site");
  const data = { ...source, country: "UK", url: "https://" + source.domain + "/store" };
  const plan = videoCampaign(data);
  assert.equal(data.country, "UK");
  assert.equal(plan.country, "GB");
  assert.deepEqual(plan.creative.headlines.map(h => h.text),preview.headlines);
  assertCopy(plan.creative);
  assertCopy(videoCampaign({ ...data, modelId: "__proto__", title: "a".repeat(39)+"…", description:"Incomplete…" }).creative);
  const edited = videoCampaign({ ...data, title:"Updated guide" });
  assert.notEqual(edited.name,plan.name);
  assert.equal(edited.marker,plan.marker);
});
