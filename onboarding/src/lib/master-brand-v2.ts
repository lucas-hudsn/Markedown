// master_brand.json v2: a projection of today's export (master-brand.ts) onto the richer format in
// research/spark/schema/master_brand.v2.schema.json.
//
// What stays true from v1:
//   - No model writes a value. Everything here is copied from v1 or computed by a fixed rule in RULES.
//   - Every token says how it got there: confirmed, declared, measured (brand facts), derived (computed
//     from the brand's own values by a named rule) or defaulted (no brand evidence, a stated fallback).
//   - A v1 status the v2 enum has no word for (css_variable, picked_by_model, guide_text, palette_order ...)
//     is mapped to the nearest honest one and kept verbatim under $extensions["app.markedown.v1"].
//   - Nothing is invented to look complete: no secondary colour, no error red, no stand-in typeface,
//     no spacing scale. Where the schema demands a value v1 does not have, the fallback is the brand's
//     own nearest value or a published default, marked as such, and listed in onboarding.v2_changes.
//
// toV2 is pure: no I/O, no clock. Constants taken from the DesignSpecs corpus are not used here.

import { contrast, deltaE00, hexToOklch, hexToRgb, isNeutral, rgbToHex, type RGB } from "./color";
import { buildMasterBrand } from "./master-brand";
import { scanLogo } from "./logo-choice";
import { loadMeasurement } from "./store";
import type { Session, Token } from "./types";

type V1 = Awaited<ReturnType<typeof buildMasterBrand>>;
type Onboarding = Extract<V1, { onboarding: unknown }>["onboarding"];
export type V2Options = {
  /** Leaves out per-token evidence lists, alternatives and the tonal ramps (steps that are used become plain values). */
  compact?: boolean;
  /** Median left margin of the uploaded PDFs that have text pages, in pt, and how many PDFs it comes from. Set by buildMasterBrandV2. */
  margin?: { pt: number; files: number };
};

type Status = "confirmed" | "declared" | "measured" | "derived" | "defaulted";
type TextStatus = Status | "not_found";
type Prov = { status: Status; rule?: string; from?: string[]; note?: string; [k: string]: unknown };
type Tok = { $type: string; $value: unknown; $description?: string; $extensions: Record<string, unknown> };
type Node = Record<string, unknown>;

const NS = "app.markedown";
const NS_V1 = "app.markedown.v1"; // what v1 said in its own words, where the v2 vocabulary is narrower

/** Every derivation used in this file, by id. Only the ones a file really uses are written into it. */
const RULES: Record<string, string> = {
  "ramp.oklch.v1": "Tonal ramp: keep the seed's OKLCH hue, walk a fixed lightness ladder (0.975 … 0.26), chroma = min(seed chroma, sRGB gamut limit); the step nearest the seed is the seed itself.",
  "neutral.tint.v1": "Neutral ramp: same ladder; hue and chroma of the brand's own background if its chroma is at least 0.003, else the primary's hue at chroma 0.008; a brand without any hue gets plain greys.",
  "on-color.own-first.v1": "Text colour on a fill: the brand's own text, background or surface colour with the highest WCAG 2.x contrast if that reaches 4.5:1, else black or white, whichever contrasts more. Under 4.5:1 the pair is flagged for large text only; the fill is never changed.",
  "role.primary.palette-order.v1": "No primary colour was settled in the sources: the first declared colour with a hue, in the order the brand lists them. The value is the brand's, the role is a guess.",
  "role.primary.repeat-text.v1": "No colour with a hue in the sources: the primary repeats the text colour. No brand colour is invented.",
  "role.secondary.palette-order.v1": "Secondary: a colour the brand names as secondary; else the declared colour with a hue listed right after the primary.",
  "role.secondary.repeat-primary.v1": "No secondary colour in the sources: repeats the primary.",
  "role.accent.repeat-primary.v1": "No accent colour in the sources: repeats the primary.",
  "role.surface.repeat-background.v1": "No second light neutral in the sources: the surface repeats the background.",
  "role.muted.mix-toward-background.v1": "No second text colour in the sources: the text colour mixed towards the background in steps of 5 %, as far as 4.5:1 against the background allows.",
  "role.default.paper-ink.v1": "No text or background colour in the sources: white paper and black ink; if only one of the two is known, the other is black or white, whichever contrasts more with it.",
  "role.outline.contrast.v1": "Outline: the neutral-ramp step closest to the background that reaches 3:1 on background and surface (WCAG 1.4.11).",
  "role.outline-variant.v1": "Hairline: neutral-ramp step 200 on a light page, 800 on a dark one (decorative, no contrast requirement).",
  "role.container.next-neutral.v1": "Tinted panel: a light neutral of the brand's palette (OKLCH lightness above 0.9, chroma below 0.02) that is neither background nor surface.",
  "role.container.repeat-surface.v1": "No tinted panel colour for this theme: repeats the surface.",
  "role.status.hue-match.v1": "Success: a palette colour not bound to another role whose OKLCH hue lies between 130 and 160 degrees (chroma above 0.08). The value is the brand's, the role is a guess.",
  "chart.categorical.v1": "Chart series: primary, accent, then palette colours (OKLCH chroma at least 0.05) that reach 3:1 on the chart surface, farthest-first by OKLab distance; remaining slots take colours moved along their own hue (lightness steps of 0.01) until they reach 3:1. Stops at 6 or when the next colour is closer than 0.08 to one already chosen. A brand with one colour gets one series.",
  "style.model-pick.v1": "Style and density: a local vision model looked at the front page and the cover pages and picked from fixed lists; they count only where its density matches the density code measured (text area over page area). Not confirmed by a person.",
  "unit.to-px.v1": "Sizes given in pt or rem are written in px at 96 dpi (1 pt = 4/3 px, 1 rem = 16 px); the source value is kept in `original`.",
  "type.ratio-fit.v1": "Small text: fit the geometric step of the known sizes, snap it to the nearest classic ratio (1.125 1.2 1.25 1.333 1.414 1.5 1.618), divide the body size by it and round to 0.5 px. With fewer than two sizes: 1.2, the factor CSS 2.1 suggests between adjacent sizes.",
  "type.level.geometric.v1": "A level the sources do not give continues the geometric step of the levels they do give: h2 = √(h1 × body), h1 = h2² ÷ body, body = h2² ÷ h1; rounded to 0.5 px.",
  "type.html-default.v1": "No size in the sources: the HTML standard's default style sheet (body 16 px, h1 2 em, h2 1.5 em).",
  "type.css-initial.v1": "A sub-value of a text style the sources do not give takes the CSS initial value: font-weight 400, letter-spacing 0, line-height 'normal' written as 1.2 (the upper end CSS 2.1 recommends).",
  "slide.scale.v1": "Slide type = document type × k, k = max(1, 24 px ÷ large body size); canvas 1280 × 720 px (= 960 × 540 pt, so pt = px × 0.75).",
  "document.heading-shift.v1": "A type scale with five or more heading levels is a screen scale: A4 documents use it two levels down (document h1 = level 3).",
  "document.heading-direct.v1": "Fewer than five heading levels are known: documents use them as they are.",
  "print.px-to-pt.v1": "Print: pt = px × 0.75 (96 dpi). DTCG dimensions allow px and rem only, so the value stays px and the pt value is kept in `original`.",
  "font.mono.fallback-body.v1": "No monospace face found: numbers and code use the body family.",
  "font.repeat-other.v1": "Only one of the heading and body typefaces was found: the other repeats it.",
  "font.default.generic.v1": "No typeface in the sources: the reader's own sans-serif (CSS generic family). Not a brand typeface.",
  "font.class.from-name.v1": "Fallback class of a typeface, read from its own name (Sans, Serif, Mono); a name that does not say gets no generic fallback.",
  "radius.scale.half-double.v1": "Radius scale around the brand's corner radius: small = half, large = double, none = 0, full = 999 px.",
  "generator.default.v1": "No evidence: the value the generation engine falls back to today (radius 8 px, minimal-technical, balanced, slide padding 48 × 64 px, 20 mm page margin), written down so it is visible and can be overridden.",
  "component.role-binding.v1": "Component part bound to the role of the same meaning: slide and document on background, card on surface, table header on the tinted panel, button on primary, chart on surface.",
  "component.hairline.v1": "Rules and frames: a 1 px solid line in the hairline colour.",
  "theme.dark.primary-surface.v1": "Dark theme when the sources show none: the generation engine's dark slide, primary as background and its text colour on top; panels one ramp step darker; muted text the first of ramp steps 200, 100, 50 that reaches 4.5:1, else the text colour.",
  "tagline.website-headline.v1": "Tagline: a stated tagline, else the largest headline on the company website.",
  "summary.model.v1": "Company summary written by the local model from web research. The only model-written text in the file.",
};

// ------------------------------------------------------------------------------------ small helpers

const round = (v: number, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;
const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);
const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toUpperCase() === b.toUpperCase();
const keyOf = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const alias = (path: string) => `{${path}}`;
const colorValue = (hex: string) => ({ colorSpace: "srgb", components: hexToRgb(hex).map((c) => round(c, 4)), hex: hex.toUpperCase() });
const dim = (value: number) => ({ value: round(value), unit: "px" });
const px = (value: number) => `${round(value)}px`;
/** Drops keys without a value, so a provenance block never carries `"evidence": undefined`. */
const clean = <T extends Record<string, unknown>>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as T;

function tok(type: string, value: unknown, prov: Prov, description?: string, v1?: Record<string, unknown>): Tok {
  return { $type: type, $value: value, ...(description ? { $description: description } : {}), $extensions: { [NS]: clean(prov), ...(v1 ? { [NS_V1]: clean(v1) } : {}) } };
}

const isTok = (n: unknown): n is Tok => !!n && typeof n === "object" && "$value" in n;
const getNode = (tree: Node, path: string): unknown => path.split(".").reduce<unknown>((n, k) => (n && typeof n === "object" ? (n as Node)[k] : undefined), tree);

/** Follows aliases through the given trees (a mode's overrides first, then the base) to a real value. */
function resolveValue(path: string, trees: Node[]): unknown {
  const seen = new Set<string>();
  for (let p = path; !seen.has(p); ) {
    seen.add(p);
    const node = trees.map((t) => getNode(t, p)).find(isTok);
    if (!node) return undefined;
    if (typeof node.$value !== "string" || !/^\{.+\}$/.test(node.$value)) return node.$value;
    p = node.$value.slice(1, -1);
  }
  return undefined;
}
const hexAt = (path: string, trees: Node[]): string | null => (resolveValue(path, trees) as { hex?: string } | undefined)?.hex ?? null;

function* walkTokens(node: unknown, path = ""): Generator<[string, Tok]> {
  if (isTok(node)) yield [path, node];
  else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) if (!k.startsWith("$")) yield* walkTokens(v, path ? `${path}.${k}` : k);
}
const provOf = (t: Tok) => t.$extensions[NS] as Prov;

// ------------------------------------------------------------------------------------ colour maths

const LADDER: [string, number][] = [["50", 0.975], ["100", 0.94], ["200", 0.885], ["300", 0.82], ["400", 0.74], ["500", 0.66], ["600", 0.58], ["700", 0.5], ["800", 0.42], ["900", 0.34], ["950", 0.26]];

function oklchToLinear(L: number, C: number, h: number): RGB {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** OKLCH to sRGB. A colour outside the gamut loses chroma (bisection), never hue or lightness. */
export function oklchToHex(L: number, C: number, h: number): string {
  const inGamut = (c: number) => oklchToLinear(L, c, h).every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  let chroma = C;
  if (!inGamut(chroma)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(mid)) lo = mid;
      else hi = mid;
    }
    chroma = lo;
  }
  const gamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  return rgbToHex(oklchToLinear(L, chroma, h).map((v) => gamma(Math.min(1, Math.max(0, v)))) as RGB);
}

/** Distance in OKLab: how different two colours look, hue included. */
function okDistance(a: string, b: string): number {
  const [p, q] = [a, b].map((hex) => {
    const { L, C, h } = hexToOklch(hex);
    return [L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)];
  });
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

type Ramp = { steps: Record<string, string>; anchor: string | null };
function ramp(seed: string, o: { anchor?: boolean; hue?: number; chroma?: number } = {}): Ramp {
  const s = hexToOklch(seed);
  const steps = Object.fromEntries(LADDER.map(([k, L]) => [k, oklchToHex(L, o.chroma ?? s.C, o.hue ?? s.h)]));
  if (o.anchor === false) return { steps, anchor: null };
  const anchor = [...LADDER].sort((a, b) => Math.abs(a[1] - s.L) - Math.abs(b[1] - s.L))[0][0];
  steps[anchor] = seed.toUpperCase();
  return { steps, anchor };
}

/** v1's rule for text on a fill (master-brand.ts `onColor`), kept identical so the two exports never disagree. */
function onColor(fill: string, own: string[]): string {
  const best = (list: string[]) => list.map((hex) => ({ hex, ratio: contrast(hex, fill) })).sort((a, b) => b.ratio - a.ratio)[0];
  const mine = own.length ? best(own) : null;
  return (mine && mine.ratio >= 4.5 ? mine : best(["#FFFFFF", "#000000"])).hex;
}

