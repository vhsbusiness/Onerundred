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
