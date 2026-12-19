import "server-only";
import { ApiError } from "./errors";

type Fields = Record<string, unknown>;
const object = (value: unknown): value is Fields => !!value && typeof value === "object" && !Array.isArray(value);
const channelPattern = /^UC[\w-]{22}$/;
const videoPattern = /^[\w-]{11}$/;
const youtube = "https://www.googleapis.com/youtube/v3";
const uploadPath = "/upload/youtube/v3/videos";

function secret(value?: string) {
  return value && /^[\x21-\x7e]{1,8192}$/.test(value) ? value : "";
}

function dnsAuthorization() {
  const token = secret(process.env.GODADDY_PAT);
  if (process.env.GODADDY_PAT) return token ? "Bearer " + token : "";
  const key = secret(process.env.GODADDY_API_KEY);
  const password = secret(process.env.GODADDY_API_SECRET);
  return key && password && !key.includes(":") && !password.includes(":") ? "sso-key " + key + ":" + password : "";
}

export function dnsConfigured(): boolean {
  return !!dnsAuthorization();
}

export function youtubeConfigured(): boolean {
  return !!(
    secret(process.env.YOUTUBE_CLIENT_ID) &&
    secret(process.env.YOUTUBE_CLIENT_SECRET) &&
    secret(process.env.YOUTUBE_REFRESH_TOKEN)
  );
}

// Nunca registrar corpo de erro, URL da sessão de envio ou credenciais. Sem reenvio automático.
async function request(url: string, init: RequestInit, message: string, timeout = 15_000) {
  try {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
    if (response.ok) return response;
    await response.body?.cancel();
    if (response.status === 429)
      throw new ApiError(429, "Limite de consultas atingido. Aguarde e confira o serviço antes de tentar novamente.");
  } catch (error) {
    if (error instanceof ApiError) throw error;
  }
  throw new ApiError(502, message);
}

