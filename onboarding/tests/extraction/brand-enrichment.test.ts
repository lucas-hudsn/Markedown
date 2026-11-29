import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { formatSectorDesignContextForPrompt, resolveSectorDesignContext } from "@/lib/brand-enrichment";
import {
  extractDeterministicImprint,
  extractEvidenceMetrics,
  formatCategoryPillarTitle,
  sanitizeSynthesizedLegal,
  synthesizeBrandIdentity,
} from "@/lib/brand-synthesis";
import { contrast, deltaE00 } from "@/lib/color";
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

test("resolveSectorDesignContext resolves strong & thin sectors and handles missing/unknown sectors without throwing", () => {
  const strongSaas = resolveSectorDesignContext({
    sector: "Technology, media and communications",
    family: "Software and digital products",
  });
  assert.ok(strongSaas);
  assert.equal(strongSaas.scope, "family");
  assert.equal(strongSaas.coverage, "strong");
  assert.equal(strongSaas.is_strong_default, true);
  assert.ok(strongSaas.pattern.decent >= 50);
  assert.match(formatSectorDesignContextForPrompt(strongSaas), /Software and digital products/);

  const thinIndustrial = resolveSectorDesignContext({
    sector: "Manufacturing, wholesale and industrial",
    family: "Manufacturing",
  });
  assert.ok(thinIndustrial);
  assert.equal(thinIndustrial.scope, "sector");
  assert.equal(thinIndustrial.coverage, "thin");
  assert.equal(thinIndustrial.is_strong_default, false);
  assert.ok(thinIndustrial.pattern.decent > 0);

  // Zero-coverage, unknown, empty, and nullish sectors never throw and return null
  assert.equal(resolveSectorDesignContext({ sector: "Home, building and property services" }), null);
  assert.equal(resolveSectorDesignContext({ sector: "Unknown Quantum Sector", family: "Imaginary" }), null);
  assert.equal(resolveSectorDesignContext({ sector: "", family: "" }), null);
  assert.equal(resolveSectorDesignContext(undefined), null);
  assert.equal(formatSectorDesignContextForPrompt(null), "");
});

test("sanitizeSynthesizedLegal strips hallucinated legal facts & generic placeholders unless present in evidence", () => {
  const hallucinated = {
    vat_id: "DE999888777",
    commercial_register: "HRB 99999",
    phone: "+49 30 99988877",
    email_sales: "sales@example.com",
    street_address: "123 Main St",
    postal_code: "10115",
    city: "TBD",
    country: "N/A",
    website_url: "https://example.com",
    managing_directors: ["Jane Doe", "TBD"],
  };

  // Against minimal startup evidence: every hallucinated or placeholder field is stripped cleanly to undefined
  const stripped = sanitizeSynthesizedLegal(hallucinated, "Nordic Wind Robotics — autonomous offshore wind inspection.");
  assert.equal(stripped.vat_id, undefined);
  assert.equal(stripped.commercial_register, undefined);
  assert.equal(stripped.phone, undefined);
  assert.equal(stripped.email_sales, undefined);
  assert.equal(stripped.street_address, undefined);
  assert.equal(stripped.postal_code, undefined);
  assert.equal(stripped.city, undefined);
  assert.equal(stripped.country, undefined);
  assert.equal(stripped.website_url, undefined);
  assert.deepEqual(stripped.managing_directors, []);

  // Even specimen placeholder DE000000000 is stripped when absent from evidence
  const strippedSpecimen = sanitizeSynthesizedLegal(
    { vat_id: "DE000000000", commercial_register: "HRB 00000", street_address: "Musterstraße 1", postal_code: "12345" },
    "Nordic Wind Robotics",
  );
  assert.equal(strippedSpecimen.vat_id, undefined);
  assert.equal(strippedSpecimen.commercial_register, undefined);
  assert.equal(strippedSpecimen.street_address, undefined);
  assert.equal(strippedSpecimen.postal_code, undefined);

  // When DE000000000 and HRB 00000 ARE present in source evidence, they are preserved verbatim while hallucinations still get stripped
  const mustermannEvidence =
    "Mustermann Präzisionstechnik GmbH · Musterstraße 1 · 12345 Musterstadt · Amtsgericht Musterstadt HRB 00000 · Managing director: Max Mustermann · VAT ID DE000000000";
  const kept = sanitizeSynthesizedLegal(
    {
      vat_id: "DE000000000",
      commercial_register: "Amtsgericht Musterstadt HRB 00000",
      street_address: "Musterstraße 1",
      postal_code: "12345",
      city: "Musterstadt",
      country: "Germany",
      managing_directors: ["Max Mustermann", "Fake Director"],
    },
    mustermannEvidence,
  );
  assert.equal(kept.vat_id, "DE000000000");
  assert.equal(kept.commercial_register, "Amtsgericht Musterstadt HRB 00000");
  assert.equal(kept.street_address, "Musterstraße 1");
  assert.equal(kept.postal_code, "12345");
  assert.equal(kept.city, "Musterstadt");
  assert.equal(kept.country, "Germany");
  assert.deepEqual(kept.managing_directors, ["Max Mustermann"]);

  // Register digits ("HRB 00000") must NOT falsely validate postal_code: "00000", and wrong court ("Amtsgericht Berlin HRB 00000") is stripped
  const sneaky = sanitizeSynthesizedLegal(
    { commercial_register: "Amtsgericht Berlin HRB 00000", postal_code: "00000" },
    mustermannEvidence,
  );
  assert.equal(sneaky.commercial_register, undefined);
  assert.equal(sneaky.postal_code, undefined);
});

