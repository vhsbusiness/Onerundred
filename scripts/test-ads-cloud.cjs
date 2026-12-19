// Chave efêmera local e transporte simulado. Não carrega o .env nem chama o Google.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, verify } = require("node:crypto");

const hook = require("node:module").registerHooks({
  resolve(name, context, next) {
    if (name === "server-only") return { url: "data:text/javascript,export%20{}", shortCircuit: true };
    return next(name === "./errors" ? "./errors.ts" : name, context);
  },
});
const { cloudConfigured, generateVideo } = require("../src/lib/ads-cloud.ts");
hook.deregister();

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const fake = {
  GOOGLE_CLOUD_PROJECT: "ads-testing",
  GOOGLE_CLOUD_CLIENT_EMAIL: "video-creator@ads-testing.iam.gserviceaccount.com",
  GOOGLE_CLOUD_PRIVATE_KEY: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};
const oauth = { access_token: "test-access", token_type: "Bearer", expires_in: 3600 };
const bytes = Buffer.from("000000106674797069736f6d000000000000000c6d6f6f76766964650000000a6d646174abab", "hex");
const video = { type: "video", mime_type: "video/mp4", data: bytes.toString("base64") };
const completed = (...content) => ({
  status: "completed",
  steps: [{ type: "thought", summary: [] }, { type: "model_output", content }],
});
const originalFetch = global.fetch;
let calls, results;
beforeEach(() => {
  Object.assign(process.env, fake);
  calls = [];
  results = [];
  global.fetch = async (url, init) => {
    calls.push({ url, ...init });
    const result = results.shift();
    if (!result) throw new Error("Chamada não prevista");
    if (result instanceof Error) throw result;
    return result instanceof Response ? result : Response.json(result);
  };
});
afterEach(() => {
  global.fetch = originalFetch;
  for (const name of Object.keys(fake)) delete process.env[name];
});

