import { ChevronRight, PenLine } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { syncedLabel, type Health } from "@/lib/brand";
import type { ActivityEntry, Artifact, Tone } from "@/lib/demo";
import { PAGE_TO_ROUTE } from "@/lib/routes";
import type { MasterBrand } from "@/lib/types";
import { ActivityFeed } from "./ActivityFeed";
import { ArtifactsTable } from "./ArtifactsTable";
import { ArtifactViewer } from "./ArtifactViewer";
import { HealthBar } from "./HealthBar";
import { Icon } from "./Icon";
import { ImagePreview, isImageRef } from "./ImagePreview";

export const TONE: Record<Tone, string> = { sage: "var(--live)", accent: "var(--warning)", neutral: "var(--text-4)" };

/**
 * Page meta line ("6 sources · updated … · v3"). No bare status dot: completeness is said in words by the KPI
 * tile / File health card (status is always text + icon). Each item is kept on one line so a wrap never
 * orphans a separator.
 */
export function SyncLine({ brand, health }: { brand: MasterBrand; health: Health }) {
  const state = !brand.onboarding.sources.length || health.pct === 0 ? "empty" : health.pct < 80 ? "partial" : "live";
  return (
    <div className="sync-line" data-state={state}>
      <span className="meta-items">
        {syncedLabel(brand).split(" · ").map((part, i) => (
          <span key={i}>{part}</span>
        ))}
      </span>
    </div>
  );
}

interface Props {
  brand: MasterBrand;
  health: Health;
  artifacts: Artifact[];
  activity: ActivityEntry[];
  onOpenBrand: () => void;
  onAsk: (q: string) => void;
}

export function Overview({ brand, health, artifacts, activity, onOpenBrand, onAsk }: Props) {
  const [selected, setSelected] = useState<Artifact | null>(null);
  const ob = brand.onboarding;
  const missing = health.missing.length;
  const web = ob.sources.filter((s) => s.kind === "web").length;
  const avg = artifacts.length ? Math.round(artifacts.reduce((s, a) => s + a.score, 0) / artifacts.length) : 0;
  const approved = artifacts.filter((a) => a.status === "Approved").length;
  const kpis = [
    { label: "Brand file", value: `${health.pct}%`, delta: missing ? `${missing} fields missing` : "Complete", color: "var(--text-3)" },
    { label: "Artifacts", value: String(artifacts.length), delta: `${approved} approved`, color: "var(--text-3)" },
    { label: "Avg. critic score", short: "Critic score", value: artifacts.length ? String(avg) : "—", delta: "Scored by Brand Critic", color: "var(--text-3)" },
    { label: "Sources", value: String(ob.sources.length), delta: `${web} web · ${ob.sources.length - web} PDF`, color: "var(--text-3)" },
  ];

  return (
    <div className="page page-overview" data-screen-label="Overview">
      <section className="page-head">
        <div>
          <div className="page-title">
            <h1>{brand.identity.name}</h1>
            <span className="lede">{brand.identity.tagline ?? ob.summary}</span>
          </div>
          <SyncLine brand={brand} health={health} />
        </div>
        <button className="btn btn-raised" onClick={onOpenBrand}>Open brand kit</button>
        <button className="btn btn-accent" onClick={() => onAsk("What should I generate first?")}>
          New artifact
        </button>
      </section>

      <section className="kpis">
        {kpis.map((k) => (
          <div className="kpi" key={k.label}>
            <div className="eyebrow">
              {"short" in k && k.short ? (
                <>
                  <span className="eyebrow-long">{k.label}</span>
                  <span className="eyebrow-short">{k.short}</span>
                </>
              ) : (
                k.label
              )}
            </div>
            <div className="kpi-value">{k.value}</div>
            <div className="kpi-delta" style={{ color: k.color }}>{k.delta}</div>
          </div>
        ))}
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <div className="panel-title">Brand file</div>
            <code className="inline-code">master_brand.json</code>
            <button className="btn btn-ghost btn-xs end" onClick={onOpenBrand}><Icon icon={PenLine} size={12} />Edit</button>
          </div>
          <div className="palette-strip">
            {ob.palette.slice(0, 12).map((p) => (
              <div key={p.token} title={`${p.name} ${p.value}`} style={{ background: p.value }} />
            ))}
          </div>
          {(isImageRef(brand.visuals.assets.logo_light) ||
            isImageRef(brand.visuals.assets.logo_dark) ||
            isImageRef(brand.visuals.assets.favicon)) && (
            <div className="overview-marks">
              {isImageRef(brand.visuals.assets.logo_light) && (
                <ImagePreview src={brand.visuals.assets.logo_light} alt="Logo (light)" caption="Logo (light)" compact />
              )}
              {isImageRef(brand.visuals.assets.logo_dark) && (
                <ImagePreview src={brand.visuals.assets.logo_dark} alt="Logo (dark)" caption="Logo (dark)" compact darkBg />
              )}
              {isImageRef(brand.visuals.assets.favicon) && (
                <ImagePreview src={brand.visuals.assets.favicon} alt="Favicon" caption="Favicon" compact />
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
          </div>
        </div>

        <div className="panel panel-feed">
          <div className="panel-head">
            <div className="panel-title">Agent activity</div>
            <Link href={PAGE_TO_ROUTE.Memory} className="btn btn-ghost btn-xs end view-all">
              View all <Icon icon={ChevronRight} size={12} />
            </Link>
          </div>
          <div className="activity-list">
            <ActivityFeed entries={activity} />
          </div>
        </div>
      </section>

      <section className="panel panel-flush">
        <div className="panel-head">
          <div className="panel-title">Recent artifacts</div>
          <Link href={PAGE_TO_ROUTE.Artifacts} className="btn btn-ghost btn-xs end view-all">
            View all <Icon icon={ChevronRight} size={12} />
          </Link>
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
