"use client";

import { Archive, ArrowUpRight, Bot, Check, Copy, Gift, ImagePlus, Images, Plus, RefreshCw, Send, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { askConfirm, notify } from "@/components/ui/ConfirmProvider";
import { Modal } from "@/components/ui/Modal";
import { http } from "@/lib/client";
import { imageUrl, imagesFromClipboard, toImageDataUrl } from "@/lib/images";
import { AGENT_LABEL, offerPageUrl, validColorPlan, type AgentDetail, type ColorPlan } from "@/lib/agent-types";
import type { CardDTO, ListDTO } from "@/lib/types";
import { AgentStatusBadge } from "./AgentStatusBadge";
import { countries, versions, OfferPicker } from "./OfferPicker";
import { AgentColorPlan } from "./AgentColorPlan";

type Props = {
  card: CardDTO;
  embedded?: boolean;
  initialColors?: boolean;
  lists: ListDTO[];
  onClose: () => void;
  onChanged: () => Promise<void>;
  onCopy: () => Promise<void>;
  onArchive: () => Promise<void>;
};

/** Com resultado incerto, nunca reenviar a demanda antes de conferir a existência do rascunho. */
function ResolveOffer({ busy, resolve, reset }: { busy: boolean; resolve: (url: string) => void; reset: () => void }) {
  const [url, setUrl] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  return (
    <div className="space-y-3">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          resolve(url.trim());
        }}
      >
        <label className="block font-medium">
          Encontrou o rascunho?
          <input
            required
            type="url"
            className="input mt-1 font-normal"
            placeholder="Link de revisão do Easefy"
            aria-label="Link de revisão do Easefy"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={busy}
          />
        </label>
        <button className="btn min-h-10 w-full" disabled={busy || !url.trim()}>
          Vincular rascunho
        </button>
      </form>
      <details className="border-t border-line pt-3">
        <summary className="cursor-pointer font-medium">Não encontrei o rascunho</summary>
        <p className="mt-2 text-xs leading-relaxed text-orange">
          Reenviar uma oferta que já existe pode gerar uma cobrança em duplicidade.
        </p>
        <label className="my-3 flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            disabled={busy}
          />
          Conferi manualmente no Easefy e confirmo que o rascunho não existe.
        </label>
        <button
          type="button"
          className="btn min-h-10 w-full"
          disabled={!confirmed || busy || Boolean(url.trim())}
          onClick={reset}
        >
          Liberar novo envio
        </button>
      </details>
    </div>
  );
}

