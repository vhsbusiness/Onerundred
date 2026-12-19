// Integrações simuladas. Não carrega .env nem usa rede, contas ou arquivos de mídia reais.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const hook = require("node:module").registerHooks({
  resolve(name, context, next) {
    if (name === "server-only") return { url: "data:text/javascript,export%20{}", shortCircuit: true };
    return next(name === "./errors" ? "./errors.ts" : name, context);
  },
});
const { dnsConfigured, youtubeConfigured, ensureCname, preflightCname, checkYouTube, uploadVideo } = require("../src/lib/ads-assets.ts");
hook.deregister();

const fake = {
  GODADDY_API_KEY: "test-dns-key", GODADDY_API_SECRET: "test-dns-secret",
  YOUTUBE_CLIENT_ID: "test-client", YOUTUBE_CLIENT_SECRET: "test-client-secret", YOUTUBE_REFRESH_TOKEN: "test-refresh",
};
const channelId = "UC" + "y".repeat(22), otherChannel = "UC" + "z".repeat(22);
const videoId = "abc-123_XYZ";
const dns = { domain: "example.test", host: "SALE", target: "shop.example.org." };
const cname = { type: "CNAME", name: "sale", data: "shop.example.org" };
const expected = { host: "sale.example.test", target: cname.data };
const session = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=mock";
const file = {
  title: "Campanha", description: "Coleção", channelId, mimeType: "video/mp4",
  bytes: Buffer.from("000000106674797069736f6d000000000000000c6d6f6f76766964650000000a6d646174abab", "hex"),
};
const video = {
  id: videoId, snippet: { channelId }, contentDetails: { duration: "PT10S" },
  status: { privacyStatus: "unlisted", uploadStatus: "processed", embeddable: true },
};

const originalFetch = global.fetch;
let calls, results;
beforeEach(() => {
  delete process.env.GODADDY_PAT;
  Object.assign(process.env, fake);
  calls = [];
  results = [];
  global.fetch = async (url, init) => {
    calls.push({ url: new URL(url), ...init });
    if (!results.length) throw new Error("Chamada não prevista");
    const result = results.shift();
    if (result instanceof Error) throw result;
    return result instanceof Response ? result : Response.json(result);
  };
});
afterEach(() => {
  global.fetch = originalFetch;
  for (const key of [...Object.keys(fake), "GODADDY_PAT"]) delete process.env[key];
  assert.equal(results.length, 0);
  for (const call of calls) {
    assert.equal(call.redirect, "error");
    assert.equal(call.cache, "no-store");
    assert(call.signal instanceof AbortSignal);
    assert.equal(call.url.protocol, "https:");
    assert(!call.url.href.includes("test-"));
  }
});
function oauth(channels = [{ id: channelId }]) {
  results.push({ access_token: "test-access" }, { items: channels });
}
const location = (url = session) => new Response(null, { headers: { Location: url } });

test("configuração ausente impede uso e nenhum segredo é enviado", async () => {
  assert(dnsConfigured() && youtubeConfigured());
  delete process.env.GODADDY_API_KEY;
  delete process.env.YOUTUBE_CLIENT_SECRET;
  assert(!dnsConfigured() && !youtubeConfigured());
  await assert.rejects(ensureCname(dns), { status: 503 });
  await assert.rejects(checkYouTube({ videoId }), { status: 503 });
  await assert.rejects(uploadVideo(file), { status: 503 });
  assert.equal(calls.length, 0);
});

test("nome, raiz, zona, CNAME circular e destino inválido são rejeitados antes da consulta", async () => {
  for (const invalid of [
    { domain: "example.test/bad" }, { domain: "192.0.2.1" }, { target: "http://example.org/" },
    { target: "127.0.0.1" }, { target: "sale.example.test" }, { target: "x:y" },
    ...["", "@", "*", "example.test.", "other.test", "bad..example.test", "evil-example.test", "a".repeat(64), "-bad"].map(host => ({ host })),
  ]) await assert.rejects(ensureCname({ ...dns, ...invalid }), { status: 400 });
  assert.equal(calls.length, 0);
});

