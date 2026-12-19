// Plano local de preenchimento dos botões.
/* eslint-disable @typescript-eslint/no-require-imports -- Teste CommonJS autônomo do Node 24. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const hook = require("node:module").registerHooks({
  resolve(name, context, next) {
    if (name === "server-only") return { url: "data:text/javascript,export%20{};", shortCircuit: true };
    return next(name === "./errors" || name.startsWith("./ads-copy") ? name + ".ts" : name, context);
  },
});
const { automaticCampaignPlan, pngData } = require("../src/lib/ads-button-plan.ts");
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
async function logo(width = 128, height = width) {
  const png = await sharp({ create: { width, height, channels: 3, background: "black" } }).png().toBuffer();
  return "data:image/png;base64," + png.toString("base64");
}


test("Plano dos botões · nome estável, Reino Unido, 15 textos e nenhuma credencial",async()=>{
  const image=await logo();
  const source={...order,country:"UK",profileNo:"115"};
  const plan=automaticCampaignPlan(source,image);
  assert.equal(plan.country,"GB");
  assert.deepEqual(plan,automaticCampaignPlan(source,image));
  assert.equal(plan.purchase,"100");
  assert.equal(plan.pageView,"200");
  for(const field of ["headlines","longHeadlines","descriptions"]) assert.equal(plan.creative[field].length,5);
  assert.doesNotMatch(JSON.stringify(plan),/privado|ticket|function main|AdsApp/);
  assert.ok(plan.logo===pngData(image));
});
test("Plano dos botões · rejeita dados trocados, logo inválido e pagamento pendente sem autorização",async()=>{
  const image=await logo();
  const source={...order,profileNo:"115"};
  for(const extra of [{profileNo:"-1"},{customerId:""},{id:"qualquer"},{pageView:"100"},{purchase:"0"},{domain:"test"},{videoId:"abc"},{page:{link:"https://example.com/store"}},{complete:["video","goals"]}])
    assert.throws(()=>automaticCampaignPlan({...source,...extra},image));
  for(const bad of [undefined,"https://example.com/image",await logo(128,129),await logo(126),image.slice(0,-4)]) assert.throws(()=>pngData(bad));
});
