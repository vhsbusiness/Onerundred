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
const { personalKeyRequest } = lib("board-scope");
const { inviteToBoard } = lib("sharing");
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const originalFetch = global.fetch;
const orders = [];
let ambiguous = false;
process.env.EASEFY_URL = "https://preview.invalid";
process.env.EASEFY_API_KEY = "efy_" + "a".repeat(43);
// Intercept every call in this disposable Node process, including failures.
global.fetch = async (url, options) => {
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
  const result = await detail();
  assert.equal(result.status, "done");
  assert.equal(result.url, "https://preview.invalid/ofertas/oferta-1/confirmar");
  assert.equal((await repo.getCard(cardId, id)).listId, board.lists[2].id);
  assert.equal(orders.length, 1);
  await assert.rejects(act(run));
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
    "done",
  );
  assert.equal((await second.act({ action: "reset", confirmed: true })).status, "draft");
  ambiguous = false;
});
