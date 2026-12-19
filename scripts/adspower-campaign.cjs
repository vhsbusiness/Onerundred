// Interface PT-BR do Google Ads. Somente controles visíveis da guia conferida pelo conector.
// https://support.google.com/google-ads/answer/13695389?hl=pt-BR
// https://support.google.com/google-ads/answer/15973205?hl=pt-BR
/* eslint-disable @typescript-eslint/no-require-imports -- Conector CommonJS autônomo. */
const { createHash } = require("node:crypto");
/* eslint-enable @typescript-eslint/no-require-imports */

function stop(code) {
  throw Object.assign(new Error(code), { code });
}

function inputs(plan, activate) {
  const valid = (v, max) => typeof v === "string" && v.trim() && v.length <= max && !/[<>\p{Cc}]/u.test(v);
  if (!plan || !/^Onerundred-[0-9a-f]{20}-$/.test(plan.marker) || !valid(plan.name, 140) ||
      !plan.name.startsWith(plan.marker) || !/^[a-f0-9]{20} [A-Z]{2} .+/.test(plan.name.slice(plan.marker.length)))
    stop("CAMPAIGN");
  if (activate && (typeof plan.campaignId !== "string" || !/^[1-9]\d{0,18}$/.test(plan.campaignId))) stop("ACTIVATE");
  if ((plan.dailyBudget !== undefined && plan.dailyBudget !== 30) ||
      (plan.currency !== undefined && plan.currency !== "BRL")) stop("BUDGET");
  if (!/^[A-Z]{2}$/.test(plan.country) || plan.name.slice(plan.marker.length + 21, plan.marker.length + 23) !== plan.country)
    stop("COUNTRY");
  const country = new Intl.DisplayNames("pt-BR", { type: "region", fallback: "none" }).of(plan.country);
  if (!country || country === plan.country) stop("COUNTRY");
  if (typeof plan.videoId !== "string" || !/^[\w-]{11}$/.test(plan.videoId)) stop("VIDEO");
  if (typeof plan.logo !== "string" || plan.logo.length > 7000000) stop("LOGO");
  const png = plan.logo.replace(/^data:image\/png;base64,/, "");
  const bytes = Buffer.from(png, "base64");
  if (bytes.length < 57 || bytes.length > 5000000 || bytes.toString("base64") !== png ||
      bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || bytes.readUInt32BE(16) < 128 ||
      bytes.readUInt32BE(16) > 4096 || bytes.readUInt32BE(16) !== bytes.readUInt32BE(20)) stop("LOGO");
  const file = "onerundred-" + createHash("sha256").update(bytes).digest("hex").slice(0, 16) + ".png";
  const business = plan.creative?.businessName?.text;
  if (!valid(business, 25) || !valid(plan.url, 267) ||
      !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}[a-z]{2,63}\/store$/.test(plan.url)) stop("COPY");
  const copy = ["headlines", "longHeadlines", "descriptions"].map((key, i) => {
    const group = plan.creative[key];
    if (!Array.isArray(group) || group.length !== 5 || group.some(a => !valid(a?.text, i ? 90 : 40))) stop("COPY");
    return group.map(a => a.text);
  });
  if (new Set(copy.flat()).size !== 15) stop("COPY");
  return { png, data: { name: plan.name, marker: plan.marker, country, business, copy, file, url: plan.url,
    videoId: plan.videoId, auto: plan.autoActivate === true, campaignId: activate ? plan.campaignId : "" } };
}

