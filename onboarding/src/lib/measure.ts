// Measuring a PDF with MuPDF (the engine behind PyMuPDF, here as WebAssembly so it runs in Node).
// Returns every text run with font, size and colour, every filled shape with colour and area,
// and the values the document itself declares in writing (hex codes, font names).
// A page that is only a picture (a scan, or a PDF exported as images) has none of these: there the
// colours are counted in the pixels instead. Typefaces cannot be read from a picture.
// No model is involved: code measures.

import * as mupdf from "mupdf";
import { componentsToRgb, deltaE00, hexToOklch, rgbToHex } from "./color";

export type TextRun = {
  page: number;
  family: string; // "Helvetica Neue"
  raw_font: string; // "AAAAAA+HelveticaNeue-Bold"
  style: string; // "Bold", "Regular", "Italic" ...
  serif: boolean;
  size: number; // pt
  color: string; // #RRGGBB
  chars: number; // without whitespace
  sample: string;
};

export type Fill = { page: number; color: string; area: number; thin: boolean; background?: boolean };

/** A colour counted in the pixels of a picture-only page. `share` is its part of the page, 0..1. */
export type PixelColor = { page: number; color: string; share: number; role: "background" | "fill" | "text" };

export type Declared = {
  page: number;
  kind: "color" | "font" | "statement";
  value: string; // "#0050D8", "ABC Diatype", or a sentence such as the mission
  label: string; // text found next to it, e.g. "Signal Blue (primary)"; for a statement: "mission"
  role_hint: string; // primary | accent | text | background | heading | body | ""
};

export type Measurement = {
  pages: number;
  page_area: number[];
  body_size: number;
  runs: TextRun[];
  fills: Fill[];
  declared: Declared[];
  text: string[]; // plain text per page
  unit?: "pt" | "px"; // sizes are print points in a PDF, CSS pixels on a web page
  source?: "pdf" | "web";
  headline?: string; // the largest line of text near the top (web pages)
  pixels?: PixelColor[]; // colours of picture-only pages
  picture_pages?: number; // how many of the measured pages are pictures without text
  page_size?: [number, number]; // width and height of the first page, in the source's unit
  fingerprint?: number[][]; // a coarse brightness grid of the first pages: the same document saved twice has the same one
};

export type Line = { page: number; bbox: number[]; text: string };

const MAX_PAGES = 16;
const PICTURE_PAGE_MAX_CHARS = 12; // fewer characters than this and no shapes: the page is a picture
const PIXEL_WIDTH = 1000; // picture pages are counted at this width

