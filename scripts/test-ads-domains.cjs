// Integration tests against an EMPTY, disposable SQLite database; never uses a user database.
/* eslint-disable @typescript-eslint/no-require-imports -- Este teste roda diretamente em CommonJS pelo Node. */
const { test, after } = require("node:test");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createRequire } = require("node:module");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "onerundred-domains-test-"));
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
const { listDomains, addDomains, reserveDomain, setDomainEnabled, assertDomain, useDomain } =
  load(path.join(root, "src/lib/ads-domains.ts"));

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
const reserve = (id, order) => prisma.$transaction((tx) => reserveDomain(tx, id, order));
const use = (id, order) => prisma.$transaction((tx) => useDomain(tx, id, order));
const rejects = (operation, status = 409) => assert.rejects(operation, { status });

test("somente o administrador ativo titular pode ler, reservar, usar ou bloquear a zona", async () => {
  const owner = await user("owner"), other = await user("other");
  const [domain] = await addDomains(owner, "store.com.br");
  for (const id of ["missing", await user("member", "user"), await user("disabled", "admin", false)]) {
    await rejects(listDomains(id), 403);
    await rejects(addDomains(id, "store.com.br"), 403);
    await rejects(reserve(id, "ads-ignore"), 403);
    await rejects(setDomainEnabled(id, domain.id, false), 403);
    await rejects(use(id, "ads-ignore"), 403);
  }
  assert.deepEqual(await listDomains(other), []);
  await rejects(addDomains(other, ["other.com", domain.zone]));
  assert.deepEqual(await listDomains(other), []);
  await rejects(setDomainEnabled(other, domain.id, false), 404);
  await rejects(reserve(other, "ads-ignore"));
  const { host } = await reserve(owner, "ads-first");
  await rejects(assertDomain(other, { id: "ads-first", domain: host }));
  await rejects(use(other, "ads-first"));
  assert.equal((await listDomains(owner))[0].state, "reserved");
});

test("valida o lote inteiro antes de cadastrar e rejeita subdomínios e sufixos públicos e privados", async () => {
  const id = await user("validation");
  for (const bad of ["https://loja.com", "loja.com/", "loja.com:80", "loja.com.", "www.loja.com",
    "github.io", "bob.github.io", "com.br", "127.0.0.1", "loja.test", "-loja.com", "loja..com", "a".repeat(64) + ".com",
    "www@loja.com", "host\nloja.com", null, 1]) {
    await rejects(addDomains(id, ["valid.com", bad]), 400);
  }
  await rejects(addDomains(id, "store.loja.shop"), 400);
  await rejects(addDomains(id, "loja.shop/store"), 400);
  await rejects(addDomains(id, ["a".repeat(63), "b".repeat(63), "c".repeat(63), "d".repeat(52), "shop"].join(".")), 400);
  await rejects(addDomains(id, "\n\r\n"), 400);
  await rejects(addDomains(id, Array(101).fill("valid.com")), 400);
  assert.deepEqual(await listDomains(id), []);
  const items = await addDomains(id, "  Loja.Com.br \r\n\nloja.com.br\n my-store.co.uk ");
  assert.deepEqual(items.map((d) => d.host).sort(), ["loja.com.br", "my-store.co.uk"]);
  assert.ok(items.every(d => d.id && d.host === d.zone && d.state === "available" && !d.orderId));
  assert.deepEqual(await addDomains(id, ["loja.com.br"]), items);
  assert.deepEqual(await listDomains(id), items);
});

test("sorteia entre os disponíveis e mantém domínio e prefixo após a reserva mesmo ao repetir o cadastro", async t => {
  const id = await user("selection");
  const [first, second, third] = await addDomains(id, ["um.shop", "dois.shop", "tres.shop"]);
  await setDomainEnabled(id, first.id, false);
  await assert.rejects(prisma.$transaction(async (tx) => {
    await reserveDomain(tx, id, "ads-rollback");
    throw new Error("rollback");
  }), /rollback/);
  assert.deepEqual((await listDomains(id)).map((d) => d.state), ["blocked", "available", "available"]);
  const pick = t.mock.method(crypto, "randomInt", max => max - 1);
  const chosen = await reserve(id, "ads-random");
  assert.deepEqual(pick.mock.calls.map(c => c.arguments[0]), [2, 7]);
  assert.deepEqual(chosen, { id: third.id, zone: third.zone, host: "news." + third.zone });
  pick.mock.mockImplementation(() => 0);
  assert.deepEqual(await reserve(id, "ads-random"), chosen);
  assert.equal(pick.mock.callCount(), 2);
  const saved = (await addDomains(id, third.zone)).find(d => d.id === third.id);
  assert.deepEqual(saved, { ...chosen, orderId: "ads-random", state: "reserved" });
  await setDomainEnabled(id, first.id, true);
  assert.equal((await reserve(id, "ads-next")).id, first.id);
  assert.equal((await reserve(id, "ads-final")).id, second.id);
  await rejects(reserve(id, "ads-full"));
});

