import path from "node:path";
import { NextResponse } from "next/server";
import { dbGetSource, dbHasFile, dbReadFile } from "@/lib/db";
import { findBrandRecord, loadBrandEvidenceFile } from "@/lib/load-brand";
import { buildSourcePayload } from "@/lib/seed";

export const dynamic = "force-dynamic";

async function findBinaryKey(brandId: string, sourceKey: string, localPath: string): Promise<{ scope: string; key: string } | null> {
  if (localPath && (await dbHasFile("upload", localPath).catch(() => false))) {
    return { scope: "upload", key: localPath };
  }
  const seedKey = `${brandId}/${sourceKey}`;
  if (await dbHasFile("source", seedKey).catch(() => false)) {
    return { scope: "source", key: seedKey };
  }
  return null;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const brandId = searchParams.get("brandId");
  const sha256 = searchParams.get("sha256")?.trim() || "";
  const name = searchParams.get("name")?.trim() || "";
  const rawMode = searchParams.get("raw") === "1";

  const record = await findBrandRecord(brandId);
  if (!record) {
    return NextResponse.json({ error: `Brand "${brandId ?? ""}" not found` }, { status: 404 });
  }

  const stored = await dbGetSource(record.brand.brand_id, sha256, name).catch(() => null);
  const source =
    stored?.preview.source ??
    record.brand.onboarding.sources.find(
      (s) => (sha256 && s.sha256 === sha256) || (name && s.name === name),
    );
  if (!source) {
    return NextResponse.json({ error: "Source not found in brand file" }, { status: 404 });
  }

  const sourceKey = stored?.source_key || source.sha256 || source.name;
  const binaryRef = await findBinaryKey(record.brand.brand_id, sourceKey, stored?.local_path ?? "");

  if (rawMode) {
    if (!binaryRef) {
      return NextResponse.json({ error: "Source file binary not stored in database" }, { status: 404 });
    }
    const blob = await dbReadFile(binaryRef.scope, binaryRef.key).catch(() => null);
    if (!blob) {
      return NextResponse.json({ error: "Source file binary not found" }, { status: 404 });
    }
    const safeBase = path.basename(source.name);
    return new Response(new Uint8Array(blob.data), {
      headers: {
        "Content-Type": blob.contentType || "application/pdf",
        "Content-Disposition": `inline; filename="${safeBase.replace(/"/g, "")}"`,
        "Cache-Control": "private, max-age=300",
      },
    });
  }

  const fileUrl = binaryRef
    ? `/api/sources?brandId=${encodeURIComponent(record.brand.brand_id)}&sha256=${encodeURIComponent(source.sha256)}&raw=1`
    : null;

  if (stored) {
    return NextResponse.json({
      ...stored.preview,
      fileUrl,
    });
  }

  const brandFile = await loadBrandEvidenceFile(record.brand.brand_id);
  const computed = buildSourcePayload(source, brandFile);
  return NextResponse.json({
    ...computed,
    fileUrl,
  });
}
