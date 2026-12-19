import "server-only";
import { randomInt } from "node:crypto";
import { parse } from "tldts";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { ApiError } from "./errors";

type Tx = Prisma.TransactionClient;
type Reservation = { id: string; zone: string; host: string };
type StockItem = Reservation & { state: "available" | "reserved" | "used" | "blocked"; orderId?: string };
type DomainOrder = {
  id: string;
  domain: string;
  domainId?: string;
  domainZone?: string;
  page?: { host: string; zone: string };
};

const fields = { id: true, zone: true, host: true } as const;
const prefixes = ["store", "shop", "app", "buy", "learn", "now", "news"];
const maxZoneLength = 253 - 1 - Math.max(...prefixes.map((prefix) => prefix.length));
const oldest: Prisma.AdsDomainOrderByWithRelationInput[] = [{ createdAt: "asc" }, { id: "asc" }];
const unavailable = () => new ApiError(409, "Confira a reserva e o domínio desta ordem antes de continuar.");
const duplicate = () => new ApiError(409, "Um dos domínios já está cadastrado em outro estoque.");
const validId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,128}$/.test(id);
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const uniqueConflict = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

async function admin(tx: Tx, userId: string) {
  if (
    typeof userId !== "string" ||
    !userId ||
    !(await tx.user.findFirst({ where: { id: userId, role: "admin", active: true }, select: { id: true } }))
  )
    throw new ApiError(403, "Apenas administradores ativos podem gerenciar domínios.");
}

// A configuração do Easefy calcula a zona com a mesma lista de sufixos públicos e privados.
function domainBatch(input: unknown) {
  const rows = typeof input === "string" && input.length <= 32_000 ? input.split(/\r?\n/).filter((s) => s.trim()) : input;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 100)
    throw new ApiError(400, "Cadastre de 1 a 100 domínios por vez, um por linha.");
  const zones = new Set<string>();
  for (const item of rows) {
    const zone = typeof item === "string" ? item.trim().toLowerCase() : "";
    if (!zone || zone.length > maxZoneLength || !zone.split(".").every((part) => label.test(part)))
      throw new ApiError(400, "Informe os domínios comprados sem protocolo, porta, caminho ou subdomínio.");
    const parsed = parse(zone, { allowPrivateDomains: true });
    if (!parsed.isIcann || parsed.isPrivate || parsed.domain !== zone || !/\.[a-z]{2,63}$/.test(zone))
      throw new ApiError(400, "Confira o domínio registrado, como loja.com.br, sem subdomínio.");
    zones.add(zone);
  }
  return [...zones];
}

export async function listDomains(userId: string): Promise<StockItem[]> {
  await admin(prisma, userId);
  const rows = await prisma.adsDomain.findMany({
    where: { userId },
    orderBy: oldest,
    select: { ...fields, orderId: true, enabled: true, usedAt: true },
  });
  return rows.map(({ id, zone, host, enabled, usedAt, orderId }) => ({
    id,
    zone,
    host: orderId ? host : zone,
    ...(orderId && { orderId }),
    state: !enabled ? "blocked" : usedAt ? "used" : orderId ? "reserved" : "available",
  }));
}

export async function addDomains(userId: string, zones: unknown) {
  await admin(prisma, userId);
  const batch = domainBatch(zones);
  try {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.adsDomain.findMany({
        where: { zone: { in: batch } },
        select: { userId: true, zone: true },
      });
      if (existing.some((item) => item.userId !== userId)) throw duplicate();
      const registered = new Set(existing.map((item) => item.zone));
      const fresh = batch.filter((zone) => !registered.has(zone));
      if (fresh.length) await tx.adsDomain.createMany({ data: fresh.map((zone) => ({ zone, host: zone, userId })) });
    });
  } catch (error) {
    if (uniqueConflict(error)) throw duplicate();
    throw error;
  }
  return listDomains(userId);
}

