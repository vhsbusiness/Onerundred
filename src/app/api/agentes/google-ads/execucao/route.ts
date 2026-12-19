import { handle, json, readBody } from "@/lib/api";
import { executeRun } from "@/lib/ads-run";

// Somente as credenciais de uso único emitidas por uma ordem autenticada.
export const POST = handle(async (request: Request) =>
  json(await executeRun(await readBody(request, 2048), request.headers.get("authorization"))),
);
