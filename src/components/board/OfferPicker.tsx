"use client";

import { Check, ChevronDown, CopyPlus, Search } from "lucide-react";
import { useEffect, useState } from "react";
import type { OfferCandidate, ReusedOffer } from "@/lib/agent-types";
import { http } from "@/lib/client";

export const countries: Record<string, string> = {
  uk: "Reino Unido", au: "Austrália", de: "Alemanha", at: "Áustria", ch: "Suíça", fr: "França", jp: "Japão",
};
export const versions: Record<string, string> = {
  "1": "Easefy 1", "2": "Easefy 2", "3": "Easefy 3", respondify: "Respondify", aquecimento: "Aquecimento",
};
type Source = ReusedOffer["source"];
type Page = { items: OfferCandidate[]; nextOffset: number | null };
type Selection = { source: Source; id: string; includePhotos: boolean; country: string };
type Props = {
  cardId: string;
  country: string;
  hasImages: boolean;
  configured: boolean;
  origin?: ReusedOffer;
  disabled: boolean;
  onApply: (selection: Selection) => Promise<void>;
};

export function OfferPicker({ cardId, country, configured, hasImages, origin, disabled, onApply }: Props) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<Source>(configured ? "easefy" : "local");
  const [query, setQuery] = useState("");
  const [offsets, setOffsets] = useState([0]);
  const [page, setPage] = useState<Page>();
  const [selected, select] = useState<OfferCandidate>();
  const [photos, setPhotos] = useState(true);
  const [keepCountry, setKeepCountry] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const offset = offsets.at(-1) ?? 0;

  function reset() {
    setPage(undefined);
    select(undefined);
    setError("");
    setOffsets([0]);
  }

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const params = new URLSearchParams({ source, cardId, q: query.trim(), offset: String(offset) });
    const timer = setTimeout(() => {
      http.get<Page>("/api/agentes/ofertas?" + params).then(
        (data) => { if (alive) setPage(data); },
        (e) => { if (alive) setError(e instanceof Error ? e.message : "Não foi possível buscar as ofertas."); },
      );
    }, query ? 300 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [cardId, source, query, offset, open, retry]);

  async function apply() {
    if (!selected || disabled) return;
    setError("");
    try {
      await onApply({ source, id: selected.id, includePhotos: !hasImages && photos, country: keepCountry ? country : "" });
      setOpen(false);
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível copiar a oferta.");
    }
  }

  return (
    <section className="space-y-2">
      <button type="button" aria-expanded={open} disabled={disabled} className="btn min-h-10 w-full justify-start"
        onClick={() => { reset(); setOpen(!open); }}>
        <CopyPlus size={16} className="text-orange" />
        Reutilizar oferta
        <ChevronDown size={16} className={`ml-auto ${open ? "rotate-180" : ""}`} />
      </button>
      {!open && origin && <p className="text-xs text-ink-2">Base do {origin.source === "easefy" ? "Easefy" : "Onerundred"} · {origin.title}</p>}
      {open && <fieldset className="min-w-0 space-y-3 rounded-xl border border-line-2 bg-well p-3" disabled={disabled}>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="relative min-w-0 flex-1">
            <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-2" />
            <input aria-label="Buscar oferta" type="search" maxLength={100} className="input pl-9!" placeholder="Buscar oferta"
              value={query} onChange={(e) => { reset(); setQuery(e.target.value); }} />
          </label>
          <select className="input sm:w-auto! sm:max-w-[46%]" aria-label="Origem das ofertas" value={source}
            onChange={(e) => { reset(); setSource(e.target.value as Source); }}>
            <option value="easefy" disabled={!configured}>Easefy</option>
            <option value="local">Onerundred</option>
          </select>
        </div>
        {error && <p role="alert" className="text-sm text-red">
          {error} {!page && <button className="underline" onClick={() => { setError(""); setRetry(retry + 1); }}>Tentar novamente</button>}
        </p>}
        {!page && !error && <p className="text-sm text-ink-2" role="status">Buscando ofertas…</p>}
        {page && (page.items.length ? (
          <div className="max-h-44 space-y-1 overflow-y-auto" aria-label="Ofertas disponíveis">
            {page.items.map((item) => (
              <button type="button" key={item.id} aria-pressed={item.id === selected?.id}
                className="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-lg border border-transparent p-2 text-left hover:bg-fill aria-pressed:border-orange/50 aria-pressed:bg-orange/10"
                onClick={() => { select(item); setError(""); }}>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{item.title}</span>
                  <span className="block text-xs text-ink-2">
                    {countries[item.country] || "Revisar país"} · {versions[item.version] || "Revisar versão"} · {new Date(item.createdAt).toLocaleDateString("pt-BR")}
                  </span>
                </span>
                {item.id === selected?.id && <Check size={16} className="shrink-0 text-orange" />}
              </button>
            ))}
          </div>
        ) : <p className="text-sm text-ink-2" role="status">
          {query ? "Nenhuma oferta encontrada. Tente outro nome." : source === "local"
            ? "Salve outra oferta com país, fotos e brinde para reutilizá-la aqui."
            : "Nenhuma oferta disponível nesta conta."}
        </p>)}
        {page && (offset > 0 || page.nextOffset !== null) && <div className="flex justify-between">
          <button className="btn" disabled={!offset} onClick={() => { reset(); setOffsets(offsets.slice(0, -1)); }}>Anterior</button>
          <button className="btn" disabled={page.nextOffset === null} onClick={() => {
            if (page.nextOffset !== null) { reset(); setOffsets([...offsets, page.nextOffset]); }
          }}>Próxima</button>
        </div>}
        {selected && <>
          {hasImages ? <p className="text-xs text-ink-2">As fotos desta tarefa serão mantidas. Para trocar as fotos, remova os anexos antes de copiar.</p>
            : <label className="flex items-center gap-2">
              <input type="checkbox" checked={photos} onChange={(e) => setPhotos(e.target.checked)} />
              Copiar até 9 fotos e o brinde
            </label>}
          {country && country !== selected.country && <label className="flex items-center gap-2">
            <input type="checkbox" checked={keepCountry} onChange={(e) => setKeepCountry(e.target.checked)} />
            Manter o país desta tarefa · {countries[country]}
          </label>}
          <p className="text-xs text-ink-2">Os dados do produto serão substituídos nesta tarefa. A oferta original será preservada.</p>
          <button type="button" className="btn btn-primary min-h-10 w-full" onClick={() => void apply()}>
            {disabled ? "Copiando…" : "Usar esta oferta"}
          </button>
        </>}
      </fieldset>}
    </section>
  );
}
