import { hear } from "@/lib/engine";
import { bad, json, sessionFrom, withStore } from "@/lib/http";

export const maxDuration = 300;

/** The user said (or typed) something to the guide. */
async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  if (typeof body.text !== "string") return bad("text is required");
  return json(await hear(session, body.text, body.via === "voice" ? "voice" : "text"));
}

export const POST = withStore(post);
