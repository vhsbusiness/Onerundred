"use client";

import { Bell, Check, ChevronRight, Orbit, X } from "lucide-react";
import Link from "next/link";
import type { pendingBoardRequests } from "@/lib/collaboration-boards";
import type { pendingCollaborations } from "@/lib/collaborators";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { http } from "@/lib/client";
import { notify } from "@/components/ui/ConfirmProvider";
import { Avatar } from "@/components/profile/ProfilePage";
import type { BoardInviteDTO } from "@/lib/types";

type AgentInbox = {
  unread: number;
  items: { id: string; title: string; body: string; at: string; read: boolean }[];
};
const inboxUrl = "/api/agentes/avisos";
const noticeDate = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
});

/** O selo soma os convites pendentes e os avisos de agentes ainda não lidos. */
export function InviteBell({ inRail = false, admin = false }: { inRail?: boolean; admin?: boolean }) {
  const router = useRouter();
  const [invites, setInvites] = useState<BoardInviteDTO[]>([]);
  const [collaborations, setCollaborations] = useState<Awaited<ReturnType<typeof pendingCollaborations>>>([]);
  const [edits, setEdits] = useState<Awaited<ReturnType<typeof pendingBoardRequests>>>([]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [inbox, setInbox] = useState<AgentInbox | null>(null);
  const [inboxError, setInboxError] = useState(false);
  const revision = useRef(0);

  const loadInbox = useCallback(async () => {
    if (!admin) return;
    const current = ++revision.current;
    try {
      const next = await http.get<AgentInbox>(inboxUrl);
      if (current !== revision.current) return;
      setInbox(next);
      setInboxError(false);
    } catch {
      if (current === revision.current) setInboxError(true);
    }
  }, [admin]);

  useEffect(() => {
    if (!admin) return;
    // A navegação monta sinos em três lugares. Apenas o visível consulta os agentes.
    const refresh = () => {
      if (document.visibilityState === "visible" && ref.current?.getClientRects().length) void loadInbox();
    };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [admin, loadInbox]);

  async function markRead(selection: { id: string } | { throughId: string }) {
    try {
      await http.post(inboxUrl, selection);
      await loadInbox();
    } catch {
      notify("Não foi possível marcar a leitura dos avisos.", "error");
    }
  }

  const load = useCallback(async () => {
    try {
      const [boards, requests, editRequests] = await Promise.all([
        http.get<BoardInviteDTO[]>("/api/convites"),
        http.get<Awaited<ReturnType<typeof pendingCollaborations>>>("/api/colaboradores"),
        http.get<Awaited<ReturnType<typeof pendingBoardRequests>>>("/api/colaboradores/edicao"),
      ]);
      setEdits(editRequests);
      setInvites(boards);
      setCollaborations(requests);
    } catch {
      /* sem sessão */
    }
  }, []);

  useEffect(() => {
    // Busca inicial e a cada minuto (setState após o await).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const id = setInterval(load, 60000);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    window.addEventListener("collaborations-changed", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("collaborations-changed", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  async function respond(inv: BoardInviteDTO, accept: boolean) {
    try {
      const r = await http.post<{ boardId: string }>("/api/convites", { id: inv.id, accept });
      setInvites((list) => list.filter((i) => i.id !== inv.id));
      if (accept) {
        notify(`Você entrou no quadro "${inv.boardName}"`);
        setOpen(false);
        router.push(`/quadros/${r.boardId}`);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : "Erro ao responder", "error");
    }
  }

  const pending = invites.length + collaborations.length + edits.length;
  const notices = admin ? inbox : null;
  const count = pending + (notices?.unread ?? 0);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => {
          if (!open) {
            void load();
            void loadInbox();
          }
          setOpen(!open);
        }}
        className="btn btn-ghost relative h-9 w-9 p-0"
        aria-label={count ? `Notificações (${count})` : "Notificações"}
        aria-expanded={open}
        title="Notificações"
      >
        <Bell size={17} className={count ? "text-orange" : "text-ink-2"} />
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-orange px-1 text-[10px] font-semibold text-bg">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
      {open && (
        <div className={`absolute z-40 max-h-[60vh] w-80 max-w-[calc(100vw_-_6rem)] sm:max-w-[90vw] overflow-y-auto rounded-xl border border-line-2 bg-surface-3 p-2 text-sm shadow-2xl ${inRail ? "bottom-11 left-0" : "right-0 top-11"}`}>
          <h2 className="px-2 py-1.5 font-semibold">Notificações</h2>
          {pending === 0 && !notices?.items.length && !(admin && inboxError) && (
            <p className="px-2 py-3 text-sm text-ink-2">
              {admin && !notices ? "Carregando avisos…" : "Nenhuma notificação por enquanto."}
            </p>
          )}
          {pending > 0 && (
            <ul aria-label="Convites e pedidos de edição" className="space-y-1">
              {edits.map(request => <li key={request.id} className="rounded-lg border border-line bg-well p-2">
                <p>@{request.collaboration.manager.username} quer editar {request.board.name}.</p>
                <Link href="/configuracoes/colaboradores" className="btn mt-2" onClick={() => setOpen(false)}>Revisar pedido de edição</Link>
              </li>)}
              {collaborations.map(inv => <li key={inv.id} className="rounded-lg border border-line bg-well p-2.5">
                <p>@{inv.manager.username} convidou você para colaborar e compartilhar seus resultados.</p>
                <Link href="/configuracoes/colaboradores" className="btn mt-2" onClick={() => setOpen(false)}>Revisar convite</Link>
              </li>)}
              {invites.map((inv) => (
                <li key={inv.id} className="rounded-lg border border-line bg-well p-2.5">
                  <div className="flex items-center gap-2">
                    <Avatar me={inv.from} size={28} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate">
                        <span className="font-medium">{inv.from.name}</span> <span className="text-ink-3">@{inv.from.username}</span>
                      </div>
                      <div className="truncate text-xs text-ink-2">
                        te convidou para o quadro <span className="text-ink">“{inv.boardName}”</span>
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => respond(inv, true)} className="btn btn-primary h-8 flex-1 text-xs">
                      <Check size={13} /> Aceitar
                    </button>
                    <button type="button" onClick={() => respond(inv, false)} className="btn btn-ghost h-8 text-xs">
                      <X size={13} /> Recusar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {admin && inboxError && (
            <p role="status" className="px-2 py-2 text-xs text-ink-2">
              Não foi possível atualizar os avisos dos agentes.{" "}
              <button type="button" className="text-blue underline" onClick={() => void loadInbox()}>Tentar de novo</button>
            </p>
          )}
          {notices && notices.items.length > 0 && (
            <section className={pending ? "mt-2 border-t border-line pt-1" : undefined}>
              <div className="flex flex-wrap items-center justify-between gap-x-2 px-2">
                <h3 className="flex items-center gap-1.5 py-2 text-xs font-semibold text-ink-2">
                  <Orbit aria-hidden size={14} /> Agentes
                </h3>
                {notices.unread > 0 && (
                  <button
                    type="button"
                    className="py-2 text-xs font-medium text-blue hover:underline"
                    onClick={() => void markRead({ throughId: notices.items[0].id })}
                  >
                    Marcar todos como lidos
                  </button>
                )}
              </div>
              <ul className="divide-y divide-line">
                {notices.items.map(item => (
                  <li key={item.id}>
                    <Link
                      href="/agentes"
                      prefetch={false}
                      className="group flex items-center gap-2 rounded-lg px-2 py-2.5 hover:bg-fill-2 focus-visible:bg-fill-2"
                      onClick={() => {
                        if (!item.read) void markRead({ id: item.id });
                        setOpen(false);
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex items-center gap-1.5 text-xs tabular-nums text-ink-2">
                          {!item.read && <span className="size-1.5 rounded-full bg-orange"><span className="sr-only">Não lido</span></span>}
                          <time dateTime={item.at}>{noticeDate.format(new Date(item.at))}</time>
                        </div>
                        <p className={item.read ? "font-medium text-ink-2" : "font-semibold text-ink"}>{item.title}</p>
                        <p className="mt-1 text-xs leading-relaxed text-ink-2">{item.body}</p>
                        <span className="sr-only">Abrir Agentes</span>
                      </div>
                      <ChevronRight size={15} aria-hidden className="shrink-0 text-ink-3 group-hover:text-ink" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
