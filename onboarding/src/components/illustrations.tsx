// Decorative pictures and the motion that goes with them. Nothing here carries content or behaviour: every
// element is hidden from screen readers, takes no pointer events and is positioned so it never moves the layout.
// The motion lives in globals.css ("illustration and motion"), inside prefers-reduced-motion: no-preference;
// without it every picture is simply still.

import { AudioLines, Check, Globe, Image as ImageIcon } from "./icons";

/**
 * The welcome page's picture: a brand system gathering around the guide. Hairline rings, the guide in the
 * middle, and on the rings what it reads: a palette, a typeface, a document, a picture, the web, a confirmed value.
 */
export function WelcomeArt() {
  return (
    <div className="welcome-art" aria-hidden>
      {/* hairline rings (elements of their own, so their breathing stays on the compositor) */}
      <span className="art-ring r3" />
      <span className="art-ring r2" />
      <span className="art-ring r1" />
      {/* one signal travelling the middle ring */}
      <span className="art-orbit">
        <i />
      </span>

      <span className="art-core">
        <span>
          <AudioLines size={20} />
        </span>
      </span>

      {/* a palette */}
      <span className="art-tile art-palette a1">
        <i style={{ background: "#266df0" }} />
        <i style={{ background: "#9b69ff" }} />
        <i style={{ background: "#0fc27b" }} />
        <i style={{ background: "#f5a300" }} />
      </span>

      {/* a typeface */}
      <span className="art-tile art-type a2">
        <b>Aa</b>
        <span className="art-bars">
          <i />
          <i />
        </span>
      </span>

      {/* a document: a page outline with a logo, a headline and lines of text */}
      <span className="art-tile art-doc a3">
        <svg width="30" height="38" viewBox="0 0 30 38" focusable={false}>
          <path d="M4.5.5h15l9 9v24a4 4 0 0 1-4 4h-20a4 4 0 0 1-4-4v-29a4 4 0 0 1 4-4Z" fill="#fff" stroke="#d3d8df" />
          <path d="M19.5.5v6a3 3 0 0 0 3 3h6" fill="none" stroke="#d3d8df" />
          <rect x="5" y="6" width="6" height="6" rx="1.5" fill="#266df0" />
          <rect x="5" y="16" width="15" height="2.5" rx="1.25" fill="#cad0d9" />
          <rect x="5" y="22" width="19" height="2" rx="1" fill="#e4e7ec" />
          <rect x="5" y="26.5" width="19" height="2" rx="1" fill="#e4e7ec" />
          <rect x="5" y="31" width="11" height="2" rx="1" fill="#e4e7ec" />
        </svg>
        <span className="art-bars">
          <i />
          <i />
          <i />
        </span>
      </span>

      {/* a picture */}
      <span className="art-tile a4">
        <i className="t-orange">
          <ImageIcon size={12} />
        </i>
        <b />
      </span>

      {/* the web */}
      <span className="art-tile a5">
        <i className="t-magenta">
          <Globe size={12} />
        </i>
        <b />
      </span>

      {/* a value the owner confirmed */}
      <span className="art-tile art-ok a6">
        <Check size={12} stroke={1.5} />
        <b />
      </span>
    </div>
  );
}

/**
 * The floor under the welcome page: a periwinkle wash with fine vertical pinstripes, faded in from the top,
 * on which the setup list stands like a window. Used once in the app.
 */
export function HeroWash() {
  return <div className="hero-wash" aria-hidden />;
}
