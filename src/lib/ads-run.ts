import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { agentOwner } from "./agent-board";
import { noteAgentWork } from "./agent-idle";
import { assertDomain } from "./ads-domains";
import { getAds } from "./ads-jobs";
import { easePage, installPageView } from "./ads-page";
import { recordStep, type Input } from "./ads-plan";
import { automaticCampaignPlan } from "./ads-button-plan";
import { adsSteps, dailyBudget, nextStep, type AdsOrder, type AdsStep } from "./ads-types";
import { ApiError } from "./errors";
import { prisma } from "./db";
import { todayKey } from "./time";

type Phase = "connector" | "checking" | "installing" | "running";
type Stage = "both" | "campaign" | "activate";
type Run = { stage: Stage; phase: Phase; key: string; buttons?: boolean; installed?: boolean };
type PrivateOrder = AdsOrder & { idleFailure?: string; run?: Run; pageViewTag?: { conversionId: string; label: string } };
const secret = () => randomBytes(32).toString("base64url");
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const invalid = () => new ApiError(409, "A execução mudou ou expirou. Confira a etapa da ordem.");
const denied = () => new ApiError(403, "Autorização inválida ou expirada.");
const task = (userId: string, cardId: string) => ({
  cardId, card: { archivedAt: null, list: { board: agentOwner(userId) } },
});
const later = (date: Date) => new Date(Math.max(Date.now(), date.getTime() + 1));
const numeric = (v: unknown): v is string => typeof v === "string" && /^[1-9]\d{0,18}$/.test(v);
function binding(order: AdsOrder) {
  return { cardId: order.id, customerId: order.customerId, profileNo: order.profileNo };
}
function autoActivation(o: AdsOrder) {
  return o.autoActivate === true && o.automatic === true && o.activationFlow === true &&
    o.commercial === true && !o.activationApproval && dailyBudget === 30;
}
function stageFor(o: AdsOrder): Stage {
  if (!o.profileNo || !/^\d{10}$/.test(o.customerId) || !o.videoId || !o.page?.link ||
      o.videoSource !== "manual" || !o.complete.includes("channel") || !o.complete.includes("video") ||
      o.page.link !== "https://" + o.domain + "/store") throw invalid();
  const step = nextStep(o);
  if (step === "goals" && !o.campaign) return "both";
  if (step === "campaign" && !o.campaign && (o.complete.includes("billing") || (o.activationFlow && o.pageViewInstalled))) return "campaign";
  if (step === "activate" && o.activationFlow && o.commercial && o.pageViewInstalled &&
      o.campaign?.status === "PAUSED" && o.complete.includes("campaign") && o.complete.includes("goals") &&
      (autoActivation(o) || (o.activationApproval?.campaignId === o.campaign.id &&
        o.activationApproval.dailyBudget === dailyBudget && o.complete.includes("billing")))) return "activate";
  throw invalid();
}

// A sessão do administrador cria uma única reserva vinculada à versão exibida.
// O cliente recebe somente a primeira credencial. O plano só é enviado ao perfil conferido.
export async function prepareRun(userId: string, input: Input) {
  if (typeof input.cardId !== "string") throw invalid();
  const { order, status, version } = await getAds(userId, input.cardId, true);
  if (status !== "ads" || version !== input.version || order.id !== input.cardId ||
      input.customerId !== order.customerId || input.profileNo !== order.profileNo) throw invalid();
  const stage = stageFor(order);
  if (!order.commercial && input.commercial !== true)
    throw new ApiError(400, "Confirme a declaração de anúncio comercial.");
  await assertDomain(userId, order);
  const ticket = secret();
  const o: PrivateOrder = {
    ...order, commercial: true, executionRequested: true,
    ...(stage === "both" && { activationFlow: true }),
    run: { phase: "connector", stage, key: digest(ticket) },
  };
  delete o.executionError;
  delete o.retryAt;
  const updatedAt = new Date(version);
  const saved = await prisma.agentJob.updateMany({
    where: { ...task(userId, o.id), status: "ads", updatedAt },
    data: {
      status: "adsBusy", options: JSON.stringify(o), updatedAt: later(updatedAt),
      message: "Conferindo a conta no AdsPower · Perfil " + o.profileNo,
    },
  });
  if (!saved.count) throw invalid();
  return { ...binding(o), ticket };
}

