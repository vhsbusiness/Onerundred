import { checkIdleAgents, noteAgentWork } from "./agent-idle";
import { notifyAgentTask } from "./agent-task-notification";
import { agentOwner } from "./agent-board";
import { attachDraft, changeJob, personalBoard, reviewOffer } from "./agent-jobs";
import { refreshOffers } from "./agent-generation";
import { refreshAds } from "./ads-jobs";
import { easefyConfigured, OfferInputError, OfferUncertainError, prepareOffer } from "./agent-offer";
import { validColorPlan, type AgentDetail } from "./agent-types";
import { prisma } from "./db";
import { todayKey, tomorrowKey } from "./time";

type AuthorizedOffer = AgentDetail["offer"] & { authorized: boolean; imageIds: string[] };

async function advance(userId: string, cardId: string) {
  return prisma.$transaction(async (tx) => {
    // The claim, completion of a personal step and creation of the next one are atomic.
    const cardWhere = { id: cardId, archivedAt: null, completedAt: null, list: { board: agentOwner(userId) } };
    const locked = await tx.card.updateMany({ where: cardWhere, data: { position: { increment: 0 } } });
    if (!locked.count) return;
    const claim = await tx.agentJob.updateMany({
      where: { cardId, status: { in: ["queued", "waiting"] } },
      data: { status: "running" },
    });
    if (!claim.count) return;
    const job = await tx.agentJob.findUniqueOrThrow({
      where: { cardId },
      include: {
        card: {
          select: { title: true, list: { select: { boardId: true } }, images: { orderBy: { createdAt: "asc" } } },
        },
        steps: { where: { done: false }, orderBy: { position: "asc" } },
      },
    });
    for (const step of job.steps) {
      const board = { ...personalBoard(userId), id: step.boardId };
      if (step.cardId) {
        const task = await tx.card.findFirst({
          where: { id: step.cardId, list: { board } },
          select: { completedAt: true, archivedAt: true },
        });
        if (!task || (task.archivedAt && !task.completedAt)) {
          await changeJob(tx, cardId, "error", "Etapa indisponível. Revise o cartão pessoal ou desvincule a etapa.");
          return { failed: true };
        }
        if (!task.completedAt) {
          await tx.agentJob.update({ where: { cardId }, data: { status: "waiting" } });
          return;
        }
        await tx.agentStep.update({ where: { id: step.id }, data: { done: true } });
        await tx.agentEvent.create({ data: { jobId: cardId, message: "Etapa concluída · " + step.title } });
        continue;
      }
      const list = await tx.list.findFirst({ where: { id: step.listId, board, kind: { not: "done" } } });
      if (!list) {
        await changeJob(tx, cardId, "error", "A lista da sua etapa não está disponível. Escolha uma lista privada.");
        return { failed: true };
      }
      const last = await tx.card.aggregate({ where: { listId: list.id }, _max: { position: true } });
      const task = await tx.card.create({
        data: {
          title: step.title,
          description: "Etapa da demanda “" + job.card.title + "”. Conclua esta tarefa para o operador continuar.",
          originBoardId: step.boardId,
          listId: list.id,
          position: (last._max.position ?? -1) + 1,
          scheduledFor: list.kind === "tomorrow" ? tomorrowKey() : todayKey(),
          priority: list.priority,
        },
      });
      await tx.agentStep.update({ where: { id: step.id }, data: { cardId: task.id } });
      await changeJob(tx, cardId, "waiting", "Aguardando sua etapa · " + step.title);
      return { stepTaskId: task.id };
    }

    const offer: AuthorizedOffer = JSON.parse(job.options);
    const photos = job.card.images;
    const ids = photos.map((i) => i.id).sort();
    const missing = reviewOffer(offer, ids, easefyConfigured());
    if (missing || !offer.authorized || JSON.stringify(ids) !== JSON.stringify(offer.imageIds) ||
        (offer.colors && !validColorPlan(offer.colors, ids, offer.giftId))) {
      await changeJob(tx, cardId, "error", missing || "Revise os dados atualizados e autorize o envio.");
      return { failed: true };
    }
    await changeJob(tx, cardId, "running", "Preparando o rascunho no Easefy.");
    const products = photos.filter((p) => p.id !== offer.giftId);
    const index = (id: string) => products.findIndex((p) => p.id === id);
    return {
      title: offer.title,
      country: offer.country,
      gender: offer.gender,
      material: offer.material,
      version: offer.version,
      images: [...products, ...photos.filter((p) => p.id === offer.giftId)].map((p) => p.data),
      colors: offer.colors && {
        order: offer.colors.order.map(index), avatar: index(offer.colors.avatar), detail: index(offer.colors.detail),
      },
    };
  });
}