test("os sete prefixos são elegíveis para a reserva de um domínio comprado", async t => {
  const id = await user("prefixes");
  const prefixes = ["store", "shop", "app", "buy", "learn", "now", "news"];
  const pick = t.mock.method(crypto, "randomInt", () => 0);
  for (const [index, prefix] of prefixes.entries()) {
    const zone = "loja-" + index + ".shop";
    await addDomains(id, zone);
    pick.mock.mockImplementation(max => max === prefixes.length ? index : 0);
    const selected = await reserve(id, "ads-prefix-" + index);
    assert.equal(selected.zone, zone);
    assert.equal(selected.host, prefix + "." + zone);
  }
});

test("ordens simultâneas disputando uma única zona nunca recebem a mesma reserva", async () => {
  const id = await user("concurrent");
  const [domain] = await addDomains(id, "concurrent.com");
  const results = await Promise.allSettled([reserve(id, "ads-a"), reserve(id, "ads-b")]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.status, 409);
  const [reserved] = await listDomains(id);
  assert.equal(reserved.state, "reserved");
  assert.equal(reserved.id, domain.id);
  assert.equal(reserved.host, results.find(r => r.status === "fulfilled").value.host);
  assert.match(reserved.host, /^(store|shop|app|buy|learn|now|news)\.concurrent\.com$/);
  assert.equal(reserved.orderId, results[0].status === "fulfilled" ? "ads-a" : "ads-b");
});

test("a ordem e a página precisam do host e da zona exatos da reserva antes de qualquer efeito externo", async () => {
  const id = await user("origin");
  const [domain] = await addDomains(id, "exemplo.com.br");
  const order = { id: "ads-origin", domain: domain.host, domainId: domain.id, domainZone: domain.zone };
  await rejects(assertDomain(id, order));
  order.domain = (await reserve(id, order.id)).host;
  const prefix = order.domain.split(".")[0];
  await assertDomain(id, order);
  await assertDomain(id, { ...order, page: { host: prefix, zone: domain.zone } });
  for (const changed of [
    { id: "ads-other" }, { domainId: "other" }, { domain: "outro.exemplo.com.br" }, { domainZone: "com.br" },
    { domain: domain.zone }, { page: { host: prefix + ".exemplo", zone: "com.br" } },
    { page: { host: "outro", zone: domain.zone } }, { page: { host: [prefix], zone: domain.zone } }, { page: null },
  ]) await rejects(assertDomain(id, { ...order, ...changed }));
});

test("bloqueio respeita operação em curso e nunca libera zona reservada ou usada", async () => {
  const id = await user("blocked");
  const [domain] = await addDomains(id, "owned.com");
  const order = { id: "ads-lock", domain: domain.host };
  const board = await prisma.board.create({
    data: { userId: id, type: "agents", name: "Teste", lists: { create: { name: "Fila" } } }, include: { lists: true },
  });
  await prisma.card.create({
    data: { id: order.id, listId: board.lists[0].id, title: "Teste", scheduledFor: "2026-12-19",
      agent: { create: { status: "adsBusy" } } },
  });
  order.domain = (await reserve(id, order.id)).host;
  await rejects(setDomainEnabled(id, domain.id, false));
  const where = { cardId: order.id };
  const job = await prisma.agentJob.update({ where, data: { status: "ads" } });
  for (const state of ["reserved", "used"]) {
    const [blocked] = await setDomainEnabled(id, domain.id, false);
    assert.equal(blocked.state, "blocked");
    assert.equal(blocked.host, order.domain);
    assert.equal(blocked.orderId, order.id);
    assert.deepEqual(await addDomains(id, domain.zone), [blocked]);
    await rejects(use(id, order.id));
    await rejects(assertDomain(id, order));
    await rejects(reserve(id, order.id));
    const [restored] = await setDomainEnabled(id, domain.id, true);
    assert.equal(restored.state, state);
    assert.equal(restored.host, order.domain);
    assert.equal(restored.orderId, order.id);
    await assertDomain(id, order);
    await rejects(reserve(id, "ads-steal"));
    await use(id, order.id);
  }
  assert.deepEqual((await prisma.agentJob.findUniqueOrThrow({ where })).updatedAt, job.updatedAt);
  await prisma.card.delete({ where: { id: order.id } });
  assert.equal((await listDomains(id))[0].state, "used");
  await rejects(reserve(id, "ads-released"));
});
