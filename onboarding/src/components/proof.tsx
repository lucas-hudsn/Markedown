"use client";

// A sample slide drawn from the values onboarding holds right now. It is the proof at the end ("does this
// look like you?") and the picture inside an A/B question: the same slide twice, one value swapped.
// Everything is computed in the browser from the session. No model, no request.

import { useEffect, useState } from "react";
import { contrast } from "@/lib/color";
import type { Session } from "@/lib/types";

export type BrandTheme = {
  name: string;
  primary: string | null;
  accent: string | null;
  secondary: string | null;
  background: string;
  surface: string;
  text: string;
  headingFont: string | null;
  bodyFont: string | null;
  logo: string | null; // address of the logo crop
};

/** Which part of the theme a token path stands for; null for paths the slide does not show. */
export function themeKey(path: string): keyof BrandTheme | null {
  const map: Record<string, keyof BrandTheme> = {
    "color.primary": "primary",
    "color.accent": "accent",
    "color.secondary": "secondary",
    "color.background": "background",
    "color.surface": "surface",
    "color.text": "text",
    "font.heading": "headingFont",
    "font.body": "bodyFont",
  };
  return map[path] ?? null;
}

export function themeFromSession(session: Session): BrandTheme {
  const value = (path: string) => session.tokens.find((t) => t.path === path && t.status !== "accident")?.value ?? null;
  const background = value("color.background") ?? "#FFFFFF";
  const withLogo = session.files.find((f) => f.logo);
  return {
    name: session.company?.name ?? "Your company",
    primary: value("color.primary"),
    accent: value("color.accent"),
    secondary: value("color.secondary"),
    background,
    surface: value("color.surface") ?? background,
    // without a measured text colour: black or white, whichever reads on the background
    text: value("color.text") ?? readable(background),
    headingFont: value("font.heading"),
    bodyFont: value("font.body"),
    logo: withLogo?.logo ? `/api/file?sessionId=${session.id}&name=${withLogo.logo.image}` : null,
  };
}

/** Black or white, whichever has more contrast on the fill. */
const readable = (fill: string) => (contrast("#FFFFFF", fill) >= contrast("#000000", fill) ? "#FFFFFF" : "#000000");
// When the brand's typeface is not on this computer the slide needs a stand-in of the same kind: a serif
// for a serif. The name is all there is to go by here, so this is a short list of well-known serif names.
const SERIF_NAME = /serif|georgia|times|tiempos|garamond|minion|caslon|baskerville|bodoni|didot|playfair|merriweather|lora|palatino|cambria|charter|freight text|source serif|noto serif|pt serif|libre/i;
const standIn = (family: string | null) => (family && SERIF_NAME.test(family) && !/sans/i.test(family) ? "Georgia, 'Times New Roman', serif" : "system-ui, 'Helvetica Neue', Arial, sans-serif");
const stack = (family: string | null) => (family ? `"${family.replace(/"/g, "")}", ${standIn(family)}` : standIn(family));

/**
 * The slide. Sizes are in cqw (hundredths of the slide's own width), so it scales with its box.
 * `mark` puts a dashed ring around the parts one theme value drives, for an A/B pair.
 */
export function Slide({ theme, mark }: { theme: BrandTheme; mark?: keyof BrandTheme | null }) {
  const primary = theme.primary ?? theme.text;
  const accent = theme.accent ?? primary;
  // the app's own marker, not the brand's: a hairline in the app's accent stroke, as on a part of a document picture
  const ring = (...keys: (keyof BrandTheme)[]) => (mark && keys.includes(mark) ? { outline: "max(1.5px, 0.3cqw) solid #266df0", outlineOffset: "1.4cqw" } : {});
  const heading = stack(theme.headingFont);
  const body = stack(theme.bodyFont);
  return (
    <div
      className="proof-slide"
      style={{ containerType: "inline-size", aspectRatio: "16 / 9", width: "100%", background: theme.background, color: theme.text, borderRadius: 8, border: "1px solid rgba(0,0,0,.12)", overflow: "hidden", position: "relative" }}
    >
      <div style={{ position: "absolute", inset: "6cqw 6cqw 5cqw 6cqw", display: "flex", flexDirection: "column", ...ring("background") }}>
        <div style={{ display: "flex", alignItems: "center", gap: "2cqw", minHeight: "7cqw" }}>
          {theme.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={theme.logo} alt="" style={{ maxHeight: "7cqw", maxWidth: "26cqw" }} />
          ) : (
            <b style={{ fontFamily: heading, fontSize: "3.4cqw", ...ring("headingFont") }}>{theme.name}</b>
          )}
          <span style={{ marginLeft: "auto", fontFamily: body, fontSize: "2.2cqw", opacity: 0.6 }}>Sample slide</span>
        </div>
        {/* flexShrink 0: in the full column the empty bar was squeezed to 0 px, so the accent it shows (and its marker)
            vanished. Its top margin gives back its own height, so everything below stays where it was. */}
        <div style={{ width: "9cqw", height: "0.9cqw", flexShrink: 0, background: accent, marginTop: "4.1cqw", ...ring("accent") }} />
        <div style={{ fontFamily: heading, fontSize: "6.4cqw", lineHeight: 1.1, fontWeight: 600, marginTop: "2.4cqw", maxWidth: "62cqw", ...ring("headingFont", "text") }}>A headline in your heading typeface</div>
        <div style={{ fontFamily: body, fontSize: "2.9cqw", lineHeight: 1.45, marginTop: "2.4cqw", maxWidth: "52cqw", ...ring("bodyFont") }}>
          Body text in your body typeface. Colours, type and logo exactly as they were found in your sources.
        </div>
        <div style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: "2.4cqw" }}>
          <span style={{ fontFamily: body, fontSize: "2.6cqw", fontWeight: 600, padding: "1.3cqw 3cqw", borderRadius: "1.2cqw", background: primary, color: readable(primary), ...ring("primary") }}>Primary button</span>
          {theme.secondary && (
            <span style={{ fontFamily: body, fontSize: "2.6cqw", fontWeight: 600, padding: "1.3cqw 3cqw", borderRadius: "1.2cqw", background: theme.secondary, color: readable(theme.secondary), ...ring("secondary") }}>Secondary</span>
          )}
        </div>
      </div>
      <div
        style={{ position: "absolute", right: "6cqw", top: "20cqw", width: "22cqw", padding: "3cqw", borderRadius: "1.6cqw", background: theme.surface, border: "0.2cqw solid rgba(128,128,128,.25)", fontFamily: body, ...ring("surface") }}
      >
        <div style={{ fontFamily: heading, fontSize: "6cqw", fontWeight: 600, lineHeight: 1, color: accent, whiteSpace: "nowrap", width: "fit-content", ...ring("accent") }}>42 %</div>
        <div style={{ fontSize: "2.2cqw", opacity: 0.7, marginTop: "1cqw" }}>a number in your accent colour</div>
      </div>
    </div>
  );
}

