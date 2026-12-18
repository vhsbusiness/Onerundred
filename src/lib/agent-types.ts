import type { BoardListsDTO } from "./types";

export type AgentStatus = "draft" | "queued" | "waiting" | "running" | "done" | "error" | "uncertain";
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
  offer: { title: string; country: string; version: string; gender: string; giftId: string };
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
