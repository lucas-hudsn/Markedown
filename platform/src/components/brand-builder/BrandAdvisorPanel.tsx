"use client";

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Compass,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { computeSixPillarReadiness, contrast, isHex } from "@/lib/brand";
import type { BrandV2Patch, MasterBrand } from "@/lib/types";

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;

type AdvisorLens =
  | "audience_fit"
  | "color_consistency"
  | "typography_hierarchy"
  | "voice_differentiation"
  | "cross_source_drift"
  | "strategic_completeness";

type RuleScope = "presentation_rules" | "visual_edit_rules" | "document_rules" | "copywriting_rules";

interface ProposedBrandPatch {
  field_patches: Record<string, unknown>;
  rule_to_add?: string | null;
  rule_scope?: RuleScope;
  preview_summary: string;
}

interface BrandAdviceRecommendation {
  id: string;
  severity: "critical" | "opportunity" | "strength";
  lens: AdvisorLens;
  title: string;
  diagnosis: string;
  audience_impact: string;
  proposed_patch?: ProposedBrandPatch | null;
  source: "deterministic" | "gemini_strategic" | "hybrid" | string;
}

interface LensScore {
  lens: AdvisorLens;
  label: string;
  score: number;
  status: "strong" | "needs_attention" | "critical";
  summary: string;
}

interface BrandAdviceReport {
  brand_id: string;
  brand_name: string;
  context_stage: string;
  overall_alignment_score: number;
  executive_summary: string;
  lens_scores: LensScore[];
  recommendations: BrandAdviceRecommendation[];
  design_md_score: number;
  model_used: string;
  generated_at: string;
}

interface Props {
  brand: MasterBrand;
  onSaveV2Patch: SaveV2Patch;
  onAsk: (q: string) => void;
}

const LENS_SHORT_LABEL: Record<AdvisorLens, string> = {
  audience_fit: "Audience Fit",
  color_consistency: "Color & WCAG",
  typography_hierarchy: "Typography",
  voice_differentiation: "Voice & Proof",
  cross_source_drift: "Cross-Source Drift",
  strategic_completeness: "Strategic Depth",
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
];

function scoreStatus(score: number): "strong" | "needs_attention" | "critical" {
  if (score >= 80) return "strong";
  if (score >= 55) return "needs_attention";
  return "critical";
}

function lensBarColor(status: LensScore["status"]): string {
  if (status === "strong") return "var(--color-accent-2-600)";
  if (status === "needs_attention") return "var(--color-accent)";
  return "var(--color-accent-700)";
}