/** v1's rule for a second text colour (master-brand.ts `mutedText`). */
function mutedText(text: string, background: string): string {
  const a = hexToRgb(text);
  const b = hexToRgb(background);
  for (const share of [0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.05]) {
    const hex = rgbToHex(a.map((v, i) => v * (1 - share) + b[i] * share) as RGB);
    if (contrast(hex, background) >= 4.5) return hex;
  }
  return text;
}

/** The contrast block of a provenance entry. Pass flags come from the unrounded ratio. */
function contrastOf(fg: string, bg: string, against: string) {
  const ratio = contrast(fg, bg);
  return { against, wcag: round(ratio), passes_4_5: ratio >= 4.5, passes_3: ratio >= 3 };
}

// ------------------------------------------------------------------------------------ v1 status → v2 status

/** The nearest honest v2 status for a v1 field status. `v1` is set when the v2 word says less than v1 did. */
function mapStatus(s: string | undefined, leader?: Token): { status: Status | null; extra: Partial<Prov>; v1?: string } {
  switch (s) {
    case "confirmed":
      return { status: "confirmed", extra: {} };
    case "flexible": // the owner said both candidates are fine
      return { status: "confirmed", extra: { flexible: true } };
    case "declared":
    case "measured":
      return { status: s, extra: {} };
    case "website_headline":
      return { status: "measured", extra: { rule: "tagline.website-headline.v1" }, v1: s };
    case "palette_order": // the value is declared, its role is assumed
      return { status: "derived", extra: { rule: "role.secondary.palette-order.v1", role_assumed: true, needs_confirmation: true }, v1: s };
    case "open_question": // the sources disagree; the value is the current leader with its own standing
      return { status: leader?.declared ? "declared" : "measured", extra: { needs_confirmation: true }, v1: s };
    case "css_variable": // the website's stylesheet names it: read by code, a hint and not a brand statement
      return { status: "measured", extra: { needs_confirmation: true, note: "Named by a variable in the website's stylesheet; a hint, not a statement of the brand." }, v1: s };
    case "picked_by_model": // code cropped it, a local vision model chose among the crops
      return { status: "measured", extra: { needs_confirmation: true, note: "Cropped by code; a local vision model chose it among the candidates. Not confirmed by a person." }, v1: s };
    case "social_profile": // counted in the pictures of a social profile's posts and seen nowhere else
      return { status: "measured", extra: { needs_confirmation: true, note: "Counted in the pictures of an Instagram profile: approximate." }, v1: s };
    case "guide_text": // words copied from a guide by code; a model only pointed at them
      return { status: "declared", extra: { needs_confirmation: true, note: "Copied word for word from a brand guide by code; a local model only pointed at the sentence." }, v1: s };
    case "derived":
      return { status: "derived", extra: {} };
    default:
      return { status: null, extra: {} };
  }
}

/** What the session knows about a token: how sure, from how many sources, who confirmed it. */
function tokenFacts(t: Token | undefined, compact: boolean, lists = true): Partial<Prov> {
  if (!t) return {};
  const sources = new Set((t.score_breakdown[0]?.sources ?? []).map((s) => s.replace(/ p\.\d+$/, ""))).size;
  const others = t.score_breakdown.slice(1, 4).map((c) => ({ value: c.value, share: round(c.share, 4), declared: c.declared }));
  return clean({
    confidence: round(Math.min(1, Math.max(0, t.confidence)), 4),
    sources,
    evidence: lists && !compact && t.evidence.length ? t.evidence.slice(0, 5) : undefined,
    alternatives: lists && !compact && others.length ? others : undefined,
    flexible: t.status === "flexible" ? true : undefined,
    needs_confirmation: t.status === "question" || t.status === "conflict" ? true : undefined,
    confirmed_by: t.confirmed_by,
    confirmed_at: t.confirmed_at,
  });
}

// ------------------------------------------------------------------------------------ tier 1: the brand's colours

type Palette = { group: Record<string, Tok>; hex: Record<string, string>; byToken: Record<string, string>; print: Record<string, unknown> };

/** Print notations as the schema wants them (CMYK as four numbers, one spot name); v1's wording is kept beside it. */
function printOf(systems: Record<string, string> | undefined) {
  if (!systems) return {};
  const cmyk = (systems.cmyk ?? "").split("/").map(Number);
  // one spot name, the system written in front of it once: "PANTONE 2728 C", "HKS 43", "RAL 5002"
  const system = (["pantone", "hks", "ral", "ncs"] as const).find((k) => systems[k]);
  const named = system ? `${system.toUpperCase()} ${systems[system].replace(new RegExp(`^${system}\\s*`, "i"), "")}` : undefined;
  const hasCmyk = cmyk.length === 4 && cmyk.every((n) => Number.isFinite(n) && n >= 0 && n <= 100);
  const written = !!named || hasCmyk; // printed in the source; an ink name alone was read from the file's colour space
  if (!written && !systems.spot_ink) return { v1: { print: systems } };
  return { print: clean({ cmyk: hasCmyk ? cmyk : undefined, spot: named ?? systems.spot_ink, status: written ? "declared" : "measured" }), v1: { print: systems } };
}

function brandPalette(ob: Onboarding | null, session: Session, compact: boolean): Palette {
  const out: Palette = { group: {}, hex: {}, byToken: {}, print: {} };
  // v1's palette; without the onboarding block, the same list straight from the session
  const entries =
    ob?.palette ??
    session.tokens
      .filter((t) => t.$type === "color" && t.status !== "accident")
      .map((t) => ({ token: t.path, name: t.name ?? null, value: t.value, status: t.status === "derived" ? (t.declared ? "declared" : "measured") : t.status }));
  const names = entries.map((e) => e.name);
  for (const e of entries) {
    if (!isHex(e.value)) continue;
    const t = session.tokens.find((x) => x.path === e.token && x.status !== "accident");
    // the brand's own name when it is unambiguous, else the token's path
    let key = (e.name && names.filter((n) => n === e.name).length === 1 && keyOf(e.name)) || keyOf(e.token.replace(/^color\./, "")) || "colour";
    for (let n = 2; out.group[key]; n++) key = `${key.replace(/-\d+$/, "")}-${n}`;
    const status: Status = e.status === "confirmed" || e.status === "flexible" ? "confirmed" : e.status === "declared" || e.status === "measured" ? e.status : t?.declared ? "declared" : "measured";
    const p = printOf((e as { print?: Record<string, string> }).print);
    out.group[key] = tok("color", colorValue(e.value), { status, ...tokenFacts(t, compact), name: e.name ?? undefined, v1_path: e.token, print: p.print }, e.name ?? undefined, p.v1);
    out.hex[key] = e.value.toUpperCase();
    out.byToken[e.token] = key;
    if (p.print) out.print[`color.brand.${key}`] = p.print;
  }
  return out;
}

// ------------------------------------------------------------------------------------ tier 2: colour roles

type RoleName = "primary" | "secondary" | "accent" | "background" | "surface" | "on-surface" | "on-surface-variant";
type FlatColor = "primary" | "secondary" | "accent" | "background" | "surface" | "text_primary" | "text_secondary";
/** A role's value with how it got there. `target` is the token it points at, when it is not a value of its own. */
type Role = { hex: string; prov: Prov; target?: string; v1?: string };
type Change = { field: string; v1_value: unknown; v1_status: string | null; value: unknown; status: string; rule?: string; note?: string };

const ROLES: { role: RoleName; flat: FlatColor; token: string; label: string }[] = [
  { role: "background", flat: "background", token: "color.background", label: "Page and slide background" },
  { role: "on-surface", flat: "text_primary", token: "color.text", label: "Body and heading text" },
  { role: "surface", flat: "surface", token: "color.surface", label: "Cards and panels" },
  { role: "primary", flat: "primary", token: "color.primary", label: "Main brand and action colour" },
  { role: "secondary", flat: "secondary", token: "color.secondary", label: "Second brand colour" },
  { role: "accent", flat: "accent", token: "color.accent", label: "Highlight and call-to-action colour" },
  { role: "on-surface-variant", flat: "text_secondary", token: "", label: "Muted, secondary text" },
];

/** v1 marks these fields "derived" with a sentence; this is the same rule under an id, and what it reads. */
const V1_DERIVED: Record<string, { rule: string; from: string[]; repeats?: string }> = {
  secondary: { rule: "role.secondary.repeat-primary.v1", from: ["color.role.primary"], repeats: "color.role.primary" },
  accent: { rule: "role.accent.repeat-primary.v1", from: ["color.role.primary"], repeats: "color.role.primary" },
  surface: { rule: "role.surface.repeat-background.v1", from: ["color.role.background"], repeats: "color.role.background" },
  text_secondary: { rule: "role.muted.mix-toward-background.v1", from: ["color.role.on-surface", "color.role.background"] },
};

/** The seven contract colours, never empty: v1's value with its status, else a fallback that is named as one. */
function resolveRoles(v1: V1, ob: Onboarding | null, session: Session, palette: Palette, compact: boolean, changes: Change[]): Record<RoleName, Role> {
  const fs = (ob?.field_status ?? {}) as Record<string, string>;
  const brandPath = (hex: string, token?: string) => {
    const own = token ? palette.byToken[token] : undefined;
    const key = own && same(palette.hex[own], hex) ? own : Object.keys(palette.hex).find((k) => same(palette.hex[k], hex));
    return key ? `color.brand.${key}` : undefined;
  };
  const fromV1 = (r: (typeof ROLES)[number]): Role | null => {
    const hex = v1.visuals.colors[r.flat];
    if (!isHex(hex)) return null;
    const v1s = fs[`visuals.colors.${r.flat}`];
    if (v1s === "derived" && V1_DERIVED[r.flat]) {
      const d = V1_DERIVED[r.flat];
      return { hex, prov: { status: "derived", rule: d.rule, from: d.from, note: ob?.derived?.[`visuals.colors.${r.flat}`] }, target: d.repeats };
    }
    const t = session.tokens.find((x) => x.$type === "color" && x.status !== "accident" && same(x.value, hex) && (x.path === r.token || v1s === "palette_order"));
    const m = mapStatus(v1s, t);
    const target = brandPath(hex, t?.path ?? r.token);
    return {
      hex,
      // evidence and runners-up sit on the brand colour the role points at; they are repeated here only when there is none
      prov: { status: m.status ?? "measured", ...tokenFacts(t, compact, !target), ...m.extra, ...(m.status === "derived" && target ? { from: [target] } : {}), ...(m.status ? {} : { note: "v1 gave this value without a status." }) },
      target,
      v1: m.v1,
    };
  };
  const got = Object.fromEntries(ROLES.map((r) => [r.role, fromV1(r)])) as Record<RoleName, Role | null>;
  const filled = (role: RoleName, value: Role): Role => {
    const flat = ROLES.find((r) => r.role === role)!.flat;
    changes.push({ field: `visuals.colors.${flat}`, v1_value: v1.visuals.colors[flat] ?? null, v1_status: fs[`visuals.colors.${flat}`] ?? null, value: value.hex, status: value.prov.status, rule: value.prov.rule });
    return value;
  };
  const blackOrWhite = (against: string) => onColor(against, []);
  // a value computed only from fallbacks is itself a fallback; "derived" is kept for what rests on something of the brand's
  const rests = (...on: Role[]): Status => (on.every((r) => r.prov.status === "defaulted") ? "defaulted" : "derived");

  const text = got["on-surface"];
  const background =
    got.background ??
    filled("background", { hex: text ? blackOrWhite(text.hex) : "#FFFFFF", prov: { status: "defaulted", rule: "role.default.paper-ink.v1", needs_confirmation: true } });
  const onSurface =
    text ??
    filled(
      "on-surface",
      got.background
        ? { hex: blackOrWhite(background.hex), prov: { status: "derived", rule: "on-color.own-first.v1", from: ["color.role.background"], needs_confirmation: true } }
        : { hex: "#000000", prov: { status: "defaulted", rule: "role.default.paper-ink.v1", needs_confirmation: true } },
    );
  const surface = got.surface ?? filled("surface", { hex: background.hex, prov: { status: rests(background), rule: "role.surface.repeat-background.v1", from: ["color.role.background"] }, target: "color.role.background" });
  // A primary nobody settled: the brand's first declared colour with a hue, else its text colour. Never a stock colour.
  const firstHue = Object.entries(palette.group).find(([k, t]) => !isNeutral(palette.hex[k]) && ["declared", "confirmed"].includes(provOf(t).status));
  const primary =
    got.primary ??
    filled(
      "primary",
      firstHue
        ? { hex: palette.hex[firstHue[0]], prov: { status: "derived", rule: "role.primary.palette-order.v1", from: [`color.brand.${firstHue[0]}`], role_assumed: true, needs_confirmation: true }, target: `color.brand.${firstHue[0]}` }
        : { hex: onSurface.hex, prov: { status: rests(onSurface), rule: "role.primary.repeat-text.v1", from: ["color.role.on-surface"], needs_confirmation: true }, target: "color.role.on-surface" },
    );
  const repeatPrimary = (role: "secondary" | "accent"): Role => ({ hex: primary.hex, prov: { status: rests(primary), rule: `role.${role}.repeat-primary.v1`, from: ["color.role.primary"] }, target: "color.role.primary" });
  const muted =
    got["on-surface-variant"] ??
    filled("on-surface-variant", { hex: mutedText(onSurface.hex, background.hex), prov: { status: rests(onSurface, background), rule: "role.muted.mix-toward-background.v1", from: ["color.role.on-surface", "color.role.background"] } });
  return {
    background,
    "on-surface": onSurface,
    surface,
    primary,
    secondary: got.secondary ?? filled("secondary", repeatPrimary("secondary")),
    accent: got.accent ?? filled("accent", repeatPrimary("accent")),
    "on-surface-variant": muted,
  };
}

