import { answer } from "@/lib/engine";
import { bad, json, sessionFrom } from "@/lib/http";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  if (!["A", "B", "both", "neither"].includes(body.choice)) return bad("choice must be A, B, both or neither");
  return json(await answer(session, String(body.questionId), body.choice, "click"));
}
