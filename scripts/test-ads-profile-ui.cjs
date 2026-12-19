// Exercita os componentes reais sem conectar AdsPower, Google ou banco de dados.
"use strict";
/* eslint-disable @typescript-eslint/no-require-imports -- Teste CommonJS do Node 24. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");
const types = require("../src/lib/ads-types.ts");

const binding = { cardId: "ads-test", profileNo: "115", customerId: "1234567890" };
const reservation = { ...binding, ticket: "ticket-de-teste" };
const campaign = { id: "10", url: "https://example.org/campaign", status: "PAUSED" };
const reply = { opened: true, submitted: true, profileNo: binding.profileNo, customerId: binding.customerId };
const order = {
  ...binding, id: binding.cardId, automatic: true, executionRequested: true, country: "UK",
  domain: "example.org", page: { link: "https://example.org/store" }, complete: [], product: "Teste",
};
const compiled = new Map();
function load(name, mocks, fetch) {
  if (!compiled.has(name)) {
    const source = readFileSync(resolve(__dirname, "../src/components", name + ".tsx"), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    compiled.set(name, new Function("exports", "require", "fetch", "FormData", outputText));
  }
  const out = {};
  compiled.get(name)(out, id => mocks[id] ?? require(id), fetch, Map);
  return out;
}
function find(node, predicate) {
  if (Array.isArray(node)) return node.map(n => find(n, predicate)).find(Boolean);
  if (!node?.props) return;
  return predicate(node) ? node : find(node.props.children, predicate);
}

// Hooks mínimos para repetir montagem/limpeza do StrictMode e disparar eventos.
function fixture(step, changes = {}, status = "ads", connector = async () => Response.json(reply)) {
  const view = { status, order: { ...order, ...changes }, message: "", version: "v1" };
  const posts = [], gets = [], requests = [], effects = [], state = [];
  let index = 0, closed = 0;
  const react = {
    useState(initial) {
      const i = index++;
      if (!(i in state)) state[i] = initial;
      return [state[i], value => { state[i] = value; }];
    },
    useRef(value) { return state[index++] ??= { current: value }; },
    useCallback: fn => fn, useEffect: fn => effects.push(fn), useId: () => "dialog", useEffectEvent: fn => fn,
  };
  const http = {
    get: async url => { gets.push(url); return url.includes("?") ? view : { domains: [], models: [], branches: [] }; },
    post: async (url, body) => {
      posts.push({ url, body });
      return body.action === "prepareRun" ? reservation : view;
    },
  };
  const mocks = {
    react, "@/lib/client": { http }, "@/components/ui/ConfirmProvider": { notify() {} },
    "@/lib/ads-types": { ...types, nextStep: () => step },
    "./agent-requests": { trackRequest: (_, run) => run() },
    "./AdsModal.css": {}, "./AdsVideo": {}, "./AdsDomains": {}, "./AgentProgress": {},
    "./DeleteAdsOrder": { DeleteAdsOrder: () => null },
  };
  const fetch = (url, options) => {
    requests.push({ url, options });
    return connector();
  };
  const profile = mocks["./AdsProfile"] = load("agents/AdsProfile", mocks, fetch);
  const { Modal } = mocks["@/components/ui/Modal"] = load("ui/Modal", mocks, fetch);
  const { AdsModal } = load("agents/AdsModal", mocks, fetch);
  function render(fn, props) {
    index = effects.length = 0;
    return fn(props);
  }
  const modal = () => render(AdsModal, { initialId: order.id, onChanged() {}, onClose() { closed++; } });
  return {
    posts, gets, requests, effects, modal, view,
    list: onChanged => render(AdsModal, { campaigns: [{ id: order.id, title: order.product }], onChanged }),
    profile: () => render(profile.ProfileAction, { view, step }),
    async detail() {
      modal();
      effects[0]();
      await wait(0);
      return modal();
    },
    closeX(node) {
      const dialog = Modal(node.props);
      find(dialog, n => n.props["aria-label"] === "Fechar").props.onClick();
      assert.equal(closed, 1);
    },
  };
}

test("o X fecha durante um envio e na espera pelo DNS", async () => {
  const dns = fixture("publish", { poll: "publish" }, "adsBusy");
  dns.closeX(await dns.detail());
  const sending = fixture("account");
  const form = find(await sending.detail(), n => n.type === "form");
  const submit = form.props.onSubmit({ preventDefault() {}, currentTarget: [], nativeEvent: {} });
  sending.closeX(sending.modal());
  await submit;
  assert.ok(sending.posts.some(p => p.body.action === "account"));
});

test("perfil usa uma única reserva e segue após fechar o cartão, sem copiar código ou resultado", async () => {
  const pending = Promise.withResolvers();
  const f = fixture("goals", {}, "ads", () => pending.promise);
  const html = renderToStaticMarkup(f.profile());
  const cleanup = f.effects.map(effect => { effect()?.(); return effect(); });
  await wait(10);
  cleanup.forEach(stop => stop?.());
  assert.equal(f.requests.length, 1);
  const { url, options } = f.requests[0];
  pending.resolve(Response.json(reply));
  await wait(0);
  assert.doesNotMatch(html, /script|receipt|cole o resultado|textarea/i);
  assert.deepEqual(f.posts, [{ url: types.ADS_ENDPOINT, body: {
    ...binding, action: "prepareRun", version: "v1", commercial: true,
  } }]);
  assert.equal(url, "http://127.0.0.1:3218/execute");
  assert.equal(options.signal.aborted, false);
  assert.equal(options.method, "POST");
  assert.equal(options.credentials, "omit");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers["X-Onerundred-Local"], "1");
  assert.deepEqual(JSON.parse(options.body), reservation);
});

test("nenhuma autorização automática em ordens antigas, falhas, etapa ocupada ou declaração pendente", async () => {
  for (const [step, changes, status] of [
    ["goals", { executionRequested: false }], ["goals", { automatic: false }], ["campaign", {}],
    ["goals", { executionError: true }], ["goals", {}, "adsBusy"], ["activate", { executionError: true }],
  ]) {
    const f = fixture(step, changes, status);
    const html = renderToStaticMarkup(f.profile());
    f.effects.forEach(fn => fn());
    await wait(5);
    assert.equal(f.posts.length + f.requests.length, 0);
    assert.doesNotMatch(html, /receipt|script|textarea/i);
    if (changes.executionRequested === false) assert.match(html, /Criar campanha pausada/);
    if (step === "campaign") assert.match(html, /name="commercial"/);
  }
});

test("após confirmação, a ativação avança sem novo clique", async () => {
  const f = fixture("activate", { campaign, automatic: false });
  f.profile();
  f.effects.forEach(fn => fn());
  await wait(10);
  assert.equal(f.posts.length, 1);
  assert.equal(f.posts[0].body.action, "prepareRun");
  assert.equal(f.requests.length, 1);
});

test("automático aguarda a recuperação do conector e retoma mesmo com o cartão fechado",async()=>{
  let calls=0;
  const f=fixture("goals",{autoActivate:true},"ads",async()=>++calls===1
    ? Response.json({code:"busy"},{status:409}) : Response.json(reply));
  f.view.retryAfterMs=1;
  f.view.version="v2";
  const ui=renderToStaticMarkup(f.profile());
  assert.doesNotMatch(ui,/Criar campanha pausada|Tentar novamente/);
  const stops=f.effects.map(fn=>fn());
  await wait(12);
  stops.forEach(stop=>stop?.());
  await wait(30);
  assert.equal(f.requests.length,2);
  assert.equal(f.posts[1].body.code,"busy");
  assert.equal(f.posts[2].body.version,"v2");
  assert.match(renderToStaticMarkup(f.profile()),/confirmação do Google Ads/);
});

test("em envio incerto o cartão aguarda confirmação sem novo clique ou erro falso",async()=>{
  const f=fixture("goals",{},"ads",async()=>{throw Error("desconectado")});
  f.view.pending=true;
  f.profile();
  f.effects.forEach(fn=>fn());
  await wait(10);
  assert.equal(f.posts[1].body.code,"uncertain");
  assert.equal(f.requests.length,1);
  const html=renderToStaticMarkup(f.profile());
  assert.match(html,/confirmação do Google Ads/);
  assert.doesNotMatch(html,/Tentar novamente|role="alert"/);
});

test("falha de conexão ou de identidade não expõe o ticket", async () => {
  for (const broken of [
    async () => { throw new Error(reservation.ticket); },
    async () => Response.json({ ...reply, customerId: "0000000000" }),
  ]) {
    const f = fixture("goals", {}, "ads", broken);
    f.profile();
    f.effects.forEach(fn => fn());
    await wait(10);
    assert.deepEqual(f.posts[1]?.body, { action: "connectorFailed", ...reservation, code:"uncertain" });
    const html = renderToStaticMarkup(f.profile());
    assert.match(html, /role="alert"/);
    assert.doesNotMatch(html, /ticket-de-teste/);
  }
});

test("cobrança com campanha exige clique explícito depois da conferência de pagamento e tags", async () => {
  const f = fixture("billing", { campaign, pageViewInstalled: true });
  const form = find(await f.detail(), n => n.type === "form");
  const html = renderToStaticMarkup(form);
  assert.match(html, /Confirmar e ativar por R\$ 30\/dia/);
  assert.match(html, /1234567890/);
  assert.match(html, /PageView.*Easefy/i);
  assert.doesNotMatch(html, /name="commercial"|script/i);
  assert.equal(find(form, n => n.type === "div" && n.props.onChange), undefined);
  const submit = (fields, value) => form.props.onSubmit({
    preventDefault() {}, currentTarget: fields, nativeEvent: { submitter: { getAttribute: () => value } },
  });
  const ready = [["paymentReady", "on"], ["tagsReady", "on"]];
  await submit(ready);
  await submit(ready.slice(1), "activate");
  assert.equal(f.posts.length, 0);
  await submit(ready, "activate");
  assert.equal(f.posts.length, 1);
  const { action, activate, paymentReady, tagsReady, dailyBudget } = f.posts[0].body;
  assert.deepEqual({ action, activate, paymentReady, tagsReady, dailyBudget },
    { action: "billing", activate: true, paymentReady: true, tagsReady: true, dailyBudget: 30 });
});

test("excluir pela lista não abre o cartão e atualiza o estoque de domínios", async () => {
  const f = fixture("goals");
  let changed = 0;
  const list = f.list(() => changed++);
  const remove = node => node.props.onDeleted;
  const rowButton = find(list, n => n.props.className === "ads-summary");
  assert.equal(find(rowButton, remove), undefined);
  const deletion = find(list, remove);
  assert.equal(deletion.props.cardId, order.id);
  await deletion.props.onDeleted();
  assert.equal(changed, 1);
  assert.equal(f.posts.length + f.requests.length, 0);
  assert.deepEqual(f.gets, [types.ADS_ENDPOINT]);
});

test("perfil em ordem antiga com declaração pendente espera a caixa e o clique", async () => {
  const f = fixture("campaign", { executionRequested: false });
  const checkbox = find(f.profile(), n => n.props.name === "commercial");
  checkbox.props.onChange({ target: { checked: true } });
  const run = find(f.profile(), n => n.type === "button");
  assert.equal(run.props.disabled, false);
  run.props.onClick();
  run.props.onClick();
  await wait(0);
  assert.equal(f.posts.length, 1);
  assert.equal(f.posts[0].body.commercial, true);
  assert.equal(f.posts[0].body.action, "prepareRun");
});

test("distinção entre ordem antiga e campanha já ativada", async () => {
  const legacy = fixture("billing", { campaign: undefined });
  const form = find(await legacy.detail(), n => n.type === "form");
  const billing = renderToStaticMarkup(form);
  assert.match(billing, /name="commercial"/);
  assert.doesNotMatch(billing, /Confirmar e ativar/);
  const done = fixture(undefined, { campaign: { ...campaign, status: "ENABLED" } }, "done");
  const html = renderToStaticMarkup(find(await done.detail(), n => n.type === "form"));
  assert.match(html, /Abrir campanha ativa/);
  assert.doesNotMatch(html, /Abrir campanha pausada|Confirmar e ativar/);
});

test("falha de PageView bloqueia a ativação e permite repetir somente a configuração no Easefy", async () => {
  const f = fixture("billing", { campaign, pageViewInstalled: false, executionError: true });
  const form = find(await f.detail(), n => n.type === "form");
  assert.equal(find(form, n => n.props.value === "activate").props.disabled, true);
  await form.props.onSubmit({
    preventDefault() {}, currentTarget: [["paymentReady", "on"], ["tagsReady", "on"]],
    nativeEvent: { submitter: { getAttribute: () => "activate" } },
  });
  assert.equal(f.posts.length, 0);
  const retry = find(form, n => n.type === "button" && n.props.children === "Repetir configuração no Easefy");
  assert.equal(retry.props.type, "button");
  retry.props.onClick();
  assert.deepEqual(f.posts, [{
    url: types.ADS_ENDPOINT, body: { action: "retryPageView", cardId: order.id, version: "v1" },
  }]);
});

test("uma instalação interrompida também impede ativar antes de o Easefy confirmar o PageView", async () => {
  const f = fixture("billing", { campaign, activationFlow: true });
  const form = find(await f.detail(), n => n.type === "form");
  assert.equal(find(form, n => n.props.value === "activate").props.disabled, true);
  assert.match(renderToStaticMarkup(form), /Repetir configuração no Easefy/);
});

test("ao criar ou automatizar a ordem, o aviso e o envio incluem ativação e orçamento médio sem data final", async () => {
  for (const action of ["create", "automate"]) {
    const f = fixture("publish", { automatic: false });
    if (action === "create") {
      const list = f.list(() => {});
      const add = find(list, n => n.type === "button" && n.props.className === "btn btn-primary");
      add.props.onClick();
    }
    const form = find(await f.detail(), n => n.type === "form");
    const html = renderToStaticMarkup(form);
    assert.match(html, /ativa.*automaticamente/i);
    assert.match(html, /R\$ 30\/dia em média por campanha/i);
    assert.match(html, /sem data de (fim|término|encerramento)/i);
    assert.match(html, /pagamento e (d?a )?tag de compra/i);
    await form.props.onSubmit({
      preventDefault() {}, currentTarget: [["profileNo", binding.profileNo]],
      nativeEvent: { submitter: { getAttribute: () => action === "create" ? null : action } },
    });
    const request = f.posts.find(p => p.body.action === action)?.body;
    assert.equal(request?.automatic, true);
    assert.equal(request?.autoActivate, true);
    assert.equal(request?.dailyBudget, 30);
  }
});

test("a ativação automática aguarda o PageView e não pede conferência de pagamento", async () => {
  const automatic = { campaign, activationFlow: true, autoActivate: true };
  const f = fixture("activate", automatic, "adsBusy");
  const form = find(await f.detail(), n => n.type === "form");
  const profileAction = n => n.type?.name === "ProfileAction";
  assert.equal(find(form, profileAction), undefined);
  const html = renderToStaticMarkup(form);
  assert.match(html, /configurando.*PageView.*Easefy/i);
  assert.doesNotMatch(html, /paymentReady|tagsReady|Confirmar e ativar|Repetir configuração|Pagamento e tags conferidos/i);
  const ready = fixture("activate", { ...automatic, pageViewInstalled: true });
  assert.equal(find(await ready.detail(), profileAction).props.step, "activate");
});

test("uma falha no PageView dispara uma única retomada automática por ordem e libera nova tentativa manual", async () => {
  const f = fixture("activate", { campaign, activationFlow: true, autoActivate: true, executionError: true });
  const retry = n => n.type === "button" && n.props.children === "Repetir configuração no Easefy";
  const initial = await f.detail();
  assert.equal(find(initial, retry), undefined);
  const retryEffect = f.effects.at(-1);
  retryEffect()?.();
  const stop = retryEffect();
  await wait(10);
  stop?.();
  assert.deepEqual(f.posts, [{
    url: types.ADS_ENDPOINT, body: { action: "retryPageView", cardId: order.id, version: "v1" },
  }]);
  f.view.version = "v2";
  const failed = f.modal();
  f.effects.at(-1)();
  await wait(10);
  assert.equal(f.posts.length, 1);
  assert.equal(find(failed, n => n.type?.name === "ProfileAction"), undefined);
  await find(failed, retry).props.onClick();
  assert.equal(f.posts.length, 2);
  assert.equal(f.posts[1].body.version, "v2");
  assert.equal(f.requests.length, 0);
});
