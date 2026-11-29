import { CircleDot, Clock, FileText, Gauge, Shapes, Sparkle, SquareArrowOutUpRight, type LucideIcon } from "lucide-react";
import type { Artifact, ArtifactStatus } from "@/lib/demo";
import { Icon } from "./Icon";
import { EmptyGlyph } from "./Illustrations";

const STATUS_CLS: Record<ArtifactStatus, string> = {
  Approved: "tag tag-accent-2",
  "In review": "tag tag-blue",
  Draft: "tag tag-neutral",
  "Needs fixes": "tag tag-red",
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
          <col className="col-mid" style={{ width: 124 }} />
          <col className="col-mid" style={{ width: 140 }} />
        </colgroup>
        <thead>
          <tr>
            <Th icon={FileText}>Name</Th>
            <Th icon={Shapes} className="col-wide">Type</Th>
            <Th icon={Gauge}>Critic</Th>
            <Th icon={Clock} className="col-wide">Updated</Th>
            <Th icon={CircleDot} className="col-mid">Status</Th>
            <th className="col-mid"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {artifacts.map((a) => {
            const needsFix = a.status === "Needs fixes" || a.status === "Draft";
            return (
              <tr key={a.id} className="artifact-row" onClick={() => onOpen(a)}>
                <td className="artifact-name" title={a.name}>{a.name}</td>
                <td className="muted col-wide" title={a.type}>{a.type}</td>
                <td>
                  <div className="score">
                    <span className={`tag tag-num ${scoreTag(a.score)}`}>{a.score}</span>
                  </div>
                </td>
                <td className="muted col-wide">{a.updated}</td>
                <td className="col-mid"><span className={STATUS_CLS[a.status]}>{a.status}</span></td>
                <td className="col-mid cell-actions" onClick={(e) => e.stopPropagation()}>
                  <div className="row-buttons">
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs row-reveal"
                      onClick={() => onOpen(a)}
                    >
                      <Icon icon={SquareArrowOutUpRight} size={12} /> Open
                    </button>
                    <button
                      type="button"
                      className={`btn btn-ghost btn-xs${needsFix ? "" : " row-reveal"}`}
                      title={needsFix ? `Ask Copilot how to fix ${a.name}` : `Review ${a.name} with Copilot`}
                      onClick={() =>
                        onAsk(
                          needsFix
                            ? `How do I fix “${a.name}” to be more on-brand?`
                            : `Review “${a.name}” against our brand file and suggest any improvements.`,
                        )
                      }
                    >
                      <Icon icon={Sparkle} size={12} /> {needsFix ? "Fix" : "Copilot"}
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
          {!artifacts.length && (
            <tr><td colSpan={6} className="muted"><EmptyGlyph icon={FileText} />No artifacts in this view.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
