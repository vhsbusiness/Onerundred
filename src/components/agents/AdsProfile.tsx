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

type Run = { cardId: string; profileNo: string; customerId: string };
type ProfileStep = "goals" | "campaign" | "billing" | "activate";

async function execute(binding: Run, version: string, commercial: boolean) {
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
  try {
    const local = await fetch("http://127.0.0.1:3218/execute", {
      ...localOptions,
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(360_000),
    });
    const data = await local.json();
    if (!local.ok || data.opened !== true || data.submitted !== true ||
        data.profileNo !== profileNo || data.customerId !== customerId) throw new Error();
  } catch {
    await http.post(ADS_ENDPOINT, { action: "connectorFailed", ...request }).catch(() => undefined);
    throw new Error("O conector não confirmou o envio. Confira o AdsPower e a autorização do Google no Mac antes de tentar de novo.");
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
  const [result, setResult] = useState<{ busy?: boolean; submitted?: boolean; error?: string }>({});
  const attempted = useRef("");
  const pending = useRef(false);

  const prepare = useCallback(async () => {
    if (!enabled || !profileNo || pending.current) return;
    pending.current = true;
    attempted.current = stage;
    setResult({ busy: true });
    try {
      if (step === "billing") {
        await openProfile(profileNo, customerId);
        setResult({});
        notify("Conta conferida no perfil " + profileNo);
      } else {
        await execute({ cardId: id, profileNo, customerId }, version, commercial);
        setResult({ submitted: true });
      }
    } catch (err) {
      setResult({ error: err instanceof Error ? err.message : "Confira a conta no AdsPower." });
    } finally {
      pending.current = false;
    }
  }, [enabled, profileNo, stage, customerId, step, id, version, commercial]);

  useEffect(() => {
    if (!automatic || !enabled || attempted.current === stage) return;
    // O ref também evita repetir a ordem na segunda montagem do StrictMode.
    const timer = setTimeout(() => {
      if (attempted.current !== stage) void prepare();
    }, 0);
    return () => clearTimeout(timer);
  }, [automatic, enabled, prepare, stage]);

  const checking = step === "billing";
  const busy = result.busy || (!checking && (status === "adsBusy" || status === "adsQueued"));
  const submitted = result.submitted && !o.executionError;
  return (
    <div className="ads-box">
      <h3>AdsPower · Perfil {profileNo}</h3>
      {step === "goals" && (
        <p>
          O agente configura as conversões de compra e visualização e cria a campanha pausada.
          As metas padrão da conta podem mudar.
        </p>
      )}
      {step === "campaign" && (
        <p>
          O agente cria a campanha de vídeo pausada para {o.country}, com foco em conversões em {o.page?.link}.
          Após a ativação, a média será de R$ {dailyBudget} por dia.
        </p>
      )}
      {step === "activate" && <p>Você autorizou a ativação por R$ {dailyBudget}/dia em média.</p>}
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
          {checking ? "Conferindo a conta no AdsPower…" : submitted
            ? "Aguardando confirmação do Google Ads…"
            : "Executando no AdsPower. Se o Google pedir autorização, confirme no perfil. Você pode fechar este cartão."}
        </p>
      ) : (
        <button type="button" disabled={!enabled} className="btn gap-2" onClick={() => void prepare()}>
          {checking ? "Conferir no AdsPower" : step === "activate" ? "Retomar ativação"
            : result.error || o.executionError ? "Tentar novamente" : "Criar campanha pausada"}
          {checking && <ArrowUpRight size={15} />}
        </button>
      )}
      {result.error && <p role="alert" className="text-red text-sm">{result.error}</p>}
    </div>
  );
}