/** Everything about the base colours the later steps need: hex per role, the ramps, which way "towards the page" is. */
type Colors = { hex: Record<string, string>; ramps: Record<string, Ramp & { seed: string; rule: string }>; darkPage: boolean; compact: boolean; palette: Palette; chart: string[] };

/** A step of a ramp: an alias while ramps are written out, the plain value in the compact form. */
function rampStep(c: Colors, name: string, step: string): { value: unknown; from: string[]; hex: string } {
  const r = c.ramps[name];
  return c.compact ? { value: colorValue(r.steps[step]), from: [r.seed], hex: r.steps[step] } : { value: alias(`color.ramp.${name}.${step}`), from: [`color.ramp.${name}`], hex: r.steps[step] };
}

/** The neutral step nearest the page that reaches `min` on every given backdrop; the far end if none does. */
function neutralStep(c: Colors, backdrops: string[], min: number, darkPage = c.darkPage): string {
  const order = (darkPage ? [...LADDER].reverse() : LADDER).map(([k]) => k);
  return order.find((k) => backdrops.every((b) => contrast(c.ramps.neutral.steps[k], b) >= min)) ?? order[order.length - 1];
}

function onToken(fill: string, fillHex: string, own: { path: string; hex: string }[], given?: string | null): { token: Tok; hex: string } {
  const hex = isHex(given) ? given : onColor(fillHex, own.map((o) => o.hex));
  const mine = own.find((o) => same(o.hex, hex));
  const c = contrastOf(hex, fillHex, fill);
  const flag = c.passes_4_5 ? {} : { needs_confirmation: true, note: "No allowed colour reaches 4.5:1 on this fill: use it for large text (24 px and up, or 18.66 px bold) and graphics only." };
  return { token: tok("color", mine ? alias(mine.path) : colorValue(hex), { status: "derived", rule: "on-color.own-first.v1", from: [fill], contrast: c, ...flag }), hex };
}

type Series = { hex: string; from: string; native: boolean };

/** A colour moved along its own hue until it reaches 3:1 on the surface: darker on a light one, lighter on a dark one. */
function fitToSurface(hex: string, surface: string): string | null {
  if (contrast(hex, surface) >= 3) return hex.toUpperCase();
  const o = hexToOklch(hex);
  const step = hexToOklch(surface).L < 0.5 ? 0.01 : -0.01;
  for (let L = o.L; L >= 0 && L <= 1; L += step) {
    const moved = oklchToHex(L, o.C, o.h);
    if (contrast(moved, surface) >= 3) return moved;
  }
  return null;
}

/** Chart colours from the brand's own palette, each at 3:1 or more on the chart surface. One colour gives one series. */
function chartSeries(c: Colors, surface: string): Series[] {
  const pool = [
    { from: "color.role.primary", hex: c.hex.primary },
    { from: "color.role.accent", hex: c.hex.accent },
    ...Object.entries(c.palette.hex).filter(([, hex]) => hexToOklch(hex).C >= 0.05).map(([k, hex]) => ({ from: `color.brand.${k}`, hex })),
  ]
    .map((x) => ({ ...x, fitted: fitToSurface(x.hex, surface) }))
    .filter((x): x is { from: string; hex: string; fitted: string } => !!x.fitted);
  const chosen: typeof pool = [];
  const gap = (x: (typeof pool)[number]) => Math.min(...chosen.map((o) => okDistance(x.fitted, o.fitted)));
  for (const lead of pool.filter((x) => x.from.startsWith("color.role."))) if (!chosen.length || gap(lead) >= 0.08) chosen.push(lead);
  for (const native of [true, false]) {
    // first the colours that pass as they are, then the ones that had to be moved
    const rest = pool.filter((x) => x.from.startsWith("color.brand.") && same(x.fitted, x.hex) === native);
    while (rest.length && chosen.length < 6) {
      const next = chosen.length ? rest.reduce((a, b) => (gap(b) > gap(a) ? b : a)) : rest[0];
      if (chosen.length && gap(next) < 0.08) break;
      chosen.push(next);
      rest.splice(rest.indexOf(next), 1);
    }
  }
  return chosen.map((x) => ({ hex: x.fitted, from: x.from, native: same(x.fitted, x.hex) }));
}

function chartTokens(series: Series[], surface: string): Record<string, Tok> {
  return Object.fromEntries(
    series.map((s, i) => [
      String(i + 1),
      tok("color", s.native ? alias(s.from) : colorValue(s.hex), {
        status: "derived",
        rule: "chart.categorical.v1",
        from: [s.from],
        contrast: contrastOf(s.hex, surface, "color.role.surface"),
        note: s.native ? undefined : "The brand colour does not reach 3:1 on the chart surface as it is; moved along its own hue until it does.",
      }),
    ]),
  );
}

/** The base colour tree (brand colours, ramps, roles, chart) and the facts the later steps read from it. */
function buildColors(v1: V1, ob: Onboarding | null, roles: Record<RoleName, Role>, palette: Palette, compact: boolean): { tree: Node; c: Colors } {
  const hex: Record<string, string> = {};
  for (const r of ROLES) hex[r.role] = roles[r.role].hex.toUpperCase();
  const bg = hexToOklch(hex.background);
  const tint = bg.C >= 0.003 ? { seed: "color.role.background", hue: bg.h, chroma: bg.C } : { seed: "color.role.primary", hue: hexToOklch(hex.primary).h, chroma: isNeutral(hex.primary) ? 0 : 0.008 };
  const c: Colors = { hex, ramps: {}, darkPage: bg.L < hexToOklch(hex["on-surface"]).L, compact, palette, chart: [] };
  c.ramps.neutral = { ...ramp(hex.background, { anchor: false, hue: tint.hue, chroma: tint.chroma }), seed: tint.seed, rule: "neutral.tint.v1" };
  // a brand colour gets a ramp; a grey "primary" (a brand without a hue) would only repeat the neutral ramp
  if (!isNeutral(hex.primary)) c.ramps.primary = { ...ramp(hex.primary), seed: "color.role.primary", rule: "ramp.oklch.v1" };
  if (!isNeutral(hex.accent) && !same(hex.accent, hex.primary)) c.ramps.accent = { ...ramp(hex.accent), seed: "color.role.accent", rule: "ramp.oklch.v1" };

  const role: Record<string, Tok> = {};
  for (const r of ROLES) {
    const x = roles[r.role];
    role[r.role] = tok("color", x.target ? alias(x.target) : colorValue(x.hex), x.prov, r.label, x.v1 ? { status: x.v1, field: `visuals.colors.${r.flat}` } : undefined);
  }
  // text on the three brand fills: v1's companions where it computed them, the same rule where it did not
  const own = [{ path: "color.role.on-surface", hex: hex["on-surface"] }, { path: "color.role.background", hex: hex.background }, { path: "color.role.surface", hex: hex.surface }];
  const add = (name: string, fill: string, given?: string | null) => {
    const on = onToken(`color.role.${fill}`, hex[fill], own, given);
    role[name] = on.token;
    hex[name] = on.hex.toUpperCase();
  };
  for (const fill of ["primary", "secondary", "accent"] as const) add(`on-${fill}`, fill, same(v1.visuals.colors[fill], hex[fill]) ? ob?.companions?.[`on_${fill}`]?.value : null);

  const free = (k: string) => !Object.values(hex).some((h) => same(h, palette.hex[k]));
  const panel = c.darkPage ? undefined : Object.keys(palette.hex).find((k) => free(k) && hexToOklch(palette.hex[k]).L > 0.9 && hexToOklch(palette.hex[k]).C < 0.02);
  if (panel) {
    role["surface-container"] = tok("color", alias(`color.brand.${panel}`), { status: "derived", rule: "role.container.next-neutral.v1", from: [`color.brand.${panel}`], role_assumed: true }, "Tinted panel, table header");
    hex["surface-container"] = palette.hex[panel];
  }
  // lines: the colour v1 found for rules and frames is the hairline; the line that must be seen is computed
  const outline = rampStep(c, "neutral", neutralStep(c, [hex.background, hex.surface], 3));
  role.outline = tok("color", outline.value, { status: "derived", rule: "role.outline.contrast.v1", from: outline.from, contrast: contrastOf(outline.hex, hex.background, "color.role.background") }, "Borders that must be seen (inputs, table rules)");
  hex.outline = outline.hex;
  const border = ob?.companions?.border;
  if (border && isHex(border.value)) {
    const m = mapStatus(border.status);
    role["outline-variant"] = tok("color", colorValue(border.value), { status: m.status ?? "measured", ...m.extra }, "Hairline: the colour rules and frames are drawn in", m.v1 ? { status: m.v1, field: "onboarding.companions.border" } : undefined);
    hex["outline-variant"] = border.value.toUpperCase();
  } else {
    const hair = rampStep(c, "neutral", c.darkPage ? "800" : "200");
    role["outline-variant"] = tok("color", hair.value, { status: "derived", rule: "role.outline-variant.v1", from: hair.from }, "Decorative hairline");
    hex["outline-variant"] = hair.hex;
  }
  const green = Object.keys(palette.hex).find((k) => free(k) && hexToOklch(palette.hex[k]).h >= 130 && hexToOklch(palette.hex[k]).h <= 160 && hexToOklch(palette.hex[k]).C > 0.08);
  if (green) {
    role.success = tok("color", alias(`color.brand.${green}`), { status: "derived", rule: "role.status.hue-match.v1", from: [`color.brand.${green}`], role_assumed: true, needs_confirmation: true }, "Positive status");
    hex.success = palette.hex[green];
    add("on-success", "success");
  }

  const rampGroups = Object.fromEntries(
    Object.entries(c.ramps).map(([name, r]) => [
      name,
      Object.fromEntries(Object.entries(r.steps).map(([k, h]) => [k, tok("color", k === r.anchor ? alias(r.seed) : colorValue(h), { status: "derived", rule: r.rule, from: [r.seed], note: k === r.anchor ? "anchor: the seed itself" : undefined })])),
    ]),
  );
  const series = chartSeries(c, hex.surface);
  c.chart = series.map((s) => s.from);
  return { tree: { brand: palette.group, ...(compact ? {} : { ramp: rampGroups }), role, chart: chartTokens(series, hex.surface) }, c };
}

// ------------------------------------------------------------------------------------ fonts

const GENERIC = /^(serif|sans-serif|monospace|cursive|system-ui)$/;
type FontClass = "sans-serif" | "serif" | "monospace" | "unknown";
/** A typeface's class as far as its own name says it. No table of typefaces: an unknown name stays unknown. */
function fontClass(family: string): FontClass {
  const n = family.toLowerCase();
  return GENERIC.test(n) && n !== "cursive" && n !== "system-ui" ? (n as FontClass) : /mono/.test(n) ? "monospace" : /sans/.test(n) ? "sans-serif" : /serif/.test(n) ? "serif" : "unknown";
}
/** The CSS fallback list: the brand's family, then the generic family its name allows. Only the first entry is the brand's. */
function stackOf(family: string): string[] {
  const cls = fontClass(family);
  return GENERIC.test(family) || cls === "unknown" ? [family] : cls === "sans-serif" ? [family, "system-ui", "sans-serif"] : [family, cls];
}

/** [name as fonts spell it, CSS weight, DTCG name] */
const WEIGHT_NAMES: [string, number, string][] = [
  ["thin", 100, "thin"],
  ["extralight", 200, "extra-light"],
  ["light", 300, "light"],
  ["regular", 400, "regular"],
  ["medium", 500, "medium"],
  ["semibold", 600, "semi-bold"],
  ["bold", 700, "bold"],
  ["extrabold", 800, "extra-bold"],
  ["black", 900, "black"],
];
/** "Bold, up to 30 pt" or "5.22 Bol, up to 8 pt": the weight a measured font row names, if it names exactly one. */
function weightInDetail(detail: string | undefined): number | null {
  const word = /^(?:[\d.]+ )?([A-Za-z]{2,}),/.exec(detail ?? "")?.[1].toLowerCase();
  const hits = word ? WEIGHT_NAMES.filter(([name]) => name.startsWith(word)) : [];
  return hits.length === 1 ? hits[0][1] : null;
}

