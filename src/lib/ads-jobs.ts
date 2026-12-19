import { noteAgentWork } from "./agent-idle";
import { campaignCopy } from "./ads-copy";
import { agentBoardId, agentOwner } from "./agent-board";
import {
  adsCard,
  adsSteps,
  dailyBudget,
  nextStep,
  type AdsConfig,
  type AdsOrder,
  type AdsStep,
  type AdsView,
} from "./ads-types";
import { checkGoogleAccount, googleConfigured, ensureGoogleGoals, createPausedCampaign } from "./ads-google";
import {
  ensureCname,
  checkUploadChannel,
  checkYouTube,
  uploadVideo,
  dnsConfigured,
  youtubeConfigured,
} from "./ads-assets";
import { cloudConfigured, generateVideo, VideoError } from "./ads-cloud";
import { easePage, pageConfigured, pageModels } from "./ads-page";
import { channel, field, makePlan, privateMap, recordStep, video, type Input, chooseModel } from "./ads-plan";
import { prisma } from "./db";
import { ApiError } from "./errors";
import { todayKey } from "./time";
import { pngData } from "./ads-script";
import { notifyAgentTask } from "./agent-task-notification";
import { channelTask } from "./ads-channel";
import { randomUUID } from "node:crypto";
import { listDomains, reserveDomain, assertDomain, useDomain } from "./ads-domains";
import { preflightCname } from "./ads-assets";
import { saveAdsVideo } from "./ads-video-store";

const conflict = () => new ApiError(409, "A ordem mudou. Atualize o cartão e confira a etapa.");
const unavailable = () => new ApiError(404, "Ordem indisponível.");
const task = (userId: string, cardId: string) => ({
  cardId,
  card: { archivedAt: null, list: { board: agentOwner(userId) } },
});
type Upload = { bytes: Uint8Array; mimeType: string };
const requireYes = (value: unknown) => {
  if (value !== true) throw new ApiError(400, "Confirme a operação no cartão.");
};

// Uma ordem explícita cobre a primeira execução de cada serviço. O worker só
// consome adsQueued. Uma falha ou interrupção sempre devolve a ordem a ads.
function automate(order: AdsOrder, body: Input) {
  if (
    !order.profileNo ||
    order.profileNo !== body.profileNo ||
    order.automatic ||
    order.poll ||
    order.uploadPending ||
    !order.domainId ||
    !order.modelId
  )
    throw conflict();
  requireYes(body.confirmed);
  requireYes(body.confirmCost);
  if (body.autoActivate === true) {
    if (body.dailyBudget !== dailyBudget) throw new ApiError(400, "Confira o orçamento da ativação automática.");
    order.autoActivate = true;
    order.activationFlow = true;
    order.commercial = true;
  }
  order.automatic = true;
}

function serverStep(o: AdsOrder) {
  if (!o.automatic || !o.profileNo || !/^\d{10}$/.test(o.customerId) || o.poll || o.uploadPending) return;
  const step = nextStep(o);
  if (step === "page" || step === "dns" || step === "publish") return step;
  if (step === "video" && !o.mp4Ready && !o.videoId && o.channelTask && o.complete.includes("channel")) return step;
}

function queuedMessage(step: AdsStep) {
  return step === "video" ? "Na fila para gerar o MP4 de 10 segundos." : "Na fila · " + adsSteps[step];
}

function bindProfile(o: AdsOrder, body: Input) {
  const id = body.detectedId;
  if (
    !o.profileNo ||
    body.profileNo !== o.profileNo ||
    typeof id !== "string" ||
    !/^\d{10}$/.test(id) ||
    (o.customerId && id !== o.customerId)
  )
    throw new ApiError(409, "Confira se o perfil abriu a conta correta.");
  o.customerId = id;
  o.account = "Perfil " + o.profileNo + " · " + id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
}

