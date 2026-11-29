// End-to-end deterministic offline v2 handoff test covering every cross-track seam:
// session setup -> synthesizeBrandIdentity -> buildMasterBrand (markedown.brand/v2.0) ->
// buildDesignMd (brand + document DESIGN.md) -> POST /api/advise (diagnose + apply patch + re-score) ->
// provider-neutral llm.ts facade exports.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { POST as advisePost } from "@/app/api/advise/route";
import { synthesizeBrandIdentity } from "@/lib/brand-synthesis";
import { buildDesignMd, type MasterBrandJson } from "@/lib/design-md";
import { assignArchetypes, buildDesignSystems } from "@/lib/design-system";
import {
  activeModelSummary,
  geminiApiKey,
  geminiHealth,
  geminiModels,
  getModelProvider,
  llmChat,
  LlmError,
  loadModelProvider,
  setModelProvider,
  sparkHealth,
  toGeminiSchema,
} from "@/lib/llm";
import { buildMasterBrand } from "@/lib/master-brand";
import { SparkError } from "@/lib/spark";
import { createSession, loadSession, saveSession, saveUpload } from "@/lib/store";
import type { ModelCall, Session, Token } from "@/lib/types";

const origFetch = globalThis.fetch;
const origGeminiKey = process.env.GEMINI_API_KEY;
const origProvider = process.env.MODEL_PROVIDER;

afterEach(async () => {
  globalThis.fetch = origFetch;
  if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = origGeminiKey;
  if (origProvider === undefined) delete process.env.MODEL_PROVIDER;
  else process.env.MODEL_PROVIDER = origProvider;
  await setModelProvider(null, { persist: false });
});

function colorToken(path: string, value: string, name: string, status: Token["status"] = "confirmed"): Token {
  return {
    path,
    $type: "color",
    value,
    name,
    role: path.replace(/^color\./, ""),
    context: "screen-light",
    status,
    confidence: 0.94,
    declared: true,
    score_breakdown: [{ value, share: 0.8, score: 0.94, declared: true, sources: ["helios-datasheet.pdf p.1"], evidence: ["e1"], variants: [] }],
    evidence: ["e1"],
  };
}

function fontToken(path: string, value: string, status: Token["status"] = "confirmed"): Token {
  return {
    path,
    $type: "fontFamily",
    value,
    role: path.replace(/^font\./, ""),
    context: "screen-light",
    status,
    confidence: 0.92,
    declared: true,
    score_breakdown: [{ value, share: 0.85, score: 0.92, declared: true, sources: ["helios-datasheet.pdf p.1"], evidence: ["e2"], variants: [] }],
    evidence: ["e2"],
  };
}

