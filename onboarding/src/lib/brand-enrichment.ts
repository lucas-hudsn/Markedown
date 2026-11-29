// Pure deterministic markedown.brand/v2.0 compiler & 6-pillar completeness scorer.
// Produces full v2 parity (meta, color_system, typography stacks/styles, spatial_and_surface,
// component_tokens, channel_guidelines, logo_guidelines, grammar, sonic_motion, completeness)
// compatible with presentation/src/models/brand.py (`BrandMaster.model_validate`).

import { contrast, hexToOklch } from "./color";
import { compileColorSystem, type ExtendedColorSystem } from "./color-system";
import {
  DESIGN_SECTORS,
  sectorDesignDefault,
  sectorDesignPattern,
  type Coverage,
  type DesignPattern,
} from "./sector-design";
import type {
  BrandCompanyProfile,
  BrandCompetitorPositioning,
  BrandCompletenessReport,
  BrandDensity,
  BrandEnrichment,
  BrandLegalMetadata,
  BrandLocaleProfile,
  BrandMessagingPillar,
  BrandPersona,
  BrandStyleArchetype,
  BrandVoiceProfile,
  Company,
  CompletenessPillar,
  Session,
} from "./types";

export type SectorDesignContext = {
  sector: string;
  family: string | null;
  scope: "family" | "sector";
  coverage: Coverage;
  is_strong_default: boolean;
  pattern: DesignPattern;
  top_hues: string[];
  top_fonts: string[];
  suggested_fonts: string[];
  examples: string[];
};

export type FontFamilyMeta = {
  name: string;
  fallback_stack: string;
  source: "system" | "google_fonts" | "self_hosted" | "commercial_license";
  weights_available: number[];
  license_note: string;
};

export type TypeStyleToken = {
  font_family: string;
  font_size: string;
  font_weight: number;
  line_height: number;
  letter_spacing: string;
  text_transform: string;
  font_variant_numeric: string;
  usage: string;
};

export type BrandMetaV2 = {
  schema_version: "markedown.brand/v2.0";
  brand_version: string;
  design_system_name: string;
  status: "draft" | "active" | "archived";
  maintainers: string[];
  accessibility_standard: string;
  source_authority: string;
};

export type LogoGuidelinesV2 = {
  mark_description: string;
  clearspace_rule: string;
  minimum_size_print_mm: { mark_only: number; full_lockup_width: number };
  minimum_size_digital_px: { mark_only: number; full_lockup_width: number };
  allowed_backgrounds_light_logo: string[];
  allowed_backgrounds_dark_logo: string[];
  misuse_rules: string[];
};

export type CompiledV2Enrichment = {
  meta: BrandMetaV2;
  identityV2: {
    personas: BrandPersona[];
    messaging_pillars: BrandMessagingPillar[];
    competitor_positioning: BrandCompetitorPositioning[];
    voice_profile: BrandVoiceProfile;
    locale_profile: BrandLocaleProfile;
    company_profile: BrandCompanyProfile | null;
    legal: BrandLegalMetadata | null;
  };
  color_system: ExtendedColorSystem;
  typographyV2: {
    editorial_font: string | null;
    font_stacks: Record<"heading" | "body" | "mono", FontFamilyMeta>;
    type_styles: Record<string, TypeStyleToken>;
    typographic_rules: string[];
  };
  logo_guidelines: LogoGuidelinesV2;
  spatial_and_surface: Record<string, unknown>;
  grammar: {
    photography: {
      lighting_style:
        | "high-key-clinical-daylight"
        | "dark-studio-rim-lit"
        | "industrial-shopfloor-natural"
        | "warm-editorial-directional"
        | "clean-architectural-diffused";
      color_temperature: "cool-6500k" | "neutral-5600k" | "warm-4800k";
      subject_framing:
        | "macro-precision-detail"
        | "isometric-product-cutout"
        | "contextual-workspace-hero"
        | "human-in-the-loop-operations";
      background_treatment:
        | "pure-paper-isolated"
        | "brand-primary-dark-stage"
        | "subtle-surface-gradient"
        | "shallow-dof-environment";
      surface_materials: string[];
      aspect_ratios: Record<string, string>;
      do_subjects: string[];
      dont_subjects: string[];
    };
    iconography: {
      stroke_weight_px: "1.25px" | "1.5px" | "1.75px" | "2.0px";
      corner_join: "miter" | "round" | "bevel";
      line_cap: "square" | "butt" | "round";
      fill_mode: "monoline-stroke" | "duotone-accent-fill" | "solid-geometric";
      grid_size_px: 16 | 20 | 24;
    };
    diagram: {
      archetype:
        | "orthographic-cad-dimensioned"
        | "isometric-30deg-exploded"
        | "system-architecture-block"
        | "process-pipeline-chevron"
        | "minimal-kpi-sparkline";
      connector_style: "orthogonal-90deg" | "straight-vector" | "curved-bezier";
      annotation_format: "monospace-callout-with-leader-line" | "inline-pill-badge" | "numbered-legend-index";
      show_grid_backdrop: boolean;
    };
  };
  sonic_motion: {
    sonic: {
      voice_persona: string;
      speaking_wpm: number;
      clause_pause_ms: number;
      metric_callout_pause_ms: number;
      acoustic_environment: string;
      sonic_chime_frequencies_hz: number[];
      prosody_directive: string;
    };
    motion: {
      easing_curve_css: string;
      easing_curve_dtcg: number[];
      micro_transition_ms: number;
      slide_reveal_ms: number;
      camera_movement_archetype: string;
      genie_world_preset: string;
      allow_overshoot_spring: boolean;
      banned_motion_tropes: string[];
    };
  };
  component_tokens: Record<string, Record<string, unknown>>;
  channel_guidelines: Record<string, Record<string, unknown>>;
  completeness: BrandCompletenessReport;
};

export type CompileV2Input = {
  session: Session;
  identity: {
    name: string | null;
    tagline: string | null;
    mission: string | null;
    target_audience: string | null;
    tone_of_voice: string[];
    keywords: string[];
  };
  colors: {
    primary: string | null;
    secondary: string | null;
    accent: string | null;
    background: string | null;
    surface: string | null;
    text_primary: string | null;
    text_secondary: string | null;
  };
  typography: {
    heading_font: string | null;
    body_font: string | null;
    mono_font: string | null;
    scale: { h1: string | null; h2: string | null; body: string | null };
  };
  assets: {
    logo_light: string | null;
    logo_dark: string | null;
    favicon: string | null;
    hero_images: string[];
    generated_assets: string[];
  };
  layout_preferences: {
    border_radius: string | null;
    style_archetype: string | null;
    density: string | null;
  };
  learned_preferences: {
    presentation_rules: string[];
    visual_edit_rules: string[];
    document_rules: string[];
    copywriting_rules: string[];
  };
  avoid: { colors: string[]; fonts: string[] };
  derived: Record<string, string>;
  field_status: Record<string, string>;
  shape: {
    box_radius: string | null;
    box_radii: Array<{ radius: string; boxes: number }>;
    button_radius: string | null;
    main_button: { fill: string | null; text: string | null; border: string | null; seen: number } | null;
  } | null;
  border?: { value: string; status: string } | null;
  palette?: Array<{ token: string; name: string | null; value: string; status?: string; print?: Record<string, string> }>;
  typeScale?: Array<{ role: string; font: string; weight: number; size: string; line_height: string }> | null;
  webFonts?: Array<{ family: string; weights: string[] }> | null;
  spacingHints?: Array<{ source: string; base_unit: string }>;
  darkSet?: Record<string, string>;
  printMap?: Record<string, Record<string, string>>;
};

const SERIF_HINTS = /(serif|tiempos|georgia|garamond|times|palatino|baskerville|newsreader|playfair|merriweather|lora|caslon|iowan)/i;
const GOOGLE_FONTS = new Set([
  "inter",
  "plus jakarta sans",
  "jetbrains mono",
  "dm sans",
  "roboto",
  "open sans",
  "source sans 3",
  "source serif 4",
  "ibm plex sans",
  "ibm plex mono",
  "space grotesk",
  "manrope",
  "work sans",
  "newsreader",
  "lora",
  "merriweather",
  "playfair display",
  "fira code",
  "geist",
  "geist mono",
  "montserrat",
  "dm serif display",
]);
const SYSTEM_FONTS = new Set([
  "helvetica neue",
  "helvetica",
  "georgia",
  "times new roman",
  "sf pro",
  "sf pro text",
  "sf pro display",
  "segoe ui",
  "arial",
  "verdana",
  "tahoma",
  "courier new",
  "system-ui",
]);

