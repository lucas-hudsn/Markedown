import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const platformRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(platformRoot, "..");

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

const { normalizeBrand } = await import("../src/lib/seed.ts");
const { computeSixPillarReadiness, fileHealth, publishPending } = await import("../src/lib/brand.ts");
const {
  compileBrandCssVariables,
  compileOfflineDesignMd,
  MAX_BRAND_IMPORT_BYTES,
  parseAndValidateBrandImport,
} = await import("../src/lib/brand-bundle.ts");
const {
  buildGuidedInterviewQueue,
  computeLiveReadiness,
  formatToolOutcome,
  isAwaitingApprovalStatus,
  normalizeEnginePreviewUrl,
  summarizeToolOutcomes,
  workflowStatusTone,
} = await import("../src/lib/copilot.ts");
const {
  classifyArtifactCategory,
  countPendingReviewArtifacts,
  filterAndSortArtifacts,
  isPendingReviewStatus,
} = await import("../src/lib/artifacts-filter.ts");
const {
  countFilteredRules,
  filterRulesByScopeAndQuery,
  updateRuleAtIndex,
} = await import("../src/lib/memory-rules.ts");

function loadJson(relFromRepo) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relFromRepo), "utf8"));
}

const MUSTERMANN_RAW = loadJson("presentation/data/sample_master_brand.json");
const TELLI_RAW = loadJson("presentation/data/telli_master_brand.json");

const MINIMAL_V1_RAW = {
  brand_id: "acme-minimal",
  updated_at: "2026-01-01T00:00:00.000Z",
  source_url: null,
  identity: {
    name: "Acme Minimal",
    tagline: null,
    mission: "",
    target_audience: null,
    tone_of_voice: [],
    keywords: [],
  },
  visuals: {
    colors: {
      primary: "#1D4ED8",
      secondary: null,
      accent: null,
      background: "#FFFFFF",
      surface: null,
      text_primary: "#111827",
      text_secondary: null,
    },
    typography: {
      heading_font: "Inter",
      body_font: null,
      mono_font: null,
      scale: {},
    },
    assets: {
      logo_light: null,
      logo_dark: null,
      favicon: null,
      hero_images: [],
      generated_assets: [],
    },
    layout_preferences: {
      border_radius: null,
      style_archetype: null,
      density: null,
    },
  },
  learned_preferences: {
    presentation_rules: [],
    visual_edit_rules: [],
  },
  onboarding: {
    summary: null,
    vision: null,
    sector: null,
    palette: [],
    type_scale: [],
    document_plan: [],
    field_status: {
      "identity.tagline": "not_found",
      "visuals.colors.primary": "declared",
      "visuals.assets": "not_found",
    },
    avoid: { colors: [], fonts: [] },
    sources: [],
    rule_set_version: 1,
  },
};

test("normalizeBrand preserves all v2.0 schema fields and rule scopes losslessly for Mustermann & telli", () => {
  for (const [label, raw] of [
    ["Mustermann", MUSTERMANN_RAW],
    ["telli", TELLI_RAW],
  ]) {
    const brand = normalizeBrand(raw);

    assert.equal(brand.meta?.schema_version, "markedown.brand/v2.0", `${label}: schema_version`);
    assert.deepEqual(brand.identity.personas, raw.identity.personas, `${label}: personas`);
    assert.ok(brand.identity.personas.length >= 2, `${label}: has multiple personas`);

    assert.deepEqual(
      brand.identity.messaging_pillars,
      raw.identity.messaging_pillars,
      `${label}: messaging_pillars`,
    );
    assert.ok(brand.identity.messaging_pillars.length >= 3, `${label}: has messaging pillars`);

    assert.deepEqual(
      brand.identity.competitor_positioning,
      raw.identity.competitor_positioning,
      `${label}: competitor_positioning`,
    );
    assert.ok(brand.identity.competitor_positioning.length >= 2, `${label}: has competitors`);

    assert.deepEqual(brand.identity.voice_profile, raw.identity.voice_profile, `${label}: voice_profile`);
    assert.deepEqual(brand.identity.company_profile, raw.identity.company_profile, `${label}: company_profile`);
    assert.deepEqual(brand.identity.legal, raw.identity.legal, `${label}: legal`);

    assert.deepEqual(brand.visuals.color_system, raw.visuals.color_system, `${label}: color_system`);
    assert.deepEqual(
      brand.visuals.spatial_and_surface,
      raw.visuals.spatial_and_surface,
      `${label}: spatial_and_surface`,
    );
    assert.deepEqual(brand.visuals.grammar, raw.visuals.grammar, `${label}: grammar`);
    assert.deepEqual(brand.visuals.sonic_motion, raw.visuals.sonic_motion, `${label}: sonic_motion`);

    // All 4 learned_preferences rule scopes preserved losslessly
    assert.deepEqual(
      brand.learned_preferences.presentation_rules,
      raw.learned_preferences.presentation_rules,
      `${label}: presentation_rules`,
    );
    assert.deepEqual(
      brand.learned_preferences.visual_edit_rules,
      raw.learned_preferences.visual_edit_rules,
      `${label}: visual_edit_rules`,
    );
    assert.deepEqual(
      brand.learned_preferences.document_rules,
      raw.learned_preferences.document_rules,
      `${label}: document_rules`,
    );
    assert.deepEqual(
      brand.learned_preferences.copywriting_rules,
      raw.learned_preferences.copywriting_rules,
      `${label}: copywriting_rules`,
    );
    assert.ok(brand.learned_preferences.presentation_rules.length > 0);
    assert.ok(brand.learned_preferences.visual_edit_rules.length > 0);
    assert.ok(brand.learned_preferences.document_rules.length > 0);
    assert.ok(brand.learned_preferences.copywriting_rules.length > 0);

    // Palette and type_scale should always be populated (derived from v2 color_system / type_styles when empty)
    assert.ok(brand.onboarding.palette.length > 0, `${label}: palette derived or preserved`);
    assert.ok(brand.onboarding.type_scale.length > 0, `${label}: type_scale derived or preserved`);
  }
});