type Fonts = { family: Record<string, Tok>; first: Record<string, string>; registry: Node[]; weightsOf: (family: string) => number[] };

function buildFonts(v1: V1, ob: Onboarding | null, session: Session, compact: boolean, changes: Change[]): Fonts {
  const fs = (ob?.field_status ?? {}) as Record<string, string>;
  const t = v1.visuals.typography;
  const family: Record<string, Tok> = {};
  const first: Record<string, string> = {};
  const status: Record<string, Status> = {};
  const set = (role: string, name: string, token: Tok) => {
    family[role] = token;
    first[role] = name;
    status[role] = provOf(token).status;
  };
  const other = { heading: "body", body: "heading" } as const;
  for (const role of ["heading", "body"] as const) {
    const field = `visuals.typography.${role}_font`;
    const name = t[`${role}_font`];
    const label = role === "heading" ? "Headings" : "Running text";
    if (name) {
      const tk = session.tokens.find((x) => x.path === `font.${role}` && x.status !== "accident");
      const m = mapStatus(fs[field], tk);
      // v1 exports the face the brand's type scale states for its top heading; the token may lead to another one
      const facts = tk?.value === name ? tokenFacts(tk, compact) : tk ? { alternatives: [{ value: tk.value, note: `the evidence for font.${role} leads to this family` }] } : {};
      const note = stackOf(name).length > 1 ? "Entries after the first are generic fallbacks (font.class.from-name.v1), not brand facts." : undefined;
      set(role, name, tok("fontFamily", stackOf(name), { status: m.status ?? "measured", ...facts, ...m.extra, note }, label, m.v1 ? { status: m.v1, field } : undefined));
      continue;
    }
    const twin = t[`${other[role]}_font`];
    const token = twin
      ? tok("fontFamily", alias(`font.family.${other[role]}`), { status: "derived", rule: "font.repeat-other.v1", from: [`font.family.${other[role]}`], needs_confirmation: true }, label)
      : tok("fontFamily", ["sans-serif"], { status: "defaulted", rule: "font.default.generic.v1", needs_confirmation: true }, label);
    set(role, twin ?? "sans-serif", token);
    changes.push({ field, v1_value: null, v1_status: fs[field] ?? null, value: first[role], status: provOf(token).status, rule: provOf(token).rule });
  }
  if (t.mono_font) {
    const m = mapStatus(fs["visuals.typography.mono_font"]);
    set("mono", t.mono_font, tok("fontFamily", stackOf(t.mono_font), { status: m.status ?? "measured", ...m.extra }, "Numbers, code", m.v1 ? { status: m.v1, field: "visuals.typography.mono_font" } : undefined));
  } else {
    const rests: Status = status.body === "defaulted" ? "defaulted" : "derived";
    set("mono", first.body, tok("fontFamily", alias("font.family.body"), { status: rests, rule: "font.mono.fallback-body.v1", from: ["font.family.body"] }, "Numbers, code"));
    changes.push({ field: "visuals.typography.mono_font", v1_value: null, v1_status: fs["visuals.typography.mono_font"] ?? null, value: first.body, status: rests, rule: "font.mono.fallback-body.v1" });
  }
  // the top heading in another face than the heading family (the owner chose the heading face, the type scale states a display face)
  const top = ob?.typography_roles?.h1?.font;
  if (top && top !== first.heading) set("display", top, tok("fontFamily", stackOf(top), { status: "declared", note: "The brand's type scale sets its top heading in this face." }, "Top heading"));

  const weightsOf = (name: string) => {
    const seen = new Set<number>();
    for (const w of ob?.web_fonts?.find((f) => f.family === name)?.weights ?? []) for (const n of String(w).match(/\d+/g) ?? []) seen.add(Number(n));
    for (const r of ob?.type_scale ?? []) if (r.font === name) seen.add(r.weight);
    for (const e of session.evidence) if (e.kind === "font" && e.raw_value === name && weightInDetail(e.detail)) seen.add(weightInDetail(e.detail)!);
    return [...seen].filter((n) => Number.isInteger(n) && n >= 1 && n <= 1000).sort((a, b) => a - b);
  };
  const registry = [...new Set(Object.values(first))].map((name) => {
    const rolesOf = (["display", "heading", "body", "mono"] as const).filter((r) => first[r] === name);
    const shipped = ob?.web_fonts?.some((f) => f.family === name);
    const generic = GENERIC.test(name);
    const tk = session.tokens.find((x) => x.$type === "fontFamily" && x.value === name && x.status !== "accident");
    return clean({
      family: name,
      roles: rolesOf,
      status: status[rolesOf[0]],
      class: fontClass(name),
      class_status: fontClass(name) === "unknown" ? undefined : "derived",
      weights: weightsOf(name),
      // where to load the files from is not in v1; no stand-in typeface is named, a reader falls back down the stack
      source: generic ? { kind: "system" } : { kind: "unknown", url: null },
      licence: generic ? "system" : "unknown",
      substitute: null as null,
      stack: stackOf(name),
      evidence: !compact && tk?.evidence.length ? tk.evidence.slice(0, 5) : undefined,
      note: generic ? "Not a brand typeface: no typeface was found in the sources." : shipped ? "The company's website ships this family (@font-face); the address of the files was not recorded." : undefined,
    });
  });
  // `clean` drops null, but the schema reads "no substitute" as an explicit null
  for (const f of registry) (f as Node).substitute = null;
  return { family, first, registry, weightsOf };
}

// ------------------------------------------------------------------------------------ type scale

type Length = { value: number; unit: "px" | "pt" | "rem" };
const parseLength = (s: unknown): Length | null => {
  const m = typeof s === "string" ? /^(\d+(?:\.\d+)?)(px|pt|rem)$/.exec(s.trim()) : null;
  return m ? { value: Number(m[1]), unit: m[2] as Length["unit"] } : null;
};
const toPx = (l: Length) => (l.unit === "pt" ? (l.value * 4) / 3 : l.unit === "rem" ? l.value * 16 : l.value);
const half = (v: number) => Math.round(v * 2) / 2;

/** One text style. `missing` lists the sub-values no source gives (they hold the CSS initial value). */
type Level = { key: string; label?: string; family: unknown; px: number; weight: number; line: number; prov: Prov; missing: string[] };

function levelKey(role: string): string {
  const r = role.trim().toLowerCase();
  const h = /^(?:heading|headline|title|h) ?([1-6])$/.exec(r);
  return h ? `h${h[1]}` : /^body ?(large|lg|l)$/.test(r) ? "body-lg" : /^body ?(small|sm|s)$/.test(r) ? "body-sm" : /^(eyebrow|overline|kicker)$/.test(r) ? "eyebrow" : keyOf(role) || "level";
}

function typeToken(l: Level): Tok {
  const note = [l.prov.note, l.missing.length ? `Not in the sources: ${l.missing.join(", ")} (type.css-initial.v1).` : ""].filter(Boolean).join(" ");
  return tok("typography", { fontFamily: l.family, fontSize: dim(l.px), fontWeight: l.weight, lineHeight: l.line, letterSpacing: dim(0) }, { ...l.prov, defaulted_fields: l.missing, note: note || undefined }, l.label);
}

/** Every text style the brand states, plus the three contract levels and small text, none of them empty. */
function buildType(v1: V1, ob: Onboarding | null, session: Session, fonts: Fonts): Map<string, Level> {
  const fs = (ob?.field_status ?? {}) as Record<string, string>;
  const levels = new Map<string, Level>();
  const familyOf = (font: string, key: string): unknown => {
    if (fonts.first.display === font) return alias("font.family.display");
    const order = /^(body|eyebrow|caption)/.test(key) ? ["body", "heading"] : ["heading", "body"];
    const role = order.find((r) => fonts.first[r] === font);
    return role ? alias(`font.family.${role}`) : stackOf(font);
  };
  // the rows v1 took for h1, h2 and body keep those keys; every other row gets a key from its own name
  const picked = new Map<string, string>();
  for (const k of ["h1", "h2", "body"] as const) if (ob?.typography_roles?.[k]) picked.set(ob.typography_roles[k]!.role, k);
  const taken = new Set(picked.values());
  for (const row of ob?.type_scale ?? []) {
    const size = parseLength(row.size);
    const line = parseLength(row.line_height);
    if (!size || size.value <= 0) continue;
    let key = picked.get(row.role) ?? levelKey(row.role);
    if (!picked.has(row.role)) for (let n = 2; taken.has(key); n++) key = `${keyOf(row.role) || "level"}-${n}`;
    taken.add(key);
    const knownLine = line && line.value > 0;
    levels.set(key, {
      key,
      label: row.role,
      family: familyOf(row.font, key),
      px: toPx(size),
      weight: row.weight,
      line: knownLine ? round(line.value / size.value, 3) : 1.2,
      prov: { status: "declared", original: { size: row.size, line_height: row.line_height, font: row.font }, rule: size.unit === "px" ? undefined : "unit.to-px.v1" },
      missing: [...(knownLine ? [] : ["lineHeight"]), "letterSpacing"],
    });
  }
  // contract levels the type scale does not state: v1 measured them (size only), or has nothing
  for (const k of ["h1", "h2", "body"] as const) {
    const len = parseLength(v1.visuals.typography.scale[k]);
    if (levels.has(k) || !len || len.value <= 0) continue;
    const role = k === "body" ? "body" : "heading";
    const row = session.evidence.find((e) => e.kind === "font" && e.raw_value === fonts.first[role] && (e.detail ?? "").includes(`up to ${len.value} ${len.unit}`) && weightInDetail(e.detail));
    const weight = weightInDetail(row?.detail);
    levels.set(k, {
      key: k,
      family: alias(`font.family.${role}`),
      px: toPx(len),
      weight: weight ?? 400,
      line: 1.2,
      prov: { status: mapStatus(fs[`visuals.typography.scale.${k}`]).status ?? "measured", original: len.unit === "px" ? undefined : { ...len }, rule: len.unit === "px" ? undefined : "unit.to-px.v1" },
      missing: [...(weight ? [] : ["fontWeight"]), "lineHeight", "letterSpacing"],
    });
  }
  const size = (k: string) => levels.get(k)?.px;
  const fill = (k: "h1" | "h2" | "body", value: number, rule: string, from: string[], fromBrand: boolean) =>
    levels.set(k, {
      key: k,
      family: alias(`font.family.${k === "body" ? "body" : "heading"}`),
      px: half(value),
      weight: 400,
      line: 1.2,
      prov: { status: fromBrand ? "derived" : "defaulted", rule, from: fromBrand ? from : undefined, needs_confirmation: true },
      missing: ["fontWeight", "lineHeight", "letterSpacing"],
    });
  if (!levels.has("body")) {
    const [h1, h2] = [size("h1"), size("h2")];
    if (h1 && h2 && h2 < h1) fill("body", (h2 * h2) / h1, "type.level.geometric.v1", ["type.h1", "type.h2"], true);
    else fill("body", 16, "type.html-default.v1", [], false);
  }
  const body = size("body")!;
  const bodyIsBrand = levels.get("body")!.prov.status !== "defaulted";
  if (!levels.has("h1")) {
    const h2 = size("h2");
    if (h2 && h2 > body) fill("h1", (h2 * h2) / body, "type.level.geometric.v1", ["type.h2", "type.body"], true);
    else fill("h1", body * 2, "type.html-default.v1", ["type.body"], bodyIsBrand);
  }
  if (!levels.has("h2")) {
    const h1 = size("h1")!;
    if (levels.get("h1")!.prov.rule !== "type.html-default.v1" && h1 > body) fill("h2", Math.sqrt(h1 * body), "type.level.geometric.v1", ["type.h1", "type.body"], true);
    else fill("h2", body * 1.5, "type.html-default.v1", ["type.body"], bodyIsBrand);
  }
  if (!levels.has("body-sm")) {
    const ladder = [...new Set([...levels.values()].filter((l) => ["declared", "measured", "confirmed"].includes(l.prov.status) && l.px >= body).map((l) => round(l.px)))].sort((a, b) => a - b);
    const fitted = ladder.length >= 2 ? (ladder[ladder.length - 1] / ladder[0]) ** (1 / (ladder.length - 1)) : null;
    const ratio = fitted ? [1.125, 1.2, 1.25, 1.333, 1.414, 1.5, 1.618].reduce((a, b) => (Math.abs(b - fitted) < Math.abs(a - fitted) ? b : a)) : 1.2;
    const b = levels.get("body")!;
    const params = clean({ fitted_step: fitted ? round(fitted, 4) : undefined, snapped_ratio: ratio, ladder_px: ladder });
    levels.set("body-sm", {
      key: "body-sm",
      label: "Small print, footnotes",
      family: b.family,
      px: half(body / ratio),
      weight: b.weight,
      line: b.line,
      prov: { status: bodyIsBrand ? "derived" : "defaulted", rule: "type.ratio-fit.v1", from: ["type.body"], params },
      missing: b.missing,
    });
  }
  return levels;
}

