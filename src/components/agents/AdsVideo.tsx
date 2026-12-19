import { useEffect, useRef, useState } from "react";
import { Copy, Download, Video } from "lucide-react";
import { askConfirm, notify } from "@/components/ui/ConfirmProvider";
import { ADS_ENDPOINT, type AdsView } from "@/lib/ads-types";
import { http } from "@/lib/client";

type Props = {
  view: AdsView;
  cloudReady: boolean;
  onUpdated: (view: AdsView) => void;
  onBusy: (busy: boolean) => void;
};

type Material = "profileLogo" | "profileVideo" | "downloadVideo";
const progressText = {
  profileLogo: "Baixando o logo…",
  profileVideo: "Gerando o vídeo de 10 segundos…",
  downloadVideo: "Baixando o MP4…",
  video: "Salvando o link…",
};
const mime = { profileLogo: "image/png", profileVideo: "video/mp4", downloadVideo: "video/mp4" };

function videoLink(value: string) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  if (url.hostname === "youtu.be") return /^\/[\w-]{11}$/.test(url.pathname);
  if (!["youtube.com", "www.youtube.com"].includes(url.hostname)) return false;
  return url.pathname === "/watch"
    ? /^[\w-]{11}$/.test(url.searchParams.get("v") || "")
    : /^\/shorts\/[\w-]{11}$/.test(url.pathname);
}

async function getMaterial(action: Material, body: object) {
  const response = await fetch(ADS_ENDPOINT, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...body }),
    signal: AbortSignal.timeout(action === "profileVideo" ? 300_000 : 40_000),
  }).catch(() => {
    throw new Error("A conexão foi interrompida. Confira o estado da ordem.");
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(typeof data?.error === "string" ? data.error : "Não foi possível baixar o arquivo.");
  }
  const invalid = "O arquivo recebido não corresponde ao formato esperado.";
  const limit = 24 * 1024 * 1024;
  if (
    response.headers.get("Content-Type")?.split(";")[0] !== mime[action] ||
    Number(response.headers.get("Content-Length")) > limit
  )
    throw new Error(invalid);
  const blob = await response.blob();
  if (blob.size < 8 || blob.size > limit) throw new Error(invalid);
  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  const valid =
    action === "profileLogo"
      ? [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => head[i] === byte)
      : String.fromCharCode(...head.slice(4)) === "ftyp";
  if (!valid) throw new Error(invalid);
  return { blob, version: response.headers.get("X-Order-Version") };
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function downloadProfileLogo(view: AdsView) {
  const { id, profileNo, customerId } = view.order;
  const { blob } = await getMaterial("profileLogo", {
    cardId: id,
    profileNo,
    customerId,
    version: view.version,
    confirmed: true,
  });
  download(blob, "perfil-" + profileNo + "-logo.png");
}

function CopyText({ label, value }: { label: string; value: string }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      notify("Texto copiado");
    } catch {
      notify("Selecione o texto para copiá-lo.", "error");
    }
  }
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="mb-1 text-xs text-ink-2">{label}</p>
        <p className="select-text whitespace-pre-line [overflow-wrap:anywhere]">{value}</p>
      </div>
      <button
        type="button"
        className="btn btn-ghost shrink-0"
        onClick={copy}
        aria-label={"Copiar " + label.toLowerCase()}
      >
        <Copy size={14} aria-hidden /> Copiar
      </button>
    </div>
  );
}

