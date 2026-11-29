import { continueFromUpload } from "@/lib/engine";
import { bad, json, sessionFrom, withSessionLock, withStore } from "@/lib/http";

export const maxDuration = 120;

/**
 * "That is all I have": the button under the drop area of card 2. Moves on to the document plan with whatever
 * was read, also with nothing at all. No model is asked and nothing is fetched.
 */
async function run(body: { sessionId?: unknown; [k: string]: any }) {
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  return json(await continueFromUpload(session));
}

async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  return withSessionLock(body.sessionId, () => run(body));
}

export const POST = withStore(post);
