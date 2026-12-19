"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Copy } from "lucide-react";
import { notify } from "@/components/ui/ConfirmProvider";
import { ADS_ENDPOINT, dailyBudget, type AdsView } from "@/lib/ads-types";
import { trackRequest } from "./agent-requests";
import { http } from "@/lib/client";

export function openProfile(profileNo: string, expected: string, scripts = false, signal?: AbortSignal) {
  return trackRequest({ agent: "ads" }, async () => {
    // A verificação no Mac não depende do serviço de avisos. Só enviamos
    // o identificador temporário criado pelo servidor, sem dados do perfil.
    const path = "/api/agentes/atividade";
    const activity = http.post<{ id: string }>(path, { action: "start" }).catch(() => null);
    try {
      return await checkProfile(profileNo, expected, scripts, signal);
    } finally {
      void activity.then(lease => {
        if (lease) return http.post(path, { action: "end", id: lease.id });
      }).catch(() => undefined);
    }
  });
}

async function checkProfile(profileNo: string, expected: string, scripts: boolean, signal?: AbortSignal) {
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
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(65_000)]) : AbortSignal.timeout(65_000),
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

// O servidor valida o comprovante novamente antes de concluir a etapa.
function matchesReceipt(raw: string, id: string, customerId: string, step: "goals" | "campaign") {
  const line = raw.trim();
  if (raw.length > 1500 || !line.startsWith("ONERUNDRED:")) return false;
  try {
    const result = JSON.parse(line.slice("ONERUNDRED:".length));
    if (result?.orderId !== id || result.customerId !== customerId || result.action !== step) return false;
    const numeric = (v: unknown) => typeof v === "string" && /^[1-9]\d{0,18}$/.test(v);
    return step === "goals"
      ? numeric(result.purchase) && numeric(result.pageView) && result.purchase !== result.pageView
      : result.status === "PAUSED" && numeric(result.campaignId);
  } catch {
    return false;
  }
}

export function ProfileAction({ view, step }: { view: AdsView; step: "goals" | "campaign" | "billing" }) {
  const { order: o, status, version } = view;
  const { profileNo, customerId: expected, id } = o;
  const campaign = step === "campaign";
  const declared = campaign && o.commercial === true;
  const automatic = o.automatic === true && step !== "billing" && (!campaign || declared);
  const stage = [id, step, profileNo, expected].join("/");
  const key = stage + "/" + version;
  const [checkedFor, setCheckedFor] = useState("");
  const commercial = declared || checkedFor === key;
  const enabled = status === "ads" && !!profileNo && /^\d{10}$/.test(expected) && (!campaign || commercial);
  const [result, setResult] = useState<{ key: string; busy?: boolean; script?: string; error?: string }>();
  const { busy, script, error } = result?.key === key ? result : {};
  const attempted = useRef("");
  const pending = useRef<AbortController | null>(null);

  const prepare = useCallback(async () => {
    if (!enabled || !profileNo || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    attempted.current = stage;
    setResult({ key, busy: true });
    try {
      const customerId = await openProfile(profileNo, expected, step !== "billing", request.signal);
      if (request.signal.aborted) return;
      if (step === "billing") {
        setResult({ key });
        notify("Conta conferida no perfil " + profileNo);
        return;
      }
      const response = await http.post<{ script: string }>(ADS_ENDPOINT, {
        action: "script",
        cardId: id,
        step,
        version,
        customerId,
        confirmed: true,
        commercial,
        dailyBudget,
      });
      if (!request.signal.aborted) setResult({ key, script: response.script });
    } catch (err) {
      if (!request.signal.aborted)
        setResult({ key, error: err instanceof Error ? err.message : "Confira a conta no AdsPower." });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [enabled, profileNo, stage, key, expected, step, id, version, commercial]);

  useEffect(() => {
    // Adiar até a montagem estável evita abrir duas abas no StrictMode.
    const timer = automatic && enabled ? setTimeout(() => {
      if (attempted.current !== stage) void prepare();
    }, 0) : undefined;
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, [automatic, enabled, prepare, stage]);
  return (
    <div className="ads-box">
      <h3>AdsPower · Perfil {o.profileNo}</h3>
      {step === "goals" && (
        <p>
          O script reutiliza ou cria as conversões de compra e visualização. Isso pode alterar as metas padrão da conta.
        </p>
      )}
      {campaign && (
        <p>
          Ao executar o script no Google Ads, você cria uma campanha pausada de vídeo no YouTube para {o.country},
          com foco em maximizar conversões em {o.page?.link}. Após ativação, a média será de R$ {dailyBudget} por
          dia, com gasto diário de até R$ {dailyBudget * 2}.
        </p>
      )}
      {declared && <input type="hidden" name="commercial" value="on" />}
      {campaign && !declared && (
        <label className="ads-check">
          <input
            type="checkbox"
            name="commercial"
            required
            disabled={busy}
            checked={commercial}
            onChange={(e) => {
              setCheckedFor(e.target.checked ? key : "");
              setResult(undefined);
            }}
          />
          O anúncio é comercial e não contém propaganda política da União Europeia.
        </label>
      )}
      {busy ? (
        <p role="status">
          {step === "billing" ? "Conferindo a conta no AdsPower…" : "Conferindo a conta e preparando o script…"}
        </p>
      ) : !script && (
        <button type="button" disabled={!enabled} className="btn gap-2" onClick={() => void prepare()}>
          {error ? "Tentar novamente" : step === "billing" ? "Conferir no AdsPower" : "Abrir Scripts e preparar código"}
          <ArrowUpRight size={15} />
        </button>
      )}
      {error && (
        <p role="alert" className="text-red text-sm">
          {error}
        </p>
      )}
      {script && (
        <>
          <p>Na aba Scripts, clique em +, crie um script, cole o código, autorize e execute uma vez. A prévia não gera comprovante.</p>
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
          {automatic ? "Cole o resultado para avançar automaticamente" : "Resultado da execução"}
          <textarea
            key={key}
            name="receipt"
            required
            className="input"
            rows={2}
            maxLength={1500}
            onInput={(event) => {
              if (!automatic || !enabled || busy || error || (event.nativeEvent as InputEvent).inputType !== "insertFromPaste")
                return;
              const field = event.currentTarget;
              if (matchesReceipt(field.value, id, expected, step)) field.form?.requestSubmit();
            }}
            placeholder="Cole somente a linha ONERUNDRED: dos registros do Google Ads."
          />
        </label>
      )}
    </div>
  );
}