export async function setDomainEnabled(userId: string, id: string, enabled: boolean) {
  if (!validId(id) || typeof enabled !== "boolean") throw new ApiError(400, "Confira o domínio e o estado solicitado.");
  await prisma.$transaction(async (tx) => {
    await admin(tx, userId);
    const domain = await tx.adsDomain.findFirst({ where: { id, userId }, select: { orderId: true, enabled: true } });
    if (!domain) throw new ApiError(404, "Domínio indisponível.");
    if (domain.enabled === enabled) return;
    if (domain.orderId) {
      const cardId = domain.orderId;
      const job = await tx.agentJob.findUnique({
        where: { cardId },
        select: {
          updatedAt: true,
          card: { select: { list: { select: { board: { select: { userId: true, type: true } } } } } },
        },
      });
      if (job) {
        if (job.card.list.board.userId !== userId || job.card.list.board.type !== "agents") throw unavailable();
        // Serializa o bloqueio com o claim do executor, sem alterar a versão da ordem.
        const lock = await tx.agentJob.updateMany({
          where: { cardId, updatedAt: job.updatedAt, status: { not: "adsBusy" } },
          data: { updatedAt: job.updatedAt },
        });
        if (!lock.count) throw new ApiError(409, "Aguarde a operação desta ordem terminar e atualize o estoque.");
      }
    }
    // Nem bloquear nem reativar apagam a reserva ou a data de uso.
    const changed = await tx.adsDomain.updateMany({
      where: { id, userId, orderId: domain.orderId, enabled: domain.enabled },
      data: { enabled },
    });
    if (!changed.count) throw unavailable();
  });
  return listDomains(userId);
}

export async function reserveDomain(tx: Tx, userId: string, orderId: string): Promise<Reservation> {
  if (!validId(orderId)) throw unavailable();
  await admin(tx, userId);
  const available = { userId, enabled: true, usedAt: null, orderId: null };
  for (;;) {
    const previous = await tx.adsDomain.findFirst({ where: { orderId, userId }, select: { ...fields, enabled: true } });
    if (previous) {
      if (!previous.enabled) throw unavailable();
      return { id: previous.id, zone: previous.zone, host: previous.host };
    }
    const remaining = await tx.adsDomain.count({ where: available });
    if (!remaining) throw new ApiError(409, "Não há domínio disponível para esta ordem. Confira o estoque.");
    const candidate = await tx.adsDomain.findFirst({
      where: available,
      orderBy: oldest,
      skip: randomInt(remaining),
      select: fields,
    });
    if (!candidate) continue; // Outra ordem ou bloqueio reduziu o estoque após a contagem.
    // O host anterior pode continuar publicado no Easefy após excluir um teste.
    const choices = prefixes.filter(p => p + "." + candidate.zone !== candidate.host);
    const host = choices[randomInt(choices.length)] + "." + candidate.zone;
    try {
      // A condição é repetida no UPDATE. Outra transação pode ter reservado ou bloqueado a zona.
      const claim = await tx.adsDomain.updateMany({ where: { ...available, ...candidate }, data: { orderId, host } });
      if (claim.count === 1) return { ...candidate, host };
    } catch (error) {
      if (uniqueConflict(error)) throw unavailable();
      throw error;
    }
  }
}

export async function assertDomain(userId: string, order: DomainOrder): Promise<void> {
  await admin(prisma, userId);
  if (!validId(order.id) || (order.domainId !== undefined && !validId(order.domainId))) throw unavailable();
  const domain = await prisma.adsDomain.findFirst({ where: { userId, orderId: order.id, enabled: true }, select: fields });
  if (
    !domain ||
    (order.domainId && domain.id !== order.domainId) ||
    order.domain !== domain.host ||
    (order.domainZone !== undefined && order.domainZone !== domain.zone) ||
    (order.page !== undefined &&
      (!order.page ||
        typeof order.page.host !== "string" ||
        order.page.zone !== domain.zone ||
        order.page.host + "." + domain.zone !== domain.host))
  )
    throw unavailable();
}

export async function useDomain(tx: Tx, userId: string, orderId: string): Promise<void> {
  if (!validId(orderId)) throw unavailable();
  await admin(tx, userId);
  const where = { userId, orderId, enabled: true };
  const result = await tx.adsDomain.updateMany({ where: { ...where, usedAt: null }, data: { usedAt: new Date() } });
  if (!result.count && !(await tx.adsDomain.findFirst({ where: { ...where, usedAt: { not: null } }, select: { id: true } })))
    throw unavailable();
}
