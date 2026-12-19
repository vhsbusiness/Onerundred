// Integration tests against an EMPTY, disposable SQLite database; never uses a user database.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createRequire } = require("node:module");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "onerundred-agents-test-"));
const dbFile = path.join(dir, "test.db");
process.env.TZ = "America/Sao_Paulo";
process.env.DATABASE_URL = "file:" + dbFile;
process.env.DISABLE_NOTIFICATION_SCHEDULER = "1";
const sql = execFileSync(
  process.execPath,
  [
    path.join(root, "node_modules/prisma/build/index.js"),
    "migrate",
    "diff",
    "--from-empty",
    "--to-schema",
    "prisma/schema.sqlite.prisma",
    "--script",
  ],
  { cwd: root, env: process.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
);
const sqlite = new (require("better-sqlite3"))(dbFile);
sqlite.exec(sql);
sqlite.close();

// Load the actual TS backend (including Prisma) without a web server or a new test dependency.
const modules = new Map();
function load(file) {
  if (!path.extname(file)) file += ".ts";
  if (modules.has(file)) return modules.get(file).exports;
  const module = { exports: {} };
  modules.set(file, module);
  const req = createRequire(file);
  const source = fs.readFileSync(file, "utf8").replaceAll("import.meta.url", JSON.stringify(pathToFileURL(file).href));
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function("exports", "require", "module", "__filename", "__dirname", code)(
    module.exports,
    (p) => {
      if (p === "server-only") return {};
      if (p.startsWith("@/")) return load(path.join(root, "src", p.slice(2)));
      if (p.startsWith(".")) return load(path.resolve(path.dirname(file), p));
      return req(p);
    },
    module,
    file,
    path.dirname(file),
  );
  return module.exports;
}
const { prisma } = load(path.join(root, "src/lib/db.ts"));
const repo = load(path.join(root, "src/lib/repo.ts"));
const lib = (name) => load(path.join(root, "src/lib", name + ".ts"));
const { agentDetail, editJob, branchToAgent } = lib("agent-jobs");
const { processAgentQueue } = lib("agent-worker");
const { agentOverview } = lib("agent-overview");
const { offerPageUrl } = lib("agent-types");
const { refreshOffers } = lib("agent-generation");
const { personalKeyRequest } = lib("board-scope");
const { inviteToBoard } = lib("sharing");
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const originalFetch = global.fetch;
const orders = [];
let ambiguous = false;
let phase = "RASCUNHO";
let imageStates = [];
let generations = 0;
let generationFailure = false;
const sheet = {
  peca: "polo", pecaPlural: "polos", material: "cotton", brinde: "watch", cores: [{ nomeIngles: "Blue" }],
};
process.env.EASEFY_URL = "https://preview.invalid";
process.env.EASEFY_API_KEY = "efy_" + "a".repeat(43);
// Intercept every call in this disposable Node process, including failures.
global.fetch = async (url, options) => {
  const path = new URL(url);
  if (path.pathname === "/api/v1/ofertas" && path.searchParams.has("slug")) {
    assert.equal(options.method, "GET");
    return Response.json({ itens: [{ id: "demo", slug: "oferta-1" }], proximoOffset: null });
  }
  if (path.pathname === "/api/v1/ofertas/demo" || path.pathname === "/api/v1/ofertas/original") {
    assert.equal(options.method, "GET");
    const origin = path.pathname.endsWith("original");
    return Response.json({
      id: origin ? "original" : "demo", slug: origin ? "original" : "oferta-1", idioma: "de", status: phase,
      imagens: imageStates.map(status => ({ status })), ficha: origin ? { ...sheet, material: "cashmere" } : sheet,
    });
  }
  if (path.pathname === "/api/v1/ofertas/demo/gerar") {
    assert.equal(options.method, "POST");
    generations++;
    if (generationFailure) throw new Error("sem resposta");
    assert.equal(JSON.parse(options.body).material, "100% cotton");
    return Response.json({ id: "demo", slug: "oferta-1", status: "gerando" });
  }
  assert.equal(url, "https://preview.invalid/api/v1/ofertas");
  orders.push(options.body.get("titulo"));
  if (ambiguous) throw Error("timeout");
  return Response.json({ id: "demo", slug: "oferta-1", status: "confirmar" });
};
after(async () => {
  global.fetch = originalFetch;
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
});

let number = 0;
async function user(role = "admin") {
  const id = "agent-test-" + ++number;
  await prisma.user.create({
    data: { id, name: id, email: id + "@example.invalid", username: id, passwordHash: "none", role },
  });
  return id;
}
async function setup() {
  const id = await user();
  const boards = await repo.listBoards(id);
  const board = await repo.getBoard(boards.find((b) => b.type === "agents").id, id);
  const target = await repo.getBoard(boards.find((b) => b.type === "tasks").id, id);
  const task = async (title = "Jaqueta", list = 0) => {
    const c = await repo.createCard(id, { title, listId: board.lists[list].id });
    await repo.addCardImage(id, c.id, png);
    const { imageIds } = await repo.addCardImage(id, c.id, png);
    const run = {
      action: "run",
      title,
      country: "de",
      material: "100% cotton",
      gender: "feminino",
      version: "3",
      giftId: imageIds[1],
      imageIds,
    };
    return { cardId: c.id, run, act: (body) => editJob(id, c.id, body), detail: () => agentDetail(id, c.id) };
  };
  return { id, board, target, task };
}

test("quadro único, privado e de estrutura fixa, inclusive após rebaixamento", async () => {
  const { id, board, task } = await setup();
  const basic = await user("user");
  assert.equal((await repo.listBoards(id)).filter((b) => b.type === "agents").length, 1);
  assert.deepEqual(
    board.lists.map((l) => l.name),
    ["Tarefas principais", "Tarefas secundárias", "Tarefas feitas"],
  );
  assert.ok(!(await repo.listBoards(basic)).some((b) => b.type === "agents"));
  await assert.rejects(agentOverview(basic), { status: 403 });
  await assert.rejects(repo.getBoard(board.id, basic), { status: 404 });
  await assert.rejects(inviteToBoard(id, board.id, basic), { status: 403 });
  await assert.rejects(repo.createCard(id, { listId: board.lists[2].id, title: "forjada" }), { status: 409 });
  await assert.rejects(repo.updateBoard(board.id, id, { name: "outro" }), { status: 409 });
  await assert.rejects(repo.deleteList(board.lists[0].id, id), { status: 409 });
  await assert.rejects(
    personalKeyRequest.run(true, () => repo.getBoard(board.id, id)),
    { status: 404 },
  );
  const job = await task();
  await assert.rejects(repo.completeCard(id, job.cardId), { status: 409 });
  await assert.rejects(job.act({ ...job.run, imageIds: [] }), { status: 409 });
  await job.act(job.run);
  await prisma.user.update({ where: { id }, data: { role: "user" } });
  await assert.rejects(repo.getBoard(board.id, id), { status: 404 });
  await processAgentQueue();
  assert.equal(orders.length, 0);
});

test("etapas em sequência, retomada, idempotência e link confirmado", async () => {
  const { id, board, target, task } = await setup();
  const { cardId, act, run, detail } = await task();
  for (const title of ["Conferir fotos", "Aprovar texto"])
    await act({ action: "step", title, listId: target.lists[0].id });
  await act(run);
  await assert.rejects(act(run), { status: 409 });
  await processAgentQueue();
  const first = await detail();
  assert.equal(first.status, "waiting");
  assert.ok(first.steps[0].cardId);
  assert.equal(first.steps[1].cardId, null);
  await assert.rejects(repo.deleteCard(cardId, id), { status: 409 });
  await assert.rejects(repo.archiveCard(id, cardId), { status: 409 });
  await assert.rejects(repo.removeCardImage(id, cardId, run.giftId), { status: 409 });
  await processAgentQueue();
  assert.equal((await detail()).steps[0].cardId, first.steps[0].cardId);
  await repo.completeCard(id, first.steps[0].cardId);
  await processAgentQueue();
  const second = await detail();
  assert.ok(second.steps[0].done && second.steps[1].cardId);
  assert.equal(orders.length, 0);
  await repo.moveCard(id, second.steps[1].cardId, target.lists.find((l) => l.kind === "done").id, 0);
  await Promise.all([processAgentQueue(), processAgentQueue()]);
  const draft = await detail();
  assert.equal(draft.status, "review");
  assert.equal((await repo.getCard(cardId, id)).listId, board.lists[0].id);
  assert.equal((await repo.getCard(cardId, id)).completedAt, null);
  await assert.rejects(act({ action: "generate", material: "100% cotton" }), { status: 400 });
  await assert.rejects(act({ action: "generate", material: " ", confirmed: true }), { status: 400 });
  const confirm = { action: "generate", material: "100% cotton", confirmed: true };
  await assert.rejects(editJob(await user(), cardId, confirm), { status: 404 });
  assert.equal(generations, 0);
  const both = await Promise.allSettled([act(confirm), act(confirm)]);
  assert.equal(both.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(generations, 1);
  assert.equal((await detail()).status, "generating");
  await assert.rejects(act(confirm), { status: 409 });
  const sync = () => act({ action: "sync" });
  assert.equal((await sync()).status, "generating");
  phase = "GERANDO";
  imageStates = ["gerada", "pendente"];
  assert.equal((await sync()).status, "generating");
  phase = "APROVANDO";
  imageStates = ["gerada", "erro"];
  assert.equal((await sync()).status, "attention");
  assert.equal((await repo.getCard(cardId, id)).completedAt, null);
  imageStates = [];
  assert.equal((await sync()).status, "attention");
  imageStates = ["gerada", "gerada"];
  const result = await sync();
  phase = "RASCUNHO";
  imageStates = [];
  assert.equal(result.status, "done");
  assert.equal(result.url, "https://preview.invalid/ofertas/oferta-1/confirmar");
  assert.equal((await repo.getCard(cardId, id)).listId, board.lists[2].id);
  const reopened = await repo.getBoard(board.id, id);
  const completed = reopened.lists.find((l) => l.kind === "done").cards.find((c) => c.id === cardId);
  assert.equal(offerPageUrl(completed.agent), "https://preview.invalid/ofertas/oferta-1");
  assert.equal(offerPageUrl(completed.agent), offerPageUrl(result));
  assert.equal(orders.length, 1);
  await assert.rejects(act(run));
});

test("link da oferta só aparece após conclusão e não encaminha credenciais nem parâmetros", () => {
  const url = "https://preview.invalid/ofertas/polo-azul/confirmar/";
  assert.equal(offerPageUrl({ status: "done", url }), "https://preview.invalid/ofertas/polo-azul");
  assert.equal(offerPageUrl({ status: "uncertain", url }), null);
  for (const value of [null, "javascript:alert(1)", "http://preview.invalid/ofertas/x/confirmar",
    "https://nome@preview.invalid/ofertas/x/confirmar", "https://preview.invalid/login", url + "?q=abc"]) {
    assert.equal(offerPageUrl({ status: "done", url: value }), null);
  }
});

test("ramo vira demanda secundária com descendentes, sem apagar o original", async () => {
  const { id, board } = await setup();
  const map = await repo.createBoard(id, "Catálogo", "mindmap");
  const root = (await repo.getBoard(map.id, id)).mindNodes[0];
  const branch = await prisma.mindNode.create({
    data: { boardId: map.id, parentId: root.id, title: "Oferta de Polo" },
  });
  await prisma.mindNode.create({
    data: { boardId: map.id, parentId: branch.id, title: "País: França", imageData: png },
  });
  const request = { boardId: map.id, nodeId: branch.id, priority: 2 };
  await assert.rejects(branchToAgent(await user(), request), { status: 404 });
  const c = await branchToAgent(id, request);
  const result = await repo.getCard(c.cardId, id);
  assert.equal(result.listId, board.lists[1].id);
  assert.equal(result.imageIds.length, 1);
  assert.match(result.description, /França/);
  assert.equal((await agentDetail(id, c.cardId)).offer.country, "fr");
  assert.equal((await repo.getBoard(map.id, id)).mindNodes.length, 3);
});

test("cancelar, perder uma etapa ou ficar sem configuração nunca dispara oferta", async () => {
  const { id, target, task } = await setup();
  const t = await task();
  const before = orders.length;
  await t.act({ action: "step", title: "Validar", listId: target.lists[0].id });
  await t.act(t.run);
  await processAgentQueue();
  const step = (await t.detail()).steps[0];
  await t.act({ action: "cancel" });
  await repo.deleteCard(step.cardId, id);
  await t.act(t.run);
  await processAgentQueue();
  assert.equal((await t.detail()).status, "error");
  const other = await task();
  const key = process.env.EASEFY_API_KEY;
  delete process.env.EASEFY_API_KEY;
  await assert.rejects(other.act(other.run), { status: 400 });
  process.env.EASEFY_API_KEY = key;
  assert.equal(orders.length, before);
});

test("ordem de fila e falha ambígua exigem conciliação manual", async () => {
  const { task } = await setup();
  const second = await task("Fila B", 1);
  const first = await task("Fila A");
  await second.act(second.run);
  await first.act(first.run);
  ambiguous = true;
  const before = orders.length;
  await processAgentQueue();
  await processAgentQueue();
  assert.deepEqual(orders.slice(before), ["Fila A", "Fila B"]);
  assert.equal((await first.detail()).status, "uncertain");
  await assert.rejects(first.act(first.run), { status: 409 });
  await assert.rejects(first.act({ action: "resolve", url: "https://outro.invalid/ofertas/test/confirmar" }));
  assert.equal(
    (await first.act({ action: "resolve", url: "https://preview.invalid/ofertas/test/confirmar" })).status,
    "review",
  );
  assert.equal((await second.act({ action: "reset", confirmed: true })).status, "draft");
  ambiguous = false;
});

const { findOffers, reuseOffer } = lib("agent-reuse");
const emptyCard = (id, board) => repo.createCard(id, { listId: board.lists[0].id, title: "Nova oferta" });

test("reutilização local busca só modelos do administrador, copia fotos e remapeia o brinde sem enviar", async () => {
  const { id, board, task, target } = await setup();
  const dest = await emptyCard(id, board);
  const local = await task("Campanha das jaquetas");
  await local.act({ action: "step", title: "Etapa privada da origem", listId: target.lists[0].id });
  await local.act({ ...local.run, title: "Casaco Térmico", action: "check" });
  const other = await setup();
  const privateSource = await other.task("Casaco Térmico");
  await privateSource.act({ ...privateSource.run, action: "check" });
  const base = { cardId: dest.id, source: "local" };
  for (const q of ["termico", "JAQUETAS", ""]) {
    const { items, nextOffset } = await findOffers(id, { ...base, q });
    assert.equal(items.length, 1);
    assert.equal(items[0].id, local.cardId);
    assert.equal(items[0].title, "Casaco Térmico");
    assert.equal(nextOffset, null);
    assert.ok(!JSON.stringify(items).includes("base64"));
  }
  assert.equal((await findOffers(id, { ...base, cardId: local.cardId })).items.length, 0);
  await assert.rejects(findOffers(other.id, base), { status: 404 });
  const request = { ...base, id: local.cardId, includePhotos: true, country: "uk", imageIds: [] };
  await assert.rejects(reuseOffer(id, { ...request, id: privateSource.cardId }), { status: 404 });
  await assert.rejects(reuseOffer(id, { ...request, id: dest.id }), { status: 400 });
  const before = orders.length;
  const { detail, omitted } = await reuseOffer(id, request);
  assert.equal(detail.status, "draft");
  assert.equal(detail.steps.length, 0);
  assert.equal(detail.offer.country, "uk");
  assert.equal(detail.offer.gender, "feminino");
  assert.equal(detail.offer.material, "100% cotton");
  assert.equal(omitted, 0);
  const { imageIds } = await repo.getCard(dest.id, id);
  assert.equal(imageIds.length, 2);
  assert.equal(detail.offer.giftId, imageIds[1]);
  assert.ok(imageIds.every((v) => !local.run.imageIds.includes(v)));
  const source = { id: local.cardId, source: "local", title: "Casaco Térmico" };
  assert.deepEqual(detail.offer.reusedFrom, source);
  const edited = await editJob(id, dest.id, {
    action: "check",
    ...detail.offer,
    reusedFrom: { source: "easefy", id: "forged" },
  });
  assert.deepEqual(edited.offer.reusedFrom, source);
  await assert.rejects(reuseOffer(id, request), { status: 409 });
  await assert.rejects(reuseOffer(id, { ...request, imageIds }), { status: 409 });
  const keep = await reuseOffer(id, { ...request, includePhotos: false, imageIds, country: "" });
  assert.equal(keep.detail.offer.giftId, imageIds[1]);
  assert.equal(keep.detail.offer.country, "de");
  assert.deepEqual((await repo.getCard(dest.id, id)).imageIds, imageIds);
  assert.equal(orders.length, before);
});

test("lista de modelos inclui concluídas, ignora anexos ausentes e permite paginação sem repetição", async () => {
  const { id, board, task } = await setup();
  const dest = await emptyCard(id, board);
  const done = await task("Polo finalizada");
  await done.act(done.run);
  await processAgentQueue();
  phase = "MONTADO";
  imageStates = ["gerada"];
  await done.act({ action: "sync" });
  phase = "RASCUNHO";
  imageStates = [];
  assert.equal((await done.detail()).status, "done");
  const base = { cardId: dest.id, source: "local" };
  const incomplete = await task("Polo alterada");
  await incomplete.act({ ...incomplete.run, action: "check" });
  await repo.removeCardImage(id, incomplete.cardId, incomplete.run.giftId);
  for (let i = 0; i < 10; i++) {
    const row = await task("Polo " + i);
    await row.act({ ...row.run, action: "check" });
  }
  const a = await findOffers(id, base);
  const b = await findOffers(id, { ...base, offset: String(a.nextOffset) });
  assert.equal(a.items.length, 10);
  assert.equal(b.nextOffset, null);
  const ids = new Set([...a.items, ...b.items].map((item) => item.id));
  assert.equal(ids.size, 11);
  assert.ok(ids.has(done.cardId));
  assert.ok(!ids.has(incomplete.cardId));
});

const remoteOffer = {
  id: "ef-123",
  titulo: "Polo esportiva",
  material: "cotton piqué",
  genero: "masculino",
  pais: "au",
  versao: "2",
  fotos: Array(12).fill(png),
  fotoBrinde: png,
};
test("consulta autorizada no Easefy só por GET, limita fotos e preserva o brinde", async (t) => {
  const { id, board } = await setup();
  const dest = await emptyCard(id, board);
  const base = { source: "easefy", cardId: dest.id };
  const calls = [];
  t.mock.method(global, "fetch", async (input, options) => {
    const url = new URL(input);
    calls.push({ url, options });
    return Response.json(
      url.pathname.endsWith("/reutilizar")
        ? remoteOffer
        : {
            itens: [
              {
                id: remoteOffer.id,
                titulo: remoteOffer.titulo,
                idioma: "en-AU",
                versao: "2",
                criadoEm: "2026-12-01T00:00:00Z",
              },
            ],
            proximoOffset: 10,
          },
    );
  });
  const q = "polo&offset=123";
  const page = await findOffers(id, { ...base, q });
  assert.equal(page.items[0].country, "au");
  assert.equal(page.nextOffset, 10);
  assert.equal(calls[0].url.searchParams.get("q"), q);
  assert.equal(calls[0].url.searchParams.get("recentes"), "1");
  const result = await reuseOffer(id, { ...base, id: remoteOffer.id, includePhotos: true, imageIds: [], country: "" });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url.pathname, "/api/v1/ofertas/ef-123/reutilizar");
  for (const { url, options } of calls) {
    assert.equal(url.origin, process.env.EASEFY_URL);
    assert.equal(options.method, "GET");
    assert.equal(options.headers.Authorization, "Bearer " + process.env.EASEFY_API_KEY);
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
  }
  assert.equal(result.omitted, 3);
  const card = await repo.getCard(dest.id, id);
  assert.equal(card.imageIds.length, 10);
  assert.equal(result.detail.offer.giftId, card.imageIds[9]);
  assert.equal(result.detail.offer.reusedFrom.source, "easefy");
  assert.equal(result.detail.offer.material, "cotton piqué");
  assert.equal(result.detail.status, "draft");
  await assert.rejects(repo.addCardImage(id, dest.id, png), { status: 400 });
});

test("rejeita origem inválida, erro remoto, anexos malformados ou mudança concorrente sem escrita parcial", async (t) => {
  const { id, board } = await setup();
  const dest = await emptyCard(id, board);
  const request = { cardId: dest.id, source: "easefy", id: remoteOffer.id, includePhotos: true, imageIds: [] };
  let scenario = 0;
  const mock = t.mock.method(global, "fetch", async () => {
    switch (scenario) {
      case 0:
        return Response.json({ erro: process.env.EASEFY_API_KEY }, { status: 403 });
      case 1:
        return Response.json({ ...remoteOffer, fotoBrinde: "https://externo.invalid" });
      case 2:
        return Response.json({ ...remoteOffer, id: "outra" });
      case 3:
        return Response.json({ ...remoteOffer, fotos: Array(21).fill(png) });
      case 4:
        return Response.json({ ...remoteOffer, fotoBrinde: "X".repeat(600 * 1024 + 1) });
      case 5:
        await repo.addCardImage(id, dest.id, png);
        return Response.json(remoteOffer);
    }
  });
  await assert.rejects(reuseOffer(id, { ...request, id: "../other" }), { status: 400 });
  await assert.rejects(reuseOffer(await user(), request), { status: 404 });
  assert.equal(mock.mock.callCount(), 0);
  for (scenario = 0; scenario < 5; scenario++) {
    await assert.rejects(
      reuseOffer(id, request),
      (e) => [403, 422, 502].includes(e.status) && !e.message.includes(process.env.EASEFY_API_KEY),
    );
    assert.equal((await repo.getCard(dest.id, id)).imageIds.length, 0);
    assert.equal((await agentDetail(id, dest.id)).offer.reusedFrom, undefined);
  }
  await assert.rejects(reuseOffer(id, request), { status: 409 });
  assert.equal((await repo.getCard(dest.id, id)).imageIds.length, 1);
});

test("cores seguem o produto, preservam a ordem revisada e nunca incluem o brinde", async (t) => {
  const { id, task } = await setup();
  const item = await task("Polo");
  const { imageIds } = await repo.addCardImage(id, item.cardId, png);
  const [first, second] = imageIds.filter((image) => image !== item.run.giftId);
  const colors = { order: [second, first], avatar: first, detail: second };
  const data = { ...item.run, imageIds, colors };
  for (const invalid of [
    { ...colors, order: [second, second] }, { ...colors, avatar: item.run.giftId },
    { ...colors, order: [first, item.run.giftId] }, { ...colors, detail: "outra" },
  ]) await assert.rejects(item.act({ ...data, colors: invalid }), { status: 409 });
  const saved = await item.act({ ...data, action: "check" });
  assert.deepEqual(saved.offer.colors, colors);
  assert.deepEqual((await item.detail()).offer.colors, colors);
  const mock = t.mock.method(global, "fetch", async () => Response.json({ id: "polo", slug: "polo", status: "confirmar" }));
  await item.act(data);
  await processAgentQueue();
  assert.equal((await item.detail()).status, "review");
  assert.equal(mock.mock.callCount(), 1);
  const body = mock.mock.calls[0].arguments[1].body;
  assert.equal(body.getAll("fotos").length, 2);
  assert.equal(body.getAll("fotoBrinde").length, 1);
  assert.equal(body.get("material"), "100% cotton");
  assert.deepEqual(JSON.parse(body.get("ordemCoresPrincipal")), [1, 0]);
  assert.deepEqual(JSON.parse(body.get("preferenciasImagens")), { copyAvatarCor: 0, copyDetalheCor: 1 });
});

test("rascunho marcado como feito retorna à lista original com material da origem, sem outro envio", async () => {
  const { id, board, task } = await setup();
  const offer = await task("Polo antiga", 1);
  const url = "https://preview.invalid/ofertas/oferta-1/confirmar";
  const before = [orders.length, generations];
  await prisma.card.update({
    where: { id: offer.cardId },
    data: {
      completedAt: new Date(), listId: board.lists[2].id,
      agent: { update: {
        status: "done", url, message: "Rascunho pronto para revisão no Easefy.",
        options: JSON.stringify({ ...offer.run, material: undefined, reusedFrom: { source: "easefy", id: "original" } }),
      } },
    },
  });
  await refreshOffers();
  const recovered = await offer.detail();
  assert.equal(recovered.status, "review");
  assert.equal(recovered.url, url);
  assert.equal(recovered.offer.material, "cashmere");
  assert.equal((await repo.getCard(offer.cardId, id)).listId, board.lists[1].id);
  assert.equal((await repo.getCard(offer.cardId, id)).completedAt, null);
  await offer.act({ action: "material", material: " pure silk " });
  await offer.act({ action: "sync" });
  assert.equal((await offer.detail()).offer.material, "pure silk");
  await assert.rejects(offer.act(offer.run), { status: 409 });
  assert.deepEqual([orders.length, generations], before);
});

test("sem material não há preparo e uma confirmação ambígua não repete a cobrança", async () => {
  const { task } = await setup();
  const offer = await task();
  for (const material of ["", " ", "cotton\nsilk", "a".repeat(1001)])
    await assert.rejects(offer.act({ ...offer.run, material }), { status: 400 });
  await offer.act(offer.run);
  await processAgentQueue();
  const before = generations;
  const confirm = { action: "generate", material: "100% cotton", confirmed: true };
  generationFailure = true;
  try {
    assert.equal((await offer.act(confirm)).status, "generating");
    await processAgentQueue();
    await offer.act({ action: "sync" });
    await assert.rejects(offer.act(confirm), { status: 409 });
    assert.equal(generations, before + 1);
  } finally {
    generationFailure = false;
  }
});

// Google Ads. Exercita a fila, o mapa, as transações e as permissões reais em SQLite.
// Só as dependências de rede retornam resultados simulados.
const { adsConfig, createAds, getAds, advanceAds, refreshAds, startProfileVideo, profileLogo } = lib("ads-jobs");
const { addDomains, setDomainEnabled } = lib("ads-domains");
const { makePlan, video } = lib("ads-plan");
const { nextStep, adsSteps } = lib("ads-types");
const adsInput = {
  customerId: "123-456-7890", product: "Polo", country: "br", business: "Exemplo",
  domain: "oferta.exemplo.test", channelId: "UC" + "a".repeat(22), modelId: "modelo",
};
const adVideo = { videoId: "Abcd_1234-x", channelId: adsInput.channelId };
const adPage = { id: "a".repeat(64), editor: "https://easefy.test/editor", prompt: "Roteiro",
  zone: "exemplo.test", host: "oferta", target: "sites.exemplo.test" };
const published = { ...adPage, link: "https://" + adsInput.domain + "/" };
const campaign = { id: "1234", url: "https://ads.google.com/aw/campaigns?campaignId=1234" };
const upload = { bytes: Buffer.from("video-simulado"), mimeType: "video/mp4" };
const cname = { domain: adsInput.domain, target: adPage.target, confirmed: true };

function mockAdsNetwork(t) {
  const google = lib("ads-google"), page = lib("ads-page"), assets = lib("ads-assets");
  return {
    account: t.mock.method(google, "checkGoogleAccount", async () => ({ name: "Loja", currency: "BRL" })),
    models: t.mock.method(page, "pageModels", async () => [{ id: adsInput.modelId, name: "Exemplo", title:"Style guide", section:"Guide", intro:"English introduction.", uses:0 }]),
    page: t.mock.method(page, "easePage", async (_order, action) => ({ page: action === "create" ? adPage : published, logo: png })),
    dns: t.mock.method(assets, "ensureCname", async () => ({})),
    preflight: t.mock.method(assets,"preflightCname",async()=>{}),
    upload: t.mock.method(assets, "uploadVideo", async () => adVideo),
    video: t.mock.method(assets, "checkYouTube", async () => ({ ...adVideo, duration: 10 })),
    goals: t.mock.method(google, "ensureGoogleGoals", async () => ({ purchase: "compra", pageView: "visualizacao" })),
    campaign: t.mock.method(google, "createPausedCampaign", async () => campaign),
  };
}

async function adsBranch(owner) {
  const map = await repo.createBoard(owner, "Marketing", "mindmap");
  const root = (await repo.getBoard(map.id, owner)).mindNodes[0];
  return prisma.mindNode.create({ data: { boardId: map.id, parentId: root.id, title: "Google Ads" } });
}

let zoneIndex=0;
async function adsTask(owner, options = {}) {
  const zone="lojateste"+(++zoneIndex)+".com.br";
  await addDomains(owner,zone);
  const {domain,...brief}=adsInput;
  const initial = await createAds(owner, { ...brief,...options });
  const o=initial.order;
  adsInput.domain=cname.domain=o.domain;
  published.link="https://"+o.domain+"/store";
  published.zone=adPage.zone=o.domainZone;
  published.host=adPage.host=o.domain.split(".")[0];
  assert.match(o.domain,/^(?:store|shop|app|buy|learn|now|news)\.lojateste\d+\.com\.br$/);
  const id = initial.order.id;
  const read = () => getAds(owner, id);
  const send = async (action, args = {}, file) => advanceAds(owner, id, { action, version: (await read()).version, ...args }, file);
  const poll = async () => {
    await prisma.agentJob.update({ where: { cardId: id }, data: { updatedAt: new Date(Date.now() - 31_000) } });
    await refreshAds();
    return read();
  };
  return { initial, id, read, send, poll, card: () => repo.getCard(id, owner) };
}

test("Ads · valida o plano, protege os cartões por administrador e isola o operador de ofertas", async (t) => {
  const api = mockAdsNetwork(t);
  const { id, task, board } = await setup();
  const other = await user(), basic = await user("user");
  for (const invalid of [
    { domain: "https://outro.test" }, { product: "1234 1234 1234 1234" }, { channelId: "outro" },
    { country: "123" }, { customerId: "1234" }, { business: "<b>Marca</b>" },
  ]) assert.throws(() => makePlan({ ...adsInput, ...invalid }), { status: 400 });
  assert.equal(video("https://youtu.be/" + adVideo.videoId), adVideo.videoId);
  assert.throws(() => video("https://outro.test/watch?v=" + adVideo.videoId), { status: 400 });
  await assert.rejects(createAds(basic, adsInput), { status: 403 });
  const ad = await adsTask(id, { priority: 2 });
  assert.equal(ad.initial.status, "ads");
  assert.deepEqual(ad.initial.order.complete, ["brief"]);
  assert.equal(ad.initial.order.customerId, "1234567890");
  assert.equal(ad.initial.order.country, "BR");
  assert.match(ad.initial.order.title, /Conheça Polo/);
  assert.equal((await ad.card()).listId, board.lists[1].id);
  const offer = await task();
  await assert.rejects(getAds(id, offer.cardId), { status: 404 });
  await assert.rejects(advanceAds(id, offer.cardId, { action: "account" }), { status: 404 });
  await assert.rejects(agentDetail(id, ad.id), { status: 404 });
  await assert.rejects(editJob(id, ad.id, offer.run), { status: 404 });
  await assert.rejects(findOffers(id, { cardId: ad.id, source: "local" }), { status: 409 });
  await assert.rejects(repo.completeCard(id, ad.id), { status: 409 });
  await assert.rejects(repo.addCardImage(id, ad.id, png), { status: 409 });
  for (const stranger of [basic, other]) {
    await assert.rejects(getAds(stranger, ad.id), { status: 404 });
    await assert.rejects(advanceAds(stranger, ad.id, { action: "account", version: ad.initial.version }), { status: 404 });
  }
  await prisma.user.update({ where: { id }, data: { role: "user" } });
  await assert.rejects(getAds(id, ad.id), { status: 404 });
  await assert.rejects(createAds(id, adsInput), { status: 403 });
  assert.equal(api.account.mock.callCount(), 0);
});

test("Ads · escreve apenas em ramos privados e respeita convites e remoções posteriores", async (t) => {
  mockAdsNetwork(t);
  const { id } = await setup();
  const other = await user();
  const branch = await adsBranch(id);
  const foreign = await adsBranch(other);
  const shared = await adsBranch(id);
  await inviteToBoard(id, shared.boardId, other);
  const config = await adsConfig(id);
  assert.ok(config.branches.some(b => b.id === branch.id));
  for (const node of [foreign, shared]) {
    assert.ok(!config.branches.some(b => b.id === node.id));
    await assert.rejects(adsTask(id, { branchId: node.id }), { status: 409 });
    assert.equal(await prisma.mindNode.count({ where: { parentId: node.id } }), 0);
  }
  const first = await adsTask(id, { branchId: branch.id });
  await inviteToBoard(id, branch.boardId, other);
  assert.equal((await first.send("account")).order.mapIssue, true);
  assert.equal(await prisma.mindNode.count({ where: { parentId: first.initial.order.rootId } }), 1);
  const secondBranch = await adsBranch(id);
  const second = await adsTask(id, { branchId: secondBranch.id });
  await prisma.mindNode.delete({ where: { id: second.initial.order.rootId } });
  assert.equal((await second.send("account")).order.mapIssue, true);
  assert.equal(await prisma.mindNode.count({ where: { parentId: secondBranch.id } }), 0);
});

test("Ads · trava persistente protege de concorrência, versões antigas e retomadas indevidas", async (t) => {
  const api = mockAdsNetwork(t);
  const { id } = await setup();
  const ad = await adsTask(id);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  api.account.mock.mockImplementationOnce(async () => {
    entered.resolve();
    await release.promise;
    return { currency: "BRL", name: "Loja" };
  });
  const running = ad.send("account");
  await entered.promise;
  try {
    const busy = await ad.read();
    assert.equal(busy.status, "adsBusy");
    await assert.rejects(ad.send("account"), { status: 409 });
    await assert.rejects(repo.deleteCard(ad.id, id), { status: 409 });
    await refreshAds();
    assert.deepEqual(await ad.read(), busy);
  } finally { release.resolve(); }
  const done = await running;
  assert.notEqual(done.version, ad.initial.version);
  assert.equal(api.account.mock.callCount(), 1);
  await assert.rejects(ad.send("page", { version: ad.initial.version, confirmCost: true }), { status: 409 });
  await assert.rejects(ad.send("account"), { status: 409 });
  await assert.rejects(ad.send("billing", { paymentReady: true, tagsReady: true }), { status: 409 });
  await prisma.agentJob.update({ where: { cardId: ad.id }, data: { status: "adsBusy", updatedAt: new Date(Date.now() - 660_000) } });
  await refreshAds();
  const recovered = await ad.read();
  assert.equal(recovered.status, "ads");
  assert.match(recovered.message, /interrompida/);
  assert.equal(nextStep(recovered.order), "page");
  assert.equal(api.page.mock.callCount(), 0);
});

test("Ads · fila completa só conclui após pagamento, tags e campanha pausada, com cada etapa no mapa uma vez", async (t) => {
  const api = mockAdsNetwork(t);
  const { id, board } = await setup();
  const branch = await adsBranch(id);
  const ad = await adsTask(id, { branchId: branch.id });
  const steps = () => prisma.mindNode.findMany({ where: { parentId: ad.initial.order.rootId }, orderBy: { y: "asc" } });
  const open = async expected => {
    const current = await ad.read();
    assert.equal(current.status, "ads");
    assert.equal(nextStep(current.order), expected);
    const card = await ad.card();
    assert.equal(card.completedAt, null);
    assert.equal(card.listId, board.lists[0].id);
    assert.equal((await steps()).length, current.order.complete.length);
  };

  const texts = { title: "Nova polo", description: "Detalhes da polo", videoTitle: "Conheça a coleção" };
  await ad.send("edit", texts);
  await open("account");
  api.account.mock.mockImplementationOnce(async () => ({ currency: "USD", name: "Outra" }));
  assert.match((await ad.send("account")).message, /reais/);
  await open("account");
  await ad.send("account");
  await open("page");
  await ad.send("page", { confirmCost: "true" });
  await ad.send("page", { confirmCost: true, modelId: "outra" });
  assert.equal(api.page.mock.callCount(), 0);
  const requested = { version: (await ad.read()).version, confirmCost: true };
  const attempts = await Promise.allSettled([ad.send("page", requested), ad.send("page", requested)]);
  assert.equal(attempts.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(attempts.find(r => r.status === "rejected").reason.status, 409);
  assert.equal(api.page.mock.callCount(), 1);
  assert.equal(api.page.mock.calls[0].arguments[1], "create");
  await open("dns");
  assert.equal((await ad.send("edit", { ...texts, title: "Troca" })).order.title, texts.title);
  await ad.send("dns", { ...cname, confirmed: false });
  await ad.send("dns", { ...cname, target: "outro.test" });
  assert.equal(api.dns.mock.callCount(), 0);
  await ad.send("dns", cname);
  assert.deepEqual(api.dns.mock.calls[0].arguments[0], { domain: adPage.zone, host: adsInput.domain, target: adPage.target });
  await open("publish");
  await ad.send("publish", { domain: adsInput.domain });
  assert.equal(api.page.mock.callCount(), 1);
  api.page.mock.mockImplementationOnce(async () => ({ page: { ...adPage, pending: "DNS" }, logo: png }));
  const waiting = await ad.send("publish", { domain: adsInput.domain, confirmed: true });
  assert.equal(waiting.order.poll, "publish");
  await refreshAds();
  assert.equal(api.page.mock.callCount(), 2);
  await open("publish");
  api.page.mock.mockImplementationOnce(async () => ({ page: { ...adPage, pending: "SSL" }, logo: png }));
  const pending = await ad.poll();
  assert.equal(pending.order.polls, 1);
  assert.match(pending.message, /SSL/);
  await open("publish");
  assert.equal((await ad.poll()).order.page.link, published.link);
  assert.deepEqual(api.page.mock.calls.map(c => c.arguments[1]), ["create", "publish", "publish", "publish"]);
  assert.equal(api.dns.mock.callCount(), 1);
  await open("video");
  await ad.send("video", {}, upload);
  assert.equal(api.upload.mock.callCount(), 0);
  const videoStatus = await ad.send("video", { confirmed: true }, upload);
  assert.equal(videoStatus.order.poll, "video");
  assert.equal(api.upload.mock.calls[0].arguments[0].title, texts.videoTitle);
  api.video.mock.mockImplementationOnce(async () => { throw new Error("aguarde processamento"); });
  assert.equal((await ad.poll()).order.poll, "video");
  assert.equal((await ad.poll()).order.poll, undefined);
  assert.equal(api.upload.mock.callCount(), 1);
  await open("goals");
  await ad.send("goals");
  assert.equal(api.goals.mock.callCount(), 0);
  const withGoals = await ad.send("goals", { confirmed: true });
  assert.equal(withGoals.order.purchase, "compra");
  assert.equal(withGoals.order.pageView, "visualizacao");
  await open("billing");
  for (const confirmation of [{}, { paymentReady: true }, { tagsReady: true }, { paymentReady: "true", tagsReady: true }]) {
    await ad.send("billing", confirmation);
    await open("billing");
  }
  await ad.send("billing", { paymentReady: true, tagsReady: true });
  await open("campaign");
  const consent = { dailyBudget: 30, confirmed: true, commercial: true };
  for (const wrong of [{ confirmed: false }, { commercial: false }, { dailyBudget: 40 }])
    await ad.send("campaign", { ...consent, ...wrong });
  assert.equal(api.campaign.mock.callCount(), 0);
  api.campaign.mock.mockImplementationOnce(async () => { throw new Error("segredo-do-provedor"); });
  const failed = await ad.send("campaign", consent);
  assert.doesNotMatch(failed.message, /segredo-do-provedor/);
  await ad.poll();
  await open("campaign");
  assert.equal(api.campaign.mock.callCount(), 1);
  const final = await ad.send("campaign", consent);
  assert.equal(final.status, "done");
  assert.match(final.message, /pausada/);
  assert.deepEqual(final.order.complete, Object.keys(adsSteps).filter(k=>k!=='channel' && k!=='activate'));
  assert.deepEqual(final.order.campaign, campaign);
  assert.equal((await ad.card()).listId, board.lists[2].id);
  assert.ok((await ad.card()).completedAt);
  assert.deepEqual(api.campaign.mock.calls[1].arguments[0], {
    customerId: "1234567890", product: adsInput.product, business: adsInput.business, country: "BR", modelId: adsInput.modelId,
    url: published.link, logoUrl: png, videoId: adVideo.videoId, title: texts.title, description: texts.description,
    orderId: ad.id, dailyBudget: 30,
  });
  const nodes = await steps();
  assert.deepEqual(nodes.map(n => n.title.split("\n")[0]), Object.keys(adsSteps).filter(k=>k!=="channel" && k!=="activate").map(k => "✓ " + adsSteps[k]));
  assert.deepEqual(nodes.filter(n => n.link).map(n => n.link), [published.link, "https://youtu.be/" + adVideo.videoId, campaign.url]);
  await assert.rejects(ad.send("campaign", consent), { status: 409 });
  await refreshAds();
  assert.equal(api.campaign.mock.callCount(), 2);
  assert.equal(api.goals.mock.callCount(), 1);
});

test("Ads · upload com resposta incerta requer conferência manual e não é repetido pela fila", async (t) => {
  const api = mockAdsNetwork(t);
  const { id } = await setup();
  const ad = await adsTask(id);
  await ad.send("account");
  await ad.send("page", { confirmCost: true });
  await ad.send("dns", cname);
  await ad.send("publish", { domain: adsInput.domain, confirmed: true });
  api.upload.mock.mockImplementationOnce(async () => { throw Error("timeout externo"); });
  const pending = await ad.send("video", { confirmed: true }, upload);
  assert.equal(pending.order.uploadPending, true);
  await ad.poll();
  await ad.send("video", { confirmed: true }, upload);
  assert.equal(api.upload.mock.callCount(), 1);
  const linked = await ad.send("video", { videoId: "https://youtu.be/" + adVideo.videoId });
  assert.equal(nextStep(linked.order), "goals");
  assert.equal(linked.order.uploadPending, false);
  assert.deepEqual(api.video.mock.calls[0].arguments[0], adVideo);
  assert.equal(api.upload.mock.callCount(), 1);
  assert.equal(api.goals.mock.callCount(), 0);
});

test("Ads · vídeo na nuvem confere o canal e exige confirmação de custo, sem repetição automática", async t => {
  const api = mockAdsNetwork(t);
  const { id } = await setup();
  const ad = await adsTask(id);
  const owner = t.mock.method(lib("ads-assets"), "checkUploadChannel", async () => {});
  const cloud = t.mock.method(lib("ads-cloud"), "generateVideo", async () => {
    assert.equal((await ad.read()).order.uploadPending, true);
    return upload;
  });
  await ad.send("account");
  await ad.send("page", {confirmCost:true});
  await ad.send("dns", cname);
  await ad.send("publish", {domain:adsInput.domain,confirmed:true});
  await ad.send("video", {cloud:true,confirmed:true});
  await ad.send("video", {cloud:true,confirmCost:true});
  assert.equal(cloud.mock.callCount(),0);
  assert.equal(owner.mock.callCount(),0);
  const view = await ad.send("video", {cloud:true,confirmed:true,confirmCost:true});
  assert.deepEqual(owner.mock.calls[0].arguments,[adVideo.channelId]);
  assert.deepEqual(cloud.mock.calls[0].arguments,[adPage.prompt]);
  assert.equal(view.order.videoId,adVideo.videoId);
  assert.equal(view.order.poll,"video");
  await ad.poll();
  assert.equal(nextStep((await ad.read()).order),"goals");
  assert.equal(cloud.mock.callCount(),1);
  assert.equal(api.upload.mock.calls[0].arguments[0].synthetic,true);
  assert.equal(api.upload.mock.callCount(),1);
});

test("Ads · cliente de páginas valida o resultado, a credencial própria e a identidade do domínio", async t => {
  const page = lib("ads-page");
  const previous = process.env.EASEFY_AQUECIMENTO_API_KEY;
  const url = process.env.EASEFY_URL;
  t.after(() => {
    if (url === undefined) delete process.env.EASEFY_URL; else process.env.EASEFY_URL = url;
    if (previous === undefined) delete process.env.EASEFY_AQUECIMENTO_API_KEY; else process.env.EASEFY_AQUECIMENTO_API_KEY = previous;
  });
  process.env.EASEFY_URL = "https://easefy.test";
  delete process.env.EASEFY_AQUECIMENTO_API_KEY;
  assert.equal(page.pageConfigured(),false);
  process.env.EASEFY_AQUECIMENTO_API_KEY = "efy_" + "q".repeat(43);
  const response = {id:adPage.id, dominio:adsInput.domain, modeloId:adsInput.modelId,
    zonaDNS:adPage.zone,cnameNome:adPage.host,cnameAlvo:adPage.target,promptVideo:adPage.prompt,
    status:"RASCUNHO",dominioAtivo:false,link:null,logo:png};
  const net = t.mock.method(global,"fetch",async (uri, options) => {
    assert.equal(options.headers.Authorization,"Bearer " + process.env.EASEFY_AQUECIMENTO_API_KEY);
    assert.equal(options.redirect,"error");
    assert.equal(new URL(uri).origin,process.env.EASEFY_URL);
    return Response.json(response);
  });
  const o = lib("ads-plan").makePlan(adsInput);
  o.page = (await page.easePage(o,"create")).page;
  assert.equal(JSON.parse(net.mock.calls[0].arguments[1].body).pedidoId,o.id.slice(4));
  assert.equal(o.page.link,undefined);
  response.pendencia = "DNS";
  assert.equal((await page.easePage(o,"publish")).page.pending,"DNS");
  Object.assign(response,{pendencia:null,dominioAtivo:true,status:"PUBLICADA",link:published.link.replace(/store$/,""),linkStore:published.link});
  assert.equal((await page.easePage(o,"get")).page.link,published.link);
  response.cnameAlvo = "outro.exemplo.test";
  await assert.rejects(page.easePage(o,"get"));
  response.cnameAlvo = adPage.target;
  response.dominio = "outro.exemplo.test";
  await assert.rejects(page.easePage(o,"get"));
});

test("AdsPower · restringe conta e comprovantes à ordem e dispensa OAuth do Google Ads", async t => {
  const api = mockAdsNetwork(t);
  const {id} = await setup();
  await assert.rejects(adsTask(id,{profileNo:"114,115"}));
  const ad = await adsTask(id,{profileNo:"114",customerId:""});
  const detectedId = "1234567890";
  assert.equal(nextStep((await ad.send("account",{profileNo:"115",detectedId})).order),"account");
  assert.equal(nextStep((await ad.send("account",{profileNo:"114",detectedId})).order),"page");
  assert.equal(api.account.mock.callCount(),0);
  await ad.send("page",{confirmCost:true});
  await ad.send("dns",cname);
  await ad.send("publish",{domain:adsInput.domain,confirmed:true});
  const binding = {profileNo:"114",customerId:detectedId,confirmed:true};
  const wait = await ad.read();
  assert.equal(nextStep(wait.order), "channel");
  const {cardId,boardId} = wait.order.channelTask;
  const task = await repo.getCard(cardId,id);
  assert.equal(task.priority,1);
  assert.match(task.title,/Criar canal.*YouTube.*114.*123-456-7890/);
  assert.match(task.description,/mesmo e-mail/);
  assert.ok(task.description.includes(adPage.editor));
  assert.equal((await repo.getBoard(boardId,id)).lists.flatMap(l=>l.cards).find(c=>c.id===cardId).agentParent.cardId,ad.id);
  const result = {...binding,videoId:"https://youtu.be/"+adVideo.videoId,manual:true};
  await assert.rejects(ad.send("video",result),{status:409});
  await assert.rejects(startProfileVideo(id,ad.id,{...binding,confirmCost:true,version:wait.version}),{status:409});
  await ad.send("channel",{confirmed:true,done:true});
  await processAgentQueue();
  await refreshAds();
  assert.equal(nextStep((await ad.read()).order),"channel");
  assert.equal(await prisma.agentStep.count({where:{jobId:ad.id}}),1);
  await repo.completeCard(id,cardId);
  await refreshAds();
  const ready=await ad.read();
  assert.equal(nextStep(ready.order),"video");
  assert.equal((await prisma.agentStep.findFirst({where:{jobId:ad.id}})).done,true);
  assert.equal(nextStep((await ad.send("video",{...result,profileNo:"115"})).order),"video");
  assert.equal(nextStep((await ad.send("video",{...result,manual:false})).order),"video");
  assert.equal(nextStep((await ad.send("video",{...result,videoId:"https://outside.test/watch?v=Abcd_1234-x"})).order),"video");
  const accepted=await ad.send("video",result);
  assert.equal(nextStep(accepted.order),"goals");
  assert.equal(accepted.order.videoSource,"manual");
  assert.equal(accepted.order.videoId,adVideo.videoId);
  assert.equal(api.upload.mock.callCount()+api.video.mock.callCount(),0);
  const receipt = fields => "ONERUNDRED:" + JSON.stringify({customerId:detectedId,orderId:ad.id,...fields});
  const goals = {action:"goals",purchase:"1234",pageView:"5678"};
  for(const mismatch of [{orderId:"outra"},{customerId:"0000000000"},{action:"campaign"},{pageView:"1234"}]){
    const v=await ad.send("goals",{confirmed:true,receipt:receipt({...goals,...mismatch})});
    assert.equal(nextStep(v.order),"goals");
  }
  // Comprovantes do editor antigo, mesmo válidos, não movimentam mais o cartão.
  assert.equal(nextStep((await ad.send("goals",{confirmed:true,receipt:receipt(goals)})).order),"goals");
  assert.equal(api.goals.mock.callCount(),0);
  assert.equal(api.campaign.mock.callCount(),0);
  const wrong = await adsTask(id,{profileNo:"114"});
  assert.equal(wrong.initial.order.customerId,"");
  assert.equal(nextStep((await wrong.send("account",{profileNo:"114",detectedId:"8888888888"})).order),"page");
});

test("Aquecimento · sorteia só no estoque, prioriza o modelo inédito e interrompe antes de cobrar se o DNS estiver ocupado",async t=>{
  const api=mockAdsNetwork(t), {id}=await setup();
  const editorial={name:"Guia de casa",title:"Home guide",section:"Home",intro:"Learn to get started."};
  const models=[{...editorial,id:"usado",uses:4},{...editorial,id:"livre",uses:0}];
  api.models.mock.mockImplementation(async()=>models);
  const request={profileNo:"114",country:"br",priority:1,modelId:""};
  await assert.rejects(createAds(id,request),{status:409});
  await addDomains(id,"primeiro-teste.shop\nsegundo-teste.shop");
  for (const input of [{domain:"fora.com"},{domainId:"x"},{prefix:"admin"}])
    await assert.rejects(createAds(id,{...request,...input}),{status:400});
  await assert.rejects(createAds(id,{...request,modelId:"nao-existe"}),{status:400});
  const first=await createAds(id,request), o=first.order;
  assert.equal(o.modelId,"livre");
  assert.equal(o.customerId,"");
  assert.equal(o.channelId,"");
  assert.equal(o.title,editorial.title);
  assert.equal(o.campaignCopy.business, o.business);
  assert.equal(o.campaignCopy.headlines[0],o.title);
  assert.equal(o.campaignCopy.longHeadlines.length,5);
  assert.equal(o.campaignCopy.descriptions.length,5);
  assert.equal(o.description,editorial.intro);
  assert.equal(o.product,editorial.name);
  assert.match(o.domain,/^(store|shop|app|buy|learn|now|news)\.(primeiro|segundo)-teste\.shop$/);
  const other=await createAds(id,{...request,modelId:"usado"});
  assert.equal(other.order.modelId,"usado");
  assert.notEqual(other.order.domainZone,o.domainZone);
  await assert.rejects(createAds(id,request),{status:409});
  const second=await advanceAds(id,o.id,{action:"account",profileNo:"114",detectedId:"1234567890",version:first.version});
  await setDomainEnabled(id,o.domainId,false);
  const blocked=await advanceAds(id,o.id,{action:"page",version:second.version,confirmCost:true});
  assert.equal(api.preflight.mock.callCount(),0);
  assert.equal(api.page.mock.callCount(),0);
  await setDomainEnabled(id,o.domainId,true);
  api.preflight.mock.mockImplementationOnce(async()=>{throw new Error("ocupado")});
  const conflict=await advanceAds(id,o.id,{action:"page",version:blocked.version,confirmCost:true});
  assert.equal(nextStep(conflict.order),"page");
  assert.equal(api.preflight.mock.callCount(),1);
  assert.equal(api.page.mock.callCount(),0);
  assert.equal(conflict.order.domain,o.domain);
});

test("Aquecimento · pagina catálogo do Easefy, evita modelos em espera e não presume que uso ausente seja zero",async t=>{
  const prev=process.env.EASEFY_AQUECIMENTO_API_KEY, url=process.env.EASEFY_URL;
  t.after(()=>{
    if(prev===undefined)delete process.env.EASEFY_AQUECIMENTO_API_KEY;else process.env.EASEFY_AQUECIMENTO_API_KEY=prev;
    if(url===undefined)delete process.env.EASEFY_URL;else process.env.EASEFY_URL=url;
  });
  process.env.EASEFY_AQUECIMENTO_API_KEY="efy_"+"b".repeat(43);
  process.env.EASEFY_URL="https://easefy.test";
  const {pageModels}=lib("ads-page"),{chooseModel}=lib("ads-plan");
  const model={nome:"Catálogo",titulo:"Page",abertura:"Intro",secao:"Guide",usos:0};
  const calls=t.mock.method(global,"fetch",async target=>{
    const offset=new URL(target).searchParams.get("offset");
    return Response.json({itens:[{...model,id:offset?"dois":"um"}],proximoOffset:offset?null:1});
  });
  const result=await pageModels();
  assert.equal(result.length,2);
  assert.equal(chooseModel(result,"",new Set(["um"])).id,"dois");
  assert.equal(chooseModel(result.map(m=>({...m,uses:2})),"",new Set(["dois"])).id,"um");
  assert.equal(calls.mock.callCount(),2);
  delete model.usos;
  await assert.rejects(pageModels(),{status:502});
});

async function profileAtPublication(id,options={}) {
  const ad = await adsTask(id,{profileNo:"114",customerId:"",...options});
  await ad.send("account",{profileNo:"114",detectedId:"1234567890"});
  await ad.send("page",{confirmCost:true});
  await ad.send("dns",cname);
  return ad;
}

// Banco e aparelhos temporários. Só o transporte Web Push é substituído.
async function pushDevices(t, id, enabled = true) {
  const webpush = require("web-push");
  const keys = webpush.generateVAPIDKeys();
  const env = { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey };
  const before = { ...process.env };
  Object.assign(process.env, env);
  const owner = "https://push.example.invalid/" + id;
  const other = await user();
  t.after(async () => {
    for (const k in env) {
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    }
    await prisma.pushSubscription.deleteMany({ where: { userId: { in: [id, other] } } });
  });
  const sent = [];
  t.mock.method(webpush, "sendNotification", async (sub, payload) => {
    sent.push({ endpoint: sub.endpoint, ...JSON.parse(payload) });
    return { statusCode: 201 };
  });
  for (const userId of [id, other]) {
    await prisma.notificationPref.create({ data: { userId, enabled: userId === other || enabled } });
    await prisma.pushSubscription.create({
      data: { userId, endpoint: "https://push.example.invalid/" + userId, p256dh: "simulado", auth: "simulado" },
    });
  }
  return { owner, sent };
}

test("Push · uma notificação ao dono por etapa de oferta criada com link para o cartão pessoal", async t => {
  const { id, target, task } = await setup();
  const { owner, sent } = await pushDevices(t, id);
  const job = await task();
  for (const title of ["Conferir fotos", "Aprovar texto"])
    await job.act({ action: "step", title, listId: target.lists[0].id });
  await job.act(job.run);
  assert.equal(sent.length, 0);
  await processAgentQueue();
  const first = (await job.detail()).steps[0].cardId;
  assert.equal(sent.length, 1);
  await processAgentQueue();
  assert.equal(sent.length, 1);
  await repo.completeCard(id, first);
  await processAgentQueue();
  const second = (await job.detail()).steps[1].cardId;
  assert.equal(sent.length, 2);
  assert.notEqual(sent[0].tag, sent[1].tag);
  for (const [i, cardId] of [first, second].entries()) {
    assert.equal(sent[i].endpoint, owner);
    assert.equal(sent[i].url, "/quadros/" + target.id + "?card=" + cardId);
    assert.match(sent[i].title + sent[i].body, /oferta/i);
  }
});

test("Push · criação do canal avisa uma vez após a publicação, sem o ID da conta", async t => {
  mockAdsNetwork(t);
  const { id, target } = await setup();
  const { owner, sent } = await pushDevices(t, id);
  const ad = await profileAtPublication(id);
  assert.equal(sent.length, 0);
  const result = await ad.send("publish", { domain: adsInput.domain, confirmed: true });
  const { cardId } = result.order.channelTask;
  await ad.send("channel");
  await refreshAds();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].endpoint, owner);
  assert.equal(sent[0].url, "/quadros/" + target.id + "?card=" + cardId);
  assert.match(sent[0].title + sent[0].body, /YouTube/i);
  assert.doesNotMatch(JSON.stringify(sent), /123-456-7890|1234567890|easefy/i);
});

