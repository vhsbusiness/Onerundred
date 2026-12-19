"use client";

import dynamic from "next/dynamic";
import { Activity, ChevronRight, LayoutList, Palette, SquareKanban, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { AGENT_LABEL, type AgentOverview } from "@/lib/agent-types";
import { http } from "@/lib/client";
import { adsCard } from "@/lib/ads-types";
import { AdsModal } from "./AdsModal";
import AgentOrbit from "./AgentOrbit";
import "./AgentCenter.css";

const BoardView = dynamic(() => import("@/components/board/BoardView").then((mod) => mod.BoardView), {
  loading: () => <p role="status" className="text-sm text-ink-2">Abrindo quadro…</p>,
});

type Panel = "tasks" | "events" | "colors";

export default function AgentCenter({ initial, viewerId }: { initial: AgentOverview; viewerId: string }) {
  const [data, setData] = useState(initial);
  const [offline, setOffline] = useState(false);
  const [pulse, setPulse] = useState(0);
  const [adsPulse, setAdsPulse] = useState(0);
  const [adsOpen, setAdsOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [board, setBoard] = useState<{ cardId?: string; initialColors: boolean } | null>(null);
  const [tab, setTab] = useState<Panel>("tasks");
  const dialog = useRef<HTMLDialogElement>(null);
  const last = useRef(initial.events[0]?.id);
  const sequence = useRef(0);
  const refresh = useCallback(async (manual = false) => {
    const request = ++sequence.current;
    if (manual) setChecking(true);
    try {
      const next = await http.get<AgentOverview>("/api/agentes");
      if (request !== sequence.current) return;
      const count = next.events.findIndex((event) => event.id === last.current);
      const updates = next.events.length && count !== 0 ? (count > 0 ? count : next.events.length) : 0;
      const forAds = next.events.slice(0,updates).filter(e => adsCard(e.cardId)).length;
      if (forAds) setAdsPulse(n => n + forAds);
      if (updates > forAds || manual) setPulse(n => n + (updates-forAds || 1));
      last.current = next.events[0]?.id;
      setData(next);
      setOffline(false);
    } catch {
      if (request === sequence.current) setOffline(true);
    } finally {
      if (manual) setChecking(false);
    }
  }, []);
  useEffect(() => {
    let busy = false;
    const poll = async () => {
      if (document.hidden || busy) return;
      busy = true;
      await refresh();
      busy = false;
    };
    const interval = setInterval(poll, 3500);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [refresh]);
  const show = (view: Panel) => {
    setTab(view);
    dialog.current?.showModal();
  };
  function openBoard(cardId?: string, initialColors = false) {
    dialog.current?.close();
    setBoard({ cardId, initialColors });
  }
  const summary = (["attention", "review", "generating", "running", "waiting", "queued", "uncertain", "error"] as const).find((k) =>
    data.tasks.some((c) => c.status === k),
  );
  const state = offline ? "Sem conexão" : summary ? AGENT_LABEL[summary] : "Em espera";
  const adsState = data.tasks.some(t => t.status === "adsBusy") ? AGENT_LABEL.adsBusy :
    data.tasks.some(t => t.status === "adsQueued") ? AGENT_LABEL.adsQueued :
    data.tasks.some(t => t.status === "ads") && !summary ? "Google Ads · Sua vez" : state;
  const pending = data.tasks.filter((t) => t.status !== "done");
  const colors = tab === "colors";
  const tasks = data.tasks.filter(t => !adsCard(t.id) && (!colors || t.status === "draft" || t.status === "error"));
  const campaigns = data.tasks.filter(t => adsCard(t.id));
  const latest = data.events[0];
  return (
    <section className="agent-center-center">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Agentes</h1>
        <button className="btn btn-primary gap-2" aria-haspopup="dialog" onClick={() => openBoard()}>
          <SquareKanban size={16} />
          Abrir quadro
        </button>
      </header>
      <div className="agent-center-scene">
        <AgentOrbit pulse={pulse} adsPulse={adsPulse} status={state} onSelect={() => show("tasks")} onSelectColors={() => show("colors")}
          onSelectAds={() => setAdsOpen(true)} />
        <button
          type="button"
          className="agent-center-query"
          onClick={() => void refresh(true)}
          disabled={checking}
          title="Consultar fila do agente"
          aria-label={"Consultar fila do agente. " + (offline ? state : adsState)}
        >
          <Activity size={15} />
          {checking ? "Consultando…" : offline ? state : adsState}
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
        <button className="agent-center-activity" onClick={() => openBoard()}>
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
            <h2 id="operator-title" className="flex items-center gap-2 text-xl font-semibold">
              {colors && <Palette size={20} color="var(--orbit-pink)" className="shrink-0" aria-hidden="true" />}
              {colors ? "Subagente de cores" : "Operador de ofertas"}
            </h2>
            <button className="btn btn-ghost" aria-label="Fechar" onClick={() => dialog.current?.close()}>
              <X size={18} />
            </button>
          </div>
          {colors ? (
            <>
              <p className="text-sm leading-relaxed text-ink-2">
                O subagente organiza as roupas por cor na imagem principal e escolhe as cores do avatar e dos detalhes da copy.
              </p>
              {tasks.length > 0 && <h3 className="text-sm font-semibold">Escolha uma tarefa do Operador de ofertas</h3>}
            </>
          ) : (
            <>
              <p className="text-sm text-ink-2">
                {data.configured
                  ? "O operador prepara a oferta no Easefy. Confirme a geração na tarefa. Ela será concluída quando as imagens estiverem prontas."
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
            </>
          )}
          <div key={tab} className="min-h-0 overflow-y-auto">
            {tab !== "events" ? (
              tasks.length ? (
                tasks.map((t) => (
                  <button key={t.id} className="agent-center-row" onClick={() => openBoard(t.id, colors)}>
                    <span>{t.title}</span>
                    <small>
                      {AGENT_LABEL[t.status]}
                      {!colors && t.message ? " · " + t.message : ""}
                    </small>
                  </button>
                ))
              ) : colors ? (
                <p className="text-sm">Nenhuma tarefa disponível para edição. Crie uma tarefa no quadro, anexe uma foto por cor e marque a foto do brinde.</p>
              ) : (
                <p className="text-sm">Abra o quadro e adicione uma tarefa à lista principal ou secundária.</p>
              )
            ) : data.events.length ? (
              data.events.map((e) => (
                <button key={e.id} className="agent-center-row" onClick={() => openBoard(e.cardId)}>
                  <span>{e.message}</span>
                  <small>
                    {e.title} · {new Date(e.at).toLocaleString("pt-BR")}
                  </small>
                </button>
              ))
            ) : (
              <p className="text-sm">As ações do operador aparecem aqui.</p>
            )}
          </div>
          <button className="btn btn-primary gap-2" onClick={() => openBoard()}>
            <SquareKanban size={16} /> Abrir quadro
          </button>
        </div>
      </dialog>
      {adsOpen && <AdsModal campaigns={campaigns} onChanged={refresh}
        onClose={() => {setAdsOpen(false); void refresh();}} />}
      {board && (
        <Modal
          open
          panelClassName="agent-board-popup"
          title={<h2 className="flex items-center gap-2 text-lg font-semibold sm:text-xl">
            <SquareKanban size={20} className="text-orange" /> Quadro de agentes
          </h2>}
          onClose={() => {
            setBoard(null);
            void refresh();
          }}
        >
          <BoardView embedded viewerId={viewerId} boardId={data.boardId} initialCardId={board.cardId} initialColors={board.initialColors} />
        </Modal>
      )}
    </section>
  );
}
