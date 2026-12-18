import type { BoardListsDTO } from "./types";

export type AgentStatus = "draft" | "queued" | "waiting" | "running" | "done" | "error" | "uncertain";
export type OfferCandidate = { id: string; title: string; country: string; version: string; createdAt: string };
export type ReusedOffer = { source: "local" | "easefy"; id: string; title: string };
export type ColorPlan = { order: string[]; avatar: string; detail: string };

/** Cada foto de produto aparece uma vez. O brinde nunca entra na paleta. */
export function validColorPlan(value: unknown, ids: string[], giftId: string): value is ColorPlan {
  if (!value || typeof value !== "object" || !ids.includes(giftId)) return false;
  const { order, avatar, detail } = value as ColorPlan;
  return Array.isArray(order) && order.length === ids.length - 1 && new Set(order).size === order.length &&
    order.every((id) => id !== giftId && ids.includes(id)) && order.includes(avatar) && order.includes(detail);
}
export type AgentInfo = { status: AgentStatus; message: string; url: string | null };
export type AgentDetail = AgentInfo & {
  configured: boolean;
  destinations: BoardListsDTO[];
  steps: {
    id: string;
    title: string;
    boardId: string;
    boardName: string;
    listId: string;
    listName: string;
    cardId: string | null;
    done: boolean;
  }[];
  offer: {
    title: string; country: string; version: string; gender: string; giftId: string;
    reusedFrom?: ReusedOffer; colors?: ColorPlan;
  };
};
export type AgentOverview = {
  boardId: string;
  configured: boolean;
  tasks: (AgentInfo & { id: string; title: string; priority: number })[];
  events: { id: string; cardId: string; title: string; message: string; at: string }[];
};

export const AGENT_LABEL: Record<AgentStatus, string> = {
  draft: "Rascunho",
  queued: "Na fila",
  waiting: "Sua vez",
  running: "Preparando",
  done: "Concluída",
  error: "Revisar",
  uncertain: "Conferir no Easefy",
};
