import "server-only";
import { createPrivateKey, sign } from "node:crypto";
import { ApiError } from "./errors";

const tokenUrl = "https://oauth2.googleapis.com/token";
const model = "gemini-omni-1.2-flash";
const maxVideo = 24 * 1024 * 1024;
const maxBase64 = Math.ceil(maxVideo / 3) * 4;
const authError = "Confira a conta de serviço do Google Cloud e as permissões do projeto.";
const uncertain =
  "Não foi possível confirmar a geração do vídeo. Confira o uso no Google Cloud antes de autorizar outro envio.";
const invalid =
  "O Google Cloud não devolveu um único vídeo MP4 de até 24 MiB. Confira o resultado antes de gerar novamente.";
type Fields = Record<string, unknown>;
const object = (x: unknown): x is Fields => !!x && typeof x === "object" && !Array.isArray(x);

// Somente uma conta de serviço dedicada deste projeto. Nenhum caminho de arquivo,
// endpoint de metadados, chave da conta pessoal ou URL de autenticação configurável.
function config() {
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const email = process.env.GOOGLE_CLOUD_CLIENT_EMAIL;
  const pem = process.env.GOOGLE_CLOUD_PRIVATE_KEY?.replaceAll("\\n", "\n").trim();
  if (
    !project ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) ||
    !email ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]@/.test(email) ||
    email.split("@").length !== 2 ||
    !email.endsWith("@" + project + ".iam.gserviceaccount.com") ||
    !pem ||
    pem.length > 16_384 ||
    !pem.startsWith("-----BEGIN PRIVATE KEY-----") ||
    !pem.endsWith("-----END PRIVATE KEY-----")
  )
    return null;
  try {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return null;
    return { project, email, key };
  } catch {
    return null;
  }
}

export function cloudConfigured(): boolean {
  return config() !== null;
}

// Não repetir POSTs. Uma falha ou um timeout na interação pode ocorrer após o débito.
async function post(url: string, options: RequestInit, timeout: number, limit: number, failure: string): Promise<Fields> {
  try {
    const response = await fetch(url, {
      ...options,
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
      await response.body?.cancel();
      if ([401, 403].includes(response.status)) throw new ApiError(403, authError);
      if (response.status === 429) throw new ApiError(429, "Confira os limites da conta no Google Cloud.");
      throw new ApiError(502, failure);
    }
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new ApiError(502, failure);
      }
      chunks.push(value);
    }
    const json: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (object(json) && !json.error) return json;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // Nem o erro remoto nem o corpo de uma resposta ficam expostos no cartão.
  }
  throw new ApiError(502, failure);
}

async function accessToken(cfg: NonNullable<ReturnType<typeof config>>) {
  const encode = (part: Fields) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const claims = {
    iss: cfg.email,
    scope: "https://www.googleapis.com/auth/cloud-platform",
    aud: tokenUrl,
    iat,
    exp: iat + 600,
  };
  const unsigned = encode({ alg: "RS256", typ: "JWT" }) + "." + encode(claims);
  let assertion: string;
  try {
    assertion = unsigned + "." + sign("RSA-SHA256", Buffer.from(unsigned), cfg.key).toString("base64url");
  } catch {
    throw new ApiError(503, authError);
  }
  const oauth = await post(
    tokenUrl,
    {
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    },
    15_000,
    64 * 1024,
    authError,
  );
  if (
    typeof oauth.access_token !== "string" ||
    !/^[\x21-\x7e]{1,8192}$/.test(oauth.access_token) ||
    (oauth.expires_in !== undefined && (typeof oauth.expires_in !== "number" || oauth.expires_in <= 0)) ||
    (oauth.token_type !== undefined && oauth.token_type !== "Bearer")
  )
    throw new ApiError(502, authError);
  return oauth.access_token;
}

function inlineVideo(result: Fields) {
  if (result.status !== "completed" || !Array.isArray(result.steps)) throw new ApiError(502, uncertain);
  let encoded: string | undefined;
  for (const step of result.steps) {
    if (!object(step) || step.type !== "model_output" || !Array.isArray(step.content)) continue;
    for (const item of step.content) {
      if (!object(item) || item.type !== "video") continue;
      if (
        encoded !== undefined ||
        item.mime_type !== "video/mp4" ||
        item.uri !== undefined ||
        typeof item.data !== "string" ||
        !item.data ||
        item.data.length > maxBase64
      )
        throw new ApiError(502, invalid);
      encoded = item.data;
    }
  }
  if (!encoded) throw new ApiError(502, invalid);
  const bytes = Buffer.from(encoded, "base64");
  if (
    bytes.length > maxVideo ||
    bytes.length < 24 ||
    bytes.toString("base64") !== encoded ||
    bytes.toString("latin1", 4, 8) !== "ftyp" ||
    !bytes.includes("moov") ||
    !bytes.includes("mdat") ||
    !bytes.includes("vide")
  )
    throw new ApiError(502, invalid);
  return bytes;
}

/** Custo autorizado ao iniciar a ordem automática ou no cartão manual. Não envia ao YouTube. */
export async function generateVideo(prompt: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 8000 || prompt.includes("\0"))
    throw new ApiError(400, "Informe um roteiro de vídeo de até 8.000 caracteres.");
  const cfg = config();
  if (!cfg) throw new ApiError(503, authError);
  const token = await accessToken(cfg);
  const endpoint = "https://aiplatform.googleapis.com/v1beta1/projects/" + cfg.project + "/locations/global/interactions";
  const result = await post(
    endpoint,
    {
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        model,
        store: false,
        input: [{ type: "text", text: prompt.trim().replaceAll("1920x1080", "1280x720") }],
        response_format: [
          {
            type: "video",
            delivery: "inline",
            aspect_ratio: prompt.includes("16:9 landscape") ? "16:9" : "9:16",
            resolution: "720p",
            duration: "10s",
          },
        ],
        generation_config: { video_config: { task: "text_to_video" } },
      }),
    },
    240_000,
    maxBase64 + 1024 * 1024,
    uncertain,
  );
  return { bytes: inlineVideo(result), mimeType: "video/mp4" };
}
