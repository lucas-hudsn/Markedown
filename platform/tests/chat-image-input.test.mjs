import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const platformRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL?.startsWith("file:") ? fileURLToPath(context.parentURL) : null;
    const ours = parent && !parent.includes(`${path.sep}node_modules${path.sep}`);
    let base = null;
    if (specifier.startsWith("@/")) base = path.join(platformRoot, "src", specifier.slice(2));
    else if (ours && /^\.{1,2}\//.test(specifier) && !path.extname(specifier)) {
      base = path.resolve(path.dirname(parent), specifier);
    }
    if (base) {
      for (const ext of [".ts", ".tsx", "/index.ts"]) {
        if (fs.existsSync(base + ext)) return nextResolve(pathToFileURL(base + ext).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  buildBrandImagePrompt,
  loadStoredBrandImage,
  MAX_REFERENCE_IMAGE_BYTES,
  parseImageDataUrl,
} = await import("../src/lib/image-gen.ts");

const SAMPLE_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const SAMPLE_PNG_URL = `data:image/png;base64,${SAMPLE_PNG_B64}`;

const MOCK_BRAND = {
  brand_id: "telli",
  updated_at: "2026-01-01T00:00:00.000Z",
  source_url: null,
  identity: {
    name: "telli",
    tagline: "Voice AI for customer calls",
    mission: "",
    target_audience: "",
    tone_of_voice: [],
    keywords: [],
  },
  visuals: {
    colors: {
      primary: "#004FE1",
      secondary: "#18181B",
      accent: "#FF480B",
      background: "#FFFFFF",
      surface: "#F5F5F5",
      text_primary: "#111111",
    },
    typography: { heading_font: "Inter", body_font: "Inter", mono_font: null },
    assets: { logo_light: null, logo_dark: null, favicon: null, hero_images: [], generated_assets: [] },
    layout_preferences: { border_radius: "8px", style_archetype: "minimal-technical", density: "balanced" },
  },
  learned_preferences: { presentation_rules: [], visual_edit_rules: [] },
  onboarding: {
    summary: "AI voice platform",
    vision: "",
    sector: null,
    palette: [],
    type_scale: [],
    sources: [],
    document_plan: [],
    avoid: { colors: ["#00FF00"], fonts: [] },
    rule_set_version: 1,
  },
};

test("parseImageDataUrl validates supported raster images and rejects invalid/oversized inputs", () => {
  const png = parseImageDataUrl(SAMPLE_PNG_URL);
  assert.ok(png);
  assert.equal(png.mimeType, "image/png");
  assert.ok(png.data.byteLength > 0);

  const jpg = parseImageDataUrl(`data:image/jpg;base64,${SAMPLE_PNG_B64}`);
  assert.ok(jpg);
  assert.equal(jpg.mimeType, "image/jpeg");

  assert.equal(parseImageDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), null);
  assert.equal(parseImageDataUrl("data:text/plain;base64,SGVsbG8="), null);
  assert.equal(parseImageDataUrl("https://evil.example/logo.png"), null);

  const huge = `data:image/png;base64,${"A".repeat(Math.ceil(((MAX_REFERENCE_IMAGE_BYTES + 100) * 4) / 3))}`;
  assert.equal(parseImageDataUrl(huge), null);
});

test("loadStoredBrandImage enforces brand isolation and rejects SSRF / traversal paths", async () => {
  const inline = await loadStoredBrandImage("telli", SAMPLE_PNG_URL);
  assert.ok(inline);
  assert.equal(inline.mimeType, "image/png");

  assert.equal(await loadStoredBrandImage("telli", "https://example.com/logo.png"), null);
  assert.equal(await loadStoredBrandImage("telli", "/generated/other-brand/ref-1.png"), null);
  assert.equal(await loadStoredBrandImage("telli", "/generated/telli/../other/ref-1.png"), null);
  assert.equal(await loadStoredBrandImage("telli", "/api/file?sessionId=abc&name=../../etc/passwd"), null);
});

test("buildBrandImagePrompt injects reference guidance when reference images are attached", () => {
  const plain = buildBrandImagePrompt(MOCK_BRAND, "geometric wing", "logo_light", false);
  const guided = buildBrandImagePrompt(MOCK_BRAND, "geometric wing", "logo_light", true);

  assert.doesNotMatch(plain, /attached reference image/i);
  assert.match(guided, /attached reference image/i);
  assert.match(guided, /#004FE1/);
  assert.match(guided, /geometric wing/);

  const darkGuided = buildBrandImagePrompt(MOCK_BRAND, "", "logo_dark", true);
  assert.match(darkGuided, /dark-background logo/i);
});