test("GoDaddy acrescenta somente o CNAME relativo e confere o resultado", async () => {
  results.push([{ name: "@", type: "A", data: "192.0.2.1" }], new Response(null, { status: 204 }), [cname]);
  assert.deepEqual(await ensureCname(dns), expected);
  assert.deepEqual(calls.map(c => c.method), ["GET", "PATCH", "GET"]);
  assert.equal(calls[1].url.href, "https://api.godaddy.com/v1/domains/example.test/records");
  assert.equal(calls[1].headers.Authorization, "sso-key test-dns-key:test-dns-secret");
  assert.deepEqual(JSON.parse(calls[1].body), [{ ...cname, ttl: 600 }]);
});

test("CNAME já correto é idempotente e aceita PAT, nomes completos e ponto final", async () => {
  process.env.GODADDY_PAT = "test-pat";
  results.push({ items: [{ ...cname, name: "SALE.example.test.", data: "Shop.Example.Org." }], totalItems: 1, totalPages: 1 });
  assert.deepEqual(await ensureCname({ ...dns, host: expected.host }), expected);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.Authorization, "Bearer test-pat");
});

const v3 = "https://api.godaddy.com/v3/domains/zones/example.test/dns-records";
const full = { domain: dns.domain, host: expected.host };

test("PAT valida a zona e o host completo antes de cobrar, sem ler outros nomes nem escrever", async () => {
  process.env.GODADDY_PAT = "test-pat";
  for (const host of ["SALE", "example.test", "sale.other.test", "sale.example.test/path"]) {
    await assert.rejects(preflightCname({ ...full, host }), { status: 400 });
  }
  assert.equal(calls.length, 0);
  results.push({ items: [], links: [] });
  await preflightCname({ ...full, host: "Sale.Fr.Example.Test." });
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.method, "GET");
  assert.equal(call.headers.Authorization, "Bearer test-pat");
  assert.equal(call.url.origin + call.url.pathname, v3);
  assert.deepEqual(Object.fromEntries(call.url.searchParams), {
    name: "sale.fr", page: "1", pageSize: "100", totalRequired: "true",
  });
});

test("PAT inclui um único CNAME com POST, confere o resultado e jamais usa PUT, PATCH ou DELETE", async () => {
  process.env.GODADDY_PAT = "test-pat";
  const novo = { ...cname, ttl: 600 };
  results.push({ items: [] }, Response.json({ ...novo, recordId: "abc" }, { status: 201 }), { items: [novo], totalPages: 1 });
  assert.deepEqual(await ensureCname(dns), expected);
  assert.deepEqual(calls.map(c => c.method), ["GET", "POST", "GET"]);
  assert.equal(calls[1].url.href, v3);
  assert.deepEqual(JSON.parse(calls[1].body), novo);
  assert(calls.every(c => c.headers.Authorization === "Bearer test-pat"));
});

test("PAT respeita o próximo número de página e detecta conflitos mesmo após um CNAME correto", async () => {
  process.env.GODADDY_PAT = "test-pat";
  for (const meta of [
    { totalPages: 2 },
    { links: [{ rel: "next", href: "/zones/example.test/dns-records?page=2&pageSize=100" }] },
    { totalPages: 2, links: [{ rel: "next", href: v3 + "?name=sale&page=2&pageSize=100" }] },
  ]) {
    results.push({ ...meta, items: [cname] }, { totalPages: 2, items: [{ ...cname, type: "AAAA" }] });
    await assert.rejects(ensureCname(dns), { status: 409 });
    const next = calls.at(-1).url;
    assert.equal(next.searchParams.get("page"), "2");
    assert.equal(next.searchParams.get("name"), "sale");
    assert.equal(next.origin + next.pathname, v3);
  }
  for (const type of ["TXT", "A", "MX", "CNAME"]) {
    results.push({ items: [{ ...cname, type }] });
    await assert.rejects(preflightCname(full), { status: 409 });
  }
  assert(calls.every(c => c.method === "GET"));
});

