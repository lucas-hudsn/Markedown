import { bad, sessionFrom } from "@/lib/http";
import { buildMasterBrand } from "@/lib/master-brand";

export const dynamic = "force-dynamic";

/**
 * The onboarding result in the team's master_brand.json format.
 *   ?download=1  as a file
 *   ?strict=1    only the keys of the contract, without the `onboarding` extension
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const session = await sessionFrom(url.searchParams.get("sessionId"));
  if (!session) return bad("session not found", 404);
  const body = await buildMasterBrand(session, { strict: !!url.searchParams.get("strict") });
  const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  if (url.searchParams.get("download")) headers["Content-Disposition"] = 'attachment; filename="master_brand.json"';
  return new Response(JSON.stringify(body, null, 2) + "\n", { headers });
}