async function findRun(input: Input, key: string) {
  if (typeof input.cardId !== "string" || !/^ads-[\w-]{1,120}$/.test(input.cardId)) throw denied();
  const job = await prisma.agentJob.findFirst({
    where: {
      cardId: input.cardId, status: "adsBusy",
      card: { archivedAt: null, list: { board: { type: "agents", user: { active: true, role: "admin" } } } },
    },
    select: { options: true, updatedAt: true, card: { select: { list: { select: { board: { select: { userId: true } } } } } } },
  });
  if (!job || Date.now() - job.updatedAt.getTime() >= 9 * 60_000) throw denied();
  const userId = job.card.list.board.userId;
  const order: PrivateOrder = JSON.parse(job.options);
  const run = order.run;
  if (!run || order.id !== input.cardId || order.profileNo !== input.profileNo ||
      order.customerId !== input.customerId || run.key !== key)
    throw denied();
  const where = { ...task(userId, order.id), status: "adsBusy", updatedAt: job.updatedAt };
  return { order, run, where, userId };
}

type Session = Awaited<ReturnType<typeof findRun>>;
async function transition({ where, order }: Session, message: string, status = "adsBusy") {
  const updatedAt = later(where.updatedAt);
  const saved = await prisma.agentJob.updateMany({
    where, data: { status, message, options: JSON.stringify(order), updatedAt },
  });
  if (saved.count !== 1) throw invalid();
  return updatedAt.toISOString();
}

// A primeira tentativa já armou o aviso global. Uma retentativa só o rearma
// quando o resultado muda, sem consumir o aviso de outra ordem em paralelo.
function changedResult(o: PrivateOrder, failure?: string) {
  const previous = o.idleFailure;
  if (failure) o.idleFailure = todayKey() + ":" + failure;
  else delete o.idleFailure;
  return !!previous && previous !== o.idleFailure;
}

async function stop(session: Session, message: string, code?: string) {
  const notify = session.run.buttons && changedResult(session.order, code && session.run.stage + ":" + code);
  delete session.order.run;
  session.order.executionError = true;
  await transition(session, message, "ads");
  if (notify) await noteAgentWork(session.userId);
  return { ok: true };
}

export async function connectorFailed(userId: string, input: Input) {
  if (typeof input.ticket !== "string" || !/^[\w-]{43}$/.test(input.ticket)) throw denied();
  const current = await findRun(input, digest(input.ticket));
  // Uma desconexão local nunca invalida uma execução já iniciada.
  if (current.userId !== userId || current.run.phase !== "connector") throw denied();
  const { order: o, run } = current;
  const code = input.code;
  const transient = run.phase === "connector" && (code === "busy" || code === "unavailable" || code === "uncertain");
  const beforeClick = code === "editor";
  if (o.automatic && run.stage !== "activate" && !o.campaign &&
      (transient || (beforeClick && (o.connectorRetries ?? 0) < 2))) {
    if (beforeClick) o.connectorRetries = (o.connectorRetries ?? 0) + 1;
    const retryAfterMs = code === "busy" ? 5000 : beforeClick ? 12_000 : 30_000;
    o.retryAt = Date.now() + retryAfterMs;
    delete o.run;
    const version = await transition(current, beforeClick
      ? "A tela do Google Ads não abriu. Tentando novamente…"
      : "Aguardando o conector e o AdsPower no Mac. A retomada é automática.", "ads");
    return { version, retryAfterMs };
  }
  const message = code === "identity" ? "Confira a conta selecionada no perfil. A conta da ordem não foi confirmada."
    : code === "authorization" ? "O Google Ads pediu uma verificação no perfil da ordem."
    : code === "editor" ? "A tela do Google Ads não ficou disponível no perfil."
    : "Não foi possível validar o pedido no conector. Confira o perfil no AdsPower.";
  await stop(current, message);
  return { message };
}