export async function adsConfig(userId: string): Promise<AdsConfig> {
  const [nodes, models, domains] = await Promise.all([
    prisma.mindNode.findMany({
      where: { board: privateMap(userId), locked: false, drawing: "", title: { not: "" } },
      select: { id: true, title: true, board: { select: { name: true } } },
      orderBy: { title: "asc" },
      take: 3000,
    }),
    pageConfigured() ? pageModels().catch(() => []) : [],
    listDomains(userId),
  ]);
  const branches = nodes
    .map((n) => ({ id: n.id, name: n.board.name + " › " + n.title.slice(0, 100) }))
    .sort((a, b) => Number(/google\s*ads/i.test(b.name)) - Number(/google\s*ads/i.test(a.name)));
  return {
    branches,
    domains,
    models: models.map(({ id, name, uses }) => ({ id, name, uses })),
    cloud: cloudConfigured(),
    google: googleConfigured(),
    godaddy: dnsConfigured(),
    youtube: youtubeConfigured(),
    easefy: pageConfigured() && !!models.length,
  };
}

export async function getAds(userId: string, id: string): Promise<AdsView> {
  if (!adsCard(id)) throw unavailable();
  const job = await prisma.agentJob.findFirst({
    where: task(userId, id),
    select: { status: true, message: true, options: true, updatedAt: true },
  });
  if (!job) throw unavailable();
  const order = JSON.parse(job.options);
  if (order.cancelled) throw unavailable();
  if ((order.run || (order.activationFlow && order.campaign && !order.pageViewInstalled)) && job.status !== "adsBusy")
    order.executionError = true;
  // Este aviso da versão anterior só era gravado se nenhum script obteve o plano de execução.
  // O lock antigo já foi revogado. Nunca liberar aqui uma falha após o início no Google.
  const legacy = !order.run && job.message === "Confira o conector, o perfil e a autorização do Google antes de tentar novamente.";
  const expired = order.run?.phase === "connector" || order.run?.phase === "editor";
  if (job.status === "ads" && order.automatic && order.executionRequested && !order.campaign &&
      nextStep(order) === "goals" && (legacy || (expired && (order.connectorRetries ?? 0) < 2))) {
    if (expired) order.connectorRetries = (order.connectorRetries ?? 0) + 1;
    delete order.executionError;
  }
  delete order.run;
  // As ordens abertas antes da atualização também recebem a prévia. Preserve
  // os textos efetivamente enviados nas finalizadas, sem recriar o histórico.
  if (!order.campaign) order.campaignCopy = campaignCopy(order);
  return {
    order,
    status: job.status,
    message: job.message,
    version: job.updatedAt.toISOString(),
  };
}

export async function createAds(userId: string, body: Input) {
  const boardId = await agentBoardId(userId);
  if (body.domain !== undefined || body.domainId !== undefined || body.prefix !== undefined)
    throw new ApiError(400, "A ordem sorteia um dos domínios disponíveis.");
  const catalog = body.profileNo ? await pageModels() : [];
  const orderId = "ads-" + randomUUID();
  await prisma.$transaction(async (tx) => {
    const domain = await reserveDomain(tx, userId, orderId);
    // Considere também os modelos de ordens já reservadas que ainda não criaram a página.
    let model;
    if (body.profileNo) {
      const waiting = await tx.agentJob.findMany({
        where: {
          status: { in: ["ads", "adsBusy", "adsQueued"] },
          cardId: { startsWith: "ads-" },
          card: { archivedAt: null, list: { board: agentOwner(userId) } },
        },
        select: { options: true },
      });
      const queued = new Set<string>();
      for (const job of waiting) {
        const pending = JSON.parse(job.options) as AdsOrder;
        if (!pending.page && pending.modelId) queued.add(pending.modelId);
      }
      model = chooseModel(catalog, body.modelId, queued);
    }
    const order = makePlan({ ...body, domain: domain.host }, orderId, model);
    order.domainId = domain.id;
    order.domainZone = domain.zone;
    if (body.automatic === true) automate(order, body);
    let message = order.automatic
      ? "Ordem automática criada. Aguardando a conta do perfil " + order.profileNo + "."
      : order.profileNo
        ? "Confira os textos e abra o perfil " + order.profileNo + " no AdsPower."
        : "Ordem preparada. Confira os textos e valide a conta.";
    const list = await tx.list.findFirstOrThrow({
      where: { boardId, board: agentOwner(userId), kind: "normal", priority: body.priority === 2 ? 2 : 1 },
    });
    const last = await tx.card.aggregate({ where: { listId: list.id }, _max: { position: true } });
    await recordStep(tx, userId, order, "brief");
    if (order.automatic && body.detectedId !== undefined) {
      bindProfile(order, body);
      order.complete.push("account");
      await recordStep(tx, userId, order, "account");
      message = queuedMessage("page");
    }
    await tx.card.create({
      data: {
        id: order.id,
        listId: list.id,
        originBoardId: boardId,
        position: (last._max.position ?? -1) + 1,
        priority: list.priority,
        scheduledFor: todayKey(),
        title:
          "Google Ads " +
          (order.profileNo ? "· Perfil " + order.profileNo + " " : "") +
          "· " +
          order.product +
          " · " +
          order.country,
        agent: {
          create: {
            status: serverStep(order) ? "adsQueued" : "ads",
            message,
            options: JSON.stringify(order),
            events: { create: { message } },
          },
        },
      },
    });
  });
  return getAds(userId, orderId);
}

