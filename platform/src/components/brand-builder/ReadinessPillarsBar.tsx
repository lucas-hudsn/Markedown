"use client";

import { CheckCircle2, Compass, MessageSquarePlus, ShieldAlert, Sparkles } from "lucide-react";
import { useMemo } from "react";
import {
  buildGuidedInterviewQueue,
  computeLiveReadiness,
  GUIDED_INTERVIEW_EVENT,
  queuePendingGuidedInterview,
} from "@/lib/copilot";
import type { CompletenessPillar, MasterBrand } from "@/lib/types";

export type BrandKitTabId =
  | "core"
  | "strategy"
  | "voice"
  | "company"
  | "colors"
  | "spatial"
  | "advisor"
  | "rules";

interface PillarMeta {
  shortLabel: string;
  targetTab: BrandKitTabId;
}

export const PILLAR_META: Record<string, PillarMeta> = {
  core_identity: { shortLabel: "Core Identity & Legal", targetTab: "company" },
  target_market_icp: { shortLabel: "Target Market & ICP", targetTab: "strategy" },
  visual_accessibility: { shortLabel: "Color System & WCAG", targetTab: "colors" },
  typography_hierarchy: { shortLabel: "Typography & Grid", targetTab: "spatial" },
  voice_messaging_proofs: { shortLabel: "Voice & Proof Pillars", targetTab: "voice" },
  guardrails_constraints: { shortLabel: "Guardrails & Constraints", targetTab: "rules" },
};

const SCENARIO_LABEL: Record<string, string> = {
  A_ugly_or_thin_web: "Thin Web Evidence",
  B_unstructured_pdfs: "PDF Source Extraction",
  C_zero_assets: "Greenfield Brand",
  D_complete_brand: "Complete Brand System",
};

interface Props {
  brand: MasterBrand;
  onSelectTab: (tab: BrandKitTabId) => void;
  onAsk: (q: string) => void;
}

function statusColor(status: CompletenessPillar["status"]): string {
  if (status === "strong") return "var(--color-accent-2-600)";
  if (status === "needs_refinement") return "var(--color-accent)";
  return "var(--color-accent-700)";
}