test("PAT rejeita resposta incompleta, desvio, repetição de página e erro de acesso sem acionar a chave antiga", async () => {
  process.env.GODADDY_PAT = "test-pat";
  for (const result of [
    [], {}, { items: [{}] }, { items: [], totalPages: "2" },
    { items: [cname], links: [{ rel: "next", href: v3 + "?page=1" }] },
    { items: [cname], links: [{ rel: "next", href: "https://externo.test/?page=2" }] },
    new Response("test-pat", { status: 403 }),
  ]) {
    results.push(result);
    await assert.rejects(ensureCname(dns), e => e.status === 502 && !e.message.includes("test-pat"));
  }
  assert.equal(calls.length, 7);
  assert(calls.every(c => c.method === "GET" && c.url.origin + c.url.pathname === v3));
  results.push({ items: [] }, new Response(null, { status: 500 }));
  await assert.rejects(ensureCname(dns), { status: 502 });
  assert.equal(calls.filter(c => c.method === "POST").length, 1);
});

test("preflight mantém a consulta v1 quando apenas o par de chaves antigo está configurado", async () => {
  results.push([], [cname]);
  await preflightCname(full);
  await assert.rejects(preflightCname(full), { status: 409 });
  assert(calls.every(c => c.method === "GET" && c.url.pathname === "/v1/domains/example.test/records"));
});

test("conflito na mesma página ou em página seguinte nunca envia escrita", async () => {
  for (const type of ["A", "AAAA", "CNAME", "TXT", "MX"]) {
    results.push([cname, { ...cname, type, data: "outro.example.test" }]);
    await assert.rejects(ensureCname(dns), { status: 409 });
  }
  results.push(Array.from({ length: 100 }, (_, n) => ({ ...cname, name: "loja" + n })), [{ ...cname, type: "TXT" }]);
  await assert.rejects(ensureCname(dns), { status: 409 });
  assert.equal(calls.at(-1).url.searchParams.get("offset"), "100");
  assert(calls.every(c => c.method === "GET"));
});

test("falha de consulta, resposta incompleta ou inclusão incerta não provoca substituição nem nova tentativa", async () => {
  results.push([{ name: "sale" }]);
  await assert.rejects(ensureCname(dns), { status: 502 });
  results.push(new Response("test-dns-secret", { status: 403 }));
  await assert.rejects(ensureCname(dns), e => e.status === 502 && !e.message.includes("test-dns-secret"));
  results.push([], new Response(null, { status: 204 }), []);
  await assert.rejects(ensureCname(dns), { status: 502 });
  assert.deepEqual(calls.map(c => c.method), ["GET", "GET", "GET", "PATCH", "GET"]);
});

test("YouTube consulta o canal do titular e confirma o vídeo de dez segundos", async () => {
  oauth(); results.push({ items: [video] });
  assert.deepEqual(await checkYouTube({ videoId, channelId }), { videoId, channelId, duration: 10 });
  assert.equal(calls[0].url.href, "https://oauth2.googleapis.com/token");
  assert.equal(calls[0].body.get("grant_type"), "refresh_token");
  assert.equal(calls[1].url.searchParams.get("mine"), "true");
  assert.equal(calls[2].url.searchParams.get("id"), videoId);
  assert.equal(calls[2].headers.Authorization, "Bearer test-access");
  oauth(); results.push({ items: [{ ...video, status: { ...video.status, privacyStatus: "public" } }] });
  assert.equal((await checkYouTube({ videoId })).duration, 10);
});

