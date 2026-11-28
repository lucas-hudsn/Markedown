// Firecrawl's branding output → our own brand tokens (BrandDraft).
// Pure code: nothing here reads the network or the disk, so the review screen can reuse the checks.

import { contrast } from "../color";
import { isHex, toHex } from "./colors";
import type { BrandDraft, ContrastWarning, FirecrawlBranding, LogoSource, RawBranding } from "./types";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): Record<string, unknown> => (isObject(v) ? v : {});

/** A short, clean string or null. */
export function text(v: unknown, max = 200): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

/** "Inter", "'Inter', sans-serif", { family: "Inter" } → Inter */
export function fontName(v: unknown): string | null {
  const raw = Array.isArray(v) ? v[0] : isObject(v) ? v.family : v;
  const first = text(raw)?.split(",")[0]?.replace(/["'`]/g, "").trim();
  if (!first || /^(inherit|initial|unset|serif|sans-serif|monospace|system-ui|ui-sans-serif|ui-serif|ui-monospace|var\(.*)$/i.test(first)) return null;
  return first.slice(0, 80);
}

/** 16, "16px", "1rem", "1.5em" → px. Percentages and anything else → null. */
export function px(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? round(v) : null;
  if (typeof v !== "string") return null;
  const m = /^\s*(\d*\.?\d+)\s*(px|rem|em|pt)?\s*$/i.exec(v);
  if (!m) return null;
  const unit = (m[2] ?? "px").toLowerCase();
  const n = Number(m[1]) * (unit === "rem" || unit === "em" ? 16 : unit === "pt" ? 4 / 3 : 1);
  return Number.isFinite(n) ? round(n) : null;
}

/** 400, "400", "bold" → a CSS font weight between 1 and 1000. */
export function weight(v: unknown): number | null {
  const named: Record<string, number> = { thin: 100, light: 300, normal: 400, regular: 400, medium: 500, semibold: 600, bold: 700, black: 900 };
  const n = typeof v === "string" ? (named[v.trim().toLowerCase()] ?? Number(v)) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 1 && n <= 1000 ? Math.round(n) : null;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Only addresses a browser may load as an image: http(s), or a small inline picture. */
export function assetUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml)[;,]/i.test(t)) return t.length <= 200_000 ? t : null;
  if (t.length > 2000) return null;
  try {
    const u = new URL(t);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** A score between 0 and 1, as Firecrawl sends it, or null. */
const score = (v: unknown) => (typeof v === "number" && v >= 0 && v <= 1 ? round(v) : null);
const share = (found: unknown[]) => round(found.filter((v) => v !== null && v !== undefined).length / found.length);

/**
 * Text on background, and the primary button's text on the primary colour, against WCAG's 4.5:1.
 * Pairs below it are reported. Nothing is changed: the owner decides.
 */
export function contrastWarnings(colors: BrandDraft["colors"]): ContrastWarning[] {
  const pairs: [ContrastWarning["pair"], string, string | null, string | null][] = [
    ["text-on-background", "Text on background", colors.text, colors.background],
    ["button-text-on-primary", "Button text on primary", colors.onPrimary, colors.primary],
  ];
  const out: ContrastWarning[] = [];
  for (const [pair, label, fg, bg] of pairs) {
    if (!isHex(fg) || !isHex(bg)) continue;
    const ratio = Math.round(contrast(fg, bg) * 100) / 100;
    if (ratio < 4.5) out.push({ pair, label, foreground: fg, background: bg, ratio, required: 4.5 });
  }
  return out;
}

export function normalizeBranding(raw: RawBranding): BrandDraft {
  const b: FirecrawlBranding = obj(raw.branding);
  const c = obj(b.colors);
  const typo = obj(b.typography);
  const families = obj(typo.fontFamilies);
  const stacks = obj(typo.fontStacks);
  const sizes = obj(typo.fontSizes);
  const weights = obj(typo.fontWeights);
  const spacing = obj(b.spacing);
  const components = obj(b.components);
  const button = obj(components.buttonPrimary);
  const images = obj(b.images);
  const personality = obj(b.personality);
  const meta = obj(raw.metadata);

  const scheme = b.colorScheme === "dark" || b.colorScheme === "light" ? b.colorScheme : null;
  // the page colour first: half-transparent values are laid over it
  const background = toHex(c.background, scheme === "dark" ? "#000000" : "#FFFFFF");
  const over = background ?? (scheme === "dark" ? "#000000" : "#FFFFFF");
  const hex = (v: unknown) => toHex(v, over);

  const primary = hex(c.primary) ?? hex(button.background);
  const colors: BrandDraft["colors"] = {
    primary,
    secondary: hex(c.secondary),
    accent: hex(c.accent),
    background,
    // Firecrawl names no surface colour; some responses carry one as an extra key
    surface: hex(c.surface) ?? hex(obj(components.card).background) ?? hex(obj(components.input).background),
    text: hex(c.textPrimary) ?? hex(c.text),
    textMuted: hex(c.textSecondary) ?? hex(c.textMuted),
    onPrimary: toHex(button.textColor, primary ?? over),
    semantic: { success: hex(c.success), warning: hex(c.warning), error: hex(c.error), link: hex(c.link) },
  };

  // real answers list each font with a role ("body", "heading", "monospace"); the docs show the family only
  const listed = (Array.isArray(b.fonts) ? b.fonts : []).flatMap((f) => {
    const name = fontName(f);
    return name ? [{ family: name, role: isObject(f) ? (text(f.role)?.toLowerCase() ?? "") : "" }] : [];
  });
  const byRole = (role: RegExp) => listed.find((f) => role.test(f.role))?.family ?? null;
  const MONO = /mono|code/;
  const bodyFont =
    fontName(families.primary) ?? fontName(families.body) ?? fontName(stacks.body) ?? fontName(stacks.paragraph) ?? fontName(stacks.primary) ?? byRole(/body|paragraph|primary|text/) ?? listed.find((f) => !MONO.test(f.role))?.family ?? null;
  const detectedHeading = fontName(families.heading) ?? fontName(stacks.heading) ?? byRole(/heading|display|title/);
  const scale: Record<string, number> = {};
  for (const [key, value] of Object.entries(sizes)) {
    const n = px(value);
    if (n !== null && n > 0 && n <= 400 && /^[a-z0-9_-]{1,24}$/i.test(key)) scale[key] = n;
  }
  const typography: BrandDraft["typography"] = {
    headingFont: detectedHeading ?? bodyFont,
    bodyFont,
    monoFont: fontName(families.code) ?? fontName(families.mono) ?? fontName(stacks.code) ?? fontName(stacks.mono) ?? byRole(MONO),
    headingFromBody: !detectedHeading && !!bodyFont,
    scale,
    weights: { light: weight(weights.light), regular: weight(weights.regular), medium: weight(weights.medium), bold: weight(weights.bold) },
  };

  const baseUnit = px(spacing.baseUnit);
  const radius = px(spacing.borderRadius) ?? px(button.borderRadius);

  // logo → images.logo → favicon → og image
  const candidates: [LogoSource, string | null][] = [
    ["logo", assetUrl(b.logo)],
    ["images.logo", assetUrl(images.logo)],
    ["favicon", assetUrl(images.favicon) ?? assetUrl(meta.favicon)],
    ["ogImage", assetUrl(images.ogImage) ?? assetUrl(meta.ogImage)],
  ];
  const logo = candidates.find(([, url]) => url) ?? [null, null];
  const assets: BrandDraft["assets"] = {
    logoUrl: logo[1],
    logoSource: logo[0],
    faviconUrl: assetUrl(images.favicon) ?? assetUrl(meta.favicon),
    ogImageUrl: assetUrl(images.ogImage) ?? assetUrl(meta.ogImage),
    screenshotUrl: assetUrl(raw.screenshot),
  };

  const voice: BrandDraft["voice"] = {
    tone: text(personality.tone) ?? text(obj(b.tone).voice),
    energy: text(personality.energy),
    audience: text(personality.targetAudience, 400),
  };

  return {
    colorScheme: scheme,
    colors,
    typography,
    spacing: { baseUnit: baseUnit !== null && baseUnit > 0 && baseUnit <= 64 ? baseUnit : null, radius: radius !== null && radius <= 9999 ? radius : null },
    assets,
    voice,
    warnings: contrastWarnings(colors),
    meta: {
      sourceUrl: raw.requestedUrl,
      extractedAt: raw.fetchedAt,
      provider: "firecrawl",
      brandName: text(b.brandName, 120) ?? text(meta.ogSiteName, 120),
      mock: raw.mock,
      providerConfidence: Object.keys(obj(b.confidence)).length ? { overall: score(obj(b.confidence).overall), colors: score(obj(b.confidence).colors), buttons: score(obj(b.confidence).buttons) } : null,
      confidence: {
        colors: share([colors.primary, colors.secondary, colors.accent, colors.background, colors.text, colors.textMuted]),
        typography: share([detectedHeading, bodyFont, Object.keys(scale).length ? 1 : null, Object.values(typography.weights).some((w) => w !== null) ? 1 : null]),
        spacing: share([baseUnit, radius]),
        assets: share([logo[0] === "logo" || logo[0] === "images.logo" ? 1 : null, assets.faviconUrl, assets.ogImageUrl, assets.screenshotUrl]),
        voice: share([voice.tone, voice.energy, voice.audience]),
      },
    },
  };
}

/**
 * The draft the browser sends back after editing, made safe to store: every value is checked again,
 * `meta` is taken from the server's own copy, and the contrast warnings are recomputed.
 */
export function sanitizeDraft(edited: unknown, base: BrandDraft): BrandDraft {
  const e = obj(edited);
  const c = obj(e.colors);
  const s = obj(c.semantic);
  const t = obj(e.typography);
  const w = obj(t.weights);
  const sp = obj(e.spacing);
  const a = obj(e.assets);
  const v = obj(e.voice);
  const hex = (x: unknown) => toHex(x, "#FFFFFF");

  const colors: BrandDraft["colors"] = {
    primary: hex(c.primary),
    secondary: hex(c.secondary),
    accent: hex(c.accent),
    background: hex(c.background),
    surface: hex(c.surface),
    text: hex(c.text),
    textMuted: hex(c.textMuted),
    onPrimary: hex(c.onPrimary),
    semantic: { success: hex(s.success), warning: hex(s.warning), error: hex(s.error), link: hex(s.link) },
  };
  const scale: Record<string, number> = {};
  for (const [key, value] of Object.entries(obj(t.scale)).slice(0, 24)) {
    const n = px(value);
    if (n !== null && n > 0 && n <= 400 && /^[a-z0-9_-]{1,24}$/i.test(key)) scale[key] = n;
  }
  const baseUnit = px(sp.baseUnit);
  const radius = px(sp.radius);
  // an uploaded logo is served by our own route; everything else must be a normal image address
  const ownLogo = typeof a.logoUrl === "string" && /^\/api\/brand-import\/logo\?sessionId=[a-z0-9]{8,32}(&v=\d{1,16})?$/.test(a.logoUrl) ? a.logoUrl : null;
  const logoUrl = ownLogo ?? assetUrl(a.logoUrl);
  const sources: LogoSource[] = ["logo", "images.logo", "favicon", "ogImage", "upload"];
  const headingFont = fontName(t.headingFont);
  const bodyFont = fontName(t.bodyFont);

  return {
    colorScheme: e.colorScheme === "dark" || e.colorScheme === "light" ? e.colorScheme : base.colorScheme,
    colors,
    typography: {
      headingFont: headingFont ?? bodyFont,
      bodyFont,
      monoFont: fontName(t.monoFont),
      headingFromBody: !headingFont && !!bodyFont,
      scale,
      weights: { light: weight(w.light), regular: weight(w.regular), medium: weight(w.medium), bold: weight(w.bold) },
    },
    spacing: { baseUnit: baseUnit !== null && baseUnit > 0 && baseUnit <= 64 ? baseUnit : null, radius: radius !== null && radius <= 9999 ? radius : null },
    assets: {
      logoUrl,
      logoSource: !logoUrl ? null : ownLogo ? "upload" : sources.includes(a.logoSource as LogoSource) && a.logoSource !== "upload" ? (a.logoSource as LogoSource) : base.assets.logoSource,
      faviconUrl: assetUrl(a.faviconUrl),
      ogImageUrl: assetUrl(a.ogImageUrl),
      screenshotUrl: base.assets.screenshotUrl,
    },
    voice: { tone: text(v.tone), energy: text(v.energy), audience: text(v.audience, 400) },
    warnings: contrastWarnings(colors),
    meta: base.meta,
  };
}
