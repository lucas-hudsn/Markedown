import { assignArchetypes, buildDesignSystems } from "@/lib/design-system";
import { bad, sessionFrom } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * One design system per planned document.
 *   ?sessionId=…                 the index: which documents, which format, which file
 *   ?sessionId=…&doc=<id>        one document's design system
 *   ?sessionId=…&all=1           everything in one JSON: { index, documents }
 *   add &download=1 for a file
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const session = await sessionFrom(url.searchParams.get("sessionId"));
  if (!session) return bad("session not found", 404);
  await assignArchetypes(session);
  const { index, documents } = await buildDesignSystems(session);
  const doc = url.searchParams.get("doc");
  if (doc && !documents[doc]) return bad("no design system for that document", 404);
  const body = doc ? documents[doc] : url.searchParams.get("all") ? { index, documents } : index;
  const name = doc ? `${index.brand_id}.${doc}.design-system.json` : url.searchParams.get("all") ? `${index.brand_id}.design-systems.json` : `${index.brand_id}.design-systems.index.json`;
  const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  if (url.searchParams.get("download")) headers["Content-Disposition"] = `attachment; filename="${name}"`;
  return new Response(JSON.stringify(body, null, 2) + "\n", { headers });
}
