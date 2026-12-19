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
import { cloudConfigured, generateVideo } from "./ads-cloud";
import { easePage, pageConfigured, pageModels } from "./ads-page";
import { channel, field, makePlan, privateMap, recordStep, video, type Input, chooseModel } from "./ads-plan";
import { prisma } from "./db";
import { ApiError } from "./errors";
import { todayKey } from "./time";
import { pngData } from "./ads-script";
import { channelTask } from "./ads-channel";
import { randomUUID } from "node:crypto";
import { listDomains, reserveDomain, assertDomain, useDomain } from "./ads-domains";
import { preflightCname } from "./ads-assets";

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
  return {
    order: JSON.parse(job.options),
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
          status: { in: ["ads", "adsBusy"] },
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
    const message = order.profileNo
      ? "Confira os textos e abra o perfil " + order.profileNo + " no AdsPower."
      : "Ordem preparada. Confira os textos e valide a conta.";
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
        title:
          "Google Ads " +
          (order.profileNo ? "· Perfil " + order.profileNo + " " : "") +
          "· " +
          order.product +
          " · " +
          order.country,
        agent: { create: { status: "ads", message, options: JSON.stringify(order), events: { create: { message } } } },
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
    requireYes(body.commercial);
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
        const id = body.detectedId;
        if (
          body.profileNo !== o.profileNo ||
          typeof id !== "string" ||
          !/^\d{10}$/.test(id) ||
          (o.customerId && id !== o.customerId)
        )
          throw new ApiError(409, "Confira se o perfil abriu a conta correta.");
        o.customerId = id;
        o.account = "Perfil " + o.profileNo + " · " + id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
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
      break;
    }
    case "campaign": {
      requireYes(body.confirmed);
      requireYes(body.commercial);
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
async function profileMedia(userId: string, id: string, body: Input) {
  const { order: o, status, version } = await getAds(userId, id);
  if (
    !o.profileNo ||
    !o.customerId ||
    !o.page?.link ||
    status !== "ads" ||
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

export async function startProfileVideo(userId: string, id: string, body: Input) {
  const { o, version } = await profileMedia(userId, id, body);
  if (
    nextStep(o) !== "video" ||
    !o.channelTask ||
    !o.complete.includes("channel") ||
    o.videoId ||
    (o.uploadPending && body.retryChecked !== true)
  )
    throw conflict();
  requireYes(body.confirmCost);
  if (!o.page?.prompt || !cloudConfigured()) throw new ApiError(409, "Conecte o Google Cloud antes de gerar o vídeo.");
  const current = { ...task(userId, id), status: "ads", updatedAt: new Date(version) };
  const lock = new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1));
  // Marque antes da chamada paga. Uma falha ou um timeout exige nova confirmação.
  const claimed = await prisma.agentJob.updateMany({
    where: current,
    data: {
      status: "adsBusy",
      updatedAt: lock,
      message: "Gerando o vídeo…",
      options: JSON.stringify({ ...o, uploadPending: true }),
    },
  });
  if (!claimed.count) throw conflict();
  const where = { ...current, status: "adsBusy", updatedAt: lock };
  try {
    await assertDomain(userId, o);
    const { bytes } = await generateVideo(o.page.prompt);
    const updatedAt = new Date(Math.max(Date.now(), lock.getTime() + 1));
    const saved = await prisma.agentJob.updateMany({
      where,
      data: { status: "ads", updatedAt, message: "Vídeo gerado. Após o envio no YouTube Studio, informe o link." },
    });
    if (!saved.count) throw conflict();
    return { bytes, version: updatedAt.toISOString() };
  } catch (error) {
    await prisma.agentJob.updateMany({
      where,
      data: { status: "ads", message: "Confira o consumo no Google Cloud antes de tentar novamente." },
    });
    throw error;
  }
}

async function checkChannel(userId: string, current: AdsView) {
  const o = current.order;
  await prisma.$transaction(async (tx) => {
    const where = { ...task(userId, o.id), status: "ads", updatedAt: new Date(current.version) };
    const claimed = await tx.agentJob.updateMany({ where, data: { updatedAt: where.updatedAt } });
    if (!claimed.count) throw conflict();
    const wait = await channelTask(tx, userId, o);
    if (!wait) {
      o.complete.push("channel");
      await recordStep(tx, userId, o, "channel");
    }
    const message = wait || "Canal confirmado por você. Continue com o vídeo da ordem.";
    if (wait && current.message === wait) return;
    await tx.agentJob.update({
      where: { cardId: o.id },
      data: {
        message,
        options: JSON.stringify(o),
        events: { create: { message } },
        updatedAt: new Date(Math.max(Date.now(), where.updatedAt.getTime() + 1)),
      },
    });
  });
  return getAds(userId, o.id);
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
  if (step === "channel") {
    if (edit || current.order.id !== id) throw conflict();
    return checkChannel(userId, current);
  }
  const where = { ...task(userId, id), status: "ads", updatedAt: new Date(current.version) };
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
    if (automatic && step === "video" && o.videoId) pending = true;
  }
  // Publicação já autorizada e verificação de vídeo enviado. Nunca repetir criação, cobrança ou upload.
  if (pending && !(o.profileNo && step === "video")) {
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
    if (completed && step === "publish" && nextStep(o) === "channel") {
      message = (await channelTask(tx, userId, o)) ?? message;
    }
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
      if (step === "dns") await useDomain(tx, userId, id);
      await recordStep(tx, userId, o, step);
      if (o.mapIssue) await tx.agentJob.update({ where: { cardId: id }, data: { options: JSON.stringify(o) } });
    }
    if (!automatic || completed || !o.poll)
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
  });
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
    await refreshChannels();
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
    for (const job of jobs) {
      const o: AdsOrder = JSON.parse(job.options);
      if ((o.poll !== "publish" && o.poll !== "video") || o.poll !== nextStep(o) || (o.profileNo && o.poll === "video"))
        continue;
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