test("Push · só avisa na retomada se a lista privada ainda não existia ao publicar", async t => {
  mockAdsNetwork(t);
  const { id, target } = await setup();
  await inviteToBoard(id, target.id, await user());
  const { sent } = await pushDevices(t, id);
  const ad = await profileAtPublication(id);
  await ad.send("publish", { domain: adsInput.domain, confirmed: true });
  assert.equal(sent.length, 0);
  const other = await repo.createBoard(id, "Privado", "tasks");
  await repo.createList(id, { boardId: other.id, name: "Mais importantes", priority: 1 });
  await Promise.allSettled([ad.send("channel"), ad.send("channel")]);
  const { cardId } = (await ad.read()).order.channelTask;
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "/quadros/" + other.id + "?card=" + cardId);
});

test("Push · desativado ou com falha não impede a criação nem repete a tarefa", async t => {
  mockAdsNetwork(t);
  const { id, task, target } = await setup();
  const { sent } = await pushDevices(t, id, false);
  const job = await task();
  await job.act({ action: "step", title: "Validar", listId: target.lists[0].id });
  await job.act(job.run);
  await processAgentQueue();
  assert.ok((await job.detail()).steps[0].cardId);
  assert.equal(sent.length, 0);
  await prisma.notificationPref.update({ where: { userId: id }, data: { enabled: true } });
  const ad = await profileAtPublication(id);
  const failure = t.mock.method(lib("notifications"), "sendToUser", async () => { throw Error("falha simulada"); });
  const result = await ad.send("publish", { domain: adsInput.domain, confirmed: true });
  const { cardId } = result.order.channelTask;
  assert.equal((await ad.send("channel")).order.channelTask.cardId, cardId);
  assert.equal(failure.mock.callCount(), 1);
  assert.equal(await prisma.notificationLog.count({ where: { userId: id, period: cardId } }), 0);
});

