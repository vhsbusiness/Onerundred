import { beginAgentRequest, endAgentRequest } from "@/lib/agent-idle";
import { ApiError, json, readBody, withAdmin } from "@/lib/api";
import { agentOwner } from "@/lib/agent-board";
import { recommendColors } from "@/lib/agent-colors";
import { prisma } from "@/lib/db";
import { shortText } from "@/lib/organizer-input";

export const POST = withAdmin(async (user, req: Request) => {
  const body = await readBody(req, 4096);
  const id = shortText(body.cardId, "tarefa", 128);
  const gift = shortText(body.giftId, "brinde", 128);
  const card = await prisma.card.findFirst({
    where: { id, archivedAt: null, completedAt: null, list: { board: agentOwner(user.id) } },
    select: {
      agent: { select: { status: true } },
      images: { select: { id: true, data: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!card) throw new ApiError(404, "Tarefa indisponível.");
  if (card.agent && !["draft", "error"].includes(card.agent.status))
    throw new ApiError(409, "A tarefa já foi enviada.");
  const products = card.images.filter((image) => image.id !== gift);
  if (!products.length || products.length === card.images.length)
    throw new ApiError(400, "Anexe as fotos do produto e marque o brinde.");
  const activity = await beginAgentRequest(user.id).catch(() => null);
  try {
    return json(await recommendColors(products));
  } catch {
    throw new ApiError(422, "Não consegui analisar as cores. Confira as fotos do produto ou escolha a ordem manualmente.");
  } finally {
    if (activity) await endAgentRequest(user.id, activity).catch(() => undefined);
  }
});
