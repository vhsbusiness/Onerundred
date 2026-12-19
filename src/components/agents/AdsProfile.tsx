"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { notify } from "@/components/ui/ConfirmProvider";
import { ADS_ENDPOINT, dailyBudget, type AdsView } from "@/lib/ads-types";
import { trackRequest } from "./agent-requests";
import { http } from "@/lib/client";

export function openProfile(profileNo: string, expected: string) {
  return trackRequest({ agent: "ads" }, async () => {
    // A verificação no Mac não depende do serviço de avisos. Só enviamos
    // o identificador temporário criado pelo servidor, sem dados do perfil.
    const path = "/api/agentes/atividade";
    const activity = http.post<{ id: string }>(path, { action: "start" }).catch(() => null);
    try {
      return await checkProfile(profileNo, expected);
    } finally {
      void activity.then(lease => {
        if (lease) return http.post(path, { action: "end", id: lease.id });
      }).catch(() => undefined);
    }
  });
}

const localOptions = {
  method: "POST",
  mode: "cors",
  cache: "no-store",
  credentials: "omit",
  redirect: "error",
  headers: { "Content-Type": "application/json", "X-Onerundred-Local": "1" },
} as const;

async function checkProfile(profileNo: string, expected: string) {
  let response: Response;
  try {
    response = await fetch("http://127.0.0.1:3218/open", {
      ...localOptions,
      body: JSON.stringify({ profileNo }),
      signal: AbortSignal.timeout(120_000),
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

type Run = { cardId: string; profileNo: string; customerId: string };
type ProfileStep = "goals" | "campaign" | "billing" | "activate";

type Recovery = { pending?: boolean; message?: string; version?: string; retryAfterMs?: number };

async function dispatch(binding: Run, version: string, commercial: boolean): Promise<Recovery> {
  const response = await http.post<Run & { ticket: string }>(ADS_ENDPOINT, {
    action: "prepareRun", ...binding, version, ...(commercial && { commercial: true }),
  });
  const { ticket, cardId, profileNo, customerId } = response;
  if (
    typeof ticket !== "string" || !ticket || cardId !== binding.cardId ||
    profileNo !== binding.profileNo || customerId !== binding.customerId
  ) throw new Error("A autorização recebida não corresponde à ordem. Reabra o cartão.");

  // A reserva pertence à ordem. Fechar o cartão não cancela a execução no Mac.
  const request = { ticket, cardId, profileNo, customerId };
  let code = "uncertain";
  try {
    const local = await fetch("http://127.0.0.1:3218/execute", {
      ...localOptions,
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(18 * 60_000),
    });
    const data = await local.json();
    if (local.ok && data.opened === true && data.submitted === true &&
        data.profileNo === profileNo && data.customerId === customerId) return { pending: true };
    if (!local.ok && ["busy", "unavailable", "identity", "editor", "authorization", "invalid"].includes(data.code))
      code = data.code;
  } catch {
    // Só o servidor pode afirmar que a execução ainda não começou.
  }
  return http.post<Recovery>(ADS_ENDPOINT, { action: "connectorFailed", ...request, code })
    .catch(() => ({ pending: true }));
}

// A retomada pertence à mesma aba, mesmo se o cartão for fechado. Cada nova
// reserva exige a versão devolvida pelo servidor e invalida o ticket anterior.
async function execute(binding: Run, version: string, commercial: boolean, waiting: () => void) {
  for (;;) {
    const recovery = await dispatch(binding, version, commercial);
    if (recovery.pending) return;
    if (!recovery.version || !recovery.retryAfterMs || recovery.retryAfterMs < 1)
      throw new Error(recovery.message || "Confira o estado do perfil no AdsPower.");
    waiting();
    version = recovery.version;
    await new Promise(resolve => setTimeout(resolve, recovery.retryAfterMs));
  }
}

export function ProfileAction({ view, step }: { view: AdsView; step: ProfileStep }) {
  const { order: o, status, version } = view;
  const { profileNo, customerId, id } = o;
  const stage = [id, step, profileNo, customerId].join("/");
  const key = stage + "/" + version;
  const [checkedFor, setCheckedFor] = useState("");
  const declaration = step === "campaign" && !o.commercial;
  const commercial = step === "goals" || (declaration && checkedFor === key);
  const enabled = status === "ads" && !!profileNo && /^\d{10}$/.test(customerId) && (!declaration || commercial);
  const automatic = !o.executionError && (step === "activate" ||
    (o.automatic && o.executionRequested && (step === "goals" || (step === "campaign" && !declaration))));
  const [result, setResult] = useState<{ busy?: boolean; retrying?: boolean; submitted?: boolean; error?: string }>({});
  const attempted = useRef("");
  const pending = useRef(false);

  const prepare = useCallback(async () => {
    if (!enabled || !profileNo || pending.current) return;
    pending.current = true;
    attempted.current = key;
    setResult({ busy: true });
    try {
      if (step === "billing") {
        await openProfile(profileNo, customerId);
        setResult({});
        notify("Conta conferida no perfil " + profileNo);
      } else {
        await execute({ cardId: id, profileNo, customerId }, version, commercial, () => setResult({ busy: true, retrying: true }));
        setResult({ submitted: true });
      }
    } catch (err) {
      setResult({ error: err instanceof Error ? err.message : "Confira a conta no AdsPower." });
    } finally {
      pending.current = false;
    }
  }, [enabled, profileNo, key, customerId, step, id, version, commercial]);

  useEffect(() => {
    if (!automatic || !enabled || attempted.current === key || pending.current) return;
    const timer = setTimeout(() => {
      if (attempted.current !== key) void prepare();
    }, Math.max(0, (o.retryAt ?? 0) - Date.now()));
    return () => clearTimeout(timer);
  }, [automatic, enabled, prepare, key, o.retryAt]);

  const checking = step === "billing";
  const busy = result.busy || (!checking && (status === "adsBusy" || status === "adsQueued" ||
    (automatic && enabled && !result.error)));
  const submitted = result.submitted && !o.executionError;
  return (
    <div className="ads-box">
      <h3>AdsPower · Perfil {profileNo}</h3>
      {step === "goals" && (
        <p>
          O agente usa os botões do Google Ads para conferir o site {o.page?.link}. Compra é primária e PageView é secundária. Só a PageView é enviada ao Easefy.{" "}
          {o.autoActivate && <>Após instalar o PageView, ele ativa a campanha com média de R$ {dailyBudget}/dia. </>}
          As metas padrão da conta podem mudar.
        </p>
      )}
      {step === "campaign" && (
        <p>
          O agente cria a campanha de vídeo para {o.country}, com foco em conversões em {o.page?.link}.
          Após a ativação, a média será de R$ {dailyBudget} por dia.
        </p>
      )}
      {step === "activate" && <p>{o.autoActivate ? "Ativação automática" : "Você autorizou a ativação"} por R$ {dailyBudget}/dia em média.</p>}
      {declaration && (
        <label className="ads-check">
          <input
            type="checkbox"
            required
            name="commercial"
            disabled={busy || submitted}
            checked={commercial}
            onChange={(e) => setCheckedFor(e.target.checked ? key : "")}
          />
          O anúncio é comercial e não contém propaganda política da União Europeia.
        </label>
      )}
      {busy || submitted ? (
        <p role="status">
          {checking ? "Conferindo a conta no AdsPower…" : result.retrying && status === "ads"
            ? "Aguardando o AdsPower no Mac. O agente tentará novamente sozinho." : submitted
            ? "Aguardando confirmação do Google Ads…"
            : "Executando pelos botões do Google Ads no AdsPower. Você pode fechar este cartão."}
        </p>
      ) : (
        <button type="button" disabled={!enabled} className="btn gap-2" onClick={() => void prepare()}>
          {checking ? "Conferir no AdsPower" : step === "activate" ? "Retomar ativação"
            : result.error || o.executionError ? "Tentar novamente" : o.autoActivate ? "Retomar no Google Ads" : "Criar campanha pausada"}
          {checking && <ArrowUpRight size={15} />}
        </button>
      )}
      {result.error && !o.executionError && !busy && <p role="alert" className="text-red text-sm">{result.error}</p>}
    </div>
  );
}