test("Push · nenhuma notificação se a transação de criação da tarefa for desfeita", async t => {
  mockAdsNetwork(t);
  const { id } = await setup();
  const { sent } = await pushDevices(t, id);
  const ad = await profileAtPublication(id);
  t.mock.method(lib("ads-plan"), "recordStep", async () => { throw Error("reverter etapa"); });
  await assert.rejects(ad.send("publish", { domain: adsInput.domain, confirmed: true }), /reverter etapa/);
  assert.equal(await prisma.agentStep.count({ where: { jobId: ad.id } }), 0);
  assert.equal(sent.length, 0);
});

test("Canal · aguarda o DNS, cria só uma tarefa privada e não confunde arquivamento com conclusão", async t => {
  const api=mockAdsNetwork(t);
  const {id,target}=await setup();
  const branch=await adsBranch(id);
  const ad=await profileAtPublication(id,{branchId:branch.id});
  api.page.mock.mockImplementationOnce(async()=>({page:{...adPage,pending:"SSL"},logo:png}));
  await ad.send("publish",{domain:adsInput.domain,confirmed:true});
  assert.equal(await prisma.agentStep.count({where:{jobId:ad.id}}),0);
  const waiting=await ad.poll();
  assert.equal(nextStep(waiting.order),"channel");
  const {boardId,cardId}=waiting.order.channelTask;
  assert.equal(boardId,target.id);
  const task=await repo.getCard(cardId,id);
  assert.equal(task.listId,target.lists.find(l=>l.kind==="today").id);
  await assert.rejects(repo.getCard(cardId,await user()),{status:404});
  const again=await Promise.allSettled([ad.send("channel"),ad.send("channel")]);
  assert.ok(again.some(r=>r.status==="fulfilled"));
  assert.equal(await prisma.card.count({where:{listId:task.listId,title:task.title}}),1);
  await repo.archiveCard(id,cardId);
  await refreshAds();
  assert.equal((await ad.read()).order.channelBlocked,true);
  assert.equal(nextStep((await ad.read()).order),"channel");
  await prisma.card.update({where:{id:cardId},data:{archivedAt:null}});
  await refreshAds();
  assert.ok(!(await ad.read()).order.channelBlocked);
  await repo.completeCard(id,cardId);
  await Promise.allSettled([ad.send("channel"),refreshAds()]);
  await refreshAds();
  assert.equal(nextStep((await ad.read()).order),"video");
  const nodes = await prisma.mindNode.findMany({where:{parentId:waiting.order.rootId,title:{contains:"Criar canal"}}});
  assert.equal(nodes.length,1);
  assert.match(nodes[0].title,/Confirmado por você/);
  assert.equal(api.upload.mock.callCount()+api.video.mock.callCount(),0);
});

