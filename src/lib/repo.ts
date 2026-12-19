import { personalKeyRequest } from "./board-scope";
import { ensureAgentBoard, fixedAgentBoard } from "./agent-board";
import { FAVORITE_BOARDS_LIMIT_MESSAGE, MAX_FAVORITE_BOARDS } from "./favorite-boards";
import { MAX_CHECKLIST_ITEMS, MAX_CHECKLIST_TEXT, type NewChecklistItem } from "./checklist-input";
import { mindFoldKey, readMindFolds } from "./mind-fold-state";
import { MIND_TITLE_MAX_LENGTH } from "./mind-title";
import { Prisma } from "@/generated/prisma/client";
import { breakError, sortedBreaks, storedBreaks, totalWorkedMs, workedMs } from "./work-breaks";
import { readWorkChimeSetting } from "./work-chime-settings";
import { WORK_CYCLE_KEY, unfinishedWorkStart, rememberWorkStart } from "./work-cycle";
import { parseLabels, readLabels } from "./labels";
import { subDays } from "date-fns";
import { prisma } from "./db";
import { DEFAULT_THEME, isTheme, DEFAULT_DESIGN, isDesign } from "./theme";
import { ApiError } from "./errors";
import { isOverdue, periodScore, type MetricCard, workVerdict } from "./metrics";
import { autoMarkMissedDays } from "./projects";
import { autoStopForgottenLeisure } from "./leisure";
import {
  dayKey,
  dayRange,
  monthRange,
  sumSessions,
  todayKey,
  tomorrowKey,
  weekRange,
  keyToDate,
} from "./time";
import type {
  ArchivedCard,
  BoardDTO,
  BoardType,
  BoardSummary,
  CardDTO,
  DashboardDTO,
  ListDTO,
  ListKind,
  SessionDTO,
  SettingsDTO,
  TargetsDTO,
  RecurringDTO,
  DayReviewDTO,
  TodayCard,
  WorkState,
  WorkBreak,
  WorkSessionDTO,
  BoardListsDTO,
} from "./types";

/*
 * Todas as funções recebem o `userId` do usuário logado e só enxergam os dados dele.
 * Quadros pertencem ao usuário; listas, tarefas e sessões de tarefa chegam ao usuário
 * pelo quadro. Sessões de trabalho e preferências são por usuário.
 */

/* ───────────────────────── Serialização ───────────────────────── */

interface SessionRow {
  id: string;
  startedAt: Date;
  endedAt: Date | null;
}

interface CardRow {
  labels: string;
  id: string;
  listId: string;
  title: string;
  description: string;
  priority: number;
  position: number;
  estimatedMinutes: number | null;
  scheduledFor: string;
  createdAt: Date;
  completedAt: Date | null;
  archivedAt: Date | null;
  sessions: SessionRow[];
  checklist?: { id: string; text: string; done: boolean; position: number }[];
  postponements?: { dayKey: string }[];
  recurring?: { id: string; listId: string; title: string; weekdays: string; active: boolean } | null;
  agent?: {status:string; message:string; url:string|null} | null;
  images?: { id: string }[];
}

export function serializeSession(s: SessionRow): SessionDTO {
  return {
    id: s.id,
    startedAt: s.startedAt.toISOString(),
    endedAt: s.endedAt ? s.endedAt.toISOString() : null,
  };
}

function serializeWorkSession(s: SessionRow & { breaks: string }): WorkSessionDTO {
  return { ...serializeSession(s), breaks: storedBreaks(s), ms: workedMs(s) };
}

export function parseWeekdays(v: string): number[] {
  return v
    .split(",")
    .map((x) => Number(x))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    .sort((a, b) => a - b);
}

export function serializeRecurring(r: { id: string; listId: string; title: string; weekdays: string; active: boolean }): RecurringDTO {
  return { id: r.id, listId: r.listId, title: r.title, weekdays: parseWeekdays(r.weekdays), active: r.active };
}

export function serializeCard(c: CardRow): CardDTO {
  const closed = c.sessions.filter((s) => s.endedAt);
  const running = c.sessions.find((s) => !s.endedAt);
  return {
    agent: c.agent as CardDTO["agent"],
    id: c.id,
    listId: c.listId,
    title: c.title,
    description: c.description,
    labels: readLabels(c.labels),
    priority: c.priority,
    position: c.position,
    estimatedMinutes: c.estimatedMinutes,
    scheduledFor: c.scheduledFor,
    createdAt: c.createdAt.toISOString(),
    completedAt: c.completedAt ? c.completedAt.toISOString() : null,
    archivedAt: c.archivedAt ? c.archivedAt.toISOString() : null,
    spentMs: sumSessions(closed),
    runningSince: running ? running.startedAt.toISOString() : null,
    imageIds: (c.images ?? []).map((i) => i.id),
    checklist: (c.checklist ?? []).map((i) => ({ id: i.id, text: i.text, done: i.done, position: i.position })),
    postponedDays: (c.postponements ?? []).map((p) => p.dayKey).sort(),
    recurring: c.recurring ? serializeRecurring(c.recurring) : null,
    sessions: c.sessions
      .slice()
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .map(serializeSession),
  };
}

export const cardInclude = {
  agent: { select: {status:true, message:true, url:true} },
  sessions: true,
  images: { select: { id: true }, orderBy: { createdAt: "asc" } },
  checklist: { orderBy: { position: "asc" } },
  postponements: { select: { dayKey: true } },
  recurring: { select: { id: true, listId: true, title: true, weekdays: true, active: true } },
} as const;

/* ───────────────────────── Propriedade / acesso ───────────────────────── */

/** Filtro Prisma: quadros que o usuário possui ou dos quais é membro. */
export function boardAccess(userId: string) {
  return { OR: [
    { userId, type: { not: "agents" } },
    { members: { some: { userId } }, type: { not: "agents" } },
    ...(personalKeyRequest.getStore() ? [] : [{ userId, type: "agents", user: { role: "admin", active: true } }]),
  ] };
}

// Mesmo critério dos destinos pessoais dos agentes. Só o booleano vai para o cliente.
export const boardLinkFields = {
  id: true, name: true, type: true, userId: true,
  _count: { select: { members: true, invites: { where: { status: "pending" } } } },
} as const;
type LinkBoard = Prisma.BoardGetPayload<{ select: typeof boardLinkFields }>;

export function isPersonalTaskBoard(userId: string, board: LinkBoard) {
  return board.type === "tasks" && board.userId === userId && !board._count.members && !board._count.invites;
}

export function taskBoardAccess(userId: string) {
  return { ...boardAccess(userId), type: "tasks" };
}

async function ownedBoard(id: string, userId: string) {
  const board = await prisma.board.findFirst({ where: { id, ...boardAccess(userId) } });
  if (!board) throw new ApiError(404, "Quadro não encontrado");
  return board;
}

async function ownedList(id: string, userId: string) {
  const list = await prisma.list.findFirst({ where: { id, board: boardAccess(userId) }, include: { board: true } });
  if (!list) throw new ApiError(404, "Lista não encontrada");
  return list;
}

async function ownedCard(id: string, userId: string, edit?: "fields" | "remove") {
  const card = await prisma.card.findFirst({
    where: { id, list: { board: boardAccess(userId) } },
    include: { agent: {select:{status:true}}, list: { include: { board: true } } },
  });
  if (!card) throw new ApiError(404, "Tarefa não encontrada");
  if (edit && card.agent && !["draft","error"].includes(card.agent.status) && !(edit==="remove" && card.agent.status==="done")) {
    throw new ApiError(409, "A demanda está protegida. Cancele o envio antes de editar.");
  }
  return card;
}

/* ───────────────────────── Manutenção diária ───────────────────────── */

/**
 * Executada a cada leitura relevante (vale para todos os usuários):
 *  1. arquiva tarefas concluídas em dias anteriores;
 *  2. encerra cronômetros esquecidos ligados de um dia anterior;
 *  3. move tarefas da lista "Amanhã" cujo dia chegou para a primeira lista normal do quadro;
 *  4. apaga sessões de login expiradas.
 */
let lastMaintenanceAt = 0;
let lastMaintenanceDay = "";
const FORGOTTEN_AFTER_MS = 16 * 3600000;

export async function runMaintenance(): Promise<void> {
  const today = todayKey();
  // Roda no máximo uma vez por minuto por instância (e sempre na virada do dia).
  if (Date.now() - lastMaintenanceAt < 60_000 && lastMaintenanceDay === today) return;
  lastMaintenanceAt = Date.now();
  lastMaintenanceDay = today;
  const { start } = dayRange(today);

  await prisma.card.updateMany({
    where: { archivedAt: null, completedAt: { lt: start }, list: { board: { type: "tasks" } } },
    data: { archivedAt: new Date() },
  });

  // Sessões de trabalho e cronômetros de tarefa atravessam a meia-noite normalmente.
  // Só o que ficou ligado por mais de 16 h é considerado esquecido e fecha em início + 16 h.
  const forgottenBefore = new Date(Date.now() - FORGOTTEN_AFTER_MS);
  const forgottenWork = await prisma.workSession.findMany({ where: { endedAt: null, startedAt: { lt: forgottenBefore } } });
  for (const s of forgottenWork) {
    await prisma.$transaction([
      prisma.workSession.update({ where: { id: s.id }, data: { endedAt: new Date(s.startedAt.getTime() + FORGOTTEN_AFTER_MS) } }),
      prisma.setting.deleteMany({ where: { userId: s.userId, key: WORK_CYCLE_KEY } }),
      prisma.setting.upsert({
        where: { userId_key: { userId: s.userId, key: "workEndedDay" } },
        create: { userId: s.userId, key: "workEndedDay", value: today },
        update: { value: today },
      }),
    ]);
  }
  const forgottenTasks = await prisma.taskSession.findMany({ where: { endedAt: null, startedAt: { lt: forgottenBefore } } });
  for (const s of forgottenTasks) {
    await prisma.taskSession.update({ where: { id: s.id }, data: { endedAt: new Date(s.startedAt.getTime() + FORGOTTEN_AFTER_MS) } });
  }

  const tomorrowLists = await prisma.list.findMany({
    where: { kind: "tomorrow", board: { type: "tasks" } },
    include: {
      cards: { where: { archivedAt: null, scheduledFor: { lte: today } } },
      board: {
        include: {
          lists: { where: { kind: { in: ["today", "normal"] } }, orderBy: { position: "asc" } },
        },
      },
    },
  });

  for (const list of tomorrowLists) {
    // Prefere a lista "Hoje"; sem ela, a primeira lista normal.
    const target = list.board.lists.find((l) => l.kind === "today") ?? list.board.lists[0];
    if (!target || list.cards.length === 0) continue;
    const max = await prisma.card.aggregate({
      where: { listId: target.id },
      _max: { position: true },
    });
    let pos = (max._max.position ?? -1) + 1;
    for (const card of list.cards) {
      await prisma.card.update({
        where: { id: card.id },
        data: { listId: target.id, position: pos++ },
      });
    }
  }

  await spawnRecurringCards(today);
  await prisma.authSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await autoMarkMissedDays();
  await autoStopForgottenLeisure();
}