test("computeSixPillarReadiness returns >=90 market-ready for Mustermann & telli and concrete gaps for minimal v1", () => {
  for (const [label, raw] of [
    ["Mustermann", MUSTERMANN_RAW],
    ["telli", TELLI_RAW],
  ]) {
    const brand = normalizeBrand(raw);

    const stored = computeSixPillarReadiness(brand);
    assert.equal(stored.pillars.length, 6, `${label}: stored 6 pillars`);
    assert.ok(stored.overall_score >= 90, `${label}: stored score >= 90 (got ${stored.overall_score})`);
    assert.equal(stored.market_ready, true, `${label}: stored market_ready`);

    const live = computeLiveReadiness(brand);
    assert.equal(live.pillars.length, 6, `${label}: live 6 pillars`);
    assert.ok(live.overall_score >= 90, `${label}: live score >= 90 (got ${live.overall_score})`);
    assert.equal(live.market_ready, true, `${label}: live market_ready`);
  }

  const minimal = normalizeBrand(MINIMAL_V1_RAW);
  assert.deepEqual(minimal.learned_preferences.document_rules, []);
  assert.deepEqual(minimal.learned_preferences.copywriting_rules, []);

  const minReadiness = computeSixPillarReadiness(minimal);
  assert.equal(minReadiness.pillars.length, 6);
  assert.equal(minReadiness.market_ready, false);
  assert.ok(minReadiness.overall_score < 60, `Expected low score for minimal v1, got ${minReadiness.overall_score}`);
  assert.ok(minReadiness.blocking_gaps.length > 0);

  const byId = Object.fromEntries(minReadiness.pillars.map((p) => [p.pillar_id, p]));
  assert.ok(byId.core_identity.missing_signals.some((s) => /tagline/i.test(s)));
  assert.ok(byId.target_market_icp.missing_signals.some((s) => /persona/i.test(s)));
  assert.ok(byId.voice_messaging_proofs.missing_signals.some((s) => /tone of voice/i.test(s)));
  assert.ok(byId.guardrails_constraints.missing_signals.some((s) => /presentation governance rules/i.test(s)));
});

test("fileHealth and publishPending track missing fields, confirm edits, clean empty rules, and bump version", () => {
  const minimal = normalizeBrand(MINIMAL_V1_RAW);
  const before = fileHealth(minimal, {});
  assert.equal(before.total, 3);
  assert.equal(before.found, 1);
  assert.equal(before.missing.length, 2);

  const published = publishPending(minimal, {
    "identity.tagline": { label: "Tagline", from: "Not found", to: "Precision tooling for modern teams" },
    "learned_preferences.document_rules": {
      label: "Document rules",
      from: "",
      to: ["Use DIN 5008 headers", "   ", "Include VAT ID"],
    },
    "learned_preferences.copywriting_rules": {
      label: "Copywriting rules",
      from: "",
      to: ["Avoid hype clichés", ""],
    },
  });

  assert.equal(published.identity.tagline, "Precision tooling for modern teams");
  assert.equal(published.onboarding.field_status["identity.tagline"], "confirmed");
  assert.equal(published.onboarding.rule_set_version, 2);
  assert.deepEqual(published.learned_preferences.document_rules, ["Use DIN 5008 headers", "Include VAT ID"]);
  assert.deepEqual(published.learned_preferences.copywriting_rules, ["Avoid hype clichés"]);

  const after = fileHealth(published, {});
  assert.equal(after.found, 2);
  assert.equal(after.missing.length, 1);
});

test("buildGuidedInterviewQueue sorts weak pillars lowest-score-first and returns empty for 100%-ready v2 brands", () => {
  const mustermann = normalizeBrand(MUSTERMANN_RAW);
  const telli = normalizeBrand(TELLI_RAW);

  assert.deepEqual(buildGuidedInterviewQueue(mustermann), []);
  assert.deepEqual(buildGuidedInterviewQueue(telli), []);

  // Build a partial brand where typography is strong (>= 85) and other pillars vary below 85
  const partial = structuredClone(mustermann);
  partial.identity.tagline = null;
  partial.identity.mission = null;
  partial.identity.personas = [];
  partial.identity.competitor_positioning = [];
  partial.identity.voice_profile = undefined;
  partial.identity.messaging_pillars = [];
  partial.identity.tone_of_voice = [];
  partial.learned_preferences.presentation_rules = [];
  partial.learned_preferences.visual_edit_rules = [];
  partial.learned_preferences.document_rules = [];
  partial.learned_preferences.copywriting_rules = [];
  partial.onboarding.avoid = { colors: [], fonts: [] };

  const queue = buildGuidedInterviewQueue(partial);
  assert.ok(queue.length >= 3, `Expected multiple weak pillars, got ${queue.length}`);
  assert.equal(
    queue.some((item) => item.pillar_id === "typography_hierarchy"),
    false,
    "Strong pillar (>= 85) should be excluded from interview queue",
  );

  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i];
    assert.ok(item.score < 85, `${item.pillar_id} score should be < 85`);
    assert.ok(item.kickoffPrompt.trim().length > 20, `${item.pillar_id} should have non-empty kickoffPrompt`);
    assert.ok(
      Array.isArray(item.quickAnswers) && item.quickAnswers.length >= 2,
      `${item.pillar_id} should have quickAnswers`,
    );
    if (i > 0) {
      assert.ok(
        queue[i - 1].score <= item.score,
        `Queue must be sorted lowest-score-first (${queue[i - 1].score} <= ${item.score})`,
      );
    }
  }
});