/** Graceful local deterministic diagnostics when Agentic Engine (:8000) is offline (503). */
function runLocalBrandDiagnostics(brand: MasterBrand): BrandAdviceReport {
  const recs: BrandAdviceRecommendation[] = [];
  const id = brand.identity;
  const vis = brand.visuals;
  const ob = brand.onboarding;
  const readiness = computeSixPillarReadiness(brand);

  // 1. Audience Fit
  let audienceScore = 95;
  if (!id.target_audience?.trim()) {
    audienceScore -= 25;
    recs.push({
      id: "local-missing-icp",
      severity: "opportunity",
      lens: "audience_fit",
      title: "Define an explicit Target Audience (ICP)",
      diagnosis: "identity.target_audience is empty, forcing generated decks and offers to guess buyer seniority and industry.",
      audience_impact: "Headlines and value claims become generic instead of speaking to real procurement or product buyers.",
      proposed_patch: {
        field_patches: {
          identity: {
            target_audience: ob.sector?.category
              ? `${ob.sector.category} decision-makers, operations leads, and technical evaluators`
              : "B2B decision-makers and technical buyers in the core target sector",
          },
        },
        preview_summary: "Populate identity.target_audience with a sector-grounded buyer profile.",
      },
      source: "deterministic",
    });
  }
  if ((id.personas?.length ?? 0) === 0) {
    audienceScore -= 18;
    recs.push({
      id: "local-empty-personas",
      severity: "opportunity",
      lens: "audience_fit",
      title: "Add structured buyer personas (identity.personas)",
      diagnosis: `${id.name} defines 0 structured buyer personas, leaving buyer pain points and objections unmapped.`,
      audience_impact: "Presentations and proposals cannot proactively answer buyer objections without named personas.",
      proposed_patch: {
        field_patches: {
          identity: {
            personas: [
              {
                persona_id: "primary-economic-buyer",
                role_title: "Primary Economic Buyer / Head of Operations",
                company_profile: id.target_audience || "Core target mid-market and enterprise accounts",
                pain_points: ["High vendor switching risk and unverified delivery claims"],
                evaluation_metrics: ["Verifiable quality proof", "Predictable time-to-value"],
                objections: ["Can this partner prove repeatability before full rollout?"],
              },
            ],
          },
        },
        preview_summary: "Seed a starter buyer persona in identity.personas.",
      },
      source: "deterministic",
    });
  }

  // 2. Color & WCAG
  let colorScore = 96;
  const c = vis.colors;
  if (isHex(c.text_primary) && isHex(c.background)) {
    const ratio = contrast(c.text_primary, c.background);
    if (ratio < 4.5) {
      colorScore -= 32;
      recs.push({
        id: "local-wcag-body-contrast",
        severity: "critical",
        lens: "color_consistency",
        title: `Body text contrast (${ratio.toFixed(2)}:1) fails WCAG 2.2 AA`,
        diagnosis: `text_primary (${c.text_primary}) on background (${c.background}) measures ${ratio.toFixed(2)}:1, below the 4.5:1 AA minimum.`,
        audience_impact: "Dense proposals, slides, and invoices become tiring to read on projectors and mobile displays.",
        proposed_patch: {
          field_patches: { visuals: { colors: { text_primary: "#1F2933" } } },
          rule_to_add: "Maintain >= 4.5:1 WCAG AA contrast for all body text against light canvas backgrounds.",
          rule_scope: "presentation_rules",
          preview_summary: "Darken visuals.colors.text_primary to #1F2933 and record WCAG contrast rule.",
        },
        source: "deterministic",
      });
    } else {
      recs.push({
        id: "local-wcag-body-strong",
        severity: "strength",
        lens: "color_consistency",
        title: `Primary text contrast passes WCAG ${ratio >= 7 ? "AAA" : "AA"} (${ratio.toFixed(2)}:1)`,
        diagnosis: `text_primary (${c.text_primary}) on background (${c.background}) delivers crisp legibility across decks and documents.`,
        audience_impact: "Ensures effortless scanning in boardrooms, printed PDFs, and web portals.",
        source: "deterministic",
      });
    }
  } else {
    colorScore -= 24;
  }

  const avoidHexSet = new Set(ob.avoid.colors.map((x) => x.trim().toLowerCase()));
  const collidingRole = Object.entries(c).find(([, hex]) => hex && avoidHexSet.has(hex.trim().toLowerCase()));
  if (collidingRole) {
    colorScore -= 28;
    recs.push({
      id: "local-avoid-color-conflict",
      severity: "critical",
      lens: "color_consistency",
      title: `Active color role "${collidingRole[0]}" conflicts with Avoid list`,
      diagnosis: `visuals.colors.${collidingRole[0]} (${collidingRole[1]}) is also listed inside onboarding.avoid.colors.`,
      audience_impact: "Generators receive contradictory instructions, leading to off-brand color drift across outputs.",
      source: "deterministic",
    });
  }

  if (isHex(c.accent) && isHex(c.background) && contrast(c.accent, c.background) < 3 && (vis.color_system?.color_rationing_rules?.length ?? 0) === 0) {
    colorScore -= 14;
    recs.push({
      id: "local-accent-rationing",
      severity: "opportunity",
      lens: "color_consistency",
      title: "Add accent color rationing rule for low-contrast highlight",
      diagnosis: `Accent (${c.accent}) on background (${c.background}) has ${contrast(c.accent, c.background).toFixed(2)}:1 contrast and lacks an explicit rationing rule.`,
      audience_impact: "Prevents agents from using light/bright accents as illegible text on light backgrounds.",
      proposed_patch: {
        field_patches: {
          visuals: {
            color_system: {
              color_rationing_rules: [
                `Ration accent (${c.accent}) to at most one focal element per slide/page and always pair with dark text (${c.text_primary || "#1F2933"}).`,
              ],
            },
          },
        },
        rule_to_add: `Ration accent (${c.accent}) to at most one focal callout per slide and never set body text in accent color.`,
        rule_scope: "presentation_rules",
        preview_summary: "Add accent rationing rule to color_system and presentation_rules.",
      },
      source: "deterministic",
    });
  }

  // 3. Typography
  let typoScore = 94;
  const avoidFonts = new Set(ob.avoid.fonts.map((f) => f.trim().toLowerCase()));
  const t = vis.typography;
  if ((t.heading_font && avoidFonts.has(t.heading_font.toLowerCase())) || (t.body_font && avoidFonts.has(t.body_font.toLowerCase()))) {
    typoScore -= 30;
    recs.push({
      id: "local-avoid-font-conflict",
      severity: "critical",
      lens: "typography_hierarchy",
      title: "Active typography conflicts with Avoid fonts list",
      diagnosis: `One of your active fonts (${t.heading_font ?? "—"} / ${t.body_font ?? "—"}) appears in onboarding.avoid.fonts.`,
      audience_impact: "Creates instant visual drift against stakeholder-rejected typography.",
      source: "deterministic",
    });
  }
  if (!t.mono_font) {
    typoScore -= 12;
    recs.push({
      id: "local-missing-mono",
      severity: "opportunity",
      lens: "typography_hierarchy",
      title: "Configure a dedicated monospace font for tabular specs",
      diagnosis: "visuals.typography.mono_font is not configured.",
      audience_impact: "Pricing tables, KPI deltas, SKUs, and tolerances align far cleaner in tabular monospace.",
      proposed_patch: {
        field_patches: { visuals: { typography: { mono_font: "JetBrains Mono" } } },
        preview_summary: "Set visuals.typography.mono_font to JetBrains Mono.",
      },
      source: "deterministic",
    });
  }

  // 4. Voice & Proof
  let voiceScore = 92;
  const copyCorpus = [
    id.tagline ?? "",
    id.mission ?? "",
    ...(id.messaging_pillars ?? []).map((p) => `${p.title} ${p.value_claim}`),
  ]
    .join(" ")
    .toLowerCase();
  const clichéHits = HYPE_CLICHES.filter((w) => copyCorpus.includes(w));
  if (clichéHits.length > 0) {
    voiceScore -= Math.min(28, clichéHits.length * 10);
    recs.push({
      id: "local-hype-cliches",
      severity: "critical",
      lens: "voice_differentiation",
      title: `Detected generic marketing clichés (${clichéHits.slice(0, 3).join(", ")})`,
      diagnosis: `Brand copy contains generic buzzwords (${clichéHits.join(", ")}) that dilute differentiation.`,
      audience_impact: "Sophisticated buyers discount vague superlatives compared to verifiable metrics and concrete proof.",
      proposed_patch: {
        field_patches: {
          identity: {
            voice_profile: {
              ...(id.voice_profile ?? {
                formality: 3,
                technicality: 3,
                boldness: 3,
                warmth: 3,
                preferred_vocabulary: [],
                banned_phrases: [],
                grammar_and_mechanics: [],
                sample_rewrites: [],
              }),
              banned_phrases: [...new Set([...(id.voice_profile?.banned_phrases ?? []), ...clichéHits])],
            },
          },
        },
        rule_to_add: `Replace generic clichés (${clichéHits.slice(0, 4).join(", ")}) with concrete metrics and verifiable proof points.`,
        rule_scope: "copywriting_rules",
        preview_summary: `Ban ${clichéHits.length} cliché term(s) in voice_profile and copywriting_rules.`,
      },
      source: "deterministic",
    });
  }
  if ((id.messaging_pillars?.length ?? 0) < 2) {
    voiceScore -= 20;
    recs.push({
      id: "local-few-pillars",
      severity: "opportunity",
      lens: "voice_differentiation",
      title: "Add proof-backed messaging pillars",
      diagnosis: `Only ${id.messaging_pillars?.length ?? 0} messaging pillar(s) defined in identity.messaging_pillars.`,
      audience_impact: "Gives slide decks and sales sheets repeatable value claims backed by verifiable metrics.",
      source: "deterministic",
    });
  }

  // 5. Cross-source drift
  const missingCount = Object.values(ob.field_status).filter((s) => s === "not_found").length;
  const driftScore = Math.max(40, 100 - missingCount * 7 - (ob.sources.length === 0 ? 18 : 0));

  // 6. Strategic Depth
  const v2Signals = [
    Boolean(id.company_profile?.legal_name),
    Boolean(id.legal?.vat_id || id.legal?.street_address),
    Boolean(vis.color_system?.swatches?.length),
    Boolean(vis.spatial_and_surface),
    Boolean(vis.grammar),
    Boolean(id.locale_profile?.locale_code),
  ];
  const v2Present = v2Signals.filter(Boolean).length;
  const strategicScore = Math.round((v2Present / v2Signals.length) * 100);
  if (v2Present < 4) {
    recs.push({
      id: "local-v2-depth",
      severity: "opportunity",
      lens: "strategic_completeness",
      title: `Enrich v2 brand studio modules (${v2Present}/${v2Signals.length} populated)`,
      diagnosis: "Several markedown.brand/v2.0 strategic sections (company profile, legal imprint, spatial grammar, or locale) are still empty.",
      audience_impact: "Completing v2 metadata unlocks automated DIN/A4 legal footers, visual grammar consistency, and sharper Copilot copy.",
      source: "deterministic",
    });
  }

  const lens_scores: LensScore[] = [
    {
      lens: "audience_fit",
      label: LENS_SHORT_LABEL.audience_fit,
      score: Math.max(0, Math.min(100, audienceScore)),
      status: scoreStatus(audienceScore),
      summary: id.personas?.length ? `${id.personas.length} persona(s) aligned to ICP.` : "ICP or buyer personas need detail.",
    },
    {
      lens: "color_consistency",
      label: LENS_SHORT_LABEL.color_consistency,
      score: Math.max(0, Math.min(100, colorScore)),
      status: scoreStatus(colorScore),
      summary: colorScore >= 80 ? "WCAG contrast & color roles healthy." : "Address WCAG contrast or avoid-list collision.",
    },
    {
      lens: "typography_hierarchy",
      label: LENS_SHORT_LABEL.typography_hierarchy,
      score: Math.max(0, Math.min(100, typoScore)),
      status: scoreStatus(typoScore),
      summary: `${t.heading_font ?? "Heading?"} / ${t.body_font ?? "Body?"} / ${t.mono_font ?? "No mono"}`,
    },
    {
      lens: "voice_differentiation",
      label: LENS_SHORT_LABEL.voice_differentiation,
      score: Math.max(0, Math.min(100, voiceScore)),
      status: scoreStatus(voiceScore),
      summary: clichéHits.length ? `${clichéHits.length} cliché(s) flagged.` : `${id.messaging_pillars?.length ?? 0} messaging pillar(s) defined.`,
    },
    {
      lens: "cross_source_drift",
      label: LENS_SHORT_LABEL.cross_source_drift,
      score: driftScore,
      status: scoreStatus(driftScore),
      summary: `${ob.sources.length} source(s) · ${missingCount} missing field(s).`,
    },
    {
      lens: "strategic_completeness",
      label: LENS_SHORT_LABEL.strategic_completeness,
      score: strategicScore,
      status: scoreStatus(strategicScore),
      summary: `${v2Present} of ${v2Signals.length} v2 strategic modules populated.`,
    },
  ];

  const overall = Math.round(lens_scores.reduce((acc, l) => acc + l.score, 0) / lens_scores.length);
  const critCount = recs.filter((r) => r.severity === "critical").length;

  return {
    brand_id: brand.brand_id,
    brand_name: id.name,
    context_stage: "platform",
    overall_alignment_score: overall,
    executive_summary:
      critCount > 0
        ? `${id.name} scores ${overall}/100 with ${critCount} critical alignment issue${critCount > 1 ? "s" : ""} detected locally. Resolve critical fixes first to protect WCAG legibility and audience credibility.`
        : `${id.name} scores ${overall}/100 across six diagnostic lenses (${readiness.overall_score}% 6-pillar readiness). No critical blockers found — prioritize the top strategic opportunities below.`,
    lens_scores,
    recommendations: recs.sort((a, b) => {
      const rank = { critical: 0, opportunity: 1, strength: 2 };
      return rank[a.severity] - rank[b.severity];
    }),
    design_md_score: overall,
    model_used: "local-deterministic-fallback",
    generated_at: new Date().toISOString(),
  };
}