test("Canal · respeita convites pendentes e recupera a etapa sem repetir publicação", async t => {
  const api=mockAdsNetwork(t);
  const {id,target}=await setup();
  await inviteToBoard(id,target.id,await user());
  const ad=await profileAtPublication(id);
  const wait=await ad.send("publish",{domain:adsInput.domain,confirmed:true});
  assert.equal(nextStep(wait.order),"channel");
  assert.equal(wait.order.channelTask,undefined);
  assert.match(wait.message,/quadro de tarefas privado/);
  assert.equal(await prisma.agentStep.count({where:{jobId:ad.id}}),0);
  const other=await repo.createBoard(id,"Privado","tasks");
  const priority=await repo.createList(id,{boardId:other.id,name:"Mais importantes",priority:1});
  const resumed=await ad.send("channel");
  const {cardId}=resumed.order.channelTask;
  assert.equal((await repo.getCard(cardId,id)).listId,priority.id);
  await inviteToBoard(id,other.id,await user());
  await repo.completeCard(id,cardId);
  await refreshAds();
  assert.equal(nextStep((await ad.read()).order),"channel");
  assert.equal((await ad.read()).order.channelBlocked,true);
  assert.equal(api.page.mock.calls.filter(c=>c.arguments[1]==="publish").length,1);
});