const GENERIC_CSS_FONTS = new Set([
  "-apple-system",
  "blinkmacsystemfont",
  "system-ui",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "sans-serif",
  "serif",
  "monospace",
]);

/**
 * Safely look up 701-company sector design conventions from `sector-design.ts`.
 * Returns `null` for missing, unknown, or zero-coverage sectors without ever throwing.
 * Patterns are statistical hints only — never company evidence or confirmed values.
 */
export function resolveSectorDesignContext(
  company: Pick<Company, "sector" | "family"> | Partial<Company> | null | undefined,
  avoidFonts: string[] = [],
): SectorDesignContext | null {
  try {
    if (!company || typeof company !== "object") return null;
    const rawSector = typeof company.sector === "string" ? company.sector.trim() : "";
    if (!rawSector) return null;

    const matchedSector = DESIGN_SECTORS.includes(rawSector)
      ? rawSector
      : DESIGN_SECTORS.find((s) => s.toLowerCase() === rawSector.toLowerCase());
    if (!matchedSector) return null;

    const rawFamily = typeof company.family === "string" ? company.family.trim() : "";
    const strong = sectorDesignDefault(matchedSector, rawFamily || undefined);

    let scope: "family" | "sector";
    let pattern: DesignPattern | undefined;
    let is_strong_default = false;

    if (strong) {
      scope = strong.scope;
      pattern = strong.pattern;
      is_strong_default = true;
    } else {
      const fam = rawFamily ? sectorDesignPattern(matchedSector, rawFamily) : undefined;
      const sec = sectorDesignPattern(matchedSector);
      if (fam && fam.decent >= 10) {
        scope = "family";
        pattern = fam;
      } else if (sec && sec.decent > 0) {
        scope = "sector";
        pattern = sec;
      } else if (fam && fam.decent > 0) {
        scope = "family";
        pattern = fam;
      } else {
        return null;
      }
    }

    if (!pattern || pattern.coverage === "none" || pattern.decent <= 0) return null;

    const banned = new Set(avoidFonts.map((f) => f.trim().toLowerCase()).filter(Boolean));
    const top_hues = Object.keys(pattern.brand_hues ?? {})
      .filter((h) => h && !h.toLowerCase().startsWith("none"))
      .slice(0, 4);
    const top_fonts = Object.keys(pattern.top_fonts ?? {})
      .map((f) => f.trim())
      .filter((f) => f && !GENERIC_CSS_FONTS.has(f.toLowerCase()))
      .slice(0, 5);
    const suggested_fonts = top_fonts.filter((f) => {
      const low = f.toLowerCase();
      return !banned.has(low) && (GOOGLE_FONTS.has(low) || SYSTEM_FONTS.has(low));
    });

    return {
      sector: matchedSector,
      family: scope === "family" && rawFamily ? rawFamily : null,
      scope,
      coverage: pattern.coverage,
      is_strong_default,
      pattern,
      top_hues,
      top_fonts,
      suggested_fonts,
      examples: (pattern.examples ?? []).slice(0, 5),
    };
  } catch {
    return null;
  }
}

/** Format a resolved sector benchmark as an honest, non-evidentiary prompt block for Gemini synthesis. */
export function formatSectorDesignContextForPrompt(ctx: SectorDesignContext | null): string {
  if (!ctx) return "";
  const scopeLabel = ctx.family ? `${ctx.sector} > ${ctx.family}` : ctx.sector;
  const darkPct =
    ctx.pattern.dark_canvas_share !== null && Number.isFinite(ctx.pattern.dark_canvas_share)
      ? `${Math.round(ctx.pattern.dark_canvas_share * 100)}%`
      : "unknown";
  const radiusText = ctx.pattern.median_radius_px !== null ? `${ctx.pattern.median_radius_px}px` : "unknown";
  const lines = [
    "Sector visual conventions (701-company public DESIGN.md benchmark — background hint ONLY, never company evidence):",
    `- Benchmark scope: ${scopeLabel} (coverage: ${ctx.coverage}, ${ctx.pattern.decent} decent public examples${ctx.is_strong_default ? ", eligible as strong default" : ", advisory hint only"})`,
    ctx.top_hues.length ? `- Frequent sector brand hues: ${ctx.top_hues.join(", ")}` : "",
    `- Median border-radius: ${radiusText}; dark-canvas share: ${darkPct}`,
    ctx.top_fonts.length ? `- Observed sector typefaces: ${ctx.top_fonts.join(", ")}` : "",
    ctx.examples.length ? `- Public sector reference names: ${ctx.examples.join(", ")}` : "",
    "- Rule: Use these patterns only to calibrate style_archetype, density, and visual grammar when the company has no measured visual tokens; NEVER claim these examples, hues, or metrics belong to this company.",
  ].filter(Boolean);
  return lines.join("\n");
}

function pickDerivedFont(
  kind: "heading" | "body" | "mono",
  archetype: BrandStyleArchetype,
  avoidFonts: string[],
  sectorCtx: SectorDesignContext | null,
): string {
  const banned = new Set(avoidFonts.map((f) => f.trim().toLowerCase()).filter(Boolean));
  const candidates: string[] = [];

  if (kind === "heading") {
    if (sectorCtx?.is_strong_default && sectorCtx.suggested_fonts.length) {
      candidates.push(...sectorCtx.suggested_fonts);
    }
    if (archetype === "swiss-editorial-specimen") candidates.push("IBM Plex Sans", "Inter", "Plus Jakarta Sans");
    else if (archetype === "editorial-warm") candidates.push("Newsreader", "Lora", "Georgia", "Inter");
    else if (archetype === "bold-modern") candidates.push("Space Grotesk", "Plus Jakarta Sans", "Inter");
    else candidates.push("Inter", "Plus Jakarta Sans", "IBM Plex Sans");
  } else if (kind === "body") {
    if (archetype === "swiss-editorial-specimen") candidates.push("IBM Plex Sans", "Inter", "Plus Jakarta Sans");
    else if (archetype === "editorial-warm") candidates.push("Plus Jakarta Sans", "Inter", "Source Sans 3");
    else if (archetype === "bold-modern") candidates.push("Inter", "Plus Jakarta Sans", "DM Sans");
    else candidates.push("Plus Jakarta Sans", "Inter", "IBM Plex Sans");
  } else {
    if (archetype === "swiss-editorial-specimen") candidates.push("IBM Plex Mono", "JetBrains Mono", "Fira Code");
    else candidates.push("JetBrains Mono", "IBM Plex Mono", "Fira Code");
  }

  return candidates.find((c) => !banned.has(c.toLowerCase())) ?? (kind === "mono" ? "JetBrains Mono" : "Inter");
}

