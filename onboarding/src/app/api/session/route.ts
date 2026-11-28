import { start } from "@/lib/engine";
import { bad, json, sessionFrom } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST() {
  return json(await start());
}

export async function GET(req: Request) {
  const session = await sessionFrom(new URL(req.url).searchParams.get("id"));
  return session ? json({ session, say: [] }) : bad("session not found", 404);
}