test("fica desativado sem configuração válida da conta de serviço do mesmo projeto", async () => {
  assert.equal(cloudConfigured(), true);
  for (const field of Object.keys(fake)) {
    delete process.env[field];
    assert.equal(cloudConfigured(), false);
    await assert.rejects(generateVideo("Teste"), { status: 503 });
    process.env[field] = fake[field];
  }
  for (const entry of [
    { GOOGLE_CLOUD_PROJECT: "ads-testing/../other" },
    { GOOGLE_CLOUD_CLIENT_EMAIL: "video-creator@some-other.iam.gserviceaccount.com" },
    { GOOGLE_CLOUD_CLIENT_EMAIL: "somebody@example.org" },
    { GOOGLE_CLOUD_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\ninvalid\n-----END PRIVATE KEY-----" },
  ]) {
    Object.assign(process.env, fake, entry);
    assert.equal(cloudConfigured(), false);
    await assert.rejects(generateVideo("Teste"), { status: 503 });
  }
  assert.equal(calls.length, 0);
});

test("rejeita o roteiro inválido antes de solicitar autenticação", async () => {
  for (const prompt of [null, "\n  ", "a\0b", "x".repeat(8001)]) {
    await assert.rejects(generateVideo(prompt), { status: 400 });
  }
  assert.equal(calls.length, 0);
});

test("autentica e pede uma vez ao Omni vídeo vertical 9:16 de 10s 720p apenas por texto, sem armazenamento", async () => {
  process.env.GOOGLE_CLOUD_PRIVATE_KEY = fake.GOOGLE_CLOUD_PRIVATE_KEY.replaceAll("\n", "\\n");
  assert.equal(cloudConfigured(), true);
  results.push(oauth, completed(video));
  const result = await generateVideo("  Coleção de verão  ");
  assert.equal(result.mimeType, "video/mp4");
  assert.ok(result.bytes instanceof Uint8Array);
  assert.deepEqual(Buffer.from(result.bytes), bytes);
  assert.equal(calls.length, 2);
  const [token, request] = calls;
  for (const call of calls) {
    assert.equal(call.method, "POST");
    assert.equal(call.redirect, "error");
    assert.equal(call.cache, "no-store");
    assert.ok(call.signal instanceof AbortSignal);
  }
  assert.equal(token.url, "https://oauth2.googleapis.com/token");
  assert.equal(token.body.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
  const [head, claims, signature] = token.body.get("assertion").split(".");
  assert.ok(verify("RSA-SHA256", Buffer.from(head + "." + claims), keys.publicKey, Buffer.from(signature, "base64url")));
  assert.deepEqual(JSON.parse(Buffer.from(head, "base64url")), { alg: "RS256", typ: "JWT" });
  const payload = JSON.parse(Buffer.from(claims, "base64url"));
  assert.equal(payload.iss, fake.GOOGLE_CLOUD_CLIENT_EMAIL);
  assert.equal(payload.scope, "https://www.googleapis.com/auth/cloud-platform");
  assert.equal(payload.aud, token.url);
  assert.equal(payload.sub, undefined);
  assert.equal(payload.exp - payload.iat, 600);
  assert.equal(request.url, "https://aiplatform.googleapis.com/v1beta1/projects/ads-testing/locations/global/interactions");
  assert.equal(request.headers.Authorization, "Bearer " + oauth.access_token);
  assert.deepEqual(JSON.parse(request.body), {
    model: "gemini-omni-1.2-flash", store: false,
    input: [{ type: "text", text: "Coleção de verão" }],
    response_format: [{ type: "video", delivery: "inline", aspect_ratio: "9:16", resolution: "720p", duration: "10s" }],
    generation_config: { video_config: { task: "text_to_video" } },
  });
});

test("falha de OAuth impede geração e não expõe a resposta do provedor", async () => {
  for (const bad of [{}, { access_token: "bad\nheader" }, { ...oauth, token_type: "Basic" },
    { ...oauth, expires_in: 0 }, new Response("private-provider-response", { status: 403 }), new Response("a".repeat(65537))]) {
    const start = calls.length;
    results.push(bad);
    await assert.rejects(generateVideo("Teste"), (error) =>
      [403, 502].includes(error.status) && !error.message.includes("private-provider-response"));
    assert.equal(calls.length - start, 1);
  }
});

test("exige um MP4 inline completo, rejeita URI, outro formato, conteúdo inválido ou duplicado", async () => {
  for (const response of [
    { ...completed(video), status: "in_progress" },
    { ...completed(video), status: "failed" },
    completed(), completed(video, video),
    completed({ ...video, data: undefined, uri: "gs://test/video" }),
    completed({ ...video, uri: "https://example.org/video" }),
    completed({ ...video, mime_type: "video/webm" }),
    completed({ ...video, data: video.data + "!" }),
    completed({ ...video, data: Buffer.alloc(100).toString("base64") }),
    new Response("invalid-json"),
  ]) {
    const start = calls.length;
    results.push(oauth, response);
    await assert.rejects(generateVideo("Teste"), { status: 502 });
    assert.equal(calls.length - start, 2);
  }
});

test("recusa respostas enormes e vídeos acima de 24 MiB", async () => {
  results.push(oauth, new Response("{}", { headers: { "Content-Length": String(40 * 1024 * 1024) } }));
  await assert.rejects(generateVideo("Teste"), { status: 502 });
  const large = Buffer.alloc(24 * 1024 * 1024 + 1);
  large.set(bytes);
  results.push(oauth, completed({ ...video, data: large.toString("base64") }));
  await assert.rejects(generateVideo("Teste"), { status: 502 });
  assert.equal(calls.length, 4);
});

test("não repete geração nem expõe mensagens privadas quando o resultado é incerto", async () => {
  for (const [response, status] of [
    [new Error("private-detail"), 502],
    [new Response("private-detail", { status: 429 }), 429],
    [new Response("private-detail", { status: 503 }), 502],
    [new Response("private-detail", { status: 401 }), 403],
  ]) {
    const start = calls.length;
    results.push(oauth, response);
    await assert.rejects(generateVideo("Teste"), (error) =>
      error.status === status && !/private-detail|test-access|PRIVATE KEY/.test(error.message));
    assert.equal(calls.length - start, 2);
  }
});

test("uma recusa identifica o acesso ou a cota sem expor o corpo da resposta nem reenviar o pedido", async () => {
  for (const [status, detail, reason, match] of [
    [403, "aiplatform.endpoints.predict", "IAM_PERMISSION_DENIED", /aiplatform\.endpoints\.predict/],
    [403, "aiplatform.interactions.create", "IAM_PERMISSION_DENIED", /aiplatform\.interactions\.create/],
    [403, "", "BILLING_DISABLED", /faturamento/i],
    [403, "", "SERVICE_DISABLED", /ativar|ative|ativação/i],
    [400, "", "INVALID_ARGUMENT", /parâmetros|formato/i],
    [429, "", "RESOURCE_EXHAUSTED", /limite|cota/i],
  ]) {
    const before = calls.length;
    results.push(oauth, Response.json({ error: { message: "não exiba este segredo " + detail,
      details: [{ reason, metadata: { permission: detail } }] } }, { status }));
    await assert.rejects(generateVideo("Teste"), err => {
      assert.equal(err.outcome, "rejected");
      assert.match(err.message, match);
      assert.doesNotMatch(err.message, /segredo|test-access/);
      return true;
    });
    assert.equal(calls.length - before, 2);
  }
});

test("o erro distingue uma autenticação interrompida de uma geração com entrega incerta", async () => {
  results.push(new Error("privado"), oauth, new Error("privado"), oauth, completed());
  await assert.rejects(generateVideo("Teste"), { outcome: "rejected" });
  await assert.rejects(generateVideo("Teste"), { outcome: "uncertain" });
  await assert.rejects(generateVideo("Teste"), { outcome: "uncertain" });
  assert.equal(calls.length, 5);
});

test("um roteiro horizontal do Easefy vira vídeo vertical de 10 s sem alterar o assunto", async () => {
  for (const prompt of [
    "Film a mountain landscape. 16:9 landscape, 1920x1080.",
    "Film a mountain landscape. Landscape format (16 : 9), 1280 × 720.",
    "Film a mountain landscape. 16:9 horizontal 1920 x 1080, 1080p.",
  ]) {
    results.push(oauth, completed(video));
    await generateVideo(prompt);
    const request = JSON.parse(calls.at(-1).body);
    assert.deepEqual(request.response_format, [{ type:"video", delivery:"inline", aspect_ratio:"9:16", resolution:"720p", duration:"10s" }]);
    const text = request.input[0].text;
    assert.match(text, /mountain landscape/);
    assert.match(text, /9:16/);
    assert.match(text, /720x1280/);
    assert.doesNotMatch(text, /16\s*:\s*9|1920|1080|landscape format|horizontal/i);
  }
});
