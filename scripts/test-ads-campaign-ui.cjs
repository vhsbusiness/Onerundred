// Simulação local de elementos HTML, sem WebSocket, conta, navegador ou rede.
/* eslint-disable @typescript-eslint/no-require-imports -- Teste CommonJS para o Node. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { runInNewContext } = require("node:vm");
const { createHash } = require("node:crypto");
const { parse, HTMLElement } = require("next/dist/compiled/node-html-parser");
const { createCampaign, activateCampaign } = require("./adspower-campaign.cjs");
/* eslint-enable @typescript-eslint/no-require-imports */

const marker = "Onerundred-" + "b".repeat(20) + "-";
const series = key => Array.from({ length: 5 }, (_, i) => ({ text: key + " número " + (i + 1) }));
const logo = "iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAIAAABMXPacAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAARklEQVR4nO3BAQEAAACCIP+vbkhAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABA9wbAgAABWam+hQAAAABJRU5ErkJggg==";
const plan = {
  marker, name: marker + "a".repeat(20) + " GB Noite", country: "GB", videoId: "a_b-c123456",
  url: "https://learn.exemplo.test/store", logo, autoActivate: true,
  creative: { businessName: { text: "Exemplo" }, headlines: series("Título"), longHeadlines: series("Título longo"), descriptions: series("Descrição") },
};
const file = "onerundred-" + createHash("sha256").update(Buffer.from(logo, "base64")).digest("hex").slice(0, 16) + ".png";
const texts = ["headlines", "longHeadlines", "descriptions"].flatMap(k => plan.creative[k].map(x => x.text));
const input = (name, val = "") => '<input type="text" aria-label="' + name + '" value="' + val + '">';
const button = name => '<button>' + name + '</button>';
const check = (name, on) => '<button role="checkbox" aria-checked="' + on + '">' + name + '</button>';
const vid = '<a href="https://www.youtube.com/watch?v=' + plan.videoId + '">Vídeo do YouTube</a>';
const img = '<img alt="' + file + '">';
const fieldNames = ["Título", "Título longo", "Descrição"].flatMap(name =>
  Array.from({ length: 5 }, (_, i) => name + " " + (i + 1)));

Object.defineProperties(HTMLElement.prototype, {
  value: { set(v) { this.setAttribute("value", String(v)); }, get() { return this.getAttribute("value") || ""; } },
  innerText: { get() { return this.structuredText; } },
  getClientRects: { value: () => [1] },
  contains: { value(node) {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  } },
  dispatchEvent: { value: () => true },
  focus: { value: () => {} },
  blur: { value: () => {} },
});

