import { Plus } from "lucide-react";
import { useState } from "react";
import { artifactCategory, type Artifact, type ArtifactCategory } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import { ArtifactsTable } from "./ArtifactsTable";
import { ArtifactViewer } from "./ArtifactViewer";
import { docIcon } from "./docIcon";
import { Icon } from "./Icon";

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
  const counts: Record<ArtifactCategory, number> = { Decks: 0, Documents: 0, Visuals: 0 };
  for (const a of artifacts) counts[a.category ?? artifactCategory(a)] += 1;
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
        <button className="btn btn-accent" onClick={() => onAsk("Start a new artifact")}>New artifact</button>
      </section>

      <div className="seg" role="radiogroup" aria-label="Filter artifacts">
        {FILTERS.map((f) => (
          <button key={f} className="plain seg-opt" role="radio" aria-checked={filter === f} onClick={() => setFilter(f)}>
            {f}
            {artifacts.length > 0 && <span className="seg-count">{f === "All" ? artifacts.length : counts[f]}</span>}
          </button>
        ))}
      </div>

      <section className="panel panel-flush">
        <ArtifactsTable artifacts={list} onOpen={setSelected} onAsk={onAsk} />
      </section>

      {brand.onboarding.document_plan.length > 0 && (
        <section className="panel panel-flush">
          <div className="panel-head">
            <div className="panel-title">Start from your document plan</div>
          </div>
          {/* the same bordered cells as Brand kit › Document plan; a trailing + says "start one" */}
          <div className="list-cells list-cells-start">
            {brand.onboarding.document_plan.map((d) => (
              <button key={d.id} type="button" className="plain list-row" onClick={() => onAsk(`Generate a ${d.label.toLowerCase()}`)}>
                <Icon icon={docIcon(`${d.id} ${d.label}`)} size={14} />
                <span className="list-row-name">{d.label}</span>
                <span className="meta"><Icon icon={Plus} size={14} /></span>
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
