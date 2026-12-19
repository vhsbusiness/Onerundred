import { adsCard, adsSteps, nextStep, orderSteps, type AdsOrder } from "./ads-types";
import { validColorPlan, type AgentOverview, type AgentStatus } from "./agent-types";

type Task = AgentOverview["tasks"][number];
export type AgentRequest = { agent: "ads" } | { agent: "colors"; cardId: string };
export type Activity = {
  state: "working" | "queued" | "waiting" | "external" | "issue" | "draft" | "ready" | "done" | "offline";
  stage: string;
};

const offers: Record<string, Activity> = {
  draft: { state: "draft", stage: "Dados da oferta" },
  queued: { state: "queued", stage: "Preparação da oferta" },
  running: { state: "working", stage: "Criando rascunho no Easefy" },
  waiting: { state: "waiting", stage: "Etapa no seu quadro" },
  review: { state: "waiting", stage: "Confirmar geração das imagens" },
  generating: { state: "working", stage: "Geração das imagens no Easefy" },
  attention: { state: "issue", stage: "Conferir imagens no Easefy" },
  uncertain: { state: "issue", stage: "Conferir rascunho no Easefy" },
  error: { state: "issue", stage: "Revisar a oferta" },
  done: { state: "done", stage: "Oferta pronta" },
};

// O conector agenda em até 30 s. Damos margem ao temporizador de uma aba
// em segundo plano, sem manter a ordem ativa para sempre se o Mac desconectar.
const retryWindow = 60_000;
export function pendingAdsRetry(order: AdsOrder | null, now = Date.now()) {
  if (!order || order.executionError || order.campaign || order.automatic === false) return false;
  const { retryAt } = order;
  return typeof retryAt === "number" && Number.isSafeInteger(retryAt) &&
    retryAt > now - retryWindow && retryAt <= now + retryWindow;
}

function adsActivity(status: AgentStatus, order: AdsOrder): Activity {
  if (status === "done") return { state: "done", stage: order.campaign?.status === "ENABLED" ? "Campanha ativada no Google Ads" : "Campanha criada e pausada" };
  const step = Array.isArray(order.complete) && nextStep(order);
  if (!step) return { state: "issue", stage: "Conferir ordem" };
  const steps = orderSteps(order);
  const prefix = "Etapa " + (steps.indexOf(step) + 1) + " de " + steps.length + " · ";
  const mp4 = step === "video" && order.profileNo && !order.mp4Ready && !order.videoId;
  const stage = prefix + (mp4 ? "Geração do MP4" : adsSteps[step]);
  if (status === "adsBusy") return { state: "working", stage };
  if (status === "adsQueued") return { state: "queued", stage };
  if (order.poll === step) return { state: "external", stage };
  if (status === "ads" && pendingAdsRetry(order))
    return { state: "external", stage: stage + " · Retomando no AdsPower" };
  if (
    status !== "ads" || order.executionError || order.retryAt || ("run" in order && !!order.run) ||
    (step === "channel" && (order.channelBlocked || !order.channelTask)) ||
    (step === "video" && !order.mp4Ready && !order.videoId && (order.uploadPending || order.videoFailure)) ||
    (order.automatic && ["page", "dns", "publish"].includes(step))
  ) return { state: "issue", stage };
  return { state: "waiting", stage };
}

// Decodifique as opções apenas no servidor. O resumo nunca devolve o roteiro, conta ou anexos.
export function activityFor(id: string, status: AgentStatus, options: string) {
  let data;
  try {
    data = JSON.parse(options || "{}") ?? {};
  } catch {
    data = {};
  }
  if (adsCard(id)) return { activity: adsActivity(status, data) };
  return {
    activity: offers[status] ?? offers.error,
    hasColors: Array.isArray(data.imageIds) && validColorPlan(data.colors, data.imageIds, data.giftId),
  };
}

// Entre consultas automáticas o serviço continua trabalhando, mesmo sem uma chamada em curso.
export function isAgentActive({ activity }: Task) {
  return activity.state === "working" || activity.state === "external";
}

const priority = { working: 0, external: 1, issue: 2, waiting: 3, queued: 4, draft: 5, ready: 6, done: 7, offline: 8 };

export function agentPanels(tasks: Task[], requests: readonly AgentRequest[], offline: boolean) {
  const colors: Task[] = [];
  const offers: Task[] = [];
  const ads: Task[] = [];
  for (const task of tasks) {
    if (adsCard(task.id)) {
      ads.push(task);
      continue;
    }
    offers.push(task);
    const analyzing = requests.some(r => r.agent === "colors" && r.cardId === task.id);
    if (analyzing || task.hasColors || task.status === "draft" || task.status === "error") {
      const activity: Activity = analyzing
        ? { state: "working", stage: "Analisando cores e posições" }
        : task.hasColors
          ? { state: "ready", stage: "Cores e posições salvas" }
          : { state: "draft", stage: "Conferir fotos e brinde" };
      colors.push({ ...task, activity, message: "" });
    }
  }
  function workingNow(list: Task[]) {
    list.sort((a, b) => priority[a.activity.state] - priority[b.activity.state]);
    return !offline && list.some(isAgentActive);
  }
  const working = {
    offers: workingNow(offers),
    colors: workingNow(colors) || (!offline && requests.some(r => r.agent === "colors")),
    ads: workingNow(ads) || (!offline && requests.some(r => r.agent === "ads")),
  };
  return { colors, offers, ads, working };
}
