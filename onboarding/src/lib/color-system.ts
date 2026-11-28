// Pure deterministic color system compiler for markedown.brand/v2.0.
// Zero network or model calls: computes OKLCH tonal ramps, CMYK/Pantone/RAL print
// specifications, WCAG 2.2 pairings, dark-mode tokens, data-viz palettes, and rationing rules.

import { contrast, deltaE00, hexToOklch, hexToRgb, isNeutral, rgbToHex, type RGB } from "./color";
import { oklchToHex } from "./master-brand-v2";

export type ColorSwatchSpec = {
  token_path: string;
  name: string;
  hex: string;
  rgb: string;
  oklch: string;
  cmyk: string;
  pantone: string | null;
  ral: string | null;
  role: string;
  usage_ratio_target: string;
  allowed_contexts: string[];
  forbidden_contexts: string[];
  provenance: string;
};

export type SemanticStatusColors = {
  success: string;
  success_surface: string;
  warning: string;
  warning_text: string;
  warning_surface: string;
  error: string;
  error_surface: string;
  info: string;
  info_surface: string;
  border_default: string;
  border_strong: string;
  focus_ring: string;
};

export type AccessibleColorPairing = {
  pair_name: string;
  foreground_token: string;
  foreground_hex: string;
  background_token: string;
  background_hex: string;
  contrast_ratio: number;
  wcag_rating: "AAA" | "AA" | "AA-Large" | "FAIL";
  approved_usage: string;
};

export type ExtendedColorSystem = {
  swatches: ColorSwatchSpec[];
  tonal_scales: {
    primary: Record<string, string>;
    accent: Record<string, string>;
    neutral: Record<string, string>;
  };
  semantic_status: SemanticStatusColors;
  dark_mode_tokens: Record<string, string>;
  data_visualization_palette: string[];
  approved_pairings: AccessibleColorPairing[];
  color_rationing_rules: string[];
};

export type CompileColorSystemInput = {
  colors: {
    primary: string | null;
    secondary: string | null;
    accent: string | null;
    background: string | null;
    surface: string | null;
    text_primary: string | null;
    text_secondary: string | null;
  };
  border?: string | null;
  borderStatus?: string;
  fieldStatus?: Record<string, string>;
  palette?: Array<{ token: string; name: string | null; value: string; status?: string; print?: Record<string, string> }>;
  printMap?: Record<string, Record<string, string>>;
  darkSet?: Record<string, string>;
  avoidColors?: string[];
};

// Curated Pantone Coated & uncoated paper reference table spanning full hue wheel + neutrals.
const PANTONE_COATED: Array<{ name: string; hex: string }> = [
  { name: "Uncoated Paper White", hex: "#FFFFFF" },
  { name: "Cool Gray 1 C", hex: "#ECEEF0" },
  { name: "Cool Gray 2 C", hex: "#D5DAE0" },
  { name: "Cool Gray 4 C", hex: "#B5BEC8" },
  { name: "Cool Gray 7 C", hex: "#8A94A0" },
  { name: "Pantone 431 C", hex: "#5B6672" },
  { name: "Pantone 432 C", hex: "#333F48" },
  { name: "Pantone 447 C", hex: "#1F2933" },
  { name: "Pantone Black 6 C", hex: "#101820" },
  { name: "Warm Gray 1 C", hex: "#F1EFE9" },
  { name: "Warm Gray 3 C", hex: "#C8C2B8" },
  { name: "Warm Gray 7 C", hex: "#968C83" },
  { name: "Warm Gray 11 C", hex: "#6E6259" },
  { name: "Pantone 2728 C", hex: "#0050D8" },
  { name: "Pantone 287 C", hex: "#003A9B" },
  { name: "Pantone 286 C", hex: "#0033A0" },
  { name: "Pantone 293 C", hex: "#003DA5" },
  { name: "Pantone 285 C", hex: "#0072CE" },
  { name: "Pantone 2995 C", hex: "#00A9E0" },
  { name: "Pantone 2767 C", hex: "#13294B" },
  { name: "Pantone 2736 C", hex: "#3B1FA8" },
  { name: "Pantone 2685 C", hex: "#562583" },
  { name: "Pantone 2597 C", hex: "#660099" },
  { name: "Pantone 219 C", hex: "#DA1884" },
  { name: "Pantone 200 C", hex: "#BA0C2F" },
  { name: "Pantone 186 C", hex: "#C8102E" },
  { name: "Pantone 485 C", hex: "#DA291C" },
  { name: "Pantone 172 C", hex: "#FA4616" },
  { name: "Pantone Orange 021 C", hex: "#FE5000" },
  { name: "Pantone 158 C", hex: "#E87722" },
  { name: "Pantone 137 C", hex: "#FFA300" },
  { name: "Pantone 130 C", hex: "#FFB000" },
  { name: "Pantone 116 C", hex: "#FFCD00" },
  { name: "Pantone 376 C", hex: "#84BD00" },
  { name: "Pantone 355 C", hex: "#009639" },
  { name: "Pantone 348 C", hex: "#00843D" },
  { name: "Pantone 3415 C", hex: "#007A53" },
  { name: "Pantone 3282 C", hex: "#00857C" },
  { name: "Pantone 3135 C", hex: "#00829B" },
  { name: "Pantone 4695 C", hex: "#5C2C16" },
];

