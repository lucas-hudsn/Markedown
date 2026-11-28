import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { findBrandRecord, loadBrandEvidenceFile } from "@/lib/load-brand";

export const dynamic = "force-dynamic";

interface RawSourceLabel {
  page?: number;
  doc_type?: string;
  confidence?: number;
  note?: string;
}

interface RawBrandSource {
  id?: string;
  name?: string;
  sha256?: string;
  pages?: number;
  uploaded_at?: string;
  labels?: RawSourceLabel[];
}

interface RawEvidence {
  source_ref?: string;
  source_name?: string;
  page?: number;
  location?: string;
  kind?: string;
  role?: string;
  salience?: number;
  raw_value?: string;
  sample?: string;
  detail?: string;
}

interface RawDocumentPlan {
  id?: string;
  label?: string;
  covered_by?: string[];
}

interface RawExampleEntry {
  file?: string;
  url?: string;
  get_it_from?: string;
}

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

async function readExampleMeta(brandRoot: string, fileName: string): Promise<{ remoteUrl: string | null; originNote: string | null }> {
  const file = path.join(/*turbopackIgnore: true*/ brandRoot, "example.json");
  const raw = await fs
    .readFile(/*turbopackIgnore: true*/ file, "utf8")
    .then((txt) => JSON.parse(txt) as { sources?: RawExampleEntry[]; extras?: { files?: RawExampleEntry[] } })
    .catch(() => null);
  if (!raw) return { remoteUrl: null, originNote: null };

  const entries = [...(raw.sources ?? []), ...(raw.extras?.files ?? [])];
  const hit = entries.find((e) => e.file && path.basename(e.file) === fileName);
  const from = hit?.get_it_from?.trim();
  if (!from) return { remoteUrl: null, originNote: null };
  if (/^https?:\/\/\S+$/i.test(from)) return { remoteUrl: from, originNote: null };
  return { remoteUrl: null, originNote: from };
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

  const source = record.brand.onboarding.sources.find(
    (s) => (sha256 && s.sha256 === sha256) || (name && s.name === name),
  );
  if (!source) {
    return NextResponse.json({ error: "Source not found in brand file" }, { status: 404 });
  }

  const brandRoot = path.dirname(record.dir);
  const docsDir = path.resolve(/*turbopackIgnore: true*/ brandRoot, "documents");
  const safeBase = path.basename(source.name);
  const localHit = safeBase === source.name ? await findLocalDocument(docsDir, safeBase) : null;
  const resolvedLocal =
    localHit && path.resolve(localHit).startsWith(docsDir + path.sep) ? path.resolve(localHit) : null;

  if (rawMode) {
    if (!resolvedLocal) {
      return NextResponse.json({ error: "Local file not available on disk" }, { status: 404 });
    }
    const bytes = await fs.readFile(/*turbopackIgnore: true*/ resolvedLocal);
    const ext = path.extname(resolvedLocal).toLowerCase();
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

  const [brandFile, exampleMeta] = await Promise.all([
    loadBrandEvidenceFile(record.brand.brand_id),
    readExampleMeta(brandRoot, source.name),
  ]);

  const rawSources = Array.isArray(brandFile?.sources) ? (brandFile.sources as RawBrandSource[]) : [];
  const rawSource = rawSources.find((s) => s.sha256 === source.sha256 || s.name === source.name);

  const rawEvidence = Array.isArray(brandFile?.evidence) ? (brandFile.evidence as RawEvidence[]) : [];
  const matched = rawEvidence.filter(
    (ev) => (rawSource?.id && ev.source_ref === rawSource.id) || ev.source_name === source.name,
  );

  const colorMap = new Map<string, { value: string; role: string; count: number; salience: number }>();
  const fontMap = new Map<string, { value: string; role: string; count: number; salience: number }>();

  for (const ev of matched) {
    const val = ev.raw_value?.trim();
    if (!val) continue;
    const sal = typeof ev.salience === "number" ? ev.salience : 0;
    const target = ev.kind === "color" ? colorMap : ev.kind === "font" ? fontMap : null;
    if (!target) continue;
    const key = ev.kind === "color" ? val.toUpperCase() : val;
    const prev = target.get(key);
    if (prev) {
      prev.count += 1;
      prev.salience += sal;
    } else {
      target.set(key, { value: key, role: ev.role || ev.kind || "", count: 1, salience: sal });
    }
  }

  const colors = [...colorMap.values()].sort((a, b) => b.salience - a.salience).slice(0, 16);
  const fonts = [...fontMap.values()].sort((a, b) => b.salience - a.salience).slice(0, 12);

  const seenSamples = new Set<string>();
  const samples = [...matched]
    .sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || (b.salience ?? 0) - (a.salience ?? 0))
    .filter((ev) => {
      if (!ev.sample && !ev.detail) return false;
      const key = `${ev.page ?? 0}|${ev.kind}|${ev.raw_value}|${ev.sample ?? ""}`;
      if (seenSamples.has(key)) return false;
      seenSamples.add(key);
      return true;
    })
    .slice(0, 24)
    .map((ev) => ({
      page: ev.page ?? 1,
      location: ev.location || `p.${ev.page ?? 1}`,
      kind: ev.kind || "other",
      role: ev.role || "",
      value: ev.raw_value || "",
      sample: ev.sample || null,
      detail: ev.detail || null,
    }));

  const rawPlan = Array.isArray(brandFile?.document_plan) ? (brandFile.document_plan as RawDocumentPlan[]) : [];
  const coveredDocs = rawSource?.id
    ? rawPlan.filter((d) => d.covered_by?.includes(rawSource.id!)).map((d) => d.label || d.id || "")
    : [];

  const fileUrl = resolvedLocal
    ? `/api/sources?brandId=${encodeURIComponent(record.brand.brand_id)}&sha256=${encodeURIComponent(source.sha256)}&raw=1`
    : null;

  return NextResponse.json({
    source,
    fileUrl,
    remoteUrl: source.url || exampleMeta.remoteUrl,
    originNote: exampleMeta.originNote,
    uploadedAt: rawSource?.uploaded_at ?? null,
    labels: (rawSource?.labels ?? []).map((l) => ({
      page: l.page ?? 1,
      doc_type: l.doc_type ?? source.labelled_as,
      confidence: typeof l.confidence === "number" ? l.confidence : null,
      note: l.note ?? "",
    })),
    colors,
    fonts,
    samples,
    coveredDocs: coveredDocs.filter(Boolean),
    totalEvidence: matched.length,
  });
}
