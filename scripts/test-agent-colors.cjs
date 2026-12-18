const { test } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");

// Node 24 lê TS, mas não resolve sozinho a importação sem extensão usada pelo Next.
const hook = require("node:module").registerHooks({
  resolve(name, context, next) {
    return next(name === "./agent-offer" ? "./agent-offer.ts" : name, context);
  },
});
const { recommendColors } = require("../src/lib/agent-colors.ts");
hook.deregister();

const url = (buffer, type = "png") => "data:image/" + type + ";base64," + buffer.toString("base64");
const gray = (v) => [v, v, v, 255];
const red = [250, 33, 42, 255];
const clear = [0, 0, 0, 0];

// Uma peça central, com bordas de fundo e tramas sintéticas opcionais.
async function image(id, color, background = gray(255), format = "png") {
  const pixels = Buffer.alloc(64 * 64 * 4);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const inside = x >= 20 && x < 44 && y >= 12 && y < 52;
      const sample = inside ? color : background;
      pixels.set(typeof sample === "function" ? sample(x, y) : sample, 4 * (64 * y + x));
    }
  }
  const bytes = await sharp(pixels, { raw: { width: 64, height: 64, channels: 4 } }).toFormat(format).toBuffer();
  return { id, data: url(bytes, format) };
}

test("uma foto basta e a função não usa nomes de cores nem acessa serviços externos", async (t) => {
  const request = t.mock.method(globalThis, "fetch", () => assert.fail("Requisição inesperada"));
  const only = await image("foto-001", red, clear);
  assert.deepEqual(await recommendColors([only]), { order: [only.id], avatar: only.id, detail: only.id });
  assert.equal(request.mock.callCount(), 0);
});

test("em caso de empate, mantém os dois IDs uma única vez e diversifica avatar e detalhe", async () => {
  const first = await image("a", gray(135), gray(135));
  const second = await image("b", gray(135), gray(135), "webp");
  const result = await recommendColors([first, second]);
  assert.deepEqual(result.order.slice().sort(), ["a", "b"]);
  assert.notEqual(result.avatar, result.detail);
});

test("o produto vermelho se destaca no centro e no avatar, enquanto a trama vence no detalhe", async () => {
  const items = [
    await image("a", red, clear),
    await image("b", gray(80), [0, 255, 30, 255]),
    await image("c", (x) => gray(x % 4 < 2 ? 65 : 200)),
  ];
  const result = await recommendColors(items);
  assert.equal(result.order[1], "a");
  assert.equal(result.avatar, "a");
  assert.equal(result.detail, "c");
  assert.deepEqual(result.order.slice().sort(), ["a", "b", "c"]);
  assert.deepEqual(await recommendColors(Object.freeze(items)), result);
});

test("desconsidera a textura do fundo e respeita os dois centros em um conjunto par", async () => {
  const items = [
    await image("lisa", gray(90), (x) => gray(x % 2 ? 245 : 255)),
    await image("clara", gray(202), clear, "webp"),
    await image("trama", (_, y) => gray(y % 4 ? 100 : 145), clear),
    await image("destaque", red, gray(250), "jpeg"),
  ];
  const result = await recommendColors(items);
  assert.ok([1, 2].includes(result.order.indexOf("destaque")));
  assert.equal(result.detail, "trama");
  assert.deepEqual(result.order.slice().sort(), items.map(({ id }) => id).sort());
});

test("ordena até nove fotos sem repetições e evita agrupar tons muito próximos", async () => {
  const items = [await image("x", red)];
  for (const v of [18, 20, 22, 24, 200, 202, 204, 206]) items.push(await image(String(v), gray(v)));
  const { order } = await recommendColors(items);
  assert.deepEqual(order.slice().sort(), items.map(({ id }) => id).sort());
  assert.equal(order[4], "x");
  for (let i = 1; i < order.length; i++) {
    if (i !== 4 && i !== 5) assert.ok(Math.abs(Number(order[i]) - Number(order[i - 1])) >= 170);
  }
});

test("recusa lotes vazios, excesso de fotos, IDs inválidos e repetidos", async () => {
  const sample = await image("id", gray(110));
  for (const invalid of [
    null, {}, [], [null], ["imagem"], [{}], [sample, sample],
    [{ ...sample, id: "  " }], [{ ...sample, id: " a" }], [{ ...sample, id: 42 }], [{ ...sample, id: "x".repeat(101) }],
    Array.from({ length: 10 }, (_, i) => ({ ...sample, id: String(i) })),
  ]) await assert.rejects(recommendColors(invalid), /foto/i);
});

test("recusa WebP com vários quadros", async () => {
  const pixels = Buffer.concat([Buffer.alloc(32 * 32 * 3, 70), Buffer.alloc(32 * 32 * 3, 180)]);
  const bytes = await sharp(pixels, { raw: { width: 32, height: 64, channels: 3, pageHeight: 32 } })
    .webp({ loop: 0, delay: [120, 120] }).toBuffer();
  await assert.rejects(recommendColors([{ id: "a", data: url(bytes, "webp") }]), /foto/i);
});

test("recusa endereços externos, conteúdo malformado, MIME falso, excesso de bytes e transparência total", async () => {
  const { data } = await image("a", gray(127));
  const blank = await image("b", clear, clear);
  for (const invalid of [
    "", null, 1, "https://example.invalid/foto.png", "data:image/svg+xml;base64,PGc+",
    "data:image/png;base64," + "A".repeat(700 * 1024),
    data.replace("image/png", "image/jpeg"), data + "#", data.slice(0, 50), blank.data,
  ]) {
    await assert.rejects(recommendColors([{ id: "a", data: invalid }]), (error) => {
      assert.match(error.message, /foto|imagem/i);
      assert.doesNotMatch(error.message, /data:|sharp|vips|libpng|https:|base64/i);
      return true;
    });
  }
});

test("limita a área e o comprimento da imagem, mesmo em arquivos comprimidos pequenos", async () => {
  for (const [width, height] of [[4100, 4100], [9000, 2]]) {
    const bytes = await sharp({ create: { width, height, channels: 3, background: "white" } }).png().toBuffer();
    assert.ok(url(bytes).length < 700 * 1024);
    await assert.rejects(recommendColors([{ id: "a", data: url(bytes) }]), /foto/i);
  }
});