async function start(session: Session) {
  const { order: o, run, userId } = session;
  if (stageFor(o) !== run.stage || !o.commercial) throw invalid();
  await assertDomain(userId, o);
  const { page, logo } = await easePage(o, "get");
  if (!page.link || page.link !== o.page?.link) throw invalid();
  const plan = { ...automaticCampaignPlan(o, logo), autoActivate: autoActivation(o), dailyBudget };
  const runToken = secret();
  o.run = { key: digest(runToken), phase: "running", buttons: true, stage: run.stage };
  const activating = run.stage === "activate";
  if (activating && (!o.pageViewTag || (!autoActivation(o) && !o.activationApproval))) throw invalid();
  await transition(session, activating ? "Ativando a campanha autorizada no Google Ads." :
    "Conferindo as conversões pelos botões do Google Ads.");
  // A reserva local ainda não configura atividade. O plano validado inicia o trabalho.
  if (!o.idleFailure) await noteAgentWork(userId);
  return {
    orderId: o.id, customerId: o.customerId, profileNo: o.profileNo, stage: run.stage, runToken,
    plan: activating ? {
      ...plan, campaignId: o.campaign!.id,
      pageViewConversionId: o.pageViewTag!.conversionId, pageViewLabel: o.pageViewTag!.label,
    } : plan,
  };
}

// Salva o ID da campanha antes da chamada ao Easefy. Uma nova tentativa de instalar
// a tag não passa pelo conector e nunca cria outra campanha.
async function applyTag(userId: string, o: PrivateOrder, updatedAt: Date, continueRun = false) {
  const where = { ...task(userId, o.id), updatedAt, status: "adsBusy" };
  let message: string;
  let activation;
  try {
    await assertDomain(userId, o);
    if (!o.pageViewTag) throw invalid();
    if (!o.pageViewInstalled) await installPageView(o, o.pageViewTag);
    o.pageViewInstalled = true;
    delete o.executionError;
    message = "Campanha pausada e PageView configurado no Easefy. Confira pagamento e tags antes de ativar.";
    if (autoActivation(o) && o.campaign && stageFor(o) === "activate") {
      message = "PageView instalado no Easefy. Ativando a campanha no Google Ads.";
      if (continueRun) {
        const runToken = secret();
        o.run = { phase: "running", buttons: true, stage: "activate", key: digest(runToken) };
        activation = {
          runToken, campaignId: o.campaign.id, customerId: o.customerId, orderId: o.id,
          dailyBudget, pageViewConversionId: o.pageViewTag.conversionId, pageViewLabel: o.pageViewTag.label,
        };
      }
    }
  } catch {
    o.executionError = true;
    message = "Campanha pausada. O Easefy não confirmou o PageView. Tente novamente apenas a configuração da página.";
  }
  const notify = changedResult(o, o.executionError ? "tag:EASEFY" : undefined);
  const saved = await prisma.agentJob.updateMany({
    where, data: { status: activation ? "adsBusy" : "ads", message, options: JSON.stringify(o), updatedAt: later(updatedAt) },
  });
  if (!saved.count) throw invalid();
  if (notify) await noteAgentWork(userId);
  return activation;
}

export async function retryPageView(userId: string, input: Input) {
  if (typeof input.cardId !== "string") throw invalid();
  const where = { ...task(userId, input.cardId), status: "ads" };
  const job = await prisma.agentJob.findFirst({ where, select: { options: true, updatedAt: true } });
  if (!job || job.updatedAt.toISOString() !== input.version) throw invalid();
  const o: PrivateOrder = JSON.parse(job.options);
  if (o.id !== input.cardId || !o.pageViewTag || o.pageViewInstalled || o.campaign?.status !== "PAUSED") throw invalid();
  const lock = later(job.updatedAt);
  const saved = await prisma.agentJob.updateMany({
    where: { ...where, updatedAt: job.updatedAt },
    data: { status: "adsBusy", message: "Configurando o PageView no Easefy.", updatedAt: lock },
  });
  if (!saved.count) throw invalid();
  if (!o.idleFailure) await noteAgentWork(userId);
  await applyTag(userId, o, lock);
  return getAds(userId, o.id);
}