function buildPillarPrompt(brand: MasterBrand, pillar: CompletenessPillar, shortLabel: string): string {
  const gaps = pillar.missing_signals.slice(0, 4).join("; ");
  const questions = pillar.recommended_questions.slice(0, 2).join(" ");
  return [
    `Help me strengthen "${shortLabel}" for ${brand.identity.name} (currently ${pillar.score}/100).`,
    gaps ? `Missing signals: ${gaps}.` : "",
    questions ? `Key questions to address: ${questions}` : "",
    `Propose concrete, on-brand v2 values grounded in our existing brand profile and save them directly to master_brand.json.`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function ReadinessPillarsBar({ brand, onSelectTab, onAsk }: Props) {
  const readiness = useMemo(() => computeLiveReadiness(brand), [brand]);
  const interviewQueue = useMemo(() => buildGuidedInterviewQueue(brand), [brand]);
  const radius = 24;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (readiness.overall_score / 100) * circumference;
  const ringStroke =
    readiness.overall_score >= 80
      ? "var(--color-accent-2-600)"
      : readiness.overall_score >= 55
        ? "var(--color-accent)"
        : "var(--color-accent-700)";

  const handleStartGuidedInterview = (preferredPillarId?: string) => {
    const target =
      (preferredPillarId ? interviewQueue.find((item) => item.pillar_id === preferredPillarId) : undefined) ??
      interviewQueue[0];
    if (!target) return;

    const event = new CustomEvent(GUIDED_INTERVIEW_EVENT, {
      detail: { pillarId: target.pillar_id },
      cancelable: true,
    });
    const handledByMountedCopilot = typeof window !== "undefined" ? !window.dispatchEvent(event) : false;
    if (!handledByMountedCopilot) {
      queuePendingGuidedInterview(brand.brand_id, target.pillar_id);
      onAsk(target.kickoffPrompt);
    }
  };

  return (
    <section className="panel bb-readiness" aria-label="6-Pillar Brand Readiness Scorecard">
      <div className="bb-readiness-top">
        <div className="bb-ring-wrap" aria-label={`Overall brand readiness ${readiness.overall_score} percent`}>
          <svg width="60" height="60" viewBox="0 0 60 60" className="bb-ring-svg">
            <circle cx="30" cy="30" r={radius} fill="none" stroke="var(--color-neutral-300)" strokeWidth="5.5" />
            <circle
              cx="30"
              cy="30"
              r={radius}
              fill="none"
              stroke={ringStroke}
              strokeWidth="5.5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={offset}
            />
          </svg>
          <span className="bb-ring-val">{readiness.overall_score}%</span>
        </div>

        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="panel-title">6-Pillar Brand Readiness</span>
            {readiness.market_ready ? (
              <span className="tag tag-accent-2" style={{ gap: 4 }}>
                <CheckCircle2 size={11} /> Market-ready
              </span>
            ) : (
              <span className="tag tag-accent" style={{ gap: 4 }}>
                <ShieldAlert size={11} /> Needs enrichment
              </span>
            )}
            <span className="tag tag-neutral">
              {SCENARIO_LABEL[readiness.arrival_scenario] ?? readiness.arrival_scenario}
            </span>
          </div>
          <div className="bb-section-sub">
            {readiness.blocking_gaps.length > 0
              ? `${readiness.blocking_gaps.length} priority gap${readiness.blocking_gaps.length > 1 ? "s" : ""} — click any pillar to edit or build with Copilot.`
              : "All six brand identity pillars meet baseline coverage. Click any pillar to refine tokens or run the Brand Advisor."}
          </div>
        </div>

        <div className="bb-actions">
          {interviewQueue.length > 0 && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              title={`Start Guided Brand Deepening Interview (${interviewQueue.length} pillar${interviewQueue.length === 1 ? "" : "s"} below 85%)`}
              onClick={() => handleStartGuidedInterview()}
            >
              <MessageSquarePlus size={13} /> Start Guided Interview
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onSelectTab("advisor")}>
            <Compass size={13} /> Open Brand Advisor
          </button>
        </div>
      </div>

      <div className="bb-pillars-grid">
        {readiness.pillars.map((pillar) => {
          const meta = PILLAR_META[pillar.pillar_id] ?? {
            shortLabel: pillar.label,
            targetTab: "core" as BrandKitTabId,
          };
          const color = statusColor(pillar.status);
          const tooltip =
            pillar.missing_signals.length > 0
              ? `Missing signals:\n• ${pillar.missing_signals.join("\n• ")}`
              : `${meta.shortLabel} is well-covered (${pillar.score}/100). Click to inspect.`;

          return (
            <div
              key={pillar.pillar_id}
              role="button"
              tabIndex={0}
              className="bb-pillar-card"
              style={{ cursor: "pointer" }}
              title={tooltip}
              onClick={() => onSelectTab(meta.targetTab)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  onSelectTab(meta.targetTab);
                }
              }}
            >
              <div className="bb-pillar-top">
                <span className="bb-pillar-title">{meta.shortLabel}</span>
                <span className="bb-pillar-score" style={{ color }}>
                  {pillar.score}%
                </span>
              </div>
              <div className="bb-meter">
                <span style={{ width: `${pillar.score}%`, background: color }} />
              </div>
              <div className="bb-pillar-hint">
                {pillar.missing_signals.length > 0
                  ? pillar.missing_signals[0]
                  : "All core signals verified & aligned."}
              </div>
              {pillar.score < 90 && (
                <button
                  type="button"
                  className="plain bb-pillar-cta"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onAsk(buildPillarPrompt(brand, pillar, meta.shortLabel));
                  }}
                >
                  <Sparkles size={11} /> Build with Copilot
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