function fixture(options = {}) {
  let doc, path, screen, uploaded = false, video = false, loading = false;
  let exists = !!options.exists, active = !!options.active;
  const events = [], writes = [];
  let lateRow = !!options.lateRow;
  const next = button("Avançar");
  const ready = () => [
    plan.name, "Geração de demanda", "Maximizar conversões", "Orçamento diário médio: R$ 30,00",
    "Locais: Reino Unido", "Canais: YouTube", "Compras", plan.url, "Exemplo", ...texts, vid, img,
  ].map(line => "<p>" + line + "</p>").join("");
  const campaign = name => '<tr role="row"><td><a href="/aw/adgroups?campaignId=321">' + name + '</a></td>' +
    '<td>Geração de demanda</td><td>R$ 30,00/dia</td><td>' + button(active ? "Ativada" : "Pausada") + '</td></tr>';
  const render = (to, extra = "") => {
    screen = to;
    loading = options.delayed && ["type", "settings", "group", "ad", "upload"].includes(to);
    path = to === "list" ? "/aw/campaigns" : to === "detail" ? "/aw/adgroups?campaignId=321" : "/aw/campaigns/new";
    let html = {
      initial: '<nav><a href="/aw/campaigns">Campanhas</a></nav>',
      list: '<h1>Campanhas</h1>' + (exists ? '<table>' + campaign(options.other ? plan.name + " outro" : plan.name) +
        (options.duplicate ? campaign(plan.name) : "") + '</table><div>1 a 1 de 1</div>' :
        options.filtered ? "Nenhum resultado com os filtros aplicados" : "Você ainda não tem campanhas.") + button("Nova campanha"),
      resume: '<div role="dialog">Retomar rascunho ' + (options.unrelated ? "Outra campanha" : plan.name) + button("Retomar rascunho") + "</div>",
      goal: button("Vendas") + next,
      type: (options.descriptive ? '<button><span>Geração de demanda</span><span> Mostre anúncios em vídeo</span></button>' :
        options.selected ? '<button aria-pressed="true">Geração de demanda</button>' : button("Geração de demanda")) + button("Continuar"),
      settings: input("Nome da campanha") + button("Maximizar conversões") +
        (options.goalSelection ? '<div role="group"><h3>Metas de conversão</h3>' + check("Compras",false) + check("Chamadas",true) + '</div>' : "") +
        button("Orçamento diário médio") + '<div>' + (options.usd ? "US$" : "R$") + input("Orçamento diário médio") + '</div>' + next,
      group: input("Nome do grupo de anúncios") + button("Quero escolher") + check("YouTube", false) + check("Gmail", true) +
        check("Discover", true) + check("Maps", false) + check("Rede de Display do Google", true) + button("Inserir outro local") +
        input("Pesquisar locais") + '<div role="option">Reino Unido país ' + button("Segmentar") + '</div>' + next,
      ad: input("Nome do anúncio") + button("Anúncio em vídeo") + input("URL final") + input("Nome da empresa") +
        button("+ Vídeos") + button("+ Logotipos") + (video ? vid : "") + (uploaded ? img : "") +
        fieldNames.map(k => input(k)).join("") + button("Revisar campanha"),
      video: '<div role="dialog"><h2>Escolha os vídeos do YouTube</h2>' + input("Pesquisar no YouTube") +
        '<div role="option">' + vid + button("Selecionar") + '</div>' + button("Salvar") + '</div>',
      upload: '<div role="dialog"><h2>Logotipos</h2><input type="file" accept="image/png">' + (uploaded ? img : "") + button("Salvar") + '</div>',
      review: "<h1>Revisar campanha</h1>" + ready() + button(options.pause ? "Publicar campanha pausada" : "Publicar campanha"),
      detail: '<nav><a href="/aw/campaigns">Campanhas</a></nav><h1>' + plan.name + '</h1>' + ready(),
    }[to];
    if (options.nav && ["initial","drawer","tag"].includes(to)) {
      path = "/aw/conversions/detail?ctId=109";
      html = '<nav><div><span>Campanhas</span></div><div>Metas</div></nav>';
      if (options.nav === "ambiguous") html += "<nav><span>Campanhas</span></nav>";
      if (options.nav === "external") html = '<nav><a href="https://errado.test/aw/campaigns">Campanhas</a></nav>';
      if (to === "drawer") html += '<div role="navigation"><material-list-item>Campanhas</material-list-item></div>';
      if (to === "initial" && options.nav === "tag")
        html += '<div role="dialog">Configuração da tag · ID de conversão · Rótulo de conversão' + button("Concluído") + '</div>';
    }
    if (options.sections && ["detail","config","groups","creative"].includes(to)) {
      path = "/aw/" + ({detail:"adgroups",config:"settings",groups:"adgroups",creative:"ads"})[to] + "?campaignId=321";
      html = '<nav><a href="/aw/campaigns">Campanhas</a>' +
        '<a href="/aw/settings?campaignId=321">Configurações da campanha</a>' +
        '<a href="/aw/adgroups?campaignId=321">Grupos de anúncios</a>' +
        '<a href="/aw/ads?campaignId=321">Anúncios</a></nav><h1>' + plan.name + '</h1>';
      if (to === "config") html += "<p>Meta de conversão: Compras</p><p>Geração de demanda</p><p>Maximizar conversões</p><p>Orçamento diário: R$ 30,00</p>";
      if (to === "groups") html += "<p>Locais: Reino Unido</p><p>Canais: YouTube</p>";
      if (to === "creative") html += [marker + "video", options.divergent ? "https://errado.test/store" : plan.url,
        "Exemplo", ...texts, vid, img].map(line => "<p>" + line + "</p>").join("");
    }
    if (screen === "detail" && writes.length && options.changedAfter) html = html.replace(plan.url,"https://outro.test/store");
    if (screen === "list" && writes.length && options.wrongAfter) html = html.replace(plan.name,plan.name+" alterada");
    if (screen === "list") {
      if (options.particle) html = html.replace('<tr role="row">','<particle-table-row>').replace('</tr>','</particle-table-row>');
      if (options.dailyCell) html = html.replace("R$ 30,00/dia", options.dailyCell);
      if (options.wrongBudget) html = html.replace('R$ 30,00/dia','130,00 BRL/dia');
      if (options.multiID) html = html.replace('?campaignId=321','?campaignId=321&campaignId=654');
      if (options.paginated) html += '<button aria-label="Próxima página">Próxima página</button>';
      if (options.emptyRange && !exists) html += "<div>0 - 0 de 0</div>";
      if (options.hiddenRecords) html = html.replace('Você ainda não tem campanhas.', '1 – 2 de 2');
    }
    if (screen === "review" && options.compact)
      html = "<h1>Revisar campanha</h1><p>" + plan.name + "</p><p>Geração de demanda</p><p>Orçamento diário médio: R$ 30,00</p>" + button("Publicar campanha");
    if (screen === "review" && options.invalidSummary) html += "<p>Orçamento diário médio: R$ 40,00</p>";
    if (screen === "review" && options.extraChannel) html = html.replace("Canais: YouTube","Canais: YouTube, Gmail");
    if (screen === "review" && options.duplicateButton) html += button("Publicar campanha");
    if (screen === "group" && options.extraLocation) html += "<material-chip>Canadá país</material-chip>";
    if (screen === "ad" && options.wrongLogo) html = html.replace(file, "errado.png");
    if (options.badReview && ["review", "detail"].includes(to)) html = html.replace(...options.badReview);
    doc = parse("<main>" + html + extra + "</main>");
    doc.body = doc.querySelector("main");
    for (const node of doc.querySelectorAll("*")) node.click = () => {
      const label = node.innerText.trim();
      events.push(label);
      if (node.getAttribute("role") === "checkbox") {
        node.setAttribute("aria-checked", node.getAttribute("aria-checked") === "true" ? "false" : "true");
        return;
      }
      if (label === "Configurações da campanha") return render("config");
      if (label === "Grupos de anúncios") return render("groups");
      if (label === "Anúncios") return render("creative");
      if (label === "Concluído" && options.nav === "tag") return render("tag");
      if (label === "Campanhas") {
        if (options.nav === "stuck") return;
        if (["menu","tag"].includes(options.nav) && ["initial","tag"].includes(screen)) return render("drawer");
        return render("list");
      }
      if (label === "Nova campanha") return render(options.resume ? "resume" : "goal", options.auth ? '<div role="dialog">Autorizar acesso</div>' : "");
      if (label === "Retomar rascunho") return render("settings");
      if (label === "Agora não") return render("list");
      if (label === "Avançar" || label === "Continuar") {
        if (screen === "settings") {
          if (options.goalSelection) assert.deepEqual(doc.querySelectorAll('[aria-checked="true"]').map(n => n.innerText), ["Compras"]);
          assert.equal(doc.querySelector("input").value, plan.name);
          assert.equal(Number(doc.querySelectorAll("input")[1].value.replace(",", ".")), 30);
        }
        if (screen === "group") {
          assert.deepEqual(doc.querySelectorAll('[aria-checked="true"]').map(n => n.innerText), ["YouTube"]);
          assert.ok(doc.querySelector("material-chip"));
        }
        return render({ goal: "type", type: "settings", settings: "group", group: "ad" }[screen]);
      }
      if (label === "Segmentar") {
        node.closest('[role="option"]').replaceWith("<material-chip>Reino Unido</material-chip>");
        return;
      }
      if (label === "+ Vídeos") return render("video");
      if (label === "+ Logotipos") return render("upload");
      if (label === "Selecionar") {
        assert.ok(doc.querySelector("input").value.includes(plan.videoId));
        node.closest('[role="option"]').setAttribute("aria-selected","true");
      }
      if (label === "Salvar") {
        if (screen === "video") video = true;
        return render("ad");
      }
      if (label === "Revisar campanha") {
        assert.deepEqual(doc.querySelectorAll("input").map(x => x.value), [marker + "video", plan.url, "Exemplo", ...texts]);
        if (options.autoSkip) {
          exists = active = true;
          return render("list");
        }
        return render("review");
      }
      if (/^Publicar campanha/.test(label)) {
        writes.push(label);
        exists = true;
        active = !label.endsWith("pausada");
        if (options.lost) throw Error("resposta perdida");
        if (options.lostAfter) { render("list"); throw Error("resposta perdida"); }
        return render("list");
      }
      if (label === plan.name) return render("detail");
      if (label === "Pausada") return render("list", '<div role="menu"><button role="menuitem">Ativar</button></div>');
      if (label === "Ativar") {
        writes.push(label);
        active = true;
        if (options.lostAfter) { render("list"); throw Error("resposta perdida"); }
        return render("list");
      }
      node.setAttribute("aria-pressed", "true");
    };
  };
  render(options.balance ? "list" : "initial", options.balance
    ? '<div role="dialog">Saldo insuficiente. ' + button("Adicionar fundos") + button("Agora não") + '</div>' : "");
  const call = (fn, ...args) => runInNewContext("(" + fn.toString() + ")(...args)", {
    args, document: doc, location: new URL(path, "https://ads.google.com"), URL, Event,
    HTMLInputElement: HTMLElement, HTMLTextAreaElement: HTMLElement,
  }, { timeout: 1000 });
  const ui = {
    eval: async (...args) => loading ? false : structuredClone(call(...args)),
    wait: async (...args) => {
      loading = false;
      if (options.changedDestination && screen === "ad" && doc.querySelector('input[aria-label="Descrição 5"]')?.value)
        doc.querySelector('input[aria-label="URL final"]').value = "https://outro.test/store";
      if (screen === "list" && exists && lateRow && args[1]?.op === "lookup") {
        lateRow = false;
        exists = false;
        render("list");
        const first = call(...args);
        exists = true;
        render("list");
        if (first) return structuredClone(first);
        events.push("aguardou a linha");
      }
      const value = call(...args);
      if (!value) throw Error("indisponível: " + screen + "/" + args[1]);
      return structuredClone(value);
    },
    check: async () => {
      events.push("check");
      if (options.accountChanged && writes.length) throw Object.assign(new Error(), { code:"ACCOUNT" });
      return true;
    },
    sleep: async () => {},
    uploadPng: async (fn, png) => {
      assert.equal(call(fn).getAttribute("type"), "file");
      assert.equal(png, logo);
      uploaded = true;
      render("upload");
      return file;
    },
  };
  const visuals = [];
  if (options.visual) ui.visualClick = async q => {
    visuals.push(q);
    if (options.visual === "no-match") return false;
    const found = doc.querySelectorAll("button,a,material-list-item").filter(n =>
      q.labels.includes(n.innerText.trim().replace(/^\+\s*/, "")) || q.labels.includes(n.querySelector("span")?.innerText.trim()));
    if (found.length !== 1) return false;
    found[0].click();
    if (options.visual === "lost" && q.labels.includes("Geração de demanda")) throw Error("resposta perdida");
    return true;
  };
  return { ui, events, writes, visuals };
}

