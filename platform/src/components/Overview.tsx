import { useState } from "react";
import { syncedLabel, type Health } from "@/lib/brand";
import type { ActivityEntry, Artifact, Tone } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import { ArtifactsTable } from "./ArtifactsTable";
import { ArtifactViewer } from "./ArtifactViewer";
import { HealthBar } from "./HealthBar";
import { ImagePreview, isImageRef } from "./ImagePreview";

export const TONE: Record<Tone, string> = { sage: "var(--color-accent-2)", accent: "var(--color-accent)", neutral: "var(--color-neutral-500)" };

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
    { label: "Brand file", value: `${health.pct}%`, delta: missing ? `${missing} fields missing` : "Complete", color: missing ? "var(--color-accent-700)" : "var(--color-accent-2-700)" },
    { label: "Artifacts", value: String(artifacts.length), delta: `${approved} approved`, color: "var(--color-neutral-700)" },
    { label: "Avg. critic score", value: artifacts.length ? String(avg) : "—", delta: "Scored by Brand Critic", color: "var(--color-accent-2-700)" },
    { label: "Sources", value: String(ob.sources.length), delta: `${web} web · ${ob.sources.length - web} PDF`, color: "var(--color-neutral-700)" },
  ];

  return (
    <div className="page page-overview" data-screen-label="Overview">
      <section className="page-head">
        <div>
          <div className="sync-line">
            <span className="dot" style={{ width: 7, height: 7, background: "var(--color-accent-2)" }} />
            {syncedLabel(brand)}
          </div>
          <h1>{brand.identity.name}</h1>
          <div className="lede">{brand.identity.tagline ?? ob.summary}</div>
        </div>
        <button className="btn btn-secondary" onClick={onOpenBrand}>Open brand kit</button>
        <button className="btn btn-dark" style={{ padding: "10px 18px" }} onClick={() => onAsk("What should I generate first?")}>
          New artifact
        </button>
      </section>

      <section className="kpis">
        {kpis.map((k) => (
          <div className="kpi" key={k.label}>
            <div className="eyebrow">{k.label}</div>
            <div className="kpi-value">{k.value}</div>
            <div className="kpi-delta" style={{ color: k.color }}>{k.delta}</div>
          </div>
        ))}
      </section>

      <section className="grid-2">
        <div className="panel" style={{ gap: 16 }}>
          <div className="panel-head">
            <div className="panel-title">Brand file</div>
            <span className="tag tag-neutral">master_brand.json</span>
            <button className="btn btn-ghost end" onClick={onOpenBrand}>Edit</button>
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
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
              <span className="muted">Completeness</span>
              <b>{health.pct}%</b>
            </div>
            <HealthBar health={health} height={6} />
            <div className="muted" style={{ fontSize: 12 }}>
              {missing ? `${missing} fields missing — ${health.missing.slice(0, 3).map((m) => m.label.toLowerCase()).join(", ")}${missing > 3 ? " and more" : ""}` : "All fields filled"}
            </div>
          </div>
        </div>

        <div className="panel" style={{ gap: 4 }}>
          <div className="panel-title" style={{ marginBottom: 10 }}>Agent activity</div>
          {activity.map((e, i) => (
            <div className="activity-row" key={i}>
              <span className="time">{e.time}</span>
              <span className="dot" style={{ background: TONE[e.tone] }} />
              <div>
                <b>{e.agent}</b> <span style={{ color: "var(--color-neutral-800)" }}>{e.text}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="panel panel-flush">
        <div className="panel-head">
          <div className="panel-title">Recent artifacts</div>
          <span className="end muted" style={{ fontSize: 12 }}>Scored by Brand Critic</span>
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