function scriptReceipt(order: AdsOrder, step: "goals" | "campaign", raw: unknown) {
  const invalid = () =>
    new ApiError(400, "Cole a linha ONERUNDRED do registro de execução desta ordem e confira a conta.");
  if (typeof raw !== "string" || raw.length > 1500 || !raw.trim().startsWith("ONERUNDRED:")) throw invalid();
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(raw.trim().slice("ONERUNDRED:".length));
  } catch {
    throw invalid();
  }
  if (!value || value.orderId !== order.id || value.action !== step || value.customerId !== order.customerId)
    throw invalid();
  function numeric(v: unknown) {
    if (typeof v !== "string" || !/^[1-9]\d{0,18}$/.test(v)) throw invalid();
    return v;
  }
  if (step === "goals") {
    const purchase = numeric(value.purchase),
      pageView = numeric(value.pageView);
    if (purchase === pageView) throw invalid();
    order.purchase = purchase;
    order.pageView = pageView;
  } else {
    if (value.status !== "PAUSED") throw invalid();
    const id = numeric(value.campaignId);
    order.campaign = { id, url: "https://ads.google.com/aw/campaigns?campaignId=" + id };
  }
}

export async function adsScript(userId: string, id: string, body: Input) {
  const { order, status, version } = await getAds(userId, id);
  const step = nextStep(order);
  if (
    version !== body.version ||
    !order.profileNo ||
    order.activationFlow ||
    status !== "ads" ||
    (step !== "campaign" && step !== "goals") ||
    body.step !== step ||
    body.customerId !== order.customerId ||
    !/^\d{10}$/.test(order.customerId)
  )
    throw conflict();
  requireYes(body.confirmed);
  await assertDomain(userId, order);
  let logo: string | undefined;
  if (step === "campaign") {
    requireYes(order.commercial || body.commercial);
    if (!order.videoId || !order.page?.link || !order.purchase || !order.pageView || body.dailyBudget !== dailyBudget)
      throw conflict();
    const asset = await easePage(order, "get");
    if (asset.page.link !== order.page.link) throw conflict();
    if (order.videoSource !== "manual" || !order.complete.includes("channel"))
      throw new ApiError(409, "Confirme a criação do canal e o link do vídeo antes de preparar a campanha.");
    logo = asset.logo;
  }
  const { buildAdsScript } = await import("./ads-script");
  return { script: buildAdsScript(order, step, logo) };
}

