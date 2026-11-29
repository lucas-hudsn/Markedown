import { confirmLooksRight } from "@/lib/engine";
import { bad, json, sessionFrom, withStore } from "@/lib/http";

/** "Looks right": the owner confirms, in one click, every value that nothing in the sources contradicts. */
async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  return json(await confirmLooksRight(session));
}

export const POST = withStore(post);
