// Which of the logos found in the sources a document should carry, and where it sits.
//
// Every source may have a logo crop: the mark from an invoice's letterhead, the image in a website's header,
// a white mark on a red brochure cover. They are not interchangeable. A crop taken behind a cookie banner is
// dimmed; a white mark cannot stand on a white page; a mark cropped from a coloured area brings that colour
// along as a box. Before, the first source that had a logo won, which for Deutsche Bahn was the dimmed one.
// Pure code: used by the brand file, by every design system and by their pictures.

import { hexToOklch } from "./color";
import type { SourceFile } from "./types";

export type LogoRef = {
  file_id: string;
  /** file name of the crop under the session's upload folder (PNG) */
  image: string;
  source: string;
  how: string;
  tone: "dark" | "light" | "colour" | null;
  /** the colour behind the mark where it was found: the crop carries it */
  background: string;
  vector: boolean;
  /** only for a logo the brand scan named: its address. There is no crop of it, `image` is empty. */
  url?: string;
  /** "scan": found by Firecrawl's brand scan, not cropped by this app; never confirmed */
  found_by?: "scan";
  /** a scan's logo is never a confirmed one */
  confirmed?: false;
};

/**
 * The logo Firecrawl's brand scan named for a website, as an address. Only a real logo counts (not the site's
 * browser icon or share picture, which the scan falls back to), and only a web address or an inline picture:
 * anything else is not offered. MuPDF cannot draw SVG, so this app has no crop of it: it is offered by address.
 */
