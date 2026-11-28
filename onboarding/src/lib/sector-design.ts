// What brands in a sector look like, from 701 company DESIGN.md files (research/sector-design-md).
// The files are third-party reconstructions of public websites: this says what a sector's brands look
// like, never that those companies use DESIGN.md. A pattern is a hint for a company with next to no
// material of its own; it is never evidence and never confirms a value.

// `with { type: "json" }` lets plain Node (the tests) load the file too; the bundler accepts it as well.
import patternsFile from "../../data/sector-design-patterns.json" with { type: "json" };

export type Coverage = "strong" | "thin" | "anecdotal" | "none";

export type SectorCompany = {
  slug: string;
  name: string;
  decent: boolean;
  brand_hex: string;
  brand_hue: string;
  radius_px: number | null;
  source_url: string;
};

export type DesignPattern = {
  companies: number;
  /** Files that pass the quality bar; every number below is computed over these only. */
  decent: number;
  coverage: Coverage;
  /** Hue of the brand colour → number of companies, most common first. */
  brand_hues: Record<string, number>;
  top_fonts: Record<string, number>;
  files_naming_a_font: number;
  median_radius_px: number | null;
  /** Share of companies whose page background is dark, 0 to 1. */
  dark_canvas_share: number | null;
  median_colors: number | null;
  examples: string[];
};

type FamilyPattern = DesignPattern & { company_list: SectorCompany[] };
type SectorPattern = DesignPattern & { families: Record<string, FamilyPattern> };

const file = patternsFile as unknown as { meta: Record<string, unknown>; sectors: Record<string, SectorPattern> };

export const sectorDesignMeta = file.meta;
export const DESIGN_SECTORS = Object.keys(file.sectors);

/** The pattern for a sector, or for one family in it. Undefined for a name that is not in the taxonomy. */
export function sectorDesignPattern(sector: string, family?: string): DesignPattern | undefined {
  const s = file.sectors[sector];
  if (!s) return undefined;
  if (family === undefined) return strip(s);
  const f = s.families[family];
  return f ? strip(f) : undefined;
}

/** Companies with a DESIGN.md in a sector (or one family), with the link to each file. */
export function sectorCompanies(sector: string, family?: string): SectorCompany[] {
  const s = file.sectors[sector];
  if (!s) return [];
  const families = family === undefined ? Object.values(s.families) : s.families[family] ? [s.families[family]] : [];
  return families.flatMap((f) => f.company_list);
}

/**
 * The pattern to use as a default: the family's if it has enough files, else the sector's, else nothing.
 * Only "strong" coverage (50 or more decent files) counts as enough.
 */
export function sectorDesignDefault(sector: string, family?: string): { scope: "family" | "sector"; pattern: DesignPattern } | undefined {
  const fam = family === undefined ? undefined : sectorDesignPattern(sector, family);
  if (fam?.coverage === "strong") return { scope: "family", pattern: fam };
  const sec = sectorDesignPattern(sector);
  if (sec?.coverage === "strong") return { scope: "sector", pattern: sec };
  return undefined;
}

function strip(p: DesignPattern & { families?: unknown; company_list?: unknown }): DesignPattern {
  const { families: _f, company_list: _c, ...rest } = p;
  return rest;
}
