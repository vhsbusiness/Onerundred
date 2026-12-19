import { ApiError, json, readBody, withAdmin } from "@/lib/api";
import { beginAgentRequest, endAgentRequest } from "@/lib/agent-idle";

// A conferência do perfil roda no Mac. Nenhum ID de conta ou de perfil é enviado aqui.
export const POST = withAdmin(async (user, req: Request) => {
  const body = await readBody(req, 1024);
  if (body.action === "start") return json({ id: await beginAgentRequest(user.id) });
  if (body.action !== "end" || typeof body.id !== "string" || !/^[0-9a-f-]{36}$/.test(body.id))
    throw new ApiError(400, "Informe a atividade do perfil.");
  await endAgentRequest(user.id, body.id);
  return json({ ok: true });
});
