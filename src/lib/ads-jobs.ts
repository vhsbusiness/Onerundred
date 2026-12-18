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
import { ensureCname, checkUploadChannel, checkYouTube, uploadVideo, dnsConfigured, youtubeConfigured } from "./ads-assets";
import { cloudConfigured, generateVideo } from "./ads-cloud";
import { easePage, pageConfigured, pageModels } from "./ads-page";
import { channel, field, makePlan, privateMap, recordStep, video, type Input } from "./ads-plan";
import { prisma } from "./db";
import { ApiError } from "./errors";
import { todayKey } from "./time";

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

export async function adsConfig(userId: string): Promise<AdsConfig> {
  const [nodes, models] = await Promise.all([
    prisma.mindNode.findMany({
      where: { board: privateMap(userId), locked: false, drawing: "", title: { not: "" } },
      select: { id: true, title: true, board: { select: { name: true } } },
      orderBy: { title: "asc" },
      take: 3000,
    }),
    pageConfigured() ? pageModels().catch(() => []) : [],
  ]);
  const branches = nodes
    .map((n) => ({ id: n.id, name: n.board.name + " › " + n.title.slice(0, 100) }))
    .sort((a, b) => Number(/google\s*ads/i.test(b.name)) - Number(/google\s*ads/i.test(a.name)));
  return {
    branches,
    models,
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
  return { order: JSON.parse(job.options), status: job.status, message: job.message, version: job.updatedAt.toISOString() };
}

export async function createAds(userId: string, body: Input) {
  const boardId = await agentBoardId(userId);
  const order = makePlan(body);
  const message = "Ordem preparada. Confira os textos e valide a conta.";
  await prisma.$transaction(async (tx) => {
    const list = await tx.list.findFirstOrThrow({
      where: { boardId, board: agentOwner(userId), kind: "normal", priority: body.priority === 2 ? 2 : 1 },
    });
    const last = await tx.card.aggregate({ where: { listId: list.id }, _max: { position: true } });
    await recordStep(tx, userId, order, "brief");
    await tx.card.create({
      data: {
        id: order.id,
        listId: list.id,
        originBoardId: boardId,
        position: (last._max.position ?? -1) + 1,
        priority: list.priority,
        scheduledFor: todayKey(),
        title: "Google Ads · " + order.product + " · " + order.country,
        agent: { create: { status: "ads", message, options: JSON.stringify(order), events: { create: { message } } } },
      },
    });
  });
  return getAds(userId, order.id);
}

async function perform(o: AdsOrder, step: AdsStep, body: Input, upload?: Upload) {
  switch (step) {
    case "account": {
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
      o.modelId = modelId;
      o.page = (await easePage(o, "create")).page;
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
      const goals = await ensureGoogleGoals(o.customerId);
      o.purchase = goals.purchase;
      o.pageView = goals.pageView;
      break;
    }
    case "billing": {
      requireYes(body.paymentReady);
      requireYes(body.tagsReady);
      break;
    }
    case "campaign": {
      requireYes(body.confirmed);
      requireYes(body.commercial);
      if (body.dailyBudget !== dailyBudget || !o.videoId || !o.page?.link || !o.purchase || !o.pageView) throw conflict();
      const { page, logo } = await easePage(o, "get");
      if (page.link !== o.page.link) throw new ApiError(409, "Confira a publicação e o domínio no Easefy.");
      await checkYouTube({ videoId: o.videoId, channelId: o.channelId });
      o.campaign = await createPausedCampaign({
        customerId: o.customerId,
        product: o.product,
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

export async function advanceAds(userId: string, id: string, body: Input, upload?: Upload, automatic = false) {
  const current = await getAds(userId, id);
  const o = current.order;
  const step = nextStep(o);
  const edit = body.action === "edit";
  if (
    !step ||
    current.status !== "ads" ||
    body.version !== current.version ||
    (!edit && step !== body.action) ||
    (upload && step !== "video") ||
    (automatic && !["publish", "video"].includes(step))
  )
    throw conflict();
  const where = { ...task(userId, id), status: "ads", updatedAt: new Date(current.version) };
  const lock = new Date(Math.max(Date.now(), where.updatedAt.getTime() + 1));
  const uploading = step === "video" && (upload || body.cloud === true) && body.confirmed === true;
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
      message = "Textos atualizados. Próxima etapa · " + adsSteps[step];
    } else {
      const wait = await perform(o, step, body, upload);
      pending = !!wait;
      completed = !pending;
      const next = nextStep(o);
      message =
        wait ||
        (next ? "Próxima etapa · " + adsSteps[next] : "Campanha criada e pausada. Revise antes de ativar no Google Ads.");
    }
  } catch (error) {
    message =
      error instanceof ApiError
        ? error.message
        : "O serviço não confirmou a operação. Confira o resultado antes de tentar novamente.";
    if (automatic && step === "video" && o.videoId) pending = true;
  }
  // Publicação já autorizada e verificação de vídeo enviado. Nunca repetir criação, cobrança ou upload.
  if (pending) {
    const attempts = automatic ? (o.polls ?? 0) + 1 : 0;
    o.polls = attempts;
    o.poll = attempts < 40 ? (step as "publish" | "video") : undefined;
    if (!o.poll) message += " Confira no serviço e atualize o cartão.";
  } else {
    delete o.poll;
    delete o.polls;
  }
  const done = !!o.campaign && completed;
  await prisma.$transaction(async (tx) => {
    const saved = await tx.agentJob.updateMany({
      where: { ...where, status: "adsBusy", updatedAt: lock },
      data: {
        status: done ? "done" : "ads",
        message,
        options: JSON.stringify(o),
        url: o.campaign?.url ?? null,
        updatedAt: new Date(Math.max(Date.now(), lock.getTime() + 1)),
      },
    });
    if (!saved.count) throw conflict();
    if (completed) {
      await recordStep(tx, userId, o, step);
      if (o.mapIssue) await tx.agentJob.update({ where: { cardId: id }, data: { options: JSON.stringify(o) } });
    }
    if (!automatic || completed || !o.poll)
      await tx.agentEvent.create({ data: { jobId: id, message: completed ? adsSteps[step] + " · " + message : message } });
    if (done) {
      const target = await tx.list.findFirstOrThrow({ where: { kind: "done", board: agentOwner(userId) } });
      const last = await tx.card.aggregate({ where: { listId: target.id }, _max: { position: true } });
      await tx.card.update({
        where: { id },
        data: { listId: target.id, position: (last._max.position ?? -1) + 1, completedAt: new Date() },
      });
    }
  });
  return getAds(userId, id);
}

let polling = false;
export async function refreshAds() {
  if (polling) return;
  polling = true;
  try {
    const card = { archivedAt: null, list: { board: { type: "agents", user: { active: true, role: "admin" } } } };
    await prisma.agentJob.updateMany({
      where: { status: "adsBusy", card, updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
      data: { status: "ads", message: "Operação interrompida. Verifique o resultado externo antes de repetir." },
    });
    const jobs = await prisma.agentJob.findMany({
      where: { card, status: "ads", options: { contains: '"poll":"' }, updatedAt: { lt: new Date(Date.now() - 30_000) } },
      take: 4,
      orderBy: { updatedAt: "asc" },
      select: {
        cardId: true,
        options: true,
        updatedAt: true,
        card: { select: { list: { select: { board: { select: { userId: true } } } } } },
      },
    });
    for (const job of jobs) {
      const o: AdsOrder = JSON.parse(job.options);
      if ((o.poll !== "publish" && o.poll !== "video") || o.poll !== nextStep(o)) continue;
      await advanceAds(
        job.card.list.board.userId,
        job.cardId,
        { action: o.poll, version: job.updatedAt.toISOString(), confirmed: true, domain: o.domain },
        undefined,
        true,
      ).catch(() => undefined);
    }
  } finally {
    polling = false;
  }
}