export function AgentCardModal({ card, lists, onClose, onChanged, onCopy, onArchive, embedded, initialColors }: Props) {
  const [detail, setDetail] = useState<AgentDetail>();
  const [edits, setEdits] = useState<Partial<AgentDetail["offer"]>>({});
  const [suggestion, setSuggestion] = useState<ColorPlan>();
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description);
  const [stepTitle, setStepTitle] = useState("");
  const [listId, setListId] = useState("");
  const [addingStep, setAddingStep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [readError, setReadError] = useState("");
  const [retry, setRetry] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLElement>(null);
  const palette = useRef<HTMLDivElement>(null);
  const shouldFocus = useRef(initialColors);
  const endpoint = `/api/agentes?cardId=${encodeURIComponent(card.id)}`;
  const status = detail?.status ?? card.agent?.status ?? "draft";
  const editable = status === "draft" || status === "error";
  const reviewing = status === "review";
  const inEasefy = reviewing || status === "generating" || status === "attention";
  const pending = status === "queued" || status === "waiting" || status === "running" || inEasefy;
  const materialChanged = reviewing && edits.material !== undefined && edits.material.trim() !== (detail?.offer.material ?? "").trim();
  const notesChanged = title.trim() !== card.title || description.trim() !== card.description.trim();
  const dirty = notesChanged || Object.keys(edits).length > 0;
  const cardPath = "/api/cards/" + card.id;

  useEffect(() => {
    if (!detail || !shouldFocus.current) return;
    const section = palette.current ?? photos.current;
    if (!section) return;
    shouldFocus.current = false;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: "start", behavior: "instant" });
  }, [detail]);

  useEffect(() => {
    if (busy) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function reload() {
      try {
        const data = await http.get<AgentDetail>(endpoint);
        if (!live) return;
        if (!data.offer) throw new Error("O operador ainda não respondeu. Aguarde e tente novamente.");
        setReadError("");
        setDetail(data);
        if (data.status !== status) {
          if (reviewing) setEdits({});
          void onChanged();
        }
      } catch (e) {
        if (live) setReadError(e instanceof Error ? e.message : "Erro ao consultar a tarefa.");
      }
      if (live && pending) timer = setTimeout(reload, 4000);
    }
    void reload();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [endpoint, status, pending, reviewing, retry, busy, onChanged, card.agent?.status]);

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível atualizar a tarefa.");
    } finally {
      setBusy(false);
    }
  }

  async function saveNotes() {
    if (!notesChanged || !editable) return;
    if (!title.trim()) throw new Error("Dê um título à tarefa.");
    await http.patch(cardPath, { title: title.trim(), description });
    await onChanged();
  }

  async function submit(action: string, fields: object = {}) {
    await saveNotes();
    const updated = await http.post<AgentDetail>("/api/agentes", {
      action,
      cardId: card.id,
      ...fields,
      ...(action === "run" && { imageIds: card.imageIds }),
    });
    setDetail(updated);
    if (["check", "run", "material", "generate"].includes(action) || (reviewing && updated.status !== status)) setEdits({});
    await onChanged();
  }

  function attach(files: File[]) {
    if (!editable || !files.length) return;
    void perform(async () => {
      if (card.imageIds.length + files.length > 10) throw new Error("Anexe até 10 imagens, contando o brinde.");
      try {
        for (const file of files) await http.post(cardPath + "/imagens", { image: await toImageDataUrl(file) });
      } finally {
        await onChanged();
      }
    });
  }

  const offer = detail ? { ...detail.offer, ...edits } : null;
  const material = offer?.material?.trim() ?? "";
  if (offer && !card.imageIds.includes(offer.giftId)) offer.giftId = "";
  if (offer && !validColorPlan(offer.colors, card.imageIds, offer.giftId)) {
    offer.colors = validColorPlan(suggestion, card.imageIds, offer.giftId) ? suggestion : undefined;
  }
  function close() {
    if (busy) return;
    if (!offer || !(materialChanged || (editable && dirty))) return onClose();
    void perform(async () => {
      try {
        if (materialChanged) {
          if (!material) throw new Error("Informe o material do produto.");
          await submit("material", { material });
        } else if (Object.keys(edits).length) await submit("check", offer);
        else await saveNotes();
        onClose();
      } catch (e) {
        if (
          await askConfirm({
            title: "Não foi possível salvar",
            message: (e instanceof Error ? e.message : "Erro ao salvar.") + " Sair e descartar alterações não salvas?",
            confirmLabel: "Descartar",
            cancelLabel: "Continuar editando",
            danger: true,
          })
        )
          onClose();
      }
    });
  }

  if (!detail || !offer)
    return (
      <Modal open title={card.title} onClose={onClose}>
        {readError ? (
          <p role="alert" className="text-sm text-red">
            {readError}{" "}
            <button
              className="btn"
              onClick={() => {
                setReadError("");
                setRetry((i) => i + 1);
              }}
            >
              Tentar novamente
            </button>
          </p>
        ) : (
          <p role="status" className="text-sm text-ink-2">
            Carregando oferta…
          </p>
        )}
      </Modal>
    );

  const unfinished = detail.steps.some((s) => !s.done);
  const offerUrl = offerPageUrl(detail);
  const complete = Boolean(offer.title.trim() && material && offer.country && offer.giftId && card.imageIds.length >= 2);
  const ready = complete && detail.configured && !!offer.colors;
  const set = (fields: Partial<AgentDetail["offer"]>) => setEdits((old) => ({ ...old, ...fields }));
  const guard = busy || !editable;
  const titleNode = (
    <input
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      disabled={guard}
      aria-label="Título da tarefa"
      className="w-full bg-transparent text-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-blue"
    />
  );
  return (
    <Modal open wide onClose={close} title={titleNode}>
      <div
        className="grid grid-cols-1 gap-5 text-sm [overflow-wrap:anywhere] md:grid-cols-[minmax(0,1fr)_240px]"
        onPaste={(e) => {
          const files = imagesFromClipboard(e.clipboardData);
          if (files.length && editable) {
            e.preventDefault();
            attach(files);
          }
        }}
      >
        <div className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-semibold">
              <Bot size={18} className="text-blue" /> Operador de ofertas
            </h2>
            <AgentStatusBadge status={status} />
          </div>
          {editable && <OfferPicker
            cardId={card.id}
            country={offer.country}
            configured={detail.configured}
            hasImages={card.imageIds.length > 0}
            origin={offer.reusedFrom}
            disabled={busy}
            onApply={async (selection) => {
              setBusy(true);
              setError("");
              try {
                await saveNotes();
                const result = await http.post<{ detail: AgentDetail; omitted: number }>("/api/agentes/ofertas", {
                  ...selection, cardId: card.id, imageIds: card.imageIds, giftId: offer.giftId,
                });
                setEdits({});
                setSuggestion(undefined);
                setDetail(result.detail);
                await onChanged();
                notify(result.omitted
                  ? `Oferta copiada com 9 fotos e o brinde. Ficaram de fora ${result.omitted} fotos.`
                  : "Oferta copiada. Confira os dados antes de enviar.");
              } finally {
                setBusy(false);
              }
            }}
          />}
          <fieldset className="grid min-w-0 grid-cols-2 gap-3" disabled={guard}>
            <label className="col-span-2">
              Nome do produto
              <input
                className="input mt-1"
                maxLength={500}
                value={offer.title}
                onChange={(e) => set({ title: e.target.value })}
              />
            </label>
            <label className="col-span-2">
              País
              <select className="input mt-1" value={offer.country} onChange={(e) => set({ country: e.target.value })}>
                <option value="">Escolher país</option>
                {Object.entries(countries).map(([key, label]) => (
                  <option value={key} key={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              Versão
              <select className="input mt-1" value={offer.version} onChange={(e) => set({ version: e.target.value })}>
                {Object.entries(versions).map(([key, label]) => (
                  <option value={key} key={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              Gênero
              <select className="input mt-1" value={offer.gender} onChange={(e) => set({ gender: e.target.value })}>
                <option value="masculino">Masculino</option>
                <option value="feminino">Feminino</option>
              </select>
            </label>
          </fieldset>

          <section aria-label="Material do produto" className="space-y-2 border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="offer-material" className="font-semibold">Material do produto</label>
              {reviewing && (
                <button type="button" className="btn min-h-10" disabled={busy || !material || !materialChanged}
                  onClick={() => void perform(async () => {
                    await submit("material", { material });
                    notify("Material salvo na tarefa.");
                  })}>
                  Salvar material
                </button>
              )}
            </div>
            <input
              id="offer-material"
              className="input"
              required
              maxLength={1000}
              disabled={busy || (!editable && !reviewing)}
              value={offer.material ?? ""}
              placeholder={editable || reviewing ? "Ex. 100% cotton" : "Não informado"}
              aria-describedby={editable || reviewing ? "offer-material-help" : undefined}
              onChange={(e) => set({ material: e.target.value })}
            />
            {(editable || reviewing) && (
              <p id="offer-material-help" className="text-xs leading-relaxed text-ink-2">
                {offer.reusedFrom ? "Confira o material da oferta reutilizada e ajuste se necessário. " : ""}
                Informe a composição em inglês.
              </p>
            )}
          </section>

          <section ref={photos} aria-label="Produto e brinde" tabIndex={initialColors ? 0 : undefined}
            className="scroll-mt-6 space-y-2 border-t border-line pt-3 focus-visible:outline-blue">
            <div className="flex items-center justify-between gap-1">
              <h3 className="font-semibold">Produto e brinde</h3>
              {editable && (
                <button className="btn h-10" disabled={busy} onClick={() => input.current?.click()}>
                  <ImagePlus size={16} /> Anexar
                </button>
              )}
              <input
                type="file"
                ref={input}
                accept="image/*"
                className="hidden"
                multiple
                onChange={(e) => {
                  attach(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
            </div>
            {editable && (
              <p className="text-xs leading-relaxed text-ink-2">
                Anexe as fotos e selecione a do brinde. As demais serão usadas para o produto.
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {card.imageIds.map((id, i) => (
                <div key={id} className="relative">
                  <button
                    type="button"
                    aria-pressed={offer.giftId === id}
                    disabled={guard}
                    onClick={() => set({ giftId: id })}
                    className={`w-full overflow-hidden rounded-xl border ${offer.giftId === id ? "border-blue bg-blue/10 text-blue" : "border-line bg-well text-ink-2"}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img alt={`Foto ${i + 1}`} src={imageUrl(id)} className="h-20 w-full object-contain" />
                    <span className="flex h-8 items-center justify-center gap-1 text-xs">
                      {offer.giftId === id ? (
                        <>
                          <Gift size={14} /> Brinde
                        </>
                      ) : (
                        "Produto"
                      )}
                    </span>
                  </button>
                  {editable && (
                    <button
                      aria-label={`Remover foto ${i + 1}`}
                      className="btn absolute top-1 right-1 h-8 w-8 bg-surface p-0"
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          await http.del(cardPath + "/imagens", { imageId: id });
                          if (offer.giftId === id) set({ giftId: "" });
                          await onChanged();
                        })
                      }
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {offer.giftId && card.imageIds.length > 1 && (editable || offer.colors) && (
            <div ref={palette} tabIndex={initialColors ? 0 : undefined} className="scroll-mt-6 focus-visible:outline-blue">
              <AgentColorPlan
                key={offer.giftId + ":" + card.imageIds.join(",")}
                cardId={card.id}
                imageIds={card.imageIds}
                giftId={offer.giftId}
                plan={offer.colors}
                editable={editable}
                disabled={busy}
                onChange={(colors, manual) => manual ? set({ colors }) : setSuggestion(colors)}
              />
            </div>
          )}

          <section hidden={!editable && !detail.steps.length} className="space-y-2 border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">Suas etapas</h3>
              {editable && !addingStep && (
                <button disabled={busy} className="btn h-10" onClick={() => setAddingStep(true)}>
                  <Plus size={16} /> Nova etapa
                </button>
              )}
            </div>
            {editable && (
              <p className="text-xs leading-relaxed text-ink-2">
                Depois do envio, o agente cria uma tarefa por vez no seu quadro. Conclua cada uma para ele continuar.
              </p>
            )}
            <ol className="space-y-2">
              {detail.steps.map((s, i) => (
                <li key={s.id} className="flex items-center gap-3 rounded-xl border border-line bg-well p-3">
                  <span className="text-xs tabular-nums text-ink-3">
                    {s.done ? <Check size={16} className="text-green" aria-label="Concluída" /> : i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    {s.cardId ? (
                      <Link
                        href={`/quadros/${s.boardId}?card=${s.cardId}`}
                        target={embedded ? "_blank" : undefined}
                        rel={embedded ? "noopener" : undefined}
                        className="font-medium text-blue hover:underline"
                      >
                        {s.title} <ArrowUpRight size={14} className="inline" />
                      </Link>
                    ) : (
                      s.title
                    )}
                    <p className="text-xs text-ink-3">
                      {s.boardName} · {s.listName}
                    </p>
                  </div>
                  {editable && (
                    <button
                      className="btn btn-ghost h-10 w-10 p-0"
                      disabled={busy}
                      aria-label={`Remover etapa ${i + 1}`}
                      onClick={() => void perform(() => submit("removeStep", { stepId: s.id }))}
                    >
                      <X size={15} />
                    </button>
                  )}
                </li>
              ))}
            </ol>
            {addingStep && editable && (
              <form
                className="space-y-3 rounded-xl border border-line bg-well p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void perform(async () => {
                    await submit("step", { title: stepTitle.trim(), listId });
                    setStepTitle("");
                    setAddingStep(false);
                  });
                }}
              >
                <label className="block">
                  O que você precisa fazer?
                  <input
                    className="input mt-1"
                    required
                    disabled={busy}
                    autoFocus
                    value={stepTitle}
                    maxLength={200}
                    placeholder="Ex. Conferir o preço do produto"
                    onChange={(e) => setStepTitle(e.target.value)}
                  />
                </label>
                <label className="block">
                  Quadro e lista
                  <select
                    required
                    disabled={busy}
                    className="input mt-1"
                    value={listId}
                    onChange={(e) => setListId(e.target.value)}
                  >
                    <option value="">Escolher destino</option>
                    {detail.destinations.map((b) => (
                      <optgroup key={b.id} label={b.name}>
                        {b.lists
                          .filter((l) => l.kind !== "done")
                          .map((l) => (
                            <option key={l.id} value={l.id}>
                              {b.name} · {l.name}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                {!detail.destinations.length && (
                  <p className="text-xs text-orange">
                    Crie uma lista em um quadro pessoal de tarefas para incluir uma etapa.
                  </p>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" disabled={busy} className="btn btn-ghost" onClick={() => setAddingStep(false)}>
                    Cancelar
                  </button>
                  <button type="submit" disabled={busy || !stepTitle.trim() || !listId} className="btn">
                    Adicionar etapa
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>

        <aside className="min-w-0 space-y-4 md:self-start md:sticky md:top-4">
          <section aria-label="Execução da tarefa" className="space-y-3 rounded-2xl border border-line bg-well p-3">
            <p role="status" className="text-sm text-ink-2">
              {busy ? "Atualizando tarefa…" : detail.message || (editable ? "Revise os dados antes de enviar." : AGENT_LABEL[status])}
            </p>
            {(editable || inEasefy) && !detail.configured && (
              <p className="text-xs leading-relaxed text-orange">
                {editable
                  ? "Easefy sem configuração. Você pode iniciar suas etapas. O preparo final depende da conexão."
                  : "Confira a conexão com o Easefy para continuar."}
              </p>
            )}
            {editable && !complete && (
              <p className="text-xs leading-relaxed text-ink-2">
                Informe produto, país e material, anexe ao menos duas fotos e marque o brinde.
              </p>
            )}
            {editable && (
              <button
                className="btn min-h-10 w-full"
                disabled={busy || (complete && !offer.colors)}
                onClick={() =>
                  void perform(async () => {
                    await submit("check", offer);
                    notify("Dados salvos e revisados no Onerundred.");
                  })
                }
              >
                Salvar e revisar
              </button>
            )}
            {editable && (
              <button
                className="btn btn-primary min-h-10 w-full"
                disabled={busy || addingStep || Boolean(readError) || (complete && !offer.colors) || (!unfinished && !ready)}
                onClick={() =>
                  void perform(async () => {
                    if (
                      await askConfirm({
                        title: "Enviar ao agente?",
                        message:
                          `${offer.title || title} ${countries[offer.country] ? "· " + countries[offer.country] : ""}\n\n` +
                          (ready
                            ? (unfinished
                                ? "Após suas etapas, o agente enviará os dados e as fotos ao Easefy. "
                                : "O agente enviará os dados e as fotos ao Easefy. ") +
                              "O preparo do rascunho pode consumir créditos. Depois, confirme a geração das imagens nesta tarefa."
                            : "O agente vai iniciar suas etapas. Ao final, revise as pendências e envie novamente para autorizar o preparo pago no Easefy."),
                        confirmLabel: "Enviar ao agente",
                      })
                    )
                      await submit("run", offer);
                  })
                }
              >
                <Send size={15} /> Enviar ao agente
              </button>
            )}
            {(status === "waiting" || status === "queued") && (
              <button className="btn w-full" disabled={busy} onClick={() => void perform(() => submit("cancel"))}>
                Cancelar envio
              </button>
            )}
            {status === "uncertain" && (
              <ResolveOffer
                busy={busy}
                resolve={(url) => void perform(() => submit("resolve", { url }))}
                reset={() => void perform(() => submit("reset", { confirmed: true }))}
              />
            )}
            {reviewing && (
              <div className="space-y-2">
                <p className="text-xs leading-relaxed text-ink-2">
                  Confira a ficha que o Easefy preparou e o material informado nesta tarefa antes de gerar as imagens.
                </p>
                {!material && <p className="text-xs text-orange">Preencha o material do produto para continuar.</p>}
                {offerUrl && detail.url && (
                  <a className="btn min-h-10 w-full" href={detail.url} target="_blank" rel="noopener noreferrer">
                    Revisar no Easefy <ArrowUpRight size={15} aria-hidden="true" />
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn-primary min-h-11 w-full"
                  disabled={busy || !material || !detail.configured || Boolean(readError)}
                  onClick={() =>
                    void perform(async () => {
                      const confirmed = await askConfirm({
                        title: "Gerar imagens no Easefy?",
                        message:
                          `${offer.title || title}\nMaterial · ${material}\n\n` +
                          "O Easefy vai usar a ficha do produto e este material para gerar as imagens. " +
                          "A geração pode consumir saldo da sua conta. A oferta não será publicada.",
                        confirmLabel: "Confirmar e gerar imagens",
                      });
                      if (confirmed) await submit("generate", { material, confirmed: true });
                    })
                  }
                >
                  <Images size={15} className="shrink-0" aria-hidden="true" /> Confirmar e gerar imagens
                </button>
              </div>
            )}
            {status === "generating" && (
              <p className="text-xs leading-relaxed text-ink-2">
                O agente acompanha a geração e move esta tarefa para Tarefas feitas quando as imagens estiverem prontas.
              </p>
            )}
            {status === "attention" && (
              <p className="text-xs leading-relaxed text-orange">
                Confira as imagens na oferta do Easefy e depois atualize o andamento nesta tarefa.
              </p>
            )}
            {(inEasefy || status === "done") && (
              <button type="button" className="btn min-h-10 w-full" disabled={busy || !detail.configured}
                onClick={() => void perform(() => submit("sync"))}>
                <RefreshCw size={15} aria-hidden="true" /> Atualizar andamento
              </button>
            )}
            {offerUrl && detail.url && (
              <div className="space-y-2">
                <a className={`btn min-h-10 w-full ${status === "done" ? "btn-primary" : ""}`} href={offerUrl} target="_blank" rel="noopener noreferrer">
                  Abrir oferta no Easefy <ArrowUpRight size={15} />
                </a>
                <button type="button" className="btn min-h-10 w-full" onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(offerUrl);
                    notify("Link da oferta copiado.");
                  } catch {
                    notify("Use o menu do link da oferta para copiar o endereço.", "error");
                  }
                }}>
                  <Copy size={15} /> Copiar link da oferta
                </button>
              </div>
            )}
            {(error || readError) && (
              <p role="alert" className="text-sm text-red">
                {error || readError}
              </p>
            )}
            {readError && (
              <button className="btn w-full" disabled={busy} onClick={() => setRetry((i) => i + 1)}>
                Tentar novamente
              </button>
            )}
          </section>
          <label className="block">
            Lista
            <select
              className="input mt-1"
              value={card.listId}
              disabled={busy || inEasefy || status === "done"}
              onChange={(e) => {
                const toListId = e.target.value;
                void perform(async () => {
                  await http.post("/api/cards/move", { cardId: card.id, toListId, toIndex: 0 });
                  await onChanged();
                });
              }}
            >
              {lists
                .filter((l) => l.kind !== "done" || card.listId === l.id)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block">
            Descrição
            <textarea
              className="input mt-1 min-h-28 resize-y"
              value={description}
              disabled={guard}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          {editable && notesChanged && (
            <button className="btn w-full" disabled={busy} onClick={() => void perform(saveNotes)}>
              Salvar título e descrição
            </button>
          )}
          {(editable || status === "done") && (
            <div className="flex flex-wrap gap-2">
              {editable && (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      await saveNotes();
                      await onCopy();
                    })
                  }
                >
                  <Copy size={14} /> Copiar
                </button>
              )}
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    if (editable && Object.keys(edits).length) await submit("check", offer);
                    else await saveNotes();
                    await onArchive();
                    onClose();
                  })
                }
              >
                <Archive size={14} /> Arquivar
              </button>
              <button
                className="btn btn-ghost text-red"
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    if (
                      !(await askConfirm({
                        title: "Excluir tarefa?",
                        message: card.title,
                        danger: true,
                        confirmLabel: "Excluir",
                      }))
                    )
                      return;
                    await http.del(cardPath);
                    onClose();
                    await onChanged();
                  })
                }
              >
                <Trash2 size={14} /> Excluir
              </button>
            </div>
          )}
        </aside>
      </div>
    </Modal>
  );
}
