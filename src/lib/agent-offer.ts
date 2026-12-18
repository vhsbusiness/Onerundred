// Executado no servidor. Preparar e confirmar a geração exigem autorizações separadas.
export type OfferFields = { title: string; country: string; version: string; gender: string };
type OfferRequest = Pick<OfferFields, "title" | "country"> &
  Partial<Pick<OfferFields, "version" | "gender">> & {
    material: string;
    images: string[];
    colors?: { order: number[]; avatar: number; detail: number };
  };

export class OfferInputError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export class OfferUncertainError extends Error {
  constructor(message = "Não foi possível confirmar o resultado. Confira os rascunhos no Easefy antes de reenviar para evitar cobranças duplicadas.") {
    super(message);
  }
}

const validId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,128}$/.test(value);
type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields => !!value && typeof value === "object" && !Array.isArray(value);
export function validMaterial(value: unknown): value is string {
  return typeof value === "string" && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value) && !!value.trim() && value.trim().length <= 1000;
}

function checkedMaterial(value: unknown): string {
  if (!validMaterial(value)) throw new OfferInputError("Informe o material em inglês, em uma linha de até 1.000 caracteres.");
  return value.trim();
}

const countries = new Map([
  ["uk", "reino unido"],
  ["au", "australia"],
  ["de", "alemanha"],
  ["at", "austria"],
  ["ch", "suica"],
  ["fr", "franca"],
  ["jp", "japao"],
]);
const versions = ["1", "2", "3", "respondify", "aquecimento"];

/** Sugestões editáveis. Não busca URLs, executa comandos nem chama a IA para interpretar o cartão. */
export function parseOffer(title: string, description: string): OfferFields {
  const clean = (value: string) =>
    value
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/\*\*|~~/g, "")
      .trim();
  const notes = clean(description);
  const heading = clean(title);
  const text = [heading, notes]
    .join("\n")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  // "de" é uma preposição comum. Só reconhecer códigos isolados ou sinalizados.
  const tokens = text.split(/[|•,;()[\]\n]| [-–—/] /).map((part) => part.trim());
  const found = [...countries].filter(
    ([code, name]) =>
      tokens.includes(code) ||
      new RegExp("\\b" + name + "\\b|\\b(?:pais|mercado)\\s*[:=]\\s*" + code + "\\b").test(text),
  );
  const namedProduct = notes.match(/^(?:[-+*]\s*)?(?:produto|t[ií]tulo)\s*:\s*([^\r\n]+)/im)?.[1]?.trim();
  const product =
    namedProduct ||
    heading
      .replace(
        /^(?:(?:criar|crie|montar|monte|preparar|prepare|fazer|faça)\s+)?(?:(?:uma|a)\s+)?oferta\b\s*(?:d[aeo]\s+|[:–—-]\s*)?/i,
        "",
      )
      .split(
        / [-|•–—/] | para\s+(?:(?:o|a)\s+)?(?:reino unido|austr[aá]lia|alemanha|[aá]ustria|su[ií][cç]a|fran[cç]a|jap[aã]o)\b/i,
      )[0]
      .trim();
  const version =
    text.match(/\b(?:versao|easefy|v)\s*[:=]?\s*(?:easefy\s*)?([123]|respondify|aquecimento)\b/)?.[1] ??
    tokens.find((token) => token === "respondify" || token === "aquecimento") ??
    "1";
  return {
    title: product,
    country: found.length === 1 ? found[0][0] : "",
    version,
    gender: /\bfeminin[oa]s?\b/.test(text) ? "feminino" : "masculino",
  };
}

export function configuration() {
  const token = process.env.EASEFY_API_KEY?.trim();
  const endpoint = process.env.EASEFY_URL?.trim();
  if (!token || !/^efy_[a-zA-Z0-9_-]{43}$/.test(token) || !endpoint) return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.username || url.password || url.href !== url.origin + "/") return null;
    return { origin: url.origin, token };
  } catch {
    return null;
  }
}

