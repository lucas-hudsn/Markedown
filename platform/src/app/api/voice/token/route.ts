import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const GRADIUM_API_KEY = () => process.env.GRADIUM_API_KEY?.trim() ?? "";
const GRADIUM_VOICE_ID = () => process.env.GRADIUM_VOICE_ID?.trim() || "Bla6SbVMczYnOhfK";
const GRADIUM_LANGUAGE = () => process.env.GRADIUM_LANGUAGE?.trim() || "en";

/**
 * GET /api/voice/token
 *   ?check=1  -> returns { gradium: boolean, voice_id, language } without requesting a token
 *   default   -> fetches a single-use Gradium WebSocket token (API key stays on the server)
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const apiKey = GRADIUM_API_KEY();
  const voice_id = GRADIUM_VOICE_ID();
  const language = GRADIUM_LANGUAGE();

  if (url.searchParams.get("check")) {
    return NextResponse.json({ gradium: Boolean(apiKey), voice_id, language });
  }

  if (!apiKey) {
    return NextResponse.json({ error: "GRADIUM_API_KEY is not set" }, { status: 503 });
  }

  try {
    const res = await fetch("https://api.gradium.ai/api/api-keys/token", {
      headers: { "x-api-key": apiKey },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) {
      return NextResponse.json({ error: `Gradium answered HTTP ${res.status}` }, { status: 502 });
    }
    const data = (await res.json()) as { token?: string; expires_at?: string };
    if (!data.token) {
      return NextResponse.json({ error: "Gradium returned no token" }, { status: 502 });
    }
    return NextResponse.json({ token: data.token, expires_at: data.expires_at, voice_id, language });
  } catch (err) {
    return NextResponse.json(
      { error: `Gradium could not be reached: ${err instanceof Error ? err.message : String(err)}` },
      { status: 502 },
    );
  }
}