async function perform(userId: string, o: AdsOrder, step: AdsStep, body: Input, upload?: Upload) {
  if (step !== "account") await assertDomain(userId, o);
  switch (step) {
    case "account": {
      if (o.profileNo) {
        bindProfile(o, body);
        break;
      }
      const account = await checkGoogleAccount(o.customerId);
      if (account.currency !== "BRL") throw new ApiError(409, "Esta ordem exige uma conta em reais.");
      o.account = account.name;
      break;
    }
    case "page": {
      requireYes(body.confirmCost);
      const modelId = field(body.modelId || o.modelId, "modelo", 128);
      if (o.modelId && modelId !== o.modelId) throw conflict();
      if (!(await pageModels()).some((m) => m.id === modelId))
        throw new ApiError(400, "Escolha um modelo disponível no Easefy.");
      if (!o.domainZone) throw conflict();
      await preflightCname({ domain: o.domainZone, host: o.domain });
      o.modelId = modelId;
      const draft = (await easePage(o, "create")).page;
      await assertDomain(userId, { ...o, page: draft });
      o.page = draft;
      break;
    }
    case "dns": {
      requireYes(body.confirmed);
      const page = o.page!;
      if (body.target !== page.target || body.domain !== o.domain) throw conflict();
      await ensureCname({ domain: page.zone, host: o.domain, target: page.target });
      break;
    }
    case "publish": {
      requireYes(body.confirmed);
      if (body.domain !== o.domain) throw conflict();
      o.page = (await easePage(o, "publish")).page;
      if (!o.page.link) return "Aguardando " + o.page.pending + " no Easefy.";
      break;
    }
    case "video": {
      if (o.profileNo) {
        if (
          upload ||
          body.cloud ||
          body.manual !== true ||
          body.confirmed !== true ||
          body.profileNo !== o.profileNo ||
          body.customerId !== o.customerId ||
          !o.complete.includes("channel") ||
          !o.channelTask ||
          !o.page?.link
        )
          throw conflict();
        o.videoId = video(body.videoId);
        o.videoSource = "manual";
        o.executionRequested = true;
        delete o.videoFailure;
        o.uploadPending = false;
        break;
      }
      const channelId = channel(body.channelId || o.channelId);
      if (!channelId) throw new ApiError(400, "Informe o ID do canal do YouTube.");
      if (o.channelId && channelId !== o.channelId) throw conflict();
      if (upload || body.cloud === true) {
        requireYes(body.confirmed);
        if (o.videoId || (o.uploadPending && body.retryChecked !== true)) throw conflict();
        if (body.cloud === true) {
          if (upload || body.videoId || !o.page?.prompt) throw conflict();
          requireYes(body.confirmCost);
          await checkUploadChannel(channelId);
        }
        o.uploadPending = true;
        const content = upload ?? (await generateVideo(o.page!.prompt));
        const result = await uploadVideo({
          ...content,
          synthetic: body.cloud === true || body.synthetic === true,
          channelId,
          title: o.videoTitle,
          description: o.description + "\n" + o.page!.link,
        });
        o.videoId = result.videoId;
        o.channelId = result.channelId;
        o.uploadPending = false;
        return "Vídeo enviado. Aguardando processamento no YouTube.";
      }
      const result = await checkYouTube({ channelId, videoId: video(body.videoId || o.videoId) });
      o.channelId = result.channelId;
      o.videoId = result.videoId;
      o.uploadPending = false;
      break;
    }
    case "goals": {
      requireYes(body.confirmed);
      if (o.profileNo) {
        scriptReceipt(o, step, body.receipt);
        break;
      }
      const goals = await ensureGoogleGoals(o.customerId);
      o.purchase = goals.purchase;
      o.pageView = goals.pageView;
      break;
    }
    case "billing": {
      requireYes(body.paymentReady);
      requireYes(body.tagsReady);
      if (o.activationFlow) {
        if (!o.pageViewInstalled || !o.campaign || o.campaign.status !== "PAUSED" || !o.commercial ||
            body.activate !== true || body.dailyBudget !== dailyBudget)
          throw new ApiError(400, "Confirme o pagamento, as tags e a ativação desta campanha por R$ 30/dia.");
        o.activationApproval = { campaignId: o.campaign.id, confirmedAt: new Date().toISOString(), dailyBudget };
        o.executionRequested = true;
        delete o.executionError;
      }
      if (o.automatic && body.commercial === true) {
        o.commercial = true;
        o.executionRequested = true;
      }
      break;
    }
    case "campaign": {
      requireYes(body.confirmed);
      requireYes(o.commercial || body.commercial);
      if (body.dailyBudget !== dailyBudget || !o.videoId || !o.page?.link || !o.purchase || !o.pageView)
        throw conflict();
      if (o.profileNo) {
        scriptReceipt(o, step, body.receipt);
        break;
      }
      const { page, logo } = await easePage(o, "get");
      if (page.link !== o.page.link) throw new ApiError(409, "Confira a publicação e o domínio no Easefy.");
      await checkYouTube({ videoId: o.videoId, channelId: o.channelId });
      o.campaign = await createPausedCampaign({
        customerId: o.customerId,
        product: o.product,
        modelId: o.modelId,
        country: o.country,
        url: o.page.link,
        videoId: o.videoId,
        logoUrl: logo,
        title: o.title,
        description: o.description,
        orderId: o.id,
        business: o.business,
        dailyBudget,
      });
      break;
    }
    default:
      throw conflict();
  }
  o.complete.push(step);
}

