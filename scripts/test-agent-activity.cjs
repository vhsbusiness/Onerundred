// Estado e etapa da órbita usam somente trabalhos confirmados. Nenhuma chamada de rede.
/* eslint-disable @typescript-eslint/no-require-imports -- Teste CommonJS autônomo do Node 24. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { registerHooks } = require("node:module");
const { readFileSync } = require("node:fs");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");
const hook = registerHooks({
  resolve(name, context, next) {
    if (name === "@/lib/agent-activity") return next(require.resolve("../src/lib/agent-activity.ts"), context);
    return next(["./ads-types", "./agent-types"].includes(name) ? name + ".ts" : name, context);
  },
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    return { source: outputText, shortCircuit: true, format: "commonjs" };
  },
});
const { AgentSummary, TaskProgress } = require("../src/components/agents/AgentProgress.tsx");
const { activityFor, agentPanels } = require("../src/lib/agent-activity.ts");
hook.deregister();
/* eslint-enable @typescript-eslint/no-require-imports */

function task(id, status, options = {}) {
  return { id, status, title: "Ordem", message: "", ...activityFor(id, status, JSON.stringify(options)) };
}
const channel = { profileNo: "115", complete: ["brief","account","page","dns","publish"], channelTask: {} };
const clip = { ...channel, complete: [...channel.complete,"channel"] };
const idle = { offers:false, colors:false, ads:false };

test("canal, vídeo e falha do MP4 distinguem duas ordens pendentes sem expor dados privados", () => {
  const a = task("ads-a", "ads", channel);
  const b = task("ads-b", "ads", { ...clip, uploadPending:true, page:{prompt:"roteiro-privado"} });
  assert.equal(a.activity.state, "waiting");
  assert.match(a.activity.stage, /6 de 10.*Criar canal/);
  assert.equal(b.activity.state, "issue");
  assert.match(b.activity.stage, /7 de 10.*MP4/);
  assert.doesNotMatch(JSON.stringify(b), /roteiro-privado/);
  assert.deepEqual(agentPanels([a,b], [], false).working, idle);
  for (const videoFailure of ["rejected", "uncertain"]) {
    assert.equal(task("ads-b", "ads", { ...clip, videoFailure }).activity.state, "issue");
  }
  const ready = task("ads-b","ads",{ ...clip, mp4Ready:true });
  assert.equal(ready.activity.state,"waiting");
  assert.match(ready.activity.stage,/YouTube/);
});

test("a órbita continua girando enquanto o Google Ads confere o DNS, até a próxima ação humana", () => {
  const order = { ...channel, automatic: true, complete: channel.complete.slice(0,-1) };
  const poll = task("ads-poll", "ads", { ...order, poll: "publish" });
  const waiting = task("ads-channel", "ads", channel);
  const issue = task("ads-issue", "ads", { ...clip, videoFailure: "uncertain" });
  const tasks = [waiting, issue, poll];
  const panels = agentPanels(tasks, [], false);
  assert.deepEqual(panels.working, { ...idle, ads: true });
  assert.equal(panels.ads[0].id, poll.id);
  assert.match(render(AgentSummary, { tasks: panels.ads }), /Trabalhando.*5 de 10.*Domínio e publicação/);
  assert.match(render(TaskProgress, { task: poll }), /5 de 10.*Domínio e publicação.*Aguardando serviço/);
  assert.deepEqual(agentPanels(tasks, [], true).working, idle);
  assert.deepEqual(agentPanels([waiting, issue], [], false).working, idle);
  assert.deepEqual(agentPanels([task("ads-timeout", "ads", order)], [], false).working, idle);
});

test("a órbita distingue execução simultânea de filas e pausas", () => {
  const tasks = [
    ...["draft","queued","waiting","review","attention","done","uncertain","error"].map(s=>task(s,s)),
    task("ads-queue","adsQueued",clip),task("ads-b","ads",channel),
  ];
  assert.deepEqual(agentPanels(tasks,[],false).working,idle);
  const busy = task("ads-clip","adsBusy",{...clip,uploadPending:true});
  assert.equal(busy.activity.state,"working");
  assert.deepEqual(agentPanels([...tasks,busy],[],false).working,{...idle,ads:true});
  for (const status of ["running","generating"]) {
    const active=[...tasks,task("offer",status),busy];
    assert.deepEqual(agentPanels(active,[],false).working,{...idle,offers:true,ads:true});
    assert.deepEqual(agentPanels(active,[],true).working,idle);
  }
});

