import { discoverSources } from "@/lib/discover";
import { bad, json, sessionFrom, withSessionLock, withStore } from "@/lib/http";

export const maxDuration = 120;

/**
 * Where does this company's brand live? One website address in, a ranked list of pages out
 * (brand guide, design system, press, the homepage). Nothing is measured yet: the owner ticks first.
 */
async function run(body: { sessionId?: unknown; [k: string]: any }) {
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  const url = typeof body.url === "string" ? body.url.trim().slice(0, 300) : "";
  if (!url) return bad("url is required");
  try {
    return json(await discoverSources(url));
  } catch (err) {
    return bad(err instanceof Error ? err.message : "The site could not be read.", 422);
  }
}

async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  return withSessionLock(body.sessionId, () => run(body));
}

export const POST = withStore(post);
