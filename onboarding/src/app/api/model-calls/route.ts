import { StoreDownError, bad, json, sessionFrom, withStore } from "@/lib/http";
import { loadModelCalls } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Every call to a local model in this onboarding, with what was asked and what came back.
 *   ?sessionId=…          purpose, model, time, whether it worked, the answer, the start of the prompt
 *   &full=1               the whole prompt
 * For checking a run afterwards: why a step found nothing, and which model said what.
 */
async function get(req: Request) {
  const url = new URL(req.url);
  const session = await sessionFrom(url.searchParams.get("sessionId"));
  if (!session) return bad("session not found", 404);
  const full = !!url.searchParams.get("full");
  const stored = await loadModelCalls(session.id).catch((err) => {
    throw new StoreDownError(err instanceof Error ? err.message : "store down");
  });
  const calls = stored.map((c) => ({
    at: c.at,
    purpose: c.purpose,
    model: c.model,
    ms: c.ms,
    images: c.images,
    ok: c.ok,
    error: c.error ?? null,
    answer: c.output,
    prompt: full ? c.prompt : c.prompt.slice(0, 1500),
    prompt_chars: c.prompt.length,
  }));
  return json({ session: session.id, calls: calls.length, failed: calls.filter((c) => !c.ok).length, list: calls });
}

export const GET = withStore(get);
