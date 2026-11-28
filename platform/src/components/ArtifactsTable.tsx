import { Eye, Sparkles } from "lucide-react";
import type { Artifact, ArtifactStatus } from "@/lib/demo";

const STATUS_CLS: Record<ArtifactStatus, string> = {
  Approved: "tag tag-accent-2",
  "In review": "tag tag-neutral",
  Draft: "tag tag-neutral",
  "Needs fixes": "tag tag-accent",
};

const scoreColor = (s: number) => (s >= 90 ? "var(--color-accent-2)" : s >= 85 ? "var(--color-neutral-600)" : "var(--color-accent)");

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
                <td style={{ fontWeight: 600 }}>{a.name}</td>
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
                  <div style={{ display: "inline-flex", gap: 6, justifyContent: "flex-start" }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onOpen(a)}
                    >
                      <Eye size={13} /> Open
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
                      <Sparkles size={13} /> {needsFix ? "Fix" : "Copilot"}
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
          {!artifacts.length && (
            <tr><td colSpan={6} className="muted">No artifacts in this view.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
