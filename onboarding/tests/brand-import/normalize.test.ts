import assert from "node:assert/strict";
import { test } from "node:test";
import { contrast } from "@/lib/color";
import { fetchBranding } from "@/lib/brandImport/firecrawlClient";
import { contrastWarnings, normalizeBranding, sanitizeDraft } from "@/lib/brandImport/normalize";
import type { BrandDraft, RawBranding } from "@/lib/brandImport/types";

// mock mode: the three fixtures, picked by a word in the host name
const load = (host: string) => fetchBranding(`https://${host}/`, { mock: true });
const HEX = /^#[0-9A-F]{6}$/;

function everyColor(draft: BrandDraft): (string | null)[] {
  const { semantic, ...main } = draft.colors;
  return [...Object.values(main), ...Object.values(semantic)];
}

test("complete fixture: every section is filled and every colour is uppercase hex", async () => {
  const raw = await load("northwind-labs.example");
  assert.equal(raw.fixture, "complete.json");
  const d = normalizeBranding(raw);

  assert.equal(d.colorScheme, "light");
  assert.deepEqual(d.colors, {
    primary: "#FF6B35",
    secondary: "#004E89", // from rgb(0, 78, 137)
    accent: "#F57A00", // from hsl(30, 100%, 48%)
    background: "#FFFDF9",
    surface: null, // Firecrawl names no surface colour
    text: "#1A1A1A",
    textMuted: "#5F5E5D", // rgba(26, 26, 26, 0.7) over the page background
    onPrimary: "#FFFFFF",
    semantic: { success: "#2E8B57", warning: "#F5A524", error: "#D7263D", link: "#004E89" },
  });
  for (const c of everyColor(d)) if (c !== null) assert.match(c, HEX);

  assert.deepEqual(d.typography, {
    headingFont: "Fraunces",
    bodyFont: "Inter",
    monoFont: "Roboto Mono",
    headingFromBody: false,
    scale: { h1: 48, h2: 36, h3: 24, body: 16, small: 14 },
    weights: { light: 300, regular: 400, medium: 500, bold: 700 },
  });
  assert.deepEqual(d.spacing, { baseUnit: 8, radius: 8 });
  assert.equal(d.assets.logoSource, "logo");
  assert.match(d.assets.logoUrl ?? "", /^data:image\/svg\+xml,/);
  assert.equal(d.assets.faviconUrl, "https://northwind-labs.example/favicon.ico");
  assert.equal(d.assets.ogImageUrl, "https://northwind-labs.example/og-image.png");
  assert.ok(d.assets.screenshotUrl);
  assert.deepEqual(d.voice, { tone: "professional", energy: "medium", audience: "Operations managers at field service companies with 20 to 200 technicians" });

  assert.equal(d.meta.provider, "firecrawl");
  assert.equal(d.meta.sourceUrl, "https://northwind-labs.example/");
  assert.equal(d.meta.brandName, "Northwind Labs");
  assert.equal(d.meta.mock, true);
  assert.ok(!Number.isNaN(Date.parse(d.meta.extractedAt)));
  assert.deepEqual(d.meta.confidence, { colors: 1, typography: 1, spacing: 1, assets: 1, voice: 1 });
});

test("complete fixture: white button text on the orange primary is flagged, and nothing is changed", async () => {
  const d = normalizeBranding(await load("northwind-labs.example"));
  assert.equal(d.warnings.length, 1);
  const [w] = d.warnings;
  assert.equal(w.pair, "button-text-on-primary");
  assert.equal(w.foreground, "#FFFFFF");
  assert.equal(w.background, "#FF6B35");
  assert.equal(w.required, 4.5);
  assert.ok(w.ratio > 2.8 && w.ratio < 2.9, `ratio ${w.ratio}`);
  // flagged, not fixed
  assert.equal(d.colors.onPrimary, "#FFFFFF");
  assert.equal(d.colors.primary, "#FF6B35");
});

