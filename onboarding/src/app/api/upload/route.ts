import { ingest, ingestExample, ingestUrl, ingestUrls } from "@/lib/engine";
import { bad, json, sessionFrom } from "@/lib/http";

export const maxDuration = 300;
const MAX_BYTES = 40 * 1024 * 1024;

export async function POST(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = await req.json().catch(() => ({}));
    const session = await sessionFrom(body.sessionId);
    if (!session) return bad("session not found", 404);
    if (typeof body.url === "string" && body.url.trim()) return json(await ingestUrl(session, body.url.trim().slice(0, 500)));
    if (Array.isArray(body.urls) && body.urls.length) return json(await ingestUrls(session, body.urls.filter((u: unknown) => typeof u === "string").map((u: string) => u.trim().slice(0, 500))));
    if (!body.example) return bad("send a file, { url }, or { example: true }");
    return json(await ingestExample(session));
  }
  const form = await req.formData().catch(() => null);
  if (!form) return bad("expected multipart form data");
  const session = await sessionFrom(form.get("sessionId"));
  if (!session) return bad("session not found", 404);
  const file = form.get("file");
  if (!(file instanceof File)) return bad("file is required");
  if (file.size > MAX_BYTES) return bad("file is larger than 40 MB", 413);
  const data = new Uint8Array(await file.arrayBuffer());
  return json(await ingest(session, { name: file.name, data }));
}
