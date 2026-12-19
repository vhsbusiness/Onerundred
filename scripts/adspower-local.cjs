// Node 24, em primeiro plano. Ex.: node scripts/adspower-local.cjs --profile=114 [--profile=115] [--dev]
// No Mac, --profiles-from-orders usa o número enviado pelo site de produção. Não combine os modos.
// ADSPOWER_API_KEY é opcional e fica somente no Mac. Ctrl+C encerra o conector.
/* eslint-disable @typescript-eslint/no-require-imports -- Script CommonJS autônomo do Node 24. */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
// Só o último passo local. Não gravar conta, URL, texto da página ou chaves.
function recordStep(step) {
  if (require.main !== module || !/^[a-zA-Z0-9_-]{1,64}$/.test(step)) return;
  try {
    const temp = path.join(__dirname, ".ads-step-" + process.pid);
    fs.writeFileSync(temp, step + "\n", { mode: 0o600, flag: "wx" });
    fs.renameSync(temp, path.join(__dirname, "ads-ultima-etapa.txt"));
  } catch { /* Não interrompa a ordem por falha de diagnóstico. */ }
}
const { setTimeout: wait } = require("node:timers/promises");
const { buttonsUI } = require("./adspower-buttons.cjs");
const { visualClick } = require("./adspower-visual.cjs");
const validToken = value => typeof value === "string" && /^[\w-]{43}$/.test(value) &&
  Buffer.from(value, "base64url").toString("base64url") === value;
const record = value => !!value && typeof value === "object" && !Array.isArray(value);
const failureCodes = new Set([
  "ACCOUNT", "GOALS", "SITE", "PURCHASE", "PAGEVIEW", "PAGEVIEW_LOCKED", "PAGEVIEW_TAG", "EASEFY", "CAMPAIGN",
  "COUNTRY", "BUDGET", "VIDEO", "LOGO", "COPY", "REVIEW", "PUBLISH", "ACTIVATE",
]);
const failureCode = value => failureCodes.has(value) ? value : "CAMPAIGN";
const runLocal = (...args) => require("./adspower-flow.cjs").runButtons(...args);

/* eslint-enable @typescript-eslint/no-require-imports */

const HOST = "127.0.0.1";
const PORT = 3218;
const PRODUCTION = "https://app.onerundred.com";
const API = "http://127.0.0.1:50325/api/v2/browser-profile/";
const ADS = "https://ads.google.com/aw/overview";
const validNo = value => typeof value === "string" && /^[1-9]\d{0,15}$/.test(value);
const unavailable = "Confira se o AdsPower está aberto e se a API local e a chave estão configuradas.";
const tabFailed = "Não foi possível confirmar a abertura da aba do Google Ads. Confira o perfil no AdsPower.";

