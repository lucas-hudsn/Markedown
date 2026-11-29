import { start } from "@/lib/engine";
import { bad, json, sessionFrom, withStore } from "@/lib/http";

export const dynamic = "force-dynamic";

async function post() {
  return json(await start());
}

async function get(req: Request) {
  const session = await sessionFrom(new URL(req.url).searchParams.get("id"));
  return session ? json({ session, say: [] }) : bad("session not found", 404);
}

export const GET = withStore(get);
export const POST = withStore(post);