// Downloads para o administrador. O YouTube não recebe credenciais, arquivos ou chamadas do perfil.
async function profileMedia(userId: string, id: string, body: Input, queued = false) {
  const { order: o, status, version } = await getAds(userId, id);
  if (
    !o.profileNo ||
    !o.customerId ||
    !o.page?.link ||
    status !== (queued ? "adsQueued" : "ads") ||
    (queued && serverStep(o) !== "video") ||
    version !== body.version ||
    body.profileNo !== o.profileNo ||
    body.customerId !== o.customerId ||
    !["channel", "video"].includes(nextStep(o) ?? "")
  )
    throw conflict();
  requireYes(body.confirmed);
  await assertDomain(userId, o);
  return { o, version };
}

export async function profileLogo(userId: string, id: string, body: Input) {
  const { o } = await profileMedia(userId, id, body);
  const { page, logo } = await easePage(o, "get");
  if (page.link !== o.page?.link) throw conflict();
  return Buffer.from(pngData(logo), "base64");
}

export async function startProfileVideo(userId: string, id: string, body: Input, queued = false) {
  const { o, version } = await profileMedia(userId, id, body, queued);
  if (
    nextStep(o) !== "video" ||
    !o.channelTask ||
    !o.complete.includes("channel") ||
    o.videoId ||
    o.mp4Ready ||
    (o.uploadPending && body.retryChecked !== true)
  )
    throw conflict();
  requireYes(body.confirmCost);
  if (!o.page?.prompt || !cloudConfigured()) throw new ApiError(409, "Conecte o Google Cloud antes de gerar o vídeo.");
  const current = { ...task(userId, id), status: queued ? "adsQueued" : "ads", updatedAt: new Date(version) };
  const lock = new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1));
  // Marque antes da chamada paga. Uma falha ou um timeout exige nova confirmação.
  const claimed = await prisma.agentJob.updateMany({
    where: current,
    data: {
      status: "adsBusy",
      updatedAt: lock,
      message: "Gerando o vídeo…",
      options: JSON.stringify({ ...o, uploadPending: true, videoFailure: undefined }),
    },
  });
  if (!claimed.count) throw conflict();
  await noteAgentWork(userId);
  const where = { ...current, status: "adsBusy", updatedAt: lock };
  let phase: "domain" | "cloud" | "storage" = "domain";
  try {
    await assertDomain(userId, o);
    phase = "cloud";
    const { bytes } = await generateVideo(o.page.prompt);
    phase = "storage";
    const updatedAt = new Date(Math.max(Date.now(), lock.getTime() + 1));
    const message = "MP4 pronto. Envie o vídeo pelo YouTube Studio do perfil " + o.profileNo + " e cole o link.";
    await prisma.$transaction(async (tx) => {
      const saved = await tx.agentJob.updateMany({
        where,
        data: {
          status: "ads",
          updatedAt,
          message,
          options: JSON.stringify({ ...o, uploadPending: false, mp4Ready: true, videoFailure: undefined }),
        },
      });
      if (!saved.count) throw conflict();
      await saveAdsVideo(tx, id, bytes);
      await tx.agentEvent.create({ data: { jobId: id, message } });
    });
    return { bytes, version: updatedAt.toISOString() };
  } catch (error) {
    const failure = phase === "domain"
      ? new VideoError(409, "Confira o domínio da ordem antes de gerar o vídeo.", "rejected")
      : error instanceof VideoError
        ? error
        : new VideoError(502, phase === "storage"
          ? "O Google devolveu o vídeo, mas o MP4 não foi salvo. Confira o consumo antes de repetir."
          : "A entrega do MP4 não foi confirmada. Confira o consumo no Google Cloud antes de repetir.", "uncertain");
    const message = failure.message;
    await prisma.$transaction(async (tx) => {
      const updated = await tx.agentJob.updateMany({
        where,
        data: {
          status: "ads",
          updatedAt: new Date(Math.max(Date.now(), lock.getTime() + 1)),
          message,
          options: JSON.stringify({ ...o, uploadPending: true, videoFailure: failure.outcome }),
        },
      });
      if (updated.count) await tx.agentEvent.create({ data: { jobId: id, message } });
    });
    throw failure;
  }
}

