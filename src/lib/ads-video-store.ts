import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { agentOwner } from "./agent-board";
import { adsCard } from "./ads-types";
import { prisma } from "./db";
import { ApiError } from "./errors";

export async function saveAdsVideo(tx: Prisma.TransactionClient, cardId: string, bytes: Uint8Array) {
  // A chave da ordem impede que uma segunda execução substitua o arquivo original.
  await tx.adsVideo.create({ data: { cardId, bytes: new Uint8Array(bytes) }, select: { cardId: true } });
}

export async function readAdsVideo(userId: string, cardId: string): Promise<Uint8Array> {
  if (!userId || !cardId || !adsCard(cardId)) throw new ApiError(404, "Vídeo indisponível.");
  const video = await prisma.adsVideo.findFirst({
    where: {
      cardId,
      job: { card: { archivedAt: null, list: { board: agentOwner(userId) } } },
    },
    select: { bytes: true },
  });
  if (!video) throw new ApiError(404, "Vídeo indisponível.");
  return video.bytes;
}