export function measurePdf(data: Uint8Array): { measurement: Measurement; pngs: Uint8Array[] } {
  const doc = mupdf.Document.openDocument(data, "application/pdf");
  const total = doc.countPages();
  const pages = Math.min(total, MAX_PAGES);
  const runs = new Map<string, TextRun>();
  const fills = new Map<string, Fill>();
  const lines: Line[] = [];
  const pageArea: number[] = [];
  const text: string[] = [];
  const pngs: Uint8Array[] = [];
  const sizeChars = new Map<number, number>();
  const pixels: PixelColor[] = [];
  const fingerprint: number[][] = [];
  let picturePages = 0;
  let pageSize: [number, number] | undefined;

  for (let p = 0; p < pages; p++) {
    const page = doc.loadPage(p);
    const [x0, y0, x1, y1] = page.getBounds();
    const area = Math.max(1, (x1 - x0) * (y1 - y0));
    pageArea.push(area);
    if (p === 0) pageSize = [Math.round(x1 - x0), Math.round(y1 - y0)];
    let pageChars = 0;
    let pageFillArea = 0;

    // --- text: font, size and colour of every character --------------------------------
    let line: Line | null = null;
    let run: { key: string; text: string } | null = null;
    const pageLines: Line[] = [];
    const flushRun = () => {
      if (!run) return;
      const r = runs.get(run.key);
      const sample = run.text.replace(/\s+/g, " ").trim();
      if (r && sample.length > r.sample.length && sample.length <= 64) r.sample = sample;
      run = null;
    };
    // Default options keep a visual line together; "preserve-spans" would split it per text chunk.
    const st = page.toStructuredText("preserve-whitespace");
    st.walk({
      beginLine(bbox) {
        line = { page: p + 1, bbox: [...bbox], text: "" };
      },
      onChar(c, _origin, font, size, _quad, color) {
        if (line) line.text += c;
        const raw = font.getName();
        const { family, style } = fontFamily(raw, font.isBold(), font.isItalic());
        const hex = rgbToHex(componentsToRgb(color as unknown as number[]));
        const sz = Math.round(size * 2) / 2;
        const key = `${p + 1}|${family}|${style}|${sz}|${hex}`;
        if (!run || run.key !== key) {
          flushRun();
          run = { key, text: "" };
        }
        run.text += c;
        if (!c.trim()) return;
        let r = runs.get(key);
        if (!r) {
          r = { page: p + 1, family, raw_font: raw, style, serif: font.isSerif(), size: sz, color: hex, chars: 0, sample: "" };
          runs.set(key, r);
        }
        r.chars++;
        pageChars++;
        sizeChars.set(sz, (sizeChars.get(sz) ?? 0) + 1);
      },
      endLine() {
        flushRun();
        if (line && line.text.trim()) pageLines.push(line);
        line = null;
      },
    });
    flushRun();
    lines.push(...pageLines);
    text.push(pageLines.map((l) => l.text.trim()).join("\n"));

    // --- filled shapes: colour and area ---------------------------------------------------
    const device = new mupdf.Device({
      fillPath(path, _evenOdd, ctm, _colorspace, color, alpha) {
        if (alpha < 0.1) return;
        let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
        const pt = (x: number, y: number) => {
          const X = x * ctm[0] + y * ctm[2] + ctm[4];
          const Y = x * ctm[1] + y * ctm[3] + ctm[5];
          if (X < minx) minx = X;
          if (X > maxx) maxx = X;
          if (Y < miny) miny = Y;
          if (Y > maxy) maxy = Y;
        };
        path.walk({
          moveTo: pt,
          lineTo: pt,
          curveTo(a, b, c, d, e, f) {
            pt(a, b);
            pt(c, d);
            pt(e, f);
          },
        });
        const w = maxx - minx;
        const h = maxy - miny;
        if (!(w > 0 && h > 0)) return;
        const a = w * h;
        if (a > area * 0.92) return; // full-page background
        const hex = rgbToHex(componentsToRgb(color));
        const thin = Math.min(w, h) < 1.6;
        const key = `${p + 1}|${hex}|${thin ? "t" : "f"}`;
        const f = fills.get(key);
        if (f) f.area += a;
        else fills.set(key, { page: p + 1, color: hex, area: a, thin });
        pageFillArea += a;
      },
    });
    page.run(device, mupdf.Matrix.identity);
    device.close();

    // --- a picture of the page, for the labelling model and the UI (first 3 pages) -----------
    if (p < 3) {
      const scale = 720 / Math.max(1, x1 - x0);
      const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false);
      pngs.push(pix.asPNG());
      fingerprint.push(brightnessGrid(pix));
      pix.destroy();
    }

    // --- a page with no text and no shapes is a picture: count its colours in the pixels -------
    if (pageChars < PICTURE_PAGE_MAX_CHARS && pageFillArea < area * 0.05) {
      const scale = PIXEL_WIDTH / Math.max(1, x1 - x0);
      const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false);
      const found = pixelColors(pix, p + 1);
      pix.destroy();
      if (found.length) {
        pixels.push(...found);
        picturePages++;
      }
    }
    st.destroy();
    page.destroy();
  }
  doc.destroy();

  const bodySize = [...sizeChars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
  const allRuns = [...runs.values()];
  const families = [...new Set(allRuns.map((r) => r.family))];

  return {
    measurement: {
      pages: total,
      page_area: pageArea,
      body_size: bodySize,
      runs: allRuns,
      fills: [...fills.values()],
      declared: findDeclared(lines, families),
      text,
      unit: "pt",
      source: "pdf",
      pixels: pixels.length ? pixels : undefined,
      picture_pages: picturePages || undefined,
      page_size: pageSize,
      fingerprint,
    },
    pngs,
  };
}

type Pixmap = { getWidth(): number; getHeight(): number; getStride(): number; getNumberOfComponents(): number; getPixels(): Uint8ClampedArray };

