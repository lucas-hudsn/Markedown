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
};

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
  p += 1 - Math.max(0, Math.min(1, l.confidence));
  if (want === "light") {
    if (l.tone === "light") p += 30; // a light mark is made for dark backgrounds
    if (!isLight(background)) p += 6; // cropped from a coloured area: it would bring a coloured box
  } else if (l.tone !== "light") p += 30;
  return p;
}

const ref = (f: SourceFile): LogoRef => ({
  file_id: f.id,
  image: f.logo!.image,
  source: f.name,
  how: f.logo!.how,
  tone: f.logo!.tone ?? null,
  background: f.logo!.background ?? "#FFFFFF",
  vector: f.logo!.has_svg,
});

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
export function chooseLogos(files: SourceFile[], preferIds: string[] = []): { on_light: LogoRef | null; on_dark: LogoRef | null; position: LogoPosition | null; position_from: string | null } {
  const prefer = new Set(preferIds);
  const withLogo = files.filter((f) => f.logo);
  const best = (want: "light" | "dark") => {
    const ranked = withLogo.map((f) => ({ f, p: penalty(f, want, prefer) })).sort((a, b) => a.p - b.p);
    return ranked[0] && ranked[0].p < 30 ? ref(ranked[0].f) : null;
  };
  const tally = (list: SourceFile[]) => {
    const counts = new Map<LogoPosition, number>();
    for (const f of list) {
      const pos = positionOf(f.logo!.how);
      if (pos) counts.set(pos, (counts.get(pos) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const own = withLogo.filter((f) => prefer.has(f.id) && f.kind !== "web");
  const documents = withLogo.filter((f) => f.kind !== "web");
  const fromOwn = tally(own);
  const position = fromOwn ?? tally(documents);
  return {
    on_light: best("light"),
    on_dark: best("dark"),
    position,
    position_from: fromOwn ? "your own examples of this document" : position ? "your documents" : null,
  };
}
