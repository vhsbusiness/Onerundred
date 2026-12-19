import { json, readBody, withAdmin } from "@/lib/api";
import { listAgentAlerts, readAgentAlerts } from "@/lib/agent-idle";

export const GET = withAdmin(async user => json(await listAgentAlerts(user.id)));

export const POST = withAdmin(async (user, req: Request) =>
  json(await readAgentAlerts(user.id, await readBody(req, 1024))),
);
