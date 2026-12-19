import { Activity, Check, CircleAlert, Clock, UserRound } from "lucide-react";
import { isAgentActive } from "@/lib/agent-activity";
import type { AgentOverview } from "@/lib/agent-types";

type Task = AgentOverview["tasks"][number];
const stateInfo = {
  working: { label: "Trabalhando", tone: "pill-blue", icon: Activity },
  queued: { label: "Na fila", tone: "", icon: Clock },
  waiting: { label: "Sua vez", tone: "pill-orange", icon: UserRound },
  external: { label: "Aguardando serviço", tone: "pill-blue", icon: Clock },
  issue: { label: "Revisar", tone: "pill-red", icon: CircleAlert },
  draft: { label: "Rascunho", tone: "", icon: Clock },
  ready: { label: "Pronto", tone: "pill-green", icon: Check },
  done: { label: "Concluída", tone: "pill-green", icon: Check },
  offline: { label: "Sem conexão", tone: "", icon: CircleAlert },
};

export function AgentSummary({ tasks, offline }: { tasks: Task[]; offline?: boolean }) {
  const active = tasks.filter(isAgentActive);
  const open = tasks.filter(t => !["done", "ready"].includes(t.activity.state)).length;
  const detail = active.length
    ? active.length > 1 ? active.length + " tarefas em andamento" : active[0].activity.stage
    : open > 0 ? open === 1 ? "1 tarefa pendente" : open + " tarefas pendentes" : "Nenhuma tarefa pendente";
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
      <span className={"flex items-center gap-1.5 font-semibold " + (!offline && active.length ? "text-blue" : "")}>
        <span className="size-1.5 rounded-full bg-current" aria-hidden />
        {offline ? "Sem conexão" : active.length ? "Trabalhando" : "Em espera"}
      </span>
      <span>{offline ? "Exibindo a última consulta" : detail}</span>
    </div>
  );
}

export function TaskProgress({ task, offline }: { task: Task; offline?: boolean }) {
  const { label, tone, icon: Icon } = stateInfo[offline ? "offline" : task.activity.state];
  const message = task.message;
  return (
    <>
      <span className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
        <strong className="font-semibold">{task.title}</strong>
        <span className="text-sm tabular-nums">{task.activity.stage}</span>
        {message && !message.startsWith("Próxima etapa · ") && !message.startsWith("Processando · ") && (
          <small className="text-xs text-ink-2">{message}</small>
        )}
      </span>
      <span className={`pill ${tone} shrink-0`}>
        <Icon size={13} aria-hidden /> {label}
      </span>
    </>
  );
}
