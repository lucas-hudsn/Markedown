import { bad, json, sessionFrom } from "@/lib/http";
import { brandImportEnabled } from "@/lib/brandImport/config";
import { getBrandImportState, importBrand, publicState } from "@/lib/brandImport/service";
import type { BrandImportErrorCode } from "@/lib/brandImport/types";

export const dynamic = "force-dynamic";
// one attempt may take 45 s and there is one retry
export const maxDuration = 120;

const STATUS: Record<BrandImportErrorCode, number> = {
  INVALID_URL: 400,
  SITE_BLOCKED: 422,
  TIMEOUT: 504,
  NO_CREDITS: 402,
  RATE_LIMITED: 429,
  NOT_CONFIGURED: 503,
  UNKNOWN: 502,
};

/** Where this session stands with the import step (null: not started). */
export async function GET(req: Request) {
  if (!brandImportEnabled()) return bad("not found", 404);
  const session = await sessionFrom(new URL(req.url).searchParams.get("sessionId"));
  if (!session) return bad("session not found", 404);
  return json({ state: publicState(await getBrandImportState(session.id)) });
}

/** Read the brand from a website: { sessionId, url, force? }. */
export async function POST(req: Request) {
  if (!brandImportEnabled()) return bad("not found", 404);
  const body = await req.json().catch(() => ({}));
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  const result = await importBrand(session.id, body.url, { force: body.force === true });
  if (!result.ok) return json({ error: result.error.message, code: result.error.code }, STATUS[result.error.code]);
  return json({ state: publicState(result.state) });
}
