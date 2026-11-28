import { NextResponse } from "next/server";
import { dbReadFile } from "@/lib/db";

export const dynamic = "force-dynamic";

const SAFE_SESSION = /^[a-z0-9]{8,32}$/;
const SAFE_NAME = /^[A-Za-z0-9._-]{1,120}$/;

/** Serves onboarding-extracted logo/thumbnail PNGs directly from ClickHouse `files` (scope: "upload"). */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get("sessionId") ?? "";
  const name = searchParams.get("name") ?? "";

  if (!SAFE_SESSION.test(sessionId) || !SAFE_NAME.test(name) || name.includes("..") || !name.endsWith(".png")) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const stored = await dbReadFile("upload", `${sessionId}/${name}`).catch(() => null);
  if (!stored) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return new Response(new Uint8Array(stored.data), {
    headers: {
      "Content-Type": stored.contentType || "image/png",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
