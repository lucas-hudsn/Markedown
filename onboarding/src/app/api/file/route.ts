import { bad } from "@/lib/http";
import { readUpload } from "@/lib/store";

/** Page images of uploaded files (PNG only). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const name = url.searchParams.get("name") ?? "";
  if (!name.endsWith(".png")) return bad("not found", 404);
  try {
    const data = await readUpload(url.searchParams.get("sessionId") ?? "", name);
    return new Response(new Uint8Array(data), { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" } });
  } catch {
    return bad("not found", 404);
  }
}