async function readJson(response: Response, message: string): Promise<unknown> {
  try {
    const reader = response.body?.getReader();
    if (reader) {
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return JSON.parse(Buffer.concat(chunks).toString("utf8"));
        size += value.length;
        if (size > 1024 * 1024) {
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
  } catch {
    /* Não expor mensagens do serviço. */
  }
  throw new ApiError(502, message);
}

function dnsName(value: string, relative = false) {
  const name = typeof value === "string" ? value.trim().toLowerCase().replace(/\.$/, "") : "";
  const labels = name.split(".");
  if (
    name.length > 253 ||
    labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    (!relative && (labels.length < 2 || !/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(labels.at(-1)!)))
  ) {
    throw new ApiError(400, "Informe nomes DNS válidos, sem protocolo, porta, caminho ou curinga.");
  }
  return name;
}

const seeZone = "Não foi possível conferir os registros na GoDaddy. Confira a zona antes de tentar novamente.";
const dnsPageSize = 100;

function dnsScope(domain: string, host: string) {
  if (!host.endsWith("." + domain)) throw new ApiError(400, "Escolha um subdomínio da zona.");
  const name = host.slice(0, -(domain.length + 1));
  const authorization = dnsAuthorization();
  if (!authorization) throw new ApiError(503, "Configure a integração com a GoDaddy.");
  const pat = authorization.startsWith("Bearer ");
  const url = pat
    ? "https://api.godaddy.com/v3/domains/zones/" + domain + "/dns-records"
    : "https://api.godaddy.com/v1/domains/" + domain + "/records";
  return { host, name, pat, url, headers: { Authorization: authorization, Accept: "application/json" } };
}

// Na v3 o filtro por nome abrange todos os tipos. Os totais podem faltar na zona vazia.
// Só usamos o número da próxima página, sempre na URL e com o filtro originais.
function moreDnsPages(data: Fields, page: number, url: string) {
  const { totalPages, links } = data;
  if (totalPages !== undefined && (typeof totalPages !== "number" || !Number.isSafeInteger(totalPages) || totalPages < 0))
    throw new ApiError(502, seeZone);
  if (links !== undefined) {
    if (!Array.isArray(links) || links.some((link) => !object(link) || typeof link.rel !== "string"))
      throw new ApiError(502, seeZone);
    const next = links.filter((link) => link.rel === "next");
    if (next.length) {
      const href = next[0].href;
      if (next.length !== 1 || typeof href !== "string" || !URL.canParse(href, url)) throw new ApiError(502, seeZone);
      const link = new URL(href, url);
      const pages = link.searchParams.getAll("page");
      if (
        link.origin !== new URL(url).origin ||
        pages.length !== 1 ||
        pages[0] !== String(page + 1) ||
        (typeof totalPages === "number" && totalPages <= page)
      )
        throw new ApiError(502, seeZone);
      return true;
    }
  }
  return typeof totalPages === "number" && page < totalPages;
}

async function checkRecords(scope: ReturnType<typeof dnsScope>, target?: string) {
  const { host, name, pat, url, headers } = scope;
  let found = false;
  for (let page = 1; page <= 20; page++) {
    const query = pat
      ? new URLSearchParams({ name, page: String(page), pageSize: String(dnsPageSize), totalRequired: "true" })
      : new URLSearchParams({ limit: String(dnsPageSize), offset: String((page - 1) * dnsPageSize) });
    const response = await request(url + "?" + query, { method: "GET", headers }, seeZone);
    const data = await readJson(response, seeZone);
    if (pat && !object(data)) throw new ApiError(502, seeZone);
    const rows = pat && object(data) ? data.items : data;
    if (!Array.isArray(rows) || rows.length > dnsPageSize) throw new ApiError(502, seeZone);
    for (const row of rows) {
      if (!object(row) || typeof row.name !== "string" || typeof row.type !== "string" || typeof row.data !== "string")
        throw new ApiError(502, seeZone);
      const recordName = row.name.trim().toLowerCase().replace(/\.$/, "");
      if (recordName !== name && recordName !== host) continue;
      if (!target || row.type.toUpperCase() !== "CNAME" || row.data.trim().toLowerCase().replace(/\.$/, "") !== target)
        throw new ApiError(409, "Já existe um registro nesse subdomínio. Confira a zona na GoDaddy.");
      found = true;
    }
    const more = pat && object(data) ? moreDnsPages(data, page, url) : rows.length === dnsPageSize;
    if (!more) return found;
  }
  throw new ApiError(409, "Zona extensa demais para validar todos os registros. Confira a GoDaddy.");
}

/** Antes de preparar a página, confira a zona e exija que o nome completo esteja livre. */
export async function preflightCname(input: { domain: string; host: string }): Promise<void> {
  await checkRecords(dnsScope(dnsName(input.domain), dnsName(input.host)));
}

/** O host pode ser um rótulo relativo ou um nome completo da zona. Devolve o nome completo. */
export async function ensureCname(input: {
  domain: string;
  host: string;
  target: string;
}): Promise<{ host: string; target: string }> {
  const domain = dnsName(input.domain);
  const raw = dnsName(input.host, true);
  const host = dnsName(raw.includes(".") ? raw : raw + "." + domain);
  const target = dnsName(input.target);
  if (host === target) throw new ApiError(400, "Escolha um destino diferente do subdomínio.");
  const scope = dnsScope(domain, host);
  // Releitura obrigatória após a preparação. O POST da v3 não é idempotente.
  if (!(await checkRecords(scope, target))) {
    const record = { type: "CNAME", name: scope.name, data: target, ttl: 600 };
    const result = await request(
      scope.url,
      {
        method: scope.pat ? "POST" : "PATCH",
        headers: { ...scope.headers, "Content-Type": "application/json" },
        body: JSON.stringify(scope.pat ? record : [record]),
      },
      "Não foi possível confirmar a inclusão do CNAME. Confira os registros na GoDaddy antes de tentar novamente.",
    );
    await result.body?.cancel();
    if (!(await checkRecords(scope, target)))
      throw new ApiError(502, "A GoDaddy ainda não confirmou o CNAME. Confira a zona antes de tentar novamente.");
  }
  return { host, target };
}

function singleItem(value: unknown) {
  return object(value) &&
    !value.nextPageToken &&
    Array.isArray(value.items) &&
    value.items.length === 1 &&
    object(value.items[0])
    ? value.items[0]
    : null;
}

// O OAuth deve incluir youtube.readonly e, para envio, youtube.upload.
async function owner(expected?: string) {
  if (expected !== undefined && (typeof expected !== "string" || !channelPattern.test(expected)))
    throw new ApiError(400, "Informe o ID do canal do YouTube.");
  if (!youtubeConfigured()) throw new ApiError(503, "Configure a conexão OAuth do YouTube.");
  const authError = "Não foi possível validar o acesso ao YouTube. Confira a autorização do canal.";
  const auth = await request(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: process.env.YOUTUBE_CLIENT_ID!,
        client_secret: process.env.YOUTUBE_CLIENT_SECRET!,
        refresh_token: process.env.YOUTUBE_REFRESH_TOKEN!,
      }),
    },
    authError,
  );
  const token = await readJson(auth, authError);
  if (!object(token) || typeof token.access_token !== "string" || !secret(token.access_token))
    throw new ApiError(502, authError);
  const headers = { Authorization: "Bearer " + token.access_token };
  const channels = await request(
    youtube + "/channels?part=id&mine=true&maxResults=2",
    { method: "GET", headers },
    authError,
  );
  const channelId = singleItem(await readJson(channels, authError))?.id;
  if (typeof channelId !== "string" || !channelPattern.test(channelId) || (expected !== undefined && channelId !== expected))
    throw new ApiError(403, "Autorize exatamente o canal do YouTube selecionado para a campanha.");
  return { channelId, headers };
}

