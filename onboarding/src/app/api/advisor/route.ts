import { advise } from "@/lib/engine";
import { bad, json, sessionFrom, withSessionLock, withStore } from "@/lib/http";

export const maxDuration = 60;

const ACTIONS = ["start", "decline", "answer"] as const;

/** The brand advisor: show the three directions, record a pick, or record "not now". */
async function run(body: { sessionId?: unknown; [k: string]: unknown }) {
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  const action = ACTIONS.find((a) => a === body.action);
  if (!action) return bad("action must be start, decline or answer");
  if (action === "answer" && !(typeof body.choice === "string" && ["A", "B", "C"].includes(body.choice))) return bad("choice must be A, B or C");
  return json(await advise(session, { action, choice: typeof body.choice === "string" ? body.choice : undefined, via: "click" }));
}

async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  return withSessionLock(body?.sessionId, () => run(body ?? {}));
}

export const POST = withStore(post);
