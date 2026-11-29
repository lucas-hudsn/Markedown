import { CircleAlert, CircleCheck } from "lucide-react";
import type { ActivityEntry, Tone } from "@/lib/demo";

/**
 * Agent activity as a run-history list (spec 4.11 .list-row): a filled status glyph, the event, a ×N count chip
 * when the same event repeats back to back, and the time as right-aligned meta. Presentation only: entries are
 * merged and tidied for display, the feed itself is unchanged.
 */

/** Internal pipeline state ("step: plan") is not product copy: drop it from the parenthetical. */
function tidy(text: string): string {
  return text
    .replace(/\s*\(([^)]*)\)/g, (_, inner: string) => {
      const parts = inner
        .split(",")
        .map((s) => s.trim())
        .filter((p) => p && !/^step\s*:/i.test(p));
      return parts.length ? ` (${parts.join(", ")})` : "";
    })
    .replace(/\s+([.,])/g, "$1")
    .trim();
}

interface Row extends ActivityEntry {
  n: number;
}

/** Consecutive identical events become one row with a count. */
function merge(entries: ActivityEntry[]): Row[] {
  const out: Row[] = [];
  for (const e of entries) {
    const text = tidy(e.text);
    const prev = out[out.length - 1];
    if (prev && prev.agent === e.agent && prev.text === text && prev.tone === e.tone) {
      prev.n += 1;
    } else {
      out.push({ ...e, text, n: 1 });
    }
  }
  return out;
}

function StatusGlyph({ tone }: { tone: Tone }) {
  const Glyph = tone === "accent" ? CircleAlert : CircleCheck;
  return (
    <span className="feed-status" data-tone={tone} aria-hidden="true">
      <Glyph size={16} strokeWidth={1.5} absoluteStrokeWidth focusable={false} />
    </span>
  );
}

export function ActivityFeed({ entries, limit }: { entries: ActivityEntry[]; limit?: number }) {
  const rows = merge(entries);
  const shown = limit ? rows.slice(0, limit) : rows;
  return (
    <div className="feed">
      {shown.map((e, i) => (
        <div className="feed-row" key={i} data-tone={e.tone}>
          <StatusGlyph tone={e.tone} />
          <span className="feed-text">
            <b>{e.agent}</b> {e.text}
          </span>
          {e.n > 1 && (
            <span className="count feed-count" title={`${e.n} times in a row`}>
              ×{e.n}
            </span>
          )}
          <span className="feed-time">{e.time}</span>
        </div>
      ))}
    </div>
  );
}
