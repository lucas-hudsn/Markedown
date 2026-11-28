import type { Artifact, ArtifactStatus } from "@/lib/demo";

const STATUS_CLS: Record<ArtifactStatus, string> = {
  Approved: "tag tag-accent-2",
  "In review": "tag tag-neutral",
  Draft: "tag tag-neutral",
  "Needs fixes": "tag tag-accent",
};

const scoreColor = (s: number) => (s >= 90 ? "var(--color-accent-2)" : s >= 85 ? "var(--color-neutral-600)" : "var(--color-accent)");

export function ArtifactsTable({ artifacts, onAsk }: { artifacts: Artifact[]; onAsk: (q: string) => void }) {
  return (
    <div className="table-wrap">
      <table className="table" style={{ minWidth: 620 }}>
        <thead>
          <tr><th>Name</th><th>Type</th><th>Critic</th><th>Updated</th><th>Status</th><th /></tr>
        </thead>
        <tbody>
          {artifacts.map((a) => (
            <tr key={a.name}>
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
              <td style={{ textAlign: "right" }}>
                <button className="btn btn-ghost btn-sm" onClick={() => onAsk(`How do I fix “${a.name}” to be more on-brand?`)}>Ask</button>
              </td>
            </tr>
          ))}
          {!artifacts.length && (
            <tr><td colSpan={6} className="muted">No artifacts in this view.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
