// Server-only: idempotent first-boot seeder importing committed onboarding examples into ClickHouse.

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileHealth } from "./brand";
import { CH_DB, chInsert, chQuery, ensureSchema } from "./clickhouse";
import { ARTIFACTS, artifactCategory, seedActivity } from "./demo";
import type { BrandSource, ColorRole, MasterBrand, OnboardingExtension } from "./types";

const globalSeed = globalThis as unknown as { __markedownSeed?: Promise<void> };

export function seedExamplesDir(): string {
  const cwd = process.cwd();
  if (process.env.SEED_EXAMPLES_DIR) {
    return path.resolve(/*turbopackIgnore: true*/ cwd, process.env.SEED_EXAMPLES_DIR);
  }
  return path.resolve(/*turbopackIgnore: true*/ cwd, "../onboarding/local-examples");
}

export function normalizeBrand(
  raw: Omit<MasterBrand, "onboarding"> & { onboarding?: Partial<OnboardingExtension> },
): MasterBrand {
  const ob = raw.onboarding ?? {};
  const palette =
    ob.palette ??
    (Object.entries(raw.visuals.colors) as [ColorRole, string | null][])
      .filter(([, v]) => v)
      .map(([k, v]) => ({ token: `color.${k}`, name: k, value: v!, status: "declared" as const }));
  return {
    ...raw,
    onboarding: {
      summary: ob.summary ?? null,
      vision: ob.vision ?? null,
      sector: ob.sector ?? null,
      palette,
      type_scale: ob.type_scale ?? [],
      document_plan: ob.document_plan ?? [],
      field_status: ob.field_status ?? {},
      avoid: {
        colors: [...new Set(ob.avoid?.colors ?? [])],
        fonts: [...new Set(ob.avoid?.fonts ?? [])],
      },
      sources: ob.sources ?? [],
      rule_set_version: ob.rule_set_version ?? 1,
    },
  };
}

interface RawBrandSource {
  id?: string;
  name?: string;
  sha256?: string;
  pages?: number;
  uploaded_at?: string;
  labels?: Array<{ page?: number; doc_type?: string; confidence?: number; note?: string }>;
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

async function readExampleMeta(
  brandRoot: string,
  fileName: string,
): Promise<{ remoteUrl: string | null; originNote: string | null }> {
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

export function buildSourcePayload(
  source: BrandSource,
  brandFile: Record<string, unknown> | null,
  extra?: { remoteUrl?: string | null; originNote?: string | null },
) {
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
    ? rawPlan
        .filter((d) => d.covered_by?.includes(rawSource.id!))
        .map((d) => d.label || d.id || "")
        .filter(Boolean)
    : [];

  return {
    source,
    remoteUrl: source.url || extra?.remoteUrl || null,
    originNote: extra?.originNote || null,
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
    coveredDocs,
    totalEvidence: matched.length,
  };
}

async function seedBrandDirectory(masterFile: string): Promise<void> {
  const raw = JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ masterFile, "utf8")) as Omit<
    MasterBrand,
    "onboarding"
  > & { onboarding?: Partial<OnboardingExtension> };
  const brand = normalizeBrand(raw);
  const outDir = path.dirname(masterFile);
  const brandRoot = path.dirname(outDir);
  const nowIso = brand.updated_at || new Date().toISOString();
  const nowMs = Date.now();