/* ───────────────────────── Tarefas contínuas ───────────────────────── */

/** Gera apenas o dia corrente; uma sessão anterior ainda não encerrada adia a geração. */
async function spawnRecurringCards(today: string, userId?: string): Promise<void> {
  const weekday = keyToDate(today).getDay();
  const due = await prisma.recurringTask.findMany({
    where: { ...(userId ? { userId } : {}), active: true, list: { board: { type: "tasks" } }, OR: [{ lastSpawnedKey: null }, { lastSpawnedKey: { lt: today } }] },
    include: { list: { select: { id: true, kind: true, boardId: true } } },
  });
  for (const r of due) {
    if (!parseWeekdays(r.weekdays).includes(weekday)) continue;
    await spawnRecurringCard(r, today);
  }
}

async function spawnRecurringCard(
  r: { id: string; userId: string; listId: string; title: string; description: string; priority: number; estimatedMinutes: number | null; list: { kind: string; boardId: string } },
  today: string,
) {
  await prisma.$transaction(async (tx) => {
    const workStart = await unfinishedWorkStart(tx, r.userId);
    if (workStart && workStart < dayRange(today).start) return;

    // A reserva e a criação são atômicas: manutenção e encerramento simultâneos
    // não podem criar duas ocorrências. Ao adiar, lastSpawnedKey fica intacta.
    const claimed = await tx.recurringTask.updateMany({
      where: { id: r.id, userId: r.userId, list: { board: boardAccess(r.userId) }, active: true, OR: [{ lastSpawnedKey: null }, { lastSpawnedKey: { lt: today } }] },
      data: { lastSpawnedKey: today },
    });
    if (!claimed.count) return;
    const scheduledFor = r.list.kind === "tomorrow" ? dayKey(dayRange(today).end) : today;
    const existing = await tx.card.findFirst({ where: { recurringId: r.id, scheduledFor } });
    if (existing) return;
    const max = await tx.card.aggregate({ where: { listId: r.listId }, _max: { position: true } });
    await tx.card.create({
      data: {
        listId: r.listId,
        originBoardId: r.list.boardId,
        title: r.title,
        description: r.description,
        priority: r.priority,
        estimatedMinutes: r.estimatedMinutes,
        scheduledFor,
        position: (max._max.position ?? -1) + 1,
        recurringId: r.id,
      },
    });
  });
}

/** Cria uma tarefa contínua e, se hoje for um dos dias, já gera o card de hoje. */
export async function createRecurring(
  userId: string,
  input: { listId: string; title: string; description?: string; priority?: number; estimatedMinutes?: number | null; weekdays: number[] },
): Promise<{ recurring: RecurringDTO; card: CardDTO | null }> {
  const list = await ownedList(input.listId, userId);
  fixedAgentBoard(list.board);
  if (list.board.type === "organization") throw new ApiError(400, "Quadros de organização não usam tarefas contínuas");
  if (list.kind === "done") throw new ApiError(400, "Escolha uma lista que não seja a de feitas");
  const days = [...new Set(input.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
  if (days.length === 0) throw new ApiError(400, "Escolha pelo menos um dia da semana");
  const r = await prisma.recurringTask.create({
    data: {
      userId,
      listId: list.id,
      title: input.title.trim(),
      description: input.description ?? "",
      priority: input.priority ?? 2,
      estimatedMinutes: input.estimatedMinutes ?? null,
      weekdays: days.join(","),
    },
    include: { list: { select: { id: true, kind: true, boardId: true } } },
  });
  const today = todayKey();
  let card: CardDTO | null = null;
  if (days.includes(keyToDate(today).getDay())) {
    await spawnRecurringCard(r, today);
    const row = await prisma.card.findFirst({ where: { recurringId: r.id }, orderBy: { createdAt: "desc" }, include: cardInclude });
    card = row ? serializeCard(row) : null;
  }
  return { recurring: serializeRecurring(r), card };
}

export async function updateRecurring(
  userId: string,
  id: string,
  data: { weekdays?: number[]; active?: boolean; listId?: string },
): Promise<RecurringDTO> {
  const existing = await prisma.recurringTask.findFirst({ where: { id, userId, list: { board: boardAccess(userId) } } });
  if (!existing) throw new ApiError(404, "Tarefa contínua não encontrada");
  const patch: { weekdays?: string; active?: boolean; listId?: string } = {};
  if (data.weekdays) {
    const days = [...new Set(data.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
    if (days.length === 0) throw new ApiError(400, "Escolha pelo menos um dia da semana");
    patch.weekdays = days.join(",");
  }
  if (data.active !== undefined) patch.active = data.active;
  if (data.listId) {
    const list = await ownedList(data.listId, userId);
    fixedAgentBoard(list.board);
    if (list.kind === "done") throw new ApiError(400, "Escolha uma lista que não seja a de feitas");
    patch.listId = list.id;
  }
  const r = await prisma.recurringTask.update({ where: { id }, data: patch });
  return serializeRecurring(r);
}

export async function deleteRecurring(userId: string, id: string) {
  const existing = await prisma.recurringTask.findFirst({ where: { id, userId, list: { board: boardAccess(userId) } } });
  if (!existing) throw new ApiError(404, "Tarefa contínua não encontrada");
  await prisma.recurringTask.delete({ where: { id } });
}

/* ───────────────────────── Desfazer ───────────────────────── */

type UndoPayload =
  | { kind: "restoreCards"; cards: { id: string; listId: string; position: number; completedAt: string | null; scheduledFor: string }[] }
  | { kind: "unarchiveCards"; cardIds: string[] }
  | { kind: "deleteList"; listId: string }
  | { kind: "deleteCard"; cardId: string };

const UNDO_KEEP = 20;

async function recordUndo(userId: string, label: string, payload: UndoPayload) {
  await prisma.undoAction.create({ data: { userId, kind: payload.kind, label, payload: JSON.stringify(payload) } });
  const old = await prisma.undoAction.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    skip: UNDO_KEEP,
    select: { id: true },
  });
  if (old.length) await prisma.undoAction.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
}

/** Retrato das tarefas antes de uma movimentação, para poder voltar. */
function snapshotCards(cards: { id: string; listId: string; position: number; completedAt: Date | null; scheduledFor: string }[]) {
  return cards.map((c) => ({
    id: c.id,
    listId: c.listId,
    position: c.position,
    completedAt: c.completedAt ? c.completedAt.toISOString() : null,
    scheduledFor: c.scheduledFor,
  }));
}

export async function getLastUndo(userId: string): Promise<{ id: string; label: string } | null> {
  const row = await prisma.undoAction.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } });
  return row ? { id: row.id, label: row.label } : null;
}

/** Reverte a última ação registrada e a remove da pilha. */
export async function undoLast(userId: string): Promise<{ label: string } | null> {
  const row = await prisma.undoAction.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } });
  if (!row) return null;
  const payload = JSON.parse(row.payload) as UndoPayload;

  if (payload.kind === "restoreCards") {
    const ops = [];
    for (const c of payload.cards) {
      const exists = await prisma.card.findFirst({ where: { id: c.id, list: { board: boardAccess(userId) } }, select: { id: true } });
      const listOk = await prisma.list.findFirst({ where: { id: c.listId, board: boardAccess(userId) }, select: { id: true, kind: true } });
      if (!exists || !listOk) continue;
      if (listOk.kind === "today") ops.push(prisma.cardPostponement.deleteMany({ where: { cardId: c.id, dayKey: todayKey() } }));
      ops.push(
        prisma.card.update({
          where: { id: c.id },
          data: {
            listId: c.listId,
            position: c.position,
            completedAt: c.completedAt ? new Date(c.completedAt) : null,
            scheduledFor: c.scheduledFor,
          },
        }),
      );
    }
    if (ops.length) await prisma.$transaction(ops);
  } else if (payload.kind === "unarchiveCards") {
    await prisma.card.updateMany({
      where: { id: { in: payload.cardIds }, list: { board: boardAccess(userId) } },
      data: { archivedAt: null },
    });
  } else if (payload.kind === "deleteList") {
    await prisma.list.deleteMany({ where: { id: payload.listId, board: boardAccess(userId) } });
  } else if (payload.kind === "deleteCard") {
    await prisma.card.deleteMany({ where: { id: payload.cardId, list: { board: boardAccess(userId) } } });
  }

  await prisma.undoAction.delete({ where: { id: row.id } });
  return { label: row.label };
}

/* ───────────────────────── Quadros ───────────────────────── */

export async function ensureDefaultBoard(userId: string): Promise<void> {
  const count = await prisma.board.count({ where: { userId, type: { not: "agents" } } });
  if (count > 0) return;
  await prisma.board.create({
    data: {
      userId,
      name: "Meu dia",
      position: 0,
      lists: {
        create: [
          { name: "Hoje", position: 0, priority: 1, kind: "today" },
          { name: "Esta semana", position: 1, priority: 2, kind: "normal" },
          { name: "Amanhã", position: 2, priority: 2, kind: "tomorrow" },
          { name: "Feitas", position: 3, priority: 2, kind: "done" },
        ],
      },
    },
  });
}

/** Id do último quadro aberto pelo usuário, se ele ainda existir. */
export async function lastBoardId(userId: string): Promise<string | null> {
  const row = await prisma.setting.findUnique({ where: { userId_key: { userId, key: "lastBoardId" } } });
  if (!row) return null;
  const board = await prisma.board.findFirst({ where: { id: row.value, ...boardAccess(userId) }, select: { id: true } });
  return board?.id ?? null;
}

/** Only an explicit visit may change this account's destination; reads/prefetches must not. */
export async function rememberBoardVisit(id: string, userId: string) {
  const board = await prisma.board.findFirst({ where: { id, ...boardAccess(userId) }, select: { id: true } });
  if (!board) throw new ApiError(404, "Quadro não encontrado");
  await prisma.setting.upsert({
    where: { userId_key: { userId, key: "lastBoardId" } },
    create: { userId, key: "lastBoardId", value: board.id },
    update: { value: board.id },
  });
}

const FAVORITE_BOARDS_KEY = "favoriteBoardIds";

export async function listFavoriteBoards(userId: string) {
  const row = await prisma.setting.findUnique({ where: { userId_key: { userId, key: FAVORITE_BOARDS_KEY } } });
  let ids: string[] = [];
  try {
    const value: unknown = JSON.parse(row?.value ?? "[]");
    if (Array.isArray(value)) ids = [...new Set(value.filter((id): id is string => typeof id === "string"))].slice(0, MAX_FAVORITE_BOARDS);
  } catch { /* Invalid saved setting behaves as an empty list. */ }
  const boards = await prisma.board.findMany({
    where: { id: { in: ids }, ...boardAccess(userId) },
    select: { ...boardLinkFields, symbol: true },
  });
  return ids.flatMap((id) => boards.filter((board) => board.id === id)).map(b => ({
    id: b.id, name: b.name, type: b.type, symbol: b.symbol, personalTaskBoard: isPersonalTaskBoard(userId, b),
  }));
}