// Função autocontida. Durante wait só observa. Um clique é emitido uma vez por eval.
function page(q, act) {
  const blocked = { blocked: true };
  const norm = s => (s || "").replace(/\s+/g, " ").trim();
  const key = s => norm(s).replace(/^[+＋]\s*/, "").toLocaleLowerCase("pt-BR");
  const text = el => norm(el?.innerText || el?.textContent);
  const attr = (el, k) => el?.getAttribute(k) || "";
  const label = el => norm(attr(el, "aria-label") || attr(el, "title") || text(el));
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]');
  const all = (sel, root = document) => [...root.querySelectorAll(sel)].filter(visible);
  const dialogs = all('[role="dialog"],[role="alertdialog"],dialog[open],material-dialog').filter(d => text(d) || d.querySelector("button,input"));
  const root = dialogs.at(-1) || document;
  const buttons = 'button,a[href],[role="button"],[role="menuitem"],[role="tab"],[role="radio"],[role="checkbox"],[role="option"],' +
    'material-button,material-fab,material-radio,material-checkbox,material-select-item,input[type="checkbox"],input[type="radio"]';
  const controls = all(buttons, root);
  const names = (q.labels || []).map(key);
  const enabled = el => !el.disabled && attr(el, "aria-disabled") !== "true" && !el.hasAttribute("disabled");
  const selected = el => {
    for (const k of ["aria-checked", "aria-selected", "aria-pressed"]) {
      const v = attr(el, k);
      if (v) return v === "true" ? true : v === "false" ? false : null;
    }
    if (typeof el.checked === "boolean" && ["radio", "checkbox"].includes(attr(el, "type"))) return el.checked;
    return null;
  };
  function click(items, desired) {
    if (items.length > 1) return blocked;
    const el = items[0];
    if (!el) return false;
    if (typeof desired === "boolean") {
      if (selected(el) === desired) return true;
      if (selected(el) === null) return blocked;
    }
    if (!enabled(el)) return false;
    if (act) el.click();
    return true;
  }
  const matching = (labels, scope = controls) => scope.filter(el => labels.includes(key(label(el))));
  // Alguns cartões de opção têm o título e uma descrição no mesmo botão.
  const captions = labels => controls.filter(el => labels.includes(key(label(el))) ||
    all("span,strong,h2,h3,h4",el).some(n => labels.includes(key(text(n)))));
  const list = /^\/aw\/campaigns\/?$/.test(location.pathname);
  const busy = all('[role="progressbar"],[aria-busy="true"]').length > 0;
  if (dialogs.some(d => /autorizar (?:acesso|agora|o acesso)|verifique sua identidade|confirmar sua identidade|fazer login|conceder acesso|verificação em duas etapas/i.test(text(d))))
    return blocked;
  if (q.op === "dismiss") {
    if (!dialogs.length || !/saldo (?:insuficiente|baixo|esgotado)|adicione fundos/i.test(text(root))) return false;
    return click(matching(["agora não","dispensar","fechar","mais tarde"]));
  }
  if (q.op === "screen") {
    if (busy) return false;
    if (dialogs.length) {
      if (/rascunho|retomar campanha|continuar de onde parou/i.test(text(root))) {
        if (!text(root).includes(norm(q.data.name))) return blocked;
        return "resume";
      }
      return blocked;
    }
    if (all("input").some(n => key(attr(n,"aria-label") || attr(n,"placeholder")).startsWith("nome da campanha"))) return "settings";
    const available = q.visual ? captions : matching;
    if (available(["geração de demanda","geração de demanda (demand gen)"]).length) return "type";
    if (available(["vendas"]).length) return "goal";
    return false;
  }
  if (q.op === "visual") {
    if (busy || dialogs.length || list) return false;
    const matches = captions(names);
    if (matches.length > 1) return blocked;
    if (!matches.length) return false;
    if (q.choice && selected(matches[0]) === true) return "selected";
    return enabled(matches[0]);
  }
  if (q.op === "resume") {
    if (dialogs.length !== 1 || !text(root).includes(norm(q.data.name))) return blocked;
    const items = all('tr,[role="row"],[role="listitem"],material-list-item', root);
    const exact = items.filter(n => text(n).includes(norm(q.data.name)));
    if (items.length && exact.length !== 1) return blocked;
    return click(matching(["retomar rascunho","continuar de onde parou","continuar editando","retomar campanha"],
      exact.length ? all(buttons,exact[0]) : controls));
  }
  if (q.op === "adReady") return !busy && matching(["anúncio em vídeo","anúncio de vídeo","vídeo"]).length > 0;
  if (q.op === "uploadReady") return dialogs.length > 0 &&
    (!!root.querySelector('input[type="file"]') || matching(["fazer upload","upload","enviar"]).length > 0);
  if (q.op === "afterPublish") {
    if (busy) return false;
    if (list && !dialogs.length) return "list";
    if (matching(["ir para campanhas","ver campanhas","continuar para campanhas"]).length) return "back";
    if (!dialogs.length && /campanha (?:foi )?(?:criada|publicada)/i.test(text(document.body))) return "done";
    return false;
  }
  if (q.op === "click" || q.op === "choice" || q.op === "toggle" || q.op === "selected") {
    if (q.dialog && !dialogs.length) return false;
    if (dialogs.length && !q.dialog && q.op !== "choice") return blocked;
    const matches = matching(names);
    if (q.op === "selected") return matches.length === 1 && selected(matches[0]) === q.on;
    if (q.op === "choice" && matches.length === 1 && selected(matches[0]) === true) return true;
    return click(matches, q.on);
  }
  if (q.op === "navigate") {
    if (busy) return false;
    if (list && !dialogs.length) return "ready";
    const clean = n => key(n).replace(/^(?:campaign|campaigns|expand_more)\s+/, "")
      .replace(/\s+(?:expand_more|expand_less|arrow_drop_down)$/,"");
    const campaign = n => [text(n),label(n)].some(s => clean(s) === "campanhas");
    const leaf = nodes => nodes.filter(n => !nodes.some(other => other !== n && n.contains(other)));
    let choices, kind;
    if (dialogs.length) {
      if (!/^\/aw\/(?:conversions|goals)\//.test(location.pathname) ||
          !/configuração da tag|gerenciador de tags do google/i.test(text(root)) ||
          !/rótulo de conversão|id de conversão/i.test(text(root))) return blocked;
      choices = matching(["concluído","fechar","concluir"]);
      kind = "tag";
    } else {
      const links = all("a[href]").filter(campaign);
      const navigation = 'nav *,[role="navigation"] *,[role="tree"] *,[class*="navigation"] *';
      const contextual = n => !n.closest('a[href],tr,[role="row"],particle-table-row,[aria-disabled="true"]');
      const direct = links.filter(el => {
        const u = new URL(attr(el, "href"), location.href);
        const account = new URL(location.href).searchParams.get("ocid");
        return u.origin === location.origin && /^\/aw\/campaigns\/?$/.test(u.pathname) &&
          (!u.searchParams.has("ocid") || (u.searchParams.getAll("ocid").length === 1 && u.searchParams.get("ocid") === account));
      });
      const options = [
        ["link",direct],
        ["menu",all('material-list-item,[role="treeitem"],[role="menuitem"],[role="link"]')],
        ["control",controls],
        ["nav",all(navigation)],
      ];
      for (const [type,nodes] of options) {
        const found = type === "link" ? nodes : leaf(nodes.filter(n => contextual(n) && campaign(n)));
        if (!found.length) continue;
        kind = type;
        choices = found;
        break;
      }
    }
    if (!choices?.length) return false;
    if (choices.length !== 1) return blocked;
    if (!enabled(choices[0]) || q.visited.includes(kind)) return false;
    if (!act) return kind;
    if (q.kind !== kind) return blocked;
    return click(choices);
  }
  if (q.op === "list") return list && !dialogs.length && !busy;
  if (q.op === "field" || q.op === "count" || q.op === "read") {
    const fields = all('input,textarea', root).filter(el =>
      !["hidden","radio","file","checkbox","submit"].includes(attr(el, "type")) && !el.readOnly && enabled(el));
    const matches = fields.filter(el => {
      const values = [attr(el, "aria-label"), attr(el, "placeholder"), attr(el, "title"),
        ...Array.from(el.labels || [], l => text(l)), text(el.closest("label"))];
      return values.some(v => names.includes(key(v).replace(/\s*(?:\*|\(obrigatório\)|\(opcional\))$/i, "")
        .replace(q.series ? /\s+\d+(?:\s+de\s+5)?$/ : /$^/, "")));
    });
    if (q.op === "count") return { count: matches.length };
    if (!q.series && matches.length > 1) return blocked;
    const el = matches[q.index || 0];
    if (!el) return false;
    if (q.budget) {
      const context = text(el.closest("material-input,material-form-field,[role=group]") || el.parentElement || el.parentNode);
      if (!/(?:\bBRL\b|R\$)/i.test(context) || /US\$|USD|€|orçamento total/i.test(context)) return blocked;
    }
    const current = norm(el.value);
    if (q.op === "read") return q.budget ? /^(?:R\$\s*)?30(?:[,.]00)?$/.test(current) : current === norm(q.value);
    if (act && current !== q.value) {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      el.focus();
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, q.value);
      el.dispatchEvent(new Event("input", { bubbles:true }));
      el.dispatchEvent(new Event("change", { bubbles:true }));
      el.blur();
    }
    return true;
  }
  const d = q.data;
  // O custo e o orçamento podem estar na mesma linha. Só o valor
  // imediatamente ligado ao período ou ao rótulo diário comprova a verba.
  const daily = s => {
    if (/USD|US\$|€|orçamento total/i.test(s)) return false;
    const amounts = [...s.matchAll(/(?:orçamento\s+(?:médio\s+)?di[áa]rio(?:\s+médio)?\s*:?\s*)?(?:R\$\s*[\d.,]+|[\d.,]+\s*BRL)(?:\s*(?:\/\s*dia|por dia)\b)?/gi)]
      .map(m => m[0]).filter(part => /di[áa]rio|\/\s*dia|por dia/i.test(part));
    return amounts.length === 1 && /(?:R\$\s*30(?:,00)?(?![\d.,])|(?:^|\s)30(?:,00)?\s*BRL)/i.test(amounts[0]);
  };
  const purchase = s => /^(?:compras?|onerundred - compra)(?:\s*\(site\))?$/i.test(norm(s));
  if (q.op === "goals") {
    if (busy || dialogs.length) return false;
    // Opções da campanha em edição, nunca as configurações padrão da conta.
    const groups = all('fieldset,[role="group"]',root).filter(g => /^metas? de conversão$/i.test(label(g)) ||
      all("legend,h2,h3,[role=heading]",g).some(el => /^metas? de conversão$/i.test(text(el))));
    if (!groups.length) return "absent";
    if (groups.length !== 1) return blocked;
    const options = all('[role="checkbox"],input[type="checkbox"]',groups[0]);
    const buys = options.filter(el => purchase(label(el)));
    if (buys.length !== 1 || options.some(el => selected(el) === null)) return blocked;
    const target = !selected(buys[0]) ? buys[0] : options.find(el => el !== buys[0] && selected(el));
    if (!target) return "confirmed";
    if (!act) return "change";
    return click([target], target === buys[0]);
  }
  if (["lookup","detail","status","enable","start"].includes(q.op)) {
    if (!list || busy || dialogs.length) return false;
    if (matching(["próxima página","página seguinte","página anterior"]).some(enabled)) return blocked;
    const body = text(document.body);
    const inventory = all('tr,[role="row"],.particle-table-row,particle-table-row')
      .filter(r => all("a[href]",r).some(a => new URL(attr(a,"href"),location.href).searchParams.has("campaignId")));
    const count = body.match(/\b(\d+)\s*(?:a|[-–])\s*(\d+)\s+de\s+([\d.]+)\b/i);
    const first = inventory.length ? "1" : "0";
    if (count && (count[1] !== first || count[2] !== count[3] || Number(count[3]) !== inventory.length)) return blocked;
    const rows = inventory.filter(r => text(r).includes(d.marker) ||
      all("a[href]",r).some(a => label(a).includes(d.marker)));
    if (rows.length > 1) return blocked;
    if (!rows.length) {
      if ((q.op !== "lookup" && q.op !== "start") || q.required || q.expected || d.campaignId) return false;
      if (/filtros aplicados|nenhum resultado|remover filtros/i.test(body)) return blocked;
      const empty = /(?:ainda não tem campanhas|nenhuma campanha (?:criada|encontrada)|crie sua primeira campanha|comece a criar sua primeira campanha)/i.test(body);
      if (empty && inventory.length) return blocked;
      if (!empty && (!count || !inventory.length)) return false;
      if (q.op === "start") return click(matching(names));
      return { empty: true };
    }
    if (q.op === "start") return blocked;
    const row = rows[0];
    const links = all("a[href]", row).filter(n => text(n) === norm(d.name) || label(n) === norm(d.name));
    if (links.length !== 1 || !daily(text(row)) || !/gera[cç][aã]o de demanda/i.test(text(row))) return blocked;
    const href = new URL(attr(links[0], "href"), location.href);
    const id = href.searchParams.get("campaignId");
    if (href.searchParams.getAll("campaignId").length !== 1 || href.origin !== location.origin || !/^\/aw\//.test(href.pathname) || !/^[1-9]\d{0,18}$/.test(id) ||
        (d.campaignId && id !== d.campaignId) || (q.id && q.id !== id)) return blocked;
    const states = all('button,[role="button"],[aria-label],[title]', row).filter(n =>
      /^(?:status da campanha:?\s*)?(?:pausada|ativada|ativa)$/i.test(label(n)));
    if (states.length !== 1) return blocked;
    const status = /pausada/i.test(label(states[0])) ? "PAUSED" : "ENABLED";
    if (q.op === "detail") return click(links);
    if (q.op === "status") {
      if (matching(["ativar","ativar campanha"]).length) return blocked;
      return status === "PAUSED" ? click(states) : blocked;
    }
    if (q.op === "enable") {
      const choices = matching(["ativar", "ativar campanha"]).filter(n => n.closest('[role="menu"],[role="listbox"],material-popup'));
      return status === "PAUSED" && id === d.campaignId ? click(choices) : blocked;
    }
    return q.expected && status !== q.expected ? false : { campaignId:id, status };
  }
  if (q.op === "target") {
    const locations = all('[role="option"],[role="row"],li,tr,material-select-item', root).filter(el => {
      const raw = key(text(el)).replace(/\s+(?:segmentar|incluir|adicionar|excluir).*$/, "").replace(/\s*[-,·]?\s*país$/, "");
      return raw === key(d.country);
    });
    if (locations.length !== 1) return locations.length ? blocked : false;
    return click(matching(["segmentar", "incluir", "adicionar"], all(buttons, locations[0])));
  }
  if (q.op === "country") {
    const locations = all('material-chip,[role="listitem"],[aria-label^="Remover local"]', root)
      .map(el => key(text(el) || label(el)).replace(/^remover local:? /, "").replace(/\s*(?:país|remover|×)$/, "").trim());
    return locations.length === 1 && locations[0] === key(d.country);
  }
  const exactVideo = el => {
    const ref = attr(el,"href") || attr(el,"src");
    if (!ref) return false;
    const url = new URL(ref,location.href);
    if (url.protocol !== "https:") return false;
    if (/^(www\.|m\.)?youtube\.com$/.test(url.hostname)) return url.searchParams.get("v") === d.videoId ||
      ["/embed/" + d.videoId,"/shorts/" + d.videoId].includes(url.pathname);
    return url.hostname === "youtu.be" ? url.pathname === "/" + d.videoId :
      /^(?:i|img)\.ytimg\.com$/.test(url.hostname) && url.pathname.split("/")[2] === d.videoId;
  };
  const video = area => all('a[href],img[src],iframe[src]', area).some(exactVideo);
  const logo = area => all('img,[aria-label],[title]',area).some(el =>
    [attr(el,"alt"),attr(el,"title"),label(el)].some(s => norm(s) === d.file)) || text(area).includes(d.file);
  if (q.op === "pickVideo") {
    const targets = all('[role="option"],tr,[role="row"],material-list-item', root).filter(el => video(el));
    if (targets.length !== 1) return targets.length ? blocked : false;
    const el = targets[0];
    if (selected(el) === true) return true;
    const select = matching(["selecionar","adicionar"],all(buttons,el));
    return click(select.length ? select : [el]);
  }
  if (q.op === "video") return !dialogs.length && video(document);
  if (q.op === "logo") return !dialogs.length && logo(document.body);
  if (q.op === "file") return dialogs.length && logo(root);
  if (q.op === "review" || q.op === "publish") {
    if (busy || dialogs.length) return false;
    if (list && q.op === "review" && q.formChecked && !q.id) return "list";
    const area = document.body;
    const body = text(area);
    if (q.id && new URL(location.href).searchParams.get("campaignId") !== q.id) return false;
    if (!body.includes(norm(d.name))) return false;
    if (q.id) {
      const links = all("a[href]").filter(el => {
        const u = new URL(attr(el,"href"),location.href);
        return u.origin === location.origin && /^\/aw\//.test(u.pathname) && u.searchParams.get("campaignId") === q.id;
      });
      if (q.open) return click(matching([key(q.open)],links));
      if (!q.section && ["configurações da campanha","grupos de anúncios","anúncios"].every(name =>
        matching([name],links).length === 1)) return "sections";
    }
    const lines = (area.innerText || area.textContent || "").split("\n").map(norm);
    const amounts = lines.filter(line => /(?:\/\s*dia|por dia|orçamento.*di[áa]ri[oa])/i.test(line) && /(?:R\$|BRL|US\$|USD|€)/.test(line));
    if (amounts.some(line => !daily(line))) return blocked;
    if ((!q.section || q.section === "settings") && (!daily(body) || !/gera[cç][aã]o de demanda/i.test(body))) return false;
    const channels = lines.filter(line => /^cana(?:l|is)\s*:/i.test(line));
    if (channels.some(line => !/youtube/i.test(line) || /gmail|todos|display|discover|maps/i.test(line))) return blocked;
    const countries = lines.filter(line => /^(?:locais|local|segmentação geográfica)\s*:/i.test(line));
    if (countries.some(line => key(line.split(":").slice(1).join(":")).replace(/,? país$/, "") !== key(d.country))) return blocked;
    if (lines.some(line => /^(?:estratégia de lances|lances):/i.test(line) && !/maximizar conversões/i.test(line))) return blocked;
    const goals = lines.filter(line => /^(?:metas? de conversão|objetivos? de conversão)\s*:/i.test(line));
    if (goals.some(line => !purchase(line.slice(line.indexOf(":") + 1)))) return blocked;
    const hasPurchase = goals.length === 1 || lines.some(purchase);
    if ((!q.section || q.section === "settings") && !hasPurchase && !q.purchaseChecked) return false;
    const settings = /maximizar conversões/i.test(body);
    const group = countries.length === 1 && channels.length === 1;
    const creative = lines.includes(d.url) && lines.includes(d.business) &&
      d.copy.flat().every(t => lines.includes(norm(t))) && video(area) && logo(area);
    if (q.section === "settings") return settings;
    if (q.section === "group") return group;
    if (q.section === "creative") return creative && lines.includes(d.marker + "video");
    const detailed = settings && group && creative;
    // Na retomada, confirmar todos os recursos salvos. No novo formulário os campos
    // já foram relidos antes de avançar. Uma revisão resumida pode omitir o criativo.
    if (!detailed && (q.id || !q.formChecked || !/revisar campanha|resumo da campanha|revisão da campanha/i.test(body) ||
        /\bhttps?:\/\/|\.png\b/i.test(body) || video(area))) return false;
    if (q.op === "review") return true;
    const targets = matching(d.auto ? ["publicar campanha","criar campanha"] :
      ["publicar campanha pausada","criar campanha pausada"]);
    return click(targets);
  }
  return blocked;
}