test("navegação visual usa rótulos locais, reconhece o tipo com descrição e nunca delega ações finais", async () => {
  const s = fixture({visual:true,descriptive:true,goalSelection:true});
  assert.equal((await createCampaign(s.ui,plan)).status,"ENABLED");
  assert.deepEqual(s.writes,["Publicar campanha"]);
  for (const q of s.visuals) {
    assert.deepEqual(Object.keys(q).sort(),["kind","labels","scope"]);
    assert.equal(q.scope,"campaign");
    assert.ok(q.labels.every(l => /^(?:Campanhas|Vendas|Geração de demanda(?: \(Demand Gen\))?|Quero escolher|Selecionar canais manualmente|Anúncio (?:em|de) vídeo|Avançar|Continuar|Próxim[ao]|Vídeos|Adicionar vídeos?|Selecionar vídeos|Logotipos?|Adicionar logotipos?)$/.test(l)));
  }
  assert.ok(s.visuals.some(q => q.kind === "link" && q.labels.includes("Campanhas")));
  assert.ok(s.visuals.some(q => q.kind === "button" && q.labels.includes("Avançar")));
  assert.ok(s.visuals.some(q => q.kind === "choice" && q.labels.includes("Geração de demanda")));
  assert.equal(s.events.filter(e => e.startsWith("Geração de demanda")).length,1);
  assert.equal(s.events.filter(e => e === "Avançar").length,3);
});

