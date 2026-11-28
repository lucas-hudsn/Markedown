// Server-only: reads master_brand.json from disk.
// For now the file comes from the onboarding example output; set MASTER_BRAND_PATH to point elsewhere.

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
    avoid: ob.avoid ?? { colors: [], fonts: [] },
    sources: ob.sources ?? [],
    rule_set_version: ob.rule_set_version ?? 1,
  };
}
