import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { extractDeterministicImprint, synthesizeBrandIdentity } from "@/lib/brand-synthesis";
import { contrast } from "@/lib/color";
import { compileColorSystem } from "@/lib/color-system";
import { buildMasterBrand } from "@/lib/master-brand";
import { setModelProvider } from "@/lib/spark";
import { createSession, saveSession, saveUpload } from "@/lib/store";
import type { Session, Token } from "@/lib/types";

const origFetch = globalThis.fetch;
const origKey = process.env.GEMINI_API_KEY;
const origProvider = process.env.MODEL_PROVIDER;

afterEach(async () => {
  globalThis.fetch = origFetch;
  if (origKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = origKey;
  if (origProvider === undefined) delete process.env.MODEL_PROVIDER;
  else process.env.MODEL_PROVIDER = origProvider;
  await setModelProvider(null, { persist: false });
});

function colorToken(path: string, value: string, name?: string, status: Token["status"] = "confirmed"): Token {
  return {
    path,
    $type: "color",
    value,
    name,
    role: path.replace(/^color\./, ""),
    context: "screen-light",
    status,
    confidence: 0.9,
    declared: true,
    score_breakdown: [{ value, share: 0.8, score: 0.9, declared: true, sources: ["brand.pdf p.1"], evidence: ["e1"], variants: [] }],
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
    confidence: 0.9,
    declared: true,
    score_breakdown: [{ value, share: 0.9, score: 0.9, declared: true, sources: ["brand.pdf p.1"], evidence: ["e2"], variants: [] }],
    evidence: ["e2"],
  };
}

async function sampleSession(): Promise<Session> {
  const s = createSession();
  s.company = {
    name: "Mustermann Präzisionstechnik",
    website: "https://mustermann-praezision.example.de",
    summary: "CNC precision parts and assemblies for industrial machine builders since 1987.",
    sector: "Manufacturing, wholesale and industrial",
    family: "Manufacturing",
    category: "Machine shop",
    confidence: 0.95,
    reason: "Clear industrial CNC precision engineering profile.",
    research: {
      provider: "tavily",
      mode: "key",
      answer: "German CNC turning and 5-axis milling specialist in Musterstadt.",
      sources: [
        {
          title: "Mustermann Präzisionstechnik",
          url: "https://mustermann-praezision.example.de",
          snippet: "Turning and 5-axis milling to ± 0.01 mm with Zeiss 3D CMM inspection.",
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
      name: "example-document.pdf",
      kind: "pdf",
      bytes: 20480,
      sha256: "abc123",
      pages: 2,
      uploaded_at: new Date().toISOString(),
      thumbs: [],
      labels: [{ page: 1, doc_type: "offer", doc_type_label: "Offer / quote", confidence: 0.92, note: "Offer" }],
      stats: { colors: 5, fonts: 2, declared: 3 },
      logo: {
        image: "f_doc1-logo.png",
        has_svg: false,
        how: "top left on 2 of 2 pages",
        picked_by: "model",
        confidence: 0.88,
        tone: "colour",
        candidates: 2,
        confirmed: true,
      },
    },
  ];
  s.tokens = [
    colorToken("color.primary", "#0050D8", "Signal Blue", "confirmed"),
    colorToken("color.secondary", "#003A9B", "Structural Navy", "derived"),
    colorToken("color.accent", "#FFB000", "Amber", "derived"),
    colorToken("color.background", "#FFFFFF", "Paper", "derived"),
    colorToken("color.surface", "#F4F6F9", "Machined Surface", "derived"),
    colorToken("color.text", "#1F2933", "Graphite", "derived"),
    fontToken("font.heading", "Helvetica Neue", "confirmed"),
    fontToken("font.body", "Georgia", "derived"),
  ];
  s.questions = [
    {
      id: "q_primary",
      kind: "color",
      token_path: "color.primary",
      title: "Primary colour",
      spoken: "Which blue?",
      reason: "Two blues appear.",
      status: "answered",
      answer: { choice: "A", via: "click", at: new Date().toISOString() },
      options: [
        { key: "A", value: "#0050D8", title: "Signal Blue", detail: "declared", share: 0.7, declared: true },
        { key: "B", value: "#2F6BFF", title: "Drifted Blue", detail: "measured", share: 0.3, declared: false },
      ],
    },
    {
      id: "q_font",
      kind: "font",
      token_path: "font.heading",
      title: "Heading font",
      spoken: "Which font?",
      reason: "Two fonts appear.",
      status: "answered",
      answer: { choice: "A", via: "click", at: new Date().toISOString() },
      options: [
        { key: "A", value: "Helvetica Neue", title: "Helvetica Neue", detail: "declared", share: 0.8, declared: true },
        { key: "B", value: "Arial", title: "Arial", detail: "measured", share: 0.2, declared: false },
      ],
    },
  ];
  s.rules = [
    {
      id: "color-primary-value",
      statement: "Use #0050D8 for the primary colour (Signal Blue); avoid #2F6BFF.",
      rationale: "Chosen in onboarding.",
      scope: { doc_types: ["*"], medium: ["*"] },
      severity: "blocking",
      check_kind: "exact",
      check_spec: { type: "color_equals", token: "color.primary", expected: "#0050D8", banned: ["#2F6BFF"] },
      status: "confirmed",
      prior: 0.5,
      posterior: 0.8,
      source: "onboarding",
      version: 2,
    },
  ];
  s.rule_set_version = 2;
  await saveUpload(
    s.id,
    "f_doc1.measure.json",
    JSON.stringify({
      pages: 2,
      unit: "pt",
      body_size: 10.5,
      runs: [
        { page: 1, family: "Helvetica Neue", size: 30, weight: 700, color: "#0050D8", chars: 40, text: "Mustermann Präzisionstechnik" },
        { page: 1, family: "Helvetica Neue", size: 18, weight: 700, color: "#0050D8", chars: 24, text: "CNC Turnkey Assemblies" },
        { page: 1, family: "Georgia", size: 10.5, weight: 400, color: "#1F2933", chars: 420, text: "Drawing-true CNC parts." },
      ],
      fills: [],
      declared: [],
      text: [
        "Mustermann Präzisionstechnik GmbH · Musterstraße 1 · 12345 Musterstadt · Amtsgericht Musterstadt HRB 12345 · Geschäftsführer: Max Mustermann · USt-IdNr. DE123456789 · Tel: +49 (0) 1234 5678-0 · angebot@mustermann-praezision.example.de · Precision parts since 1987.",
      ],
    }),
  );
  await saveSession(s);
  return s;
}

test("compileColorSystem builds OKLCH tonal ramps, CMYK/Pantone/RAL print specs, WCAG pairings, and accent rationing warnings", () => {
  const sys = compileColorSystem({
    colors: {
      primary: "#0050D8",
      secondary: "#003A9B",
      accent: "#FFB000",
      background: "#FFFFFF",
      surface: "#F4F6F9",
      text_primary: "#1F2933",
      text_secondary: "#5B6672",
    },
    border: "#D5DAE0",
    fieldStatus: { "visuals.colors.primary": "confirmed" },
    palette: [
      { token: "color.primary", name: "Signal Blue", value: "#0050D8", print: { cmyk: "100/63/0/15", pantone: "2728 C", ral: "5005 (Signalblau)" } },
      { token: "color.accent", name: "Amber", value: "#FFB000" },
    ],
    avoidColors: ["#2F6BFF"],
  });

  // Swatches with digital + print specs
  assert.equal(sys.swatches.length, 8);
  const primary = sys.swatches.find((s) => s.role === "primary")!;
  assert.equal(primary.name, "Signal Blue");
  assert.equal(primary.cmyk, "100 / 63 / 0 / 15");
  assert.equal(primary.pantone, "Pantone 2728 C");
  assert.equal(primary.ral, "RAL 5005 (Signalblau)");
  assert.match(primary.oklch, /^oklch\(\d\.\d{3} \d\.\d{3} \d+\.\d\)$/);
  assert.equal(primary.rgb, "rgb(0, 80, 216)");

  const accent = sys.swatches.find((s) => s.role === "accent")!;
  assert.equal(accent.cmyk, "0 / 31 / 100 / 0");
  assert.equal(accent.pantone, "Pantone 130 C");
  assert.equal(accent.ral, "RAL 1003 (Signalgelb)");

  // OKLCH tonal scales cover 50..950 (plus 0 on neutral)
  for (const step of ["50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"]) {
    assert.match(sys.tonal_scales.primary[step], /^#[0-9A-F]{6}$/);
    assert.match(sys.tonal_scales.accent[step], /^#[0-9A-F]{6}$/);
    assert.match(sys.tonal_scales.neutral[step], /^#[0-9A-F]{6}$/);
  }
  assert.equal(sys.tonal_scales.neutral["0"], "#FFFFFF");

  // Data-viz palette entries all reach >= 3:1 contrast on surface
  assert.ok(sys.data_visualization_palette.length >= 4);
  for (const hex of sys.data_visualization_palette) {
    assert.ok(contrast(hex, "#F4F6F9") >= 3.0, `Expected ${hex} to reach >= 3:1 on #F4F6F9`);
  }

  // WCAG pairings computed accurately
  const bodyPair = sys.approved_pairings.find((p) => p.foreground_token === "color.text" && p.background_token === "color.background")!;
  assert.equal(bodyPair.wcag_rating, "AAA");
  assert.ok(bodyPair.contrast_ratio > 14);

  // Accent contrast failure on #FFFFFF triggers explicit warning + avoid ΔE00 rule
  assert.ok(sys.color_rationing_rules.some((r) => r.includes("#FFB000") && r.includes("WCAG")));
  assert.ok(sys.color_rationing_rules.some((r) => r.includes("#2F6BFF") && r.includes("ΔE00")));
});

test("buildMasterBrand emits complete markedown.brand/v2.0 sections while keeping strict=1 minimal and preserving v1 provenance", async () => {
  const s = await sampleSession();

  // Strict v1 stays minimal
  const strict = (await buildMasterBrand(s, { strict: true })) as Record<string, unknown>;
  assert.equal("meta" in strict, false);
  assert.equal("onboarding" in strict, false);
  assert.equal("color_system" in (strict.visuals as Record<string, unknown>), false);

  // Without enrichment: v1 identity nulls & field_status stay untouched while v2 deterministic sections are emitted
  const full = (await buildMasterBrand(s)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(full.identity.tagline, null);
  assert.equal(full.identity.mission, null);
  assert.equal(full.onboarding.field_status["identity.tagline"], "not_found");
  assert.equal(full.meta.schema_version, "markedown.brand/v2.0");
  assert.equal(full.meta.accessibility_standard, "WCAG_2.2_AA");
  assert.ok(full.visuals.color_system.swatches.length >= 8);
  assert.ok(full.visuals.typography.type_styles.h1_print);
  assert.ok(full.visuals.typography.type_styles.h1_slide);
  assert.ok(full.visuals.typography.type_styles.mono_tolerance);
  // Avoid font ("Arial") must never leak into fallback stacks!
  assert.equal(full.visuals.typography.font_stacks.heading.fallback_stack.toLowerCase().includes("arial"), false);
  assert.ok(full.visuals.spatial_and_surface.print_din_5008);
  assert.ok(full.visuals.component_tokens.button_primary);
  assert.ok(full.visuals.grammar.photography.lighting_style);
  assert.ok(full.visuals.sonic_motion.motion.easing_curve_css);
  assert.ok(Array.isArray(full.learned_preferences.document_rules));
  assert.ok(Array.isArray(full.learned_preferences.copywriting_rules));
  assert.equal(full.onboarding.completeness.pillars.length, 6);
  assert.equal(typeof full.onboarding.completeness.overall_score, "number");
});

test("extractDeterministicImprint extracts grounded legal imprint facts without fabricating missing ones", () => {
  const found = extractDeterministicImprint(
    "Mustermann GmbH · Musterstraße 1, 12345 Musterstadt · Amtsgericht Musterstadt HRB 12345 · Geschäftsführer: Max Mustermann · DE123456789 · Tel: +49 (0) 1234 5678-0 · angebot@mustermann.example.de · since 1987",
    "mustermann.example.de",
  );
  assert.equal(found.street_address, "Musterstraße 1");
  assert.equal(found.postal_code, "12345");
  assert.equal(found.city, "Musterstadt");
  assert.equal(found.country, "Germany");
  assert.equal(found.commercial_register, "Amtsgericht Musterstadt HRB 12345");
  assert.deepEqual(found.managing_directors, ["Max Mustermann"]);
  assert.equal(found.vat_id, "DE123456789");
  assert.equal(found.email_sales, "angebot@mustermann.example.de");
  assert.equal(found.founded_year, 1987);
  assert.equal(found.website_url, "https://mustermann.example.de");

  const empty = extractDeterministicImprint("A short brochure with no address.");
  assert.equal(empty.vat_id, undefined);
  assert.equal(empty.commercial_register, undefined);
});

test("synthesizeBrandIdentity works with mocked Gemini API and falls back cleanly offline", async () => {
  const s = await sampleSession();
  process.env.GEMINI_API_KEY = "mock-gemini-key";
  delete process.env.MODEL_PROVIDER;
  await setModelProvider("gemini", { persist: false });

  let callCount = 0;
  globalThis.fetch = (async () => {
    callCount += 1;
    const payload =
      callCount === 1
        ? {
            style_archetype: "swiss-editorial-specimen",
            density: "balanced",
            tagline: "CNC precision parts held to ± 0.01 mm",
            mission: "Manufacture drawing-true CNC parts and assemblies for machine builders.",
            target_audience: "DACH industrial machine builders and procurement leads",
            tone_of_voice: ["authoritative", "concise", "engineering-led"],
            keywords: ["CNC machining", "± 0.01 mm", "3D CMM"],
            personas: [
              {
                persona_id: "procurement-lead",
                role_title: "Head of Strategic Procurement",
                company_profile: "Mid-market DACH OEMs",
                pain_points: ["Late subcontractor deliveries"],
                evaluation_metrics: ["OTD >= 98%"],
                objections: ["Switching QA risk"],
              },
              {
                persona_id: "lead-engineer",
                role_title: "Lead Mechanical Engineer",
                company_profile: "Precision gearbox builders",
                pain_points: ["Tolerance drift"],
                evaluation_metrics: ["± 0.01 mm repeatability"],
                objections: ["Metrology proof"],
              },
            ],
            messaging_pillars: [
              { pillar_id: "precision", title: "Micron CNC", value_claim: "± 0.01 mm repeatability.", proof_points: ["DIN ISO 2768-mK"], example_metric: "± 0.01 mm" },
              { pillar_id: "metrology", title: "3D CMM QA", value_claim: "100% first-article inspection.", proof_points: ["Zeiss Contura"], example_metric: "100% FAI" },
              { pillar_id: "delivery", title: "Reliable Delivery", value_claim: "Binding EXW schedules.", proof_points: ["Single-source turnkey"], example_metric: "6 Wks" },
            ],
            competitor_positioning: [
              { competitor_or_status_quo: "Job Shops", their_weakness: "± 0.05 mm", our_advantage: "± 0.01 mm + CMM", comparison_dimension: "Tolerance", avoid_visual_cues: ["#2F6BFF"] },
              { competitor_or_status_quo: "Multi-vendor", their_weakness: "12-week delays", our_advantage: "Single source", comparison_dimension: "Lead time", avoid_visual_cues: ["gradients"] },
            ],
          }
        : {
            voice_profile: {
              formality: 4,
              technicality: 5,
              boldness: 3,
              warmth: 2,
              preferred_vocabulary: ["drawing-true", "repeatability", "3D CMM"],
              banned_phrases: ["synergy", "world-class", "10x"],
              grammar_and_mechanics: ["Write SI units with explicit tolerances."],
              sample_rewrites: [
                { context: "Headline", off_brand: "10x synergy!", on_brand: "± 0.01 mm Repeatability", rationale: "Concrete proof." },
                { context: "Offer", off_brand: "Hey!", on_brand: "Dear Ms Beispiel,", rationale: "Formal DACH register." },
              ],
            },
            locale_profile: {
              locale_code: "en-DE",
              region_archetype: "dach_industrial_b2b",
              document_layout_standard: "din_5008_form_b",
              measurement_system: "metric_si_strict",
              currency_symbol: "€",
              salutation_register: "formal_title_last_name",
              persuasion_style: "understated_engineering_proof",
              cultural_dont_phrases: ["10x your", "game-changer"],
            },
            company_profile: {
              legal_name: "Mustermann Präzisionstechnik GmbH",
              headquarters: "Musterstadt, Germany",
              brand_archetype: "The Precision Engineer",
              brand_values: ["Präzision", "Verlässlichkeit"],
              certifications: ["ISO 9001:2015"],
              flagship_offerings: [{ offering_id: "drive-shaft", name: "CNC Drive Shaft", key_specs: ["± 0.01 mm"] }],
              boilerplate_short: "CNC turned and milled precision parts since 1987.",
              boilerplate_long: "Owner-managed German machine shop manufacturing precision assemblies.",
            },
            legal: {
              street_address: "",
              postal_code: "",
              city: "",
              country: "Germany",
              commercial_register: "",
              vat_id: "",
              phone: "",
              email_sales: "",
              website_url: "https://mustermann-praezision.example.de",
            },
            document_rules: ["Format A4 offers to DIN 5008 Form B."],
            copywriting_rules: ["Avoid marketing hype; cite real tolerances."],
            visual_edit_rules: ["Use high-key studio lighting on matte paper."],
          };
    return new Response(
      JSON.stringify({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(payload) }] } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const llmRes = await synthesizeBrandIdentity(s);
  assert.equal(llmRes.mode, "llm");
  assert.equal(callCount, 2);
  // Grounded deterministic imprint fills empty LLM legal fields from PDF text!
  assert.equal(llmRes.enrichment.legal?.vat_id, "DE123456789");
  assert.equal(llmRes.enrichment.legal?.commercial_register, "Amtsgericht Musterstadt HRB 12345");
  assert.equal(llmRes.enrichment.company_profile?.founded_year, 1987);
  assert.equal(llmRes.enrichment.provenance?.tagline, "ai_synthesized");
  assert.equal(llmRes.enrichment.provenance?.legal, "measured");

  // Apply to session and verify buildMasterBrand overlays & achieves market-ready score
  s.enrichment = llmRes.enrichment;
  const enriched = (await buildMasterBrand(s)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(enriched.identity.tagline, "CNC precision parts held to ± 0.01 mm");
  assert.equal(enriched.onboarding.field_status["identity.tagline"], "ai_synthesized");
  assert.equal(enriched.visuals.layout_preferences.style_archetype, "swiss-editorial-specimen");
  assert.equal(enriched.identity.personas.length, 2);
  assert.equal(enriched.identity.messaging_pillars.length, 3);
  assert.ok(enriched.onboarding.completeness.overall_score >= 85, `Expected high readiness score, got ${enriched.onboarding.completeness.overall_score}`);
  assert.equal(enriched.onboarding.completeness.market_ready, true);

  // Offline fallback never crashes when Gemini is unreachable
  globalThis.fetch = (async () => {
    throw new Error("network down");
  }) as typeof fetch;
  const fresh = await sampleSession();
  const offlineRes = await synthesizeBrandIdentity(fresh);
  assert.equal(offlineRes.mode, "fallback");
  assert.ok((offlineRes.enrichment.personas?.length ?? 0) >= 2);
  assert.ok((offlineRes.enrichment.messaging_pillars?.length ?? 0) >= 3);
  assert.equal(offlineRes.enrichment.legal?.vat_id, "DE123456789");
});
