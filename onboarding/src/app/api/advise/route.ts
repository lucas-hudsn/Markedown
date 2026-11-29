import { chSyncBrandOutputs } from "@/lib/clickhouse";
import { contrast, deltaE00, hexToOklch, hexToRgb, rgbToHex, type RGB } from "@/lib/color";
import { config } from "@/lib/config";
import { assignArchetypes, buildDesignSystems } from "@/lib/design-system";
import { bad, json, sessionFrom } from "@/lib/http";
import { buildMasterBrand, notifyAgentEngine } from "@/lib/master-brand";
import { buildProfile } from "@/lib/profile";
import { geminiApiKey, geminiModels, sparkChat } from "@/lib/spark";
import { saveSession } from "@/lib/store";
import type {
  BrandCompanyProfile,
  BrandCompetitorPositioning,
  BrandDensity,
  BrandEnrichment,
  BrandEnrichmentProvenance,
  BrandLegalMetadata,
  BrandLocaleProfile,
  BrandMessagingPillar,
  BrandPersona,
  BrandStyleArchetype,
  BrandVoiceProfile,
  Rule,
  Session,
  Token,
} from "@/lib/types";

export const dynamic = "force-dynamic";

type AdvisorLens =
  | "audience_fit"
  | "color_consistency"
  | "typography_hierarchy"
  | "voice_differentiation"
  | "cross_source_drift"
  | "strategic_completeness";

type ContextStage = "onboarding" | "platform" | "pre_generation";
type RuleScope = "presentation_rules" | "visual_edit_rules" | "document_rules" | "copywriting_rules";
type Severity = "critical" | "opportunity" | "strength";

type ProposedBrandPatch = {
  field_patches: Record<string, unknown>;
  rule_to_add?: string | null;
  rule_scope?: RuleScope;
  preview_summary: string;
};

type BrandAdviceRecommendation = {
  id: string;
  severity: Severity;
  lens: AdvisorLens;
  title: string;
  diagnosis: string;
  audience_impact: string;
  proposed_patch: ProposedBrandPatch | null;
  source: "deterministic" | "gemini_strategic" | "hybrid";
};

type LensScore = {
  lens: AdvisorLens;
  label: string;
  score: number;
  status: "strong" | "needs_attention" | "critical";
  summary: string;
};

type BrandAdviceReport = {
  brand_id: string;
  brand_name: string;
  context_stage: ContextStage;
  overall_alignment_score: number;
  executive_summary: string;
  lens_scores: LensScore[];
  recommendations: BrandAdviceRecommendation[];
  design_md_score: number;
  model_used: string;
  generated_at: string;
};

const ALL_ADVISOR_LENSES: readonly AdvisorLens[] = [
  "audience_fit",
  "color_consistency",
  "typography_hierarchy",
  "voice_differentiation",
  "cross_source_drift",
  "strategic_completeness",
];

const LENS_LABELS: Record<AdvisorLens, string> = {
  audience_fit: "Target Audience & Persona Alignment",
  color_consistency: "Color Harmony, Drift & WCAG 2.2 Accessibility",
  typography_hierarchy: "Typography & Scale Coherence",
  voice_differentiation: "Voice, Messaging & Cliché Detection",
  cross_source_drift: "Cross-Source & Cross-Artifact Drift",
  strategic_completeness: "Strategic v2 Signal Completeness",
};

const LENS_WEIGHTS: Record<AdvisorLens, number> = {
  audience_fit: 0.2,
  color_consistency: 0.22,
  typography_hierarchy: 0.16,
  voice_differentiation: 0.16,
  cross_source_drift: 0.14,
  strategic_completeness: 0.12,
};

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  opportunity: 1,
  strength: 2,
};

const HYPE_CLICHES = [
  "world-class",
  "cutting-edge",
  "synergy",
  "game-changer",
  "revolutionary",
  "disruptive",
  "best-in-class",
  "seamless",
  "10x",
  "supercharge",
] as const;

const INDUSTRIAL_DACH_KEYWORDS = [
  "maschinenbau",
  "industrial",
  "manufacturing",
  "machine shop",
  "machine builders",
  "cnc",
  "precision",
  "metrology",
  "aerospace",
  "automotive",
  "machinery",
  "engineering",
  "pharma",
  "medical device",
  "defense",
];

const PLAYFUL_ARCHETYPES = new Set([
  "bold-modern",
  "bold-playful",
  "playful",
  "playful-consumer",
  "consumer-pop",
  "vibrant-startup",
  "brutalist-neon",
]);

const FORMAL_TONE_TAGS = new Set([
  "authoritative",
  "formal",
  "institutional",
  "executive",
  "engineering-led",
  "serious",
  "clinical",
  "understated",
]);

const WARM_TONE_TAGS = new Set(["warm", "empathetic", "human-first", "friendly", "welcoming", "approachable"]);
const TECHNICAL_TONE_TAGS = new Set(["technical", "engineering-led", "scientific", "spec-driven", "metrology-led"]);

const VALID_ARCHETYPES = new Set<BrandStyleArchetype>([
  "swiss-editorial-specimen",
  "editorial-warm",
  "minimal-technical",
  "bold-modern",
]);

const VALID_DENSITIES = new Set<BrandDensity>(["airy", "balanced", "compact"]);

const DEFAULT_VOICE_PROFILE: BrandVoiceProfile = {
  formality: 4,
  technicality: 3,
  boldness: 3,
  warmth: 3,
  preferred_vocabulary: [],
  banned_phrases: [],
  grammar_and_mechanics: [],
  sample_rewrites: [],
};

// ---------------------------------------------------------------------------
// Deterministic color & measurement helpers
// ---------------------------------------------------------------------------

function normalizeHex(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(cleaned);
  if (!m) return null;
  let body = m[1];
  if (body.length === 3) {
    body = body
      .split("")
      .map((ch) => ch + ch)
      .join("");
  }
  return `#${body.toUpperCase()}`;
}

function scoreStatus(score: number): "strong" | "needs_attention" | "critical" {
  if (score >= 80) return "strong";
  if (score >= 55) return "needs_attention";
  return "critical";
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function parseLengthToPx(raw: unknown): { px: number | null; unit: string } {
  if (typeof raw !== "string") return { px: null, unit: "px" };
  const m = /^\s*([0-9]+(?:\.[0-9]+)?)\s*(px|pt|rem|em)?\s*$/i.exec(raw);
  if (!m) return { px: null, unit: "px" };
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return { px: null, unit: "px" };
  const unit = (m[2] ?? "px").toLowerCase();
  if (unit === "pt") return { px: val * (96 / 72), unit: "pt" };
  if (unit === "rem" || unit === "em") return { px: val * 16, unit };
  return { px: val, unit: "px" };
}

function formatLengthFromPx(pxVal: number, unit: string): string {
  if (unit === "pt") {
    const pt = Math.round(pxVal * (72 / 96) * 10) / 10;
    return `${Number.isInteger(pt) ? pt : pt.toFixed(1)}pt`;
  }
  if (unit === "rem" || unit === "em") {
    const rem = Math.round((pxVal / 16) * 100) / 100;
    return `${rem}${unit}`;
  }
  return `${Math.round(pxVal)}px`;
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t];
}

function suggestAccessibleHex(fgHex: string, bgHex: string, targetRatio = 4.5): string {
  const fg = normalizeHex(fgHex) ?? "#1F2933";
  const bg = normalizeHex(bgHex) ?? "#FFFFFF";
  if (contrast(fg, bg) >= targetRatio) return fg;
  const fgRgb = hexToRgb(fg);
  const bgLight = hexToOklch(bg).L >= 0.5;
  const darkTarget: RGB = [0.06, 0.08, 0.1];
  const lightTarget: RGB = [0.98, 0.99, 1];
  const primaryGoal = bgLight ? darkTarget : lightTarget;
  const secondaryGoal = bgLight ? lightTarget : darkTarget;

  for (const goal of [primaryGoal, secondaryGoal]) {
    for (let step = 1; step <= 20; step++) {
      const cand = rgbToHex(mixRgb(fgRgb, goal, step / 20));
      if (contrast(cand, bg) >= targetRatio) return cand;
    }
  }
  return contrast("#111827", bg) >= contrast("#FFFFFF", bg) ? "#111827" : "#FFFFFF";
}

function deriveSafeNonAvoidHex(currentHex: string, avoidColors: string[], bgHex: string, minContrast = 3.0): string {
  const base = normalizeHex(currentHex) ?? "#0050D8";
  const bg = normalizeHex(bgHex) ?? "#FFFFFF";
  const baseRgb = hexToRgb(base);
  const candidates: string[] = [];

  // Darken/lighten shifts + channel rotations to stay clearly separated from rejected swatches
  const targets: RGB[] = [
    [0.05, 0.12, 0.28],
    [0.08, 0.22, 0.45],
    [0.12, 0.16, 0.22],
    [0.05, 0.32, 0.28],
    [0.42, 0.14, 0.12],
    [0.92, 0.94, 0.97],
  ];
  for (const target of targets) {
    for (const t of [0.25, 0.45, 0.65, 0.85]) {
      candidates.push(rgbToHex(mixRgb(baseRgb, target, t)));
    }
  }

  let best = suggestAccessibleHex(base, bg, minContrast);
  let bestMinDe = -1;
  for (const cand of candidates) {
    const ratio = contrast(cand, bg);
    if (ratio < minContrast) continue;
    const minDe = avoidColors.length ? Math.min(...avoidColors.map((ac) => deltaE00(cand, ac))) : 99;
    if (minDe >= 12) return cand;
    if (minDe > bestMinDe) {
      bestMinDe = minDe;
      best = cand;
    }
  }
  return best;
}

function deriveSubtleSurface(bgHex: string): string {
  const bg = normalizeHex(bgHex) ?? "#FFFFFF";
  const bgRgb = hexToRgb(bg);
  const isLight = hexToOklch(bg).L >= 0.5;
  const target: RGB = isLight ? [0.94, 0.95, 0.97] : [0.16, 0.18, 0.22];
  return rgbToHex(mixRgb(bgRgb, target, 0.85));
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
}

function asStringArray(val: unknown): string[] {
  return Array.isArray(val) ? val.map((x) => String(x).trim()).filter(Boolean) : [];
}

function isRuleScope(val: unknown): val is RuleScope {
  return val === "presentation_rules" || val === "visual_edit_rules" || val === "document_rules" || val === "copywriting_rules";
}

function isValidReportShape(val: unknown): val is BrandAdviceReport {
  if (!val || typeof val !== "object") return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj.brand_id === "string" &&
    typeof obj.overall_alignment_score === "number" &&
    Array.isArray(obj.lens_scores) &&
    Array.isArray(obj.recommendations)
  );
}

// ---------------------------------------------------------------------------
// Local deterministic 6-lens Brand Advisor fallback
// ---------------------------------------------------------------------------

