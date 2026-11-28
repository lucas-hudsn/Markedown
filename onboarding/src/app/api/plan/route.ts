import { updatePlan } from "@/lib/engine";
import { bad, json, sessionFrom } from "@/lib/http";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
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
