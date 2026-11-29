// Server-only: idempotent first-boot seeder importing committed onboarding examples & v2 presentation seeds into ClickHouse,
// plus shared local filesystem discovery used both for seeding and graceful ClickHouse-offline fallback.

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileHealth } from "./brand";
import { CH_DB, chInsert, chQuery, ensureSchema } from "./clickhouse";
import { ARTIFACTS, artifactCategory, seedActivity } from "./demo";
import type {
  BrandSource,
  ColorRole,
  FieldStatus,
  MasterBrand,
  OnboardingExtension,
  PaletteEntry,
  TypeStyle,
} from "./types";

const globalSeed = globalThis as unknown as { __markedownSeed?: Promise<void> };

export function seedExamplesDir(): string {
  const cwd = process.cwd();
  if (process.env.SEED_EXAMPLES_DIR) {
    return path.resolve(/*turbopackIgnore: true*/ cwd, process.env.SEED_EXAMPLES_DIR);
  }
  return path.resolve(/*turbopackIgnore: true*/ cwd, "../onboarding/local-examples");
}

export function presentationDataDir(): string {
  const cwd = process.cwd();
  if (process.env.PRESENTATION_DATA_DIR) {
    return path.resolve(/*turbopackIgnore: true*/ cwd, process.env.PRESENTATION_DATA_DIR);
  }
  return path.resolve(/*turbopackIgnore: true*/ cwd, "../presentation/data");
}

export type RawMasterBrand = Omit<MasterBrand, "onboarding" | "learned_preferences"> & {
  learned_preferences?: Partial<MasterBrand["learned_preferences"]>;
  onboarding?: Partial<OnboardingExtension>;
};

const KNOWN_FIELD_STATUSES = new Set<string>([
  "confirmed",
  "declared",
  "measured",
  "website_headline",
  "palette_order",
  "flexible",
  "open_question",
  "not_found",
  "derived",
  "ai_synthesized",
  "curated_verified",
  "picked_by_model",
  "guide_text",
  "brand_scan",
  "css_variable",
  "social_profile",
]);

function coerceFieldStatus(status: unknown, fallback: FieldStatus = "declared"): FieldStatus {
  if (typeof status === "string") {
    if (KNOWN_FIELD_STATUSES.has(status)) return status as FieldStatus;
    if (status === "question") return "open_question";
    if (status === "oklch_derived") return "derived";
  }
  return fallback;
}

/**
 * Normalizes a raw v1 or v2 MasterBrand object while preserving EVERY v2 and onboarding extension field losslessly.
 * Guarantees safe defaults for `onboarding`, `learned_preferences.document_rules`, and `learned_preferences.copywriting_rules`.
 */
