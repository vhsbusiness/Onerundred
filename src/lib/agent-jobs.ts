import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { ApiError } from "./errors";
import { agentBoardId, agentOwner } from "./agent-board";
import { adsCard } from "./ads-types";
import { easefyConfigured, parseOffer, validMaterial, verifiedReviewUrl } from "./agent-offer";
import { syncOffer } from "./agent-generation";
import { shortText } from "./organizer-input";
import { boardAccess, ensureDefaultBoard, MAX_CARD_IMAGES, MAX_CARD_IMAGE_CHARS } from "./repo";
import { mindBranchIds } from "./mind-tree";
import { todayKey } from "./time";
import { validColorPlan, type AgentDetail, type AgentStatus } from "./agent-types";
import type { ListKind } from "./types";

type Tx = Prisma.TransactionClient;
type Input = Record<string, unknown>;
type Offer = AgentDetail["offer"];
export const personalBoard = (userId: string) => ({
  userId,
  type: "tasks",
  members: { none: {} },
  invites: { none: { status: "pending" } },
});
const agentTask = (userId: string, id: string) => ({ id, archivedAt: null, list: { board: agentOwner(userId) } });
const destinations = async (userId: string) => {
  await ensureDefaultBoard(userId);
  return prisma.board.findMany({
    where: personalBoard(userId),
    orderBy: { position: "asc" },
    select: {
      id: true,
      name: true,
      lists: {
        where: { kind: { not: "done" } },
        orderBy: { position: "asc" },
        select: { id: true, name: true, kind: true },
      },
    },
  });
};

export async function agentDetail(userId: string, id: string): Promise<AgentDetail> {
  if (adsCard(id)) throw new ApiError(404, "Tarefa de oferta não encontrada.");
  const card = await prisma.card.findFirst({
    where: agentTask(userId, id),
    select: {
      title: true,
      description: true,
      images: { orderBy: { createdAt: "asc" }, select: { id: true } },
      agent: { include: { steps: { orderBy: { position: "asc" } } } },
    },
  });
  if (!card) throw new ApiError(404, "Demanda não encontrada.");
  const boards = await destinations(userId);
  const job = card.agent;
  const { title, country, version, gender, giftId, material = "", reusedFrom, colors }: Offer = job?.options
    ? JSON.parse(job.options)
    : {
        ...parseOffer(card.title, card.description),
        material: "",
        giftId: "",
      };
  const ids = card.images.map((image) => image.id);
  const offer = {
    title, country, version, gender, material, giftId: ids.includes(giftId) ? giftId : "",
    ...(reusedFrom && { reusedFrom }),
    ...(validColorPlan(colors, ids, giftId) && { colors }),
  };
  return {
    configured: easefyConfigured(),
    offer,
    status: (job?.status ?? "draft") as AgentStatus,
    message: job?.message ?? "",
    url: job?.url ?? null,
    destinations: boards
      .filter((b) => b.lists.length)
      .map((b) => ({ ...b, lists: b.lists.map((l) => ({ ...l, kind: l.kind as ListKind })) })),
    steps: (job?.steps ?? []).map(({ id, title, cardId, boardId, listId, done }) => {
      const board = boards.find((b) => b.id === boardId);
      const list = board?.lists.find((l) => l.id === listId);
      return {
        id,
        title,
        cardId,
        boardId,
        listId,
        done,
        boardName: board?.name ?? "Quadro indisponível",
        listName: list?.name ?? "Lista indisponível",
      };
    }),
  };
}

export async function changeJob(
  tx: Tx,
  cardId: string,
  status: AgentStatus,
  message: string,
  data: { options?: string; url?: string } = {},
) {
  await tx.agentJob.update({ where: { cardId }, data: { ...data, status, message, events: { create: { message } } } });
}

export function readOffer(body: Input): Offer {
  const field = (key: string, max: number) => {
    const value = body[key] ?? "";
    if (typeof value !== "string" || value.length > max) throw new ApiError(400, "Dados da oferta inválidos.");
    return value.trim();
  };
  const offer = {
    title: field("title", 500),
    country: field("country", 2),
    version: field("version", 12),
    gender: field("gender", 10),
    material: field("material", 1000),
    giftId: field("giftId", 100),
  };
  if (offer.material && !validMaterial(offer.material)) throw new ApiError(400, "Informe o material em uma única linha.");
  if (
    !["", "uk", "au", "de", "at", "ch", "fr", "jp"].includes(offer.country) ||
    !["1", "2", "3", "respondify", "aquecimento"].includes(offer.version) ||
    !["masculino", "feminino"].includes(offer.gender)
  )
    throw new ApiError(400, "Confira país, versão e gênero.");
  return offer;
}

