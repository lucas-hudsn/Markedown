import { bad, sessionFrom, withStore } from "@/lib/http";
import { buildMasterBrand } from "@/lib/master-brand";
import { buildMasterBrandV2 } from "@/lib/master-brand-v2";
import { resolve } from "@/lib/resolve";

export const dynamic = "force-dynamic";

/**
 * The onboarding result in the team's master_brand.json format.
 *   ?download=1  as a file
 *   ?strict=1    only the keys of the contract, without the `onboarding` extension
 *   ?v=2         the richer format: the same contract keys, never null where a fixed rule can fill them,
 *                plus a token tree (DTCG 2025.10), modes, fonts, assets, voice, rules and a quality score.
 *                Schema: research/spark/schema/master_brand.v2.schema.json. &compact=1 leaves out evidence
 *                lists and colour ramps.
 *   ?unit=&audience=&channel=&locale=   the values for one context: what the owner confirmed for it is laid over the
 *                master (plain file only, not ?v=2). Without them the file is the master, as before. Also ?doc_type=
 *                (a document type; its channel is used when no channel is given). onboarding.resolved_for says what was applied.
 */
const CONTEXT = ["unit", "audience", "channel", "locale", "doc_type"] as const;
async function get(req: Request) {
  const url = new URL(req.url);
  const session = await sessionFrom(url.searchParams.get("sessionId"));
  if (!session) return bad("session not found", 404);
  const asked: Record<string, string> = {};
  for (const k of CONTEXT) {
    const v = url.searchParams.get(k)?.trim();
    if (!v) continue;
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(v)) return bad(`${k} must be a short word such as "office" or "de"`);
    asked[k] = v;
  }
  const inContext = Object.keys(asked).length > 0;
  if (inContext && url.searchParams.get("v") === "2") return bad("unit, audience, channel and locale work with the plain file, not with v=2");
  let body: any =
    url.searchParams.get("v") === "2"
      ? await buildMasterBrandV2(session, { compact: !!url.searchParams.get("compact") })
      : await buildMasterBrand(session, { strict: !!url.searchParams.get(inContext ? "never" : "strict") });
  if (inContext) {
    body = resolve(body, asked).brand;
    // strict leaves out what is not the contract: the extension and the variants
    if (url.searchParams.get("strict")) {
      delete body.onboarding;
      delete body.variants;
    }
  }
  const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  if (url.searchParams.get("download")) headers["Content-Disposition"] = `attachment; filename="${url.searchParams.get("v") === "2" ? "master_brand.v2.json" : "master_brand.json"}"`;
  return new Response(JSON.stringify(body, null, 2) + "\n", { headers });
}

export const GET = withStore(get);
