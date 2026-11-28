import { bad, json, sessionFrom } from "@/lib/http";
import { brandImportEnabled } from "@/lib/brandImport/config";
import { publicState, skipBrandImport } from "@/lib/brandImport/service";

export const dynamic = "force-dynamic";

/** "Skip and set up manually": { sessionId }. */
export async function POST(req: Request) {
  if (!brandImportEnabled()) return bad("not found", 404);
  const body = await req.json().catch(() => ({}));
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  return json({ state: publicState(await skipBrandImport(session.id)) });
}
