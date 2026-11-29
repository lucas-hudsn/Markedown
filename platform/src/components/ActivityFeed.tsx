import { CircleAlert, CircleCheck } from "lucide-react";
import type { ActivityEntry, Tone } from "@/lib/demo";

/**
 * Agent activity as a run-history list (spec 4.11 .list-row): a filled status glyph, the event and the time as
 * right-aligned meta. Presentation only: every entry is shown as-is, in order (time first in the markup, as
 * before; the grid places it on the right).
 */

function StatusGlyph({ tone }: { tone: Tone }) {
  const Glyph = tone === "accent" ? CircleAlert : CircleCheck;
  return (
    <span className="feed-status" data-tone={tone} aria-hidden="true">
      <Glyph size={16} strokeWidth={1.25} absoluteStrokeWidth focusable={false} />
    </span>
  );
}

export function ActivityFeed({ entries }: { entries: ActivityEntry[] }) {
  return (
    <div className="feed">
      {entries.map((e, i) => (
        <div className="feed-row" key={i} data-tone={e.tone}>
          <span className="feed-time">{e.time}</span>
          <StatusGlyph tone={e.tone} />
          <span className="feed-text">
            <b>{e.agent}</b> {e.text}
          </span>
        </div>
      ))}
    </div>
  );
}