test("Canal · permite baixar a logo, exige confirmação de custo e preserva o MP4 sem reenviar ao YouTube", async t => {
  const api=mockAdsNetwork(t);
  const {id}=await setup();
  const ad=await profileAtPublication(id);
  const waiting=await ad.send("publish",{domain:adsInput.domain,confirmed:true});
  const binding={profileNo:"114",customerId:"1234567890",confirmed:true,version:waiting.version};
  const img=await require("sharp")({create:{width:128,height:128,channels:3,background:"black"}}).png().toBuffer();
  await assert.rejects(profileLogo(id,ad.id,{...binding,profileNo:"115"}),{status:409});
  api.page.mock.mockImplementationOnce(async()=>({page:published,logo:"data:image/png;base64,"+img.toString("base64")}));
  assert.deepEqual(await profileLogo(id,ad.id,binding),img);
  await repo.completeCard(id,waiting.order.channelTask.cardId);
  await refreshAds();
  binding.version=(await ad.read()).version;
  t.mock.method(lib("ads-cloud"),"cloudConfigured",()=>true);
  const generate=t.mock.method(lib("ads-cloud"),"generateVideo",async()=>upload);
  await assert.rejects(startProfileVideo(id,ad.id,binding),{status:400});
  assert.equal(generate.mock.callCount(),0);
  const result=await startProfileVideo(id,ad.id,{...binding,confirmCost:true});
  assert.deepEqual(result.bytes,upload.bytes);
  await assert.rejects(startProfileVideo(id,ad.id,{...binding,confirmCost:true,version:result.version}),{status:409});
  assert.equal(generate.mock.callCount(),1);
  assert.equal(api.upload.mock.callCount()+api.video.mock.callCount(),0);
  assert.equal(nextStep((await ad.read()).order),"video");
});

const automaticBrief = { profileNo: "119", automatic: true, confirmed: true, confirmCost: true };
const detectedAccount = { profileNo: "119", detectedId: "0123456789" };

test("Automático · da conta ao canal, continua no servidor sem repetir cobranças ou consultar outros perfis", async t => {
  const api = mockAdsNetwork(t);
  const { id } = await setup();
  const branch = await adsBranch(id);
  const ad = await adsTask(id, { ...automaticBrief, branchId: branch.id });
  assert.equal(ad.initial.order.automatic, true);
  await refreshAds();
  assert.equal(api.page.mock.callCount(), 0);
  assert.equal((await ad.send("account", { ...detectedAccount, profileNo: "120" })).status, "ads");
  await refreshAds();
  assert.equal(api.page.mock.callCount(), 0);
  const queued = await ad.send("account", detectedAccount);
  assert.equal(queued.status, "adsQueued");
  await assert.rejects(ad.send("page", { confirmCost: true }), { status: 409 });
  api.page.mock.mockImplementationOnce(async () => ({page:{...adPage,pending:"SSL"}}), 1);
  await Promise.all([refreshAds(), lib("ads-jobs").runQueuedAds(id, ad.id)]);
  assert.equal(api.page.mock.callCount(), 2);
  assert.equal(api.dns.mock.callCount(), 1);
  assert.equal(api.dns.mock.calls[0].arguments[0].host, ad.initial.order.domain);
  const pending = await ad.read();
  assert.equal(pending.order.poll, "publish");
  assert.equal(pending.order.channelTask, undefined);
  const waiting = await ad.poll();
  assert.equal(nextStep(waiting.order), "channel");
  assert.ok(waiting.order.channelTask);
  assert.deepEqual(api.page.mock.calls.map(c=>c.arguments[1]), ["create","publish","publish"]);
  assert.equal(api.account.mock.callCount(), 0);
  assert.equal(api.upload.mock.callCount(), 0);
  assert.equal(await prisma.agentStep.count({where:{jobId:ad.id}}), 1);
  assert.equal(await prisma.mindNode.count({where:{parentId:waiting.order.rootId}}), 5);
});

test("Automático · falha na criação ou interrupção não reenvia o pedido e bloqueio do domínio impede o gasto", async t => {
  const api = mockAdsNetwork(t);
  const { id } = await setup();
  const ad = await adsTask(id, automaticBrief);
  await ad.send("account", detectedAccount);
  api.page.mock.mockImplementationOnce(async () => {throw Error("timeout");});
  await refreshAds();
  await refreshAds();
  assert.equal(api.page.mock.callCount(), 1);
  assert.equal((await ad.read()).status, "ads");
  assert.equal(nextStep((await ad.read()).order), "page");
  const lost = await adsTask(id, automaticBrief);
  await lost.send("account", detectedAccount);
  await prisma.agentJob.update({where:{cardId:lost.id},data:{status:"adsBusy",updatedAt:new Date(Date.now()-660_000)}});
  await refreshAds();
  assert.equal((await lost.read()).status, "ads");
  const blocked = await adsTask(id, automaticBrief);
  await blocked.send("account", detectedAccount);
  await lib("ads-domains").setDomainEnabled(id, blocked.initial.order.domainId, false);
  await refreshAds();
  await refreshAds();
  assert.equal((await blocked.read()).status, "ads");
  assert.equal(api.page.mock.callCount(), 1);
  assert.equal(api.dns.mock.callCount(), 0);
});

test("Automático · preserva ordens antigas, só inicia a escolhida e exige a versão atual", async t => {
  const api = mockAdsNetwork(t);
  const { id } = await setup();
  await assert.rejects(adsTask(id, { ...automaticBrief, confirmCost:false }), {status:400});
  const ad = await adsTask(id, { profileNo:"119" });
  const saved = await ad.send("account", detectedAccount);
  await refreshAds();
  assert.equal(api.page.mock.callCount(),0);
  await assert.rejects(ad.send("automate", { ...automaticBrief, version:ad.initial.version }),{status:409});
  await assert.rejects(ad.send("automate", { ...automaticBrief, profileNo:"120" }),{status:409});
  assert.equal((await ad.read()).version, saved.version);
  assert.equal((await ad.send("automate", automaticBrief)).status,"adsQueued");
  await refreshAds();
  assert.deepEqual(api.page.mock.calls.map(c=>c.arguments[1]),["create","publish"]);
  await refreshAds();
  await refreshAds();
});

test("Automático · conclui a tarefa do canal, salva um MP4 e aguarda o link sem enviar ao YouTube", async t => {
  const api=mockAdsNetwork(t);
  const {id}=await setup();
  const ad=await adsTask(id,automaticBrief);
  const bytes = Buffer.from("0123ftyp00000000moovmdatvide");
  t.mock.method(lib("ads-cloud"),"cloudConfigured",()=>true);
  const generate=t.mock.method(lib("ads-cloud"),"generateVideo",async()=>({bytes,mimeType:"video/mp4"}));
  await ad.send("account",detectedAccount);
  for(let i=0;i<4;i++) await refreshAds();
  const wait=await ad.read();
  assert.equal(generate.mock.callCount(),0);
  assert.equal(nextStep(wait.order),"channel");
  await repo.completeCard(id,wait.order.channelTask.cardId);
  for(let i=0;i<3;i++) await refreshAds();
  assert.equal(generate.mock.callCount(),1);
  const ready=await ad.read();
  assert.equal(ready.order.mp4Ready,true);
  assert.equal(ready.status,"ads");
  assert.equal(nextStep(ready.order),"video");
  assert.deepEqual(Buffer.from(await lib("ads-video-store").readAdsVideo(id,ad.id)),bytes);
  assert.equal(api.upload.mock.callCount()+api.video.mock.callCount(),0);
  const binding={profileNo:"119",customerId:"0123456789",confirmed:true};
  await assert.rejects(startProfileVideo(id,ad.id,{...binding,confirmCost:true,retryChecked:true,version:ready.version}),{status:409});
  const next=await ad.send("video",{...binding,manual:true,videoId:"https://youtu.be/"+adVideo.videoId});
  assert.equal(nextStep(next.order),"goals");
  await refreshAds();
  assert.equal(nextStep((await ad.read()).order),"goals");
  assert.equal(generate.mock.callCount(),1);
  assert.equal(api.campaign.mock.callCount(),0);
});