export async function setFavoriteBoards(userId: string, ids: string[]) {
  if (ids.length > MAX_FAVORITE_BOARDS) throw new ApiError(400, FAVORITE_BOARDS_LIMIT_MESSAGE);
  const unique = [...new Set(ids)];
  const count = await prisma.board.count({ where: { id: { in: unique }, ...boardAccess(userId) } });
  if (count !== unique.length) throw new ApiError(404, "Quadro não encontrado");
  await prisma.setting.upsert({
    where: { userId_key: { userId, key: FAVORITE_BOARDS_KEY } },
    create: { userId, key: FAVORITE_BOARDS_KEY, value: JSON.stringify(unique) },
    update: { value: JSON.stringify(unique) },
  });
  return listFavoriteBoards(userId);
}

/** Quadros acessíveis com as listas, para mover tarefas e listas entre quadros. */
export async function listBoardLists(userId: string): Promise<BoardListsDTO[]> {
  const boards = await prisma.board.findMany({
    where: { ...boardAccess(userId), type: { in: ["tasks", "organization"] } },
    orderBy: { position: "asc" },
    include: { lists: { orderBy: { position: "asc" }, select: { id: true, name: true, kind: true } } },
  });
  return boards.map((b) => ({ id: b.id, name: b.name, lists: b.lists.map((l) => ({ id: l.id, name: l.name, kind: l.kind as ListKind })) }));
}

/** Transfere a lista (com todas as tarefas) para o fim de outro quadro. */
export async function moveListToBoard(listId: string, userId: string, toBoardId: string): Promise<void> {
  const list = await ownedList(listId, userId);
  const board = await ownedBoard(toBoardId, userId);
  fixedAgentBoard(list.board);
  fixedAgentBoard(board);
  if (board.type === "mindmap") throw new ApiError(400, "Mapas mentais não recebem listas");
  if (list.boardId === board.id) return;
  const count = await prisma.list.count({ where: { boardId: board.id } });
  const siblings = await prisma.list.findMany({ where: { boardId: list.boardId, NOT: { id: listId } }, orderBy: { position: "asc" } });
  await prisma.$transaction([
    ...(board.type === "organization" ? [prisma.taskSession.updateMany({ where: { endedAt: null, card: { listId } }, data: { endedAt: new Date() } })] : []),
    prisma.list.update({ where: { id: listId }, data: { boardId: board.id, position: count } }),
    ...siblings.map((l, i) => prisma.list.update({ where: { id: l.id }, data: { position: i } })),
  ]);
}

export async function listBoards(userId: string): Promise<BoardSummary[]> {
  await ensureDefaultBoard(userId);
  if (!personalKeyRequest.getStore()) await ensureAgentBoard(userId);
  await runMaintenance();
  const today = todayKey();
  const { start, end } = dayRange(today);

  const boards = await prisma.board.findMany({
    where: boardAccess(userId),
    orderBy: { position: "asc" },
    include: {
      user: { select: { username: true, name: true } },
      _count: boardLinkFields._count,
      lists: {
        include: { cards: { where: { archivedAt: null }, include: { postponements: { select: { dayKey: true } } } } },
      },
    },
  });

  return boards.map((b) => {
    const metricCards: MetricCard[] = [];
    let openCount = 0;
    let doneTodayCount = 0;
    for (const l of b.lists) {
      for (const c of l.cards) {
        metricCards.push({ ...c, listPriority: l.priority, listKind: l.kind, postponedDays: c.postponements.map((p) => p.dayKey) });
        if (!c.completedAt) openCount += 1;
        else if (c.completedAt >= start && c.completedAt < end) doneTodayCount += 1;
      }
    }
    return {
      id: b.id,
      type: b.type as BoardType,
      symbol: b.symbol,
      name: b.name,
      position: b.position,
      createdAt: b.createdAt.toISOString(),
      listCount: b.lists.length,
      openCount: b.type === "organization" ? b.lists.reduce((sum, list) => sum + list.cards.length, 0) : openCount,
      doneTodayCount,
      todayScore: b.type !== "tasks" ? null : periodScore(metricCards, start, end, today, { hasTodayList: b.lists.some((l) => l.kind === "today") }).score,
      sharedBy: b.userId === userId ? null : b.user.username,
      memberCount: b._count.members,
      personalTaskBoard: isPersonalTaskBoard(userId, b),
    };
  });
}

export async function createBoard(userId: string, name: string, type: BoardType = "tasks", symbol?: string): Promise<BoardSummary> {
  const max = await prisma.board.aggregate({ where: { userId }, _max: { position: true } });
  const board = await prisma.board.create({
    data: {
      userId,
      type,
      symbol,
      name,
      position: (max._max.position ?? -1) + 1,
      mindNodes: type === "mindmap" ? { create: { title: name.slice(0, MIND_TITLE_MAX_LENGTH), shape: "plain" } } : undefined,
      lists: type === "mindmap" ? undefined : {
        create: type === "organization" ? [{ name: "Informações", position: 0, priority: 2, kind: "normal" }] : [
          { name: "A fazer", position: 0, priority: 2, kind: "normal" },
          { name: "Feitas", position: 1, priority: 2, kind: "done" },
        ],
      },
    },
  });
  return {
    id: board.id,
    type: board.type as BoardType,
    symbol: board.symbol,
    name: board.name,
    position: board.position,
    createdAt: board.createdAt.toISOString(),
    listCount: type === "mindmap" ? 0 : type === "organization" ? 1 : 2,
    openCount: 0,
    doneTodayCount: 0,
    todayScore: null,
    sharedBy: null,
    memberCount: 0,
    personalTaskBoard: type === "tasks",
  };
}

export async function getBoard(id: string, userId: string): Promise<BoardDTO> {
  await runMaintenance();
  const board = await prisma.board.findFirst({
    where: { id, ...boardAccess(userId) },
    include: {
      mindNodes: true,
      mindUndos: { where: { userId }, orderBy: { id: "desc" }, take: 30, select: { id: true, undone: true } },
      user: { select: { id: true, name: true, username: true, avatar: true } },
      members: { include: { user: { select: { id: true, name: true, username: true, avatar: true } } }, orderBy: { createdAt: "asc" } },
      invites: { where: { status: "pending" }, include: { to: { select: { id: true, name: true, username: true, avatar: true } } } },
      lists: {
        orderBy: { position: "asc" },
        include: {
          cards: {
            where: { archivedAt: null },
            orderBy: { position: "asc" },
            include: cardInclude,
          },
        },
      },
    },
  });
  if (!board) throw new ApiError(404, "Quadro não encontrado");
  const admin = !personalKeyRequest.getStore() && (board.type === "mindmap" || (board.type === "tasks" && board.userId === userId)) &&
    !!(await prisma.user.findFirst({ where: { id: userId, active: true, role: "admin" }, select: { id: true } }));
  const personalSteps = admin && board.type === "tasks" ? await prisma.agentStep.findMany({
    where: { boardId: board.id, cardId: { not: null }, job: { card: { archivedAt:null, list: { board: { userId, type:"agents" } } } } },
    select: { cardId:true, jobId:true, job:{select:{card:{select:{list:{select:{boardId:true}}}}}} },
  }) : [];
  const parents = new Map(personalSteps.map(step=>[step.cardId, {boardId:step.job.card.list.boardId,cardId:step.jobId}]));
  return {
    id: board.id,
    canUseAgents: board.type === "agents" || (board.type === "mindmap" && admin),
    type: board.type as BoardType,
    symbol: board.symbol,
    name: board.name,
    position: board.position,
    createdAt: board.createdAt.toISOString(),
    mindNodes: board.mindNodes,
    mindFoldedIds: board.type === "mindmap" ? readMindFolds((await prisma.setting.findUnique({ where: { userId_key: { userId: board.userId, key: mindFoldKey(id) } } }))?.value) : [],
    mindUndoId: board.mindUndos.find(action => !action.undone)?.id ?? null,
    mindRedoId: board.mindUndos.filter(action => action.undone).at(-1)?.id ?? null,
    lastUndo: await getLastUndo(userId),
    // Para o reloginho das listas: média usada nas tarefas sem estimativa.
    avgTaskMinutes: averageTaskMinutes(
      await prisma.card.findMany({
        where: { list: { board: taskBoardAccess(userId) }, completedAt: { not: null } },
        select: { completedAt: true, estimatedMinutes: true, sessions: true },
      }),
      new Date(),
    ),
    owner: board.user,
    isOwner: board.userId === userId,
    members: board.members.map((m) => m.user),
    pendingInvites: board.invites.map((i) => i.to),
    lists: board.lists.map(
      (l): ListDTO => ({
        id: l.id,
        boardId: l.boardId,
        name: l.name,
        position: l.position,
        priority: l.priority,
        kind: l.kind as ListKind,
        cards: l.cards.map(card => ({...serializeCard(card), agentParent:parents.get(card.id)})),
      }),
    ),
  };
}

export async function updateBoard(id: string, userId: string, data: { name?: string; type?: BoardType; symbol?: string | null }) {
  const board = await ownedBoard(id, userId);
  fixedAgentBoard(board);
  if (data.type && board.type === "mindmap") throw new ApiError(400, "O formato do mapa mental é fixo");
  if (data.type && data.type !== board.type && board.userId !== userId) throw new ApiError(403, "Só o dono pode mudar o tipo do quadro");
  await prisma.$transaction(async (tx) => {
    if (data.type === "organization" && board.type !== data.type) {
      await tx.taskSession.updateMany({ where: { endedAt: null, card: { list: { boardId: id } } }, data: { endedAt: new Date() } });
    }
    await tx.board.update({ where: { id }, data });
  });
}

/** The owner's saved presentation is the starting view for new collaborators. */
export async function saveMindFolds(boardId: string, userId: string, foldedIds: string[]) {
  await prisma.$transaction(async tx => {
    const board = await tx.board.findFirst({ where: { id: boardId, userId, type: "mindmap" }, select: { id: true } });
    if (!board) throw new ApiError(404, "Mapa mental indisponível.");
    const key = mindFoldKey(boardId), value = JSON.stringify(foldedIds);
    await tx.setting.upsert({ where: { userId_key: { userId, key } }, create: { userId, key, value }, update: { value } });
  });
}

export async function deleteBoard(id: string, userId: string) {
  const board = await prisma.board.findFirst({ where: { id, userId } });
  if (!board) throw new ApiError(403, "Só o dono pode excluir o quadro");
  fixedAgentBoard(board);
  await prisma.$transaction([
    prisma.board.delete({ where: { id } }),
    prisma.setting.deleteMany({ where: { userId, key: mindFoldKey(id) } }),
  ]);
}

/* ───────────────────────── Listas ───────────────────────── */

export async function createList(
  userId: string,
  input: { boardId: string; name: string; priority?: number; kind?: ListKind },
) {
  const board = await ownedBoard(input.boardId, userId);
  fixedAgentBoard(board);
  if (board.type === "mindmap") throw new ApiError(400, "Mapas mentais não usam listas");
  const max = await prisma.list.aggregate({
    where: { boardId: input.boardId },
    _max: { position: true },
  });
  return prisma.list.create({
    data: {
      boardId: input.boardId,
      name: input.name,
      priority: input.priority ?? 2,
      kind: input.kind ?? "normal",
      position: (max._max.position ?? -1) + 1,
    },
  });
}

