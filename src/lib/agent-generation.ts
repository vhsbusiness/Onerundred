import { noteAgentWork } from "./agent-idle";
import { agentOwner } from "./agent-board";
import {
  easefyConfigured, generateOffer, getOfferMaterial, getOfferProgress, OfferInputError, validMaterial, verifiedReviewUrl,
} from "./agent-offer";
import type { AgentDetail } from "./agent-types";
import { prisma } from "./db";
import { ApiError } from "./errors";

type Progress = Awaited<ReturnType<typeof getOfferProgress>>;
type Options = AgentDetail["offer"] & { generationRequestedAt?: number };
type State = "review" | "generating" | "attention" | "done";
const linked = ["review", "generating", "attention", "done"];
const oldCompletion = "Rascunho pronto para revisão no Easefy.";
const conflict = () => new ApiError(409, "A oferta mudou. Confira a tarefa antes de continuar.");

function stage(progress: Progress, options: Options): [State, string] {
  const { ready, total, status, failed } = progress;
  if (status === "RASCUNHO") {
    // Uma leitura durante o POST ou após timeout não deve liberar um novo envio.
    if (options.generationRequestedAt && Date.now() - options.generationRequestedAt < 5 * 60_000)
      return ["generating", "Aguardando confirmação da geração no Easefy. Não reenvie."];
    return ["review", validMaterial(options.material)
      ? "Rascunho no Easefy. Confira o material e confirme a geração das imagens."
      : "Rascunho no Easefy. Informe o material para confirmar a geração."];
  }
  if (status === "GERANDO")
    return ["generating", total ? `Gerando imagens no Easefy. ${ready} de ${total} prontas.` : "O Easefy está gerando as imagens."];
  if (status === "CANCELADA") return ["attention", "Geração cancelada. Confira a oferta no Easefy."];
  if ((status === "APROVANDO" || status === "MONTADO") && total > 0 && ready === total && !failed)
    return ["done", `Oferta pronta no Easefy. ${total} ${total === 1 ? "imagem gerada" : "imagens geradas"}.`];
  return ["attention", "Geração incompleta. Confira as imagens no Easefy antes de concluir."];
}

async function readProgress(url: string) {
  try {
    return await getOfferProgress(url);
  } catch (err) {
    throw new ApiError(502, err instanceof OfferInputError ? err.message : "Não foi possível consultar a oferta no Easefy.");
  }
}