function installHallucinatingGeminiMock(opts: {
  style_archetype: "swiss-editorial-specimen" | "editorial-warm" | "minimal-technical" | "bold-modern";
  tagline: string;
  mission: string;
  target_audience: string;
  company_name: string;
  capturedPrompts?: string[];
}) {
  let callCount = 0;
  globalThis.fetch = (async (_url, init) => {
    callCount += 1;
    if (opts.capturedPrompts && typeof init?.body === "string") {
      opts.capturedPrompts.push(init.body);
    }
    const payload =
      callCount === 1
        ? {
            style_archetype: opts.style_archetype,
            density: "balanced",
            tagline: opts.tagline,
            mission: opts.mission,
            target_audience: opts.target_audience,
            tone_of_voice: ["authoritative", "concise", "technical"],
            keywords: [opts.company_name, "precision", "reliability", "engineering"],
            personas: [
              {
                persona_id: "vp-ops",
                role_title: "VP of Operations",
                company_profile: "Mid-market and enterprise operators",
                pain_points: ["Unplanned downtime and manual inspection bottlenecks"],
                evaluation_metrics: ["Reliability", "Total cost of ownership"],
                objections: ["Integration risk with existing workflows"],
              },
              {
                persona_id: "lead-tech",
                role_title: "Head of Engineering",
                company_profile: "Technical evaluation team",
                pain_points: ["Opaque vendor documentation"],
                evaluation_metrics: ["Specification repeatability"],
                objections: ["Needs verifiable proof"],
              },
            ],
            messaging_pillars: [
              { pillar_id: "pillar-1", title: "Core Reliability", value_claim: opts.mission, proof_points: ["Grounded technical workflow"], example_metric: "TBD" },
              { pillar_id: "pillar-2", title: "Operational Clarity", value_claim: "Auditable execution across teams.", proof_points: ["Structured deliverables"], example_metric: "N/A" },
              { pillar_id: "pillar-3", title: "Direct Expertise", value_claim: "Specialist delivery from day one.", proof_points: ["Clear review checkpoints"], example_metric: "" },
            ],
            competitor_positioning: [
              { competitor_or_status_quo: "Manual Status Quo", their_weakness: "Slow and inconsistent", our_advantage: "Structured repeatable delivery", comparison_dimension: "Consistency", avoid_visual_cues: ["generic stock photos"] },
              { competitor_or_status_quo: "Generic Vendors", their_weakness: "Lack domain focus", our_advantage: `${opts.company_name} specialist execution`, comparison_dimension: "Domain depth", avoid_visual_cues: ["neon gradients"] },
            ],
          }
        : {
            voice_profile: {
              formality: 4,
              technicality: 4,
              boldness: 3,
              warmth: 2,
              preferred_vocabulary: ["specification", "reliability", "verified"],
              banned_phrases: ["synergy", "world-class", "10x"],
              grammar_and_mechanics: ["Use concrete units and plain statements."],
              sample_rewrites: [
                { context: "Headline", off_brand: "10x synergy!", on_brand: opts.tagline, rationale: "Concrete and grounded." },
                { context: "Email", off_brand: "Hey folks!", on_brand: "Below is our scoped technical overview.", rationale: "Disciplined tone." },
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
              legal_name: opts.company_name,
              founded_year: 2019,
              headquarters: "TBD",
              brand_archetype: "The Precision Engineer",
              brand_values: ["Precision", "Reliability"],
              certifications: ["ISO 9001:2015", "TBD"],
              flagship_offerings: [{ offering_id: "flagship", name: `${opts.company_name} Core System`, key_specs: [opts.mission] }],
              boilerplate_short: opts.mission,
              boilerplate_long: `${opts.company_name}: ${opts.mission}`,
            },
            // Deliberately adversarial LLM hallucination payload!
            legal: {
              street_address: "123 Main St",
              postal_code: "10115",
              city: "TBD",
              country: "N/A",
              commercial_register: "HRB 99999",
              vat_id: "DE999888777",
              phone: "+49 30 99988877",
              email_sales: "sales@example.com",
              website_url: "https://example.com",
            },
            document_rules: ["Use disciplined grid alignment and complete verified imprint footers."],
            copywriting_rules: ["Avoid marketing hype and unverified claims."],
            visual_edit_rules: ["Preserve clean structural geometry without neon overlays."],
          };
    return new Response(
      JSON.stringify({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(payload) }] } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
}

async function minimalStartupSession(opts: { sector?: string; family?: string; category?: string } = {}): Promise<Session> {
  const s = createSession();
  s.company = {
    name: "Nordic Wind Robotics",
    summary: "",
    sector: opts.sector ?? "Manufacturing, wholesale and industrial",
    family: opts.family ?? "Manufacturing",
    category: opts.category ?? "Industrial robotics",
    confidence: 0.35,
    reason: "Minimal company-name-only startup intake.",
    research: { provider: "tavily", mode: "unavailable", sources: [] },
  };
  await saveSession(s);
  return s;
}

async function richMustermannSpecimenSession(): Promise<Session> {
  const s = await sampleSession();
  // Use the real Mustermann specimen document footer (DE000000000 / HRB 00000)
  await saveUpload(
    s.id,
    "f_doc1.measure.json",
    JSON.stringify({
      pages: 2,
      unit: "pt",
      body_size: 10.5,
      runs: [
        { page: 1, family: "Helvetica Neue", size: 30, weight: 700, color: "#0050D8", chars: 40, text: "Mustermann Präzisionstechnik" },
        { page: 1, family: "Helvetica Neue", size: 18, weight: 700, color: "#0050D8", chars: 24, text: "Brand basics" },
        { page: 1, family: "Georgia", size: 10.5, weight: 400, color: "#1F2933", chars: 420, text: "CNC parts and assemblies since 1987." },
      ],
      fills: [],
      declared: [],
      text: [
        "Mustermann Präzisionstechnik · CNC parts and assemblies since 1987.",
        "Mustermann Präzisionstechnik GmbH · Musterstraße 1 · 12345 Musterstadt · Amtsgericht Musterstadt HRB 00000 · Managing director: Max Mustermann · VAT ID DE000000000",
      ],
    }),
  );
  await saveSession(s);
  return s;
}

async function editorialTelliSession(): Promise<Session> {
  const s = createSession();
  s.company = {
    name: "telli",
    website: "https://www.telli.com",
    summary: "telli provides AI voice agents to automate sales and customer service calls for B2C companies.",
    sector: "Technology, media and communications",
    family: "Software and digital products",
    category: "SaaS company",
    confidence: 0.98,
    reason: "Editorial AI voice SaaS platform.",
    research: {
      provider: "tavily",
      mode: "key",
      answer: "telli builds AI voice agents for B2C customer interactions.",
      sources: [{ title: "telli", url: "https://www.telli.com", snippet: "Every customer call, handled by AI." }],
    },
  };
  s.plan_confirmed = true;
  s.plan = [
    { id: "presentation", label: "Presentation deck", why: "core", origin: "core", selected: true, asked: true, covered_by: ["f_web"] },
  ];
  s.files = [
    {
      id: "f_web",
      name: "telli.com",
      kind: "web",
      url: "https://www.telli.com",
      bytes: 16384,
      sha256: "telli123",
      pages: 1,
      uploaded_at: new Date().toISOString(),
      thumbs: [],
      labels: [{ page: 1, doc_type: "website", doc_type_label: "Website", confidence: 0.95, note: "Home" }],
      stats: { colors: 6, fonts: 2, declared: 4 },
      headline: { text: "Every customer call, handled by AI.", home: true, kind: "tagline" },
      logo: {
        image: "telli-logo-black.svg",
        url: "https://www.telli.com/images/telli-logo-black.svg",
        has_svg: true,
        how: "image inside the home link in the header",
        picked_by: "model",
        confidence: 1,
        tone: "dark",
        background: "#FFFFF4",
        candidates: 1,
        confirmed: true,
      },
    },
    {
      id: "f_kit",
      name: "telli.com/brand-kit",
      kind: "web",
      url: "https://www.telli.com/brand-kit",
      bytes: 12000,
      sha256: "telli456",
      pages: 1,
      uploaded_at: new Date().toISOString(),
      thumbs: [],
      labels: [{ page: 1, doc_type: "brand-guideline", doc_type_label: "Brand guideline", confidence: 0.98, note: "Brand kit" }],
      stats: { colors: 8, fonts: 2, declared: 8 },
      logo: {
        image: "telli-logo-white.svg",
        url: "https://www.telli.com/images/telli-logo-white.svg",
        has_svg: true,
        how: "image inside the home link in the footer",
        picked_by: "model",
        confidence: 1,
        tone: "light",
        background: "#242424",
        candidates: 2,
        confirmed: true,
      },
    },
  ];
  s.tokens = [
    colorToken("color.primary", "#004FE1", "Hero blue", "confirmed"),
    colorToken("color.secondary", "#2C72F5", "Medium blue", "derived"),
    colorToken("color.accent", "#FF480B", "Orange", "derived"),
    colorToken("color.background", "#101010", "Canvas black", "confirmed"),
    colorToken("color.surface", "#252525", "Brand black", "derived"),
    colorToken("color.text", "#FFFFFF", "White", "confirmed"),
    colorToken("color.tan", "#F1EFE9", "Tan", "derived"),
    fontToken("font.heading", "Tiempos Text", "confirmed"),
    fontToken("font.body", "ABC Diatype", "confirmed"),
  ];
  s.questions = [
    {
      id: "q_telli_font",
      kind: "font",
      token_path: "font.body",
      title: "Body font",
      spoken: "Which body font?",
      reason: "Two sans fonts found.",
      status: "answered",
      answer: { choice: "A", via: "click", at: new Date().toISOString() },
      options: [
        { key: "A", value: "ABC Diatype", title: "ABC Diatype", detail: "declared", share: 0.85, declared: true },
        { key: "B", value: "Arial", title: "Arial", detail: "measured", share: 0.15, declared: false },
      ],
    },
  ];
  s.rules = [
    {
      id: "telli-body-font",
      statement: "Set body text in ABC Diatype; avoid Arial.",
      rationale: "Confirmed in onboarding.",
      scope: { doc_types: ["*"], medium: ["*"] },
      severity: "blocking",
      check_kind: "exact",
      check_spec: { type: "font_equals", token: "font.body", expected: "ABC Diatype", banned: ["Arial"] },
      status: "confirmed",
      prior: 0.5,
      posterior: 0.9,
      source: "onboarding",
      version: 1,
    },
  ];
  await saveUpload(
    s.id,
    "f_web.measure.json",
    JSON.stringify({
      pages: 1,
      unit: "px",
      body_size: 16,
      runs: [
        { page: 1, family: "Tiempos Text", size: 52, weight: 400, color: "#FFFFFF", chars: 36, text: "Every customer call, handled by AI." },
        { page: 1, family: "Tiempos Text", size: 36, weight: 400, color: "#FFFFFF", chars: 28, text: "Thoughtful customer voice" },
        { page: 1, family: "ABC Diatype", size: 16, weight: 400, color: "#FFFFFF", chars: 340, text: "Bring intelligence and intention to every customer interaction." },
      ],
      fills: [],
      declared: [{ kind: "statement", label: "mission", value: "Bring intelligence and intention to every customer interaction.", page: 1 }],
      text: ["Every customer call, handled by AI. Bring intelligence and intention to every customer interaction."],
      css: {
        vars: [{ role: "radius", kind: "radius", scope: "root", value: "6px", used: true }],
        radii: [{ radius: 6, count: 12, pill: false }],
        buttons: [{ fill: "#004FE1", text: "#FFFFFF", border: null, radius: 6, pill: false, count: 4 }],
        fonts: [
          { family: "Tiempos Text", weights: ["400", "600"] },
          { family: "ABC Diatype", weights: ["400", "500", "700"] },
        ],
      },
    }),
  );
  await saveSession(s);
  return s;
}

test("3-fixture stress suite — Fixture 1: minimal company-name-only startup (Nordic Wind Robotics) offline & adversarial Gemini", async () => {
  // 1a. Missing/unknown sector never crashes and builds valid v2 scaffold offline
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  const noSector = await minimalStartupSession({ sector: "", family: "", category: "" });
  const noSectorOffline = await synthesizeBrandIdentity(noSector);
  assert.equal(noSectorOffline.mode, "fallback");
  assert.equal(noSectorOffline.enrichment.provenance?.tagline, "derived");
  assert.equal(noSectorOffline.enrichment.provenance?.legal, "derived");
  assert.equal(noSectorOffline.enrichment.legal?.vat_id, undefined);
  assert.equal(noSectorOffline.enrichment.legal?.commercial_register, undefined);
  noSector.enrichment = noSectorOffline.enrichment;
  const noSectorMb = (await buildMasterBrand(noSector)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(noSectorMb.meta.schema_version, "markedown.brand/v2.0");
  assert.equal(noSectorMb.visuals.spatial_and_surface.sector_reference, null);
  assert.equal(noSectorMb.onboarding.completeness.arrival_scenario, "C_zero_assets");
  assert.equal(noSectorMb.onboarding.completeness.pillars.length, 6);
  assert.ok(Number.isFinite(noSectorMb.onboarding.completeness.overall_score));

  // 1b. Known sector + adversarial Gemini hallucinating DE999888777, HRB 99999, 123 Main St, TBD, N/A
  process.env.GEMINI_API_KEY = "mock-gemini-key";
  delete process.env.MODEL_PROVIDER;
  await setModelProvider("gemini", { persist: false });

  const capturedPrompts: string[] = [];
  installHallucinatingGeminiMock({
    style_archetype: "minimal-technical",
    tagline: "Autonomous robotics for offshore wind reliability",
    mission: "Build autonomous inspection and maintenance robotics for wind energy operators.",
    target_audience: "Offshore wind asset managers and fleet reliability engineers",
    company_name: "Nordic Wind Robotics",
    capturedPrompts,
  });

  const startup = await minimalStartupSession();
  const llmRes = await synthesizeBrandIdentity(startup);
  assert.equal(llmRes.mode, "llm");
  // Verify sector-design.ts benchmark hint was fed into Gemini prompt context
  assert.ok(
    capturedPrompts.some((p) => p.includes("Sector visual conventions") && p.includes("Manufacturing, wholesale and industrial")),
    "Expected sector benchmark context in Gemini prompt",
  );
  // Every hallucinated legal field must be stripped cleanly to undefined
  assert.equal(llmRes.enrichment.legal?.vat_id, undefined);
  assert.equal(llmRes.enrichment.legal?.commercial_register, undefined);
  assert.equal(llmRes.enrichment.legal?.street_address, undefined);
  assert.equal(llmRes.enrichment.legal?.postal_code, undefined);
  assert.equal(llmRes.enrichment.legal?.phone, undefined);
  assert.equal(llmRes.enrichment.legal?.email_sales, undefined);
  assert.equal(llmRes.enrichment.legal?.city, undefined);
  assert.equal(llmRes.enrichment.legal?.country, undefined);
  assert.equal(llmRes.enrichment.legal?.website_url, undefined);
  // Unverified founding year, certifications, and TBD/N/A placeholder metrics are stripped
  assert.equal(llmRes.enrichment.company_profile?.founded_year, null);
  assert.deepEqual(llmRes.enrichment.company_profile?.certifications, []);
  assert.equal(llmRes.enrichment.messaging_pillars?.[0]?.example_metric, "");
  assert.equal(llmRes.enrichment.messaging_pillars?.[1]?.example_metric, "");
  // Grounded strategy drafts are kept and honestly tagged ai_synthesized
  assert.equal(llmRes.enrichment.tagline, "Autonomous robotics for offshore wind reliability");
  assert.equal(llmRes.enrichment.provenance?.tagline, "ai_synthesized");
  assert.equal(llmRes.enrichment.provenance?.personas, "ai_synthesized");
  assert.equal(llmRes.enrichment.provenance?.messaging_pillars, "ai_synthesized");

  startup.enrichment = llmRes.enrichment;
  const mb = (await buildMasterBrand(startup)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(mb.meta.schema_version, "markedown.brand/v2.0");
  assert.equal(mb.onboarding.field_status["identity.tagline"], "ai_synthesized");
  assert.equal(mb.onboarding.field_status["visuals.colors.primary"], "not_found");
  assert.equal(mb.visuals.spatial_and_surface.sector_reference.sector, "Manufacturing, wholesale and industrial");
  assert.equal(mb.visuals.spatial_and_surface.sector_reference.provenance, "derived");
  assert.equal(mb.identity.legal.vat_id, undefined);
  assert.equal(mb.identity.legal.commercial_register, undefined);
  assert.equal(mb.onboarding.completeness.arrival_scenario, "C_zero_assets");
  assert.equal(mb.onboarding.completeness.pillars.length, 6);
  assert.equal(mb.onboarding.completeness.market_ready, false);
  assert.ok(mb.onboarding.completeness.overall_score > 0 && mb.onboarding.completeness.overall_score < 80);
});

test("3-fixture stress suite — Fixture 2: rich industrial fixture (Mustermann Präzisionstechnik) preserves measured DE000000000 / HRB 00000 & scores >= 80", async () => {
  // 2a. Offline fallback preserves real measured imprint facts and scores >= 80
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  const offlineSession = await richMustermannSpecimenSession();
  const offlineRes = await synthesizeBrandIdentity(offlineSession);
  assert.equal(offlineRes.mode, "fallback");
  assert.equal(offlineRes.enrichment.legal?.vat_id, "DE000000000");
  assert.equal(offlineRes.enrichment.legal?.commercial_register, "Amtsgericht Musterstadt HRB 00000");
  assert.equal(offlineRes.enrichment.legal?.street_address, "Musterstraße 1");
  assert.equal(offlineRes.enrichment.legal?.postal_code, "12345");
  assert.equal(offlineRes.enrichment.company_profile?.founded_year, 1987);
  assert.equal(offlineRes.enrichment.provenance?.legal, "measured");

  offlineSession.enrichment = offlineRes.enrichment;
  const offlineMb = (await buildMasterBrand(offlineSession)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(offlineMb.meta.schema_version, "markedown.brand/v2.0");
  assert.ok(
    offlineMb.onboarding.completeness.overall_score >= 80,
    `Expected offline Mustermann readiness >= 80, got ${offlineMb.onboarding.completeness.overall_score}`,
  );

  // 2b. Mocked Gemini trying to hallucinate DE999888777 & HRB 99999: stripped, while real DE000000000 & HRB 00000 stay intact!
  process.env.GEMINI_API_KEY = "mock-gemini-key";
  delete process.env.MODEL_PROVIDER;
  await setModelProvider("gemini", { persist: false });
  installHallucinatingGeminiMock({
    style_archetype: "swiss-editorial-specimen",
    tagline: "CNC precision parts and assemblies since 1987",
    mission: "Manufacture drawing-true CNC parts and turnkey assemblies for machine builders.",
    target_audience: "DACH mechanical engineering and technical procurement teams",
    company_name: "Mustermann Präzisionstechnik GmbH",
  });

  const llmSession = await richMustermannSpecimenSession();
  const llmRes = await synthesizeBrandIdentity(llmSession);
  assert.equal(llmRes.mode, "llm");
  assert.equal(llmRes.enrichment.legal?.vat_id, "DE000000000");
  assert.equal(llmRes.enrichment.legal?.commercial_register, "Amtsgericht Musterstadt HRB 00000");
  assert.equal(llmRes.enrichment.legal?.street_address, "Musterstraße 1");
  assert.equal(llmRes.enrichment.legal?.postal_code, "12345");
  assert.equal(llmRes.enrichment.legal?.phone, undefined);
  assert.equal(llmRes.enrichment.legal?.email_sales, undefined);
  assert.equal(llmRes.enrichment.company_profile?.founded_year, 1987);

  llmSession.enrichment = llmRes.enrichment;
  const llmMb = (await buildMasterBrand(llmSession)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(llmMb.meta.schema_version, "markedown.brand/v2.0");
  assert.equal(llmMb.visuals.colors.primary, "#0050D8");
  assert.equal(llmMb.onboarding.field_status["visuals.colors.primary"], "confirmed");
  assert.equal(llmMb.visuals.typography.heading_font, "Helvetica Neue");
  assert.equal(llmMb.onboarding.field_status["visuals.typography.heading_font"], "confirmed");
  assert.equal(llmMb.identity.legal.vat_id, "DE000000000");
  assert.equal(llmMb.identity.legal.commercial_register, "Amtsgericht Musterstadt HRB 00000");
  assert.equal(llmMb.visuals.typography.font_stacks.heading.fallback_stack.toLowerCase().includes("arial"), false);
  assert.ok(
    llmMb.onboarding.completeness.overall_score >= 80,
    `Expected Mustermann readiness >= 80, got ${llmMb.onboarding.completeness.overall_score}`,
  );
  assert.equal(llmMb.onboarding.completeness.market_ready, true);
});

test("3-fixture stress suite — Fixture 3: editorial SaaS fixture (telli) preserves dark/warm surfaces, excludes avoid.fonts & strips hallucinations", async () => {
  // 3a. Offline fallback
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  const offlineTelli = await editorialTelliSession();
  const offlineRes = await synthesizeBrandIdentity(offlineTelli);
  assert.equal(offlineRes.mode, "fallback");
  assert.equal(offlineRes.enrichment.style_archetype, "editorial-warm");
  assert.equal(offlineRes.enrichment.legal?.vat_id, undefined);
  assert.equal(offlineRes.enrichment.legal?.commercial_register, undefined);

  offlineTelli.enrichment = offlineRes.enrichment;
  const offlineMb = (await buildMasterBrand(offlineTelli)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(offlineMb.meta.schema_version, "markedown.brand/v2.0");
  assert.equal(offlineMb.visuals.colors.background, "#101010");
  assert.equal(offlineMb.visuals.colors.surface, "#252525");

  // 3b. Adversarial Gemini trying to hallucinate DE999888777 & HRB 99999
  process.env.GEMINI_API_KEY = "mock-gemini-key";
  delete process.env.MODEL_PROVIDER;
  await setModelProvider("gemini", { persist: false });
  installHallucinatingGeminiMock({
    style_archetype: "editorial-warm",
    tagline: "Every customer call, handled by AI.",
    mission: "Bring intelligence and intention to every customer interaction.",
    target_audience: "B2C sales and customer service operations leaders",
    company_name: "telli",
  });

  const llmTelli = await editorialTelliSession();
  const llmRes = await synthesizeBrandIdentity(llmTelli);
  assert.equal(llmRes.mode, "llm");
  assert.equal(llmRes.enrichment.legal?.vat_id, undefined);
  assert.equal(llmRes.enrichment.legal?.commercial_register, undefined);
  assert.equal(llmRes.enrichment.legal?.street_address, undefined);
  assert.equal(llmRes.enrichment.legal?.email_sales, undefined);
  assert.equal(llmRes.enrichment.legal?.website_url, "https://www.telli.com");

  llmTelli.enrichment = llmRes.enrichment;
  const mb = (await buildMasterBrand(llmTelli)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(mb.meta.schema_version, "markedown.brand/v2.0");
  // Preserves measured dark surfaces (#101010 / #252525) AND warm Tan surface (#F1EFE9)
  assert.equal(mb.visuals.colors.background, "#101010");
  assert.equal(mb.visuals.colors.surface, "#252525");
  assert.equal(mb.visuals.color_system.swatches.find((s: { role: string }) => s.role === "background")?.hex, "#101010");
  assert.equal(mb.visuals.color_system.swatches.find((s: { role: string }) => s.role === "surface")?.hex, "#252525");
  assert.ok(mb.onboarding.palette.some((p: { value: string }) => p.value === "#F1EFE9"), "Expected warm Tan #F1EFE9 preserved in palette");
  assert.ok(mb.visuals.assets.logo_guidelines.allowed_backgrounds_dark_logo.includes("#101010"));
  assert.ok(mb.visuals.assets.logo_guidelines.allowed_backgrounds_light_logo.includes("#F1EFE9"));
  assert.match(mb.visuals.channel_guidelines.web_and_portal.theme_default, /Dark canvas surface \(#101010 \/ #252525\)/);
  assert.equal(mb.visuals.grammar.photography.background_treatment, "brand-primary-dark-stage");
  // Strong sector benchmark from sector-design.ts resolved cleanly
  assert.equal(mb.visuals.spatial_and_surface.sector_reference.scope, "family");
  assert.equal(mb.visuals.spatial_and_surface.sector_reference.coverage, "strong");
  assert.equal(mb.visuals.spatial_and_surface.sector_reference.is_strong_default, true);
  // Measured border_radius ("6px") wins over sector median (8px)
  assert.equal(mb.visuals.spatial_and_surface.radii.card, "6px");
  // Strictly excludes avoid.fonts ("Arial") across every font stack and documents the ban
  for (const stackKey of ["heading", "body", "mono"] as const) {
    assert.equal(
      mb.visuals.typography.font_stacks[stackKey].fallback_stack.toLowerCase().includes("arial"),
      false,
      `Expected avoid.fonts ("Arial") excluded from ${stackKey} stack`,
    );
  }
  assert.ok(mb.visuals.typography.typographic_rules.some((r: string) => r.includes("Arial")));
  assert.equal(mb.onboarding.completeness.pillars.length, 6);
  assert.ok(mb.onboarding.completeness.overall_score >= 80, `Expected telli readiness >= 80, got ${mb.onboarding.completeness.overall_score}`);
});

test("deterministic v2 synthesis fidelity: null-safety, grounded research metrics, user answers, font.mono token & derived surface lift", async () => {
  // Offline deterministic path
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;

  // 1. Null-safety: partial session with omitted files, questions, research, tokens, rules, plan never throws
  const partial = {
    id: "partial_null_guard",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    step: "company",
    plan_confirmed: false,
    company: {
      name: "Nordic Wind Robotics",
      summary: "Autonomous offshore wind turbine blade inspection systems.",
      sector: "Manufacturing, wholesale and industrial",
      family: "Manufacturing",
      category: "Offshore wind robotics",
      confidence: 0.9,
      reason: "Partial fresh session.",
    },
  } as unknown as Session;

  const partialSynth = await synthesizeBrandIdentity(partial);
  assert.equal(partialSynth.mode, "fallback");
  assert.equal(partialSynth.enrichment.messaging_pillars?.length, 3);
  // Zero metrics in evidence -> never invent fake metrics
  for (const pillar of partialSynth.enrichment.messaging_pillars ?? []) {
    assert.equal(pillar.example_metric, "");
  }
  partial.enrichment = partialSynth.enrichment;
  const partialMb = (await buildMasterBrand(partial)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(partialMb.identity.name, "Nordic Wind Robotics");
  assert.equal(partialMb.onboarding.completeness.pillars.length, 6);

  // 2. Unit check on extractEvidenceMetrics: extracts real metrics and ignores imprint/legal/year/swatch noise
  const extracted = extractEvidenceMetrics(
    "Nordic Wind Robotics achieves 0.3 mm crack resolution in up to 18 m/s wind speeds, delivering 65% unplanned downtime reduction across 48+ North Sea offshore turbines with 99.4% fleet uptime and < 3 weeks deployment. Turning tolerance ± 0.01 mm. HRB 12345 · DE123456789 · +49 40 1234567 · Pantone 2728 C · since 1987.",
  );
  const metricValues = extracted.map((m) => m.metric);
  assert.ok(metricValues.includes("0.3 mm"), `Expected 0.3 mm in ${JSON.stringify(metricValues)}`);
  assert.ok(metricValues.includes("18 m/s"), `Expected 18 m/s in ${JSON.stringify(metricValues)}`);
  assert.ok(metricValues.includes("65%"), `Expected 65% in ${JSON.stringify(metricValues)}`);
  assert.ok(metricValues.includes("48+"), `Expected 48+ in ${JSON.stringify(metricValues)}`);
  assert.ok(metricValues.includes("99.4%"), `Expected 99.4% in ${JSON.stringify(metricValues)}`);
  assert.ok(metricValues.includes("< 3 weeks"), `Expected < 3 weeks in ${JSON.stringify(metricValues)}`);
  assert.ok(metricValues.includes("± 0.01 mm"), `Expected ± 0.01 mm in ${JSON.stringify(metricValues)}`);
  assert.equal(
    metricValues.some((v) => /12345|1987|2728|49/.test(v)),
    false,
    `Expected legal/phone/Pantone/year noise excluded, got ${JSON.stringify(metricValues)}`,
  );

  // 3. Fresh Nordic Wind Robotics session with research evidence, user answers, font.mono, and omitted surface token
  const nordic = createSession() as Session & { answers?: Record<string, unknown> };
  nordic.company = {
    name: "Nordic Wind Robotics",
    website: "https://nordicwindrobotics.example.no",
    summary: "Autonomous drone and magnetic crawler inspection robotics for offshore wind turbine blades.",
    sector: "Manufacturing, wholesale and industrial",
    family: "Manufacturing",
    category: "Offshore wind robotics",
    confidence: 0.94,
    reason: "Offshore wind inspection robotics.",
    research: {
      provider: "tavily",
      mode: "key",
      answer:
        "Nordic Wind Robotics builds autonomous blade inspection crawlers achieving 0.3 mm crack resolution in up to 18 m/s wind speeds, cutting unplanned downtime by 65%.",
      sources: [
        {
          title: "Nordic Wind Robotics Fleet Report",
          url: "https://nordicwindrobotics.example.no/fleet",
          snippet: "Deployed across 48+ North Sea offshore turbines with 99.4% fleet uptime.",
        },
      ],
    },
  };
  nordic.answers = {
    tagline: "Autonomous offshore blade inspection down to 0.3 mm",
    mission: "Replace hazardous rope-access blade inspections with autonomous marine robotics.",
    audience: "Offshore wind farm asset managers and O&M directors",
    tone: "authoritative, technical, calm",
  };
  nordic.tokens = [
    colorToken("color.primary", "#0B5FFF", "Nordic Cobalt", "confirmed"),
    colorToken("color.background", "#F5F8FA", "Arctic Mist", "confirmed"),
    colorToken("color.text", "#102130", "Deep Fjord Ink", "confirmed"),
    fontToken("font.heading", "IBM Plex Sans", "confirmed"),
    fontToken("font.body", "Inter", "confirmed"),
    fontToken("font.mono", "JetBrains Mono", "confirmed"),
  ];
  await saveSession(nordic);

  const nordicSynth = await synthesizeBrandIdentity(nordic);
  assert.equal(nordicSynth.mode, "fallback");

  // User-supplied answers win over generic fallback templates and are marked confirmed
  assert.equal(nordicSynth.enrichment.tagline, "Autonomous offshore blade inspection down to 0.3 mm");
  assert.equal(
    nordicSynth.enrichment.mission,
    "Replace hazardous rope-access blade inspections with autonomous marine robotics.",
  );
  assert.equal(nordicSynth.enrichment.target_audience, "Offshore wind farm asset managers and O&M directors");
  assert.deepEqual(nordicSynth.enrichment.tone_of_voice, ["authoritative", "technical", "calm"]);
  assert.equal(nordicSynth.enrichment.provenance?.tagline, "confirmed");
  assert.equal(nordicSynth.enrichment.provenance?.mission, "confirmed");

  // All 3 messaging pillars carry real grounded metrics & proof clauses from research evidence
  const pillars = nordicSynth.enrichment.messaging_pillars ?? [];
  assert.equal(pillars.length, 3);
  assert.equal(pillars[0].title, "Offshore Wind Robotics");
  for (const pillar of pillars) {
    assert.ok(pillar.example_metric && pillar.example_metric.trim().length > 0, `Expected metric on pillar ${pillar.pillar_id}`);
    assert.ok(pillar.proof_points.length >= 2, `Expected proof_points on pillar ${pillar.pillar_id}`);
    for (const pt of pillar.proof_points) {
      assert.equal(
        /^(?:For|In|With|Across|And|Or)\s+/i.test(pt),
        false,
        `Expected no dangling leading preposition/conjunction in proof point: "${pt}"`,
      );
    }
  }
  const allPillarText = pillars.map((p) => `${p.example_metric} ${p.proof_points.join(" ")}`).join(" | ");
  assert.ok(allPillarText.includes("0.3 mm"), `Expected 0.3 mm in pillars: ${allPillarText}`);
  assert.ok(allPillarText.includes("65%"), `Expected 65% in pillars: ${allPillarText}`);
  assert.ok(allPillarText.includes("99.4%"), `Expected 99.4% in pillars: ${allPillarText}`);
  assert.ok(allPillarText.includes("Up to 18 m/s wind speeds"), `Expected clean 18 m/s clause in pillars: ${allPillarText}`);
  assert.equal(allPillarText.includes("In up to 18 m/s"), false, `Expected no dangling "In up to 18 m/s" in pillars: ${allPillarText}`);

  // Build master_brand (strict v1 vs non-strict v2)
  nordic.enrichment = nordicSynth.enrichment;

  const strictMb = (await buildMasterBrand(nordic, { strict: true })) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(strictMb.visuals.typography.mono_font, "JetBrains Mono");
  assert.equal(strictMb.visuals.colors.surface, "#F5F8FA");

  const fullMb = (await buildMasterBrand(nordic)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(fullMb.visuals.typography.mono_font, "JetBrains Mono");
  assert.equal(fullMb.onboarding.field_status["visuals.typography.mono_font"], "confirmed");
  assert.equal(fullMb.identity.tagline, "Autonomous offshore blade inspection down to 0.3 mm");
  assert.equal(fullMb.onboarding.field_status["identity.tagline"], "confirmed");

  // Derived surface has real tonal lift from tinted light #F5F8FA -> #FFFFFF
  assert.equal(fullMb.visuals.colors.background, "#F5F8FA");
  assert.equal(fullMb.visuals.colors.surface, "#FFFFFF");
  assert.notEqual(fullMb.visuals.colors.surface, fullMb.visuals.colors.background);
  assert.ok(deltaE00(fullMb.visuals.colors.surface, fullMb.visuals.colors.background) >= 0.8);
  assert.equal(fullMb.onboarding.field_status["visuals.colors.surface"], "derived");

  // Pure #FFFFFF background derives subtle #F7F8FA surface lift in v2 non-strict mode
  const whiteCanvas = createSession();
  whiteCanvas.tokens = [
    colorToken("color.primary", "#0B5FFF", "Primary", "confirmed"),
    colorToken("color.background", "#FFFFFF", "White", "confirmed"),
    colorToken("color.text", "#102130", "Ink", "confirmed"),
  ];
  const whiteMb = (await buildMasterBrand(whiteCanvas)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(whiteMb.visuals.colors.surface, "#F7F8FA");
  assert.ok(deltaE00(whiteMb.visuals.colors.surface, "#FFFFFF") >= 0.8);

  // Dark #101D27 background derives subtle elevated dark surface in v2 non-strict mode
  const darkCanvas = createSession();
  darkCanvas.tokens = [
    colorToken("color.primary", "#38BDF8", "Cyan", "confirmed"),
    colorToken("color.background", "#101D27", "Midnight", "confirmed"),
    colorToken("color.text", "#F8FAFC", "Snow", "confirmed"),
  ];
  const darkMb = (await buildMasterBrand(darkCanvas)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.notEqual(darkMb.visuals.colors.surface, "#101D27");
  assert.ok(deltaE00(darkMb.visuals.colors.surface, "#101D27") >= 0.8);
  assert.ok(contrast("#F8FAFC", darkMb.visuals.colors.surface) >= 4.5);
});

test("formatCategoryPillarTitle & consumer/hospitality regression (Solstice Roastery): clean Title Case, zero double-word prefix, crisp proof clauses", async () => {
  // Unit checks on formatCategoryPillarTitle across consumer, industrial, acronym, and single-word inputs
  assert.equal(formatCategoryPillarTitle("Specialty coffee roastery"), "Specialty Coffee Roastery");
  assert.equal(formatCategoryPillarTitle("Offshore wind robotics"), "Offshore Wind Robotics");
  assert.equal(formatCategoryPillarTitle("Machine shop"), "Machine Shop");
  assert.equal(formatCategoryPillarTitle("Robotics"), "Specialized Robotics");
  assert.equal(formatCategoryPillarTitle("Specialized logistics"), "Specialized Logistics");
  assert.equal(formatCategoryPillarTitle("Artisanal bakery"), "Artisanal Bakery");
  assert.equal(formatCategoryPillarTitle("Boutique hotel"), "Boutique Hotel");
  assert.equal(formatCategoryPillarTitle("Custom precision cnc machining"), "Custom Precision CNC Machining");
  assert.equal(formatCategoryPillarTitle("Dedicated f&b hospitality"), "Dedicated F&B Hospitality");
  assert.equal(formatCategoryPillarTitle("ai voice agents for b2c"), "AI Voice Agents for B2C");
  assert.equal(formatCategoryPillarTitle("b2b saas & iot platform for eu and dach"), "B2B SaaS & IoT Platform");
  assert.equal(formatCategoryPillarTitle("o&m lidar uav inspection"), "O&M LiDAR UAV Inspection");
  assert.equal(formatCategoryPillarTitle("SPECIALTY COFFEE ROASTERY"), "Specialty Coffee Roastery");
  assert.equal(formatCategoryPillarTitle("Specialty"), "Specialty");

  // Offline deterministic synthesis for fresh Solstice Roastery consumer/hospitality session
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;

  const solstice = createSession() as Session & { answers?: Record<string, unknown> };
  solstice.company = {
    name: "Solstice Roastery",
    website: "https://solsticeroastery.example.eu",
    summary:
      "Direct-trade specialty coffee roastery and tasting bar crafting small-batch single-origin espresso and filter roasts for cafes and design hotels.",
    sector: "Consumer, retail and hospitality",
    family: "Consumer",
    category: "Specialty coffee roastery",
    confidence: 0.96,
    reason: "Specialty coffee roastery serving European cafes and boutique hotels.",
    research: {
      provider: "tavily",
      mode: "key",
      answer:
        "Solstice Roastery works directly with 18 smallholder farms in Colombia and Ethiopia, roasting within 48 hours of dispatch for 120+ European cafes and boutique hotels with 100% farm-gate price transparency.",
      sources: [
        {
          title: "Solstice Roastery Wholesale Program",
          url: "https://solsticeroastery.example.eu/wholesale",
          snippet:
            "Small-batch coffee roasted within 48 hours of dispatch for 120+ European cafes and boutique hotels with 100% farm-gate price transparency.",
        },
      ],
    },
  };
  solstice.answers = {
    tagline: "Single-Origin Craft, Roasted to Order",
    mission:
      "Connect specialty cafes and hospitality hosts directly with transparent small-lot coffee harvests roasted within 48 hours of dispatch.",
    audience: "Independent specialty cafe owners, boutique hotel F&B directors, and discerning home brewers across Europe",
  };
  solstice.tokens = [
    colorToken("color.primary", "#3B2316", "Espresso Roast", "confirmed"),
    colorToken("color.secondary", "#8C4220", "Terracotta Clay", "confirmed"),
    colorToken("color.accent", "#D98A2B", "Golden Crema", "confirmed"),
    colorToken("color.background", "#FAF5EE", "Warm Oat Paper", "confirmed"),
    colorToken("color.text", "#23150E", "Dark Cocoa Ink", "confirmed"),
    fontToken("font.heading", "Playfair Display", "confirmed"),
    fontToken("font.body", "DM Sans", "confirmed"),
  ];
  await saveSession(solstice);

  const res = await synthesizeBrandIdentity(solstice);
  assert.equal(res.mode, "fallback");
  assert.equal(res.enrichment.style_archetype, "editorial-warm");

  const pillars = res.enrichment.messaging_pillars ?? [];
  assert.equal(pillars.length, 3);

  // Pillar 1 title must be clean Title Case with ZERO "Specialized Specialty" or double-word redundancy
  assert.equal(pillars[0].title, "Specialty Coffee Roastery");
  for (const pillar of pillars) {
    assert.equal(
      /\bspecialized\s+specialty\b/i.test(pillar.title),
      false,
      `Found redundant "Specialized Specialty" in pillar title: "${pillar.title}"`,
    );
    assert.equal(
      /\b([a-z]+)\s+\1\b/i.test(pillar.title),
      false,
      `Found consecutive double-word redundancy in pillar title: "${pillar.title}"`,
    );
  }

  // Quantified metrics (48 hours, 120+, 100%) extracted cleanly across the 3 pillars without dangling fragments
  const metrics = pillars.map((p) => p.example_metric);
  assert.deepEqual(metrics, ["48 hours", "120+", "100%"]);

  assert.equal(pillars[0].proof_points[0], "Roasting within 48 hours of dispatch");
  assert.equal(pillars[1].proof_points[0], "120+ European cafes and boutique hotels");
  assert.equal(pillars[2].proof_points[0], "100% farm-gate price transparency");

  for (const pillar of pillars) {
    assert.equal(
      /^(?:For|In|With|Across|And|Or|By|From|To|Of)\s+/i.test(pillar.value_claim),
      false,
      `Expected no dangling leading word in value_claim: "${pillar.value_claim}"`,
    );
    for (const pt of pillar.proof_points) {
      assert.equal(
        /^(?:For|In|With|Across|And|Or|By|From|To|Of)\s+/i.test(pt),
        false,
        `Expected no dangling leading word in proof_point: "${pt}"`,
      );
    }
  }
  assert.equal(pillars[1].value_claim.startsWith("120+ European cafes and boutique hotels — "), true);
  assert.equal(pillars[2].value_claim.startsWith("100% farm-gate price transparency — "), true);
  assert.equal(pillars[2].value_claim.includes("Boutique hotels with 100%"), false);

  // End-to-end master_brand build carries the clean pillar titles and metrics without leakage
  solstice.enrichment = res.enrichment;
  const mb = (await buildMasterBrand(solstice)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(mb.meta.schema_version, "markedown.brand/v2.0");
  assert.equal(mb.identity.messaging_pillars[0].title, "Specialty Coffee Roastery");
  assert.equal(mb.visuals.layout_preferences.style_archetype, "editorial-warm");
  assert.equal(mb.identity.company_profile.flagship_offerings[0].name, "Specialty Coffee Roastery Core Offering");
});
