import { bad, json, sessionFrom } from "@/lib/http";
import { brandImportEnabled } from "@/lib/brandImport/config";
import { publicState, saveBrandProfile } from "@/lib/brandImport/service";

export const dynamic = "force-dynamic";

/** "Looks right, save": { sessionId, brand } → the brand profile (version 1 on the first save). */
export async function POST(req: Request) {
  if (!brandImportEnabled()) return bad("not found", 404);
  const body = await req.json().catch(() => ({}));
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  const saved = await saveBrandProfile(session.id, body.brand);
  if (!saved) return bad("Nothing to save yet: import a website first.", 409);
  return json({ state: publicState(saved.state), profile: { id: saved.profile.id, version: saved.profile.version, source: saved.profile.source } });
}
