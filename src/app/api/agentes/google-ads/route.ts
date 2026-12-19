import { ApiError, json, readBody, withAdmin } from "@/lib/api";
import {
  adsConfig,
  adsScript,
  advanceAds,
  createAds,
  getAds,
  profileLogo,
  runQueuedAds,
  startProfileVideo,
} from "@/lib/ads-jobs";
import { after } from "next/server";
import { deleteAdsOrder } from "@/lib/ads-delete";
import { prepareRun, connectorFailed, retryPageView } from "@/lib/ads-run";
import { addDomains, setDomainEnabled } from "@/lib/ads-domains";
import { shortText } from "@/lib/organizer-input";
import { readAdsVideo } from "@/lib/ads-video-store";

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
  const body = await readBody(req, 32 * 1024);
  if (body.action === "deleteOrder") return json(await deleteAdsOrder(user.id, body));
  if (body.action === "retryPageView") return json(await retryPageView(user.id, body));
  if (body.action === "prepareRun") return json(await prepareRun(user.id, body));
  if (body.action === "connectorFailed") return json(await connectorFailed(user.id, body));
  if (body.action === "addDomains") {
    if (body.prefix !== undefined || body.host !== undefined)
      throw new ApiError(400, "O agente sorteia o prefixo ao reservar a página.");
    return json(await addDomains(user.id, body.zones));
  }
  if (body.action === "setDomainEnabled") {
    if (typeof body.enabled !== "boolean") throw new ApiError(400, "Confira a permissão do domínio.");
    return json(await setDomainEnabled(user.id, shortText(body.domainId, "domínio"), body.enabled));
  }
  if (body.action === "profileLogo" || body.action === "profileVideo" || body.action === "downloadVideo") {
    const id = shortText(body.cardId, "ordem");
    const logo = body.action === "profileLogo";
    const { bytes, version } = logo
      ? { bytes: await profileLogo(user.id, id, body), version: "" }
      : body.action === "downloadVideo"
        ? { bytes: await readAdsVideo(user.id, id), version: "" }
        : await startProfileVideo(user.id, id, body);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": logo ? "image/png" : "video/mp4",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        ...(version && { "X-Order-Version": version }),
      },
    });
  }
  if (body.action === "create") {
    shortText(body.profileNo, "perfil do AdsPower", 10);
    if (
      ["domain", "domainId", "prefix", "customerId", "channelId", "product", "business"].some(
        (k) => body[k] !== undefined,
      )
    )
      throw new ApiError(400, "Use o perfil do AdsPower e um modelo do Easefy. O endereço será sorteado.");
  }
  if (body.action === "script") return json(await adsScript(user.id, shortText(body.cardId, "ordem"), body));
  const view =
    body.action === "create"
      ? await createAds(user.id, body)
      : await advanceAds(user.id, shortText(body.cardId, "ordem"), body);
  if (view.status === "adsQueued") {
    after(() =>
      runQueuedAds(user.id, view.order.id).catch(() => console.error("Falha ao iniciar a etapa de Google Ads.")),
    );
  }
  return json(view, { status: body.action === "create" ? 201 : 200 });
});
