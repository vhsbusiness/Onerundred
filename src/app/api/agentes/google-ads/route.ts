import { ApiError, json, readBody, withAdmin } from "@/lib/api";
import { adsConfig, adsScript, advanceAds, createAds, getAds } from "@/lib/ads-jobs";
import { shortText } from "@/lib/organizer-input";

export const GET = withAdmin(async (user, req: Request) => {
  const id = new URL(req.url).searchParams.get("cardId");
  return json(id ? await getAds(user.id, id) : await adsConfig(user.id));
});

export const POST = withAdmin(async (user, req: Request) => {
  const mimeType = req.headers.get("Content-Type") || "";
  if (["video/mp4", "video/webm"].includes(mimeType)) {
    const id = shortText(req.headers.get("X-Order-Id"), "ordem");
    const channelId = shortText(req.headers.get("X-Channel-Id"), "canal");
    const version = shortText(req.headers.get("X-Order-Version"), "versão");
    const confirmed = req.headers.get("X-Confirm-Upload") === "unlisted";
    const retryChecked = req.headers.get("X-Retry-Checked") === "true";
    const synthetic = req.headers.get("X-Synthetic-Media") === "true";
    if (!confirmed || !req.body) throw new ApiError(400, "Confirme o envio do vídeo.");
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 24 * 1024 * 1024) {
          await reader.cancel();
          throw new ApiError(413, "O limite é de 24 MB.");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return json(
      await advanceAds(
        user.id,
        id,
        { version, action: "video", channelId, confirmed, retryChecked, synthetic },
        { bytes: Buffer.concat(chunks), mimeType },
      ),
    );
  }
  const body = await readBody(req, 12 * 1024);
  if (body.action === "create") {
    shortText(body.profileNo, "perfil do AdsPower", 10);
    return json(await createAds(user.id, body), { status: 201 });
  }
  if (body.action === "script") return json(await adsScript(user.id, shortText(body.cardId, "ordem"), body));
  return json(await advanceAds(user.id, shortText(body.cardId, "ordem"), body));
});