class LocalError extends Error {
  constructor(status, message, code = status >= 500 ? "unavailable" : "invalid") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function settings(args) {
  // Opção local exclusiva. Nem o site nem um parâmetro adicional podem ampliar uma lista restrita.
  if (args.length === 1 && args[0] === "--profiles-from-orders") {
    return { accepts: validNo, origin: PRODUCTION };
  }
  const profiles = new Set();
  let dev = false;
  for (const arg of args) {
    if (arg === "--dev" && !dev) dev = true;
    else if (arg.startsWith("--profile=") && validNo(arg.slice(10))) profiles.add(arg.slice(10));
    else throw new LocalError(400, "Use --profile=N com --dev opcional, ou --profiles-from-orders sozinho.");
  }
  if (!profiles.size) throw new LocalError(400, "Escolha --profile=N ou --profiles-from-orders.");
  return { accepts: no => profiles.has(no), origin: dev ? "http://127.0.0.1:3217" : PRODUCTION };
}

// Só na aba nova. O conector recebe apenas um estado fixo ou o número da conta ativa.
function customerOnPage(openedMenu, mode) {
  if (location.origin !== "https://ads.google.com" || location.hostname !== "ads.google.com" ||
      (mode === "check" ? !location.pathname.startsWith("/aw/") : !/^\/aw\/overview\/?$/.test(location.pathname))) return "";
  const title = document.title;
  if (!/\s-\sGoogle Ads\s*$/.test(title)) return "";
  const id = title.match(/(?:^|\s-\s)(\d{3}-\d{3}-\d{4})\s*-\s*Google Ads\s*$/)?.[1];
  const visible = el => el.getClientRects().length > 0;
  const label = el => (el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
  const all = selector => [...document.querySelectorAll(selector)].filter(visible);
  const visibleLists = all('[role="listbox"]');
  const lists = visibleLists.filter(el =>
    /^(?:Lista de clientes|Customer list|List of customers)$/i.test(label(el)));
  if (lists.length > 1) return "";
  if (!lists.length && id && !openedMenu) return id.replace(/-/g, "");
  // A visão geral já confirmou o cliente. A verificação de origem e ocid
  // continua obrigatória. Abrir o avatar fecharia o assistente.
  if (mode === "check" && !id && !lists.length && !openedMenu &&
      (/^\/aw\/(?:conversions\/setup|campaigns?\/(?:new|create|setup))(?:\/|$)/.test(location.pathname) ||
       all('[role="dialog"],[role="alertdialog"],dialog[open],[aria-modal="true"],material-dialog,[class*="wizard"]').length)) {
    return "bound";
  }

  // Se a conta tem nome, o título pode omitir o ID. Abre somente o menu do avatar.
  function accountButton() {
    const buttons = all('button[aria-label], [role="button"], [aria-haspopup][aria-label]').filter(el =>
      /^(?:Conta do Google|Google Account)(?::|$)/i.test(label(el)));
    return buttons.length === 1 ? buttons[0] : null;
  }
  if (!lists.length) {
    if (openedMenu || visibleLists.length) return "";
    const button = accountButton();
    if (!button || button.getAttribute("aria-expanded") === "true") return "";
    button.click();
    return "menu-opened";
  }

  const selected = [...lists[0].querySelectorAll('[role="option"][aria-selected="true"]')].filter(visible);
  if (selected.length !== 1) return "";
  const text = selected[0].innerText.trim();
  const numbers = text.match(/\b\d{3}-\d{3}-\d{4}\b/g);
  if (numbers?.length !== 1 || !text.endsWith(numbers[0]) || (id && id !== numbers[0])) return "";
  if (openedMenu) accountButton()?.click();
  return numbers[0].replace(/-/g, "");
}

// Só o endpoint de automação local do perfil solicitado. Não enumera abas nem fecha o navegador.
async function newTab(data, Socket, sleep, execution) {
  const url = data?.ws?.puppeteer;
  const match = typeof url === "string" && /^ws:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/devtools\/browser\/[a-zA-Z0-9-]{1,128}$/.exec(url);
  if (!match || +match[1] < 1024 || +match[1] > 65535 || [3217, PORT, 50325].includes(+match[1]) ||
      (data.debug_port !== undefined && String(data.debug_port) !== match[1])) throw new LocalError(502, tabFailed);

  const socket = new Socket(url);
  let rejectCurrent, sessionId, sequence = 0, opened = false, disconnected = false;
  const failed = () => rejectCurrent?.(new Error());
  socket.onclose = socket.onerror = () => {
    disconnected = true;
    failed();
  };
  // Um único comando em voo, sempre associado à sessão da aba que acabamos de criar.
  async function receive(send, timeout = 10_000) {
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        rejectCurrent = reject;
        timer = setTimeout(failed, timeout);
        send(resolve, reject);
      });
    } finally {
      clearTimeout(timer);
      rejectCurrent = socket.onmessage = null;
    }
  }
  async function command(method, params, timeout) {
    if (disconnected) throw new Error();
    const id = ++sequence;
    return receive((resolve, reject) => {
      socket.onmessage = event => {
        try {
          const reply = JSON.parse(event.data);
          if (reply.id !== id || reply.sessionId !== sessionId) return;
          if (reply.error || reply.result?.exceptionDetails || !reply.result) return reject(new Error());
          resolve(reply.result);
        } catch { reject(new Error()); }
      };
      socket.send(JSON.stringify({ id, sessionId, method, params }));
    }, timeout);
  }
  try {
    await receive(done => { socket.onopen = done; });
    const { targetId } = await command("Target.createTarget", { url: ADS });
    if (typeof targetId !== "string" || !targetId) throw new Error();
    opened = true;
    sessionId = (await command("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    if (typeof sessionId !== "string" || !sessionId) throw new Error();
    let openedMenu = false;
    // A visão geral pode demorar a carregar depois de acordar o Mac.
    // Repita somente a leitura na mesma aba, nunca a abertura ou o envio.
    const deadline = Date.now() + 30_000;
    for (let attempt = 0; attempt < 60 && Date.now() < deadline; attempt++) {
      const read = "(" + customerOnPage.toString() + ")(" + openedMenu + ")";
      const expression = execution
        ? "(() => { const ids = new URLSearchParams(location.search).getAll('ocid');" +
          "if (ids.length !== 1 || !/^[1-9]\\d{0,19}$/.test(ids[0])) return null;" +
          "return { ocid: ids[0], customerId: " + read + " }; })()" : read;
      const reply = await command("Runtime.evaluate", { expression, returnByValue: true, silent: true },
        Math.min(10_000, deadline - Date.now())).catch(() => null);
      if (disconnected) throw new LocalError(502, tabFailed);
      const current = reply?.result?.value;
      const value = execution ? current?.customerId : current;
      if (value === "menu-opened") openedMenu = true;
      if (typeof value === "string" && /^\d{10}$/.test(value)) {
        if (!execution) return value;
        if (value !== execution.customerId || typeof current.ocid !== "string" || !/^[1-9]\d{0,19}$/.test(current.ocid)) break;
        await execution.run(command, current.ocid);
        return value;
      }
      await sleep(Math.max(0, Math.min(500, deadline - Date.now())));
    }
  } catch (error) {
    if (error instanceof LocalError) throw error;
  } finally {
    socket.onmessage = socket.onopen = socket.onclose = socket.onerror = null;
    socket.close();
  }
  if (!opened || disconnected) throw new LocalError(502, tabFailed);
  if (execution) throw new LocalError(409, "Não foi possível confirmar a conta da ordem. Confira a conta no Google Ads.", "identity");
}

async function readBody(stream, max, error, invalid = error) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > max) throw error;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch { throw invalid; }
}