async function createHeliosSession(): Promise<Session> {
  const s = createSession();
  const nowIso = new Date().toISOString();
  s.company = {
    name: "Helios Thermal Systems",
    website: "https://helios-thermal.example.de",
    summary: "High-efficiency industrial heat exchangers and waste-heat recovery skids for process manufacturing.",
    sector: "Manufacturing, wholesale and industrial",
    family: "Manufacturing",
    category: "Industrial equipment",
    confidence: 0.95,
    reason: "Industrial thermal systems engineering manufacturer.",
    research: {
      provider: "tavily",
      mode: "key",
      answer: "Helios Thermal Systems engineers modular stainless-steel heat exchangers for European manufacturing plants.",
      sources: [
        {
          title: "Helios Thermal Systems",
          url: "https://helios-thermal.example.de",
          snippet: "Modular plate and shell-and-tube heat exchangers rated up to 450 C and 40 bar.",
        },
      ],
    },
  };
  s.plan_confirmed = true;
  s.plan = [
    { id: "offer", label: "Offer / quote", why: "core", origin: "core", selected: true, asked: true, covered_by: ["f_doc1"] },
    { id: "presentation", label: "Presentation deck", why: "core", origin: "core", selected: true, asked: true, covered_by: [] },
  ];
  s.files = [
    {
      id: "f_doc1",
      name: "helios-datasheet.pdf",
      kind: "pdf",
      bytes: 18432,
      sha256: "helios-sha256-001",
      pages: 2,
      uploaded_at: nowIso,
      thumbs: [],
      labels: [{ page: 1, doc_type: "offer", doc_type_label: "Offer / quote", confidence: 0.94, note: "Technical offer sheet" }],
      stats: { colors: 6, fonts: 2, declared: 4 },
    },
  ];
  s.tokens = [
    colorToken("color.primary", "#0050D8", "Helios Signal Blue", "confirmed"),
    colorToken("color.secondary", "#003A9B", "Thermal Navy", "confirmed"),
    colorToken("color.accent", "#FFB000", "Thermal Amber", "confirmed"),
    colorToken("color.background", "#FFFFFF", "Paper", "confirmed"),
    colorToken("color.surface", "#FFFFFF", "Flat Canvas", "derived"),
    colorToken("color.text", "#1F2933", "Graphite Ink", "confirmed"),
    fontToken("font.heading", "Helvetica Neue", "confirmed"),
    fontToken("font.body", "Georgia", "confirmed"),
  ];
  // Reject Arial in favor of Helvetica Neue -> populates onboarding.avoid.fonts = ["Arial"]
  s.questions = [
    {
      id: "q_heading_font",
      kind: "font",
      token_path: "font.heading",
      title: "Heading font",
      spoken: "Which heading font belongs to the brand?",
      reason: "Two sans-serif fonts appear across legacy datasheets.",
      status: "answered",
      answer: { choice: "A", via: "click", at: nowIso },
      options: [
        { key: "A", value: "Helvetica Neue", title: "Helvetica Neue", detail: "declared", share: 0.82, declared: true },
        { key: "B", value: "Arial", title: "Arial", detail: "measured", share: 0.18, declared: false },
      ],
    },
  ];
  s.rules = [
    {
      id: "r_grid_align",
      statement: "Keep slide grids structured with crisp left alignment and verified engineering metrics.",
      rationale: "Confirmed during onboarding review.",
      scope: { doc_types: ["*"], medium: ["*"] },
      severity: "warning",
      check_kind: "judge",
      check_spec: { topic: "layout" },
      status: "confirmed",
      prior: 0.7,
      posterior: 0.9,
      source: "onboarding",
      version: 1,
      confirmed_by: "onboarding user",
      confirmed_at: nowIso,
    },
  ];
  s.rule_set_version = 1;

  await saveUpload(
    s.id,
    "f_doc1.measure.json",
    JSON.stringify({
      pages: 2,
      unit: "pt",
      body_size: 11,
      runs: [
        { page: 1, family: "Helvetica Neue", size: 24, weight: 700, color: "#0050D8", chars: 32, text: "Helios Thermal Recovery Systems" },
        { page: 1, family: "Helvetica Neue", size: 15, weight: 600, color: "#1F2933", chars: 28, text: "Technical Performance Summary" },
        { page: 1, family: "Georgia", size: 11, weight: 400, color: "#1F2933", chars: 360, text: "Modular heat exchanger assemblies engineered for high-uptime European plants." },
      ],
      fills: [],
      declared: [],
      text: ["Helios Thermal Systems industrial heat exchanger specification and commercial offer."],
    }),
  );
  await assignArchetypes(s);
  await saveSession(s);
  return s;
}

