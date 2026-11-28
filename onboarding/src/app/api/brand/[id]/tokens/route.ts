import { bad, json } from "@/lib/http";
import { brandImportEnabled } from "@/lib/brandImport/config";
import { isProfileId, loadProfile } from "@/lib/brandImport/store";
import { toCssVariables, toDesignTokens } from "@/lib/brandImport/tokens";

export const dynamic = "force-dynamic";

/**
 * A saved brand profile for agents and tools:
 *   GET /api/brand/<id>/tokens              W3C design tokens (JSON)
 *   GET /api/brand/<id>/tokens?format=css   CSS variables
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!brandImportEnabled()) return bad("not found", 404);
  const { id } = await ctx.params;
  const profile = isProfileId(id) ? await loadProfile(id) : null;
  if (!profile) return bad("brand profile not found", 404);
  if (new URL(req.url).searchParams.get("format") === "css")
    return new Response(toCssVariables(profile), { headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" } });
  return json(toDesignTokens(profile));
}