test("Automático · se o Cloud perde a resposta, o agente não repete a geração", async t => {
  mockAdsNetwork(t);
  const {id}=await setup();
  const ad=await adsTask(id,automaticBrief);
  t.mock.method(lib("ads-cloud"),"cloudConfigured",()=>true);
  const generate=t.mock.method(lib("ads-cloud"),"generateVideo",async()=>{throw Error("timeout");});
  await ad.send("account",detectedAccount);
  for(let i=0;i<3;i++) await refreshAds();
  await repo.completeCard(id,(await ad.read()).order.channelTask.cardId);
  for(let i=0;i<4;i++) await refreshAds();
  const failed=await ad.read();
  assert.equal(failed.status,"ads");
  assert.equal(failed.order.uploadPending,true);
  assert.equal(failed.order.videoFailure,"uncertain");
  assert.doesNotMatch(failed.message,/timeout/);
  assert.equal(failed.order.mp4Ready,undefined);
  assert.equal(nextStep(failed.order),"video");
  assert.equal(generate.mock.callCount(),1);
});

test("Automático · uma única ordem com conta detectada entra na fila e registra as duas primeiras etapas", async t => {
  const api = mockAdsNetwork(t);
  const { id } = await setup();
  const branch = await adsBranch(id);
  await assert.rejects(adsTask(id,{...automaticBrief, detectedId:"sem ID"}), {status:409});
  const ad = await adsTask(id,{...automaticBrief,...detectedAccount,branchId:branch.id});
  assert.equal(ad.initial.status,"adsQueued");
  assert.equal(ad.initial.order.customerId,detectedAccount.detectedId);
  assert.deepEqual(ad.initial.order.complete,["brief","account"]);
  assert.equal(await prisma.mindNode.count({where:{parentId:ad.initial.order.rootId}}),2);
  await refreshAds();
  assert.equal(nextStep((await ad.read()).order),"channel");
  assert.deepEqual(api.page.mock.calls.map(c=>c.arguments[1]),["create","publish"]);
});

test("Automático · um vídeo demorado não bloqueia outras ordens na fila", async t => {
  mockAdsNetwork(t);
  const {id}=await setup();
  const first=await adsTask(id,{...automaticBrief,...detectedAccount});
  await refreshAds();
  const ready=await first.read();
  const started=Promise.withResolvers(), release=Promise.withResolvers();
  t.mock.method(lib("ads-cloud"),"cloudConfigured",()=>true);
  t.mock.method(lib("ads-cloud"),"generateVideo",async()=>{
    started.resolve();
    await release.promise;
    return upload;
  });
  await repo.completeCard(id,ready.order.channelTask.cardId);
  const slow=refreshAds();
  try {
    await started.promise;
    const other=await adsTask(id,{...automaticBrief,...detectedAccount,profileNo:"120"});
    await refreshAds();
    assert.equal(nextStep((await other.read()).order),"channel");
  } finally {
    release.resolve();
    await slow;
  }
});

test("Automático · recusa de acesso ao vídeo fica no cartão e no histórico até uma nova autorização", async t => {
  mockAdsNetwork(t);
  const {id}=await setup();
  const ad=await adsTask(id,{...automaticBrief,...detectedAccount});
  const cloud=lib("ads-cloud");
  const {readAdsVideo}=lib("ads-video-store");
  t.mock.method(cloud, "cloudConfigured", ()=>true);
  const generate=t.mock.method(cloud, "generateVideo", async()=> {
    throw new cloud.VideoError(403, "O Google recusou o acesso ao modelo.", "rejected");
  });
  await refreshAds();
  await repo.completeCard(id,(await ad.read()).order.channelTask.cardId);
  for (let i=0;i<3;i++) await refreshAds();
  const failed=await ad.read();
  assert.equal(failed.status,"ads");
  assert.equal(failed.order.videoFailure,"rejected");
  assert.equal(failed.order.mp4Ready,undefined);
  assert.match(failed.message,/recusou o acesso/);
  assert.equal(await prisma.agentEvent.count({where:{jobId:ad.id,message:failed.message}}),1);
  const confirm={profileNo:failed.order.profileNo, customerId:failed.order.customerId,version:failed.version,confirmed:true,confirmCost:true};
  await assert.rejects(startProfileVideo(id,ad.id,confirm),{status:409});
  assert.equal(generate.mock.callCount(),1);
  generate.mock.mockImplementation(async()=>upload);
  await startProfileVideo(id,ad.id,{...confirm,retryChecked:true});
  const ready=await ad.read();
  assert.equal(ready.order.videoFailure,undefined);
  assert.equal(ready.order.uploadPending,false);
  assert.equal(ready.order.mp4Ready,true);
  assert.deepEqual(Buffer.from(await readAdsVideo(id,ad.id)),Buffer.from(upload.bytes));
  assert.equal(generate.mock.callCount(),2);
});

const notices = () => lib("agent-idle");
const later = (ms = 10_000) => new Date(Date.now() + ms);

test("Fim da atividade · sem aviso na abertura, aviso único após a última oferta e rearmado no mesmo dia", async t => {
  const { id, task } = await setup();
  const { sent, owner } = await pushDevices(t, id);
  const a = await task("Privado1"), b = await task("Privado2");
  await agentOverview(id);
  await a.act(a.run);
  await b.act(b.run);
  await processAgentQueue();
  const { checkIdleAgents, listAgentAlerts, readAgentAlerts } = notices();
  assert.deepEqual(await listAgentAlerts(id), { unread: 0, items: [] });
  assert.equal((await a.detail()).status, "review");
  await prisma.agentJob.update({ where:{cardId:b.cardId}, data:{status:"generating"} });
  await checkIdleAgents(later());
  assert.equal((await listAgentAlerts(id)).unread,0);
  await prisma.agentJob.update({ where:{cardId:b.cardId}, data:{status:"error"} });
  await Promise.all([checkIdleAgents(later()), checkIdleAgents(later())]);
  await checkIdleAgents(later());
  assert.equal(sent.length, 1);
  assert.equal(sent[0].endpoint, owner);
  assert.equal(sent[0].url, "/agentes");
  assert.doesNotMatch(JSON.stringify(sent), /Privado|tudo concluído/i);
  const first = await listAgentAlerts(id);
  assert.equal(first.unread,1);
  assert.equal(first.items.length,1);
  assert.equal(first.items[0].read,false);
  const other = await user();
  await assert.rejects(readAgentAlerts(other, { id:first.items[0].id }), {status:404});
  assert.deepEqual(await listAgentAlerts(other),{unread:0,items:[]});
  const c = await task();
  await c.act(c.run);
  await processAgentQueue();
  await checkIdleAgents(later(20_000));
  assert.equal(sent.length,2);
  assert.notEqual(sent[0].tag,sent[1].tag);
  await readAgentAlerts(id,{throughId:first.items[0].id});
  const second=await listAgentAlerts(id);
  assert.equal(second.unread,1);
  assert.equal(second.items[1].read,true);
  await readAgentAlerts(id,{id:second.items[0].id});
  assert.equal((await listAgentAlerts(id)).unread,0);
});

test("Fim da atividade · perfis locais simultâneos, fechamento da aba e sininho independente do push", async t => {
  const { id } = await setup();
  const { sent } = await pushDevices(t,id,false);
  const { beginAgentRequest, endAgentRequest, checkIdleAgents, listAgentAlerts } = notices();
  const a = await beginAgentRequest(id), b = await beginAgentRequest(id);
  await endAgentRequest(id,a);
  await endAgentRequest(await user(),b);
  await checkIdleAgents(later());
  assert.equal((await listAgentAlerts(id)).unread,0);
  await checkIdleAgents(later(120_000));
  await endAgentRequest(id,b);
  await checkIdleAgents(later(150_000));
  assert.equal((await listAgentAlerts(id)).unread,1);
  assert.equal(sent.length,0);
});

test("Fim da atividade · Google Ads aguarda a fila e a consulta externa e nunca repete ao atualizar o cartão", async t => {
  mockAdsNetwork(t);
  const { id } = await setup();
  const { sent } = await pushDevices(t,id);
  const ad = await adsTask(id,{profileNo:"114"});
  await ad.send("account",{profileNo:"114",detectedId:"1234567890"});
  const { checkIdleAgents, listAgentAlerts } = notices();
  const change = data => prisma.agentJob.update({where:{cardId:ad.id},data});
  for (const status of ["adsBusy","adsQueued"]) {
    await change({status});
    await checkIdleAgents(later());
    assert.equal(sent.length,0);
  }
  const order = (await getAds(id,ad.id)).order;
  await change({status:"ads",options:JSON.stringify({...order,poll:"publish"})});
  await checkIdleAgents(later());
  assert.equal(sent.length,0);
  await change({options:JSON.stringify(order)});
  await checkIdleAgents(later());
  await getAds(id,ad.id);
  await checkIdleAgents(later());
  assert.equal(sent.length,1);
  assert.equal((await listAgentAlerts(id)).unread,1);
});

test("Fim da atividade · erro de push preserva o sininho e inatividade inicial não gera avisos",async t=>{
  const {id}=await setup();
  const { checkIdleAgents, listAgentAlerts, beginAgentRequest, endAgentRequest }=notices();
  await pushDevices(t,id);
  const failed=t.mock.method(lib("notifications"),"sendToUser",async()=>{throw Error("simulado")});
  await checkIdleAgents(later());
  assert.equal((await listAgentAlerts(id)).unread,0);
  const lease=await beginAgentRequest(id);
  await endAgentRequest(id,lease);
  await checkIdleAgents(later());
  assert.equal(failed.mock.callCount(),1);
  assert.equal((await listAgentAlerts(id)).unread,1);
});

async function adsAtChannel(t,extra={}) {
  const api = mockAdsNetwork(t);
  const {id}=await setup();
  const branch=await adsBranch(id);
  const ad=await adsTask(id,{...automaticBrief,...extra,branchId:branch.id});
  await ad.send("account", detectedAccount);
  await refreshAds();
  const wait=await ad.read();
  assert.equal(nextStep(wait.order),"channel");
  return {id,ad,api,wait,branch};
}

test("Excluir ordem Ads · devolve o domínio, arquiva só a pendência pessoal vinculada e impede execução depois", async t=>{
  const {id,ad,wait}=await adsAtChannel(t);
  const {deleteAdsOrder}=lib("ads-delete");
  const payload={cardId:ad.id,version:wait.version,confirmed:true};
  const zone=wait.order.domainZone;
  await assert.rejects(deleteAdsOrder(await user(),payload),{status:404});
  await assert.rejects(deleteAdsOrder(id,{...payload,confirmed:false}),{status:400});
  await assert.rejects(deleteAdsOrder(id,{...payload,version:ad.initial.version}),{status:409});
  assert.deepEqual(await deleteAdsOrder(id,payload),{zone,available:true});
  assert.equal(await prisma.card.findUnique({where:{id:ad.id}}),null);
  assert.ok((await prisma.card.findUnique({where:{id:wait.order.channelTask.cardId}})).archivedAt);
  await assert.rejects(ad.read(),{status:404});
  const domains=lib("ads-domains");
  assert.equal((await domains.listDomains(id)).find(d=>d.zone===zone).state,"available");
  const later=await prisma.$transaction(tx=>domains.reserveDomain(tx,id,"ads-another"));
  assert.equal(later.zone,zone);
  assert.notEqual(later.host,wait.order.domain);
  await assert.rejects(deleteAdsOrder(id,payload),{status:404});
  await domains.assertDomain(id,{id:"ads-another",domain:later.host});
});
test("Excluir ordem Ads · não libera uma reserva em execução e respeita o bloqueio do domínio",async t=>{
  const {id,ad,wait}=await adsAtChannel(t);
  const {deleteAdsOrder}=lib("ads-delete");
  const change=status=>prisma.agentJob.update({where:{cardId:ad.id},data:{status}});
  const remove=async()=>deleteAdsOrder(id,{cardId:ad.id,confirmed:true,version:(await ad.read()).version});
  await change("adsBusy");
  await assert.rejects(remove(),{status:409});
  await change("ads");
  await setDomainEnabled(id,wait.order.domainId,false);
  await repo.completeCard(id,wait.order.channelTask.cardId);
  assert.equal((await remove()).available,false);
  assert.equal((await lib("ads-domains").listDomains(id))[0].state,"blocked");
  assert.equal((await prisma.card.findUnique({where:{id:wait.order.channelTask.cardId}})).archivedAt,null);
});

async function adsAtRun(t,extra={}) {
  const {id,ad,wait,api,branch}=await adsAtChannel(t,extra);
  await repo.completeCard(id,wait.order.channelTask.cardId);
  await refreshAds();
  const identity={cardId:ad.id,customerId:detectedAccount.detectedId,profileNo:detectedAccount.profileNo};
  const order=await ad.send("video",{...identity,confirmed:true,manual:true,videoId:adVideo.videoId});
  assert.equal(nextStep(order.order),"goals");
  const image=await require("sharp")({create:{width:128,height:128,channels:3,background:"black"}}).png().toBuffer();
  api.page.mock.mockImplementation(async()=>({page:published,logo:"data:image/png;base64,"+image.toString("base64")}));
  const tag=t.mock.method(lib("ads-page"),"installPageView",async()=>{});
  const run=lib("ads-run");
  const prepare=async (extra={})=>run.prepareRun(id,{...identity,version:(await ad.read()).version,commercial:true,...extra});
  const call=(action,fields)=>run.executeRun({...identity,...fields,action},"Bearer "+(fields.ticket||fields.runToken));
  const claim=grant=>call("buttonsStart",grant);
  return {id,ad,wait,api,branch,identity,prepare,call,claim,run,order,tag};
}

