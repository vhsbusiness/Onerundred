import { Bot, Check, CircleAlert, Clock, UserRound } from "lucide-react";
import { AGENT_LABEL, type AgentStatus } from "@/lib/agent-types";

const badges = {
  draft: { tone: "", icon: Bot },
  queued: { tone: "pill-blue", icon: Clock },
  waiting: { tone: "pill-orange", icon: UserRound },
  running: { tone: "pill-blue", icon: Bot },
  done: { tone: "pill-green", icon: Check },
  error: { tone: "pill-red", icon: CircleAlert },
  uncertain: { tone: "pill-orange", icon: CircleAlert },
};

export function AgentStatusBadge({ status = "draft" }: { status?: AgentStatus }) {
  const { tone, icon: Icon } = badges[status];
  return <span className={`pill ${tone}`}><Icon size={14} aria-hidden="true" /> {AGENT_LABEL[status]}</span>;
}
