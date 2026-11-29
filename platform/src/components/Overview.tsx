import { Check, CheckCircle2, Compass, MessageSquarePlus, Network, PenLine, ShieldAlert, Sparkle } from "lucide-react";
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { countPendingReviewArtifacts } from "@/lib/artifacts-filter";
import { computeSixPillarReadiness, isHex, ROLES, syncedLabel, type Health } from "@/lib/brand";
import {
  getGuidedInterviewItemForPillar,
  GUIDED_INTERVIEW_EVENT,
  queuePendingGuidedInterview,
} from "@/lib/copilot";
import type { ActivityEntry, Artifact, Tone } from "@/lib/demo";
import type { BrandV2Patch, MasterBrand } from "@/lib/types";
import { ActivityFeed } from "./ActivityFeed";
import { ArtifactsTable } from "./ArtifactsTable";
import { ArtifactViewer, normalizeEngineUrl } from "./ArtifactViewer";
import { PILLAR_META, type BrandKitTabId } from "./brand-builder/ReadinessPillarsBar";
import { HealthBar } from "./HealthBar";
import { Icon } from "./Icon";
import { ImagePreview, isImageRef } from "./ImagePreview";

export const TONE: Record<Tone, string> = { sage: "var(--live)", accent: "var(--warning)", neutral: "var(--text-4)" };

/**
 * Page meta line ("6 sources · updated … · v3"): the same text as syncedLabel(), each item kept on one line
 * (the " · " separators stay in the text).
 */
export function SyncLine({ brand }: { brand: MasterBrand }) {
  return (
    <div className="sync-line">
      <span className="meta-items">
        {syncedLabel(brand).split(" · ").map((part, i) => (
          <Fragment key={i}>
            {i > 0 && " · "}
            <span className="meta-item">{part}</span>
          </Fragment>
        ))}
      </span>
    </div>
  );
}

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;

interface Props {
  brand: MasterBrand;
  health: Health;
  artifacts: Artifact[];
  activity: ActivityEntry[];
  onOpenBrand: () => void;
  onOpenBrandTab?: (tab: BrandKitTabId) => void;
  onSaveV2Patch?: SaveV2Patch;
  onAsk: (q: string) => void;
}

