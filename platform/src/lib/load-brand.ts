// Server-only: reads and writes master_brand.json and sibling JSON artifacts on disk.
// For now the files come from the onboarding example output; set MASTER_BRAND_PATH to point elsewhere.

import fs from "node:fs/promises";
import path from "node:path";
import type { ColorRole, MasterBrand, OnboardingExtension } from "./types";

// Without MASTER_BRAND_PATH, use the first onboarding example that has an output file.
// No brand is named here: the brand (and its name) comes only from the file that is found.
const EXAMPLES_DIR = "../onboarding/local-examples";

/** Every brand file the platform can show: MASTER_BRAND_PATH if set, else each onboarding example output. */
export async function masterBrandPaths(): Promise<string[]> {
  // The files live outside this app (onboarding writes them), so keep the bundler from tracing the paths.
  const cwd = process.cwd();
  if (process.env.MASTER_BRAND_PATH) return [path.resolve(/*turbopackIgnore: true*/ cwd, process.env.MASTER_BRAND_PATH)];
  const dir = path.resolve(/*turbopackIgnore: true*/ cwd, EXAMPLES_DIR);
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const e of entries.filter((x) => x.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(/*turbopackIgnore: true*/ dir, e.name, "output", "master_brand.json");
    if (await fs.stat(file).then(() => true, () => false)) out.push(file);
  }
  return out;
}

async function loadFile(file: string): Promise<MasterBrand> {
  const raw = JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ file, "utf8")) as Omit<MasterBrand, "onboarding"> & {
    onboarding?: Partial<OnboardingExtension>;
  };
  return { ...raw, onboarding: withDefaults(raw) };
}

/** Resolve a brand_id to its on-disk master_brand.json path and parsed brand. */
export async function findBrandRecord(brandId?: string | null): Promise<{ file: string; dir: string; brand: MasterBrand } | null> {
  for (const file of await masterBrandPaths()) {
    try {
      const brand = await loadFile(file);
      if (!brandId || brand.brand_id === brandId) {
        return { file, dir: path.dirname(file), brand };
      }
    } catch {
      // Skip malformed files
    }
  }
  return null;
}

/** Write an updated MasterBrand back to its master_brand.json file on disk. */
export async function saveBrand(brand: MasterBrand): Promise<{ file: string; brand: MasterBrand }> {
  const record = await findBrandRecord(brand.brand_id);
  if (!record) throw new Error(`Brand "${brand.brand_id}" not found on disk.`);
  await fs.writeFile(/*turbopackIgnore: true*/ record.file, JSON.stringify(brand, null, 2) + "\n", "utf8");
  return { file: record.file, brand };
}

/** Read sibling brand-file.json (raw onboarding evidence, tokens, rules, exemplars) if present. */
export async function loadBrandEvidenceFile(brandId: string): Promise<Record<string, unknown> | null> {
  const record = await findBrandRecord(brandId);
  if (!record) return null;
  const file = path.join(/*turbopackIgnore: true*/ record.dir, "brand-file.json");
  try {
    return JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Read design-systems/index.json or a specific design-systems/<docId>.json for a brand. */
export async function loadDesignSystemFile(brandId: string, docId?: string): Promise<Record<string, unknown> | null> {
  const record = await findBrandRecord(brandId);
  if (!record) return null;
  const safeName = docId ? docId.replace(/[^a-z0-9_-]/gi, "") : "index";
  if (!safeName) return null;
  const file = path.join(/*turbopackIgnore: true*/ record.dir, "design-systems", `${safeName}.json`);
  try {
    return JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** All readable brand files. A file that fails to parse is skipped and reported in `errors`. */
export async function loadBrands(): Promise<{ brands: MasterBrand[]; errors: string[] }> {
  const brands: MasterBrand[] = [];
  const errors: string[] = [];
  for (const file of await masterBrandPaths()) {
    try {
      const b = await loadFile(file);
      if (!brands.some((x) => x.brand_id === b.brand_id)) brands.push(b);
    } catch (err) {
      errors.push(`${file}: ${(err as Error).message}`);
    }
  }
  return { brands, errors };
}

// A file exported in strict mode has no `onboarding` key; derive what the UI needs from the contract fields.
function withDefaults(b: Omit<MasterBrand, "onboarding"> & { onboarding?: Partial<OnboardingExtension> }): OnboardingExtension {
  const ob = b.onboarding ?? {};
  const palette =
    ob.palette ??
    (Object.entries(b.visuals.colors) as [ColorRole, string | null][])
      .filter(([, v]) => v)
      .map(([k, v]) => ({ token: `color.${k}`, name: k, value: v!, status: "declared" as const }));
  return {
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
  };
}