test("sparse fixture: what is missing is null, and the draft still has its whole shape", async () => {
  const raw = await load("sparse-bakery.example");
  assert.equal(raw.fixture, "sparse.json");
  const d = normalizeBranding(raw);

  assert.equal(d.colorScheme, null);
  assert.equal(d.colors.primary, "#7A4B2A");
  assert.equal(d.colors.background, "#FFFFFF"); // from #FFF
  assert.deepEqual(
    [d.colors.secondary, d.colors.accent, d.colors.surface, d.colors.text, d.colors.textMuted, d.colors.onPrimary],
    [null, null, null, null, null, null],
  );
  assert.deepEqual(d.colors.semantic, { success: null, warning: null, error: null, link: null });
  assert.deepEqual(d.typography, { headingFont: null, bodyFont: null, monoFont: null, headingFromBody: false, scale: {}, weights: { light: null, regular: null, medium: null, bold: null } });
  assert.deepEqual(d.spacing, { baseUnit: null, radius: null });
  assert.equal(d.assets.logoSource, "logo");
  assert.ok(d.assets.logoUrl);
  assert.deepEqual([d.assets.faviconUrl, d.assets.ogImageUrl, d.assets.screenshotUrl], [null, null, null]);
  assert.deepEqual(d.voice, { tone: null, energy: null, audience: null });
  assert.deepEqual(d.warnings, []); // no text colour, so no pair to measure
  assert.deepEqual(d.meta.confidence, { colors: 0.33, typography: 0, spacing: 0, assets: 0.25, voice: 0 });
});

test("dark fixture: light text on a dark page, fallbacks for logo and heading font", async () => {
  const raw = await load("darkline.example");
  assert.equal(raw.fixture, "dark.json");
  const d = normalizeBranding(raw);

  assert.equal(d.colorScheme, "dark");
  assert.equal(d.colors.background, "#0B0D12");
  assert.equal(d.colors.text, "#F2F4F8"); // rgb(242 244 248)
  assert.equal(d.colors.textMuted, "#8A8C91"); // 55 % of the text colour over the dark page, not over white
  assert.equal(d.colors.surface, "#141821"); // the input's background stands in
  assert.equal(d.colors.secondary, null);
  // missing heading font → body font
  assert.equal(d.typography.bodyFont, "Geist");
  assert.equal(d.typography.headingFont, "Geist");
  assert.equal(d.typography.headingFromBody, true);
  assert.equal(d.typography.monoFont, "Geist Mono");
  assert.deepEqual(d.typography.weights, { light: null, regular: 400, medium: 500, bold: 600 });
  assert.deepEqual(d.spacing, { baseUnit: 4, radius: 9999 });
  // no top-level logo → images.logo
  assert.equal(d.assets.logoSource, "images.logo");
  assert.match(d.assets.logoUrl ?? "", /^data:image\/svg\+xml,/);
  assert.equal(d.assets.ogImageUrl, null);
  assert.equal(d.voice.tone, "modern");
  // text on background is fine; white on the violet button is just under 4.5
  assert.ok(contrast(d.colors.text!, d.colors.background!) > 15);
  assert.deepEqual(d.warnings.map((w) => w.pair), ["button-text-on-primary"]);
});