// Sem material explícito esta operação é somente leitura no Easefy.
// A fila agendada nunca solicita geração ou cria outra oferta.
export async function syncOffer(userId: string, cardId: string, material?: string) {
  const board = agentOwner(userId);
  const card = { id: cardId, archivedAt: null, list: { board } };
  const job = await prisma.agentJob.findFirst({
    where: { cardId, card },
    select: { status: true, updatedAt: true, url: true, options: true, message: true },
  });
  if (!job) throw new ApiError(404, "Tarefa não encontrada.");
  if (!linked.includes(job.status) || (material !== undefined && job.status !== "review")) throw conflict();
  const url = verifiedReviewUrl(job.url);
  if (!url) throw new ApiError(409, "Confira a conexão e o endereço da oferta no Easefy.");
  const options: Options = JSON.parse(job.options || "{}");
  const progress = await readProgress(url);
  if (material !== undefined && progress.status === "RASCUNHO") {
    if (!validMaterial(material)) throw new ApiError(400, "Confira o material.");
    options.material = material;
    options.generationRequestedAt = Date.now();
    // Trava persistida antes da cobrança. Outro clique ou processo perde a disputa.
    const claimed = await prisma.agentJob.updateMany({
      where: { cardId, card: { ...card, completedAt: null }, status: "review", url: job.url, updatedAt: job.updatedAt },
      data: { status: "generating", message: "Solicitando a geração no Easefy.", options: JSON.stringify(options) },
    });
    if (!claimed.count) throw conflict();
    await noteAgentWork(userId);
    try {
      await generateOffer(progress, material);
    } catch (error) {
      const rejected = error instanceof OfferInputError;
      const previous = JSON.stringify(options);
      if (rejected) delete options.generationRequestedAt;
      const message = rejected ? error.message : "O Easefy ainda não confirmou a geração. Aguarde e atualize o andamento.";
      await prisma.agentJob.updateMany({
        where: { cardId, card, status: "generating", options: previous },
        data: { status: rejected ? "review" : "generating", message, options: JSON.stringify(options) },
      });
      // Devolva o estado já salvo. Um timeout jamais dispara repetição automática.
      return;
    }
    await prisma.agentEvent.create({ data: { jobId: cardId, message: "Geração de imagens solicitada no Easefy." } });
    return;
  }

  // Recupera também o material das ofertas reutilizadas antes de existir o campo no cartão.
  if (progress.status === "RASCUNHO" && !validMaterial(options.material) && options.reusedFrom?.source === "easefy") {
    const original = await getOfferMaterial(options.reusedFrom.id).catch(() => "");
    if (validMaterial(original)) options.material = original;
  }
  if (validMaterial(progress.material) && (!validMaterial(options.material) || progress.status !== "RASCUNHO"))
    options.material = progress.material;
  const [status, message] = stage(progress, options);
  if (progress.status !== "RASCUNHO" || status !== "generating") delete options.generationRequestedAt;
  const changed = job.status !== status || job.message !== message;
  await prisma.$transaction(async tx => {
    const locked = await tx.card.updateMany({ where: card, data: { position: { increment: 0 } } });
    if (!locked.count) throw conflict();
    const updated = await tx.agentJob.updateMany({
      where: { cardId, url: job.url, status: job.status, updatedAt: job.updatedAt },
      data: { status, message, options: JSON.stringify(options), updatedAt: new Date() },
    });
    if (!updated.count) throw conflict();
    if (changed) await tx.agentEvent.create({ data: { jobId: cardId, message } });
    if ((status === "done") === (job.status === "done")) return;
    const current = await tx.card.findUniqueOrThrow({ where: { id: cardId }, select: { priority: true } });
    const target = await tx.list.findFirstOrThrow({
      where: { board, ...(status === "done" ? { kind: "done" } : { kind: "normal", priority: current.priority === 2 ? 2 : 1 }) },
    });
    const last = await tx.card.aggregate({ where: { listId: target.id }, _max: { position: true } });
    await tx.card.update({
      where: { id: cardId },
      data: { listId: target.id, completedAt: status === "done" ? new Date() : null, position: (last._max.position ?? -1) + 1 },
    });
  });
  if (status === "generating" && job.status !== "generating") await noteAgentWork(userId);
}

let polling = false;
export async function refreshOffers() {
  if (polling || !easefyConfigured()) return;
  polling = true;
  try {
    const jobs = await prisma.agentJob.findMany({
      where: {
        url: { not: null },
        card: { archivedAt: null, list: { board: { type: "agents", user: { active: true, role: "admin" } } } },
        OR: [
          { status: "done", message: oldCompletion },
          { status: "generating", updatedAt: { lt: new Date(Date.now() - 10_000) } },
          { status: { in: ["review", "attention"] }, updatedAt: { lt: new Date(Date.now() - 60_000) } },
        ],
      },
      select: { cardId: true, updatedAt: true, card: { select: { list: { select: { board: { select: { userId: true } } } } } } },
      orderBy: { updatedAt: "asc" }, take: 6,
    });
    for (const job of jobs) {
      try {
        await syncOffer(job.card.list.board.userId, job.cardId);
      } catch {
        // Uma oferta indisponível não pode bloquear as seguintes nem perder seu estado.
        await prisma.agentJob.updateMany({
          where: { cardId: job.cardId, updatedAt: job.updatedAt }, data: { updatedAt: new Date() },
        });
      }
    }
  } finally {
    polling = false;
  }
}
