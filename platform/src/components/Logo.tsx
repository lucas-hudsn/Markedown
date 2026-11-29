/**
 * The Markedown mark: two pillars and a down chevron between them, an "M" whose middle points down.
 * Three solid pieces with softly rounded corners, drawn in the text colour (see .logo-mark in globals.css).
 * The onboarding app draws the same paths in its header (onboarding/src/app/page.tsx).
 */
export function LogoMark({ height = 18 }: { height?: number }) {
  return (
    <svg
      className="logo-mark"
      viewBox="3.5 5 17 14"
      width={(height * 17) / 14}
      height={height}
      aria-hidden
      focusable={false}
    >
      <g fill="currentColor" stroke="currentColor" strokeWidth={1} strokeLinejoin="round">
        <path d="M4 5.5h2.4v13H4z" />
        <path d="M9.1 5.5 12 10.3l2.9-4.8v5L12 15.5l-2.9-5z" />
        <path d="M17.6 5.5H20v13h-2.4z" />
      </g>
    </svg>
  );
}