test("ausência de correspondência visual conserva a navegação original e não repete seleção já feita", async () => {
  const s = fixture({visual:"no-match",selected:true});
  assert.equal((await createCampaign(s.ui,plan)).status,"ENABLED");
  assert.ok(s.visuals.length > 0);
  assert.ok(!s.visuals.some(q => q.labels.includes("Geração de demanda")));
  assert.ok(!s.events.includes("Geração de demanda"));
  assert.deepEqual(s.writes,["Publicar campanha"]);
});

test("incerteza no clique visual interrompe sem tentar novamente pelo DOM", async () => {
  const s = fixture({visual:"lost"});
  await assert.rejects(createCampaign(s.ui,plan));
  assert.equal(s.events.filter(e => e === "Geração de demanda").length,1);
  assert.deepEqual(s.writes,[]);
});

test("navegação visual mantém as verificações de lista, destino e autorização", async () => {
  const s = fixture({exists:true,visual:true,sections:true});
  assert.equal((await activateCampaign(s.ui,{...plan,campaignId:"321"})).status,"ENABLED");
  assert.ok(s.visuals.length && s.visuals.every(q => q.labels.join() === "Campanhas"));
  assert.deepEqual(s.writes,["Ativar"]);
  for (const options of [{nav:"external"},{nav:"ambiguous"},{filtered:true},{auth:true}]) {
    const t = fixture({...options,visual:true});
    await assert.rejects(createCampaign(t.ui,plan));
    assert.ok(t.visuals.every(q => !options.nav && q.labels.join() === "Campanhas"));
    assert.deepEqual(t.writes,[]);
  }
});