async function processTask(userId: string, cardId: string) {
  const request = await advance(userId, cardId);
  if (!request) return;
  await noteAgentWork(userId);
  if ("failed" in request) return;
  if (request.stepTaskId !== undefined) return notifyAgentTask(userId, request.stepTaskId, "offer");
  // No open DB transaction during a potentially paid, non-idempotent request.
  try {
    const result = await prepareOffer(request);
    await prisma.$transaction((tx) => attachDraft(tx, cardId, result.url));
  } catch (error) {
    const known = error instanceof OfferInputError;
    await prisma.$transaction((tx) =>
      changeJob(tx, cardId, known ? "error" : "uncertain", known ? error.message : new OfferUncertainError().message),
    );
  }
}

let working = false;
export async function processAgentQueue() {
  if (working) return;
  working = true;
  try {
    const owner = { type: "agents", user: { role: "admin", active: true } };
    const jobs = await prisma.agentJob.findMany({
      where: { status: { in: ["queued", "waiting", "running"] }, card: { archivedAt: null, list: { board: owner } } },
      orderBy: [{ card: { list: { priority: "asc" } } }, { card: { position: "asc" } }, { updatedAt: "asc" }],
      select: {
        cardId: true,
        status: true,
        updatedAt: true,
        card: { select: { list: { select: { board: { select: { userId: true } } } } } },
        steps: {
          where: { done: false },
          orderBy: { position: "asc" },
          take: 1,
          select: { cardId: true, boardId: true },
        },
      },
    });
    // Only lock waiting jobs when the corresponding card changed or vanished.
    const waiting = jobs.flatMap((j) => (j.status === "waiting" && j.steps[0]?.cardId ? [j.steps[0].cardId] : []));
    const open = waiting.length
      ? await prisma.card.findMany({
          where: {
            id: { in: waiting },
            archivedAt: null,
            completedAt: null,
            list: { board: { type: "tasks", members: { none: {} }, invites: { none: { status: "pending" } } } },
          },
          select: { id: true, list: { select: { boardId: true } } },
        })
      : [];
    const current = new Map(open.map((c) => [c.id, c.list.boardId]));
    for (const job of jobs) {
      const { cardId, status } = job;
      const step = job.steps[0];
      if (status === "waiting" && step?.cardId && current.get(step.cardId) === step.boardId) continue;
      if (status === "running") {
        if (Date.now() - job.updatedAt.getTime() > 5 * 60_000) {
          await prisma.$transaction(async (tx) => {
            const found = await tx.agentJob.updateMany({
              where: { cardId, status, updatedAt: job.updatedAt },
              data: { status: "uncertain" },
            });
            if (found.count) await changeJob(tx, cardId, "uncertain", new OfferUncertainError().message);
          });
        }
        continue;
      }
      try {
        await processTask(job.card.list.board.userId, cardId);
      } catch {
        console.error("Não foi possível processar uma demanda de Agentes.");
      }
    }
  } finally {
    working = false;
  }
}

export function startAgentWorker() {
  const g = globalThis as typeof globalThis & { __agentTimer?: ReturnType<typeof setInterval> };
  if (g.__agentTimer) return;
  g.__agentTimer = setInterval(() => {
    void checkIdleAgents().catch(() => console.error("Não foi possível verificar os avisos dos agentes."));
    void processAgentQueue().catch(() => console.error("Não foi possível consultar a fila de Agentes."));
    void refreshOffers().catch(() => console.error("Não foi possível atualizar o estado das ofertas."));
    void refreshAds().catch(() => console.error("Não foi possível atualizar as campanhas."));
  }, 10_000);
  g.__agentTimer.unref();
}
