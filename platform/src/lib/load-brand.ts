// Server-only: reads and writes brands, design systems, and onboarding evidence strictly via ClickHouse.
// Zero runtime local disk storage.

import { dbGetBrand, dbGetBrandFile, dbGetDesignSystem, dbListBrands, dbSaveBrand } from "./db";
import type { Tone } from "./demo";
import type { MasterBrand } from "./types";

/** Resolve a brand_id from ClickHouse. */
export async function findBrandRecord(
  brandId?: string | null,
): Promise<{ file: string; dir: string; brand: MasterBrand } | null> {
  const brand = await dbGetBrand(brandId);
  if (!brand) return null;
  return { file: `clickhouse://brands/${brand.brand_id}`, dir: "", brand };
}

/** Persist an updated MasterBrand to ClickHouse. */
export async function saveBrand(
  brand: MasterBrand,
  opts?: { actor?: string; summary?: string; tone?: Tone; patch?: unknown },
): Promise<{ file: string; brand: MasterBrand }> {
  await dbSaveBrand(brand, opts);
  return { file: `clickhouse://brands/${brand.brand_id}`, brand };
}

/** Read full onboarding evidence JSON (`brand-file.json`) from ClickHouse. */
export async function loadBrandEvidenceFile(brandId: string): Promise<Record<string, unknown> | null> {
  return dbGetBrandFile(brandId);
}

/** Read design-systems index (`_index`) or a specific document spec from ClickHouse. */
export async function loadDesignSystemFile(
  brandId: string,
  docId?: string,
): Promise<Record<string, unknown> | null> {
  return dbGetDesignSystem(brandId, docId);
}

/** All readable brands from ClickHouse. */
export async function loadBrands(): Promise<{ brands: MasterBrand[]; errors: string[] }> {
  try {
    const brands = await dbListBrands();
    return { brands, errors: [] };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { brands: [], errors: [`ClickHouse unavailable (${msg}). Start ClickHouse to load brands.`] };
  }
}
