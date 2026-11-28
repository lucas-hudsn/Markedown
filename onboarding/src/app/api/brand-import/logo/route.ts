import fs from "node:fs/promises";
import { bad, json, sessionFrom } from "@/lib/http";
import { brandImportEnabled } from "@/lib/brandImport/config";
import { readUpload, saveUpload, uploadPath } from "@/lib/store";

export const dynamic = "force-dynamic";

const MAX_BYTES = 2 * 1024 * 1024;
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml" };
const name = (ext: string) => `brand-logo.${ext}`;

/** The kind of picture, read from the bytes themselves rather than from what the browser claims. */
function kindOf(data: Uint8Array): keyof typeof TYPES | null {
  const starts = (...bytes: number[]) => bytes.every((b, i) => data[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "png";
  if (starts(0xff, 0xd8, 0xff)) return "jpg";
  if (starts(0x52, 0x49, 0x46, 0x46) && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50) return "webp";
  const head = new TextDecoder().decode(data.slice(0, 2000)).trimStart().toLowerCase();
  if ((head.startsWith("<svg") || head.startsWith("<?xml") || head.startsWith("<!--")) && head.includes("<svg")) return "svg";
  return null;
}

/** Replace the logo with an uploaded picture: multipart { sessionId, file }. */
export async function POST(req: Request) {
  if (!brandImportEnabled()) return bad("not found", 404);
  const form = await req.formData().catch(() => null);
  if (!form) return bad("expected multipart form data");
  const session = await sessionFrom(form.get("sessionId"));
  if (!session) return bad("session not found", 404);
  const file = form.get("file");
  if (!(file instanceof File)) return bad("file is required");
  if (file.size > MAX_BYTES) return bad("The logo is larger than 2 MB.", 413);
  const data = new Uint8Array(await file.arrayBuffer());
  const kind = kindOf(data);
  if (!kind) return bad("Use a PNG, JPEG, WebP or SVG file.", 415);
  // one logo per session: an earlier upload of another kind goes away
  for (const ext of Object.keys(TYPES)) if (ext !== kind) await fs.rm(uploadPath(session.id, name(ext)), { force: true });
  await saveUpload(session.id, name(kind), data);
  return json({ url: `/api/brand-import/logo?sessionId=${session.id}&v=${Date.now()}` });
}

/** The uploaded logo. Sent so that a browser shows it as a picture and never runs it (an SVG can carry script). */
export async function GET(req: Request) {
  if (!brandImportEnabled()) return bad("not found", 404);
  const sessionId = new URL(req.url).searchParams.get("sessionId") ?? "";
  for (const [ext, type] of Object.entries(TYPES)) {
    try {
      const data = await readUpload(sessionId, name(ext));
      return new Response(new Uint8Array(data), {
        headers: {
          "Content-Type": type,
          "Cache-Control": "private, no-cache",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        },
      });
    } catch {
      // not this kind; try the next
    }
  }
  return bad("not found", 404);
}