function createConnector(args, { apiKey, request = fetch, Socket = WebSocket, sleep = wait, runButtons = runLocal } = {}) {
  const { accepts, origin } = settings(args);
  let busy = false;
  let nextCall = 0;

  async function api(profileNo, path, body) {
    // Respeita inclusive endpoints limitados a uma chamada por segundo, sem repetir operações.
    const delay = nextCall - Date.now();
    if (delay > 0) await sleep(delay);
    nextCall = Date.now() + 1050;
    const headers = {};
    if (apiKey) headers.Authorization = "Bearer " + apiKey;
    if (body) headers["Content-Type"] = "application/json";
    const response = await request(API + path, {
      method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body),
      redirect: "error", credentials: "omit", cache: "no-store",
      signal: AbortSignal.timeout(path === "start" ? 60_000 : 8000),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new LocalError(502, unavailable);
    }
    const json = await readBody(response.body, 256 * 1024, new LocalError(502, unavailable));
    const no = json?.data?.profile_no;
    if (json?.code !== 0 || !json.data ||
        (no !== undefined && no !== profileNo && !(Number.isSafeInteger(no) && String(no) === profileNo)))
      throw new LocalError(502, unavailable);
    return json.data;
  }

  // Uma requisição por ação. Não repita um POST cuja resposta se perdeu.
  async function send(data, token, max = 65536) {
    const unknown = new LocalError(502, "O servidor não confirmou a operação. Confira a ordem antes de continuar.", "uncertain");
    try {
      const response = await request(PRODUCTION + "/api/agentes/google-ads/execucao", {
        method: "POST", body: JSON.stringify(data),
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok || !response.body || !/^application\/json(?:;|$)/i.test(response.headers.get("content-type"))) {
        await response.body?.cancel();
        if (data.action === "buttonsStart" && [401, 403, 409].includes(response.status))
          throw new LocalError(409, "A autorização da ordem expirou ou já foi usada. Confira a ordem no Onerundred.");
        throw unknown;
      }
      return await readBody(response.body, max, unknown);
    } catch (error) {
      throw error instanceof LocalError ? error : unknown;
    }
  }

  async function execute(order, command, ocid) {
    const { cardId, customerId, profileNo, ticket } = order;
    const uncertain = new LocalError(502, "Envio incerto. Aguarde o retorno e confira a ordem antes de repetir.", "uncertain");
    const start = await send({ ...order, action: "buttonsStart" }, ticket, 16_000_000);
    if (start?.orderId !== cardId || start.customerId !== customerId || start.profileNo !== profileNo ||
        !validToken(start.runToken) || start.runToken === ticket || !["both", "campaign", "activate"].includes(start.stage) ||
        !record(start.plan) || !Object.keys(start.plan).length ||
        (start.plan.customerId !== undefined && start.plan.customerId !== customerId) ||
        (start.plan.orderId !== undefined && start.plan.orderId !== cardId) ||
        (start.plan.profileNo !== undefined && start.plan.profileNo !== profileNo)) throw uncertain;

    const secrets = [ticket, start.runToken];
    const ui = buttonsUI({ command, sleep, customerOnPage, customerId, ocid, logo: start.plan.logo, secrets });
    let done = false, finishing = false, reporting = false, activationId, currentStep;
    const post = async (action, data = {}) => {
      if (done || !record(data) || Object.keys(data).some(k => ["action","ticket","runToken","profileNo","cardId","customerId","orderId"].includes(k)) ||
          !["buttonsProgress", "buttonsGoals", "failed", "finish"].includes(action) ||
          (finishing && action !== "failed") ||
          (activationId && action !== "failed" && !(action === "finish" && data.campaignId === activationId) &&
            !(action === "buttonsProgress" && data.step === "ACTIVATE" && Object.keys(data).length === 1))) throw uncertain;
      if (action === "buttonsProgress" && failureCodes.has(data.step)) currentStep = data.step;
      if (action === "failed") {
        if (reporting) throw uncertain;
        reporting = true;
        data = { failureCode: failureCode(data.failureCode) };
      }
      if (action === "finish") finishing = true;
      const runToken = secrets.at(-1);
      const reply = await send({ ...data, cardId, customerId, profileNo, runToken, action }, runToken);
      if (reply?.ok !== true) throw uncertain;
      if (action === "finish" && reply.activation) {
        const { runToken: next, campaignId } = reply.activation;
        if (secrets.length !== 2 || start.stage === "activate" || !validToken(next) || secrets.includes(next) ||
            reply.activation.orderId !== cardId || reply.activation.customerId !== customerId ||
            (reply.activation.profileNo !== undefined && reply.activation.profileNo !== profileNo) ||
            typeof campaignId !== "string" || !/^[1-9]\d{0,18}$/.test(campaignId) || campaignId !== data.campaignId) throw uncertain;
        activationId = campaignId;
        secrets.push(next);
        finishing = false;
      } else if (action === "finish" || action === "failed") done = true;
      return reply;
    };
    let clicks = 0, scans = 0, imageClicks = 0;
    ui.onVisualAction = mode => { if (mode === "vision") imageClicks++; };
    ui.trace = step => recordStep(step + "-visao-" + imageClicks + "-" + clicks + "-" + scans);
    if (require.main === module && process.platform === "darwin") {
      ui.visualClick = async request => {
        scans++;
        const clicked = await visualClick(ui, command, request);
        if (clicked) clicks++;
        return clicked;
      };
    }
    ui.progress = step => post("buttonsProgress", { step });
    ui.onPending = async () => {
      if (!currentStep || finishing || done || reporting) return false;
      await ui.inspectStep?.();
      if (!activationId) await post("buttonsProgress", {step: currentStep, waiting: true});
      return true;
    };
    try {
      await ui.check();
      await runButtons(ui, start, post);
      ui.trace("completed");
    } catch (error) {
      if (done) return;
      if (reporting) throw uncertain;
      try { await post("failed", { failureCode: error?.code }); }
      catch { throw uncertain; }
    }
  }

  async function openTab(profileNo, order) {
    if (!validNo(profileNo)) throw new LocalError(400, "Informe o número do perfil como texto.");
    if (!accepts(profileNo)) throw new LocalError(403, "Perfil não autorizado neste conector.");
    if (busy) throw new LocalError(409, "Aguarde a abertura atual terminar.", "busy");
    busy = true;
    try {
      const current = await api(profileNo, "active?profile_no=" + profileNo);
      if (current.status !== "Active" && current.status !== "Inactive") throw new LocalError(502, unavailable);
      const data = current.status === "Active" ? current : await api(profileNo, "start", {
        profile_no: profileNo, last_opened_tabs: "0", cdp_mask: "0", password_filling: "0", password_saving: "0",
      });
      const customerId = await newTab(data, Socket, sleep, order && {
        customerId: order.customerId, run: (command, ocid) => execute(order, command, ocid),
      });
      if (order) return { opened: true, profileNo, customerId, submitted: true };
      return customerId ? { opened: true, profileNo, customerId } : { opened: true, profileNo };
    } catch (error) {
      if (error instanceof LocalError) throw error;
      throw new LocalError(502, unavailable);
    } finally { busy = false; }
  }

  function openAds(profileNo) { return openTab(profileNo); }

  async function handle(req, res) {
    const h = req.headers;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Vary", "Origin");
    res.setHeader("X-Content-Type-Options", "nosniff");
    function reply(status, body, code = "invalid") {
      if (status >= 400 && req.url === "/execute") body = { ...body, code };
      if (status >= 400) res.setHeader("Connection", "close");
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(body));
    }
    if (req.socket.remoteAddress !== HOST || h.host !== HOST + ":" + PORT || h.origin !== origin ||
        req.headersDistinct.host?.length !== 1 || req.headersDistinct.origin?.length !== 1) {
      return reply(403, { error: "Origem não autorizada." });
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    if (req.url === "/execute" && origin !== PRODUCTION) return reply(403, { error: "Origem não autorizada." });
    if (!["/open", "/execute"].includes(req.url)) return reply(404, { error: "Rota inválida." });
    if (req.method === "OPTIONS") {
      const ask = (h["access-control-request-headers"] || "").toLowerCase().split(",").map(s => s.trim());
      if (h["access-control-request-method"] !== "POST" || !ask.includes("x-onerundred-local") ||
          ask.some(name => !["content-type", "x-onerundred-local"].includes(name))) {
        return reply(403, { error: "Solicitação não permitida." });
      }
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Onerundred-Local");
      if (h["access-control-request-private-network"] === "true") res.setHeader("Access-Control-Allow-Private-Network", "true");
      return reply(204);
    }
    if (req.method !== "POST") return reply(405, { error: "Use POST." });
    if (h["x-onerundred-local"] !== "1") return reply(403, { error: "Cabeçalho obrigatório ausente ou inválido." });
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h["content-type"]) ||
        req.headersDistinct["content-type"]?.length !== 1 || h["content-encoding"]) {
      return reply(415, { error: "Envie JSON em UTF-8." });
    }
    const tooLarge = new LocalError(413, "Limite de 1 KiB por pedido.");
    const bad = req.url === "/execute" ? "Dados da ordem inválidos." : "Envie apenas o número do perfil em profileNo.";
    try {
      if (Number(h["content-length"]) > 1024) throw tooLarge;
      const body = await readBody(req.iterator({ destroyOnReturn: false }), 1024, tooLarge, new LocalError(400, bad));
      if (req.url === "/execute") {
        if (!body || Object.keys(body).length !== 4 || !validNo(body.profileNo) ||
            typeof body.customerId !== "string" || !/^\d{10}$/.test(body.customerId) ||
            typeof body.cardId !== "string" || !/^ads-[\w-]{1,120}$/.test(body.cardId) ||
            !validToken(body.ticket)) return reply(400, { error: bad });
        return reply(200, await openTab(body.profileNo, body));
      }
      if (!body || Object.keys(body).length !== 1 || !Object.hasOwn(body, "profileNo")) return reply(400, { error: bad });
      return reply(200, await openAds(body.profileNo));
    } catch (error) {
      if (error instanceof LocalError) return reply(error.status, { error: error.message }, error.code);
      return reply(400, { error: bad });
    }
  }
  return { openAds, handle };
}

if (require.main === module) {
  try {
    if (process.env.NODE_USE_ENV_PROXY === "1" || process.execArgv.includes("--use-env-proxy") ||
        /(?:^|\s)--use-env-proxy(?:\s|$)/.test(process.env.NODE_OPTIONS || "")) {
      throw new LocalError(400, "O conector requer conexão direta às portas locais.");
    }
    const { handle } = createConnector(process.argv.slice(2), { apiKey: process.env.ADSPOWER_API_KEY });
    const server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 5000, requestTimeout: 8000 }, handle);
    server.on("error", () => {
      console.error("Não foi possível abrir a porta local 3218.");
      process.exitCode = 1;
    });
    server.listen(PORT, HOST, () => console.log("Conector ativo em 127.0.0.1:3218. Ctrl+C para encerrar."));
  } catch (error) {
    console.error(error instanceof LocalError ? error.message : "Falha ao iniciar o conector local.");
    process.exitCode = 1;
  }
}

module.exports = { createConnector };