export async function checkUploadChannel(channelId: string) {
  await owner(channelId);
}

export async function checkYouTube(input: {
  videoId: string;
  channelId?: string;
}): Promise<{ videoId: string; channelId: string; duration: number }> {
  const { videoId } = input;
  if (typeof videoId !== "string" || !videoPattern.test(videoId))
    throw new ApiError(400, "Informe o ID do vídeo do YouTube.");
  const { channelId, headers } = await owner(input.channelId);
  const message = "Não foi possível consultar o vídeo no YouTube.";
  const response = await request(
    youtube + "/videos?part=snippet,status,contentDetails&id=" + videoId,
    { method: "GET", headers },
    message,
  );
  const video = singleItem(await readJson(response, message));
  if (!video || video.id !== videoId || !object(video.snippet) || video.snippet.channelId !== channelId)
    throw new ApiError(403, "O vídeo precisa pertencer ao canal autorizado.");
  if (!object(video.status) || video.status.uploadStatus !== "processed")
    throw new ApiError(409, "Confira se o YouTube terminou de processar o vídeo.");
  if (
    (video.status.privacyStatus !== "public" && video.status.privacyStatus !== "unlisted") ||
    video.status.embeddable === false
  )
    throw new ApiError(422, "O vídeo deve ser público ou não listado e permitir incorporação.");
  if (
    !object(video.contentDetails) ||
    typeof video.contentDetails.duration !== "string" ||
    !/^PT(?:0+H)?(?:0+M)?0*10(?:\.0+)?S$/.test(video.contentDetails.duration)
  )
    throw new ApiError(422, "Use um vídeo de exatamente 10 segundos, conforme a duração informada pelo YouTube.");
  return { videoId, channelId, duration: 10 };
}

// Inspeciona as caixas ISO BMFF de nível superior. Não decodifica o vídeo.
function mp4(data: Buffer) {
  if (data.length < 24 || data.toString("latin1", 4, 8) !== "ftyp" || data.readUInt32BE(0) < 16) return false;
  let media = false,
    video = false;
  for (let offset = 0; offset < data.length; ) {
    if (data.length - offset < 8) return false;
    let size = data.readUInt32BE(offset);
    const type = data.toString("latin1", offset + 4, offset + 8);
    const header = size === 1 ? 16 : 8;
    if (size === 1) {
      if (data.length - offset < 16 || data.readUInt32BE(offset + 8) !== 0) return false;
      size = data.readUInt32BE(offset + 12);
    } else if (!size) size = data.length - offset;
    if (size < header || offset + size > data.length) return false;
    if (type === "mdat" && size > header) media = true;
    if (type === "moov" && data.subarray(offset + header, offset + size).includes("vide")) video = true;
    offset += size;
  }
  return media && video;
}

