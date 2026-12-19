"use client";

import { ChevronLeft, ChevronRight, Palette, RefreshCw } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { validColorPlan, type ColorPlan } from "@/lib/agent-types";
import { trackRequest } from "../agents/agent-requests";
import { http } from "@/lib/client";
import { imageUrl } from "@/lib/images";

type Props = {
  cardId: string;
  imageIds: string[];
  giftId: string;
  plan?: ColorPlan;
  editable: boolean;
  disabled: boolean;
  onChange: (plan: ColorPlan, manual: boolean) => void;
};

export function AgentColorPlan({ cardId, imageIds, giftId, plan, editable, disabled, onChange }: Props) {
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const hasPlan = Boolean(plan);
  const receive = useEffectEvent((result: ColorPlan) => {
    if (!validColorPlan(result, imageIds, giftId)) {
      setError("Os anexos mudaram. Reabra a tarefa para conferir as cores.");
      return;
    }
    onChange(result, retry > 0);
  });
  useEffect(() => {
    if (!editable || (hasPlan && !retry)) return;
    let live = true;
    trackRequest({ agent: "colors", cardId }, () =>
      http.post<ColorPlan>("/api/agentes/cores", { cardId, giftId }),
    ).then(
      (result) => { if (live) receive(result); },
      (e) => { if (live) setError(e instanceof Error ? e.message : "Não foi possível analisar as cores."); },
    ).finally(() => {
      if (live) { setAnalyzing(false); setRetry(0); }
    });
    return () => { live = false; };
  }, [cardId, giftId, editable, hasPlan, retry]);

  const busy = disabled || analyzing || (!plan && !error);
  const products = imageIds.filter((id) => id !== giftId);
  const move = (index: number, delta: number) => {
    if (!plan) return;
    const order = [...plan.order];
    const [id] = order.splice(index, 1);
    order.splice(index + delta, 0, id);
    onChange({ ...plan, order }, true);
  };

  return (
    <section aria-label="Subagente de cores" className="space-y-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold"><Palette size={16} className="text-orange" /> Subagente de cores</h3>
        {editable && <button type="button" className="btn btn-ghost min-h-10" disabled={busy}
          onClick={() => { setAnalyzing(true); setError(""); setRetry(1); }}>
          <RefreshCw size={14} /> {analyzing || (!plan && !error) ? "Analisando…" : "Recalcular"}
        </button>}
      </div>
      {error && <div role="alert" className="space-y-2 text-xs text-red">
        <p>{error}</p>
        {!plan && <button type="button" className="btn" onClick={() => {
          setError("");
          onChange({ order: products, avatar: products[0], detail: products[0] }, true);
        }}>Ordenar manualmente</button>}
      </div>}
      {plan && <>
        <p className="text-xs leading-relaxed text-ink-2">
          Da esquerda para a direita na imagem principal. O centro destaca uma cor e os tons vizinhos criam contraste.
        </p>
        <div className="flex flex-wrap gap-2">
          {plan.order.map((id, index) => {
            const hero = index === Math.floor((plan.order.length - 1) / 2);
            return <div key={id} className={`w-[76px] overflow-hidden rounded-xl border bg-well ${hero ? "border-orange/60" : "border-line-2"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageUrl(id)} alt={`Foto ${products.indexOf(id) + 1} na posição ${index + 1}`} className="h-14 w-full object-contain" />
              <span className={`block text-center text-xs ${hero ? "text-orange" : "text-ink-2"}`}>
                {index + 1}{hero && " · Foco"}
              </span>
              {editable && plan.order.length > 1 && <div className="flex">
                {[-1, 1].map((step) => <button key={step} type="button"
                  className="grid h-9 flex-1 cursor-pointer place-items-center hover:bg-fill-3 disabled:cursor-default disabled:opacity-25"
                  aria-label={`Mover cor da posição ${index + 1} para a ${step < 0 ? "esquerda" : "direita"}`}
                  disabled={busy || !plan.order[index + step]} onClick={() => move(index, step)}>
                  {step < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
                </button>)}
              </div>}
            </div>;
          })}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {(["avatar", "detail"] as const).map((key) => <label key={key} className="min-w-0 text-xs">
            {key === "avatar" ? "Avatar da copy" : "Detalhes da copy"}
            <span className="mt-1 flex items-center gap-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageUrl(plan[key])} alt="" className="size-8 shrink-0 rounded-md bg-well object-contain" />
              <select className="input min-w-0 flex-1 px-1!" value={plan[key]} disabled={busy || !editable}
                onChange={(e) => onChange({ ...plan, [key]: e.target.value }, true)}>
                {plan.order.map((id, i) => <option key={id} value={id}>Cor {i + 1}</option>)}
              </select>
            </span>
          </label>)}
        </div>
      </>}
    </section>
  );
}
