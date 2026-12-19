"use strict";

// Executada no documento pelo conector. Só devolve estados reconhecidos e IDs.
// Nunca envia o texto da página, um trecho de código ou uma URL de sessão ao servidor.
function goalScreen(op, data = {}) {
  const fail = (code = "GOALS", reason) => ({ error: code, reason });
  const here = new URL(location.href);
  if (here.origin !== "https://ads.google.com" || !here.pathname.startsWith("/aw/")) return fail();
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[aria-hidden="true"],[inert]') &&
    (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
  const all = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  const norm = s => (s || "").replace(/\s+/g, " ").trim();
  const txt = el => norm(el?.innerText || el?.textContent);
  const label = el => norm(el.getAttribute("aria-label") || el.getAttribute("title") || txt(el));
  const clean = s => norm(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/^(?:(?:add|expand_more|edit)\s+|\+\s*)/,"").replace(/\s*(?:expand_more|arrow_drop_down|expand_less)$/, "");
  const disabled = el => el.disabled || el.getAttribute("aria-disabled") === "true" || el.hasAttribute("disabled");
  const checked = el => el.checked || el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-selected") === "true";
  const modal = op === "wizard" && all('[role="dialog"],[role="alertdialog"],material-dialog,dialog[open]')
    .filter(el => txt(el) && !(data.dismissed && /mostrar-me mais tarde/.test(clean(txt(el))))).at(-1);
  const surface = modal || document;
  const controls = all('a, button, [role="button"], [role="link"], [role="radio"], [role="checkbox"], [role="option"], [role="menuitem"], [role="treeitem"], [tabindex], [role="tab"], material-button, material-list-item, material-radio, material-checkbox, material-expansionpanel-header, material-fab, input[type="radio"]', surface);
  const unique = nodes => nodes.filter(el => !nodes.some(other => el !== other && el.contains(other)));
  const match = pattern => unique(controls.filter(el => [label(el), txt(el)].some(s => pattern.test(clean(s)))));
  const one = nodes => nodes.length === 1 ? nodes[0] : null;
  const click = el => {
    if (!el || disabled(el)) return false;
    el.click();
    return true;
  };
  const navigateByLabel = (el, visual, value=true) => {
    if (!el || disabled(el)) return false;
    if (!data.visual) return click(el) && value;
    el.scrollIntoView?.({block:"nearest",inline:"nearest",behavior:"instant"});
    const r = el.getBoundingClientRect?.();
    const anchor = r && r.width > 0 && r.height > 0 ? {x:r.left+r.width/2,y:r.top+r.height/2} : undefined;
    return { visual, value, anchor };
  };
  const field = pattern => one(all('input:not([type="hidden"])', surface).filter(el =>
    [label(el), el.getAttribute("placeholder"), txt(el.closest("label"))].some(s => pattern.test(clean(s)))));
  function fill(el, value) {
    if (!el || el.readOnly || disabled(el)) return false;
    if (el.value !== value) {
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return el.value === value;
  }
  const resource = link => {
    let url;
    try { url = new URL(link, here); } catch { return null; }
    const ids = url.searchParams.getAll("ctId");
    if (url.origin !== here.origin || !/^\/aw\/conversions\/(?:detail|details|settings)\/?$/.test(url.pathname) ||
        (url.searchParams.has("ocid") && url.searchParams.get("ocid") !== here.searchParams.get("ocid")) ||
        ids.length !== 1 || !/^[1-9]\d{0,18}$/.test(ids[0])) return null;
    return ids[0];
  };
  const role = data.kind === "purchase" ? /^(?:acao )?(?:principal|primaria)(?: |$)/ : /^(?:acao )?secundaria(?: |$)/;
  const optimization = /^(?:painel )?otimizacao de (?:meta e acao|acoes(?: de conversao)?)$/;
  const summary = /^\/aw\/(?:conversions|goals)(?:\/(?:summary|actions|overview|all))?\/?$/.test(here.pathname) && !here.searchParams.has("ctId");
  const heading = name => all('h1,h2,h3,[role="heading"],[class*="title"]').some(el => clean(txt(el)) === clean(name));
  const onDetail = () => resource(here.href) === data.id && heading(data.name);
  const host = value => /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,63})(?:[/?#]\S*)?$/i.exec(value)?.[1]?.toLowerCase();
  const create = /^(?:add\s*)?criar acao de conversao$/;
  const full = /\/conversions\/all\/?$/.test(here.pathname);
  const allActions = /^ver todas as acoes de conversao$/;
  const ready = () => summary && (match(create).length || match(allActions).length || (full && match(/^(?:add\s*)?nova conversao$/).length));
  if (op === "screenState") {
    if (all('[aria-busy="true"]').length) return "busy";
    if (full) return "grid" + (match(/^(?:add\s*)?nova conversao$/).length ? "Ready" : "Loading");
    if (summary) return "summary";
    if (resource(here.href)) return heading(data.name) ? "detail" : "title";
    if (here.pathname.includes("/setup")) return "setup";
    return "other";
  }
  if (op === "resource") return heading(data.name) && resource(here.href);
  if (op === "complete") {
    if (ready()) return true;
    if (all('[aria-busy="true"]').length) return false;
    const agreement = match(/^concordar\b/);
    const boxes = unique(all('[role="checkbox"], material-checkbox, input[type="checkbox"]'));
    const setupReceipt = /^\/aw\/conversions\/setup\/?$/.test(here.pathname);
    if (!setupReceipt && heading("Resumo e próximas etapas") && !agreement.length && !boxes.length)
      return click(one(match(/^(?:concluir|concluido)$/)));
    if (!setupReceipt || !data.name) return false;
    const parts = all('h1,h2,h3,h4,p,span,div,td,th,label,[role="heading"],[role="cell"],[role="gridcell"],[role="columnheader"]')
      .map(el => clean(txt(el)));
    if (!parts.includes(clean(data.name))) return false;
    const finish = one(match(/^finalizar$/));
    const offer = "ativar as conversoes otimizadas";
    const box = one(boxes);
    if (boxes.length) {
      if (!box || disabled(box)) return false;
      const direct = clean(label(box));
      if (direct !== offer && (direct || clean(txt(box.parentNode)) !== offer)) return false;
      if (checked(box)) {
        // Somente a oferta nova, antes do aceite. Nunca altere uma preferência ativa.
        const goal = data.kind === "purchase" ? "compra" : "visualizacao de pagina";
        if (data.declined || finish || agreement.length !== 1 ||
            !one(match(/^concordar e concluir$/)) || !one(match(/^ver snippet de evento$/)) ||
            !parts.some(s => /^quase pronto[.!]?\s*voce criou 1 acao de conversao[.!]?$/.test(s)) ||
            !parts.includes(goal) || !parts.includes("novo") || !parts.includes("medida por 1 nova acao de conversao") ||
            !parts.includes("meta de conversao") || !parts.includes("nome da conversao") ||
            parts.some(s => /conversoes otimizadas (?:ja )?(?:estao )?(?:ativadas|ativas|configuradas)/.test(s))) return false;
        return click(box) && "declined";
      }
      if (box.getAttribute("aria-checked") !== "false" && box.checked !== false) return false;
    } else if (data.declined || parts.includes(offer)) return false;
    return !agreement.length && click(finish);
  }
  if (all('[aria-busy="true"]').length) return false;

  const nav = pattern => unique(all('nav *, [role="navigation"] *, [role="tree"] *, [class*="navigation"] *')
    .filter(el => pattern.test(clean(txt(el)))));
  if (op === "navigate") {
    const menu = { goals: /^metas$/, conversions: /^conversoes$/, summary: /^resumo$/ };
    let candidates = match(menu[data.key]);
    if (ready()) return "ready";
    if (!candidates.length) candidates = nav(menu[data.key]);
    if (!candidates.length && data.key === "summary") candidates = match(/^(?:voltar (?:para |a ))?(?:todas as conversoes|todas as acoes de conversao)$/);
    if (data.key === "conversions" && match(/^resumo$/).length && candidates.some(el => el.getAttribute("aria-expanded") === "true"))
      return "expanded";
    if (candidates.length > 1) return fail();
    if (!candidates.length && data.visual) return {visual:data.key,value:true};
    return navigateByLabel(one(candidates), data.key);
  }

  if (op === "backToSummary") {
    if (full) {
      const choices = match(/^resumo$/);
      return navigateByLabel(one(choices.length ? choices : nav(/^resumo$/)), "summary");
    }
    return summary && match(create).length === 1;
  }

  if (op === "inventory" || op === "open" || op === "create") {
    if (!summary) return false;
    const phoneOnly = () => {
      if (!/^\/aw\/conversions\/?$/.test(here.pathname) || match(create).length !== 1 ||
          match(allActions).length !== 1 ||
          match(/^editar (?:configuracoes da )?meta$/).length !== 1) return false;
      const nodes = all('h1,h2,h3,h4,[role="heading"],[role="button"],button,span,p,div,[class*="title"]');
      const start = nodes.findIndex(el => clean(label(el)) === "todas as suas metas");
      const end = nodes.findIndex((el, i) => i > start && clean(label(el)) === "metas personalizadas");
      if (start < 0 || end <= start) return false;
      const section = nodes.slice(start + 1, end);
      const headings = section.filter(el => /^H[1-4]$/.test(el.tagName) || el.getAttribute("role") === "heading")
        .map(el => [clean(label(el)), clean(txt(el))].find(h => h.includes("principais acoes de conversao")) || clean(label(el)));
      const goals = headings.filter(h => h !== "otimizacao do ciclo de vida do cliente");
      return goals.length === 1 &&
        /^(?:(?:phone|call|phone_in_talk)\s*)?padrao da conta\s*lead telefonico\s*campanhas\b.*principais acoes de conversao\s*1(?:\D|$)/.test(goals[0]) &&
        !section.some(el => /\b(?:compras?|visualizacao de pagina|page ?view)\b/.test(clean(label(el))));
    };
    if (!full && op === "inventory" && match(allActions).length) {
      if (data.allowDirect && phoneOnly()) return { purchase: null, pageView: null, source: "phone" };
      if (data.allowDirect && !data.settled) return "settling";
      return !data.opened && navigateByLabel(one(match(allActions)), "all","all");
    }
    if (op === "create" && data.source) {
      if (full || !match(allActions).length || (data.source === "phone" && !phoneOnly())) return false;
      const buttons = match(create);
      if (!buttons.length && data.visual) return {visual:"create",value:true};
      return navigateByLabel(one(buttons), "create");
    }
    const list = { purchase: null, pageView: null };
    const links = {};
    const cells = 'td, [role="cell"], [role="gridcell"], particle-table-cell, .particle-table-cell';
    const rowSelector = 'tr, [role="row"], particle-table-row, .particle-table-row';
    const total = /^(?:info(?:_outline)?\s*)?total\s*:\s*todas as acoes de conversao/;
    const matches = (el, re) => [label(el), txt(el)].some(value => re.test(clean(value)));
    const isTotal = row => matches(row, total) || all(cells, row).some(cell => matches(cell, total));
    // "Filtros aplicados" também é uma tabela de linhas e células. Somente
    // a grade com o total de todas as conversões participa da paginação.
    let grid = document;
    if (full) {
      const grids = unique(all('particle-table, .particle-table, [role="grid"], [role="table"], table')
        .filter(el => all(rowSelector, el).some(isTotal)));
      if (grids.length > 1) return fail("GOALS", "grids");
      grid = one(grids);
      if (!grid) return false;
      const status = /^(?:filter_list\s*)?status\s*:\s*todos(?:\s*(?:cancel|close))?$/;
      const filters = [...controls, ...all("material-chip,span,p,div")]
        .filter(el => !grid.contains(el) && matches(el, status));
      if (!filters.length) return false;
      const filterTable = filters.map(el => el.closest('table,[role="table"]')).find(Boolean);
      if (filterTable && all(rowSelector, filterTable).some(row => !filters.some(el => row.contains(el)))) return fail("GOALS", "filters");
    }
    const rows = [];
    let spacers = false;
    const semantic = all('tr,[role="row"]', grid);
    const candidates = semantic.some(isTotal) ? semantic : all(rowSelector, grid);
    for (const row of unique(candidates)) {
      if (isTotal(row)) continue;
      const headers = all('th,[role="columnheader"]', row);
      // A primeira célula do cabeçalho contém a seleção geral, sem role de coluna.
      if (headers.length && (!all(cells, row).length ||
          (headers.some(el => matches(el, /^acao de conversao$/)) &&
           headers.some(el => matches(el, /^origem da conversao$/)) &&
           !all('a,[role="link"]', row).length))) continue;
      if (!all(cells, row).length) {
        if (full) {
          const caption = /^(?:leads? de chamada(?:s telefonicas)?|lead telefonico|compras?|visualizac(?:ao|oes) de paginas?)(?:\s*\(meta padrao da conta\))?$/;
          if (all('a,button,[role="link"],[role="checkbox"]', row).length)
            return fail("GOALS", "interactive");
          if (!matches(row, caption) && (txt(row) || label(row))) return fail("GOALS", "header");
          spacers = true;
        }
        continue;
      }
      rows.push(row);
    }
    const totals = all('p,span,div,[class*="pagin"],[class*="range"]').map(txt)
      .map(s => /^(\d+)\s*[-–]\s*(\d+)\s+de\s+(\d+)$/i.exec(s)).filter(Boolean);
    if (spacers && !totals.length) return false;
    if (totals.some(m => +m[1] !== 1 || +m[2] !== +m[3] || +m[3] !== rows.length)) return fail("GOALS", "count");
    if (match(/^(?:proxima pagina|pagina seguinte)$/).some(el => !disabled(el))) return fail("GOALS", "pagination");
    const empty = all("p,div,span,h2,h3").some(el => /^(?:nenhuma acao de conversao|voce ainda nao tem (?:nenhuma )?acao de conversao|nenhuma conversao)(?: encontrada)?[.!]?$/.test(clean(txt(el))));
    if (!rows.length && !empty) return false;
    for (const row of rows) {
      const values = all(cells, row).map(el => clean(txt(el)));
      if (full && values.some(value => /^(?:chamadas a partir de anuncios|chamadas de anuncios|chamadas telefonicas)$/.test(value))) continue;
      if (full) values.push(clean(txt(row.previousElementSibling)).replace(/\s*\(meta padrao da conta\)$/, ""));
      const page = values.some(s => /^(?:visualizac(?:ao|oes) de paginas?|page ?view)$/.test(s));
      const buy = values.some(s => /^compras?$/.test(s));
      if (values.some(value => host(value) && host(value) !== data.host)) return fail("GOALS", "host");
      const link = one(all('a, [role="link"]', row).filter(el =>
        el.hasAttribute("href") ? /\/conversions\/|ctId=/.test(el.getAttribute("href")) : true));
      const name = txt(link);
      const kind = buy ? "purchase" : page ? "pageView" :
        /^onerundred - compra$/.test(clean(name)) ? "purchase" :
        /^onerundred - visualizacao de pagina$/.test(clean(name)) ? "pageView" : "";
      if (!kind || (buy && page)) return fail("GOALS", "kind");
      const error = kind === "purchase" ? "PURCHASE" : "PAGEVIEW";
      const href = link?.getAttribute("href");
      const id = href ? resource(href) : null;
      const primary = values.some(s => /^(?:principal|primaria)$/.test(s));
      const secondary = values.some(s => /^secundaria(?: \(somente observacao\))?$/.test(s));
      if ((href && !id) || !name || list[kind] || primary === secondary || (kind === "purchase" && !primary) ||
          !values.some(s => /^(?:site|website)$/.test(s)) ||
          values.some(s => /^(?:removid[ao]|excluid[ao]|desativad[ao])$/.test(s))) return fail(error);
      list[kind] = { id, name, primary };
      links[kind] = link;
    }
    if (list.purchase?.id && list.purchase.id === list.pageView?.id) return fail();
    if (op === "inventory") return full ? { ...list, source: "all" } : list;
    if (op === "open") {
      const kind = data.kind || "pageView";
      const item = list[kind];
      if (!item || (item.id && item.id !== data.id) || item.name !== data.name || item.primary !== data.primary)
        return fail(kind === "purchase" ? "PURCHASE" : "PAGEVIEW");
      if (item.name === (kind === "purchase" ? "Onerundred - Compra" : "Onerundred - Visualização de página"))
        return navigateByLabel(links[kind],kind+"Link");
      return click(links[kind]);
    }
    if (full || list[data.kind] || (!totals.length && !empty)) return fail();
    return click(one(match(create)));
  }

  if (op === "detail") return onDetail();
  if (op === "edit" || op === "configure" || op === "change" || op === "save") {
    if (!onDetail()) return false;
    if (op === "edit") return click(one(match(/^editar configuracoes$/)));
    if (op === "configure") {
      if (match(role).length) return true;
      return click(one(match(optimization)));
    }
    const option = one(match(role));
    if (op === "change") return option && (checked(option) || click(option));
    return option && checked(option) && click(one(match(/^salvar$/)));
  }
  if (op === "tagSetup" || op === "tagMode" || op === "tag") {
    if (!onDetail()) return false;
    const manager = match(/^usar o (?:gerenciador de tags do google|google tag manager)$/);
    const manual = match(/^instalar a tag (?:por conta propria|voce mesmo)$/);
    if (op === "tagSetup") return manager.length || manual.length ? true : click(one(match(/^(?:configuracao da tag|mostrar configuracao(?: de .+)?)$/)));
    if (op === "tagMode") return manager.length
      ? click(one(manager)) && "manager" : click(one(manual)) && "snippet";
    const ids = new Set(), labels = new Set();
    for (const el of data.mode === "manager" ? all("label, p, dt, span, div, th, td") : []) {
      const key = clean(txt(el)).replace(/:$/, "");
      if (!/^(?:id|rotulo) d[ea] conversao$/.test(key)) continue;
      const next = el.nextElementSibling;
      const value = norm(next?.value || txt(next));
      if (!value) continue;
      if (key.startsWith("id")) ids.add(value.replace(/^AW-/, ""));
      else labels.add(value);
    }
    for (const el of data.mode === "snippet" ? all("pre, code, textarea") : []) {
      const snippet = el.value || el.textContent || "";
      for (const match of snippet.matchAll(/['"]?send_to['"]?\s*:\s*['"]AW-([1-9]\d{0,18})\/([\w-]{1,60})['"]/g)) {
        ids.add(match[1]);
        labels.add(match[2]);
      }
    }
    if (ids.size > 1 || labels.size > 1) return fail("PAGEVIEW_TAG");
    const [pageViewConversionId] = ids, [pageViewLabel] = labels;
    return /^[1-9]\d{0,18}$/.test(pageViewConversionId || "") && /^[\w-]{1,60}$/.test(pageViewLabel || "")
      ? { pageViewConversionId, pageViewLabel } : false;
  }

  const setup = /^\/aw\/conversions\/setup\/?$/.test(here.pathname);
  // O Ads mantém o painel anterior no DOM mesmo depois de fechá-lo.
  const urlInput = one(all('input:not([type="hidden"])').filter(el => {
    if (el.getAttribute("type") !== "url" && ![label(el), el.getAttribute("placeholder")].some(v => clean(v) === "url da pagina da web")) return false;
    const box = el.getBoundingClientRect?.();
    return !box || (box.right > 0 && box.left < window.innerWidth);
  }));
  const sourceHeading = heading("Medir conversões no seu site");
  const tagHeading = () => all('h1,h2,h3,p,span,div,[role="heading"]').some(el => clean(txt(el)) === "conectar usando a tag do google");
  if (op === "verified") {
    if (!setup || !urlInput || !sourceHeading || !tagHeading()) return false;
    return urlInput.value === data.url ? true : fail();
  }
  if (op === "site") {
    if (setup && (urlInput || match(/^editar fontes? de dados$/).length)) return false;
    const sites = all('h1,h2,h3,span,p,[role="heading"]').map(el => host(txt(el))).filter(Boolean);
    if (sites.some(h => h !== data.host)) return fail();
    return sites.includes(data.host);
  }

  if (op === "wizard") {
    const step = (key, el) => {
      if (!el || disabled(el) || data.previous === key || (data.commit && data.commit !== key)) return false;
      if ((key === "confirm" || key === "save") && !data.verified) return fail();
      if (key === "confirm" && !data.commit) return "check";
      if (key === "save" && !data.commit) return "ready";
      if (["category","expand","manual","settings","optimization","editSource","new"].includes(key))
        return navigateByLabel(el, key === "category" ? data.kind : key, key);
      return click(el) && key;
    };
    const later = match(/^mostrar-me mais tarde$/);
    if (!data.dismissed && later.length) return step("later", one(later));
    if (setup && urlInput && sourceHeading) {
      if (data.sourceDone) return false;
      if (!data.scanned) {
        if (!fill(urlInput, data.url)) return false;
        return step("scan", one(match(/^verificar$/)));
      }
      if (urlInput.value !== data.url || !tagHeading()) return fail();
      // O painel lateral pode ser um componente sem role de diálogo. Limite
      // a seleção ao bloco que contém a URL conferida e o título da tag.
      const captions = all('h1,h2,h3,p,span,div,[role="heading"]').filter(el =>
        clean(txt(el)) === "conectar usando a tag do google");
      const done = one(match(/^concluido$/));
      if (!done) return false;
      let panel = urlInput.parentNode;
      while (panel && panel !== document && (!panel.contains(done) || !captions.some(el => panel.contains(el)))) panel = panel.parentNode;
      if (!panel || panel === document) return false;
      const boxes = unique(all('[role="checkbox"], material-checkbox, input[type="checkbox"]', panel));
      if (!boxes.length) return false;
      // A caixa do Material pode ter apenas o ícone (inclusive quando já marcada).
      // A legenda da única opção é a fonte de verdade neste painel.
      const box = one(boxes);
      if (!box) return fail("GOALS", "checkbox");
      if (!/tag do google/.test(clean(txt(panel)))) return false;
      const explicit = clean(box.getAttribute("aria-label"));
      if (explicit && !/^(?:[01]|(?:conectar usando a )?tag do google)$/.test(explicit)) return fail("GOALS", "checkbox");
      if (!checked(box)) return step("googleTag", box);
      if (!data.commit) return "checkPanel";
      return step("panelDone", done);
    }
    const domain = !data.category && field(/^(?:(?:dominio|url) do site|insira o dominio do site(?: em que voce quer medir as conversoes)?)$/);
    if (domain) {
      if (domain.value && ![data.host, "https://" + data.host, data.url].includes(domain.value)) return fail();
      if (!fill(domain, data.host)) return false;
      return step("verify", one(match(/^verificar$/)));
    }
    // Alguns cartões exibem o rótulo ao lado da caixa, sem aria-label.
    const sourceBox = pattern => {
      const boxes = unique(all('[role="checkbox"], material-checkbox, input[type="checkbox"]'));
      const direct = boxes.filter(el => pattern.test(clean(label(el))));
      if (direct.length) return one(direct);
      const adjacent = unique(all('div,span,label,p,h2,h3').filter(el => pattern.test(clean(txt(el)))));
      const caption = one(adjacent);
      for (let group = caption?.parentNode; group && group !== document; group = group.parentNode) {
        const matches = boxes.filter(el => group.contains(el));
        if (matches.length) return one(matches);
      }
      return null;
    };
    const web = setup ? sourceBox(/^conversoes em um site$/) : one(match(/^conversoes em um site$/));
    if (!data.category && web && (setup || web.getAttribute("role") === "checkbox") && !checked(web)) return step("website", web);
    const source = match(/^editar fontes? de dados$/);
    if (setup && !data.category && source.length) {
      if (data.previous === "sources") return false;
      const phones = sourceBox(/^conversoes de chamadas telefonicas$/);
      const apps = sourceBox(/^conversoes em um app$/);
      const offline = sourceBox(/^conversoes off-line$/);
      if (!web || !checked(web) || !phones || !apps || !offline) return false;
      if (checked(phones)) return step("phones", phones);
      if (checked(apps) || checked(offline)) return fail("GOALS", "source");
      if (!data.sourceDone) return step("editSource", one(source));
      const expected = all('div,p,span,a,[role="heading"]').some(el => txt(el) === data.url);
      if (!expected) return false;
      if (!data.commit) return "checkSources";
      return step("sources", one(match(/^salvar e continuar$/)));
    }
    if (!data.verified && source.length) {
      if (!web && !heading("Conversões em um site")) return fail();
      return step("editSource", one(source));
    }
    // A mesma legenda existe em Valor. Só selecione a fonte antes da categoria.
    const google = !data.category && !data.sourceDone && one(match(/^tag do google$/));
    if (google) {
      if (!all('h1,h2,h3,p,span,[role="heading"]').some(el => clean(txt(el)) === data.host)) return fail();
      return step("source", google);
    }
    const target = data.kind === "purchase" ? /^compra(?: quando .*)?$/ : /^visualizacao de pagina(?: quando .*)?$/;
    if (!data.category && heading("Agrupe suas conversões")) {
      const category = data.kind === "purchase" ? "compra" : "visualizacao de pagina";
      const isCategory = text => {
        const s = clean(text).replace(/^(?:shopping_cart|shopping_bag|visibility|pageview|web_asset|web)\s*/, "");
        return target.test(s) || s.startsWith(category + "quando ");
      };
      const choices = unique(controls.filter(el => {
        if (isCategory(label(el)) || isCategory(txt(el))) return true;
        if (all('button,[role="button"]', el).length) return false;
        return all("div,span,p,h2,h3,h4,strong", el).some(caption => clean(txt(caption)) === category);
      }));
      if (choices.length) return step("category", one(choices));
      if (data.visual && !match(/^ver (?:tudo|todas as categorias)$/).length)
        return {visual:data.kind,value:"category"};
      return step("expand", one(match(/^ver (?:tudo|todas as categorias)$/)));
    }
    // O Google renderiza o ícone, o título e a explicação em nós distintos.
    // Resolva o controle pelo título, incluindo legenda vizinha ou aria-labelledby.
    const choices = pattern => {
      const radios = all('material-radio,[role="radio"],input[type="radio"]', surface);
      const captions = all("div,span,p,label,strong,h2,h3,h4", surface)
        .filter(el => pattern.test(clean(txt(el))));
      const byTitle = radios.filter(el => {
        const refs = norm(el.getAttribute("aria-labelledby")).split(" ");
        return [label(el), txt(el)].some(v => pattern.test(clean(v).replace(/^radio_button_(?:un)?checked\s*/, ""))) ||
          captions.some(c => el.contains(c) || (c.id && refs.includes(c.id)) || (c.tagName === "LABEL" && c.contains(el)));
      });
      if (byTitle.length) return unique(byTitle);
      const adjacent = unique(captions).map(c => {
        for (let group = c.parentNode; group && group !== document; group = group.parentNode) {
          const nearby = unique(radios.filter(r => group.contains(r)));
          if (nearby.length) return one(nearby);
        }
      }).filter(Boolean);
      return [...new Set(adjacent)];
    };
    const manualTitle = /^manualmente (?:com|usando) codigo(?:\s|instale|$)/;
    const manual = one(choices(manualTitle)) || (!setup && one(match(manualTitle)));
    if (manual && !data.manual) return checked(manual) ? "manual" : step("manual", manual);
    const conversionName = field(/^nome da (?:acao de )?conversao(?:: insira um nome para a conversao\.?)?$/);
    if (conversionName) {
      if (!fill(conversionName, data.name)) return false;
      const option = one(choices(role));
      if (!option) return step("optimization", one(match(optimization)));
      if (data.kind === "pageView" && !checked(option) && disabled(option))
        return data.rechecked ? fail("PAGEVIEW_LOCKED") : "checkLocked";
      if (!checked(option)) return step("role", option);
      const count = choices(data.kind === "purchase" ? /^todas(?: |$)/ : /^uma(?: |$)/);
      if (count.length && !checked(count[0])) return step("count", one(count));
      return step("confirm", one(match(/^concluido$/)));
    }
    // No painel real o botão Concluído aparece antes das configurações.
    // Espere a opção manual ser selecionada e o formulário carregar.
    if (manual || heading("Criar uma conversão")) {
      if (!data.manual && !manual && data.visual && data.category) return {visual:"manual",value:"manual"};
      if (!data.manual || data.configured || (manual && !checked(manual))) return false;
      return step("settings", one(match(/^configuracoes de conversao$/)));
    }
    if (data.category && heading("Criar e medir conversões")) {
      if (modal) return false;
      if (!data.manual && !data.opened) return step("new", one(match(/^criar conversao$/)));
      if (!data.configured) return false;
      // O resumo do evento omite o nome. Confirme a categoria, o papel e
      // um único evento manual antes de salvar. A grade confirmará o nome.
      const parts = all('h1,h2,h3,p,div,span,td,[role="heading"],[role="gridcell"]').map(el => clean(txt(el)));
      if (!parts.some(value => target.test(value)) || !parts.some(value => role.test(value)) ||
          !parts.includes("origem da conversao") || !parts.includes("evento") ||
          !parts.some(value => value.includes("voce precisara instalar no seu site o codigo que vamos fornecer")) ||
          match(/^editar configuracoes$/).length !== 1) return false;
      return step("save", one(match(/^salvar e continuar$/)));
    }
    if (setup) return false;
    const buttons = [
      ["category", target], ["expand", /^ver (?:tudo|todas as categorias)$/],
      ["new", /^criar conversao$/], ["manual", /^manualmente usando codigo$/],
      ["settings", /^configuracoes de conversao$/], ["next", /^concluido$/],
      ["continue", /^continuar$/], ["save", /^salvar e continuar$/],
    ];
    for (const [key, pattern] of buttons) {
      const choices = match(pattern);
      if (!choices.length) continue;
      if (key === "save" && (!data.configured || !all('h1,h2,h3,p,span,td,[role="heading"]')
        .some(el => txt(el) === data.name))) return fail();
      return step(key, one(choices));
    }
  }
  return false;
}

async function ensureGoals(ui, plan) {
  let code = "GOALS";
  const fail = reason => { throw Object.assign(new Error(reason), { code: reason }); };
  let host;
  const run = async (method, op, data) => {
    const steps = ["later","website","phones","editSource","scan","googleTag","panelDone","sources",
      "category","expand","new","manual","settings","optimization","role","count","confirm","save","verify","source","next","continue"];
    const last = data?.commit || data?.previous || data?.key;
    const stage = op + (steps.includes(last) || ["goals","conversions","summary"].includes(last) ? "-" + last : "");
    ui.trace?.(stage);
    if (ui.trace) ui.inspectStep = async () => {
      const view = await ui.eval(goalScreen, "screenState", { name:data?.name });
      if (["busy","gridReady","gridLoading","summary","detail","title","setup","other"].includes(view))
        ui.trace(stage+"-"+view);
    };
    const out = await ui[method](goalScreen, op, { host, ...data });
    if (out?.error) {
      if (["grids", "filters", "header", "interactive", "count", "pagination", "host", "kind", "checkbox", "panel", "source", "role", "name"].includes(out.reason))
        ui.trace?.(op + "-error-" + out.reason);
      fail(out.error);
    }
    return out;
  };
  const intents = {
    goals:["Metas"], summary:["Resumo"], conversions:["Conversões"], all:["Ver todas as ações de conversão"],
    create:["Criar ação de conversão"], expand:["Ver tudo","Ver todas as categorias"],
    editSource:["Editar fontes de dados"], new:["Criar conversão"], manual:["Manualmente com código","Manualmente usando código"],
    settings:["Configurações de conversão"], optimization:["Otimização de ações"],
    purchase:["Compra"], pageView:["Visualização de página"],
    purchaseLink:["Onerundred - Compra"],pageViewLink:["Onerundred - Visualização de página"],
  };
  const wait = async (op, data) => {
    const out = await run("wait", op, { ...data, visual:!!ui.visualClick });
    if (!out?.visual) return out;
    const { visual:key, value } = out;
    if (!Object.hasOwn(intents,key)) fail(code);
    const kind = key.endsWith("Link") ? "link" : ["manual","purchase","pageView"].includes(key) ? "choice" : "button";
    if (await ui.visualClick({scope:"goals",kind,labels:intents[key],anchor:out.anchor})) return value;
    return run("wait", op, data);
  };
  const clickOnce = async (op, data) => {
    if (await ui.check() === false) fail("ACCOUNT");
    if (!await run("eval", op, data)) fail(code);
  };
  const readList = async allowDirect => {
    let result = await wait("inventory", { allowDirect });
    // O botão aparece antes dos painéis. Só depois de estabilizar o Resumo
    // use a grade para descobrir se já existem ações de site.
    for (let i = 1; result === "settling" && i <= 6; i++) {
      await ui.sleep(500);
      result = await wait("inventory", { allowDirect, settled: i === 6 });
    }
    return result === "all" ? wait("inventory", { opened: true }) : result;
  };
  const inventory = async (allowDirect = false) => {
    const list = await readList(allowDirect);
    // Algumas grades exibem o nome como botão. Nesse caso só a URL do
    // detalhe identifica o recurso. Volte à grade sem abrir a tag de Compra.
    for (const kind of ["purchase", "pageView"]) {
      const item = list[kind];
      if (!item || item.id) continue;
      await wait("open", { kind, ...item });
      item.id = await wait("resource", item);
      await wait("navigate", { key: "summary" });
      const current = await readList();
      for (const key of ["purchase", "pageView"]) {
        if (current[key]?.name !== list[key]?.name || current[key]?.primary !== list[key]?.primary ||
            (current[key]?.id && current[key].id !== list[key]?.id)) fail(code);
      }
    }
    if (list.purchase && list.purchase.id === list.pageView?.id) fail(code);
    return list;
  };
  try {
    const url = new URL(plan.url);
    if (url.href !== plan.url || plan.url !== "https://" + url.hostname + "/store" ||
        !/^(?:[a-z0-9-]+\.){2,}[a-z]{2,63}$/.test(url.hostname) || /\.(?:local|localhost|internal)$/.test(url.hostname)) fail(code);
    host = url.hostname;
    for (const key of ["goals", "conversions", "summary"]) {
      if (await wait("navigate", { key }) === "ready") break;
    }
    let goals = await inventory(!plan.purchase && !plan.pageView && !plan.pageViewConversionId && !plan.pageViewLabel);
    const verify = previous => {
      for (const kind of ["purchase", "pageView"]) {
        const expected = previous?.[kind]?.id || plan[kind];
        if (expected !== undefined && expected !== goals[kind]?.id) fail(kind === "purchase" ? "PURCHASE" : "PAGEVIEW");
      }
    };
    verify();
    for (const kind of ["purchase", "pageView"]) {
      if (goals[kind]) continue;
      code = kind === "purchase" ? "PURCHASE" : "PAGEVIEW";
      await ui.progress?.(code);
      const name = "Onerundred - " + (kind === "purchase" ? "Compra" : "Visualização de página");
      const params = { kind, name, host: url.hostname, url: plan.url };
      if (goals.source === "all") await wait("backToSummary");
      await wait("create", { ...params, source: goals.source });
      await ui.sleep(200);
      const visited = new Set();
      let previous = "", verified = false;
      for (;;) {
        if (await run("eval", "site")) verified = true;
        const state = { ...params, previous, verified, scanned: visited.has("scan"), sourceDone: visited.has("panelDone"),
          dismissed: visited.has("later"), category: visited.has("category"), manual: visited.has("manual"), opened: visited.has("new"),
          configured: visited.has("confirm") && visited.has("category") && visited.has("manual") };
        let step = await wait("wizard", state);
        if (step === "checkLocked") {
          await ui.sleep(1000);
          step = await wait("wizard", { ...state, rechecked:true });
        }
        if (step === "scan") {
          // A verificação do site no Google Ads pode levar mais de dois minutos.
          // Aguarde somente o resultado do primeiro clique, sem reenviar.
          let ready = false;
          const started = Date.now();
          let notified = 0;
          for (let i = 1; i <= 720 && !ready && Date.now() - started < 360_000; i++) {
            await ui.sleep(500);
            ready = await run("eval", "verified", params);
            const elapsed = Math.max(i * 500, Date.now() - started);
            if (!ready && elapsed >= notified + 60_000) {
              await ui.progress?.("SITE");
              notified = elapsed;
            }
          }
          if (!ready) fail(code);
        }
        if (step === "checkPanel" || step === "checkSources") {
          step = step === "checkPanel" ? "panelDone" : "sources";
          await clickOnce("wizard", { ...state, commit: step });
          if (step === "sources") verified = true;
        }
        if (step === "check") {
          await clickOnce("wizard", { ...state, commit: "confirm" });
          step = "confirm";
        }
        if (step === "ready") {
          await clickOnce("wizard", { ...state, commit: "save" });
          if (await wait("complete", params) === "declined")
            await wait("complete", { ...params, declined: true });
          break;
        }
        if (step === "source") verified = true;
        // A tela de fontes às vezes restaura as chamadas ao fechar o painel do site.
        if (step === "panelDone") visited.delete("phones");
        if (visited.has(step) || visited.size > 28) fail(code);
        visited.add(step);
        previous = step;
        await ui.sleep(200);
      }
      const before = goals;
      goals = await inventory();
      verify(before);
      if (goals[kind]?.name !== name || goals[kind].primary !== (kind === "purchase")) fail(code);
    }
    code = "PAGEVIEW";
    const target = goals.pageView;
    await wait("open", target);
    await wait("detail", target);
    if (target.primary) {
      if (target.id !== plan.pageView && target.name !== "Onerundred - Visualização de página") fail(code);
      await wait("edit", target);
      await wait("configure", target);
      await wait("change", target);
      await clickOnce("save", target);
      await wait("navigate", { key: "summary" });
      const before = goals;
      goals = await inventory();
      verify(before);
      if (goals.pageView.primary) fail(code);
      await wait("open", goals.pageView);
      await wait("detail", goals.pageView);
    }
    code = "PAGEVIEW_TAG";
    await wait("tagSetup", target);
    const mode = await wait("tagMode", target);
    const tag = await wait("tag", { ...target, mode });
    if ((plan.pageViewConversionId && tag.pageViewConversionId !== plan.pageViewConversionId) ||
        (plan.pageViewLabel && tag.pageViewLabel !== plan.pageViewLabel)) fail(code);
    await ui.check();
    delete ui.inspectStep;
    return { purchase: goals.purchase.id, pageView: goals.pageView.id, ...tag };
  } catch (err) {
    if (err?.code === "ACCOUNT") throw err;
    fail(["GOALS", "PURCHASE", "PAGEVIEW", "PAGEVIEW_LOCKED", "PAGEVIEW_TAG"].includes(err?.code) ? err.code : code);
  }
}

module.exports = { ensureGoals };
