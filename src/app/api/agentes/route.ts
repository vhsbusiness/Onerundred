import { after } from "next/server";
import { ApiError, json, readBody, withAdmin } from "@/lib/api";
import { agentOverview } from "@/lib/agent-overview";
import { agentDetail, branchToAgent, editJob } from "@/lib/agent-jobs";
import { processAgentQueue } from "@/lib/agent-worker";
import { shortText } from "@/lib/organizer-input";

export const GET = withAdmin(async (user, req: Request) => {
  const id = new URL(req.url).searchParams.get("cardId");
  return json(id ? await agentDetail(user.id, id) : await agentOverview(user.id));
});

export const POST = withAdmin(async (user, req: Request) => {
  const body = await readBody(req, 16 * 1024);
  if (body.action === "branch") return json(await branchToAgent(user.id, body), { status: 201 });
  if (!body.action) throw new ApiError(400, "Ação obrigatória.");
  const detail = await editJob(user.id, shortText(body.cardId, "tarefa"), body);
  if (body.action === "run") after(processAgentQueue);
  return json(detail);
});
