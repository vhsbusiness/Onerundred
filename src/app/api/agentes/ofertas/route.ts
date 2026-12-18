import { json, readBody, withAdmin } from "@/lib/api";
import { findOffers, reuseOffer } from "@/lib/agent-reuse";

export const GET = withAdmin(async (user, req: Request) => {
  const params = new URL(req.url).searchParams;
  return json(await findOffers(user.id, Object.fromEntries(params)));
});

export const POST = withAdmin(async (user, req: Request) =>
  json(await reuseOffer(user.id, await readBody(req, 8 * 1024))),
);