test("recorded fixture: a real answer for firecrawl.dev maps cleanly", async () => {
  const raw = await load("www.firecrawl.dev");
  assert.equal(raw.fixture, "firecrawl.dev.json"); // a fixture named after the domain wins over the samples
  const d = normalizeBranding(raw);

  assert.equal(d.colorScheme, "light");
  assert.deepEqual(d.colors, {
    primary: "#FF4C00",
    secondary: "#F9C2AB",
    accent: "#FF4D00",
    background: "#F9F9F9",
    surface: null, // the input's background is "transparent": no colour
    text: "#262626",
    textMuted: null, // this answer has no textSecondary
    onPrimary: "#FFFFFF",
    semantic: { success: null, warning: null, error: null, link: "#FF4D00" },
  });
  // real answers give each font a role; "Geist Mono" is only found through role "monospace"
  assert.deepEqual(d.typography, {
    headingFont: "Suisse",
    bodyFont: "Suisse",
    monoFont: "Geist Mono",
    headingFromBody: false,
    scale: { h1: 52, h2: 52, body: 16 },
    weights: { light: null, regular: null, medium: null, bold: null }, // no fontWeights in this answer
  });
  assert.deepEqual(d.spacing, { baseUnit: 4, radius: 6 });
  assert.equal(d.assets.logoSource, "logo");
  assert.match(d.assets.logoUrl ?? "", /^data:image\/svg\+xml;utf8,%3Csvg/); // the logo comes inline, not as a link
  assert.match(d.assets.faviconUrl ?? "", /^https:\/\/www\.firecrawl\.dev\//);
  assert.match(d.assets.ogImageUrl ?? "", /^https:\/\/www\.firecrawl\.dev\//);
  assert.match(d.assets.screenshotUrl ?? "", /^https:\/\/storage\.googleapis\.com\//);
  assert.deepEqual(d.voice, { tone: "modern", energy: "medium", audience: "developers" });
  assert.equal(d.meta.brandName, "Firecrawl");
  // Firecrawl's own scores are kept next to our coverage count
  assert.deepEqual(d.meta.providerConfidence, { overall: 0.94, colors: 0.88, buttons: 1 });
  assert.deepEqual(d.meta.confidence, { colors: 0.83, typography: 0.75, spacing: 1, assets: 1, voice: 1 });
  // white on Firecrawl's own orange button is 3.34:1
  assert.deepEqual(d.warnings.map((w) => [w.pair, w.ratio]), [["button-text-on-primary", 3.34]]);
  assert.equal(raw.metadata.creditsUsed, 1);
});

test("font roles: a family listed only in `fonts` is placed by its role", () => {
  const raw = (fonts: unknown[]): RawBranding => ({ requestedUrl: "https://x.example/", fetchedAt: new Date().toISOString(), mock: true, branding: { fonts }, screenshot: null, metadata: {}, markdown: null, warning: null });
  const t = normalizeBranding(raw([{ family: "JetBrains Mono", role: "monospace" }, { family: "Recoleta", role: "heading" }, { family: "Inter", role: "body" }])).typography;
  assert.deepEqual([t.headingFont, t.bodyFont, t.monoFont, t.headingFromBody], ["Recoleta", "Inter", "JetBrains Mono", false]);
  // a mono font is never taken for the body font just because it is listed first
  const mono = normalizeBranding(raw([{ family: "Geist Mono", role: "monospace" }, { family: "Geist" }])).typography;
  assert.deepEqual([mono.bodyFont, mono.monoFont], ["Geist", "Geist Mono"]);
  assert.equal(normalizeBranding(raw([{ family: "Geist Mono", role: "code" }])).typography.bodyFont, null);
  assert.equal(normalizeBranding(raw([])).meta.providerConfidence, null);
});

test("logo fallback order: logo, images.logo, favicon, og image", () => {
  const raw = (branding: RawBranding["branding"], metadata: Record<string, unknown> = {}): RawBranding => ({ requestedUrl: "https://x.example/", fetchedAt: new Date().toISOString(), mock: true, branding, screenshot: null, metadata, markdown: null, warning: null });
  const images = { logo: "https://x.example/l.svg", favicon: "https://x.example/f.ico", ogImage: "https://x.example/o.png" };
  assert.equal(normalizeBranding(raw({ logo: "https://x.example/top.svg", images })).assets.logoSource, "logo");
  assert.equal(normalizeBranding(raw({ images })).assets.logoSource, "images.logo");
  assert.equal(normalizeBranding(raw({ logo: null, images: { ...images, logo: null } })).assets.logoSource, "favicon");
  assert.equal(normalizeBranding(raw({ images: { ogImage: images.ogImage } })).assets.logoUrl, images.ogImage);
  assert.equal(normalizeBranding(raw({}, { favicon: "https://x.example/meta.ico" })).assets.logoSource, "favicon");
  // nothing usable: a script address is not an image
  const none = normalizeBranding(raw({ logo: "javascript:alert(1)", images: { logo: "ftp://x.example/l.png" } }));
  assert.deepEqual([none.assets.logoUrl, none.assets.logoSource], [null, null]);
});

test("garbage in: wrong types never throw and never reach the draft", () => {
  const raw = { requestedUrl: "https://x.example/", fetchedAt: "2026-11-28T10:00:00.000Z", mock: false, screenshot: 7, metadata: null, markdown: null, warning: null,
    branding: { colorScheme: "sepia", colors: "red", fonts: [null, 3, { family: "" }, "Inter, sans-serif"], typography: { fontSizes: { h1: "big", body: "120%", ok: "1.5rem" }, fontWeights: { bold: "heavy", regular: "400" } }, spacing: { baseUnit: -4, borderRadius: {} }, personality: ["loud"], components: 5 } } as unknown as RawBranding;
  const d = normalizeBranding(raw);
  assert.equal(d.colorScheme, null);
  assert.ok(everyColor(d).every((c) => c === null));
  assert.equal(d.typography.bodyFont, "Inter");
  assert.deepEqual(d.typography.scale, { ok: 24 });
  assert.deepEqual(d.typography.weights, { light: null, regular: 400, medium: null, bold: null });
  assert.deepEqual(d.spacing, { baseUnit: null, radius: null });
  assert.equal(d.assets.screenshotUrl, null);
  assert.deepEqual(d.voice, { tone: null, energy: null, audience: null });
  assert.doesNotThrow(() => normalizeBranding({ ...raw, branding: null } as unknown as RawBranding));
});

test("contrast: the WCAG ratio, both pairs, the 4.5 threshold", () => {
  assert.equal(Math.round(contrast("#000000", "#FFFFFF") * 100) / 100, 21);
  assert.equal(contrast("#777777", "#777777"), 1);
  assert.equal(contrast("#FFFFFF", "#000000"), contrast("#000000", "#FFFFFF")); // order does not matter

  const colors = (patch: Partial<BrandDraft["colors"]>): BrandDraft["colors"] => ({ primary: null, secondary: null, accent: null, background: null, surface: null, text: null, textMuted: null, onPrimary: null, semantic: { success: null, warning: null, error: null, link: null }, ...patch });
  // #767676 on white is 4.54:1 (passes), #777777 on white is 4.48:1 (fails)
  assert.deepEqual(contrastWarnings(colors({ text: "#767676", background: "#FFFFFF" })), []);
  const [text] = contrastWarnings(colors({ text: "#777777", background: "#FFFFFF" }));
  assert.deepEqual({ pair: text.pair, ratio: text.ratio, required: text.required }, { pair: "text-on-background", ratio: 4.48, required: 4.5 });
  // both pairs at once
  const both = contrastWarnings(colors({ text: "#AAAAAA", background: "#FFFFFF", onPrimary: "#FFFFFF", primary: "#FFD400" }));
  assert.deepEqual(both.map((w) => w.pair), ["text-on-background", "button-text-on-primary"]);
  // a pair with a missing side is not measured
  assert.deepEqual(contrastWarnings(colors({ text: "#AAAAAA" })), []);
  assert.deepEqual(contrastWarnings(colors({ onPrimary: "#FFFFFF", primary: "#1A1A1A" })), []);
});

test("sanitizeDraft: edits are kept, bad values are dropped, meta cannot be forged", async () => {
  const base = normalizeBranding(await load("northwind-labs.example"));
  const edited = structuredClone(base) as BrandDraft & Record<string, unknown>;
  edited.colors.primary = "rgb(26, 26, 26)"; // any notation is accepted and stored as hex
  edited.colors.accent = "not a colour";
  edited.colors.surface = "#fff";
  edited.typography.headingFont = "  'Recoleta', serif ";
  edited.typography.bodyFont = null;
  edited.spacing.radius = 12;
  edited.spacing.baseUnit = 5000;
  edited.voice.tone = "  warm   and direct ";
  edited.assets.logoUrl = "javascript:alert(1)";
  (edited.meta as Record<string, unknown>).sourceUrl = "https://evil.example/";
  (edited.meta as Record<string, unknown>).provider = "someone-else";

  const out = sanitizeDraft(edited, base);
  assert.equal(out.colors.primary, "#1A1A1A");
  assert.equal(out.colors.accent, null);
  assert.equal(out.colors.surface, "#FFFFFF");
  assert.equal(out.typography.headingFont, "Recoleta");
  assert.equal(out.typography.bodyFont, null);
  assert.deepEqual(out.spacing, { baseUnit: null, radius: 12 });
  assert.equal(out.voice.tone, "warm and direct");
  assert.deepEqual([out.assets.logoUrl, out.assets.logoSource], [null, null]);
  assert.deepEqual(out.meta, base.meta);
  // white on #1A1A1A passes now: the warning is recomputed from the edited colours
  assert.deepEqual(out.warnings, []);

  // an uploaded logo is our own route, for this kind of session id only
  const upload = sanitizeDraft({ ...base, assets: { ...base.assets, logoUrl: "/api/brand-import/logo?sessionId=0123456789abcdef&v=1764324000000" } }, base);
  assert.equal(upload.assets.logoSource, "upload");
  assert.equal(sanitizeDraft({ ...base, assets: { ...base.assets, logoUrl: "/api/file?name=../../x" } }, base).assets.logoUrl, null);
  assert.doesNotThrow(() => sanitizeDraft("nonsense", base));
});
