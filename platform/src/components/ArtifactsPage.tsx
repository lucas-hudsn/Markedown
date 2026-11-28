"use client";

import { RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { artifactCategory, type Artifact } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import { ArtifactsTable } from "./ArtifactsTable";
import { ArtifactViewer, type EngineArtifact } from "./ArtifactViewer";
import { useDashboard } from "./Dashboard";

type ExtendedArtifactCategory =
  | "Decks"
  | "Documents"
  | "Collateral"
  | "Landing Pages"
  | "Merch"
  | "Visuals"
  | "Motion";

type ArtifactFilter = "All" | ExtendedArtifactCategory;

const FILTERS: ArtifactFilter[] = [
  "All",
  "Decks",
  "Documents",
  "Collateral",
  "Landing Pages",
  "Merch",
  "Visuals",
  "Motion",
];

function classifyArtifactCategory(artifact: EngineArtifact): ExtendedArtifactCategory {
  const pipeline = (artifact.pipelineType ?? "").toLowerCase();
  if (pipeline === "presentation") return "Decks";
  if (pipeline === "business_document") return "Documents";
  if (pipeline === "sales_collateral") return "Collateral";
  if (pipeline === "landing_page") return "Landing Pages";
  if (pipeline === "merch_pack") return "Merch";
  if (pipeline === "motion_reel") return "Motion";
  if (pipeline === "visual_asset" || pipeline === "brand_svg") return "Visuals";

  const signature = `${artifact.type} ${artifact.designSystemId ?? ""} ${artifact.name}`.toLowerCase();
  if (/\b(landing[\s-]?page|microsite|web[\s-]?page)\b/.test(signature)) return "Landing Pages";
  if (/\b(merch|merch[\s-]?pack|hoodie|tote|mug|apparel|swag|packaging|t-shirt)\b/.test(signature)) return "Merch";
  if (/\b(motion|motion[\s-]?reel|reel|video|veo|animation|voiceover)\b/.test(signature)) return "Motion";
  if (/\b(collateral|sales[\s-]?collateral|brochure|flyer|one[\s-]?pager|datasheet|battle[\s-]?card|case[\s-]?study|email[\s-]?signature)\b/.test(signature)) {
    return "Collateral";
  }
  if (/\b(deck|slide|slides|pitch|presentation)\b/.test(signature)) return "Decks";
  if (/\b(visual|generated|image|svg|logo|hero|banner|illustration)\b/.test(signature)) return "Visuals";

  return artifact.category ?? artifactCategory(artifact);
}

export function ArtifactsPage({
  brand,
  artifacts,
  onAsk,
}: {
  brand: MasterBrand;
  artifacts: Artifact[];
  onAsk: (q: string) => void;
}) {
  const { refreshArtifacts } = useDashboard();
  const [filter, setFilter] = useState<ArtifactFilter>("All");
  const [selected, setSelected] = useState<Artifact | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  const counts = useMemo(() => {
    const map: Record<ArtifactFilter, number> = {
      All: artifacts.length,
      Decks: 0,
      Documents: 0,
      Collateral: 0,
      "Landing Pages": 0,
      Merch: 0,
      Visuals: 0,
      Motion: 0,
    };
    for (const a of artifacts) {
      const cat = classifyArtifactCategory(a as EngineArtifact);
      map[cat] += 1;
    }
    return map;
  }, [artifacts]);

  const list = useMemo(
    () =>
      filter === "All"
        ? artifacts
        : artifacts.filter((a) => classifyArtifactCategory(a as EngineArtifact) === filter),
    [artifacts, filter],
  );

  const avg = artifacts.length ? Math.round(artifacts.reduce((s, a) => s + a.score, 0) / artifacts.length) : 0;

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setSyncNote(null);
    try {
      const fresh = await refreshArtifacts();
      setSyncNote(`Synced ${fresh.length} artifact${fresh.length === 1 ? "" : "s"}`);
      setSelected((cur) => (cur ? fresh.find((x) => x.id === cur.id) ?? cur : null));
    } catch {
      setSyncNote("Refresh failed");
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="page" data-screen-label="Artifacts">
      <section className="page-head">
        <div>
          <div className="sync-line">
            {artifacts.length} artifacts{artifacts.length ? ` · avg. critic score ${avg}` : ""}
            {syncNote ? ` · ${syncNote}` : ""}
          </div>
          <h1>Artifacts</h1>
        </div>
        <button className="btn btn-dark" style={{ padding: "10px 18px" }} onClick={() => onAsk("Start a new artifact")}>
          New artifact
        </button>
      </section>

      <div className="artifacts-controls">
        <div className="artifacts-filter-seg" role="radiogroup" aria-label="Filter artifacts">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              className="plain artifacts-filter-btn"
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f)}
            >
              <span>{f}</span>
              {counts[f] > 0 && <span className="artifacts-filter-count">{counts[f]}</span>}
            </button>
          ))}
        </div>

        <div className="artifacts-refresh-wrap">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ background: "var(--color-neutral-100)" }}
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={13} className={refreshing ? "embed-spin" : undefined} aria-hidden="true" />
            {refreshing ? "Refreshing…" : "Refresh from Engine"}
          </button>
        </div>
      </div>

      <section className="panel panel-flush">
        <ArtifactsTable artifacts={list} onOpen={setSelected} onAsk={onAsk} />
      </section>

      {brand.onboarding.document_plan.length > 0 && (
        <section style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: "var(--space-2)" }}>
          <div className="panel-title">Start from your document plan</div>
          <div className="chips">
            {brand.onboarding.document_plan.map((d) => (
              <button
                key={d.id}
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ background: "var(--color-neutral-100)" }}
                onClick={() => onAsk(`Generate a ${d.label.toLowerCase()}`)}
              >
                {d.label}
              </button>
            ))}
          </div>
        </section>
      )}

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
