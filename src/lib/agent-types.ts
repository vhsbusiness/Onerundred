import type { Activity } from "./agent-activity";
import type { BoardListsDTO } from "./types";

export type AgentStatus = "ads" | "adsQueued" | "adsBusy" | "draft" | "queued" | "waiting" | "running" | "review" | "generating" | "attention" | "done" | "error" | "uncertain";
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

// A tarefa já guarda o link de revisão validado pelo servidor. A página da
// oferta conserva o mesmo slug quando o rascunho passa para a geração.
export function offerPageUrl(agent?: Pick<AgentInfo, "status" | "url"> | null) {
  if (!agent?.url || !["review", "generating", "attention", "done"].includes(agent.status)) return null;
  try {
    const url = new URL(agent.url);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    const match = /^(\/ofertas\/[a-z0-9-]{1,600})\/confirmar\/?$/.exec(url.pathname);
    return match ? url.origin + match[1] : null;
  } catch {
    return null;
  }
}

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
    title: string; country: string; version: string; gender: string; giftId: string; material: string;
    reusedFrom?: ReusedOffer; colors?: ColorPlan;
  };
};
export type AgentOverview = {
  boardId: string;
  configured: boolean;
  tasks: (AgentInfo & { id: string; title: string; priority: number; activity: Activity; hasColors?: boolean })[];
  events: { id: string; cardId: string; title: string; message: string; at: string }[];
};

export const AGENT_LABEL: Record<AgentStatus, string> = {
  ads: "Google Ads",
  adsQueued: "Na fila do Google Ads",
  adsBusy: "Processando no servidor",
  draft: "Rascunho",
  queued: "Na fila",
  waiting: "Sua vez",
  running: "Preparando",
  review: "Aguardando confirmação",
  generating: "Gerando imagens",
  attention: "Verificar imagens",
  done: "Concluída",
  error: "Revisar",
  uncertain: "Conferir no Easefy",
};