test("retomada com campanha que chegou depois da primeira leitura nunca inicia publicação", async () => {
  const s = fixture({exists:true, lateRow:true});
  assert.deepEqual(await createCampaign(s.ui,plan), {campaignId:"321", status:"PAUSED"});
  assert.ok(!s.events.includes("Nova campanha"));
  assert.deepEqual(s.writes,[]);
});

test("orçamento deve ser o valor diário, sem usar a coluna de custo ou valor auxiliar", async () => {
  for (const options of [
    { dailyCell:"R$ 90,00/dia · custo R$ 30,00" },
    { dailyCell:"R$ 30,00/dia · R$ 90,00/dia" },
    { badReview:["R$ 30,00","R$ 130,00 · custo hoje R$ 30,00"] },
  ]) {
    const s = fixture({exists:true,...options});
    await assert.rejects(activateCampaign(s.ui,{...plan,campaignId:"321"}));
    assert.deepEqual(s.writes,[]);
  }
  const s = fixture({exists:true,dailyCell:"30 BRL/dia · custo R$ 12,00"});
  assert.equal((await activateCampaign(s.ui,{...plan,campaignId:"321"})).status,"ENABLED");
});

test("Canal no singular deve identificar YouTube e rejeitar Gmail na revisão curta", async () => {
  const s = fixture({exists:true,badReview:["Canais: YouTube","Canal: YouTube"]});
  assert.equal((await activateCampaign(s.ui,{...plan,campaignId:"321"})).status,"ENABLED");
  const t = fixture({compact:true,goalSelection:true,badReview:["<h1>Revisar campanha","<p>Canal: Gmail</p><h1>Revisar campanha"]});
  await assert.rejects(createCampaign(t.ui,plan));
  assert.deepEqual(t.writes,[]);
});

test("Compra é obrigatória antes da publicação e da ativação", async () => {
  for (const exists of [false,true]) {
    for (const goal of ["Chamadas", "", "Metas de conversão: Compras, Chamadas"]) {
      const s = fixture({exists,badReview:["Compras", goal]});
      const run = exists ? activateCampaign(s.ui,{...plan,campaignId:"321"}) : createCampaign(s.ui,plan);
      await assert.rejects(run);
      assert.deepEqual(s.writes,[]);
    }
  }
  const s = fixture({compact:true});
  await assert.rejects(createCampaign(s.ui,plan));
  assert.deepEqual(s.writes,[]);
});

test("a ativação também requer uma reserva válida no instante do clique", async () => {
  const s = fixture({exists:true});
  s.ui.progress = async step => { if (step === "ACTIVATE") throw Error("reserva expirada"); };
  await assert.rejects(activateCampaign(s.ui,{...plan,campaignId:"321"}),{code:"ACTIVATE"});
  assert.deepEqual(s.writes,[]);
});

test("Demand Gen · cria uma única campanha e confirma ID e estado na tabela", async () => {
  for (const pause of [false, true]) {
    const s = fixture({ pause });
    const result = await createCampaign(s.ui, { ...plan, autoActivate: !pause });
    assert.deepEqual(result, { campaignId: "321", status: pause ? "PAUSED" : "ENABLED" });
    assert.deepEqual(s.writes, [pause ? "Publicar campanha pausada" : "Publicar campanha"]);
    assert.ok(s.events.includes("check"));
  }
});