test("cores só trabalham durante o cálculo, não por existir sugestão salva ou rascunho", () => {
  const a=task("a","draft",{ colors:{order:["img"],avatar:"img",detail:"img"},giftId:"gift",imageIds:["img","gift"] });
  const b=task("b","draft");
  const tasks=[a,b];
  const normal=agentPanels(tasks,[],false);
  assert.deepEqual(normal.working,idle);
  assert.equal(normal.colors.find(t=>t.id==="a").activity.state,"ready");
  const analyzing=agentPanels(tasks,[{agent:"colors",cardId:"b"}],false);
  assert.deepEqual(analyzing.working,{...idle,colors:true});
  assert.equal(analyzing.colors[0].id,"b");
  assert.match(analyzing.colors[0].activity.stage,/cores/);
  assert.deepEqual(agentPanels(tasks,[{agent:"ads"}],false).working,{...idle,ads:true});
  assert.deepEqual(agentPanels(tasks,[],false).working,idle);
});

test("opções incompletas não quebram a consulta nem promovem uma ordem parada", () => {
  for (const options of ["","null","{", "{}", "[]"]) {
    const result=activityFor("ads-a","ads",options);
    assert.equal(result.activity.state,"issue");
  }
  assert.equal(activityFor("ads-a","done","").activity.state,"done");
});

function render(Component, props) {
  return renderToStaticMarkup(createElement(Component, props)).replace(/<[^>]+>/g, " ");
}

test("painel do Google Ads mostra o que cada ordem aguarda e qual está em execução", () => {
  const waiting = task("ads-channel", "ads", channel);
  const issue = task("ads-issue", "ads", { ...clip, videoFailure: "uncertain" });
  const running = task("ads-working", "adsBusy", clip);
  assert.match(render(AgentSummary, { tasks: [waiting, issue] }), /Em espera.*2 tarefas pendentes/);
  assert.match(render(TaskProgress, { task: waiting }), /6 de 10.*Criar canal.*Sua vez/);
  assert.match(render(TaskProgress, { task: issue }), /7 de 10.*MP4.*Revisar/);
  const { ads } = agentPanels([waiting, issue, running], [], false);
  assert.equal(ads[0].id, running.id);
  assert.match(render(AgentSummary, { tasks: ads }), /Trabalhando.*7 de 10.*MP4/);
  assert.match(render(TaskProgress, { task: running }), /7 de 10.*MP4.*Trabalhando/);
  assert.doesNotMatch(render(AgentSummary, { tasks: ads, offline: true }), /Trabalhando/);
  assert.match(render(TaskProgress, { task: running, offline: true }), /Sem conexão/);
});

test("operador e subagente distinguem revisão, elaboração, análise e paleta salva", () => {
  const colorPlan = { order: ["img"], avatar: "img", detail: "img" };
  const review = task("a", "review", { imageIds: ["img", "gift"], giftId: "gift", colors: colorPlan });
  const draft = task("b", "draft");
  const { offers, colors } = agentPanels([draft, review], [{ agent: "colors", cardId: draft.id }], false);
  assert.match(render(AgentSummary, { tasks: offers }), /Em espera/);
  assert.match(render(TaskProgress, { task: offers[0] }), /Confirmar geração.*Sua vez/);
  assert.match(render(TaskProgress, { task: offers[1] }), /Dados da oferta.*Rascunho/);
  assert.match(render(AgentSummary, { tasks: colors }), /Trabalhando.*Analisando cores/);
  assert.match(render(TaskProgress, { task: colors[1] }), /Cores e posições salvas.*Pronto/);
  assert.match(render(AgentSummary, { tasks: [] }), /Em espera.*Nenhuma tarefa pendente/);
});

test("retomada do AdsPower mantém a órbita ligada entre as tentativas e termina se o prazo expira", () => {
  const order = { ...clip, complete: [...clip.complete, "video"], automatic: true, executionRequested: true };
  const active = { ...idle, ads: true };
  for (const offset of [30_000, -5_000]) {
    const retry = task("ads-retry", "ads", { ...order, retryAt: Date.now() + offset });
    assert.deepEqual(agentPanels([retry], [], false).working, active);
    assert.match(render(AgentSummary, { tasks: [retry] }), /Trabalhando.*8 de 10.*AdsPower/);
    assert.deepEqual(agentPanels([retry], [], true).working, idle);
  }
  for (const retryAt of [Date.now() - 120_000, "inválido", null, Date.now() + 86400_000]) {
    const stale = task("ads-stale", "ads", { ...order, retryAt });
    assert.deepEqual(agentPanels([stale], [], false).working, idle);
  }
  const failure = task("ads-failed", "ads", { ...order, retryAt: Date.now() + 30_000, executionError: true });
  assert.deepEqual(agentPanels([failure], [], false).working, idle);
});
