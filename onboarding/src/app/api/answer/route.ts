import { answer, unpark } from "@/lib/engine";
import { bad, json, sessionFrom, withSessionLock, withStore } from "@/lib/http";

async function run(body: { sessionId?: unknown; [k: string]: any }) {
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  if (body.choice === "ask") return json(await unpark(session, String(body.questionId))); // a parked question, asked after all
  if (!["A", "B", "both", "neither", "each"].includes(body.choice)) return bad("choice must be A, B, both, neither, each or ask");
  return json(await answer(session, String(body.questionId), body.choice, "click"));
}

async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  return withSessionLock(body.sessionId, () => run(body));
}

export const POST = withStore(post);
