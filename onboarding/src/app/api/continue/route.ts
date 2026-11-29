import { continueFromUpload } from "@/lib/engine";
import { bad, json, sessionFrom, withStore } from "@/lib/http";

export const maxDuration = 120;

/**
 * "That is all I have": the button under the drop area of card 2. Moves on to the document plan with whatever
 * was read, also with nothing at all. No model is asked and nothing is fetched.
 */
async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  return json(await continueFromUpload(session));
}

export const POST = withStore(post);
