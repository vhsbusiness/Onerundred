import { personalBoard } from "./agent-jobs";
import { prisma } from "./db";
import { sendToUser } from "./notifications";

// Só após o commit. Não exponha o texto privado da tarefa nem o ID do Google Ads na tela bloqueada.
export async function notifyAgentTask(userId: string, cardId: string, source: "offer" | "channel") {
  try {
    const board = {
      ...personalBoard(userId),
      user: { active: true, role: "admin", notifPref: { enabled: true }, pushSubs: { some: {} } },
    };
    const card = await prisma.card.findFirst({
      where: { id: cardId, archivedAt: null, completedAt: null, list: { board } },
      select: { list: { select: { boardId: true } } },
    });
    if (!card) return;

    // A restrição única reserva um envio por cartão, inclusive entre réplicas.
    const reservation = await prisma.notificationLog.create({
      data: { userId, type: "agentTask", period: cardId },
      select: { id: true },
    });
    const delivered = await sendToUser(userId, {
      title: source === "channel" ? "Google Ads · Nova tarefa" : "Operador de ofertas · Nova tarefa",
      body: source === "channel"
        ? "Crie o canal do YouTube. Toque para conferir a conta."
        : "Uma etapa da oferta aguarda sua ação. Toque para abrir a tarefa.",
      url: `/quadros/${encodeURIComponent(card.list.boardId)}?card=${encodeURIComponent(cardId)}`,
      tag: "agent-task-" + cardId,
    }).catch(() => 0);
    if (!delivered) await prisma.notificationLog.deleteMany({ where: { id: reservation.id, userId } });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return;
    console.error("Não foi possível enviar o aviso de tarefa do agente.");
  }
}