// Validação inicial do contêiner. O YouTube confirma o processamento e a duração depois do envio.
function validatedBytes(bytes: Uint8Array, mime: string) {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > 24 * 1024 * 1024)
    throw new ApiError(400, "Envie um vídeo de até 24 MiB.");
  const data = Buffer.from(bytes);
  if (mime === "video/mp4" && mp4(data)) return data;
  if (
    mime === "video/webm" &&
    data.toString("hex", 0, 4) === "1a45dfa3" &&
    data.subarray(0, 1024).includes(Buffer.from("4282847765626d", "hex")) &&
    data.includes(Buffer.from("18538067", "hex")) &&
    data.includes(Buffer.from("1f43b675", "hex")) &&
    ["V_VP8", "V_VP9", "V_AV1"].some((codec) => data.includes(codec))
  )
    return data;
  throw new ApiError(400, "O conteúdo do arquivo precisa corresponder ao formato MP4 ou WebM informado.");
}

type Upload = {
  title: string;
  description: string;
  channelId: string;
  bytes: Uint8Array;
  mimeType: string;
  synthetic?: boolean;
};

export async function uploadVideo(input: Upload): Promise<{ videoId: string; channelId: string }> {
  const { title, description, bytes, mimeType, channelId } = input;
  if (
    typeof title !== "string" ||
    !title.trim() ||
    [...title.trim()].length > 100 ||
    /[<>\p{Cc}]/u.test(title) ||
    typeof description !== "string" ||
    Buffer.byteLength(description) > 5000 ||
    /[<>\0]/.test(description)
  )
    throw new ApiError(
      400,
      "Use um título de até 100 caracteres e uma descrição de até 5.000 bytes, sem sinais de menor ou maior.",
    );
  if (!channelId) throw new ApiError(400, "Escolha o canal do YouTube.");
  const content = validatedBytes(bytes, mimeType);
  const { headers } = await owner(channelId);
  const initError = "Não foi possível iniciar o envio ao YouTube. Confira a autorização e a cota do canal.";
  const session = await request(
    "https://www.googleapis.com" + uploadPath + "?uploadType=resumable&part=snippet,status&notifySubscribers=false",
    {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "X-Upload-Content-Type": mimeType,
        "X-Upload-Content-Length": String(content.byteLength),
      },
      body: JSON.stringify({
        snippet: { title: title.trim(), description },
        status: { privacyStatus: "unlisted", embeddable: true, ...(input.synthetic && { containsSyntheticMedia: true }) },
      }),
    },
    initError,
  );
  const location = session.headers.get("location");
  await session.body?.cancel();
  const upload = location && URL.canParse(location) ? new URL(location) : null;
  if (
    !upload ||
    !["https://www.googleapis.com", "https://youtube.googleapis.com"].includes(upload.origin) ||
    upload.username ||
    upload.password ||
    upload.hash ||
    upload.pathname !== uploadPath ||
    !upload.searchParams.get("upload_id")
  )
    throw new ApiError(502, "O YouTube não devolveu uma sessão válida de envio.");
  const unknown =
    "Não foi possível confirmar o envio. Confira o canal no YouTube antes de reenviar para evitar duplicidade.";
  const uploaded = await request(
    upload.href,
    {
      method: "PUT",
      headers: { ...headers, "Content-Type": mimeType, "Content-Length": String(content.byteLength) },
      body: content,
    },
    unknown,
    120_000,
  );
  const result = await readJson(uploaded, unknown);
  if (
    !object(result) ||
    typeof result.id !== "string" ||
    !videoPattern.test(result.id) ||
    !object(result.snippet) ||
    result.snippet.channelId !== channelId ||
    !object(result.status) ||
    result.status.privacyStatus !== "unlisted"
  )
    throw new ApiError(502, unknown);
  return { videoId: result.id, channelId };
}
