import { setCompany } from "@/lib/engine";
import { bad, json, sessionFrom, withStore } from "@/lib/http";

export const maxDuration = 120;

async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  if (typeof body.name !== "string" || !body.name.trim()) return bad("name is required");
  session.transcript.push({ who: "user", text: body.name.trim(), at: new Date().toISOString(), via: "text" });
  return json(await setCompany(session, { name: body.name, website: body.website, description: body.description }));
}

export const POST = withStore(post);