async function checkChannel(userId: string, current: AdsView) {
  const o = current.order;
  const created = await prisma.$transaction(async (tx) => {
    const where = { ...task(userId, o.id), status: "ads", updatedAt: new Date(current.version) };
    const claimed = await tx.agentJob.updateMany({ where, data: { updatedAt: where.updatedAt } });
    if (!claimed.count) throw conflict();
    const { message: wait, newTaskId } = await channelTask(tx, userId, o);
    if (!wait) {
      o.complete.push("channel");
      await recordStep(tx, userId, o, "channel");
    }
    const queued = !wait && serverStep(o) === "video";
    const message =
      wait || (queued ? queuedMessage("video") : "Canal confirmado por você. Continue com o vídeo da ordem.");
    if (!newTaskId && wait && current.message === wait) return;
    await tx.agentJob.update({
      where: { cardId: o.id },
      data: {
        status: queued ? "adsQueued" : "ads",
        message,
        options: JSON.stringify(o),
        events: { create: { message } },
        updatedAt: new Date(Math.max(Date.now(), where.updatedAt.getTime() + 1)),
      },
    });
    return newTaskId;
  });
  if (created) await notifyAgentTask(userId, created, "channel");
  return getAds(userId, o.id);
}

export async function advanceAds(
  userId: string,
  id: string,
  body: Input,
  upload?: Upload,
  source: "user" | "poll" | "queue" = "user",
) {
  const current = await getAds(userId, id);
  const o = current.order;
  const step = nextStep(o);
  const queued = source === "queue";
  const pollingStep = source === "poll";
  const activating = body.action === "automate";
  const edit = body.action === "edit";
  if (
    !step ||
    o.id !== id ||
    current.status !== (queued ? "adsQueued" : "ads") ||
    body.version !== current.version ||
    (!edit && !activating && step !== body.action) ||
    (o.activationFlow && (step === "activate" || step === "goals" || step === "campaign")) ||
    (upload && step !== "video") ||
    (source !== "user" && (edit || activating || upload)) ||
    (queued && (serverStep(o) !== step || step === "video")) ||
    (pollingStep && (o.poll !== step || !["publish", "video"].includes(step)))
  )
    throw conflict();
  if (activating) {
    automate(o, body);
    const queuedStep = serverStep(o);
    if (!queuedStep || upload) throw conflict();
    await assertDomain(userId, o);
    const message = queuedMessage(queuedStep);
    const saved = await prisma.agentJob.updateMany({
      where: { ...task(userId, id), status: "ads", updatedAt: new Date(current.version) },
      data: {
        status: "adsQueued",
        message,
        options: JSON.stringify(o),
        updatedAt: new Date(Math.max(Date.now(), Date.parse(current.version) + 1)),
      },
    });
    if (!saved.count) throw conflict();
    return getAds(userId, id);
  }
  if (step === "channel") {
    if (edit || current.order.id !== id) throw conflict();
    return checkChannel(userId, current);
  }
  const where = { ...task(userId, id), status: current.status, updatedAt: new Date(current.version) };
  const lock = new Date(Math.max(Date.now(), where.updatedAt.getTime() + 1));
  const uploading = !o.profileNo && step === "video" && (upload || body.cloud === true) && body.confirmed === true;
  const claimed = await prisma.agentJob.updateMany({
    where,
    data: {
      status: "adsBusy",
      message: "Processando · " + adsSteps[step],
      updatedAt: lock,
      ...(uploading && { options: JSON.stringify({ ...o, uploadPending: true }) }),
    },
  });
  if (!claimed.count) throw conflict();
  // Editar campos e consultar a mesma operação pendente não iniciam outro ciclo.
  if (!edit && !pollingStep) await noteAgentWork(userId);
  let message: string;
  let completed = false;
  let pending = false;
  try {
    if (edit) {
      if (o.page || o.uploadPending) throw conflict();
      const title = field(body.title, "título", 40);
      const description = field(body.description, "descrição", 90);
      const videoTitle = field(body.videoTitle, "título do vídeo", 100);
      Object.assign(o, { title, description, videoTitle });
      o.campaignCopy = campaignCopy(o);
      message = "Textos atualizados. Próxima etapa · " + adsSteps[step];
    } else {
      const wait = await perform(userId, o, step, body, upload);
      pending = !!wait;
      completed = !pending;
      const next = nextStep(o);
      message =
        wait ||
        (next
          ? "Próxima etapa · " + adsSteps[next]
          : "Campanha criada e pausada. Revise antes de ativar no Google Ads.");
    }
  } catch (error) {
    message =
      error instanceof ApiError
        ? error.message
        : "O serviço não confirmou a operação. Confira o resultado antes de tentar novamente.";
    if (pollingStep && step === "video" && o.videoId) pending = true;
  }
  // Publicação já autorizada e verificação de vídeo enviado. Nunca repetir criação, cobrança ou upload.
  if (pending && !(o.profileNo && step === "video")) {
    const attempts = pollingStep ? (o.polls ?? 0) + 1 : 0;
    o.polls = attempts;
    o.poll = attempts < 40 ? (step as "publish" | "video") : undefined;
    if (!o.poll) message += " Confira no serviço e atualize o cartão.";
  } else {
    delete o.poll;
    delete o.polls;
  }
  const done = !!o.campaign && completed && !nextStep(o);
  const next = completed ? serverStep(o) : undefined;
  if (next) message = queuedMessage(next);
  const created = await prisma.$transaction(async (tx) => {
    const channel = completed && step === "publish" && nextStep(o) === "channel"
      ? await channelTask(tx, userId, o)
      : undefined;
    message = channel?.message ?? message;
    const saved = await tx.agentJob.updateMany({
      where: { ...where, status: "adsBusy", updatedAt: lock },
      data: {
        status: done ? "done" : next ? "adsQueued" : "ads",
        message,
        options: JSON.stringify(o),
        url: o.campaign?.url ?? null,
        updatedAt: new Date(Math.max(Date.now(), lock.getTime() + 1)),
      },
    });
    if (!saved.count) throw conflict();
    if (completed) {
      if (step === "dns") await useDomain(tx, userId, id);
      await recordStep(tx, userId, o, step);
      if (o.mapIssue) await tx.agentJob.update({ where: { cardId: id }, data: { options: JSON.stringify(o) } });
    }
    if (!pollingStep || completed || !o.poll)
      await tx.agentEvent.create({
        data: { jobId: id, message: completed ? adsSteps[step] + " · " + message : message },
      });
    if (done) {
      const target = await tx.list.findFirstOrThrow({ where: { kind: "done", board: agentOwner(userId) } });
      const last = await tx.card.aggregate({ where: { listId: target.id }, _max: { position: true } });
      await tx.card.update({
        where: { id },
        data: { listId: target.id, position: (last._max.position ?? -1) + 1, completedAt: new Date() },
      });
    }
    return channel?.newTaskId;
  });
  if (created) await notifyAgentTask(userId, created, "channel");
  return getAds(userId, id);
}