// Curated RAL Classic industrial coating standards spanning full hue wheel + neutrals.
const RAL_CLASSIC: Array<{ name: string; hex: string }> = [
  { name: "RAL 9016 (Verkehrsweiß)", hex: "#FFFFFF" },
  { name: "RAL 9003 (Signalweiß)", hex: "#F4F6F9" },
  { name: "RAL 9010 (Reinweiß)", hex: "#F5F3EA" },
  { name: "RAL 9001 (Cremeweiß)", hex: "#ECE6D8" },
  { name: "RAL 7035 (Lichtgrau)", hex: "#D5DAE0" },
  { name: "RAL 7047 (Telegrau 4)", hex: "#C8CCD0" },
  { name: "RAL 7040 (Fenstergrau)", hex: "#5B6672" },
  { name: "RAL 7042 (Verkehrsgrau A)", hex: "#8D9499" },
  { name: "RAL 7016 (Anthrazitgrau)", hex: "#1F2933" },
  { name: "RAL 7021 (Schwarzgrau)", hex: "#23282B" },
  { name: "RAL 9005 (Tiefschwarz)", hex: "#0E0E10" },
  { name: "RAL 5005 (Signalblau)", hex: "#0050D8" },
  { name: "RAL 5002 (Ultramarinblau)", hex: "#003A9B" },
  { name: "RAL 5010 (Enzianblau)", hex: "#0E4C8A" },
  { name: "RAL 5015 (Himmelblau)", hex: "#2271B3" },
  { name: "RAL 5012 (Lichtblau)", hex: "#3B83BD" },
  { name: "RAL 5004 (Schwarzblau)", hex: "#191E28" },
  { name: "RAL 4008 (Signalviolett)", hex: "#844C82" },
  { name: "RAL 4006 (Verkehrspurpur)", hex: "#922B64" },
  { name: "RAL 3020 (Verkehrsrot)", hex: "#CC0605" },
  { name: "RAL 3001 (Signalrot)", hex: "#A52019" },
  { name: "RAL 3003 (Rubinrot)", hex: "#8C1D24" },
  { name: "RAL 2009 (Verkehrsorange)", hex: "#F54021" },
  { name: "RAL 2004 (Reinorange)", hex: "#E75B12" },
  { name: "RAL 2000 (Gelborange)", hex: "#ED760E" },
  { name: "RAL 1003 (Signalgelb)", hex: "#FFB000" },
  { name: "RAL 1023 (Verkehrsgelb)", hex: "#FAD201" },
  { name: "RAL 6018 (Gelbgrün)", hex: "#57A639" },
  { name: "RAL 6032 (Signalgrün)", hex: "#237F52" },
  { name: "RAL 6005 (Moosgrün)", hex: "#114232" },
  { name: "RAL 5021 (Wasserblau)", hex: "#1F6D72" },
  { name: "RAL 8017 (Schokoladenbraun)", hex: "#45322E" },
];

const TONAL_LADDER: Array<[string, number]> = [
  ["50", 0.965],
  ["100", 0.925],
  ["200", 0.855],
  ["300", 0.77],
  ["400", 0.675],
  ["500", 0.585],
  ["600", 0.495],
  ["700", 0.41],
  ["800", 0.325],
  ["900", 0.24],
  ["950", 0.165],
];

