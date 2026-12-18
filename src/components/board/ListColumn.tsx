"use client";

import { columnClass, KIND_LABEL } from "./BoardLayout";

import { askConfirm, notify } from "@/components/ui/ConfirmProvider";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Archive, ArrowLeft, ArrowRight, ArrowRightLeft, Check, Clock, Copy, FolderInput, Magnet, MoreHorizontal, Plus, Repeat, Sparkles, Trash2, Undo2 } from "lucide-react";
import { Tip } from "@/components/ui/Tip";
import { formatDuration } from "@/lib/time";
import { useEffect, useRef, useState } from "react";
import { http, priorityUi } from "@/lib/client";
import { imagesFromClipboard, toImageDataUrl } from "@/lib/images";
import type { BoardListsDTO, CardDTO, ListDTO, ListKind } from "@/lib/types";
import { CardItem } from "./CardItem";

const WEEKDAY_LABELS = ["D", "S", "T", "Q", "Q", "S", "S"];
const WEEKDAY_NAMES = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** Chips dos dias da semana (0=dom … 6=sáb). */
function WeekdayChips({ value, onChange, size = "sm" }: { value: number[]; onChange: (days: number[]) => void; size?: "sm" | "md" }) {
  const toggle = (d: number) => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort((a, b) => a - b));
  return (
    <div className="flex flex-wrap gap-1">
      {WEEKDAY_LABELS.map((l, d) => (
        <button
          key={d}
          type="button"
          onClick={() => toggle(d)}
          title={WEEKDAY_NAMES[d]}
          aria-pressed={value.includes(d)}
          className={`flex items-center justify-center rounded-full border text-[11px] font-medium transition ${size === "md" ? "h-8 w-8" : "h-7 w-7"} ${
            value.includes(d) ? "border-blue/60 bg-blue/20 text-ink" : "border-line text-ink-3 hover:text-ink"
          }`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

/** Prefixo dos ids de ordenação das listas (distinto do id da lista, que é a área de soltar tarefas). */
export const LIST_SORT_PREFIX = "list:";



export function ListColumn({
  list,
  lists,
  index,
  count,
  now,
  todayKey,
  onChanged,
  onOpenCard,
  onTimer,
  onCardContextMenu,
  lastUndo,
  onUndo,
  avgTaskMinutes,
  organization = false,
  agents = false,
  onCreated,
}: {
  organization?: boolean;
  agents?: boolean;
  onCreated?: (id: string) => void;
  list: ListDTO;
  lists: ListDTO[];
  index: number;
  count: number;
  now: number;
  todayKey: string;
  onChanged: () => void;
  onOpenCard: (card: CardDTO) => void;
  onTimer: (card: CardDTO) => void;
  onCardContextMenu?: (e: React.MouseEvent, card: CardDTO) => void;
  lastUndo?: { id: string; label: string } | null;
  onUndo?: () => void;
  /** Média de minutos por tarefa, para as sem estimativa (vem do quadro). */
  avgTaskMinutes?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const savingNameRef = useRef(false);
  const cancelNameRef = useRef(false);
  const { setNodeRef, isOver } = useDroppable({ id: list.id, data: { type: "list" } });
  // A coluna inteira é arrastável pelo cabeçalho (como no Trello) para reordenar as listas.
  const {
    setNodeRef: setSortableRef,
    transform: sortTransform,
    transition: sortTransition,
    isDragging: sorting,
    attributes: sortAttributes,
    listeners: sortListeners,
  } = useSortable({ id: `${LIST_SORT_PREFIX}${list.id}`, data: { type: "listSort" }, disabled: editing || agents });
  const [menu, setMenu] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [pullOpen, setPullOpen] = useState(false);
  const [name, setName] = useState(list.name);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState(agents ? list.priority : 2);
  const [creating, setCreating] = useState(false);
  const [estimate, setEstimate] = useState("");
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  // Tarefa contínua: reaparece nesta lista nos dias escolhidos.
  const [recurring, setRecurring] = useState(false);
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [aiSorting, setAiSorting] = useState(false);

  /** Pede à IA para ordenar as tarefas abertas da lista por importância (dá para desfazer). */
  async function aiSort() {
    setMenu(false);
    setAiSorting(true);
    try {
      const r = await http.post<{ moved: number; reason: string }>(`/api/lists/${list.id}/acoes`, { action: "aiSort" });
      notify(r.moved === 0 ? "A IA manteve a ordem que já estava." : `Lista organizada pela IA: ${r.reason}`);
      onChanged();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Não foi possível organizar", "error");
    } finally {
      setAiSorting(false);
    }
  }

  async function onPasteNewCard(e: React.ClipboardEvent) {
    const files = imagesFromClipboard(e.clipboardData);
    if (files.length === 0) return;
    e.preventDefault();
    const urls = await Promise.all(files.map((f) => toImageDataUrl(f)));
    setPendingImages((prev) => [...prev, ...urls].slice(0, 10));
  }
  const addRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onDoc = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenu(false);
        setMoveOpen(false);
        setPullOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menu]);

  useEffect(() => {
    if (adding) addRef.current?.focus();
  }, [adding]);

  // Rascunho da nova tarefa fica guardado por lista: fechar o formulário (ou a página
  // recarregar) não apaga o que foi digitado; só o "Adicionar" limpa.
  const draftKey = `draft-card-${list.id}`;
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(draftKey);
      // Restaura o rascunho uma vez ao montar (fonte externa ao React).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setTitle(saved);
    } catch {
      /* sem sessionStorage */
    }
  }, [draftKey]);
  useEffect(() => {
    try {
      if (title) sessionStorage.setItem(draftKey, title);
      else sessionStorage.removeItem(draftKey);
    } catch {
      /* sem sessionStorage */
    }
  }, [title, draftKey]);

  const p = priorityUi(list.priority);

  async function patch(data: Record<string, unknown>) {
    await http.patch(`/api/lists/${list.id}`, data);
    onChanged();
  }

  async function saveName() {
    if (savingNameRef.current || cancelNameRef.current) return;
    const next = name.trim();
    if (!next || next === list.name) {
      setName(list.name);
      setEditing(false);
      return;
    }
    savingNameRef.current = true;
    setSavingName(true);
    try {
      await patch({ name: next });
      setName(next);
      setEditing(false);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Não foi possível renomear a lista. Tente novamente.");
    } finally {
      savingNameRef.current = false;
      setSavingName(false);
    }
  }

  async function cyclePriority() {
    await patch({ priority: (list.priority % 3) + 1 });
  }

  // Transferir a lista para outro quadro: os quadros são buscados ao abrir o submenu.
  const [boardsOpen, setBoardsOpen] = useState(false);
  const [boards, setBoards] = useState<BoardListsDTO[] | null>(null);
  async function openBoards() {
    setBoardsOpen((o) => !o);
    if (!boards) setBoards(await http.get<BoardListsDTO[]>("/api/boards?listas=1").catch(() => []));
  }
  async function moveToBoard(b: BoardListsDTO) {
    setMenu(false);
    await http.patch(`/api/lists/${list.id}`, { boardId: b.id });
    notify(`Lista "${list.name}" movida para o quadro ${b.name}`);
    onChanged();
  }

  async function action(body: Record<string, unknown>) {
    setMenu(false);
    setMoveOpen(false);
    setPullOpen(false);
    await http.post(`/api/lists/${list.id}/acoes`, body);
    onChanged();
  }

  async function archiveAll() {
    const n = list.cards.length;
    if (n === 0) return;
    if (!(await askConfirm({ title: "Arquivar tarefas", message: `Arquivar as ${n} tarefas de "${list.name}"? Elas ficam na aba Arquivadas.`, confirmLabel: "Arquivar" }))) return;
    await action({ action: "archiveCards" });
  }

  async function remove() {
    if (!(await askConfirm({ title: "Excluir lista", message: `Excluir a lista "${list.name}" e suas ${list.cards.length} tarefas?`, confirmLabel: "Excluir", danger: true }))) return;
    await http.del(`/api/lists/${list.id}`);
    onChanged();
  }

  async function addCard(e: React.FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t || creating) return;
    if (agents) {
      setCreating(true);
      let createdId: string | null = null;
      try {
        const created = await http.post<{ id: string }>("/api/cards", { listId: list.id, title: t, priority: list.priority });
        createdId = created.id;
        for (const image of pendingImages) await http.post(`/api/cards/${created.id}/imagens`, { image });
      } catch (e) {
        notify(createdId ? "Tarefa criada. Confira as imagens, pois houve falha no envio." : e instanceof Error ? e.message : "Não foi possível criar a tarefa.", "error");
      } finally {
        setCreating(false);
      }
      if (!createdId) return;
      setAdding(false);
      onCreated?.(createdId);
    } else if (recurring) {
      if (weekdays.length === 0) {
        notify("Escolha pelo menos um dia da semana", "error");
        return;
      }
      const r = await http.post<{ card: { id: string } | null }>("/api/recorrentes", {
        listId: list.id,
        title: t,
        priority,
        estimatedMinutes: estimate ? Number(estimate) : null,
        weekdays,
      });
      if (r.card) for (const image of pendingImages) await http.post(`/api/cards/${r.card.id}/imagens`, { image });
      notify(r.card ? "Tarefa contínua criada; o card de hoje já está na lista." : "Tarefa contínua criada; o card aparece no próximo dia escolhido.");
      setRecurring(false);
    } else {
      const created = await http.post<{ id: string }>("/api/cards", {
        listId: list.id,
        title: t,
        priority,
        estimatedMinutes: estimate ? Number(estimate) : null,
      });
      for (const image of pendingImages) {
        await http.post(`/api/cards/${created.id}/imagens`, { image });
      }
    }
    setPendingImages([]);
    setTitle("");
    setEstimate("");
    onChanged();
    addRef.current?.focus();
  }

  const openCount = organization ? list.cards.length : list.cards.filter((c) => !c.completedAt).length;

  // Tempo para fechar a lista: estimativa menos o já gasto em cada tarefa aberta; sem estimativa, a média.
  const avg = avgTaskMinutes ?? 30;
  let remainingMin = 0;
  let noEstimate = 0;
  for (const c of list.cards) {
    if (c.completedAt) continue;
    const est = c.estimatedMinutes ?? avg;
    if (!c.estimatedMinutes) noEstimate += 1;
    const spentMin = (c.spentMs + (c.runningSince ? Math.max(0, now - new Date(c.runningSince).getTime()) : 0)) / 60000;
    remainingMin += Math.max(est - spentMin, 5);
  }
  const etaText =
    openCount === 0
      ? ""
      : `~${formatDuration(Math.round(remainingMin) * 60000)} para fechar esta lista (${openCount} ${openCount === 1 ? "tarefa aberta" : "tarefas abertas"}` +
        (noEstimate > 0 ? `; ${noEstimate} sem estimativa, contada${noEstimate === 1 ? "" : "s"} com sua média de ${avg} min)` : ")") +
        ". Estimativa de cada tarefa menos o tempo já gasto.";

  return (
    <section
      data-no-pan
      ref={setSortableRef}
      style={{ transform: CSS.Translate.toString(sortTransform), transition: sortTransition }}
      className={`${columnClass} ${agents ? "md:min-w-[270px] md:max-w-none md:flex-1" : ""} ${
        isOver ? "border-line-2 bg-list-hover" : ""
      } ${sorting ? "z-20 opacity-90 shadow-2xl ring-1 ring-line-3" : ""}`}
    >
      {agents ? (
        <header className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <span className={`h-2 w-2 rounded-full ${list.kind === "done" ? "bg-green" : p.dot}`} aria-hidden="true" />{list.name}
          </h2>
          <span className="pill tabular-nums">{list.cards.length}</span>
        </header>
      ) : <header
        className={`flex items-center gap-2 px-3 pb-2 pt-3 ${sorting ? "cursor-grabbing" : "cursor-grab"}`}
        {...(editing ? {} : sortAttributes)}
        {...(editing ? {} : sortListeners)}
      >
        {editing ? (
          <input
            autoFocus
            aria-label="Nome da lista"
            readOnly={savingName}
            aria-busy={savingName}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.nativeEvent.isComposing || savingName) return;
              if (e.key === "Enter") {
                e.preventDefault();
                void saveName();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                cancelNameRef.current = true;
                setName(list.name);
                setEditing(false);
              }
            }}
            className="input h-9 min-w-0 flex-1 px-2 py-1 text-base font-medium sm:text-sm"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              cancelNameRef.current = false;
              setName(list.name);
              setEditing(true);
            }}
            className="min-w-0 flex-1 break-words text-left text-sm font-semibold [overflow-wrap:anywhere]"
            title="Renomear lista"
          >
            {list.name}
            <span className="ml-2 text-xs font-normal text-ink-3 tabular-nums">
              {list.kind === "done" ? list.cards.length : openCount}
            </span>
          </button>
        )}

        {list.kind !== "done" && (
          <button
            type="button"
            onClick={cyclePriority}
            className={`${p.pill} cursor-pointer`}
            title="Prioridade da lista (clique para alternar)"
          >
            {p.label}
          </button>
        )}
        {!organization && list.kind !== "normal" && <span className="pill">{KIND_LABEL[list.kind]}</span>}
        {!organization && list.kind !== "done" && openCount > 0 && (
          <Tip text={etaText} className="shrink-0">
            <span className="flex h-5 w-5 cursor-help items-center justify-center rounded-full text-ink-3/50 transition hover:text-ink-2" aria-label={etaText}>
              <Clock size={11} />
            </span>
          </Tip>
        )}

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            className="btn btn-ghost h-7 w-7 p-0"
            aria-label="Opções da lista"
          >
            <MoreHorizontal size={16} />
          </button>
          {menu && (
            <div className="absolute right-0 top-8 z-20 w-60 rounded-xl border border-line-2 bg-surface-3 p-1 text-sm shadow-2xl">
              <MenuItem
                icon={<Plus size={14} />}
                label={organization ? "Adicionar cartão" : "Adicionar tarefa"}
                onClick={() => {
                  setMenu(false);
                  setAdding(true);
                }}
              />
              <MenuItem icon={<Copy size={14} />} label="Copiar lista" onClick={() => action({ action: "copy" })} />
              <MenuItem
                icon={<FolderInput size={14} />}
                label={moveOpen ? "Mover todas as tarefas para…" : "Mover todas as tarefas desta lista"}
                disabled={list.cards.length === 0 || lists.length < 2}
                onClick={() => setMoveOpen((o) => !o)}
              />
              {moveOpen && (
                <div className="mb-1 ml-6 space-y-0.5 border-l border-line pl-2">
                  {lists
                    .filter((l) => l.id !== list.id)
                    .map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => action({ action: "moveCards", toListId: l.id })}
                        className="block w-full truncate rounded-md px-2 py-1 text-left text-xs text-ink-2 hover:bg-fill-2 hover:text-ink"
                      >
                        {l.name}
                      </button>
                    ))}
                </div>
              )}
              <MenuItem
                icon={<ArrowRightLeft size={14} />}
                label={boardsOpen ? "Mover lista para o quadro…" : "Mover lista para outro quadro"}
                onClick={openBoards}
              />
              {boardsOpen && (
                <div className="mb-1 ml-6 space-y-0.5 border-l border-line pl-2">
                  {boards === null ? (
                    <div className="px-2 py-1 text-xs text-ink-3">Carregando…</div>
                  ) : boards.filter((b) => b.id !== list.boardId).length === 0 ? (
                    <div className="px-2 py-1 text-xs text-ink-3">Você só tem este quadro.</div>
                  ) : (
                    boards
                      .filter((b) => b.id !== list.boardId)
                      .map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => moveToBoard(b)}
                          className="block w-full truncate rounded-md px-2 py-1 text-left text-xs text-ink-2 hover:bg-fill-2 hover:text-ink"
                        >
                          {b.name}
                        </button>
                      ))
                  )}
                </div>
              )}
              <MenuItem
                icon={<Magnet size={14} />}
                label={pullOpen ? "Puxar tarefas de prioridade…" : "Puxar todas as tarefas de uma prioridade"}
                disabled={list.kind === "done"}
                onClick={() => setPullOpen((o) => !o)}
              />
              {pullOpen && (
                <div className="mb-1 ml-6 space-y-0.5 border-l border-line pl-2">
                  {[1, 2, 3].map((p) => {
                    const pu = priorityUi(p);
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => action({ action: "pullPriority", priority: p })}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-ink-2 hover:bg-fill-2 hover:text-ink"
                      >
                        <span className={`h-2 w-2 rounded-full ${pu.dot}`} /> {pu.label}
                      </button>
                    );
                  })}
                </div>
              )}
              <MenuItem
                icon={<Archive size={14} />}
                label="Arquivar todas as tarefas desta lista"
                disabled={list.cards.length === 0}
                onClick={archiveAll}
              />
              <MenuItem
                icon={<Sparkles size={14} />}
                label={aiSorting ? "Organizando…" : "Organizar por importância (IA)"}
                disabled={organization || aiSorting || openCount < 2}
                onClick={aiSort}
                accent="blue"
              />
              <div className="my-1 border-t border-line" />
              <MenuItem
                icon={<Undo2 size={14} />}
                label={lastUndo ? `Desfazer: ${lastUndo.label}` : "Desfazer última ação"}
                disabled={!lastUndo || !onUndo}
                onClick={() => {
                  setMenu(false);
                  onUndo?.();
                }}
                accent="orange"
              />
              <div className="my-1 border-t border-line" />
              <MenuItem
                icon={<ArrowLeft size={14} />}
                label="Mover para a esquerda"
                disabled={index === 0}
                onClick={() => patch({ toIndex: index - 1 })}
              />
              <MenuItem
                icon={<ArrowRight size={14} />}
                label="Mover para a direita"
                disabled={index >= count - 1}
                onClick={() => patch({ toIndex: index + 1 })}
              />
              <div className="my-1 border-t border-line" />
              <div className="px-2 py-1 text-[11px] uppercase tracking-wide text-ink-3">Tipo da lista</div>
              {(organization ? ["normal"] as ListKind[] : Object.keys(KIND_LABEL) as ListKind[]).map((k) => (
                <MenuItem
                  key={k}
                  icon={list.kind === k ? <Check size={14} /> : <span className="w-3.5" />}
                  label={KIND_LABEL[k]}
                  onClick={() => patch({ kind: k })}
                />
              ))}
              <div className="my-1 border-t border-line" />
              <MenuItem icon={<Trash2 size={14} />} label="Excluir lista" danger onClick={remove} />
            </div>
          )}
        </div>
      </header>}

      <div ref={setNodeRef} className="min-h-[40px] flex-1 space-y-2 overflow-y-auto px-3 pb-2">
        <SortableContext items={list.cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
          {list.cards.map((card) => (
            <CardItem
              key={card.id}
              card={card}
              listId={list.id}
              listPriority={list.priority}
              listKind={list.kind}
              now={now}
              todayKey={todayKey}
              onOpen={() => onOpenCard(card)}
              agents={agents}
              organization={organization}
              onTimer={organization ? undefined : () => onTimer(card)}
              onContextMenu={onCardContextMenu}
            />
          ))}
        </SortableContext>
        {list.cards.length === 0 && (
          <div className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-ink-3">
            {agents ? list.kind === "done" ? "Os rascunhos prontos para revisão aparecem aqui." : "Adicione uma tarefa para preparar uma oferta." : organization ? "Sem cartões" : list.kind === "done" ? "Arraste tarefas concluídas para cá" : "Sem tarefas"}
          </div>
        )}
      </div>

      {!(agents && list.kind === "done") && <footer className="px-3 pb-3 pt-1">
        {adding ? (
          <form onSubmit={addCard} onPaste={onPasteNewCard} className="space-y-2 rounded-xl border border-line-2 bg-card p-2">
            <input
              ref={addRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                // Esc só fecha o formulário vazio; com texto digitado, nada se perde.
                if (e.key === "Escape") {
                  e.stopPropagation();
                  if (!creating && !title.trim() && pendingImages.length === 0) setAdding(false);
                }

              }}
              disabled={creating}
              aria-label={agents ? "Título da tarefa" : undefined}
              placeholder={agents ? "Ex. Jaqueta para a Alemanha" : organization ? "Título do cartão" : "Título da tarefa (cole uma imagem com Ctrl+V)"}
              className="input"
            />
            {pendingImages.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {pendingImages.map((img, i) => (
                  <div key={i} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={img} alt="" className="h-14 w-14 rounded-md object-cover" />
                    <button
                      type="button"
                      onClick={() => setPendingImages((p) => p.filter((_, idx) => idx !== i))}
                      className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full border border-line-2 bg-surface-3 text-[10px] text-ink-2"
                      aria-label="Remover imagem"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            {!agents && <div className="flex items-center gap-1.5">
              {[1, 2, 3].map((n) => {
                const pu = priorityUi(n);
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setPriority(n)}
                    className={`${priority === n ? pu.pill : "pill"} cursor-pointer`}
                  >
                    {pu.label}
                  </button>
                );
              })}
              {!organization && <input
                value={estimate}
                onChange={(e) => setEstimate(e.target.value.replace(/\D/g, ""))}
                placeholder="min"
                inputMode="numeric"
                className="input ml-auto h-7 w-16 px-2 py-0 text-xs"
                title="Estimativa em minutos"
              />}
            </div>}
            {/* Tarefa contínua: opção discreta; os dias só aparecem depois de ligar. */}
            {!organization && (recurring ? (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setRecurring(false)} className="flex items-center gap-1 text-[11px] text-ink-2 transition hover:text-ink" title="Não repetir">
                  <Repeat size={11} /> Repete nos dias
                </button>
                <WeekdayChips value={weekdays} onChange={setWeekdays} />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setRecurring(true)}
                className="flex items-center gap-1 text-[11px] text-ink-3 transition hover:text-ink-2"
                title="Tarefa contínua: reaparece nesta lista nos dias escolhidos"
              >
                <Repeat size={10} /> repetir…
              </button>
            ))}
            <div className="flex gap-2">
              <button type="submit" disabled={creating} className="btn btn-primary h-8 flex-1">
                {creating ? "Criando…" : agents ? "Criar e configurar" : "Adicionar"}
              </button>
              <button type="button" disabled={creating} onClick={() => setAdding(false)} className="btn btn-ghost h-8">
                Cancelar
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="btn btn-ghost h-9 w-full justify-start px-2 text-ink-3 hover:bg-fill"
          >
            <Plus size={15} /> {organization && !agents ? "Adicionar cartão" : "Adicionar tarefa"}
          </button>
        )}
      </footer>}
    </section>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  disabled,
  danger,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Cor de destaque (texto e ícone), para ações especiais como desfazer e IA. */
  accent?: "orange" | "blue";
}) {
  const tone = danger ? "text-red" : accent === "orange" ? "text-orange" : accent === "blue" ? "text-blue" : "";
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-fill-2 disabled:opacity-40 ${tone}`}
    >
      <span className={tone || "text-ink-3"}>{icon}</span>
      {label}
    </button>
  );
}
