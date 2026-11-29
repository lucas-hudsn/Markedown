"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@/lib/types";

type AdvisorLens =
  | "audience_fit"
  | "color_consistency"
  | "typography_hierarchy"
  | "voice_differentiation"
  | "cross_source_drift"
  | "strategic_completeness";

type Severity = "critical" | "opportunity" | "strength";

type ProposedBrandPatch = {
  field_patches?: Record<string, unknown>;
  rule_to_add?: string | null;
  rule_scope?: string;
  preview_summary: string;
};

type BrandAdviceRecommendation = {
  id: string;
  severity: Severity;
  lens: AdvisorLens;
  title: string;
  diagnosis: string;
  audience_impact: string;
  proposed_patch?: ProposedBrandPatch | null;
  source?: "deterministic" | "gemini_strategic" | "hybrid";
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
  context_stage: string;
  overall_alignment_score: number;
  executive_summary: string;
  lens_scores: LensScore[];
  recommendations: BrandAdviceRecommendation[];
  design_md_score: number;
  model_used: string;
  generated_at: string;
};

const LENS_SHORT_LABELS: Record<AdvisorLens, string> = {
  audience_fit: "Audience Fit",
  color_consistency: "Color & WCAG",
  typography_hierarchy: "Typography",
  voice_differentiation: "Voice & Proof",
  cross_source_drift: "Cross-Source Drift",
  strategic_completeness: "Strategic Depth",
};

const LENS_STATUS_LABELS: Record<LensScore["status"], string> = {
  strong: "strong",
  needs_attention: "needs attention",
  critical: "critical",
};

const SEVERITY_FILTER_LABELS: Record<Severity, string> = {
  critical: "Critical",
  opportunity: "Opportunities",
  strength: "Strengths",
};

function hasExecutablePatch(patch: ProposedBrandPatch | null | undefined): patch is ProposedBrandPatch {
  if (!patch) return false;
  const hasFields = Boolean(patch.field_patches && Object.keys(patch.field_patches).length > 0);
  const hasRule = Boolean(typeof patch.rule_to_add === "string" && patch.rule_to_add.trim());
  return hasFields || hasRule;
}

function modelChipLabel(modelUsed: string): string {
  if (/gemini/i.test(modelUsed)) return "BrandAdvisor · Gemini";
  return "BrandAdvisor · Deterministic";
}

function scoreTone(score: number): "ok" | "warn" | "bad" {
  if (score >= 80) return "ok";
  if (score >= 55) return "warn";
  return "bad";
}