export function Overview({ brand, health, artifacts, activity, onOpenBrand, onOpenBrandTab, onSaveV2Patch, onAsk }: Props) {
  const [selected, setSelected] = useState<Artifact | null>(null);
  const [upgrading, setUpgrading] = useState(false);
  const [upgraded, setUpgraded] = useState(false);
  const readiness = useMemo(() => computeSixPillarReadiness(brand), [brand]);
  const weakest = useMemo(
    () => [...readiness.pillars].sort((a, b) => a.score - b.score)[0] ?? null,
    [readiness.pillars],
  );
  const weakestMeta = weakest ? PILLAR_META[weakest.pillar_id] : undefined;

  const ob = brand.onboarding;
  const paletteChips = useMemo(() => {
    if (ob.palette.length > 0) {
      return ob.palette.slice(0, 12).map((p) => ({ key: p.token, title: `${p.name} ${p.value}`, value: p.value }));
    }
    if ((brand.visuals.color_system?.swatches?.length ?? 0) > 0) {
      return (brand.visuals.color_system?.swatches ?? [])
        .slice(0, 12)
        .map((s) => ({ key: s.token_path, title: `${s.name} ${s.hex}`, value: s.hex }));
    }
    return ROLES.filter(([k]) => isHex(brand.visuals.colors[k])).map(([k, label]) => ({
      key: k,
      title: `${label} ${brand.visuals.colors[k]}`,
      value: brand.visuals.colors[k] as string,
    }));
  }, [ob.palette, brand.visuals.color_system?.swatches, brand.visuals.colors]);

  const needsV2Meta = brand.meta?.schema_version !== "markedown.brand/v2.0";
  const handleInitV2Meta = async () => {
    if (!onSaveV2Patch || upgrading) return;
    setUpgrading(true);
    const saved = await onSaveV2Patch(
      {
        meta: {
          schema_version: "markedown.brand/v2.0",
          status: "active",
          accessibility_standard: "WCAG_2.2_AA",
        },
      },
      "upgraded brand metadata to markedown.brand/v2.0.",
    );
    setUpgrading(false);
    if (saved) setUpgraded(true);
  };
  const missing = health.missing.length;
  const web = ob.sources.filter((s) => s.kind === "web").length;
  const avg = artifacts.length ? Math.round(artifacts.reduce((s, a) => s + a.score, 0) / artifacts.length) : 0;
  const approved = artifacts.filter((a) => a.status === "Approved").length;
  const pendingReview = useMemo(() => countPendingReviewArtifacts(artifacts), [artifacts]);
  const showGuidedInterview =
    readiness.overall_score < 95 || readiness.pillars.some((p) => p.score < 90);

  const handleStartGuidedInterview = () => {
    const targetPillarId = weakest?.pillar_id;
    const item = targetPillarId ? getGuidedInterviewItemForPillar(brand, targetPillarId) : null;
    const fallbackPrompt = [
      `Let's run a Guided Brand Deepening Interview for ${brand.identity.name}`,
      weakest ? `starting with "${weakestMeta?.shortLabel ?? weakest.label}" (currently ${weakest.score}%).` : ".",
      weakest && weakest.missing_signals.length > 0
        ? `Priority gaps: ${weakest.missing_signals.slice(0, 3).join("; ")}.`
        : "",
      `Ask me one concise question at a time with concrete, on-brand draft suggestions grounded in ${brand.identity.name}'s profile so I can reply "Yes, save that" or adjust it, and save confirmed answers directly to master_brand.json.`,
    ]
      .filter(Boolean)
      .join(" ");
    const prompt = item?.kickoffPrompt ?? fallbackPrompt;

    if (targetPillarId && typeof window !== "undefined") {
      const event = new CustomEvent(GUIDED_INTERVIEW_EVENT, {
        detail: { pillarId: targetPillarId },
        cancelable: true,
      });
      const handledByMountedCopilot = !window.dispatchEvent(event);
      if (handledByMountedCopilot) return;
      queuePendingGuidedInterview(brand.brand_id, targetPillarId);
    }
    onAsk(prompt);
  };

  const kpis: Array<{ label: string; value: string; delta: string; color: string; badge?: string | null }> = [
    { label: "Brand file", value: `${health.pct}%`, delta: missing ? `${missing} fields missing` : "Complete", color: "var(--text-3)" },
    {
      label: "Artifacts",
      value: String(artifacts.length),
      delta: `${approved} approved`,
      color: "var(--text-3)",
      badge: pendingReview > 0 ? `${pendingReview} awaiting review` : null,
    },
    { label: "Avg. critic score", value: artifacts.length ? String(avg) : "—", delta: "Scored by Brand Critic", color: "var(--text-3)" },
    { label: "Sources", value: String(ob.sources.length), delta: `${web} web · ${ob.sources.length - web} PDF`, color: "var(--text-3)" },
  ];

  const jumpToTab = (tab: BrandKitTabId) => {
    if (onOpenBrandTab) onOpenBrandTab(tab);
    else onOpenBrand();
  };

  return (
    <div className="page page-overview" data-screen-label="Overview">
      <section className="page-head">
        <div>
          <div className="page-title">
            <h1>{brand.identity.name}</h1>
            <span className="lede">{brand.identity.tagline ?? ob.summary}</span>
          </div>
          <SyncLine brand={brand} />
        </div>
        <Link href="/brand-graph" className="btn btn-raised btn-sm">
          <Icon icon={Network} size={14} />
          <span>Brand graph</span>
        </Link>
        <button className="btn btn-raised" onClick={onOpenBrand}>Open brand kit</button>
        <button className="btn btn-accent" onClick={() => onAsk("What should I generate first?")}>
          New artifact
        </button>
      </section>

      <section className="kpis">
        {kpis.map((k) => (
          <div className="kpi" key={k.label}>
            <div className="eyebrow">{k.label}</div>
            <div className="kpi-value">{k.value}</div>
            <div className="kpi-delta-row">
              <span className="kpi-delta" style={{ color: k.color }}>
                {k.badge ? `${k.delta} · ${k.badge}` : k.delta}
              </span>
            </div>
          </div>
        ))}
      </section>

      {/* Compact 6-Pillar Readiness + Brand Advisor Strip */}
      <section className="panel bb-overview-strip" aria-label="6-Pillar Readiness and Brand Advisor">
        <div className="bb-overview-strip-top">
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
            <span className="panel-title">6-Pillar Brand Readiness</span>
            <span style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-.02em", lineHeight: 1 }}>
              {readiness.overall_score}%
            </span>
            {readiness.market_ready ? (
              <span className="tag tag-accent-2" style={{ gap: 4 }}>
                <CheckCircle2 size={11} /> Market-ready
              </span>
            ) : (
              <span className="tag tag-accent" style={{ gap: 4 }}>
                <ShieldAlert size={11} /> Enrichment recommended
              </span>
            )}
          </div>

          <div className="bb-actions" style={{ marginLeft: "auto" }}>
            {needsV2Meta && onSaveV2Patch && !upgraded && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={upgrading}
                onClick={() => void handleInitV2Meta()}
              >
                {upgrading ? "Upgrading…" : "Enable v2.0 schema"}
              </button>
            )}
            {upgraded && (
              <span className="bb-toast">
                <Check size={12} /> v2.0 enabled
              </span>
            )}
            {showGuidedInterview && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                title={
                  weakest
                    ? `Start Guided Brand Deepening Interview (${weakestMeta?.shortLabel ?? weakest.label} at ${weakest.score}%)`
                    : "Start Guided Brand Deepening Interview with Copilot"
                }
                onClick={handleStartGuidedInterview}
              >
                <MessageSquarePlus size={13} aria-hidden="true" /> Guided Interview
              </button>
            )}
            {weakest && weakest.score < 90 && (
              <button
                type="button"
                className="btn btn-raised btn-sm"
                onClick={() =>
                  onAsk(
                    `Strengthen our weakest brand pillar "${weakestMeta?.shortLabel ?? weakest.label}" (${weakest.score}%) for ${brand.identity.name}. Gaps: ${weakest.missing_signals.slice(0, 3).join("; ")}. Propose and save concrete updates to master_brand.json.`,
                  )
                }
              >
                <Icon icon={Sparkle} size={14} /> Strengthen {weakestMeta?.shortLabel ?? weakest.label}
              </button>
            )}
            <button
              type="button"
              className="btn btn-dark btn-sm"
              onClick={() => jumpToTab("advisor")}
            >
              <Compass size={13} /> Brand Advisor
            </button>
          </div>
        </div>

        <div className="bb-mini-pillars">
          {readiness.pillars.map((p) => {
            const meta = PILLAR_META[p.pillar_id] ?? { shortLabel: p.label, targetTab: "core" as BrandKitTabId };
            const barColor =
              p.status === "strong"
                ? "var(--color-accent-2-600)"
                : p.status === "needs_refinement"
                  ? "var(--color-accent)"
                  : "var(--color-accent-700)";
            return (
              <button
                key={p.pillar_id}
                type="button"
                className="plain bb-mini-pillar"
                title={p.missing_signals[0] ?? `${meta.shortLabel} (${p.score}%)`}
                onClick={() => jumpToTab(meta.targetTab)}
              >
                <div className="bb-pillar-top">
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{meta.shortLabel}</span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: barColor, fontVariantNumeric: "tabular-nums" }}>
                    {p.score}%
                  </span>
                </div>
                <div className="bb-meter">
                  <span style={{ width: `${p.score}%`, background: barColor }} />
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <div className="panel-title">Brand file</div>
            <span className="inline-code">master_brand.json</span>
            <button className="btn btn-ghost btn-xs end" onClick={onOpenBrand}><Icon icon={PenLine} size={12} />Edit</button>
          </div>
          <div className="palette-strip">
            {paletteChips.map((p) => (
              <div key={p.key} title={p.title} style={{ background: p.value }} />
            ))}
          </div>
          {(isImageRef(brand.visuals.assets.logo_light) ||
            isImageRef(brand.visuals.assets.logo_dark) ||
            isImageRef(brand.visuals.assets.favicon)) && (
            <div className="overview-marks">
              {isImageRef(brand.visuals.assets.logo_light) && (
                <ImagePreview
                  src={normalizeEngineUrl(brand.visuals.assets.logo_light) ?? brand.visuals.assets.logo_light}
                  alt="Logo (light)"
                  caption="Logo (light)"
                  compact
                />
              )}
              {isImageRef(brand.visuals.assets.logo_dark) && (
                <ImagePreview
                  src={normalizeEngineUrl(brand.visuals.assets.logo_dark) ?? brand.visuals.assets.logo_dark}
                  alt="Logo (dark)"
                  caption="Logo (dark)"
                  compact
                  darkBg
                />
              )}
              {isImageRef(brand.visuals.assets.favicon) && (
                <ImagePreview
                  src={normalizeEngineUrl(brand.visuals.assets.favicon) ?? brand.visuals.assets.favicon}
                  alt="Favicon"
                  caption="Favicon"
                  compact
                />
              )}
            </div>
          )}
          <div className="completeness">
            <div className="completeness-head">
              <span className="muted">Completeness</span>
              <b>{health.pct}%</b>
            </div>
            <HealthBar health={health} height={4} />
            <div className="muted" style={{ fontSize: 12, lineHeight: "16px" }}>
              {missing ? `${missing} fields missing — ${health.missing.slice(0, 3).map((m) => m.label.toLowerCase()).join(", ")}${missing > 3 ? " and more" : ""}` : "All fields filled"}
            </div>
            {((brand.variants?.overlays?.length ?? 0) > 0 || (ob.advisor?.answers?.length ?? 0) > 0) && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", paddingTop: 4 }}>
                {(brand.variants?.overlays?.length ?? 0) > 0 && (
                  <span className="tag tag-neutral">
                    {brand.variants!.overlays.length} contextual {brand.variants!.overlays.length === 1 ? "variant" : "variants"}
                  </span>
                )}
                {(ob.advisor?.answers?.length ?? 0) > 0 && (
                  <span className="tag tag-accent">
                    Direction: {ob.advisor!.answers![ob.advisor!.answers!.length - 1].choice}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="panel panel-feed">
          <div className="panel-head">
            <div className="panel-title">Agent activity</div>
          </div>
          <div className="activity-list">
            <ActivityFeed entries={activity} />
          </div>
        </div>
      </section>

      <section className="panel panel-flush">
        <div className="panel-head">
          <div className="panel-title">Recent artifacts</div>
          <span className="end muted">Scored by Brand Critic</span>
        </div>
        <ArtifactsTable artifacts={artifacts.slice(0, 5)} onOpen={setSelected} onAsk={onAsk} />
      </section>

      {selected && (
        <ArtifactViewer
          artifact={selected}
          brand={brand}
          onClose={() => setSelected(null)}
          onFixWithCopilot={onAsk}
        />
      )}
    </div>
  );
}