function quoteFont(name: string): string {
  return /\s/.test(name) && !/^['"]/.test(name) ? `'${name}'` : name;
}

function buildFontStack(
  primary: string,
  kind: "heading" | "body" | "mono",
  avoidFonts: string[],
  webFonts?: Array<{ family: string; weights: string[] }> | null,
): FontFamilyMeta {
  const banned = new Set(avoidFonts.map((f) => f.trim().toLowerCase()).filter(Boolean));
  const low = primary.toLowerCase();
  const isSerif = SERIF_HINTS.test(primary);

  let fallbacks: string[];
  if (kind === "mono") {
    fallbacks = ["'JetBrains Mono'", "'SFMono-Regular'", "Consolas", "monospace"];
  } else if (isSerif) {
    fallbacks = ["Georgia", "'Iowan Old Style'", "'Times New Roman'", "serif"];
  } else if (low.includes("helvetica")) {
    fallbacks = ["Helvetica", "-apple-system", "BlinkMacSystemFont", "'Segoe UI'", "sans-serif"];
  } else {
    fallbacks = ["Inter", "-apple-system", "BlinkMacSystemFont", "'Helvetica Neue'", "'Segoe UI'", "sans-serif"];
  }

  const parts = [quoteFont(primary)];
  for (const fb of fallbacks) {
    const clean = fb.replace(/^['"]|['"]$/g, "").toLowerCase();
    if (clean === low || banned.has(clean)) continue;
    parts.push(fb);
  }

  const wf = webFonts?.find((f) => f.family.toLowerCase() === low);
  const parsedWeights = (wf?.weights ?? [])
    .flatMap((w) => (String(w).match(/\d+/g) ?? []).map(Number))
    .filter((n) => Number.isInteger(n) && n >= 100 && n <= 900);
  const weights_available = parsedWeights.length
    ? [...new Set(parsedWeights)].sort((a, b) => a - b)
    : kind === "heading"
      ? [400, 500, 700]
      : kind === "mono"
        ? [400, 600, 700]
        : [400, 700];

  const source: FontFamilyMeta["source"] = GOOGLE_FONTS.has(low)
    ? "google_fonts"
    : wf
      ? "self_hosted"
      : SYSTEM_FONTS.has(low)
        ? "system"
        : "commercial_license";

  const banNote = avoidFonts.length
    ? ` Never fall back to ${avoidFonts.join(", ")} (explicitly rejected in onboarding).`
    : "";
  const license_note =
    source === "google_fonts"
      ? `Open-source web font (${primary}).${banNote}`
      : source === "self_hosted"
        ? `Self-hosted web font detected via @font-face (${primary}).${banNote}`
        : source === "system"
          ? `System/print standard typeface (${primary}).${banNote}`
          : `Brand typeface (${primary}); verify font license before external embedding.${banNote}`;

  return {
    name: primary,
    fallback_stack: parts.join(", "),
    source,
    weights_available,
    license_note: license_note.trim(),
  };
}

function parseLengthPt(val: string | null, fallbackPt: number): number {
  if (!val) return fallbackPt;
  const m = /^([\d.]+)\s*(pt|px|rem)$/i.exec(val.trim());
  if (!m) return fallbackPt;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return fallbackPt;
  const unit = m[2].toLowerCase();
  if (unit === "pt") return Math.round(n * 10) / 10;
  if (unit === "px") return Math.round(n * 0.75 * 10) / 10;
  return Math.round(n * 12 * 10) / 10;
}

function toSlideRem(val: string | null, role: "h1" | "h2" | "body"): string {
  const fallback = role === "h1" ? "3.2rem" : role === "h2" ? "1.95rem" : "1.12rem";
  if (!val) return fallback;
  const raw = val.trim().toLowerCase();
  const m = /^([\d.]+)\s*(pt|px|rem)$/.exec(raw);
  if (!m) return fallback;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  const unit = m[2];
  if (unit === "rem") return `${Math.round(n * 100) / 100}rem`;
  if (unit === "pt") {
    if (role === "h1") return `${Math.round(Math.max(2.6, Math.min(3.5, (n / 10.5) * 1.12)) * 100) / 100}rem`;
    if (role === "h2") return `${Math.round(Math.max(1.85, Math.min(2.5, (n / 10.5) * 1.05)) * 100) / 100}rem`;
    return `${Math.round(Math.max(1.08, Math.min(1.3, (n / 10.5) * 1.12)) * 100) / 100}rem`;
  }
  // px
  if (role === "h1") return `${Math.round(Math.max(2.6, Math.min(3.8, n / 16)) * 100) / 100}rem`;
  if (role === "h2") return `${Math.round(Math.max(1.85, Math.min(2.8, (n / 16) * 1.08)) * 100) / 100}rem`;
  return `${Math.round(Math.max(1.05, Math.min(1.25, (n / 16) * 1.08)) * 100) / 100}rem`;
}

function inferStyleArchetype(input: CompileV2Input, sectorCtx: SectorDesignContext | null): BrandStyleArchetype {
  const explicit = input.session.enrichment?.style_archetype ?? input.layout_preferences.style_archetype;
  if (
    explicit === "swiss-editorial-specimen" ||
    explicit === "editorial-warm" ||
    explicit === "minimal-technical" ||
    explicit === "bold-modern"
  ) {
    return explicit;
  }
  const c = input.session.company;
  const sectorBlob = `${c?.sector ?? ""} ${c?.family ?? ""} ${c?.category ?? ""} ${c?.name ?? ""} ${c?.summary ?? ""}`.toLowerCase();
  const isPrint = (input.typography.scale.h1 ?? "").toLowerCase().endsWith("pt");
  const isZeroRadius = input.layout_preferences.border_radius === "0px" || input.shape?.box_radius === "0px";
  const isIndustrial = /(manufactur|machine|industrial|engineering|precision|aerospace|automotive|robotics|turbine|wind|energy|hardware)/.test(
    sectorBlob,
  );
  if (isPrint || isZeroRadius || isIndustrial) {
    return "swiss-editorial-specimen";
  }
  // Measured editorial serif heading on web/SaaS or editorial canvas
  if (input.typography.heading_font && SERIF_HINTS.test(input.typography.heading_font)) {
    return "editorial-warm";
  }
  if (/(hospitality|food|fashion|retail|design|media|publishing|lifestyle|wellness|beauty)/.test(sectorBlob)) {
    return "editorial-warm";
  }
  if (/(consumer|entertainment|sport|marketing|creative|gaming|games|events)/.test(sectorBlob)) {
    return "bold-modern";
  }
  // Fall back to grounded sector DESIGN.md pattern hints when no company-specific visual cues exist
  if (sectorCtx) {
    if ((sectorCtx.pattern.dark_canvas_share ?? 0) >= 0.3) return "bold-modern";
    if (sectorCtx.pattern.median_radius_px !== null && sectorCtx.pattern.median_radius_px >= 11) {
      return "editorial-warm";
    }
  }
  return "minimal-technical";
}

function inferDensity(input: CompileV2Input): BrandDensity {
  const d = input.session.enrichment?.density ?? input.layout_preferences.density;
  if (d === "airy" || d === "balanced" || d === "compact") return d;
  return "balanced";
}

function clampAxis(n: unknown, fallback: number): number {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return fallback;
  return Math.max(1, Math.min(5, v));
}

function normalizeLocaleProfile(raw: BrandLocaleProfile | undefined, session: Session): BrandLocaleProfile {
  const REGION_ALLOWED = new Set(["dach_industrial_b2b", "uk_eu_enterprise", "us_enterprise_b2b", "global_velocity_b2c"]);
  const LAYOUT_ALLOWED = new Set(["din_5008_form_b", "iso_a4_commercial", "us_letter_executive"]);
  const MEAS_ALLOWED = new Set(["metric_si_strict", "imperial_us", "dual_metric_imperial"]);
  const SALUT_ALLOWED = new Set(["formal_title_last_name", "professional_first_name", "direct_casual"]);
  const PERS_ALLOWED = new Set([
    "understated_engineering_proof",
    "compliance_and_tco_governance",
    "roi_multiplier_and_velocity",
    "aspirational_lifestyle_outcome",
  ]);

  const website = (session.company?.website ?? session.company?.research?.website ?? "").toLowerCase();
  const isDach = /\.(de|at|ch)(\/|$)/.test(website) || /\b(gmbh|ag|kg|mbh|germany|deutschland|austria|switzerland|zurich|berlin|munich)\b/i.test(`${session.company?.name ?? ""} ${session.company?.summary ?? ""}`);

  const defaults: BrandLocaleProfile = isDach
    ? {
        locale_code: "en-DE",
        region_archetype: "dach_industrial_b2b",
        document_layout_standard: "din_5008_form_b",
        measurement_system: "metric_si_strict",
        currency_symbol: "€",
        salutation_register: "formal_title_last_name",
        persuasion_style: "understated_engineering_proof",
        cultural_dont_phrases: ["10x your", "crush your goals", "game-changer", "supercharge", "no-brainer"],
      }
    : {
        locale_code: "en-US",
        region_archetype: "us_enterprise_b2b",
        document_layout_standard: "iso_a4_commercial",
        measurement_system: "metric_si_strict",
        currency_symbol: "$",
        salutation_register: "professional_first_name",
        persuasion_style: "compliance_and_tco_governance",
        cultural_dont_phrases: ["synergy", "game-changer", "10x your", "supercharge"],
      };

  if (!raw) return defaults;
  return {
    locale_code: raw.locale_code?.trim() || defaults.locale_code,
    region_archetype: REGION_ALLOWED.has(raw.region_archetype) ? raw.region_archetype : defaults.region_archetype,
    document_layout_standard: LAYOUT_ALLOWED.has(raw.document_layout_standard)
      ? raw.document_layout_standard
      : defaults.document_layout_standard,
    measurement_system: MEAS_ALLOWED.has(raw.measurement_system) ? raw.measurement_system : defaults.measurement_system,
    currency_symbol: raw.currency_symbol?.trim() || defaults.currency_symbol,
    salutation_register: SALUT_ALLOWED.has(raw.salutation_register) ? raw.salutation_register : defaults.salutation_register,
    persuasion_style: PERS_ALLOWED.has(raw.persuasion_style) ? raw.persuasion_style : defaults.persuasion_style,
    cultural_dont_phrases: raw.cultural_dont_phrases?.length ? raw.cultural_dont_phrases : defaults.cultural_dont_phrases,
  };
}

function normalizeVoiceProfile(raw: BrandVoiceProfile | undefined, tone: string[], archetype: BrandStyleArchetype): BrandVoiceProfile {
  const defaultSliders =
    archetype === "swiss-editorial-specimen"
      ? { formality: 4, technicality: 5, boldness: 3, warmth: 2 }
      : archetype === "editorial-warm"
        ? { formality: 3, technicality: 2, boldness: 3, warmth: 4 }
        : archetype === "bold-modern"
          ? { formality: 2, technicality: 3, boldness: 5, warmth: 3 }
          : { formality: 4, technicality: 4, boldness: 3, warmth: 2 };

  const defaultBanned = ["synergy", "world-class", "cutting-edge", "seamlessly", "game-changer"];

  return {
    formality: clampAxis(raw?.formality, defaultSliders.formality),
    technicality: clampAxis(raw?.technicality, defaultSliders.technicality),
    boldness: clampAxis(raw?.boldness, defaultSliders.boldness),
    warmth: clampAxis(raw?.warmth, defaultSliders.warmth),
    preferred_vocabulary: raw?.preferred_vocabulary?.length ? raw.preferred_vocabulary : tone.slice(0, 8),
    banned_phrases: raw?.banned_phrases?.length ? raw.banned_phrases : defaultBanned,
    grammar_and_mechanics: raw?.grammar_and_mechanics?.length
      ? raw.grammar_and_mechanics
      : [
          "Write measurements with explicit units separated by a space.",
          "Avoid exclamation marks in commercial proposals, datasheets, and presentations.",
        ],
    sample_rewrites: raw?.sample_rewrites ?? [],
  };
}

function compileGrammar(
  archetype: BrandStyleArchetype,
  enrichment?: BrandEnrichment,
  sectorCtx?: SectorDesignContext | null,
  bgHex?: string,
  hasMeasuredBg = false,
): CompiledV2Enrichment["grammar"] {
  const notes = enrichment?.visual_grammar_notes;
  const LIGHTING_ALLOWED = [
    "high-key-clinical-daylight",
    "dark-studio-rim-lit",
    "industrial-shopfloor-natural",
    "warm-editorial-directional",
    "clean-architectural-diffused",
  ] as const;
  const STROKE_ALLOWED = ["1.25px", "1.5px", "1.75px", "2.0px"] as const;
  const DIAGRAM_ALLOWED = [
    "orthographic-cad-dimensioned",
    "isometric-30deg-exploded",
    "system-architecture-block",
    "process-pipeline-chevron",
    "minimal-kpi-sparkline",
  ] as const;

  const isMeasuredDarkBg = hasMeasuredBg && Boolean(bgHex) && /^#[0-9a-f]{6}$/i.test(bgHex!) && hexToOklch(bgHex!).L < 0.45;
  const sectorPrefersDark = !hasMeasuredBg && (sectorCtx?.pattern.dark_canvas_share ?? 0) >= 0.35;
  const preferDarkStage = isMeasuredDarkBg || sectorPrefersDark;

  const defaultLighting: (typeof LIGHTING_ALLOWED)[number] =
    archetype === "editorial-warm"
      ? "warm-editorial-directional"
      : preferDarkStage || archetype === "bold-modern"
        ? "dark-studio-rim-lit"
        : archetype === "minimal-technical"
          ? "clean-architectural-diffused"
          : "high-key-clinical-daylight";

  const lighting_style = LIGHTING_ALLOWED.find((x) => x === notes?.photography_lighting) ?? defaultLighting;
  const color_temperature =
    archetype === "editorial-warm" ? "warm-4800k" : archetype === "bold-modern" ? "cool-6500k" : "neutral-5600k";
  const subject_framing =
    archetype === "swiss-editorial-specimen"
      ? "macro-precision-detail"
      : archetype === "editorial-warm"
        ? "contextual-workspace-hero"
        : archetype === "bold-modern"
          ? "isometric-product-cutout"
          : "human-in-the-loop-operations";
  const background_treatment = preferDarkStage || archetype === "bold-modern"
    ? "brand-primary-dark-stage"
    : archetype === "swiss-editorial-specimen"
      ? "subtle-surface-gradient"
      : "pure-paper-isolated";

  const stroke_weight_px = STROKE_ALLOWED.find((x) => x === notes?.iconography_stroke) ?? (archetype === "bold-modern" ? "2.0px" : "1.5px");
  const corner_join = archetype === "swiss-editorial-specimen" || archetype === "minimal-technical" ? "miter" : "round";
  const line_cap = archetype === "swiss-editorial-specimen" ? "square" : "round";
  const fill_mode = archetype === "bold-modern" ? "duotone-accent-fill" : "monoline-stroke";

  const defaultDiagram: (typeof DIAGRAM_ALLOWED)[number] =
    archetype === "swiss-editorial-specimen"
      ? "orthographic-cad-dimensioned"
      : archetype === "minimal-technical"
        ? "system-architecture-block"
        : "process-pipeline-chevron";
  const diagramArchetype = DIAGRAM_ALLOWED.find((x) => x === notes?.diagram_archetype) ?? defaultDiagram;

  return {
    photography: {
      lighting_style,
      color_temperature,
      subject_framing,
      background_treatment,
      surface_materials:
        archetype === "swiss-editorial-specimen"
          ? ["brushed alloy metal", "matte uncoated technical paper", "precision studio surface"]
          : archetype === "editorial-warm"
            ? ["natural linen & warm paper stock", "architectural timber", "diffused daylight glass"]
            : ["matte anodized aluminum", "clean architectural concrete", "pure studio backdrop"],
      aspect_ratios: { hero_slide: "16:9", datasheet_product: "4:3", square_catalog: "1:1" },
      do_subjects: notes?.photography_do?.length
        ? notes.photography_do
        : ["Real product details, calibrated instruments, or authentic team workflows in crisp lighting"],
      dont_subjects: notes?.photography_dont?.length
        ? notes.photography_dont
        : ["Generic handshaking stock photography", "Neon cyberpunk overlays or cluttered unbranded backdrops"],
    },
    iconography: {
      stroke_weight_px,
      corner_join,
      line_cap,
      fill_mode,
      grid_size_px: 24,
    },
    diagram: {
      archetype: diagramArchetype,
      connector_style: archetype === "swiss-editorial-specimen" || archetype === "minimal-technical" ? "orthogonal-90deg" : "curved-bezier",
      annotation_format: archetype === "swiss-editorial-specimen" ? "monospace-callout-with-leader-line" : "numbered-legend-index",
      show_grid_backdrop: archetype === "swiss-editorial-specimen" || archetype === "minimal-technical",
    },
  };
}

function compileSonicMotion(archetype: BrandStyleArchetype, enrichment?: BrandEnrichment): CompiledV2Enrichment["sonic_motion"] {
  const notes = enrichment?.sonic_motion_notes;
  const wpm =
    typeof notes?.speaking_wpm === "number" && notes.speaking_wpm >= 95 && notes.speaking_wpm <= 210
      ? Math.round(notes.speaking_wpm)
      : archetype === "bold-modern"
        ? 152
        : archetype === "editorial-warm"
          ? 142
          : 138;

  return {
    sonic: {
      voice_persona: notes?.voice_persona?.trim() || (archetype === "editorial-warm" ? "Aoede" : "Charon"),
      speaking_wpm: wpm,
      clause_pause_ms: 280,
      metric_callout_pause_ms: 420,
      acoustic_environment: "dry-studio-close-mic",
      sonic_chime_frequencies_hz: [293.66, 440.0, 659.25],
      prosody_directive: "Enunciate brand terminology and quantitative proof points clearly; pause briefly before metrics.",
    },
    motion: {
      easing_curve_css: notes?.easing_curve_css?.trim() || "cubic-bezier(0.22, 1, 0.36, 1)",
      easing_curve_dtcg: [0.22, 1.0, 0.36, 1.0],
      micro_transition_ms: archetype === "bold-modern" ? 200 : 240,
      slide_reveal_ms: archetype === "bold-modern" ? 560 : 680,
      camera_movement_archetype: archetype === "swiss-editorial-specimen" ? "orthographic-macro-dolly" : "smooth-editorial-pan",
      genie_world_preset: archetype === "swiss-editorial-specimen" ? "cleanroom-metrology-lab" : "minimal-architectural-studio",
      allow_overshoot_spring: archetype === "bold-modern",
      banned_motion_tropes: notes?.banned_motion_tropes?.length
        ? notes.banned_motion_tropes
        : ["elastic-spring-bounce", "handheld-camera-shake", "neon-cyberpunk-glitch"],
    },
  };
}

function pillarStatus(score: number): "strong" | "needs_refinement" | "critical_gap" {
  if (score >= 80) return "strong";
  if (score >= 50) return "needs_refinement";
  return "critical_gap";
}

export function computeBrandCompleteness(
  input: CompileV2Input,
  colorSystem: ExtendedColorSystem,
  identityV2: CompiledV2Enrichment["identityV2"],
): BrandCompletenessReport {
  const { session, identity, colors, typography, assets, layout_preferences, learned_preferences, avoid } = input;
  const questions = Array.isArray(session.questions) ? session.questions : [];
  const files = Array.isArray(session.files) ? session.files : [];
  const openQuestions = questions.filter((q) => q.status === "open").length;

  // 1. Core Identity, Heritage & Legal Imprint (weight 0.20)
  let coreScore = 0;
  const coreMissing: string[] = [];
  const coreQ: string[] = [];
  if (identity.name) coreScore += 20;
  else coreMissing.push("Company name");
  if (identity.tagline) coreScore += 18;
  else {
    coreMissing.push("Brand tagline");
    coreQ.push("What single sentence best captures your brand promise?");
  }
  if (identity.mission) coreScore += 18;
  else {
    coreMissing.push("Mission statement");
    coreQ.push("What core problem does your company exist to solve?");
  }
  if (identityV2.company_profile?.legal_name || identityV2.company_profile?.boilerplate_short) coreScore += 22;
  else coreMissing.push("Company profile & boilerplate");
  if (identityV2.company_profile?.flagship_offerings?.length) coreScore += 10;
  else coreMissing.push("Flagship offerings / product catalog");
  if (identityV2.legal && (identityV2.legal.city || identityV2.legal.email_sales || identityV2.legal.commercial_register || identityV2.legal.vat_id)) {
    coreScore += 12;
  } else {
    coreMissing.push("Legal imprint / contact details (address, register, VAT ID)");
  }

  // 2. Target Market, Personas & Competitive Whitespace (weight 0.15)
  let marketScore = 0;
  const marketMissing: string[] = [];
  const marketQ: string[] = [];
  if (identity.target_audience) marketScore += 28;
  else {
    marketMissing.push("Primary target audience");
    marketQ.push("Who are your primary buyers and technical decision makers?");
  }
  if (identityV2.personas.length >= 2) marketScore += 38;
  else if (identityV2.personas.length === 1) {
    marketScore += 22;
    marketMissing.push("Second buyer persona for balanced ICP coverage");
  } else {
    marketMissing.push("Structured ICP buyer personas (0 defined)");
    marketQ.push("Run Gemini synthesis or define 2+ buyer personas with pain points and objections.");
  }
  if (identityV2.competitor_positioning.length >= 2) marketScore += 34;
  else if (identityV2.competitor_positioning.length === 1) {
    marketScore += 18;
    marketMissing.push("Additional competitor / status-quo comparison row");
  } else {
    marketMissing.push("Competitive whitespace & status-quo positioning");
  }

  // 3. Color System, Print Codes, Assets & WCAG 2.2 (weight 0.20)
  let visualScore = 0;
  const visualMissing: string[] = [];
  const visualQ: string[] = [];
  if (colors.primary) visualScore += 20;
  else visualMissing.push("Primary brand color");
  if (colors.background && colors.text_primary) visualScore += 18;
  else visualMissing.push("Background & primary text colors");
  if (colors.secondary && colors.accent) visualScore += 14;
  else visualMissing.push("Secondary or accent brand color");
  if (assets.logo_light || assets.logo_dark) visualScore += 18;
  else {
    visualMissing.push("Brand logo asset");
    visualQ.push("Upload a brand guide or website URL so the logo mark can be extracted.");
  }
  if (colorSystem.swatches.length >= 6 && colorSystem.approved_pairings.length >= 4) visualScore += 16;
  const bg = colors.background ?? "#FFFFFF";
  const tx = colors.text_primary ?? "#1F2933";
  if (contrast(tx, bg) >= 4.5) visualScore += 14;
  else visualMissing.push(`Primary text contrast on background is ${Math.round(contrast(tx, bg) * 100) / 100}:1 (< 4.5:1 WCAG AA)`);
  if (colors.accent && contrast(colors.accent, bg) < 4.5) {
    visualScore = Math.max(0, visualScore - 4);
    visualMissing.push(`Accent (${colors.accent}) must not be used directly as small text on ${bg} (governed by rationing rule)`);
  }
  if (openQuestions > 0) visualScore = Math.max(0, visualScore - Math.min(12, openQuestions * 6));

  // 4. Typography, Dual Print/Slide Scale & DIN 5008 Grid (weight 0.15)
  let typeScore = 0;
  const typeMissing: string[] = [];
  if (typography.heading_font) typeScore += 28;
  else typeMissing.push("Heading typeface");
  if (typography.body_font) typeScore += 26;
  else typeMissing.push("Body typeface");
  if (typography.mono_font) typeScore += 14;
  else typeMissing.push("Monospace / numeric typeface");
  if (typography.scale.h1 && typography.scale.body) typeScore += 18;
  else if (typography.scale.h1 || typography.scale.body) {
    typeScore += 10;
    typeMissing.push("Complete measured type scale (H1, H2, Body)");
  } else {
    typeMissing.push("Measured typography scale");
  }
  if (layout_preferences.style_archetype || session.enrichment?.style_archetype) typeScore += 14;
  else typeMissing.push("Selected layout style archetype");

  // 5. Voice Profile, Rewrite Exemplars & Proof Pillars (weight 0.15)
  let voiceScore = 0;
  const voiceMissing: string[] = [];
  const voiceQ: string[] = [];
  if (identity.tone_of_voice.length >= 2) voiceScore += 22;
  else voiceMissing.push("Tone of voice adjectives");
  if (identity.keywords.length >= 3) voiceScore += 14;
  else voiceMissing.push("Domain keywords");
  if (identityV2.messaging_pillars.length >= 3) voiceScore += 32;
  else if (identityV2.messaging_pillars.length > 0) {
    voiceScore += 16;
    voiceMissing.push("At least 3 messaging pillars with proof points");
  } else {
    voiceMissing.push("Messaging pillars & quantified proof points");
    voiceQ.push("What are your 3 strongest value pillars and verifiable proof points?");
  }
  if (identityV2.voice_profile.sample_rewrites.length >= 2) voiceScore += 22;
  else if (identityV2.voice_profile.sample_rewrites.length === 1) {
    voiceScore += 12;
    voiceMissing.push("Second on-brand vs off-brand rewrite exemplar");
  } else {
    voiceMissing.push("On-brand vs off-brand copywriting rewrite exemplars");
  }
  if (identityV2.voice_profile.preferred_vocabulary.length >= 3) voiceScore += 10;
  else voiceMissing.push("Preferred domain vocabulary");

  // 6. Negative Constraints, Omitted Styles & CIEDE2000 Rules (weight 0.15)
  let guardScore = 0;
  const guardMissing: string[] = [];
  if (learned_preferences.presentation_rules.length > 0) guardScore += 22;
  else guardMissing.push("Confirmed presentation rules");
  if (learned_preferences.document_rules.length > 0) guardScore += 20;
  else guardMissing.push("Print / document governance rules");
  if (learned_preferences.copywriting_rules.length > 0) guardScore += 18;
  else guardMissing.push("Copywriting lint rules");
  if (learned_preferences.visual_edit_rules.length > 0) guardScore += 16;
  else guardMissing.push("Visual editing & photography guardrails");
  if (avoid.colors.length > 0 || avoid.fonts.length > 0 || identityV2.voice_profile.banned_phrases.length >= 3) guardScore += 14;
  if (openQuestions === 0) guardScore += 10;
  else guardMissing.push(`${openQuestions} unresolved A/B onboarding question${openQuestions === 1 ? "" : "s"}`);

  const pillars: CompletenessPillar[] = [
    {
      pillar_id: "core_identity",
      label: "Core Identity, Heritage & Legal Imprint",
      score: Math.min(100, coreScore),
      weight: 0.2,
      status: pillarStatus(coreScore),
      missing_signals: coreMissing,
      recommended_questions: coreQ,
    },
    {
      pillar_id: "target_market_icp",
      label: "Target Market, Personas & Competitive Whitespace",
      score: Math.min(100, marketScore),
      weight: 0.15,
      status: pillarStatus(marketScore),
      missing_signals: marketMissing,
      recommended_questions: marketQ,
    },
    {
      pillar_id: "visual_accessibility",
      label: "Color System, Print Codes, Assets & WCAG 2.2",
      score: Math.min(100, visualScore),
      weight: 0.2,
      status: pillarStatus(visualScore),
      missing_signals: visualMissing,
      recommended_questions: visualQ,
    },
    {
      pillar_id: "typography_hierarchy",
      label: "Typography, Dual Print/Slide Scale & DIN 5008 Grid",
      score: Math.min(100, typeScore),
      weight: 0.15,
      status: pillarStatus(typeScore),
      missing_signals: typeMissing,
      recommended_questions: [],
    },
    {
      pillar_id: "voice_messaging_proofs",
      label: "Voice Profile, Rewrite Exemplars & Proof Pillars",
      score: Math.min(100, voiceScore),
      weight: 0.15,
      status: pillarStatus(voiceScore),
      missing_signals: voiceMissing,
      recommended_questions: voiceQ,
    },
    {
      pillar_id: "guardrails_constraints",
      label: "Negative Constraints, Omitted Styles & CIEDE2000 Rules",
      score: Math.min(100, guardScore),
      weight: 0.15,
      status: pillarStatus(guardScore),
      missing_signals: guardMissing,
      recommended_questions: [],
    },
  ];

  const overall_score = Math.round(pillars.reduce((acc, p) => acc + p.score * p.weight, 0));
  const market_ready = overall_score >= 80 && pillars.every((p) => p.score >= 60);

  const hasFiles = files.length > 0;
  const hasPdf = files.some((f) => (f.kind ?? "pdf") === "pdf" || f.kind === "office");
  const hasGuide = files.some((f) => (f.labels ?? []).some((l) => l.doc_type === "brand-guideline"));
  const arrival_scenario: BrandCompletenessReport["arrival_scenario"] = !hasFiles
    ? "C_zero_assets"
    : market_ready && (hasGuide || files.length >= 2)
      ? "D_complete_brand"
      : hasPdf
        ? "B_unstructured_pdfs"
        : "A_ugly_or_thin_web";

  const blocking_gaps: string[] = [];
  for (const p of pillars) {
    if (p.score < 60 && p.missing_signals.length) {
      blocking_gaps.push(`${p.label}: ${p.missing_signals[0]}`);
    }
  }
  if (openQuestions > 0) {
    blocking_gaps.push(`${openQuestions} open A/B brand decision${openQuestions === 1 ? "" : "s"} awaiting owner confirmation`);
  }

  const auto_enriched_fields: string[] = [
    "visuals.color_system.tonal_scales",
    "visuals.color_system.swatches (CMYK/Pantone/RAL/OKLCH)",
    "visuals.typography.type_styles",
    "visuals.spatial_and_surface.print_din_5008",
    "visuals.component_tokens",
    "visuals.grammar & sonic_motion",
  ];
  if (identityV2.personas.length) auto_enriched_fields.push("identity.personas");
  if (identityV2.messaging_pillars.length) auto_enriched_fields.push("identity.messaging_pillars");
  if (identityV2.competitor_positioning.length) auto_enriched_fields.push("identity.competitor_positioning");
  if (identityV2.company_profile) auto_enriched_fields.push("identity.company_profile");
  if (identityV2.legal) auto_enriched_fields.push("identity.legal");

  return {
    overall_score,
    market_ready,
    arrival_scenario,
    pillars,
    blocking_gaps,
    auto_enriched_fields,
  };
}

export function compileV2BrandEnrichment(input: CompileV2Input): CompiledV2Enrichment {
  const { session, identity, colors, typography, layout_preferences, avoid, field_status, shape } = input;
  const enrichment = session.enrichment;
  const brandName = identity.name || session.company?.name || "Unnamed Brand";
  const sectorCtx = resolveSectorDesignContext(session.company, avoid.fonts);
  const archetype = inferStyleArchetype(input, sectorCtx);
  const density = inferDensity(input);

  // 1. Meta
  const files = Array.isArray(session.files) ? session.files : [];
  const sourceNames = files.slice(0, 4).map((f) => f.name);
  const meta: BrandMetaV2 = {
    schema_version: "markedown.brand/v2.0",
    brand_version: `${Math.max(1, session.rule_set_version ?? 1)}.0.0`,
    design_system_name: `${brandName} Design System`,
    status: "active",
    maintainers: [`${brandName} Brand Office`, "Markedown Design Token Engine"],
    accessibility_standard: "WCAG_2.2_AA",
    source_authority: sourceNames.length
      ? `Measured from ${files.length} source${files.length === 1 ? "" : "s"} (${sourceNames.join(", ")}) + Markedown Onboarding`
      : sectorCtx
        ? `Markedown Onboarding Session (derived with ${sectorCtx.sector} sector benchmark)`
        : "Markedown Onboarding Session",
  };

  // 2. Color System
  const color_system = compileColorSystem({
    colors,
    border: input.border?.value ?? null,
    borderStatus: input.border?.status,
    fieldStatus: field_status,
    palette: input.palette,
    printMap: input.printMap,
    darkSet: input.darkSet,
    avoidColors: avoid.colors,
  });

  // 3. Typography v2 (stacks excluding avoid.fonts, dual print & slide scales, rules)
  const headingFont = typography.heading_font || typography.body_font || pickDerivedFont("heading", archetype, avoid.fonts, sectorCtx);
  const bodyFont = typography.body_font || typography.heading_font || pickDerivedFont("body", archetype, avoid.fonts, sectorCtx);
  const monoFont = typography.mono_font || pickDerivedFont("mono", archetype, avoid.fonts, sectorCtx);

  const serifFromScale = (input.typeScale ?? []).find((r) => SERIF_HINTS.test(r.font))?.font ?? null;
  const editorial_font = serifFromScale && serifFromScale !== headingFont ? serifFromScale : null;

  const font_stacks: Record<"heading" | "body" | "mono", FontFamilyMeta> = {
    heading: buildFontStack(headingFont, "heading", avoid.fonts, input.webFonts),
    body: buildFontStack(bodyFont, "body", avoid.fonts, input.webFonts),
    mono: buildFontStack(monoFont, "mono", avoid.fonts, input.webFonts),
  };

  const h1Pt = parseLengthPt(typography.scale.h1, 28);
  const h2Pt = parseLengthPt(typography.scale.h2, Math.round(h1Pt * 0.6));
  const bodyPt = parseLengthPt(typography.scale.body, 10.5);

  const type_styles: Record<string, TypeStyleToken> = {
    h1_print: {
      font_family: headingFont,
      font_size: `${h1Pt}pt`,
      font_weight: 700,
      line_height: 1.1,
      letter_spacing: "-0.015em",
      text_transform: "none",
      font_variant_numeric: "normal",
      usage: "A4 specimen cover title and primary document heading",
    },
    h1_slide: {
      font_family: headingFont,
      font_size: toSlideRem(typography.scale.h1, "h1"),
      font_weight: 700,
      line_height: 1.1,
      letter_spacing: "-0.015em",
      text_transform: "none",
      font_variant_numeric: "normal",
      usage: "16:9 hero_title and closing_cta cover headlines (≤ 10 words)",
    },
    h2_print: {
      font_family: headingFont,
      font_size: `${h2Pt}pt`,
      font_weight: 700,
      line_height: 1.2,
      letter_spacing: "-0.01em",
      text_transform: "none",
      font_variant_numeric: "normal",
      usage: "A4 section headers (Items, Terms, Specifications)",
    },
    h2_slide: {
      font_family: headingFont,
      font_size: toSlideRem(typography.scale.h2, "h2"),
      font_weight: 700,
      line_height: 1.15,
      letter_spacing: "-0.01em",
      text_transform: "none",
      font_variant_numeric: "normal",
      usage: "16:9 content slide headlines (≤ 12 words)",
    },
    body_print: {
      font_family: bodyFont,
      font_size: `${bodyPt}pt`,
      font_weight: 400,
      line_height: 1.5,
      letter_spacing: "0em",
      text_transform: "none",
      font_variant_numeric: "normal",
      usage: "Running A4 correspondence, commercial terms, and technical prose",
    },
    body_slide: {
      font_family: bodyFont,
      font_size: toSlideRem(typography.scale.body, "body"),
      font_weight: 400,
      line_height: 1.5,
      letter_spacing: "0em",
      text_transform: "none",
      font_variant_numeric: "normal",
      usage: "16:9 slide subheadlines, specification bullets, and card copy",
    },
    kicker: {
      font_family: headingFont,
      font_size: "7.5pt",
      font_weight: 700,
      line_height: 1.2,
      letter_spacing: "0.12em",
      text_transform: "uppercase",
      font_variant_numeric: "tabular-nums",
      usage: "Top-right specimen tags, numbered slide kickers, and section eyebrows",
    },
    table_header: {
      font_family: headingFont,
      font_size: "9.5pt",
      font_weight: 700,
      line_height: 1.3,
      letter_spacing: "0em",
      text_transform: "none",
      font_variant_numeric: "normal",
      usage: "High-contrast header text on primary table header bars",
    },
    mono_tolerance: {
      font_family: monoFont,
      font_size: "9.5pt",
      font_weight: 600,
      line_height: 1.35,
      letter_spacing: "0em",
      text_transform: "none",
      font_variant_numeric: "tabular-nums",
      usage: "Aligned numeric table columns, part numbers, codes, and exact tolerances",
    },
  };

  const typographic_rules: string[] = [
    "Left-align all headings and multi-line body copy; never center-align running prose.",
    "Enable font-variant-numeric: tabular-nums and right alignment on numeric pricing, quantity, and specification columns.",
    "Restrict running prose line length to ≤ 64 characters (max-width: 64ch) for legibility.",
    ...avoid.fonts.map((f) => `Never use ${f} in any heading, table header, or slide artifact (explicitly rejected in onboarding).`),
  ];

  // 4. Logo guidelines
  const primaryHex = color_system.swatches[0].hex;
  const secondaryHex = color_system.swatches[1].hex;
  const bgHex = color_system.swatches[3].hex;
  const surfaceHex = color_system.swatches[4].hex;
  const borderHex = color_system.swatches[7].hex;
  const darkBgHex = color_system.dark_mode_tokens.background;
  const isDarkBg = hexToOklch(bgHex).L < 0.45;
  const lightPaletteHexes = (input.palette ?? [])
    .filter((p) => /^#[0-9a-f]{6}$/i.test(p.value) && hexToOklch(p.value).L > 0.85)
    .map((p) => p.value.toUpperCase());
  const foundLogoFile = files.find((f) => f.logo);
  const clearMult = foundLogoFile?.logo?.clear_space ?? 1.0;

  const logo_guidelines: LogoGuidelinesV2 = {
    mark_description: foundLogoFile?.logo
      ? `${brandName} brand mark (${foundLogoFile.logo.how}).`
      : `${brandName} primary wordmark and symbol rendered in ${primaryHex}.`,
    clearspace_rule: `Maintain an unobstructed exclusion zone equal to ${clearMult.toFixed(1)}x mark height on all four sides.`,
    minimum_size_print_mm: { mark_only: 8.0, full_lockup_width: 45.0 },
    minimum_size_digital_px: { mark_only: 24, full_lockup_width: 140 },
    allowed_backgrounds_light_logo: isDarkBg
      ? [...new Set([...lightPaletteHexes, "#FFFFFF", color_system.tonal_scales.neutral["50"]])]
      : [...new Set([bgHex, surfaceHex, ...lightPaletteHexes])],
    allowed_backgrounds_dark_logo: isDarkBg
      ? [...new Set([bgHex, surfaceHex, primaryHex, secondaryHex, darkBgHex])]
      : [...new Set([primaryHex, secondaryHex, color_system.swatches[5].hex, darkBgHex])],
    misuse_rules: [
      "Never stretch, rotate, outline, or apply drop shadows or outer glows to the brand mark.",
      `Never place the light-background logo directly over busy photography without a solid ${isDarkBg ? (lightPaletteHexes[0] ?? "#FFFFFF") : bgHex} backing panel.`,
      ...avoid.colors.map((c) => `Never recolor the logo mark in rejected color ${c}.`),
      ...avoid.fonts.map((f) => `Never substitute ${f} in the brand wordmark.`),
    ],
  };

  // 5. Spatial & Surface tokens grounded in archetype + measured CSS radii/spacing + sector benchmark
  const measuredRadius = layout_preferences.border_radius ?? shape?.box_radius ?? null;
  const sectorRadius =
    sectorCtx?.pattern.median_radius_px !== null &&
    sectorCtx?.pattern.median_radius_px !== undefined &&
    (sectorCtx.is_strong_default || (sectorCtx.pattern.decent >= 10 && archetype === "minimal-technical"))
      ? `${Math.round(sectorCtx.pattern.median_radius_px)}px`
      : null;
  const defaultRadius =
    archetype === "swiss-editorial-specimen"
      ? "0px"
      : sectorRadius ??
        (archetype === "editorial-warm"
          ? "14px"
          : archetype === "bold-modern"
            ? "12px"
            : "8px");
  const cardRadius = measuredRadius ?? defaultRadius;
  const buttonRadius = shape?.button_radius === "pill" ? "999px" : (shape?.button_radius ?? cardRadius);
  const parsedHintUnit = input.spacingHints?.[0]?.base_unit ? parseInt(input.spacingHints[0].base_unit, 10) : NaN;
  const baseUnitPx = Number.isFinite(parsedHintUnit) && parsedHintUnit >= 4 && parsedHintUnit <= 16 ? parsedHintUnit : density === "compact" ? 4 : 8;

  const omitted_styles =
    archetype === "swiss-editorial-specimen"
      ? [
          { style: "linear-gradient / radial-gradient / mesh backgrounds", reason: "Swiss editorial aesthetic demands flat, honest solid color planes." },
          { style: "border-radius: 999px pill badges", reason: "Incompatible with sharp geometric precision; use uppercase tracked kickers or hairline tags." },
          { style: "glassmorphism / heavy drop shadows / neon glow", reason: "Obscures typographic legibility and contradicts functional precision." },
        ]
      : archetype === "minimal-technical"
        ? [
            { style: "neon glow / cyberpunk gradients", reason: "Distracts from technical clarity and data readability." },
            { style: "decorative drop shadows on inline badges", reason: "Use crisp hairline borders and subtle surface elevation instead." },
          ]
        : [
            { style: "cluttered multi-hue gradients behind body text", reason: "Compromises WCAG 2.2 AA readability across slides and documents." },
          ];

  const spatial_and_surface: Record<string, unknown> = {
    base_unit_px: baseUnitPx,
    spacing_scale: {
      "0": "0px",
      "1": `${Math.round(baseUnitPx * 0.5)}px`,
      "2": `${baseUnitPx}px`,
      "3": `${Math.round(baseUnitPx * 1.5)}px`,
      "4": `${baseUnitPx * 2}px`,
      "5": `${baseUnitPx * 3}px`,
      "6": `${baseUnitPx * 4}px`,
      "8": `${baseUnitPx * 6}px`,
      "10": `${baseUnitPx * 8}px`,
      "12": `${baseUnitPx * 12}px`,
    },
    radii: {
      none: "0px",
      card: cardRadius,
      button: buttonRadius,
      table: archetype === "swiss-editorial-specimen" ? "0px" : cardRadius,
      note_callout: cardRadius,
    },
    borders: {
      hairline: `1px solid ${borderHex}`,
      hairline_print: `0.2mm solid ${borderHex}`,
      footer_rule_print: `0.3mm solid ${borderHex}`,
      card_top_accent: `2.5px solid ${primaryHex}`,
      table_total_rule: `2px solid ${primaryHex}`,
      cover_top_bar: `6px solid ${primaryHex}`,
    },
    elevation:
      archetype === "swiss-editorial-specimen"
        ? {
            flat: "none",
            paper_sheet_on_desk: "0 12px 32px rgba(22, 23, 26, 0.08)",
            floating_toolbar: "0 8px 24px rgba(22, 23, 26, 0.12)",
          }
        : {
            flat: "none",
            card_subtle: "0 6px 20px rgba(22, 23, 26, 0.06)",
            floating_toolbar: "0 10px 28px rgba(22, 23, 26, 0.12)",
          },
    grid_web: {
      columns: 12,
      max_width: "1220px",
      gutter: density === "airy" ? "32px" : density === "compact" ? "16px" : "24px",
      outer_margin: density === "airy" ? "40px" : "32px",
    },
    grid_slide_16x9: {
      viewport: "1280x720",
      padding: density === "airy" ? "56px 72px 48px" : density === "compact" ? "36px 48px 32px" : "48px 64px 40px",
      content_max_width: "1120px",
      gutter: "24px",
      max_bullets_per_slide: 4,
      max_words_per_headline: 12,
      max_words_per_bullet: 22,
    },
    presentation_layout: null,
    print_din_5008: {
      standard: "DIN 5008 Form B (ISO 216 A4)",
      page_width_mm: 210.0,
      page_height_mm: 297.0,
      margin_left_mm: 25.0,
      margin_right_mm: 20.0,
      margin_top_header_zone_mm: 45.0,
      margin_bottom_mm: 20.0,
      address_field_mm: { x: 20.0, y: 45.0, width: 85.0, height: 45.0 },
      info_block_mm: { x: 125.0, y: 50.0, max_width: 75.0 },
      fold_marks_from_top_mm: [105.0, 210.0],
      punch_mark_from_top_mm: 148.5,
    },
    breakpoints: { mobile: "480px", tablet: "768px", desktop: "1024px", wide: "1280px" },
    omitted_styles,
    sector_reference: sectorCtx
      ? {
          sector: sectorCtx.sector,
          family: sectorCtx.family,
          scope: sectorCtx.scope,
          coverage: sectorCtx.coverage,
          decent_examples: sectorCtx.pattern.decent,
          is_strong_default: sectorCtx.is_strong_default,
          median_radius_px: sectorCtx.pattern.median_radius_px,
          dark_canvas_share: sectorCtx.pattern.dark_canvas_share,
          top_hues: sectorCtx.top_hues,
          top_fonts: sectorCtx.top_fonts,
          provenance: "derived",
          note: "Statistical benchmark from 701 public DESIGN.md reconstructions; hint only, never measured brand evidence.",
        }
      : null,
  };

  // 6. Component tokens & channel guidelines
  const component_tokens: Record<string, Record<string, unknown>> = {
    button_primary: {
      background: "{color.primary}",
      background_hover: "{color.secondary}",
      text: color_system.approved_pairings[3]?.foreground_hex === bgHex ? "{color.background}" : "{color.text}",
      font_family: "{font.heading}",
      font_weight: 700,
      border_radius: "{layout.borderRadius}",
      padding: "10px 20px",
    },
    button_accent_cta: {
      background: "{color.accent}",
      text: color_system.approved_pairings[4]?.foreground_hex === bgHex ? "{color.background}" : "{color.text}",
      font_family: "{font.heading}",
      font_weight: 700,
      border_radius: "{layout.borderRadius}",
      padding: "12px 22px",
      constraint: "At most one accent CTA per slide or viewport",
    },
    card_specimen: {
      background: "{color.background}",
      border: "1px solid {color.border}",
      border_top: "2.5px solid {color.primary}",
      border_radius: "{layout.borderRadius}",
      padding: "20px 22px",
      shadow: archetype === "swiss-editorial-specimen" ? "none" : "0 6px 20px rgba(22, 23, 26, 0.06)",
    },
    table_technical: {
      header_background: "{color.primary}",
      header_text: "{color.background}",
      header_font: "{font.heading}",
      cell_border_bottom: "1px solid {color.border}",
      numeric_font: "{font.mono}",
      numeric_align: "right",
      total_border_top: "2px solid {color.primary}",
    },
    callout_note: {
      background: "{color.accent}",
      text: color_system.approved_pairings[4]?.foreground_hex === bgHex ? "{color.background}" : "{color.text}",
      font_family: "{font.body}",
      border_radius: "{layout.borderRadius}",
      padding: "12px 16px",
      max_instances_per_page: 1,
    },
  };

  const primarySwatch = color_system.swatches[0];
  const accentSwatch = color_system.swatches[2];
  const textSwatch = color_system.swatches[5];

  const channel_guidelines: Record<string, Record<string, unknown>> = {
    presentations: {
      canvas: `16:9 canvas (${bgHex} primary sheet, ${archetype} archetype)`,
      cover_rule: `Top 6px ${primarySwatch.name} (${primaryHex}) structural rule or dark cover surface (${darkBgHex})`,
      logo_placement: "Top-left slide header with unobstructed 1.0x clearspace",
    },
    print_documents: {
      standard: "DIN 5008 Form B on ISO A4 (210mm × 297mm)",
      color_profile: `ISO Coated v2 CMYK (${primarySwatch.name} ${primarySwatch.cmyk}, ${accentSwatch.name} ${accentSwatch.cmyk}, ${textSwatch.name} ${textSwatch.cmyk})`,
      mandatory_footer: "Legal company name, street address, commercial register, and VAT ID in 7.5pt secondary text",
    },
    web_and_portal: {
      theme_default: isDarkBg
        ? `Dark canvas surface (${bgHex} / ${surfaceHex})${lightPaletteHexes.length ? ` with warm light accent surface (${lightPaletteHexes[0]})` : ""}`
        : `Light editorial surface (${bgHex} / ${surfaceHex})`,
      dark_mode: `Supported via dark_mode_tokens (${darkBgHex} / ${color_system.dark_mode_tokens.surface})`,
    },
    email_signature: {
      layout: `Compact left-aligned HTML table (max width 480px), ${headingFont} bold name in ${textSwatch.hex}, direct contact details in ${color_system.swatches[6].hex}`,
      rules: "Zero promotional banners; zero background images",
    },
  };

  // 7. Identity v2 fields
  const identityV2: CompiledV2Enrichment["identityV2"] = {
    personas: enrichment?.personas ?? [],
    messaging_pillars: enrichment?.messaging_pillars ?? [],
    competitor_positioning: enrichment?.competitor_positioning ?? [],
    voice_profile: normalizeVoiceProfile(enrichment?.voice_profile, identity.tone_of_voice, archetype),
    locale_profile: normalizeLocaleProfile(enrichment?.locale_profile, session),
    company_profile: enrichment?.company_profile ?? null,
    legal: enrichment?.legal ?? null,
  };

  // 8. Visual Grammar & Sonic/Motion
  const grammar = compileGrammar(archetype, enrichment, sectorCtx, bgHex, Boolean(colors.background));
  const sonic_motion = compileSonicMotion(archetype, enrichment);

  // 9. 6-Pillar Completeness Scorecard
  const completeness = computeBrandCompleteness(input, color_system, identityV2);

  return {
    meta,
    identityV2,
    color_system,
    typographyV2: {
      editorial_font,
      font_stacks,
      type_styles,
      typographic_rules,
    },
    logo_guidelines,
    spatial_and_surface,
    grammar,
    sonic_motion,
    component_tokens,
    channel_guidelines,
    completeness,
  };
}
