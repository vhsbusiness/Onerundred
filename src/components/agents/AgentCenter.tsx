"use client";

import Link from "next/link";
import { Activity, ArrowUpRight, ChevronRight, LayoutList, SquareKanban, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AGENT_LABEL, type AgentOverview } from "@/lib/agent-types";
import { http } from "@/lib/client";
import AgentOrbit from "./AgentOrbit";
import "./AgentCenter.css";

export default function AgentCenter({ initial }: { initial: AgentOverview }) {
  const [data, setData] = useState(initial);
  const [offline, setOffline] = useState(false);
  const [pulse, setPulse] = useState(0);
  const [checking, setChecking] = useState(false);
  async function checkQueue() {
    if (checking) return;
    setChecking(true);
    try {
      const next = await http.get<AgentOverview>("/api/agentes");
      setData(next);
      setOffline(false);
      setPulse((n) => n + 1);
    } catch {
      setOffline(true);
    } finally {
      setChecking(false);
    }
  }
  const [tab, setTab] = useState<"tasks" | "events">("tasks");
  const dialog = useRef<HTMLDialogElement>(null);
  const last = useRef(initial.events[0]?.id);
  useEffect(() => {
    let alive = true;
    let busy = false;
    const refresh = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const next = await http.get<AgentOverview>("/api/agentes");
        if (!alive) return;
        const count = next.events.findIndex((event) => event.id === last.current);
        if (next.events.length && count !== 0) setPulse((n) => n + (count > 0 ? count : next.events.length));
        last.current = next.events[0]?.id;
        setData(next);
        setOffline(false);
      } catch {
        if (alive) setOffline(true);
      } finally {
        busy = false;
      }
    };
    const interval = setInterval(refresh, 3500);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      alive = false;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const show = (view: "tasks" | "events") => {
    setTab(view);
    dialog.current?.showModal();
  };
  const board = "/quadros/" + data.boardId;
  const summary = (["running", "waiting", "queued", "uncertain", "error"] as const).find((k) =>
    data.tasks.some((c) => c.status === k),
  );
  const state = offline ? "Sem conexão" : summary ? AGENT_LABEL[summary] : "Em espera";
  const pending = data.tasks.filter((t) => t.status !== "done");
  const latest = data.events[0];
  return (
    <section className="agent-center-center">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Agentes</h1>
        <Link className="btn btn-primary gap-2" href={board}>
          <SquareKanban size={16} />
          Abrir quadro
          <ArrowUpRight size={15} />
        </Link>
      </header>
      <div className="agent-center-scene">
        <AgentOrbit pulse={pulse} status={state} onSelect={() => show("tasks")} />
        <button
          type="button"
          className="agent-center-query"
          onClick={checkQueue}
          disabled={checking}
          title="Consultar fila do agente"
          aria-label={"Consultar fila do agente. " + state}
        >
          <Activity size={15} />
          {checking ? "Consultando…" : state}
        </button>
      </div>
      <footer className="agent-center-strip">
        <button onClick={() => show("events")} className="agent-center-activity">
          <Activity size={18} className="shrink-0 text-blue" />
          <span className="min-w-0 truncate" aria-live="polite">
            {offline
              ? "Verifique sua conexão"
              : latest
                ? latest.message.replace(/\.$/, "") + " · " + latest.title
                : "Nenhuma atividade registrada"}
          </span>
          <ChevronRight className="shrink-0" size={16} />
        </button>
        <button className="agent-center-activity" onClick={() => show("tasks")}>
          <LayoutList size={17} />
          {pending.length === 1 ? "1 pendente" : pending.length + " pendentes"}
        </button>
      </footer>
      <dialog
        className="agent-center-panel"
        ref={dialog}
        aria-labelledby="operator-title"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <div className="flex max-h-[80dvh] flex-col gap-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 id="operator-title" className="text-xl font-semibold">
              Operador de ofertas
            </h2>
            <button className="btn btn-ghost" aria-label="Fechar" onClick={() => dialog.current?.close()}>
              <X size={18} />
            </button>
          </div>
          <p className="text-sm text-ink-2">
            {data.configured
              ? "Easefy configurado. O operador prepara rascunhos para revisão."
              : "A conexão com o Easefy ainda não foi configurada. Você já pode organizar demandas e criar etapas pessoais."}
          </p>
          <div className="flex gap-1">
            {(["tasks", "events"] as const).map((key) => (
              <button
                key={key}
                className={"btn " + (tab === key ? "btn-primary" : "btn-ghost")}
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
              >
                {key === "tasks" ? "Tarefas" : "Atividade"}
              </button>
            ))}
          </div>
          <div className="min-h-0 overflow-y-auto">
            {tab === "tasks" ? (
              data.tasks.length ? (
                data.tasks.map((t) => (
                  <Link key={t.id} className="agent-center-row" href={board + "?card=" + t.id}>
                    <span>{t.title}</span>
                    <small>
                      {AGENT_LABEL[t.status]}
                      {t.message ? " · " + t.message : ""}
                    </small>
                  </Link>
                ))
              ) : (
                <p className="text-sm">Abra o quadro e adicione uma tarefa à lista principal ou secundária.</p>
              )
            ) : data.events.length ? (
              data.events.map((e) => (
                <Link key={e.id} className="agent-center-row" href={board + "?card=" + e.cardId}>
                  <span>{e.message}</span>
                  <small>
                    {e.title} · {new Date(e.at).toLocaleString("pt-BR")}
                  </small>
                </Link>
              ))
            ) : (
              <p className="text-sm">As ações do operador aparecem aqui.</p>
            )}
          </div>
          <Link href={board} className="btn btn-primary gap-2">
            Abrir quadro <ArrowUpRight size={16} />
          </Link>
        </div>
      </dialog>
    </section>
  );
}