export async function updateList(
  id: string,
  userId: string,
  data: { name?: string; priority?: number; kind?: ListKind; toIndex?: number },
) {
  const list = await ownedList(id, userId);
  fixedAgentBoard(list.board);
  const { toIndex, ...rest } = data;
  await prisma.list.update({ where: { id }, data: rest });

  if (toIndex !== undefined) {
    const siblings = await prisma.list.findMany({
      where: { boardId: list.boardId, NOT: { id } },
      orderBy: { position: "asc" },
    });
    const idx = Math.max(0, Math.min(toIndex, siblings.length));
    const ordered = [...siblings.slice(0, idx), list, ...siblings.slice(idx)];
    await prisma.$transaction(
      ordered.map((l, i) => prisma.list.update({ where: { id: l.id }, data: { position: i } })),
    );
  }
}

/** Duplica a lista (nome, prioridade, tipo) com as tarefas abertas, logo à direita da original. */
export async function copyList(id: string, userId: string) {
  const list = await ownedList(id, userId);
  fixedAgentBoard(list.board);
  const cards = await prisma.card.findMany({
    where: { listId: id, archivedAt: null },
    orderBy: { position: "asc" },
  });
  const siblings = await prisma.list.findMany({
    where: { boardId: list.boardId },
    orderBy: { position: "asc" },
  });
  const created = await prisma.list.create({
    data: {
      boardId: list.boardId,
      name: `${list.name} (cópia)`,
      priority: list.priority,
      kind: list.kind,
      position: list.position + 1,
      cards: {
        create: cards.map((c, i) => ({
          originBoardId: list.boardId,
          title: c.title,
          description: c.description,
          labels: c.labels,
          priority: c.priority,
          position: i,
          estimatedMinutes: c.estimatedMinutes,
          scheduledFor: c.scheduledFor,
          completedAt: c.completedAt,
        })),
      },
    },
  });
  // Reposiciona as listas para abrir espaço logo após a original.
  const idx = siblings.findIndex((l) => l.id === id);
  const ordered = [...siblings.slice(0, idx + 1), created, ...siblings.slice(idx + 1)];
  await prisma.$transaction(
    ordered.map((l, i) => prisma.list.update({ where: { id: l.id }, data: { position: i } })),
  );
  await recordUndo(userId, `copiar a lista "${list.name}"`, { kind: "deleteList", listId: created.id });
  return created;
}

/** Move todas as tarefas abertas de uma lista para o fim de outra lista do mesmo quadro. */
export async function moveAllCards(fromListId: string, toListId: string, userId: string) {
  const from = await ownedList(fromListId, userId);
  fixedAgentBoard(from.board);
  const to = await ownedList(toListId, userId);
  if (from.boardId !== to.boardId) throw new ApiError(400, "As listas precisam ser do mesmo quadro");
  if (from.id === to.id) return 0;
  const cards = await prisma.card.findMany({
    where: { listId: fromListId, archivedAt: null },
    orderBy: { position: "asc" },
    include: { _count: { select: { postponements: true } } },
  });
  const max = await prisma.card.aggregate({ where: { listId: toListId }, _max: { position: true } });
  let pos = (max._max.position ?? -1) + 1;
  if (to.kind === "done") {
    await prisma.taskSession.updateMany({ where: { card: { listId: fromListId }, endedAt: null }, data: { endedAt: new Date() } });
  }
  await prisma.$transaction(
    cards.map((c) =>
      prisma.card.update({
        where: { id: c.id },
        data: { listId: toListId, position: pos++, ...kindEffects(to, c, true, c._count.postponements > 0) },
      }),
    ),
  );
  if (from.board.type === "tasks") await registerPostponement(cards, from.kind, to.kind);
  if (cards.length) {
    await recordUndo(userId, `mover ${cards.length} tarefa(s) para "${to.name}"`, {
      kind: "restoreCards",
      cards: snapshotCards(cards),
    });
  }
  return cards.length;
}

/** Puxa para esta lista todas as tarefas abertas de uma prioridade, vindas das outras listas do quadro. */
export async function pullByPriority(listId: string, priority: number, userId: string) {
  const target = await ownedList(listId, userId);
  fixedAgentBoard(target.board);
  const cards = await prisma.card.findMany({
    where: {
      priority,
      archivedAt: null,
      completedAt: null,
      listId: { not: listId },
      list: { boardId: target.boardId, kind: { not: "done" } },
    },
    orderBy: [{ listId: "asc" }, { position: "asc" }],
    include: { list: { select: { kind: true } }, _count: { select: { postponements: true } } },
  });
  if (cards.length === 0) return 0;
  const max = await prisma.card.aggregate({ where: { listId }, _max: { position: true } });
  let pos = (max._max.position ?? -1) + 1;
  await prisma.$transaction(
    cards.map((c) =>
      prisma.card.update({
        where: { id: c.id },
        data: { listId, position: pos++, ...kindEffects(target, c, true, c._count.postponements > 0) },
      }),
    ),
  );
  if (target.board.type === "tasks") for (const c of cards) await registerPostponement([c], c.list.kind, target.kind);
  const label = { 1: "alta", 2: "média", 3: "baixa" }[priority as 1 | 2 | 3] ?? "";
  await recordUndo(userId, `puxar ${cards.length} tarefa(s) de prioridade ${label} para "${target.name}"`, {
    kind: "restoreCards",
    cards: snapshotCards(cards),
  });
  return cards.length;
}

/** Arquiva todas as tarefas da lista (concluídas ou não). Elas continuam na aba Arquivadas. */
export async function archiveAllCards(listId: string, userId: string) {
  const list = await ownedList(listId, userId);
  fixedAgentBoard(list.board);
  const now = new Date();
  const ids = (await prisma.card.findMany({ where: { listId, archivedAt: null }, select: { id: true } })).map((c) => c.id);
  await prisma.taskSession.updateMany({
    where: { endedAt: null, card: { listId } },
    data: { endedAt: now },
  });
  const result = await prisma.card.updateMany({
    where: { listId, archivedAt: null },
    data: { archivedAt: now },
  });
  if (ids.length) {
    await recordUndo(userId, `arquivar ${ids.length} tarefa(s) de "${list.name}"`, { kind: "unarchiveCards", cardIds: ids });
  }
  return result.count;
}

