import type { Health } from "@/lib/brand";

export function HealthBar({ health, height }: { health: Health; height: number }) {
  return (
    <div className="bar" style={{ height }}>
      {health.segs.map((g) => (
        <div key={g.label} title={`${g.label}: ${g.n}`} style={{ flex: g.n, background: g.color }} />
      ))}
    </div>
  );
}