/** The weights the text styles really use, under their CSS names. */
function weightTokens(levels: Map<string, Level>): Record<string, Tok> {
  const out: Record<string, Tok> = {};
  for (const l of levels.values()) {
    const name = WEIGHT_NAMES.find(([, n]) => n === l.weight)?.[2] ?? String(l.weight);
    if (!l.missing.includes("fontWeight") && ["declared", "measured", "confirmed"].includes(l.prov.status) && !out[name]) out[name] = tok("fontWeight", l.weight, { status: l.prov.status });
  }
  return out;
}

function radiusTokens(v1: V1, ob: Onboarding | null, changes: Change[]): Record<string, Tok> {
  const raw = v1.visuals.layout_preferences.border_radius;
  const len = parseLength(raw);
  const v1s = (ob?.field_status as Record<string, string> | undefined)?.["visuals.layout_preferences.border_radius"];
  const m = mapStatus(v1s);
  const said = m.v1 ? { status: m.v1, field: "visuals.layout_preferences.border_radius" } : undefined;
  const md = len
    ? tok("dimension", dim(toPx(len)), { status: m.status ?? "measured", ...m.extra, original: len.unit === "px" ? undefined : { ...len } }, "Corner radius of boxes", said)
    : tok("dimension", dim(8), { status: "defaulted", rule: "generator.default.v1", needs_confirmation: true, note: raw ? `v1 gave "${raw}", which is not a length in px.` : undefined }, "Corner radius of boxes");
  const value = (md.$value as { value: number }).value;
  if (!len || len.unit !== "px") changes.push({ field: "visuals.layout_preferences.border_radius", v1_value: raw ?? null, v1_status: v1s ?? null, value: px(value), status: provOf(md).status, rule: len ? "unit.to-px.v1" : "generator.default.v1" });
  const side = (v: number) => tok("dimension", dim(v), { status: len ? "derived" : "defaulted", rule: "radius.scale.half-double.v1", from: ["radius.md"] });
  return { none: side(0), sm: side(value / 2), md, lg: side(value * 2), full: side(999) };
}

// ------------------------------------------------------------------------------------ tier 3: components

function buildComponents(c: Colors, levels: Map<string, Level>, chartCount: number, ob: Onboarding | null, margin?: V2Options["margin"]): Node {
  const bind = (path: string, type: string, description?: string, rule = "component.role-binding.v1") => tok(type, alias(path), { status: "derived", rule, from: [path] }, description);
  /** A text colour on a component: it always says what it stands on and how well it reads there. */
  const textOn = (fg: string, bg: string, against: string) => tok("color", alias(`color.role.${fg}`), { status: "derived", rule: "component.role-binding.v1", from: [`color.role.${fg}`], contrast: contrastOf(c.hex[fg], c.hex[bg], against) });
  const caption = levels.has("eyebrow") ? "eyebrow" : "body-sm";
  const large = levels.has("body-lg") ? "body-lg" : "body";
  const k = Math.max(1, 24 / levels.get(large)!.px);
  const scaled = (key: string, description: string) => {
    const l = levels.get(key)!;
    const size = Math.round(l.px * k);
    const inPoints = { value: round(size * 0.75), unit: "pt", note: "size on a 960 x 540 pt PPTX slide" };
    return tok("typography", { ...(typeToken(l).$value as Node), fontSize: dim(size) }, { status: "derived", rule: "slide.scale.v1", from: [`type.${key}`], params: { k: round(k, 4) }, original: inPoints }, description);
  };
  const fixed = (value: number, rule: string, original?: Node) => tok("dimension", dim(value), { status: "defaulted", rule, original });
  const hairline = () => tok("border", { color: alias("color.role.outline-variant"), width: dim(1), style: "solid" }, { status: "derived", rule: "component.hairline.v1", from: ["color.role.outline-variant"], defaulted_fields: ["width", "style"] });
  const slidePart = (key: string, description: string, fg: string) => ({ type: scaled(key, description), color: textOn(fg, "background", "component.slide.background") });
  // five heading levels or more is a screen scale: an A4 page starts two levels down
  const shift = ["h3", "h4", "h5"].every((x) => levels.has(x));
  const heads = shift ? ["h3", "h4", "h5"] : ["h1", "h2", "h3"].filter((x) => levels.has(x));
  const docRule = shift ? "document.heading-shift.v1" : "document.heading-direct.v1";
  const panel = c.hex["surface-container"] ? "surface-container" : "surface";

  // the button as the website shows it (v1 `shape`), else bound to the primary colour
  const seen = ob?.shape?.main_button;
  const seenFill = seen && isHex(seen.fill) ? seen.fill.toUpperCase() : null;
  const seenText = seen && seenFill && isHex(seen.text) ? seen.text.toUpperCase() : null;
  const fill = seenFill ?? c.hex.primary;
  const fillRole = ["primary", "secondary", "accent"].find((x) => same(c.hex[x], fill));
  const label = seenText ?? (fillRole ? c.hex[`on-${fillRole}`] : onColor(fill, [c.hex["on-surface"], c.hex.background, c.hex.surface]));
  const pairs = fillRole && same(label, c.hex[`on-${fillRole}`]); // the text is that fill's own text colour: say so, and it follows the theme
  const measured: Prov = { status: "measured", note: seen ? `The filled button the company's website shows most (${seen.seen} times).` : undefined };
  const shapeRadius = ob?.shape?.button_radius;
  const button: Node = {
    background: seenFill ? tok("color", fillRole ? alias(`color.role.${fillRole}`) : colorValue(fill), measured) : bind("color.role.primary", "color"),
    color: tok(
      "color",
      pairs ? alias(`color.role.on-${fillRole}`) : colorValue(label),
      seenText
        ? { ...measured, contrast: contrastOf(label, fill, "component.button.background") }
        : { status: "derived", rule: fillRole ? "component.role-binding.v1" : "on-color.own-first.v1", from: [fillRole ? `color.role.on-${fillRole}` : "component.button.background"], contrast: contrastOf(label, fill, "component.button.background") },
    ),
    type: bind(`type.${levels.has("h6") ? "h6" : "body"}`, "typography"),
    radius:
      shapeRadius === "pill"
        ? tok("dimension", alias("radius.full"), { status: "measured", note: "The website's buttons are pill-shaped." })
        : parseLength(shapeRadius)
          ? tok("dimension", dim(toPx(parseLength(shapeRadius)!)), { status: "measured" })
          : bind("radius.md", "dimension"),
    ...(seen && isHex(seen.border) ? { border: tok("border", { color: colorValue(seen.border), width: dim(1), style: "solid" }, { ...measured, defaulted_fields: ["width", "style"] }) } : {}),
  };
  return {
    slide: {
      "canvas-width": fixed(1280, "slide.scale.v1"),
      "canvas-height": fixed(720, "slide.scale.v1"),
      "padding-x": fixed(64, "generator.default.v1"),
      "padding-y": fixed(48, "generator.default.v1"),
      background: bind("color.role.background", "color"),
      title: slidePart("h1", "Cover and section titles", "on-surface"),
      heading: slidePart("h2", "Slide headline", "on-surface"),
      body: slidePart(large, "Bullets and paragraphs", "on-surface"),
      caption: slidePart(caption, "Kicker, footer, source line", "on-surface-variant"),
    },
    document: {
      "page-margin": margin
        ? tok("dimension", dim(margin.pt / 0.75), { status: "measured", original: { value: round(margin.pt), unit: "pt" }, note: `Median left margin of the text in ${margin.files} uploaded PDF${margin.files === 1 ? "" : "s"}.` })
        : fixed(75.59, "generator.default.v1", { value: 20, unit: "mm" }),
      background: bind("color.role.background", "color"),
      color: textOn("on-surface", "background", "component.document.background"),
      ...Object.fromEntries(heads.map((x, i) => [`h${i + 1}`, bind(`type.${x}`, "typography", i ? undefined : "Document title", docRule)])),
      body: bind("type.body", "typography", undefined, docRule),
      caption: bind("type.body-sm", "typography", undefined, docRule),
    },
    table: {
      header: { background: bind(`color.role.${panel}`, "color"), color: textOn("on-surface", panel, "component.table.header.background"), type: bind(`type.${caption}`, "typography") },
      cell: { background: bind("color.role.surface", "color"), color: textOn("on-surface", "surface", "component.table.cell.background"), type: bind("type.body", "typography") },
      border: hairline(),
    },
    button,
    card: { background: bind("color.role.surface", "color"), color: textOn("on-surface", "surface", "component.card.background"), radius: bind("radius.md", "dimension"), border: hairline() },
    chart: {
      background: bind("color.role.surface", "color"),
      series: Object.fromEntries(Array.from({ length: chartCount }, (_, i) => [String(i + 1), bind(`color.chart.${i + 1}`, "color", undefined, "chart.categorical.v1")])),
      axis: textOn("outline", "surface", "component.chart.background"),
      grid: bind("color.role.outline-variant", "color"),
      label: bind(`type.${caption}`, "typography"),
    },
  };
}

// ------------------------------------------------------------------------------------ modes

/** v1's name for a role in the website's dark colour set → the v2 role. */
const DARK_ROLE: Record<string, string> = { background: "background", surface: "surface", text: "on-surface", "text-secondary": "on-surface-variant", primary: "primary", secondary: "secondary", accent: "accent", border: "outline-variant" };

/** Completes a dark set: whatever the given roles leave open is computed against the dark page, never copied from the light one. */
function darkContext(c: Colors, given: Record<string, { hex: string; token: Tok }>, base: Node): Node {
  const hex: Record<string, string> = { ...c.hex, ...Object.fromEntries(Object.entries(given).map(([k, g]) => [k, g.hex.toUpperCase()])) };
  const role: Record<string, Tok> = Object.fromEntries(Object.entries(given).map(([k, g]) => [k, g.token]));
  const baseRole = (getNode(base, "color.role") ?? {}) as Record<string, Tok>;
  if (!role.surface) {
    role.surface = tok("color", alias("color.role.background"), { status: "derived", rule: "role.surface.repeat-background.v1", from: ["color.role.background"] });
    hex.surface = hex.background;
  }
  if (!role["on-surface"]) {
    hex["on-surface"] = onColor(hex.background, []);
    role["on-surface"] = tok("color", colorValue(hex["on-surface"]), { status: "derived", rule: "on-color.own-first.v1", from: ["color.role.background"], contrast: contrastOf(hex["on-surface"], hex.background, "color.role.background") });
  }
  if (!role["on-surface-variant"]) {
    hex["on-surface-variant"] = mutedText(hex["on-surface"], hex.background);
    const reads = contrastOf(hex["on-surface-variant"], hex.background, "color.role.background");
    role["on-surface-variant"] = tok("color", colorValue(hex["on-surface-variant"]), { status: "derived", rule: "role.muted.mix-toward-background.v1", from: ["color.role.on-surface", "color.role.background"], contrast: reads });
  }
  const own = [{ path: "color.role.on-surface", hex: hex["on-surface"] }, { path: "color.role.background", hex: hex.background }, { path: "color.role.surface", hex: hex.surface }];
  for (const fill of ["primary", "secondary", "accent", "success"]) {
    if (!baseRole[fill]) continue;
    const on = onToken(`color.role.${fill}`, hex[fill], own);
    role[`on-${fill}`] = on.token;
    hex[`on-${fill}`] = on.hex.toUpperCase();
  }
  if (baseRole["surface-container"]) {
    role["surface-container"] = tok("color", alias("color.role.surface"), { status: "derived", rule: "role.container.repeat-surface.v1", from: ["color.role.surface"] });
    hex["surface-container"] = hex.surface;
  }
  const outline = rampStep(c, "neutral", neutralStep(c, [hex.background, hex.surface], 3, true));
  role.outline = tok("color", outline.value, { status: "derived", rule: "role.outline.contrast.v1", from: outline.from, contrast: contrastOf(outline.hex, hex.background, "color.role.background") });
  if (!role["outline-variant"]) {
    const hair = rampStep(c, "neutral", "800");
    role["outline-variant"] = tok("color", hair.value, { status: "derived", rule: "role.outline-variant.v1", from: hair.from });
  }
  // the same series in the same order, each fitted to the dark surface, so "series 3" is one colour family in both themes
  const series = c.chart.map((from) => {
    const was = from.startsWith("color.role.") ? hex[from.slice("color.role.".length)] : c.palette.hex[from.slice("color.brand.".length)];
    const fitted = fitToSurface(was, hex.surface) ?? was;
    return { from, hex: fitted, native: same(fitted, was) };
  });
  return { color: { role, chart: chartTokens(series, hex.surface) } };
}

