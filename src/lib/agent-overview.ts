import { agentBoardId, agentOwner } from "./agent-board";
import { easefyConfigured } from "./agent-offer";
import type { AgentOverview, AgentStatus } from "./agent-types";
import { activityFor } from "./agent-activity";
import { prisma } from "./db";

export async function agentOverview(userId: string): Promise<AgentOverview> {
  const boardId = await agentBoardId(userId);
  const where = { list: { boardId, board: agentOwner(userId) }, archivedAt: null };
  const [tasks, events] = await Promise.all([
    prisma.card.findMany({
      where,
      orderBy: [{ list: { position: "asc" } }, { position: "asc" }],
      select: {
        id: true,
        title: true,
        list: { select: { priority: true } },
        agent: { select: { status: true, message: true, url: true, options: true } },
      },
    }),
    prisma.agentEvent.findMany({
      where: { job: { card: where } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
      select: {
        id: true,
        jobId: true,
        message: true,
        createdAt: true,
        job: { select: { card: { select: { title: true } } } },
      },
    }),
  ]);
  return {
    boardId,
    configured: easefyConfigured(),
    tasks: tasks.map(({ id, title, list, agent }) => ({
      id,
      title,
      priority: list.priority,
      status: (agent?.status ?? "draft") as AgentStatus,
      message: agent?.message ?? "Aguardando envio",
      url: agent?.url ?? null,
      ...activityFor(id, (agent?.status ?? "draft") as AgentStatus, agent?.options ?? ""),
    })),
    events: events.map((e) => ({
      id: e.id,
      cardId: e.jobId,
      title: e.job.card.title,
      message: e.message,
      at: e.createdAt.toISOString(),
    })),
  };
}