// Cartões pessoais podem ser concluídos no quadro, na tela de hoje ou pelo app no celular.
// Compare em lote e só reabra a transação de ordens cujo cartão mudou de estado.
async function refreshChannels() {
  const pending = await prisma.agentStep.findMany({
    where: {
      done: false,
      jobId: { startsWith: "ads-" },
      cardId: { not: null },
      job: {
        status: "ads",
        card: { archivedAt: null, list: { board: { type: "agents", user: { active: true, role: "admin" } } } },
      },
    },
    select: {
      jobId: true,
      boardId: true,
      cardId: true,
      job: {
        select: {
          options: true,
          updatedAt: true,
          card: { select: { list: { select: { board: { select: { userId: true } } } } } },
        },
      },
    },
  });
  if (!pending.length) return;
  const tasks = await prisma.card.findMany({
    where: {
      id: { in: pending.map((s) => s.cardId!) },
      list: { board: { type: "tasks", members: { none: {} }, invites: { none: { status: "pending" } } } },
    },
    select: { id: true, completedAt: true, archivedAt: true, list: { select: { boardId: true } } },
  });
  const byId = new Map(tasks.map((c) => [c.id, c]));
  for (const s of pending) {
    const card = byId.get(s.cardId!);
    const order: AdsOrder = JSON.parse(s.job.options);
    const missing = !card || card.list.boardId !== s.boardId || !!(card.archivedAt && !card.completedAt);
    if (nextStep(order) !== "channel" || ((missing || !card?.completedAt) && missing === !!order.channelBlocked))
      continue;
    await advanceAds(s.job.card.list.board.userId, s.jobId, {
      action: "channel",
      version: s.job.updatedAt.toISOString(),
    }).catch(() => undefined);
  }
}