export function easefyConfigured(): boolean {
  return configuration() !== null;
}

export function photo(data: string): File {
  const match =
    typeof data === "string" &&
    data.length <= 700 * 1024 &&
    /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!match) throw new OfferInputError("Use anexos JPEG, PNG ou WebP da tarefa.");
  const [, type, encoded] = match;
  const bytes = Buffer.from(encoded, "base64");
  const valid =
    type === "png"
      ? bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
      : type === "jpeg"
        ? bytes.subarray(0, 3).toString("hex") === "ffd8ff"
        : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!valid || bytes.toString("base64") !== encoded)
    throw new OfferInputError("Verifique os anexos. Uma das fotos tem formato inválido.");
  return new File([bytes], "foto." + type, { type: "image/" + type });
}

const rejected: Record<number, string> = {
  400: "O Easefy recusou os dados. Confira o título, o país e os anexos.",
  401: "Verifique a chave da integração com o Easefy no servidor.",
  402: "Confira o saldo da conta do Easefy.",
  403: "Confira a permissão de criar ofertas e a versão habilitada no Easefy.",
  404: "Verifique o endereço da API do Easefy no servidor.",
  413: "Reduza o tamanho das fotos antes de enviar ao Easefy.",
  415: "Revise o formato dos arquivos anexados.",
  429: "Limite do Easefy atingido. Aguarde antes de enviar novamente.",
};

/** Um único POST por execução. O Easefy não garante idempotência nesta rota. */
export async function prepareOffer(input: OfferRequest): Promise<{ id: string; url: string }> {
  const title = input.title?.trim();
  const material = checkedMaterial(input.material);
  const { country, version = "1", gender = "masculino", images } = input;
  if (!title || title.length > 500) throw new OfferInputError("Informe um título de produto com até 500 caracteres.");
  if (!countries.has(country)) throw new OfferInputError("Escolha o país da oferta.");
  if (!versions.includes(version)) throw new OfferInputError("Escolha uma versão disponível no Easefy.");
  if (gender !== "masculino" && gender !== "feminino") throw new OfferInputError("Escolha o gênero da oferta.");
  if (!Array.isArray(images) || images.length < 2 || images.length > 21) {
    throw new OfferInputError("Anexe ao menos uma foto do produto e uma foto do brinde.");
  }
  const form = new FormData();
  form.set("titulo", title);
  form.set("material", material);
  form.set("pais", country);
  form.set("versao", version);
  form.set("genero", gender);
  if (input.colors) {
    const { order, avatar, detail } = input.colors;
    const validIndex = (n: number) => Number.isInteger(n) && n >= 0 && n < images.length - 1;
    if (!Array.isArray(order) || order.length !== images.length - 1 || new Set(order).size !== order.length ||
        !order.every(validIndex) || !validIndex(avatar) || !validIndex(detail))
      throw new OfferInputError("Confira as posições das cores e as fotos da copy.");
    form.set("ordemCoresPrincipal", JSON.stringify(order));
    form.set("preferenciasImagens", JSON.stringify({ copyAvatarCor: avatar, copyDetalheCor: detail }));
  }
  images.forEach((data, i) => form.append(i === images.length - 1 ? "fotoBrinde" : "fotos", photo(data)));

  return postOffer({ form });
}