function buildModes(c: Colors, base: Node, ob: Onboarding | null): Node {
  const set = (ob?.dark ?? null) as Record<string, string> | null;
  let theme: Node;
  if (c.darkPage) {
    theme = { default: "dark", description: "The brand's own pages are dark, and that is the base token tree. No light theme was seen in the sources and none is made up.", contexts: { dark: {} } };
  } else if (set && isHex(set.background)) {
    // the dark set the company's website ships, by role
    const given: Record<string, { hex: string; token: Tok }> = {};
    const unmapped: Record<string, string> = {};
    for (const [name, value] of Object.entries(set)) {
      const role = DARK_ROLE[name];
      if (!role || !isHex(value)) unmapped[name] = value;
      else {
        const prov: Prov = { status: "measured", needs_confirmation: true, note: "From the dark colour set in the website's stylesheet (a variable named for this role)." };
        given[role] = { hex: value, token: tok("color", colorValue(value), prov, undefined, { status: "css_variable", scope: "dark", role: name }) };
      }
    }
    const dark = darkContext(c, given, base);
    if (Object.keys(unmapped).length) dark.$extensions = { [NS_V1]: { unmapped_dark_values: unmapped } };
    theme = { default: "light", description: "'light' is the base token tree; 'dark' is the dark colour set the company's website defines, completed by the same contrast rules.", contexts: { light: {}, dark } };
  } else if (c.ramps.primary && contrast(c.hex["on-primary"], c.hex.primary) >= 4.5 && hexToOklch(c.hex["on-primary"]).L > hexToOklch(c.hex.primary).L) {
    const d: Prov = { status: "derived", rule: "theme.dark.primary-surface.v1" };
    const step = (name: string) => rampStep(c, "primary", name);
    const part = (s: ReturnType<typeof rampStep>, extra: Partial<Prov> = {}) => ({ hex: s.hex, token: tok("color", s.value, { ...d, from: s.from, ...extra }) });
    const panel = step(c.ramps.primary.anchor === "800" ? "900" : "800");
    // muted text: the lightest-but-one step that still reads on the primary; if none does, the text colour itself
    const mutedStep = ["200", "100", "50"].map(step).find((x) => contrast(x.hex, c.hex.primary) >= 4.5);
    const text = { hex: c.hex["on-primary"], token: tok("color", colorValue(c.hex["on-primary"]), { ...d, from: ["color.role.on-primary"], contrast: contrastOf(c.hex["on-primary"], c.hex.primary, "color.role.background") }) };
    const dark = darkContext(
      c,
      {
        background: { hex: c.hex.primary, token: tok("color", alias("color.role.primary"), { ...d, from: ["color.role.primary"] }) },
        // a plain value: an alias to on-primary would loop, because on-primary points back at the text colour here
        "on-surface": text,
        surface: part(panel),
        "on-surface-variant": mutedStep ? part(mutedStep, { contrast: contrastOf(mutedStep.hex, c.hex.primary, "color.role.background") }) : text,
        "outline-variant": part(step("600")),
      },
      base,
    );
    theme = { default: "light", description: "'light' is the base token tree. No dark colours were seen in the sources: 'dark' is the generation engine's dark slide, written down as a rule.", contexts: { light: {}, dark } };
  } else {
    theme = { default: "light", description: "'light' is the base token tree. No dark colours were seen in the sources and the primary colour does not carry text well enough to build a dark slide from it.", contexts: { light: {} } };
  }
  // print: the document styles again, with the size in points that a print file is set in
  const doc = (getNode(base, "component.document") ?? {}) as Record<string, unknown>;
  const print: Node = { component: { document: {} as Node } };
  for (const [key, t] of Object.entries(doc)) {
    if (!isTok(t) || t.$type !== "typography") continue;
    const value = resolveValue(`component.document.${key}`, [base]) as { fontSize: { value: number } };
    ((print.component as Node).document as Node)[key] = tok("typography", value, { status: "derived", rule: "print.px-to-pt.v1", from: [`component.document.${key}`], original: { value: round(value.fontSize.value * 0.75), unit: "pt" } });
  }
  if (Object.keys(c.palette.print).length) print.$extensions = { [NS]: { print_notations: c.palette.print, note: "CMYK and spot values the sources state, by colour. They are never converted from sRGB." } };
  return {
    theme,
    medium: {
      default: "screen",
      description: "Screen sizes are px. Print repeats the document styles with their size in pt; CMYK and spot values sit in $extensions.print of a colour, only where a source states them.",
      contexts: { screen: {}, print },
    },
  };
}

// ------------------------------------------------------------------------------------ assets, voice, style, rules