test("Conector Ads · só a ordem correta resgata e inicia uma vez, sem credenciais no cartão",async t=>{
  const {id,ad,identity,prepare,call,claim,run,order,tag}=await adsAtRun(t);
  assert.equal(order.order.executionRequested,true);
  await assert.rejects(prepare({commercial:false}),{status:400});
  await assert.rejects(prepare({profileNo:"120"}),{status:409});
  await assert.rejects(run.prepareRun(await user(),{...identity,version:order.version,commercial:true}),{status:404});
  const starts=await Promise.allSettled([prepare(),prepare()]);
  const winners=starts.filter(x=>x.status==="fulfilled");
  assert.equal(winners.length,1);
  const grant=winners[0].value;
  assert.equal((await ad.read()).status,"adsBusy");
  assert.ok(!JSON.stringify(await ad.read()).includes(grant.ticket));
  assert.equal((await ad.read()).order.run,undefined);
  await assert.rejects(run.executeRun({...grant,action:"buttonsStart"},""),{status:403});
  for(const extra of [{profileNo:"115"},{customerId:"1234567890"},{ticket:"x".repeat(43)}])
    await assert.rejects(call("buttonsStart",{...grant,...extra}));
  const start=await claim(grant);
  await assert.rejects(claim(grant));
  await assert.rejects(call("start",grant));
  assert.notEqual(start.runToken,grant.ticket);
  assert.equal(start.stage,"both");
  assert.ok(start.plan.logo);
  assert.equal(start.plan.creative.headlines.length,5);
  await assert.rejects(call("start",start));
  await assert.rejects(run.connectorFailed(id,grant));
  const finish={runToken:start.runToken,purchase:"100",pageView:"200",campaignId:"300",status:"PAUSED",pageViewConversionId:"123456789",pageViewLabel:"AbC-D_efG-h12_34-567"};
  await assert.rejects(call("finish",{...finish,pageViewLabel:"<script>"}));
  await assert.rejects(call("finish",{...finish,status:"ENABLED"}));
  await assert.rejects(call("finish",{...finish,pageView:"100"}));
  assert.equal((await call("finish",finish)).ok,true);
  await assert.rejects(call("finish",finish));
  const paused=await ad.read();
  assert.equal(paused.order.campaign.status,"PAUSED");
  assert.equal(paused.order.pageViewInstalled,true);
  assert.equal(tag.mock.callCount(),1);
  assert.deepEqual(tag.mock.calls[0].arguments[1],{conversionId:"123456789",label:"AbC-D_efG-h12_34-567"});
  assert.equal(nextStep(paused.order),"billing");
  assert.equal(paused.status,"ads");
  assert.equal((await ad.card()).completedAt,null);
  await assert.rejects(prepare());
  for(const extra of [{paymentReady:false},{tagsReady:false},{activate:false},{dailyBudget:35}]){
    const pending=await ad.send("billing",{paymentReady:true,tagsReady:true,activate:true,dailyBudget:30,...extra});
    assert.equal(nextStep(pending.order),"billing");
  }
  const approved=await ad.send("billing",{paymentReady:true,tagsReady:true,activate:true,dailyBudget:30});
  assert.equal(nextStep(approved.order),"activate");
  assert.equal(approved.status,"ads");
  await assert.rejects(lib("ads-delete").deleteAdsOrder(id,{cardId:ad.id,confirmed:true,version:approved.version}));
  const activation=await claim(await prepare());
  assert.equal(activation.stage,"activate");
  assert.equal(activation.plan.campaignId,"300");
  assert.ok(activation.plan.logo);
  const proof={...finish,status:"ENABLED",runToken:activation.runToken};
  await assert.rejects(call("finish",{...proof,campaignId:"322"}));
  assert.equal((await call("finish",proof)).ok,true);
  assert.equal((await ad.read()).status,"done");
  assert.equal((await ad.read()).order.campaign.status,"ENABLED");
  assert.ok((await ad.card()).completedAt);
  await assert.rejects(prepare());
});

const autoReceipt = {purchase:"500",pageView:"600",campaignId:"700",status:"PAUSED",pageViewConversionId:"801",pageViewLabel:"Pv_900"};
const autoOptions = {autoActivate:true,dailyBudget:30};
test("Ativação direta · a criação e o PageView antecedem um segundo comprovante na mesma sessão",async t=>{
  const {ad,prepare,claim,call,tag}=await adsAtRun(t,autoOptions);
  const first=await prepare();
  const start=await claim(first);
  assert.equal(start.stage,"both");
  const creation={...autoReceipt,runToken:start.runToken};
  await assert.rejects(call("finish",{...creation,status:"ENABLED"}));
  assert.equal(tag.mock.callCount(),0);
  const {activation}=await call("finish",creation);
  assert.equal(tag.mock.callCount(),1);
  assert.equal(activation.orderId,ad.id);
  assert.equal(activation.customerId,first.customerId);
  assert.match(activation.runToken,/^[\w-]{43}$/);
  assert.notEqual(activation.runToken,start.runToken);
  assert.equal(activation.dailyBudget,30);
  assert.equal(activation.campaignId,"700");
  assert.equal(activation.pageViewLabel,"Pv_900");
  assert.equal(activation.pageViewConversionId,"801");
  const view=await ad.read();
  assert.equal(view.status,"adsBusy");
  assert.equal(view.order.pageViewInstalled,true);
  assert.equal(view.order.campaign.status,"PAUSED");
  assert.equal(view.order.complete.includes("billing"),false);
  assert.equal(view.order.activationApproval,undefined);
  assert.equal(nextStep(view.order),"activate");
  assert.ok(!JSON.stringify(view).includes(activation.runToken));
  await assert.rejects(call("finish",creation));
  const enabled={purchase:"500",pageView:"600",status:"ENABLED",campaignId:"700",runToken:activation.runToken};
  await assert.rejects(call("finish",{...enabled,campaignId:"701"}));
  await assert.rejects(call("finish",{...enabled,status:"PAUSED"}));
  await call("finish",enabled);
  await assert.rejects(call("finish",enabled));
  const done=await ad.read();
  assert.equal(done.status,"done");
  assert.equal(done.order.campaign.status,"ENABLED");
  assert.equal(done.order.complete.includes("billing"),false);
});
test("Ativação direta · sem PageView não ativa, a recuperação reaproveita a mesma campanha",async t=>{
  const {id,ad,prepare,claim,call,tag,run}=await adsAtRun(t,autoOptions);
  tag.mock.mockImplementationOnce(async()=>{throw Error("falha simulada")});
  const start=await claim(await prepare());
  const receipt=await call("finish",{...autoReceipt,runToken:start.runToken});
  assert.equal(receipt.activation,undefined);
  const blocked=await ad.read();
  assert.equal(blocked.status,"ads");
  assert.equal(blocked.order.campaign.status,"PAUSED");
  await assert.rejects(prepare());
  const ready=await run.retryPageView(id,{cardId:ad.id,version:blocked.version});
  assert.equal(ready.order.pageViewInstalled,true);
  assert.equal(nextStep(ready.order),"activate");
  const resumed=await claim(await prepare());
  assert.equal(resumed.stage,"activate");
  assert.equal(resumed.plan.campaignId,"700");
});
test("Ativação direta · ignora sinal de ativação na retomada de uma ordem manual e rejeita orçamento divergente",async t=>{
  const {prepare,claim,call,ad}=await adsAtRun(t);
  const start=await claim(await prepare(autoOptions));
  const result=await call("finish",{...autoReceipt,runToken:start.runToken,autoActivate:true});
  assert.equal(result.activation,undefined);
  assert.equal(nextStep((await ad.read()).order),"billing");
  const {id}=await setup();
  await assert.rejects(adsTask(id,{...automaticBrief,autoActivate:true,dailyBudget:300}),{status:400});
});

test("Conector Ads · recupera a falha antiga de envio sem liberar falha posterior ao início",async t=>{
  const {ad,prepare,call,claim}=await adsAtRun(t);
  const data={...(await ad.read()).order,commercial:true,executionError:true};
  const save=message=>prisma.agentJob.update({where:{cardId:ad.id},data:{options:JSON.stringify(data),message}});
  await save("O Google Ads não confirmou a operação. Confira a conta e o resultado antes de tentar novamente.");
  assert.equal((await ad.read()).order.executionError,true);
  await save("Confira o conector, o perfil e a autorização do Google antes de tentar novamente.");
  assert.equal((await ad.read()).order.executionError,undefined);
  const start=await claim(await prepare());
  assert.equal(start.stage,"both");
});

test("Conector Ads · falha antes do envio permite retomar em outra aba uma única vez",async t=>{
  const {id,ad,prepare,claim,run,call}=await adsAtRun(t);
  const grant=await prepare();
  await assert.rejects(run.connectorFailed(await user(),{...grant,code:"busy"}));
  const attempts=await Promise.allSettled([1,2].map(()=>run.connectorFailed(id,{...grant,code:"unavailable"})));
  assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
  const retry=attempts.find(x=>x.status==="fulfilled").value;
  const view=await ad.read();
  assert.equal(retry.version,view.version);
  assert.ok(retry.retryAfterMs>=2000);
  assert.equal(view.order.executionError,undefined);
  assert.equal(view.status,"ads");
  await assert.rejects(claim(grant));
  const next=await prepare({version:retry.version});
  const start=await claim(next);
  await assert.rejects(run.connectorFailed(id,{...next,code:"uncertain"}));
  assert.equal((await ad.read()).status,"adsBusy");
  await assert.rejects(run.connectorFailed(id,{...next,code:"unavailable"}));
  assert.equal(start.stage,"both");
});

test("Conector Ads · identidade, permissão e erros persistentes de carregamento não disparam novas abas sem limite",async t=>{
  const {id,ad,prepare,claim,run,call}=await adsAtRun(t);
  for (const code of ["identity","authorization"]) {
    const grant=await prepare();
    assert.equal((await run.connectorFailed(id,{...grant,code})).retryAfterMs,undefined);
    assert.equal((await ad.read()).order.executionError,true);
  }
  for(let i=0;i<3;i++){
    const grant=await prepare(),session=grant;
    const result=await run.connectorFailed(id,{...grant,code:"editor"});
    assert.equal(!!result.retryAfterMs,i<2);
    await assert.rejects(claim(session));
  }
  assert.equal((await ad.read()).order.executionError,true);
});

test("Conector Ads · não repete operação sem retorno, expira e revoga autorizações antigas",async t=>{
  const {id,ad,prepare,claim,call,run}=await adsAtRun(t);
  const grant=await prepare();
  const session=grant;
  await run.connectorFailed(id,{...grant,code:"authorization"});
  assert.equal((await ad.read()).order.executionError,true);
  await assert.rejects(claim(session));
  const grant2=await prepare();
  const start=await claim(grant2);
  await call("failed",{runToken:start.runToken});
  const stopped=await ad.read();
  assert.equal(stopped.status,"ads");
  assert.equal(stopped.order.executionError,true);
  await assert.rejects(call("failed",{runToken:start.runToken}));
  const expired=await prepare();
  await prisma.agentJob.update({where:{cardId:ad.id},data:{updatedAt:new Date(Date.now()-660_000)}});
  await assert.rejects(call("buttonsStart",expired));
  await refreshAds();
  assert.equal((await ad.read()).order.executionError,undefined);
  assert.equal((await ad.read()).order.run,undefined);
  await assert.rejects(claim(expired));
  const running=await claim(await prepare());
  await prisma.agentJob.update({where:{cardId:ad.id},data:{updatedAt:new Date(Date.now()-660_000)}});
  await refreshAds();
  assert.equal((await ad.read()).order.executionError,true);
  await assert.rejects(call("failed",{runToken:running.runToken}));
});


test("PageView no Easefy · repete só a instalação e impede ativação com publicação incerta",async t=>{
  const {id,ad,prepare,call,claim,run,tag}=await adsAtRun(t);
  const {runToken}=await claim(await prepare());
  tag.mock.mockImplementationOnce(async()=>{throw Error("sem confirmação");});
  const result={runToken,purchase:"100",pageView:"200",campaignId:"3111",status:"PAUSED",
    pageViewConversionId:"123456789",pageViewLabel:"AbC-D_efG-h12_34-567"};
  await call("finish",result);
  const paused=await ad.read();
  assert.equal(paused.order.executionError,true);
  assert.equal(paused.order.pageViewInstalled,undefined);
  assert.equal(paused.order.campaign.id,"3111");
  const early=await ad.send("billing",{paymentReady:true,tagsReady:true,activate:true,dailyBudget:30});
  assert.equal(nextStep(early.order),"billing");
  assert.equal(early.order.activationApproval,undefined);
  await assert.rejects(prepare());
  const input={cardId:ad.id,version:early.version};
  await assert.rejects(run.retryPageView(await user(),input));
  const ok=await run.retryPageView(id,input);
  assert.equal(ok.order.pageViewInstalled,true);
  assert.equal(ok.order.executionError,undefined);
  assert.equal(nextStep(ok.order),"billing");
  assert.equal(tag.mock.callCount(),2);
  assert.equal(ok.order.campaign.id,"3111");
  await assert.rejects(run.retryPageView(id,{...input,version:ok.version}));
});

test("PageView no Easefy · usa a página vinculada, ID AW e rótulo sem enviar o script ao serviço", async t=>{
  const env=process.env.EASEFY_AQUECIMENTO_API_KEY;
  process.env.EASEFY_AQUECIMENTO_API_KEY="efy_"+"p".repeat(43);
  t.after(()=>{if(env===undefined) delete process.env.EASEFY_AQUECIMENTO_API_KEY; else process.env.EASEFY_AQUECIMENTO_API_KEY=env;});
  const send=lib("ads-page").installPageView;
  const o={domain:"store.exemplo.shop",page:{...adPage,link:"https://store.exemplo.shop/store"}};
  const tag={conversionId:"1234567890",label:"Ab-cD_3"};
  const request=t.mock.method(global,"fetch",async(url,init)=>{
    assert.equal(url,"https://preview.invalid/api/v1/aquecimento/"+o.page.id+"/pageview");
    assert.equal(init.method,"POST");
    const data=JSON.parse(init.body);
    assert.deepEqual(data,{dominio:o.domain,idConversao:"AW-1234567890",rotuloConversao:"Ab-cD_3"});
    return Response.json({id:o.page.id,...data,instalado:true});
  });
  await send(o,tag);
  await assert.rejects(send(o,{...tag,label:"outro/rotulo"}));
  await assert.rejects(send({...o,domain:"outra.shop"},tag));
  assert.equal(request.mock.callCount(),1);
  request.mock.mockImplementationOnce(async()=>Response.json({id:o.page.id,dominio:o.domain,idConversao:"AW-1234567890",rotuloConversao:"outro",instalado:true}));
  await assert.rejects(send(o,tag));
});