// A resposta ambígua de um POST pago exige conciliação. Nunca repetir o envio aqui.
async function postOffer(request: { form: FormData } | { id: string; slug: string; body: string }) {
  const config = configuration();
  if (!config) throw new OfferInputError("Configure o endereço e a chave do Easefy no servidor.");
  const generating = "id" in request;
  const suffix = generating ? "/" + request.id + "/gerar" : "";
  try {
    const response = await fetch(config.origin + "/api/v1/ofertas" + suffix, {
      method: "POST",
      headers: { Authorization: "Bearer " + config.token, ...(generating && { "Content-Type": "application/json" }) },
      body: generating ? request.body : request.form,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (generating && response.status === 409)
        throw new OfferInputError("Confira o estado da oferta no Easefy antes de confirmar a geração.", 409);
      if (generating && response.status === 400) throw incompleteSheet();
      if (rejected[response.status]) throw new OfferInputError(rejected[response.status]);
      throw new OfferUncertainError();
    }
    const { id, slug, status } = await readOfferBody(response, 32 * 1024);
    if (!validId(id) || typeof slug !== "string" || !/^[a-z0-9-]{1,600}$/.test(slug) ||
        (generating ? status !== "gerando" || id !== request.id || slug !== request.slug : status !== "confirmar"))
      throw new OfferUncertainError();
    return { id, url: config.origin + "/ofertas/" + slug + "/confirmar" };
  } catch (error) {
    if (error instanceof OfferInputError) throw error;
    throw new OfferUncertainError(generating
      ? "Não foi possível confirmar a geração. Confira a oferta no Easefy antes de reenviar para evitar cobranças duplicadas."
      : undefined);
  }
}

export function verifiedReviewUrl(value: unknown) {
  const config = configuration();
  if (!config || typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (
      url.origin === config.origin &&
      !url.username &&
      !url.password &&
      /^\/ofertas\/[a-z0-9-]{1,600}\/confirmar\/?$/.test(url.pathname)
    )
      return config.origin + url.pathname;
  } catch {
    /* An invalid link is not evidence of completion. */
  }
  return null;
}

// Limite os bytes efetivamente recebidos antes de analisar o JSON, mesmo sem Content-Length.
async function readOfferBody(response: Response, limit: number): Promise<Fields> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error();
    }
    chunks.push(value);
  }
  const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!isObject(data)) throw new Error();
  return data;
}

const invalidOffer = () => new OfferInputError("O Easefy devolveu uma oferta em formato inesperado.", 502);

export async function getOfferData(suffix: string, limit: number): Promise<Fields> {
  if (!suffix.startsWith("?") && !/^\/[\w-]{1,128}(?:\/reutilizar)?$/.test(suffix)) throw invalidOffer();
  const config = configuration();
  if (!config) throw new OfferInputError("Configure a conexão com o Easefy no servidor.", 503);
  try {
    const response = await fetch(config.origin + "/api/v1/ofertas" + suffix, {
      method: "GET",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      headers: { Authorization: "Bearer " + config.token, Accept: "application/json" },
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401) throw new OfferInputError("Verifique a chave do Easefy no servidor.", 502);
      if (response.status === 403)
        throw new OfferInputError("Confira as permissões de leitura e reutilização de ofertas no Easefy.", 403);
      if (response.status === 404) throw new OfferInputError("Oferta indisponível no Easefy.", 404);
      if (response.status === 429) throw new OfferInputError("Aguarde antes de consultar o Easefy novamente.", 429);
      if ([409, 413, 422].includes(response.status))
        throw new OfferInputError("As imagens desta oferta estão incompletas ou fora dos limites do Easefy.", 422);
      throw new OfferInputError("Não foi possível consultar o Easefy.", 502);
    }
    return await readOfferBody(response, limit);
  } catch (error) {
    if (error instanceof OfferInputError) throw error;
    throw new OfferInputError("Não foi possível ler a resposta do Easefy.", 502);
  }
}

async function offerById(id: string) {
  if (!validId(id)) throw invalidOffer();
  const detail = await getOfferData("/" + id, 1024 * 1024);
  if (detail.id !== id || !isObject(detail.ficha)) throw invalidOffer();
  const { material } = detail.ficha;
  return { detail, ficha: detail.ficha, material: validMaterial(material) ? material.trim() : "" };
}

export async function getOfferMaterial(id: string): Promise<string> {
  return (await offerById(id)).material;
}

const incompleteSheet = () => new OfferInputError("Revise a peça, o brinde e as cores de cada foto na ficha do Easefy.");
const validText = (value: unknown, max = 1000): value is string =>
  typeof value === "string" && value.length <= max && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);

