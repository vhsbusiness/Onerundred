// Só transporte simulado. Sem servidor, perfil, credenciais, navegador ou rede reais.
/* eslint-disable @typescript-eslint/no-require-imports -- Teste CommonJS autônomo do Node 24. */
const { test } = require("node:test");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { runInNewContext } = require("node:vm");
const { createConnector } = require("./adspower-local.cjs");
/* eslint-enable @typescript-eslint/no-require-imports */

const ORIGIN = "https://app.onerundred.com";
const DEV = "http://127.0.0.1:3217";
const HOST = "127.0.0.1:3218";
const API = "http://127.0.0.1:50325/api/v2/browser-profile/";
const ADS = "https://ads.google.com/aw/overview";
const ws = "ws://127.0.0.1:49152/devtools/browser/test-only";
const active = { status: "Active", debug_port: "49152", ws: { puppeteer: ws } };
const title = "Visão geral - 012-345-6789 - Google Ads";
const ok = { opened: true, profileNo: "114", customerId: "0123456789" };
const allowed = ["--profile=114"];

function setup(args = allowed, opts = {}) {
  const calls = [], commands = [], sockets = [], results = [...(opts.responses || [active])];
  const request = async (url, init) => {
    calls.push({ url, ...init });
    const value = results.shift();
    if (value instanceof Error) throw value;
    if (value instanceof Response) return value;
    return Response.json({ code: 0, data: value });
  };
  class Socket {
    constructor(url) {
      this.url = url;
      sockets.push(this);
      queueMicrotask(() => this.onopen());
    }
    close() { this.closed = true; }
    send(text) {
      const command = JSON.parse(text);
      commands.push(command);
      const { id, sessionId, params } = command;
      let result;
      if (id === 1) result = { targetId: "created-tab" };
      else if (id === 2) result = { sessionId: "new-session" };
      else {
        const value = opts.evaluate ? opts.evaluate(params.expression, id, command) : "0123456789";
        result = value?.result ? value : { result: { value } };
      }
      queueMicrotask(() => {
        if (opts.closeAt === id) return this.onclose?.();
        this.onmessage?.({ data: JSON.stringify({ id: -1, result: {} }) });
        if (id >= 3) {
          this.onmessage?.({ data: JSON.stringify({ id, sessionId: "unrelated", result: { result: { value: "9999999999" } } }) });
        }
        const error = opts.fail === id ? { message: "private-error" } : undefined;
        this.onmessage?.({ data: JSON.stringify({ id, sessionId, result, error }) });
      });
    }
  }
  const connector = createConnector(args, { request, Socket, runButtons: opts.runButtons, apiKey: opts.key, sleep: opts.sleep || (async () => {}) });
  async function send(overrides = {}) {
    const headers = { origin: ORIGIN, host: HOST, "content-type": "application/json", "x-onerundred-local": "1", ...overrides.headers };
    const req = Readable.from((overrides.chunks ?? [overrides.body ?? '{"profileNo":"114"}']).map(x => Buffer.from(x)));
    Object.assign(req, {
      method: overrides.method || "POST", url: overrides.url || "/open",
      socket: { remoteAddress: overrides.remote || "127.0.0.1" }, headers,
      headersDistinct: { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, [v]])), ...overrides.distinct },
    });
    const res = {
      headers: {},
      setHeader(key, value) { this.headers[key] = value; },
      writeHead(status, extra) { this.status = status; Object.assign(this.headers, extra); },
      end(text) { if (text) this.body = JSON.parse(text); },
    };
    await connector.handle(req, res);
    return res;
  }
  return { calls, commands, sockets, send, openAds: connector.openAds };
}

test("exige autorização por argumento e respeita somente os números explícitos", async () => {
  for (const args of [[], ["--dev"], ["--profile="], ["--profile=0"], ["--profile=114/"], ["--profile=*"], ["--profile=01"], [...allowed, "--other"]]) {
    assert.throws(() => setup(args), { status: 400 });
  }
  const c = setup([...allowed, "--profile=115"]);
  for (const no of [114, null, "", "114,115", "114&profile_no=115", "114 "]) {
    await assert.rejects(c.openAds(no), { status: 400 });
  }
  await assert.rejects(c.openAds("116"), { status: 403 });
  assert.equal(c.calls.length, 0);
  assert.deepEqual(await c.openAds("115"), { ...ok, profileNo: "115" });
  assert.equal(c.calls[0].url, API + "active?profile_no=115");
});

test("confere origem, host e endereço remoto sem misturar produção com --dev", async () => {
  const prod = setup(), dev = setup([...allowed, "--dev"]);
  for (const overrides of [
    { headers: { origin: DEV } }, { headers: { origin: ORIGIN + ".example.org" } }, { headers: { origin: "null" } },
    { headers: { origin: undefined } }, { headers: { host: "localhost:3218" } }, { headers: { host: "127.0.0.1" } },
    { remote: "192.0.2.1" }, { distinct: { host: [HOST, HOST] } }, { distinct: { origin: [ORIGIN, ORIGIN] } },
  ]) {
    const res = await prod.send(overrides);
    assert.equal(res.status, 403);
    assert.equal(res.headers["Access-Control-Allow-Origin"], undefined);
  }
  assert.equal((await dev.send()).status, 403);
  assert.equal(prod.calls.length + dev.calls.length, 0);
  const res = await dev.send({ headers: { origin: DEV } });
  assert.equal(res.headers["Access-Control-Allow-Origin"], DEV);
  assert.equal(res.status, 200);
});