export function AdvisorCard(props: {
  session: Session;
  busy: boolean;
  onSessionChange?: (session: Session, say?: string[]) => void;
  onSessionUpdate?: (session: Session, say?: string[]) => void;
}) {
  const { session, busy, onSessionChange, onSessionUpdate } = props;
  const notifyUpdate = onSessionChange ?? onSessionUpdate;

  const [report, setReport] = useState<BrandAdviceReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [appliedIds, setAppliedIds] = useState<Set<string>>(() => new Set());
  const [autoRun, setAutoRun] = useState(true);
  const [severityFilter, setSeverityFilter] = useState<"all" | Severity>("all");
  const [lensFilter, setLensFilter] = useState<AdvisorLens | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const lastSessionIdRef = useRef<string>(session.id);

  // Reset applied state if the user switches to a different onboarding session
  useEffect(() => {
    if (lastSessionIdRef.current !== session.id) {
      lastSessionIdRef.current = session.id;
      setReport(null);
      setAppliedIds(new Set());
      setLensFilter(null);
      setSeverityFilter("all");
      setError(null);
      setFeedback(null);
    }
  }, [session.id]);

  const runAnalysis = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/advise", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: session.id, action: "advise" }),
          signal,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? res.statusText);
        setReport(data as BrandAdviceReport);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [session.id],
  );

  // Optional auto-run when session tokens or rule_set_version evolve
  useEffect(() => {
    if (!autoRun) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      void runAnalysis(ctrl.signal);
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [autoRun, session.id, session.rule_set_version, session.tokens.length, runAnalysis]);

  const applyRecommendation = async (rec: BrandAdviceRecommendation) => {
    if (!hasExecutablePatch(rec.proposed_patch)) return;
    setApplyingId(rec.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/advise", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: session.id,
          action: "apply",
          recommendation_id: rec.id,
          proposed_patch: rec.proposed_patch,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      setAppliedIds((prev) => {
        const next = new Set(prev);
        next.add(rec.id);
        return next;
      });
      if (data.session && notifyUpdate) {
        notifyUpdate(data.session as Session, Array.isArray(data.say) ? (data.say as string[]) : undefined);
      }
      if (Array.isArray(data.say) && data.say[0]) {
        setFeedback(String(data.say[0]));
      }
      // Refresh advisor scores immediately if autoRun is off (when autoRun is on, rule_set_version bump triggers refresh)
      if (!autoRun) {
        void runAnalysis();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplyingId(null);
    }
  };

  const disabled = busy || loading || applyingId !== null;
  const recs = report?.recommendations ?? [];
  const criticalCount = recs.filter((r) => r.severity === "critical").length;
  const opportunityCount = recs.filter((r) => r.severity === "opportunity").length;
  const strengthCount = recs.filter((r) => r.severity === "strength").length;

  const filteredRecs = recs.filter((r) => {
    if (severityFilter !== "all" && r.severity !== severityFilter) return false;
    if (lensFilter && r.lens !== lensFilter) return false;
    return true;
  });

  const overallTone = report ? scoreTone(report.overall_alignment_score) : null;

  return (
    <section className={`card advisor-card ${criticalCount > 0 ? "now" : "past"}`}>
      <header>
        <span className="num" aria-hidden>
          ✦
        </span>
        <h2>Brand Advisor Insights</h2>
        <div className="card-aside advisor-head-meta">
          {report ? (
            <>
              <span className={`advisor-model-chip ${/gemini/i.test(report.model_used) ? "gemini" : ""}`} title={`Model: ${report.model_used}`}>
                {modelChipLabel(report.model_used)}
              </span>
              <span className={`advisor-score ${overallTone}`}>
                {report.overall_alignment_score}/100
              </span>
            </>
          ) : (
            <span className="count">6-lens creative director</span>
          )}
        </div>
      </header>

      <div className="advisor-controls">
        <button type="button" className="primary" disabled={disabled} onClick={() => void runAnalysis()}>
          {loading ? "Analyzing brand alignment…" : report ? "Re-analyze Brand Alignment" : "Analyze Brand Alignment"}
        </button>
        <label className="switch small">
          <input type="checkbox" checked={autoRun} onChange={(e) => setAutoRun(e.target.checked)} />
          <span>Auto-analyze</span>
        </label>
      </div>

      <div role="alert" aria-atomic="true">
        {error && (
          <div className="alert" style={{ marginTop: 12, marginBottom: 0 }}>
            {error}
          </div>
        )}
      </div>
      <div role="status" aria-live="polite" aria-atomic="true">
        {feedback && (
          <p className="note" style={{ marginTop: 10 }}>
            {feedback}
          </p>
        )}
      </div>

      {!report && !loading && (
        <p className="hint">
          Run the 6-lens Brand Advisor to audit WCAG contrast, rejected-token drift, typography scale, cliché copy, and audience fit while you onboard.
        </p>
      )}

      {report && (
        <>
          <div className="advisor-summary">
            <p>{report.executive_summary}</p>
            <span className="count">DESIGN.md {report.design_md_score}/100</span>
          </div>

          <div className="advisor-lenses" role="group" aria-label="Brand advisor diagnostic lenses">
            {report.lens_scores.map((ls) => {
              const active = lensFilter === ls.lens;
              const shortLabel = LENS_SHORT_LABELS[ls.lens] ?? ls.label;
              const statusLabel = LENS_STATUS_LABELS[ls.status];
              return (
                <button
                  key={ls.lens}
                  type="button"
                  className={`advisor-lens ${ls.status} ${active ? "active" : ""}`}
                  title={ls.summary}
                  aria-pressed={active}
                  aria-label={`${shortLabel}: score ${ls.score} out of 100, status ${statusLabel}${active ? " (filter active)" : ""}`}
                  onClick={() => setLensFilter((prev) => (prev === ls.lens ? null : ls.lens))}
                >
                  <span>{shortLabel}</span>
                  <b aria-hidden="true">{ls.score}</b>
                </button>
              );
            })}
          </div>

          <div className="advisor-filters" role="group" aria-label="Filter recommendations by severity">
            {(
              [
                ["all", `All (${recs.length})`],
                ["critical", `Critical (${criticalCount})`],
                ["opportunity", `Opportunities (${opportunityCount})`],
                ["strength", `Strengths (${strengthCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={severityFilter === key}
                className={`advisor-filter ${key} ${severityFilter === key ? "active" : ""}`}
                onClick={() => setSeverityFilter(key)}
              >
                {label}
              </button>
            ))}
            {lensFilter && (
              <button type="button" className="link" style={{ marginLeft: "auto", fontSize: 12.5 }} onClick={() => setLensFilter(null)}>
                Clear lens filter
              </button>
            )}
          </div>

          <div className="advisor-recs">
            {filteredRecs.length === 0 && (
              <div className="advisor-empty" role="status" aria-live="polite">
                {recs.length > 0 ? (
                  <>
                    <p>
                      No insights match{" "}
                      <strong>
                        {[
                          severityFilter !== "all" ? SEVERITY_FILTER_LABELS[severityFilter] : null,
                          lensFilter ? LENS_SHORT_LABELS[lensFilter] : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "the active filter"}
                      </strong>
                      . {recs.length} total {recs.length === 1 ? "insight is" : "insights are"} available across all lenses.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSeverityFilter("all");
                        setLensFilter(null);
                      }}
                    >
                      Show all insights
                    </button>
                  </>
                ) : (
                  <p>No advisor recommendations were generated for this session yet.</p>
                )}
              </div>
            )}
            {filteredRecs.map((rec) => {
              const canApply = hasExecutablePatch(rec.proposed_patch);
              const isApplied = appliedIds.has(rec.id);
              const isApplying = applyingId === rec.id;
              return (
                <article key={rec.id} className={`advisor-rec ${rec.severity}`}>
                  <div className="advisor-rec-top">
                    <span className={`advisor-sev ${rec.severity}`}>{rec.severity}</span>
                    <span className="advisor-lens-tag">{LENS_SHORT_LABELS[rec.lens] ?? rec.lens}</span>
                    {rec.source === "gemini_strategic" && <span className="advisor-lens-tag gemini">Gemini</span>}
                    {isApplied && <span className="advisor-applied-badge">Applied ✓</span>}
                  </div>
                  <h3 className="advisor-rec-title">{rec.title}</h3>
                  <p className="advisor-rec-body">{rec.diagnosis}</p>
                  <p className="advisor-rec-impact">
                    <strong>Audience impact:</strong> {rec.audience_impact}
                  </p>
                  {canApply && rec.proposed_patch && (
                    <div className="advisor-patch">
                      <span className="advisor-patch-preview">{rec.proposed_patch.preview_summary}</span>
                      {isApplied ? (
                        <span className="advisor-applied-badge">Applied ✓</span>
                      ) : (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => void applyRecommendation(rec)}
                        >
                          {isApplying ? "Applying…" : "Apply Fix"}
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