type MasterBrandShape = Record<string, unknown>;

function buildDeterministicBrandAdvice(
  masterBrand: MasterBrandShape,
  focusLenses?: AdvisorLens[],
): BrandAdviceReport {
  const selected: AdvisorLens[] =
    focusLenses && focusLenses.length > 0
      ? ALL_ADVISOR_LENSES.filter((l) => focusLenses.includes(l))
      : [...ALL_ADVISOR_LENSES];
  const activeLenses = selected.length > 0 ? selected : [...ALL_ADVISOR_LENSES];

  const brandId = String(masterBrand.brand_id ?? "unnamed");
  const identity = asRecord(masterBrand.identity);
  const visuals = asRecord(masterBrand.visuals);
  const colors = asRecord(visuals.colors);
  const typography = asRecord(visuals.typography);
  const scale = asRecord(typography.scale);
  const layoutPrefs = asRecord(visuals.layout_preferences);
  const assets = asRecord(visuals.assets);
  const learned = asRecord(masterBrand.learned_preferences);
  const onboarding = asRecord(masterBrand.onboarding);
  const fieldStatus = asRecord(onboarding.field_status);
  const avoid = asRecord(onboarding.avoid);
  const sector = asRecord(onboarding.sector);

  const brandName = String(identity.name ?? brandId);
  const tagline = typeof identity.tagline === "string" ? identity.tagline.trim() : "";
  const mission = typeof identity.mission === "string" ? identity.mission.trim() : "";
  const targetAudience = typeof identity.target_audience === "string" ? identity.target_audience.trim() : "";
  const toneOfVoice = asStringArray(identity.tone_of_voice);
  const keywords = asStringArray(identity.keywords);
  const personas = Array.isArray(identity.personas) ? (identity.personas as Record<string, unknown>[]) : [];
  const pillars = Array.isArray(identity.messaging_pillars) ? (identity.messaging_pillars as Record<string, unknown>[]) : [];
  const voiceProfile = asRecord(identity.voice_profile);
  const localeProfile = asRecord(identity.locale_profile);
  const companyProfile = identity.company_profile ? asRecord(identity.company_profile) : null;
  const legal = identity.legal ? asRecord(identity.legal) : null;

  const primaryHex = normalizeHex(colors.primary);
  const secondaryHex = normalizeHex(colors.secondary);
  const accentHex = normalizeHex(colors.accent);
  const bgHex = normalizeHex(colors.background) ?? "#FFFFFF";
  const surfaceHex = normalizeHex(colors.surface) ?? bgHex;
  const textPrimaryHex = normalizeHex(colors.text_primary);
  const textSecondaryHex = normalizeHex(colors.text_secondary);

  const avoidColors = asStringArray(avoid.colors)
    .map((x) => normalizeHex(x))
    .filter((x): x is string => Boolean(x));
  const avoidFonts = asStringArray(avoid.fonts);
  const avoidFontsLower = new Set(avoidFonts.map((f) => f.toLowerCase()));

  const headingFont = typeof typography.heading_font === "string" ? typography.heading_font.trim() : "";
  const bodyFont = typeof typography.body_font === "string" ? typography.body_font.trim() : "";
  const monoFont = typeof typography.mono_font === "string" ? typography.mono_font.trim() : "";

  const presentationRules = asStringArray(learned.presentation_rules);
  const documentRules = asStringArray(learned.document_rules);
  const copywritingRules = asStringArray(learned.copywriting_rules);

  const sectorText = `${String(sector.sector ?? "")} ${String(sector.family ?? "")} ${String(sector.category ?? "")}`.toLowerCase();
  const isIndustrialDach =
    localeProfile.region_archetype === "dach_industrial_b2b" ||
    (!/(software|saas|ai company|consumer|media|retail|hospitality)/i.test(sectorText) &&
      INDUSTRIAL_DACH_KEYWORDS.some((kw) => `${targetAudience} ${sectorText}`.toLowerCase().includes(kw)));

  const lensScores: LensScore[] = [];
  const recommendations: BrandAdviceRecommendation[] = [];
  let designMdScore = 100;

  // ---- Lens 1: audience_fit
  if (activeLenses.includes("audience_fit")) {
    let score = 100;
    const recs: BrandAdviceRecommendation[] = [];
    const styleArch = typeof layoutPrefs.style_archetype === "string" ? layoutPrefs.style_archetype.trim().toLowerCase() : "";
    const { px: radiusPx } = parseLengthToPx(layoutPrefs.border_radius);
    const formality = typeof voiceProfile.formality === "number" ? voiceProfile.formality : 3;
    const warmth = typeof voiceProfile.warmth === "number" ? voiceProfile.warmth : 3;
    const technicality = typeof voiceProfile.technicality === "number" ? voiceProfile.technicality : 3;

    if (!targetAudience || fieldStatus["identity.target_audience"] === "not_found") {
      score -= 22;
      const cat = String(sector.category || sector.family || sector.sector || "").trim();
      const inferred = cat
        ? `${cat} buyers, operations leads, and technical evaluators`
        : "Decision-makers and technical buyers in the core target sector";
      recs.push({
        id: "audience-missing-icp",
        severity: "opportunity",
        lens: "audience_fit",
        title: "Define an explicit Target Audience (ICP)",
        diagnosis:
          "Target audience (`identity.target_audience`) is missing or unconfirmed, forcing downstream decks and documents to rely on generic assumptions.",
        audience_impact:
          "Without a named buyer group, slide headlines, proof points, and tone cannot calibrate to how real buyers evaluate risk and ROI.",
        proposed_patch: {
          field_patches: { identity: { target_audience: inferred } },
          preview_summary: `Set \`identity.target_audience\` to '${inferred}'.`,
        },
        source: "deterministic",
      });
    }

    if (personas.length === 0) {
      score -= 16;
      const starterRole = isIndustrialDach ? "Head of Strategic Procurement & Engineering" : "VP Operations / Primary Economic Buyer";
      recs.push({
        id: "audience-empty-personas",
        severity: "opportunity",
        lens: "audience_fit",
        title: "Add structured buyer personas (`identity.personas`)",
        diagnosis: `${brandName} currently defines 0 structured buyer personas in \`identity.personas[]\`, leaving pain points and buying objections unmapped.`,
        audience_impact:
          "Populating concrete buyer personas enables presentations, proposals, and sales docs to preempt real objections rather than reciting feature lists.",
        proposed_patch: {
          field_patches: {
            identity: {
              personas: [
                {
                  persona_id: "primary-buyer",
                  role_title: starterRole,
                  company_profile: targetAudience || "Core mid-market and enterprise accounts",
                  pain_points: ["High vendor switching risk and unverified delivery commitments"],
                  evaluation_metrics: ["Verifiable quality proof", "Predictable time-to-value"],
                  objections: ["Can this supplier prove repeatability and compliance before rollout?"],
                },
              ],
            },
          },
          preview_summary: `Seed starter buyer persona '${starterRole}' in \`identity.personas\`.`,
        },
        source: "deterministic",
      });
    }

    if (isIndustrialDach && styleArch && PLAYFUL_ARCHETYPES.has(styleArch)) {
      score -= 22;
      recs.push({
        id: "audience-industrial-archetype-mismatch",
        severity: "critical",
        lens: "audience_fit",
        title: "Visual archetype clashes with industrial/DACH buyer expectations",
        diagnosis: `${brandName} serves an industrial/technical audience, yet \`style_archetype\` is set to '${styleArch}'.`,
        audience_impact:
          "Engineering and procurement committees associate playful consumer templates with marketing fluff rather than operational reliability.",
        proposed_patch: {
          field_patches: { visuals: { layout_preferences: { style_archetype: "swiss-editorial-specimen" } } },
          rule_to_add: "Use Swiss editorial specimen grids and disciplined technical hierarchy instead of playful consumer layouts.",
          rule_scope: "presentation_rules",
          preview_summary: "Switch `style_archetype` to `'swiss-editorial-specimen'` and add layout rule.",
        },
        source: "deterministic",
      });
    }

    if (isIndustrialDach && radiusPx !== null && radiusPx >= 16) {
      score -= 18;
      recs.push({
        id: "audience-industrial-pill-radius",
        severity: "critical",
        lens: "audience_fit",
        title: `Rounded ${String(layoutPrefs.border_radius)} pill geometry undermines industrial credibility`,
        diagnosis: `\`visuals.layout_preferences.border_radius\` is \`${String(layoutPrefs.border_radius)}\` (>=16px) for an industrial engineering profile.`,
        audience_impact: "Oversized consumer pill corners soften perceived precision on technical datasheets and executive decks.",
        proposed_patch: {
          field_patches: { visuals: { layout_preferences: { style_archetype: "swiss-editorial-specimen", border_radius: "0px" } } },
          rule_to_add: "Enforce crisp 0px architectural corners across cards, tables, and technical callouts.",
          rule_scope: "presentation_rules",
          preview_summary: "Switch to sharp 0px architectural corners (`swiss-editorial-specimen`).",
        },
        source: "deterministic",
      });
    }

    const toneLower = new Set(toneOfVoice.map((t) => t.toLowerCase()));
    const formalHits = [...toneLower].filter((t) => FORMAL_TONE_TAGS.has(t));
    const warmHits = [...toneLower].filter((t) => WARM_TONE_TAGS.has(t));
    const techHits = [...toneLower].filter((t) => TECHNICAL_TONE_TAGS.has(t));

    if (formalHits.length > 0 && formality <= 2) {
      score -= 14;
      recs.push({
        id: "audience-slider-formality-contradiction",
        severity: "critical",
        lens: "audience_fit",
        title: "Voice formality slider contradicts declared tone tags",
        diagnosis: `\`tone_of_voice\` includes ${formalHits.join(", ")}, but \`voice_profile.formality\` is \`${formality}/5\`.`,
        audience_impact: "Generation agents receive conflicting register cues, producing uneven tone across slides and proposals.",
        proposed_patch: {
          field_patches: { identity: { voice_profile: { formality: 4 } } },
          preview_summary: `Raise \`voice_profile.formality\` from \`${formality}\` to \`4\`.`,
        },
        source: "deterministic",
      });
    }

    if (warmHits.length > 0 && warmth <= 2) {
      score -= 12;
      recs.push({
        id: "audience-slider-warmth-contradiction",
        severity: "opportunity",
        lens: "audience_fit",
        title: "Low warmth slider contradicts declared warm tone",
        diagnosis: `\`tone_of_voice\` declares ${warmHits.join(", ")}, but \`voice_profile.warmth\` is \`${warmth}/5\`.`,
        audience_impact: "Customer-facing copy reads colder than intended.",
        proposed_patch: {
          field_patches: { identity: { voice_profile: { warmth: 4 } } },
          preview_summary: `Raise \`voice_profile.warmth\` from \`${warmth}\` to \`4\`.`,
        },
        source: "deterministic",
      });
    }

    if (techHits.length > 0 && technicality <= 2) {
      score -= 10;
      recs.push({
        id: "audience-slider-technicality-contradiction",
        severity: "opportunity",
        lens: "audience_fit",
        title: "Low technicality slider contradicts technical/engineering tone",
        diagnosis: `\`tone_of_voice\` includes ${techHits.join(", ")} while \`voice_profile.technicality\` is \`${technicality}/5\`.`,
        audience_impact: "Technical evaluators see high-level fluff instead of concrete specifications.",
        proposed_patch: {
          field_patches: { identity: { voice_profile: { technicality: 4 } } },
          preview_summary: `Raise \`voice_profile.technicality\` from \`${technicality}\` to \`4\`.`,
        },
        source: "deterministic",
      });
    }

    score = clampScore(score);
    if (!recs.some((r) => r.severity === "critical") && score >= 80) {
      recs.push({
        id: "audience-fit-strength",
        severity: "strength",
        lens: "audience_fit",
        title: "Visual posture and voice profile align cleanly with target audience",
        diagnosis: `Target audience, style archetype (${styleArch || "measured"}), and voice sliders are cohesive for ${brandName}.`,
        audience_impact: "Buyers experience consistent visual authority and persuasive register across decks and documents.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    const critN = recs.filter((r) => r.severity === "critical").length;
    const oppN = recs.filter((r) => r.severity === "opportunity").length;
    lensScores.push({
      lens: "audience_fit",
      label: LENS_LABELS.audience_fit,
      score,
      status: scoreStatus(score),
      summary:
        critN === 0 && oppN === 0
          ? `Strong persona, archetype, and voice alignment (${score}/100).`
          : `${critN} critical misalignment(s) and ${oppN} opportunity item(s) across audience and voice.`,
    });
    recommendations.push(...recs);
  }

  // ---- Lens 2: color_consistency
  if (activeLenses.includes("color_consistency")) {
    let score = 100;
    const recs: BrandAdviceRecommendation[] = [];

    const colorSlots: Array<[string, string | null]> = [
      ["primary", primaryHex],
      ["secondary", secondaryHex],
      ["accent", accentHex],
      ["background", bgHex],
      ["surface", surfaceHex],
      ["text_primary", textPrimaryHex],
      ["text_secondary", textSecondaryHex],
    ];

    for (const [slotName, slotHex] of colorSlots) {
      if (!slotHex) continue;
      for (const badHex of avoidColors) {
        const de = Math.round(deltaE00(slotHex, badHex) * 100) / 100;
        if (slotHex === badHex || de < 8) {
          score -= 24;
          designMdScore -= 15;
          const minC = slotName === "text_primary" || slotName === "text_secondary" ? 4.5 : 3.0;
          const safeHex = deriveSafeNonAvoidHex(slotHex, avoidColors, bgHex, minC);
          const kindStr = de === 0 ? "exact collision" : `perceptual drift (ΔE00=${de} < 8.0)`;
          recs.push({
            id: `color-avoid-drift-${slotName}`,
            severity: "critical",
            lens: "color_consistency",
            title: `\`${slotName}\` (${slotHex}) violates rejected color \`${badHex}\``,
            diagnosis: `\`visuals.colors.${slotName}\` (\`${slotHex}\`) has an ${kindStr} with rejected token \`${badHex}\` in \`onboarding.avoid.colors\`.`,
            audience_impact: "Using a swatch visually indistinguishable from an explicitly rejected color breaks brand governance.",
            proposed_patch: {
              field_patches: { visuals: { colors: { [slotName]: safeHex } } },
              rule_to_add: `Use ${safeHex} for ${slotName} and maintain >=10.0 ΔE00 separation from rejected color ${badHex}.`,
              rule_scope: "presentation_rules",
              preview_summary: `Replace \`visuals.colors.${slotName}\` (\`${slotHex}\`) with safe non-avoid token \`${safeHex}\`.`,
            },
            source: "deterministic",
          });
          break;
        }
      }
    }

    let tpBg = 21;
    if (textPrimaryHex) {
      tpBg = Math.round(contrast(textPrimaryHex, bgHex) * 100) / 100;
      if (tpBg < 4.5) {
        score -= 28;
        designMdScore -= 18;
        const suggested = suggestAccessibleHex(textPrimaryHex, bgHex, 4.5);
        recs.push({
          id: "color-wcag-text-primary-bg",
          severity: "critical",
          lens: "color_consistency",
          title: `Primary text fails WCAG 2.2 AA on canvas (${tpBg}:1)`,
          diagnosis: `\`text_primary\` (\`${textPrimaryHex}\`) on \`background\` (\`${bgHex}\`) measures \`${tpBg}:1\` — below the WCAG 2.2 AA 4.5:1 requirement.`,
          audience_impact: "Body prose, specifications, and tables become unreadable on projectors, laptops, and printouts.",
          proposed_patch: {
            field_patches: { visuals: { colors: { text_primary: suggested } } },
            preview_summary: `Adjust \`visuals.colors.text_primary\` from \`${textPrimaryHex}\` to \`${suggested}\` (>=4.5:1 AA).`,
          },
          source: "deterministic",
        });
      }

      const tpSurf = Math.round(contrast(textPrimaryHex, surfaceHex) * 100) / 100;
      if (tpSurf < 4.5 && tpBg >= 4.5) {
        score -= 20;
        designMdScore -= 12;
        const suggested = suggestAccessibleHex(textPrimaryHex, surfaceHex, 4.5);
        recs.push({
          id: "color-wcag-text-primary-surface",
          severity: "critical",
          lens: "color_consistency",
          title: `Primary text fails WCAG 2.2 AA on surface (${tpSurf}:1)`,
          diagnosis: `\`text_primary\` (\`${textPrimaryHex}\`) on \`surface\` (\`${surfaceHex}\`) measures \`${tpSurf}:1\` (< 4.5:1 WCAG AA).`,
          audience_impact: "Card content and callout panels lose legibility compared to the main canvas.",
          proposed_patch: {
            field_patches: { visuals: { colors: { text_primary: suggested } } },
            preview_summary: `Adjust \`visuals.colors.text_primary\` to \`${suggested}\` for >=4.5:1 card legibility.`,
          },
          source: "deterministic",
        });
      }
    }

    if (textSecondaryHex) {
      const tsBg = Math.round(contrast(textSecondaryHex, bgHex) * 100) / 100;
      if (tsBg < 4.5) {
        const sev: Severity = tsBg < 3.0 ? "critical" : "opportunity";
        score -= sev === "critical" ? 18 : 10;
        if (sev === "critical") designMdScore -= 10;
        const suggested = suggestAccessibleHex(textSecondaryHex, bgHex, 4.5);
        recs.push({
          id: "color-wcag-text-secondary-bg",
          severity: sev,
          lens: "color_consistency",
          title: `Secondary text fails WCAG 2.2 AA on canvas (${tsBg}:1)`,
          diagnosis: `\`text_secondary\` (\`${textSecondaryHex}\`) on \`background\` (\`${bgHex}\`) achieves \`${tsBg}:1\` (target >=4.5:1 WCAG AA).`,
          audience_impact: "Captions, legal footers, and table metadata wash out on lower-contrast screens.",
          proposed_patch: {
            field_patches: { visuals: { colors: { text_secondary: suggested } } },
            preview_summary: `Adjust \`visuals.colors.text_secondary\` from \`${textSecondaryHex}\` to \`${suggested}\` (>=4.5:1 AA).`,
          },
          source: "deterministic",
        });
      }
    }

    if (primaryHex) {
      const primBg = Math.round(contrast(primaryHex, bgHex) * 100) / 100;
      if (primBg < 3.0) {
        const sev: Severity = primBg < 2.0 ? "critical" : "opportunity";
        score -= sev === "critical" ? 18 : 10;
        if (sev === "critical") designMdScore -= 12;
        const suggested = suggestAccessibleHex(primaryHex, bgHex, 4.5);
        recs.push({
          id: "color-wcag-primary-bg",
          severity: sev,
          lens: "color_consistency",
          title: `Primary brand color lacks UI/heading contrast on canvas (${primBg}:1)`,
          diagnosis: `\`primary\` (\`${primaryHex}\`) on \`background\` (\`${bgHex}\`) measures \`${primBg}:1\` (below WCAG 2.2 3.0:1 minimum for UI graphics and large display text).`,
          audience_impact: "Brand-colored headings, links, and chart highlights fail to stand out against the page canvas.",
          proposed_patch: {
            field_patches: { visuals: { colors: { primary: suggested } } },
            rule_to_add: `Pair primary ${primaryHex} with accessible companion ${suggested} on ${bgHex} surfaces.`,
            rule_scope: "presentation_rules",
            preview_summary: `Adjust \`visuals.colors.primary\` to \`${suggested}\` (>=4.5:1 on \`${bgHex}\`).`,
          },
          source: "deterministic",
        });
      }
    }

    if (accentHex) {
      const bgOk = hexToOklch(bgHex);
      const accOk = hexToOklch(accentHex);
      const accBg = Math.round(contrast(accentHex, bgHex) * 100) / 100;
      const isLightBg = bgOk.L >= 0.78;
      const isYellowAmber = accOk.L >= 0.68 && accOk.h >= 45 && accOk.h <= 115;
      const confirmedRulesJoined = [...presentationRules, ...documentRules]
        .join(" ")
        .toLowerCase();
      const hasRationRule =
        (confirmedRulesJoined.includes(accentHex.toLowerCase()) || confirmedRulesJoined.includes("accent") || confirmedRulesJoined.includes("amber")) &&
        /(ration|sparingly|never use|strictly one|at most one|text color|focal)/.test(confirmedRulesJoined);

      if (isLightBg && accBg < 3.0 && (isYellowAmber || accBg < 2.2) && !hasRationRule) {
        const sev: Severity = accBg < 2.0 ? "critical" : "opportunity";
        score -= sev === "critical" ? 16 : 9;
        const accSuggested = suggestAccessibleHex(accentHex, bgHex, 4.5);
        recs.push({
          id: "color-accent-yellow-trap",
          severity: sev,
          lens: "color_consistency",
          title: `Bright accent \`${accentHex}\` on light canvas lacks rationing guardrail (${accBg}:1)`,
          diagnosis: `Accent \`${accentHex}\` has only \`${accBg}:1\` contrast on \`${bgHex}\` and no documented rationing / never-text-on-light rule.`,
          audience_impact: "Slide generators often render bright accent colors as text on white, causing immediate WCAG legibility failure.",
          proposed_patch: {
            field_patches: {},
            rule_to_add: `Never use accent ${accentHex} as text on ${bgHex} (${accBg}:1); ration ${accentHex} to strictly 1 focal callout/fill per slide paired with ${textPrimaryHex ?? "#111827"} ink (or use ${accSuggested} for accent text).`,
            rule_scope: "presentation_rules",
            preview_summary: `Add explicit accent rationing & dark-ink-on-${accentHex} rule (accessible fallback: \`${accSuggested}\`).`,
          },
          source: "deterministic",
        });
      }
    }

    const deSurfBg = Math.round(deltaE00(surfaceHex, bgHex) * 100) / 100;
    if (surfaceHex === bgHex || deSurfBg < 0.8) {
      score -= 8;
      const liftedSurface = deriveSubtleSurface(bgHex);
      recs.push({
        id: "color-missing-surface-differentiation",
        severity: "opportunity",
        lens: "color_consistency",
        title: `\`surface\` (${surfaceHex}) has zero tonal lift from \`background\` (${bgHex})`,
        diagnosis: `\`visuals.colors.surface\` (\`${surfaceHex}\`) is indistinguishable from \`background\` (\`${bgHex}\`, ΔE00=${deSurfBg}).`,
        audience_impact: "Cards, comparison tables, and callout boxes flatten into the canvas without crisp separation.",
        proposed_patch: {
          field_patches: { visuals: { colors: { surface: liftedSurface } } },
          preview_summary: `Set \`visuals.colors.surface\` to \`${liftedSurface}\` for subtle card separation.`,
        },
        source: "deterministic",
      });
    }

    score = clampScore(score);
    if (!recs.some((r) => r.severity === "critical") && score >= 80) {
      recs.push({
        id: "color-consistency-strength",
        severity: "strength",
        lens: "color_consistency",
        title: "Accessible color palette with clean contrast & zero avoid collisions",
        diagnosis: `\`text_primary\` achieves ${tpBg}:1 contrast on \`${bgHex}\` with zero collisions against rejected colors.`,
        audience_impact: "Slides, printed documents, and web previews maintain crisp legibility and unambiguous hierarchy.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    const critN = recs.filter((r) => r.severity === "critical").length;
    const oppN = recs.filter((r) => r.severity === "opportunity").length;
    lensScores.push({
      lens: "color_consistency",
      label: LENS_LABELS.color_consistency,
      score,
      status: scoreStatus(score),
      summary:
        critN === 0 && oppN === 0
          ? `Clean WCAG contrast (${tpBg}:1 primary text) and palette harmony (${score}/100).`
          : `${critN} critical color/contrast defect(s) and ${oppN} palette refinement opportunity(ies).`,
    });
    recommendations.push(...recs);
  }

  // ---- Lens 3: typography_hierarchy
  if (activeLenses.includes("typography_hierarchy")) {
    let score = 100;
    const recs: BrandAdviceRecommendation[] = [];

    const safeReplacement = (role: string): string => {
      const candidates =
        role === "mono_font"
          ? ["JetBrains Mono", "IBM Plex Mono", "SFMono-Regular"]
          : ["Inter", "Helvetica Neue", "DM Sans", "IBM Plex Sans"];
      return candidates.find((c) => !avoidFontsLower.has(c.toLowerCase())) ?? "Inter";
    };

    const roleFonts: Array<[string, string]> = [
      ["heading_font", headingFont],
      ["body_font", bodyFont],
      ["mono_font", monoFont],
    ];
    for (const [role, activeFont] of roleFonts) {
      if (!activeFont) continue;
      const afLow = activeFont.toLowerCase();
      const hit = avoidFonts.find((bf) => afLow === bf.toLowerCase() || new RegExp(`\\b${escapeRegExp(bf.toLowerCase())}\\b`).test(afLow));
      if (hit) {
        score -= 30;
        designMdScore -= 15;
        const replacement = safeReplacement(role);
        recs.push({
          id: `typo-avoid-font-${role}`,
          severity: "critical",
          lens: "typography_hierarchy",
          title: `Rejected font '${activeFont}' is active on \`${role}\``,
          diagnosis: `\`visuals.typography.${role}\` is set to \`'${activeFont}'\`, which conflicts with \`onboarding.avoid.fonts\` (\`'${hit}'\`).`,
          audience_impact: "Rendering deliverables in a rejected typeface breaks brand identity and fails DESIGN.md checks.",
          proposed_patch: {
            field_patches: { visuals: { typography: { [role]: replacement } } },
            rule_to_add: `Set ${role.replace("_", " ")} in ${replacement}; never use ${hit}.`,
            rule_scope: "presentation_rules",
            preview_summary: `Replace \`visuals.typography.${role}\` (\`${activeFont}\`) with \`${replacement}\`.`,
          },
          source: "deterministic",
        });
      }
    }

    const h1Parsed = parseLengthToPx(scale.h1);
    const h2Parsed = parseLengthToPx(scale.h2);
    const bodyParsed = parseLengthToPx(scale.body);

    let h1Ratio: number | null = null;
    let h2Ratio: number | null = null;

    if (h1Parsed.px && bodyParsed.px) {
      h1Ratio = Math.round((h1Parsed.px / bodyParsed.px) * 100) / 100;
      if (h1Ratio < 1.5) {
        const sev: Severity = h1Ratio < 1.25 ? "critical" : "opportunity";
        score -= sev === "critical" ? 22 : 12;
        const recH1 = formatLengthFromPx(bodyParsed.px * 2.5, h1Parsed.unit || bodyParsed.unit);
        recs.push({
          id: "typo-weak-h1-ratio",
          severity: sev,
          lens: "typography_hierarchy",
          title: `Weak H1-to-body scale ratio (${h1Ratio}x < 1.5x)`,
          diagnosis: `\`scale.h1\` (\`${String(scale.h1)}\`) vs \`scale.body\` (\`${String(scale.body)}\`) yields a ratio of \`${h1Ratio}x\` (recommended >=1.5x).`,
          audience_impact: "Slides and documents lose instant visual anchor points, forcing readers to hunt for key takeaways.",
          proposed_patch: {
            field_patches: { visuals: { typography: { scale: { h1: recH1 } } } },
            rule_to_add: `Set primary H1 display headings to at least ${recH1} (~2.5x body size) for clear scannable hierarchy.`,
            rule_scope: "document_rules",
            preview_summary: `Increase \`visuals.typography.scale.h1\` from \`${String(scale.h1)}\` to \`${recH1}\` (~2.5x body).`,
          },
          source: "deterministic",
        });
      }
    }

    if (h2Parsed.px && bodyParsed.px) {
      h2Ratio = Math.round((h2Parsed.px / bodyParsed.px) * 100) / 100;
      if (h2Ratio < 1.15) {
        const sev: Severity = h2Ratio <= 1.0 ? "critical" : "opportunity";
        score -= sev === "critical" ? 16 : 8;
        const recH2 = formatLengthFromPx(bodyParsed.px * 1.65, h2Parsed.unit || bodyParsed.unit);
        recs.push({
          id: "typo-weak-h2-ratio",
          severity: sev,
          lens: "typography_hierarchy",
          title: `Weak H2-to-body scale ratio (${h2Ratio}x < 1.15x)`,
          diagnosis: `\`scale.h2\` (\`${String(scale.h2)}\`) vs \`scale.body\` (\`${String(scale.body)}\`) measures \`${h2Ratio}x\` (< 1.15x minimum separation).`,
          audience_impact: "Section titles collapse visually into body copy on dense slides and specification sheets.",
          proposed_patch: {
            field_patches: { visuals: { typography: { scale: { h2: recH2 } } } },
            rule_to_add: `Set H2 section titles to at least ${recH2} (~1.65x body size) to keep sections distinct from body copy.`,
            rule_scope: "document_rules",
            preview_summary: `Adjust \`visuals.typography.scale.h2\` from \`${String(scale.h2)}\` to \`${recH2}\` (~1.65x body).`,
          },
          source: "deterministic",
        });
      }
    }

    if (h1Parsed.px && h2Parsed.px && h1Parsed.px <= h2Parsed.px) {
      score -= 15;
      const recH1 = formatLengthFromPx(h2Parsed.px * 1.45, h1Parsed.unit);
      recs.push({
        id: "typo-inverted-h1-h2",
        severity: "critical",
        lens: "typography_hierarchy",
        title: `Inverted heading scale: H1 (${String(scale.h1)}) <= H2 (${String(scale.h2)})`,
        diagnosis: `\`scale.h1\` (\`${String(scale.h1)}\`) is not larger than \`scale.h2\` (\`${String(scale.h2)}\`).`,
        audience_impact: "Primary titles appear subordinate to section subheadings.",
        proposed_patch: {
          field_patches: { visuals: { typography: { scale: { h1: recH1 } } } },
          rule_to_add: `Ensure H1 (${recH1}) stays clearly larger than H2 (${String(scale.h2)}).`,
          rule_scope: "document_rules",
          preview_summary: `Restore H1 > H2 typographic hierarchy (\`${recH1}\`).`,
        },
        source: "deterministic",
      });
    }

    if (!monoFont || fieldStatus["visuals.typography.mono_font"] === "not_found") {
      score -= 8;
      const safeMono = safeReplacement("mono_font");
      recs.push({
        id: "typo-missing-mono-font",
        severity: "opportunity",
        lens: "typography_hierarchy",
        title: "Confirm dedicated monospace font for metrics, SKUs, and tables",
        diagnosis: "`visuals.typography.mono_font` was not measured in onboarding sources (`not_found`).",
        audience_impact: "Tabular metrics, pricing columns, and technical tolerances align far more cleanly with an explicit monospace token.",
        proposed_patch: {
          field_patches: { visuals: { typography: { mono_font: safeMono } } },
          rule_to_add: `Use ${safeMono} with tabular numerals for KPI tables, SKUs, and pricing columns.`,
          rule_scope: "document_rules",
          preview_summary: `Confirm \`visuals.typography.mono_font\` as \`'${safeMono}'\`.`,
        },
        source: "deterministic",
      });
    }

    score = clampScore(score);
    if (!recs.some((r) => r.severity === "critical") && score >= 80) {
      const ratioStr = h1Ratio && h2Ratio ? `H1/body ${h1Ratio}x, H2/body ${h2Ratio}x` : "verified typography";
      recs.push({
        id: "typo-hierarchy-strength",
        severity: "strength",
        lens: "typography_hierarchy",
        title: "Clear typographic hierarchy with zero avoided-font conflicts",
        diagnosis: `Pairs \`${headingFont || "heading"}\` and \`${bodyFont || "body"}\` (${ratioStr}) cleanly separated from rejected fonts.`,
        audience_impact: "Buyers scan headlines, metrics, and detailed prose effortlessly across slides and A4 documents.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    const critN = recs.filter((r) => r.severity === "critical").length;
    const oppN = recs.filter((r) => r.severity === "opportunity").length;
    lensScores.push({
      lens: "typography_hierarchy",
      label: LENS_LABELS.typography_hierarchy,
      score,
      status: scoreStatus(score),
      summary:
        critN === 0 && oppN === 0
          ? `Coherent \`${headingFont || "heading"}\` / \`${bodyFont || "body"}\` hierarchy (${score}/100).`
          : `${critN} critical typography violation(s) and ${oppN} hierarchy refinement(s).`,
    });
    recommendations.push(...recs);
  }

  // ---- Lens 4: voice_differentiation
  if (activeLenses.includes("voice_differentiation")) {
    let score = 100;
    const recs: BrandAdviceRecommendation[] = [];

    const bannedPhrases = asStringArray(voiceProfile.banned_phrases);
    const clicheVocab = [...new Set([...HYPE_CLICHES, ...bannedPhrases.map((p) => p.toLowerCase())])];
    const surfaces: Array<[string, string]> = [
      ["identity.tagline", tagline],
      ["identity.mission", mission],
      ["identity.tone_of_voice", toneOfVoice.join(" ")],
      ["identity.keywords", keywords.join(" ")],
    ];
    pillars.forEach((p, idx) => {
      surfaces.push([
        `identity.messaging_pillars[${idx + 1}]`,
        [String(p.title ?? ""), String(p.value_claim ?? ""), ...asStringArray(p.proof_points)].join(" "),
      ]);
    });
    if (companyProfile) {
      surfaces.push(["company_profile.boilerplate_short", String(companyProfile.boilerplate_short ?? "")]);
    }

    const clicheHits: Array<[string, string]> = [];
    const seenHits = new Set<string>();
    for (const [fld, text] of surfaces) {
      if (!text) continue;
      const low = text.toLowerCase();
      for (const term of clicheVocab) {
        if (!term) continue;
        if (new RegExp(`\\b${escapeRegExp(term)}\\b`, "i").test(low)) {
          const key = `${fld}::${term}`;
          if (!seenHits.has(key)) {
            seenHits.add(key);
            clicheHits.push([fld, term]);
          }
        }
      }
    }

    if (clicheHits.length > 0) {
      const inPrimaryCopy = clicheHits.some(([fld]) => fld === "identity.tagline" || fld === "identity.mission");
      const sev: Severity = inPrimaryCopy || clicheHits.length >= 2 ? "critical" : "opportunity";
      score -= sev === "critical" ? 28 : 14;
      const matchedTerms = [...new Set(clicheHits.map(([, term]) => term))].sort();
      const cited = clicheHits
        .slice(0, 5)
        .map(([fld, term]) => `\`${fld}\` contains '${term}'`)
        .join("; ");

      const fieldPatches: Record<string, unknown> = {};
      if (clicheHits.some(([fld]) => fld === "identity.tagline")) {
        let cleaned = tagline;
        for (const term of matchedTerms) {
          cleaned = cleaned.replace(new RegExp(`\\b${escapeRegExp(term)}\\b`, "gi"), "");
        }
        cleaned = cleaned.replace(/\s{2,}/g, " ").replace(/^[\s,.\-–—!]+|[\s,.\-–—!]+$/g, "");
        if (cleaned.length < 12) {
          cleaned = `${brandName}: verifiable outcomes for ${targetAudience.slice(0, 45) || "modern buyers"}`;
        }
        fieldPatches.identity = { tagline: cleaned };
      }

      recs.push({
        id: "voice-cliche-detected",
        severity: sev,
        lens: "voice_differentiation",
        title: `Generic marketing clichés dilute brand authority (${matchedTerms.length} detected)`,
        diagnosis: `Detected generic hype clichés in brand copy: ${cited}.`,
        audience_impact: `Informed buyers discount empty superlatives like ${matchedTerms
          .slice(0, 3)
          .map((t) => `'${t}'`)
          .join(", ")}; concrete metrics and domain proof convert far higher.`,
        proposed_patch: {
          field_patches: fieldPatches,
          rule_to_add: `Ban generic hype clichés (${matchedTerms.slice(0, 6).join(", ")}) across headlines, taglines, and slides; replace with concrete proof metrics.`,
          rule_scope: "copywriting_rules",
          preview_summary:
            Object.keys(fieldPatches).length > 0
              ? "De-hype tagline and add explicit cliché ban to `learned_preferences.copywriting_rules`."
              : "Add explicit cliché ban to `learned_preferences.copywriting_rules`.",
        },
        source: "deterministic",
      });
    }

    if (!tagline || tagline.length < 10) {
      score -= 14;
      const summarySentence = typeof onboarding.summary === "string" ? onboarding.summary.split(".")[0].trim() : "";
      const fallbackTag = (summarySentence || `Precision solutions from ${brandName}`).slice(0, 85);
      recs.push({
        id: "voice-missing-tagline",
        severity: "opportunity",
        lens: "voice_differentiation",
        title: "Craft a specific, proof-anchored brand tagline",
        diagnosis: "`identity.tagline` is missing or too short (<10 characters) to anchor cover slides.",
        audience_impact: "First-impression cover slides and landing headers lack a memorable positioning hook.",
        proposed_patch: {
          field_patches: { identity: { tagline: fallbackTag } },
          preview_summary: `Set \`identity.tagline\` to '${fallbackTag}'.`,
        },
        source: "deterministic",
      });
    }

    if (!mission || mission.length < 20) {
      score -= 12;
      recs.push({
        id: "voice-missing-mission",
        severity: "opportunity",
        lens: "voice_differentiation",
        title: "Articulate a concrete brand mission statement",
        diagnosis: "`identity.mission` is empty or under 20 characters.",
        audience_impact: "Narrative planners lack a north-star purpose statement for executive summaries and decks.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    if (pillars.length === 0) {
      score -= 14;
      recs.push({
        id: "voice-missing-messaging-pillars",
        severity: "opportunity",
        lens: "voice_differentiation",
        title: "Define 3 quantified `messaging_pillars`",
        diagnosis: "`identity.messaging_pillars` is empty, leaving value claims unstructured.",
        audience_impact: "Capability slides and battlecards rely on verifiable pillars with headline KPIs.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    if (bannedPhrases.length === 0) {
      score -= 8;
      recs.push({
        id: "voice-missing-banned-phrases",
        severity: "opportunity",
        lens: "voice_differentiation",
        title: "Populate `voice_profile.banned_phrases` guardrails",
        diagnosis: "`identity.voice_profile.banned_phrases` is empty.",
        audience_impact: "Automated copy linters cannot block off-brand hype clichés during generation.",
        proposed_patch: {
          field_patches: { identity: { voice_profile: { banned_phrases: [...HYPE_CLICHES.slice(0, 8)] } } },
          preview_summary: "Populate baseline cliché list in `identity.voice_profile.banned_phrases`.",
        },
        source: "deterministic",
      });
    }

    score = clampScore(score);
    if (!recs.some((r) => r.severity === "critical") && score >= 80) {
      recs.push({
        id: "voice-differentiation-strength",
        severity: "strength",
        lens: "voice_differentiation",
        title: "Cliché-free, proof-backed voice with concrete positioning",
        diagnosis: `0 marketing hype clichés across brand copy and ${pillars.length} structured messaging pillar(s).`,
        audience_impact: "Copy reads distinctly ownable and withstands skeptical executive and technical scrutiny.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    const critN = recs.filter((r) => r.severity === "critical").length;
    const oppN = recs.filter((r) => r.severity === "opportunity").length;
    lensScores.push({
      lens: "voice_differentiation",
      label: LENS_LABELS.voice_differentiation,
      score,
      status: scoreStatus(score),
      summary:
        critN === 0 && oppN === 0
          ? `Sharp, cliché-free positioning with verifiable proof (${score}/100).`
          : `${critN} critical voice issue(s) and ${oppN} messaging opportunity(ies).`,
    });
    recommendations.push(...recs);
  }

  // ---- Lens 5: cross_source_drift
  if (activeLenses.includes("cross_source_drift")) {
    let score = 100;
    const recs: BrandAdviceRecommendation[] = [];

    const openQuestions = typeof onboarding.open_questions === "number" ? onboarding.open_questions : 0;
    if (openQuestions > 0) {
      const sev: Severity = openQuestions >= 3 ? "critical" : "opportunity";
      score -= Math.min(24, openQuestions * 7);
      designMdScore -= Math.min(18, openQuestions * 5);
      recs.push({
        id: "drift-onboarding-open-questions",
        severity: sev,
        lens: "cross_source_drift",
        title: `${openQuestions} unresolved onboarding A/B conflict(s) remain`,
        diagnosis: `Onboarding recorded \`${openQuestions}\` unanswered decision(s) where source documents disagreed on visual tokens.`,
        audience_impact: "Unresolved source conflicts let legacy files contradict new brand deliverables.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    const sourceNotes = asStringArray(onboarding.source_notes);
    if (sourceNotes.length > 0) {
      score -= Math.min(15, sourceNotes.length * 5);
      recs.push({
        id: "drift-onboarding-source-notes",
        severity: "opportunity",
        lens: "cross_source_drift",
        title: `${sourceNotes.length} cross-source onboarding note(s) flagged`,
        diagnosis: `Onboarding source observations: ${sourceNotes.slice(0, 3).join("; ")}.`,
        audience_impact: "Discrepancies between website and PDF specimens should be reconciled before publishing.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    const openQFields = Object.entries(fieldStatus)
      .filter(([, v]) => v === "open_question")
      .map(([k]) => k)
      .sort();
    if (openQFields.length > 0) {
      score -= Math.min(16, openQFields.length * 6);
      recs.push({
        id: "drift-field-status-open-question",
        severity: "opportunity",
        lens: "cross_source_drift",
        title: `${openQFields.length} brand token(s) remain in \`open_question\` status`,
        diagnosis: `\`onboarding.field_status\` flags unresolved token(s): ${openQFields.slice(0, 5).join(", ")}.`,
        audience_impact: "Confirming contested tokens prevents subtle surface/ink mismatches across templates.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    const modelPickedFields = Object.entries(fieldStatus)
      .filter(([, v]) => v === "picked_by_model")
      .map(([k]) => k)
      .sort();
    if (modelPickedFields.length > 0) {
      score -= Math.min(10, modelPickedFields.length * 4);
      recs.push({
        id: "drift-field-status-model-picked",
        severity: "opportunity",
        lens: "cross_source_drift",
        title: `Verify ${modelPickedFields.length} model-selected asset/token(s)`,
        diagnosis: `Fields inferred automatically (\`picked_by_model\`): ${modelPickedFields.slice(0, 5).join(", ")}.`,
        audience_impact: "Human verification locks the exact logo mark and visual tokens for production.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    const palette = Array.isArray(onboarding.palette) ? (onboarding.palette as Record<string, unknown>[]) : [];
    const roleMap: Record<string, [string, string | null]> = {
      "color.primary": ["primary", primaryHex],
      "color.secondary": ["secondary", secondaryHex],
      "color.accent": ["accent", accentHex],
      "color.background": ["background", bgHex],
      "color.surface": ["surface", surfaceHex],
      "color.text": ["text_primary", textPrimaryHex],
    };
    for (const sw of palette) {
      const tok = String(sw.token ?? "").trim().toLowerCase();
      const mapped = roleMap[tok];
      if (!mapped) continue;
      const [slotName, coreHex] = mapped;
      const swHex = normalizeHex(sw.value);
      if (!swHex || !coreHex || avoidColors.includes(swHex)) continue;
      const de = Math.round(deltaE00(swHex, coreHex) * 100) / 100;
      if (de > 3.0) {
        const sev: Severity = de > 10 ? "critical" : "opportunity";
        score -= sev === "critical" ? 16 : 8;
        recs.push({
          id: `drift-palette-${slotName}`,
          severity: sev,
          lens: "cross_source_drift",
          title: `CIEDE2000 drift between onboarding palette \`${tok}\` and active \`${slotName}\` (ΔE00=${de})`,
          diagnosis: `Onboarding recorded \`${tok}\` as \`${swHex}\`, while active \`visuals.colors.${slotName}\` is \`${coreHex}\` (ΔE00=${de} > 3.0).`,
          audience_impact: "Color drift between onboarding sources and generated artifacts erodes brand recognition.",
          proposed_patch: {
            field_patches: { visuals: { colors: { [slotName]: swHex } } },
            preview_summary: `Reconcile \`visuals.colors.${slotName}\` from \`${coreHex}\` to \`${swHex}\`.`,
          },
          source: "deterministic",
        });
      }
    }

    score = clampScore(score);
    if (!recs.some((r) => r.severity === "critical") && score >= 85) {
      recs.push({
        id: "drift-spec-strength",
        severity: "strength",
        lens: "cross_source_drift",
        title: "Zero cross-source drift across onboarding tokens",
        diagnosis: "0 unresolved onboarding conflicts and zero palette drift between measured sources and active brand tokens.",
        audience_impact: "Onboarding, Platform Brand Kit, and Creation Studio share one verified source of truth.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    const critN = recs.filter((r) => r.severity === "critical").length;
    const oppN = recs.filter((r) => r.severity === "opportunity").length;
    lensScores.push({
      lens: "cross_source_drift",
      label: LENS_LABELS.cross_source_drift,
      score,
      status: scoreStatus(score),
      summary:
        critN === 0 && oppN === 0
          ? `Synchronized brand specification with zero drift (${score}/100).`
          : `${critN} critical drift issue(s) and ${oppN} reconciliation item(s).`,
    });
    recommendations.push(...recs);
  }

  // ---- Lens 6: strategic_completeness
  if (activeLenses.includes("strategic_completeness")) {
    let score = 100;
    const candidates: Array<{ rank: number; rec: BrandAdviceRecommendation }> = [];

    if (personas.length === 0) {
      score -= 16;
      candidates.push({
        rank: 1,
        rec: {
          id: "complete-missing-personas",
          severity: "opportunity",
          lens: "strategic_completeness",
          title: "Unlock buyer-calibrated decks by adding `identity.personas`",
          diagnosis: "`markedown.brand/v2.0` signal `identity.personas` is empty.",
          audience_impact: "Adding 2–3 ICP personas unlocks tailored problem slides and buyer objection preemption.",
          proposed_patch: null,
          source: "deterministic",
        },
      });
    }
    if (pillars.length === 0) {
      score -= 16;
      candidates.push({
        rank: 2,
        rec: {
          id: "complete-missing-pillars",
          severity: "opportunity",
          lens: "strategic_completeness",
          title: "Unlock evidence-backed slides via `identity.messaging_pillars`",
          diagnosis: "`markedown.brand/v2.0` signal `identity.messaging_pillars` is empty.",
          audience_impact: "Structured value pillars with headline KPIs drive crisp capability grids and landing pages.",
          proposed_patch: null,
          source: "deterministic",
        },
      });
    }
    if (!legal) {
      score -= 14;
      candidates.push({
        rank: 3,
        rec: {
          id: "complete-missing-legal",
          severity: "opportunity",
          lens: "strategic_completeness",
          title: "Add `identity.legal` imprint & commercial terms for print documents",
          diagnosis: "`identity.legal` (address, commercial register, VAT ID) is missing.",
          audience_impact: "Unlocks compliant DIN 5008 commercial offers, invoices, and business letters.",
          proposed_patch: {
            field_patches: {},
            rule_to_add: "Include verified legal entity, address, register, and VAT ID on all commercial A4 documents.",
            rule_scope: "document_rules",
            preview_summary: "Add legal-imprint governance rule to `learned_preferences.document_rules`.",
          },
          source: "deterministic",
        },
      });
    }
    if (!documentRules.length || !copywritingRules.length) {
      score -= 12;
      const missingBuckets: string[] = [];
      if (!documentRules.length) missingBuckets.push("document_rules");
      if (!copywritingRules.length) missingBuckets.push("copywriting_rules");
      const targetScope: RuleScope = !documentRules.length ? "document_rules" : "copywriting_rules";
      candidates.push({
        rank: 4,
        rec: {
          id: "complete-missing-channel-rules",
          severity: "opportunity",
          lens: "strategic_completeness",
          title: `Populate \`${missingBuckets.join(", ")}\` for multi-channel consistency`,
          diagnosis: `\`learned_preferences\` is missing scoped rules for ${missingBuckets.join(", ")}.`,
          audience_impact: "Channel-scoped guardrails ensure A4 business documents and inline copy match slide quality.",
          proposed_patch: {
            field_patches: {},
            rule_to_add:
              targetScope === "document_rules"
                ? "Maintain consistent margins, tabular pricing alignment, and verified brand typography across all A4 documents."
                : "Lead every headline with concrete buyer value and verifiable proof instead of generic adjectives.",
            rule_scope: targetScope,
            preview_summary: `Add baseline governance rule to \`learned_preferences.${targetScope}\`.`,
          },
          source: "deterministic",
        },
      });
    }
    if (!companyProfile) {
      score -= 10;
      candidates.push({
        rank: 5,
        rec: {
          id: "complete-missing-company-profile",
          severity: "opportunity",
          lens: "strategic_completeness",
          title: "Add `identity.company_profile` (offerings, certifications & boilerplate)",
          diagnosis: "`identity.company_profile` is absent.",
          audience_impact: "Structured flagship offerings and certifications keep technical specs accurate across deliverables.",
          proposed_patch: null,
          source: "deterministic",
        },
      });
    }
    if (!assets.logo_light && !assets.logo_dark) {
      score -= 10;
      candidates.push({
        rank: 6,
        rec: {
          id: "complete-missing-logo",
          severity: "opportunity",
          lens: "strategic_completeness",
          title: "Upload or scan a primary brand logo mark",
          diagnosis: "Neither `visuals.assets.logo_light` nor `visuals.assets.logo_dark` has been captured yet.",
          audience_impact: "Adding a clean logo unlocks cover lockups, letterheads, and brand-kit previews.",
          proposed_patch: null,
          source: "deterministic",
        },
      });
    }

    score = clampScore(score);
    candidates.sort((a, b) => a.rank - b.rank);
    const topRecs = candidates.slice(0, 3).map((c) => c.rec);
    if (candidates.length === 0) {
      topRecs.push({
        id: "complete-v2-strength",
        severity: "strength",
        lens: "strategic_completeness",
        title: "Complete `markedown.brand/v2.0` design system ready for generation",
        diagnosis: "High-leverage v2 brand signals (personas, messaging pillars, legal imprint, channel rules, and assets) are populated.",
        audience_impact: "Presentations, commercial documents, and web previews can render at production fidelity.",
        proposed_patch: null,
        source: "deterministic",
      });
    }

    lensScores.push({
      lens: "strategic_completeness",
      label: LENS_LABELS.strategic_completeness,
      score,
      status: scoreStatus(score),
      summary:
        candidates.length === 0
          ? `Full markedown.brand/v2.0 signal coverage (${score}/100).`
          : `${candidates.length} v2 signal gap(s); highlighting top ${topRecs.length} upgrade(s) (${score}/100).`,
    });
    recommendations.push(...topRecs);
  }

  // Weighted overall alignment score
  const totalWeight = lensScores.reduce((acc, ls) => acc + LENS_WEIGHTS[ls.lens], 0) || 1;
  const overallScore = clampScore(
    lensScores.reduce((acc, ls) => acc + ls.score * (LENS_WEIGHTS[ls.lens] / totalWeight), 0),
  );
  designMdScore = clampScore(designMdScore);

  const lensOrder = new Map<AdvisorLens, number>(ALL_ADVISOR_LENSES.map((l, i) => [l, i]));
  recommendations.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const lensDiff = (lensOrder.get(a.lens) ?? 99) - (lensOrder.get(b.lens) ?? 99);
    if (lensDiff !== 0) return lensDiff;
    return a.id.localeCompare(b.id);
  });

  const critTotal = recommendations.filter((r) => r.severity === "critical").length;
  const oppTotal = recommendations.filter((r) => r.severity === "opportunity").length;
  const weakest = [...lensScores].sort((a, b) => a.score - b.score)[0];
  const executiveSummary =
    critTotal > 0
      ? `${brandName} scores ${overallScore}/100 during onboarding with ${critTotal} critical issue(s) and ${oppTotal} opportunity item(s). Prioritize ${weakest?.label ?? "brand alignment"} (${weakest?.score ?? overallScore}/100) before locking the brand file.`
      : oppTotal > 0
        ? `${brandName} scores ${overallScore}/100 during onboarding with zero critical blockers and ${oppTotal} targeted refinement(s) — strongest upside is in ${weakest?.label ?? "strategic depth"} (${weakest?.score ?? overallScore}/100).`
        : `${brandName} scores ${overallScore}/100 with clean WCAG accessibility, coherent typography, and zero cross-source drift — ready for Brand Kit & Creation Studio.`;

  return {
    brand_id: brandId,
    brand_name: brandName,
    context_stage: "onboarding",
    overall_alignment_score: overallScore,
    executive_summary: executiveSummary,
    lens_scores: lensScores,
    recommendations,
    design_md_score: designMdScore,
    model_used: "onboarding-local-fallback",
    generated_at: new Date().toISOString(),
  };
}

const GEMINI_ADVISOR_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    executive_summary: { type: "string" },
    strategic_recommendations: {
      type: "array",
      maxItems: 2,
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          severity: { type: "string", enum: ["critical", "opportunity", "strength"] },
          lens: { type: "string", enum: [...ALL_ADVISOR_LENSES] },
          title: { type: "string" },
          diagnosis: { type: "string" },
          audience_impact: { type: "string" },
          rule_to_add: { type: "string" },
          rule_scope: {
            type: "string",
            enum: ["presentation_rules", "visual_edit_rules", "document_rules", "copywriting_rules"],
          },
          patch_preview: { type: "string" },
        },
        required: ["id", "severity", "lens", "title", "diagnosis", "audience_impact"],
      },
    },
  },
  required: ["executive_summary", "strategic_recommendations"],
};

async function maybeEnrichFallbackWithGemini(
  report: BrandAdviceReport,
  activeLenses: AdvisorLens[],
): Promise<BrandAdviceReport> {
  if (!geminiApiKey() || process.env.ONBOARDING_MEMORY_FALLBACK === "1") {
    return report;
  }
  try {
    const promptPayload = {
      brand_name: report.brand_name,
      overall_alignment_score: report.overall_alignment_score,
      lens_scores: report.lens_scores,
      deterministic_findings: report.recommendations.slice(0, 8).map((r) => ({
        id: r.id,
        severity: r.severity,
        lens: r.lens,
        title: r.title,
        diagnosis: r.diagnosis,
      })),
    };
    const { json: synth, call } = await sparkChat<{
      executive_summary?: string;
      strategic_recommendations?: Array<{
        id: string;
        severity: Severity;
        lens: AdvisorLens;
        title: string;
        diagnosis: string;
        audience_impact: string;
        rule_to_add?: string;
        rule_scope?: RuleScope;
        patch_preview?: string;
      }>;
    }>({
      purpose: "brand advisor onboarding synthesis",
      model: geminiModels().fast,
      provider: "gemini",
      system:
        "You are Markedown's Creative Director Brand Advisor. Synthesize a crisp 2-sentence executive summary grounded strictly in the provided deterministic findings and optionally add at most 2 high-leverage strategic recommendations (never invent hex codes or metrics not in the input).",
      user: JSON.stringify(promptPayload),
      schema: GEMINI_ADVISOR_SCHEMA,
      timeoutMs: 6000,
      maxTokens: 900,
    });
    if (!synth) return report;

    const existingIds = new Set(report.recommendations.map((r) => r.id));
    const extraRecs: BrandAdviceRecommendation[] = [];
    for (const draft of (synth.strategic_recommendations ?? []).slice(0, 2)) {
      if (!activeLenses.includes(draft.lens)) continue;
      const cleanId = `gemini-${draft.id.replace(/[^a-z0-9_-]/gi, "-").slice(0, 48)}`;
      if (existingIds.has(cleanId) || !draft.title?.trim() || !draft.diagnosis?.trim()) continue;
      existingIds.add(cleanId);
      const scope: RuleScope = isRuleScope(draft.rule_scope) ? draft.rule_scope : "presentation_rules";
      extraRecs.push({
        id: cleanId,
        severity: draft.severity,
        lens: draft.lens,
        title: draft.title.trim(),
        diagnosis: draft.diagnosis.trim(),
        audience_impact: draft.audience_impact.trim(),
        proposed_patch: draft.rule_to_add?.trim()
          ? {
              field_patches: {},
              rule_to_add: draft.rule_to_add.trim(),
              rule_scope: scope,
              preview_summary: draft.patch_preview?.trim() || `Add rule to \`learned_preferences.${scope}\`.`,
            }
          : null,
        source: "gemini_strategic",
      });
    }

    const lensOrder = new Map<AdvisorLens, number>(ALL_ADVISOR_LENSES.map((l, i) => [l, i]));
    const mergedRecs = [...report.recommendations, ...extraRecs].sort((a, b) => {
      const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
      if (sevDiff !== 0) return sevDiff;
      return (lensOrder.get(a.lens) ?? 99) - (lensOrder.get(b.lens) ?? 99);
    });

    return {
      ...report,
      executive_summary: synth.executive_summary?.trim() || report.executive_summary,
      recommendations: mergedRecs,
      model_used: call.model || report.model_used,
    };
  } catch {
    return report;
  }
}

// ---------------------------------------------------------------------------
// Apply ProposedBrandPatch directly to onboarding Session
// ---------------------------------------------------------------------------

function appendUnique(list: string[] | undefined, value: string): string[] {
  const out = [...(list ?? [])];
  const clean = value.trim();
  if (clean && !out.some((item) => item.trim().toLowerCase() === clean.toLowerCase())) {
    out.push(clean);
  }
  return out;
}

function upsertToken(
  session: Session,
  path: string,
  $type: "color" | "fontFamily",
  value: string,
  nowIso: string,
): void {
  const existing = session.tokens.find((t) => t.path === path && t.status !== "accident");
  if (existing) {
    existing.value = value;
    existing.status = "confirmed";
    existing.confirmed_by = "brand_advisor";
    existing.confirmed_at = nowIso;
    return;
  }
  const role = path.replace(/^(color|font)\./, "");
  const created: Token = {
    path,
    $type,
    value,
    role,
    context: "screen-light",
    status: "confirmed",
    confidence: 1,
    declared: true,
    score_breakdown: [
      { value, share: 1, score: 1, declared: true, sources: ["brand-advisor"], evidence: [], variants: [] },
    ],
    evidence: [],
    confirmed_by: "brand_advisor",
    confirmed_at: nowIso,
  };
  session.tokens.push(created);
}

function upsertPresentationRule(
  session: Session,
  statement: string,
  rationale: string,
  recommendationId: string | null,
  nowIso: string,
): boolean {
  const clean = statement.trim();
  if (!clean) return false;
  const exists = session.rules.some(
    (r) => r.status === "confirmed" && r.statement.trim().toLowerCase() === clean.toLowerCase(),
  );
  if (exists) return false;
  const slugId = (recommendationId ?? "rule").replace(/[^a-z0-9_-]/gi, "-").slice(0, 40);
  const rule: Rule = {
    id: `advisor-${slugId}-${Date.now().toString(36)}`,
    statement: clean,
    rationale: rationale || "Applied from Brand Advisor recommendation during onboarding.",
    scope: { doc_types: ["*"], medium: ["*"] },
    severity: "warning",
    check_kind: "judge",
    check_spec: {
      type: "advisor_rule",
      recommendation_id: recommendationId,
      rule_scope: "presentation_rules",
    },
    status: "confirmed",
    prior: 0.7,
    posterior: 0.9,
    source: "onboarding",
    version: session.rule_set_version + 1,
    confirmed_by: "brand_advisor",
    confirmed_at: nowIso,
  };
  session.rules.push(rule);
  return true;
}

function addScopedRule(
  session: Session,
  enr: BrandEnrichment,
  prov: Record<string, BrandEnrichmentProvenance>,
  scope: RuleScope,
  statement: string,
  rationale: string,
  recommendationId: string | null,
  nowIso: string,
  changes: string[],
): void {
  const clean = statement.trim();
  if (!clean) return;
  if (scope === "presentation_rules") {
    if (upsertPresentationRule(session, clean, rationale, recommendationId, nowIso)) {
      changes.push("presentation_rules");
    }
  } else if (scope === "document_rules") {
    enr.document_rules = appendUnique(enr.document_rules, clean);
    prov.document_rules = "confirmed";
    changes.push("document_rules");
  } else if (scope === "copywriting_rules") {
    enr.copywriting_rules = appendUnique(enr.copywriting_rules, clean);
    prov.copywriting_rules = "confirmed";
    changes.push("copywriting_rules");
  } else if (scope === "visual_edit_rules") {
    enr.visual_edit_rules = appendUnique(enr.visual_edit_rules, clean);
    prov.visual_edit_rules = "confirmed";
    changes.push("visual_edit_rules");
  }
}

function applyProposedPatchToSession(
  session: Session,
  patch: ProposedBrandPatch,
  recommendationId: string | null,
  nowIso: string,
): string[] {
  const changes: string[] = [];
  const enr: BrandEnrichment = { ...(session.enrichment ?? {}) };
  const prov: Record<string, BrandEnrichmentProvenance> = { ...(enr.provenance ?? {}) };
  const fields = asRecord(patch.field_patches);

  // 1. identity.* -> session.enrichment (marked confirmed)
  const idPatch = asRecord(fields.identity);
  if (typeof idPatch.tagline === "string" && idPatch.tagline.trim()) {
    enr.tagline = idPatch.tagline.trim();
    prov.tagline = "confirmed";
    changes.push("identity.tagline");
  }
  if (typeof idPatch.mission === "string" && idPatch.mission.trim()) {
    enr.mission = idPatch.mission.trim();
    prov.mission = "confirmed";
    changes.push("identity.mission");
  }
  if (typeof idPatch.target_audience === "string" && idPatch.target_audience.trim()) {
    enr.target_audience = idPatch.target_audience.trim();
    prov.target_audience = "confirmed";
    changes.push("identity.target_audience");
  }
  if (Array.isArray(idPatch.tone_of_voice)) {
    const vals = asStringArray(idPatch.tone_of_voice);
    if (vals.length) {
      enr.tone_of_voice = vals;
      prov.tone_of_voice = "confirmed";
      changes.push("identity.tone_of_voice");
    }
  }
  if (Array.isArray(idPatch.keywords)) {
    const vals = asStringArray(idPatch.keywords);
    if (vals.length) {
      enr.keywords = vals;
      prov.keywords = "confirmed";
      changes.push("identity.keywords");
    }
  }
  if (Array.isArray(idPatch.personas) && idPatch.personas.length > 0) {
    enr.personas = idPatch.personas as BrandPersona[];
    prov.personas = "confirmed";
    changes.push("identity.personas");
  }
  if (Array.isArray(idPatch.messaging_pillars) && idPatch.messaging_pillars.length > 0) {
    enr.messaging_pillars = idPatch.messaging_pillars as BrandMessagingPillar[];
    prov.messaging_pillars = "confirmed";
    changes.push("identity.messaging_pillars");
  }
  if (Array.isArray(idPatch.competitor_positioning) && idPatch.competitor_positioning.length > 0) {
    enr.competitor_positioning = idPatch.competitor_positioning as BrandCompetitorPositioning[];
    prov.competitor_positioning = "confirmed";
    changes.push("identity.competitor_positioning");
  }
  if (idPatch.voice_profile && typeof idPatch.voice_profile === "object") {
    enr.voice_profile = {
      ...DEFAULT_VOICE_PROFILE,
      ...(enr.voice_profile ?? {}),
      ...(idPatch.voice_profile as Partial<BrandVoiceProfile>),
    };
    prov.voice_profile = "confirmed";
    changes.push("identity.voice_profile");
  }
  if (idPatch.locale_profile && typeof idPatch.locale_profile === "object") {
    enr.locale_profile = {
      ...(enr.locale_profile ?? ({} as BrandLocaleProfile)),
      ...(idPatch.locale_profile as Partial<BrandLocaleProfile>),
    };
    prov.locale_profile = "confirmed";
    changes.push("identity.locale_profile");
  }
  if (idPatch.company_profile && typeof idPatch.company_profile === "object") {
    enr.company_profile = {
      legal_name: session.company?.name ?? "",
      headquarters: "",
      brand_values: [],
      certifications: [],
      flagship_offerings: [],
      ...(enr.company_profile ?? {}),
      ...(idPatch.company_profile as Partial<BrandCompanyProfile>),
    };
    prov.company_profile = "confirmed";
    changes.push("identity.company_profile");
  }
  if (idPatch.legal && typeof idPatch.legal === "object") {
    enr.legal = {
      ...(enr.legal ?? {}),
      ...(idPatch.legal as Partial<BrandLegalMetadata>),
    };
    prov.legal = "confirmed";
    changes.push("identity.legal");
  }

  // 2. visuals.* -> tokens & enrichment
  const visPatch = asRecord(fields.visuals);
  const layoutPatch = asRecord(visPatch.layout_preferences);
  if (typeof layoutPatch.style_archetype === "string" && layoutPatch.style_archetype.trim()) {
    const rawArch = layoutPatch.style_archetype.trim().toLowerCase();
    const mapped: BrandStyleArchetype = VALID_ARCHETYPES.has(rawArch as BrandStyleArchetype)
      ? (rawArch as BrandStyleArchetype)
      : rawArch.includes("warm") || rawArch.includes("editorial-modern")
        ? "editorial-warm"
        : rawArch.includes("bold")
          ? "bold-modern"
          : rawArch.includes("swiss")
            ? "swiss-editorial-specimen"
            : "minimal-technical";
    enr.style_archetype = mapped;
    prov.style_archetype = "confirmed";
    changes.push("visuals.layout_preferences.style_archetype");
  }
  if (typeof layoutPatch.density === "string" && VALID_DENSITIES.has(layoutPatch.density as BrandDensity)) {
    enr.density = layoutPatch.density as BrandDensity;
    prov.density = "confirmed";
    changes.push("visuals.layout_preferences.density");
  }
  if (typeof layoutPatch.border_radius === "string" && layoutPatch.border_radius.trim() && !patch.rule_to_add) {
    addScopedRule(
      session,
      enr,
      prov,
      "presentation_rules",
      `Use ${layoutPatch.border_radius.trim()} border radius across cards, panels, and technical containers.`,
      patch.preview_summary,
      recommendationId,
      nowIso,
      changes,
    );
  }

  const colorsPatch = asRecord(visPatch.colors);
  const colorSlotToTokenPath: Record<string, string> = {
    primary: "color.primary",
    secondary: "color.secondary",
    accent: "color.accent",
    background: "color.background",
    surface: "color.surface",
    text_primary: "color.text",
  };
  for (const [slot, tokenPath] of Object.entries(colorSlotToTokenPath)) {
    const hx = normalizeHex(colorsPatch[slot]);
    if (hx) {
      upsertToken(session, tokenPath, "color", hx, nowIso);
      changes.push(`visuals.colors.${slot}`);
    }
  }
  const textSecHex = normalizeHex(colorsPatch.text_secondary);
  if (textSecHex) {
    const textTok = session.tokens.find((t) => t.path === "color.text" && t.status !== "accident");
    if (textTok) {
      const rest = textTok.score_breakdown.filter((c) => normalizeHex(c.value) !== textSecHex);
      const primaryEntry = rest.find((c) => normalizeHex(c.value) === normalizeHex(textTok.value));
      const others = rest.filter((c) => c !== primaryEntry);
      textTok.score_breakdown = [
        ...(primaryEntry ? [primaryEntry] : []),
        { value: textSecHex, share: 0.25, score: 0.95, declared: true, sources: ["brand-advisor"], evidence: [], variants: [] },
        ...others,
      ];
    }
    upsertToken(session, "color.text_secondary", "color", textSecHex, nowIso);
    changes.push("visuals.colors.text_secondary");
  }

  const typoPatch = asRecord(visPatch.typography);
  if (typeof typoPatch.heading_font === "string" && typoPatch.heading_font.trim()) {
    upsertToken(session, "font.heading", "fontFamily", typoPatch.heading_font.trim(), nowIso);
    changes.push("visuals.typography.heading_font");
  }
  if (typeof typoPatch.body_font === "string" && typoPatch.body_font.trim()) {
    upsertToken(session, "font.body", "fontFamily", typoPatch.body_font.trim(), nowIso);
    changes.push("visuals.typography.body_font");
  }
  if (typeof typoPatch.mono_font === "string" && typoPatch.mono_font.trim()) {
    const mono = typoPatch.mono_font.trim();
    upsertToken(session, "font.mono", "fontFamily", mono, nowIso);
    enr.document_rules = appendUnique(enr.document_rules, `Use ${mono} for tabular metrics, SKUs, and technical code values.`);
    prov.document_rules = "confirmed";
    changes.push("visuals.typography.mono_font");
  }
  if (typoPatch.scale && typeof typoPatch.scale === "object" && !patch.rule_to_add) {
    const scaleEntries = Object.entries(asRecord(typoPatch.scale))
      .filter(([, v]) => typeof v === "string" && v.trim())
      .map(([k, v]) => `${k.toUpperCase()}=${String(v).trim()}`);
    if (scaleEntries.length) {
      addScopedRule(
        session,
        enr,
        prov,
        "document_rules",
        `Enforce confirmed typography scale: ${scaleEntries.join(", ")}.`,
        patch.preview_summary,
        recommendationId,
        nowIso,
        changes,
      );
    }
  }
  if (Array.isArray(typoPatch.typographic_rules)) {
    for (const r of asStringArray(typoPatch.typographic_rules)) {
      enr.document_rules = appendUnique(enr.document_rules, r);
      prov.document_rules = "confirmed";
    }
    if (asStringArray(typoPatch.typographic_rules).length) changes.push("visuals.typography.typographic_rules");
  }

  // 3. learned_preferences.* nested inside field_patches
  const lpPatch = asRecord(fields.learned_preferences);
  for (const scope of ["presentation_rules", "document_rules", "copywriting_rules", "visual_edit_rules"] as const) {
    for (const r of asStringArray(lpPatch[scope])) {
      addScopedRule(session, enr, prov, scope, r, patch.preview_summary, recommendationId, nowIso, changes);
    }
  }

  // 4. Direct rule_to_add + rule_scope
  if (typeof patch.rule_to_add === "string" && patch.rule_to_add.trim()) {
    const scope: RuleScope = isRuleScope(patch.rule_scope) ? patch.rule_scope : "presentation_rules";
    addScopedRule(session, enr, prov, scope, patch.rule_to_add, patch.preview_summary, recommendationId, nowIso, changes);
  }

  enr.provenance = prov;
  session.enrichment = enr;
  return [...new Set(changes)];
}

// ---------------------------------------------------------------------------
// POST /api/advise
// ---------------------------------------------------------------------------

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    sessionId?: string;
    action?: "advise" | "apply";
    focus_lenses?: string[];
    proposed_patch?: {
      field_patches?: Record<string, unknown>;
      rule_to_add?: string | null;
      rule_scope?: string;
      preview_summary?: string;
    };
    recommendation_id?: string;
  } | null;

  if (!body?.sessionId) return bad("sessionId is required", 400);
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);

  const action = body.action ?? "advise";
  if (action !== "advise" && action !== "apply") {
    return bad('action must be "advise" or "apply"', 400);
  }

  // ---- ACTION 1: advise (proxy to :8000/api/advisor/advise -> local fallback)
  if (action === "advise") {
    const validFocusLenses = Array.isArray(body.focus_lenses)
      ? body.focus_lenses.filter((l): l is AdvisorLens => ALL_ADVISOR_LENSES.includes(l as AdvisorLens))
      : undefined;

    const masterBrand = await buildMasterBrand(session);

    if (config.agentEngineUrl) {
      try {
        const upstream = await fetch(`${config.agentEngineUrl}/api/advisor/advise`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            brand: masterBrand,
            context_stage: "onboarding",
            ...(validFocusLenses?.length ? { focus_lenses: validFocusLenses } : {}),
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (upstream.ok) {
          const upstreamData = await upstream.json().catch(() => null);
          if (isValidReportShape(upstreamData)) {
            return json(upstreamData);
          }
        }
      } catch {
        // Agent Engine (:8000) is offline or timed out; continue to clean local fallback.
      }
    }

    const baseReport = buildDeterministicBrandAdvice(
      masterBrand as unknown as MasterBrandShape,
      validFocusLenses,
    );
    const activeLenses = validFocusLenses?.length ? validFocusLenses : [...ALL_ADVISOR_LENSES];
    const finalReport = await maybeEnrichFallbackWithGemini(baseReport, activeLenses);
    return json(finalReport);
  }

  // ---- ACTION 2: apply
  const rawPatch = body.proposed_patch;
  const hasFieldPatches = Boolean(rawPatch?.field_patches && Object.keys(rawPatch.field_patches).length > 0);
  const hasRule = Boolean(typeof rawPatch?.rule_to_add === "string" && rawPatch.rule_to_add.trim());
  if (!rawPatch || (!hasFieldPatches && !hasRule)) {
    return bad("proposed_patch with field_patches or rule_to_add is required for apply", 400);
  }

  const normalizedPatch: ProposedBrandPatch = {
    field_patches: rawPatch.field_patches ?? {},
    rule_to_add: rawPatch.rule_to_add ?? null,
    rule_scope: isRuleScope(rawPatch.rule_scope) ? rawPatch.rule_scope : "presentation_rules",
    preview_summary: rawPatch.preview_summary?.trim() || "Applied Brand Advisor recommendation.",
  };

  const nowIso = new Date().toISOString();
  const changes = applyProposedPatchToSession(session, normalizedPatch, body.recommendation_id ?? null, nowIso);
  session.rule_set_version += 1;

  const confirmationSentence = normalizedPatch.preview_summary
    ? `Applied Brand Advisor fix: ${normalizedPatch.preview_summary}`
    : `Applied Brand Advisor update (${changes.join(", ") || "brand profile"}).`;
  session.transcript.push({ who: "guide", text: confirmationSentence, at: nowIso });

  if (session.plan.length) await assignArchetypes(session);
  await saveSession(session);

  const [masterBrand, designSystems] = await Promise.all([
    buildMasterBrand(session),
    session.plan.length ? buildDesignSystems(session) : Promise.resolve(null),
  ]);

  notifyAgentEngine(masterBrand);

  if (session.company && process.env.ONBOARDING_MEMORY_FALLBACK !== "1") {
    try {
      const profile = buildProfile(session);
      await chSyncBrandOutputs({
        session,
        masterBrand: masterBrand as unknown as Record<string, unknown>,
        profile: profile as unknown as Record<string, unknown>,
        designSystems: designSystems as unknown as {
          index: Record<string, unknown>;
          documents: Record<string, Record<string, unknown>>;
        } | null,
      });
    } catch (err) {
      console.error("[advise] could not sync brand to ClickHouse:", err instanceof Error ? err.message : err);
    }
  }

  return json({
    session,
    say: [confirmationSentence],
    applied: true,
    recommendation_id: body.recommendation_id ?? null,
    changes_applied: changes,
    master_brand: masterBrand,
  });
}