const NEUTRAL_LADDER: Array<[string, number]> = [
  ["50", 0.972],
  ["100", 0.942],
  ["200", 0.885],
  ["300", 0.795],
  ["400", 0.665],
  ["500", 0.505],
  ["600", 0.415],
  ["700", 0.345],
  ["800", 0.276],
  ["900", 0.21],
  ["950", 0.155],
];

const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim());
const normHex = (hex: string): string => hex.trim().toUpperCase();
const round = (v: number, digits = 2): number => Math.round(v * 10 ** digits) / 10 ** digits;

export function wcagRating(ratio: number): "AAA" | "AA" | "AA-Large" | "FAIL" {
  if (ratio >= 7.0) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3.0) return "AA-Large";
  return "FAIL";
}

export function hexToRgbString(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map((v) => Math.round(v * 255));
  return `rgb(${r}, ${g}, ${b})`;
}

export function hexToOklchString(hex: string): string {
  const { L, C, h } = hexToOklch(hex);
  const hue = C < 0.0005 ? 0 : h;
  return `oklch(${L.toFixed(3)} ${C.toFixed(3)} ${hue.toFixed(1)})`;
}

/** Deterministic sRGB -> CMYK process equivalent ("C / M / Y / K" 0..100). */
export function hexToCmyk(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const k = 1 - Math.max(r, g, b);
  if (k >= 0.999) return "0 / 0 / 0 / 100";
  const c = Math.round(((1 - r - k) / (1 - k)) * 100);
  const m = Math.round(((1 - g - k) / (1 - k)) * 100);
  const y = Math.round(((1 - b - k) / (1 - k)) * 100);
  const kp = Math.round(k * 100);
  return `${c} / ${m} / ${y} / ${kp}`;
}

/** Nearest curated Pantone Coated reference by CIEDE2000 perceptual distance. */
export function nearestPantone(hex: string): string {
  const upper = normHex(hex);
  let best = PANTONE_COATED[0];
  let bestDe = Infinity;
  for (const ref of PANTONE_COATED) {
    const de = deltaE00(upper, ref.hex);
    if (de < bestDe) {
      bestDe = de;
      best = ref;
    }
  }
  return best.name;
}

/** Nearest curated RAL Classic industrial coating reference by CIEDE2000. */
export function nearestRal(hex: string): string {
  const upper = normHex(hex);
  let best = RAL_CLASSIC[0];
  let bestDe = Infinity;
  for (const ref of RAL_CLASSIC) {
    const de = deltaE00(upper, ref.hex);
    if (de < bestDe) {
      bestDe = de;
      best = ref;
    }
  }
  return best.name;
}

/** Build an OKLCH-calibrated 50–950 tonal scale anchored on `seedHex`. */
export function buildTonalScale(
  seedHex: string,
  opts: { includeZero?: boolean; neutral?: boolean; hueOverride?: number; chromaCap?: number } = {},
): Record<string, string> {
  const upper = normHex(seedHex);
  const seed = hexToOklch(upper);
  const ladder = opts.neutral ? NEUTRAL_LADDER : TONAL_LADDER;
  const hue = opts.hueOverride ?? seed.h;
  const baseChroma = opts.chromaCap !== undefined ? Math.min(seed.C, opts.chromaCap) : seed.C;

  const scale: Record<string, string> = {};
  if (opts.includeZero) scale["0"] = "#FFFFFF";

  for (const [step, targetL] of ladder) {
    // Taper chroma gently at extreme lights/darks to stay crisp inside sRGB
    const chromaFactor = opts.neutral
      ? targetL > 0.94 || targetL < 0.2
        ? 0.5
        : 1
      : targetL > 0.9
        ? 0.35
        : targetL > 0.8
          ? 0.65
          : targetL < 0.22
            ? 0.7
            : 1;
    scale[step] = oklchToHex(targetL, baseChroma * chromaFactor, hue);
  }

  if (!opts.neutral) {
    // Anchor the exact seed hex at its perceptually closest lightness step
    const closest = [...ladder].sort((a, b) => Math.abs(a[1] - seed.L) - Math.abs(b[1] - seed.L))[0][0];
    scale[closest] = upper;
  }
  return scale;
}

