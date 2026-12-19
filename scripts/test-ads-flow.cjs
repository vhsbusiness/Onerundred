/* eslint-disable @typescript-eslint/no-require-imports */
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {runButtons}=require("./adspower-flow.cjs");
const goals={purchase:"101",pageView:"102",pageViewConversionId:"123456789",pageViewLabel:"abc-123"};
const active={status:"ENABLED",campaignId:"321"};
const pause={...active,status:"PAUSED"};
function setup(overrides={}) {
  const log=[];
  const plan={dailyBudget:30,autoActivate:true,customerId:"1234567890",...overrides.plan};
  const start={stage:"both",customerId:"1234567890",orderId:"ads-example",plan,...overrides.start};
  const ui={check:async()=>true};
  const actions={
    ensureGoals:async()=>{log.push("goals");return goals},
    createCampaign:async(_,p)=>{log.push("create");assert.equal(p.autoActivate,plan.autoActivate);return active},
    activateCampaign:async(_,p)=>{log.push("activate");assert.equal(p.campaignId,"321");return active},
    ...overrides.actions
  };
  const post=async(action,data)=>{
    log.push(action);
    assert.ok(!data.runToken&&!data.ticket);
    if(action==="buttonsGoals"){assert.deepEqual(data,goals);return {ok:true,installed:true,autoActivate:plan.autoActivate,...overrides.gate}}
    if(action==="finish"&&data.status==="PAUSED")return {ok:true,activation:{...goals,customerId:start.customerId,orderId:start.orderId,campaignId:"321",dailyBudget:30,...overrides.activation}};
    return {ok:true};
  };
  return {log,go:()=>runButtons(ui,start,post,actions)};
}
test("Botões do perfil · a publicação sucede a tag confirmada",async()=>{
  const {log,go}=setup();
  await go();
  assert.deepEqual(log.filter(x=>x!=="buttonsProgress"),["goals","buttonsGoals","create","finish"]);
});
test("Botões do perfil · falha no domínio ou aumento de orçamento impede a campanha",async()=>{
  for(const overrides of [{gate:{installed:false}},{gate:{autoActivate:false}},{plan:{dailyBudget:31}},{plan:{purchase:"103"}}]){
    const {log,go}=setup(overrides);
    await assert.rejects(go());
    assert.ok(!log.includes("create")&&!log.includes("activate"));
  }
});
test("Botões do perfil · ativação após pausa exige prova da mesma campanha",async()=>{
  for(const activation of [{},{campaignId:"777"},{pageViewLabel:"outro"},{dailyBudget:40}]){
    const {go,log}=setup({activation,actions:{createCampaign:async()=>pause}});
    if(Object.keys(activation).length){await assert.rejects(go());assert.ok(!log.includes("activate"))}
    else{await go();assert.equal(log.filter(x=>x==="activate").length,1)}
  }
});
test("Botões do perfil · retomada confere PageView e nunca recria a campanha",async()=>{
  for(const label of [goals.pageViewLabel,"outra"]){
    const {go,log}=setup({start:{stage:"activate"},plan:{...goals,pageViewLabel:label,campaignId:"321"}});
    if(label===goals.pageViewLabel)await go();
    else await assert.rejects(go());
    assert.ok(!log.includes("create"));
    assert.equal(log.includes("activate"),label===goals.pageViewLabel);
  }
});
