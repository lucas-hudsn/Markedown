// Decorative pictures and the motion that goes with them. Nothing here carries content or behaviour: every
// element is hidden from screen readers, takes no pointer events and is positioned so it never moves the layout.
// The motion lives in globals.css ("illustration and motion"), inside prefers-reduced-motion: no-preference;
// without it every picture is simply still.

import { AudioLines, Check, FileText, Globe, Image as ImageIcon } from "./icons";

/**
 * The welcome page's picture: a brand system gathering around the guide. Hairline rings, the guide in the
 * middle, and on the rings what it reads: a palette, a typeface, a document, a social profile, the web, confirmed values.
 * The labels are sample words, like the words in a document picture.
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
        <span className="art-swatches">
          <i style={{ background: "#266df0" }} />
          <i style={{ background: "#9b69ff" }} />
          <i style={{ background: "#0fc27b" }} />
          <i style={{ background: "#f5a300" }} />
        </span>
        4 colours
      </span>

      {/* a typeface */}
      <span className="art-tile art-type a2">
        <b>Aa</b>
        Inter · 600
      </span>

      {/* a document */}
      <span className="art-tile a3">
        <i className="t-orange">
          <FileText size={12} />
        </i>
        brand-guide.pdf
      </span>

      {/* a social profile */}
      <span className="art-tile a4">
        <i className="t-magenta">
          <ImageIcon size={12} />
        </i>
        @yourbrand
      </span>

      {/* the web */}
      <span className="art-tile a5">
        <i className="t-blue">
          <Globe size={12} />
        </i>
        yourbrand.com
      </span>

      {/* values the owner confirmed */}
      <span className="art-tile art-ok a6">
        <Check size={12} stroke={1.5} />4 values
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