function buildAssets(v1: V1, session: Session): Node {
  // the same order v1 uses to fill logo_light and logo_dark: the website first, then a guide; a model's pick before code's
  const typeOf = (f: Session["files"][number]) => f.labels[0]?.doc_type ?? "";
  // a crop behind a cookie banner and a social profile's picture come last, as in v1's fileRank
  const rank = (f: Session["files"][number]) =>
    (typeOf(f) === "website" ? 0 : typeOf(f) === "brand-guideline" ? 1 : 2) + (f.logo?.picked_by === "model" ? 0 : 3) + (/overlay/i.test(f.logo?.how ?? "") ? 8 : 0) + (f.kind === "social" ? 6 : 0);
  const logos: Node[] = session.files
    .filter((f) => f.logo)
    .sort((a, b) => rank(a) - rank(b))
    .map((f, i) => {
      const l = f.logo!;
      const crop = `/api/file?sessionId=${session.id}&name=${l.image}`;
      const ext = /\.(svg|png|webp|jpe?g|pdf)(?:[?#]|$)/i.exec(l.url ?? "")?.[1].toLowerCase().replace("jpeg", "jpg");
      return clean({
        id: `logo-${i + 1}`,
        // v1 does not classify the mark; "with its name" in its description is the only hint of a lockup
        variant: /with its name/.test(l.how) ? "lockup" : "mark",
        for_background: l.tone === "light" ? "dark" : "light",
        format: ext ?? "png",
        url: ext ? l.url! : crop,
        clear_space: l.clear_space === undefined ? undefined : { unit: "mark-height", multiple: l.clear_space, status: "measured" },
        allowed_backgrounds: isHex(l.background) ? [l.background] : undefined,
        status: "measured", // code cropped it; who chose it among the candidates is in onboarding.logo
        approved: false,
        license_verified: false,
      });
    });
  // The logo Firecrawl's brand scan named: listed after every crop of our own, by address (no crop exists), never approved.
  for (const f of session.files) {
    const sl = f.logo ? null : scanLogo(f);
    if (!sl) continue;
    const ext = sl.vector ? "svg" : (/^data:image\/(png|jpe?g|webp|gif)/i.exec(sl.url)?.[1] ?? /\.(png|webp|jpe?g)(?:[?#]|$)/i.exec(sl.url)?.[1] ?? "png").toLowerCase().replace("jpeg", "jpg");
    logos.push(clean({
      id: `logo-${logos.length + 1}`,
      variant: "mark",
      for_background: "light",
      format: ext,
      url: sl.url,
      status: "measured",
      needs_confirmation: true,
      note: "Named by Firecrawl's brand scan of the website. Not cropped here and not confirmed by a person.",
      approved: false,
      license_verified: false,
    }));
  }
  const a = v1.visuals.assets;
  const ref = (url: string, status: Status) => ({ url, status, approved: false });
  return { logos, favicon: a.favicon ? ref(a.favicon, "declared") : null, hero_images: a.hero_images.map((u) => ref(u, "measured")), generated_assets: a.generated_assets.map((u) => ref(u, "derived")), imagery: null };
}

function buildVoice(v1: V1, ob: Onboarding | null, session: Session): Node {
  const fs = (ob?.field_status ?? {}) as Record<string, string>;
  const sourceName = session.voice?.sources.join(", ") || undefined;
  const stated = (value: string | null | undefined, field: string, quote = false): Node => {
    if (!value) return { value: null, status: "not_found" };
    const m = mapStatus(fs[field]);
    return clean({
      value,
      status: (m.status ?? "measured") as TextStatus,
      quote: quote && m.status === "declared" ? value : undefined,
      rule: m.extra.rule,
      needs_confirmation: m.extra.needs_confirmation,
      note: m.extra.note,
      source_name: m.v1 === "guide_text" ? sourceName : undefined,
      v1_status: m.v1,
    });
  };
  const tone = mapStatus(fs["identity.tone_of_voice"]);
  return {
    audience: stated(v1.identity.target_audience, "identity.target_audience"),
    tone: v1.identity.tone_of_voice.map((adjective) => clean({ adjective, status: tone.status ?? "declared", source_name: sourceName })),
    keywords: v1.identity.keywords.map((k) => stated(k, "identity.keywords")),
    boilerplate: {
      tagline: stated(v1.identity.tagline, "identity.tagline", true),
      mission: stated(v1.identity.mission, "identity.mission", true),
      vision: ob?.vision ? { value: ob.vision, status: "declared", quote: ob.vision } : { value: null, status: "not_found" },
      about: ob?.summary ? { value: ob.summary, status: "derived", rule: "summary.model.v1", needs_confirmation: true } : { value: null, status: "not_found" },
    },
  };
}

const ARCHETYPES = ["minimal-technical", "corporate-modern", "bold-editorial", "warm-human", "playful", "luxury-classic"];
const DENSITIES = ["compact", "balanced", "spacious"];

/** Archetype and density: v1 never finds them, and the contract wants a word. The engine's own fallback, said out loud. */
function buildStyle(v1: V1, ob: Onboarding | null, changes: Change[]): { archetype: Node; density: Node } {
  const fs = (ob?.field_status ?? {}) as Record<string, string>;
  const one = (key: "style_archetype" | "density", allowed: string[], fallback: string): Node => {
    const field = `visuals.layout_preferences.${key}`;
    const value = v1.visuals.layout_preferences[key];
    if (value && allowed.includes(value) && fs[field] === "picked_by_model")
      return { value, status: "derived", rule: "style.model-pick.v1", needs_confirmation: true, note: "Picked by a model from a fixed list, and checked against the density measured on the page. Not confirmed by a person." };
    if (value && allowed.includes(value)) return { value, status: mapStatus(fs[field]).status ?? "measured" };
    changes.push({ field, v1_value: value ?? null, v1_status: fs[field] ?? null, value: fallback, status: "defaulted", rule: "generator.default.v1" });
    return { value: fallback, status: "defaulted", rule: "generator.default.v1", needs_confirmation: true };
  };
  return { archetype: one("style_archetype", ARCHETYPES, "minimal-technical"), density: one("density", DENSITIES, "balanced") };
}

/** The check types the schema knows, each with its id in the check catalogue (BUILD_PLAN §8) where it has one. */
const CHECKS: Record<string, string | null> = {
  color_equals: "C1",
  palette_only: "C1",
  color_role_forbidden: "C17",
  contrast_min: "C3",
  font_family: "C6a",
  font_weight_in: null,
  font_size_min: "C6c",
  logo: "C7",
  banned_terms: "C8",
  required_strings: "C14",
  heading_case: "C16",
  sentence_length_max: "C18",
  max_items: null,
  max_words: null,
  theme_required: null,
  judge_prompt: null,
};
/** A session token's path → the v2 token a rule about it checks. Other colours are found under color.brand. */
const TOKEN_V2: Record<string, string> = {
  "color.text": "color.role.on-surface",
  "color.primary": "color.role.primary",
  "color.secondary": "color.role.secondary",
  "color.accent": "color.role.accent",
  "color.background": "color.role.background",
  "color.surface": "color.role.surface",
  "font.heading": "font.family.heading",
  "font.body": "font.family.body",
};

/** The session's rules with the check spelled out, plus one computed rule per text-on-fill pair that holds. */
function buildRules(session: Session, c: Colors): Node[] {
  const everywhere = { doc_types: ["*"], medium: ["*"] };
  // a voice fact the owner confirmed is part of the voice, not a rule of its own.
  // A rule the owner marked unsure is not listed here at all: the schema has no status for it, and "candidate"
  // would hide that a person looked at it and could not vouch for it. It is in onboarding.rules_to_review.
  const own = session.rules.filter((r) => !r.check_spec.voice && r.status !== "unsure").map((r, i) => {
    const { type: was, ...spec } = r.check_spec as { type?: unknown; token?: unknown } & Record<string, unknown>;
    const v1Type = typeof was === "string" ? was : "";
    // a sentence copied from a guide has no exact check yet: a person, then a judge, reads it
    const type = v1Type in CHECKS ? v1Type : "judge_prompt";
    const id = r.id.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+/, "") || `rule-${i + 1}`;
    if (typeof spec.token === "string") spec.token = TOKEN_V2[spec.token] ?? (c.palette.byToken[spec.token] ? `color.brand.${c.palette.byToken[spec.token]}` : spec.token);
    const examples = (polarity: "good" | "bad") => session.exemplars.filter((e) => e.polarity === polarity && e.rule_ids.includes(r.id)).map((e) => ({ content: e.content, why: e.why }));
    // what the v2 rule has no field for, kept beside the check instead of dropped
    const kept = clean({ id: id === r.id ? undefined : r.id, check_type: type === v1Type ? undefined : v1Type || "none", version: r.version >= 1 ? undefined : r.version, prior: r.prior });
    return clean({
      id,
      statement: r.statement,
      rationale: r.rationale || "No reason was recorded.",
      scope: r.scope,
      severity: r.severity,
      check: { kind: r.check_kind, type, params: { ...(type === v1Type ? {} : { prompt: r.statement }), ...spec, v1: kept }, catalogue: CHECKS[type] },
      status: r.status,
      source: v1Type === "guide_statement" ? "extraction" : "onboarding",
      version: r.version >= 1 ? r.version : undefined,
      confidence: Math.min(1, Math.max(0, r.posterior)),
      confirmed_by: r.confirmed_by,
      confirmed_at: r.confirmed_at,
      exemplars: examples("good").length + examples("bad").length ? { good: examples("good"), bad: examples("bad") } : undefined,
    });
  });
  const fills = (["primary", "secondary", "accent"] as const).filter((f, i, all) => !all.slice(0, i).some((g) => same(c.hex[g], c.hex[f])));
  const computed = fills.flatMap((fill) => {
    const [fg, bg] = [c.hex[`on-${fill}`], c.hex[fill]];
    const ratio = contrast(fg, bg);
    if (ratio < 3) return []; // nothing readable to prescribe; the failing pair is listed in quality.contrast_pairs
    const min = ratio >= 4.5 ? 4.5 : 3;
    return [{
      id: `contrast-${fill}`,
      statement: `Use ${fg} for text on the ${fill} colour ${bg} (${ratio.toFixed(2)}:1)${min === 3 ? ", large text only" : ""}.`,
      rationale: `Computed with the WCAG 2.x formula, unrounded; ${min === 3 ? "the pair misses 4.5:1 for normal text and reaches 3:1 for large text" : "4.5:1 is the minimum for normal text"}.`,
      scope: everywhere,
      severity: "blocking",
      check: { kind: "exact", type: "contrast_min", params: { foreground: `color.role.on-${fill}`, background: `color.role.${fill}`, min, measured: round(ratio, 3) }, catalogue: "C3" },
      status: "candidate",
      source: "computed",
      version: 1,
      confidence: 1,
    }];
  });
  return [...own, ...computed];
}

/**
 * A value computed only from fallbacks is itself a fallback. "derived" stays for values that rest on something
 * of the brand's; a token whose every input is "defaulted" is marked "defaulted" too, down the whole chain.
 */
function demoteDerived(trees: Node[]): void {
  for (let changed = true; changed; ) {
    changed = false;
    for (const [, t] of walkTokens(trees[0])) {
      const p = provOf(t);
      if (p.status !== "derived" || !p.from?.length) continue;
      const inputs = p.from.flatMap((f) => [...walkTokens(trees.map((tree) => getNode(tree, f)).find((n) => n !== undefined))].map(([, x]) => provOf(x).status));
      if (inputs.length && inputs.every((s) => s === "defaulted")) {
        p.status = "defaulted";
        changed = true;
      }
    }
  }
}

// ------------------------------------------------------------------------------------ quality score

const TRUST: Record<TextStatus, number> = { confirmed: 1, declared: 0.9, measured: 0.6, derived: 0.4, defaulted: 0.1, not_found: 0 };

/** Pairs that must be readable: [foreground, background, minimum]. 4.5 for text, 3 for large text, lines and chart marks. */
const PAIRS: [string, string, number][] = [
  ["color.role.on-surface", "color.role.background", 4.5],
  ["color.role.on-surface", "color.role.surface", 4.5],
  ["color.role.on-surface", "color.role.surface-container", 4.5],
  ["color.role.on-surface-variant", "color.role.background", 4.5],
  ["color.role.on-surface-variant", "color.role.surface", 4.5],
  ["color.role.on-primary", "color.role.primary", 4.5],
  ["color.role.on-secondary", "color.role.secondary", 4.5],
  ["color.role.on-accent", "color.role.accent", 4.5],
  ["color.role.on-success", "color.role.success", 4.5],
  ["color.role.primary", "color.role.background", 3],
  ["color.role.accent", "color.role.background", 3],
  ["color.role.outline", "color.role.background", 3],
  ["component.slide.title.color", "component.slide.background", 3],
  ["component.slide.heading.color", "component.slide.background", 3],
  ["component.slide.body.color", "component.slide.background", 4.5],
  ["component.slide.caption.color", "component.slide.background", 4.5],
  ["component.document.color", "component.document.background", 4.5],
  ["component.table.header.color", "component.table.header.background", 4.5],
  ["component.table.cell.color", "component.table.cell.background", 4.5],
  ["component.button.color", "component.button.background", 4.5],
  ["component.card.color", "component.card.background", 4.5],
  ["component.chart.axis", "component.chart.background", 3],
  ...[1, 2, 3, 4, 5, 6].map((n): [string, string, number] => [`component.chart.series.${n}`, "component.chart.background", 3]),
];

type Parts = { tokens: Node; modes: Node; fonts: Node[]; visuals: Node; voice: Node; assets: Node; style: { archetype: Node; density: Node }; rules: Node[]; palette: Palette; unsettled: { open: number; parked: number }; compact: boolean };

/** Every pair of PAIRS in every theme. The compact form lists a pair of colours once, however many tokens show it. */
function contrastRows(p: Parts): Node[] {
  const rows: Node[] = [];
  const contexts = ((p.modes.theme as Node).contexts ?? {}) as Record<string, Node>;
  for (const [theme, ctx] of Object.entries(contexts)) {
    const trees = [ctx, p.tokens];
    for (const [fg, bg, min] of PAIRS) {
      const [f, b] = [hexAt(fg, trees), hexAt(bg, trees)];
      if (!f || !b || (min === 3 && f === b)) continue; // a role that repeats the page colour is not drawn on it
      if (p.compact && rows.some((r) => r.theme === theme && r.fg_hex === f && r.bg_hex === b && r.min === min)) continue;
      rows.push({ foreground: fg, background: bg, theme, fg_hex: f, bg_hex: b, wcag: round(contrast(f, b)), min, pass: contrast(f, b) >= min });
    }
  }
  return rows;
}

function aliasesIn(value: unknown): string[] {
  if (typeof value === "string") return /^\{.+\}$/.test(value) ? [value.slice(1, -1)] : [];
  return value && typeof value === "object" ? Object.values(value).flatMap(aliasesIn) : [];
}

/** Deterministic checks of the file against itself. A failed one is reported with the reason, never repaired silently. */
function consistencyChecks(p: Parts): { id: string; pass: boolean; detail?: string }[] {
  const base = p.tokens;
  const flat = p.visuals as { colors: Record<string, string>; typography: { heading_font: string; body_font: string; mono_font: string; h1_font: string; scale: Record<string, string> } };
  const contexts = Object.values(p.modes as Record<string, { contexts: Record<string, Node> }>).flatMap((m) => Object.values(m.contexts));
  // the base tree on its own, then every mode context laid over it
  const broken = [[base], ...contexts.map((ctx) => [ctx, base])].flatMap((trees) =>
    [...walkTokens(trees[0])].flatMap(([path, t]) => aliasesIn(t.$value).filter((a) => resolveValue(a, trees) === undefined).map((a) => `${path} → ${a}`)),
  );
  const first = (role: string) => (resolveValue(`font.family.${role}`, [base]) as string[] | undefined)?.[0];
  const flatMismatch = [
    ...ROLES.filter((r) => !same(flat.colors[r.flat], hexAt(`color.role.${r.role}`, [base]))).map((r) => `colors.${r.flat}`),
    ...(["heading", "body", "mono"] as const).filter((r) => flat.typography[`${r}_font`] !== first(r)).map((r) => `${r}_font`),
    ...["h1", "h2", "body"].filter((k) => flat.typography.scale[k] !== px((resolveValue(`type.${k}`, [base]) as { fontSize: { value: number } }).fontSize.value)).map((k) => `scale.${k}`),
  ];
  const sizes = ["h1", "h2", "h3", "h4", "h5", "h6"].map((k) => (resolveValue(`type.${k}`, [base]) as { fontSize: { value: number } } | undefined)?.fontSize.value).filter((v): v is number => v !== undefined);
  const bodySize = (resolveValue("type.body", [base]) as { fontSize: { value: number } }).fontSize.value;
  const brand = Object.entries(p.palette.group);
  const settled = (t: Tok) => ["declared", "confirmed"].includes(provOf(t).status);
  const twins = brand.flatMap(([a, ta], i) => brand.slice(i + 1).filter(([b, tb]) => deltaE00(p.palette.hex[a], p.palette.hex[b]) < 2 && !(settled(ta) && settled(tb))).map(([b]) => `${a}/${b}`));
  // what the owner rejected in an A/B answer must not be the value of the token the answer was about
  const violated = p.rules.flatMap((r) => {
    const check = r.check as { type: string; params: { token?: string; banned?: string[] } };
    if (r.status !== "confirmed" || !check.params.token || !check.params.banned) return [];
    const value = resolveValue(check.params.token, [base]) as { hex?: string } | string[] | undefined;
    const now = Array.isArray(value) ? value[0] : value?.hex;
    return check.params.banned.some((b) => same(b, now)) ? [`${r.id}: ${check.params.token} is ${now}`] : [];
  });
  const stacks = p.fonts.flatMap((f) => (f.roles as string[]).filter((r) => JSON.stringify(resolveValue(`font.family.${r}`, [base])) !== JSON.stringify(f.stack)).map((r) => `${f.family}/${r}`));
  const check = (id: string, problems: string[], detail?: string) => ({ id, pass: !problems.length, ...(problems.length ? { detail: detail ?? problems.slice(0, 6).join("; ") } : {}) });
  return [
    check("aliases_resolve", broken),
    // parked questions were not asked: their leading value is exported unconfirmed, so they count as open here
    check("no_open_questions", p.unsettled.open + p.unsettled.parked ? [`${p.unsettled.open} open, ${p.unsettled.parked} parked`] : []),
    check("flat_matches_tokens", flatMismatch),
    check("type_scale_monotonic", sizes.some((s, i) => (i > 0 && s >= sizes[i - 1]) || s < bodySize) ? [`headings ${sizes.join(" > ")} px, body ${bodySize} px`] : []),
    check("no_near_duplicate_primitives", twins, `${twins.length} pair(s) of brand colours closer than 2 ΔE00: ${twins.slice(0, 6).join(", ")}`),
    check("no_rejected_value_in_its_role", violated),
    check("font_stacks_match_tokens", stacks),
    check("flat_h1_font_matches_heading_font", flat.typography.h1_font === flat.typography.heading_font ? [] : [`scale.h1 is set in ${flat.typography.h1_font}, heading_font says ${flat.typography.heading_font}`]),
  ];
}

function buildQuality(p: Parts): Node {
  const st = (path: string): TextStatus => {
    const t = getNode(p.tokens, path);
    return isTok(t) ? provOf(t).status : "not_found";
  };
  const voice = p.voice as { audience: { status: TextStatus }; tone: { status: TextStatus }[]; keywords: { status: TextStatus }[]; boilerplate: Record<string, { status: TextStatus }> };
  const logos = (p.assets.logos as { for_background: string; status: TextStatus }[]) ?? [];
  const logoFor = (bg: string): TextStatus => logos.find((l) => l.for_background === bg)?.status ?? "not_found";
  const unloadable = p.fonts.filter((f) => (f.source as { kind: string }).kind === "unknown").map((f) => f.family);
  const confirmedRules = p.rules.filter((r) => r.status === "confirmed").length;
  // [slot, weight, status, what to ask for]. Weight 3: nothing on brand can be rendered without it.
  const slots: [string, number, TextStatus, string][] = [
    ["color.primary", 3, st("color.role.primary"), "Confirm the primary colour."],
    ["color.text", 3, st("color.role.on-surface"), "Confirm the text colour."],
    ["color.background", 3, st("color.role.background"), "Confirm the page background."],
    ["font.body", 3, st("font.family.body"), "Confirm the body typeface."],
    ["font.heading", 3, st("font.family.heading"), "Confirm the heading typeface."],
    ["color.secondary", 2, st("color.role.secondary"), "Do you have a second brand colour? If so, which one?"],
    ["color.accent", 2, st("color.role.accent"), "Do you have an accent colour? If so, which one?"],
    ["color.surface", 2, st("color.role.surface"), "Confirm the colour of cards and panels."],
    ["type.scale", 2, st("type.h1"), "Upload a document or page that shows your heading and body sizes."],
    ["assets.logo", 2, logoFor("light"), "Upload the logo (SVG preferred) for light backgrounds, or confirm the one found."],
    ["voice.tone", 2, voice.tone[0]?.status ?? "not_found", "Upload a tone-of-voice or writing guide."],
    ["voice.audience", 2, voice.audience.status, "Who do you write for? One sentence, or point to the page that says it."],
    ["fonts.loadable", 2, unloadable.length ? "not_found" : "measured", `Upload the font files (or name the licence) for ${unloadable.join(" and ") || "your typefaces"}.`],
    ["color.muted", 1, st("color.role.on-surface-variant"), "Confirm the secondary text colour."],
    ["font.mono", 1, st("font.family.mono"), "Do you use a monospace face for numbers or code?"],
    ["layout.radius", 1, st("radius.md"), "Sharp or rounded corners?"],
    ["layout.archetype", 1, p.style.archetype.status as TextStatus, "Which of two sample slides looks more like you?"],
    ["layout.density", 1, p.style.density.status as TextStatus, "Airy or dense pages?"],
    ["layout.spacing", 1, "not_found", st("component.document.page-margin") === "measured" ? "Page margins are measured from your PDF. Upload a designed document so gaps can be measured too." : "Upload a designed document so margins and gaps can be measured."],
    ["assets.logo_dark", 1, logoFor("dark"), "Upload the logo for dark backgrounds."],
    ["assets.favicon", 1, (p.assets.favicon as { status: TextStatus } | null)?.status ?? "not_found", "Give the website whose icon is yours, or upload the icon."],
    ["assets.imagery", 1, "not_found", "Upload two or three typical images."],
    ["voice.keywords", 1, voice.keywords[0]?.status ?? "not_found", "Name three to five terms you always use."],
    ["voice.tagline", 1, voice.boilerplate.tagline.status, "What is your tagline?"],
    ["voice.mission", 1, voice.boilerplate.mission.status, "State or confirm the mission sentence."],
    ["color.status", 1, st("color.role.success"), "Do you have colours for success, warning and error?"],
    ["color.chart", 1, st("color.chart.1"), "Confirm the chart colour order."],
    ["print.color", 1, Object.keys(p.palette.print).length ? "declared" : "not_found", "Upload a print guideline (CMYK / Pantone values)."],
    ["rules.confirmed", 1, confirmedRules >= 2 ? "confirmed" : "not_found", "Answer the open questions and confirm the rules read from your guide."],
  ];
  const total = slots.reduce((s, [, w]) => s + w, 0);
  const coverage = slots.reduce((s, [, w, status]) => s + (status === "defaulted" || status === "not_found" ? 0 : w), 0) / total;
  const trust = slots.reduce((s, [, w, status]) => s + w * TRUST[status], 0) / total;
  const pairs = contrastRows(p);
  const contrastShare = pairs.length ? pairs.filter((r) => r.pass).length / pairs.length : 0;
  const checks = consistencyChecks(p);
  const consistency = checks.filter((x) => x.pass).length / checks.length;
  const score = Math.round(100 * (0.3 * coverage + 0.4 * trust + 0.15 * contrastShare + 0.15 * consistency));

  const byStatus: Record<string, number> = {};
  const byTier: Record<string, Record<string, number>> = {};
  for (const [path, t] of walkTokens(p.tokens)) {
    const s = provOf(t).status;
    const tier = path.startsWith("component.") ? "3_component" : /^(color\.(role|chart)|font\.family)\./.test(path) ? "2_semantic" : /^(color\.ramp|radius)\./.test(path) ? "1_derived_scale" : "1_primitive";
    byStatus[s] = (byStatus[s] ?? 0) + 1;
    (byTier[tier] ??= {})[s] = (byTier[tier][s] ?? 0) + 1;
  }
  const count = Object.values(byStatus).reduce((a, b) => a + b, 0);
  const facts = (byStatus.confirmed ?? 0) + (byStatus.declared ?? 0) + (byStatus.measured ?? 0);
  // what confirming a slot would add to the score: its trust gap, plus coverage if it holds no brand value today
  const gain = (w: number, s: TextStatus) => round((100 * (0.4 * w * (1 - TRUST[s]) + (s === "defaulted" || s === "not_found" ? 0.3 * w : 0))) / total, 1);
  return {
    score,
    grade: score >= 85 ? "A" : score >= 70 ? "B" : score >= 50 ? "C" : "D",
    renderable: slots.every(([, w, s]) => w < 3 || TRUST[s] > 0.1),
    formula: "score = 100 x (0.30 coverage + 0.40 trust + 0.15 contrast + 0.15 consistency)",
    coverage: round(coverage, 3),
    trust: round(trust, 3),
    contrast: round(contrastShare, 3),
    consistency: round(consistency, 3),
    tokens: { total: count, by_status: byStatus, by_tier: byTier, share_brand_fact: round(facts / count, 3), share_guess: round(1 - facts / count, 3) },
    slots: slots.map(([id, weight, status]) => ({ id, weight, status })),
    contrast_pairs: pairs,
    consistency_checks: checks,
    next_actions: slots
      .filter(([, , s]) => TRUST[s] < 0.9)
      .map(([slot, w, status, ask]) => ({ slot, ask, status, gain_points: gain(w, status) }))
      .sort((a, b) => b.gain_points - a.gain_points)
      .slice(0, 8),
  };
}

// ------------------------------------------------------------------------------------ the file

/** The flat v1 block, never empty where the schema forbids it, with the v2 extras a renderer can read without the tree. */
function flatVisuals(v1: V1, c: Colors, tokens: Node, fonts: Fonts, levels: Map<string, Level>, style: { archetype: Node; density: Node }, ob: Onboarding | null, changes: Change[]): Node {
  const fs = (ob?.field_status ?? {}) as Record<string, string>;
  const colors: Node = {};
  // v1's key order; ROLES is in the order the fallbacks need
  for (const flat of ["primary", "secondary", "accent", "background", "surface", "text_primary", "text_secondary"] as const) colors[flat] = isHex(v1.visuals.colors[flat]) ? v1.visuals.colors[flat] : c.hex[ROLES.find((r) => r.flat === flat)!.role];
  for (const extra of ["on-primary", "on-secondary", "on-accent", "surface-container", "outline", "outline-variant", "success"]) if (c.hex[extra]) colors[extra.replace(/-/g, "_")] = c.hex[extra];
  colors.chart = Object.keys((getNode(tokens, "color.chart") ?? {}) as Node).map((n) => hexAt(`color.chart.${n}`, [tokens]));

  const scale: Record<string, string> = {};
  for (const k of ["h1", "h2", "body"] as const) {
    const l = levels.get(k)!;
    scale[k] = px(l.px);
    const was = v1.visuals.typography.scale[k];
    // pt becomes px; a level v1 has no size for is filled by the rule on its token
    if (was !== scale[k]) changes.push({ field: `visuals.typography.scale.${k}`, v1_value: was ?? null, v1_status: fs[`visuals.typography.scale.${k}`] ?? null, value: scale[k], status: l.prov.status, rule: l.prov.rule });
  }
  const known = (["h1", "h2", "body"] as const).map((k) => levels.get(k)!);
  const h1Family = levels.get("h1")!.family;
  const css = (role: string) => ((resolveValue(`font.family.${role}`, [tokens]) as string[] | undefined) ?? []).map((f) => (/^[a-z-]+$/.test(f) ? f : `'${f}'`)).join(", ");
  const slide = (part: string) => px((resolveValue(`component.slide.${part}.type`, [tokens]) as { fontSize: { value: number } }).fontSize.value);
  return {
    colors,
    typography: {
      heading_font: fonts.first.heading,
      body_font: fonts.first.body,
      mono_font: fonts.first.mono,
      scale,
      display_font: fonts.first.display ?? null,
      h1_font: typeof h1Family === "string" ? fonts.first[h1Family.slice(1, -1).split(".").pop()!] : (h1Family as string[])[0],
      stacks: Object.fromEntries(Object.keys(fonts.family).map((r) => [r, css(r)])),
      weights: Object.fromEntries(known.filter((l) => !l.missing.includes("fontWeight")).map((l) => [l.key, l.weight])),
      line_heights: Object.fromEntries(known.filter((l) => !l.missing.includes("lineHeight")).map((l) => [l.key, l.line])),
      font_css_url: null, // no source of a font file is known, and no stand-in is named
      slide_scale: { title: slide("title"), heading: slide("heading"), body: slide("body"), caption: slide("caption") },
    },
    assets: v1.visuals.assets,
    layout_preferences: { border_radius: px((resolveValue("radius.md", [tokens]) as { value: number }).value), style_archetype: style.archetype.value, density: style.density.value },
  };
}

/** Projects the v1 export onto master_brand.json v2. Pure: no I/O, and no clock except session.updated_at. */
export function toV2(v1: V1, session: Session, opts: V2Options = {}): Record<string, unknown> {
  const compact = !!opts.compact;
  const ob = "onboarding" in v1 ? v1.onboarding : null;
  const changes: Change[] = [];
  const palette = brandPalette(ob, session, compact);
  const roles = resolveRoles(v1, ob, session, palette, compact, changes);
  const { tree: color, c } = buildColors(v1, ob, roles, palette, compact);
  const fonts = buildFonts(v1, ob, session, compact, changes);
  const levels = buildType(v1, ob, session, fonts);
  const weight = weightTokens(levels);
  const tokens: Node = {
    color,
    font: { family: fonts.family, ...(Object.keys(weight).length ? { weight } : {}) },
    type: Object.fromEntries([...levels].map(([k, l]) => [k, typeToken(l)])),
    radius: radiusTokens(v1, ob, changes),
    component: buildComponents(c, levels, Object.keys(color.chart as Node).length, ob, opts.margin),
  };
  const modes = buildModes(c, tokens, ob);
  demoteDerived([tokens]);
  for (const mode of Object.values(modes) as { contexts: Record<string, Node> }[]) for (const ctx of Object.values(mode.contexts)) demoteDerived([ctx, tokens]);
  const style = buildStyle(v1, ob, changes);
  const visuals = flatVisuals(v1, c, tokens, fonts, levels, style, ob, changes);
  const voice = buildVoice(v1, ob, session);
  const assets = buildAssets(v1, session);
  const rules = buildRules(session, c);

  // the two v1 keys the schema is stricter about than v1
  const brandId = /^[a-z0-9][a-z0-9-]*$/.test(v1.brand_id) ? v1.brand_id : keyOf(v1.brand_id) || "unnamed";
  if (brandId !== v1.brand_id) changes.push({ field: "brand_id", v1_value: v1.brand_id, v1_status: null, value: brandId, status: "derived", note: "The schema allows lower-case letters, digits and hyphens only." });
  if (!v1.identity.name) changes.push({ field: "identity.name", v1_value: null, v1_status: null, value: brandId, status: "defaulted", note: "No company was entered: the brand id stands in for the name." });

  // field_status and `derived` follow the values: a field v2 had to fill says so in the same two places v1 uses
  const fieldStatus: Record<string, string> = { ...((ob?.field_status ?? {}) as Record<string, string>) };
  const derived: Record<string, string> = { ...(ob?.derived ?? {}) };
  for (const ch of changes) {
    // a unit conversion keeps the status v1 gave the value; only a field v2 had to fill gets a new one
    if (!ch.field.startsWith("visuals.") || (ch.v1_status && ch.v1_status !== "not_found")) continue;
    fieldStatus[ch.field] = ch.status;
    if (ch.rule) derived[ch.field] = RULES[ch.rule];
  }
  const count = (status: string) => session.questions.filter((q) => q.status === status).length;
  const unsettled = { open: ob?.open_questions ?? count("open"), parked: ob?.parked_questions?.length ?? count("parked") };
  const quality = buildQuality({ tokens, modes, fonts: fonts.registry, visuals, voice, assets, style, rules, palette, unsettled, compact });

  const doc: Record<string, unknown> = {
    $schema: "https://markedown.local/schema/master_brand.v2.schema.json",
    schema_version: "2.0",
    brand_id: brandId,
    source_url: v1.source_url,
    updated_at: v1.updated_at,
    identity: { ...v1.identity, name: v1.identity.name || brandId },
    visuals,
    learned_preferences: v1.learned_preferences,
    onboarding: {
      ...(ob ?? {}),
      note:
        `${ob?.note ?? ""} v2: the flat values are never empty where the schema forbids it, and flat sizes are px (1 pt = 4/3 px); ` +
        "what v2 filled or converted is listed in v2_changes with the v1 value, and tokens[...].$extensions says how each value got here.",
      field_status: fieldStatus,
      derived,
      v2_changes: changes,
    },
    tokens,
    modes,
    fonts: fonts.registry,
    assets,
    style,
    voice,
    rules,
    derivation_rules: {},
    quality,
    evidence_ref: { file: "brand-file.json", id_prefix: "ev_", rows: session.evidence.length },
  };
  // only the rules this file really uses, found by their id anywhere in it
  const text = JSON.stringify(doc);
  doc.derivation_rules = Object.fromEntries(Object.entries(RULES).filter(([id]) => text.includes(`"${id}"`) || text.includes(`(${id})`)));
  return doc;
}

/** The session's brand in the v2 format: today's export, projected. */
export async function buildMasterBrandV2(session: Session, opts: V2Options = {}): Promise<Record<string, unknown>> {
  const lefts: number[] = [];
  for (const file of session.files) {
    if (file.kind !== undefined && file.kind !== "pdf") continue;
    const m = await loadMeasurement(session.id, file.id);
    if (m?.margins && m.source === "pdf") lefts.push(m.margins.left);
  }
  const margin = lefts.length && !opts.margin ? { pt: [...lefts].sort((a, b) => a - b)[lefts.length >> 1], files: lefts.length } : opts.margin;
  return toV2(await buildMasterBrand(session), session, { ...opts, margin });
}
