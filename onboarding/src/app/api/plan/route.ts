import { updatePlan } from "@/lib/engine";
import { bad, json, sessionFrom, withSessionLock, withStore } from "@/lib/http";

async function run(body: { sessionId?: unknown; [k: string]: any }) {
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  return json(
    await updatePlan(session, {
      toggle: Array.isArray(body.toggle) ? body.toggle : undefined,
      add: Array.isArray(body.add) ? body.add.filter((x: unknown) => typeof x === "string") : undefined,
      confirm: !!body.confirm,
    }),
  );
}

async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  return withSessionLock(body.sessionId, () => run(body));
}

export const POST = withStore(post);