async function finish(session: Session, input: Input) {
  const { userId, order: o, run, where } = session;
  const { purchase, pageView, campaignId, pageViewConversionId, pageViewLabel } = input;
  const activate = run.stage === "activate";
  const direct = !activate && input.status === "ENABLED" && run.installed && autoActivation(o) && o.pageViewInstalled;
  if (stageFor(o) !== run.stage || !numeric(purchase) || !numeric(pageView) || purchase === pageView ||
      !numeric(campaignId) || input.status !== (activate || direct ? "ENABLED" : "PAUSED") ||
      (activate && o.campaign?.id !== campaignId) ||
      (run.stage !== "both" && (o.purchase !== purchase || o.pageView !== pageView))) throw invalid();
  if (!activate) {
    if (typeof pageViewConversionId !== "string" || !/^[1-9]\d{0,18}$/.test(pageViewConversionId) ||
        typeof pageViewLabel !== "string" || !/^[A-Za-z0-9_-]{1,60}$/.test(pageViewLabel)) throw invalid();
    if (run.installed && (o.pageViewTag?.conversionId !== pageViewConversionId || o.pageViewTag.label !== pageViewLabel)) throw invalid();
    o.pageViewTag = { conversionId: pageViewConversionId, label: pageViewLabel };
  }
  const notify = changedResult(o);
  delete o.run;
  delete o.connectorRetries;
  delete o.executionError;
  o.purchase = purchase;
  o.pageView = pageView;
  o.campaign = { id: campaignId, status: activate || direct ? "ENABLED" : "PAUSED", url: "https://ads.google.com/aw/campaigns?campaignId=" + campaignId };
  const steps: AdsStep[] = activate ? ["activate"] : run.stage === "both" ? ["goals", "campaign"] : ["campaign"];
  // Conferências de cobrança anteriores à criação não autorizam ativação.
  if (run.stage === "campaign") {
    o.activationFlow = true;
    o.complete = o.complete.filter(step => step !== "billing");
  }
  if (direct) steps.push("activate");
  const done = !!(activate || direct);
  const message = done ? "Campanha ativada no Google Ads." : "Campanha criada em pausa. Configurando PageView no Easefy.";
  const updatedAt = later(where.updatedAt);
  await prisma.$transaction(async tx => {
    const saved = await tx.agentJob.updateMany({
      where, data: { updatedAt, message, status: done ? "done" : "adsBusy", url: o.campaign!.url },
    });
    if (!saved.count) throw invalid();
    for (const step of steps) {
      o.complete.push(step);
      await recordStep(tx, userId, o, step);
      await tx.agentEvent.create({ data: { jobId: o.id, message: adsSteps[step] + " · Google Ads" } });
    }
    await tx.agentJob.update({ where: { cardId: o.id }, data: { options: JSON.stringify(o), updatedAt } });
    if (done) {
      const list = await tx.list.findFirstOrThrow({ where: { kind: "done", board: agentOwner(userId) } });
      const last = await tx.card.aggregate({ where: { listId: list.id }, _max: { position: true } });
      await tx.card.update({ where: { id: o.id }, data: { listId: list.id, position: (last._max.position ?? -1) + 1, completedAt: new Date() } });
    }
  });
  if (notify) await noteAgentWork(userId);
  if (!done) {
    const activation = await applyTag(userId, o, updatedAt, run.stage === "both" || run.installed === true);
    if (activation) return { ok: true, activation };
  }
  return { ok: true };
}

const notices = {
  ACCOUNT: "conta selecionada no AdsPower",
  GOALS: "resumo de conversões",
  SITE: "página publicada do Easefy no Google Ads",
  PURCHASE: "compra primária no Google Ads",
  PAGEVIEW: "PageView secundária no Google Ads",
  PAGEVIEW_TAG: "ID e rótulo da PageView",
  EASEFY: "instalação da PageView no Easefy",
  CAMPAIGN: "campanha de vídeo no Google Ads",
  COUNTRY: "segmentação por país",
  BUDGET: "orçamento diário em reais",
  VIDEO: "vídeo do YouTube",
  LOGO: "logo da página",
  COPY: "textos do anúncio",
  REVIEW: "revisão dos dados da campanha",
  PUBLISH: "publicação da campanha",
  ACTIVATE: "ativação da campanha",
} as const;
function description(value: unknown) {
  return typeof value === "string" && Object.hasOwn(notices, value)
    ? notices[value as keyof typeof notices] : undefined;
}
function tagData(input: Input) {
  const { purchase, pageView, pageViewConversionId: conversionId, pageViewLabel: label } = input;
  if (!numeric(purchase) || !numeric(pageView) || purchase === pageView || !numeric(conversionId) ||
      typeof label !== "string" || !/^[A-Za-z0-9_-]{1,60}$/.test(label)) throw invalid();
  return { purchase, pageView, conversionId, label };
}

