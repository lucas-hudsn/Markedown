import { bad, sessionFrom, withStore } from "@/lib/http";
import { buildProfile } from "@/lib/profile";

export const dynamic = "force-dynamic";

async function get(req: Request) {
  const url = new URL(req.url);
  const session = await sessionFrom(url.searchParams.get("sessionId"));
  if (!session) return bad("session not found", 404);
  const profile = buildProfile(session);
  const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  if (url.searchParams.get("download")) headers["Content-Disposition"] = `attachment; filename="${profile.brand.slug}.brand.json"`;
  return new Response(JSON.stringify(profile, null, 2), { headers });
}

export const GET = withStore(get);