function adviseRequest(body: unknown): Request {
  return new Request("http://localhost:3100/api/advise", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("full deterministic offline v2 handoff: synthesize -> master_brand v2 -> DESIGN.md -> advise & apply patch", async () => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.MODEL_PROVIDER;
  await setModelProvider(null, { persist: false });

  // 1. Fresh session for Helios Thermal Systems
  const session = await createHeliosSession();

  // 2. Deterministic offline brand synthesis
  const synth = await synthesizeBrandIdentity(session);
  assert.equal(synth.mode, "fallback");
  assert.ok((synth.enrichment.personas?.length ?? 0) >= 1, "Expected synthesized personas");
  assert.ok((synth.enrichment.messaging_pillars?.length ?? 0) >= 1, "Expected synthesized messaging pillars");
  assert.ok(synth.enrichment.voice_profile, "Expected synthesized voice_profile");
  assert.ok(synth.enrichment.locale_profile, "Expected synthesized locale_profile");
  assert.ok(synth.enrichment.company_profile, "Expected synthesized company_profile");
  assert.ok((synth.enrichment.document_rules?.length ?? 0) >= 1, "Expected document_rules");
  assert.ok((synth.enrichment.copywriting_rules?.length ?? 0) >= 1, "Expected copywriting_rules");
  assert.ok((synth.enrichment.visual_edit_rules?.length ?? 0) >= 1, "Expected visual_edit_rules");
  assert.ok(
    synth.enrichment.visual_edit_rules!.some((rule) => /Arial/i.test(rule)),
    "Expected avoided font Arial to be encoded in visual_edit_rules",
  );

  session.enrichment = synth.enrichment;
  session.rule_set_version += 1;
  await assignArchetypes(session);
  await saveSession(session);

  // 3. Complete markedown.brand/v2.0 payload
  const master = await buildMasterBrand(session);
  assert.ok("meta" in master && "onboarding" in master, "Expected non-strict v2 master_brand payload");
  assert.equal(master.meta.schema_version, "markedown.brand/v2.0");
  assert.equal(master.identity.name, "Helios Thermal Systems");
  assert.equal(master.visuals.colors.primary, "#0050D8");
  assert.equal(master.visuals.colors.accent, "#FFB000");

  assert.ok(master.visuals.color_system.swatches.length >= 7, "Expected full color_system swatches");
  assert.ok(master.visuals.color_system.approved_pairings.length >= 1, "Expected WCAG approved_pairings");
  assert.ok(master.visuals.color_system.dark_mode_tokens, "Expected dark_mode_tokens");

  assert.ok(
    Object.keys(master.visuals.typography.type_styles).length >= 3,
    "Expected compiled typography.type_styles",
  );
  assert.ok(
    master.visuals.spatial_and_surface && Object.keys(master.visuals.spatial_and_surface).length > 0,
    "Expected spatial_and_surface tokens",
  );
  assert.ok(
    master.visuals.component_tokens.button_primary && master.visuals.component_tokens.card_specimen,
    "Expected component_tokens",
  );
  assert.ok(
    master.visuals.grammar.photography && master.visuals.grammar.iconography && master.visuals.grammar.diagram,
    "Expected visual grammar",
  );
  assert.ok(
    master.visuals.sonic_motion.sonic && master.visuals.sonic_motion.motion,
    "Expected sonic_motion",
  );
  assert.equal(master.onboarding.completeness.pillars.length, 6, "Expected 6-pillar completeness scorecard");
  assert.ok(
    master.onboarding.completeness.overall_score > 0 && master.onboarding.completeness.overall_score <= 100,
    "Expected bounded completeness score",
  );
  assert.ok(master.onboarding.avoid.fonts.includes("Arial"), "Expected Arial in onboarding.avoid.fonts");
  assert.ok(master.learned_preferences.presentation_rules.length >= 1, "Expected presentation_rules");
  assert.ok(master.learned_preferences.document_rules.length >= 1, "Expected document_rules");
  assert.ok(master.learned_preferences.copywriting_rules.length >= 1, "Expected copywriting_rules");
  assert.ok(master.learned_preferences.visual_edit_rules.length >= 1, "Expected visual_edit_rules");

  // 4. DESIGN.md compilation (brand + planned documents)
  const designSystems = await buildDesignSystems(session);
  const designMd = buildDesignMd(master as unknown as MasterBrandJson, designSystems);
  assert.ok(designMd.brand.length > 200, "Expected non-empty brand DESIGN.md");
  assert.match(designMd.brand, /^---\n/, "Expected YAML front matter at top of DESIGN.md");
  assert.match(designMd.brand, /^version: "alpha"$/m, "Expected alpha DESIGN.md spec version");
  assert.ok(designMd.brand.includes("Helios Thermal Systems"), "Expected brand name in DESIGN.md");
  assert.ok(designMd.brand.includes("#0050D8"), "Expected primary hex #0050D8 in DESIGN.md");
  assert.match(designMd.brand, /Don't set text in Arial/, "Expected avoided font rule in DESIGN.md");
  assert.ok(designMd.documents.offer?.includes("Helios Thermal Systems"), "Expected offer DESIGN.md");
  assert.ok(designMd.documents.presentation?.includes("Helios Thermal Systems"), "Expected presentation DESIGN.md");

  // 5. BrandAdvisor diagnose -> apply patch -> verify version bump, updated master_brand & alignment score
  const adviseBeforeRes = await advisePost(adviseRequest({ sessionId: session.id, action: "advise" }));
  assert.equal(adviseBeforeRes.status, 200);
  const beforeReport = (await adviseBeforeRes.json()) as {
    brand_name: string;
    model_used: string;
    overall_alignment_score: number;
    lens_scores: Array<{ lens: string; score: number }>;
    recommendations: Array<{
      id: string;
      severity: string;
      lens: string;
      title: string;
      proposed_patch: {
        field_patches?: Record<string, unknown>;
        rule_to_add?: string | null;
        rule_scope?: string;
        preview_summary: string;
      } | null;
    }>;
  };
  assert.equal(beforeReport.brand_name, "Helios Thermal Systems");
  assert.equal(beforeReport.model_used, "onboarding-local-fallback");
  assert.equal(beforeReport.lens_scores.length, 6);

  const accentTrap = beforeReport.recommendations.find((r) => r.id === "color-accent-yellow-trap");
  assert.ok(accentTrap?.proposed_patch, "Expected BrandAdvisor to flag low-contrast #FFB000 accent with a patch");
  assert.ok(
    accentTrap.proposed_patch.rule_to_add?.includes("#FFB000"),
    "Expected accent patch to add explicit #FFB000 rationing rule",
  );

  const versionBeforeApply = session.rule_set_version;
  const applyRes = await advisePost(
    adviseRequest({
      sessionId: session.id,
      action: "apply",
      recommendation_id: accentTrap.id,
      proposed_patch: accentTrap.proposed_patch,
    }),
  );
  assert.equal(applyRes.status, 200);
  const applied = (await applyRes.json()) as {
    applied: boolean;
    session: Session;
    changes_applied: string[];
  };
  assert.equal(applied.applied, true);
  assert.equal(applied.session.rule_set_version, versionBeforeApply + 1);

  const reloaded = await loadSession(session.id);
  assert.ok(reloaded, "Expected updated session in store");
  assert.equal(reloaded.rule_set_version, versionBeforeApply + 1);

  const updatedMaster = await buildMasterBrand(reloaded);
  assert.ok("onboarding" in updatedMaster, "Expected full updated master_brand");
  assert.equal(updatedMaster.onboarding.rule_set_version, versionBeforeApply + 1);
  assert.ok(
    updatedMaster.learned_preferences.presentation_rules.some((rule) => rule.includes("#FFB000")),
    "Expected applied #FFB000 rationing rule in updated master_brand.learned_preferences.presentation_rules",
  );

  const adviseAfterRes = await advisePost(adviseRequest({ sessionId: session.id, action: "advise" }));
  assert.equal(adviseAfterRes.status, 200);
  const afterReport = (await adviseAfterRes.json()) as { overall_alignment_score: number };
  assert.ok(
    afterReport.overall_alignment_score >= beforeReport.overall_alignment_score,
    `Expected alignment score to hold or improve (${beforeReport.overall_alignment_score} -> ${afterReport.overall_alignment_score})`,
  );
  assert.ok(
    afterReport.overall_alignment_score > beforeReport.overall_alignment_score,
    `Expected fixing critical #FFB000 accent trap to strictly raise score (${beforeReport.overall_alignment_score} -> ${afterReport.overall_alignment_score})`,
  );
});

test("provider-neutral llm.ts facade exports llmChat, LlmError, activeModelSummary and provider helpers", async () => {
  // Verify re-exports
  assert.equal(typeof llmChat, "function");
  assert.equal(LlmError, SparkError);
  assert.equal(typeof getModelProvider, "function");
  assert.equal(typeof loadModelProvider, "function");
  assert.equal(typeof setModelProvider, "function");
  assert.equal(typeof geminiApiKey, "function");
  assert.equal(typeof geminiModels, "function");
  assert.equal(typeof toGeminiSchema, "function");
  assert.equal(typeof geminiHealth, "function");
  assert.equal(typeof sparkHealth, "function");

  const stripped = toGeminiSchema({
    type: "object",
    additionalProperties: false,
    properties: { ok: { type: "boolean" } },
    required: ["ok"],
  });
  assert.equal("additionalProperties" in stripped, false);

  // Gemini summary is completely provider-neutral (no Spark host or model names)
  await setModelProvider("gemini", { persist: false });
  const gemSummary = activeModelSummary();
  assert.equal(gemSummary.provider, "gemini");
  assert.equal(gemSummary.host, "generativelanguage.googleapis.com");
  assert.deepEqual(gemSummary.models, geminiModels());

  // Spark summary reflects configured Ollama host & models
  await setModelProvider("spark", { persist: false });
  const sparkSummary = activeModelSummary();
  assert.equal(sparkSummary.provider, "spark");
  assert.ok(sparkSummary.host.length > 0);
  assert.ok(sparkSummary.models.reason.length > 0);
  assert.ok(sparkSummary.models.fast.length > 0);
  assert.ok(sparkSummary.models.vision.length > 0);

  // llmChat routes cleanly through Gemini with mocked fetch
  process.env.GEMINI_API_KEY = "test-llm-facade-key";
  await setModelProvider("gemini", { persist: false });
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"ready":true}' }] } }],
        usageMetadata: { candidatesTokenCount: 8 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;

  const log: ModelCall[] = [];
  const res = await llmChat<{ ready: boolean }>({
    purpose: "facade smoke test",
    model: geminiModels().fast,
    user: "Return ready=true",
    schema: {
      type: "object",
      additionalProperties: false,
      properties: { ready: { type: "boolean" } },
      required: ["ready"],
    },
    log,
  });
  assert.equal(res.json?.ready, true);
  assert.equal(log.length, 1);
  assert.equal(log[0].host, "generativelanguage.googleapis.com");
});
