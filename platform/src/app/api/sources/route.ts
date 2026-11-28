import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { dbGetSource } from "@/lib/db";
import { findBrandRecord, loadBrandEvidenceFile } from "@/lib/load-brand";
import { buildSourcePayload, seedExamplesDir } from "@/lib/seed";

export const dynamic = "force-dynamic";

async function findLocalDocument(docsDir: string, targetName: string, depth = 0): Promise<string | null> {
  if (depth > 3) return null;
  const entries = await fs.readdir(docsDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(/*turbopackIgnore: true*/ docsDir, entry.name);
    if (entry.isFile() && entry.name === targetName) return full;
    if (entry.isDirectory()) {
      const nested = await findLocalDocument(full, targetName, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

function onboardingUploadsRoot(): string {
  const base = process.env.ONBOARDING_DATA_DIR
    ? path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.ONBOARDING_DATA_DIR)
    : path.resolve(/*turbopackIgnore: true*/ process.cwd(), "../onboarding/.data");
  return path.join(base, "uploads");
}

async function resolveLocalBinary(localPath: string, brandDir: string, sourceName: string): Promise<string | null> {
  // 1. Explicit relative path stored in ClickHouse `sources.local_path`
  if (localPath) {
    const roots = [seedExamplesDir(), onboardingUploadsRoot()];
    for (const root of roots) {
      const resolvedRoot = path.resolve(/*turbopackIgnore: true*/ root);
      const candidate = path.resolve(/*turbopackIgnore: true*/ resolvedRoot, localPath);
      if (candidate.startsWith(resolvedRoot + path.sep) && (await fs.stat(/*turbopackIgnore: true*/ candidate).then(() => true, () => false))) {
        return candidate;
      }
    }
  }

  // 2. Fallback: look inside seed example's `documents/` folder
  const brandRoot = path.dirname(brandDir);
  const docsDir = path.resolve(/*turbopackIgnore: true*/ brandRoot, "documents");
  const safeBase = path.basename(sourceName);
  const hit = safeBase === sourceName ? await findLocalDocument(docsDir, safeBase) : null;
  if (hit && path.resolve(hit).startsWith(docsDir + path.sep)) return path.resolve(hit);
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

  const resolvedLocal = await resolveLocalBinary(stored?.local_path ?? "", record.dir, source.name);

  if (rawMode) {
    if (!resolvedLocal) {
      return NextResponse.json({ error: "Local file not available on disk" }, { status: 404 });
    }
    const bytes = await fs.readFile(/*turbopackIgnore: true*/ resolvedLocal);
    const ext = path.extname(resolvedLocal).toLowerCase();
    const safeBase = path.basename(source.name);
    const contentType =
      ext === ".pdf"
        ? "application/pdf"
        : ext === ".png"
          ? "image/png"
          : ext === ".jpg" || ext === ".jpeg"
            ? "image/jpeg"
            : ext === ".svg"
              ? "image/svg+xml"
              : "application/octet-stream";

    return new Response(bytes, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `inline; filename="${safeBase.replace(/"/g, "")}"`,
        "Cache-Control": "private, max-age=300",
      },
    });
  }

  const fileUrl = resolvedLocal
    ? `/api/sources?brandId=${encodeURIComponent(record.brand.brand_id)}&sha256=${encodeURIComponent(source.sha256)}&raw=1`
    : null;

  if (stored) {
    return NextResponse.json({
      ...stored.preview,
      fileUrl,
    });
  }

  // Fallback if ClickHouse was offline or source wasn't indexed yet
  const brandFile = await loadBrandEvidenceFile(record.brand.brand_id);
  const computed = buildSourcePayload(source, brandFile);
  return NextResponse.json({
    ...computed,
    fileUrl,
  });
}
