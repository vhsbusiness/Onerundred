/* eslint-disable @typescript-eslint/no-require-imports -- Módulo local CommonJS sem dependências externas. */
const { createHash } = require("node:crypto");
/* eslint-enable @typescript-eslint/no-require-imports */

const stop = code => Object.assign(new Error(), { code });
const timeout = 15_000;

// Executado no contexto principal apenas da nova aba. O teste e a ação são
// síncronos, para impedir que uma troca de conta se intercale entre os dois.
function guarded(ocid, customerId, fn, args) {
  if (location.origin !== "https://ads.google.com" || location.hostname !== "ads.google.com" ||
      !location.pathname.startsWith("/aw/") || location.username || location.password) return null;
  const ids = new URLSearchParams(location.search).getAll("ocid");
  if (ids.length !== 1 || ids[0] !== ocid) return null;
  const numbers = document.title.match(/\b(?:\d{3}-\d{3}-\d{4}|\d{10})\b/g) || [];
  if (numbers.some(id => id.replace(/-/g, "") !== customerId)) return null;
  return { valid: true, value: fn(...args) };
}

// O seletor é sempre uma função local do módulo de campanha. Não usamos
// arquivos do Mac, a área de transferência ou URLs de download.
function attach(findInput, data, name) {
  const input = findInput();
  if (!(input instanceof HTMLInputElement) || input.type !== "file" || input.disabled ||
      !input.isConnected || input.ownerDocument !== document || input.files?.length) return false;
  const acceptsPng = /^(?:image\/(?:png|\*)|\.png)$/i;
  const allowed = (input.accept || "").split(",").some(v => acceptsPng.test(v.trim()));
  if (input.accept && !allowed) return false;
  if (!input.getClientRects().length) {
    const dialog = input.closest('[role="dialog"],[role="alertdialog"],dialog[open],material-dialog');
    const visible = el => el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]');
    const logo = el => visible(el) && /logotipo|logo da empresa|business logo/i.test(el.innerText);
    if (!(dialog && logo(dialog)) && ![...(input.labels || [])].some(logo)) return false;
  }
  if (input.form?.action && new URL(input.form.action, location.href).origin !== location.origin) return false;
  const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name, {type: "image/png"});
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  if (input.files?.length !== 1 || input.files[0].name !== name || input.files[0].size !== file.size) return false;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function buttonsUI({ command, sleep, customerOnPage, customerId, ocid, logo, secrets }) {
  const identity = JSON.stringify(ocid) + "," + JSON.stringify(customerId);
  // fn vem somente dos módulos locais. Dados externos são argumentos JSON,
  // nunca código. Nenhuma das credenciais da execução vai para a página.
  async function evaluate(source, args, remaining = 10_000) {
    const data = JSON.stringify(args);
    if (secrets.some(s => data.includes(s))) throw stop("ACCOUNT");
    const expression = "(" + guarded.toString() + ")(" + identity + ",(" + source + "),JSON.parse(" + JSON.stringify(data) + "))";
    const reply = await command("Runtime.evaluate", { expression, returnByValue: true, silent: true }, Math.min(remaining, 10_000));
    const result = reply?.result?.value;
    if (result?.valid !== true) throw stop("ACCOUNT");
    return result.value;
  }
  async function waitFor(fn, args, check = false) {
    let until = Date.now() + timeout;
    let menu = false;
    // Só prolongue a espera quando o controle ainda não apareceu. Um comando
    // com resposta incerta ou uma conta divergente não entra nesta retomada.
    let attempts = 0;
    for (let i = 0; ; i++) {
      if (i >= 100 || Date.now() >= until) {
        if (check || attempts === 2 || !await ui.onPending?.()) break;
        attempts++;
        i = 0;
        until = Date.now() + timeout * 2;
      }
      const remaining = Math.max(1, until - Date.now());
      const value = await evaluate(fn, check ? [menu, "check"] : args, remaining);
      if (check) {
        if (value === "menu-opened") menu = true;
        else if (value === customerId || (value === "bound" && !menu)) {
          if (menu) await sleep(150);
          return true;
        } else if (value) throw stop("ACCOUNT");
      } else if (value) return value;
      await sleep(Math.max(0, Math.min(attempts ? 300 : 150, until - Date.now())));
    }
    throw check ? stop("ACCOUNT") : new Error();
  }
  const base64 = value => typeof value === "string" && value.replace(/^data:image\/png;base64,/, "");
  const ui = {
    sleep,
    eval(fn, ...args) { return evaluate(Function.prototype.toString.call(fn), args); },
    wait(fn, ...args) { return waitFor(Function.prototype.toString.call(fn), args); },
    async check() {
      try { return await waitFor(customerOnPage.toString(), [], true); }
      catch { throw stop("ACCOUNT"); }
    },
    async uploadPng(fn, png) {
      const data = base64(png);
      if (!data || data !== base64(logo) || data.length > 7_000_000) throw stop("LOGO");
      const bytes = Buffer.from(data, "base64");
      if (bytes.length < 57 || bytes.length > 5_000_000 || bytes.toString("base64") !== data ||
          bytes.toString("hex", 0, 8) !== "89504e470d0a1a0a" || bytes.toString("ascii", 12, 16) !== "IHDR" ||
          bytes.toString("ascii", bytes.length - 8, bytes.length - 4) !== "IEND") throw stop("LOGO");
      const name = "onerundred-" + createHash("sha256").update(bytes).digest("hex").slice(0, 16) + ".png";
      const wrapped = "(data,name)=>(" + attach.toString() + ")((" + Function.prototype.toString.call(fn) + "),data,name)";
      if (!await evaluate(wrapped, [data, name])) throw stop("LOGO");
      return name;
    },
  };
  return ui;
}

module.exports = { buttonsUI };