// O Google pode publicar uma campanha ativa no último botão. Antes de habilitar
// esse caminho, confira as metas e grave apenas a tag da PageView no Easefy.
async function saveGoals(session: Session, input: Input) {
  const { order: o, run, userId, where } = session;
  if (run.stage === "activate" || run.installed || stageFor(o) !== run.stage || o.campaign) throw invalid();
  const { purchase, pageView, conversionId, label } = tagData(input);
  if ((o.purchase && o.purchase !== purchase) || (o.pageView && o.pageView !== pageView) ||
      (o.pageViewTag && (o.pageViewTag.label !== label || o.pageViewTag.conversionId !== conversionId))) throw invalid();
  await assertDomain(userId, o);
  run.phase = "installing";
  where.updatedAt = new Date(await transition(session, "Instalando a PageView no Easefy."));
  try {
    await installPageView(o, { conversionId, label });
  } catch {
    await stop(session, "O Easefy não confirmou a PageView. A publicação da campanha não foi liberada.", "EASEFY");
    throw invalid();
  }
  o.purchase = purchase;
  o.pageView = pageView;
  o.pageViewTag = { conversionId, label };
  o.pageViewInstalled = true;
  o.activationFlow = true;
  run.installed = true;
  run.phase = "running";
  run.stage = "campaign";
  const first = !o.complete.includes("goals");
  // A campanha também reconfere metas antigas. Isso não resolve uma falha do anúncio.
  const notify = (first || o.idleFailure?.endsWith(":EASEFY")) && changedResult(o);
  if (first) o.complete.push("goals");
  await prisma.$transaction(async tx => {
    const saved = await tx.agentJob.updateMany({ where, data: {
      updatedAt: later(where.updatedAt), options: JSON.stringify(o),
      message: "Compra primária e PageView secundária conferidas. PageView instalada no Easefy.",
    }});
    if (!saved.count) throw invalid();
    if (first) {
      await recordStep(tx, userId, o, "goals");
      await tx.agentEvent.create({data:{jobId:o.id,message:"Conversões conferidas · PageView no Easefy"}});
    }
  });
  if (notify) await noteAgentWork(userId);
  return { ok: true, installed: true, autoActivate: autoActivation(o) };
}

// O conector recebe dados de formulário. As chaves são de uso único por etapa.
export async function executeRun(input: Input, authorization: string | null) {
  const action = input.action;
  const token = action === "buttonsStart" ? input.ticket : input.runToken;
  if (typeof token !== "string" || !/^[\w-]{43}$/.test(token) || authorization !== "Bearer " + token) throw denied();
  const session = await findRun(input, digest(token));
  const { run } = session;
  if (action === "buttonsStart" && run.phase === "connector") {
    run.phase = "checking";
    session.where.updatedAt = new Date(await transition(session, "Conferindo a página e os dados da campanha."));
    try {
      return await start(session);
    } catch (err) {
      await stop(session, "Confira a página publicada, a conta e os dados da campanha antes de tentar novamente.").catch(() => undefined);
      throw err;
    }
  }
  if (run.phase !== "running" || !run.buttons) throw denied();
  if (action === "buttonsProgress") {
    const step = description(input.step);
    if (!step) throw invalid();
    await transition(session, input.waiting === true
      ? "Aguardando o Google Ads · " + step + ". Vou continuar assim que a tela carregar."
      : "Google Ads · Conferindo " + step + ".");
    return { ok: true };
  }
  if (action === "buttonsGoals") return saveGoals(session, input);
  if (action === "failed") {
    if (input.failureCode === "PAGEVIEW_LOCKED" && run.stage === "both")
      return stop(session, "O Google Ads desabilitou a opção Secundária para o PageView. A conversão não foi salva como Principal. A campanha aguarda a configuração da meta.", "PAGEVIEW");
    const step = description(input.failureCode);
    return stop(session, step ? "O Google Ads não confirmou esta etapa · " + step + ". Confira a tela do perfil antes de retomar."
      : "O Google Ads não confirmou a operação. Confira a conta e o resultado antes de tentar novamente.",
      step ? String(input.failureCode) : undefined);
  }
  if (action === "finish") return finish(session, input);
  throw denied();
}
