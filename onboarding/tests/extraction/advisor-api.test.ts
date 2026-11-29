import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { POST } from "@/app/api/advise/route";
import { contrast } from "@/lib/color";
import { buildMasterBrand } from "@/lib/master-brand";
import { createSession, loadSession, saveSession, saveUpload } from "@/lib/store";
import type { Session, Token } from "@/lib/types";

const origFetch = globalThis.fetch;
const origGeminiKey = process.env.GEMINI_API_KEY;

afterEach(() => {
  globalThis.fetch = origFetch;
  if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = origGeminiKey;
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

async function createDefectiveSession(): Promise<Session> {
  const s = createSession();
  s.company = {
    name: "Mustermann Präzisionstechnik",
    website: "https://mustermann-praezision.example.de",
    summary: "CNC precision parts and assemblies for industrial machine builders since 1987.",
    sector: "Manufacturing, wholesale and industrial",
    family: "Manufacturing",
    category: "Machine shop",
    confidence: 0.94,
    reason: "Industrial CNC machining specialist.",
    research: {
      provider: "tavily",
      mode: "key",
      sources: [],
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
      name: "legacy-brochure.pdf",
      kind: "pdf",
      bytes: 10240,
      sha256: "def456",
      pages: 1,
      uploaded_at: new Date().toISOString(),
      thumbs: [],
      labels: [{ page: 1, doc_type: "offer", doc_type_label: "Offer / quote", confidence: 0.9, note: "Offer" }],
      stats: { colors: 5, fonts: 2, declared: 2 },
    },
  ];
  // Intentional WCAG contrast failures, avoided color collision, avoided font conflict, bright unrationed yellow accent
  s.tokens = [
    colorToken("color.primary", "#CBD5E1", "Washed Silver", "confirmed"),
    colorToken("color.secondary", "#2F6BFF", "Rejected Blue", "derived"),
    colorToken("color.accent", "#FFE600", "Bright Yellow", "derived"),
    colorToken("color.background", "#FFFFFF", "Paper", "confirmed"),
    colorToken("color.surface", "#FFFFFF", "Flat Surface", "derived"),
    colorToken("color.text", "#99A2AD", "Low Contrast Gray", "derived"),
    fontToken("font.heading", "Arial", "derived"),
    fontToken("font.body", "Georgia", "derived"),
  ];
  // Rejected #2F6BFF color and Arial font in A/B onboarding decisions
  s.questions = [
    {
      id: "q_color",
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
  // Cliché tagline & playful archetype on industrial brand, missing target_audience & personas
  s.enrichment = {
    tagline: "World-class cutting-edge synergy machining",
    mission: "We deliver revolutionary game-changer parts.",
    style_archetype: "bold-modern",
    provenance: {
      tagline: "confirmed",
      mission: "confirmed",
      style_archetype: "confirmed",
    },
  };
  s.rule_set_version = 1;
  // Weak typography scale: H1 = 14pt, H2 = 12pt, Body = 11pt (ratio 1.27x & 1.09x)
  await saveUpload(
    s.id,
    "f_doc1.measure.json",
    JSON.stringify({
      pages: 1,
      unit: "pt",
      body_size: 11,
      runs: [
        { page: 1, family: "Arial", size: 14, weight: 700, color: "#99A2AD", chars: 36, text: "Mustermann CNC Headline" },
        { page: 1, family: "Arial", size: 12, weight: 600, color: "#99A2AD", chars: 28, text: "Technical Section Title" },
        { page: 1, family: "Georgia", size: 11, weight: 400, color: "#99A2AD", chars: 300, text: "Precision turning body copy." },
      ],
      fills: [],
      declared: [],
      text: ["Mustermann Präzisionstechnik brochure."],
    }),
  );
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

test("POST /api/advise local fallback flags WCAG contrast, avoid conflicts, clichés, weak type scale & missing ICP with executable patches", async () => {
  delete process.env.GEMINI_API_KEY;
  const session = await createDefectiveSession();

  const res = await POST(adviseRequest({ sessionId: session.id, action: "advise" }));
  assert.equal(res.status, 200);
  const report = (await res.json()) as {
    brand_id: string;
    brand_name: string;
    context_stage: string;
    overall_alignment_score: number;
    executive_summary: string;
    lens_scores: Array<{ lens: string; label: string; score: number; status: string; summary: string }>;
    recommendations: Array<{
      id: string;
      severity: string;
      lens: string;
      title: string;
      diagnosis: string;
      audience_impact: string;
      proposed_patch: { field_patches?: Record<string, unknown>; rule_to_add?: string | null; rule_scope?: string; preview_summary: string } | null;
      source: string;
    }>;
    design_md_score: number;
    model_used: string;
    generated_at: string;
  };

  assert.equal(report.brand_name, "Mustermann Präzisionstechnik");
  assert.equal(report.context_stage, "onboarding");
  assert.equal(report.model_used, "onboarding-local-fallback");
  assert.equal(report.lens_scores.length, 6);
  assert.ok(report.overall_alignment_score >= 0 && report.overall_alignment_score < 70);
  assert.ok(report.executive_summary.length > 20);
  assert.ok(report.generated_at.includes("T"));

  const byId = new Map(report.recommendations.map((r) => [r.id, r]));

  // 1. WCAG text & primary contrast failures with accessible patches
  const textWcag = byId.get("color-wcag-text-primary-bg");
  assert.ok(textWcag, "Expected WCAG failure for low-contrast primary text");
  assert.equal(textWcag.severity, "critical");
  const patchedTextHex = ((textWcag.proposed_patch?.field_patches?.visuals as Record<string, Record<string, string>>)?.colors?.text_primary) ?? "";
  assert.match(patchedTextHex, /^#[0-9A-F]{6}$/);
  assert.ok(contrast(patchedTextHex, "#FFFFFF") >= 4.5, `Expected patched text ${patchedTextHex} to pass WCAG AA`);

  const primWcag = byId.get("color-wcag-primary-bg");
  assert.ok(primWcag, "Expected WCAG failure for washed-out primary color");

  const yellowTrap = byId.get("color-accent-yellow-trap");
  assert.ok(yellowTrap, "Expected bright yellow accent rationing warning");
  assert.ok(yellowTrap.proposed_patch?.rule_to_add?.includes("#FFE600"));

  // 2. Avoid color & avoid font conflicts
  assert.ok(byId.get("color-avoid-drift-secondary")?.proposed_patch?.field_patches);
  assert.ok(byId.get("typo-avoid-font-heading_font")?.proposed_patch?.field_patches);

  // 3. Cliché detection with tagline cleanup + copywriting rule
  const clicheRec = byId.get("voice-cliche-detected");
  assert.ok(clicheRec, "Expected cliché detection finding");
  assert.equal(clicheRec.severity, "critical");
  assert.equal(clicheRec.proposed_patch?.rule_scope, "copywriting_rules");
  assert.ok(clicheRec.proposed_patch?.rule_to_add);
  const cleanedTagline = ((clicheRec.proposed_patch?.field_patches?.identity as Record<string, string>)?.tagline) ?? "";
  assert.ok(cleanedTagline.length >= 12);
  assert.equal(/world-class|cutting-edge|synergy/i.test(cleanedTagline), false);

  // 4. Missing target audience & empty personas
  assert.ok(byId.get("audience-missing-icp")?.proposed_patch?.field_patches);
  assert.ok(byId.get("audience-empty-personas")?.proposed_patch?.field_patches);

  // 5. Weak H1 typography scale ratio
  const h1Rec = byId.get("typo-weak-h1-ratio");
  assert.ok(h1Rec, "Expected weak H1-to-body scale ratio finding");
  assert.ok(h1Rec.proposed_patch?.field_patches);

  // Focus lenses filter works cleanly
  const focusedRes = await POST(
    adviseRequest({ sessionId: session.id, action: "advise", focus_lenses: ["color_consistency", "voice_differentiation"] }),
  );
  assert.equal(focusedRes.status, 200);
  const focused = (await focusedRes.json()) as typeof report;
  assert.deepEqual(
    focused.lens_scores.map((l) => l.lens),
    ["color_consistency", "voice_differentiation"],
  );
  assert.ok(focused.recommendations.every((r) => r.lens === "color_consistency" || r.lens === "voice_differentiation"));
});

test("POST /api/advise action=apply updates session.enrichment, tokens, rules, and buildMasterBrand cleanly", async () => {
  delete process.env.GEMINI_API_KEY;
  const session = await createDefectiveSession();

  const beforeRes = await POST(adviseRequest({ sessionId: session.id, action: "advise" }));
  const beforeReport = (await beforeRes.json()) as {
    overall_alignment_score: number;
    recommendations: Array<{
      id: string;
      proposed_patch: { field_patches?: Record<string, unknown>; rule_to_add?: string | null; rule_scope?: string; preview_summary: string } | null;
    }>;
  };
  const byId = new Map(beforeReport.recommendations.map((r) => [r.id, r]));

  // Apply 5 diverse fixes: text contrast, avoid font, cliché copywriting, missing ICP + personas, accent rationing rule
  const toApply = [
    "color-wcag-text-primary-bg",
    "color-accent-yellow-trap",
    "typo-avoid-font-heading_font",
    "voice-cliche-detected",
    "audience-missing-icp",
    "audience-empty-personas",
  ];

  let lastVersion = session.rule_set_version;
  for (const recId of toApply) {
    const rec = byId.get(recId);
    assert.ok(rec?.proposed_patch, `Missing proposed_patch for ${recId}`);
    const applyRes = await POST(
      adviseRequest({
        sessionId: session.id,
        action: "apply",
        recommendation_id: recId,
        proposed_patch: rec.proposed_patch,
      }),
    );
    assert.equal(applyRes.status, 200);
    const applied = (await applyRes.json()) as {
      applied: boolean;
      say: string[];
      session: Session;
      master_brand: Record<string, unknown>;
    };
    assert.equal(applied.applied, true);
    assert.ok(applied.say.length >= 1);
    assert.equal(applied.session.rule_set_version, lastVersion + 1);
    lastVersion = applied.session.rule_set_version;
  }

  // Reload persisted session and verify enrichment + tokens + rules + buildMasterBrand
  const reloaded = await loadSession(session.id);
  assert.ok(reloaded);
  assert.equal(reloaded.enrichment?.provenance?.tagline, "confirmed");
  assert.equal(reloaded.enrichment?.provenance?.target_audience, "confirmed");
  assert.equal(reloaded.enrichment?.provenance?.personas, "confirmed");
  assert.equal((reloaded.enrichment?.personas ?? []).length, 1);
  assert.ok((reloaded.enrichment?.copywriting_rules ?? []).some((r) => /clichés/i.test(r)));
  assert.ok(reloaded.rules.some((r) => r.status === "confirmed" && r.statement.includes("#FFE600")));

  const master = (await buildMasterBrand(reloaded)) as {
    identity: { tagline: string | null; target_audience: string | null; personas: unknown[] };
    visuals: { colors: { text_primary: string | null; background: string | null }; typography: { heading_font: string | null } };
    learned_preferences: { presentation_rules: string[]; copywriting_rules: string[] };
  };

  assert.ok(master.identity.tagline && !/world-class|cutting-edge|synergy/i.test(master.identity.tagline));
  assert.ok(master.identity.target_audience && master.identity.target_audience.length > 10);
  assert.equal(master.identity.personas.length, 1);
  assert.ok(master.visuals.colors.text_primary);
  assert.ok(contrast(master.visuals.colors.text_primary, master.visuals.colors.background ?? "#FFFFFF") >= 4.5);
  assert.notEqual(master.visuals.typography.heading_font?.toLowerCase(), "arial");
  assert.ok(master.learned_preferences.copywriting_rules.length >= 1);
  assert.ok(master.learned_preferences.presentation_rules.some((r) => r.includes("#FFE600")));

  // Re-advise should now yield a strictly higher overall alignment score
  const afterRes = await POST(adviseRequest({ sessionId: session.id, action: "advise" }));
  const afterReport = (await afterRes.json()) as { overall_alignment_score: number };
  assert.ok(
    afterReport.overall_alignment_score > beforeReport.overall_alignment_score,
    `Expected score to improve (${beforeReport.overall_alignment_score} -> ${afterReport.overall_alignment_score})`,
  );
});

test("POST /api/advise proxies live Agent Engine (:8000) report when reachable and validates bad inputs", async () => {
  const session = await createDefectiveSession();

  // Bad input checks
  assert.equal((await POST(adviseRequest({}))).status, 400);
  assert.equal((await POST(adviseRequest({ sessionId: "deadbeef1234" }))).status, 404);
  assert.equal((await POST(adviseRequest({ sessionId: session.id, action: "apply" }))).status, 400);

  // Mock :8000 /api/advisor/advise responding cleanly
  const mockedUpstream = {
    brand_id: "mustermann-praezisionstechnik",
    brand_name: "Mustermann Präzisionstechnik",
    context_stage: "onboarding",
    overall_alignment_score: 88,
    executive_summary: "Upstream Brand Advisor synthesis from Agent Engine.",
    lens_scores: [
      { lens: "audience_fit", label: "Audience Fit", score: 88, status: "strong", summary: "Aligned." },
    ],
    recommendations: [],
    design_md_score: 94,
    model_used: "gemini-4-carbon",
    generated_at: "2026-11-28T23:10:00Z",
  };
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/api/advisor/advise")) {
      return new Response(JSON.stringify(mockedUpstream), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof fetch;

  const res = await POST(adviseRequest({ sessionId: session.id, action: "advise" }));
  assert.equal(res.status, 200);
  const body = (await res.json()) as typeof mockedUpstream;
  assert.equal(body.model_used, "gemini-4-carbon");
  assert.equal(body.overall_alignment_score, 88);
});