  const brandFileText = await fs
    .readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ outDir, "brand-file.json"), "utf8")
    .catch(() => "");
  const brandFileObj = brandFileText ? (JSON.parse(brandFileText) as Record<string, unknown>) : null;
  const health = fileHealth(brand, {});

  // 1. Brand row
  await chInsert("brands", [
    {
      brand_id: brand.brand_id,
      name: brand.identity.name,
      sector: brand.onboarding.sector?.sector ?? "",
      source_url: brand.source_url ?? "",
      rule_set_version: brand.onboarding.rule_set_version,
      health_pct: health.pct,
      updated_at: nowIso,
      updated_ms: nowMs,
      is_deleted: 0,
      payload: JSON.stringify(brand),
      brand_file_json: brandFileText,
    },
  ]);

  // 2. Design systems rows
  const dsDir = path.join(/*turbopackIgnore: true*/ outDir, "design-systems");
  const dsFiles = await fs.readdir(dsDir).catch(() => []);
  const dsRows: Record<string, unknown>[] = [];
  for (const file of dsFiles) {
    if (!file.endsWith(".json")) continue;
    const rawDs = await fs.readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dsDir, file), "utf8").catch(() => "");
    if (!rawDs) continue;
    const parsed = JSON.parse(rawDs) as {
      document?: { id?: string; label?: string; archetype?: { id?: string } };
    };
    const isIndex = file === "index.json";
    const docId = isIndex ? "_index" : file.replace(/\.json$/, "");
    dsRows.push({
      brand_id: brand.brand_id,
      doc_id: docId,
      label: isIndex ? "Index" : parsed.document?.label ?? docId,
      archetype: isIndex ? "_index" : parsed.document?.archetype?.id ?? "",
      updated_at: nowIso,
      updated_ms: nowMs,
      is_deleted: 0,
      payload: rawDs,
    });
  }
  if (dsRows.length > 0) await chInsert("design_systems", dsRows);

  // 3. Sources rows (+ store any bundled example PDFs directly into ClickHouse `files`)
  const docsDir = path.resolve(/*turbopackIgnore: true*/ brandRoot, "documents");
  const sourceRows: Record<string, unknown>[] = [];
  const fileRows: Record<string, unknown>[] = [];
  for (const src of brand.onboarding.sources) {
    const safeBase = path.basename(src.name);
    const localHit = safeBase === src.name ? await findLocalDocument(docsDir, safeBase) : null;
    const validLocal = localHit && path.resolve(localHit).startsWith(docsDir + path.sep) ? path.resolve(localHit) : null;
    const sourceKey = src.sha256 || src.name;
    if (validLocal) {
      const bytes = await fs.readFile(/*turbopackIgnore: true*/ validLocal).catch(() => null);
      if (bytes) {
        const ext = path.extname(validLocal).toLowerCase();
        const contentType = ext === ".pdf" ? "application/pdf" : ext === ".png" ? "image/png" : "application/octet-stream";
        fileRows.push({
          scope: "source",
          file_key: `${brand.brand_id}/${sourceKey}`,
          content_type: contentType,
          size_bytes: bytes.byteLength,
          updated_at: nowIso,
          updated_ms: nowMs,
          is_deleted: 0,
          data_base64: bytes.toString("base64"),
        });
      }
    }
    const meta = await readExampleMeta(brandRoot, src.name);
    const preview = buildSourcePayload(src, brandFileObj, meta);
    sourceRows.push({
      brand_id: brand.brand_id,
      source_key: sourceKey,
      name: src.name,
      kind: src.kind || "other",
      url: src.url ?? "",
      labelled_as: src.labelled_as || "other",
      pages: src.pages || 0,
      total_evidence: preview.totalEvidence,
      local_path: "",
      updated_at: nowIso,
      updated_ms: nowMs,
      is_deleted: 0,
      payload: JSON.stringify(preview),
    });
  }
  if (sourceRows.length > 0) await chInsert("sources", sourceRows);
  if (fileRows.length > 0) await chInsert("files", fileRows);

  // 4. Starter artifacts (so every seeded company has interactive decks/docs immediately)
  const artifactRows = ARTIFACTS.map((a, idx) => ({
    brand_id: brand.brand_id,
    artifact_id: a.id,
    name: a.name,
    type: a.type,
    category: artifactCategory(a),
    design_system_id: a.designSystemId ?? "",
    score: a.score,
    status: a.status,
    updated_at: new Date(nowMs - idx * 60_000).toISOString(),
    updated_ms: nowMs - idx * 60_000,
    is_deleted: 0,
    payload: JSON.stringify(a),
  }));
  if (artifactRows.length > 0) await chInsert("artifacts", artifactRows);

  // 5. Initial activity feed
  const activities = seedActivity(brand);
  const eventRows = activities.map((ev, idx) => ({
    event_id: crypto.randomUUID(),
    brand_id: brand.brand_id,
    event_type: "activity",
    actor: ev.agent,
    tone: ev.tone,
    summary: ev.text,
    duration_ms: 0,
    ok: 1,
    payload: JSON.stringify(ev),
    created_at: new Date(nowMs - idx * 60_000).toISOString(),
  }));
  if (eventRows.length > 0) await chInsert("events", eventRows);
}

async function discoverSeedFiles(): Promise<string[]> {
  const dir = seedExamplesDir();
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const e of entries.filter((x) => x.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(/*turbopackIgnore: true*/ dir, e.name, "output", "master_brand.json");
    if (await fs.stat(file).then(() => true, () => false)) out.push(file);
  }
  return out;
}

/** Runs once per server lifetime: creates tables and imports local example brands if ClickHouse is empty. */
export async function ensureSeeded(): Promise<void> {
  if (!globalSeed.__markedownSeed) {
    globalSeed.__markedownSeed = (async () => {
      await ensureSchema();
      const rows = await chQuery<{ n: number | string }>(
        `SELECT toUInt32(count()) AS n FROM ${CH_DB}.brands FINAL WHERE is_deleted = 0`,
      );
      if (Number(rows[0]?.n ?? 0) > 0) return;

      const files = await discoverSeedFiles();
      for (const file of files) {
        try {
          await seedBrandDirectory(file);
        } catch (err) {
          console.error(`[seed] failed to import ${file}:`, err instanceof Error ? err.message : err);
        }
      }
    })().catch((err) => {
      globalSeed.__markedownSeed = undefined;
      throw err;
    });
  }
  return globalSeed.__markedownSeed;
}
