import { brandDesignMd, documentDesignMd, type DesignSystemJson, type MasterBrandJson } from "@/lib/design-md";
import { assignArchetypes, buildDesignSystems } from "@/lib/design-system";
import { bad, sessionFrom, withStore } from "@/lib/http";
import { buildMasterBrand } from "@/lib/master-brand";

export const dynamic = "force-dynamic";

/**
 * The onboarding result as DESIGN.md (google-labs-code/design.md, version "alpha").
 *   ?sessionId=…               the brand's DESIGN.md, from master_brand.json
 *   ?sessionId=…&doc=<id>      one planned document's DESIGN.md, from its design system
 *   add &download=1 for a file
 */
async function get(req: Request) {
  const url = new URL(req.url);
  const session = await sessionFrom(url.searchParams.get("sessionId"));
  if (!session) return bad("session not found", 404);
  const master = (await buildMasterBrand(session)) as MasterBrandJson;
  const doc = url.searchParams.get("doc");
  let body: string;
  if (doc) {
    await assignArchetypes(session);
    const { documents } = await buildDesignSystems(session);
    if (!documents[doc]) return bad("no design system for that document", 404);
    body = documentDesignMd(documents[doc] as unknown as DesignSystemJson, master);
  } else body = brandDesignMd(master);
  const headers: Record<string, string> = { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" };
  if (url.searchParams.get("download")) headers["Content-Disposition"] = `attachment; filename="${doc ? `${doc}.DESIGN.md` : "DESIGN.md"}"`;
  return new Response(body, { headers });
}

export const GET = withStore(get);