test("preflight CORS restrito e sem chamada ao AdsPower", async () => {
  const c = setup();
  const headers = {
    "access-control-request-method": "POST", "access-control-request-headers": "X-Onerundred-Local, content-type",
    "access-control-request-private-network": "true", "x-onerundred-local": undefined,
  };
  const res = await c.send({ method: "OPTIONS", headers });
  assert.equal(res.status, 204);
  assert.equal(res.headers["Access-Control-Allow-Origin"], ORIGIN);
  assert.equal(res.headers["Access-Control-Allow-Methods"], "POST");
  assert.equal(res.headers["Access-Control-Allow-Headers"], "Content-Type, X-Onerundred-Local");
  assert.equal(res.headers["Access-Control-Allow-Private-Network"], "true");
  assert.equal(res.headers["Access-Control-Allow-Credentials"], undefined);
  for (const extra of [
    { "access-control-request-method": "DELETE" }, { "access-control-request-headers": "Authorization" },
    { origin: "https://example.org" },
  ]) assert.equal((await c.send({ method: "OPTIONS", headers: { ...headers, ...extra } })).status, 403);
  assert.equal(c.calls.length, 0);
});

test("só POST /open, JSON estrito com até 1024 bytes e cabeçalho específico", async () => {
  const c = setup();
  for (const [opts, status] of [
    [{ method: "GET" }, 405], [{ url: "/open?profileNo=114" }, 404], [{ url: "/" }, 404],
    [{ headers: { "content-type": "text/plain" } }, 415], [{ headers: { "x-onerundred-local": "0" } }, 403],
    [{ headers: { "x-onerundred-local": undefined } }, 403], [{ body: "{" }, 400], [{ body: "[]" }, 400],
    [{ body: '{"profileNo":"114","url":"https://example.org"}' }, 400], [{ body: '{"profileNo":114}' }, 400],
    [{ body: '{"profileNo":"115"}' }, 403], [{ headers: { "content-length": "1025" } }, 413],
    [{ chunks: [" ".repeat(1024), " "] }, 413],
  ]) assert.equal((await c.send(opts)).status, status);
  assert.equal(c.calls.length, 0);
  const res = await c.send({ body: '{"profileNo":"114"}'.padEnd(1024) });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, ok);
});

test("perfil ativo abre só uma aba oficial e vincula a leitura apenas a ela", async () => {
  const c = setup(allowed, { key: "test-api-key" });
  assert.deepEqual(await c.openAds("114"), ok);
  assert.equal(c.calls.length, 1);
  const call = c.calls[0];
  assert.equal(call.url, API + "active?profile_no=114");
  assert.equal(call.method, "GET");
  assert.equal(call.redirect, "error");
  assert.equal(call.credentials, "omit");
  assert.equal(call.headers.Authorization, "Bearer test-api-key");
  assert.equal(c.sockets.length, 1);
  assert.equal(c.sockets[0].url, ws);
  assert.equal(c.sockets[0].closed, true);
  assert.equal(c.commands.length, 3);
  assert.deepEqual(c.commands[0], { id: 1, method: "Target.createTarget", params: { url: ADS } });
  assert.deepEqual(c.commands[1], { id: 2, method: "Target.attachToTarget", params: { targetId: "created-tab", flatten: true } });
  assert.equal(c.commands[2].sessionId, "new-session");
  assert.equal(c.commands[2].method, "Runtime.evaluate");
});

test("recusa a rota antiga inclusive no preflight, sem acessar um perfil", async () => {
  const c = setup();
  for (const method of ["OPTIONS", "POST"]) assert.equal((await c.send({url:"/scripts", method})).status,404);
  assert.equal(c.calls.length,0);
});

test("perfil inativo é iniciado uma vez por número sem listar perfis nem alterar configurações", async () => {
  const c = setup(allowed, { responses: [{ status: "Inactive", profile_no: 114 }, active] });
  assert.deepEqual(await c.openAds("114"), ok);
  assert.equal(c.calls.length, 2);
  const start = c.calls[1];
  assert.equal(start.url, API + "start");
  assert.equal(start.method, "POST");
  assert.equal(start.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(start.body), {
    profile_no: "114", cdp_mask: "0", password_filling: "0", password_saving: "0", last_opened_tabs: "0",
  });
});