function formatDeclaredCmyk(raw?: string): string | null {
  if (!raw) return null;
  const parts = raw
    .split(/[\s/,]+/)
    .map((x) => Number(x.replace(/%$/, "")))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 100);
  if (parts.length !== 4) return null;
  return parts.map((n) => Math.round(n)).join(" / ");
}

function formatDeclaredSpot(prefix: "Pantone" | "RAL", raw?: string): string | null {
  if (!raw?.trim()) return null;
  const cleaned = raw.trim();
  return new RegExp(`^${prefix}\\b`, "i").test(cleaned) ? cleaned : `${prefix} ${cleaned}`;
}

function bestOnColor(fillHex: string, candidates: string[]): { hex: string; ratio: number } {
  const pool = [...new Set([...candidates.filter(isHex).map(normHex), "#FFFFFF", "#1F2933", "#000000"])];
  const scored = pool.map((hex) => ({ hex, ratio: contrast(hex, fillHex) })).sort((a, b) => b.ratio - a.ratio);
  return scored[0];
}

function fitToSurfaceContrast(hex: string, surfaceHex: string, minContrast = 3.0): string {
  const upper = normHex(hex);
  if (contrast(upper, surfaceHex) >= minContrast) return upper;
  const o = hexToOklch(upper);
  const surfaceL = hexToOklch(surfaceHex).L;
  const dir = surfaceL > 0.5 ? -0.02 : 0.02;
  for (let L = o.L + dir; L >= 0.08 && L <= 0.96; L += dir) {
    const candidate = oklchToHex(L, o.C, o.h);
    if (contrast(candidate, surfaceHex) >= minContrast) return candidate;
  }
  return surfaceL > 0.5 ? "#1F2933" : "#FFFFFF";
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex([
    a[0] * (1 - weightB) + b[0] * weightB,
    a[1] * (1 - weightB) + b[1] * weightB,
    a[2] * (1 - weightB) + b[2] * weightB,
  ] as RGB);
}

function defaultSwatchName(role: string, hex: string): string {
  if (role === "background") return hexToOklch(hex).L > 0.96 ? "Paper" : "Canvas";
  if (role === "surface") return "Surface Panel";
  if (role === "text_primary") return hexToOklch(hex).L < 0.35 ? "Graphite Ink" : "Primary Ink";
  if (role === "text_secondary") return "Muted Ink";
  if (role === "divider") return "Hairline Rule";
  const { C, h, L } = hexToOklch(hex);
  if (C < 0.035) return L < 0.35 ? "Charcoal" : L > 0.85 ? "Soft Gray" : "Neutral Slate";
  if (h >= 230 && h < 275) return L < 0.42 ? "Structural Navy" : "Signal Blue";
  if (h >= 195 && h < 230) return "Cerulean";
  if (h >= 145 && h < 195) return "Emerald Teal";
  if (h >= 100 && h < 145) return "Signal Green";
  if (h >= 60 && h < 100) return "Amber";
  if (h >= 30 && h < 60) return "Signal Orange";
  if (h >= 335 || h < 30) return "Signal Red";
  return "Brand Violet";
}

