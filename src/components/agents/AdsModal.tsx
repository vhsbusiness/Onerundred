"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, Circle, CircleCheck, Copy, Megaphone, Plus } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { askConfirm, notify } from "@/components/ui/ConfirmProvider";
import { http } from "@/lib/client";
import {
  ADS_ENDPOINT,
  adsSteps,
  dailyBudget,
  nextStep,
  orderSteps,
  type AdsConfig,
  type AdsView,
} from "@/lib/ads-types";
import type { AgentOverview } from "@/lib/agent-types";
import { AgentSummary, TaskProgress } from "./AgentProgress";
import "./AdsModal.css";
import { DomainsPanel } from "./AdsDomains";
import { ProfileVideo, downloadProfileLogo } from "./AdsVideo";
import { Globe2, Download } from "lucide-react";
import { openProfile, ProfileAction } from "./AdsProfile";
import { DeleteAdsOrder } from "./DeleteAdsOrder";

type Props = { initialId?: string; campaigns?: AgentOverview["tasks"]; offline?: boolean; onClose: () => void; onChanged: () => void };
const titles = {
  account: "Validar conta",
  page: "Criar página no Easefy",
  dns: "Configurar CNAME",
  publish: "Publicar página",
  channel: "Conferir tarefa",
  video: "Verificar vídeo",
  goals: "Configurar conversões",
  billing: "Confirmar conferência",
  campaign: "Criar campanha pausada",
  activate: "Ativar campanha",
  brief: "Preparar ordem",
};
const message = (err: unknown) => (err instanceof Error ? err.message : "Não foi possível salvar a ordem.");
const detailUrl = (id: string) => ADS_ENDPOINT + "?cardId=" + encodeURIComponent(id);

