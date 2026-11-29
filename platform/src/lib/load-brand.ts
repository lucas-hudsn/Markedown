// Server-only: Hybrid brand loader (ClickHouse Live primary + graceful local filesystem fallback when offline).

import {
  dbGetBrand,
  dbGetBrandFile,
  dbGetDesignSystem,
  dbListBrands,
  dbSaveBrand,
  isLocalFallbackActive,
} from "./db";
import type { Tone } from "./demo";
import type { MasterBrand } from "./types";

function brandStorageUri(brandId: string): string {
  return isLocalFallbackActive() ? `local://brands/${brandId}` : `clickhouse://brands/${brandId}`;
}

/** Resolve a brand_id from ClickHouse (or local filesystem fallback when ClickHouse is offline). */
export async function findBrandRecord(
  brandId?: string | null,
): Promise<{ file: string; dir: string; brand: MasterBrand } | null> {
  const brand = await dbGetBrand(brandId);
  if (!brand) return null;
  return { file: brandStorageUri(brand.brand_id), dir: "", brand };
}

/** Persist an updated MasterBrand to ClickHouse (or in-memory local store when ClickHouse is offline). */
export async function saveBrand(
  brand: MasterBrand,
  opts?: { actor?: string; summary?: string; tone?: Tone; patch?: unknown },
): Promise<{ file: string; brand: MasterBrand }> {
  const saved = await dbSaveBrand(brand, opts);
  return { file: brandStorageUri(saved.brand_id), brand: saved };
}

/** Read full onboarding evidence JSON (`brand-file.json`) from ClickHouse or local example directory. */
export async function loadBrandEvidenceFile(brandId: string): Promise<Record<string, unknown> | null> {
  return dbGetBrandFile(brandId);
}

/** Read design-systems index (`_index`) or a specific document spec from ClickHouse or local example directory. */
export async function loadDesignSystemFile(
  brandId: string,
  docId?: string,
): Promise<Record<string, unknown> | null> {
  return dbGetDesignSystem(brandId, docId);
}

/** All readable brands from ClickHouse, seamlessly falling back to local fixtures if ClickHouse is stopped. */
export async function loadBrands(): Promise<{ brands: MasterBrand[]; errors: string[] }> {
  try {
    const brands = await dbListBrands();
    return { brands, errors: [] };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      brands: [],
      errors: [`Unable to load brands from ClickHouse or local fixtures (${msg}).`],
    };
  }
}
