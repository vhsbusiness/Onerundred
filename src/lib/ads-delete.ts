import "server-only";
import { agentOwner } from "./agent-board";
import { personalBoard } from "./agent-jobs";
import { adsCard, type AdsOrder } from "./ads-types";
import { prisma } from "./db";
import { ApiError } from "./errors";

// Só a ordem local é removida. A página, o CNAME e eventuais arquivos fora do app
// não pertencem a esta transação. O próximo uso sorteia um host diferente.
export async function deleteAdsOrder(userId: string, input: Record<string, unknown>) {
  const { cardId, version, confirmed } = input;
  if (confirmed !== true || typeof cardId !== "string" || !adsCard(cardId) || typeof version !== "string")
    throw new ApiError(400, "Confirme a exclusão desta ordem.");
  const changed = () => new ApiError(409, "A ordem mudou. Confira o cartão e tente novamente.");
  const owned = { id: cardId, archivedAt: null, list: { board: agentOwner(userId) } };
  return prisma.$transaction(async tx => {
    const job = await tx.agentJob.findFirst({
      where: { cardId, card: owned },
      select: { status: true, updatedAt: true, options: true, steps: { select: { cardId: true, boardId: true, done: true } } },
    });
    if (!job) throw new ApiError(404, "Ordem indisponível.");
    if (job.updatedAt.toISOString() !== version) throw changed();
    if (job.status === "adsBusy")
      throw new ApiError(409, "O agente está executando uma operação. Aguarde a resposta antes de excluir.");
    const order = JSON.parse(job.options) as AdsOrder;
    if (order.campaign || order.complete.includes("campaign"))
      throw new ApiError(409, "Já existe uma campanha vinculada. O domínio continua reservado para ela.");
    if (order.id !== cardId || !order.domainId || !order.domainZone || !["ads", "adsQueued"].includes(job.status))
      throw changed();
    const lock = await tx.agentJob.updateMany({
      where: { cardId, card: owned, status: job.status, updatedAt: job.updatedAt },
      data: { status: "cancelled" },
    });
    if (lock.count !== 1) throw changed();
    const binding = { id: order.domainId, userId, orderId: cardId, host: order.domain, zone: order.domainZone };
    const current = await tx.adsDomain.findFirst({ where: binding, select: { enabled: true } });
    if (!current) throw changed();
    const freed = await tx.adsDomain.updateMany({
      where: binding, data: { orderId: null, usedAt: null },
    });
    if (freed.count !== 1) throw changed();
    const pending = job.steps.find(s => !s.done && s.cardId && s.cardId === order.channelTask?.cardId);
    if (pending?.cardId) {
      await tx.card.updateMany({
        where: {
          id: pending.cardId, archivedAt: null, completedAt: null,
          list: { board: { ...personalBoard(userId), id: pending.boardId } },
        },
        data: { archivedAt: new Date() },
      });
    }
    const removed = await tx.card.deleteMany({ where: { ...owned, agent: { status: "cancelled" } } });
    if (removed.count !== 1) throw changed();
    return { zone: binding.zone, available: current.enabled };
  });
}
