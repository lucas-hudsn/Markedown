// Pure, framework-free Brand Bundle Export (CSS variables, offline DESIGN.md) and Validated v2 JSON Import helpers.
// Safe to import from client components, server routes, and Node's native test runner without Node built-ins.

import { computeSixPillarReadiness, contrast, isHex } from "./brand";
import type {
  BrandSource,
  BrandV2Patch,
  ColorRole,
  CompanyProfile,
  FieldStatus,
  LegalImprint,
  LocaleProfile,
  MasterBrand,
  OnboardingExtension,
  PaletteEntry,
  TypeStyle,
} from "./types";

export const MAX_BRAND_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB

const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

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
]);

const COLOR_ROLES: ColorRole[] = [
  "primary",
  "secondary",
  "accent",
  "background",
  "surface",
  "text_primary",
  "text_secondary",
];

// --------------------------------------------------------------------------- CSS Variable Compiler

const CSS_FORBIDDEN_RE =
  /[;{}\\\r\n\u0000-\u001f\u007f<>]|\/\*|\*\/|url\s*\(|expression\s*\(|@import|javascript\s*:|data\s*:|behavior\s*:/i;

const CSS_HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const CSS_FUNC_COLOR_RE =
  /^(?:rgba?|hsla?|oklch|oklab|lab|lch)\(\s*[0-9a-zA-Z#%.,/\s+-]+\s*\)$/i;

function sanitizeCssCommentText(raw: string): string {
  return raw
    .replace(/\/\*|\*\//g, " ")
    .replace(/url\s*\([^)]*\)?/gi, "")
    .replace(/expression\s*\([^)]*\)?/gi, "")
    .replace(/@import/gi, "")
    .replace(/javascript\s*:/gi, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[\r\n\u0000-\u001f\u007f;{}<>\\()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeCssSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/^color\./, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "token";
}

/**
 * Validates and sanitizes an arbitrary CSS property value.
 * Rejects any payload containing `;`, `{`, `}`, `\`, `url(`, comments, `@import`, `expression(`, or control characters.
 */
export function sanitizeCssValue(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? String(raw) : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (CSS_FORBIDDEN_RE.test(trimmed)) return null;
  // Reject unbalanced parentheses or quotes
  let depth = 0;
  for (const ch of trimmed) {
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth < 0) return null;
    }
  }
  if (depth !== 0) return null;
  return trimmed;
}

export function sanitizeCssColor(raw: string | null | undefined): string | null {
  const safe = sanitizeCssValue(raw);
  if (!safe) return null;
  if (CSS_HEX_RE.test(safe)) return safe;
  if (CSS_FUNC_COLOR_RE.test(safe)) return safe;
  return null;
}

function sanitizeCssFontFamily(
  fontName: string | null | undefined,
  fallbackStack?: string | null,
): string | null {
  const cleanStack = sanitizeCssValue(fallbackStack);
  if (cleanStack) {
    return cleanStack;
  }
  const cleanName = sanitizeCssValue(fontName);
  if (!cleanName) return null;
  const parts = cleanName
    .split(",")
    .map((segment) => segment.trim().replace(/^["']+|["']+$/g, "").trim())
    .filter((segment) => segment.length > 0 && !/["']/.test(segment));
  if (parts.length === 0) return null;
  return parts
    .map((part) => (/^[a-z-]+$/i.test(part) ? part : `"${part}"`))
    .join(", ");
}

/**
 * Compiles a clean, injection-safe `:root { ... }` CSS custom properties stylesheet from `MasterBrand`.
 */
export function compileBrandCssVariables(brand: MasterBrand): string {
  const safeName = sanitizeCssCommentText(brand.identity?.name || brand.brand_id || "Brand");
  const safeId = sanitizeCssCommentText(brand.brand_id || "brand");
  const lines: string[] = [];
  const emitted = new Set<string>();

  const emit = (prop: string, value: string | null) => {
    if (!value || emitted.has(prop)) return;
    emitted.add(prop);
    lines.push(`  ${prop}: ${value};`);
  };

  const emitGroupHeader = (label: string) => {
    if (lines.length > 0) lines.push("");
    lines.push(`  /* ${sanitizeCssCommentText(label)} */`);
  };

  const c = brand.visuals?.colors ?? ({} as Record<ColorRole, string | null>);
  const t = brand.visuals?.typography ?? ({} as MasterBrand["visuals"]["typography"]);
  const layout = brand.visuals?.layout_preferences ?? ({} as MasterBrand["visuals"]["layout_preferences"]);
  const cs = brand.visuals?.color_system ?? null;
  const sp = brand.visuals?.spatial_and_surface ?? null;
  const palette = brand.onboarding?.palette ?? [];

  // 1. Core Brand Colors
  const coreColorPairs: Array<[string, string | null | undefined]> = [
    ["--brand-primary", c.primary],
    ["--brand-secondary", c.secondary],
    ["--brand-accent", c.accent],
    ["--brand-bg", c.background],
    ["--brand-surface", c.surface],
    ["--brand-text", c.text_primary],
    ["--brand-text-secondary", c.text_secondary],
  ];
  const validCoreColors = coreColorPairs
    .map(([prop, raw]) => [prop, sanitizeCssColor(raw)] as const)
    .filter(([, val]) => val !== null);
  if (validCoreColors.length > 0) {
    emitGroupHeader("Core Brand Colors");
    for (const [prop, val] of validCoreColors) emit(prop, val);
  }

  // 2. Typography Families
  const headingFont = sanitizeCssFontFamily(t.heading_font, t.font_stacks?.heading?.fallback_stack);
  const bodyFont = sanitizeCssFontFamily(t.body_font, t.font_stacks?.body?.fallback_stack);
  const monoFont = sanitizeCssFontFamily(t.mono_font, t.font_stacks?.mono?.fallback_stack);
  const editorialFont = sanitizeCssFontFamily(t.editorial_font, t.font_stacks?.editorial?.fallback_stack);
  if (headingFont || bodyFont || monoFont || editorialFont) {
    emitGroupHeader("Typography");
    emit("--brand-font-heading", headingFont);
    emit("--brand-font-body", bodyFont);
    emit("--brand-font-editorial", editorialFont);
    emit("--brand-font-mono", monoFont);
  }

  // 3. Type Scale & v2 Type Styles
  const scaleEntries: Array<[string, string]> = [];
  if (t.scale && typeof t.scale === "object") {
    for (const [role, val] of Object.entries(t.scale)) {
      const clean = sanitizeCssValue(val);
      if (clean) scaleEntries.push([`--brand-type-${sanitizeCssSlug(role)}`, clean]);
    }
  }
  if (t.type_styles && typeof t.type_styles === "object") {
    for (const [role, spec] of Object.entries(t.type_styles)) {
      if (!spec || typeof spec !== "object") continue;
      const slug = sanitizeCssSlug(role);
      const size = sanitizeCssValue(spec.font_size);
      if (size) scaleEntries.push([`--brand-type-${slug}-size`, size]);
      const lh = sanitizeCssValue(spec.line_height);
      if (lh) scaleEntries.push([`--brand-type-${slug}-lh`, lh]);
    }
  }
  if (scaleEntries.length > 0) {
    emitGroupHeader("Type Scale Tokens");
    for (const [prop, val] of scaleEntries) emit(prop, val);
  }

  // 4. Layout & Spatial Surface Tokens
  const radiusCore = sanitizeCssValue(layout.border_radius);
  const spatialEntries: Array<[string, string]> = [];
  if (radiusCore) spatialEntries.push(["--brand-radius", radiusCore]);
  if (sp) {
    if (typeof sp.base_unit_px === "number" && Number.isFinite(sp.base_unit_px) && sp.base_unit_px > 0) {
      spatialEntries.push(["--brand-space-unit", `${sp.base_unit_px}px`]);
    }
    if (sp.spacing_scale && typeof sp.spacing_scale === "object") {
      for (const [k, v] of Object.entries(sp.spacing_scale)) {
        const clean = sanitizeCssValue(v);
        if (clean) spatialEntries.push([`--brand-space-${sanitizeCssSlug(k)}`, clean]);
      }
    }
    if (sp.radii && typeof sp.radii === "object") {
      for (const [k, v] of Object.entries(sp.radii)) {
        const clean = sanitizeCssValue(v);
        if (clean) spatialEntries.push([`--brand-radius-${sanitizeCssSlug(k)}`, clean]);
      }
    }
    if (sp.borders && typeof sp.borders === "object") {
      for (const [k, v] of Object.entries(sp.borders)) {
        const clean = sanitizeCssValue(v);
        if (clean) spatialEntries.push([`--brand-border-${sanitizeCssSlug(k)}`, clean]);
      }
    }
    if (sp.elevation && typeof sp.elevation === "object") {
      for (const [k, v] of Object.entries(sp.elevation)) {
        const clean = sanitizeCssValue(v);
        if (clean) spatialEntries.push([`--brand-shadow-${sanitizeCssSlug(k)}`, clean]);
      }
    }
  }
  if (spatialEntries.length > 0) {
    emitGroupHeader("Layout & Spatial Tokens");
    for (const [prop, val] of spatialEntries) emit(prop, val);
  }

  // 5. Extended Palette Tokens (--brand-palette-<slug>)
  const paletteEntries: Array<[string, string]> = [];
  const seenPaletteSlugs = new Set<string>();

  const registerPalette = (rawSlugSource: string, rawColor: string | null | undefined) => {
    const cleanColor = sanitizeCssColor(rawColor);
    if (!cleanColor) return;
    const slug = sanitizeCssSlug(rawSlugSource);
    if (seenPaletteSlugs.has(slug)) return;
    seenPaletteSlugs.add(slug);
    paletteEntries.push([`--brand-palette-${slug}`, cleanColor]);
  };

  if (Array.isArray(cs?.swatches)) {
    for (const sw of cs.swatches) {
      if (!sw || typeof sw !== "object") continue;
      registerPalette(sw.name || sw.token_path || sw.role || "swatch", sw.hex);
    }
  }
  if (Array.isArray(palette)) {
    for (const entry of palette) {
      if (!entry || typeof entry !== "object") continue;
      registerPalette(entry.name || entry.token || "swatch", entry.value);
    }
  }
  if (paletteEntries.length > 0) {
    emitGroupHeader("Brand Palette Tokens");
    for (const [prop, val] of paletteEntries) emit(prop, val);
  }

  // 6. Semantic Status Tokens (when present in v2 color_system)
  if (cs?.semantic_status && typeof cs.semantic_status === "object") {
    const statusEntries: Array<[string, string]> = [];
    for (const [k, v] of Object.entries(cs.semantic_status)) {
      const cleanColor = sanitizeCssColor(v);
      if (cleanColor) statusEntries.push([`--brand-status-${sanitizeCssSlug(k)}`, cleanColor]);
    }
    if (statusEntries.length > 0) {
      emitGroupHeader("Semantic Status Tokens");
      for (const [prop, val] of statusEntries) emit(prop, val);
    }
  }

  return `/* Markedown Brand Design Tokens — ${safeName} (${safeId}) */\n:root {\n${lines.join("\n")}\n}\n`;
}

// --------------------------------------------------------------------------- Offline DESIGN.md Compiler

function mdEscCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  return String(v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim() || "—";
}

function yamlStr(v: string | null | undefined): string {
  return JSON.stringify(v ?? "");
}

function computeLiveReadinessLocal(brand: MasterBrand) {
  return computeSixPillarReadiness({
    ...brand,
    onboarding: { ...brand.onboarding, completeness: null },
  });
}

/**
 * Deterministically generates a clean, structured `DESIGN.md` specification directly from `MasterBrand`
 * so Brand Bundle Export works reliably even when the Python Agentic Engine (`:8000`) is offline.
 */
export function compileOfflineDesignMd(brand: MasterBrand): string {
  const id = brand.identity;
  const vis = brand.visuals;
  const ob = brand.onboarding;
  const lp = brand.learned_preferences;
  const cs = vis.color_system ?? null;
  const sp = vis.spatial_and_surface ?? null;
  const gr = vis.grammar ?? null;
  const sm = vis.sonic_motion ?? null;
  const readiness = computeLiveReadinessLocal(brand);

  const out: string[] = [];

  // YAML frontmatter
  out.push("---");
  out.push('schema: "design.md/v1"');
  out.push('compiler: "markedown-platform-offline"');
  out.push(`brand_id: ${yamlStr(brand.brand_id)}`);
  out.push(`name: ${yamlStr(id.name)}`);
  out.push(`schema_version: ${yamlStr(brand.meta?.schema_version ?? "markedown.brand/v1.0")}`);
  out.push(`brand_version: ${yamlStr(brand.meta?.brand_version ?? `v${ob.rule_set_version}`)}`);
  out.push(`rule_set_version: ${ob.rule_set_version}`);
  out.push(`readiness_score: ${readiness.overall_score}`);
  out.push(`updated_at: ${yamlStr(brand.updated_at)}`);
  if (brand.source_url) out.push(`source_url: ${yamlStr(brand.source_url)}`);
  out.push("---");
  out.push("");

  // Title
  out.push(`# DESIGN.md — ${id.name}`);
  if (id.tagline) {
    out.push("");
    out.push(`> ${id.tagline}`);
  }
  out.push("");

  // Section 1: Identity & Positioning
  out.push("## 1. Brand Identity & Positioning");
  out.push("");
  if (id.mission) out.push(`- **Mission:** ${id.mission}`);
  if (ob.vision) out.push(`- **Vision:** ${ob.vision}`);
  if (ob.summary) out.push(`- **Summary:** ${ob.summary}`);
  if (id.target_audience) out.push(`- **Target Audience (ICP):** ${id.target_audience}`);
  if (ob.sector?.sector) {
    out.push(`- **Sector:** ${ob.sector.sector} (${ob.sector.category} · ${Math.round(ob.sector.confidence * 100)}% confidence)`);
  }
  if (id.company_profile) {
    const cp = id.company_profile;
    const heritage = [
      cp.legal_name,
      cp.founded_year ? `Founded ${cp.founded_year}` : null,
      cp.headquarters,
      cp.employee_band,
    ]
      .filter(Boolean)
      .join(" · ");
    if (heritage) out.push(`- **Company Heritage:** ${heritage}`);
    if (cp.certifications?.length) {
      out.push(`- **Certifications:** ${cp.certifications.join(", ")}`);
    }
    if (cp.brand_values?.length) {
      out.push(`- **Core Values:** ${cp.brand_values.join(", ")}`);
    }
  }
  if (!id.mission && !ob.vision && !ob.summary && !id.target_audience) {
    out.push("- Core brand positioning details are not yet populated.");
  }

  if (id.personas && id.personas.length > 0) {
    out.push("");
    out.push("### Buyer Personas");
    out.push("");
    for (const p of id.personas) {
      out.push(`- **${p.role_title}** (${p.company_profile || "Target Organization"})`);
      if (p.pain_points?.length) out.push(`  - *Pain points:* ${p.pain_points.slice(0, 3).join("; ")}`);
      if (p.evaluation_metrics?.length) out.push(`  - *Evaluation metrics:* ${p.evaluation_metrics.slice(0, 3).join("; ")}`);
    }
  }

  if (id.messaging_pillars && id.messaging_pillars.length > 0) {
    out.push("");
    out.push("### Messaging Pillars");
    out.push("");
    for (const pillar of id.messaging_pillars) {
      const metric = pillar.example_metric ? ` (${pillar.example_metric})` : "";
      out.push(`- **${pillar.title}${metric}:** ${pillar.value_claim}`);
      if (pillar.proof_points?.length) {
        out.push(`  - *Proof:* ${pillar.proof_points.slice(0, 3).join(" · ")}`);
      }
    }
  }

  if (id.competitor_positioning && id.competitor_positioning.length > 0) {
    out.push("");
    out.push("### Competitive Positioning");
    out.push("");
    for (const comp of id.competitor_positioning) {
      out.push(`- **vs. ${comp.competitor_or_status_quo}** (${comp.comparison_dimension}): ${comp.our_advantage}`);
      if (comp.avoid_visual_cues?.length) {
        out.push(`  - *Avoid visual cues:* ${comp.avoid_visual_cues.join(", ")}`);
      }
    }
  }

  // Section 2: Voice & Guardrails
  out.push("");
  out.push("## 2. Voice, Tone & Copy Guardrails");
  out.push("");
  if (id.tone_of_voice.length > 0) {
    out.push(`- **Tone of Voice:** ${id.tone_of_voice.join(", ")}`);
  }
  if (id.keywords.length > 0) {
    out.push(`- **Domain Keywords:** ${id.keywords.join(", ")}`);
  }
  if (id.voice_profile) {
    const vp = id.voice_profile;
    out.push(
      `- **Voice Calibration (1–5):** Formality ${vp.formality}/5 · Technicality ${vp.technicality}/5 · Boldness ${vp.boldness}/5 · Warmth ${vp.warmth}/5`,
    );
    if (vp.preferred_vocabulary?.length) {
      out.push(`- **Preferred Vocabulary:** ${vp.preferred_vocabulary.join(", ")}`);
    }
    if (vp.banned_phrases?.length) {
      out.push(`- **Banned Phrases:** ${vp.banned_phrases.join(", ")}`);
    }
    if (vp.grammar_and_mechanics?.length) {
      out.push("");
      out.push("### Grammar & Mechanics");
      out.push("");
      for (const rule of vp.grammar_and_mechanics) {
        out.push(`- ${rule}`);
      }
    }
    if (vp.sample_rewrites?.length) {
      out.push("");
      out.push("### On-Brand vs. Off-Brand Rewrites");
      out.push("");
      for (const ex of vp.sample_rewrites) {
        out.push(`- **${ex.context}**`);
        out.push(`  - *Off-brand:* ${ex.off_brand}`);
        out.push(`  - *On-brand:* ${ex.on_brand}`);
        if (ex.rationale) out.push(`  - *Rationale:* ${ex.rationale}`);
      }
    }
  }
  if (id.locale_profile) {
    const loc = id.locale_profile;
    out.push("");
    out.push("### Regional & Locale Standards");
    out.push("");
    out.push(
      `- **Locale:** \`${loc.locale_code}\` (${loc.region_archetype}) · **Layout:** ${loc.document_layout_standard} · **Units:** ${loc.measurement_system} · **Currency:** ${loc.currency_symbol}`,
    );
    if (loc.salutation_register || loc.persuasion_style) {
      out.push(`- **Register & Style:** ${[loc.salutation_register, loc.persuasion_style].filter(Boolean).join(" · ")}`);
    }
    if (loc.cultural_dont_phrases?.length) {
      out.push(`- **Cultural Don'ts:** ${loc.cultural_dont_phrases.join("; ")}`);
    }
  }
  if (id.tone_of_voice.length === 0 && id.keywords.length === 0 && !id.voice_profile) {
    out.push("- Voice and vocabulary rules have not been configured yet.");
  }

  // Section 3: Color System & Accessibility
  out.push("");
  out.push("## 3. Color System & Accessibility");
  out.push("");
  out.push("### Core Semantic Roles");
  out.push("");
  out.push("| Role | Hex | Palette Name |");
  out.push("| :--- | :--- | :--- |");
  for (const role of COLOR_ROLES) {
    const hex = vis.colors[role];
    const matchName =
      hex &&
      (cs?.swatches?.find((s) => s.hex?.toLowerCase() === hex.toLowerCase())?.name ??
        ob.palette.find((p) => p.value?.toLowerCase() === hex.toLowerCase())?.name);
    out.push(`| \`${role}\` | \`${hex ?? "—"}\` | ${mdEscCell(matchName ?? (hex ? "Custom" : "Not set"))} |`);
  }

  if (cs?.swatches && cs.swatches.length > 0) {
    out.push("");
    out.push("### Extended Color Swatches (Digital & Print Specs)");
    out.push("");
    out.push("| Swatch | Token | Hex | OKLCH | CMYK | Pantone / RAL | Target Ratio |");
    out.push("| :--- | :--- | :--- | :--- | :--- | :--- | :--- |");
    for (const sw of cs.swatches) {
      const printRef = [sw.pantone, sw.ral].filter(Boolean).join(" / ") || "—";
      out.push(
        `| ${mdEscCell(sw.name)} | \`${mdEscCell(sw.token_path)}\` | \`${mdEscCell(sw.hex)}\` | ${mdEscCell(sw.oklch)} | ${mdEscCell(sw.cmyk)} | ${mdEscCell(printRef)} | ${mdEscCell(sw.usage_ratio_target)} |`,
      );
    }
  } else if (ob.palette.length > 0) {
    out.push("");
    out.push("### Declared Palette");
    out.push("");
    out.push("| Name | Token | Hex | Status |");
    out.push("| :--- | :--- | :--- | :--- |");
    for (const p of ob.palette) {
      out.push(`| ${mdEscCell(p.name)} | \`${mdEscCell(p.token)}\` | \`${mdEscCell(p.value)}\` | ${mdEscCell(p.status)} |`);
    }
  }

  if (cs?.approved_pairings && cs.approved_pairings.length > 0) {
    out.push("");
    out.push("### Approved WCAG Contrast Pairings");
    out.push("");
    out.push("| Pair | Foreground | Background | Ratio | Rating | Approved Usage |");
    out.push("| :--- | :--- | :--- | :--- | :--- | :--- |");
    for (const pair of cs.approved_pairings) {
      out.push(
        `| ${mdEscCell(pair.pair_name)} | \`${mdEscCell(pair.foreground_hex)}\` | \`${mdEscCell(pair.background_hex)}\` | ${pair.contrast_ratio.toFixed(2)}:1 | **${mdEscCell(pair.wcag_rating)}** | ${mdEscCell(pair.approved_usage)} |`,
      );
    }
  } else if (isHex(vis.colors.text_primary) && isHex(vis.colors.background)) {
    const ratio = contrast(vis.colors.text_primary, vis.colors.background);
    const rating = ratio >= 7 ? "AAA" : ratio >= 4.5 ? "AA" : ratio >= 3 ? "AA-Large" : "FAIL";
    out.push("");
    out.push(
      `- **Primary Text / Background Contrast:** \`${vis.colors.text_primary}\` on \`${vis.colors.background}\` = **${ratio.toFixed(2)}:1 (${rating})**`,
    );
  }

  if (cs?.color_rationing_rules && cs.color_rationing_rules.length > 0) {
    out.push("");
    out.push("### Color Rationing Rules");
    out.push("");
    for (const rule of cs.color_rationing_rules) {
      out.push(`- ${rule}`);
    }
  }

  // Section 4: Typography & Spatial Grammar
  out.push("");
  out.push("## 4. Typography & Spatial Grammar");
  out.push("");
  const typo = vis.typography;
  out.push(`- **Heading Font:** ${typo.heading_font ?? "Not specified"}${typo.font_stacks?.heading?.fallback_stack ? ` (\`${typo.font_stacks.heading.fallback_stack}\`)` : ""}`);
  out.push(`- **Body Font:** ${typo.body_font ?? "Not specified"}${typo.font_stacks?.body?.fallback_stack ? ` (\`${typo.font_stacks.body.fallback_stack}\`)` : ""}`);
  if (typo.editorial_font) {
    out.push(`- **Editorial Font:** ${typo.editorial_font}`);
  }
  out.push(`- **Monospace Font:** ${typo.mono_font ?? "Not specified"}${typo.font_stacks?.mono?.fallback_stack ? ` (\`${typo.font_stacks.mono.fallback_stack}\`)` : ""}`);

  if (typo.scale && Object.keys(typo.scale).length > 0) {
    const scaleSummary = Object.entries(typo.scale)
      .map(([k, v]) => `\`${k}: ${v}\``)
      .join(" · ");
    out.push(`- **Core Type Scale:** ${scaleSummary}`);
  }

  if (typo.type_styles && Object.keys(typo.type_styles).length > 0) {
    out.push("");
    out.push("### Type Styles");
    out.push("");
    out.push("| Role | Family | Size | Weight | Line Height | Usage |");
    out.push("| :--- | :--- | :--- | :--- | :--- | :--- |");
    for (const [role, spec] of Object.entries(typo.type_styles)) {
      out.push(
        `| \`${mdEscCell(role)}\` | ${mdEscCell(spec.font_family)} | \`${mdEscCell(spec.font_size)}\` | ${mdEscCell(spec.font_weight ?? 400)} | ${mdEscCell(spec.line_height ?? 1.4)} | ${mdEscCell(spec.usage)} |`,
      );
    }
  } else if (ob.type_scale.length > 0) {
    out.push("");
    out.push("### Declared Type Scale");
    out.push("");
    out.push("| Role | Font | Weight | Size | Line Height |");
    out.push("| :--- | :--- | :--- | :--- | :--- |");
    for (const row of ob.type_scale) {
      out.push(`| ${mdEscCell(row.role)} | ${mdEscCell(row.font)} | ${row.weight} | \`${mdEscCell(row.size)}\` | \`${mdEscCell(row.line_height)}\` |`);
    }
  }

  if (typo.typographic_rules?.length) {
    out.push("");
    out.push("### Typographic Rules");
    out.push("");
    for (const r of typo.typographic_rules) out.push(`- ${r}`);
  }

  out.push("");
  out.push("### Spatial, Surface & Layout Preferences");
  out.push("");
  out.push(
    `- **Style Archetype:** ${vis.layout_preferences.style_archetype ?? "Not set"} · **Density:** ${vis.layout_preferences.density ?? "Not set"} · **Corner Radius:** ${vis.layout_preferences.border_radius ?? "Not set"}`,
  );
  if (sp) {
    if (sp.base_unit_px) out.push(`- **Base Spatial Unit:** ${sp.base_unit_px}px`);
    if (sp.spacing_scale && Object.keys(sp.spacing_scale).length > 0) {
      out.push(
        `- **Spacing Scale:** ${Object.entries(sp.spacing_scale)
          .map(([k, v]) => `\`${k}=${v}\``)
          .join(", ")}`,
      );
    }
    if (sp.radii && Object.keys(sp.radii).length > 0) {
      out.push(
        `- **Surface Radii:** ${Object.entries(sp.radii)
          .map(([k, v]) => `\`${k}=${v}\``)
          .join(", ")}`,
      );
    }
    if (sp.omitted_styles && sp.omitted_styles.length > 0) {
      out.push("- **Explicitly Omitted Visual Styles:**");
      for (const item of sp.omitted_styles) {
        out.push(`  - *${item.style}:* ${item.reason}`);
      }
    }
  }
  if (gr?.photography) {
    const ph = gr.photography;
    const summary = [ph.lighting_style, ph.color_temperature, ph.subject_framing].filter(Boolean).join(" · ");
    if (summary) out.push(`- **Photography Grammar:** ${summary}`);
    if (ph.dont_subjects?.length) out.push(`- **Forbidden Photography Subjects:** ${ph.dont_subjects.join(", ")}`);
  }
  if (sm?.motion?.easing_curve_css || sm?.motion?.banned_motion_tropes?.length) {
    if (sm.motion.easing_curve_css) out.push(`- **Motion Easing:** \`${sm.motion.easing_curve_css}\``);
    if (sm.motion.banned_motion_tropes?.length) {
      out.push(`- **Banned Motion Tropes:** ${sm.motion.banned_motion_tropes.join(", ")}`);
    }
  }

  // Section 5: Scoped Brand Rules & Negative Constraints
  out.push("");
  out.push("## 5. Scoped Brand Rules & Negative Constraints");
  out.push("");

  const ruleScopes: Array<[string, string[]]> = [
    ["Presentation & Slides Rules", lp.presentation_rules ?? []],
    ["Visual & Image AI Rules", lp.visual_edit_rules ?? []],
    ["Documents & Print Rules", lp.document_rules ?? []],
    ["Copywriting & Voice Rules", lp.copywriting_rules ?? []],
  ];

  for (const [heading, rules] of ruleScopes) {
    out.push(`### ${heading}`);
    out.push("");
    if (rules.length > 0) {
      for (const r of rules) out.push(`- ${r}`);
    } else {
      out.push(`- No ${heading.toLowerCase()} defined yet.`);
    }
    out.push("");
  }

  out.push("### Negative Constraints (Strictly Avoid)");
  out.push("");
  out.push(`- **Avoid Colors:** ${ob.avoid.colors.length > 0 ? ob.avoid.colors.map((hex) => `\`${hex}\``).join(", ") : "None listed"}`);
  out.push(`- **Avoid Fonts:** ${ob.avoid.fonts.length > 0 ? ob.avoid.fonts.join(", ") : "None listed"}`);

  if (id.legal && (id.legal.commercial_register || id.legal.vat_id || id.legal.street_address || id.legal.copyright_template)) {
    out.push("");
    out.push("## 6. Legal Imprint");
    out.push("");
    const addr = [id.legal.street_address, [id.legal.postal_code, id.legal.city].filter(Boolean).join(" "), id.legal.country]
      .filter(Boolean)
      .join(", ");
    if (addr) out.push(`- **Registered Address:** ${addr}`);
    if (id.legal.commercial_register) out.push(`- **Commercial Register:** ${id.legal.commercial_register}`);
    if (id.legal.vat_id) out.push(`- **VAT ID:** ${id.legal.vat_id}`);
    if (id.legal.copyright_template) out.push(`- **Copyright Template:** ${id.legal.copyright_template}`);
  }

  out.push("");
  return out.join("\n");
}

// --------------------------------------------------------------------------- Client-Safe normalizeBrand & Validated JSON Import

export type RawMasterBrandInput = Partial<Omit<MasterBrand, "onboarding" | "learned_preferences" | "identity" | "visuals">> & {
  identity?: Partial<MasterBrand["identity"]>;
  visuals?: Partial<MasterBrand["visuals"]>;
  learned_preferences?: Partial<MasterBrand["learned_preferences"]>;
  onboarding?: Partial<OnboardingExtension>;
  // Optional shorthand keys tolerated in external v2 exports
  company_profile?: CompanyProfile | null;
  legal?: LegalImprint | null;
  locale_profile?: LocaleProfile;
  locale_and_standards?: LocaleProfile;
  assets?: Partial<MasterBrand["visuals"]["assets"]>;
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function coerceFieldStatus(status: unknown, fallback: FieldStatus = "declared"): FieldStatus {
  if (typeof status === "string") {
    if (KNOWN_FIELD_STATUSES.has(status)) return status as FieldStatus;
    if (status === "question") return "open_question";
    if (status === "oklch_derived") return "derived";
  }
  return fallback;
}

function normalizeHexOrNull(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function isValidImportHex(raw: string): boolean {
  const trimmed = raw.trim();
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed);
}

function sanitizeParsedJson(value: unknown, stats: { stripped: number }, depth = 0): unknown {
  if (depth > 64) return null;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeParsedJson(item, stats, depth + 1));
  }
  if (isPlainObject(value)) {
    const clean: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (UNSAFE_OBJECT_KEYS.has(key)) {
        stats.stripped += 1;
        continue;
      }
      clean[key] = sanitizeParsedJson(value[key], stats, depth + 1);
    }
    return clean;
  }
  return value;
}

/**
 * Pure, browser- and Node-safe normalizer matching `seed.ts`'s `normalizeBrand` behavior
 * while also folding optional v2 top-level shorthand keys (`company_profile`, `legal`, `locale_and_standards`, `assets`).
 */
export function normalizeBrand(raw: RawMasterBrandInput, fallbackBrandId = "imported-brand"): MasterBrand {
  const ob = (raw.onboarding ?? {}) as Partial<OnboardingExtension> & Record<string, unknown>;
  const rawVisuals = (raw.visuals ?? {}) as Partial<MasterBrand["visuals"]>;
  const rawColors = (rawVisuals.colors ?? {}) as Partial<Record<ColorRole, string | null>>;
  const rawTypography = (rawVisuals.typography ?? {}) as Partial<MasterBrand["visuals"]["typography"]>;
  const rawAssets = {
    ...(raw.assets ?? {}),
    ...(rawVisuals.assets ?? {}),
  } as Partial<MasterBrand["visuals"]["assets"]>;
  const rawLayout = (rawVisuals.layout_preferences ?? {}) as Partial<MasterBrand["visuals"]["layout_preferences"]>;
  const rawIdentity = (raw.identity ?? {}) as Partial<MasterBrand["identity"]>;
  const rawLearned = raw.learned_preferences ?? {};

  const normalizedColors: Record<ColorRole, string | null> = {
    primary: normalizeHexOrNull(rawColors.primary),
    secondary: normalizeHexOrNull(rawColors.secondary),
    accent: normalizeHexOrNull(rawColors.accent),
    background: normalizeHexOrNull(rawColors.background),
    surface: normalizeHexOrNull(rawColors.surface),
    text_primary: normalizeHexOrNull(rawColors.text_primary),
    text_secondary: normalizeHexOrNull(rawColors.text_secondary),
  };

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
    palette = (Object.entries(normalizedColors) as [ColorRole, string | null][])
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
          labelled_as:
            typeof s.labelled_as === "string" && s.labelled_as
              ? s.labelled_as
              : inferredKind === "pdf"
                ? "document"
                : "other",
          sha256: typeof s.sha256 === "string" ? s.sha256 : "",
        };
      })
    : [];

  const localeProfile = rawIdentity.locale_profile ?? raw.locale_profile ?? raw.locale_and_standards;
  const companyProfile =
    rawIdentity.company_profile !== undefined ? rawIdentity.company_profile : raw.company_profile;
  const legal = rawIdentity.legal !== undefined ? rawIdentity.legal : raw.legal;

  const brandId =
    typeof raw.brand_id === "string" && raw.brand_id.trim() ? raw.brand_id.trim() : fallbackBrandId;

  return {
    brand_id: brandId,
    source_url: raw.source_url ?? null,
    updated_at: typeof raw.updated_at === "string" && raw.updated_at.trim() ? raw.updated_at : new Date().toISOString(),
    ...(raw.meta ? { meta: { ...raw.meta } } : {}),
    identity: {
      ...rawIdentity,
      name: (typeof rawIdentity.name === "string" && rawIdentity.name.trim()) || brandId,
      tagline: rawIdentity.tagline ?? null,
      mission: rawIdentity.mission ?? null,
      target_audience: rawIdentity.target_audience ?? null,
      tone_of_voice: Array.isArray(rawIdentity.tone_of_voice) ? rawIdentity.tone_of_voice.filter((x): x is string => typeof x === "string") : [],
      keywords: Array.isArray(rawIdentity.keywords) ? rawIdentity.keywords.filter((x): x is string => typeof x === "string") : [],
      ...(localeProfile !== undefined ? { locale_profile: localeProfile } : {}),
      ...(companyProfile !== undefined ? { company_profile: companyProfile } : {}),
      ...(legal !== undefined ? { legal } : {}),
    },
    visuals: {
      ...rawVisuals,
      colors: normalizedColors,
      typography: {
        ...rawTypography,
        heading_font: rawTypography.heading_font ?? null,
        body_font: rawTypography.body_font ?? null,
        mono_font: rawTypography.mono_font ?? null,
        scale: isPlainObject(rawTypography.scale) ? (rawTypography.scale as Record<string, string>) : {},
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
      presentation_rules: Array.isArray(rawLearned.presentation_rules) ? rawLearned.presentation_rules.filter((x): x is string => typeof x === "string") : [],
      visual_edit_rules: Array.isArray(rawLearned.visual_edit_rules) ? rawLearned.visual_edit_rules.filter((x): x is string => typeof x === "string") : [],
      document_rules: Array.isArray(rawLearned.document_rules) ? rawLearned.document_rules.filter((x): x is string => typeof x === "string") : [],
      copywriting_rules: Array.isArray(rawLearned.copywriting_rules) ? rawLearned.copywriting_rules.filter((x): x is string => typeof x === "string") : [],
    },
    onboarding: {
      ...ob,
      summary: ob.summary ?? null,
      vision: ob.vision ?? null,
      sector: ob.sector ?? null,
      palette,
      type_scale: typeScale,
      document_plan: Array.isArray(ob.document_plan) ? ob.document_plan : [],
      field_status: isPlainObject(ob.field_status) ? (ob.field_status as Record<string, FieldStatus>) : {},
      avoid: {
        colors: [...new Set(Array.isArray(ob.avoid?.colors) ? ob.avoid.colors.filter((x): x is string => typeof x === "string") : [])],
        fonts: [...new Set(Array.isArray(ob.avoid?.fonts) ? ob.avoid.fonts.filter((x): x is string => typeof x === "string") : [])],
      },
      sources,
      rule_set_version: typeof ob.rule_set_version === "number" && Number.isFinite(ob.rule_set_version) ? ob.rule_set_version : 1,
    },
  };
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

function collectAllRules(lp: MasterBrand["learned_preferences"]): string[] {
  return [
    ...(lp.presentation_rules ?? []),
    ...(lp.visual_edit_rules ?? []),
    ...(lp.document_rules ?? []),
    ...(lp.copywriting_rules ?? []),
  ]
    .map((r) => r.trim())
    .filter(Boolean);
}

export interface BrandImportDiffSummary {
  changedFields: string[];
  addedPillars: number;
  addedPersonas: number;
  addedRules: number;
  newReadinessScore: number;
  previousReadinessScore: number;
  totalPillars: number;
  totalPersonas: number;
  totalRules: number;
  sourceSchemaVersion: string;
}

export type BrandImportResult =
  | {
      ok: true;
      brand: MasterBrand;
      diff: BrandImportDiffSummary;
      v2Patch: BrandV2Patch;
      warnings: string[];
      strippedUnsafeKeys: number;
    }
  | {
      ok: false;
      error: string;
      errors: string[];
    };

/**
 * Safely parses, sanitizes (stripping `__proto__`, `constructor`, `prototype`), validates,
 * normalizes, diffs, and builds an atomic `BrandV2Patch` from raw `master_brand.json` text.
 */
export function parseAndValidateBrandImport(rawJson: string, currentBrand: MasterBrand): BrandImportResult {
  if (typeof rawJson !== "string" || !rawJson.trim()) {
    const msg = "Paste or upload a master_brand.json payload to import.";
    return { ok: false, error: msg, errors: [msg] };
  }

  const byteLength = new TextEncoder().encode(rawJson).byteLength;
  if (byteLength > MAX_BRAND_IMPORT_BYTES) {
    const mb = (byteLength / (1024 * 1024)).toFixed(2);
    const msg = `Import payload exceeds the 2 MB size limit (received ${mb} MB).`;
    return { ok: false, error: msg, errors: [msg] };
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawJson);
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Unexpected token";
    const msg = `Invalid JSON syntax: ${detail}`;
    return { ok: false, error: msg, errors: [msg] };
  }

  if (!isPlainObject(parsedRaw)) {
    const msg = "Root JSON value must be a brand object (not an array or primitive).";
    return { ok: false, error: msg, errors: [msg] };
  }

  const stripStats = { stripped: 0 };
  const sanitized = sanitizeParsedJson(parsedRaw, stripStats) as Record<string, unknown>;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (stripStats.stripped > 0) {
    warnings.push(
      `Stripped ${stripStats.stripped} unsafe prototype key${stripStats.stripped === 1 ? "" : "s"} (__proto__/constructor/prototype) during import.`,
    );
  }

  // Validate required identity.name
  const rawIdentity = sanitized.identity;
  if (!isPlainObject(rawIdentity)) {
    errors.push("Missing required object: identity (must include identity.name).");
  } else {
    if (typeof rawIdentity.name !== "string" || !rawIdentity.name.trim()) {
      errors.push("Missing required field: identity.name must be a non-empty string.");
    }
    if (rawIdentity.tone_of_voice !== undefined && rawIdentity.tone_of_voice !== null && !Array.isArray(rawIdentity.tone_of_voice)) {
      errors.push("Invalid field: identity.tone_of_voice must be an array of strings.");
    }
    if (rawIdentity.keywords !== undefined && rawIdentity.keywords !== null && !Array.isArray(rawIdentity.keywords)) {
      errors.push("Invalid field: identity.keywords must be an array of strings.");
    }
  }

  // Validate optional visuals & visuals.colors.* hex format
  const rawVisuals = sanitized.visuals;
  if (rawVisuals !== undefined && rawVisuals !== null) {
    if (!isPlainObject(rawVisuals)) {
      errors.push("Invalid field: visuals must be an object.");
    } else {
      const rawColors = rawVisuals.colors;
      if (rawColors !== undefined && rawColors !== null) {
        if (!isPlainObject(rawColors)) {
          errors.push("Invalid field: visuals.colors must be an object.");
        } else {
          for (const [role, val] of Object.entries(rawColors)) {
            if (val === null || val === undefined || val === "") continue;
            if (typeof val !== "string" || !isValidImportHex(val)) {
              errors.push(
                `Invalid hex color at visuals.colors.${role}: ${JSON.stringify(val)} (expected #RRGGBB).`,
              );
            }
          }
        }
      }

      const rawColorSystem = rawVisuals.color_system;
      if (isPlainObject(rawColorSystem) && Array.isArray(rawColorSystem.swatches)) {
        rawColorSystem.swatches.forEach((sw, idx) => {
          if (isPlainObject(sw) && typeof sw.hex === "string" && sw.hex.trim() && !isValidImportHex(sw.hex)) {
            errors.push(
              `Invalid hex color at visuals.color_system.swatches[${idx}].hex: ${JSON.stringify(sw.hex)} (expected #RRGGBB).`,
            );
          }
        });
      }
    }
  }

  if (sanitized.learned_preferences !== undefined && sanitized.learned_preferences !== null && !isPlainObject(sanitized.learned_preferences)) {
    errors.push("Invalid field: learned_preferences must be an object.");
  }
  if (sanitized.onboarding !== undefined && sanitized.onboarding !== null && !isPlainObject(sanitized.onboarding)) {
    errors.push("Invalid field: onboarding must be an object.");
  }

  if (errors.length > 0) {
    return { ok: false, error: errors[0], errors };
  }

  const normalized = normalizeBrand(sanitized as RawMasterBrandInput, currentBrand.brand_id);
  const nextReadiness = computeLiveReadinessLocal(normalized);
  const prevReadiness = computeLiveReadinessLocal(currentBrand);

  // Itemized diff comparison across core + v2 sections
  const changedFields: string[] = [];
  const checkDiff = (pathLabel: string, before: unknown, after: unknown) => {
    if (stableStringify(before) !== stableStringify(after)) {
      changedFields.push(pathLabel);
    }
  };

  checkDiff("source_url", currentBrand.source_url, normalized.source_url);
  checkDiff("meta", currentBrand.meta ?? null, normalized.meta ?? null);

  // Identity core & v2 fields
  checkDiff("identity.name", currentBrand.identity.name, normalized.identity.name);
  checkDiff("identity.tagline", currentBrand.identity.tagline, normalized.identity.tagline);
  checkDiff("identity.mission", currentBrand.identity.mission, normalized.identity.mission);
  checkDiff("identity.target_audience", currentBrand.identity.target_audience, normalized.identity.target_audience);
  checkDiff("identity.tone_of_voice", currentBrand.identity.tone_of_voice, normalized.identity.tone_of_voice);
  checkDiff("identity.keywords", currentBrand.identity.keywords, normalized.identity.keywords);
  checkDiff("identity.personas", currentBrand.identity.personas ?? [], normalized.identity.personas ?? []);
  checkDiff("identity.messaging_pillars", currentBrand.identity.messaging_pillars ?? [], normalized.identity.messaging_pillars ?? []);
  checkDiff(
    "identity.competitor_positioning",
    currentBrand.identity.competitor_positioning ?? [],
    normalized.identity.competitor_positioning ?? [],
  );
  checkDiff("identity.voice_profile", currentBrand.identity.voice_profile ?? null, normalized.identity.voice_profile ?? null);
  checkDiff("identity.locale_profile", currentBrand.identity.locale_profile ?? null, normalized.identity.locale_profile ?? null);
  checkDiff("identity.company_profile", currentBrand.identity.company_profile ?? null, normalized.identity.company_profile ?? null);
  checkDiff("identity.legal", currentBrand.identity.legal ?? null, normalized.identity.legal ?? null);

  // Visuals
  for (const role of COLOR_ROLES) {
    checkDiff(`visuals.colors.${role}`, currentBrand.visuals.colors[role], normalized.visuals.colors[role]);
  }
  checkDiff("visuals.color_system", currentBrand.visuals.color_system ?? null, normalized.visuals.color_system ?? null);
  checkDiff("visuals.typography.heading_font", currentBrand.visuals.typography.heading_font, normalized.visuals.typography.heading_font);
  checkDiff("visuals.typography.body_font", currentBrand.visuals.typography.body_font, normalized.visuals.typography.body_font);
  checkDiff("visuals.typography.editorial_font", currentBrand.visuals.typography.editorial_font ?? null, normalized.visuals.typography.editorial_font ?? null);
  checkDiff("visuals.typography.mono_font", currentBrand.visuals.typography.mono_font, normalized.visuals.typography.mono_font);
  checkDiff("visuals.typography.scale", currentBrand.visuals.typography.scale, normalized.visuals.typography.scale);
  checkDiff("visuals.typography.type_styles", currentBrand.visuals.typography.type_styles ?? null, normalized.visuals.typography.type_styles ?? null);
  checkDiff("visuals.assets", currentBrand.visuals.assets, normalized.visuals.assets);
  checkDiff("visuals.layout_preferences", currentBrand.visuals.layout_preferences, normalized.visuals.layout_preferences);
  checkDiff("visuals.spatial_and_surface", currentBrand.visuals.spatial_and_surface ?? null, normalized.visuals.spatial_and_surface ?? null);
  checkDiff("visuals.grammar", currentBrand.visuals.grammar ?? null, normalized.visuals.grammar ?? null);
  checkDiff("visuals.sonic_motion", currentBrand.visuals.sonic_motion ?? null, normalized.visuals.sonic_motion ?? null);
  checkDiff("visuals.component_tokens", currentBrand.visuals.component_tokens ?? null, normalized.visuals.component_tokens ?? null);
  checkDiff("visuals.channel_guidelines", currentBrand.visuals.channel_guidelines ?? null, normalized.visuals.channel_guidelines ?? null);

  // Learned preferences (4 scopes)
  checkDiff("learned_preferences.presentation_rules", currentBrand.learned_preferences.presentation_rules, normalized.learned_preferences.presentation_rules);
  checkDiff("learned_preferences.visual_edit_rules", currentBrand.learned_preferences.visual_edit_rules, normalized.learned_preferences.visual_edit_rules);
  checkDiff("learned_preferences.document_rules", currentBrand.learned_preferences.document_rules ?? [], normalized.learned_preferences.document_rules ?? []);
  checkDiff("learned_preferences.copywriting_rules", currentBrand.learned_preferences.copywriting_rules ?? [], normalized.learned_preferences.copywriting_rules ?? []);

  // Onboarding
  checkDiff("onboarding.summary", currentBrand.onboarding.summary, normalized.onboarding.summary);
  checkDiff("onboarding.vision", currentBrand.onboarding.vision, normalized.onboarding.vision);
  checkDiff("onboarding.sector", currentBrand.onboarding.sector, normalized.onboarding.sector);
  checkDiff("onboarding.palette", currentBrand.onboarding.palette, normalized.onboarding.palette);
  checkDiff("onboarding.type_scale", currentBrand.onboarding.type_scale, normalized.onboarding.type_scale);
  checkDiff("onboarding.avoid", currentBrand.onboarding.avoid, normalized.onboarding.avoid);
  checkDiff("onboarding.document_plan", currentBrand.onboarding.document_plan, normalized.onboarding.document_plan);
  checkDiff("onboarding.sources", currentBrand.onboarding.sources, normalized.onboarding.sources);

  // Count newly added pillars, personas, and rules relative to currentBrand
  const existingPillarKeys = new Set(
    (currentBrand.identity.messaging_pillars ?? []).map((p) => (p.pillar_id || p.title || "").trim().toLowerCase()),
  );
  const nextPillars = normalized.identity.messaging_pillars ?? [];
  const addedPillars = nextPillars.filter(
    (p) => !existingPillarKeys.has((p.pillar_id || p.title || "").trim().toLowerCase()),
  ).length;

  const existingPersonaKeys = new Set(
    (currentBrand.identity.personas ?? []).map((p) => (p.persona_id || p.role_title || "").trim().toLowerCase()),
  );
  const nextPersonas = normalized.identity.personas ?? [];
  const addedPersonas = nextPersonas.filter(
    (p) => !existingPersonaKeys.has((p.persona_id || p.role_title || "").trim().toLowerCase()),
  ).length;

  const existingRuleKeys = new Set(collectAllRules(currentBrand.learned_preferences).map((r) => r.toLowerCase()));
  const nextRules = collectAllRules(normalized.learned_preferences);
  const addedRules = nextRules.filter((r) => !existingRuleKeys.has(r.toLowerCase())).length;

  // Build atomic BrandV2Patch ready for PATCH /api/brand (onSaveV2Patch)
  const v2Patch: BrandV2Patch = {
    source_url: normalized.source_url,
    ...(normalized.meta ? { meta: normalized.meta } : {}),
    identity: {
      name: normalized.identity.name,
      tagline: normalized.identity.tagline,
      mission: normalized.identity.mission,
      target_audience: normalized.identity.target_audience,
      tone_of_voice: normalized.identity.tone_of_voice,
      keywords: normalized.identity.keywords,
      personas: normalized.identity.personas ?? [],
      messaging_pillars: normalized.identity.messaging_pillars ?? [],
      competitor_positioning: normalized.identity.competitor_positioning ?? [],
      ...(normalized.identity.voice_profile ? { voice_profile: normalized.identity.voice_profile } : {}),
      ...(normalized.identity.locale_profile ? { locale_profile: normalized.identity.locale_profile } : {}),
      company_profile: normalized.identity.company_profile ?? null,
      legal: normalized.identity.legal ?? null,
    },
    ...(normalized.identity.company_profile !== undefined ? { company_profile: normalized.identity.company_profile } : {}),
    ...(normalized.identity.legal !== undefined ? { legal: normalized.identity.legal } : {}),
    ...(normalized.identity.locale_profile !== undefined ? { locale_profile: normalized.identity.locale_profile } : {}),
    visuals: {
      colors: { ...normalized.visuals.colors },
      color_system: normalized.visuals.color_system ?? null,
      typography: { ...normalized.visuals.typography },
      assets: { ...normalized.visuals.assets },
      layout_preferences: { ...normalized.visuals.layout_preferences },
      spatial_and_surface: normalized.visuals.spatial_and_surface ?? null,
      grammar: normalized.visuals.grammar ?? null,
      sonic_motion: normalized.visuals.sonic_motion ?? null,
      ...(normalized.visuals.component_tokens ? { component_tokens: normalized.visuals.component_tokens } : {}),
      ...(normalized.visuals.channel_guidelines ? { channel_guidelines: normalized.visuals.channel_guidelines } : {}),
    },
    learned_preferences: {
      presentation_rules: normalized.learned_preferences.presentation_rules,
      visual_edit_rules: normalized.learned_preferences.visual_edit_rules,
      document_rules: normalized.learned_preferences.document_rules ?? [],
      copywriting_rules: normalized.learned_preferences.copywriting_rules ?? [],
    },
    onboarding: {
      summary: normalized.onboarding.summary,
      vision: normalized.onboarding.vision,
      ...(normalized.onboarding.values !== undefined ? { values: normalized.onboarding.values } : {}),
      ...(normalized.onboarding.purpose !== undefined ? { purpose: normalized.onboarding.purpose } : {}),
      sector: normalized.onboarding.sector,
      palette: normalized.onboarding.palette,
      type_scale: normalized.onboarding.type_scale,
      document_plan: normalized.onboarding.document_plan,
      field_status: normalized.onboarding.field_status,
      avoid: normalized.onboarding.avoid,
      sources: normalized.onboarding.sources,
      rule_set_version: Math.max(currentBrand.onboarding.rule_set_version, normalized.onboarding.rule_set_version),
      completeness: nextReadiness,
    },
  };

  return {
    ok: true,
    brand: normalized,
    diff: {
      changedFields,
      addedPillars,
      addedPersonas,
      addedRules,
      newReadinessScore: nextReadiness.overall_score,
      previousReadinessScore: prevReadiness.overall_score,
      totalPillars: nextPillars.length,
      totalPersonas: nextPersonas.length,
      totalRules: nextRules.length,
      sourceSchemaVersion: normalized.meta?.schema_version ?? "markedown.brand/v1.0",
    },
    v2Patch,
    warnings,
    strippedUnsafeKeys: stripStats.stripped,
  };
}