// A fila é durável. Somente o executor que trocar a versão por adsBusy inicia a chamada.
// Após uma resposta definitiva o próximo serviço pode começar na mesma execução.
export async function runQueuedAds(userId: string, id: string) {
  let view = await getAds(userId, id);
  while (view.status === "adsQueued") {
    const { order: o, version } = view;
    const step = serverStep(o);
    try {
      if (!step || o.id !== id) throw conflict();
      if (step === "video") {
        await startProfileVideo(
          userId,
          id,
          {
            profileNo: o.profileNo,
            customerId: o.customerId,
            version,
            confirmed: true,
            confirmCost: true,
          },
          true,
        );
        return;
      }
      view = await advanceAds(
        userId,
        id,
        {
          action: step,
          version,
          confirmed: true,
          confirmCost: step === "page",
          domain: o.domain,
          target: o.page?.target,
        },
        undefined,
        "queue",
      );
    } catch (error) {
      // Só libera pré-requisitos falhos. Outro executor pode já ter assumido a etapa.
      await prisma.agentJob.updateMany({
        where: { ...task(userId, id), status: "adsQueued", updatedAt: new Date(version) },
        data: {
          status: "ads",
          message: error instanceof ApiError ? error.message : "Confira a etapa antes de tentar novamente.",
        },
      });
      return;
    }
  }
}

let scanning = false;
export async function refreshAds() {
  if (scanning) return;
  scanning = true;
  let operations: Promise<void>[];
  try {
    const card = { archivedAt: null, list: { board: { type: "agents", user: { active: true, role: "admin" } } } };
    await prisma.agentJob.updateMany({
      where: { status: "adsBusy", card, updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
      data: { status: "ads", message: "Operação interrompida. Verifique o resultado externo antes de repetir." },
    });
    await refreshChannels();
    const queued = await prisma.agentJob.findMany({
      where: { card, status: "adsQueued", cardId: { startsWith: "ads-" } },
      orderBy: { updatedAt: "asc" },
      take: 4,
      select: { cardId: true, card: { select: { list: { select: { board: { select: { userId: true } } } } } } },
    });
    const jobs = await prisma.agentJob.findMany({
      where: {
        card,
        status: "ads",
        options: { contains: '"poll":"' },
        updatedAt: { lt: new Date(Date.now() - 30_000) },
      },
      take: 4,
      orderBy: { updatedAt: "asc" },
      select: {
        cardId: true,
        options: true,
        updatedAt: true,
        card: { select: { list: { select: { board: { select: { userId: true } } } } } },
      },
    });
    operations = [
      ...queued.map((job) => runQueuedAds(job.card.list.board.userId, job.cardId).catch(() => undefined)),
      ...jobs.map(async (job) => {
        const o: AdsOrder = JSON.parse(job.options);
        if (
          (o.poll !== "publish" && o.poll !== "video") ||
          o.poll !== nextStep(o) ||
          (o.profileNo && o.poll === "video")
        )
          return;
        await advanceAds(
          job.card.list.board.userId,
          job.cardId,
          { action: o.poll, version: job.updatedAt.toISOString(), confirmed: true, domain: o.domain },
          undefined,
          "poll",
        ).catch(() => undefined);
      }),
    ];
  } finally {
    scanning = false;
  }
  // A geração pode levar minutos. O lock de cada cartão protege a execução
  // enquanto uma nova varredura atende as outras ordens.
  await Promise.all(operations);
}
