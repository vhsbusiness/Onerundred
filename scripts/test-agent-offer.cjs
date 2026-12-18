// O cliente nunca usa configurações reais ou tráfego de rede nestes testes.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { parseOffer, prepareOffer, getOfferProgress, getOfferMaterial, generateOffer, easefyConfigured, OfferInputError, OfferUncertainError } =
  require("../src/lib/agent-offer.ts");

const token = "efy_" + "x".repeat(43);
const host = "https://easefy.example.test";
const originalFetch = global.fetch;
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";
const pedido = { title: "Jaqueta", material: " 100% wool ", country: "de", version: "3", gender: "feminino", images: [png, png, jpeg] };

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
    ...[undefined, null, 1, " ", "\n", "wool\nsilk", "wool\0", "x".repeat(1001)].map(material => ({ material })),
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
  assert.equal(options.body.get("material"), "100% wool");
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

const review = host + "/ofertas/jaqueta-2/confirmar";
const identity = { id: "ef-123", slug: "jaqueta-2" };
const list = { itens: [identity], proximoOffset: null };
const ficha = {
  peca: "jacket", pecaPlural: "jackets", brinde: "watch", material: "wool",
  categoria: "outerwear", tipoBrinde: null, marca: "Exemplo",
  cores: [{ nome: "Blau", nomeIngles: "Blue", hex: "#0000ff", extra: token }],
  imagemPrincipal2: true, copy: { texto: token }, pecaIdioma: "ジャケット", materialIdioma: "ウール",
};
const detail = { ...identity, idioma: "de", status: "RASCUNHO", imagens: [], ficha };

function simulate(...data) {
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, ...options });
    const next = data.shift();
    return typeof next === "function" ? next() : Response.json(next);
  };
  return calls;
}

test("consulta o slug exato e o progresso sem baixar imagens nem executar ações", async () => {
  const imagens = ["gerada", "gerada", "erro", "cancelada", "pendente"].map(status => ({ status, url: token }));
  const calls = simulate(list, { ...detail, status: "GERANDO", imagens });
  const progress = await getOfferProgress(review);
  assert.deepEqual(calls.map(({ url }) => url), [
    host + "/api/v1/ofertas?slug=jaqueta-2&limite=1",
    host + "/api/v1/ofertas/ef-123",
  ]);
  for (const call of calls) {
    assert.equal(call.method, "GET");
    assert.equal(call.cache, "no-store");
    assert.equal(call.redirect, "error");
    assert.equal(call.headers.Authorization, "Bearer " + token);
  }
  assert.equal(progress.id, identity.id);
  assert.equal(progress.status, "GERANDO");
  assert.equal(progress.material, "wool");
  assert.deepEqual([progress.total, progress.ready, progress.failed], [5, 2, 2]);
  assert.ok(!JSON.stringify(progress).includes(token));
  await assert.rejects(generateOffer(progress, "wool"), OfferInputError);
  assert.equal(calls.length, 2);
});

test("rejeita URL, slug, ID, estado e resposta incompatíveis antes de gerar", async () => {
  const calls = simulate();
  for (const url of [review.replace(host, "https://outro.test"), host + "/ofertas/a%2Fb/confirmar", host + "/fora"])
    await assert.rejects(getOfferProgress(url), OfferInputError);
  await assert.rejects(getOfferMaterial("../outra"), OfferInputError);
  assert.equal(calls.length, 0);
  for (const response of [
    [{ ...list, itens: [] }],
    [{ ...list, itens: [{ ...identity, slug: "outra" }] }],
    [{ ...list, itens: [{ ...identity, id: "../outra" }] }],
    [{ ...list, proximoOffset: 1 }],
    [list, { ...detail, id: "outra" }],
    [list, { ...detail, slug: "outra" }],
    [list, { ...detail, status: "novo" }],
    [list, { ...detail, imagens: [null] }],
    [list, () => Response.json({ erro: token }, { status: 403 })],
    [list, () => new Response("x".repeat(1024 * 1024 + 1))],
    [list, () => { throw Error(token); }],
  ]) {
    const requests = simulate(...response);
    await assert.rejects(getOfferProgress(review), err => err instanceof OfferInputError && !err.message.includes(token));
    assert.ok(requests.every(call => call.method === "GET"));
  }
});

