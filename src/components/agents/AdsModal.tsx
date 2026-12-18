"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, Circle, CircleCheck, Copy, Megaphone, Plus } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { askConfirm, notify } from "@/components/ui/ConfirmProvider";
import { http } from "@/lib/client";
import { ADS_ENDPOINT, adsSteps, dailyBudget, nextStep, type AdsConfig, type AdsStep, type AdsView } from "@/lib/ads-types";
import { AGENT_LABEL, type AgentOverview } from "@/lib/agent-types";
import "./AdsModal.css";
import { openProfile, ProfileAction } from "./AdsProfile";

type Props = { initialId?: string; campaigns?: AgentOverview["tasks"]; onClose: () => void; onChanged: () => void };
const titles = {
  account: "Validar conta",
  page: "Criar página no Easefy",
  dns: "Configurar CNAME",
  publish: "Publicar página",
  video: "Verificar vídeo",
  goals: "Configurar conversões",
  billing: "Confirmar conferência",
  campaign: "Criar campanha pausada",
  brief: "Preparar ordem",
};
const message = (err: unknown) => (err instanceof Error ? err.message : "Não foi possível salvar a ordem.");
const detailUrl = (id: string) => ADS_ENDPOINT + "?cardId=" + encodeURIComponent(id);
const entries = Object.entries(adsSteps) as [AdsStep, string][];

