import { config } from "@/lib/config";
import { bad, json } from "@/lib/http";
import { refuseForeign } from "@/lib/sameOrigin";

export const dynamic = "force-dynamic";

/**
 * A single-use Gradium token for one browser WebSocket.
 * The API key stays on the server; the browser connects with ?token=...
 */
export async function GET(req: Request) {
  const refused = refuseForeign(req);
  if (refused) return refused;
  if (!config.gradium.apiKey) return bad("GRADIUM_API_KEY is not set", 503);
  try {
    const res = await fetch("https://api.gradium.ai/api/api-keys/token", {
      headers: { "x-api-key": config.gradium.apiKey },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) return bad(`Gradium answered HTTP ${res.status}`, 502);
    const data = (await res.json()) as { token?: string; expires_at?: string };
    if (!data.token) return bad("Gradium returned no token", 502);
    return json({ token: data.token, expires_at: data.expires_at, voice_id: config.gradium.voiceId, language: config.gradium.language });
  } catch (err) {
    return bad(`Gradium could not be reached: ${err instanceof Error ? err.message : err}`, 502);
  }
}
