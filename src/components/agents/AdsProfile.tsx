"use client";

import { useState } from "react";
import { ArrowUpRight, Copy } from "lucide-react";
import { askConfirm, notify } from "@/components/ui/ConfirmProvider";
import { ADS_ENDPOINT, dailyBudget, type AdsView } from "@/lib/ads-types";
import { http } from "@/lib/client";

export async function openProfile(profileNo: string, expected: string, scripts = false) {
  let response: Response;
  try {
    response = await fetch("http://127.0.0.1:3218/" + (scripts ? "scripts" : "open"), {
      method: "POST",
      mode: "cors",
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      headers: { "Content-Type": "application/json", "X-Onerundred-Local": "1" },
      body: JSON.stringify({ profileNo }),
      signal: AbortSignal.timeout(65_000),
    });
  } catch {
    throw new Error(
      "No Mac, abra o AdsPower e o conector local para o perfil " + profileNo + ". Autorize a conexão local no navegador.",
    );
  }
  const data = await response.json();
  if (!response.ok || !data.opened || data.profileNo !== profileNo)
    throw new Error("Confira o AdsPower e a autorização do perfil " + profileNo + " no conector local.");
  if (typeof data.customerId !== "string" || !/^\d{10}$/.test(data.customerId))
    throw new Error("O perfil foi aberto. Selecione a conta no Google Ads e confira o login antes de tentar novamente.");
  if (expected && data.customerId !== expected)
    throw new Error("A conta aberta no perfil não corresponde à ordem. Confira o número e a conta.");
  return data.customerId as string;
}

export function ProfileAction({ view, step }: { view: AdsView; step: "goals" | "campaign" | "billing" }) {
  const o = view.order;
  const [script, setScript] = useState("");
  const [busy, setBusy] = useState(false);
  const [commercial, setCommercial] = useState(false);
  const [error, setError] = useState("");
  const campaign = step === "campaign";
  async function prepare() {
    if (!o.profileNo || busy) return;
    setBusy(true);
    setError("");
    try {
      if (
        step !== "billing" &&
        !(await askConfirm({
          title: "Preparar script para o perfil " + o.profileNo + "?",
          message:
            "A conta " +
            o.customerId +
            " será conferida no seu Mac. " +
            (campaign
              ? "Ao autorizar e executar no Google, será criada uma campanha pausada de R$ 30 por dia em média para " +
                o.country +
                ", com destino " +
                o.page?.link +
                ". Após ativação, o gasto diário pode chegar a R$ 60."
              : "Ao autorizar e executar no Google, o script reutiliza ou cria as ações de compra e visualização. A criação pode ativar o acompanhamento de conversões e afetar metas padrão."),
          confirmLabel: "Conferir conta e preparar",
        }))
      )
        return;
      const customerId = await openProfile(o.profileNo, o.customerId, step !== "billing");
      if (step === "billing") {
        notify("Conta conferida no perfil " + o.profileNo);
        return;
      }
      const response = await http.post<{ script: string }>(ADS_ENDPOINT, {
        action: "script",
        cardId: o.id,
        step,
        version: view.version,
        customerId,
        confirmed: true,
        commercial,
        dailyBudget,
      });
      setScript(response.script);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Confira a conta no AdsPower.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ads-box">
      <h3>AdsPower · Perfil {o.profileNo}</h3>
      {step !== "billing" && <p>Autorize e execute o script na conta conferida. A prévia não conclui a etapa.</p>}
      {campaign && (
        <label className="ads-check">
          <input
            type="checkbox"
            name="commercial"
            required
            checked={commercial}
            onChange={(e) => {
              setCommercial(e.target.checked);
              setScript("");
            }}
          />
          O anúncio é comercial e não contém propaganda política da União Europeia.
        </label>
      )}
      <button
        type="button"
        disabled={busy || (campaign && !commercial)}
        className="btn gap-2"
        onClick={() => void prepare()}
      >
        {busy ? "Conferindo…" : step === "billing" ? "Conferir no AdsPower" : "Abrir Scripts e preparar código"}
        <ArrowUpRight size={15} />
      </button>
      {error && (
        <p role="alert" className="text-red text-sm">
          {error}
        </p>
      )}
      {script && (
        <>
          <p>Na aba Scripts, clique em +, crie um script, substitua o exemplo pelo código, autorize e execute uma vez.</p>
          <button
            type="button"
            className="btn gap-2"
            onClick={() =>
              void navigator.clipboard
                .writeText(script)
                .then(() => notify("Script copiado"))
                .catch(() => notify("Abra o código e copie manualmente.", "error"))
            }
          >
            <Copy size={15} />
            Copiar script
          </button>
          <details>
            <summary className="cursor-pointer">Conferir código</summary>
            <textarea className="input font-mono" rows={7} readOnly value={script} aria-label="Código do Google Ads" />
          </details>
        </>
      )}
      {step !== "billing" && (
        <label>
          Resultado da execução
          <textarea
            name="receipt"
            required
            className="input"
            rows={2}
            maxLength={1500}
            placeholder="Cole somente a linha ONERUNDRED: dos registros do Google Ads."
          />
        </label>
      )}
    </div>
  );
}