test("Demand Gen · reaproveita a campanha comprovada e ativa apenas o ID autorizado", async () => {
  const s = fixture({ exists: true });
  assert.deepEqual(await createCampaign(s.ui, plan), { campaignId: "321", status: "PAUSED" });
  assert.deepEqual(s.writes, []);
  const t = fixture({ exists: true });
  assert.deepEqual(await activateCampaign(t.ui, { ...plan, campaignId: "321" }), { campaignId: "321", status: "ENABLED" });
  assert.deepEqual(t.writes, ["Ativar"]);
  const active = fixture({ exists: true, active: true });
  assert.deepEqual(await activateCampaign(active.ui, { ...plan, campaignId: "321" }), { campaignId: "321", status: "ENABLED" });
  assert.deepEqual(active.writes, []);
});

test("Demand Gen · interrompe na dúvida, sem publicar ou ativar outra campanha", async () => {
  for (const options of [
    { exists: true, duplicate: true }, { exists: true, other: true }, { filtered: true }, { auth: true },
    { usd: true }, { badReview: ["R$ 30,00", "R$ 31,00"] }, { manual: true },
  ]) {
    const s = fixture(options);
    await assert.rejects(createCampaign(s.ui, { ...plan, autoActivate: !options.manual }), e => !!e.code);
    assert.deepEqual(s.writes, []);
  }
  for (const options of [
    { id: "322" }, { id: undefined }, { badReview: [texts[7], "Trocado"] },
    { badReview: ["Reino Unido", "Estados Unidos"] }, { badReview: [file, "wrong.png"] },
    { badReview: [plan.videoId, "x" + plan.videoId] }, { badReview: [plan.url, "https://outro.test/store"] },
  ]) {
    const s = fixture({ exists: true, ...options });
    await assert.rejects(activateCampaign(s.ui, { ...plan, campaignId: "id" in options ? options.id : "321" }), e => !!e.code);
    assert.deepEqual(s.writes, []);
  }
});

test("Demand Gen · uma publicação incerta nunca é repetida", async () => {
  const s = fixture({ lost: true });
  await assert.rejects(createCampaign(s.ui, plan), { code: "PUBLISH" });
  assert.equal(s.writes.length, 1);
});

test("Demand Gen · espera as etapas e confere campos antes da revisão resumida", async () => {
  const s = fixture({ compact: true, delayed: true, balance: true, resume: true, goalSelection:true });
  const result = await createCampaign(s.ui, plan);
  assert.equal(result.campaignId, "321");
  assert.deepEqual(s.writes, ["Publicar campanha"]);
  assert.ok(s.events.includes("Retomar rascunho"));
  assert.ok(s.events.includes("Agora não"));
  assert.ok(!s.events.includes("Adicionar fundos"));
});

test("Demand Gen · não aproveita rascunho alheio nem aceita alvo ou anúncio divergente", async () => {
  for (const options of [
    { resume: true, unrelated: true }, { extraLocation: true }, { extraChannel: true }, { wrongLogo: true },
    { invalidSummary: true }, { changedDestination: true }, { duplicateButton: true },
  ]) {
    const s = fixture(options);
    await assert.rejects(createCampaign(s.ui, plan), e => !!e.code, JSON.stringify(options));
    assert.deepEqual(s.writes, []);
  }
});

test("Demand Gen · relê campanha, grupo e anúncio em telas separadas antes da ativação", async () => {
  for (const divergent of [false, true]) {
    const s = fixture({ exists:true, sections:true, divergent });
    const pending = activateCampaign(s.ui,{ ...plan, campaignId:"321" });
    if (divergent) {
      await assert.rejects(pending, {code:"REVIEW"});
      assert.deepEqual(s.writes,[]);
    } else {
      assert.deepEqual(await pending, {campaignId:"321",status:"ENABLED"});
      assert.deepEqual(s.writes,["Ativar"]);
    }
  }
});

