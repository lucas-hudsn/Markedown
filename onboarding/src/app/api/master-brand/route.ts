import { bad, sessionFrom, withStore } from "@/lib/http";
import { buildMasterBrand } from "@/lib/master-brand";
import { buildMasterBrandV2 } from "@/lib/master-brand-v2";

export const dynamic = "force-dynamic";

/**
 * The onboarding result in the team's master_brand.json format.
 *   ?download=1  as a file
 *   ?strict=1    only the keys of the contract, without the `onboarding` extension
 *   ?v=2         the richer format: the same contract keys, never null where a fixed rule can fill them,
 *                plus a token tree (DTCG 2025.10), modes, fonts, assets, voice, rules and a quality score.
 *                Schema: research/spark/schema/master_brand.v2.schema.json. &compact=1 leaves out evidence
 *                lists and colour ramps.
 */
async function get(req: Request) {
  const url = new URL(req.url);
  const session = await sessionFrom(url.searchParams.get("sessionId"));
  if (!session) return bad("session not found", 404);
  const body =
    url.searchParams.get("v") === "2"
      ? await buildMasterBrandV2(session, { compact: !!url.searchParams.get("compact") })
      : await buildMasterBrand(session, { strict: !!url.searchParams.get("strict") });
  const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  if (url.searchParams.get("download")) headers["Content-Disposition"] = `attachment; filename="${url.searchParams.get("v") === "2" ? "master_brand.v2.json" : "master_brand.json"}"`;
  return new Response(JSON.stringify(body, null, 2) + "\n", { headers });
}

export const GET = withStore(get);
