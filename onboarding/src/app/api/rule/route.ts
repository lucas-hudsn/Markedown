import { decideRules } from "@/lib/engine";
import { bad, json, sessionFrom } from "@/lib/http";

/** Confirm or drop rules the guide proposed from a brand guide's own text. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  if (body.action !== "confirm" && body.action !== "drop") return bad("action must be confirm or drop");
  const ids = body.ids === "all" ? "all" : Array.isArray(body.ids) ? body.ids.map(String).slice(0, 200) : null;
  if (!ids) return bad("ids must be a list of rule ids, or \"all\"");
  return json(await decideRules(session, ids, body.action));
}
