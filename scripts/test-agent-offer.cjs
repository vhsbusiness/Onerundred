// O cliente nunca usa configurações reais ou tráfego de rede nestes testes.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { parseOffer, prepareOffer, easefyConfigured, OfferInputError, OfferUncertainError } = require("../src/lib/agent-offer.ts");

const token = "efy_" + "x".repeat(43);
const host = "https://easefy.example.test";
const originalFetch = global.fetch;
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";
const pedido = { title: "Jaqueta", country: "de", version: "3", gender: "feminino", images: [png, png, jpeg] };

beforeEach(() => {
  process.env.EASEFY_URL = host + "/";
  process.env.EASEFY_API_KEY = token;
  global.fetch = async () => { throw Error("Sem resposta simulada"); };
});
afterEach(() => {
  global.fetch = originalFetch;
  delete process.env.EASEFY_URL;
  delete process.env.EASEFY_API_KEY;
});

test("interpreta pedidos em português e instruções em Markdown, preservando o nome", () => {
  assert.deepEqual(parseOffer("Criar oferta da Jaqueta Nike para a Alemanha", "Easefy 3 • Feminino"), {
    title: "Jaqueta Nike", country: "de", gender: "feminino", version: "3",
  });
  assert.deepEqual(parseOffer("Montar oferta", "- **Produto:** Polo de algodão\n- País: Suíça\n- Versão: 2"), {
    title: "Polo de algodão", country: "ch", gender: "masculino", version: "2",
  });
  assert.equal(parseOffer("Criar oferta: Polo", "País: de").country, "de");
  assert.equal(parseOffer("Oferta de calças", "Para o Reino Unido, versão Respondify").version, "respondify");
  assert.equal(parseOffer("Oferta de calças", "Para o Reino Unido, versão Respondify").country, "uk");
  assert.equal(parseOffer("Oferta: Tênis • Japão", "Aquecimento").country, "jp");
  assert.equal(parseOffer("Oferta: Tênis • Japão", "Aquecimento").version, "aquecimento");
  assert.equal(parseOffer("Oferta: Casaco de aquecimento", "Mercado: AU").version, "1");
  assert.equal(parseOffer("Oferta de camisas para o Japão", "Gênero: masculino").country, "jp");
  assert.equal(parseOffer("Vestido - FR", "V2").country, "fr");
  assert.equal(parseOffer("Vestido - FR", "V2").title, "Vestido");
  assert.equal(parseOffer("Camiseta / UK", "V2").country, "uk");
  assert.equal(parseOffer("Camisa", "País: Áustria").country, "at");
});

test("não deduz país de preposição, URL ou mercados conflitantes", () => {
  assert.equal(parseOffer("Tênis de corrida", "https://site.test/de/alemanha").country, "");
  assert.equal(parseOffer("Tênis", "De preferência sem logotipo").country, "");
  assert.equal(parseOffer("https://site.test/uk/reino-unido", "").country, "");
  assert.equal(parseOffer("Tênis", "https://site.test/de/alemanha\nDe couro, de marca.").country, "");
  assert.equal(parseOffer("Camisa de algodão", "Alemanha e França").country, "");
  assert.equal(parseOffer("Jaqueta", "País: BR").country, "");
});

test("exige origem HTTPS fixa e chave bem formada", async () => {
  assert.ok(easefyConfigured());
  for (const invalid of ["", "http://host.test", host + "/outra-rota", host + "?x", "https://login@host.test", "not a host"]) {
    process.env.EASEFY_URL = invalid;
    assert.equal(easefyConfigured(), false);
    await assert.rejects(prepareOffer(pedido), OfferInputError);
  }
  process.env.EASEFY_URL = host;
  process.env.EASEFY_API_KEY = "invalida";
  assert.equal(easefyConfigured(), false);
});

test("recusa fotos inválidas, URLs e campos fora do catálogo antes de chamar Easefy", async () => {
  let calls = 0;
  global.fetch = async () => { calls++; return Response.json({}); };
  for (const invalid of [
    { images: [] }, { images: [png] }, { images: Array(22).fill(png) },
    { images: [png, "https://site.test/product.png"] },
    { images: [png, "data:image/png;base64,QUJD"] },
    { images: [png, "data:image/gif;base64,R0lGODlh"] },
    { title: " " }, { title: "x".repeat(501) }, { gender: "qualquer" },
    { country: "br" }, { version: "bolsas" },
  ]) await assert.rejects(prepareOffer({ ...pedido, ...invalid }), OfferInputError);
  assert.equal(calls, 0);
});

test("monta o formulário de rascunho e devolve apenas o link confiável de revisão", async () => {
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return Response.json({ id: "of123", slug: "jaqueta-2", status: "confirmar", url: "https://untrusted.test" });
  };
  assert.deepEqual(await prepareOffer(pedido), { id: "of123", url: host + "/ofertas/jaqueta-2/confirmar" });
  assert.equal(calls.length, 1);
  const { url, options } = calls[0];
  assert.equal(url, host + "/api/v1/ofertas");
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.equal(new Headers(options.headers).get("Authorization"), "Bearer " + token);
  assert.equal(options.body.get("titulo"), "Jaqueta");
  assert.equal(options.body.get("pais"), "de");
  assert.equal(options.body.get("genero"), "feminino");
  assert.equal(options.body.get("versao"), "3");
  assert.deepEqual(options.body.getAll("fotos").map(f => f.type), ["image/png", "image/png"]);
  assert.deepEqual(options.body.getAll("fotoBrinde").map(f => f.type), ["image/jpeg"]);
});

test("falhas de validação não expõem corpo nem credenciais", async () => {
  for (const status of [400, 401, 402, 403, 413, 429]) {
    global.fetch = async () => Response.json({ erro: token }, { status });
    await assert.rejects(prepareOffer(pedido), e => e instanceof OfferInputError && !e.message.includes(token));
  }
});

test("resultado incerto nunca gera outra tentativa automática", async () => {
  for (const response of [
    () => { throw Error(token); },
    () => Response.json({ erro: token }, { status: 503 }),
    () => Response.json({ status: "confirmar", id: "x", slug: "../outra-rota" }),
    () => Response.json({ id: "x", slug: "x", status: "gerando" }),
    () => new Response("não é JSON"),
  ]) {
    let count = 0;
    global.fetch = async () => { count++; return response(); };
    await assert.rejects(prepareOffer(pedido), e => e instanceof OfferUncertainError && !e.message.includes(token));
    assert.equal(count, 1);
  }
});
