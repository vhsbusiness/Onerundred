import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { pendingAdsRetry } from "./agent-activity";
import { agentOwner } from "./agent-board";
import { prisma } from "./db";
import { ApiError } from "./errors";
import { sendToUser } from "./notifications";

const pending = "agentsActive";
const request = "agentRequest";
const unread = "agentsIdle";
const read = "agentsIdleRead";
const scope = { active: true, role: "admin" };
const notice = {
  title: "Todos os agentes pararam",
  body: "Confira as etapas e veja se alguma tarefa precisa de você.",
};
const activeFor = (userId: string) => ({ userId, type: pending, period: "active" });
type Tx = Prisma.TransactionClient;

// Um único registro por administrador cobre todas as tarefas sobrepostas, mesmo
// quando terminam entre duas consultas da fila ou o servidor é reiniciado.
async function arm(tx: Tx, userId: string) {
  const key = activeFor(userId);
  await tx.notificationLog.upsert({
    where: { userId_type_period: key }, create: key, update: { sentAt: new Date() },
  });
}

export async function noteAgentWork(userId: string) {
  try {
    await arm(prisma, userId);
  } catch {
    // O registro de atividade não pode impedir uma operação já assumida pela fila.
    console.error("Não foi possível registrar a atividade dos agentes.");
  }
}

// Cores e a conexão local do AdsPower não têm estado persistido em AgentJob.
// Cada chamada tem seu próprio prazo para não deixar uma aba fechada travar o aviso.
export async function beginAgentRequest(userId: string) {
  const period = randomUUID();
  await prisma.$transaction(async tx => {
    await arm(tx, userId);
    await tx.notificationLog.create({ data: { userId, type: request, period } });
  });
  return period;
}

export async function endAgentRequest(userId: string, period: string) {
  await prisma.notificationLog.deleteMany({ where: { userId, type: request, period } });
}

async function finishCycle(userId: string, id: string, now: Date) {
  // A mesma linha serializa o início de novas chamadas e a decisão de avisar.
  // O período muda para o ID desse ciclo. Só uma réplica pode consumir a linha.
  return prisma.$transaction(async tx => {
    const key = { ...activeFor(userId), id };
    const locked = await tx.notificationLog.updateMany({
      where: { ...key, user: scope, sentAt: { lte: new Date(now.getTime() - 2_000) } },
      data: { period: "active" },
    });
    if (!locked.count) return;
    const requests = { userId, type: request };
    await tx.notificationLog.deleteMany({
      where: { ...requests, sentAt: { lte: new Date(now.getTime() - 90_000) } },
    });
    if (await tx.notificationLog.findFirst({ where: requests, select: { id: true } })) return;
    // Consulte a execução e as pausas do conector no mesmo instante. Separar as
    // consultas perderia uma ordem que muda de adsBusy para ads entre as duas.
    const jobs = await tx.agentJob.findMany({
      where: {
        card: { archivedAt: null, list: { board: agentOwner(userId) } },
        OR: [
          { status: { in: ["running", "generating", "adsBusy", "queued", "adsQueued"] } },
          { status: "ads", options: { contains: '"poll":"' } },
          { status: "ads", options: { contains: '"retryAt":' } },
        ],
      },
      select: { status: true, options: true },
    });
    for (const job of jobs) {
      if (job.status !== "ads") return;
      try {
        const order = JSON.parse(job.options);
        if (order?.poll || pendingAdsRetry(order, now.getTime())) return;
      } catch {
        // Uma ordem ilegível não pode bloquear os avisos das demais.
      }
    }
    const updated = await tx.notificationLog.updateMany({
      where: key, data: { type: unread, period: id, sentAt: now },
    });
    return updated.count === 1;
  });
}

export async function checkIdleAgents(now = new Date()) {
  const cycles = await prisma.notificationLog.findMany({
    where: { type: pending, user: scope }, select: { id: true, userId: true },
  });
  for (const { userId, id } of cycles) {
    try {
      if (!await finishCycle(userId, id, now)) continue;
      // O sininho já está salvo, mesmo se não houver inscrição ou o push falhar.
      const push = await prisma.user.findFirst({
        where: { id: userId, ...scope, notifPref: { enabled: true }, pushSubs: { some: {} } },
        select: { id: true },
      });
      if (push) await sendToUser(userId, { ...notice, url: "/agentes", tag: "agents-idle-" + id });
    } catch {
      console.error("Não foi possível processar o aviso de fim da atividade dos agentes.");
    }
  }
}

export async function listAgentAlerts(userId: string) {
  const where = { userId, user: scope };
  const [items, count] = await prisma.$transaction([
    prisma.notificationLog.findMany({
      where: { ...where, type: { in: [unread, read] } },
      orderBy: [{ sentAt: "desc" }, { id: "desc" }], take: 20,
      select: { id: true, type: true, sentAt: true },
    }),
    prisma.notificationLog.count({ where: { ...where, type: unread } }),
  ]);
  return {
    unread: count,
    items: items.map(row => ({ id: row.id, ...notice, at: row.sentAt.toISOString(), read: row.type === read })),
  };
}

export async function readAgentAlerts(userId: string, body: Record<string, unknown>) {
  const through = body.throughId !== undefined;
  const id = through ? body.throughId : body.id;
  if ((through && body.id !== undefined) || typeof id !== "string" || !id || id.length > 128)
    throw new ApiError(400, "Informe o aviso que deseja marcar como lido.");
  const where = { userId, user: scope };
  const item = await prisma.notificationLog.findFirst({
    where: { ...where, id, type: { in: [unread, read] } }, select: { sentAt: true },
  });
  if (!item) throw new ApiError(404, "Aviso não encontrado.");
  // Um aviso recebido depois de abrir o sininho deve continuar não lido.
  const selection = through
    ? { OR: [{ sentAt: { lt: item.sentAt } }, { sentAt: item.sentAt, id: { lte: id } }] }
    : { id };
  await prisma.notificationLog.updateMany({
    where: { ...where, type: unread, ...selection }, data: { type: read },
  });
  return { ok: true };
}