/** Typefaces of the theme this browser cannot draw: the slide then shows a stand-in, and has to say so. */
export function useMissingFonts(theme: BrandTheme): string[] {
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => {
    const families = [...new Set([theme.headingFont, theme.bodyFont].filter((f): f is string => !!f))];
    // document.fonts.check() says yes to a typeface nobody has, so measure: a family that draws a sample
    // exactly as wide as both a serif and a monospace fallback on their own is not there.
    try {
      const ctx = document.createElement("canvas").getContext("2d")!;
      const width = (font: string) => ((ctx.font = `72px ${font}`), ctx.measureText("mmmmlliiWWQQ 0123").width);
      const there = (f: string) => ["monospace", "serif"].some((generic) => width(`"${f.replace(/"/g, "")}", ${generic}`) !== width(generic));
      setMissing(families.filter((f) => !there(f)));
    } catch {
      setMissing([]);
    }
  }, [theme.headingFont, theme.bodyFont]);
  return missing;
}

/**
 * "Does this look like you?" The slide, what is still open, and one button that confirms everything
 * nothing contradicts.
 */
export function ProofCard(props: { session: Session; busy: boolean; onConfirm: () => void }) {
  const { session } = props;
  const theme = themeFromSession(session);
  const missing = useMissingFonts(theme);
  const settled = session.tokens.filter((t) => t.status === "derived").length;
  const logoOpen = session.files.some((f) => f.logo && !f.logo.confirmed);
  const toConfirm = settled + (logoOpen ? 1 : 0);
  const confirmed = session.tokens.filter((t) => t.status === "confirmed" || t.status === "flexible").length;
  const open = session.questions.filter((q) => q.status === "open").length;
  const parked = session.questions.filter((q) => q.status === "parked").length;
  const text = contrast(theme.text, theme.background);
  const mostlyDone = confirmed > toConfirm;
  return (
    <section className={`card ${toConfirm ? "now" : "past"}`}>
      <header>
        <span className="num">7</span>
        <h2>Does this look like you?</h2>
        <div className="card-aside">
          {/* after "Looks right": what is confirmed shows as done, next to what is left */}
          {toConfirm > 0 && mostlyDone && <span className="count done">{confirmed} confirmed</span>}
          <span className={`count ${toConfirm ? "" : "done"}`}>{toConfirm ? `${toConfirm} not yet confirmed` : `${confirmed} confirmed`}</span>
        </div>
      </header>
      {/* the slide on a dotted well, centred (the well is chrome; the slide is the customer's) */}
      <div className="proof-well">
        <div style={{ maxWidth: 560 }}>
          <Slide theme={theme} />
        </div>
      </div>
      {missing.length > 0 && <p className="hint">Stand-in typeface: {missing.join(" and ")} {missing.length === 1 ? "is" : "are"} not installed on this computer, so the slide shows a substitute.</p>}
      {text < 4.5 && <p className="hint">The text colour on the background reaches {text.toFixed(2)}:1; 4.5:1 is the usual minimum for body text.</p>}
      {!theme.primary && <p className="hint">No brand colour was found yet, so the button uses the text colour.</p>}
      <div className="row end">
        {(open > 0 || parked > 0) && (
          <span className="count" style={{ marginRight: "auto" }}>
            {[open ? `${open} ${open === 1 ? "question is" : "questions are"} still open` : "", parked ? `${parked} smaller ${parked === 1 ? "point is" : "points are"} parked` : ""].filter(Boolean).join(" · ")}; those values stay as they are.
          </span>
        )}
        {/* most of it confirmed: what is left is a small secondary action, no longer the card's blue call */}
        <button className={mostlyDone && toConfirm ? "secondary sm" : "primary"} disabled={props.busy || !toConfirm} onClick={props.onConfirm}>
          {toConfirm ? `Looks right — confirm ${toConfirm === 1 ? "it" : `all ${toConfirm}`}` : "All confirmed"}
        </button>
      </div>
    </section>
  );
}