test("confere o domínio e extrai apenas os dez dígitos do título da aba nova", async () => {
  let reads = 0;
  const c = setup(allowed, { evaluate: (expression, id) => {
    const location = new URL(id === 3 ? "https://ads.google.com.example.org" : id === 4 ? "http://ads.google.com" : ADS);
    return runInNewContext(expression, { location, document: { querySelectorAll: () => [], get title() { reads++; return title; } } });
  } });
  assert.deepEqual(await c.openAds("114"), ok);
  assert.equal(reads, 1);
  assert.equal(c.commands.length, 5);
  for (const evaluate of [
    () => title,
    expression => runInNewContext(expression, { location: new URL(ADS), document: { title: "Selecione a conta" } }),
  ]) {
    const unknown = setup(allowed, { evaluate });
    assert.deepEqual(await unknown.openAds("114"), { opened: true, profileNo: "114" });
    assert.ok(unknown.commands.slice(2).every(cmd => cmd.sessionId === "new-session" && cmd.method === "Runtime.evaluate"));
  }
});

test("recusa endpoint externo, porta discordante, status inesperado e respostas de erro sem vazar dados", async () => {
  for (const result of [
    { status: "Other" }, { ...active, debug_port: "54321" }, { ...active, profile_no: "115" },
    { ...active, profile_no: 115 }, { ...active, profile_no: ["114"] },
    ...["ws://example.org:49152/devtools/browser/x", ws + "?token=test", ws.replace("49152", "50325"),
      ws.replace("browser", "page"), ws.replace("127.0.0.1", "127.0.0.1@example.org")].map(puppeteer => ({ ...active, ws: { puppeteer } })),
    new Error("private-error"), new Response("private-error", { status: 403 }),
    Response.json({ code: -1, msg: "private-error" }),
  ]) {
    const c = setup(allowed, { responses: [result] });
    const res = await c.send();
    assert.equal(res.status, 502);
    assert.deepEqual(Object.keys(res.body), ["error"]);
    assert.doesNotMatch(res.body.error, /private-error|ws:\/\/|49152/);
    assert.equal(c.calls.length, 1);
    assert.equal(c.sockets.length, 0);
  }
});

test("evita aberturas simultâneas e nunca repete o comando de abertura", async () => {
  const c = setup(allowed, { fail: 1 });
  const opening = c.openAds("114");
  await assert.rejects(c.openAds("114"), { status: 409 });
  await assert.rejects(opening, error => error.status === 502 && !error.message.includes("private-error"));
  assert.equal(c.commands.length, 1);
  assert.equal(c.sockets[0].closed, true);
  const attached = setup(allowed, { fail: 2 });
  assert.deepEqual(await attached.openAds("114"), { opened: true, profileNo: "114" });
  assert.equal(attached.commands.length, 2);
});

// A tela de contas com nome só mostra o ID na opção selecionada do menu.
function namedProfile({ names = ["Google\n012-345-6789"], url = ADS, pageTitle = "Visão geral - Google - Google Ads",
                        initial = false, label = "Lista de clientes", delay = 0 } = {}) {
  let visible = initial, clicks = 0, loading = delay;
  const visibleElement = { getClientRects: () => [{}] };
  const button = {
    ...visibleElement,
    getAttribute: key => key === "aria-label" ? "Conta do Google" : null,
    click() { visible = !visible; clicks++; },
  };
  const list = {
    ...visibleElement,
    getAttribute: key => key === "aria-label" ? label : null,
    querySelectorAll(selector) {
      if (selector.includes('[aria-selected="true"]')) {
        return names.map(innerText => ({ ...visibleElement, innerText }));
      }
      return [{ ...visibleElement, innerText: "Outra conta 999-000-1234" }];
    },
  };
  const document = {
    title: pageTitle,
    querySelectorAll(selector) {
      if (selector.includes('[role="listbox"]')) return visible && loading-- <= 0 ? [list] : [];
      if (selector.includes('[role="button"]')) return [button];
      return [];
    },
  };
  const c = setup(allowed, { evaluate: expression => runInNewContext(expression, { location: new URL(url), document }) });
  return { ...c, menu: () => ({ visible, clicks }) };
}

test("conta nomeada lê só a opção selecionada do menu mesmo com carregamento tardio e fecha o que abriu", async () => {
  const c = namedProfile({ delay: 2 });
  assert.deepEqual(await c.openAds("114"), ok);
  assert.deepEqual(c.menu(), { visible: false, clicks: 2 });
});

test("preserva um menu de conta já aberto na visão geral", async () => {
  const c = namedProfile({ label: "Customer list", initial: true });
  assert.deepEqual((await c.send()).body, ok);
  assert.deepEqual(c.menu(), { visible: true, clicks: 0 });
});

test("não infere cliente de números soltos, contas ambíguas, seletores errados ou informação conflitante", async () => {
  for (const opts of [
    { names: [] }, { names: ["Teste 0123456789"] }, { names: ["Empresa 111-222-3333 012-345-6789"] },
    { names: ["Uma 012-345-6789", "Outra 999-000-1234"] }, { label: "Campanhas" },
    { pageTitle: title, names: ["Outro 111-222-3333"] },
    { url: ADS + "?ocid=0123456789", names: ["Google"] },
  ]) {
    const c = namedProfile({ ...opts, initial: true });
    assert.deepEqual(await c.openAds("114"), { opened: true, profileNo: "114" });
    assert.equal(c.menu().visible, true);
  }
});

