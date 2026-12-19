import { Bot, Check, CircleAlert, ClipboardCheck, Clock, Images, UserRound } from "lucide-react";
import { AGENT_LABEL, type AgentStatus } from "@/lib/agent-types";

const badges = {
  ads: { tone: "pill-blue", icon: Bot },
  adsQueued: { tone: "pill-blue", icon: Clock },
  adsBusy: { tone: "pill-blue", icon: Clock },
  draft: { tone: "", icon: Bot },
  queued: { tone: "pill-blue", icon: Clock },
  waiting: { tone: "pill-orange", icon: UserRound },
  running: { tone: "pill-blue", icon: Bot },
  review: { tone: "pill-orange", icon: ClipboardCheck },
  generating: { tone: "pill-blue", icon: Images },
  attention: { tone: "pill-orange", icon: CircleAlert },
  done: { tone: "pill-green", icon: Check },
  error: { tone: "pill-red", icon: CircleAlert },
  uncertain: { tone: "pill-orange", icon: CircleAlert },
};

export function AgentStatusBadge({ status = "draft" }: { status?: AgentStatus }) {
  const { tone, icon: Icon } = badges[status];
  return <span className={`pill ${tone}`}><Icon size={14} aria-hidden="true" /> {AGENT_LABEL[status]}</span>;
}
