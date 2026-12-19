import type { AdsOrder, AdsPage } from "./ads-types";
import { ApiError } from "./errors";

function config() {
  const token = process.env.EASEFY_AQUECIMENTO_API_KEY?.trim();
  const url = process.env.EASEFY_URL?.trim();
  if (!token || !/^efy_[a-zA-Z0-9_-]{43}$/.test(token) || !url || token === process.env.EASEFY_API_KEY?.trim()) return null;
  try {
    const base = new URL(url);
    return base.protocol === "https:" && base.href === base.origin + "/" ? { token, origin: base.origin } : null;
  } catch {
    return null;
  }
}
export const pageConfigured = () => !!config();
const invalid = () => new ApiError(502, "Confira a página e o domínio no Easefy antes de continuar.");
const validHost = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export function validDomain(value: string) {
  return validHost.test(value) && value.split(".").length >= 3 && !value.endsWith(".local");
}

async function request(path: string, body?: object) {
  const connection = config();
  if (!connection) throw new ApiError(409, "Conecte a chave de páginas do Easefy.");
  const res = await fetch(connection.origin + "/api/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + connection.token,
      Accept: "application/json",
      ...(body && { "Content-Type": "application/json" }),
    },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(body ? 155_000 : 15_000),
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!res.ok || !res.body)
    throw new ApiError(
      502,
      "O Easefy não confirmou a operação (" + res.status + "). Confira a chave de páginas, o domínio e o saldo.",
    );
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 8 * 1024 * 1024) {
        await reader.cancel();
        throw invalid();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

export type EaseModel = { id: string; name: string; uses: number; title: string; intro: string; section: string };
export async function pageModels(): Promise<EaseModel[]> {
  const catalog = new Map<string, EaseModel>();
  let offset = 0;
  const text = (value: unknown, limit: number) => {
    if (typeof value !== "string" || !value.trim() || value.length > limit || /[<>\u0000]/u.test(value)) throw invalid();
    return value.trim().replace(/\s+/g, " ");
  };
  for (let count = 0; count < 50; count++) {
    const data = await request("modelos?limite=100" + (offset ? "&offset=" + offset : ""));
    if (!Array.isArray(data.itens) || data.itens.length > 100) throw invalid();
    for (const m of data.itens) {
      if (
        typeof m?.id !== "string" ||
        !/^[\w-]{1,128}$/.test(m.id) ||
        catalog.has(m.id) ||
        !Number.isSafeInteger(m.usos) ||
        m.usos < 0
      )
        throw invalid();
      catalog.set(m.id, {
        id: m.id,
        name: text(m.nome, 150),
        uses: m.usos,
        title: text(m.titulo, 250),
        intro: text(m.abertura, 2000),
        section: text(m.secao, 120),
      });
    }
    if (data.proximoOffset == null) return [...catalog.values()];
    if (!data.itens.length || data.proximoOffset !== offset + data.itens.length) throw invalid();
    offset = data.proximoOffset;
  }
  throw invalid();
}

export async function easePage(order: AdsOrder, action: "create" | "publish" | "get") {
  const id = order.page?.id;
  if (action !== "create" && (!id || !/^[a-f0-9]{64}$/.test(id))) throw invalid();
  const data =
    action === "create"
      ? await request("aquecimento", {
          pedidoId: order.id.slice(4),
          nome: order.profileNo ? order.business : order.product,
          modeloId: order.modelId,
          dominio: order.domain,
          notaEditorial: [order.business, order.country, order.title, order.description].join(" · "),
          confirmarCusto: true,
        })
      : action === "publish"
        ? await request("aquecimento/" + id + "/publicar", {
            dominio: order.domain,
            confirmarPublicacao: true,
          })
        : await request("aquecimento/" + id);
  const { id: returned, modeloId, dominio, zonaDNS, cnameNome, cnameAlvo, promptVideo, link, logo, pendencia } = data;
  if (
    typeof returned !== "string" ||
    !/^[a-f0-9]{64}$/.test(returned) ||
    (id && id !== returned) ||
    modeloId !== order.modelId ||
    dominio !== order.domain ||
    typeof zonaDNS !== "string" ||
    !validHost.test(zonaDNS) ||
    typeof cnameNome !== "string" ||
    cnameNome + "." + zonaDNS !== order.domain ||
    typeof cnameAlvo !== "string" ||
    !validHost.test(cnameAlvo) ||
    cnameAlvo === order.domain ||
    typeof promptVideo !== "string" ||
    !promptVideo.trim() ||
    promptVideo.length > 8000 ||
    typeof logo !== "string" ||
    !logo.startsWith("data:image/png;base64,iVBORw0KGgo") ||
    (order.page && order.page.target !== cnameAlvo)
  )
    throw invalid();
  const page: AdsPage = {
    id: returned,
    editor: config()!.origin + "/aquecimento/" + returned,
    prompt: promptVideo,
    zone: zonaDNS,
    host: cnameNome,
    target: cnameAlvo,
  };
  if (
    data.status === "PUBLICADA" &&
    data.dominioAtivo === true &&
    link === "https://" + dominio + "/" &&
    data.linkStore === link + "store"
  )
    page.link = data.linkStore as string;
  else if (pendencia === "DNS" || pendencia === "SSL") page.pending = pendencia;
  else if (action === "publish" || data.status !== "RASCUNHO") throw invalid();
  return { page, logo };
}

export async function installPageView(order: AdsOrder, tag: { conversionId: string; label: string }) {
  const page = order.page;
  if (!page || !/^[a-f0-9]{64}$/.test(page.id) || page.link !== "https://" + order.domain + "/store" ||
      !/^[1-9]\d{0,18}$/.test(tag.conversionId) || !/^[\w-]{1,60}$/.test(tag.label)) throw invalid();
  const input = { dominio: order.domain, idConversao: "AW-" + tag.conversionId, rotuloConversao: tag.label };
  const data = await request("aquecimento/" + page.id + "/pageview", input);
  if (data.id !== page.id || data.dominio !== input.dominio || data.instalado !== true ||
      data.idConversao !== input.idConversao || data.rotuloConversao !== input.rotuloConversao) throw invalid();
}
