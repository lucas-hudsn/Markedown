// Server-only: reads and writes brands, design systems, and onboarding evidence via ClickHouse
// (auto-seeded from onboarding/local-examples on first boot, with graceful local fallback if ClickHouse is offline).

import fs from "node:fs/promises";
import path from "node:path";
import { dbGetBrand, dbGetBrandFile, dbGetDesignSystem, dbListBrands, dbSaveBrand } from "./db";
import type { Tone } from "./demo";
import { normalizeBrand, seedExamplesDir } from "./seed";
import type { MasterBrand, OnboardingExtension } from "./types";

async function diskBrandPaths(): Promise<string[]> {
  const cwd = process.cwd();
  if (process.env.MASTER_BRAND_PATH) {
    return [path.resolve(/*turbopackIgnore: true*/ cwd, process.env.MASTER_BRAND_PATH)];
  }
  const dir = seedExamplesDir();
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const e of entries.filter((x) => x.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(/*turbopackIgnore: true*/ dir, e.name, "output", "master_brand.json");
    if (await fs.stat(file).then(() => true, () => false)) out.push(file);
  }
  return out;
}

async function loadDiskFile(file: string): Promise<MasterBrand> {
  const raw = JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ file, "utf8")) as Omit<
    MasterBrand,
    "onboarding"
  > & { onboarding?: Partial<OnboardingExtension> };
  return normalizeBrand(raw);
}

/** Resolve a brand_id from ClickHouse (falling back to local JSON if ClickHouse is offline). */
export async function findBrandRecord(
  brandId?: string | null,
): Promise<{ file: string; dir: string; brand: MasterBrand } | null> {
  try {
    const brand = await dbGetBrand(brandId);
    if (brand) {
      const fallbackDir = path.join(/*turbopackIgnore: true*/ seedExamplesDir(), brand.brand_id, "output");
      return { file: `clickhouse://brands/${brand.brand_id}`, dir: fallbackDir, brand };
    }
  } catch (err) {
    console.error("[load-brand] ClickHouse read failed, trying local fallback:", err instanceof Error ? err.message : err);
  }

  for (const file of await diskBrandPaths()) {
    try {
      const brand = await loadDiskFile(file);
      if (!brandId || brand.brand_id === brandId) {
        return { file, dir: path.dirname(file), brand };
      }
    } catch {
      // Skip malformed files
    }
  }
  return null;
}

/** Persist an updated MasterBrand to ClickHouse (and mirror to MASTER_BRAND_PATH if explicitly set). */
export async function saveBrand(
  brand: MasterBrand,
  opts?: { actor?: string; summary?: string; tone?: Tone; patch?: unknown },
): Promise<{ file: string; brand: MasterBrand }> {
  await dbSaveBrand(brand, opts);

  if (process.env.MASTER_BRAND_PATH) {
    const diskTarget = path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.MASTER_BRAND_PATH);
    await fs.writeFile(/*turbopackIgnore: true*/ diskTarget, JSON.stringify(brand, null, 2) + "\n", "utf8").catch(() => {});
  }

  return { file: `clickhouse://brands/${brand.brand_id}`, brand };
}

/** Read full onboarding evidence JSON (`brand-file.json`) from ClickHouse. */
export async function loadBrandEvidenceFile(brandId: string): Promise<Record<string, unknown> | null> {
  try {
    const fromDb = await dbGetBrandFile(brandId);
    if (fromDb) return fromDb;
  } catch {
    // Fall back to local disk below
  }
  const file = path.join(/*turbopackIgnore: true*/ seedExamplesDir(), brandId, "output", "brand-file.json");
  try {
    return JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Read design-systems index (`_index`) or a specific document spec from ClickHouse. */
export async function loadDesignSystemFile(
  brandId: string,
  docId?: string,
): Promise<Record<string, unknown> | null> {
  try {
    const fromDb = await dbGetDesignSystem(brandId, docId);
    if (fromDb) return fromDb;
  } catch {
    // Fall back to local disk below
  }
  const safeName = docId ? docId.replace(/[^a-z0-9_-]/gi, "") : "index";
  if (!safeName) return null;
  const file = path.join(/*turbopackIgnore: true*/ seedExamplesDir(), brandId, "output", "design-systems", `${safeName}.json`);
  try {
    return JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** All readable brands from ClickHouse (with local disk fallback if ClickHouse is not running). */
export async function loadBrands(): Promise<{ brands: MasterBrand[]; errors: string[] }> {
  try {
    const brands = await dbListBrands();
    return { brands, errors: [] };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const brands: MasterBrand[] = [];
    const errors: string[] = [`ClickHouse unavailable (${msg}) — showing local example files.`];
    for (const file of await diskBrandPaths()) {
      try {
        const b = await loadDiskFile(file);
        if (!brands.some((x) => x.brand_id === b.brand_id)) brands.push(b);
      } catch (fileErr) {
        errors.push(`${file}: ${(fileErr as Error).message}`);
      }
    }
    return { brands, errors };
  }
}