function Connections({ config: c }: { config: AdsConfig }) {
  return (
    <section className="ads-box">
      <h3>Integrações</h3>
      {(
        [
          ["Páginas Easefy", c.easefy],
          ["GoDaddy", c.godaddy],

          ["Vídeo Cloud", c.cloud],
        ] as const
      ).map(([name, ready]) => (
        <div key={name} className="ads-connection">
          {name}
          <span className={ready ? "text-green" : "text-ink-2"}>{ready ? "Configurado" : "Pendente"}</span>
        </div>
      ))}
      <p className="text-xs leading-relaxed text-ink-2">
        O perfil identifica a conta do Google Ads. Quando a página estiver pronta, você receberá a tarefa de criar o
        canal do YouTube.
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
        <option value="">Aleatório · priorizar inéditos</option>
        {config.models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
            {m.uses === 0 ? " · Sem uso" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
function CampaignCopy({ order }: { order: AdsView["order"] }) {
  const copy = order.campaignCopy;
  if (!copy) return null;
  const groups = [
    { label: "Títulos", texts: copy.headlines },
    { label: "Títulos longos", texts: copy.longHeadlines },
    { label: "Descrições", texts: copy.descriptions },
  ];
  const count = groups.reduce((sum, group) => sum + group.texts.length, 0);
  return (
    <details className="ads-copy">
      <summary>{count} textos do anúncio no Google Ads</summary>
      <p>
        Empresa · <strong>{copy.business}</strong> · País · <strong>{order.country}</strong>
      </p>
      <p className="mt-1 text-ink-2">Demand Gen · Vídeo no YouTube · Maximizar conversões</p>
      {groups.map(({ label, texts }) => (
        <section key={label} className="mt-4">
          <h4 className="font-semibold">{label}</h4>
          <ol className="mt-1 list-decimal space-y-1 pl-5 marker:text-ink-2">
            {texts.map((text) => (
              <li key={text} dir="auto">{text}</li>
            ))}
          </ol>
        </section>
      ))}
    </details>
  );
}

function ActivationNotice() {
  return (
    <p className="text-sm leading-relaxed">
      Após configurar o PageView no Easefy, o agente ativa a campanha automaticamente, sem nova confirmação.{" "}
      <strong>R$ {dailyBudget}/dia em média por campanha, sem data de término.</strong>{" "}
      O gasto pode chegar a R$ {dailyBudget * 2} em um dia. Você cuida do pagamento e da tag de compra.
    </p>
  );
}

function AutomaticNotice() {
  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-ink-2">
        O agente publica a página, configura o DNS e gera um vídeo após a tarefa do canal. A foto usa saldo do Easefy
        (mínimo de US$ 1 disponível). O MP4 custa cerca de US$ 0,70 no Google Cloud. O agente configura as conversões e
        usa os botões do Google Ads para criar uma campanha comercial, sem propaganda política da União Europeia.
      </p>
      <ActivationNotice />
    </div>
  );
}

function Brief({ config: c, manage, busy }: { config: AdsConfig; manage: () => void; busy: boolean }) {
  const count = c.domains.filter((d) => d.state === "available").length;
  return (
    <div className="ads-columns">
      <div className="ads-fields">
        <label>
          País · sigla
          <input
            className="input uppercase"
            required
            name="country"
            maxLength={2}
            minLength={2}
            placeholder="BR, AU, US…"
          />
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
        <Model config={c} />
        <div className="ads-box col-span-full">
          <div className="flex flex-wrap gap-2 justify-between items-center">
            <h3 className="flex gap-2 items-center">
              <Globe2 className="text-blue" size={16} />
              Domínios
            </h3>
            <button type="button" className="btn btn-ghost text-sm" onClick={manage}>
              {count ? "Gerenciar domínios" : "Cadastrar domínios"}
            </button>
          </div>
          <p className="text-sm">
            <strong>
              {count} {count === 1 ? "disponível" : "disponíveis"}
            </strong>{" "}
            · O agente sorteia o domínio e o prefixo. A página termina em /store.
          </p>
        </div>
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
        <AutomaticNotice />
        {(!count || !c.easefy || !c.godaddy) && (
          <p className="text-xs text-orange">
            {!count
              ? "Cadastre um domínio para começar."
              : !c.easefy
                ? "Conecte o catálogo do Easefy."
                : "Conecte a GoDaddy para configurar o domínio."}
          </p>
        )}
        <button className="btn btn-primary w-full min-h-11" disabled={!count || !c.easefy || !c.godaddy}>
          {busy ? "Conferindo o perfil…" : "Criar e iniciar ordem"} <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}

export function AdsModal({ initialId, campaigns = [], offline, onClose, onChanged }: Props) {
  const [domainsOpen, setDomainsOpen] = useState(false);
  const [id, setId] = useState(initialId ?? "");
  const [list, setList] = useState(!initialId && !!campaigns.length);
  const [view, setView] = useState<AdsView>();
  const [config, setConfig] = useState<AdsConfig>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [useApi, setUseApi] = useState(true);
  const [retriedTags, setRetriedTags] = useState<string[]>([]);
  const locked = useRef(false);
  const o = view?.order;
  const step = o && nextStep(o);
  const entries = o ? orderSteps(o) : [];
  const cloud = useApi && !o?.videoId;
  const localExecution = !!o?.profileNo && (step === "goals" || step === "campaign" || step === "activate");
  const activation = !!o?.profileNo && !!o.campaign && step === "billing";
  const processing = view?.status === "adsBusy" || view?.status === "adsQueued";
  const installingTag = !!o?.autoActivate && step === "activate" && !o.pageViewInstalled;
  const tagError = o?.campaign?.status === "PAUSED" && !o.pageViewInstalled &&
    (o.executionError === true || (view?.status === "ads" && (installingTag || (activation && o.activationFlow === true))));
  const retryAutomatically = installingTag && tagError && view?.status === "ads" && !retriedTags.includes(id);
  const tagPending = installingTag && (processing || busy || retryAutomatically);
  const poll = !!o?.poll || processing || localExecution || (step === "channel" && !!o?.channelTask);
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
    let fetching = false;
    const update = () => {
      if (document.hidden || locked.current || fetching) return;
      fetching = true;
      const request = ++fetchId.current;
      http
        .get<AdsView>(detailUrl(id))
        .then((v) => {
          if (!off && fetchId.current === request) setView(v);
        })
        .catch(() => {})
        .finally(() => {
          fetching = false;
        });
    };
    const timer = setInterval(update, processing || localExecution ? 2500 : 6000);
    document.addEventListener("visibilitychange", update);
    return () => {
      off = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [id, poll, busy, processing, localExecution]);

  async function downloadLogo() {
    if (!view || busy || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await downloadProfileLogo(view);
    } catch (err) {
      setError(message(err));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const retryPageView = useCallback(async () => {
    if (!view || !tagError || busy || locked.current || processing) return;
    locked.current = true;
    setBusy(true);
    setError("");
    fetchId.current++;
    try {
      const next = await http.post<AdsView>(ADS_ENDPOINT, {
        action: "retryPageView", cardId: id, version: view.version,
      });
      setView(next);
      onChanged();
    } catch (err) {
      setError(message(err));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }, [view, tagError, busy, processing, id, onChanged]);

  useEffect(() => {
    if (!retryAutomatically || busy) return;
    // As consultas podem trazer outra versão da mesma falha. Só repetimos uma vez por ordem.
    const timer = setTimeout(() => {
      if (locked.current) return;
      setRetriedTags([...retriedTags, id]);
      void retryPageView();
    }, 0);
    return () => clearTimeout(timer);
  }, [retryAutomatically, busy, retriedTags, id, retryPageView]);

  async function onDeleted() {
    onChanged();
    if (!list) {
      onClose();
      return;
    }
    // A próxima ordem precisa enxergar o domínio liberado mesmo sem reabrir a lista.
    setConfig(undefined);
    try {
      setConfig(await http.get<AdsConfig>(ADS_ENDPOINT));
    } catch (err) {
      setError(message(err));
    }
  }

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
    if (locked.current || busy || domainsOpen || processing) return;
    const data = new FormData(event.currentTarget);
    const command = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    const start = command === "automate";
    const action = !o ? "create" : start ? "automate" : editing ? "edit" : step;
    if (!action || (o?.profileNo && action === "video") || (localExecution && !editing)) return;
    if (activation && (
      tagError || action !== "billing" || command !== "activate" || view?.status !== "ads" ||
      data.get("paymentReady") !== "on" || data.get("tagsReady") !== "on"
    )) return;
    locked.current = true;
    setBusy(true);
    setError("");
    fetchId.current++;
    try {
      const file = data.get("videoFile");
      const upload = file instanceof File && file.size > 0;
      const fields = Object.fromEntries(data);
      delete fields.videoFile;
      // Confere o perfil antes da reserva. Um login pendente não consome domínio nem saldo.
      if (action === "create") fields.detectedId = await openProfile(String(fields.profileNo), "");
      if (action === "automate" && o?.profileNo) fields.profileNo = o.profileNo;
      if (o?.profileNo && action === "account") {
        fields.detectedId = await openProfile(o.profileNo, o.customerId);
        fields.profileNo = o.profileNo;
      }
      const payVideo = action === "video" && cloud;
      if (upload && fields.videoId) throw new Error("Escolha o arquivo ou o link do vídeo.");
      const confirmText =
        !o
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
                  "/store assim que o DNS e o certificado forem validados."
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
                      ? "O Google Cloud vai gerar um vídeo vertical 9:16 de 10 s em 720p com o Omni 1.2 Flash por aproximadamente US$ 0,70, fora do saldo do Flow. O resultado será enviado como não listado ao canal " +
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
          automatic: action === "create" || start,
          ...((action === "create" || start) && { autoActivate: true }),
          confirmed: action === "create" || start || !!confirmText || activation,
          ...(activation && { activate: true }),
          confirmCost: action === "create" || start || ((action === "page" || payVideo) && !!confirmText),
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
  const active = o?.campaign?.status === "ENABLED";
  const paused = !active && (!!o?.campaign || view?.status === "done");
  const profileVideo = step === "video" && !!o?.profileNo;
  const gated =
    !!config &&
    ((!o?.profileNo && ["account", "goals", "campaign"].includes(step || "") && !config.google) ||
      (["page", "publish"].includes(step || "") && !config.easefy) ||
      ((step === "dns" || step === "page") && !config.godaddy) ||
      (step === "video" && !profileVideo && (!config.youtube || (cloud && !config.cloud))));
  return (
    <Modal
      open
      panelClassName="ads-panel"
      onClose={() => {
        if (domainsOpen) setDomainsOpen(false);
        else onClose();
      }}
      title={
        <div className="flex items-center gap-2">
          {!domainsOpen && !list && !initialId && !!campaigns.length && (
            <button
              className="btn btn-ghost"
              aria-label="Voltar às ordens"
              onClick={() => {
                setId("");
                setView(undefined);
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
            {domainsOpen
              ? "Domínios de aquecimento"
              : list
                ? "Google Ads"
                : o
                  ? "Aquecimento · " + (o.modelName || o.product)
                  : "Nova ordem de Google Ads"}
          </h2>
        </div>
      }
    >
      {error && (
        <p role="alert" className="mb-3 text-sm text-red">
          {error}
        </p>
      )}
      {domainsOpen && config && (
        <DomainsPanel
          domains={config.domains}
          onClose={() => setDomainsOpen(false)}
          onChange={(domains) => setConfig({ ...config, domains })}
        />
      )}
      <div hidden={domainsOpen}>
        {(list || (offline !== undefined && !busy && !id && !campaigns.length)) && (
          <div className="mb-3"><AgentSummary tasks={campaigns} offline={offline} /></div>
        )}
        {list ? (
          <div className="space-y-3">
            <div className="flex items-center flex-wrap justify-between gap-2">
              <button className="btn btn-ghost" disabled={!config} onClick={() => setDomainsOpen(true)}>
                <Globe2 size={16} />
                Domínios
              </button>
              <button className="btn btn-primary" onClick={() => openCard("")}>
                <Plus size={15} /> Nova ordem
              </button>
            </div>
            {campaigns.map((t) => (
              <div key={t.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                <button type="button" className="ads-summary" onClick={() => openCard(t.id)}>
                  <TaskProgress task={t} offline={offline} />
                </button>
                {!t.url && <DeleteAdsOrder cardId={t.id} title={t.title} onDeleted={onDeleted} />}
              </div>
            ))}
          </div>
        ) : !config || (id && !view) ? (
          <p role="status">{error ? "Reabra a ordem para tentar de novo." : "Carregando ordem…"}</p>
        ) : (
          <form onSubmit={submit} key={id + step + editing}>
            <fieldset disabled={busy || processing} className="min-w-0">
              {!o || !view ? (
                <Brief config={config} manage={() => setDomainsOpen(true)} busy={busy} />
              ) : (
                <div className="ads-columns">
                  <div className="min-w-0 space-y-4">
                    <div className="flex flex-wrap gap-2 text-sm">
                      <span className="pill">{o.country}</span>
                      <span className="pill">
                        {o.account || (o.profileNo ? "Perfil " + o.profileNo : o.customerId)}
                      </span>
                      <span className="pill">R$ 30/dia em média</span>
                      {o.automatic && !paused && !active && <span className="pill pill-blue">Automático</span>}
                      {paused && <span className="pill">Pausada</span>}
                      {active && <span className="pill pill-green">Ativa</span>}
                    </div>
                    <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">
                      {o.business} · {o.domain}/store
                    </p>
                    {!editing && (o.domainId || !o.campaign) && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {o.domainId && (
                          <button className="btn btn-ghost" type="button" onClick={() => setDomainsOpen(true)}>
                            <Globe2 size={15} />
                            Gerenciar domínios
                          </button>
                        )}
                        {!o.campaign && (
                          <DeleteAdsOrder cardId={id} title={o.product || o.title} onDeleted={onDeleted} />
                        )}
                      </div>
                    )}
                    {editing ? (
                      <div className="ads-fields">
                        <label className="col-span-full">
                          Título do anúncio
                          <input className="input" required name="title" defaultValue={o.title} maxLength={40} />
                        </label>
                        <label className="col-span-full">
                          Descrição
                          <input
                            className="input"
                            required
                            name="description"
                            defaultValue={o.description}
                            maxLength={90}
                          />
                        </label>
                        <label className="col-span-full">
                          Título do vídeo
                          <input
                            className="input"
                            required
                            name="videoTitle"
                            defaultValue={o.videoTitle}
                            maxLength={100}
                          />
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
                            {!o.page && !processing && (
                              <button className="btn btn-ghost text-xs" type="button" onClick={() => setEditing(true)}>
                                Editar
                              </button>
                            )}
                          </div>
                          <strong className="text-base">{o.title}</strong>
                          <p>{o.description}</p>
                          <p className="text-ink-2">Título no YouTube · {o.videoTitle}</p>
                          <CampaignCopy order={o} />
                        </section>
                        <div className="flex flex-wrap gap-3">
                          {o.page && <Out url={o.page.editor}>Revisar página</Out>}
                          {o.page?.link && <Out url={o.page.link}>Abrir site</Out>}
                          {o.videoId && <Out url={"https://youtu.be/" + o.videoId}>Ver vídeo</Out>}
                          {o.videoSource === "manual" && (
                            <span className="text-xs text-ink-2">Link informado por você</span>
                          )}
                          {o.campaign && (
                            <Out url={o.campaign.url}>{active ? "Abrir campanha ativa" : "Abrir campanha pausada"}</Out>
                          )}
                        </div>
                        {step === "account" && o.profileNo && (
                          <p className="text-sm text-ink-2">
                            Abra o AdsPower e o conector no Mac. Vou conferir a conta em uma nova aba do perfil{" "}
                            {o.profileNo}.{o.customerId && " ID esperado · " + o.customerId}
                          </p>
                        )}
                        {o.profileNo && !installingTag &&
                          (step === "goals" || step === "campaign" || step === "billing" || step === "activate") && (
                          <ProfileAction key={step} step={step} view={view} />
                        )}
                        {step === "page" && <Model config={config} selected={o.modelId} />}
                        {!o.automatic && o.profileNo && !poll && ["page", "dns", "publish"].includes(step ?? "") && (
                          <section className="ads-box">
                            <AutomaticNotice />
                            <button className="btn btn-primary" type="submit" value="automate">
                              Continuar no automático
                            </button>
                          </section>
                        )}
                        {step === "dns" && (
                          <p className="text-sm">
                            CNAME · {o.domain} → {o.page?.target}
                          </p>
                        )}
                        {step === "channel" && (
                          <section className="ads-box">
                            <h3>Criar canal do YouTube</h3>
                            <p>
                              Use o mesmo e-mail do Google Ads no perfil {o.profileNo} do AdsPower. Depois, conclua a
                              tarefa no seu quadro.{" "}
                              {o.automatic
                                ? "O agente vai gerar o vídeo assim que você concluir."
                                : "Após a conclusão, o vídeo será liberado."}
                            </p>
                            {o.channelTask && !o.channelBlocked && (
                              <a
                                className="btn btn-primary min-h-11 whitespace-normal"
                                href={"/quadros/" + o.channelTask.boardId + "?card=" + o.channelTask.cardId}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Abrir tarefa em {o.channelTask.listName} <ArrowUpRight size={15} />
                              </a>
                            )}
                            <button className="btn min-h-11" type="button" onClick={downloadLogo}>
                              <Download size={15} /> Baixar logo do Easefy
                            </button>
                          </section>
                        )}
                        {profileVideo && o.autoActivate && <ActivationNotice />}
                        {profileVideo && (
                          <ProfileVideo
                            key={o.id}
                            view={view}
                            cloudReady={config.cloud}
                            onBusy={setBusy}
                            onUpdated={(v) => {
                              setView(v);
                              onChanged();
                            }}
                          />
                        )}
                        {step === "video" && !profileVideo && (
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
                                <input type="checkbox" checked={cloud} onChange={(e) => setUseApi(e.target.checked)} />{" "}
                                Gerar pela API do Google e enviar ao YouTube · cerca de US$ 0,70{" "}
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
                                <input type="checkbox" name="retryChecked" /> Conferi o canal e o consumo no Cloud.
                                Autorizo uma nova tentativa.
                              </label>
                            )}
                          </div>
                        )}
                        {tagError && !tagPending && (
                          <div className="ads-box">
                            <p className="text-orange" role="alert">
                              A campanha está pausada. Configure o PageView no Easefy antes de ativar.
                            </p>
                            <button type="button" className="btn min-h-11 whitespace-normal" onClick={retryPageView}>
                              Repetir configuração no Easefy
                            </button>
                          </div>
                        )}
                        {step === "billing" && (
                          <div
                            className="space-y-3"
                            onChange={activation ? undefined : (event) => {
                              if (!o.automatic || !(event.target instanceof HTMLInputElement)) return;
                              const form = event.target.form;
                              if (event.target.checked && form?.checkValidity()) form.requestSubmit();
                            }}
                          >
                            {!o.profileNo && <Out url="https://ads.google.com/aw/overview">Conferir no Google Ads</Out>}
                            {activation && (
                              <section className="ads-box">
                                <h3>Campanha pausada</h3>
                                <p>Conta {o.customerId} · País {o.country} · Destino {o.page?.link}</p>
                                <p>
                                  Só ao confirmar abaixo, você autoriza o agente a ativar a campanha para veiculação
                                  com média de R$ {dailyBudget}/dia. O gasto diário pode chegar a R$ {dailyBudget * 2}.
                                </p>
                              </section>
                            )}
                            <p className="text-xs text-ink-2">
                              {o.pageViewInstalled
                                ? "PageView configurado no Easefy. Teste a visualização da página e a conversão de compra no site."
                                : "Confira as ações de compra e visualização, instale e teste as tags no site."}{" "}
                              Informe o cartão somente no Google.
                            </p>
                            <label className="ads-check">
                              <input type="checkbox" required name="paymentReady" /> Conferi o pagamento e as
                              verificações da conta.
                            </label>
                            <label className="ads-check">
                              <input type="checkbox" required name="tagsReady" disabled={tagError} /> Testei as tags. Somente pedidos reais
                              contam como compras.
                            </label>
                            {o.automatic && !activation && (
                              <label className="ads-check">
                                <input type="checkbox" required name="commercial" /> O anúncio é comercial e não contém
                                propaganda política da União Europeia.
                              </label>
                            )}
                            {o.automatic && !activation && (
                              <p className="text-xs text-ink-2">
                                Ao marcar os três itens, você autoriza a criação da campanha pausada.
                              </p>
                            )}
                          </div>
                        )}
                        {!o.profileNo && step === "campaign" && (
                          <label className="ads-check">
                            <input type="checkbox" required name="commercial" /> O anúncio é comercial e não contém
                            propaganda política da União Europeia.
                          </label>
                        )}
                        {tagPending ? (
                          <p role="status" className="text-sm text-ink-2">
                            Configurando o PageView no Easefy. A campanha será ativada automaticamente após a instalação.
                          </p>
                        ) : !tagError && (
                          <p role="status" className="text-sm text-ink-2">
                            {busy ? "Processando…" : view.message}
                          </p>
                        )}
                        {step &&
                          !processing &&
                          !profileVideo &&
                          !localExecution &&
                          (step !== "channel" || !o.channelTask || o.channelBlocked) && (
                            <button
                              className="btn btn-primary min-h-11 w-full whitespace-normal"
                              value={activation ? "activate" : undefined}
                              disabled={gated || !!o.poll || tagError || (activation && view.status !== "ads")}
                            >
                              {activation
                                ? "Confirmar e ativar por R$ " + dailyBudget + "/dia"
                                : o.automatic && step === "billing"
                                  ? "Continuar com os dados conferidos"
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
                      {entries.map((key) => (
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
                          {adsSteps[key]}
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
      </div>
    </Modal>
  );
}
