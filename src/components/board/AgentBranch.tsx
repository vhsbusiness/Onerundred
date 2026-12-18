"use client";

import { ArrowUpRight, Bot, Check, Send } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { http } from "@/lib/client";
import type { MindNodeDTO } from "@/lib/types";

export function AgentBranch({ boardId, node, saving, onClose }: {
  boardId: string;
  node?: MindNodeDTO;
  saving: boolean;
  onClose: () => void;
}) {
  const [priority, setPriority] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [target, setTarget] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || saving || !node || target) return;
    setBusy(true);
    setError("");
    try {
      const result = await http.post<{ boardId: string; cardId: string }>("/api/agentes", {
        action: "branch", boardId, nodeId: node.id, priority,
      });
      setTarget(`/quadros/${result.boardId}?card=${result.cardId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível enviar o ramo.");
    } finally {
      setBusy(false);
    }
  }

  return <Modal open onClose={() => { if (!busy) onClose(); }} title={
    <h2 className="flex items-center gap-2 text-lg font-semibold">
      <Bot className="text-blue" size={20} /> Enviar ramo para Agentes
    </h2>
  }>
    {target ? <div className="space-y-4">
      <p role="status" className="flex items-start gap-2 text-sm">
        <Check size={18} className="shrink-0 text-green" />
        Tarefa criada em {priority === 1 ? "Tarefas principais" : "Tarefas secundárias"}. Abra a tarefa para configurar as etapas e autorizar o envio ao Easefy.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Voltar ao mapa</button>
        <Link href={target} className="btn btn-primary">Abrir tarefa <ArrowUpRight size={16} /></Link>
      </div>
    </div> : <form className="space-y-4" onSubmit={submit}>
      <p className="max-h-32 overflow-y-auto rounded-xl border border-line bg-well p-3 text-sm [overflow-wrap:anywhere]">
        {node?.title || "Ramo indisponível"}
      </p>
      <p className="text-sm text-ink-2">O título, os textos, links e imagens do ramo serão copiados para uma tarefa em rascunho. O mapa permanece igual.</p>
      <label className="block text-sm font-medium">Lista do quadro Agentes
        <select className="input mt-1" autoFocus value={priority} onChange={e => setPriority(e.target.value === "2" ? 2 : 1)} disabled={busy}>
          <option value="1">Tarefas principais</option>
          <option value="2">Tarefas secundárias</option>
        </select>
      </label>
      {error && <p role="alert" className="text-sm text-red">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={saving || busy || !node}>
          <Send size={15} /> {busy ? "Enviando…" : saving ? "Salvando ramo…" : "Criar tarefa"}
        </button>
      </div>
    </form>}
  </Modal>;
}
