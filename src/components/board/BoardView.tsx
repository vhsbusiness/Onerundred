"use client";

import { FavoriteBoardButton } from "@/components/boards/FavoriteBoards";
import { BoardIcon } from "@/components/boards/BoardIcon";

import { BoardFrame, BoardScroller } from "./BoardLayout";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  closestCorners,
  useSensor,
  type CollisionDetection,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { ArrowLeft, Orbit, LogOut, MoreHorizontal, Pencil, Plus, Sparkles, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { http, notifyWorkChanged, useNow } from "@/lib/client";
import { todayKey } from "@/lib/time";
import type { BoardDTO, CardDTO } from "@/lib/types";
import { MindMap } from "./MindMap";
import { CardBody } from "./CardItem";
import { CardModal } from "./CardModal";
import { AgentCardModal } from "./AgentCardModal";
import { AdsModal } from "@/components/agents/AdsModal";
import { adsCard } from "@/lib/ads-types";
import { ImportModal } from "./ImportModal";
import { CardContextMenu, type ContextMenuState } from "./CardContextMenu";
import { ShareModal } from "./ShareModal";
import { Avatar } from "@/components/profile/ProfilePage";
import { askConfirm, notify } from "@/components/ui/ConfirmProvider";
import { LIST_SORT_PREFIX, ListColumn } from "./ListColumn";

export function BoardView({ viewerId, boardId, initialBoard, initialCardId = null, initialColors = false, embedded = false }: {
  viewerId: string; boardId: string; initialBoard?: BoardDTO; initialCardId?: string | null; initialColors?: boolean; embedded?: boolean;
}) {
  const router = useRouter();
  const [board, setBoard] = useState<BoardDTO | null>(initialBoard ?? null);
  const isAgents = board?.type === "agents";
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  // O servidor e o navegador abrem a mesma tarefa já na primeira renderização.
  const [openCardId, setOpenCardId] = useState<string | null>(initialCardId);
  const [newAds, setNewAds] = useState(false);
  const [focusColors, setFocusColors] = useState(initialColors);
  const [addingList, setAddingList] = useState(false);
  const [importing, setImporting] = useState(false);
  const [sharing, setSharing] = useState(false);

  async function leaveBoard() {
    if (!board) return;
    if (!(await askConfirm({ title: "Sair do quadro", message: `Sair do quadro "${board.name}"? Você deixa de ver as tarefas dele.`, confirmLabel: "Sair", danger: true }))) return;
    await http.del(`/api/boards/${boardId}/compartilhar`, { leave: true });
    router.push("/quadros?lista=1");
  }
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const closeCtxMenu = useCallback(() => setCtxMenu(null), []);

  const [boardMenu, setBoardMenu] = useState(false);
  const boardMenuRef = useRef<HTMLDivElement>(null);

  const [listName, setListName] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [boardName, setBoardName] = useState(initialBoard?.name ?? "");

  const today = todayKey();

  useEffect(() => {
    if (!boardMenu) return;
    const onDoc = (e: MouseEvent) => {
      if (boardMenuRef.current && !boardMenuRef.current.contains(e.target as Node)) setBoardMenu(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [boardMenu]);

  useEffect(() => {
    if (embedded) return;
    const remember = () => {
      if (document.visibilityState === "visible")
        void http.post(`/api/boards/${boardId}/abrir`, { viewerId }).catch(() => {});
    };
    remember();
    document.addEventListener("visibilitychange", remember);
    return () => document.removeEventListener("visibilitychange", remember);
  }, [boardId, viewerId, embedded]);

  const loadSequence = useRef(0);
  const load = useCallback(async () => {
    const request = ++loadSequence.current;
    try {
      const b = await http.get<BoardDTO>(`/api/boards/${boardId}`);
      if (request !== loadSequence.current) return;
      setBoard(b);
      setBoardName(b.name);
      setError(null);
    } catch (e) {
      if (request === loadSequence.current) setError(e instanceof Error ? e.message : "Erro ao carregar");
    }
  }, [boardId]);

  useEffect(() => {
    // Sem dados iniciais do servidor, busca ao montar (o setState ocorre após o await).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!initialBoard) load();
  }, [load, initialBoard]);

  const movingAgent = isAgents && Boolean(activeId);
  useEffect(() => {
    if (movingAgent) return;
    const id = setInterval(() => {
      if (!isAgents || document.visibilityState === "visible") void load();
    }, isAgents ? 8000 : 60000);
    return () => clearInterval(id);
  }, [load, isAgents, movingAgent]);

  async function undo() {
    if (!board?.lastUndo) return;
    if (!(await askConfirm({ title: "Desfazer", message: `Desfazer: ${board.lastUndo.label}?`, confirmLabel: "Desfazer", accent: true }))) return;
    await http.post("/api/undo");
    load();
  }

  async function copyCard(cardId: string) {
    setCtxMenu(null);
    await http.post(`/api/cards/${cardId}/acoes`, { action: "copy" });
    load();
  }

  async function archiveCard(cardId: string) {
    setCtxMenu(null);
    await http.post(`/api/cards/${cardId}/acoes`, { action: "archive" });
    if (openCardId === cardId) setOpenCardId(null);
    load();
  }

  const anyRunning = useMemo(
    () => board?.lists.some((l) => l.cards.some((c) => c.runningSince)) ?? false,
    [board],
  );
  const now = useNow(anyRunning);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // No toque, segurar 220 ms inicia o arrasto; antes disso o dedo rola a tela normalmente.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const findListId = useCallback(
    (id: UniqueIdentifier): string | null => {
      if (!board) return null;
      const raw = String(id);
      if (raw.startsWith(LIST_SORT_PREFIX)) return raw.slice(LIST_SORT_PREFIX.length);
      if (board.lists.some((l) => l.id === id)) return raw;
      const list = board.lists.find((l) => l.cards.some((c) => c.id === id));
      return list ? list.id : null;
    },
    [board],
  );

  const activeCard = useMemo(() => {
    if (!board || !activeId) return null;
    for (const l of board.lists) {
      const c = l.cards.find((x) => x.id === activeId);
      if (c) return c;
    }
    return null;
  }, [board, activeId]);

  const openCard = useMemo(() => {
    if (!board || !openCardId) return null;
    for (const l of board.lists) {
      const c = l.cards.find((x) => x.id === openCardId);
      if (c) return c;
    }
    return null;
  }, [board, openCardId]);

  const isListDrag = (id: UniqueIdentifier) => String(id).startsWith(LIST_SORT_PREFIX);

  // Arrastando uma lista, só as outras colunas contam como alvo (não as tarefas dentro delas).
  const collision: CollisionDetection = useCallback((args) => {
    if (isListDrag(args.active.id)) {
      return closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter((c) => isListDrag(c.id)),
      });
    }
    if (board?.type === "agents") {
      const done = board.lists.find(l => l.kind === "done");
      const hits = closestCorners({ ...args, droppableContainers: args.droppableContainers.filter(c => !isListDrag(c.id)) });
      const target = hits[0]?.id;
      if (target === done?.id || done?.cards.some(c => c.id === target)) return [];
      return hits;
    }
    return closestCorners(args);
  }, [board]);

  function onDragStart(e: DragStartEvent) {
    setActiveId(e.active.id);
  }

  function onDragOver(e: DragOverEvent) {
    const { active, over } = e;
    if (!over || !board) return;
    // Arrastar lista: a ordenação horizontal cuida do visual; só gravamos no fim.
    if (isListDrag(active.id)) return;
    const from = findListId(active.id);
    const to = findListId(over.id);
    if (!from || !to || from === to) return;

    setBoard((prev) => {
      if (!prev) return prev;
      const fromList = prev.lists.find((l) => l.id === from)!;
      const toList = prev.lists.find((l) => l.id === to)!;
      const card = fromList.cards.find((c) => c.id === active.id);
      if (!card) return prev;

      const overIndex = toList.cards.findIndex((c) => c.id === over.id);
      let newIndex: number;
      if (overIndex === -1) {
        newIndex = toList.cards.length;
      } else {
        const isBelow =
          active.rect.current.translated &&
          active.rect.current.translated.top > over.rect.top + over.rect.height / 2;
        newIndex = overIndex + (isBelow ? 1 : 0);
      }

      return {
        ...prev,
        lists: prev.lists.map((l) => {
          if (l.id === from) return { ...l, cards: l.cards.filter((c) => c.id !== active.id) };
          if (l.id === to) {
            const cards = [...l.cards];
            cards.splice(newIndex, 0, { ...card, listId: to });
            return { ...l, cards };
          }
          return l;
        }),
      };
    });
  }

  async function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    setActiveId(null);
    if (!over || !board) {
      if (isAgents) void load();
      return;
    }

    if (isListDrag(active.id)) {
      const fromId = String(active.id).slice(LIST_SORT_PREFIX.length);
      const toId = findListId(over.id);
      if (!toId || toId === fromId) return;
      const oldIndex = board.lists.findIndex((l) => l.id === fromId);
      const newIndex = board.lists.findIndex((l) => l.id === toId);
      if (oldIndex === -1 || newIndex === -1) return;
      setBoard({ ...board, lists: arrayMove(board.lists, oldIndex, newIndex) });
      try {
        await http.patch(`/api/lists/${fromId}`, { toIndex: newIndex });
      } finally {
        load();
      }
      return;
    }

    const from = findListId(active.id);
    const to = findListId(over.id);
    if (!from || !to) return;

    let finalLists = board.lists;
    if (from === to) {
      const list = board.lists.find((l) => l.id === from)!;
      const oldIndex = list.cards.findIndex((c) => c.id === active.id);
      const newIndex = list.cards.findIndex((c) => c.id === over.id);
      if (oldIndex !== -1 && newIndex !== -1 && oldIndex !== newIndex) {
        finalLists = board.lists.map((l) =>
          l.id === from ? { ...l, cards: arrayMove(l.cards, oldIndex, newIndex) } : l,
        );
        setBoard({ ...board, lists: finalLists });
      }
    }

    const targetList = finalLists.find((l) => l.id === to)!;
    const toIndex = targetList.cards.findIndex((c) => c.id === active.id);
    if (toIndex === -1) return;

    try {
      await http.post("/api/cards/move", { cardId: active.id, toListId: to, toIndex });
    } catch (e) {
      notify(e instanceof Error ? e.message : "Não foi possível mover a tarefa.", "error");
    } finally {
      load();
    }
  }

  async function timer(card: CardDTO) {
    await http.post(`/api/cards/${card.id}/timer`, { action: card.runningSince ? "stop" : "start" });
    load();
    notifyWorkChanged();
  }

  async function addList(e: React.FormEvent) {
    e.preventDefault();
    const n = listName.trim();
    if (!n) return;
    await http.post("/api/lists", { boardId, name: n });
    setListName("");
    setAddingList(false);
    load();
  }

  async function changeBoardType(type: "tasks" | "organization") {
    if (!board || type === board.type) return;
    const message = type === "organization"
      ? "Os cartões ficarão fora das notas, tarefas do dia e análises de produtividade. Cronômetros de tarefas em andamento serão encerrados. As listas e informações serão mantidas."
      : "Os cartões voltarão a participar das tarefas e notas de produtividade, conforme suas listas e datas.";
    if (!(await askConfirm({ title: "Mudar tipo do quadro", message, confirmLabel: "Mudar tipo" }))) return;
    try {
      const updated = await http.patch<BoardDTO>(`/api/boards/${boardId}`, { type });
      setBoard(updated);
      setBoardMenu(false);
      notifyWorkChanged();
    } catch (error) { notify(error instanceof Error ? error.message : "Não foi possível mudar o tipo"); }
  }

  async function saveBoardName() {
    setEditingName(false);
    const n = boardName.trim();
    if (!board || !n || n === board.name) {
      setBoardName(board?.name ?? "");
      return;
    }
    await http.patch(`/api/boards/${boardId}`, { name: n });
    load();
  }

  async function removeBoard() {
    if (!board) return;
    if (!(await askConfirm({ title: "Excluir quadro", message: `Excluir o quadro "${board.name}" com todas as listas e tarefas?`, confirmLabel: "Excluir", danger: true }))) return;
    await http.del(`/api/boards/${boardId}`);
    router.push("/quadros?lista=1");
  }

  if (error && !board) {
    if (embedded) return <div role="alert" className="text-sm text-red">
      {error} <button className="btn" onClick={() => void load()}>Tentar novamente</button>
    </div>;
    return (
      <div className="card p-6 text-sm text-red">
        {error} ·{" "}
        <Link href="/quadros?lista=1" className="underline">
          voltar aos quadros
        </Link>
      </div>
    );
  }
  if (!board) {
    if (embedded) return <p role="status" className="text-sm text-ink-2">Carregando tarefas…</p>;
    return (
      <div className="flex animate-pulse gap-4">
        <div className="card h-72 w-[300px]" />
        <div className="card h-72 w-[300px]" />
        <div className="card h-72 w-[300px]" />
      </div>
    );
  }

  function closeCard() {
    setFocusColors(false);
    setOpenCardId(null);
    if (!embedded && window.location.search.includes("card=")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }

  const isMap = board.type === "mindmap";
  const openCount = board.lists.reduce((a, l) => a + (board.type === "organization" ? l.cards.length : l.cards.filter((c) => !c.completedAt).length), 0);
  const doneCount = board.lists.reduce((a, l) => a + l.cards.filter((c) => c.completedAt).length, 0);

  const Frame = embedded ? Fragment : BoardFrame;
  return (
    <Frame>
      {isAgents && <div className="mb-3 flex justify-end">
        <button type="button" className="btn gap-2" onClick={() => setNewAds(true)}><Plus size={15}/> Nova ordem de Google Ads</button>
      </div>}
      {newAds && isAgents && <AdsModal onChanged={load} onClose={()=>setNewAds(false)} />}
      {error && <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-sm text-red">
        <span>Não foi possível atualizar o quadro. {error}</span>
        <button className="btn btn-ghost" onClick={() => void load()}>Tentar novamente</button>
      </div>}
      {!embedded && <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link href="/quadros?lista=1" className="btn btn-ghost h-8 px-2" aria-label="Todos os quadros" title="Todos os quadros">
          <ArrowLeft size={16} />
        </Link>
        {isAgents ? <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{board.name}</h1> : editingName ? (
          <input
            autoFocus
            value={boardName}
            onChange={(e) => setBoardName(e.target.value)}
            onBlur={saveBoardName}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveBoardName();
              if (e.key === "Escape") {
                setBoardName(board.name);
                setEditingName(false);
              }
            }}
            className="input h-9 w-72 text-lg font-semibold"
          />
        ) : (
          <button
            type="button"
            onClick={() => setEditingName(true)}
            className="truncate text-xl font-semibold tracking-tight sm:text-2xl"
            title="Renomear quadro"
          >
            {board.name}
          </button>
        )}
        <FavoriteBoardButton boardId={board.id} />
        {!isAgents && <span className="pill"><BoardIcon type={board.type} symbol={board.symbol} size={14} />{isMap ? "Mapa mental" : board.type === "organization" ? "Organização" : "Lista de tarefas"}</span>}
        {!isMap && <span className="pill">{openCount} {board.type === "organization" ? "cartões" : openCount === 1 ? "aberta" : "abertas"}</span>}
        {(isAgents || board.type === "tasks") && <span className="pill pill-green">{doneCount} {doneCount === 1 ? "feita" : "feitas"}</span>}
        {!isAgents && (board.members.length > 0 || !board.isOwner) && (
          <button type="button" onClick={() => setSharing(true)} className="flex items-center -space-x-1.5 rounded-full border border-line bg-fill py-0.5 pl-0.5 pr-2" title="Participantes">
            {[board.owner, ...board.members].slice(0, 4).map((u) => (
              <span key={u.id} className="rounded-full ring-2 ring-surface">
                <Avatar me={u} size={22} />
              </span>
            ))}
            <span className="pl-3 text-xs text-ink-2">{board.members.length + 1}</span>
          </button>
        )}

        {isAgents ? (
          <Link className="btn ml-auto min-h-10" href="/agentes"><Orbit size={16} className="text-blue" /> Central de agentes</Link>
        ) : <div className="ml-auto flex items-center gap-2">
          {!isMap && <button type="button" onClick={() => setAddingList(true)} className="btn">
            <Plus size={14} /> <span className="hidden sm:inline">Nova lista</span>
          </button>}
          <div className="relative" ref={boardMenuRef}>
            <button
              type="button"
              onClick={() => setBoardMenu((m) => !m)}
              className="btn btn-ghost h-9 w-9 p-0"
              aria-label="Opções do quadro"
              title="Opções do quadro"
            >
              <MoreHorizontal size={16} />
            </button>
            {boardMenu && (
              <div className="absolute right-0 top-10 z-30 w-60 rounded-xl border border-line-2 bg-surface-3 p-1 text-sm shadow-2xl">
                {board.isOwner && !isMap && <div className="border-b border-line p-2">
                  <label className="mb-1 block text-xs text-ink-3" htmlFor="board-type">Tipo do quadro</label>
                  <select id="board-type" value={board.type} onChange={(e) => void changeBoardType(e.target.value as "tasks" | "organization")} className="input">
                    <option value="tasks">Lista de tarefas</option><option value="organization">Organização</option>
                  </select>
                </div>}
                <button
                  type="button"
                  onClick={() => {
                    setBoardMenu(false);
                    setSharing(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-fill-2"
                >
                  <Users size={14} className="text-green" /> {board.isOwner ? "Compartilhar quadro" : "Participantes"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBoardMenu(false);
                    setImporting(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-fill-2"
                >
                  <Sparkles size={14} className="text-blue" /> {isMap ? "Importar prints do Miro" : "Trazer dados do Trello"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBoardMenu(false);
                    setEditingName(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-fill-2"
                >
                  <Pencil size={14} className="text-ink-3" /> Renomear quadro
                </button>
                <div className="my-1 border-t border-line" />
                {board.isOwner ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBoardMenu(false);
                      removeBoard();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-red hover:bg-fill-2"
                  >
                    <Trash2 size={14} /> Excluir quadro
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setBoardMenu(false);
                      leaveBoard();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-red hover:bg-fill-2"
                  >
                    <LogOut size={14} /> Sair do quadro
                  </button>
                )}
              </div>
            )}
          </div>
        </div>}
      </div>}

      {isMap ? <MindMap key={board.id} canUseAgents={board.canUseAgents} viewerId={viewerId} boardId={board.id} ownerView={board.mindFoldedIds} isOwner={board.isOwner} nodes={board.mindNodes} undoId={board.mindUndoId} redoId={board.mindRedoId} onChanged={load} onImport={() => setImporting(true)} /> : <DndContext
        id={`board-${boardId}`}
        sensors={sensors}
        collisionDetection={collision}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setActiveId(null);
          load();
        }}
      >
        <BoardScroller>
          <SortableContext items={board.lists.map((l) => `${LIST_SORT_PREFIX}${l.id}`)} strategy={horizontalListSortingStrategy}>
          {board.lists.map((list, i) => (
            <ListColumn
              key={list.id}
              agents={isAgents}
              organization={board.type === "organization" || isAgents}
              list={list}
              lists={board.lists}
              index={i}
              count={board.lists.length}
              now={now}
              todayKey={today}
              onChanged={load}
              onOpenCard={(c) => setOpenCardId(c.id)}
              onCreated={isAgents ? setOpenCardId : undefined}
              onTimer={timer}
              onCardContextMenu={isAgents ? undefined : (e, c) => setCtxMenu({ cardId: c.id, x: e.clientX, y: e.clientY })}
              lastUndo={board.lastUndo}
              onUndo={undo}
              avgTaskMinutes={board.avgTaskMinutes}
            />
          ))}
          </SortableContext>

          {isAgents ? null : addingList ? (
            <form onSubmit={addList} data-no-pan className="card w-[86vw] max-w-[300px] shrink-0 snap-start space-y-2 p-3 md:w-[300px]">
              <input
                autoFocus
                value={listName}
                onChange={(e) => setListName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setAddingList(false);
                }}
                placeholder="Nome da lista"
                className="input"
              />
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary h-8 flex-1">
                  Criar lista
                </button>
                <button type="button" onClick={() => setAddingList(false)} className="btn btn-ghost h-8">
                  Cancelar
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              data-no-pan
              onClick={() => setAddingList(true)}
              className="flex h-12 w-[86vw] max-w-[300px] shrink-0 snap-start items-center justify-center gap-2 rounded-card border border-dashed border-line text-sm text-ink-3 transition hover:border-line-2 hover:text-ink md:w-[300px]"
            >
              <Plus size={15} /> Nova lista
            </button>
          )}
        </BoardScroller>

        <DragOverlay dropAnimation={null}>
          {activeCard ? (
            <div className="w-[276px]">
              <CardBody
                agents={isAgents}
                organization={board.type === "organization" || isAgents}
                card={activeCard}
                listPriority={board.lists.find((l) => l.id === activeCard.listId)?.priority}
                listKind={board.lists.find((l) => l.id === activeCard.listId)?.kind}
                now={now}
                todayKey={today}
                dragging
              />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>}

      {importing && <ImportModal boardId={boardId} miro={isMap} open onClose={() => setImporting(false)} onImported={load} />}
      {!isAgents && <ShareModal board={board} open={sharing} onClose={() => setSharing(false)} onChanged={load} />}

      <CardContextMenu
        state={ctxMenu}
        onClose={closeCtxMenu}
        onOpen={(id) => {
          setCtxMenu(null);
          setOpenCardId(id);
        }}
        onCopy={copyCard}
        onArchive={archiveCard}
      />

      {openCard && (isAgents && adsCard(openCard.id) ? (
        <AdsModal key={openCard.id} initialId={openCard.id} onClose={closeCard} onChanged={load} />
      ) : isAgents ? (
        <AgentCardModal key={openCard.id} embedded={embedded} initialColors={focusColors && openCard.id === initialCardId}
          card={openCard} lists={board.lists} onClose={closeCard}
          onChanged={load} onArchive={() => archiveCard(openCard.id)} onCopy={() => copyCard(openCard.id)} />
      ) : (
        <CardModal
          key={openCard.id}
          organization={board.type === "organization"}
          card={openCard}
          lists={board.lists}
          onCopy={() => copyCard(openCard.id)}
          onArchive={() => archiveCard(openCard.id)}
          onClose={closeCard}
          onChanged={load}
        />
      ))}
    </Frame>
  );
}