function pngInput() {
  const dialogs = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"],dialog[open],material-dialog')]
    .filter(d => d.getClientRects().length && !d.closest('[hidden],[inert],[aria-hidden="true"]'));
  const modal = dialogs.at(-1);
  if (!modal || !/logotipo|logo da empresa/i.test(modal.innerText)) return null;
  const inputs = [...modal.querySelectorAll('input[type="file"]')].filter(el =>
    !el.disabled && (!el.accept || /image\/(?:png|\*)|\.png/i.test(el.accept)));
  return inputs.length === 1 ? inputs[0] : null;
}

async function control(ui, plan, activate) {
  const { data, png } = inputs(plan, activate);
  let code = "CAMPAIGN";
  // A busca pode aguardar o carregamento. O comando correspondente jamais é repetido.
  async function observe(q, optional = false) {
    const found = optional ? await ui.eval(page, q, false) : await ui.wait(page, q, false);
    if (found?.blocked || (!optional && !found)) stop(code);
    return found;
  }
  async function action(q, optional = false) {
    if (!await observe(q, optional)) return false;
    const result = await ui.eval(page, q, true);
    if (result !== true) stop(code);
    await ui.sleep(160);
    return true;
  }
  const click = (labels, optional = false, dialog = false) => action({ op:"click", labels, dialog }, optional);
  const choose = (labels, optional = false) => action({ op:"choice", labels }, optional);
  async function toggle(labels, on, optional = false) {
    if (await action({ op:"toggle", labels, on }, optional))
      await observe({ op:"selected", labels, on });
  }
  async function set(labels, value, extra = {}, optional = false) {
    const q = { labels, value, ...extra };
    if (await action({ op:"field", ...q }, optional)) {
      await observe({ op:"read", ...q });
      return true;
    }
    return false;
  }
  // Só navegação reversível e rótulos locais. Um erro no clique por
  // coordenadas não autoriza um segundo clique pelo documento.
  const visual = typeof ui.visualClick === "function";
  async function visualClick(labels, kind) {
    const clicked = await ui.visualClick({ labels, scope:"campaign", kind });
    if (typeof clicked !== "boolean") stop(code);
    return clicked;
  }
  async function navigate(labels, choice = false, optional = false) {
    if (visual) {
      const available = await observe({ op:"visual", labels, choice }, true);
      if (available === "selected") return true;
      if (available && await visualClick(labels, choice ? "choice" : "button")) {
        await ui.sleep(160);
        return true;
      }
    }
    return choice ? choose(labels,optional) : click(labels,optional);
  }
  const next = () => navigate(["Avançar","Continuar","Próxima","Próximo"]);
  async function list() {
    // A barra lateral pode abrir um segundo menu. Espere uma mudança real em vez
    // de clicar novamente no mesmo item enquanto o painel está carregando.
    const visited = [];
    while (visited.length < 5) {
      const q = { op:"navigate", visited };
      const kind = await observe(q);
      if (kind === "ready") break;
      const clicked = visual && kind !== "tag" && await visualClick(["Campanhas"],kind === "link" ? "link" : "button");
      if (!clicked && await ui.eval(page,{ ...q, kind },true) !== true) stop(code);
      visited.push(kind);
      await ui.sleep(160);
    }
    await observe({ op:"list" });
    await ui.check();
  }
  // Não reenvie um comando ao perder sua resposta. Só a conta conferida e o
  // registro da campanha na lista podem confirmar o resultado de um clique.
  async function submitOnce(q) {
    await observe(q);
    if (q.op === "enable") await ui.progress?.("ACTIVATE");
    try {
      const result = await ui.eval(page, q, true);
      if (result === true) return true;
      if (result === false || result?.blocked) stop(code);
    } catch (error) {
      if (error?.code) throw error;
    }
    await ui.check();
    return false;
  }
  async function verifySaved(existing) {
    const id = existing.campaignId;
    await action({ op:"detail", data, id });
    if (await observe({ op:"review", data, id }) === "sections") {
      for (const [section, open] of [["settings","Configurações da campanha"],["group","Grupos de anúncios"],["creative","Anúncios"]]) {
        await action({ op:"review", data, id, open });
        await observe({ op:"review", data, id, section });
      }
    }
    await list();
    return observe({ op:"lookup", data, id, expected:existing.status });
  }
  async function readPublished(acknowledged) {
    await list();
    const created = await observe({ op:"lookup", data, required:true, expected:data.auto ? undefined : "PAUSED" });
    if (!created.campaignId) stop(code);
    return acknowledged ? created : verifySaved(created);
  }
  async function saveMedia() {
    await ui.check();
    await click(["Salvar","Concluído","Concluir"], false, true);
  }
  try {
    await ui.check();
    await action({ op:"dismiss" },true);
    await list();
    let existing = await observe({ op:"lookup", data });
    // Ao abrir a tabela o Ads pode exibir uma lista vazia por alguns instantes.
    // O próprio clique de criação também confere se a ordem continua ausente.
    for (const delay of [300, 700, 1000]) {
      if (!existing.empty) break;
      await ui.sleep(delay);
      existing = await observe({ op:"lookup", data });
    }
    if (!existing.empty) {
      const id = existing.campaignId;
      code = "REVIEW";
      const verified = await verifySaved(existing);
      if (!activate && !data.auto && verified.status === "ENABLED") stop("REVIEW");
      if (!activate || verified.status === "ENABLED") return verified;
      code = "ACTIVATE";
      await ui.check();
      await action({ op:"status", data, id });
      const acknowledged = await submitOnce({ op:"enable", data, id });
      await ui.check();
      const enabled = await observe({ op:"lookup", data, id, expected:"ENABLED" });
      return acknowledged ? enabled : await verifySaved(enabled);
    }
    if (activate) stop("ACTIVATE");
    await ui.check();
    const start = (labels, optional) => action({ op:"start", data, labels },optional);
    if (!await start(["Nova campanha","Criar uma campanha"], true)) {
      await start(["Criar","Criar campanha"]);
      await start(["Campanha","Nova campanha"]);
    }
    const currentScreen = () => observe({ op:"screen", data, visual });
    let screen = await currentScreen();
    if (screen === "goal") {
      await navigate(["Vendas"],true);
      if (!await observe({ op:visual ? "visual" : "choice", labels:["Geração de demanda","Geração de demanda (Demand Gen)"] },true)) await next();
      screen = await currentScreen();
    }
    if (screen === "type") {
      await navigate(["Geração de demanda","Geração de demanda (Demand Gen)"],true);
      const fields = await observe({ op:"count", labels:["Nome da campanha"] });
      if (!fields.count) await next();
      screen = await currentScreen();
    }
    if (screen === "resume") {
      await ui.check();
      await action({ op:"resume", data });
    } else if (screen !== "settings") stop("CAMPAIGN");
    await set(["Nome da campanha"],data.name);
    await choose(["Maximizar conversões","Conversões"]);
    let purchaseChecked = false;
    for (let i = 0; i < 10; i++) {
      const goals = await observe({ op:"goals" });
      if (goals === "absent") break;
      if (goals === "confirmed") {
        purchaseChecked = true;
        break;
      }
      if (i === 9) stop("REVIEW");
      await action({ op:"goals" });
    }
    await choose(["Não, esta campanha não tem anúncios políticos da UE","Não, esta campanha não inclui anúncios políticos da UE"], true);
    code = "BUDGET";
    const budget = ["Orçamento diário médio","Orçamento diário","Orçamento médio diário","Diário"];
    await choose(budget,true);
    await set([...budget,"Orçamento","Valor do orçamento"],"30",{ budget:true });
    await ui.check();
    await next();
    code = "CAMPAIGN";
    await set(["Nome do grupo de anúncios","Nome do grupo"],data.name);
    await navigate(["Quero escolher","Selecionar canais manualmente"],true);
    await toggle(["YouTube"], true);
    for (const labels of [["In-feed no YouTube","In-feed do YouTube"],["In-stream no YouTube","In-stream do YouTube"],["YouTube Shorts"]])
      await toggle(labels,true,true);
    for (const channel of ["Gmail","Discover","Maps","Rede de Display do Google"])
      await toggle([channel],false,true);
    code = "COUNTRY";
    await choose(["Inserir outro local","Inserir outro local para segmentação","Escolher locais"],true);
    await set(["Pesquisar locais","Pesquisar um local","Insira um local para segmentar","Insira um local para incluir ou excluir",
      "Digite um local para segmentar ou excluir"],data.country);
    await action({ op:"target", data });
    await observe({ op:"country", data });
    await ui.check();
    await next();
    code = "VIDEO";
    await observe({ op:"adReady" });
    if (!await navigate(["Anúncio em vídeo","Anúncio de vídeo"],true,true)) {
      await toggle(["Vídeo"],true);
      await toggle(["Imagem"],false,true);
      await toggle(["Carrossel"],false,true);
    }
    await navigate(["Vídeos","Adicionar vídeo","Adicionar vídeos","Selecionar vídeos"]);
    await set(["Pesquisar no YouTube","Pesquisar vídeos","Pesquise um vídeo ou cole o URL do YouTube",
      "Pesquise um vídeo ou cole um URL do YouTube","Pesquisar ou colar URL do YouTube","URL do vídeo do YouTube"],
      "https://www.youtube.com/watch?v=" + data.videoId);
    await action({ op:"pickVideo", data });
    await saveMedia();
    await observe({ op:"video", data });
    code = "LOGO";
    await navigate(["Logotipos","Adicionar logotipo","Adicionar logotipos","Logotipo"]);
    await observe({ op:"uploadReady" });
    await click(["Upload","Fazer upload","Enviar"], true, true);
    await ui.wait(() => !!document.querySelector('input[type="file"]'));
    if (await ui.uploadPng(pngInput,png) !== data.file) stop("LOGO");
    await observe({ op:"file", data });
    await saveMedia();
    await observe({ op:"logo", data });
    code = "COPY";
    await set(["Nome do anúncio"],data.marker + "video");
    await set(["URL final","URL final do anúncio"],data.url);
    await set(["Nome da empresa","Nome da marca"],data.business);
    const fields = [
      { op:"read", labels:["Nome do anúncio"], value:data.marker + "video" },
      { op:"read", labels:["URL final","URL final do anúncio"], value:data.url },
      { op:"read", labels:["Nome da empresa","Nome da marca"], value:data.business },
    ];
    for (const [i, name] of ["Título","Título longo","Descrição"].entries()) {
      const labels = i === 0 ? [name,"Título curto"] : [name];
      for (const [index,value] of data.copy[i].entries()) {
        const count = await observe({ op:"count", labels, series:true });
        if (count.count <= index) await navigate([name, "Adicionar " + name,"Adicionar outro " + name,"Adicionar outra " + name]);
        await set(labels,value,{ series:true,index });
        fields.push({ op:"read", labels, value, series:true,index });
      }
      if ((await observe({ op:"count", labels, series:true })).count !== 5) stop("COPY");
    }
    for (const q of fields) await observe(q);
    await observe({ op:"video", data });
    await observe({ op:"logo", data });
    code = "REVIEW";
    await ui.progress?.("REVIEW");
    await ui.check();
    await click(["Revisar campanha","Revisar","Ir para revisão","Avançar"]);
    if (await observe({ op:"review", data, formChecked:true, purchaseChecked }) === "list")
      return await readPublished(false);
    code = "PUBLISH";
    await ui.check();
    await ui.progress?.("PUBLISH");
    const acknowledged = await submitOnce({ op:"publish", data, formChecked:true, purchaseChecked });
    if (await observe({ op:"afterPublish" }) === "back")
      await action({ op:"choice",labels:["Ir para campanhas","Ver campanhas","Continuar para campanhas"] });
    return await readPublished(acknowledged);
  } catch (error) {
    if (error?.code === "ACCOUNT") throw error;
    stop(code);
  }
}

async function createCampaign(ui, plan) { return control(ui,plan,false); }
async function activateCampaign(ui, plan) { return control(ui,plan,true); }
module.exports = { createCampaign, activateCampaign };