test("não interage com o login nem com páginas fora dos destinos autorizados", async () => {
  for (const url of ["https://accounts.google.com/", "https://ads.google.com.example.org/aw/overview", "https://ads.google.com/aw/signup"]) {
    const c = namedProfile({ url });
    assert.deepEqual(await c.openAds("114"), { opened: true, profileNo: "114" });
    assert.equal(c.menu().clicks, 0);
  }
});

const orderMode = ["--profiles-from-orders"];
test("um único conector usa apenas o perfil de cada pedido em produção, inclusive na troca de conta", async () => {
  const c = setup(orderMode, { responses: [
    { ...active, profile_no: 119 }, { status: "Inactive" }, { ...active, profile_no: "115" }, active,
  ] });
  for (const [url, profileNo] of [["/open", "119"], ["/open", "115"], ["/open", "115"]]) {
    const res = await c.send({ url, body: JSON.stringify({ profileNo }) });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ...ok, profileNo });
  }
  assert.deepEqual(c.calls.map(call => call.url), [
    API + "active?profile_no=119", API + "active?profile_no=115", API + "start", API + "active?profile_no=115",
  ]);
  assert.equal(JSON.parse(c.calls[2].body).profile_no, "115");
  assert.deepEqual(c.commands.filter(cmd => cmd.method === "Target.createTarget").map(cmd => cmd.params.url),
    [ADS, ADS, ADS]);
});

test("o modo por ordem não pode ser combinado com desenvolvimento ou lista de perfis", () => {
  for (const extra of ["--dev", "--profile=119", "--profiles-from-orders", "--profile=*"]) {
    for (const args of [[...orderMode, extra], [extra, ...orderMode]]) {
      assert.throws(() => setup(args), { status: 400 });
    }
  }
});

test("o modo por ordem restringe origem, número, destino e conta antes de abrir uma aba", async () => {
  const c = setup(orderMode, { responses: [{ ...active, profile_no: "119" }] });
  for (const origin of [DEV, "null", "https://app.onerundred.com.example.org"]) {
    assert.equal((await c.send({ headers: { origin } })).status, 403);
  }
  for (const profileNo of [115, null, ["115"], "115,119", "0", "00115", "115\n", "*", "115&profile_no=119", "1".repeat(17)]) {
    assert.equal((await c.send({ body: JSON.stringify({ profileNo }) })).status, 400);
  }
  assert.equal((await c.send({ url: "/open", body: '{"profileNo":"115","url":"https://example.org"}' })).status, 400);
  assert.equal((await c.send({ url: "/profiles" })).status, 404);
  assert.equal(c.calls.length, 0);
  assert.equal((await c.send({ body: '{"profileNo":"115"}' })).status, 502);
  assert.equal(c.sockets.length, 0);
});

const order = {
  profileNo: "114", customerId: "0123456789", cardId: "ads-test-123",
  ticket: Buffer.alloc(32, 3).toString("base64url"),
};
const execution = { url: "/execute", body: JSON.stringify(order) };
test("/execute · só aceita a identidade exata e o bilhete da ordem em produção", async () => {
  const c = setup();
  for (const change of [
    { profileNo: 114 }, { profileNo: "114,115" }, { customerId: "0123-456789" }, { customerId: 1234567890 },
    { cardId: "abc" }, { cardId: "ads-x?" }, { cardId: "ads-" + "x".repeat(121) },
    { script: "evil()" }, { code: "evil()" }, { url: ADS }, { ticket: undefined },
    { ticket: "A".repeat(42) }, { ticket: "A".repeat(42) + "=" }, { ticket: "A".repeat(42) + "B" },
  ]) {
    assert.equal((await c.send({ url: "/execute", body: JSON.stringify({ ...order, ...change }) })).status, 400);
  }
  assert.equal((await c.send({ ...execution, headers: { origin: "https://malicious.example" } })).status, 403);
  assert.equal((await c.send({ ...execution, headers: { "x-onerundred-local":"0" } })).status, 403);
  assert.equal((await c.send({ ...execution, url: "/execute?other=1" })).status, 404);
  assert.equal((await c.send({ ...execution, body: JSON.stringify({ ...order, profileNo: "115" }) })).status, 403);
  assert.equal((await c.send({ url: "/execute", method: "OPTIONS", headers: {
    "access-control-request-method": "POST", "access-control-request-headers": "Content-Type, X-Onerundred-Local",
  } })).status, 204);
  assert.equal(c.calls.length, 0);
  const dev = setup([...allowed,"--dev"]);
  assert.equal((await dev.send({ ...execution, headers: { origin: DEV } })).status, 403);
  assert.equal(dev.calls.length,0);
});