export function reviewOffer(offer: Offer, imageIds: string[], configured: boolean) {
  const missing = [];
  if (!offer.title) missing.push("nome do produto");
  if (!offer.country) missing.push("país");
  if (!validMaterial(offer.material)) missing.push("material do produto");
  if (!imageIds.some((id) => id !== offer.giftId)) missing.push("foto do produto");
  if (!imageIds.includes(offer.giftId)) missing.push("foto marcada como brinde");
  if (!configured) missing.push("conexão com o Easefy");
  return missing.length ? "Falta conferir " + missing.join(", ") + "." : "";
}

export async function editJob(userId: string, cardId: string, body: Input) {
  if (adsCard(cardId)) throw new ApiError(404, "Tarefa de oferta não encontrada.");
  const { action } = body;
  if (action === "sync" || action === "generate") {
    if (action === "generate" && (body.confirmed !== true || !validMaterial(body.material)))
      throw new ApiError(400, "Informe o material e confirme a geração das imagens.");
    await syncOffer(userId, cardId, action === "generate" && validMaterial(body.material) ? body.material.trim() : undefined);
    return agentDetail(userId, cardId);
  }
  await prisma.$transaction(async (tx) => {
    // Serialize edits with the worker before testing whether a send is still allowed.
    const locked = await tx.card.updateMany({
      where: { ...agentTask(userId, cardId), completedAt: null },
      data: { position: { increment: 0 } },
    });
    if (!locked.count) throw new ApiError(404, "Demanda aberta não encontrada.");
    const job = await tx.agentJob.upsert({
      where: { cardId },
      update: {},
      create: { cardId },
      include: { steps: { orderBy: { position: "asc" } }, card: { select: { images: { select: { id: true } } } } },
    });
    if (action === "reset" && job.status === "uncertain" && body.confirmed === true) {
      await changeJob(
        tx,
        cardId,
        "draft",
        "Ausência do rascunho conferida pelo administrador. Revise antes de reenviar.",
      );
      return;
    }
    if (action === "resolve" && job.status === "uncertain") {
      const url = verifiedReviewUrl(body.url);
      if (!url) throw new ApiError(400, "Use o link de confirmação do rascunho no seu Easefy.");
      await attachDraft(tx, cardId, url);
      return;
    }
    if (action === "material" && job.status === "review") {
      if (!validMaterial(body.material)) throw new ApiError(400, "Informe o material em uma linha de até 1.000 caracteres.");
      const options = JSON.stringify({ ...JSON.parse(job.options), material: body.material.trim() });
      await changeJob(tx, cardId, "review", "Material salvo. Confirme a geração das imagens.", { options });
      return;
    }
    if (action === "cancel") {
      const stopped = await tx.agentJob.updateMany({
        where: { cardId, status: { in: ["waiting", "queued"] } },
        data: { status: "draft" },
      });
      if (!stopped.count) throw new ApiError(409, "Não é possível cancelar nesta fase.");
      await changeJob(tx, cardId, "draft", "Envio cancelado. As etapas já criadas foram mantidas.");
      return;
    }
    if (!["draft", "error"].includes(job.status)) throw new ApiError(409, "A tarefa já foi enviada. Confira o status.");
    if (action === "step") {
      if (job.steps.length >= 30) throw new ApiError(400, "O limite é de 30 etapas por demanda.");
      const title = shortText(body.title, "etapa", 200);
      const list = await tx.list.findFirst({
        where: { id: shortText(body.listId, "destino"), kind: { not: "done" }, board: personalBoard(userId) },
      });
      if (!list) throw new ApiError(400, "Escolha uma lista aberta em um quadro privado de tarefas.");
      await tx.agentStep.create({
        data: {
          jobId: cardId,
          title,
          listId: list.id,
          boardId: list.boardId,
          position: (job.steps.at(-1)?.position ?? -1) + 1,
        },
      });
      await changeJob(tx, cardId, "draft", "Etapa adicionada.");
    } else if (action === "removeStep") {
      const removed = await tx.agentStep.deleteMany({ where: { jobId: cardId, id: shortText(body.stepId, "etapa") } });
      if (!removed.count) throw new ApiError(404, "Etapa não encontrada.");
      await changeJob(tx, cardId, "draft", "Etapa desvinculada.");
    } else if (action === "check" || action === "run") {
      const offer = readOffer(body);
      // Only the reuse endpoint records provenance. Never trust a source supplied by the client.
      if (job.options) offer.reusedFrom = JSON.parse(job.options).reusedFrom;
      const ids = job.card.images.map((i) => i.id);
      if (body.colors !== undefined) {
        if (!validColorPlan(body.colors, ids, offer.giftId))
          throw new ApiError(409, "As fotos mudaram. Confira o brinde e a ordem das cores.");
        const { order, avatar, detail } = body.colors;
        offer.colors = { order, avatar, detail };
      }
      if (
        action === "run" &&
        (!Array.isArray(body.imageIds) || JSON.stringify([...body.imageIds].sort()) !== JSON.stringify(ids.sort()))
      )
        throw new ApiError(409, "Os anexos mudaram. Reabra a tarefa antes de enviar.");
      const missing = reviewOffer(offer, ids, easefyConfigured());
      if (action === "run" && missing && !job.steps.some((s) => !s.done)) throw new ApiError(400, missing);
      // Authorize only the exact inputs reviewed. A later configuration change must not trigger a paid request.
      const options = JSON.stringify({ ...offer, authorized: !missing, imageIds: ids.sort() });
      if (action === "check")
        await changeJob(tx, cardId, "draft", missing || "Dados revisados. Pronto para enviar.", { options });
      else await changeJob(tx, cardId, "queued", "Demanda recebida pelo operador.", { options });
    } else throw new ApiError(400, "Ação inválida.");
  });
  return agentDetail(userId, cardId);
}

