import { hear } from "@/lib/engine";
import { bad, json, sessionFrom, withSessionLock, withStore } from "@/lib/http";

export const maxDuration = 300;

/** The user said (or typed) something to the guide. */
async function run(body: { sessionId?: unknown; [k: string]: any }) {
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  if (typeof body.text !== "string") return bad("text is required");
  return json(await hear(session, body.text, body.via === "voice" ? "voice" : "text"));
}

async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  return withSessionLock(body.sessionId, () => run(body));
}

export const POST = withStore(post);
