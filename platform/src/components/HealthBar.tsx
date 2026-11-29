import type { Health } from "@/lib/brand";

/** 4px progress track; each segment's colour comes from its meaning (data-seg in globals.css). */
export function HealthBar({ health, height }: { health: Health; height: number }) {
  return (
    <div className="bar" style={{ height }}>
      {health.segs.map((g) => (
        <div key={g.label} title={`${g.label}: ${g.n}`} data-seg={g.label} data-n={g.n} style={{ flex: g.n }} />
      ))}
    </div>
  );
}
