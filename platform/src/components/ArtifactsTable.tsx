import { Eye, FileText, Sparkles } from "lucide-react";
import type { Artifact, ArtifactStatus } from "@/lib/demo";
import { Icon } from "./Icon";
import { EmptyGlyph } from "./Illustrations";

const STATUS_CLS: Record<ArtifactStatus, string> = {
  Approved: "tag tag-accent-2",
  "In review": "tag tag-blue",
  Draft: "tag tag-neutral",
  "Needs fixes": "tag tag-accent",
};

const scoreColor = (s: number) => (s >= 90 ? "var(--live)" : s >= 85 ? "var(--text-4)" : "var(--attention)");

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
      <table className="table" style={{ minWidth: 660 }}>
        <thead>
          <tr><th>Name</th><th>Type</th><th>Critic</th><th>Updated</th><th>Status</th><th>Actions</th></tr>
        </thead>
        <tbody>
          {artifacts.map((a) => {
            const needsFix = a.status === "Needs fixes" || a.status === "Draft";
            return (
              <tr key={a.id} className="artifact-row" onClick={() => onOpen(a)}>
                <td className="artifact-name">{a.name}</td>
                <td className="muted">{a.type}</td>
                <td>
                  <div className="score">
                    <div className="bar">
                      <div style={{ width: `${a.score}%`, background: scoreColor(a.score) }} />
                    </div>
                    {a.score}
                  </div>
                </td>
                <td className="muted">{a.updated}</td>
                <td><span className={STATUS_CLS[a.status]}>{a.status}</span></td>
                <td onClick={(e) => e.stopPropagation()}>
                  <div className="row-buttons">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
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
                      <Icon icon={Sparkles} size={14} /> {needsFix ? "Fix" : "Copilot"}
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