/**
 * The flat colours of a picture page and the colour of its text.
 *
 * A flat colour (a background, a card, a solid block) is a sharp peak: many pixels of exactly that
 * colour and almost none of the colours next to it. A photo or a painted gradient spreads over many
 * neighbouring colours and is left out: its colours are not brand values.
 * Text is the most common dark grey among all pixels, anti-aliased edges included.
 */
function pixelColors(pix: Pixmap, page: number): PixelColor[] {
  const w = pix.getWidth();
  const h = pix.getHeight();
  const n = pix.getNumberOfComponents();
  const stride = pix.getStride();
  const px = pix.getPixels();
  const LEVELS = 64; // 6 bits per channel
  const TOL = 4; // a pixel is in a flat area if its neighbours 3 px right and down match this closely
  const D = 3;
  const flat = new Map<number, [number, number, number, number]>();
  const dark = new Map<number, [number, number, number, number]>();
  let total = 0;
  let darkTotal = 0;
  const bump = (m: Map<number, [number, number, number, number]>, key: number, r: number, g: number, b: number) => {
    const e = m.get(key);
    if (e) (e[0]++, (e[1] += r), (e[2] += g), (e[3] += b));
    else m.set(key, [1, r, g, b]);
  };
  for (let y = 0; y < h - D; y += 2)
    for (let x = 0; x < w - D; x += 2) {
      const i = y * stride + x * n;
      const r = px[i], g = px[i + 1], b = px[i + 2];
      total++;
      const j = i + D * n;
      const k = i + D * stride;
      const key = ((r >> 2) * LEVELS + (g >> 2)) * LEVELS + (b >> 2);
      if (
        Math.abs(px[j] - r) <= TOL && Math.abs(px[j + 1] - g) <= TOL && Math.abs(px[j + 2] - b) <= TOL &&
        Math.abs(px[k] - r) <= TOL && Math.abs(px[k + 1] - g) <= TOL && Math.abs(px[k + 2] - b) <= TOL
      )
        bump(flat, key, r, g, b);
      if (r + g + b < 330 && Math.max(r, g, b) - Math.min(r, g, b) < 14) (bump(dark, key, r, g, b), darkTotal++);
    }
  if (!total) return [];
  const hexOf = (e: [number, number, number, number]) => rgbToHex([e[1] / e[0] / 255, e[2] / e[0] / 255, e[3] / e[0] / 255]);

  const peaks: { color: string; share: number }[] = [];
  for (const [key, e] of flat) {
    if (e[0] / total < 0.004) continue;
    const bq = key % LEVELS;
    const gq = Math.floor(key / LEVELS) % LEVELS;
    const rq = Math.floor(key / (LEVELS * LEVELS));
    let around = 0;
    let isMax = true;
    for (let dr = -1; dr <= 1; dr++)
      for (let dg = -1; dg <= 1; dg++)
        for (let db = -1; db <= 1; db++) {
          if (!dr && !dg && !db) continue;
          const rr = rq + dr, gg = gq + dg, bb = bq + db;
          if (rr < 0 || gg < 0 || bb < 0 || rr >= LEVELS || gg >= LEVELS || bb >= LEVELS) continue;
          const o = flat.get((rr * LEVELS + gg) * LEVELS + bb);
          if (!o) continue;
          around += o[0];
          if (o[0] > e[0]) isMax = false;
        }
    if (!isMax || around > e[0] * 0.8) continue; // a gradient, not a flat colour
    const color = hexOf(e);
    const share = (e[0] + around) / total;
    const twin = peaks.find((k) => deltaE00(k.color, color) < 2);
    if (twin) twin.share += share;
    else peaks.push({ color, share });
  }
  peaks.sort((a, b) => b.share - a.share);

  const out: PixelColor[] = [];
  peaks.forEach((k, i) => {
    const { L, C } = hexToOklch(k.color);
    if (i === 0 && k.share >= 0.15) return void out.push({ page, color: k.color, share: round4(k.share), role: "background" });
    // a pale tint cannot be told from the end of a gradient: only clear colours and greys count
    if (C >= 0.035 && (C < 0.05 || k.share < 0.01)) return;
    if (C < 0.035 && L < 0.5 && k.share < 0.03) return; // small dark areas are text, counted below
    out.push({ page, color: k.color, share: round4(k.share), role: "fill" });
  });

  const text = [...dark.values()].sort((a, b) => b[0] - a[0])[0];
  if (text && text[0] / total >= 0.0004 && hexToOklch(hexOf(text)).L < 0.5) {
    const blocks = out.filter((o) => o.role !== "text" && hexToOklch(o.color).L < 0.5).reduce((s, o) => s + o.share, 0);
    // ink covers about a fifth of the area a line of text takes up
    const share = Math.min(0.25, Math.max(0, darkTotal / total - blocks) * 5);
    if (share > 0) out.push({ page, color: hexOf(text), share: round4(share), role: "text" });
  }
  return out;
}

