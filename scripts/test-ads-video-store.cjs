// Integration tests against an EMPTY, disposable SQLite database; never uses a user database.
/* eslint-disable @typescript-eslint/no-require-imports -- Este teste roda diretamente em CommonJS pelo Node. */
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
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "onerundred-video-test-"));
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
/* eslint-enable @typescript-eslint/no-require-imports */
sqlite.exec(sql);
sqlite.close();

// Load the actual TS backend (including Prisma) without a web server or a new test dependency.
const modules = new Map();
function load(file) {
  if (!path.extname(file)) file += ".ts";
  if (modules.has(file)) return modules.get(file).exports;
  const entry = { exports: {} };
  modules.set(file, entry);
  const req = createRequire(file);
  const source = fs.readFileSync(file, "utf8").replaceAll("import.meta.url", JSON.stringify(pathToFileURL(file).href));
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function("exports", "require", "module", "__filename", "__dirname", code)(
    entry.exports,
    (p) => {
      if (p === "server-only") return {};
      if (p.startsWith("@/")) return load(path.join(root, "src", p.slice(2)));
      if (p.startsWith(".")) return load(path.resolve(path.dirname(file), p));
      return req(p);
    },
    entry,
    file,
    path.dirname(file),
  );
  return entry.exports;
}
const { prisma } = load(path.join(root, "src/lib/db.ts"));

after(async () => {
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function user(id, role = "admin", active = true) {
  await prisma.user.create({
    data: { id, username: id, name: id, email: id + "@example.invalid", passwordHash: "dummy", role, active },
  });
  return id;
}

const { ensureAgentBoard } = load(path.join(root, "src/lib/agent-board.ts"));
const { saveAdsVideo, readAdsVideo } = load(path.join(root, "src/lib/ads-video-store.ts"));

const mp4 = Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112, 128, 255]);
const denied = (owner, id) => assert.rejects(readAdsVideo(owner, id), { status: 404 });
const save = (id, data = mp4) => prisma.$transaction((tx) => saveAdsVideo(tx, id, data));

async function order(name) {
  const owner = await user(name);
  const board = await ensureAgentBoard(owner);
  const list = await prisma.list.findFirstOrThrow({ where: { boardId: board.id } });
  const id = "ads-" + name;
  await prisma.card.create({
    data: { id, listId: list.id, title: name, scheduledFor: "2026-12-19", agent: { create: { status: "ads" } } },
  });
  return { owner, id };
}

test("o MP4 só é acessível pelo administrador ativo da própria ordem não arquivada", async () => {
  const { owner, id } = await order("owner");
  await denied(owner, id);
  await save(id);
  assert.deepEqual(await readAdsVideo(owner, id), mp4);
  await denied(await user("other"), id);
  await denied(owner, "ads-missing");
  for (const data of [{ active: false }, { active: true, role: "user" }]) {
    await prisma.user.update({ where: { id: owner }, data });
    await denied(owner, id);
  }
  await prisma.user.update({ where: { id: owner }, data: { role: "admin" } });
  await prisma.card.update({ where: { id }, data: { archivedAt: new Date() } });
  await denied(owner, id);
});

test("o vídeo acompanha a transação e é apagado junto com a ordem", async () => {
  const { owner, id } = await order("atomic");
  await assert.rejects(prisma.$transaction(async (tx) => {
    await saveAdsVideo(tx, id, mp4);
    throw new Error("desfazer");
  }), /desfazer/);
  await denied(owner, id);
  await save(id);
  await assert.rejects(save(id, new Uint8Array([10, 55])), { code: "P2002" });
  assert.deepEqual(await readAdsVideo(owner, id), mp4);
  await prisma.card.delete({ where: { id } });
  assert.equal(await prisma.adsVideo.count({ where: { cardId: id } }), 0);
});