/** Reordena as tarefas abertas de uma lista na ordem dada (ids), guardando a ordem anterior para desfazer. */
export async function reorderListCards(listId: string, userId: string, orderedIds: string[], label: string): Promise<number> {
  const list = await ownedList(listId, userId);
  fixedAgentBoard(list.board);
  const cards = await prisma.card.findMany({ where: { listId: list.id, archivedAt: null }, orderBy: { position: "asc" } });
  const byId = new Map(cards.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const ordered = orderedIds.filter((id) => byId.has(id) && !seen.has(id) && seen.add(id)).map((id) => byId.get(id)!);
  // Tarefas que a ordem não mencionou ficam no fim, na ordem atual.
  for (const c of cards) if (!seen.has(c.id)) ordered.push(c);
  const changed = ordered.some((c, i) => c.id !== cards[i]?.id);
  if (!changed) return 0;
  await recordUndo(userId, label, { kind: "restoreCards", cards: snapshotCards(cards) });
  await prisma.$transaction(ordered.map((c, i) => prisma.card.update({ where: { id: c.id }, data: { position: i } })));
  return ordered.length;
}

export async function deleteList(id: string, userId: string) {
  fixedAgentBoard((await ownedList(id, userId)).board);
  await prisma.list.delete({ where: { id } });
}

/* ───────────────────────── Tarefas ───────────────────────── */

export async function createCard(
  userId: string,
  input: {
    listId: string;
    title: string;
    description?: string;
    priority?: number;
    estimatedMinutes?: number | null;
    scheduledFor?: string;
  },
): Promise<CardDTO> {
  const list = await ownedList(input.listId, userId);
  if (list.kind === "done") fixedAgentBoard(list.board);
  const max = await prisma.card.aggregate({
    where: { listId: input.listId },
    _max: { position: true },
  });
  const scheduledFor =
    input.scheduledFor ?? (list.kind === "tomorrow" ? tomorrowKey() : todayKey());
  const card = await prisma.card.create({
    data: {
      listId: input.listId,
      originBoardId: list.boardId,
      title: input.title,
      description: input.description ?? "",
      priority: list.board.type === "agents" ? list.priority : input.priority ?? 2,
      ...(list.board.type === "agents" ? {agent:{create:{events:{create:{message:"Demanda criada no quadro."}}}}} : {}),
      estimatedMinutes: input.estimatedMinutes ?? null,
      scheduledFor,
      position: (max._max.position ?? -1) + 1,
      completedAt: list.board.type === "tasks" && list.kind === "done" ? new Date() : null,
    },
    include: cardInclude,
  });
  return serializeCard(card);
}

export async function getCard(id: string, userId: string): Promise<CardDTO> {
  const card = await prisma.card.findFirst({
    where: { id, list: { board: boardAccess(userId) } },
    include: cardInclude,
  });
  if (!card) throw new ApiError(404, "Tarefa não encontrada");
  return serializeCard(card);
}

export async function updateCard(
  id: string,
  userId: string,
  data: {
    labels?: unknown;
    title?: string;
    description?: string;
    priority?: number;
    estimatedMinutes?: number | null;
    scheduledFor?: string;
  },
): Promise<CardDTO> {
  const existing = await ownedCard(id, userId, "fields");
  const { labels, ...fields } = data;
  const parsed = labels !== undefined ? parseLabels(labels) : undefined;
  const card = await prisma.$transaction(async (tx) => {
    if (parsed) {
      // Remover de uma tarefa não apaga a etiqueta salva no quadro.
      for (const label of [...readLabels(existing.labels), ...parsed]) {
        const key = label.name.toLocaleLowerCase("pt-BR");
        await tx.boardLabel.upsert({
          where: { boardId_key: { boardId: existing.list.boardId, key } },
          create: { boardId: existing.list.boardId, key, ...label },
          update: {},
        });
      }
    }
    return tx.card.update({ where: { id }, data: { ...fields, ...(parsed ? { labels: JSON.stringify(parsed) } : {}) }, include: cardInclude });
  });
  return serializeCard(card);
}

export async function deleteCard(id: string, userId: string) {
  const card = await ownedCard(id, userId, "remove");
  const removed = await prisma.card.deleteMany({where:{id, ...(card.list.board.type === "agents" ? { OR: [{agent:null},{agent:{status:{in:["draft","error","done"]}}}] } : {})}});
  if (!removed.count) throw new ApiError(409, "Confira o status da demanda.");
}

/** Duplica a tarefa logo abaixo da original (sem o tempo cronometrado). */
export async function copyCard(userId: string, cardId: string): Promise<CardDTO> {
  const card = await ownedCard(cardId, userId);
  if (card.list.kind === "done") fixedAgentBoard(card.list.board);
  const siblings = await prisma.card.findMany({
    where: { listId: card.listId, archivedAt: null },
    orderBy: { position: "asc" },
  });
  const created = await prisma.card.create({
    data: {
      listId: card.listId,
      originBoardId: card.list.boardId,
      title: card.title,
      description: card.description,
      labels: card.labels,
      priority: card.priority,
      estimatedMinutes: card.estimatedMinutes,
      scheduledFor: card.scheduledFor,
      completedAt: card.completedAt,
      position: card.position + 1,
    },
    include: cardInclude,
  });
  const images = await prisma.cardImage.findMany({ where: { cardId }, orderBy: { createdAt: "asc" } });
  if (images.length) {
    await prisma.cardImage.createMany({ data: images.map((i) => ({ cardId: created.id, data: i.data })) });
  }
  const checklist = await prisma.checklistItem.findMany({ where: { cardId }, orderBy: { position: "asc" } });
  if (checklist.length) {
    await prisma.checklistItem.createMany({
      data: checklist.map((i) => ({ cardId: created.id, text: i.text, done: i.done, position: i.position })),
    });
  }
  const idx = siblings.findIndex((c) => c.id === cardId);
  const ordered = [...siblings.slice(0, idx + 1), created, ...siblings.slice(idx + 1)];
  await prisma.$transaction(
    ordered.map((c, i) => prisma.card.update({ where: { id: c.id }, data: { position: i } })),
  );
  if (card.list.board.type !== "agents") await recordUndo(userId, `copiar a tarefa "${card.title}"`, { kind: "deleteCard", cardId: created.id });
  return getCard(created.id, userId);
}

/** Arquiva a tarefa (concluída ou não); ela some do quadro e fica em Arquivadas. */
export async function archiveCard(userId: string, cardId: string): Promise<void> {
  const card = await ownedCard(cardId, userId, "remove");
  const now = new Date();
  await prisma.$transaction([
    prisma.taskSession.updateMany({ where: { cardId, endedAt: null }, data: { endedAt: now } }),
    prisma.card.update({ where: { id: cardId, OR: [{agent:null},{agent:{status:{in:["draft","error","done"]}}}] }, data: { archivedAt: now } }),
  ]);
  if (card.list.board.type !== "agents") await recordUndo(userId, `arquivar a tarefa "${card.title}"`, { kind: "unarchiveCards", cardIds: [cardId] });
}

/** Ajustes de estado ao entrar numa lista de determinado tipo. */
/**
 * Realocação: tarefa que sai da lista "Hoje" sem ser feita ganha a marca do dia (conta contra a
 * nota de hoje). Ao cair em "Feitas", a marca de hoje some (foi feita no mesmo dia).
 */
async function registerPostponement(cards: { id: string; completedAt: Date | null }[], fromKind: string, toKind: string) {
  const today = todayKey();
  // Feita hoje, ou de volta à Hoje no mesmo dia: a realocação de hoje deixa de valer.
  if (toKind === "done" || toKind === "today") {
    await prisma.cardPostponement.deleteMany({ where: { cardId: { in: cards.map((c) => c.id) }, dayKey: today } });
    return;
  }
  if (fromKind !== "today") return;
  for (const c of cards) {
    if (c.completedAt) continue;
    await prisma.cardPostponement.upsert({
      where: { cardId_dayKey: { cardId: c.id, dayKey: today } },
      create: { cardId: c.id, dayKey: today },
      update: {},
    });
  }
}

/**
 * O que muda numa tarefa ao cair numa lista. `entering` = veio de outra lista: ao entrar numa
 * lista "Hoje" (ou normal de prioridade Alta), a data vira hoje, para o atraso contar a partir
 * de agora e não da data antiga.
 */
function kindEffects(
  list: { kind: string; priority: number; board?: { type: string } },
  card: { completedAt: Date | null; scheduledFor: string },
  entering = true,
  postponedBefore = false,
) {
  if (list.board?.type === "organization") return {};
  const today = todayKey();
  const data: { completedAt?: Date | null; scheduledFor?: string } = {};
  if (list.kind === "done") {
    if (!card.completedAt) data.completedAt = new Date();
    // Concluída hoje conta em hoje, mesmo se estava marcada para amanhã (ex.: tinha sido realocada).
    if (card.scheduledFor > today) data.scheduledFor = today;
  } else {
    if (card.completedAt) data.completedAt = null;
    if (list.kind === "tomorrow") {
      if (card.scheduledFor <= today) data.scheduledFor = tomorrowKey();
    } else if (card.scheduledFor > today) {
      data.scheduledFor = today;
    } else if (entering && !postponedBefore && card.scheduledFor < today && (list.kind === "today" || (list.kind === "normal" && list.priority === 1))) {
      // Tarefa nova na Hoje começa a contar de hoje; uma já realocada mantém a data (o atraso continua).
      data.scheduledFor = today;
    }
  }
  return data;
}

/** Move uma tarefa para `toListId` na posição `toIndex`, reescrevendo posições. */
export async function moveCard(userId: string, cardId: string, toListId: string, toIndex: number) {
  const card = await ownedCard(cardId, userId);
  // Pode ser uma lista de outro quadro: a tarefa é transferida junto com histórico e checklist.
  const target = await ownedList(toListId, userId);
  if (card.list.board.type === "agents" || target.board.type === "agents") {
    if (target.boardId !== card.list.boardId || target.kind === "done" || card.list.kind === "done")
      throw new ApiError(409, "Mova demandas somente entre as filas principais e secundárias.");
  }

  const fromListId = card.listId;
  const postponedBefore = (await prisma.cardPostponement.count({ where: { cardId } })) > 0;
  const targetCards = await prisma.card.findMany({
    where: { listId: toListId, archivedAt: null, NOT: { id: cardId } },
    orderBy: { position: "asc" },
  });
  const idx = Math.max(0, Math.min(toIndex, targetCards.length));
  const ordered = [...targetCards.slice(0, idx), card, ...targetCards.slice(idx)];

  const ops = ordered.map((c, i) =>
    prisma.card.update({
      where: { id: c.id, ...(c.id === cardId && target.board.type==="agents" ? {completedAt:null} : {}) },
      data:
        c.id === cardId
          ? { listId: toListId, position: i, ...(target.board.type==="agents" ? {priority:target.priority}:{}), ...kindEffects(target, card, fromListId !== toListId, postponedBefore) }
          : { position: i },
    }),
  );

  if (fromListId !== toListId) {
    const sourceCards = await prisma.card.findMany({
      where: { listId: fromListId, archivedAt: null, NOT: { id: cardId } },
      orderBy: { position: "asc" },
    });
    sourceCards.forEach((c, i) => {
      ops.push(prisma.card.update({ where: { id: c.id }, data: { position: i } }));
    });
  }

  // Tarefa concluída não fica com o cronômetro rodando: ao cair em "Feitas", a sessão aberta encerra.
  if (target.kind === "done" || target.board.type === "organization") {
    await prisma.taskSession.updateMany({ where: { cardId, endedAt: null }, data: { endedAt: new Date() } });
  }

  await prisma.$transaction(ops);
  if (fromListId !== toListId && card.list.board.type === "tasks" && target.board.type === "tasks") await registerPostponement([card], card.list.kind, target.kind);
  if (target.kind === "done" && target.board.type === "tasks") await maybeAutoEndWork(userId);
}

/** Marca como concluída: move para a lista "Feitas" do quadro, se existir. */
export async function completeCard(userId: string, cardId: string): Promise<CardDTO> {
  const card = await ownedCard(cardId, userId);
  fixedAgentBoard(card.list.board);
  await stopTaskTimer(userId, cardId);

  const doneList = await prisma.list.findFirst({
    where: { boardId: card.list.boardId, kind: "done" },
    orderBy: { position: "asc" },
  });
  if (doneList) {
    await moveCard(userId, cardId, doneList.id, 0);
  } else {
    await prisma.card.update({ where: { id: cardId }, data: { completedAt: new Date() } });
    if (card.list.board.type === "tasks") await maybeAutoEndWork(userId);
  }
  return getCard(cardId, userId);
}

/**
 * Reabre uma tarefa concluída.
 * Se ela estiver numa lista "Feitas" (ou arquivada), volta para a primeira lista normal;
 * se foi concluída por engano numa lista comum, só desmarca. Tarefas arquivadas
 * voltam agendadas para hoje; as demais mantêm o dia original.
 */
export async function reopenCard(userId: string, cardId: string): Promise<CardDTO> {
  const card = await ownedCard(cardId, userId);
  fixedAgentBoard(card.list.board);

  await prisma.card.update({
    where: { id: cardId },
    data: {
      archivedAt: null,
      completedAt: null,
      scheduledFor: card.archivedAt ? todayKey() : card.scheduledFor,
    },
  });

  if (card.list.kind === "done" || card.archivedAt) {
    const normal =
      (await prisma.list.findFirst({ where: { boardId: card.list.boardId, kind: "today" }, orderBy: { position: "asc" } })) ??
      (await prisma.list.findFirst({ where: { boardId: card.list.boardId, kind: "normal" }, orderBy: { position: "asc" } }));
    if (normal) {
      const max = await prisma.card.aggregate({ where: { listId: normal.id }, _max: { position: true } });
      await moveCard(userId, cardId, normal.id, (max._max.position ?? -1) + 1);
    }
  }
  return getCard(cardId, userId);
}

/* ───────────────────────── Imagens da tarefa ───────────────────────── */

export const MAX_CARD_IMAGE_CHARS = 700 * 1024; // ~500 KB de imagem em base64
export const MAX_CARD_IMAGES = 10;

/* ───────────────────────── Checklist ───────────────────────── */

export async function addChecklistItems(userId: string, cardId: string, raw: unknown): Promise<CardDTO> {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_CHECKLIST_ITEMS)
    throw new ApiError(400, `Envie de 1 a ${MAX_CHECKLIST_ITEMS} itens.`);
  const items: NewChecklistItem[] = raw.map(item => {
    if (!item || typeof item.id !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(item.id) ||
        typeof item.text !== "string" || !item.text.trim() || item.text.trim().length > MAX_CHECKLIST_TEXT)
      throw new ApiError(400, `Cada item precisa de um texto de até ${MAX_CHECKLIST_TEXT} caracteres.`);
    return { id: item.id, text: item.text.trim() };
  });
  if (new Set(items.map(i => i.id)).size !== items.length) throw new ApiError(400, "Identificadores de itens repetidos.");
  for (let attempt = 0; ; attempt++) {
    try {
      await prisma.$transaction(async tx => {
        const card = await tx.card.findFirst({ where: { id: cardId, list: { board: boardAccess(userId) } }, select: { id: true } });
        if (!card) throw new ApiError(404, "Tarefa não encontrada");
        const existing = await tx.checklistItem.findMany({ where: { id: { in: items.map(i => i.id) } } });
        if (existing.some(i => i.cardId !== cardId || i.text !== items.find(n => n.id === i.id)!.text))
          throw new ApiError(409, "Os itens já foram alterados. Atualize a tarefa.");
        const known = new Set(existing.map(i => i.id));
        const pending = items.filter(i => !known.has(i.id));
        if (!pending.length) return; // A retry after a lost response must not duplicate the batch.
        const stats = await tx.checklistItem.aggregate({ where: { cardId }, _count: { id: true }, _max: { position: true } });
        if (stats._count.id + pending.length > MAX_CHECKLIST_ITEMS)
          throw new ApiError(400, `No máximo ${MAX_CHECKLIST_ITEMS} itens por tarefa. Nenhum item deste envio foi adicionado.`);
        const start = (stats._max.position ?? -1) + 1;
        await tx.checklistItem.createMany({ data: pending.map((item, index) => ({ ...item, cardId, position: start + index })) });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      break;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034" && attempt < 2) continue;
      throw error;
    }
  }
  return getCard(cardId, userId);
}

export async function addChecklistItem(userId: string, cardId: string, text: string): Promise<CardDTO> {
  return addChecklistItems(userId, cardId, [{ id: crypto.randomUUID(), text: text.trim().slice(0, MAX_CHECKLIST_TEXT) }]);
}

export async function updateChecklistItem(
  userId: string,
  cardId: string,
  itemId: string,
  data: { text?: string; done?: boolean },
): Promise<CardDTO> {
  const owned = await ownedCard(cardId, userId);
  const item = await prisma.checklistItem.findFirst({ where: { id: itemId, cardId } });
  if (!item) throw new ApiError(404, "Item não encontrado");
  const text = data.text === undefined ? undefined : data.text.trim().slice(0, 200);
  if (text !== undefined && !text) throw new ApiError(400, "O item não pode ficar vazio");
  await prisma.checklistItem.update({ where: { id: itemId }, data: { text, done: data.done } });
  // Marcar um item como feito inicia a tarefa (e a sessão de trabalho) se ainda não estiver rodando.
  if (data.done === true && owned.list.board.type === "tasks") {
    const card = await prisma.card.findUnique({ where: { id: cardId }, select: { completedAt: true, archivedAt: true } });
    const running = await prisma.taskSession.findFirst({ where: { cardId, endedAt: null } });
    if (card && !card.completedAt && !card.archivedAt && !running) return startTaskTimer(userId, cardId);
  }
  return getCard(cardId, userId);
}

export async function removeChecklistItem(userId: string, cardId: string, itemId: string): Promise<CardDTO> {
  await ownedCard(cardId, userId);
  await prisma.checklistItem.deleteMany({ where: { id: itemId, cardId } });
  const rest = await prisma.checklistItem.findMany({ where: { cardId }, orderBy: { position: "asc" } });
  await prisma.$transaction(rest.map((i, idx) => prisma.checklistItem.update({ where: { id: i.id }, data: { position: idx } })));
  return getCard(cardId, userId);
}

async function editCardImages(userId: string, cardId: string, edit: (tx: Prisma.TransactionClient) => Promise<void>) {
  const card = await ownedCard(cardId, userId, "fields");
  if (card.list.board.type !== "agents") return edit(prisma);
  await prisma.$transaction(async (tx) => {
    // A mesma trava do operador. Reconfira o status depois de aguardar uma importação ou envio.
    const lock = await tx.card.updateMany({
      where: { id: cardId, archivedAt: null, completedAt: null, list: { board: boardAccess(userId) } },
      data: { position: { increment: 0 } },
    });
    if (!lock.count) throw new ApiError(404, "Demanda aberta não encontrada");
    const job = await tx.agentJob.findUnique({ where: { cardId }, select: { status: true } });
    if (job && !["draft", "error"].includes(job.status))
      throw new ApiError(409, "A demanda está protegida. Cancele o envio antes de editar.");
    await edit(tx);
  });
}

export async function addCardImage(userId: string, cardId: string, data: string): Promise<CardDTO> {
  if (!/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(data)) throw new ApiError(400, "Imagem inválida");
  if (data.length > MAX_CARD_IMAGE_CHARS) throw new ApiError(400, "Imagem grande demais (máx. 500 KB)");
  await editCardImages(userId, cardId, async (tx) => {
    const count = await tx.cardImage.count({ where: { cardId } });
    if (count >= MAX_CARD_IMAGES) throw new ApiError(400, `No máximo ${MAX_CARD_IMAGES} imagens por tarefa`);
    await tx.cardImage.create({ data: { cardId, data } });
  });
  return getCard(cardId, userId);
}

export async function removeCardImage(userId: string, cardId: string, imageId: string): Promise<CardDTO> {
  await editCardImages(userId, cardId, async (tx) => {
    await tx.cardImage.deleteMany({ where: { id: imageId, cardId } });
  });
  return getCard(cardId, userId);
}

/** Lê a imagem (com checagem de dono) para servir pela rota /api/imagens/[id]. */
export async function getCardImage(userId: string, imageId: string): Promise<{ data: string } | null> {
  const img = await prisma.cardImage.findFirst({
    where: { id: imageId, card: { list: { board: boardAccess(userId) } } },
    select: { data: true },
  });
  return img;
}

/* ───────────────────────── Cronômetro da tarefa ───────────────────────── */

export async function startTaskTimer(userId: string, cardId: string): Promise<CardDTO> {
  const card = await ownedCard(cardId, userId);
  fixedAgentBoard(card.list.board);
  if (card.list.board.type === "organization") throw new ApiError(400, "Quadros de organização não usam cronômetros");
  const now = new Date();
  await prisma.$transaction([
    prisma.taskSession.updateMany({
      where: { endedAt: null, card: { list: { board: boardAccess(userId) } } },
      data: { endedAt: now },
    }),
    prisma.taskSession.create({ data: { cardId, startedAt: now } }),
  ]);
  // Iniciar uma tarefa com a sessão de trabalho pausada (ou encerrada) retoma a sessão.
  const running = await prisma.workSession.findFirst({ where: { userId, endedAt: null } });
  if (!running) await startWork(userId);
  return getCard(cardId, userId);
}

/**
 * Todas as tarefas de hoje feitas: encerra a sessão de trabalho sozinha e guarda o momento,
 * para o aviso chegar 10 minutos depois (ver notifications.ts).
 */
async function maybeAutoEndWork(userId: string) {
  const today = todayKey();
  const hasTodayList = (await prisma.list.count({ where: { kind: "today", board: taskBoardAccess(userId) } })) > 0;
  const open = await prisma.card.count({
    where: {
      archivedAt: null,
      completedAt: null,
      scheduledFor: { lte: today },
      list: hasTodayList ? { kind: "today", board: taskBoardAccess(userId) } : { kind: { not: "done" }, board: taskBoardAccess(userId) },
    },
  });
  if (open > 0) return;
  const state = await getWorkState(userId);
  if (state.ended || (!state.running && state.sessions.length === 0)) return;
  await endWork(userId);
  await prisma.setting.upsert({
    where: { userId_key: { userId, key: "workAutoEndedAt" } },
    create: { userId, key: "workAutoEndedAt", value: new Date().toISOString() },
    update: { value: new Date().toISOString() },
  });
}

export async function stopTaskTimer(userId: string, cardId: string): Promise<CardDTO> {
  await ownedCard(cardId, userId);
  await prisma.taskSession.updateMany({
    where: { cardId, endedAt: null },
    data: { endedAt: new Date() },
  });
  return getCard(cardId, userId);
}

export async function deleteTaskSession(userId: string, sessionId: string) {
  const session = await prisma.taskSession.findFirst({
    where: { id: sessionId, card: { list: { board: boardAccess(userId) } } },
  });
  if (!session) throw new ApiError(404, "Sessão não encontrada");
  await prisma.taskSession.delete({ where: { id: sessionId } });
}

/* ───────────────────────── Preferências e sessão de trabalho ───────────────────────── */

const DEFAULT_DAILY_GOAL = 8 * 60;

const SETTING_KEYS = ["workChime", "dailyGoalMinutes", "theme", "design", "designPreview", "sleepTargetMinutes", "bedtimeTarget", "wakeTarget", "leisureTargetMinutes", "performanceTarget"];

export async function getSettings(userId: string): Promise<SettingsDTO> {
  const [rows, account] = await Promise.all([
    prisma.setting.findMany({ where: { userId, key: { in: SETTING_KEYS } } }),
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
  ]);
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  const num = (k: string) => {
    const v = Number(get(k) ?? NaN);
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  const clock = (k: string) => {
    const v = get(k);
    return v && /^\d{2}:\d{2}$/.test(v) ? v : null;
  };
  const theme = get("theme");
  const design = get("designPreview");
  return {
    workChime: readWorkChimeSetting(get("workChime")),
    dailyGoalMinutes: num("dailyGoalMinutes") ?? DEFAULT_DAILY_GOAL,
    theme: isTheme(theme) ? theme : DEFAULT_THEME,
    // A escolha de comparação é exclusiva dos admins. Preferências antigas/cookies
    // de contas comuns não impedem que elas recebam o novo padrão global.
    design: account?.role === "admin" && isDesign(design) ? design : DEFAULT_DESIGN,
    targets: {
      sleepMinutes: num("sleepTargetMinutes"),
      bedtime: clock("bedtimeTarget"),
      wake: clock("wakeTarget"),
      leisureMinutes: num("leisureTargetMinutes"),
      performanceTarget: num("performanceTarget"),
    },
  };
}

export async function updateSettings(
  userId: string,
  data: Partial<Omit<SettingsDTO, "targets">> & { targets?: Partial<TargetsDTO> },
): Promise<SettingsDTO> {
  const entries: [string, string][] = [];
  if (data.workChime !== undefined) entries.push(["workChime", JSON.stringify(data.workChime)]);
  if (data.dailyGoalMinutes !== undefined) entries.push(["dailyGoalMinutes", String(data.dailyGoalMinutes)]);
  if (data.theme !== undefined) entries.push(["theme", data.theme]);
  if (data.design !== undefined) {
    entries.push(["design", data.design]);
    entries.push(["designPreview", data.design]);
  }
  if (data.targets) {
    const t = data.targets;
    // null apaga a meta (valor vazio = não definida)
    if (t.sleepMinutes !== undefined) entries.push(["sleepTargetMinutes", t.sleepMinutes === null ? "" : String(t.sleepMinutes)]);
    if (t.bedtime !== undefined) entries.push(["bedtimeTarget", t.bedtime ?? ""]);
    if (t.wake !== undefined) entries.push(["wakeTarget", t.wake ?? ""]);
    if (t.leisureMinutes !== undefined) entries.push(["leisureTargetMinutes", t.leisureMinutes === null ? "" : String(t.leisureMinutes)]);
    if (t.performanceTarget !== undefined) entries.push(["performanceTarget", t.performanceTarget === null ? "" : String(t.performanceTarget)]);
  }
  for (const [key, value] of entries) {
    await prisma.setting.upsert({
      where: { userId_key: { userId, key } },
      create: { userId, key, value },
      update: { value },
    });
  }
  return getSettings(userId);
}

async function plannedMinutesForToday(userId: string): Promise<number> {
  const today = todayKey();
  const { start } = dayRange(today);
  const cards = await prisma.card.findMany({
    where: {
      list: { board: taskBoardAccess(userId) },
      archivedAt: null,
      scheduledFor: { lte: today },
      OR: [{ completedAt: null }, { completedAt: { gte: start } }],
    },
    select: { estimatedMinutes: true },
  });
  return cards.reduce((acc, c) => acc + (c.estimatedMinutes ?? 0), 0);
}

/** Contexto histórico da sessão: não mistura a meta nem o tempo do dia seguinte. */
export async function getWorkSessionDayContext(userId: string, session: { startedAt: Date; endedAt: Date }) {
  const key = dayKey(session.startedAt);
  const { start, end } = dayRange(key);
  const [cards, sessions, settings] = await Promise.all([
    prisma.card.findMany({
      where: {
        list: { board: taskBoardAccess(userId) },
        createdAt: { lte: session.endedAt },
        scheduledFor: { lte: key },
        AND: [
          { OR: [{ archivedAt: null }, { archivedAt: { gte: start } }] },
          { OR: [{ completedAt: null }, { completedAt: { gte: start } }] },
        ],
      }, select: { estimatedMinutes: true },
    }),
    prisma.workSession.findMany({ where: { userId, startedAt: { gte: start, lt: end } } }),
    getSettings(userId),
  ]);
  const estimated = cards.reduce((sum, card) => sum + (card.estimatedMinutes ?? 0), 0);
  return { dayKey: key, plannedMinutes: estimated > 0 ? estimated : settings.dailyGoalMinutes, workedMs: totalWorkedMs(sessions) };
}

export async function workSessionsOnDay(userId: string, day: string) {
  const { start, end } = dayRange(day);
  const sessions = await prisma.workSession.findMany({
    where: { userId, startedAt: { gte: start, lt: end } }, orderBy: { startedAt: "asc" },
  });
  return sessions.map(serializeWorkSession);
}

export async function getWorkState(userId: string): Promise<WorkState> {
  const today = todayKey();
  const { start } = dayRange(today);
  const cycleStart = await unfinishedWorkStart(prisma, userId);
  // Uma pausa não esconde uma sessão anterior que ainda precisa ser encerrada.
  const visibleStart = cycleStart && cycleStart < start ? cycleStart : start;
  // Uma sessão conta inteira no dia em que começou (não é dividida pela meia-noite).
  // A que está rodando aparece sempre, para o cronômetro continuar na tela.
  const sessions = await prisma.workSession.findMany({
    where: { userId, OR: [{ startedAt: { gte: visibleStart } }, { endedAt: null }] },
    orderBy: { startedAt: "desc" },
  });
  const running = sessions.find((s) => !s.endedAt) ?? null;
  const todayMs = totalWorkedMs(sessions);
  const settings = await getSettings(userId);
  const estimated = await plannedMinutesForToday(userId);
  const plannedMinutes = estimated > 0 ? estimated : settings.dailyGoalMinutes;
  const endedRow = await prisma.setting.findUnique({ where: { userId_key: { userId, key: "workEndedDay" } } });

  return {
    todayMs,
    workChime: settings.workChime,
    running: running ? {
      id: running.id,
      startedAt: running.startedAt.toISOString(),
      previousCycleMs: totalWorkedMs(sessions.filter(s => s.endedAt && cycleStart && s.startedAt >= cycleStart)),
    } : null,
    ended: !running && endedRow?.value === today,
    sessions: sessions.map(serializeWorkSession),
    plannedMinutes,
    dailyGoalMinutes: settings.dailyGoalMinutes,
    verdict: workVerdict(todayMs / 60000, plannedMinutes),
  };
}

/** Começar ou retomar: a pausa preserva a referência do ciclo ainda não encerrado. */
export async function startWork(userId: string): Promise<WorkState> {
  await prisma.$transaction(async (tx) => {
    const cycleStart = await unfinishedWorkStart(tx, userId);
    const running = await tx.workSession.findFirst({ where: { userId, endedAt: null } });
    const session = running ?? await tx.workSession.create({ data: { userId } });
    await rememberWorkStart(tx, userId, cycleStart ?? session.startedAt);
    await tx.setting.upsert({
      where: { userId_key: { userId, key: "workEndedDay" } },
      create: { userId, key: "workEndedDay", value: "" }, update: { value: "" },
    });
  });
  // Cobre também o primeiro acesso do dia pelo botão de iniciar, sem depender da manutenção.
  await spawnRecurringCards(todayKey(), userId);
  return getWorkState(userId);
}

/** Pausar fecha o segmento e o cronômetro de tarefa; só encerrar libera as recorrências adiadas. */
export async function pauseWork(userId: string): Promise<WorkState> {
  await closeWork(userId, false);
  return getWorkState(userId);
}

async function closeWork(userId: string, ended: boolean) {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    if (!ended) {
      const cycleStart = await unfinishedWorkStart(tx, userId);
      if (cycleStart) await rememberWorkStart(tx, userId, cycleStart);
    }
    await tx.workSession.updateMany({ where: { userId, endedAt: null }, data: { endedAt: now } });
    await tx.taskSession.updateMany({
      where: { endedAt: null, card: { list: { board: boardAccess(userId) } } }, data: { endedAt: now },
    });
    if (ended) {
      await tx.setting.deleteMany({ where: { userId, key: WORK_CYCLE_KEY } });
      await tx.setting.upsert({
        where: { userId_key: { userId, key: "workEndedDay" } },
        create: { userId, key: "workEndedDay", value: dayKey(now) }, update: { value: dayKey(now) },
      });
    }
  });
}

/** Encerrar libera imediatamente as tarefas do dia, inclusive no encerramento automático. */
export async function endWork(userId: string): Promise<WorkState> {
  await closeWork(userId, true);
  await spawnRecurringCards(todayKey(), userId);
  return getWorkState(userId);
}

/** Compatibilidade: "stop" equivale a pausar. */
export const stopWork = pauseWork;

/** Corrige um segmento encerrado, com proteção contra edições simultâneas. */
export async function updateWorkSession(userId: string, id: string, input: {
  startedAt: string;
  endedAt: string;
  previousStartedAt: string;
  previousEndedAt: string;
  breaks?: WorkBreak[];
  previousBreaks?: WorkBreak[];
}): Promise<WorkSessionDTO> {
  const values = [input.startedAt, input.endedAt, input.previousStartedAt, input.previousEndedAt];
  const dates = values.map(value => new Date(value));
  if (dates.some((date, index) => !Number.isFinite(date.getTime()) || date.toISOString() !== values[index])) {
    throw new ApiError(400, "Informe datas e horários válidos");
  }
  const [startedAt, endedAt, previousStart, previousEnd] = dates;
  if (endedAt <= startedAt) throw new ApiError(400, "O término deve ser depois do início. Confira também as datas.");
  if (endedAt > new Date()) throw new ApiError(400, "O horário de término ainda não chegou");

  try {
    return await prisma.$transaction(async tx => {
      const session = await tx.workSession.findFirst({ where: { id, userId } });
      if (!session) throw new ApiError(404, "Sessão não encontrada");
      if (!session.endedAt) throw new ApiError(409, "Pause a sessão antes de editar os horários.");
      const breaks = input.breaks === undefined ? storedBreaks(session) : sortedBreaks(input.breaks);
      const invalid = breakError(breaks, startedAt, endedAt);
      if (invalid) throw new ApiError(400, invalid);
      const encoded = JSON.stringify(breaks);
      // Uma repetição da mesma gravação já confirmada é segura.
      if (session.startedAt.getTime() === startedAt.getTime() && session.endedAt.getTime() === endedAt.getTime() && session.breaks === encoded) {
        return serializeWorkSession(session);
      }
      if (session.startedAt.getTime() !== previousStart.getTime() || session.endedAt.getTime() !== previousEnd.getTime() ||
          (input.breaks !== undefined && session.breaks !== JSON.stringify(sortedBreaks(input.previousBreaks ?? [])))) {
        throw new ApiError(409, "Esta sessão foi alterada em outra aba. Atualize a página e tente novamente.");
      }
      const overlap = await tx.workSession.findFirst({
        where: {
          userId, id: { not: id }, startedAt: { lt: endedAt },
          OR: [{ endedAt: null }, { endedAt: { gt: startedAt } }],
        },
        select: { id: true },
      });
      if (overlap) throw new ApiError(400, "Esse horário coincide com outra sessão de trabalho. Confira o início e o término.");
      const cycleStart = await unfinishedWorkStart(tx, userId);
      const updated = await tx.workSession.updateMany({
        where: { id, userId, startedAt: previousStart, endedAt: previousEnd, breaks: session.breaks },
        data: { startedAt, endedAt, breaks: encoded },
      });
      if (!updated.count) throw new ApiError(409, "Esta sessão foi alterada. Atualize a página e tente novamente.");

      // Corrigir o primeiro segmento de um ciclo pausado mantém seus demais segmentos visíveis.
      if (cycleStart && session.startedAt >= cycleStart) {
        const others = await tx.workSession.findFirst({
          where: { userId, id: { not: id }, startedAt: { gte: cycleStart } },
          orderBy: { startedAt: "asc" },
          select: { startedAt: true },
        });
        const anchor = others && others.startedAt < startedAt ? others.startedAt : startedAt;
        await rememberWorkStart(tx, userId, anchor);
      }
      return serializeWorkSession({ ...session, startedAt, endedAt, breaks: encoded });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      throw new ApiError(409, "Outra alteração aconteceu ao mesmo tempo. Atualize a página e tente novamente.");
    }
    throw error;
  }
}

export async function deleteWorkSession(userId: string, id: string) {
  const session = await prisma.workSession.findFirst({ where: { id, userId } });
  if (!session) throw new ApiError(404, "Sessão não encontrada");
  await prisma.workSession.delete({ where: { id } });
}

/* ───────────────────────── Dashboard ───────────────────────── */

/**
 * Média histórica de minutos por tarefa: o que as concluídas nos últimos 30 dias levaram
 * (cronômetro), senão a média das estimativas, senão 30 min. Usada para tarefas sem estimativa.
 */
function averageTaskMinutes(
  cards: { completedAt: Date | null; estimatedMinutes: number | null; sessions: SessionRow[] }[],
  now: Date,
): number {
  const since30 = subDays(now, 30);
  const recentDone = cards.filter((c) => c.completedAt && c.completedAt >= since30);
  const spentOf = (c: (typeof cards)[number]) =>
    sumSessions(c.sessions.filter((s) => s.endedAt)) +
    (c.sessions.some((s) => !s.endedAt) ? now.getTime() - c.sessions.find((s) => !s.endedAt)!.startedAt.getTime() : 0);
  const measured = recentDone.map(spentOf).filter((ms) => ms >= 60000);
  const estimates = recentDone.map((c) => c.estimatedMinutes ?? 0).filter((m) => m > 0);
  return measured.length >= 3
    ? Math.round(measured.reduce((a, b) => a + b, 0) / measured.length / 60000)
    : estimates.length > 0
      ? Math.round(estimates.reduce((a, b) => a + b, 0) / estimates.length)
      : 30;
}

export async function getDashboard(userId: string): Promise<DashboardDTO> {
  await ensureDefaultBoard(userId);
  await runMaintenance();

  const today = todayKey();
  const now = new Date();
  const todayR = dayRange(today);
  const weekR = weekRange(now);
  const monthR = monthRange(now);

  const cards = await prisma.card.findMany({
    where: { list: { board: taskBoardAccess(userId) } },
    include: { list: { include: { board: { select: boardLinkFields } } }, sessions: true, images: { select: { id: true } }, postponements: { select: { dayKey: true } } },
  });

  const metricCards: MetricCard[] = cards.map((c) => ({ ...c, listPriority: c.list.priority, listKind: c.list.kind, postponedDays: c.postponements.map((p) => p.dayKey) }));
  // A lista "Hoje" vale como referência mesmo vazia (tudo feito ou realocado = 100%, não "sem tarefas").
  const hasTodayList = (await prisma.list.count({ where: { kind: "today", board: taskBoardAccess(userId) } })) > 0;
  const scoreOpts = { hasTodayList };

  const history = [];
  for (let i = 13; i >= 0; i--) {
    const key = dayKey(subDays(now, i));
    const r = dayRange(key);
    const s = periodScore(metricCards, r.start, r.end, key, scoreOpts);
    history.push({ key, score: s.score, doneCount: s.doneCount, openCount: s.openCount });
  }

  let streak = 0;
  for (let i = 1; i <= 60; i++) {
    const key = dayKey(subDays(now, i));
    const r = dayRange(key);
    const s = periodScore(metricCards, r.start, r.end, key, scoreOpts);
    if (s.score === null) continue;
    if (s.score >= 70) streak += 1;
    else break;
  }
  const todayScore = periodScore(metricCards, todayR.start, todayR.end, today, scoreOpts);
  if (todayScore.score !== null && todayScore.score >= 70) streak += 1;

  // Com lista "Hoje" no quadro, as abertas do dia são só as dela; as feitas de hoje entram de qualquer lista.
  const todayCards: TodayCard[] = cards
    .filter(
      (c) =>
        !c.archivedAt &&
        c.scheduledFor <= today &&
        (!c.completedAt || c.completedAt >= todayR.start) &&
        (c.completedAt || !hasTodayList || c.list.kind === "today"),
    )
    // Realocadas hoje (foram para Amanhã etc.) continuam na lista do dia, marcadas.
    .concat(
      cards.filter(
        (c) =>
          !c.archivedAt &&
          !c.completedAt &&
          c.postponements.some((p) => p.dayKey === today) &&
          !(c.scheduledFor <= today && (!hasTodayList || c.list.kind === "today")),
      ),
    )
    .sort((a, b) => {
      if (Boolean(a.completedAt) !== Boolean(b.completedAt)) return a.completedAt ? 1 : -1;
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.position - b.position;
    })
    .map((c) => ({
      ...serializeCard(c),
      listName: c.list.name,
      listPriority: c.list.priority,
      listKind: c.list.kind as ListKind,
      boardId: c.list.boardId,
      boardName: c.list.board.name,
      personalTaskBoard: isPersonalTaskBoard(userId, c.list.board),
    }));

  const counts = { done: 0, inProgress: 0, pending: 0, overdue: 0, postponed: 0 };
  for (const c of todayCards) {
    if (c.completedAt) counts.done += 1;
    else if (c.postponedDays.includes(today)) counts.postponed += 1;
    else if (c.runningSince || c.spentMs > 0) counts.inProgress += 1;
    else counts.pending += 1;
    if (isOverdue(c, today)) counts.overdue += 1;
  }

  const runningSession = await prisma.taskSession.findFirst({
    where: { endedAt: null, card: { list: { board: taskBoardAccess(userId) } } },
    include: { card: { include: { list: { include: { board: { select: boardLinkFields } } } } } },
  });

  // Tempo que falta para fechar o dia: estimativa menos o já gasto; sem estimativa, a média
  // do que as tarefas concluídas nos últimos 30 dias levaram (ou a média das estimativas; ou 30 min).
  const avgMinutes = averageTaskMinutes(cards, now);
  const openToday = todayCards.filter((c) => !c.completedAt);
  let remainingMin = 0;
  let estimatedCount = 0;
  for (const c of openToday) {
    const est = c.estimatedMinutes ?? avgMinutes;
    if (c.estimatedMinutes) estimatedCount += 1;
    const spentMin = (c.spentMs + (c.runningSince ? now.getTime() - new Date(c.runningSince).getTime() : 0)) / 60000;
    remainingMin += Math.max(est - spentMin, 5);
  }
  const remaining = { minutes: Math.round(remainingMin), openCount: openToday.length, estimatedCount, avgMinutes };

  return {
    todayKey: today,
    today: todayScore,
    week: periodScore(metricCards, weekR.start, weekR.end, weekR.endKey, scoreOpts),
    month: periodScore(metricCards, monthR.start, monthR.end, monthR.endKey, scoreOpts),
    history,
    allLists: {
      today: periodScore(metricCards, todayR.start, todayR.end, today, { allLists: true }),
      week: periodScore(metricCards, weekR.start, weekR.end, weekR.endKey, { allLists: true }),
      month: periodScore(metricCards, monthR.start, monthR.end, monthR.endKey, { allLists: true }),
    },
    work: await getWorkState(userId),
    todayCards,
    runningTask: runningSession
      ? {
          cardId: runningSession.cardId,
          boardId: runningSession.card.list.boardId,
          personalTaskBoard: isPersonalTaskBoard(userId, runningSession.card.list.board),
          title: runningSession.card.title,
          startedAt: runningSession.startedAt.toISOString(),
        }
      : null,
    counts,
    streak,
    remaining,
  };
}

/* ───────────────────────── Revisão de um dia ───────────────────────── */

/** O que aconteceu num dia: nota, tarefas feitas, sessões de trabalho e lazer. */
export async function getDayReview(userId: string, key: string): Promise<DayReviewDTO> {
  await runMaintenance();
  const { start, end } = dayRange(key);
  const [cards, workSessions, leisure] = await Promise.all([
    prisma.card.findMany({
      where: { list: { board: taskBoardAccess(userId) } },
      include: { list: { include: { board: { select: boardLinkFields } } }, sessions: true, postponements: { select: { dayKey: true } } },
    }),
    prisma.workSession.findMany({ where: { userId, startedAt: { gte: start, lt: end }, endedAt: { not: null } }, orderBy: { startedAt: "asc" } }),
    prisma.leisureLog.findMany({ where: { userId, dayKey: key, endAt: { not: null } } }),
  ]);
  const metricCards: MetricCard[] = cards.map((c) => ({ ...c, listPriority: c.list.priority, listKind: c.list.kind, postponedDays: c.postponements.map((p) => p.dayKey) }));
  const postponed = cards
    .filter((c) => c.postponements.some((p) => p.dayKey === key) && !(c.completedAt && c.completedAt >= start && c.completedAt < end))
    .map((c) => ({ id: c.id, title: c.title, priority: c.priority, boardId: c.list.boardId, boardName: c.list.board.name, listName: c.list.name, personalTaskBoard: isPersonalTaskBoard(userId, c.list.board) }));
  const done = cards
    .filter((c) => c.completedAt && c.completedAt >= start && c.completedAt < end)
    .sort((a, b) => a.completedAt!.getTime() - b.completedAt!.getTime())
    .map((c) => ({
      id: c.id,
      title: c.title,
      priority: c.priority,
      listName: c.list.name,
      boardId: c.list.boardId,
      boardName: c.list.board.name,
      personalTaskBoard: isPersonalTaskBoard(userId, c.list.board),
      completedAt: c.completedAt!.toISOString(),
      spentMs: sumSessions(c.sessions.filter((s) => s.endedAt)),
      estimatedMinutes: c.estimatedMinutes,
      archived: Boolean(c.archivedAt),
    }));
  const sessions = workSessions.map((s) => ({
    ...serializeWorkSession(s),
    endedAt: s.endedAt!.toISOString(),
  }));
  return {
    dayKey: key,
    score: periodScore(metricCards, start, end, key, { hasTodayList: (await prisma.list.count({ where: { kind: "today", board: taskBoardAccess(userId) } })) > 0 }),
    done,
    workSessions: sessions,
    workMs: sessions.reduce((acc, s) => acc + s.ms, 0),
    postponed,
    leisureMin: leisure.reduce((acc, l) => acc + Math.round((l.endAt!.getTime() - l.startAt.getTime()) / 60000), 0),
  };
}

/* ───────────────────────── Arquivadas ───────────────────────── */

/** Apaga definitivamente todas as tarefas arquivadas do usuário. */
export async function deleteAllArchived(userId: string): Promise<number> {
  const r = await prisma.card.deleteMany({ where: { archivedAt: { not: null }, list: { board: boardAccess(userId) } } });
  return r.count;
}

export async function listArchived(userId: string): Promise<ArchivedCard[]> {
  await runMaintenance();
  const cards = await prisma.card.findMany({
    where: { archivedAt: { not: null }, list: { board: boardAccess(userId) } },
    orderBy: [{ archivedAt: "desc" }, { id: "asc" }],
    select: {
      id: true, title: true, description: true, priority: true, estimatedMinutes: true,
      createdAt: true, completedAt: true, archivedAt: true, originBoardId: true,
      list: { select: { name: true, board: { select: boardLinkFields } } },
      sessions: { where: { endedAt: { not: null } }, select: { startedAt: true, endedAt: true } },
    },
  });
  // A permissão da tarefa vem do quadro atual. Só revele a origem se ela também for acessível.
  const movedFrom = [...new Set(cards.flatMap(c => c.originBoardId && c.originBoardId !== c.list.board.id ? [c.originBoardId] : []))];
  const origins = new Map((movedFrom.length ? await prisma.board.findMany({
    where: { id: { in: movedFrom }, ...boardAccess(userId) }, select: boardLinkFields,
  }) : []).map(board => [board.id, board]));
  const originLink = (b: LinkBoard) => ({ id: b.id, name: b.name, personalTaskBoard: isPersonalTaskBoard(userId, b) });
  return cards.map(c => ({
    id: c.id, title: c.title, description: c.description, priority: c.priority,
    estimatedMinutes: c.estimatedMinutes, createdAt: c.createdAt.toISOString(),
    completedAt: c.completedAt?.toISOString() ?? null, archivedAt: c.archivedAt?.toISOString() ?? null,
    spentMs: sumSessions(c.sessions), listName: c.list.name,
    boardId: c.list.board.id, boardName: c.list.board.name,
    personalTaskBoard: isPersonalTaskBoard(userId, c.list.board),
    origin: originLink((c.originBoardId && origins.get(c.originBoardId)) || c.list.board),
  }));
}

/** Catálogo privado do quadro, acessível também aos membros convidados. */
export async function listBoardLabels(boardId: string, userId: string) {
  await ownedBoard(boardId, userId);
  // Incorpora também etiquetas de cartões transferidos/copiados para este quadro.
  const cards = await prisma.card.findMany({ where: { list: { boardId }, labels: { not: "[]" } }, select: { labels: true } });
  const found = new Map<string, ReturnType<typeof readLabels>[number]>();
  for (const card of cards) for (const label of readLabels(card.labels)) found.set(label.name.toLocaleLowerCase("pt-BR"), label);
  for (const [key, label] of found) await prisma.boardLabel.upsert({ where: { boardId_key: { boardId, key } }, create: { boardId, key, ...label }, update: {} });
  return prisma.boardLabel.findMany({ where: { boardId }, select: { name: true, color: true }, orderBy: { name: "asc" } });
}