function Connections({ config: c }: { config: AdsConfig }) {
  return (
    <section className="ads-box">
      <h3>Integrações</h3>
      {(
        [
          ["Páginas Easefy", c.easefy],
          ["GoDaddy", c.godaddy],
          ["YouTube", c.youtube],
          ["Vídeo Cloud", c.cloud],
        ] as const
      ).map(([name, ready]) => (
        <div key={name} className="ads-connection">
          {name}
          <span className={ready ? "text-green" : "text-ink-2"}>{ready ? "Configurado" : "Pendente"}</span>
        </div>
      ))}
      <p className="text-xs leading-relaxed text-ink-2">
        Você pode preparar a ordem agora. Os serviços pendentes precisam de autorização para executar as etapas externas.
      </p>
    </section>
  );
}
function Out({ url, children }: { url: string; children: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-sm text-blue hover:underline"
    >
      {children} <ArrowUpRight size={14} />
    </a>
  );
}
function Model({ config, selected }: { config: AdsConfig; selected?: string }) {
  return (
    <label>
      Modelo da página
      <select
        className="input"
        name="modelId"
        defaultValue={selected}
        required={selected !== undefined}
        disabled={!!selected}
      >
        <option value="">Escolher no Easefy</option>
        {config.models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
    </label>
  );
}
function Brief({ config: c }: { config: AdsConfig }) {
  return (
    <div className="ads-columns">
      <div className="ads-fields">
        <label className="col-span-full">
          Produto ou serviço
          <input
            autoComplete="off"
            className="input"
            required
            name="product"
            maxLength={80}
            placeholder="Ex. Camisa de linho"
          />
        </label>
        <label>
          Marca
          <input autoComplete="off" className="input" required name="business" maxLength={25} placeholder="Nome da marca" />
        </label>
        <label>
          País · sigla
          <input className="input uppercase" required name="country" maxLength={2} minLength={2} placeholder="BR, AU, US…" />
        </label>
        <label>
          Nº do perfil AdsPower
          <input
            className="input"
            autoComplete="off"
            name="profileNo"
            required
            placeholder="Ex. 114"
            inputMode="numeric"
            pattern="[1-9][0-9]{0,9}"
            maxLength={10}
          />
        </label>
        <label>
          Orçamento médio diário
          <input className="input" value="R$ 30,00" readOnly />
        </label>
        <label className="col-span-full">
          ID do Google Ads · opcional para conferência
          <input
            className="input"
            autoComplete="off"
            name="customerId"
            placeholder="Detectar pelo perfil aberto no Mac"
            inputMode="numeric"
            maxLength={14}
          />
        </label>
        <label className="col-span-full">
          Subdomínio da página
          <input
            autoComplete="off"
            className="input"
            name="domain"
            placeholder="guia.minhaloja.com.br"
            required
            maxLength={253}
          />
        </label>
        {c.models.length > 0 && <Model config={c} />}
        <label className={!c.models.length ? "col-span-full" : ""}>
          Canal do YouTube · opcional
          <input
            autoComplete="off"
            className="input"
            name="channelId"
            placeholder="ID do canal ou link /channel/"
            maxLength={120}
          />
        </label>
        <label>
          Ramo do mapa mental
          <select name="branchId" className="input">
            <option value="">Sem vínculo</option>
            {c.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Lista
          <select name="priority" className="input">
            <option value="1">Tarefas principais</option>
            <option value="2">Tarefas secundárias</option>
          </select>
        </label>
      </div>
      <div className="space-y-3">
        <Connections config={c} />
        <p className="text-xs leading-relaxed text-ink-2">
          A ordem salva os textos sem custo. Para conferir a conta, mantenha o AdsPower e o conector abertos no Mac. A
          campanha será criada pausada.
        </p>
        <button className="btn btn-primary w-full min-h-11">
          Preparar ordem <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}

export function AdsModal({ initialId, campaigns = [], onClose, onChanged }: Props) {
  const [id, setId] = useState(initialId ?? "");
  const [list, setList] = useState(!initialId && !!campaigns.length);
  const [view, setView] = useState<AdsView>();
  const [config, setConfig] = useState<AdsConfig>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [useApi, setUseApi] = useState(true);
  const locked = useRef(false);
  const o = view?.order;
  const step = o && nextStep(o);
  const cloud = useApi && !o?.videoId;
  const localScript = !!o?.profileNo && (step === "goals" || step === "campaign");
  const poll = !!o?.poll || view?.status === "adsBusy";
  const fetchId = useRef(0);
  useEffect(() => {
    const request = ++fetchId.current;
    let disposed = false;
    http
      .get<AdsConfig>(ADS_ENDPOINT)
      .then((c) => {
        if (!disposed) setConfig(c);
      })
      .catch((e) => {
        if (!disposed) setError(message(e));
      });
    if (id)
      http
        .get<AdsView>(detailUrl(id))
        .then((v) => {
          if (!disposed && fetchId.current === request) setView(v);
        })
        .catch((e) => {
          if (!disposed) setError(message(e));
        });
    return () => {
      disposed = true;
    };
  }, [id]);
  useEffect(() => {
    if (!poll || !id || busy) return;
    let off = false;
    const timer = setInterval(() => {
      if (document.hidden || locked.current) return;
      const request = ++fetchId.current;
      http
        .get<AdsView>(detailUrl(id))
        .then((v) => {
          if (!off && fetchId.current === request) setView(v);
        })
        .catch(() => {});
    }, 6000);
    return () => {
      off = true;
      clearInterval(timer);
    };
  }, [id, poll, busy]);

  function openCard(target: string) {
    setEditing(false);
    setUseApi(true);
    setList(false);
    setError("");
    setView(undefined);
    setId(target);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const data = new FormData(event.currentTarget);
    const action = !o ? "create" : editing ? "edit" : step;
    if (!action) return;
    locked.current = true;
    setBusy(true);
    setError("");
    fetchId.current++;
    try {
      const file = data.get("videoFile");
      const upload = file instanceof File && file.size > 0;
      const fields = Object.fromEntries(data);
      delete fields.videoFile;
      if (o?.profileNo && action === "account") {
        fields.detectedId = await openProfile(o.profileNo, o.customerId);
        fields.profileNo = o.profileNo;
      }
      const payVideo = action === "video" && cloud;
      if (upload && fields.videoId) throw new Error("Escolha o arquivo ou o link do vídeo.");
      const confirmText =
        !o || (localScript && !editing)
          ? ""
          : action === "page"
            ? "O Easefy vai gerar a foto da página de " +
              o.product +
              " e debitar o custo real da geração. É necessário pelo menos US$ 1 de saldo. A página ficará em rascunho."
            : action === "dns"
              ? "Autorizar a GoDaddy a criar o CNAME de " +
                o.domain +
                " para " +
                o.page?.target +
                "? Um conflito interrompe a etapa."
              : action === "publish"
                ? "A página de " +
                  o.product +
                  " ficará pública em https://" +
                  o.domain +
                  "/ assim que o DNS e o certificado forem validados."
                : action === "goals"
                  ? "Usar ou criar as conversões de compra e visualização na conta " +
                    o.customerId +
                    "? A criação pode ativar o acompanhamento de conversões e afetar metas padrão."
                  : action === "campaign"
                    ? "Criar campanha Demand Gen pausada na conta " +
                      o.customerId +
                      ", para " +
                      o.country +
                      ", com destino " +
                      o.page?.link +
                      " e média de R$ 30 por dia? Depois da ativação, o gasto de um dia pode chegar a R$ 60."
                    : payVideo
                      ? "O Google Cloud vai gerar um vídeo de 10 s em 720p com o Omni 1.2 Flash por aproximadamente US$ 0,70, fora do saldo do Flow. O resultado será enviado como não listado ao canal " +
                        fields.channelId +
                        ". Pessoas com o link poderão assistir. Se o envio falhar, a geração ainda pode ser cobrada."
                      : upload
                        ? "Enviar o vídeo como não listado para o canal " +
                          fields.channelId +
                          "? Qualquer pessoa com o link poderá assistir."
                        : "";
      if (
        confirmText &&
        !(await askConfirm({
          title: "Conferir etapa",
          message: confirmText,
          confirmLabel: payVideo ? "Gerar e enviar" : upload ? "Enviar ao YouTube" : titles[step!],
        }))
      )
        return;
      let next: AdsView;
      if (view && o && upload) {
        if (file.size > 24 * 1024 * 1024 || !["video/mp4", "video/webm"].includes(file.type))
          throw new Error("Selecione MP4 ou WebM com até 24 MB.");
        const result = await fetch(ADS_ENDPOINT, {
          method: "POST",
          body: file,
          headers: {
            "Content-Type": file.type,
            "X-Order-Id": o.id,
            "X-Order-Version": view.version,
            "X-Channel-Id": String(fields.channelId),
            "X-Synthetic-Media": String(fields.synthetic === "on"),
            "X-Confirm-Upload": "unlisted",
            "X-Retry-Checked": String(fields.retryChecked === "on"),
          },
        });
        const response = await result.json();
        if (!result.ok) throw new Error(response.error || "Verifique o vídeo no canal antes de reenviar.");
        next = response;
      } else {
        next = await http.post<AdsView>(ADS_ENDPOINT, {
          ...fields,
          action,
          cardId: id,
          version: view?.version,
          priority: Number(fields.priority),
          confirmed: !!confirmText || localScript,
          confirmCost: (action === "page" || payVideo) && !!confirmText,
          cloud: payVideo,
          retryChecked: fields.retryChecked === "on",
          target: o?.page?.target,
          domain: o?.domain ?? fields.domain,
          dailyBudget,
          commercial: fields.commercial === "on",
          tagsReady: fields.tagsReady === "on",
          paymentReady: fields.paymentReady === "on",
        });
      }
      setView(next);
      setId(next.order.id);
      setEditing(false);
      setUseApi(!next.order.uploadPending);
      onChanged();
    } catch (err) {
      setError(message(err));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  const paused = view?.status === "done";
  const gated =
    !!config &&
    ((!o?.profileNo && ["account", "goals", "campaign"].includes(step || "") && !config.google) ||
      (["page", "publish"].includes(step || "") && !config.easefy) ||
      (step === "dns" && !config.godaddy) ||
      (step === "video" && (!config.youtube || (cloud && !config.cloud))));
  return (
    <Modal
      open
      panelClassName="ads-panel"
      onClose={onClose}
      title={
        <div className="flex items-center gap-2">
          {!list && !initialId && !!campaigns.length && (
            <button
              className="btn btn-ghost"
              aria-label="Voltar às ordens"
              onClick={() => {
                setList(true);
                setError("");
              }}
              disabled={busy}
            >
              <ArrowLeft size={16} />
            </button>
          )}
          <Megaphone className="shrink-0 text-blue" size={21} />
          <h2 className="text-lg font-semibold">
            {list ? "Google Ads" : o ? "Google Ads · " + o.product : "Nova ordem de Google Ads"}
          </h2>
        </div>
      }
    >
      {error && (
        <p role="alert" className="mb-3 text-sm text-red">
          {error}
        </p>
      )}
      {list ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3>Ordens de campanha</h3>
            <button className="btn btn-primary" onClick={() => openCard("")}>
              <Plus size={15} /> Nova ordem
            </button>
          </div>
          {campaigns.map((t) => (
            <button key={t.id} className="ads-summary" onClick={() => openCard(t.id)}>
              <span className="min-w-0">
                <strong>{t.title}</strong>
                <small className="block text-ink-2">{t.message}</small>
              </span>
              <span className="pill">{AGENT_LABEL[t.status]}</span>
            </button>
          ))}
        </div>
      ) : !config || (id && !view) ? (
        <p role="status">{error ? "Reabra a ordem para tentar de novo." : "Carregando ordem…"}</p>
      ) : (
        <form onSubmit={submit} key={id + step + editing}>
          <fieldset disabled={busy || view?.status === "adsBusy"} className="min-w-0">
            {!o || !view ? (
              <Brief config={config} />
            ) : (
              <div className="ads-columns">
                <div className="min-w-0 space-y-4">
                  <div className="flex flex-wrap gap-2 text-sm">
                    <span className="pill">{o.country}</span>
                    <span className="pill">{o.account || (o.profileNo ? "Perfil " + o.profileNo : o.customerId)}</span>
                    <span className="pill">R$ 30/dia em média</span>
                    {paused && <span className="pill pill-green">Pausada</span>}
                  </div>
                  <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">
                    {o.business} · {o.domain}
                  </p>
                  {editing ? (
                    <div className="ads-fields">
                      <label className="col-span-full">
                        Título do anúncio
                        <input className="input" required name="title" defaultValue={o.title} maxLength={40} />
                      </label>
                      <label className="col-span-full">
                        Descrição
                        <input className="input" required name="description" defaultValue={o.description} maxLength={90} />
                      </label>
                      <label className="col-span-full">
                        Título do vídeo
                        <input className="input" required name="videoTitle" defaultValue={o.videoTitle} maxLength={100} />
                      </label>
                      <button className="btn btn-ghost" type="button" onClick={() => setEditing(false)}>
                        Cancelar
                      </button>
                      <button className="btn btn-primary">Salvar textos</button>
                    </div>
                  ) : (
                    <>
                      <section className="ads-box">
                        <div className="flex items-center justify-between">
                          <h3>Textos da campanha</h3>
                          {!o.page && (
                            <button className="btn btn-ghost text-xs" type="button" onClick={() => setEditing(true)}>
                              Editar
                            </button>
                          )}
                        </div>
                        <strong className="text-base">{o.title}</strong>
                        <p>{o.description}</p>
                        <p className="text-ink-2">YouTube · {o.videoTitle}</p>
                      </section>
                      <div className="flex flex-wrap gap-3">
                        {o.page && <Out url={o.page.editor}>Revisar página</Out>}
                        {o.page?.link && <Out url={o.page.link}>Abrir site</Out>}
                        {o.videoId && <Out url={"https://youtu.be/" + o.videoId}>Ver vídeo</Out>}
                        {o.campaign && <Out url={o.campaign.url}>Abrir campanha pausada</Out>}
                      </div>
                      {step === "account" && o.profileNo && (
                        <p className="text-sm text-ink-2">
                          Abra o AdsPower e o conector no Mac. Vou conferir a conta em uma nova aba do perfil {o.profileNo}.
                          {o.customerId && " ID esperado · " + o.customerId}
                        </p>
                      )}
                      {o.profileNo && (step === "goals" || step === "campaign" || step === "billing") && (
                        <ProfileAction key={step} step={step} view={view} />
                      )}
                      {step === "page" && <Model config={config} selected={o.modelId} />}
                      {step === "dns" && (
                        <p className="text-sm">
                          CNAME · {o.domain} → {o.page?.target}
                        </p>
                      )}
                      {step === "video" && (
                        <div className="space-y-3">
                          <label>
                            Prompt do vídeo · 10 segundos
                            <textarea className="input" readOnly rows={4} value={o.page?.prompt} />
                          </label>
                          <div className="flex flex-wrap gap-3">
                            <button
                              className="btn"
                              type="button"
                              onClick={() =>
                                void navigator.clipboard
                                  .writeText(o.page!.prompt)
                                  .then(() => notify("Prompt copiado"))
                                  .catch(() => notify("Selecione e copie o prompt.", "error"))
                              }
                            >
                              <Copy size={14} /> Copiar
                            </button>
                            {!cloud && <Out url="https://labs.google/fx/tools/flow">Abrir Flow</Out>}
                            <Out url="https://www.youtube.com/channel_switcher">Meus canais</Out>
                          </div>
                          <label>
                            ID do canal
                            <input
                              required
                              className="input"
                              name="channelId"
                              defaultValue={o.channelId}
                              readOnly={!!o.channelId}
                              placeholder="UC…"
                            />
                          </label>
                          {!o.videoId && (
                            <label className="ads-check">
                              <input type="checkbox" checked={cloud} onChange={(e) => setUseApi(e.target.checked)} /> Gerar
                              pela API do Google e enviar ao YouTube · cerca de US$ 0,70{" "}
                              {config.cloud ? "" : "· Cloud pendente"}
                            </label>
                          )}
                          {!cloud && (
                            <label>
                              Vídeo do YouTube
                              <input
                                className="input"
                                name="videoId"
                                defaultValue={o.videoId}
                                placeholder="Cole o link ou anexe um arquivo abaixo"
                              />
                            </label>
                          )}
                          {!cloud && !o.videoId && (
                            <label>
                              Ou enviar como não listado · MP4 ou WebM, até 24 MB
                              <input type="file" className="input" name="videoFile" accept="video/mp4,video/webm" />
                            </label>
                          )}
                          {!cloud && !o.videoId && (
                            <label className="ads-check">
                              <input type="checkbox" name="synthetic" defaultChecked />
                              Informar ao YouTube que o arquivo tem conteúdo realista gerado ou alterado por IA.
                            </label>
                          )}
                          {o.uploadPending && (
                            <label className="ads-check">
                              <input type="checkbox" name="retryChecked" /> Conferi o canal e o consumo no Cloud. Autorizo
                              uma nova tentativa.
                            </label>
                          )}
                        </div>
                      )}
                      {step === "billing" && (
                        <div className="space-y-3">
                          {!o.profileNo && <Out url="https://ads.google.com/aw/overview">Conferir no Google Ads</Out>}
                          <p className="text-xs text-ink-2">
                            Confira as ações de compra e visualização, instale e teste as tags no site. Informe o cartão
                            somente no Google.
                          </p>
                          <label className="ads-check">
                            <input type="checkbox" required name="paymentReady" /> Conferi o pagamento e as verificações da
                            conta.
                          </label>
                          <label className="ads-check">
                            <input type="checkbox" required name="tagsReady" /> Testei as tags. Somente pedidos reais contam
                            como compras.
                          </label>
                        </div>
                      )}
                      {!o.profileNo && step === "campaign" && (
                        <label className="ads-check">
                          <input type="checkbox" required name="commercial" /> O anúncio é comercial e não contém propaganda
                          política da União Europeia.
                        </label>
                      )}
                      <p role="status" className="text-sm text-ink-2">
                        {busy ? "Processando…" : view.message}
                      </p>
                      {step && (
                        <button className="btn btn-primary min-h-11 w-full" disabled={gated || !!o.poll}>
                          {localScript
                            ? "Registrar resultado do Google Ads"
                            : step === "account" && o.profileNo
                              ? "Abrir perfil e conferir conta"
                              : o.poll
                                ? "Conferindo automaticamente…"
                                : step === "video"
                                  ? cloud
                                    ? "Revisar geração e envio"
                                    : "Continuar com o vídeo"
                                  : titles[step]}
                        </button>
                      )}
                      {gated && <Connections config={config} />}
                    </>
                  )}
                </div>
                <section className="ads-box">
                  <h3>
                    Progresso · {o.complete.length} de {entries.length}
                  </h3>
                  <ol className="space-y-3">
                    {entries.map(([key, label]) => (
                      <li
                        key={key}
                        className={
                          "flex items-start gap-2 text-sm " +
                          (key === step ? "font-semibold text-blue" : o.complete.includes(key) ? "" : "text-ink-2")
                        }
                      >
                        {o.complete.includes(key) ? (
                          <CircleCheck size={16} className="mt-0.5 shrink-0 text-green" />
                        ) : key === step ? (
                          <ChevronRight size={16} className="mt-0.5 shrink-0" />
                        ) : (
                          <Circle size={16} className="mt-0.5 shrink-0" />
                        )}
                        {label}
                      </li>
                    ))}
                  </ol>
                  {o.branchId && (
                    <p className="flex items-center gap-2 text-xs text-ink-2">
                      {!o.mapIssue && <Check size={14} />}
                      {o.mapIssue ? "Ramo indisponível. Confira o mapa." : "Vinculado ao mapa mental"}
                    </p>
                  )}
                </section>
              </div>
            )}
          </fieldset>
        </form>
      )}
    </Modal>
  );
}