export function compileColorSystem(input: CompileColorSystemInput): ExtendedColorSystem {
  const fs = input.fieldStatus ?? {};
  const palette = input.palette ?? [];
  const printMap = input.printMap ?? {};
  const darkSet = input.darkSet ?? {};
  const avoidColors = (input.avoidColors ?? []).filter(isHex).map(normHex);

  const bgHex = isHex(input.colors.background) ? normHex(input.colors.background) : "#FFFFFF";
  const textHex = isHex(input.colors.text_primary) ? normHex(input.colors.text_primary) : "#1F2933";
  const primaryHex = isHex(input.colors.primary) ? normHex(input.colors.primary) : textHex;
  const primaryOklch = hexToOklch(primaryHex);
  const secondaryHex = isHex(input.colors.secondary)
    ? normHex(input.colors.secondary)
    : oklchToHex(Math.max(0.22, primaryOklch.L - 0.1), primaryOklch.C * 0.88, primaryOklch.h);
  const accentHex = isHex(input.colors.accent) ? normHex(input.colors.accent) : primaryHex;
  const surfaceHex = isHex(input.colors.surface)
    ? normHex(input.colors.surface)
    : mixHex(bgHex, textHex, 0.04);
  const textSecondaryHex = isHex(input.colors.text_secondary)
    ? normHex(input.colors.text_secondary)
    : mixHex(textHex, bgHex, 0.28);

  // Neutral tint derived from background hue (if subtly tinted) else primary hue at ultra-low chroma
  const bgOklch = hexToOklch(bgHex);
  const neutralHue = bgOklch.C >= 0.003 ? bgOklch.h : primaryOklch.h;
  const neutralChroma = bgOklch.C >= 0.003 ? Math.min(bgOklch.C, 0.015) : isNeutral(primaryHex) ? 0.004 : 0.014;

  const primaryScale = buildTonalScale(primaryHex);
  const accentScale = buildTonalScale(accentHex);
  const neutralScale = buildTonalScale(textHex, {
    includeZero: true,
    neutral: true,
    hueOverride: neutralHue,
    chromaCap: neutralChroma,
  });
  // Anchor neutral endpoints to actual brand background/surface/ink where neutral
  if (isNeutral(bgHex) && bgOklch.L > 0.97) neutralScale["0"] = bgHex;
  if (isNeutral(surfaceHex) && hexToOklch(surfaceHex).L > 0.94) neutralScale["50"] = surfaceHex;
  if (isNeutral(textSecondaryHex)) neutralScale["500"] = textSecondaryHex;
  if (isNeutral(textHex) && hexToOklch(textHex).L < 0.35) neutralScale["800"] = textHex;

  const borderHex = isHex(input.border) ? normHex(input.border) : neutralScale["200"];
  if (isNeutral(borderHex) && hexToOklch(borderHex).L > 0.82 && hexToOklch(borderHex).L < 0.93) {
    neutralScale["200"] = borderHex;
  }

  const lookupPrint = (hex: string): Record<string, string> | undefined => {
    const direct = printMap[hex] ?? printMap[hex.toLowerCase()];
    if (direct) return direct;
    const fromPalette = palette.find((p) => isHex(p.value) && deltaE00(normHex(p.value), hex) < 1.5 && p.print)?.print;
    return fromPalette;
  };

  const lookupName = (tokenPath: string, role: string, hex: string): string => {
    const exact = palette.find((p) => p.token === tokenPath && p.name)?.name;
    if (exact) return exact;
    const byHex = palette.find((p) => isHex(p.value) && deltaE00(normHex(p.value), hex) < 1.5 && p.name)?.name;
    if (byHex) return byHex;
    return defaultSwatchName(role, hex);
  };

  const onPrimary = bestOnColor(primaryHex, [bgHex, textHex]);
  const onAccent = bestOnColor(accentHex, [textHex, bgHex]);
  const accentOnBgRatio = round(contrast(accentHex, bgHex), 2);
  const primaryOnBgRatio = round(contrast(primaryHex, bgHex), 2);
  const textOnBgRatio = round(contrast(textHex, bgHex), 2);
  const textOnSurfaceRatio = round(contrast(textHex, surfaceHex), 2);
  const secTextOnBgRatio = round(contrast(textSecondaryHex, bgHex), 2);

  const makeSwatch = (cfg: {
    token_path: string;
    role: string;
    hex: string;
    usage_ratio_target: string;
    allowed_contexts: string[];
    forbidden_contexts: string[];
    provenance: string;
  }): ColorSwatchSpec => {
    const print = lookupPrint(cfg.hex);
    return {
      token_path: cfg.token_path,
      name: lookupName(cfg.token_path, cfg.role, cfg.hex),
      hex: cfg.hex,
      rgb: hexToRgbString(cfg.hex),
      oklch: hexToOklchString(cfg.hex),
      cmyk: formatDeclaredCmyk(print?.cmyk) ?? hexToCmyk(cfg.hex),
      pantone: formatDeclaredSpot("Pantone", print?.pantone) ?? nearestPantone(cfg.hex),
      ral: formatDeclaredSpot("RAL", print?.ral) ?? nearestRal(cfg.hex),
      role: cfg.role,
      usage_ratio_target: cfg.usage_ratio_target,
      allowed_contexts: cfg.allowed_contexts,
      forbidden_contexts: cfg.forbidden_contexts,
      provenance: cfg.provenance,
    };
  };

  const provOf = (field: string, fallback = "derived"): string => {
    const raw = fs[field];
    if (!raw || raw === "not_found") return fallback;
    return raw;
  };

  const swatches: ColorSwatchSpec[] = [
    makeSwatch({
      token_path: "color.primary",
      role: "primary",
      hex: primaryHex,
      usage_ratio_target: "8%",
      allowed_contexts: [
        "H1 and H2 display headings",
        "Primary brand mark and structural accent rules",
        `Table header fills and primary actions (paired with ${onPrimary.hex} at ${round(onPrimary.ratio, 2)}:1 ${wcagRating(onPrimary.ratio)})`,
      ],
      forbidden_contexts: [
        "Long-form running body paragraphs on light backgrounds",
        "Large saturated fills behind dense tables",
        ...(avoidColors.length ? [`Substituting rejected colors (${avoidColors.join(", ")})`] : []),
      ],
      provenance: provOf("visuals.colors.primary", "derived"),
    }),
    makeSwatch({
      token_path: "color.secondary",
      role: "secondary",
      hex: secondaryHex,
      usage_ratio_target: "3%",
      allowed_contexts: [
        "Hover/active states for primary actions",
        "Secondary structural dividers and data visualization series",
      ],
      forbidden_contexts: ["Replacing primary color on primary logo mark"],
      provenance: provOf("visuals.colors.secondary", "oklch_derived"),
    }),
    makeSwatch({
      token_path: "color.accent",
      role: "accent",
      hex: accentHex,
      usage_ratio_target: "≤ 2% (strictly 1 focal element per page)",
      allowed_contexts: [
        "Single focal callout box, critical deadline, or key proof highlight per page/slide",
        `Primary accent CTA fill paired strictly with ${onAccent.hex} text (${round(onAccent.ratio, 2)}:1 ${wcagRating(onAccent.ratio)})`,
      ],
      forbidden_contexts: [
        "Full-bleed slide or document backgrounds",
        ...(accentOnBgRatio < 4.5
          ? [`Text color directly on ${bgHex} background (fails WCAG AA at ${accentOnBgRatio}:1)`]
          : []),
        "Repeated decorative badges on multiple cards",
      ],
      provenance: provOf("visuals.colors.accent", "derived"),
    }),
    makeSwatch({
      token_path: "color.background",
      role: "background",
      hex: bgHex,
      usage_ratio_target: "70%",
      allowed_contexts: [
        "Default A4 print sheet and 16:9 presentation slide canvas",
        "Primary high-contrast backdrop for body copy and data tables",
      ],
      forbidden_contexts: [],
      provenance: provOf("visuals.colors.background", "derived"),
    }),
    makeSwatch({
      token_path: "color.surface",
      role: "surface",
      hex: surfaceHex,
      usage_ratio_target: "10%",
      allowed_contexts: [
        "Elevated specification panels, title blocks, and highlighted comparison columns",
        "Subtle studio backdrops and card containers",
      ],
      forbidden_contexts: [],
      provenance: provOf("visuals.colors.surface", "oklch_derived"),
    }),
    makeSwatch({
      token_path: "color.text",
      role: "text_primary",
      hex: textHex,
      usage_ratio_target: "12%",
      allowed_contexts: [
        `Running body copy and table cell values (${textOnBgRatio}:1 ${wcagRating(textOnBgRatio)} on ${bgHex})`,
        "Monochrome print and high-legibility technical labels",
      ],
      forbidden_contexts: [],
      provenance: provOf("visuals.colors.text_primary", "derived"),
    }),
    makeSwatch({
      token_path: "color.text.secondary",
      role: "text_secondary",
      hex: textSecondaryHex,
      usage_ratio_target: "3%",
      allowed_contexts: [
        `Document metadata, captions, section kickers, and footers (${secTextOnBgRatio}:1 ${wcagRating(secTextOnBgRatio)} on ${bgHex})`,
      ],
      forbidden_contexts: ["Small text over saturated dark brand fills"],
      provenance: provOf("visuals.colors.text_secondary", "derived"),
    }),
    makeSwatch({
      token_path: "color.border",
      role: "divider",
      hex: borderHex,
      usage_ratio_target: "2%",
      allowed_contexts: ["1px / 0.2mm table row rules, card hairlines, and grid dividers"],
      forbidden_contexts: ["Body text or interactive icon foreground color"],
      provenance: input.borderStatus ?? (input.border ? "measured" : "derived"),
    }),
  ];

  // Semantic status colors (WCAG-safe)
  const infoHex = contrast(primaryHex, bgHex) >= 4.5 ? primaryHex : "#0050D8";
  const accentOklch = hexToOklch(accentHex);
  const warningHex = accentOklch.h >= 40 && accentOklch.h <= 95 && accentOklch.C > 0.08 ? accentHex : "#FFB000";
  const semantic_status: SemanticStatusColors = {
    success: "#1E7B4F",
    success_surface: "#E2F3EA",
    warning: warningHex,
    warning_text: "#8C5E00",
    warning_surface: "#FFF8E1",
    error: "#B3261E",
    error_surface: "#FBE4E1",
    info: infoHex,
    info_surface: primaryScale["50"],
    border_default: borderHex,
    border_strong: neutralScale["400"],
    focus_ring: primaryHex,
  };

  // Dark mode tokens: preserve website dark vars when present, else derive cleanly from tonal scales
  const darkBg = isHex(darkSet.background) ? normHex(darkSet.background) : neutralScale["900"];
  const darkSurface = isHex(darkSet.surface) ? normHex(darkSet.surface) : neutralScale["800"];
  const darkSurfaceElevated = neutralScale["700"];
  const darkBorder = isHex(darkSet.border) ? normHex(darkSet.border) : neutralScale["600"];
  const darkTextPrimary = isHex(darkSet["text-primary"]) ? normHex(darkSet["text-primary"]) : "#FFFFFF";
  const darkTextSecondary = isHex(darkSet["text-secondary"]) ? normHex(darkSet["text-secondary"]) : neutralScale["300"];
  const primaryOnDark =
    ["300", "200", "400", "100"].map((k) => primaryScale[k]).find((h) => contrast(h, darkBg) >= 4.5) ??
    fitToSurfaceContrast(primaryHex, darkBg, 4.5);
  const accentOnDark =
    contrast(accentHex, darkBg) >= 4.5
      ? accentHex
      : ["300", "400", "200", "100"].map((k) => accentScale[k]).find((h) => contrast(h, darkBg) >= 4.5) ??
        fitToSurfaceContrast(accentHex, darkBg, 4.5);

  const dark_mode_tokens: Record<string, string> = {
    background: darkBg,
    surface: darkSurface,
    surface_elevated: darkSurfaceElevated,
    border: darkBorder,
    text_primary: darkTextPrimary,
    text_secondary: darkTextSecondary,
    primary_on_dark: primaryOnDark,
    accent_on_dark: accentOnDark,
  };

  // Data visualization palette: ordered distinct hexes reaching >= 3:1 contrast on surface
  const rawSeriesCandidates = [
    primaryHex,
    textHex,
    accentHex,
    secondaryHex,
    textSecondaryHex,
    "#1E7B4F",
    primaryScale["300"],
    ...palette.filter((p) => isHex(p.value) && !isNeutral(p.value)).map((p) => normHex(p.value)),
  ];
  const data_visualization_palette: string[] = [];
  for (const raw of rawSeriesCandidates) {
    if (data_visualization_palette.length >= 7) break;
    const fitted = fitToSurfaceContrast(raw, surfaceHex, 3.0);
    if (avoidColors.some((a) => deltaE00(fitted, a) < 6)) continue;
    if (data_visualization_palette.some((existing) => deltaE00(existing, fitted) < 10)) continue;
    data_visualization_palette.push(fitted);
  }
  if (!data_visualization_palette.length) {
    data_visualization_palette.push(fitToSurfaceContrast(primaryHex, surfaceHex, 3.0));
  }

  // Approved WCAG 2.2 pairings
  const pairSpec = (
    pair_name: string,
    foreground_token: string,
    foreground_hex: string,
    background_token: string,
    background_hex: string,
    approved_usage: string,
  ): AccessibleColorPairing => {
    const ratio = round(contrast(foreground_hex, background_hex), 2);
    return {
      pair_name,
      foreground_token,
      foreground_hex,
      background_token,
      background_hex,
      contrast_ratio: ratio,
      wcag_rating: wcagRating(ratio),
      approved_usage,
    };
  };

  const approved_pairings: AccessibleColorPairing[] = [
    pairSpec(
      `${swatches[5].name} on ${swatches[3].name}`,
      "color.text",
      textHex,
      "color.background",
      bgHex,
      "All body copy, commercial line items, technical specifications, and printed prose",
    ),
    pairSpec(
      `${swatches[5].name} on ${swatches[4].name}`,
      "color.text",
      textHex,
      "color.surface",
      surfaceHex,
      "Specification panels, highlighted comparison columns, and card surfaces",
    ),
    pairSpec(
      `${swatches[0].name} on ${swatches[3].name}`,
      "color.primary",
      primaryHex,
      "color.background",
      bgHex,
      primaryOnBgRatio >= 4.5
        ? "H1/H2 headings, KPI headline numerals, and interactive links"
        : "Large display headings (≥ 24px / 18.66px bold) and structural borders only",
    ),
    pairSpec(
      `${onPrimary.hex === bgHex ? swatches[3].name : onPrimary.hex} on ${swatches[0].name}`,
      onPrimary.hex === bgHex ? "color.background" : "color.text",
      onPrimary.hex,
      "color.primary",
      primaryHex,
      "Table headers, primary buttons, and dark brand divider slides",
    ),
    pairSpec(
      `${onAccent.hex === textHex ? swatches[5].name : onAccent.hex} on ${swatches[2].name}`,
      onAccent.hex === textHex ? "color.text" : "color.background",
      onAccent.hex,
      "color.accent",
      accentHex,
      "Single per-page focal notice, critical highlight, and accent CTA label",
    ),
    pairSpec(
      `${swatches[6].name} on ${swatches[3].name}`,
      "color.text.secondary",
      textSecondaryHex,
      "color.background",
      bgHex,
      "Document metadata, footers, captions, and section kickers",
    ),
    pairSpec(
      `${swatches[2].name} on Dark Surface`,
      "color.accent",
      accentOnDark,
      "dark_mode.surface",
      darkSurface,
      "Dark-mode slide callouts and high-salience telemetry indicators",
    ),
  ];

  // Concrete rationing & contrast guardrails
  const color_rationing_rules: string[] = [
    `${swatches[3].name} (${bgHex}) and ${swatches[4].name} (${surfaceHex}) must occupy 75–80% of every slide and document.`,
    `${swatches[0].name} (${primaryHex}) is reserved for headings, the logo mark, table headers, and structural rules (~8% area); never set dense body paragraphs in primary color.`,
    `${swatches[2].name} (${accentHex}) marks strictly ONE focal item per page or slide (≤ 2% area).`,
  ];

  if (accentOnBgRatio < 4.5) {
    color_rationing_rules.push(
      `Never use ${swatches[2].name} (${accentHex}) as text color on ${bgHex} (fails WCAG AA at ${accentOnBgRatio}:1); pair ${onAccent.hex} text on an ${accentHex} fill (${round(onAccent.ratio, 2)}:1 ${wcagRating(onAccent.ratio)}) or use ${semantic_status.warning_text} on ${semantic_status.warning_surface}.`,
    );
  }
  if (primaryOnBgRatio < 4.5) {
    color_rationing_rules.push(
      `${swatches[0].name} (${primaryHex}) reaches ${primaryOnBgRatio}:1 on ${bgHex} (below 4.5:1 for small text); reserve it for large headings, graphic rules, or fills with ${onPrimary.hex} text (${round(onPrimary.ratio, 2)}:1).`,
    );
  }
  for (const banned of avoidColors) {
    color_rationing_rules.push(`Maintain ≥ 10.0 ΔE00 perceptual distance from rejected color ${banned}.`);
  }

  return {
    swatches,
    tonal_scales: {
      primary: primaryScale,
      accent: accentScale,
      neutral: neutralScale,
    },
    semantic_status,
    dark_mode_tokens,
    data_visualization_palette,
    approved_pairings,
    color_rationing_rules,
  };
}