const runToken = Buffer.alloc(32, 7).toString("base64url");
const start = {
  orderId: order.cardId, customerId: order.customerId, profileNo: order.profileNo, runToken,
  stage: "both", plan: { url: "https://store.example.test/store", customerId: order.customerId },
};
const endpoint = ORIGIN + "/api/agentes/google-ads/execucao";
const responseOk = () => Response.json({ok:true});
const current = ADS + "?ocid=12345";
function mockButtons(flow, opts = {}) {
  const location = new URL(opts.url || current);
  const document = opts.document || { title, querySelectorAll: () => [] };
  const context = { document, location, URLSearchParams, URL, ...opts.globals };
  const evaluations = [];
  const c = setup(orderMode, {
    key: "api-local-only", sleep: opts.sleep, runButtons: (...args) => flow(...args, context),
    responses: [active, opts.start || Response.json(start), ...(opts.replies || [responseOk()])],
    evaluate(expression) {
      evaluations.push(expression);
      if (opts.lag?.()) return null;
      return runInNewContext(expression, context, { timeout: 1000 });
    },
  });
  return { ...c, evaluations };
}

test("/execute · a aba nova valida conta e ocid e só aceita ações ligadas à ordem", async () => {
  const c = mockButtons(async (ui, received, post) => {
    assert.deepEqual(received,start);
    assert.equal(await ui.check(), true);
    const value = "texto '); throw Error(); //";
    assert.equal(await ui.eval(v => v, value), value);
    assert.equal(await ui.wait(() => { document.polls = (document.polls || 0) + 1; return document.polls === 3; }), true);
    assert.equal((await post("buttonsProgress",{step:"GOALS"})).ok,true);
    assert.equal((await post("buttonsGoals",{purchase:"123"})).ok,true);
    await post("finish",{campaignId:"456"});
  }, { replies:[responseOk(),responseOk(),responseOk()] });
  assert.deepEqual((await c.send(execution)).body, {...ok,submitted:true});
  assert.equal(c.commands[0].params.url, ADS);
  assert.deepEqual(c.commands[1].params, {targetId:"created-tab",flatten:true});
  assert.ok(c.commands.slice(2).every(cmd=>cmd.sessionId==="new-session"));
  assert.ok(c.sockets[0].closed);
  assert.deepEqual(c.calls.slice(1).map(r=>JSON.parse(r.body).action), ["buttonsStart","buttonsProgress","buttonsGoals","finish"]);
  for (const [index, req] of c.calls.slice(1).entries()) {
    const body = JSON.parse(req.body);
    assert.equal(req.url,endpoint);
    assert.equal(req.method,"POST");
    assert.equal(req.redirect,"error");
    assert.equal(req.credentials,"omit");
    assert.equal(req.headers.Authorization, "Bearer " + (index ? runToken : order.ticket));
    assert.equal(body.profileNo,order.profileNo);
    assert.equal(body.cardId,order.cardId);
    assert.equal(body.customerId,order.customerId);
    if (index) {
      assert.equal(body.runToken,runToken);
      assert.equal(body.ticket,undefined);
    } else assert.deepEqual(body,{action:"buttonsStart",...order});
    assert.doesNotMatch(JSON.stringify(req),/api-local-only/);
  }
  for (const secret of [order.ticket, runToken, "api-local-only"]) assert.ok(!JSON.stringify(c.commands).includes(secret));
});

test("/execute · bloqueia cliente divergente, ocid inválido ou outra página antes de reservar", async () => {
  for (const opts of [
    { url: ADS }, { url: ADS+"?ocid=a" }, { url: current+"&ocid=12345" }, { url:"https://accounts.google.com/" },
    { url:"https://ads.google.com.other.test/aw/overview?ocid=12345" }, { url:"https://ads.google.com/aw/signup?ocid=12345" },
    { document: { title:"Visão geral - 987-654-3210 - Google Ads", querySelectorAll:()=>[] } },
  ]) {
    const c = mockButtons(()=>assert.fail(), opts);
    assert.equal((await c.send(execution)).body.code,"identity");
    assert.equal(c.calls.length,1);
  }
});

test("/execute · valida a identidade e a resposta do servidor, sem divulgar dados nem repetir o início", async () => {
  for (const response of [
    new Error("sensitive"), new Response("sensitive",{status:403}), new Response("{}", {status:200}),
    ...[{orderId:"ads-xyz"},{profileNo:"115"},{customerId:"1123456789"},{stage:"other"},{runToken:order.ticket},
      {runToken:"bad"},{plan:null},{plan:[]},{plan:{customerId:"other"}}].map(change=>Response.json({...start,...change})),
  ]) {
    const c = mockButtons(()=>assert.fail(),{start:response});
    const res=await c.send(execution);
    assert.ok(res.status>=400);
    assert.equal(c.calls.length,2);
    assert.ok(!JSON.stringify(res.body).includes(runToken));
    assert.doesNotMatch(JSON.stringify(res.body),/sensitive|api-local-only/);
  }
});

