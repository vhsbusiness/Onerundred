import { randomUUID } from "node:crypto";
import { agentOwner } from "./agent-board";
import { agentDetail, changeJob, readOffer, reviewOffer } from "./agent-jobs";
import { easefyConfigured, getOfferData, getOfferProgress, OfferInputError, photo, validMaterial } from "./agent-offer";
import type { AgentDetail, OfferCandidate } from "./agent-types";
import { prisma } from "./db";
import { ApiError } from "./errors";
import { MAX_CARD_IMAGES } from "./repo";

type Input = Record<string, unknown>;
type Page = { items: OfferCandidate[]; nextOffset: number | null };
type Template = { offer: AgentDetail["offer"]; products: string[]; gift: string };

const pageSize = 10;
const maxPhoto = 600 * 1024;
const validId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,128}$/.test(value);
const isObject = (value: unknown): value is Input => !!value && typeof value === "object" && !Array.isArray(value);
const invalidSource = () => new ApiError(502, "O Easefy devolveu uma oferta em formato inesperado.");
const unavailable = () => new ApiError(404, "Modelo de oferta indisponível.");
const changed = () => new ApiError(409, "A demanda mudou. Reabra a tarefa e confira as imagens.");
const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const destination = (userId: string, id: string) => ({
  id,
  archivedAt: null,
  completedAt: null,
  list: { kind: { not: "done" }, board: agentOwner(userId) },
});

async function access(userId: string, body: Input) {
  const { source, cardId } = body;
  if (!validId(cardId) || (source !== "local" && source !== "easefy"))
    throw new ApiError(400, "Informe uma tarefa e uma origem válidas.");
  const card = await prisma.card.findFirst({
    where: destination(userId, cardId),
    select: { agent: { select: { status: true, updatedAt: true } }, images: { select: { id: true } } },
  });
  if (!card) throw new ApiError(404, "Demanda aberta não encontrada.");
  if (card.agent && !["draft", "error"].includes(card.agent.status))
    throw new ApiError(409, "Cancele o envio antes de reutilizar outra oferta.");
  return {
    cardId,
    source,
    updated: card.agent?.updatedAt.getTime(),
    imageIds: card.images.map((i) => i.id).sort(),
  } as const;
}

async function getEasefy(suffix: string, limit: number) {
  try {
    return await getOfferData(suffix, limit);
  } catch (error) {
    if (error instanceof OfferInputError) throw new ApiError(error.status, error.message);
    throw error;
  }
}

async function remotePage(q: string, offset: number): Promise<Page> {
  const params = new URLSearchParams({ q, recentes: "1", limite: String(pageSize), offset: String(offset) });
  const { itens, proximoOffset } = await getEasefy("?" + params, 128 * 1024);
  if (
    !Array.isArray(itens) ||
    itens.length > pageSize ||
    (proximoOffset !== null &&
      (typeof proximoOffset !== "number" || !Number.isSafeInteger(proximoOffset) || proximoOffset <= offset))
  )
    throw invalidSource();
  const countries = new Map([
    ["en", "uk"],
    ["en-AU", "au"],
    ["de", "de"],
    ["fr", "fr"],
    ["ja", "jp"],
  ]);
  const items = itens.map((item) => {
    if (!isObject(item)) throw invalidSource();
    const { id, titulo, idioma, versao, criadoEm } = item;
    if (
      !validId(id) ||
      typeof titulo !== "string" ||
      !titulo.trim() ||
      titulo.length > 500 ||
      typeof idioma !== "string" ||
      typeof versao !== "string" ||
      versao.length > 12 ||
      typeof criadoEm !== "string" ||
      !Number.isFinite(Date.parse(criadoEm))
    )
      throw invalidSource();
    return {
      id,
      title: titulo.trim(),
      country: countries.get(idioma) ?? "",
      version: versao,
      createdAt: new Date(criadoEm).toISOString(),
    };
  });
  return { items, nextOffset: proximoOffset };
}

