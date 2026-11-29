// Pure helpers over master_brand.json: paths, labels, field status, contrast, file health, 6-pillar readiness.
// Safe to import from client components.

import type { BrandCompleteness, ColorRole, CompletenessPillar, FieldStatus, MasterBrand } from "./types";

export type FieldType = "color" | "list" | "font" | "text";
export type Pending = Record<string, { label: string; from: string; to: unknown }>;
export type DisplayStatus = FieldStatus | "edited";

// ---------- paths

export const get = (o: unknown, p: string): unknown =>
  p.split(".").reduce<unknown>((x, k) => (x == null ? undefined : (x as Record<string, unknown>)[k]), o);

export function setPath(o: unknown, p: string, v: unknown) {
  const ks = p.split(".");
  let c = o as Record<string, unknown>;
  for (const k of ks.slice(0, -1)) {
    if (c[k] == null) c[k] = {};
    c = c[k] as Record<string, unknown>;
  }
  c[ks[ks.length - 1]] = v;
}

/** The brand as it will look once the pending drafts are published. */
export function applyPending(b: MasterBrand, pending: Pending): MasterBrand {
  const o = structuredClone(b);
  for (const [p, d] of Object.entries(pending)) setPath(o, p, d.to);
  return o;
}

// ---------- values

export const fmt = (v: unknown) =>
  Array.isArray(v) ? (v.length ? v.join(", ") : "Not found") : v == null || v === "" ? "Not found" : String(v);

export const isHex = (h: unknown): h is string => typeof h === "string" && /^#[0-9a-f]{6}$/i.test(h);