export function scanLogo(f: SourceFile): { url: string; vector: boolean } | null {
  const a = f.read_by === "firecrawl" ? f.scan?.assets : undefined;
  const url = a?.logoUrl?.trim();
  if (!url || (a!.logoSource !== "logo" && a!.logoSource !== "images.logo")) return null;
  if (!/^(https?:\/\/|data:image\/(svg\+xml|png|jpe?g|webp|gif)[;,])/i.test(url)) return null;
  return { url, vector: /^data:image\/svg|^https?:\/\/[^?#]*\.svg(?:[?#]|$)/i.test(url) };
}

/** What the scan's logo costs in the ranking: more than any crop of the app's own that fits the background. */
const SCAN_PENALTY = 24;

export type LogoPosition = "top left" | "top centre" | "top right" | "bottom left" | "bottom centre" | "bottom right";

const isLight = (hex: string) => {
  try {
    return hexToOklch(hex).L > 0.72;
  } catch {
    return true;
  }
};

/** Lower is better. `prefer`: the owner's own examples of the document in question. */
function penalty(f: SourceFile, want: "light" | "dark", prefer: Set<string>): number {
  const l = f.logo!;
  const background = l.background ?? "#FFFFFF";
  let p = 0;
  if (/overlay/i.test(l.how)) p += 8; // cropped behind a cookie banner: dimmed
  if (l.picked_by !== "model") p += 3; // code's own guess, no model looked
  if (!l.confirmed) p += 1;
  if (!l.has_svg) p += 1; // a vector copy is the cleaner mark
  if (!prefer.has(f.id)) p += 2;
  if (f.kind === "web") p += 1; // a header image is small; a document's mark is the printed one
  if (f.kind === "social") p += 6; // a profile picture: small, often on a coloured ground; the last resort
  p += 1 - Math.max(0, Math.min(1, l.confidence));
  if (want === "light") {
    if (l.tone === "light") p += 30; // a light mark is made for dark backgrounds
    if (!isLight(background)) p += 6; // cropped from a coloured area: it would bring a coloured box
  } else if (l.tone !== "light") p += 30;
  return p;
}

const scanRef = (f: SourceFile): LogoRef | null => {
  const s = scanLogo(f);
  return s ? { file_id: f.id, image: "", source: f.name, how: "named by the brand scan of the website; not cropped here", tone: null, background: "#FFFFFF", vector: s.vector, url: s.url, found_by: "scan", confirmed: false } : null;
};

const ref = (f: SourceFile): LogoRef => ({
  file_id: f.id,
  image: f.logo!.image,
  source: f.name,
  how: f.logo!.how,
  tone: f.logo!.tone ?? null,
  background: f.logo!.background ?? "#FFFFFF",
  vector: f.logo!.has_svg,
});

/**
 * Why a crop is a poor fit for one kind of background, in the words the ranking above uses; null if nothing
 * speaks against it. Card 6 shows this next to every logo the owner can pick.
 */
export function logoMisfit(f: SourceFile, want: "light" | "dark"): string | null {
  const l = f.logo;
  if (!l) return "This source has no logo.";
  const background = l.background ?? "#FFFFFF";
  if (want === "light" && l.tone === "light") return "A light mark: it is made for dark backgrounds and would not show on a light page.";
  if (want === "dark" && l.tone !== "light") return `Not a light mark: on a dark background it stands on a plate of the colour it was found on (${background}).`;
  if (/overlay/i.test(l.how)) return "Cropped behind a cookie banner: the crop is dimmed.";
  if (want === "light" && l.tone !== "dark" && !isLight(background)) return `Cropped from a coloured area (${background}): it brings that colour along as a box.`;
  return null;
}

/** "repeats top right on 12 of the first 12 pages" → top right */
export function positionOf(how: string): LogoPosition | null {
  const m = /\b(top|bottom) (left|centre|center|right)\b/i.exec(how);
  return m ? (`${m[1].toLowerCase()} ${m[2].toLowerCase().replace("center", "centre")}` as LogoPosition) : null;
}

/**
 * The logo for light backgrounds, the one for dark backgrounds (if the sources have one), and where the
 * brand puts its logo: on the owner's own examples of this document if there are any, else on its documents
 * in general. A website's header says nothing about where a letter carries its logo.
 */
export function chooseLogos(
  files: SourceFile[],
  preferIds: string[] = [],
  forced: { on_light?: string; on_dark?: string } = {},
): { on_light: LogoRef | null; on_dark: LogoRef | null; position: LogoPosition | null; position_from: string | null } {
  const prefer = new Set(preferIds);
  const withLogo = files.filter((f) => f.logo);
  // `forced`: the source whose crop the owner picked by hand for one background (card 6). A source that has
  // no logo any more forces nothing: the ranking below decides again.
  const scanned = files.filter((f) => !f.logo && scanLogo(f));
  const picked = (id: string | undefined) => {
    const f = id ? withLogo.find((x) => x.id === id) : undefined;
    const s = id ? scanned.find((x) => x.id === id) : undefined;
    return f ? ref(f) : s ? scanRef(s) : null;
  };
  const best = (want: "light" | "dark") => {
    const ranked: { r: LogoRef; p: number }[] = withLogo.map((f) => ({ r: ref(f), p: penalty(f, want, prefer) }));
    // The scan names one logo without saying what colour it is: it is offered for light backgrounds only, and
    // only where no crop of the app's own fits.
    if (want === "light") for (const f of scanned) ranked.push({ r: scanRef(f)!, p: SCAN_PENALTY });
    ranked.sort((a, b) => a.p - b.p);
    return ranked[0] && ranked[0].p < 30 ? ranked[0].r : null;
  };
  const tally = (list: SourceFile[]) => {
    const counts = new Map<LogoPosition, number>();
    for (const f of list) {
      const pos = positionOf(f.logo!.how);
      if (pos) counts.set(pos, (counts.get(pos) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const own = withLogo.filter((f) => prefer.has(f.id) && f.kind !== "web" && f.kind !== "social");
  const documents = withLogo.filter((f) => f.kind !== "web" && f.kind !== "social");
  const fromOwn = tally(own);
  const position = fromOwn ?? tally(documents);
  return {
    on_light: picked(forced.on_light) ?? best("light"),
    on_dark: picked(forced.on_dark) ?? best("dark"),
    position,
    position_from: fromOwn ? "your own examples of this document" : position ? "your documents" : null,
  };
}