/** An 8 × 8 grid of average brightness (0..255): enough to see that two files show the same page. */
function brightnessGrid(pix: Pixmap): number[] {
  const w = pix.getWidth();
  const h = pix.getHeight();
  const n = pix.getNumberOfComponents();
  const stride = pix.getStride();
  const px = pix.getPixels();
  const G = 8;
  const sum = new Array<number>(G * G).fill(0);
  const count = new Array<number>(G * G).fill(0);
  for (let y = 0; y < h; y += 4)
    for (let x = 0; x < w; x += 4) {
      const i = y * stride + x * n;
      const cell = Math.min(G - 1, Math.floor((y * G) / h)) * G + Math.min(G - 1, Math.floor((x * G) / w));
      sum[cell] += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      count[cell]++;
    }
  return sum.map((s, i) => Math.round(s / Math.max(1, count[i])));
}

/** Do two measurements show the same pages? Same page count and format, and the first pages look alike. */
export function samePages(a: Measurement, b: Measurement): boolean {
  if (!a.fingerprint?.length || !b.fingerprint?.length || a.pages !== b.pages) return false;
  const ratio = (m: Measurement) => (m.page_size ? m.page_size[0] / Math.max(1, m.page_size[1]) : 0);
  if (Math.abs(ratio(a) - ratio(b)) > 0.02) return false;
  const n = Math.min(a.fingerprint.length, b.fingerprint.length);
  let diff = 0;
  let cells = 0;
  for (let p = 0; p < n; p++)
    for (let i = 0; i < a.fingerprint[p].length; i++) {
      diff += Math.abs(a.fingerprint[p][i] - (b.fingerprint[p][i] ?? 0));
      cells++;
    }
  return cells > 0 && diff / cells < 5;
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** "AAAAAA+HelveticaNeue-Bold" → { family: "Helvetica Neue", style: "Bold" } */
export function fontFamily(raw: string, bold: boolean, italic: boolean): { family: string; style: string } {
  const name = raw.replace(/^[A-Z]{6}\+/, "");
  const [base, ...rest] = name.split(/[-,]/);
  let styleRaw = rest.join(" ");
  let fam = base.replace(/(PSMT|PS|MT)$/, "");
  // Style words glued to the family name, e.g. "Arial-BoldMT" or "FrutigerLTStd-Bold".
  styleRaw = styleRaw.replace(/(PSMT|PS|MT)$/, "");
  fam = fam
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]{2,})([A-Z][a-z])/g, "$1 $2") // "ABCDiatype" → "ABC Diatype", "DINPro" → "DIN Pro"
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  const s = styleRaw.replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  let style = s || "Regular";
  if (!s) style = bold && italic ? "Bold Italic" : bold ? "Bold" : italic ? "Italic" : "Regular";
  return { family: fam || name, style };
}

const ROLE_WORDS: [RegExp, string][] = [
  [/primary|primär|haupt|main\b/i, "primary"],
  [/accent|akzent|highlight/i, "accent"],
  [/secondary|sekundär/i, "secondary"],
  [/background|hintergrund|paper/i, "background"],
  [/\btext\b|schrift(farbe)?|\bcopy\b|\bink\b/i, "text"],
  [/head(ing|line)?s?\b|title|überschrift/i, "heading"],
  [/body|fließtext|flie(ss|ß)text|copy|running text/i, "body"],
];

/** Role words in a label: "Signal Blue (primary)" → ["primary"], "Headings, interface and running text" → ["heading", "body"]. */
export function roleHints(label: string, kind: "color" | "font"): string[] {
  const out: string[] = [];
  for (const [re, role] of ROLE_WORDS) {
    if (!re.test(label)) continue;
    const fontRole = role === "heading" || role === "body";
    if ((kind === "font") === fontRole && !out.includes(role)) out.push(role);
  }
  return out;
}