test("conta o resultado final e nunca reabre a geração em ofertas processadas", async () => {
  for (const status of ["APROVANDO", "MONTADO", "CANCELADA"]) {
    const calls = simulate(list, { ...detail, status, imagens: [{ status: "gerada" }] });
    const progress = await getOfferProgress(review);
    assert.equal(progress.status, status);
    assert.equal(progress.ready, 1);
    assert.equal(progress.ficha, null);
    await assert.rejects(generateOffer(progress, "wool"), OfferInputError);
    assert.equal(calls.length, 2);
  }
});

test("consulta material por ID sem transferir as fotos originais", async () => {
  const calls = simulate(detail, { ...detail, ficha: { material: null } }, { ...detail, id: "outra" });
  assert.equal(await getOfferMaterial(identity.id), "wool");
  assert.equal(await getOfferMaterial(identity.id), "");
  await assert.rejects(getOfferMaterial(identity.id), OfferInputError);
  assert.ok(calls.every(call => call.url === host + "/api/v1/ofertas/ef-123" && call.method === "GET"));
});

test("envia só campos permitidos e material revisado na confirmação única", async () => {
  const calls = simulate(list, detail, { ...identity, status: "gerando" });
  const progress = await getOfferProgress(review);
  await generateOffer(progress, " 100% cotton ");
  assert.equal(calls.length, 3);
  const request = calls[2];
  assert.equal(request.url, host + "/api/v1/ofertas/ef-123/gerar");
  assert.equal(request.method, "POST");
  assert.equal(request.headers.Authorization, "Bearer " + token);
  assert.equal(request.headers["Content-Type"], "application/json");
  assert.equal(request.redirect, "error");
  assert.deepEqual(JSON.parse(request.body), {
    peca: "jacket", pecaPlural: "jackets", material: "100% cotton", brinde: "watch",
    categoria: "outerwear", marca: "Exemplo", cores: [{ nome: "Blau", nomeIngles: "Blue", hex: "#0000ff" }],
  });
});

test("preserva campos japoneses e limpa tradução antiga ao mudar o material", async () => {
  for (const material of ["wool", "cotton"]) {
    const calls = simulate(list, { ...detail, idioma: "ja" }, { ...identity, status: "gerando" });
    await generateOffer(await getOfferProgress(review), material);
    const body = JSON.parse(calls[2].body);
    assert.equal(body.pecaIdioma, ficha.pecaIdioma);
    assert.equal(body.materialIdioma, material === "wool" ? ficha.materialIdioma : "");
  }
});

test("a ficha incompleta ou o material ausente requerem revisão e nunca geram POST", async () => {
  for (const fields of [
    { peca: "" }, { brinde: undefined }, { pecaPlural: " " }, { cores: [] },
    { cores: [{ nome: "Azul" }] }, { cores: [{ nomeIngles: "Blue", hex: "ZZ" }] },
  ]) {
    const calls = simulate(list, { ...detail, ficha: { ...ficha, ...fields } });
    const progress = await getOfferProgress(review);
    await assert.rejects(generateOffer(progress, "wool"), err => err instanceof OfferInputError && /Easefy/.test(err.message));
    assert.equal(calls.length, 2);
  }
  const calls = simulate(list, detail);
  const progress = await getOfferProgress(review);
  await assert.rejects(generateOffer(progress, " "), OfferInputError);
  assert.equal(calls.length, 2);
});

test("recusa definitiva ou resultado incerto de geração nunca repetem o POST", async () => {
  for (const [response, ErrorType] of [
    ...[400, 401, 402, 403, 404, 409, 429].map(status => [() => Response.json({ erro: token }, { status }), OfferInputError]),
    [() => { throw Error(token); }, OfferUncertainError],
    [() => Response.json({ erro: token }, { status: 503 }), OfferUncertainError],
    [{ ...identity, status: "confirmar" }, OfferUncertainError],
    [{ ...identity, status: "gerando", id: "outro" }, OfferUncertainError],
    [{ ...identity, status: "gerando", slug: "outro" }, OfferUncertainError],
  ]) {
    const calls = simulate(list, detail, response);
    const progress = await getOfferProgress(review);
    await assert.rejects(generateOffer(progress, "wool"), err => err instanceof ErrorType && !err.message.includes(token));
    assert.equal(calls.length, 3);
  }
});