// Somente os campos aceitos por /gerar. A API já conserva a copy, as preferências e a ordem das cores.
function confirmationFields(ficha: Fields, japanese: boolean) {
  const { cores } = ficha;
  if (!Array.isArray(cores) || !cores.length || cores.length > 20) return null;
  const colors = [];
  for (const color of cores) {
    if (!isObject(color)) return null;
    const { nomeIngles, nome, hex } = color;
    if (!validText(nomeIngles, 120) || !nomeIngles.trim() ||
        (nome != null && !validText(nome, 120)) ||
        (hex != null && hex !== "" && (typeof hex !== "string" || !/^#[\da-fA-F]{6}$/.test(hex)))) return null;
    colors.push({ nomeIngles: nomeIngles.trim(), ...(nome && { nome: nome.trim() }), ...(hex && { hex }) });
  }
  const fields: Record<string, string> = {};
  const required = ["peca", "pecaPlural", "brinde"];
  const optional = ["categoria", "tipoBrinde", "marca"];
  if (japanese) optional.push("pecaIdioma", "pecaPluralIdioma", "materialIdioma", "brindeIdioma");
  for (const key of [...required, ...optional]) {
    const value = ficha[key];
    if (value == null && !required.includes(key)) continue;
    if (!validText(value) || (!value.trim() && required.includes(key))) return null;
    fields[key] = value.trim();
  }
  return { ...fields, cores: colors };
}

const offerStates = ["RASCUNHO", "GERANDO", "APROVANDO", "CANCELADA", "MONTADO"] as const;
type OfferState = (typeof offerStates)[number];
const validState = (value: unknown): value is OfferState => offerStates.some(state => value === state);

export async function getOfferProgress(url: string) {
  const review = verifiedReviewUrl(url);
  if (!review) throw new OfferInputError("Confira o link de revisão da oferta no Easefy.");
  const slug = new URL(review).pathname.split("/")[2];
  const { itens, proximoOffset } = await getOfferData("?slug=" + slug + "&limite=1", 32 * 1024);
  if (!Array.isArray(itens) || itens.length !== 1 || proximoOffset !== null ||
      !isObject(itens[0]) || itens[0].slug !== slug || !validId(itens[0].id))
    throw new OfferInputError("Não foi possível localizar a oferta exata no Easefy.", 404);

  const id: string = itens[0].id;
  const { detail, ficha, material } = await offerById(id);
  const { status, imagens, idioma } = detail;
  if (detail.slug !== slug || !validState(status) || !Array.isArray(imagens) ||
      !["en", "en-AU", "de", "fr", "ja"].some(value => value === idioma)) throw invalidOffer();

  let ready = 0, failed = 0;
  for (const image of imagens) {
    if (!isObject(image)) throw invalidOffer();
    switch (image.status) {
      case "gerada": ready++; break;
      case "erro":
      case "cancelada": failed++; break;
      case "pendente":
      case "gerando": break;
      default: throw invalidOffer();
    }
  }
  return { id, slug, status, total: imagens.length, ready, failed, material,
    ficha: status === "RASCUNHO" ? confirmationFields(ficha, idioma === "ja") : null };
}

export async function generateOffer(progress: Awaited<ReturnType<typeof getOfferProgress>>, material: string): Promise<void> {
  const { id, slug, status, ficha } = progress;
  if (!validId(id) || !/^[a-z0-9-]{1,600}$/.test(slug) || status !== "RASCUNHO")
    throw new OfferInputError("Somente um rascunho do Easefy pode iniciar a geração.");
  if (!ficha) throw incompleteSheet();
  const reviewed = checkedMaterial(material);
  const clearTranslation = Object.hasOwn(ficha, "materialIdioma") && reviewed !== progress.material;
  const body = JSON.stringify({ ...ficha, material: reviewed, ...(clearTranslation && { materialIdioma: "" }) });
  await postOffer({ id, slug, body });
}
