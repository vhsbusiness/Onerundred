// Só transporte simulado. Sem servidor, perfil, credenciais, navegador ou rede reais.
/* eslint-disable @typescript-eslint/no-require-imports -- Teste CommonJS autônomo do Node 24. */
const { test } = require("node:test");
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
        const value = opts.evaluate ? opts.evaluate(params.expression, id) : "0123456789";
        result = { result: { value } };
      }
      queueMicrotask(() => {
        this.onmessage?.({ data: JSON.stringify({ id: -1, result: {} }) });
        if (id >= 3) {
          this.onmessage?.({ data: JSON.stringify({ id, sessionId: "unrelated", result: { result: { value: "9999999999" } } }) });
        }
        const error = opts.fail === id ? { message: "private-error" } : undefined;
        this.onmessage?.({ data: JSON.stringify({ id, sessionId, result, error }) });
      });
    }
  }
  const connector = createConnector(args, { request, Socket, apiKey: opts.key, sleep: async () => {} });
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

test("/scripts abre exclusivamente a página oficial e não aceita URLs ou código", async () => {
  const c = setup();
  for (const extra of [{ url: "https://example.org" }, { code: "1+1" }, { script: "1+1" }]) {
    const res = await c.send({ url: "/scripts", body: JSON.stringify({ profileNo: "114", ...extra }) });
    assert.equal(res.status, 400);
  }
  assert.equal((await c.send({ url: "/scripts?code=1" })).status, 404);
  assert.equal((await c.send({ url: "/scripts", body: '{"profileNo":"115"}' })).status, 403);
  assert.equal((await c.send({ url: "/scripts", method: "OPTIONS", headers: {
    "access-control-request-method": "POST", "access-control-request-headers": "content-type, x-onerundred-local",
  } })).status, 204);
  assert.equal(c.calls.length, 0);
  const res = await c.send({ url: "/scripts" });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, ok);
  assert.equal(c.commands.length, 3);
  assert.deepEqual(c.commands[0], { id: 1, method: "Target.createTarget", params: { url: "https://ads.google.com/aw/bulk/scripts/management" } });
  assert.deepEqual(c.commands.map(cmd => cmd.method), ["Target.createTarget", "Target.attachToTarget", "Runtime.evaluate"]);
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

test("Scripts usa o mesmo ID da conta atual e preserva um menu já aberto", async () => {
  const c = namedProfile({ url: "https://ads.google.com/aw/bulk/scripts/management", label: "Customer list",
    pageTitle: "Scripts - Google - Google Ads", initial: true });
  assert.deepEqual((await c.send({url: "/scripts"})).body, ok);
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
  for (const [url, profileNo] of [["/open", "119"], ["/open", "115"], ["/scripts", "115"]]) {
    const res = await c.send({ url, body: JSON.stringify({ profileNo }) });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ...ok, profileNo });
  }
  assert.deepEqual(c.calls.map(call => call.url), [
    API + "active?profile_no=119", API + "active?profile_no=115", API + "start", API + "active?profile_no=115",
  ]);
  assert.equal(JSON.parse(c.calls[2].body).profile_no, "115");
  assert.deepEqual(c.commands.filter(cmd => cmd.method === "Target.createTarget").map(cmd => cmd.params.url),
    [ADS, ADS, "https://ads.google.com/aw/bulk/scripts/management"]);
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
  assert.equal((await c.send({ url: "/scripts", body: '{"profileNo":"115","url":"https://example.org"}' })).status, 400);
  assert.equal((await c.send({ url: "/profiles" })).status, 404);
  assert.equal(c.calls.length, 0);
  assert.equal((await c.send({ body: '{"profileNo":"115"}' })).status, 502);
  assert.equal(c.sockets.length, 0);
});
