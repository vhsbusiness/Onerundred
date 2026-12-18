import { prisma } from "./db";
import { ApiError } from "./errors";

export const agentOwner = (userId: string) => ({
  type: "agents",
  userId,
  user: { role: "admin", active: true },
});

export function fixedAgentBoard(board: { type: string }) {
  if (board.type === "agents")
    throw new ApiError(409, "O quadro Agentes tem três listas fixas. O operador conclui as tarefas.");
}

export async function ensureAgentBoard(userId: string) {
  const admin = await prisma.user.findFirst({
    where: { id: userId, role: "admin", active: true },
    select: { id: true },
  });
  if (!admin) return null;
  const id = "agents-" + userId;
  const existing = await prisma.board.findFirst({ where: { id, ...agentOwner(userId) }, select: { id: true } });
  if (existing) return existing;
  try {
    return await prisma.board.create({
      data: {
        id,
        userId,
        type: "agents",
        name: "Agentes",
        position: -1,
        lists: {
          create: [
            { name: "Tarefas principais", position: 0, priority: 1 },
            { name: "Tarefas secundárias", position: 1, priority: 2 },
            { name: "Tarefas feitas", position: 2, priority: 3, kind: "done" },
          ],
        },
      },
      select: { id: true },
    });
  } catch (error) {
    const concurrent = await prisma.board.findFirst({ where: { id, ...agentOwner(userId) }, select: { id: true } });
    if (concurrent) return concurrent;
    throw error;
  }
}

export async function agentBoardId(userId: string) {
  const board = await ensureAgentBoard(userId);
  if (!board) throw new ApiError(403, "Apenas administradores podem operar agentes.");
  return board.id;
}