function buildV2PatchFromProposed(brand: MasterBrand, patch: ProposedBrandPatch): BrandV2Patch {
  const out = structuredClone(patch.field_patches ?? {}) as BrandV2Patch;
  if (patch.rule_to_add?.trim()) {
    const scope: RuleScope = patch.rule_scope ?? "presentation_rules";
    const existing = [...(brand.learned_preferences[scope] ?? [])];
    const rule = patch.rule_to_add.trim();
    if (!existing.includes(rule)) existing.push(rule);
    out.learned_preferences = {
      ...(out.learned_preferences ?? {}),
      [scope]: existing,
    };
  }
  return out;
}

export function BrandAdvisorPanel({ brand, onSaveV2Patch, onAsk }: Props) {
  const [report, setReport] = useState<BrandAdviceReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [deepLoading, setDeepLoading] = useState(false);
  const [engineMode, setEngineMode] = useState<"live" | "fallback">("live");
  const [severityFilter, setSeverityFilter] = useState<"all" | "critical" | "opportunity" | "strength">("all");
  const [lensFilter, setLensFilter] = useState<AdvisorLens | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [appliedIds, setAppliedIds] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);

  const showToast = (text: string, err = false) => {
    setToast({ text, err });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3200);
  };

  const runAdvisor = useCallback(
    async (targetBrand: MasterBrand, useLlm: boolean) => {
      if (useLlm) setDeepLoading(true);
      else setLoading(true);
      try {
        const res = await fetch("/api/engine/api/advisor/advise", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            brand: targetBrand,
            context_stage: "platform",
            use_llm: useLlm,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as BrandAdviceReport;
          setReport(data);
          setEngineMode("live");
          if (useLlm) showToast(`Deep Gemini critique completed (${data.model_used})`);
          return;
        }
        // 503 or offline engine -> graceful local deterministic fallback
        setReport(runLocalBrandDiagnostics(targetBrand));
        setEngineMode("fallback");
        if (useLlm) showToast("Engine (:8000) offline — showing local deterministic diagnostics.", true);
      } catch {
        setReport(runLocalBrandDiagnostics(targetBrand));
        setEngineMode("fallback");
        if (useLlm) showToast("Engine (:8000) offline — showing local deterministic diagnostics.", true);
      } finally {
        setLoading(false);
        setDeepLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    setAppliedIds({});
    void runAdvisor(brand, false);
    // Re-run automatically when switching active brand
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brand.brand_id]);

  const applyRecommendation = async (rec: BrandAdviceRecommendation) => {
    if (!rec.proposed_patch) return;
    setApplyingId(rec.id);
    const v2Patch = buildV2PatchFromProposed(brand, rec.proposed_patch);
    const saved = await onSaveV2Patch(
      v2Patch,
      `Brand Advisor applied: ${rec.title}`,
      "Brand Advisor",
    );
    setApplyingId(null);
    if (saved) {
      setAppliedIds((prev) => ({ ...prev, [rec.id]: true }));
      showToast(`Applied fix: ${rec.title}`);
      void runAdvisor(saved, false);
    } else {
      showToast("Failed to save Brand Advisor patch.", true);
    }
  };

  const counts = useMemo(() => {
    const list = report?.recommendations ?? [];
    return {
      all: list.length,
      critical: list.filter((r) => r.severity === "critical").length,
      opportunity: list.filter((r) => r.severity === "opportunity").length,
      strength: list.filter((r) => r.severity === "strength").length,
    };
  }, [report]);

  const filteredRecs = useMemo(() => {
    const list = report?.recommendations ?? [];
    return list.filter((r) => {
      if (severityFilter !== "all" && r.severity !== severityFilter) return false;
      if (lensFilter && r.lens !== lensFilter) return false;
      return true;
    });
  }, [report, severityFilter, lensFilter]);

  const overallScore = report?.overall_alignment_score ?? 0;
  const radius = 26;
  const circ = 2 * Math.PI * radius;
  const dashOffset = circ - (overallScore / 100) * circ;
  const ringColor =
    overallScore >= 80
      ? "var(--color-accent-2-600)"
      : overallScore >= 55
        ? "var(--color-accent)"
        : "var(--color-accent-700)";

  return (
    <div className="bb-stack">
      {toast && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <span className={`bb-toast ${toast.err ? "bb-toast-err" : ""}`}>
            <Check size={12} /> {toast.text}
          </span>
        </div>
      )}

      {/* Executive Summary Banner */}
      <section className="panel">
        <div className="bb-readiness-top">
          <div className="bb-ring-wrap" style={{ width: 64, height: 64 }}>
            <svg width="64" height="64" viewBox="0 0 64 64" className="bb-ring-svg">
              <circle cx="32" cy="32" r={radius} fill="none" stroke="var(--color-neutral-300)" strokeWidth="6" />
              <circle
                cx="32"
                cy="32"
                r={radius}
                fill="none"
                stroke={ringColor}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={circ}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <span className="bb-ring-val" style={{ fontSize: 16 }}>
              {loading && !report ? "…" : overallScore}
            </span>
          </div>

          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Compass size={16} />
              <span className="panel-title">Brand Advisor Diagnostics</span>
              {engineMode === "live" ? (
                <span className="tag tag-accent-2">Engine (:8000) · {report?.model_used ?? "ready"}</span>
              ) : (
                <span className="tag tag-neutral">Local Deterministic Audit</span>
              )}
              {report && (
                <span className="tag tag-neutral mono">DESIGN.md {report.design_md_score}/100</span>
              )}
            </div>
            <p style={{ marginTop: 6, fontSize: 13.5, color: "var(--color-neutral-800)", lineHeight: 1.5 }}>
              {report?.executive_summary ?? "Running 6-lens brand alignment diagnostics…"}
            </p>
          </div>

          <div className="bb-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading || deepLoading}
              onClick={() => void runAdvisor(brand, false)}
            >
              <RefreshCw size={13} /> {loading ? "Auditing…" : "Re-audit"}
            </button>
            <button
              type="button"
              className="btn btn-dark btn-sm"
              disabled={loading || deepLoading}
              onClick={() => void runAdvisor(brand, true)}
            >
              <Sparkles size={13} /> {deepLoading ? "Running Gemini…" : "Deep Gemini Critique"}
            </button>
          </div>
        </div>

        {/* 6-Lens Score Grid */}
        {report && (
          <div className="bb-lens-grid" style={{ marginTop: 6 }}>
            {report.lens_scores.map((lens) => {
              const active = lensFilter === lens.lens;
              const barColor = lensBarColor(lens.status);
              return (
                <button
                  key={lens.lens}
                  type="button"
                  className="plain bb-lens-card"
                  data-active={active}
                  onClick={() => setLensFilter(active ? null : lens.lens)}
                >
                  <div className="bb-pillar-top">
                    <span className="bb-pillar-title">{LENS_SHORT_LABEL[lens.lens] ?? lens.label}</span>
                    <span className="bb-pillar-score" style={{ color: barColor }}>
                      {lens.score}
                    </span>
                  </div>
                  <div className="bb-meter">
                    <span style={{ width: `${lens.score}%`, background: barColor }} />
                  </div>
                  <div className="bb-pillar-hint">{lens.summary}</div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Filterable Recommendations */}
      <section className="panel">
        <div className="bb-section-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="panel-title">Actionable Recommendations</span>
            <div className="seg" role="radiogroup" aria-label="Filter recommendations by severity">
              {(
                [
                  ["all", `All (${counts.all})`],
                  ["critical", `Critical (${counts.critical})`],
                  ["opportunity", `Opportunity (${counts.opportunity})`],
                  ["strength", `Strength (${counts.strength})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  className="plain seg-opt"
                  style={{ fontSize: 12, padding: "5px 12px" }}
                  aria-checked={severityFilter === key}
                  onClick={() => setSeverityFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            {lensFilter && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setLensFilter(null)}
              >
                Lens: {LENS_SHORT_LABEL[lensFilter]} ×
              </button>
            )}
          </div>
        </div>

        {filteredRecs.length > 0 ? (
          <div className="bb-stack" style={{ gap: 12 }}>
            {filteredRecs.map((rec) => {
              const applied = Boolean(appliedIds[rec.id]);
              const applying = applyingId === rec.id;
              return (
                <article className="bb-rec-card" data-severity={rec.severity} key={rec.id}>
                  <div className="bb-card-head">
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        {rec.severity === "critical" ? (
                          <span className="tag tag-accent" style={{ gap: 4 }}>
                            <AlertTriangle size={11} /> Critical
                          </span>
                        ) : rec.severity === "strength" ? (
                          <span className="tag tag-accent-2" style={{ gap: 4 }}>
                            <CheckCircle2 size={11} /> Strength
                          </span>
                        ) : (
                          <span className="tag tag-outline">Opportunity</span>
                        )}
                        <span className="tag tag-neutral">{LENS_SHORT_LABEL[rec.lens] ?? rec.lens}</span>
                        <span className="tag tag-neutral" style={{ opacity: 0.8 }}>
                          {rec.source === "gemini_strategic"
                            ? "Gemini Strategic"
                            : rec.source === "hybrid"
                              ? "Hybrid"
                              : "Deterministic"}
                        </span>
                      </div>
                      <div className="bb-card-title">{rec.title}</div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        onAsk(
                          `Discuss this Brand Advisor finding for ${brand.identity.name}: "${rec.title}". Diagnosis: ${rec.diagnosis} Audience impact: ${rec.audience_impact}. Help me evaluate trade-offs or refine the fix.`,
                        )
                      }
                    >
                      <MessageSquare size={12} /> Discuss in Copilot
                    </button>
                  </div>

                  <p style={{ fontSize: 13, color: "var(--color-neutral-800)", lineHeight: 1.5 }}>{rec.diagnosis}</p>
                  <div style={{ fontSize: 12.5, color: "var(--color-neutral-700)" }}>
                    <b>Audience impact:</b> {rec.audience_impact}
                  </div>

                  {rec.proposed_patch && (
                    <div className="bb-patch-box">
                      <div style={{ flex: 1, minWidth: 200 }}>
                        <div className="eyebrow" style={{ marginBottom: 2 }}>
                          Proposed 1-click patch
                        </div>
                        <div style={{ fontSize: 12.5 }}>{rec.proposed_patch.preview_summary}</div>
                      </div>
                      <button
                        type="button"
                        className={`btn btn-sm ${applied ? "btn-secondary" : "btn-dark"}`}
                        disabled={applied || applying}
                        onClick={() => void applyRecommendation(rec)}
                      >
                        {applied ? (
                          <>
                            <Check size={12} /> Applied
                          </>
                        ) : applying ? (
                          "Applying…"
                        ) : (
                          <>
                            <Wrench size={12} /> Apply Fix
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="bb-empty">
            <span>No recommendations match the current filter.</span>
            {(severityFilter !== "all" || lensFilter) && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setSeverityFilter("all");
                  setLensFilter(null);
                }}
              >
                Reset filters
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