test("normalizeEnginePreviewUrl rewrites engine paths and blocks unsafe schemes, external hosts, and traversal", () => {
  assert.equal(
    normalizeEnginePreviewUrl("/outputs/deck-1/deck.html"),
    "/api/engine/outputs/deck-1/deck.html",
  );
  assert.equal(
    normalizeEnginePreviewUrl("outputs/deck-1/deck.html"),
    "/api/engine/outputs/deck-1/deck.html",
  );
  assert.equal(
    normalizeEnginePreviewUrl("http://localhost:8000/outputs/a.png"),
    "/api/engine/outputs/a.png",
  );
  assert.equal(
    normalizeEnginePreviewUrl("http://127.0.0.1:8000/outputs/a.png?v=2"),
    "/api/engine/outputs/a.png?v=2",
  );
  assert.equal(
    normalizeEnginePreviewUrl("/api/engine/outputs/deck-1/deck.html"),
    "/api/engine/outputs/deck-1/deck.html",
  );

  // Security rejections: unsafe schemes, arbitrary external hosts, protocol-relative URLs, path traversal
  assert.equal(normalizeEnginePreviewUrl("javascript:alert(1)"), null);
  assert.equal(normalizeEnginePreviewUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(normalizeEnginePreviewUrl("https://evil.example/x"), null);
  assert.equal(normalizeEnginePreviewUrl("../etc/passwd"), null);
  assert.equal(normalizeEnginePreviewUrl("//evil.example/x"), null);
  assert.equal(normalizeEnginePreviewUrl(""), null);
  assert.equal(normalizeEnginePreviewUrl(null), null);
  assert.equal(normalizeEnginePreviewUrl(undefined), null);
});

test("isAwaitingApprovalStatus, workflowStatusTone, and formatToolOutcome handle all HITL and tool states", () => {
  // HITL awaiting-approval checks
  for (const waiting of [
    "awaiting_plan_approval",
    "awaiting_final_approval",
    "escalated_to_human",
    "awaiting_custom_signoff",
    " AWAITING_FINAL_APPROVAL ",
  ]) {
    assert.equal(isAwaitingApprovalStatus(waiting), true, `Expected awaiting for ${waiting}`);
    assert.equal(workflowStatusTone(waiting), "amber", `Expected amber tone for ${waiting}`);
  }

  for (const done of ["completed", "approved", "Approved & Published ✓"]) {
    assert.equal(isAwaitingApprovalStatus(done), false);
    assert.equal(workflowStatusTone(done), "sage");
  }

  for (const failed of ["failed", "rejected", "error"]) {
    assert.equal(isAwaitingApprovalStatus(failed), false);
    assert.equal(workflowStatusTone(failed), "terracotta");
  }

  for (const neutral of ["running", "queued", "pending", "", null, undefined]) {
    assert.equal(isAwaitingApprovalStatus(neutral), false);
    assert.equal(workflowStatusTone(neutral), "neutral");
  }

  // Tool outcome formatting across running / ok / error / featured / inspect / unknown tools
  const advisorOk = formatToolOutcome({ name: "get_brand_advice", ok: true });
  assert.equal(advisorOk.tone, "terracotta");
  assert.equal(advisorOk.category, "advisor");
  assert.equal(advisorOk.featured, true);
  assert.equal(advisorOk.running, false);
  assert.match(advisorOk.label, /BrandAdvisor/i);

  const advisorRun = formatToolOutcome({ name: "get_brand_advice", ok: true, status: "running" });
  assert.equal(advisorRun.tone, "neutral");
  assert.equal(advisorRun.running, true);
  assert.match(advisorRun.label, /Auditing/i);

  const advisorErr = formatToolOutcome({ name: "get_brand_advice", ok: false });
  assert.equal(advisorErr.tone, "error");
  assert.equal(advisorErr.ok, false);

  const pipelineOk = formatToolOutcome({ name: "run_generation_pipeline", ok: true });
  assert.equal(pipelineOk.category, "pipeline");
  assert.equal(pipelineOk.tone, "terracotta");
  assert.equal(pipelineOk.featured, true);

  const personaOk = formatToolOutcome({ name: "upsert_persona", ok: true });
  assert.equal(personaOk.category, "builder");
  assert.equal(personaOk.tone, "sage");
  assert.equal(personaOk.featured, true);

  const ruleOk = formatToolOutcome({ name: "add_scoped_rule", ok: true });
  assert.equal(ruleOk.category, "guardrail");
  assert.equal(ruleOk.tone, "sage");

  const inspectOk = formatToolOutcome({ name: "get_brand_details", ok: true });
  assert.equal(inspectOk.category, "inspect");
  assert.equal(inspectOk.tone, "neutral");
  assert.equal(inspectOk.featured, false);

  const unknownOk = formatToolOutcome({ name: "custom_brand_check", ok: true });
  assert.equal(unknownOk.label, "Custom Brand Check");
  assert.equal(unknownOk.tone, "sage");
  assert.equal(unknownOk.featured, false);

  const unknownErr = formatToolOutcome({ name: "custom_brand_check", ok: false });
  assert.equal(unknownErr.tone, "error");

  const unknownRun = formatToolOutcome({ name: "custom_brand_check", ok: true, status: "running" });
  assert.equal(unknownRun.label, "Custom Brand Check…");
  assert.equal(unknownRun.tone, "neutral");

  // Deduplication summary
  const summarized = summarizeToolOutcomes(
    [
      { name: "upsert_persona", ok: true },
      { name: "upsert_persona", ok: true },
      { name: "get_brand_details", ok: true },
    ],
    true,
  );
  assert.equal(summarized.length, 1);
  assert.equal(summarized[0].name, "upsert_persona");
  assert.equal(summarized[0].count, 2);
});

test("compileBrandCssVariables emits core + v2 palette/spatial/type tokens and blocks CSS injection", () => {
  const mustermann = normalizeBrand(MUSTERMANN_RAW);
  const css = compileBrandCssVariables(mustermann);

  assert.match(css, /:root\s*\{/);
  assert.match(css, /--brand-primary:\s*#0050D8;/i);
  assert.match(css, /--brand-secondary:\s*#003A9B;/i);
  assert.match(css, /--brand-accent:\s*#FFB000;/i);
  assert.match(css, /--brand-bg:\s*#FFFFFF;/i);
  assert.match(css, /--brand-text:\s*#1F2933;/i);
  assert.match(css, /--brand-font-heading:.*Helvetica Neue/);
  assert.match(css, /--brand-font-body:.*Georgia/);
  assert.match(css, /--brand-font-mono:.*JetBrains Mono/);
  assert.match(css, /--brand-radius:/);
  // v2 extended palette, spatial, and type tokens
  assert.match(css, /--brand-palette-signal-blue:\s*#0050D8;/i);
  assert.match(css, /--brand-type-h1:\s*30pt;/);
  assert.match(css, /--brand-space-unit:/);

  const telli = normalizeBrand(TELLI_RAW);
  const telliCss = compileBrandCssVariables(telli);
  assert.match(telliCss, /--brand-primary:\s*#004FE1;/i);
  assert.match(telliCss, /--brand-palette-/);

  // Security: CSS injection attempts via `;`, `}`, `url(`, `@import`, `/* */`, and backslash escapes must never pass
  const hostile = structuredClone(mustermann);
  hostile.identity.name = "Evil */ } body { background: url(https://evil.example/x); } /*";
  hostile.visuals.colors.primary = "#0050D8; } body { background: url(https://evil.example/pwn); }";
  hostile.visuals.colors.accent = "url(https://evil.example/a.png)";
  hostile.visuals.typography.heading_font = 'Inter"; } @import url(https://evil.example/c.css);';
  hostile.visuals.typography.font_stacks = {
    heading: { name: "Bad", fallback_stack: "Inter; } body { color: red }" },
  };
  hostile.visuals.layout_preferences.border_radius = "8px; background: url(javascript:alert(1))";
  hostile.visuals.typography.scale = {
    h1: "32px",
    evil: "16px \\75 rl(https://evil.example/esc)",
  };
  hostile.onboarding.palette = [
    { token: "color.evil", name: "Evil", value: "#112233; } .x { content: 'pwn' }", status: "declared" },
    { token: "color.good", name: "Good Blue", value: "#123456", status: "declared" },
  ];
  hostile.visuals.color_system = null;

  const safeCss = compileBrandCssVariables(hostile);
  assert.equal(safeCss.includes("url("), false, "Must strip/block url( payloads");
  assert.equal(safeCss.includes("@import"), false, "Must block @import payloads");
  assert.equal(safeCss.includes("javascript:"), false, "Must block javascript: payloads");
  assert.equal(safeCss.includes("evil.example"), false, "Hostile URLs must not survive into CSS");
  assert.equal(safeCss.includes("body {"), false, "Injected CSS rules must not survive");
  assert.equal((safeCss.match(/\{/g) ?? []).length, 1, "Must contain exactly one opening brace (:root)");
  assert.equal((safeCss.match(/\}/g) ?? []).length, 1, "Must contain exactly one closing brace (:root)");
  // Legitimate tokens on the same brand still compile cleanly
  assert.match(safeCss, /--brand-type-h1:\s*32px;/);
  assert.match(safeCss, /--brand-palette-good-blue:\s*#123456;/i);
});

test("compileOfflineDesignMd generates complete structured markdown sections for Mustermann & telli", () => {
  const mustermann = normalizeBrand(MUSTERMANN_RAW);
  const mustermannMd = compileOfflineDesignMd(mustermann);

  assert.match(mustermannMd, /^---\n[\s\S]*?brand_id:\s*"mustermann-prazisionstechnik"[\s\S]*?\n---/);
  assert.match(mustermannMd, /# DESIGN\.md — Mustermann Präzisionstechnik/);
  assert.match(mustermannMd, /## 1\. Brand Identity & Positioning/);
  assert.match(mustermannMd, /## 2\. Voice, Tone & Copy Guardrails/);
  assert.match(mustermannMd, /## 3\. Color System & Accessibility/);
  assert.match(mustermannMd, /## 4\. Typography & Spatial Grammar/);
  assert.match(mustermannMd, /## 5\. Scoped Brand Rules & Negative Constraints/);
  // Includes hex, OKLCH, CMYK, Pantone/RAL print specs & all 4 rule scopes
  assert.match(mustermannMd, /#0050D8/);
  assert.match(mustermannMd, /oklch\(0\.487 0\.218 261\.6\)/);
  assert.match(mustermannMd, /100 \/ 63 \/ 0 \/ 15/);
  assert.match(mustermannMd, /Pantone 2728 C/);
  assert.match(mustermannMd, /### Presentation & Slides Rules/);
  assert.match(mustermannMd, /### Visual & Image AI Rules/);
  assert.match(mustermannMd, /### Documents & Print Rules/);
  assert.match(mustermannMd, /### Copywriting & Voice Rules/);
  assert.match(mustermannMd, /#2F6BFF/);
  assert.match(mustermannMd, /Arial/);

  const telli = normalizeBrand(TELLI_RAW);
  const telliMd = compileOfflineDesignMd(telli);
  assert.match(telliMd, /# DESIGN\.md — telli/);
  assert.match(telliMd, /## 1\. Brand Identity & Positioning/);
  assert.match(telliMd, /## 2\. Voice, Tone & Copy Guardrails/);
  assert.match(telliMd, /## 3\. Color System & Accessibility/);
  assert.match(telliMd, /## 4\. Typography & Spatial Grammar/);
  assert.match(telliMd, /## 5\. Scoped Brand Rules & Negative Constraints/);
  assert.match(telliMd, /#004FE1/);
  assert.match(telliMd, /oklch\(/);
  assert.match(telliMd, /telli Duo/);
});

test("parseAndValidateBrandImport handles v2 Mustermann/telli, minimal v1, validation errors, size limits, and prototype pollution", () => {
  const minimal = normalizeBrand(MINIMAL_V1_RAW);
  const mustermann = normalizeBrand(MUSTERMANN_RAW);

  // 1. Valid v2 Mustermann import onto minimal v1 -> readiness jumps & itemized diff populated
  const mustermannRes = parseAndValidateBrandImport(JSON.stringify(MUSTERMANN_RAW), minimal);
  assert.equal(mustermannRes.ok, true);
  if (mustermannRes.ok) {
    assert.equal(mustermannRes.brand.identity.name, "Mustermann Präzisionstechnik");
    assert.ok(mustermannRes.diff.previousReadinessScore < 60);
    assert.ok(mustermannRes.diff.newReadinessScore >= 90);
    assert.ok(mustermannRes.diff.addedPillars >= 3);
    assert.ok(mustermannRes.diff.addedPersonas >= 2);
    assert.ok(mustermannRes.diff.addedRules > 0);
    assert.ok(mustermannRes.diff.changedFields.includes("identity.name"));
    assert.ok(mustermannRes.diff.changedFields.includes("visuals.colors.primary"));
    assert.ok(mustermannRes.v2Patch.identity);
    assert.ok(mustermannRes.v2Patch.visuals);
    assert.ok(mustermannRes.v2Patch.company_profile);
    assert.ok(mustermannRes.v2Patch.legal);
    assert.ok(mustermannRes.v2Patch.learned_preferences);
    assert.ok(mustermannRes.v2Patch.onboarding);
    assert.ok(mustermannRes.v2Patch.visuals?.assets);
  }

  // 2. Valid v2 telli import onto minimal v1
  const telliRes = parseAndValidateBrandImport(JSON.stringify(TELLI_RAW), minimal);
  assert.equal(telliRes.ok, true);
  if (telliRes.ok) {
    assert.equal(telliRes.brand.identity.name, "telli");
    assert.ok(telliRes.diff.newReadinessScore >= 90);
    assert.ok(telliRes.diff.addedPillars >= 4);
    assert.ok(telliRes.diff.addedPersonas >= 3);
  }

  // 3. Re-importing identical brand shows 0 changes and 0 added items
  const identicalRes = parseAndValidateBrandImport(JSON.stringify(MUSTERMANN_RAW), mustermann);
  assert.equal(identicalRes.ok, true);
  if (identicalRes.ok) {
    assert.equal(identicalRes.diff.changedFields.length, 0);
    assert.equal(identicalRes.diff.addedPillars, 0);
    assert.equal(identicalRes.diff.addedPersonas, 0);
    assert.equal(identicalRes.diff.addedRules, 0);
  }

  // 4. Valid minimal v1 JSON with 3-digit hex color normalizes cleanly
  const minV1Res = parseAndValidateBrandImport(
    JSON.stringify({
      identity: { name: "Mini Co" },
      visuals: { colors: { primary: "#abc", background: "#fff" } },
    }),
    minimal,
  );
  assert.equal(minV1Res.ok, true);
  if (minV1Res.ok) {
    assert.equal(minV1Res.brand.identity.name, "Mini Co");
    assert.equal(minV1Res.brand.visuals.colors.primary, "#AABBCC");
    assert.equal(minV1Res.brand.visuals.colors.background, "#FFFFFF");
    assert.deepEqual(minV1Res.brand.learned_preferences.document_rules, []);
    assert.deepEqual(minV1Res.brand.learned_preferences.copywriting_rules, []);
  }

  // 5. Malformed JSON rejected with crisp syntax error
  const malformed = parseAndValidateBrandImport("{ invalid json", minimal);
  assert.equal(malformed.ok, false);
  if (!malformed.ok) assert.match(malformed.error, /invalid json/i);

  // 6. Non-object roots rejected
  for (const root of ["[]", '"just a string"', "42", "null"]) {
    const res = parseAndValidateBrandImport(root, minimal);
    assert.equal(res.ok, false, `Expected failure for root ${root}`);
    if (!res.ok) assert.match(res.error, /brand object/i);
  }

  // 7. Oversized > 2MB payload rejected before parsing
  const oversized = `{"identity":{"name":"Huge","mission":"${"a".repeat(MAX_BRAND_IMPORT_BYTES + 128)}"}}`;
  const overRes = parseAndValidateBrandImport(oversized, minimal);
  assert.equal(overRes.ok, false);
  if (!overRes.ok) assert.match(overRes.error, /2 MB/i);

  // 8. Missing or blank identity.name rejected
  for (const bad of [{}, { identity: {} }, { identity: { name: "   " } }, { identity: { name: 123 } }]) {
    const res = parseAndValidateBrandImport(JSON.stringify(bad), minimal);
    assert.equal(res.ok, false);
    if (!res.ok) assert.match(res.error, /identity\.name|identity/i);
  }

  // 9. Invalid hex colors in visuals.colors.* rejected
  for (const badColor of ["blue", "#12345", "#GGGGGG", "rgb(1,2,3)", "#0050D8; } body { color: red }"]) {
    const res = parseAndValidateBrandImport(
      JSON.stringify({ identity: { name: "Bad Color Co" }, visuals: { colors: { primary: badColor } } }),
      minimal,
    );
    assert.equal(res.ok, false, `Expected hex validation error for ${badColor}`);
    if (!res.ok) assert.match(res.error, /visuals\.colors\.primary/i);
  }

  // 10. Prototype pollution keys (__proto__, constructor, prototype) stripped recursively without polluting Object.prototype
  const pollutedJson = `{
    "__proto__": { "pollutedRoot": true },
    "constructor": { "prototype": { "pollutedCtor": true } },
    "prototype": { "pollutedProto": true },
    "identity": {
      "name": "Clean After Strip",
      "__proto__": { "pollutedNested": true },
      "tagline": "Safe precision"
    },
    "visuals": {
      "colors": { "primary": "#0050D8", "constructor": "#FFFFFF" }
    }
  }`;
  const cleanRes = parseAndValidateBrandImport(pollutedJson, minimal);
  assert.equal(cleanRes.ok, true);
  assert.equal(({}).pollutedRoot, undefined);
  assert.equal(({}).pollutedCtor, undefined);
  assert.equal(({}).pollutedProto, undefined);
  assert.equal(({}).pollutedNested, undefined);
  if (cleanRes.ok) {
    assert.ok(cleanRes.strippedUnsafeKeys >= 4, `Expected >=4 stripped keys, got ${cleanRes.strippedUnsafeKeys}`);
    assert.equal(Object.prototype.hasOwnProperty.call(cleanRes.brand, "__proto__"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleanRes.brand, "constructor"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleanRes.brand, "prototype"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleanRes.brand.identity, "__proto__"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleanRes.v2Patch.identity ?? {}, "__proto__"), false);
    assert.equal(cleanRes.brand.identity.name, "Clean After Strip");
  }
});

test("classifyArtifactCategory maps pipelineType, signature heuristics, and fallbacks identically", () => {
  const base = {
    id: "a",
    name: "Untitled",
    type: "Document",
    score: 90,
    updated: "Just now",
    status: "Approved",
    summary: "",
    criticFindings: [],
  };

  // Explicit pipelineType mappings
  assert.equal(classifyArtifactCategory({ ...base, pipelineType: "presentation" }), "Decks");
  assert.equal(classifyArtifactCategory({ ...base, pipelineType: "business_document" }), "Documents");
  assert.equal(classifyArtifactCategory({ ...base, pipelineType: "sales_collateral" }), "Collateral");
  assert.equal(classifyArtifactCategory({ ...base, pipelineType: "landing_page" }), "Landing Pages");
  assert.equal(classifyArtifactCategory({ ...base, pipelineType: "merch_pack" }), "Merch");
  assert.equal(classifyArtifactCategory({ ...base, pipelineType: "motion_reel" }), "Motion");
  assert.equal(classifyArtifactCategory({ ...base, pipelineType: "visual_asset" }), "Visuals");
  assert.equal(classifyArtifactCategory({ ...base, pipelineType: "brand_svg" }), "Visuals");

  // Signature heuristics when pipelineType is absent
  assert.equal(classifyArtifactCategory({ ...base, name: "Launch microsite" }), "Landing Pages");
  assert.equal(classifyArtifactCategory({ ...base, name: "Conference tote & hoodie pack" }), "Merch");
  assert.equal(classifyArtifactCategory({ ...base, name: "Product launch Veo reel" }), "Motion");
  assert.equal(
    classifyArtifactCategory({ ...base, name: "Email signature", designSystemId: "email-signature", type: "Template" }),
    "Collateral",
  );
  assert.equal(classifyArtifactCategory({ ...base, name: "Q4 Investor Pitch", type: "Deck · 12 slides" }), "Decks");
  assert.equal(classifyArtifactCategory({ ...base, name: "Hero banner", type: "Generated · 4 images" }), "Visuals");
  // Fallback to explicit category / Documents
  assert.equal(classifyArtifactCategory({ ...base, name: "SaaS Agreement", type: "Document · 16 pages" }), "Documents");
  assert.equal(classifyArtifactCategory({ ...base, name: "Custom Spec", type: "Spec", category: "Visuals" }), "Visuals");
});

test("countPendingReviewArtifacts and filterAndSortArtifacts filter by category, status, query, and sort modes", () => {
  const fixtures = [
    {
      id: "deck-pitch",
      name: "Series B Investor Pitch",
      type: "Pitch deck · 14 slides",
      designSystemId: "pitch-deck",
      pipelineType: "presentation",
      score: 91,
      updated: "Yesterday",
      createdAt: "2026-11-27T12:00:00.000Z",
      status: "In review",
      summary: "Fundraising deck highlighting ARR momentum.",
      notes: "Waiting on CFO review",
      criticFindings: [],
    },
    {
      id: "landing-launch",
      name: "Autumn Launch Microsite",
      type: "Web page",
      designSystemId: "web-landing",
      pipelineType: "landing_page",
      score: 97,
      updated: "20 min ago",
      createdAt: "2026-11-29T01:00:00.000Z",
      status: "Approved",
      summary: "Conversion-focused landing page for Q4 release.",
      criticFindings: [],
    },
    {
      id: "order-form",
      name: "Enterprise Order Form",
      type: "Document · 2 pages",
      designSystemId: "order-form",
      pipelineType: "business_document",
      score: 84,
      updated: "2 days ago",
      createdAt: "2026-11-26T09:00:00.000Z",
      status: "Draft",
      summary: "DIN 5008 commercial order form template.",
      criticFindings: [],
    },
    {
      id: "battle-card",
      name: "Competitor Battle Card",
      type: "Sales one-pager",
      designSystemId: "sales-collateral",
      pipelineType: "sales_collateral",
      score: 79,
      updated: "Last week",
      createdAt: "2026-11-20T08:00:00.000Z",
      status: "awaiting_approval",
      summary: "Objection handling matrix for field reps.",
      notes: "Needs legal signoff before field rollout",
      criticFindings: [],
    },
    {
      id: "merch-hoodie",
      name: "Summit Hoodie Pack",
      type: "Merch bundle",
      designSystemId: "merch-kit",
      pipelineType: "merch_pack",
      score: 88,
      updated: "3 days ago",
      createdAt: "2026-11-25T15:00:00.000Z",
      status: "Needs review",
      summary: "Embroidered apparel mockups in Pantone 2728 C.",
      criticFindings: [],
    },
  ];

  // Pending review count matches In review + awaiting_approval + Needs review (3 of 5)
  assert.equal(countPendingReviewArtifacts(fixtures), 3);
  assert.equal(isPendingReviewStatus("In review"), true);
  assert.equal(isPendingReviewStatus("Needs review"), true);
  assert.equal(isPendingReviewStatus("Needs fixes"), true);
  assert.equal(isPendingReviewStatus("awaiting_approval"), true);
  assert.equal(isPendingReviewStatus("awaiting_final_approval"), true);
  assert.equal(isPendingReviewStatus("Approved"), false);
  assert.equal(isPendingReviewStatus("Draft"), false);

  // Category filter
  assert.deepEqual(
    filterAndSortArtifacts(fixtures, { category: "Decks" }).map((a) => a.id),
    ["deck-pitch"],
  );
  assert.deepEqual(
    filterAndSortArtifacts(fixtures, { category: "Merch" }).map((a) => a.id),
    ["merch-hoodie"],
  );

  // Status filter
  assert.deepEqual(
    filterAndSortArtifacts(fixtures, { status: "needs_review", sort: "name_asc" }).map((a) => a.id),
    ["battle-card", "deck-pitch", "merch-hoodie"],
  );
  assert.deepEqual(
    filterAndSortArtifacts(fixtures, { status: "approved" }).map((a) => a.id),
    ["landing-launch"],
  );
  assert.deepEqual(
    filterAndSortArtifacts(fixtures, { status: "draft" }).map((a) => a.id),
    ["order-form"],
  );

  // Search query across name, type, designSystemId, pipelineType, status, summary, and notes (case-insensitive)
  assert.deepEqual(filterAndSortArtifacts(fixtures, { query: "INVESTOR" }).map((a) => a.id), ["deck-pitch"]);
  assert.deepEqual(filterAndSortArtifacts(fixtures, { query: "14 slides" }).map((a) => a.id), ["deck-pitch"]);
  assert.deepEqual(filterAndSortArtifacts(fixtures, { query: "web-landing" }).map((a) => a.id), ["landing-launch"]);
  assert.deepEqual(filterAndSortArtifacts(fixtures, { query: "merch_pack" }).map((a) => a.id), ["merch-hoodie"]);
  assert.deepEqual(filterAndSortArtifacts(fixtures, { query: "awaiting_approval" }).map((a) => a.id), ["battle-card"]);
  assert.deepEqual(filterAndSortArtifacts(fixtures, { query: "DIN 5008" }).map((a) => a.id), ["order-form"]);
  assert.deepEqual(filterAndSortArtifacts(fixtures, { query: "cfo review" }).map((a) => a.id), ["deck-pitch"]);
  assert.deepEqual(filterAndSortArtifacts(fixtures, { query: "legal signoff" }).map((a) => a.id), ["battle-card"]);
  assert.deepEqual(filterAndSortArtifacts(fixtures, { query: "nonexistent-term" }), []);

  // Combined filters
  assert.deepEqual(
    filterAndSortArtifacts(fixtures, { category: "Collateral", status: "needs_review", query: "field" }).map((a) => a.id),
    ["battle-card"],
  );

  // Sort modes: newest, score_desc, name_asc (and verify original array is not mutated)
  const originalIds = fixtures.map((a) => a.id);
  assert.deepEqual(
    filterAndSortArtifacts(fixtures, { sort: "newest" }).map((a) => a.id),
    ["landing-launch", "deck-pitch", "order-form", "merch-hoodie", "battle-card"],
  );
  assert.deepEqual(
    filterAndSortArtifacts(fixtures, { sort: "score_desc" }).map((a) => a.id),
    ["landing-launch", "deck-pitch", "merch-hoodie", "order-form", "battle-card"],
  );
  assert.deepEqual(
    filterAndSortArtifacts(fixtures, { sort: "name_asc" }).map((a) => a.id),
    ["landing-launch", "battle-card", "order-form", "deck-pitch", "merch-hoodie"],
  );
  assert.deepEqual(fixtures.map((a) => a.id), originalIds, "Input array must not be mutated");

  // Relative updated labels sort cleanly when createdAt is absent
  const relativeOnly = [
    { ...fixtures[0], id: "old", createdAt: undefined, updated: "Last week" },
    { ...fixtures[1], id: "mid", createdAt: undefined, updated: "Yesterday" },
    { ...fixtures[2], id: "fresh", createdAt: undefined, updated: "20 min ago" },
  ];
  assert.deepEqual(
    filterAndSortArtifacts(relativeOnly, { sort: "newest" }).map((a) => a.id),
    ["fresh", "mid", "old"],
  );
});

test("filterRulesByScopeAndQuery filters by scope and case-insensitive query while preserving original indices", () => {
  const scopeLists = {
    presentation_rules: [
      "Keep hero slides under 14 words",
      "Use terracotta accent sparingly on KPI callouts",
      "Maintain 16:9 safe margins on all charts",
      "Pair dark slides with terracotta highlight rules",
    ],
    visual_edit_rules: [
      "Prefer natural daylight over harsh studio strobes",
      "Never place terracotta overlays directly over faces",
    ],
    document_rules: [
      "Follow DIN 5008 margins on A4 proposals",
      "Include commercial register in legal footer",
    ],
    copywriting_rules: [
      "Write active German technical prose",
      "Avoid superlative hype like revolutionary",
    ],
  };

  // All scopes, empty query -> all rules preserved with original indices
  const all = filterRulesByScopeAndQuery(scopeLists, { scopeFilter: "all", query: "   " });
  assert.equal(countFilteredRules(all), 10);
  assert.deepEqual(
    all.presentation_rules.map((r) => r.index),
    [0, 1, 2, 3],
  );
  assert.deepEqual(
    all.document_rules.map((r) => ({ scope: r.scope, index: r.index })),
    [
      { scope: "document_rules", index: 0 },
      { scope: "document_rules", index: 1 },
    ],
  );

  // Scope filter isolates one scope and returns empty arrays for the other 3
  const docsOnly = filterRulesByScopeAndQuery(scopeLists, {
    scopeFilter: "document_rules",
    query: "",
  });
  assert.equal(countFilteredRules(docsOnly), 2);
  assert.deepEqual(docsOnly.presentation_rules, []);
  assert.deepEqual(docsOnly.visual_edit_rules, []);
  assert.deepEqual(docsOnly.copywriting_rules, []);
  assert.deepEqual(docsOnly.document_rules, [
    { scope: "document_rules", index: 0, text: "Follow DIN 5008 margins on A4 proposals" },
    { scope: "document_rules", index: 1, text: "Include commercial register in legal footer" },
  ]);

  // Case-insensitive search across all scopes preserves original non-contiguous indices (1, 3 and 1)
  const terracottaMatches = filterRulesByScopeAndQuery(scopeLists, {
    scopeFilter: "all",
    query: "  TERRACOTTA ",
  });
  assert.equal(countFilteredRules(terracottaMatches), 3);
  assert.deepEqual(terracottaMatches.presentation_rules, [
    {
      scope: "presentation_rules",
      index: 1,
      text: "Use terracotta accent sparingly on KPI callouts",
    },
    {
      scope: "presentation_rules",
      index: 3,
      text: "Pair dark slides with terracotta highlight rules",
    },
  ]);
  assert.deepEqual(terracottaMatches.visual_edit_rules, [
    {
      scope: "visual_edit_rules",
      index: 1,
      text: "Never place terracotta overlays directly over faces",
    },
  ]);
  assert.deepEqual(terracottaMatches.document_rules, []);
  assert.deepEqual(terracottaMatches.copywriting_rules, []);

  // Combined scope filter + query
  const visualOnlyQuery = filterRulesByScopeAndQuery(scopeLists, {
    scopeFilter: "visual_edit_rules",
    query: "terracotta",
  });
  assert.equal(countFilteredRules(visualOnlyQuery), 1);
  assert.deepEqual(visualOnlyQuery.presentation_rules, []);
  assert.deepEqual(visualOnlyQuery.visual_edit_rules, [
    {
      scope: "visual_edit_rules",
      index: 1,
      text: "Never place terracotta overlays directly over faces",
    },
  ]);

  // Zero matches across all scopes
  const noMatches = filterRulesByScopeAndQuery(scopeLists, {
    scopeFilter: "all",
    query: "nonexistent-governance-keyword",
  });
  assert.equal(countFilteredRules(noMatches), 0);
  assert.deepEqual(noMatches, {
    presentation_rules: [],
    visual_edit_rules: [],
    document_rules: [],
    copywriting_rules: [],
  });
});

test("updateRuleAtIndex validates edits and rejects blanks, duplicates, and out-of-bounds indices", () => {
  const original = [
    "Keep hero slides under 14 words",
    "Use DIN 5008 margins",
    "Avoid hype clichés",
  ];
  const snapshot = [...original];

  // Valid edit trims whitespace and does not mutate original list
  const valid = updateRuleAtIndex(original, 1, "  Use DIN 5008 A4 margins on offers  ");
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.next, [
      "Keep hero slides under 14 words",
      "Use DIN 5008 A4 margins on offers",
      "Avoid hype clichés",
    ]);
  }
  assert.deepEqual(original, snapshot, "Input array must not be mutated");

  // Updating the same index with trimmed or case-adjusted text succeeds (not treated as self-duplicate)
  const recased = updateRuleAtIndex(original, 2, "  AVOID HYPE CLICHÉS ");
  assert.equal(recased.ok, true);
  if (recased.ok) {
    assert.equal(recased.next[2], "AVOID HYPE CLICHÉS");
  }

  // Duplicate rejection (exact and case-insensitive with extra whitespace)
  const exactDup = updateRuleAtIndex(original, 0, "Avoid hype clichés");
  assert.equal(exactDup.ok, false);
  if (!exactDup.ok) assert.match(exactDup.error, /already exists/i);

  const ciDup = updateRuleAtIndex(original, 0, "  use din 5008 margins  ");
  assert.equal(ciDup.ok, false);
  if (!ciDup.ok) assert.match(ciDup.error, /already exists/i);

  // Blank rejection
  for (const blank of ["", "   ", "\t\n"]) {
    const res = updateRuleAtIndex(original, 0, blank);
    assert.equal(res.ok, false);
    if (!res.ok) assert.match(res.error, /empty/i);
  }

  // Out-of-bounds rejection (negative, >= length, non-integer, NaN, empty list)
  for (const badIdx of [-1, 3, 99, 1.5, Number.NaN]) {
    const res = updateRuleAtIndex(original, badIdx, "Valid rule");
    assert.equal(res.ok, false, `Expected out-of-bounds error for index ${badIdx}`);
    if (!res.ok) assert.match(res.error, /out of range/i);
  }
  const emptyListRes = updateRuleAtIndex([], 0, "Valid rule");
  assert.equal(emptyListRes.ok, false);
  if (!emptyListRes.ok) assert.match(emptyListRes.error, /out of range/i);
});

test("normalizeBrand preserves Sebastian onboarding-v4 variants, advisor direction pick, look_readings, social provenance, and source scope tags", () => {
  const withSebastianV4 = {
    ...structuredClone(MINIMAL_V1_RAW),
    variants: {
      schema: "markedown.variants/v0.1",
      audiences: ["b2b"],
      channels: ["system", "document"],
      locales: ["de"],
      falls_back: { channel: { office: "document", system: "document" } },
      precedence: { look: ["unit", "channel", "locale", "audience"], voice: ["audience", "locale", "unit", "channel"] },
      overlays: [
        {
          scope: { channel: "system" },
          set: { "visuals.colors.primary": "#0F172A" },
          replaces: { "visuals.colors.primary": "#1D4ED8" },
          status: "confirmed",
          sources: ["ui-kit.pdf"],
        },
      ],
      observed: [],
      rules: [
        { statement: "Use #0F172A for primary in system.", scope: { channel: ["system"] }, token: "color.primary" },
      ],
    },
    onboarding: {
      ...structuredClone(MINIMAL_V1_RAW.onboarding),
      field_status: {
        ...MINIMAL_V1_RAW.onboarding.field_status,
        "visuals.colors.accent": "social_profile",
        "visuals.layout_preferences.style_archetype": "picked_by_model",
      },
      advisor: {
        why_offered: { level: "thin", signs: ["Only one source was read."], found: ["front page"], missing: ["brand guide"] },
        answers: [{ pair: "direction", shown: ["editorial", "technical", "bold"], choice: "editorial", key: "A", via: "click", at: "2026-11-29T07:00:00.000Z" }],
      },
      look_readings: [
        { source: "home.html", style: "clean", density_seen: "airy", density_measured: "airy", text_share: 0.18, agreed: true },
      ],
      sources: [
        { name: "ui-kit.pdf", kind: "pdf", url: null, pages: 4, labelled_as: "brand-guideline", sha256: "abc", channel: "system", locale: "de" },
      ],
      social: [
        { network: "instagram", handle: "acme", url: "https://instagram.com/acme", bio: "Precision tools.", posts_read: 6, pictures_kept: 4 },
      ],
    },
  };

  const normalized = normalizeBrand(withSebastianV4);
  assert.equal(normalized.variants?.schema, "markedown.variants/v0.1");
  assert.equal(normalized.variants?.overlays.length, 1);
  assert.equal(normalized.variants?.overlays[0].set["visuals.colors.primary"], "#0F172A");
  assert.equal(normalized.onboarding.advisor?.answers?.[0]?.choice, "editorial");
  assert.equal(normalized.onboarding.look_readings?.[0]?.style, "clean");
  assert.equal(normalized.onboarding.sources[0]?.channel, "system");
  assert.equal(normalized.onboarding.sources[0]?.locale, "de");
  assert.equal(normalized.onboarding.social?.[0]?.handle, "acme");
  assert.equal(normalized.onboarding.field_status["visuals.colors.accent"], "social_profile");
});
