import type { LucideIcon, LucideProps } from "lucide-react";

/** Icon sizes used in the UI: 12 inside pills, 14 in rows, menus and small buttons, 16 in buttons and headers, 20 in tiles. */
export type IconSize = 12 | 14 | 16 | 20;

const STROKE: Record<IconSize, number> = { 12: 1.15, 14: 1.25, 16: 1.25, 20: 1.25 };

interface Props extends Omit<LucideProps, "ref" | "size" | "strokeWidth" | "absoluteStrokeWidth"> {
  icon: LucideIcon;
  size?: IconSize;
}

/**
 * One place for icon geometry: hairline strokes that stay the same thickness at every size,
 * colour inherited from the text around it, hidden from assistive tech (labels live on the control).
 */
export function Icon({ icon: Glyph, size = 16, className, ...rest }: Props) {
  return (
    <Glyph
      size={size}
      strokeWidth={STROKE[size]}
      absoluteStrokeWidth
      aria-hidden
      focusable={false}
      className={className ? `icon ${className}` : "icon"}
      {...rest}
    />
  );
}