test("/execute · troca de conta, domínio ou ocid bloqueia a interação na própria aba", async () => {
  for (const change of [
    context=>{context.location.href=ADS+"?ocid=515";},
    context=>{context.location.href="https://ads.google.com/address?ocid=12345";},
    context=>{context.location.href="https://accounts.google.com/aw/overview?ocid=12345";},
    context=>{context.document.title="Google - 222-333-4444 - Google Ads";},
  ]) {
    const document = {title, querySelectorAll:()=>[]};
    const c=mockButtons(async (ui,_start,_post,context)=>{
      change(context);
      await ui.eval(()=>{document.mutated=true;});
    },{document});
    assert.deepEqual((await c.send(execution)).body,{...ok,submitted:true});
    assert.equal(document.mutated,undefined);
    const failure=JSON.parse(c.calls[2].body);
    assert.equal(failure.action,"failed");
    assert.equal(failure.failureCode,"ACCOUNT");
  }
});

test("/execute · confere de novo o cliente nomeado sem trocar de conta", async () => {
  let open=false, wrong=false;
  const avatar={getClientRects:()=>[{}],getAttribute:()=> "Conta do Google",click(){open=!open;}};
  const list={getClientRects:()=>[{}],getAttribute:()=>"Lista de clientes",querySelectorAll:()=>[
    {getClientRects:()=>[{}],innerText:wrong?"Outra 111-222-3333":"Atual 012-345-6789"},
  ]};
  const document={title:"Visão geral - Empresa - Google Ads",querySelectorAll(selector){
    if(selector.includes('[role="listbox"]')) return open?[list]:[];
    return selector.includes('[aria-haspopup]')?[avatar]:[];
  }};
  const c=mockButtons(async ui=>{
    await ui.check();
    wrong=true;
    await ui.check();
  },{document});
  assert.deepEqual((await c.send(execution)).body,{...ok,submitted:true});
  assert.equal(JSON.parse(c.calls[2].body).failureCode,"ACCOUNT");
  assert.equal(open,false);
});

test("/execute · ao falhar, registra código fixo uma vez e nunca repete a operação incerta", async () => {
  for (const code of ["PURCHASE","PAGEVIEW","PAGEVIEW_TAG","LOGO","ACTIVATE","bad-sensitive"]) {
    let calls=0;
    const c=mockButtons(async()=>{
      calls++;
      throw Object.assign(new Error("sensitive"), {code});
    });
    const res=await c.send(execution);
    assert.deepEqual(res.body,{...ok,submitted:true});
    assert.equal(calls,1);
    assert.equal(c.calls.length,3);
    assert.doesNotMatch(c.calls[2].body,/sensitive/);
    assert.equal(JSON.parse(c.calls[2].body).failureCode,code==="bad-sensitive"?"CAMPAIGN":code);
  }
  for(const [action,data] of [["external",{}],["finish",{action:"external"}],["finish",{cardId:"ads-other"}],["finish",{runToken:"other"}]]) {
    const c=mockButtons(async(_ui,_start,post)=>post(action,data));
    await c.send(execution);
    assert.equal(JSON.parse(c.calls[2].body).action,"failed");
  }
  const c=mockButtons(async(_ui,_start,post)=>post("finish",{}),{replies:[new Error("sensitive"),new Error("sensitive")]});
  assert.equal((await c.send(execution)).body.code,"uncertain");
  assert.deepEqual(c.calls.slice(1).map(r=>JSON.parse(r.body).action),["buttonsStart","finish","failed"]);
});

test("/execute · upload restrito ao PNG da ordem e ao input de arquivo da página", async () => {
  class HTMLInputElement {}
  class DataTransfer {
    files=[];
    items={add:file=>this.files.push(file)};
  }
  const png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRycAAAAASUVORK5CYII=";
  const name="onerundred-"+createHash("sha256").update(Buffer.from(png,"base64")).digest("hex").slice(0,16)+".png";
  const events=[];
  const document={ title, querySelectorAll:()=>[] };
  const input=Object.assign(new HTMLInputElement(),{
    type:"file",isConnected:true,ownerDocument:document,getClientRects:()=>[{}],accept:"image/png",
    dispatchEvent(ev){events.push(ev.type);},
  });
  const c=mockButtons(async(ui,_start,post)=>{
    assert.equal(await ui.uploadPng(()=>document.input,png),name);
    await post("finish",{});
  },{ document, globals:{HTMLInputElement,DataTransfer,File,Event,atob},
    start:Response.json({...start,plan:{...start.plan,logo:png}}) });
  document.input=input;
  assert.deepEqual((await c.send(execution)).body,{...ok,submitted:true});
  assert.deepEqual(events,["input","change"]);
  assert.equal(input.files[0].name,name);
  assert.equal(JSON.parse(c.calls[2].body).action,"finish");
  for(const invalid of ["other",png]) {
    input.type="text";
    const blocked=mockButtons(ui=>ui.uploadPng(()=>document.input,invalid),{
      document,globals:{HTMLInputElement,DataTransfer,File,Event,atob},
      start:Response.json({...start,plan:{...start.plan,logo:png}}),
    });
    await blocked.send(execution);
    assert.equal(JSON.parse(blocked.calls[2].body).failureCode,"LOGO");
  }
});

