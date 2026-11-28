import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { generatedAssetsDir } from "@/lib/image-gen";

export const dynamic = "force-dynamic";

const SAFE_BRAND = /^[a-z0-9_-]{1,80}$/i;
const SAFE_FILE = /^[a-z0-9._-]{1,160}$/i;

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

/** Serves runtime-generated brand images in both `next dev` and Docker `next start`. */
export async function GET(
  _req: Request,
  context: { params: Promise<{ brand: string; file: string }> },
) {
  const { brand, file } = await context.params;
  if (!SAFE_BRAND.test(brand) || !SAFE_FILE.test(file) || file.includes("..")) {
    return NextResponse.json({ error: "Invalid asset path" }, { status: 400 });
  }

  const dirs = [generatedAssetsDir(), path.join(process.cwd(), "public", "generated")];
  for (const base of dirs) {
    const resolvedBase = path.resolve(/*turbopackIgnore: true*/ base);
    const target = path.resolve(/*turbopackIgnore: true*/ resolvedBase, brand, file);
    if (!target.startsWith(resolvedBase + path.sep)) continue;
    try {
      const data = await fs.readFile(/*turbopackIgnore: true*/ target);
      const ext = path.extname(file).toLowerCase();
      return new Response(data, {
        headers: {
          "Content-Type": MIME[ext] || "application/octet-stream",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch {
      // Try next candidate directory
    }
  }

  return NextResponse.json({ error: "Asset not found" }, { status: 404 });
}