test("Demand Gen · mantém o bloqueio com validação interrompida ou material incompleto", async () => {
  for (const change of [
    {videoId:"abc"}, {dailyBudget:31}, {logo:"não é imagem"}, {currency:"USD"},
    {url:"https://exemplo.test"}, {creative:{ ...plan.creative, headlines:[] }},
  ]) {
    const s = fixture();
    await assert.rejects(createCampaign(s.ui, { ...plan, ...change }), e => !!e.code);
    assert.deepEqual(s.events,[]);
  }
  const s = fixture();
  s.ui.check = async () => { throw Object.assign(new Error(), { code:"ACCOUNT" }); };
  await assert.rejects(createCampaign(s.ui,plan), {code:"ACCOUNT"});
  assert.deepEqual(s.writes, []);
});

test("Demand Gen · identifica tabelas do Google e impede orçamento incorreto, paginação ou ID ambíguo", async () => {
  const empty = fixture({ emptyRange: true });
  assert.equal((await createCampaign(empty.ui,plan)).campaignId, "321");
  const saved = fixture({ exists:true, particle:true });
  assert.deepEqual(await createCampaign(saved.ui,plan), { campaignId:"321", status:"PAUSED" });
  for (const options of [
    { exists:true, wrongBudget:true }, { exists:true, multiID:true },
    { paginated:true }, { hiddenRecords:true }, { exists:true, paginated:true },
  ]) {
    const s = fixture(options);
    await assert.rejects(createCampaign(s.ui, plan), e => !!e.code, JSON.stringify(options));
    assert.deepEqual(s.writes, []);
  }
});

test("Navegação · volta de Metas pelo texto da barra lateral e pelo item do menu, sem repetir cliques", async () => {
  for (const mode of ["plain","menu","tag"]) {
    const s = fixture({ nav: mode, exists:true });
    const value = await createCampaign(s.ui,plan);
    assert.equal(value.campaignId,"321");
    assert.equal(s.events.filter(e => e === "Campanhas").length,mode === "plain" ? 2 : 3);
    assert.equal(s.events.includes("Concluído"),mode === "tag");
    assert.deepEqual(s.writes,[]);
  }
  for (const mode of ["ambiguous","external","stuck"]) {
    const s = fixture({ nav: mode });
    await assert.rejects(createCampaign(s.ui,plan),{code:"CAMPAIGN"});
    assert.deepEqual(s.writes,[]);
    assert.equal(s.events.filter(e=>e==="Campanhas").length,mode === "stuck" ? 1 : 0);
  }
});

test("Reserva · bloqueia a publicação se vencer antes da revisão ou do clique final", async () => {
  for (const expired of ["REVIEW","PUBLISH"]) {
    const s = fixture();
    const steps = [];
    s.ui.progress = async value => {
      steps.push(value);
      if (value === expired) throw Error("reserva indisponível");
    };
    await assert.rejects(createCampaign(s.ui,plan),{code:expired});
    assert.deepEqual(steps,expired === "REVIEW" ? ["REVIEW"] : ["REVIEW","PUBLISH"]);
    assert.deepEqual(s.writes,[]);
  }
});

test("Retomada · confirma publicação e ativação mesmo quando o clique perde a resposta", async () => {
  for (const activate of [false, true]) {
    const s = fixture({ exists: activate, lostAfter: true });
    const result = activate ? await activateCampaign(s.ui, { ...plan, campaignId:"321" }) : await createCampaign(s.ui,plan);
    assert.deepEqual(result,{campaignId:"321",status:"ENABLED"});
    assert.deepEqual(s.writes,[activate ? "Ativar" : "Publicar campanha"]);
    assert.ok(s.events.lastIndexOf(plan.name) > s.events.indexOf(s.writes[0]));
  }
  for (const patch of [{ changedAfter: true }, { wrongAfter: true }, { accountChanged: true }]) {
    const s = fixture({ ...patch, lostAfter:true });
    await assert.rejects(createCampaign(s.ui,plan), { code:patch.accountChanged ? "ACCOUNT" : "PUBLISH" });
    assert.deepEqual(s.writes,["Publicar campanha"]);
    if (patch.accountChanged) assert.ok(!s.events.includes(plan.name));
  }
});

test("Retomada · aguarda o registro na tabela sem publicar de novo", async () => {
  for (const autoSkip of [true,false]) {
    const s = fixture({ autoSkip, lateRow:true });
    assert.deepEqual(await createCampaign(s.ui,plan),{campaignId:"321",status:"ENABLED"});
    assert.deepEqual(s.writes,autoSkip ? [] : ["Publicar campanha"]);
    assert.ok(s.events.includes("aguardou a linha"));
  }
});