export function ProfileVideo({ view, cloudReady, onUpdated, onBusy }: Props) {
  const o = view.order;
  const [mp4, setMp4] = useState<Blob>();
  const [uncertain, setUncertain] = useState(false);
  const [link, setLink] = useState(o.videoId ? "https://youtu.be/" + o.videoId : "");
  const [checked, setChecked] = useState(false);
  const [pending, setPending] = useState<Material | "video">();
  const [error, setError] = useState("");
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const disabled = !!pending || view.status !== "ads" || !o.profileNo || !o.customerId || !o.page?.link;
  const ready = !!mp4 || !!o.mp4Ready;
  const queued = view.status === "adsQueued";
  const generating = view.status === "adsBusy" || pending === "profileVideo";
  // Ordens anteriores guardam apenas a tentativa, sem o resultado da geração.
  const failure = uncertain ? "uncertain" : o.videoFailure ?? (o.uploadPending ? "uncertain" : undefined);
  const retry = !!failure;
  let videoAction = retry ? "Tentar novamente" : "Gerar e baixar MP4";
  if (queued) videoAction = "Vídeo na fila…";
  if (generating) videoAction = "Gerando MP4…";
  if (ready) videoAction = mp4 ? "Baixar MP4 novamente" : "Baixar MP4";
  const valid = videoLink(link.trim());

  async function run(action: Material | "video", videoUrl = link.trim()) {
    if (lock.current || disabled) return;
    const requestVideo = action === "profileVideo";
    const fileName = "perfil-" + o.profileNo + (action === "profileLogo" ? "-logo.png" : "-video.mp4");
    if (action === "downloadVideo" && mp4) {
      download(mp4, fileName);
      return;
    }
    if (requestVideo && (!cloudReady || !o.page?.prompt || o.videoId || ready)) return;
    if (action === "video" && (!videoLink(videoUrl) || (!o.automatic && !checked))) return;

    lock.current = true;
    setError("");
    onBusy(true);
    const binding = {
      cardId: o.id,
      profileNo: o.profileNo,
      customerId: o.customerId,
      version: view.version,
      confirmed: true,
    };
    let requested = false;
    try {
      if (requestVideo) {
        const ok = await askConfirm({
          title: retry ? "Tentar gerar o vídeo novamente?" : "Autorizar a geração do vídeo?",
          message:
            (failure === "uncertain"
              ? "A tentativa anterior pode ter sido cobrada. Confira o consumo no Google Cloud antes de continuar.\n\n"
              : "") +
            "O Google Cloud vai gerar um vídeo vertical 9:16 de 10 segundos em 720p por cerca de US$ 0,70, fora dos créditos do Flow. A geração pode ser cobrada mesmo se o download falhar.",
          confirmLabel: failure === "uncertain" ? "Conferi e autorizo nova geração" : "Autorizar e gerar",
          accent: true,
        });
        if (!ok || !mounted.current) return;
      }
      setPending(action);
      if (action === "video") {
        const next = await http.post<AdsView>(ADS_ENDPOINT, { ...binding, action, manual: true, videoId: videoUrl });
        if (mounted.current) onUpdated(next);
        return;
      }
      requested = requestVideo;
      const { blob, version } = await getMaterial(action, {
        ...binding,
        ...(requestVideo && { confirmCost: true, retryChecked: retry }),
      });
      if (!mounted.current) return;
      if (requestVideo || action === "downloadVideo") {
        setMp4(blob);
        setUncertain(false);
        if (version)
          onUpdated({
            ...view,
            version,
            order: { ...o, uploadPending: false, videoFailure: undefined, mp4Ready: true },
            message: "Publique o vídeo e salve o link.",
          });
      }
      download(blob, fileName);
      if (requestVideo && !version) throw new Error("O vídeo foi gerado. Atualize o cartão para conferir a ordem.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível concluir a ação.");
      if ((requested || action === "video") && mounted.current) {
        const latest = await http.get<AdsView>(ADS_ENDPOINT + "?cardId=" + encodeURIComponent(o.id)).catch(() => null);
        if (!mounted.current) return;
        if (requested) setUncertain(!latest || latest.version === view.version);
        if (latest) {
          if (requested && latest.order.mp4Ready) setError("");
          onUpdated(latest);
        }
      }
    } finally {
      setPending(undefined);
      lock.current = false;
      onBusy(false);
    }
  }

  return (
    <section className="ads-box min-w-0 grid-cols-1">
      <div>
        <h3 className="flex items-center gap-2">
          <Video size={17} aria-hidden className="text-blue" /> AdsPower · Perfil {o.profileNo}
        </h3>
        <p className="mt-1 text-ink-2">
          {o.business || o.modelName} · {o.domain}
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" className="btn min-h-11" disabled={disabled} onClick={() => void run("profileLogo")}>
          <Download size={15} aria-hidden /> Baixar logo PNG
        </button>
        {!o.videoId && (
          <button
            type="button"
            className="btn min-h-11"
            disabled={disabled || (!ready && (!cloudReady || !o.page?.prompt))}
            onClick={() => void run(ready ? "downloadVideo" : "profileVideo")}
          >
            {ready ? <Download size={15} aria-hidden /> : <Video size={15} aria-hidden />}
            {videoAction}
          </button>
        )}
      </div>
      {!o.videoId && (
        <p className="text-xs text-ink-2">
          {ready
            ? "O MP4 está salvo nesta ordem. Você pode baixar novamente sem nova cobrança."
            : !cloudReady
              ? "Conecte o Google Cloud para gerar o vídeo. Se já publicou, cole o link abaixo."
              : !o.page?.prompt
                ? "Falta o roteiro do Easefy para gerar o vídeo."
                : "Google Cloud · 9:16 vertical · 10 segundos · 720 × 1280 · cerca de US$ 0,70 por geração."}
        </p>
      )}
      {retry && !ready && !o.videoId && !generating && view.status === "ads" && (
        <p role="status" className="text-sm text-orange">
          {failure === "rejected"
            ? "A solicitação foi recusada. Nenhum MP4 foi salvo nesta ordem."
            : "Nenhum MP4 foi salvo nesta ordem. A tentativa pode ter sido cobrada. Confira o consumo no Google Cloud antes de tentar novamente."}
        </p>
      )}
      <CopyText label="Título do vídeo" value={o.videoTitle} />
      <CopyText label="Descrição" value={[o.description, o.page?.link].filter(Boolean).join("\n")} />
      <div className="grid gap-3 border-t border-line pt-3">
        <p className="text-sm text-ink-2">
          {ready
            ? "Publique o vídeo no YouTube Studio pelo perfil " + o.profileNo + " do AdsPower e cole o link aqui."
            : "Se já tem um vídeo no canal do perfil " + o.profileNo + ", cole o link abaixo."}
          {o.automatic &&
            " O vídeo deve ter 10 segundos e estar público ou não listado. Ao colar o link, o agente avança."}
        </p>
        <label>
          Link do vídeo no YouTube
          <input
            type="url"
            disabled={disabled}
            className="input"
            autoComplete="off"
            maxLength={256}
            placeholder="https://youtu.be/…"
            value={link}
            aria-invalid={!!link.trim() && !valid}
            onChange={(e) => {
              const url = e.target.value.trim();
              setLink(e.target.value);
              setChecked(false);
              setError("");
              if (o.automatic && (e.nativeEvent as InputEvent).inputType === "insertFromPaste" && videoLink(url))
                void run("video", url);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
          />
        </label>
        {link.trim() && !valid && (
          <p className="text-xs text-red">Cole o link de compartilhamento do vídeo ou Short.</p>
        )}
        {!o.automatic && (
          <label className="ads-check">
            <input type="checkbox" disabled={!valid} checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            Conferi que o canal é da mesma conta do Google Ads e que o vídeo tem 10 segundos e está público ou não
            listado.
          </label>
        )}
        {error && (
          <p role="alert" className="text-sm text-red">
            {error}
          </p>
        )}
        <p role="status" className="text-sm text-ink-2 empty:hidden">
          {pending && progressText[pending]}
        </p>
        <button
          type="button"
          className="btn btn-primary min-h-11 w-full"
          disabled={disabled || (!o.automatic && !checked) || !valid}
          onClick={() => void run("video")}
        >
          Salvar link e continuar
        </button>
      </div>
    </section>
  );
}
