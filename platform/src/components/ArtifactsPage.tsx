import { useState } from "react";
import { artifactCategory, type Artifact, type ArtifactCategory } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import { ArtifactsTable } from "./ArtifactsTable";
import { ArtifactViewer } from "./ArtifactViewer";

const FILTERS: ("All" | ArtifactCategory)[] = ["All", "Decks", "Documents", "Visuals"];

export function ArtifactsPage({
  brand,
  artifacts,
  onAsk,
}: {
  brand: MasterBrand;
  artifacts: Artifact[];
  onAsk: (q: string) => void;
}) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const [selected, setSelected] = useState<Artifact | null>(null);
  const list = artifacts.filter((a) => filter === "All" || (a.category ?? artifactCategory(a)) === filter);
  const avg = artifacts.length ? Math.round(artifacts.reduce((s, a) => s + a.score, 0) / artifacts.length) : 0;

  return (
    <div className="page" data-screen-label="Artifacts">
      <section className="page-head">
        <div>
          <div className="sync-line">
            {artifacts.length} artifacts{artifacts.length ? ` · avg. critic score ${avg}` : ""}
          </div>
          <h1>Artifacts</h1>
        </div>
        <button className="btn btn-dark" style={{ padding: "10px 18px" }} onClick={() => onAsk("Start a new artifact")}>New artifact</button>
      </section>

      <div className="seg" role="radiogroup" aria-label="Filter artifacts">
        {FILTERS.map((f) => (
          <button key={f} className="plain seg-opt" role="radio" aria-checked={filter === f} onClick={() => setFilter(f)}>{f}</button>
        ))}
      </div>

      <section className="panel panel-flush">
        <ArtifactsTable artifacts={list} onOpen={setSelected} onAsk={onAsk} />
      </section>

      {brand.onboarding.document_plan.length > 0 && (
        <section style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: "var(--space-2)" }}>
          <div className="panel-title">Start from your document plan</div>
          <div className="chips">
            {brand.onboarding.document_plan.map((d) => (
              <button key={d.id} className="btn btn-secondary btn-sm" style={{ background: "var(--color-neutral-100)" }} onClick={() => onAsk(`Generate a ${d.label.toLowerCase()}`)}>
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
