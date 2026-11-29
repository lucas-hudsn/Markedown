import { ArrowUpRight, CircleDot, Clock, FileText, Gauge, Image as ImageIcon, Presentation, Shapes, Sparkle, type LucideIcon } from "lucide-react";
import { artifactCategory, type Artifact, type ArtifactStatus } from "@/lib/demo";
import { Icon } from "./Icon";
import { EmptyGlyph } from "./Illustrations";

const STATUS_CLS: Record<ArtifactStatus, string> = {
  Approved: "tag tag-accent-2",
  "In review": "tag tag-blue",
  Draft: "tag tag-neutral",
  "Needs fixes": "tag tag-red",
};

/** 16px record tile per artifact kind (icon + hue only). */
const KIND_TILE: Record<ReturnType<typeof artifactCategory>, [LucideIcon, string]> = {
  Decks: [Presentation, "blue"],
  Documents: [FileText, "orange"],
  Visuals: [ImageIcon, "purple"],
};

/** Score cell tint, same break points as before: 90+ green, 85–89 attention, below 85 needs work. */
export const scoreTag = (s: number) => (s >= 90 ? "tag-accent-2" : s >= 85 ? "tag-yellow" : "tag-red");

/** Table header cell: 14px label with a small column glyph (spec 4.11). */
export function Th({ icon, className, children }: { icon?: LucideIcon; className?: string; children: React.ReactNode }) {
  return (
    <th className={className}>
      <span className="th-label">
        {icon && <Icon icon={icon} size={14} />}
        {children}
      </span>
    </th>
  );
}

export function ArtifactsTable({
  artifacts,
  onOpen,
  onAsk,
}: {
  artifacts: Artifact[];
  onOpen: (a: Artifact) => void;
  onAsk: (q: string) => void;
}) {
  return (
    <div className="table-wrap">
      <table className="table table-fixed">
        <colgroup>
          <col />
          <col className="col-wide" style={{ width: 176 }} />
          <col style={{ width: 96 }} />
          <col className="col-wide" style={{ width: 120 }} />
          <col className="col-mid" style={{ width: 176 }} />
        </colgroup>
        <thead>
          <tr>
            <Th icon={FileText}>Name</Th>
            <Th icon={Shapes} className="col-wide">Type</Th>
            <Th icon={Gauge}>Critic</Th>
            <Th icon={Clock} className="col-wide">Updated</Th>
            <Th icon={CircleDot} className="col-mid">Status</Th>
          </tr>
        </thead>
        <tbody>
          {artifacts.map((a) => {
            const needsFix = a.status === "Needs fixes" || a.status === "Draft";
            const [kindIcon, hue] = KIND_TILE[a.category ?? artifactCategory(a)];
            return (
              <tr key={a.id} className="artifact-row" onClick={() => onOpen(a)}>
                <td className="artifact-name" title={a.name}>
                  <span className="record">
                    <span className="record-tile" data-hue={hue} aria-hidden="true"><Icon icon={kindIcon} size={10} /></span>
                    <span className="record-name">{a.name}</span>
                  </span>
                </td>
                <td className="muted col-wide" title={a.type}>{a.type}</td>
                <td>
                  <div className="score">
                    <span className={`tag tag-num ${scoreTag(a.score)}`}>{a.score}</span>
                  </div>
                </td>
                <td className="muted col-wide">{a.updated}</td>
                <td className="col-mid cell-status">
                  <span className={STATUS_CLS[a.status]}>{a.status}</span>
                  {/* row actions float over the row's trailing edge (never reflowing the status cell) */}
                  <div className="row-overlay" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs btn-icon row-reveal"
                      data-tooltip="Open"
                      aria-label={`Open ${a.name}`}
                      onClick={() => onOpen(a)}
                    >
                      <Icon icon={ArrowUpRight} size={14} />
                      <span className="sr-only">Open</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs btn-icon row-reveal"
                      data-tooltip={needsFix ? "Fix with Copilot" : "Ask Copilot"}
                      aria-label={needsFix ? `Ask Copilot how to fix ${a.name}` : `Review ${a.name} with Copilot`}
                      onClick={() =>
                        onAsk(
                          needsFix
                            ? `How do I fix “${a.name}” to be more on-brand?`
                            : `Review “${a.name}” against our brand file and suggest any improvements.`,
                        )
                      }
                    >
                      <Icon icon={Sparkle} size={14} />
                      <span className="sr-only">{needsFix ? "Fix" : "Copilot"}</span>
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
          {!artifacts.length && (
            <tr className="empty-row"><td colSpan={5}><div className="empty-line"><EmptyGlyph icon={FileText} />No artifacts in this view</div></td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
