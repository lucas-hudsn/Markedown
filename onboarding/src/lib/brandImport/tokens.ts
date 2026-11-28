// A brand profile as W3C design tokens (DTCG: $type / $value) and as CSS variables, for agents and tools.

import type { BrandDraft, BrandProfile } from "./types";

type TokenNode = { $type?: string; $value?: unknown; $description?: string } | { [key: string]: TokenNode | string | undefined };

const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

function flatColors(brand: BrandDraft): [string, string][] {
  const { semantic, ...main } = brand.colors;
  return [...Object.entries(main), ...Object.entries(semantic)].filter((e): e is [string, string] => typeof e[1] === "string");
}

/** Only detected values are written: a missing token is honest, a guessed one is not. */
export function toDesignTokens(profile: BrandProfile): Record<string, unknown> {
  const b = profile.brand;
  const group = (entries: [string, TokenNode | null][]) => Object.fromEntries(entries.filter((e) => e[1] !== null));
  const color = (v: string | null): TokenNode | null => (v ? { $type: "color", $value: v } : null);
  const font = (v: string | null): TokenNode | null => (v ? { $type: "fontFamily", $value: v } : null);
  const dim = (v: number | null): TokenNode | null => (v !== null ? { $type: "dimension", $value: `${v}px` } : null);
  const weight = (v: number | null): TokenNode | null => (v !== null ? { $type: "fontWeight", $value: v } : null);
  const { semantic, ...main } = b.colors;
  return {
    $description: `Brand profile ${profile.id} v${profile.version}, imported from ${b.meta.sourceUrl} (${profile.source})`,
    color: { ...group(Object.entries(main).map(([k, v]) => [k, color(v)])), semantic: group(Object.entries(semantic).map(([k, v]) => [k, color(v)])) },
    font: {
      family: group([["heading", font(b.typography.headingFont)], ["body", font(b.typography.bodyFont)], ["mono", font(b.typography.monoFont)]]),
      size: group(Object.entries(b.typography.scale).map(([k, v]) => [k, dim(v)])),
      weight: group(Object.entries(b.typography.weights).map(([k, v]) => [k, weight(v)])),
    },
    space: group([["base", dim(b.spacing.baseUnit)]]),
    radius: group([["base", dim(b.spacing.radius)]]),
  };
}

export function toCssVariables(profile: BrandProfile): string {
  const b = profile.brand;
  const lines: string[] = [];
  for (const [name, value] of flatColors(b)) lines.push(`  --brand-color-${kebab(name)}: ${value};`);
  const quote = (f: string) => `"${f.replace(/["\\;{}<>]/g, "")}"`;
  if (b.typography.headingFont) lines.push(`  --brand-font-heading: ${quote(b.typography.headingFont)};`);
  if (b.typography.bodyFont) lines.push(`  --brand-font-body: ${quote(b.typography.bodyFont)};`);
  if (b.typography.monoFont) lines.push(`  --brand-font-mono: ${quote(b.typography.monoFont)};`);
  for (const [name, value] of Object.entries(b.typography.scale)) lines.push(`  --brand-font-size-${kebab(name)}: ${value}px;`);
  for (const [name, value] of Object.entries(b.typography.weights)) if (value !== null) lines.push(`  --brand-font-weight-${name}: ${value};`);
  if (b.spacing.baseUnit !== null) lines.push(`  --brand-space-base: ${b.spacing.baseUnit}px;`);
  if (b.spacing.radius !== null) lines.push(`  --brand-radius: ${b.spacing.radius}px;`);
  return `/* Brand profile ${profile.id} v${profile.version} (${profile.source}) */\n:root {\n${lines.join("\n")}\n}\n`;
}