const STYLE_WORDS = /\b(regular|bold|italic|medium|light|semibold|black|book|roman|oblique|thin|heavy)\b/gi;
const STATEMENTS = /^(mission|vision|tagline|claim|slogan|purpose|our mission|our vision)\s*:?$/i;
const wholeWord = (haystack: string, needle: string) =>
  new RegExp(`(^|[^a-z0-9])${needle.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(haystack.toLowerCase());

/**
 * Values a source states in writing: "#0050D8" next to "Signal Blue (primary)", a typeface name next to
 * "Headings", a sentence under "Mission". Works on lines of text with their position, from a PDF or a web page.
 */
export function findDeclared(lines: Line[], families: string[], opts: { colors?: boolean } = {}): Declared[] {
  const out: Declared[] = [];
  const overlap = (a: number[], b: number[]) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const above = (l: Line) =>
    lines
      .filter((o) => o !== l && o.page === l.page && o.bbox[3] <= l.bbox[1] + 2 && l.bbox[1] - o.bbox[3] < 30 && overlap(o.bbox, l.bbox) > 0)
      .sort((a, b) => b.bbox[3] - a.bbox[3])[0];
  const below = (l: Line, max = 40) =>
    lines
      .filter((o) => o !== l && o.page === l.page && o.bbox[1] >= l.bbox[3] - 2 && o.bbox[1] - l.bbox[3] < max && overlap(o.bbox, l.bbox) > 0)
      .sort((a, b) => a.bbox[1] - b.bbox[1])[0];
  const leftOf = (l: Line) =>
    lines
      .filter((o) => o !== l && o.page === l.page && o.bbox[2] <= l.bbox[0] + 2 && Math.abs((o.bbox[1] + o.bbox[3]) / 2 - (l.bbox[1] + l.bbox[3]) / 2) < 9)
      .sort((a, b) => b.bbox[2] - a.bbox[2])[0];

  for (const l of lines) {
    const t = l.text.trim();

    // ---- colours: a hex code, named by the text before it or the line above
    if (opts.colors !== false)
      for (const m of t.matchAll(/#([0-9A-Fa-f]{6})\b/g)) {
        const before = t.slice(0, m.index).replace(/[:\-–·|]+\s*$/, "").trim();
        const label = /[A-Za-zÄÖÜäöü]{3}/.test(before) ? before : (above(l)?.text.trim() ?? "");
        const value = "#" + m[1].toUpperCase();
        if (!out.some((d) => d.kind === "color" && d.value === value && d.page === l.page))
          out.push({ page: l.page, kind: "color", value, label: label.slice(0, 60), role_hint: roleHints(label, "color")[0] ?? "" });
      }

    // ---- statements: the line under "Mission", "Vision", "Tagline" ...
    if (STATEMENTS.test(t)) {
      const next = below(l, 90)?.text.trim() ?? "";
      const kind = t.toLowerCase().replace(/^our /, "").replace(/\s*:$/, "");
      if (next.length >= 12 && next.length <= 240 && !out.some((d) => d.kind === "statement" && d.label === kind))
        out.push({ page: l.page, kind: "statement", value: next, label: kind, role_hint: "" });
    }

    // ---- typefaces: a family that is used in the source, named next to "Headings", "Body text" ...
    const words = t.split(/\s+/).length;
    if (words > 9) continue; // a sentence, not a specimen line
    for (const fam of families) {
      if (fam.length < 4 || !wholeWord(t, fam)) continue;
      const near = [leftOf(l), above(l), below(l)].filter(Boolean).map((o) => o!.text.trim());
      const hints = [...new Set(near.flatMap((label) => roleHints(label, "font")))];
      if (!hints.length) continue; // only count a font name that sits next to a role word
      // "ABC Diatype" on its own line is the family's full name; "Diatype 400 · 16/22" is not.
      const bare = t.replace(STYLE_WORDS, "").replace(/\s+/g, " ").trim();
      const name = words <= 4 && !/\d/.test(t) && bare.length >= fam.length && bare.length <= 40 ? bare : fam;
      const label = near.find((x) => roleHints(x, "font").length) ?? "";
      for (const hint of hints)
        if (!out.some((d) => d.kind === "font" && d.value === name && d.role_hint === hint))
          out.push({ page: l.page, kind: "font", value: name, label: label.slice(0, 60), role_hint: hint });
    }
  }
  return out;
}