test("Fim da atividade · retomadas do AdsPower preservam o ciclo até o trabalho terminar", async t => {
  const { id, ad, prepare, claim, call, run } = await adsAtRun(t);
  const { sent } = await pushDevices(t, id);
  const { checkIdleAgents, listAgentAlerts, beginAgentRequest, endAgentRequest } = notices();
  for (const code of ["busy", "unavailable", "editor"]) {
    const grant = await prepare();
    const retry = await run.connectorFailed(id, { ...grant, code });
    assert.ok(retry.retryAfterMs);
    const { order } = await ad.read();
    assert.ok(order.retryAt);
    await checkIdleAgents(new Date(order.retryAt - 500));
    await checkIdleAgents(new Date(order.retryAt + 5_000));
    assert.equal(sent.length, 0);
    assert.equal((await listAgentAlerts(id)).unread, 0);
  }
  const { runToken } = await claim(await prepare());
  await checkIdleAgents(later());
  assert.equal(sent.length, 0);
  await call("finish", {
    runToken, purchase: "100", pageView: "200", campaignId: "3111", status: "PAUSED",
    pageViewConversionId: "123456789", pageViewLabel: "AbC-D_efG-h12_34-567",
  });
  await Promise.all([checkIdleAgents(later()), checkIdleAgents(later())]);
  assert.equal(sent.length, 1);
  assert.equal((await listAgentAlerts(id)).unread, 1);
  const request = await beginAgentRequest(id);
  await endAgentRequest(id, request);
  await checkIdleAgents(later());
  assert.equal(sent.length, 2);
  assert.notEqual(sent[0].tag, sent[1].tag);
});

test("Fim da atividade · abandono da retomada do AdsPower expira e não segura o aviso de outro administrador", async t => {
  const { id, prepare, run } = await adsAtRun(t);
  const { sent } = await pushDevices(t, id);
  const { id: other } = await setup();
  const { checkIdleAgents, listAgentAlerts, beginAgentRequest, endAgentRequest } = notices();
  const grant = await prepare();
  await run.connectorFailed(id, { ...grant, code: "unavailable" });
  const request = await beginAgentRequest(other);
  await endAgentRequest(other, request);
  await checkIdleAgents(later());
  assert.equal(sent.length, 0);
  assert.equal((await listAgentAlerts(other)).unread, 1);
  await checkIdleAgents(later(120_000));
  await checkIdleAgents(later(180_000));
  assert.equal(sent.length, 1);
  assert.equal((await listAgentAlerts(id)).unread, 1);
});

test("Fim da atividade · abrir e reabrir o perfil sem execução não arma outro aviso", async t => {
  const { id, ad, prepare, claim, run, call } = await adsAtRun(t);
  const { sent } = await pushDevices(t, id);
  const { checkIdleAgents, listAgentAlerts } = notices();
  // O trabalho anterior (inclusive o envio do vídeo) já teve o seu aviso.
  await checkIdleAgents(later());
  assert.equal(sent.length, 1);
  for (const code of ["busy", "editor", "editor", "editor", "editor", "authorization", "identity"]) {
    await ad.read();
    const grant = await prepare();
    await run.connectorFailed(id, { ...grant, code });
    await checkIdleAgents(later(120_000));
    assert.equal(sent.length, 1);
    assert.equal((await listAgentAlerts(id)).unread, 1);
  }
  const { runToken } = await claim(await prepare());
  await checkIdleAgents(later());
  assert.equal(sent.length, 1);
  await call("finish", {
    runToken, purchase: "100", pageView: "200", campaignId: "3111", status: "PAUSED",
    pageViewConversionId: "123456789", pageViewLabel: "AbC-D_efG-h12_34-567",
  });
  await checkIdleAgents(later());
  await checkIdleAgents(later());
  assert.equal(sent.length, 2);
  assert.equal((await listAgentAlerts(id)).unread, 2);
});

test("Fim da atividade · validação rejeitada antes do início não avisa, falha após início avisa uma vez", async t => {
  const { id, prepare, claim, call, api } = await adsAtRun(t);
  const { sent } = await pushDevices(t, id);
  const { checkIdleAgents } = notices();
  await checkIdleAgents(later());
  assert.equal(sent.length, 1);
  const session = await prepare();
  api.page.mock.mockImplementationOnce(async () => ({ page: { link: "" } }));
  await assert.rejects(claim(session));
  await checkIdleAgents(later());
  assert.equal(sent.length, 1);
  const { runToken } = await claim(await prepare());
  await call("failed", { runToken });
  await checkIdleAgents(later());
  await checkIdleAgents(later());
  assert.equal(sent.length, 2);
});

test("Botões · nenhuma chamada do editor e nenhuma publicação antes de confirmar a tag da ordem",async t=>{
  const {ad,call,prepare,tag}=await adsAtRun(t,autoOptions);
  const grant=await prepare();
  for(const action of ["claim","start","script"]) await assert.rejects(call(action,grant));
  const start=await call("buttonsStart",grant);
  assert.ok(!("script" in start));
  assert.equal(start.plan.autoActivate,true);
  assert.equal(start.plan.dailyBudget,30);
  await assert.rejects(call("buttonsStart",grant));
  const runToken=start.runToken;
  const report={...autoReceipt,runToken,status:"ENABLED"};
  await assert.rejects(call("finish",report));
  const goals={purchase:"500",pageView:"600",pageViewLabel:"Pv_900",pageViewConversionId:"801",runToken};
  await assert.rejects(call("buttonsGoals",{...goals,purchase:"600"}));
  await assert.rejects(call("buttonsGoals",{...goals,pageViewLabel:"<tag>"}));
  assert.equal(tag.mock.callCount(),0);
  assert.equal((await call("buttonsGoals",goals)).installed,true);
  assert.deepEqual(tag.mock.calls[0].arguments[1],{conversionId:"801",label:"Pv_900"});
  assert.equal(nextStep((await ad.read()).order),"campaign");
  assert.ok(!JSON.stringify(await ad.read()).includes("Pv_900"));
  await assert.rejects(call("buttonsGoals",goals));
  await assert.rejects(call("finish",{...report,pageView:"777"}));
  await call("finish",report);
  const saved=await ad.read();
  assert.equal(saved.status,"done");
  assert.equal(saved.order.campaign.status,"ENABLED");
  assert.equal(saved.order.complete.filter(s=>s==="goals").length,1);
  assert.equal(saved.order.complete.filter(s=>s==="campaign").length,1);
  assert.equal(saved.order.complete.includes("activate"),true);
  assert.equal(tag.mock.callCount(),1);
});
test("Botões · se o Easefy falhar, nunca libera publicação e deixa o vídeo intacto",async t=>{
  const {ad,call,prepare,tag,order}=await adsAtRun(t,autoOptions);
  tag.mock.mockImplementationOnce(async()=>{throw Error("private-value")});
  const {runToken}=await call("buttonsStart",await prepare());
  const goals={purchase:"500",pageView:"600",pageViewLabel:"Pv_900",pageViewConversionId:"801",runToken};
  await assert.rejects(call("buttonsGoals",goals));
  await assert.rejects(call("finish",{...autoReceipt,runToken,status:"ENABLED"}));
  const v=await ad.read();
  assert.match(v.message,/Easefy/);
  assert.doesNotMatch(JSON.stringify(v),/private-value|Pv_900/);
  assert.equal(v.order.videoId,order.order.videoId);
  assert.equal(v.order.executionError,true);
  assert.equal(v.order.campaign,undefined);
});
test("Botões · PageView bloqueada preserva a ordem e explica por que a campanha não começou", async t=>{
  const {ad,call,prepare,tag}=await adsAtRun(t,autoOptions);
  const {runToken}=await call("buttonsStart",await prepare());
  await call("failed",{runToken,failureCode:"PAGEVIEW_LOCKED"});
  const result=await ad.read();
  assert.match(result.message,/desabilitou.*Secundária/);
  assert.equal(result.order.campaign,undefined);
  assert.equal(tag.mock.callCount(),0);
});
test("Botões · retomada preserva conversões e rótulo, revalida PageView e limita mensagens",async t=>{
  const {ad,call,prepare,tag}=await adsAtRun(t,autoOptions);
  const {runToken}=await call("buttonsStart",await prepare());
  const goals={purchase:"500",pageView:"600",pageViewLabel:"Pv_900",pageViewConversionId:"801",runToken};
  await call("buttonsProgress",{runToken,step:"PAGEVIEW"});
  assert.match((await ad.read()).message,/PageView/);
  await assert.rejects(call("buttonsProgress",{runToken,step:"<script>"}));
  await call("buttonsGoals",goals);
  await call("failed",{runToken,failureCode:"LOGO"});
  assert.match((await ad.read()).message,/logo/i);
  const again=await call("buttonsStart",await prepare());
  assert.equal(again.stage,"campaign");
  await assert.rejects(call("buttonsGoals",{...goals,runToken:again.runToken,purchase:"123"}));
  await assert.rejects(call("finish",{...autoReceipt,runToken:again.runToken,status:"ENABLED"}));
  await call("buttonsGoals",{...goals,runToken:again.runToken});
  assert.equal(tag.mock.callCount(),2);
  await call("failed",{runToken:again.runToken,failureCode:"private-value"});
  assert.doesNotMatch((await ad.read()).message,/private-value/);
});

test("Botões · campanha pausada após instalar PageView prossegue na mesma aba da ordem", async t => {
  const { ad, call, prepare, tag } = await adsAtRun(t, autoOptions);
  const { runToken } = await call("buttonsStart", await prepare());
  const goals = { purchase:"500", pageView:"600", pageViewLabel:"Pv_900", pageViewConversionId:"801", runToken };
  await call("buttonsGoals", goals);
  const { activation } = await call("finish", { ...autoReceipt, runToken, status:"PAUSED" });
  assert.ok(activation?.runToken);
  assert.notEqual(activation.runToken, runToken);
  assert.equal(activation.campaignId, autoReceipt.campaignId);
  assert.equal((await ad.read()).status, "adsBusy");
  await assert.rejects(call("finish", { ...autoReceipt, runToken, status:"ENABLED" }));
  await call("finish", { ...autoReceipt, runToken:activation.runToken, status:"ENABLED" });
  assert.equal((await ad.read()).status, "done");
  assert.equal(tag.mock.callCount(), 1);
});
test("Botões · a espera da página do Easefy mantém a ordem trabalhando", async t => {
  const { ad, call, prepare } = await adsAtRun(t, autoOptions);
  const { runToken } = await call("buttonsStart", await prepare());
  await call("buttonsProgress", {runToken, step:"SITE"});
  const view = await ad.read();
  assert.match(view.message, /Easefy/);
  assert.equal(view.status, "adsBusy");
});

test("Fim da atividade · deduplica somente uma falha consecutiva da mesma etapa no mesmo dia", async t => {
  const { id, claim, prepare, call, ad } = await adsAtRun(t);
  const { sent } = await pushDevices(t, id);
  const { checkIdleAgents, listAgentAlerts, beginAgentRequest, endAgentRequest } = notices();
  const count = async expected => {
    await checkIdleAgents(later());
    assert.equal(sent.length, expected);
    assert.equal((await listAgentAlerts(id)).unread, expected);
  };
  await count(1);
  async function fail(failureCode, expected, parallel = false) {
    const {runToken} = await claim(await prepare());
    if (parallel) {
      const request = await beginAgentRequest(id);
      await endAgentRequest(id, request);
    }
    await call("failed", {runToken, failureCode});
    await count(expected);
  }
  await fail("SITE", 2);
  await fail("SITE", 2);
  await fail("SITE", 3, true);
  await fail("PURCHASE", 4);
  await fail("PURCHASE", 4);
  t.mock.method(lib("time"), "todayKey", () => "2099-12-31");
  await fail("PURCHASE", 5);
  await fail("PURCHASE", 5);
  await claim(await prepare());
  await prisma.agentJob.update({where:{cardId:ad.id},data:{updatedAt:new Date(Date.now()-660_000)}});
  await refreshAds();
  await count(6);
  await fail("PURCHASE", 7);
  const { runToken } = await claim(await prepare());
  await call("finish", { ...autoReceipt, runToken });
  await count(8);
});

test("Fim da atividade · reconferir metas não repete o erro da campanha e concluir avisa", async t => {
  const { id, claim, prepare, call } = await adsAtRun(t, autoOptions);
  const { sent } = await pushDevices(t, id);
  const { checkIdleAgents } = notices();
  await checkIdleAgents(later());
  for (const attempt of [1, 2, 3]) {
    const {runToken} = await claim(await prepare());
    await call("buttonsGoals", {...autoReceipt,runToken});
    if (attempt < 3) await call("failed",{runToken,failureCode:"LOGO"});
    else await call("finish",{...autoReceipt,runToken,status:"ENABLED"});
    await checkIdleAgents(later());
    assert.equal(sent.length, attempt === 3 ? 3 : 2);
  }
});

test("Fim da atividade · retentar a mesma instalação do PageView só volta a avisar na recuperação", async t => {
  const { id, claim, prepare, call, tag, run, ad } = await adsAtRun(t);
  const { sent } = await pushDevices(t, id);
  const { checkIdleAgents } = notices();
  await checkIdleAgents(later());
  const fail = async () => { throw Error("sem confirmação"); };
  tag.mock.mockImplementationOnce(fail, 0);
  tag.mock.mockImplementationOnce(fail, 1);
  const { runToken } = await claim(await prepare());
  await call("finish", { ...autoReceipt, runToken });
  await checkIdleAgents(later());
  assert.equal(sent.length,2);
  for (const expected of [2,3]) {
    const view = await run.retryPageView(id,{cardId:ad.id,version:(await ad.read()).version});
    assert.equal(!!view.order.pageViewInstalled, expected === 3);
    await checkIdleAgents(later());
    assert.equal(sent.length,expected);
  }
});
