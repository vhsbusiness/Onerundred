import { requireAdminPage } from "@/lib/current-user";
import { agentOverview } from "@/lib/agent-overview";
import AgentCenter from "@/components/agents/AgentCenter";

export const metadata = { title: "Agentes · Onerundred" };

export default async function AgentsPage() {
  const user = await requireAdminPage();
  return <AgentCenter initial={await agentOverview(user.id)} />;
}