function luminance(h: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export const fieldType = (p: string): FieldType =>
  /colors\.|palette\./.test(p) ? "color" : /tone_of_voice|keywords|hero_images|generated_assets/.test(p) ? "list" : /_font$/.test(p) ? "font" : "text";

/** CSS stack for previewing a brand font before its files are uploaded. */
export const fontStack = (f: unknown) =>
  typeof f === "string" && /tiempos/i.test(f) ? 'Georgia, "Times New Roman", serif' : `"${f}", var(--font-body)`;

export const paletteName = (b: MasterBrand, hex: string | null | undefined) =>
  hex ? b.onboarding.palette.find((p) => p.value.toLowerCase() === hex.toLowerCase())?.name ?? null : null;

// ---------- labels

export const ROLES: [ColorRole, string][] = [
  ["primary", "Primary"],
  ["secondary", "Secondary"],
  ["accent", "Accent"],
  ["background", "Background"],
  ["surface", "Surface"],
  ["text_primary", "Text"],
  ["text_secondary", "Text muted"],
];

export const LABEL: Record<string, string> = {
  "identity.tagline": "Tagline",
  "identity.mission": "Mission",
  "onboarding.vision": "Vision",
  "identity.target_audience": "Target audience",
  "identity.tone_of_voice": "Tone of voice",
  "identity.keywords": "Keywords",
  "visuals.typography.heading_font": "Heading font",
  "visuals.typography.body_font": "Body font",
  "visuals.typography.editorial_font": "Editorial font",
  "visuals.typography.mono_font": "Mono font",
  "visuals.assets.logo_light": "Logo",
  "visuals.assets.logo_dark": "Logo (dark)",
  "visuals.assets.logo_stacked_light": "Logo (stacked)",
  "visuals.assets.logo_mark": "Logo mark",
  "visuals.assets.logo_mono_black": "Logo (monochrome)",
  "visuals.assets.favicon": "Favicon",
  "visuals.assets.hero_images": "Hero images",
  "visuals.assets.generated_assets": "Generated assets",
  "visuals.layout_preferences.border_radius": "Corner radius",
  "visuals.layout_preferences.style_archetype": "Style archetype",
  "visuals.layout_preferences.density": "Layout density",
  ...Object.fromEntries(ROLES.map(([k, l]) => [`visuals.colors.${k}`, l])),
};

export function labelFor(path: string): string {
  if (LABEL[path]) return LABEL[path];
  const last = path.split(".").pop() ?? path;
  const spaced = last.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** field_status keys that cover a whole group, and the field the editor opens for them. */
export const MISSING_TARGET: Record<string, string> = {
  "visuals.assets": "visuals.assets.logo_light",
  "visuals.layout_preferences": "visuals.layout_preferences.border_radius",
};

export const STATUS_TAG: Record<DisplayStatus, [string, string]> = {
  confirmed: ["tag tag-accent-2", "Confirmed"],
  curated_verified: ["tag tag-accent-2", "Verified"],
  declared: ["tag tag-neutral", "Declared"],
  measured: ["tag tag-neutral", "Measured"],
  derived: ["tag tag-neutral", "Derived"],
  ai_synthesized: ["tag tag-neutral", "AI synthesized"],
  picked_by_model: ["tag tag-neutral", "Model picked"],
  guide_text: ["tag tag-neutral", "From guide"],
  brand_scan: ["tag tag-neutral", "Brand scan"],
  css_variable: ["tag tag-neutral", "CSS token"],
  social_profile: ["tag tag-neutral", "Social profile"],
  palette_order: ["tag tag-neutral", "Inferred"],
  flexible: ["tag tag-neutral", "Flexible"],
  website_headline: ["tag tag-neutral", "From headline"],
  open_question: ["tag tag-accent", "Open question"],
  not_found: ["tag tag-accent", "Missing"],
  edited: ["tag tag-outline", "Draft"],
};

// ---------- status

function statusKey(b: MasterBrand, p: string) {
  if (b.onboarding.field_status[p]) return p;
  return Object.keys(MISSING_TARGET).find((k) => MISSING_TARGET[k] === p) ?? p;
}

export function statusOf(b: MasterBrand, pending: Pending, p: string): DisplayStatus {
  if (pending[p]) return "edited";
  const m = p.match(/^onboarding\.palette\.(\d+)/);
  if (m) return b.onboarding.palette[Number(m[1])]?.status ?? "declared";
  return b.onboarding.field_status[statusKey(b, p)] ?? "declared";
}

export const tagFor = (b: MasterBrand, pending: Pending, p: string) =>
  STATUS_TAG[statusOf(b, pending, p)] ?? STATUS_TAG.declared;

/** Marks published fields as confirmed and bumps the rule set version. */
export function publishPending(b: MasterBrand, pending: Pending): MasterBrand {
  const out = applyPending(b, pending);
  for (const p of Object.keys(pending)) {
    const m = p.match(/^onboarding\.palette\.(\d+)/);
    if (m) out.onboarding.palette[Number(m[1])].status = "confirmed";
    else if (!p.startsWith("learned")) out.onboarding.field_status[statusKey(b, p)] = "confirmed";
  }
  out.learned_preferences.presentation_rules = out.learned_preferences.presentation_rules.filter((r) => r && r.trim());
  if (out.learned_preferences.document_rules) {
    out.learned_preferences.document_rules = out.learned_preferences.document_rules.filter((r) => r && r.trim());
  }
  if (out.learned_preferences.copywriting_rules) {
    out.learned_preferences.copywriting_rules = out.learned_preferences.copywriting_rules.filter((r) => r && r.trim());
  }
  out.updated_at = new Date().toISOString();
  out.onboarding.rule_set_version += 1;
  return out;
}

/** Which source backs a field, by the kind of source onboarding labelled it as. */
export function evidence(b: MasterBrand, p: string) {
  const src = b.onboarding.sources;
  const find = (re: RegExp) => src.find((s) => re.test(s.name));
  const hit = /colors|palette/.test(p)
    ? find(/colou?r/i)
    : /typography/.test(p)
      ? find(/typo|font/i)
      : /tagline/.test(p)
        ? src.find((s) => s.labelled_as === "website")
        : /mission|vision/.test(p)
          ? find(/story|about|mission/i)
          : undefined;
  return hit ? `Source · ${hit.name}` : "No source evidence";
}

// ---------- file health

export interface Health {
  pct: number;
  found: number;
  total: number;
  segs: { label: string; n: number; color: string }[];
  missing: { key: string; target: string; label: string }[];
}

export function fileHealth(b: MasterBrand, pending: Pending): Health {
  const fs = b.onboarding.field_status;
  const keys = Object.keys(fs);
  const st = (k: string) => (pending[MISSING_TARGET[k] ?? k] ? "edited" : fs[k]);
  const n = { c: 0, d: 0, i: 0, m: 0 };
  for (const k of keys) {
    const s = st(k);
    if (s === "confirmed" || s === "curated_verified" || s === "edited") n.c++;
    else if (s === "declared" || s === "measured" || s === "guide_text") n.d++;
    else if (s === "not_found") n.m++;
    else n.i++;
  }
  const found = keys.length - n.m;
  return {
    pct: keys.length ? Math.round((found / keys.length) * 100) : 0,
    found,
    total: keys.length,
    segs: [
      { label: "Confirmed", n: n.c, color: "var(--color-accent-2-600)" },
      { label: "Declared", n: n.d, color: "var(--color-neutral-800)" },
      { label: "Inferred", n: n.i, color: "var(--color-neutral-500)" },
      { label: "Missing", n: n.m, color: "var(--color-accent)" },
    ],
    missing: keys
      .filter((k) => st(k) === "not_found")
      .map((k) => {
        const target = MISSING_TARGET[k] ?? k;
        return { key: k, target, label: labelFor(target) };
      }),
  };
}

// ---------- 6-pillar readiness scorecard (client-safe pure helper)

function pillarStatus(score: number): CompletenessPillar["status"] {
  if (score >= 80) return "strong";
  if (score >= 50) return "needs_refinement";
  return "critical_gap";
}

function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function hasText(v: string | null | undefined): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

/**
 * Returns `brand.onboarding.completeness` when already populated with all 6 pillars,
 * or deterministically computes a live 6-pillar readiness scorecard directly from `brand`.
 */
export function computeSixPillarReadiness(brand: MasterBrand): BrandCompleteness {
  const existing = brand.onboarding?.completeness;
  if (
    existing &&
    typeof existing.overall_score === "number" &&
    Array.isArray(existing.pillars) &&
    existing.pillars.length >= 6
  ) {
    return existing;
  }

  const id = brand.identity;
  const vis = brand.visuals;
  const ob = brand.onboarding;
  const lp = brand.learned_preferences;

  // 1. Core Identity, Mission & Legal Imprint (weight 0.20)
  const coreMissing: string[] = [];
  const coreQuestions: string[] = [];
  let corePts = 0;
  if (hasText(id.name)) corePts += 20;
  else coreMissing.push("Brand name is missing");
  if (hasText(id.tagline)) corePts += 18;
  else {
    coreMissing.push("Brand tagline not defined");
    coreQuestions.push("What one-line tagline summarizes your core promise?");
  }
  if (hasText(id.mission)) corePts += 18;
  else {
    coreMissing.push("Mission statement not defined");
    coreQuestions.push("What mission drives the company and its products?");
  }
  if (hasText(ob.vision) || hasText(ob.summary)) corePts += 10;
  else coreMissing.push("Brand vision or executive summary is missing");
  if (ob.sector?.sector) corePts += 10;
  else coreMissing.push("Industry sector classification missing");
  if (hasText(id.company_profile?.legal_name) || (id.company_profile?.flagship_offerings?.length ?? 0) > 0) {
    corePts += 12;
  } else {
    coreMissing.push("Structured company profile / flagship offerings not defined");
    coreQuestions.push("What are your flagship products or service offerings?");
  }
  if (hasText(id.legal?.commercial_register) || hasText(id.legal?.vat_id) || hasText(id.legal?.street_address)) {
    corePts += 12;
  } else {
    coreMissing.push("Legal imprint (address, register, or VAT ID) missing for formal documents");
  }
  const coreScore = clampScore(corePts);

  // 2. Target Market, Personas & Competitive Whitespace (weight 0.15)
  const icpMissing: string[] = [];
  const icpQuestions: string[] = [];
  let icpPts = 0;
  if (hasText(id.target_audience)) icpPts += 28;
  else {
    icpMissing.push("Primary target audience (ICP) is missing");
    icpQuestions.push("Who is your primary buyer or ideal customer profile?");
  }
  const personaCount = id.personas?.length ?? 0;
  if (personaCount >= 2) icpPts += 32;
  else if (personaCount === 1) {
    icpPts += 20;
    icpMissing.push("Only 1 buyer persona defined (recommend 2–3 key roles)");
  } else {
    icpMissing.push("No structured buyer personas defined");
    icpQuestions.push("Which buyer roles evaluate your offering and what objections do they raise?");
  }
  const compCount = id.competitor_positioning?.length ?? 0;
  if (compCount >= 2) icpPts += 24;
  else if (compCount === 1) {
    icpPts += 14;
    icpMissing.push("Only 1 competitive positioning comparison defined");
  } else {
    icpMissing.push("Competitive positioning and status-quo differentiators not documented");
    icpQuestions.push("What status quo or competitors do customers compare you against?");
  }
  if (hasText(id.locale_profile?.locale_code)) icpPts += 16;
  else icpMissing.push("Regional locale & formatting profile not set");
  const icpScore = clampScore(icpPts);

  // 3. Color System, Assets & WCAG 2.2 Accessibility (weight 0.20)
  const visMissing: string[] = [];
  const visQuestions: string[] = [];
  let visPts = 0;
  const c = vis.colors;
  if (isHex(c.primary) && isHex(c.background) && isHex(c.text_primary)) visPts += 26;
  else {
    visMissing.push("Core semantic colors (primary, background, or text_primary) incomplete");
    visQuestions.push("Which exact hex values define your primary, background, and body text colors?");
  }
  const secondaryCount = [c.secondary, c.accent, c.surface, c.text_secondary].filter(isHex).length;
  visPts += Math.round((secondaryCount / 4) * 18);
  if (secondaryCount < 4) {
    visMissing.push(`Missing ${4 - secondaryCount} supporting color role(s) (secondary, accent, surface, or text_secondary)`);
  }
  if (isHex(c.text_primary) && isHex(c.background)) {
    const ratio = contrast(c.text_primary, c.background);
    if (ratio >= 4.5) visPts += 18;
    else {
      visPts += 4;
      visMissing.push(`Primary text on background contrast is ${ratio.toFixed(2)}:1 (below WCAG AA 4.5:1)`);
    }
  }
  if (hasText(vis.assets.logo_light) || hasText(vis.assets.logo_dark)) visPts += 16;
  else {
    visMissing.push("Brand logo asset URL not configured");
    visQuestions.push("Do you have light and dark SVG/PNG logo lockups to attach?");
  }
  const swatchCount = vis.color_system?.swatches?.length ?? ob.palette.length;
  if (swatchCount >= 4) visPts += 12;
  else if (swatchCount > 0) visPts += 6;
  else visMissing.push("Extended color palette / print swatch metadata missing");
  if ((vis.assets.hero_images?.length ?? 0) > 0 || (vis.assets.background_images?.length ?? 0) > 0 || vis.grammar?.photography) {
    visPts += 10;
  } else {
    visMissing.push("Hero/background imagery or photography direction not defined");
  }
  const visScore = clampScore(visPts);

  // 4. Typography, Scale & Layout Grid (weight 0.15)
  const typoMissing: string[] = [];
  const typoQuestions: string[] = [];
  let typoPts = 0;
  const t = vis.typography;
  if (hasText(t.heading_font) && hasText(t.body_font)) typoPts += 30;
  else {
    if (hasText(t.heading_font) || hasText(t.body_font)) typoPts += 15;
    typoMissing.push("Heading or body font family missing");
    typoQuestions.push("Which font families should be used for headings and body copy?");
  }
  if (hasText(t.mono_font)) typoPts += 12;
  else typoMissing.push("Monospace font for tabular numbers/specs not configured");
  const hasScale = hasText(t.scale?.h1) && hasText(t.scale?.h2) && hasText(t.scale?.body);
  if (hasScale) typoPts += 20;
  else typoMissing.push("Core typographic scale (h1, h2, body) is incomplete");
  const typeRoleCount = Math.max(ob.type_scale.length, Object.keys(t.type_styles ?? {}).length);
  if (typeRoleCount >= 3) typoPts += 14;
  else typoMissing.push("Detailed type styles / role scale not defined");
  if (hasText(vis.layout_preferences.border_radius)) typoPts += 12;
  else typoMissing.push("Corner radius / surface geometry preference missing");
  if (hasText(vis.layout_preferences.style_archetype) || vis.spatial_and_surface) typoPts += 12;
  else typoMissing.push("Layout archetype and spatial grid tokens missing");
  const typoScore = clampScore(typoPts);

  // 5. Voice Profile, Tone & Proof Pillars (weight 0.15)
  const voiceMissing: string[] = [];
  const voiceQuestions: string[] = [];
  let voicePts = 0;
  if (id.tone_of_voice.length >= 2) voicePts += 24;
  else if (id.tone_of_voice.length === 1) {
    voicePts += 12;
    voiceMissing.push("Add 2–4 tone-of-voice descriptors for stronger copy consistency");
  } else {
    voiceMissing.push("Tone of voice descriptors missing");
    voiceQuestions.push("Which 3–5 adjectives describe how your brand sounds?");
  }
  if (id.keywords.length >= 3) voicePts += 16;
  else if (id.keywords.length > 0) voicePts += 8;
  else voiceMissing.push("Domain keywords and signature terminology missing");
  const pillarCount = id.messaging_pillars?.length ?? 0;
  if (pillarCount >= 2) voicePts += 26;
  else if (pillarCount === 1) {
    voicePts += 14;
    voiceMissing.push("Only 1 messaging proof pillar defined (recommend 3)");
  } else {
    voiceMissing.push("Messaging pillars with verifiable proof points missing");
    voiceQuestions.push("What are your top 3 value claims and the concrete metrics backing them?");
  }
  if (id.voice_profile && (id.voice_profile.preferred_vocabulary.length > 0 || id.voice_profile.banned_phrases.length > 0)) {
    voicePts += 18;
  } else {
    voiceMissing.push("Voice calibration sliders & preferred/banned vocabulary not configured");
  }
  if ((id.voice_profile?.sample_rewrites?.length ?? 0) > 0) voicePts += 16;
  else voiceMissing.push("On-brand vs. off-brand copy rewrite examples missing");
  const voiceScore = clampScore(voicePts);

  // 6. Negative Constraints, Guardrails & Governance (weight 0.15)
  const guardMissing: string[] = [];
  const guardQuestions: string[] = [];
  let guardPts = 0;
  if (ob.avoid.colors.length > 0 || ob.avoid.fonts.length > 0) guardPts += 24;
  else {
    guardMissing.push("No rejected colors or fonts listed in avoid guardrails");
    guardQuestions.push("Are there off-brand colors or fonts that should be strictly forbidden?");
  }
  if (lp.presentation_rules.length > 0) guardPts += 22;
  else guardMissing.push("No presentation governance rules captured yet");
  const extraRuleCount =
    lp.visual_edit_rules.length + (lp.document_rules?.length ?? 0) + (lp.copywriting_rules?.length ?? 0);
  if (extraRuleCount > 0) guardPts += 18;
  else guardMissing.push("Visual, document, or copywriting learned rules not configured");
  if (ob.sources.length > 0) guardPts += 14;
  else guardMissing.push("No source evidence files linked");
  if (ob.document_plan.length > 0) guardPts += 10;
  else guardMissing.push("Document plan templates not specified");
  if ((vis.spatial_and_surface?.omitted_styles?.length ?? 0) > 0 || Object.keys(vis.channel_guidelines ?? {}).length > 0) {
    guardPts += 12;
  } else {
    guardMissing.push("Omitted styles and channel-specific guidelines not documented");
  }
  const guardScore = clampScore(guardPts);

  const pillars: CompletenessPillar[] = [
    {
      pillar_id: "core_identity",
      label: "Core Identity, Heritage & Legal Imprint",
      score: coreScore,
      weight: 0.2,
      status: pillarStatus(coreScore),
      missing_signals: coreMissing,
      recommended_questions: coreQuestions,
    },
    {
      pillar_id: "target_market_icp",
      label: "Target Market, Personas & Competitive Whitespace",
      score: icpScore,
      weight: 0.15,
      status: pillarStatus(icpScore),
      missing_signals: icpMissing,
      recommended_questions: icpQuestions,
    },
    {
      pillar_id: "visual_accessibility",
      label: "Color System, Assets & WCAG 2.2 Accessibility",
      score: visScore,
      weight: 0.2,
      status: pillarStatus(visScore),
      missing_signals: visMissing,
      recommended_questions: visQuestions,
    },
    {
      pillar_id: "typography_hierarchy",
      label: "Typography, Type Scale & Layout Grid",
      score: typoScore,
      weight: 0.15,
      status: pillarStatus(typoScore),
      missing_signals: typoMissing,
      recommended_questions: typoQuestions,
    },
    {
      pillar_id: "voice_messaging_proofs",
      label: "Voice Profile, Rewrite Exemplars & Proof Pillars",
      score: voiceScore,
      weight: 0.15,
      status: pillarStatus(voiceScore),
      missing_signals: voiceMissing,
      recommended_questions: voiceQuestions,
    },
    {
      pillar_id: "guardrails_constraints",
      label: "Negative Constraints, Avoid Rules & Governance",
      score: guardScore,
      weight: 0.15,
      status: pillarStatus(guardScore),
      missing_signals: guardMissing,
      recommended_questions: guardQuestions,
    },
  ];

  const overall_score = clampScore(pillars.reduce((acc, p) => acc + p.score * p.weight, 0));
  const market_ready = overall_score >= 80 && pillars.every((p) => p.score >= 60);
  const arrival_scenario: BrandCompleteness["arrival_scenario"] = market_ready
    ? "D_complete_brand"
    : ob.sources.length === 0
      ? "C_zero_assets"
      : ob.sources.some((s) => s.kind === "pdf")
        ? "B_unstructured_pdfs"
        : "A_ugly_or_thin_web";

  const blocking_gaps = pillars
    .filter((p) => p.score < 60 && p.missing_signals.length > 0)
    .map((p) => `${p.label}: ${p.missing_signals[0]}`);

  const auto_enriched_fields = Object.entries(ob.field_status)
    .filter(([, status]) => status === "derived" || status === "ai_synthesized" || status === "picked_by_model")
    .map(([key]) => key);

  return {
    overall_score,
    market_ready,
    arrival_scenario,
    pillars,
    blocking_gaps,
    auto_enriched_fields,
  };
}

// ---------- dates (UTC, so server and client render the same text)

const UTC = { timeZone: "UTC" } as const;
export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { ...UTC, hour: "2-digit", minute: "2-digit" });
export const fmtDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { ...UTC, day: "numeric", month: "short" });

export const syncedLabel = (b: MasterBrand) =>
  `${b.onboarding.sources.length} sources · updated ${fmtDay(b.updated_at)}, ${fmtTime(b.updated_at)} UTC · v${b.onboarding.rule_set_version}`;
