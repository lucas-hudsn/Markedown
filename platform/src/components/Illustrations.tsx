import { Brain, FileText, Globe, Palette, Sparkle, type LucideIcon } from "lucide-react";

/*
 * Decorative illustrations. Every one is aria-hidden, ignores the pointer and draws only geometry
 * (hairline rings, a dot grid, tinted icon tiles). Motion lives in the "illustration & motion"
 * section of globals.css and only runs under prefers-reduced-motion: no-preference.
 */

type Hue = "purple" | "blue" | "green" | "orange";

/** One tile per Copilot context source, parked on a ring at an irregular angle. */
const ORBIT: { scope: string; icon: LucideIcon; hue: Hue; ring: "a" | "b"; angle: number }[] = [
  { scope: "Brand file", icon: Palette, hue: "purple", ring: "a", angle: -146 },
  { scope: "Artifacts", icon: FileText, hue: "blue", ring: "b", angle: -38 },
  { scope: "Memory", icon: Brain, hue: "green", ring: "a", angle: 34 },
  { scope: "Sources", icon: Globe, hue: "orange", ring: "b", angle: 142 },
];

/** Raised white tile with the glyph of what is missing; leads an empty-state line. */
export function EmptyGlyph({ icon: Glyph }: { icon: LucideIcon }) {
  return (
    <span className="empty-glyph" aria-hidden="true">
      <Glyph size={14} strokeWidth={1.1} absoluteStrokeWidth aria-hidden focusable={false} />
    </span>
  );
}

/**
 * Idle "stage" for the Copilot panel: concentric hairline rings that breathe, a raised centre disc,
 * and the four context sources parked on the rings. A source switched off in the context chips turns grey.
 * It fills the free space under the greeting and hides itself when that space is too small.
 */
export function CopilotStage({ scopes }: { scopes: Record<string, boolean> }) {
  return (
    <div className="stage" aria-hidden="true">
      <div className="stage-grid" />
      <div className="stage-art">
        <svg className="stage-rings" viewBox="0 0 320 320" focusable="false">
          <circle className="stage-ring stage-ring-1" cx="160" cy="160" r="52" vectorEffect="non-scaling-stroke" />
          <circle className="stage-ring stage-ring-2" cx="160" cy="160" r="96" vectorEffect="non-scaling-stroke" />
          <circle className="stage-ring stage-ring-3" cx="160" cy="160" r="140" vectorEffect="non-scaling-stroke" />
        </svg>
        {(["a", "b"] as const).map((ring) => (
          <div className={`stage-orbit stage-orbit-${ring}`} key={ring}>
            {ORBIT.filter((t) => t.ring === ring).map((t) => (
              <span className="stage-pos" key={t.scope} style={{ ["--a" as string]: `${t.angle}deg` }}>
                <span className={`stage-tile stage-tile-${t.hue}`} data-on={scopes[t.scope] !== false}>
                  <t.icon size={14} strokeWidth={1.25} absoluteStrokeWidth aria-hidden focusable={false} />
                </span>
              </span>
            ))}
          </div>
        ))}
        <div className="stage-core">
          <Sparkle size={22} strokeWidth={1.25} absoluteStrokeWidth aria-hidden focusable={false} />
        </div>
      </div>
    </div>
  );
}
