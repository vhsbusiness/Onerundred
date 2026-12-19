"use client";

import { useSyncExternalStore } from "react";
import type { AgentRequest } from "@/lib/agent-activity";

// Tarefas curtas do cartão podem começar e terminar entre duas consultas da fila.
// Cada chamada fica registrada só nesta aba e só enquanto a promessa estiver pendente.
const listeners = new Set<() => void>();
const empty: readonly AgentRequest[] = [];
let active = empty;

function update(next: readonly AgentRequest[]) {
  active = next;
  listeners.forEach(notify => notify());
}

export async function trackRequest<T>(request: AgentRequest, work: () => Promise<T>) {
  const item = { ...request };
  update([...active, item]);
  try {
    return await work();
  } finally {
    update(active.filter(current => current !== item));
  }
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function useAgentRequests() {
  return useSyncExternalStore(subscribe, () => active, () => empty);
}
