"use client";

import { useId, useRef, useState } from "react";
import { ArrowLeft, Globe2, LockKeyhole, LockKeyholeOpen, Plus, Search } from "lucide-react";
import { askConfirm, notify } from "@/components/ui/ConfirmProvider";
import { ADS_ENDPOINT, type AdsDomain } from "@/lib/ads-types";
import { http } from "@/lib/client";
import "./AdsDomains.css";

type Props = { domains: AdsDomain[]; onChange: (items: AdsDomain[]) => void; onClose: () => void };
type State = AdsDomain["state"];
const states = {
  available: { label: "Disponível", plural: "Disponíveis", tone: "pill-green" },
  reserved: { label: "Reservado", plural: "Reservados", tone: "pill-orange" },
  used: { label: "Usado", plural: "Usados", tone: "pill-blue" },
  blocked: { label: "Bloqueado", plural: "Bloqueados", tone: "pill-red" },
};
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function batch(zones: string) {
  const lines = zones
    .toLowerCase()
    .split("\n")
    .map((line) => line.trim());
  const entries = lines.filter(Boolean);
  const bad = lines.findIndex(
    (zone) =>
      zone &&
      (zone.startsWith("www.") ||
        !/\.[a-z]{2,63}$/.test(zone) ||
        !zone.split(".").every((part) => label.test(part)) ||
        zone.length > 247),
  );
  const error =
    entries.length > 100
      ? "Cadastre até 100 domínios por vez."
      : bad !== -1
        ? "Confira o domínio da linha " + (bad + 1) + ". Use apenas o nome registrado, como minhaloja.com.br."
        : "";
  return { entries, error };
}

export function DomainsPanel({ domains, onChange, onClose }: Props) {
  const id = useId();
  const [zones, setZones] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<State>();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const lock = useRef(false);
  const draft = batch(zones);
  const search = query.trim().toLowerCase();
  const visible = domains.filter((d) => (!filter || d.state === filter) && d.host.includes(search));
  const busy = !!pending;

  async function save(item?: AdsDomain) {
    if (lock.current || (!item && (!draft.entries.length || draft.error))) return;
    lock.current = true;
    setError("");
    try {
      const enabled = item?.state === "blocked";
      const action = enabled ? "Reativar" : "Bloquear";
      if (
        item &&
        !(await askConfirm({
          title: action + " domínio?",
          message:
            item.host.replace(/(.{24})/g, "$1\u200b") +
            "\n\n" +
            (enabled
              ? "O domínio volta ao estado anterior. Uma reserva ou um uso anterior continua valendo."
              : "O agente deixará de usar este domínio nas próximas etapas. O bloqueio mantém a reserva, o histórico de uso e o DNS."),
          confirmLabel: action,
          danger: !enabled,
        }))
      )
        return;
      setPending(item?.id ?? "add");
      const next = await http.post<AdsDomain[]>(
        ADS_ENDPOINT,
        item
          ? { action: "setDomainEnabled", domainId: item.id, enabled }
          : { action: "addDomains", zones: draft.entries.join("\n") },
      );
      onChange(next);
      if (item) {
        notify(enabled ? "Domínio reativado" : "Domínio bloqueado");
      } else {
        setZones("");
        setFilter(undefined);
        setQuery("");
        const added = next.filter((d) => !domains.some((old) => old.id === d.id)).length;
        notify(
          !added
            ? "Os domínios já estavam cadastrados"
            : added === 1
              ? "Domínio cadastrado"
              : added + " domínios cadastrados",
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível salvar os domínios. Tente novamente.");
    } finally {
      lock.current = false;
      setPending("");
    }
  }

  return (
    <section className="ads-domains" aria-labelledby={id}>
      <div className="domain-heading">
        <h3 id={id}>
          <Globe2 size={17} className="text-blue" aria-hidden /> Domínios da GoDaddy
        </h3>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
          <ArrowLeft size={15} aria-hidden /> Voltar
        </button>
      </div>
      <div className="ads-box domain-batch">
        <label className="domain-zones">
          <span>
            Domínios <small>{draft.entries.length} / 100</small>
          </span>
          <textarea
            className="input"
            rows={3}
            value={zones}
            disabled={busy}
            spellCheck={false}
            autoCapitalize="none"
            placeholder={"minhaloja.shop\noutraloja.com.br"}
            aria-invalid={!!draft.error}
            aria-describedby={id + "-hint"}
            onChange={(e) => {
              setZones(e.target.value);
              setError("");
            }}
          />
          <span id={id + "-hint"} aria-live="polite">
            {draft.error ? (
              <span className="text-red">{draft.error}</span>
            ) : (
              <small>Um domínio comprado por linha, sem www, subdomínio ou caminho.</small>
            )}
          </span>
        </label>
        <div className="space-y-2">
          <p>Cada nova ordem sorteia um domínio disponível e um prefixo. O endereço fica reservado para essa ordem.</p>
          <small>O cadastro no Onerundred não altera o DNS na GoDaddy.</small>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !draft.entries.length || !!draft.error}
          onClick={() => void save()}
        >
          <Plus size={16} aria-hidden /> {pending === "add" ? "Cadastrando…" : "Cadastrar domínios"}
        </button>
      </div>
      {error && (
        <p className="text-red" role="alert">
          {error}
        </p>
      )}
      <div className="domain-filters" role="group" aria-label="Filtrar por situação">
        {(Object.keys(states) as State[]).map((state) => (
          <button
            type="button"
            key={state}
            aria-pressed={state === filter}
            onClick={() => setFilter(state === filter ? undefined : state)}
          >
            {states[state].plural}
            <span className={"pill " + states[state].tone}>{domains.filter((d) => d.state === state).length}</span>
          </button>
        ))}
      </div>
      <label className="domain-search">
        <Search size={16} aria-hidden />
        <input
          type="search"
          className="input"
          aria-label="Buscar domínio"
          placeholder="Buscar domínio"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div role="status" className={visible.length ? "sr-only" : "domain-empty"}>
        {!domains.length
          ? "Nenhum domínio cadastrado."
          : !visible.length
            ? "Nenhum domínio encontrado."
            : visible.length === 1
              ? "1 domínio encontrado"
              : visible.length + " domínios encontrados"}
      </div>
      {!visible.length && (filter || query) && (
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            setQuery("");
            setFilter(undefined);
          }}
        >
          Limpar filtros
        </button>
      )}
      {!!visible.length && (
        <ul className="domain-list" aria-label="Domínios cadastrados" aria-busy={busy}>
          {visible.map((d) => {
            const state = states[d.state];
            const blocked = d.state === "blocked";
            const action = blocked ? "Reativar" : "Bloquear";
            const Icon = blocked ? LockKeyholeOpen : LockKeyhole;
            const url = d.orderId ? "https://" + d.host + "/store" : undefined;
            return (
              <li key={d.id}>
                <span>
                  {url ? (
                    <a href={url} target="_blank" rel="noopener noreferrer">
                      {url}
                    </a>
                  ) : (
                    d.zone
                  )}
                </span>
                <span className={"pill " + state.tone}>{state.label}</span>
                <button
                  type="button"
                  className="btn"
                  aria-label={action + " " + d.host}
                  disabled={busy}
                  onClick={() => void save(d)}
                >
                  <Icon size={14} aria-hidden /> {pending === d.id ? "Salvando…" : action}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