function localFields(options: string, images: { id: string }[]) {
  try {
    const saved = JSON.parse(options);
    const offer = readOffer(saved);
    const ids = images.map((i) => i.id).sort();
    if (
      images.length < 2 ||
      images.length > MAX_CARD_IMAGES ||
      !ids.includes(offer.giftId) ||
      !offer.title ||
      !offer.country ||
      (saved.imageIds && JSON.stringify(saved.imageIds) !== JSON.stringify(ids))
    )
      return null;
    return offer;
  } catch {
    return null;
  }
}

async function localPage(userId: string, cardId: string, q: string, offset: number): Promise<Page> {
  const items: OfferCandidate[] = [];
  const search = normalize(q);
  // As opções são texto serializado. A busca por produto lê os nomes e IDs em lotes,
  // sem transferir as fotos. Verifique a assinatura completa ao copiar o modelo.
  const batch = 50;
  const formats = ["jpeg;base64,/9j/", "png;base64,iVBORw0KGg", "webp;base64,UklGR"];
  for (;;) {
    const rows = await prisma.card.findMany({
      where: {
        id: { not: cardId },
        list: { board: agentOwner(userId) },
        agent: { options: { not: "" } },
        images: {
          some: {},
          every: { OR: formats.map((prefix) => ({ data: { startsWith: "data:image/" + prefix } })) },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: batch,
      select: {
        id: true,
        title: true,
        createdAt: true,
        agent: { select: { options: true } },
        images: { select: { id: true } },
      },
    });
    for (const row of rows) {
      const offer = row.agent && localFields(row.agent.options, row.images);
      if (offer && normalize(offer.title + " " + row.title).includes(search)) {
        if (items.length === pageSize) return { items, nextOffset: offset };
        items.push({
          id: row.id,
          title: offer.title,
          country: offer.country,
          version: offer.version,
          createdAt: row.createdAt.toISOString(),
        });
      }
      offset++;
    }
    if (rows.length < batch) return { items, nextOffset: null };
  }
}

export async function findOffers(userId: string, input: Input): Promise<Page> {
  const { cardId, source } = await access(userId, input);
  const { q = "", offset = "0" } = input;
  if (typeof q !== "string" || q.length > 100 || typeof offset !== "string" || !/^\d{1,9}$/.test(offset))
    throw new ApiError(400, "Revise a busca e a página de ofertas.");
  return source === "local"
    ? localPage(userId, cardId, q.trim(), Number(offset))
    : remotePage(q.trim(), Number(offset));
}

async function localTemplate(userId: string, id: string): Promise<Template> {
  const card = await prisma.card.findFirst({
    where: { id, list: { board: agentOwner(userId) } },
    select: {
      agent: { select: { options: true, url: true } },
      images: { select: { id: true, data: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!card?.agent) throw unavailable();
  const offer = localFields(card.agent.options, card.images);
  const gift = card.images.find((i) => i.id === offer?.giftId);
  if (!offer || !gift) throw unavailable();
  // Uma oferta antiga pode ter o material só na ficha do Easefy. A cópia local
  // ainda é útil se a ficha estiver indisponível, mas precisará de revisão.
  if (!offer.material && card.agent.url && easefyConfigured()) {
    offer.material = await getOfferProgress(card.agent.url).then((progress) => progress.material).catch(() => "");
  }
  return { offer, products: card.images.filter((i) => i.id !== gift.id).map((i) => i.data), gift: gift.data };
}

async function remoteTemplate(id: string): Promise<Template> {
  const data = await getEasefy("/" + id + "/reutilizar", 21 * maxPhoto + 32 * 1024);
  const { titulo, pais, versao, genero, fotos, fotoBrinde, material = "" } = data;
  if (
    data.id !== id ||
    (material !== "" && !validMaterial(material)) ||
    !Array.isArray(fotos) ||
    !fotos.length ||
    fotos.length > 20 ||
    typeof fotoBrinde !== "string" ||
    fotoBrinde.length > maxPhoto ||
    fotos.some((image) => typeof image !== "string" || image.length > maxPhoto)
  )
    throw invalidSource();
  try {
    const offer = readOffer({ title: titulo, country: pais, version: versao, gender: genero, material, giftId: "" });
    if (!offer.title || !offer.country || offer.title.includes("\0")) throw invalidSource();
    return { offer, products: fotos, gift: fotoBrinde };
  } catch {
    throw invalidSource();
  }
}

export async function reuseOffer(userId: string, body: Input) {
  const { cardId, source, updated, imageIds } = await access(userId, body);
  const { id, includePhotos, country = "", giftId } = body;
  if (
    !validId(id) ||
    (source === "local" && id === cardId) ||
    typeof includePhotos !== "boolean" ||
    typeof country !== "string" ||
    (giftId !== undefined && giftId !== "" && !validId(giftId))
  )
    throw new ApiError(400, "Confira a oferta e as opções de reutilização.");
  if (
    !Array.isArray(body.imageIds) ||
    !body.imageIds.every(validId) ||
    JSON.stringify([...body.imageIds].sort()) !== JSON.stringify(imageIds)
  )
    throw changed();
  if (includePhotos && imageIds.length)
    throw new ApiError(409, "A tarefa já tem imagens. Reutilize apenas os dados ou remova os anexos primeiro.");
  if (!includePhotos && giftId && !imageIds.includes(giftId)) throw changed();

  // A leitura remota é feita fora da transação. Reutilizar não autoriza uma geração.
  const template = source === "local" ? await localTemplate(userId, id) : await remoteTemplate(id);
  const { products, gift } = template;
  try {
    for (const image of [...products, gift]) photo(image);
  } catch {
    throw new ApiError(422, "O modelo contém uma imagem inválida. Escolha outra oferta.");
  }
  const offer = readOffer({ ...template.offer, country: country || template.offer.country, giftId: "" });
  offer.reusedFrom = { source, id, title: offer.title };
  const copied = includePhotos ? [...products.slice(0, MAX_CARD_IMAGES - 1), gift] : [];
  const omitted = includePhotos ? products.length + 1 - copied.length : 0;
  await prisma.$transaction(async (tx) => {
    const locked = await tx.card.updateMany({
      where: destination(userId, cardId),
      data: { position: { increment: 0 } },
    });
    if (!locked.count) throw changed();
    const card = await tx.card.findUniqueOrThrow({
      where: { id: cardId },
      select: { agent: true, images: { select: { id: true } } },
    });
    const job = card.agent;
    let ids = card.images.map((i) => i.id).sort();
    if (
      (job && !["draft", "error"].includes(job.status)) ||
      updated !== job?.updatedAt.getTime() ||
      JSON.stringify(ids) !== JSON.stringify(imageIds)
    )
      throw changed();
    if (!job) await tx.agentJob.create({ data: { cardId } });

    if (includePhotos) {
      const now = Date.now();
      const images = copied.map((data, i) => ({ id: randomUUID(), cardId, data, createdAt: new Date(now + i) }));
      await tx.cardImage.createMany({ data: images });
      ids = images.map((i) => i.id);
      offer.giftId = ids[ids.length - 1];
    } else {
      const saved = job?.options ? JSON.parse(job.options).giftId : "";
      offer.giftId = giftId ?? (ids.includes(saved) ? saved : "");
    }
    const missing = reviewOffer(offer, ids, easefyConfigured());
    const options = JSON.stringify({ ...offer, authorized: false, imageIds: ids.sort() });
    const origin = source === "local" ? "Onerundred" : "Easefy";
    const note = omitted ? " Foram copiadas as nove primeiras fotos do produto e o brinde." : "";
    await changeJob(
      tx,
      cardId,
      "draft",
      "Modelo do " + origin + " reutilizado." + note + " " + (missing || "Confira os dados antes de enviar."),
      { options },
    );
  });
  return { detail: await agentDetail(userId, cardId), omitted };
}