test("/execute · só aceita rotação para a campanha confirmada e usa o novo token na mesma guia", async () => {
  const next = Buffer.alloc(32, 8).toString("base64url");
  const activation = { runToken:next, orderId:start.orderId, customerId:start.customerId, campaignId:"678" };
  for (const change of [{}, {runToken}, {runToken:order.ticket}, {campaignId:"123"}, {orderId:"ads-other"}, {customerId:"2223334444"}]) {
    const response = Response.json({ok:true, activation:{...activation,...change}});
    const c = mockButtons(async (ui,_start,post) => {
      const response = await post("finish",{campaignId:"678",status:"PAUSED"});
      assert.equal(response.activation.runToken, next);
      await ui.check();
      await post("finish",{campaignId:"678",status:"ENABLED"});
    }, { replies:[response,responseOk()] });
    assert.deepEqual((await c.send(execution)).body, {...ok,submitted:true});
    const last = c.calls.at(-1), body = JSON.parse(last.body);
    if (Object.keys(change).length) {
      assert.equal(body.action,"failed");
      assert.equal(body.runToken,runToken);
    } else {
      assert.equal(body.action,"finish");
      assert.equal(last.headers.Authorization,"Bearer "+next);
      assert.equal(body.runToken,next);
      assert.equal(body.status,"ENABLED");
    }
    assert.equal(c.sockets.length,1);
    assert.ok(!JSON.stringify(c.commands).includes(next));
  }
});

test("/execute · a rotação só aceita renovar a etapa de ativação da mesma campanha", async () => {
  const next = Buffer.alloc(32, 8).toString("base64url");
  const activation = { runToken:next, orderId:start.orderId, customerId:start.customerId, campaignId:"678" };
  for (const step of ["ACTIVATE","PUBLISH","PURCHASE"]) {
    const c = mockButtons(async (ui,_start,post) => {
      await post("finish",{campaignId:"678",status:"PAUSED"});
      await ui.progress(step);
      await post("finish",{campaignId:"678",status:"ENABLED"});
    }, { replies:[Response.json({ok:true, activation}),responseOk(),responseOk()] });
    await c.send(execution);
    const msgs = c.calls.slice(3).map(r => JSON.parse(r.body));
    assert.deepEqual(msgs.map(x => x.action), step === "ACTIVATE" ? ["buttonsProgress","finish"] : ["failed"]);
    assert.ok(msgs.every(x=>x.runToken===next));
  }
});

test("/execute · não permite mandar os bilhetes ao navegador e limita espera sem repetir escrita", async () => {
  const document = { title, querySelectorAll:()=>[] };
  const c=mockButtons(async ui => {
    await ui.wait(() => { document.polls = (document.polls || 0) + 1; return false; });
  }, { document });
  await c.send(execution);
  assert.equal(JSON.parse(c.calls[2].body).action,"failed");
  assert.ok(document.polls <= 100 && document.polls >= 2);
  const d=mockButtons(async ui=>ui.eval(value=>value,runToken));
  await d.send(execution);
  assert.equal(JSON.parse(d.calls[2].body).action,"failed");
  assert.ok(!JSON.stringify(d.commands).includes(runToken));
});

test("/execute · upload oculto exige rótulo visível ou diálogo de logo, sem substituir arquivo prévio", async () => {
  class HTMLInputElement {}
  class DataTransfer {
    files=[];
    items={add:file=>this.files.push(file)};
  }
  const png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRycAAAAASUVORK5CYII=";
  for (const [name, accept, existing, ok] of [
    ["Logotipo da empresa", "", false, true], ["Logotipo", "image/png", false, true],
    ["", "image/png", false, false], ["Outro", "image/png", false, false],
    ["Logotipo", "image/png", true, false],
  ]) {
    const document={title,querySelectorAll:()=>[]};
    const dialog={innerText:name,getClientRects:()=>[{}],closest:()=>null};
    document.input=Object.assign(new HTMLInputElement(),{
      type:"file",isConnected:true,ownerDocument:document,getClientRects:()=>[],accept,
      closest:()=>name ? dialog : null, files:existing ? [{}] : [], dispatchEvent(){},
    });
    const c=mockButtons(async(ui,_start,post)=>{
      await ui.uploadPng(()=>document.input,png);
      await post("finish",{});
    }, {document,globals:{HTMLInputElement,DataTransfer,File,Event,atob},
      start:Response.json({...start,plan:{...start.plan,logo:png}})});
    await c.send(execution);
    assert.equal(JSON.parse(c.calls[2].body).action,ok?"finish":"failed");
  }
});

test("/execute · visão geral lenta ainda exige cliente e ocid corretos depois de 15 s", async () => {
  for (const delay of [38, 80]) {
    let checks=0, elapsed=0;
    const c=mockButtons(async (_ui, _start, post) => post("finish", {campaignId:"123"}), {
      sleep:async ms=>{elapsed+=ms;}, lag:()=>++checks <= delay,
    });
    const res=await c.send(execution);
    assert.equal(c.commands.filter(cmd=>cmd.method==="Target.createTarget").length,1);
    assert.ok(elapsed > 15_000 && elapsed <= 30_000);
    if (delay === 38) {
      assert.equal(res.body.submitted,true);
      assert.equal(JSON.parse(c.calls[1].body).action,"buttonsStart");
    } else {
      assert.equal(res.body.code,"identity");
      assert.equal(c.calls.length,1);
    }
  }
  const slow = mockButtons(()=>assert.fail(),{
    lag:(()=>{let i=0;return ()=>++i<=40;})(),
    document:{ title:"Visão geral - 987-654-3210 - Google Ads", querySelectorAll:()=>[] },
  });
  assert.equal((await slow.send(execution)).body.code,"identity");
  assert.equal(slow.calls.length,1);
});