export async function branchToAgent(userId: string, body: Input) {
  const mapId = shortText(body.boardId, "mapa"),
    nodeId = shortText(body.nodeId, "ramo");
  const priority = body.priority;
  if (priority !== 1 && priority !== 2) throw new ApiError(400, "Escolha uma fila de tarefas.");
  const boardId = await agentBoardId(userId);
  return prisma.$transaction(async (tx) => {
    const nodes = await tx.mindNode.findMany({
      where: { boardId: mapId, board: { type: "mindmap", ...boardAccess(userId) } },
      orderBy: [{ y: "asc" }, { x: "asc" }],
      select: { id: true, title: true, parentId: true, link: true },
    });
    const index = new Map(nodes.map((n) => [n.id, n]));
    const root = index.get(nodeId);
    if (!root) throw new ApiError(404, "Ramo indisponível.");
    const branch = [...mindBranchIds(nodes, [nodeId])];
    const lines: string[] = [];
    const depths = new Map<string, number>();
    for (const id of branch) {
      const n = index.get(id)!;
      const depth = id === nodeId ? 0 : (depths.get(n.parentId ?? "") ?? 0) + 1;
      depths.set(id, depth);
      if (depth || n.link)
        lines.push("  ".repeat(Math.min(depth, 16)) + (depth ? "- " + n.title : "") + (n.link ? " " + n.link : ""));
    }
    const description = lines.join("\n").trim();
    if (description.length > 100000) throw new ApiError(400, "Ramo extenso demais. Envie um sub-ramo.");
    const photos = await tx.mindNode.findMany({
      where: { id: { in: branch }, boardId: mapId, imageData: { not: "" } },
      select: { id: true, imageData: true },
      take: MAX_CARD_IMAGES + 1,
    });
    if (photos.length > MAX_CARD_IMAGES || photos.some((i) => i.imageData.length > MAX_CARD_IMAGE_CHARS))
      throw new ApiError(400, "Envie um ramo menor, com até 10 imagens de 500 KB cada.");
    const list = await tx.list.findFirstOrThrow({ where: { boardId, board: agentOwner(userId), priority } });
    const last = await tx.card.aggregate({ where: { listId: list.id }, _max: { position: true } });
    const card = await tx.card.create({
      data: {
        listId: list.id,
        originBoardId: boardId,
        position: (last._max.position ?? -1) + 1,
        scheduledFor: todayKey(),
        priority,
        title: root.title.trim() || "Oferta do mapa mental",
        description,
        images: { create: photos.map((i) => ({ data: i.imageData })) },
        agent: { create: { events: { create: { message: "Ramo recebido do mapa mental." } } } },
      },
    });
    return { boardId, cardId: card.id };
  });
}

export async function attachDraft(tx: Tx, cardId: string, url: string) {
  await changeJob(tx, cardId, "review", "Rascunho no Easefy. Confira o material e confirme a geração das imagens.", { url });
}
