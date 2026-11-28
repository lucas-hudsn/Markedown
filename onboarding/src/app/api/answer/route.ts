import { answer, unpark } from "@/lib/engine";
import { bad, json, sessionFrom } from "@/lib/http";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  if (body.choice === "ask") return json(await unpark(session, String(body.questionId))); // a parked question, asked after all
  if (!["A", "B", "both", "neither"].includes(body.choice)) return bad("choice must be A, B, both, neither or ask");
  return json(await answer(session, String(body.questionId), body.choice, "click"));
}