export function normalizeBrand(raw: RawMasterBrand): MasterBrand {
  const ob = (raw.onboarding ?? {}) as Partial<OnboardingExtension> & Record<string, unknown>;
  const rawVisuals = raw.visuals ?? ({} as MasterBrand["visuals"]);
  const rawColors = rawVisuals.colors ?? ({} as Record<ColorRole, string | null>);
  const rawTypography = rawVisuals.typography ?? ({} as MasterBrand["visuals"]["typography"]);
  const rawAssets = rawVisuals.assets ?? ({} as MasterBrand["visuals"]["assets"]);
  const rawLayout = rawVisuals.layout_preferences ?? ({} as MasterBrand["visuals"]["layout_preferences"]);
  const rawIdentity = raw.identity ?? ({} as MasterBrand["identity"]);
  const rawLearned = raw.learned_preferences ?? {};

  let palette: PaletteEntry[];
  if (Array.isArray(ob.palette) && ob.palette.length > 0) {
    palette = ob.palette.map((entry) => ({
      ...entry,
      token: entry.token || "color.token",
      name: entry.name ?? entry.token ?? "",
      value: entry.value,
      status: coerceFieldStatus(entry.status, "declared"),
    }));
  } else if (Array.isArray(rawVisuals.color_system?.swatches) && rawVisuals.color_system.swatches.length > 0) {
    palette = rawVisuals.color_system.swatches.map((sw) => ({
      token: sw.token_path || `color.${sw.role || "token"}`,
      name: sw.name || sw.token_path || "",
      value: sw.hex,
      status: coerceFieldStatus(sw.provenance, "confirmed"),
    }));
  } else {
    palette = (Object.entries(rawColors) as [ColorRole, string | null][])
      .filter(([, v]) => Boolean(v))
      .map(([k, v]) => ({
        token: `color.${k}`,
        name: k,
        value: v!,
        status: "declared" as const,
      }));
  }

  let typeScale: TypeStyle[];
  if (Array.isArray(ob.type_scale) && ob.type_scale.length > 0) {
    typeScale = ob.type_scale;
  } else if (rawTypography.type_styles && Object.keys(rawTypography.type_styles).length > 0) {
    typeScale = Object.entries(rawTypography.type_styles).map(([role, spec]) => ({
      role,
      font: spec.font_family,
      weight: spec.font_weight ?? 400,
      size: spec.font_size,
      line_height: String(spec.line_height ?? 1.4),
    }));
  } else {
    typeScale = [];
  }

  const sources: BrandSource[] = Array.isArray(ob.sources)
    ? ob.sources.map((src) => {
        const s = src as Partial<BrandSource> & Record<string, unknown>;
        const name = String(s.name ?? "source");
        const inferredKind = name.toLowerCase().endsWith(".pdf") ? "pdf" : s.url ? "web" : "other";
        return {
          ...s,
          name,
          kind: typeof s.kind === "string" && s.kind ? s.kind : inferredKind,
          url: s.url ?? null,
          pages: typeof s.pages === "number" ? s.pages : 1,
          labelled_as: typeof s.labelled_as === "string" && s.labelled_as ? s.labelled_as : inferredKind === "pdf" ? "document" : "other",
          sha256: typeof s.sha256 === "string" ? s.sha256 : "",
        };
      })
    : [];

  return {
    ...raw,
    source_url: raw.source_url ?? null,
    updated_at: raw.updated_at || new Date().toISOString(),
    ...(raw.meta ? { meta: { ...raw.meta } } : {}),
    ...(raw.variants ? { variants: raw.variants } : {}),
    identity: {
      ...rawIdentity,
      name: rawIdentity.name || raw.brand_id,
      tagline: rawIdentity.tagline ?? null,
      mission: rawIdentity.mission ?? null,
      target_audience: rawIdentity.target_audience ?? null,
      tone_of_voice: Array.isArray(rawIdentity.tone_of_voice) ? rawIdentity.tone_of_voice : [],
      keywords: Array.isArray(rawIdentity.keywords) ? rawIdentity.keywords : [],
    },
    visuals: {
      ...rawVisuals,
      colors: {
        primary: rawColors.primary ?? null,
        secondary: rawColors.secondary ?? null,
        accent: rawColors.accent ?? null,
        background: rawColors.background ?? null,
        surface: rawColors.surface ?? null,
        text_primary: rawColors.text_primary ?? null,
        text_secondary: rawColors.text_secondary ?? null,
      },
      typography: {
        ...rawTypography,
        heading_font: rawTypography.heading_font ?? null,
        body_font: rawTypography.body_font ?? null,
        mono_font: rawTypography.mono_font ?? null,
        scale: rawTypography.scale ?? {},
      },
      assets: {
        ...rawAssets,
        logo_light: rawAssets.logo_light ?? null,
        logo_dark: rawAssets.logo_dark ?? null,
        favicon: rawAssets.favicon ?? null,
        hero_images: Array.isArray(rawAssets.hero_images) ? rawAssets.hero_images : [],
        generated_assets: Array.isArray(rawAssets.generated_assets) ? rawAssets.generated_assets : [],
      },
      layout_preferences: {
        ...rawLayout,
        border_radius: rawLayout.border_radius ?? null,
        style_archetype: rawLayout.style_archetype ?? null,
        density: rawLayout.density ?? null,
      },
    },
    learned_preferences: {
      ...rawLearned,
      presentation_rules: Array.isArray(rawLearned.presentation_rules) ? rawLearned.presentation_rules : [],
      visual_edit_rules: Array.isArray(rawLearned.visual_edit_rules) ? rawLearned.visual_edit_rules : [],
      document_rules: Array.isArray(rawLearned.document_rules) ? rawLearned.document_rules : [],
      copywriting_rules: Array.isArray(rawLearned.copywriting_rules) ? rawLearned.copywriting_rules : [],
    },
    onboarding: {
      ...ob,
      summary: ob.summary ?? null,
      vision: ob.vision ?? null,
      sector: ob.sector ?? null,
      palette,
      type_scale: typeScale,
      document_plan: Array.isArray(ob.document_plan) ? ob.document_plan : [],
      field_status: ob.field_status ?? {},
      avoid: {
        colors: [...new Set(ob.avoid?.colors ?? [])],
        fonts: [...new Set(ob.avoid?.fonts ?? [])],
      },
      sources,
      rule_set_version: typeof ob.rule_set_version === "number" ? ob.rule_set_version : 1,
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

export async function findLocalDocument(docsDir: string, targetName: string, depth = 0): Promise<string | null> {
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

export async function readExampleMeta(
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

export interface LocalBrandSource {
  brandId: string;
  masterFile: string;
  /** Directory containing optional `design-systems/` and `brand-file.json`. */
  outDir: string | null;
  /** Parent directory containing optional `documents/` and `example.json`. */
  brandRoot: string | null;
  brand: MasterBrand;
  origin: "onboarding" | "presentation" | "env";
}

function isV2Brand(brand: MasterBrand): boolean {
  return Boolean(
    brand.meta?.schema_version?.includes("v2") ||
      (brand.identity.personas && brand.identity.personas.length > 0) ||
      brand.visuals.color_system ||
      brand.onboarding.completeness,
  );
}

function mergeBrandVariants(base: MasterBrand, richer: MasterBrand): MasterBrand {
  const baseOb = base.onboarding as OnboardingExtension & Record<string, unknown>;
  const richerOb = richer.onboarding as OnboardingExtension & Record<string, unknown>;
  return normalizeBrand({
    ...base,
    ...richer,
    identity: {
      ...base.identity,
      ...richer.identity,
    },
    visuals: {
      ...base.visuals,
      ...richer.visuals,
      colors: { ...base.visuals.colors, ...richer.visuals.colors },
      typography: { ...base.visuals.typography, ...richer.visuals.typography },
      assets: { ...base.visuals.assets, ...richer.visuals.assets },
      layout_preferences: { ...base.visuals.layout_preferences, ...richer.visuals.layout_preferences },
    },
    learned_preferences: {
      ...base.learned_preferences,
      ...richer.learned_preferences,
    },
    onboarding: {
      ...baseOb,
      ...richerOb,
      palette: richerOb.palette?.length ? richerOb.palette : baseOb.palette,
      type_scale: richerOb.type_scale?.length ? richerOb.type_scale : baseOb.type_scale,
      sources: richerOb.sources?.length ? richerOb.sources : baseOb.sources,
      document_plan: richerOb.document_plan?.length ? richerOb.document_plan : baseOb.document_plan,
      field_status: { ...baseOb.field_status, ...richerOb.field_status },
      avoid: {
        colors: [...new Set([...(baseOb.avoid?.colors ?? []), ...(richerOb.avoid?.colors ?? [])])],
        fonts: [...new Set([...(baseOb.avoid?.fonts ?? []), ...(richerOb.avoid?.fonts ?? [])])],
      },
      rule_set_version: Math.max(baseOb.rule_set_version ?? 1, richerOb.rule_set_version ?? 1),
    },
  });
}

async function readMasterBrandFile(filePath: string): Promise<MasterBrand | null> {
  try {
    const text = await fs.readFile(/*turbopackIgnore: true*/ filePath, "utf8");
    const raw = JSON.parse(text) as RawMasterBrand;
    if (!raw || typeof raw !== "object" || !raw.brand_id) return null;
    return normalizeBrand(raw);
  } catch {
    return null;
  }
}

/**
 * Discovers local brand files across:
 * 1. `../onboarding/local-examples/<brand>/output/master_brand.json`
 * 2. `../presentation/data/sample_master_brand.json` and `../presentation/data/telli_master_brand.json`
 * 3. Optional `MASTER_BRAND_PATH` env override
 *
 * When a brand exists in both onboarding and presentation v2 seed files (e.g. `telli`),
 * merges them preferring the richer v2 brand data while retaining the onboarding directory's
 * `design-systems/`, `brand-file.json`, and bundled `documents/` PDFs.
 */
export async function discoverLocalBrandSources(): Promise<LocalBrandSource[]> {
  const byId = new Map<string, LocalBrandSource>();

  // 1. Onboarding local-examples directories
  const examplesDir = seedExamplesDir();
  const entries = await fs.readdir(examplesDir, { withFileTypes: true }).catch(() => []);
  for (const e of entries.filter((x) => x.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const outDir = path.join(/*turbopackIgnore: true*/ examplesDir, e.name, "output");
    const masterFile = path.join(/*turbopackIgnore: true*/ outDir, "master_brand.json");
    const brand = await readMasterBrandFile(masterFile);
    if (!brand) continue;
    byId.set(brand.brand_id, {
      brandId: brand.brand_id,
      masterFile,
      outDir,
      brandRoot: path.join(/*turbopackIgnore: true*/ examplesDir, e.name),
      brand,
      origin: "onboarding",
    });
  }

  // 2. Rich v2 presentation data seeds
  const presDir = presentationDataDir();
  const presCandidates = [
    path.join(/*turbopackIgnore: true*/ presDir, "sample_master_brand.json"),
    path.join(/*turbopackIgnore: true*/ presDir, "telli_master_brand.json"),
  ];
  for (const candidate of presCandidates) {
    const brand = await readMasterBrandFile(candidate);
    if (!brand) continue;
    const existing = byId.get(brand.brand_id);
    if (!existing) {
      byId.set(brand.brand_id, {
        brandId: brand.brand_id,
        masterFile: candidate,
        outDir: null,
        brandRoot: null,
        brand,
        origin: "presentation",
      });
    } else {
      const preferNew =
        (isV2Brand(brand) && !isV2Brand(existing.brand)) ||
        brand.onboarding.rule_set_version > existing.brand.onboarding.rule_set_version;
      if (preferNew) {
        byId.set(brand.brand_id, {
          ...existing,
          masterFile: candidate,
          brand: mergeBrandVariants(existing.brand, brand),
        });
      }
    }
  }

  // 3. Explicit MASTER_BRAND_PATH override (if configured)
  const envPath = process.env.MASTER_BRAND_PATH?.trim();
  if (envPath) {
    const resolved = path.resolve(/*turbopackIgnore: true*/ process.cwd(), envPath);
    const brand = await readMasterBrandFile(resolved);
    if (brand) {
      const existing = byId.get(brand.brand_id);
      byId.set(brand.brand_id, {
        brandId: brand.brand_id,
        masterFile: resolved,
        outDir: existing?.outDir ?? path.dirname(resolved),
        brandRoot: existing?.brandRoot ?? path.dirname(path.dirname(resolved)),
        brand: existing ? mergeBrandVariants(existing.brand, brand) : brand,
        origin: "env",
      });
    }
  }

  return [...byId.values()].sort((a, b) => a.brand.identity.name.localeCompare(b.brand.identity.name));
}

async function seedBrandSource(entry: LocalBrandSource): Promise<void> {
  const brand = entry.brand;
  const nowIso = brand.updated_at || new Date().toISOString();
  const nowMs = Date.now();

  // Defensive guard: never overwrite a brand that already has newer or deleted state in ClickHouse.
  const existingRows = await chQuery<{
    rule_set_version: number | string;
    updated_at: string;
    is_deleted: number | string;
  }>(
    `SELECT rule_set_version, updated_at, is_deleted FROM ${CH_DB}.brands FINAL WHERE brand_id = {brandId: String} LIMIT 1`,
    { brandId: brand.brand_id },
  );
  if (existingRows.length > 0) {
    const row = existingRows[0];
    if (Number(row.is_deleted) === 1) return;
    const existingVer = Number(row.rule_set_version ?? 0);
    const existingIso = row.updated_at.includes("T") ? row.updated_at : row.updated_at.replace(" ", "T") + "Z";
    const existingTs = Date.parse(existingIso) || 0;
    const seedTs = Date.parse(nowIso) || 0;
    if (existingVer >= brand.onboarding.rule_set_version || existingTs >= seedTs) {
      return;
    }
  }

  const brandFileText = entry.outDir
    ? await fs
        .readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ entry.outDir, "brand-file.json"), "utf8")
        .catch(() => "")
    : "";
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
  if (entry.outDir) {
    const dsDir = path.join(/*turbopackIgnore: true*/ entry.outDir, "design-systems");
    const dsFiles = await fs.readdir(dsDir).catch(() => []);
    const dsRows: Record<string, unknown>[] = [];
    for (const file of dsFiles) {
      if (!file.endsWith(".json")) continue;
      const rawDs = await fs
        .readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dsDir, file), "utf8")
        .catch(() => "");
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
  }

  // 3. Sources rows (+ store any bundled example PDFs directly into ClickHouse `files`)
  const docsDir = entry.brandRoot ? path.resolve(/*turbopackIgnore: true*/ entry.brandRoot, "documents") : null;
  const sourceRows: Record<string, unknown>[] = [];
  const fileRows: Record<string, unknown>[] = [];
  for (const src of brand.onboarding.sources) {
    const safeBase = path.basename(src.name);
    const localHit = docsDir && safeBase === src.name ? await findLocalDocument(docsDir, safeBase) : null;
    const validLocal =
      docsDir && localHit && path.resolve(localHit).startsWith(docsDir + path.sep) ? path.resolve(localHit) : null;
    const sourceKey = src.sha256 || src.name;
    if (validLocal) {
      const bytes = await fs.readFile(/*turbopackIgnore: true*/ validLocal).catch(() => null);
      if (bytes) {
        const ext = path.extname(validLocal).toLowerCase();
        const contentType =
          ext === ".pdf" ? "application/pdf" : ext === ".png" ? "image/png" : "application/octet-stream";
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
    const meta = entry.brandRoot
      ? await readExampleMeta(entry.brandRoot, src.name)
      : { remoteUrl: null, originNote: null };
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

/** Runs once per server lifetime: creates tables and imports local example + v2 seed brands if ClickHouse is empty. */
export async function ensureSeeded(): Promise<void> {
  if (!globalSeed.__markedownSeed) {
    globalSeed.__markedownSeed = (async () => {
      await ensureSchema();
      const existingRows = await chQuery<{ brand_id: string }>(
        `SELECT DISTINCT brand_id FROM ${CH_DB}.brands FINAL`,
      );
      const existingIds = new Set(existingRows.map((r) => r.brand_id));
      const sources = await discoverLocalBrandSources();

      // If DB is empty, seed all discovered local examples + rich v2 presentation seeds.
      // If DB already has brands, never overwrite existing brands; only add missing presentation v2 seeds if absent.
      const toSeed =
        existingIds.size === 0
          ? sources
          : sources.filter((s) => s.origin === "presentation" && !existingIds.has(s.brandId));

      for (const source of toSeed) {
        try {
          await seedBrandSource(source);
        } catch (err) {
          console.error(`[seed] failed to import ${source.masterFile}:`, err instanceof Error ? err.message : err);
        }
      }
    })().catch((err) => {
      globalSeed.__markedownSeed = undefined;
      throw err;
    });
  }
  return globalSeed.__markedownSeed;
}
