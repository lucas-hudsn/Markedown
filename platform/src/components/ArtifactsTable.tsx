import { CircleDot, Clock, Eye, FileText, Gauge, MousePointerClick, Shapes, Sparkle, type LucideIcon } from "lucide-react";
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
export function Th({ icon, children }: { icon?: LucideIcon; children: React.ReactNode }) {
  return (
    <th>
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
      <table className="table table-fixed" style={{ minWidth: 900 }}>
        <colgroup>
          <col />
          <col style={{ width: 176 }} />
          <col style={{ width: 96 }} />
          <col style={{ width: 120 }} />
          <col style={{ width: 124 }} />
          <col style={{ width: 200 }} />
        </colgroup>
        <thead>
          <tr>
            <Th icon={FileText}>Name</Th>
            <Th icon={Shapes}>Type</Th>
            <Th icon={Gauge}>Critic</Th>
            <Th icon={Clock}>Updated</Th>
            <Th icon={CircleDot}>Status</Th>
            <Th icon={MousePointerClick}>Actions</Th>
          </tr>
        </thead>
        <tbody>
          {artifacts.map((a) => {
            const needsFix = a.status === "Needs fixes" || a.status === "Draft";
            return (
              <tr key={a.id} className="artifact-row" onClick={() => onOpen(a)}>
                <td className="artifact-name" title={a.name}>{a.name}</td>
                <td className="muted" title={a.type}>{a.type}</td>
                <td>
                  <div className="score">
                    <span className={`tag tag-num ${scoreTag(a.score)}`}>{a.score}</span>
                  </div>
                </td>
                <td className="muted">{a.updated}</td>
                <td><span className={STATUS_CLS[a.status]}>{a.status}</span></td>
                <td onClick={(e) => e.stopPropagation()}>
                  <div className="row-buttons">
                    <button
                      type="button"
                      className="btn btn-raised btn-sm"
                      onClick={() => onOpen(a)}
                    >
                      <Icon icon={Eye} size={14} /> Open
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title={needsFix ? `Ask Copilot how to fix ${a.name}` : `Review ${a.name} with Copilot`}
                      onClick={() =>
                        onAsk(
                          needsFix
                            ? `How do I fix “${a.name}” to be more on-brand?`
                            : `Review “${a.name}” against our brand file and suggest any improvements.`,
                        )
                      }
                    >
                      <Icon icon={Sparkle} size={14} /> {needsFix ? "Fix" : "Copilot"}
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