test("/execute · navegador desconectado antes da confirmação não atesta conta ou repete a abertura",async()=>{
  for(const closeAt of [1,2,3]) {
    const c=setup(allowed,{closeAt});
    const res=await c.send(execution);
    assert.equal(res.body.code,"unavailable");
    assert.equal(c.calls.length,1);
    assert.equal(c.commands.length,closeAt);
  }
});

test("/execute · progress comunica a etapa SITE e limita os códigos de falha", async () => {
  const c = mockButtons(async ui => {
    await ui.progress("SITE");
    throw Object.assign(new Error("private-error"), { code: "SITE" });
  }, { replies: [responseOk(), responseOk()] });
  assert.deepEqual((await c.send(execution)).body, { ...ok, submitted: true });
  const reports = c.calls.slice(2).map(r => JSON.parse(r.body));
  assert.deepEqual(reports.map(r => [r.action, r.step || r.failureCode, r.runToken]), [
    ["buttonsProgress", "SITE", runToken], ["failed", "SITE", runToken],
  ]);
});

test("/execute · conta nomeada validada na visão geral preserva o diálogo e o assistente sem abrir o avatar", async () => {
  for (const challenge of ["wizard", "modal", "outra conta", "outro título", "ocid", "origem", "sem validação"]) {
    let open = false, avatarInWizard = 0, inWizard = false;
    const visible = { getClientRects: () => [{}] };
    const avatar = { ...visible, getAttribute: () => "Conta do Google", click() {
      if (inWizard) avatarInWizard++;
      open = !open;
    } };
    const clients = { ...visible, getAttribute: () => "Lista de clientes", querySelectorAll: () => [
      { ...visible, innerText: inWizard && challenge === "outra conta" ? "Outra 111-222-3333" : "Atual 012-345-6789" },
    ] };
    const document = { title: "Visão geral - Empresa - Google Ads", querySelectorAll(selector) {
      if (selector.includes('[role="listbox"]')) return open || (inWizard && challenge === "outra conta") ? [clients] : [];
      if (selector.includes('[aria-haspopup]')) return challenge === "sem validação" ? [] : [avatar];
      if (selector.includes('[role="dialog"]') && (inWizard || challenge === "sem validação") && challenge !== "wizard") return [visible];
      return [];
    } };
    const c = mockButtons(async (ui, _start, post, context) => {
      inWizard = true;
      context.location.href = challenge === "modal" ? "https://ads.google.com/aw/campaigns?ocid=12345" :
        "https://ads.google.com/aw/conversions/setup?ocid=12345";
      if (challenge === "outro título") document.title = "111-222-3333 - Empresa - Google Ads";
      if (challenge === "ocid") context.location.search = "?ocid=987";
      if (challenge === "origem") context.location.href = "https://other.test/aw/conversions/setup?ocid=12345";
      await ui.check();
      await post("finish", {campaignId:"45"});
    }, { document });
    const res = await c.send(execution);
    if (challenge === "sem validação") {
      assert.equal(res.body.code, "identity");
      assert.equal(c.calls.length,1);
    } else {
      const report = JSON.parse(c.calls[2].body);
      if (challenge === "modal" || challenge === "wizard") assert.equal(report.action, "finish");
      else assert.equal(report.failureCode, "ACCOUNT");
    }
    assert.equal(avatarInWizard,0,challenge);
  }
});

test("/execute · tela lenta mantém a mesma etapa e retoma sem repetir o clique feito", async () => {
  for (const switchAccount of [false, true]) {
    const document = { title, querySelectorAll:()=>[], writes:0, polls:0 };
    const c = mockButtons(async (ui, _start, post) => {
      await ui.progress("PURCHASE");
      await ui.eval(() => ++document.writes);
      await ui.wait(() => ++document.polls > 120);
      await post("finish", {campaignId:"123"});
    }, {document, replies:[responseOk(),responseOk(),responseOk()], sleep:async () => {
      if (switchAccount && document.polls===101) document.title="123-456-7890 - Google Ads";
    }});
    await c.send(execution);
    assert.equal(document.writes,1);
    const calls=c.calls.slice(2).map(r=>JSON.parse(r.body));
    assert.deepEqual(calls.map(r=>r.action),["buttonsProgress","buttonsProgress",switchAccount ? "failed" : "finish"]);
    assert.equal(calls[1].step,"PURCHASE");
    assert.equal(calls[1].waiting,true);
    if (switchAccount) assert.equal(calls[2].failureCode,"ACCOUNT");
  }
});
