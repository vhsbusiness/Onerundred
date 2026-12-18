// Executado no servidor. Somente o preparo do rascunho é autorizado aqui.
// A confirmação, geração de imagens e publicação ficam no Easefy.
export type OfferFields = { title: string; country: string; version: string; gender: string };
type OfferRequest = Pick<OfferFields, "title" | "country"> &
  Partial<Pick<OfferFields, "version" | "gender">> & {
    images: string[];
    colors?: { order: number[]; avatar: number; detail: number };
  };

export class OfferInputError extends Error {}
export class OfferUncertainError extends Error {
  constructor() {
    super(
      "Não foi possível confirmar o resultado. Confira os rascunhos no Easefy antes de reenviar para evitar cobranças duplicadas.",
    );
  }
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
  const { country, version = "1", gender = "masculino", images } = input;
  if (!title || title.length > 500) throw new OfferInputError("Informe um título de produto com até 500 caracteres.");
  if (!countries.has(country)) throw new OfferInputError("Escolha o país da oferta.");
  if (!versions.includes(version)) throw new OfferInputError("Escolha uma versão disponível no Easefy.");
  if (gender !== "masculino" && gender !== "feminino") throw new OfferInputError("Escolha o gênero da oferta.");
  if (!Array.isArray(images) || images.length < 2 || images.length > 21) {
    throw new OfferInputError("Anexe ao menos uma foto do produto e uma foto do brinde.");
  }
  const config = configuration();
  if (!config) throw new OfferInputError("Configure o endereço e a chave do Easefy no servidor.");
  const form = new FormData();
  form.set("titulo", title);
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

  try {
    const response = await fetch(config.origin + "/api/v1/ofertas", {
      method: "POST",
      headers: { Authorization: "Bearer " + config.token },
      body: form,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(180_000),
    });
    if (rejected[response.status]) throw new OfferInputError(rejected[response.status]);
    if (!response.ok) throw new OfferUncertainError();
    const { id, slug, status } = await response.json();
    if (
      status !== "confirmar" ||
      typeof id !== "string" ||
      !/^[\w-]{1,128}$/.test(id) ||
      typeof slug !== "string" ||
      !/^[a-z0-9-]{1,600}$/.test(slug)
    )
      throw new OfferUncertainError();
    return { id, url: config.origin + "/ofertas/" + slug + "/confirmar" };
  } catch (error) {
    if (error instanceof OfferInputError) throw error;
    throw new OfferUncertainError();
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
