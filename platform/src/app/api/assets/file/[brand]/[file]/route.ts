import { NextResponse } from "next/server";
import { dbReadFile } from "@/lib/db";

export const dynamic = "force-dynamic";

const SAFE_BRAND = /^[a-z0-9_-]{1,80}$/i;
const SAFE_FILE = /^[a-z0-9._-]{1,160}$/i;

/** Serves generated brand images stored in ClickHouse `files` (scope: "generated"). */
export async function GET(
  _req: Request,
  context: { params: Promise<{ brand: string; file: string }> },
) {
  const { brand, file } = await context.params;
  if (!SAFE_BRAND.test(brand) || !SAFE_FILE.test(file) || file.includes("..")) {
    return NextResponse.json({ error: "Invalid asset path" }, { status: 400 });
  }

  const stored = await dbReadFile("generated", `${brand}/${file}`).catch(() => null);
  if (!stored) {
    return NextResponse.json({ error: "Asset not found" }, { status: 404 });
  }

  return new Response(new Uint8Array(stored.data), {
    headers: {
      "Content-Type": stored.contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