test("bloqueia ID inválido, titular incorreto, vídeos privados, incompletos e outras durações", async () => {
  await assert.rejects(checkYouTube({ videoId: "https://example.test" }), { status: 400 });
  await assert.rejects(checkYouTube({ videoId, channelId: "outro" }), { status: 400 });
  assert.equal(calls.length, 0);
  oauth();
  await assert.rejects(checkYouTube({ videoId, channelId: otherChannel }), { status: 403 });
  for (const patch of [
    { id: "abc-123_bad" }, { snippet: { channelId: otherChannel } },
    { status: { ...video.status, privacyStatus: "private" } },
    { status: { ...video.status, uploadStatus: "uploaded" } },
    { status: { ...video.status, embeddable: false } },
    ...["PT9S", "PT11S", "PT1M10S", "PT10.01S", "P0D", null].map(duration => ({ contentDetails: { duration } })),
  ]) {
    oauth(); results.push({ items: [{ ...video, ...patch }] });
    await assert.rejects(checkYouTube({ videoId }), e => [403, 409, 422].includes(e.status));
  }
});

test("upload MP4 e WebM não listado, sem notificação nem publicação", async () => {
  const webm = Buffer.from("1a45dfa3874282847765626d18538067565f5650391f43b67501020304", "hex");
  for (const asset of [file, { ...file, bytes: webm, mimeType: "video/webm", synthetic: true }]) {
    oauth(); results.push(location(), video);
    assert.deepEqual(await uploadVideo(asset), { videoId, channelId });
    const [start, put] = calls.slice(-2);
    assert.equal(start.method, "POST");
    assert.equal(start.url.searchParams.get("notifySubscribers"), "false");
    assert.deepEqual(JSON.parse(start.body).status, { privacyStatus: "unlisted", embeddable: true, ...(asset.synthetic && {containsSyntheticMedia:true}) });
    assert.equal(put.method, "PUT");
    assert.equal(put.url.href, session);
    assert.equal(put.headers["Content-Type"], asset.mimeType);
    assert.equal(Number(put.headers["Content-Length"]), asset.bytes.byteLength);
    assert.deepEqual(put.body, asset.bytes);
  }
});

test("rejeita formato, tamanho, metadados e canal ambíguo antes de transferir mídia", async () => {
  for (const patch of [
    { bytes: Buffer.alloc(24 * 1024 * 1024 + 1) }, { bytes: Buffer.alloc(64) }, { bytes: "arquivo" },
    { bytes: file.bytes.subarray(0, -1) }, { bytes: Buffer.from("1a45dfa3874282847765626d1853806701020304", "hex"), mimeType: "video/webm" },
    { mimeType: "video/webm" }, { mimeType: "image/png" }, { channelId: "" },
    { title: " " }, { title: "<>" }, { title: "a".repeat(101) }, { description: "é".repeat(2501) },
  ]) await assert.rejects(uploadVideo({ ...file, ...patch }), { status: 400 });
  assert.equal(calls.length, 0);
  for (const channels of [[], [{ id: otherChannel }], [{ id: channelId }, { id: otherChannel }]]) {
    oauth(channels);
    await assert.rejects(uploadVideo(file), { status: 403 });
  }
  assert(calls.every(c => !c.url.pathname.includes("/upload/")));
});

test("não envia mídia a uma sessão externa nem repete o upload ao perder a confirmação", async () => {
  for (const url of [session.replace("www.googleapis.com", "www.googleapis.com.invalid"), session.replace("https:", "http:"), session.replace("/upload/", "/other/")]) {
    oauth(); results.push(location(url));
    await assert.rejects(uploadVideo(file), { status: 502 });
  }
  assert(!calls.some(c => c.method === "PUT"));
  oauth(); results.push(location(), new Error("test-access"));
  await assert.rejects(uploadVideo(file), e => e.status === 502 && !e.message.includes("test-access"));
  assert.equal(calls.filter(c => c.method === "PUT").length, 1);
});
