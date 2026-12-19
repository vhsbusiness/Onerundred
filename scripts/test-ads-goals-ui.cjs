// DOM local em português. Nenhum navegador, serviço ou credencial externa.
"use strict";
/* eslint-disable @typescript-eslint/no-require-imports -- Teste CommonJS autônomo do Node 24. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { parse } = require("next/dist/compiled/node-html-parser");
const { ensureGoals } = require("./adspower-goals.cjs");

const plan = { url: "https://store.exemplo.shop/store" };
const saved = { purchase: "181", pageView: "282", pageViewConversionId: "10987654321", pageViewLabel: "AB_cd-01" };
const purchase = { name: "Onerundred - Compra", id: "181", source: "Site", role: "Principal", category: "Compra" };
const pageView = { name: "Onerundred - Visualização de página", id: "282", source: "Site", role: "Secundária", category: "Visualização de página" };
const button = (op, name) => '<button data-click="' + op + '">' + name + '</button>';
const heading = title => "<h1>" + title + "</h1>";
const action = id => "/aw/conversions/detail?ocid=54&ctId=" + id;
const input = name => '<input aria-label="' + name + '">';

function fixture(options = {}) {
  const events = [], urls = [], progress = [];
  let expanded = false, settling = options.delayedSummary ? 4 : 0;
  let pending = null;
  let waits = 0, google = false, phones = true, website = false;
  const goals = (options.goals || [purchase, pageView]).map(item => ({ ...item }));
  let screen = "overview", selected, category, name = "", role = "", host = "", form;
  const show = (page, html) => {
    screen = page;
    form = parse("<body><main>" + html + "</main></body>");
    for (const el of form.querySelectorAll("*")) {
      el.getClientRects = () => el.closest('[data-old]') ? [] : [1];
      el.contains = child => child === el || el.querySelectorAll("*").includes(child);
      el.click = () => click(el.getAttribute("data-click"));
      el.value = el.getAttribute("value") || "";
      el.dispatchEvent = () => {
        if (el.getAttribute("aria-label")?.startsWith("Nome da conversão")) name = el.value;
        if (el.getAttribute("aria-label") === "URL da página da Web") host = el.value;
        if (/domínio do site/i.test(el.getAttribute("aria-label"))) host = el.value;
      };
    }
  };
  const row = g => "<tr><td>" + (options.unlinked
    ? '<button role="link" data-click="open-' + g.id + '">' + g.name + "</button>"
    : '<a data-click="open-' + g.id + '" href="' + (g.link || action(g.id)) + '">' + g.name + "</a>") +
    "</td><td>" + g.category + "</td><td>" + g.source + "</td><td>" + g.role + "</td><td>" + (g.host || "") + "</td></tr>";
  const summary = () => show("summary", heading("Resumo") + button("create", "Criar ação de conversão") +
    (options.loading ? '<div aria-busy="true">Carregando...</div>' :
      goals.length ? '<table><tr><th>Ação de conversão</th><th>Meta</th><th>Origem</th><th>Otimização da ação</th></tr>' +
        goals.map(row).join("") + "</table><p>" + (options.count || "1 - " + goals.length + " de " + goals.length) + "</p>"
        : "<p>Nenhuma ação de conversão</p>"));
  function allGoals() {
    if (settling) return show("conversions", heading("Resumo") + button("all", "Ver todas as ações de conversão") +
      button("create", "Criar ação de conversão"));
    const lead = (options.mixed ? "call " : "") + 'Padrão da conta Lead telefônico Campanhas 1 de 1 campanhas Principais ações de conversão 1 Status Aviso Requer atenção Editar meta';
    const phone = (options.sticky ? '<div role="heading" aria-label="' + lead + '">call</div>' : '<h2>' + lead + '</h2>') +
      (options.compact ? button("editGoal", "Editar meta") : button("editGoal", "Editar configurações da meta") + button("panel", "Mostrar painel"));
    const site = goals.map(g => "<h2>" + g.category + " Principais ações de conversão 1</h2>" + button("panel", "Mostrar painel")).join("");
    show("conversions", heading("Resumo") + "<h2>Vendas</h2><h2>Leads</h2><span>Todas as suas metas</span>" + button("all", "Ver todas as ações de conversão") +
      button("create", "<span>add</span>Criar ação de conversão") + button("wrong", "Adicionar meta") +
      (options.compact ? "" : "<h2>Otimização do ciclo de vida do cliente</h2>" + button("configure", "Configurar")) +
      (options.direct ? phone + site + (options.extraGoal || "") : "") + "<h2>Metas personalizadas</h2>");
  }
  function allActions() {
    const cells = values => '<div role="row">' + values.map(v => '<div role="gridcell">' + v + '</div>').join("") + "</div>";
    const actions = goals.map(g => "<div>" + g.category + "</div>" +
      cells(["ativado", '<a role="link" data-click="open-' + g.id + '">' + g.name + "</a>", g.source, "Conversões pendentes", g.role])).join("");
    if (options.filterGrid) {
      const filters = '<div role="table" aria-label="Filtros aplicados:"><div role="row"><div role="cell">' +
        '<button aria-label="Status: ' + (options.filter || "Todos") + '">filter_list</button></div></div></div>' +
        button("filter", "Adicionar filtro");
      const size = goals.length + 1;
      const grid = (options.mixed ? '<div role="table"><div role="row"><div role="cell"><button role="checkbox" aria-label="Selecionar todas as linhas"></button></div>' :
        '<particle-table><div role="grid"><div role="row">') + '<div role="columnheader">Ação de conversão</div>' +
        '<div role="columnheader">Origem da conversão</div></div><div>Leads de chamada (Meta padrão da conta)</div>' +
        cells(["Selecionar linha", "ativado", "AI-qualified call leads", "Chamadas a partir de anúncios", "Conversões pendentes", "Principal", "Todas", "30 dias", "Sim", "0,00", "0,00"]) +
        actions + (options.unknownRow || "") + '<div role="row" aria-label="Total: todas as ações de conversão 0,00 0,00">' +
        '<div role="gridcell">info_outline</div></div></div>' + (options.mixed ? "" : "</particle-table>");
      return show("all", heading("Todas as conversões") +
        (options.delayedSummary ? '<nav><div data-click="summary">Resumo</div></nav>' : button("summary", "Resumo")) +
        '<material-fab data-click="wrong" aria-label="Nova conversão">add</material-fab>' + filters + grid +
        (options.multiple ? grid : "") + "<p>" + (options.count || ("1 - " + size + " de " + size)) + "</p>");
    }
    show("all", heading("Todas as conversões") + button("summary", "Resumo") + button("wrong", "Nova conversão") + "<span>Status: " + (options.filter || "Todos") + "</span>" +
      '<div role="grid"><div role="row"><div role="columnheader">Ação de conversão</div><div role="columnheader">Origem da conversão</div></div>' +
      "<div>Leads de chamadas telefônicas</div>" + cells(["Selecionar linha", "ativado", "AI-qualified call leads", "Chamadas a partir de anúncios", "Conversões pendentes", "Principal", "Todas"]) +
      actions + cells(["Total: todas as ações de conversão", "0,00"]) + "</div>");
  }
  function tagPanel(loading = false) {
    const label = options.iconBox ? ' aria-label="1"' : options.tagLabel ? ' aria-label="Conectar usando a tag do Google"' : "";
    const box = '<div role="checkbox" aria-checked="' + google + '" data-click="google"' + label + '></div>';
    show("sources", (options.drawer ? '<div role="checkbox" aria-checked="true" data-click="unrelated">Conversões em um site</div><div class="panel">' : '<div role="dialog">') + heading("Medir conversões no seu site") + (options.splitTag ? "<section>" : "") +
      '<input type="url" aria-label="URL da página da Web" value="' + host + '">' +
      (options.splitTag ? '<p>Conectar usando a tag do Google</p></section><main><strong>Tag do Google</strong>' : '<p>Conectar usando a tag do Google</p><p>Tag do Google</p>') +
      button("info", "Escolha a tag do Google para criar conversões no Google Ads ou no Google Tag Manager") +
      (loading ? "" : box) +
      (options.conflict ? '<div role="checkbox" aria-checked="false"></div>' : "") +
      (options.splitTag ? "</main>" : "") + button("sourceDone", "Concluído") + button("cancel", "Cancelar") + '</div>' +
      '<div role="checkbox" aria-checked="false" data-click="unrelated"></div>');
  }
  function sources(popup = false) {
    const box = (key, label, on) => options.grouped
      ? '<div><div role="checkbox" aria-checked="' + on + '" data-click="' + key + '"></div><div>' + label + '</div></div>'
      : '<div role="checkbox" aria-checked="' + on + '" data-click="' + key + '">' + label + "</div>";
    show("sources", (options.sticky ? '<div role="dialog">' + button("later", "Mostrar-me mais tarde") + '</div>' :
      popup ? button("later", "Mostrar-me mais tarde") : "") +
      (website ? '<div data-old>' + heading("Medir conversões no seu site") +
        '<input type="url" aria-label="URL da página da Web" value="https://outra.example.org/">' + button("oldVerify", "Verificar") + '</div>' : "") +
      box("website", "Conversões em um site", true) +
      (website ? "<p>" + (options.changed || host) + "</p>" : options.sticky ? "<p>store.exemplo.shop</p>" : "<p>https://outra.example.org/</p>") +
      button("url", "Editar fontes de dados") +
      box("app", "Conversões em um app", false) + box("phones", "Conversões de chamadas telefônicas", phones) +
      box("offline", "Conversões off-line", false) + button("categories", "Salvar e continuar"));
  }
  const detail = () => show("detail", heading(selected.name) + "<p>" + selected.category + " · Site · " + selected.role + "</p>" +
    button("edit", "Editar configurações") + button("setup", options.sourceDetails ? "Mostrar configuração de Minha conta" : "Configuração da tag") + button("summary", "Resumo"));
  const radio = (choice, checked) => '<button role="radio" data-click="' + choice + '" aria-checked="' +
    (choice === checked) + '">' + choice + "</button>";
  function categoryList(expanded = false) {
    if (!options.real)
      return show("create", heading("Escolha uma categoria") + button("Compra", "Compra") + button("Visualização", "Visualização de página"));
    const buy = options.material ? button("Compra", 'shopping_cart<div>Compra</div><div>Quando alguém efetua uma compra ou conclui o processo de finalização da compra</div>') : button("Compra", "<span>Compra</span> Quando alguém efetua uma compra ou conclui o processo de finalização da compra");
    const view = options.material ? button("Visualização", 'visibility<div>Visualização de página</div><div>Quando alguém visualiza uma página importante</div>') : button("Visualização", "<span>Visualização de página</span> Quando alguém visualiza uma página importante");
    return show("create", heading("Agrupe suas conversões") + "<p>Escolha uma categoria para criar ações de conversão</p>" +
      buy + (options.material ? button("wrong", "<div>Iniciar finalização de compra</div><div>Quando alguém inicia...</div>") : "") + (expanded ? view : button("expand", "Ver tudo")));
  }
  function eventPage(state) {
    const header = heading("Criar e medir conversões") + "<span>" + category.category + "</span>";
    const done = state === "ready";
    const background = header + (done
      ? "<span>Origem da conversão</span><span>Evento</span><span>Minha conta</span><span>" + (options.wrongRole || role) +
        "</span><p>Você precisará instalar no seu site o código que vamos fornecer</p>" + button("edit", "Editar configurações") +
        button("createSave", "Salvar e continuar") : '<button disabled>Salvar e continuar</button>') +
      button("new", "Criar conversão") + button("another", "Adicionar outra categoria");
    if (done || state === "closed") return show("create", background);
    const manual = '<button role="radio" aria-checked="' + (state !== "modal") +
      '" data-click="manual">' + (options.radioIcon ? 'radio_button_unchecked<div>Manualmente com código</div><div>Instale o código no seu site para medir a conversão</div>' : 'Manualmente com código Instale o código no seu site para medir a conversão') + '</button>';
    const auto = '<button role="radio" aria-checked="false" data-click="auto">Automaticamente sem código ...</button>';
    const settings = ["settings", "fields"].includes(state) ? button("settings", "Configurações de conversão") : "";
    const optimize = (key, caption, disabled) => '<button role="radio" data-click="' + key + '" aria-checked="' + (role === key) +
      '"' + (disabled ? ' disabled' : '') + '>' + (options.radioIcon ? 'radio_button_checked<span>' + caption + '</span>' : caption) + '</button>';
    const config = button("expandRole", "Painel Otimização de ações") + (expanded
      ? optimize("Principal", "Ação primária utilizada para otimização de lances", false) +
        optimize("Secundária", "Ação secundária não utilizada para otimização de lances", category === purchase || options.locked)
      : "");
    const fields = state === "fields" ? input("Nome da conversão: insira um nome para a conversão.") + config +
      (options.valuePanel ? radio("Tag do Google", "") : "") + radio("Todas", role) + radio("Uma", role) : "";
    const panel = '<div role="dialog">' + heading("Criar uma conversão") + manual + auto + settings + fields +
      button(state === "fields" ? "confirm" : "premature", "Concluído") + button("cancel", "Cancelar") + '</div>';
    return show("create", background + panel);
  }
  function receipt(offer) {
    const title = "Ativar as conversões otimizadas";
    const box = '<div role="checkbox" aria-checked="' + (offer !== "unchecked") + '" data-click="decline">' +
      (options.adjacent ? "" : title) + '</div>';
    const option = options.adjacent ? '<div>' + box + '<span>' + title + '</span></div>' : box;
    const agree = offer === "checked" || options.keepAgreement;
    show("create", heading("Quase pronto. Você criou 1 ação de conversão") +
      "<h2>" + category.category + "</h2>" + (options.noBadge ? "" : "<span>Novo</span>") +
      "<p>Medida por 1 nova ação de conversão</p>" +
      "<table><tr><th>Meta de conversão</th><th>Nome da conversão</th></tr><tr><td>" +
      category.category + "</td><td>" + (options.wrongName || name) + "</td></tr></table>" +
      button("snippet", "Ver snippet de evento") +
      (offer === "absent" ? "" : option) + (options.duplicateOffer ? option : "") +
      (options.active ? "<p>As conversões otimizadas já estão ativadas</p>" : "") +
      (agree ? button("agree", "Concordar e concluir") : button("finish", "Finalizar")));
  }
  function click(op) {
    events.push(op);
    switch (op) {
      case "goals": if (options.real) return allGoals();
        return show("goals", button("conversions", "Conversões"));
      case "conversions": return show("conversions", button("summary", "Resumo"));
      case "summary": return options.real ? allGoals() : summary();
      case "all": return allActions();
      case "later": return sources();
      case "phones": phones = !phones; return sources();
      case "url": return show("sources", heading("Medir conversões no seu site") +
        '<input type="url" aria-label="URL da página da Web" value="' +
        (options.sticky ? "store.exemplo.shop" : "https://sugerido.example.org/") + '">' + button("verify", "Verificar"));
      case "google": google = !google; return tagPanel();
      case "sourceDone":
        if (!google) throw Error("Nenhuma tag");
        website = true;
        if (options.restorePhones) phones = true;
        if (options.slow) { pending = sources; return; }
        return sources();
      case "setup":
        if (selected.id !== pageView.id) throw Error("Não abrir a configuração da Compra");
        return show("tag", heading(selected.name) +
        button("tag", options.snippet ? "Instalar a tag por conta própria" : options.sourceDetails ? "Usar o Google Tag Manager" : "Usar o Gerenciador de tags do Google"));
      case "tag": return show("tag", heading(selected.name) +
        (options.snippet ? "<pre>gtag('event', 'conversion', {'send_to': 'AW-10987654321/AB_cd-01'});</pre>"
          : "<p>ID de conversão</p><span>10987654321</span><p>Rótulo de conversão</p><span>AB_cd-01</span>" +
            (options.ambiguousTag ? "<p>Rótulo de conversão</p><span>Outro</span>" : "")));
      case "edit": return show("edit", heading(selected.name) + button("optimization", "Otimização de meta e ação"));
      case "optimization": return show("edit", heading(selected.name) + radio("Principal", selected.role) +
        radio("Secundária", selected.role) + button("save", "Salvar"));
      case "Todas": case "Uma":
        for (const choice of form.querySelectorAll('[role="radio"]')) {
          const key = choice.getAttribute("data-click");
          if (["Todas", "Uma"].includes(key)) choice.setAttribute("aria-checked", String(key === op));
        }
        return;
      case "Principal": case "Secundária":
        role = op;
        for (const radio of form.querySelectorAll('[role="radio"]'))
          radio.setAttribute("aria-checked", String(radio.getAttribute("data-click") === op));
        return;
      case "save": selected.role = role; return detail();
      case "create":
        if (options.real) {
          phones = true;
          website = false;
          if (options.partialSources) {
            pending = () => sources(true);
            return show("sources", button("premature", "Salvar e continuar"));
          }
          return sources(true);
        }
        if (options.sourceSetup) return show("create", heading("Conversões em um site") + button("editSource", "Editar fontes de dados"));
        if (options.preconfigured) return show("create", heading(options.preconfigured) + button("categories", "Continuar"));
        return show("create", heading("Conversões em um site") + input("Domínio do site") + button("verify", "Verificar"));
      case "editSource": return show("create", input("Insira o domínio do site em que você quer medir as conversões") + button("verify", "Verificar"));
      case "verify":
        if (options.real) {
          urls.push(host);
          google = false;
          waits = options.waits || 3;
          return show("verifying", '<input type="url" aria-label="URL da página da Web" disabled value="' + host + '">');
        }
        return show("create", heading(options.site || host) + button("tagSource", "Tag do Google"));
      case "tagSource": return show("create", heading(host) + button("categories", "Concluído"));
      case "categories":
        if (options.real && (phones || !website)) throw Error("Origem errada");
        {
          const display = () => categoryList();
          if (options.slow) { pending = display; return; }
          return display();
        }
      case "expand": return categoryList(true);
      case "Compra": case "Visualização":
        category = op === "Compra" ? purchase : pageView;
        if (options.real) return eventPage(options.autoDialog ? "modal" : "closed");
        return show("create", heading(category.category) + button("new", "Criar conversão"));
      case "new": return options.real ? eventPage("modal") : show("create", heading(category.category) + button("manual", "Manualmente usando código"));
      case "settings": expanded = false; return eventPage("fields");
      case "expandRole": expanded = true; return eventPage("fields");
      case "manual":
        role = "Principal";
        if (options.real) {
          pending = () => eventPage("settings");
          return eventPage("loading");
        }
        return show("create", heading(category.category) + input("Nome da conversão") + radio("Principal", role) + radio("Secundária", role) +
          (options.sourceSetup ? radio("Todas", role) + radio("Uma", role) : "") + button("confirm", "Concluído"));
      case "confirm": return options.real ? eventPage("ready") : show("create", heading(name) + "<p>" + role + "</p>" + button("createSave", "Salvar e continuar"));
      case "decline":
        if (options.delayDecline) {
          pending = () => receipt("unchecked");
          return;
        }
        if (!options.stuck) return receipt("unchecked");
        return;
      case "finish": return allActions();
      case "createSave":
        if (!options.lostSave) goals.push({ ...category, name, role });
        if (options.offer) return receipt(options.offer);
        if (options.finish) return show("guide", heading("Resumo e próximas etapas") + button("summary", "Concluir"));
        return options.real ? allActions() : summary();
      default:
        if (!op?.startsWith("open-")) throw Error("controle inesperado");
        selected = goals.find(g => g.id === op.slice(5));
        return detail();
    }
  }
  show("overview", options.grouped ? '<nav><div data-click="goals">Metas</div></nav>' : options.real ? '<nav><div tabindex="0" data-click="goals">Metas</div></nav>' : button("goals", "Metas"));
  function evaluate(fn, ...args) {
    const path = screen === "all" ? "/aw/conversions/all?ocid=54" :
      ["sources", "verifying"].includes(screen) || (options.real && screen === "create") ? "/aw/conversions/setup?ocid=54" :
      ["detail", "tag", "edit"].includes(screen) ? action(options.wrongAction || selected.id)
      : "/aw/" + (screen === "overview" ? "overview" : "conversions") + "?ocid=54";
    const document = { body: form.querySelector("body"), querySelectorAll: q => form.querySelectorAll(q), querySelector: q => form.querySelector(q) };
    const location = new URL(path, "https://ads.google.com");
    const result = vm.runInNewContext("(" + fn.toString() + ")(...args)", { document, location, URL, Event, args: structuredClone(args) });
    return result === undefined ? null : structuredClone(result);
  }
  const ui = {
    progress: async code => progress.push(code),
    eval: async (...args) => evaluate(...args),
    wait: async (...args) => {
      let result = evaluate(...args);
      if (pending && !result) {
        pending();
        pending = null;
        result = evaluate(...args);
      }
      if (!result) throw Error("controle ausente");
      return result;
    },
    check: async () => {
      events.push("check");
      if (options.switchAccount && screen === "edit") throw Object.assign(Error(), { code: "ACCOUNT" });
      return true;
    },
    sleep: async ms => {
      if (screen === "conversions" && settling && ms === 500 && --settling === 0) allGoals();
      if (screen === "verifying" && ms === 500 && --waits <= 0) {
        tagPanel(options.delayedTag);
        if (options.delayedTag) pending = tagPanel;
      } else if (ms === 500 && pending === tagPanel) {
        pending();
        pending = null;
      }
    },
  };
  return { events, goals, ui, urls, progress };
}

test("lê IDs dos links e somente a tag de PageView, sem alterar ações existentes", async () => {
  for (const snippet of [false, true]) {
    const f = fixture({ snippet });
    assert.deepEqual(await ensureGoals(f.ui, plan), saved);
    assert.deepEqual(f.events.slice(0, 3), ["goals", "conversions", "summary"]);
    assert.ok(!f.events.some(k => ["create", "save", "open-181"].includes(k)));
    assert.equal(f.events.filter(k => k === "tag").length, 1);
  }
});

test("sem conta, tabela ou ação inequívoca não salva nem cria uma duplicata", async () => {
  for (const options of [
    { loading: true }, { count: "1 - 2 de 5" }, { goals: [purchase, pageView, { ...pageView, id: "345" }] },
    { goals: [{ ...purchase, role: "Secundária" }, pageView] },
    { goals: [purchase, { ...pageView, source: "Google Analytics (GA4)" }] },
    { goals: [purchase, { ...pageView, link: action("282").replace("ocid=54", "ocid=55") }] },
    { goals: [purchase, { ...pageView, link: "/aw/conversions/detail?ocid=54" }] },
    { wrongAction: "181" }, { ambiguousTag: true },
  ]) {
    const f = fixture(options);
    await assert.rejects(ensureGoals(f.ui, plan), e => /^(GOALS|PURCHASE|PAGEVIEW|PAGEVIEW_TAG)$/.test(e.code));
    assert.ok(!f.events.some(k => ["save", "create", "createSave"].includes(k)));
    if (options.wrongAction) assert.ok(!f.events.includes("tag"));
  }
});

test("preserva os IDs da ordem e não cria metas para URL inválida ou outra conta", async () => {
  for (const change of [{ purchase: "555" }, { pageView: "666" }, { url: "http://127.0.0.1/store" }, { url: plan.url + "?x=1" }]) {
    const f = fixture();
    await assert.rejects(ensureGoals(f.ui, { ...plan, ...change }));
    assert.ok(!f.events.some(k => ["save", "create", "createSave"].includes(k)));
  }
});

test("reclassifica somente o PageView de site e confirma a conta antes de salvar", async () => {
  const goals = [purchase, { ...pageView, role: "Principal" }];
  const f = fixture({ goals });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.equal(f.events.filter(k => k === "save").length, 1);
  assert.equal(f.events[f.events.indexOf("save") - 1], "check");
  assert.equal(f.goals[1].role, "Secundária");
  const mismatch = fixture({ goals, switchAccount: true });
  await assert.rejects(ensureGoals(mismatch.ui, plan), { code: "ACCOUNT" });
  assert.ok(!mismatch.events.includes("save"));
});

test("cria as duas metas de site ausentes e relê os IDs após cada gravação", async () => {
  const f = fixture({ goals: [] });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.goals, [purchase, pageView]);
  assert.equal(f.events.filter(k => k === "createSave").length, 2);
  f.events.forEach((op, i) => { if (op === "createSave") assert.equal(f.events[i - 1], "check"); });
});

test("não segue em site divergente nem reenvia depois de gravação incerta", async () => {
  const mismatch = fixture({ goals: [], site: "outra.example.org" });
  await assert.rejects(ensureGoals(mismatch.ui, plan));
  assert.ok(!mismatch.events.includes("createSave"));
  const uncertain = fixture({ goals: [], lostSave: true });
  await assert.rejects(ensureGoals(uncertain.ui, plan));
  assert.equal(uncertain.events.filter(k => k === "createSave").length, 1);
});

test("confere o recurso na página da ação se só houver um botão de detalhe na linha", async () => {
  const f = fixture({ unlinked: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.equal(f.events.filter(k => k === "setup").length, 1);
  assert.ok(!f.events.includes("create"));
});

test("site já configurado passa pela confirmação final sem reabrir o assistente nem duplicar a compra", async () => {
  const f = fixture({ goals: [purchase], preconfigured: "store.exemplo.shop", finish: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.equal(f.events.filter(k => k === "create").length, 1);
  assert.equal(f.events.filter(k => k === "createSave").length, 1);
});

test("destino divergente na grade ou na fonte já configurada impede até a confirmação", async () => {
  for (const options of [
    { goals: [purchase], preconfigured: "errado.example.org" },
    { goals: [purchase, { ...pageView, host: "errado.example.org" }] },
  ]) {
    const f = fixture(options);
    await assert.rejects(ensureGoals(f.ui, plan));
    assert.ok(!f.events.some(k => ["save", "tag", "confirm", "createSave"].includes(k)));
  }
});

test("não aceita outro destino de conversão em uma ordem com PageView registrado", async () => {
  for (const wrong of [{ pageViewConversionId: "199" }, { pageViewLabel: "OUTRO" }]) {
    const f = fixture();
    await assert.rejects(ensureGoals(f.ui, { ...plan, ...saved, ...wrong }), { code: "PAGEVIEW_TAG" });
  }
});

test("seleciona a fonte do site, mede todas as compras e apenas uma visualização por clique quando disponível", async () => {
  const f = fixture({ goals: [], sourceSetup: true, finish: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.filter(k => ["editSource", "Todas", "Uma"].includes(k)), ["editSource", "Todas", "editSource", "Uma"]);
});

test("grade Todas as conversões ignora chamadas, restringe o assistente ao site e verifica o link completo", async () => {
  const f = fixture({ real: true, goals: [], waits: 251 });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.urls, [plan.url, plan.url]);
  assert.deepEqual(f.progress, ["PURCHASE", "SITE", "SITE", "PAGEVIEW", "SITE", "SITE"]);
  assert.deepEqual(f.events.slice(0, 7), ["goals", "all", "summary", "create", "later", "phones", "url"]);
  assert.equal(f.events.filter(k => k === "phones").length, 2);
  assert.equal(f.events.filter(k => k === "verify").length, 2);
  assert.equal(f.events.filter(k => k === "google").length, 2);
  assert.deepEqual(f.events.filter(k => ["Compra", "expand", "Visualização", "oldVerify"].includes(k)), ["Compra", "expand", "Visualização"]);
  assert.deepEqual(f.goals, [purchase, pageView]);
});

test("categoria da linha anterior permite reutilizar site e filtro incompleto impede criar novamente", async () => {
  const f = fixture({ real: true, goals: [{ ...purchase, name: "Pagamento" }, { ...pageView, name: "Visita" }] });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.ok(!f.events.includes("create"));
  const filtered = fixture({ real: true, goals: [], filter: "Ativadas" });
  await assert.rejects(ensureGoals(filtered.ui, plan));
  assert.ok(!filtered.events.includes("create"));
});

test("aguarda até 360s sem verificar outra vez e interrompe se a tag for ambígua ou o resumo mudar o destino", async () => {
  for (const options of [{ waits: 721 }, { conflict: true }, { changed: plan.url + "/outra" }]) {
    const f = fixture({ real: true, goals: [], ...options });
    await assert.rejects(ensureGoals(f.ui, plan));
    assert.equal(f.events.filter(k => k === "verify").length, 1);
    assert.ok(!f.events.some(k => ["unrelated", "categories", "createSave"].includes(k)));
  }
});

test("menu lateral por texto e checkboxes com rótulos adjacentes identificam só o site", async () => {
  const f = fixture({ real: true, goals: [purchase], grouped: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.slice(0, 10), ["goals", "all", "open-181", "summary", "all", "summary", "create", "later", "phones", "url"]);
});

test("transições lentas não repetem as confirmações do painel nem das fontes", async () => {
  const f = fixture({ real: true, goals: [purchase], slow: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  for (const key of ["sourceDone", "categories", "verify", "createSave"]) assert.equal(f.events.filter(k => k === key).length, 1);
});

test("painel automático aguarda as configurações e não usa botões do fundo nem confirma antes da hora", async () => {
  const f = fixture({ real: true, goals: [purchase], autoDialog: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.filter(k => ["new", "manual", "settings", "premature", "confirm", "createSave"].includes(k)),
    ["manual", "settings", "confirm", "createSave"]);
  const wrong = fixture({ real: true, goals: [purchase], wrongRole: "Principal" });
  await assert.rejects(ensureGoals(wrong.ui, plan));
  assert.ok(!wrong.events.includes("createSave"));
});

test("a verificação acima de 150s sinaliza progresso a cada minuto antes de configurar as ações", async () => {
  const f = fixture({ real: true, goals: [purchase], waits: 715 });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.progress, ["PAGEVIEW", "SITE", "SITE", "SITE", "SITE", "SITE"]);
  assert.equal(f.events.filter(k => k === "expandRole").length, 1);
});

test("as linhas de agrupamento de chamadas e espaçamento não contam como ações", async () => {
  for (const unknownRow of ['<div class="particle-table-row">Leads de chamada (Meta padrão da conta)</div>', '<div role="row"></div>']) {
    const f = fixture({real:true, goals:[], filterGrid:true, mixed:true, unknownRow});
    assert.deepEqual(await ensureGoals(f.ui, plan), saved);
    assert.equal(f.events.filter(x => x === "create").length, 2);
  }
});

test("Resumo compacto sem painel de ciclo de vida reconhece só o grupo de chamadas", async () => {
  for (const extraGoal of ["", "<h2>Outra ação de conversão</h2>"]) {
    const f = fixture({real:true, goals:[], direct:true, compact:true, filterGrid:true, mixed:true, extraGoal});
    assert.deepEqual(await ensureGoals(f.ui, plan), saved);
    assert.equal(f.events[1], extraGoal ? "all" : "create");
  }
});

test("Resumo com ícone, linha de seleção e cabeçalho misto na tabela real", async () => {
  for (const direct of [true, false]) {
    const f = fixture({real:true, goals:[], direct, filterGrid:true, mixed:true});
    assert.deepEqual(await ensureGoals(f.ui,plan),saved);
    assert.equal(f.events[1], direct ? "create" : "all");
    assert.equal(f.events.filter(x => x === "create").length,2);
    assert.ok(!f.events.includes("wrong"));
  }
});

test("Todas as conversões separa a tabela de filtros da grade com uma chamada e lê a página 1 - 1 de 1", async () => {
  const f = fixture({ real: true, goals: [], filterGrid: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.slice(0, 4), ["goals", "all", "summary", "create"]);
  assert.deepEqual(f.goals, [purchase, pageView]);
});

test("a grade com filtros não libera criação em linha desconhecida, duplicada ou contagem divergente", async () => {
  for (const extra of [
    { unknownRow: '<div role="row"><div role="gridcell">Status: Todos</div></div>', count: "1 - 2 de 2" },
    { unknownRow: '<div role="row"><span>Ação invisível</span></div>' }, { multiple: true },
    { filter: "Ativados" }, { count: "1 - 1 de 2" },
  ]) {
    const f = fixture({ real: true, goals: [], filterGrid: true, ...extra });
    await assert.rejects(ensureGoals(f.ui, plan));
    assert.ok(!f.events.includes("create"));
  }
});

test("Resumo com apenas Lead telefônico inicia no botão Criar ação de conversão e relê a grade antes da segunda ação", async () => {
  const f = fixture({ real: true, direct: true, goals: [], filterGrid: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.slice(0, 3), ["goals", "create", "later"]);
  assert.ok(f.events.indexOf("all") > f.events.indexOf("createSave"));
  assert.ok(!f.events.some(k => ["wrong", "editGoal", "panel", "configure", "filter"].includes(k)));
});

test("outra meta ou ID esperado exige leitura da grade mesmo em Resumo de chamadas", async () => {
  for (const extra of [{ extraGoal: "<h2>Outra ação de conversão</h2>" }, { expected: true }]) {
    const f = fixture({ real: true, direct: true, goals: [], filterGrid: true, filter: "Ativos", ...extra });
    await assert.rejects(ensureGoals(f.ui, extra.expected ? { ...plan, purchase: "181" } : plan));
    assert.deepEqual(f.events.slice(0, 2), ["goals", "all"]);
    assert.ok(!f.events.includes("create"));
  }
});

test("não muda a otimização de ação de terceiro sem vínculo com a ordem", async () => {
  const f = fixture({ real: true, goals: [purchase, { ...pageView, name: "Outra visita", role: "Principal" }] });
  await assert.rejects(ensureGoals(f.ui, plan), { code: "PAGEVIEW" });
  assert.ok(!f.events.some(k => ["edit", "save", "create"].includes(k)));
});

test("limita as metas à seção certa, aceita título acessível e continua se o banner reaparecer", async () => {
  const f = fixture({ real: true, direct: true, goals: [], sticky: true, filterGrid: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.slice(0, 4), ["goals", "create", "later", "phones"]);
  assert.equal(f.events.filter(k => k === "later").length, 2);
  assert.deepEqual(f.urls, [plan.url, plan.url]);
});

test("aguarda os painéis do Resumo e pode retornar pelo texto do menu lateral", async () => {
  const f = fixture({ real: true, direct: true, goals: [], delayedSummary: true, filterGrid: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.slice(0, 3), ["goals", "create", "later"]);
  assert.ok(f.events.includes("summary"));
});

test("fontes parciais aguardam o site sem acionar Salvar e continuar antes da hora", async () => {
  const f = fixture({ real: true, goals: [purchase], partialSources: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.urls, [plan.url]);
  assert.ok(!f.events.includes("premature"));
  assert.equal(f.events.filter(k => k === "createSave").length, 1);
});

test("a opção Tag do Google no bloco Valor não reinicia a leitura das fontes", async () => {
  const f = fixture({real:true, goals:[], autoDialog:true, valuePanel:true});
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.equal(f.events.filter(k=>k==="verify").length,2);
  assert.ok(!f.events.includes("Tag do Google"));
});

test("lê os rótulos internos de opções sem tocar na alternativa automática", async () => {
  const f = fixture({ real:true, goals:[], autoDialog:true, material:true, radioIcon:true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.filter(k => ["manual","auto","confirm","createSave"].includes(k)), ["manual","confirm","createSave","manual","confirm","createSave"]);
});
test("categorias com ícones do Material e descrições em blocos escolhem Compra e não início de checkout", async () => {
  const f = fixture({ real:true, goals:[], material:true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.filter(k => ["Compra","Visualização","expand","wrong"].includes(k)), ["Compra","expand","Visualização"]);
});

test("opção de tag em bloco irmão do título permite continuar após a verificação", async () => {
  const f = fixture({ real:true, goals:[purchase], splitTag:true, iconBox:true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.equal(f.events.filter(k => k === "sourceDone").length, 1);
});

test("caixa de seleção com ícone marcado usa a legenda Tag do Google só quando é única", async () => {
  const f = fixture({ real:true, goals:[purchase], drawer:true, iconBox:true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  const ambiguous = fixture({ real:true, goals:[purchase], drawer:true, conflict:true, iconBox:true });
  await assert.rejects(ensureGoals(ambiguous.ui, plan));
  assert.ok(!ambiguous.events.includes("sourceDone"));
});

test("painel sem role de diálogo exclui as fontes de dados que ficam ao fundo", async () => {
  const f = fixture({ real: true, goals: [purchase], drawer: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.ok(!f.events.includes("unrelated"));
  assert.equal(f.events.filter(k => k === "sourceDone").length, 1);
});

test("caixa da tag que chega depois do título é selecionada sem repetir a verificação do site", async () => {
  for (const tagLabel of [false, true]) {
    const f = fixture({ real: true, goals: [purchase], delayedTag: true, tagLabel });
    assert.deepEqual(await ensureGoals(f.ui, plan), saved);
    assert.deepEqual(f.events.filter(k => ["verify", "google", "unrelated", "sourceDone"].includes(k)),
      ["verify", "google", "sourceDone"]);
  }
});

test("chamadas reativadas ao fechar a fonte são desmarcadas antes de salvar apenas o site", async () => {
  const f = fixture({ real: true, goals: [purchase], restorePhones: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.filter(k => ["phones", "verify", "sourceDone", "categories", "createSave"].includes(k)),
    ["phones", "verify", "sourceDone", "phones", "categories", "createSave"]);
  assert.deepEqual(f.goals, [purchase, pageView]);
});

test("recibo de conversão nova recusa a oferta uma só vez e aguarda Finalizar", async () => {
  const f = fixture({ real: true, goals: [], offer: "checked", delayDecline: true, adjacent: true });
  assert.deepEqual(await ensureGoals(f.ui, plan), saved);
  assert.deepEqual(f.events.filter(k => ["createSave", "agree", "snippet", "decline", "finish"].includes(k)),
    ["createSave", "decline", "finish", "createSave", "decline", "finish"]);
  assert.deepEqual(f.goals, [purchase, pageView]);
});

test("recibo de conversão sem oferta ou com a caixa já desmarcada apenas finaliza", async () => {
  for (const offer of ["absent", "unchecked"]) {
    const f = fixture({ real: true, goals: [purchase], offer });
    assert.deepEqual(await ensureGoals(f.ui, plan), saved);
    assert.deepEqual(f.events.filter(k => ["agree", "decline", "finish"].includes(k)), ["finish"]);
  }
});

test("recibo de conversão divergente, preferência ativa ou caixa ambígua não altera a conta", async () => {
  for (const extra of [
    { wrongName: purchase.name }, { noBadge: true }, { active: true }, { duplicateOffer: true },
    { offer: "absent", wrongName: purchase.name }, { offer: "unchecked", keepAgreement: true },
  ]) {
    const f = fixture({ real: true, goals: [purchase], offer: "checked", ...extra });
    await assert.rejects(ensureGoals(f.ui, plan));
    assert.equal(f.events.filter(k => k === "createSave").length, 1);
    assert.ok(!f.events.some(k => ["decline", "finish", "agree"].includes(k)));
  }
});

test("recibo de conversão com aceite persistente não repete cliques nem aceita os termos", async () => {
  for (const extra of [{ stuck: true }, { keepAgreement: true }]) {
    const f = fixture({ real: true, goals: [purchase], offer: "checked", ...extra });
    await assert.rejects(ensureGoals(f.ui, plan));
    assert.deepEqual(f.events.filter(k => ["createSave", "agree", "decline", "finish"].includes(k)),
      ["createSave", "decline"]);
  }
});

test("PageView bloqueada não salva como primária nem abre as tags", async () => {
  const f = fixture({real:true,goals:[purchase],locked:true});
  await assert.rejects(ensureGoals(f.ui,plan), {code:"PAGEVIEW_LOCKED"});
  assert.ok(!f.events.some(k=>["confirm","createSave","setup","tag"].includes(k)));
});

test("Fontes de dados abre a configuração somente de PageView", async () => {
  const f=fixture({real:true,sourceDetails:true});
  assert.deepEqual(await ensureGoals(f.ui, plan),saved);
  assert.equal(f.events.filter(k=>k==="setup").length,1);
});

test("usa leitura da imagem nas etapas de navegação e continua pelo rótulo se for inconclusiva", async () => {
  const f=fixture({real:true, goals:[], filterGrid:true, autoDialog:true});
  const seen=[];
  f.ui.visualClick=async request=>{
    assert.equal(request.scope,"goals");
    seen.push(request.labels[0]);
    return false;
  };
  assert.deepEqual(await ensureGoals(f.ui, plan),saved);
  for (const name of ["Metas","Criar ação de conversão","Compra","Visualização de página","Manualmente com código","Onerundred - Compra"])
    assert.ok(seen.includes(name), name);
  assert.ok(!seen.some(v=>/concluir|salvar|aceitar|concordar|ativar/i.test(v)));
  assert.equal(f.events.filter(v=>v==="createSave").length,2);
});

test("se o clique visual não for confirmado, nunca repete no botão por código", async () => {
  const f=fixture({real:true, goals:[]});
  f.ui.visualClick=async request=>{
    if (request.labels.includes("Criar ação de conversão")) throw Error("clique incerto");
    return false;
  };
  await assert.rejects(ensureGoals(f.ui,plan));
  assert.ok(!f.events.includes("create"));
});
