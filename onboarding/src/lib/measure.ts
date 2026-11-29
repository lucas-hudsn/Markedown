// Measuring a PDF with MuPDF (the engine behind PyMuPDF, here as WebAssembly so it runs in Node).
// Returns every text run with font, size and colour, every filled shape with colour and area,
// and the values the document itself declares in writing (hex codes, font names).
// A page that is only a picture (a scan, or a PDF exported as images) has none of these: there the
// colours are counted in the pixels instead. Typefaces cannot be read from a picture.
// No model is involved: code measures.

import * as mupdf from "mupdf";
import { componentsToRgb, deltaE00, hexToOklch, rgbToHex, type RGB } from "./color";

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

export type Fill = {
  page: number;
  color: string;
  area: number;
  thin: boolean;
  background?: boolean;
  spot?: string; // the name of the ink when the file draws this colour as a spot colour, e.g. "PANTONE 1505 C"
};

/** A colour counted in the pixels of a picture-only page. `share` is its part of the page, 0..1. */
export type PixelColor = { page: number; color: string; share: number; role: "background" | "fill" | "text" };

export type Declared = {
  page: number;
  kind: "color" | "font" | "statement";
  value: string; // "#0050D8", "ABC Diatype", or a sentence such as the mission
  label: string; // text found next to it, e.g. "Signal Blue (primary)"; for a statement: "mission"
  role_hint: string; // primary | accent | text | background | heading | body | ""
  // colours only: what else the source prints for the same colour, as written ("PANTONE 286 C", "100/70/0/0")
  systems?: { pantone?: string; ral?: string; hks?: string; ncs?: string; cmyk?: string; rgb?: string };
  from?: "hex" | "rgb" | "cmyk" | "swatch"; // where `value` comes from; "cmyk" is converted by MuPDF, "swatch" is the colour drawn next to a name
  drawn?: { value: string; delta_e: number }; // the swatch drawn beside the written value, and how far the two are apart (ΔE00)
};

/** A filled shape of swatch size with its place on the page: what a written colour value may sit on or next to. */
export type Swatch = { page: number; bbox: number[]; color: string; spot?: string };

/**
 * What a website's stylesheet says by name, and how its buttons and boxes are shaped.
 * A CSS variable is a hint for a role ("--primary"), not a statement by the brand: a framework ships
 * variables with its own default values, so a colour only counts when the page really uses it.
 */
export type CssFacts = {
  vars: { name: string; scope: "root" | "dark"; kind: "color" | "radius" | "font"; value: string; role: string; used?: boolean }[];
  fonts: { family: string; weights: string[] }[]; // @font-face: the faces the site ships
  buttons: { fill: string | null; text: string | null; border: string | null; radius: number; pill: boolean; count: number }[];
  radii: { radius: number; pill: boolean; count: number }[]; // corner radius of boxes with their own background, in px
  theme_color?: string; // <meta name="theme-color">
  // experiment (FEATURE_BRAND_IMPORT): roles an outside brand scan names for colours of the page. Like a variable's name: a hint.
  named?: { role: string; value: string; by: string }[];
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
  source?: "pdf" | "web" | "office" | "social"; // office: a PowerPoint or Word file, read from its XML (office.ts); social: an Instagram profile, each post picture a "page" (social/instagram.ts)
  headline?: string; // the largest line of text near the top (web pages)
  pixels?: PixelColor[]; // colours of picture-only pages; on a web page, the flat colours in its large pictures
  picture_pages?: number; // how many of the measured pages are pictures without text
  page_size?: [number, number]; // width and height of the first page, in the source's unit
  margins?: Margins; // PDF only: the typical distance of the text from each page edge, in pt (median over the text pages)
  fingerprint?: number[][]; // a coarse brightness grid of the first pages: the same document saved twice has the same one
  css?: CssFacts; // web pages only
  social_links?: string[]; // web pages only: links to Instagram profiles found on the page, as written there (untrusted; social/handle.ts decides what is a profile)
};

export type Line = { page: number; bbox: number[]; text: string };
export type Margins = { top: number; right: number; bottom: number; left: number };

const MARGIN_MIN_LINES = 3; // a page with fewer lines says nothing about its margins

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Margins of a document, measured: for each text page the gap between the page edge and the outermost line,
 *  then the median over pages. Picture pages and pages with fewer than 3 lines are left out. Null if no page counts. */
export function measureMargins(lines: Line[], bounds: number[][], skip: ReadonlySet<number> = new Set()): Margins | null {
  const offsets: number[][] = [[], [], [], []];
  bounds.forEach((b, i) => {
    const page = i + 1;
    if (skip.has(page)) return;
    const own = lines.filter((l) => l.page === page);
    if (own.length < MARGIN_MIN_LINES) return;
    offsets[0].push(Math.min(...own.map((l) => l.bbox[1])) - b[1]);
    offsets[1].push(b[2] - Math.max(...own.map((l) => l.bbox[2])));
    offsets[2].push(b[3] - Math.max(...own.map((l) => l.bbox[3])));
    offsets[3].push(Math.min(...own.map((l) => l.bbox[0])) - b[0]);
  });
  if (!offsets[0].length) return null;
  const [top, right, bottom, left] = offsets.map((o) => Math.round(Math.max(0, median(o)) * 10) / 10);
  return { top, right, bottom, left };
}

const MAX_PAGES = 16;
const PICTURE_PAGE_MAX_CHARS = 12; // fewer characters than this and no shapes: the page is a picture
const PIXEL_WIDTH = 1000; // picture pages are counted at this width

// ----------------------------------------------------------------------------- colour of a shape
// A PDF states a colour in the colour space of its producer: DeviceGray, RGB, CMYK, an ICC profile, or
// a spot ink ("Separation") with one component, the tint. Reading the components as if they were RGB
// turns a spot colour at 100 % into white and gets CMYK visibly wrong. So MuPDF converts: one pixel is
// painted through its own draw device, with its own colour management, and read back.
const srgbCache = new Map<string, RGB | null>();
let probePixmap: mupdf.Pixmap | null = null;
let probePath: mupdf.Path | null = null;

function toSrgb(cs: mupdf.ColorSpace, color: number[]): RGB | null {
  const name = cs.getName();
  const type = cs.getType();
  if (type === "Gray" && name === "DeviceGray" && color.length === 1) return [color[0], color[0], color[0]];
  if (type === "RGB" && /DeviceRGB|sRGB/i.test(name) && color.length === 3) return [color[0], color[1], color[2]];
  // MuPDF's JavaScript build paints with 1, 3 or 4 components; an ink set of 2 or 5+ cannot be converted here.
  if (color.length !== 1 && color.length !== 3 && color.length !== 4) return null;
  const key = `${name}|${color.map((v) => v.toFixed(4)).join(",")}`;
  const hit = srgbCache.get(key);
  if (hit !== undefined) return hit;
  let out: RGB | null = null;
  try {
    probePixmap ??= new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 1, 1], false);
    if (!probePath) {
      probePath = new mupdf.Path();
      probePath.rect(0, 0, 1, 1);
    }
    probePixmap.clear(255);
    const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, probePixmap);
    dev.fillPath(probePath, false, mupdf.Matrix.identity, cs, color as unknown as mupdf.Color, 1);
    dev.close();
    const px = probePixmap.getPixels();
    out = [px[0] / 255, px[1] / 255, px[2] / 255];
  } catch {
    out = null; // a colour space MuPDF cannot paint: leave the shape out instead of guessing
  }
  if (srgbCache.size > 20_000) srgbCache.clear();
  srgbCache.set(key, out);
  return out;
}

/** "Separation(DeviceCMYK,PANTONE 137 C)" → "PANTONE 137 C". Process inks and "All"/"None" are not brand inks. */
function spotName(cs: mupdf.ColorSpace): string | undefined {
  if (cs.getType() !== "Separation") return undefined;
  const name = /^Separation\(.*,([^,]*)\)$/.exec(cs.getName())?.[1].trim();
  return name && !/^(all|none|cyan|magenta|yellow|black)$/i.test(name) ? name : undefined;
}

/** Bounding box of a path on the page. */
function pathBounds(path: mupdf.Path, ctm: number[]): [number, number, number, number] {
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
  return [minx, miny, maxx, maxy];
}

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
  const pageBounds: number[][] = [];
  const picturePageNumbers = new Set<number>();
  let pageSize: [number, number] | undefined;
  const swatches: Swatch[] = [];

  for (let p = 0; p < pages; p++) {
    const page = doc.loadPage(p);
    const [x0, y0, x1, y1] = page.getBounds();
    const area = Math.max(1, (x1 - x0) * (y1 - y0));
    pageArea.push(area);
    pageBounds.push([x0, y0, x1, y1]);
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

    // --- shapes: colour and area of every fill, and of every stroked line -----------------------
    const addShape = (hex: string, a: number, thin: boolean, spot?: string) => {
      const key = `${p + 1}|${hex}|${thin ? "t" : "f"}`;
      const f = fills.get(key);
      if (f) {
        f.area += a;
        if (spot && !f.spot) f.spot = spot;
      } else fills.set(key, { page: p + 1, color: hex, area: a, thin, ...(spot ? { spot } : {}) });
    };
    const device = new mupdf.Device({
      fillPath(path, _evenOdd, ctm, colorspace, color, alpha) {
        if (alpha < 0.1) return;
        const [minx, miny, maxx, maxy] = pathBounds(path, ctm);
        const w = maxx - minx;
        const h = maxy - miny;
        if (!(w > 0 && h > 0)) return;
        const a = w * h;
        if (a > area * 0.92) return; // full-page background
        const rgb = toSrgb(colorspace, color);
        if (!rgb) return;
        const spot = spotName(colorspace);
        addShape(rgbToHex(rgb), a, Math.min(w, h) < 1.6, spot);
        pageFillArea += a;
        // not a rule or a glyph, not a page panel: a shape a colour value can be printed on or beside
        if (w >= 12 && h >= 12 && a >= 400 && a <= area * 0.2 && swatches.length < 4000) swatches.push({ page: p + 1, bbox: [minx, miny, maxx, maxy], color: rgbToHex(rgb), ...(spot ? { spot } : {}) });
      },
      // A rule or a frame is often stroked, not filled: the same line, drawn the other way.
      strokePath(path, stroke, ctm, colorspace, color, alpha) {
        if (alpha < 0.1) return;
        const [minx, miny, maxx, maxy] = pathBounds(path, ctm);
        const length = Math.max(maxx - minx, maxy - miny);
        if (!(length > 0) || !Number.isFinite(length)) return;
        const rgb = toSrgb(colorspace, color);
        if (!rgb) return;
        const width = Math.max(0.1, stroke.getLineWidth() * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])));
        addShape(rgbToHex(rgb), length * width, width < 1.6, spotName(colorspace));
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
        picturePageNumbers.add(p + 1);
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
      declared: findDeclared(lines, families, { swatches }),
      text,
      unit: "pt",
      source: "pdf",
      pixels: pixels.length ? pixels : undefined,
      picture_pages: picturePages || undefined,
      page_size: pageSize,
      margins: measureMargins(lines, pageBounds, picturePageNumbers) ?? undefined,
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

/**
 * The flat colours of one picture (PNG or JPEG bytes): a swatch, a colour block, a specification sheet.
 * A brand guide on the web often shows its colours this way and never writes the values as text.
 * Photos and gradients give nothing, as on a picture page of a PDF. The colour of text is left out.
 */
export function flatColorsOfPicture(data: Uint8Array): { color: string; share: number }[] {
  const image = new mupdf.Image(data);
  const pix = image.toPixmap();
  try {
    return pixelColors(pix, 1)
      .filter((c) => c.role !== "text")
      .map(({ color, share }) => ({ color, share }));
  } finally {
    pix.destroy();
    image.destroy();
  }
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

// Two documents from one template (two invoices, two letters) look alike in an 8 × 8 grid: mostly white,
// with the letterhead in the same place. Measured on real files, 28 Nov: two different BahnCard invoices
// differ by 1.9 per cell, a document and a picture-only copy of itself by 0.6 to 4.6. So the grid alone
// cannot tell them apart, and what the pages say has to decide wherever it can be read.
const SAME_LOOK_MAX_DIFF = 5; // average brightness difference per cell
const SAME_TEXT_MIN_SHARE = 0.9; // share of text lines two copies of one document have in common
const TEXT_LAYER_MIN_LINES = 5; // fewer lines than this and the file is treated as pictures
const PICTURE_MATCH_MIN_COSINE = 0.98; // different invoices reach 0.96; a copy of the same document 0.986 and more
const PICTURE_MATCH_MIN_INK = 10; // average darkness per cell (0..255); a letter has about 6, and that says too little

/** The distinct lines of a measurement's text, without case and spacing. */
function textLines(m: Measurement): Set<string> {
  const lines = new Set<string>();
  for (const page of m.text ?? [])
    for (const l of page.split("\n")) {
      const line = l.replace(/\s+/g, " ").trim().toLowerCase();
      if (line.length > 2) lines.add(line);
    }
  return lines;
}

/**
 * Are two files the same document saved twice (an export and a scan of it, say)? Same page count and
 * format, and the first pages look alike. On top of that:
 * - if both have a text layer, the text decides: two invoices from one template are two documents;
 * - if one of them is pictures only, the look has to carry it alone, so the pages must match closely
 *   and must not be nearly empty.
 */
export function samePages(a: Measurement, b: Measurement): boolean {
  if (!a.fingerprint?.length || !b.fingerprint?.length || a.pages !== b.pages) return false;
  const ratio = (m: Measurement) => (m.page_size ? m.page_size[0] / Math.max(1, m.page_size[1]) : 0);
  if (Math.abs(ratio(a) - ratio(b)) > 0.02) return false;
  const n = Math.min(a.fingerprint.length, b.fingerprint.length);
  let diff = 0;
  let cells = 0;
  let inkA = 0;
  let inkB = 0;
  let dot = 0;
  let sqA = 0;
  let sqB = 0;
  for (let p = 0; p < n; p++)
    for (let i = 0; i < a.fingerprint[p].length; i++) {
      const x = 255 - a.fingerprint[p][i];
      const y = 255 - (b.fingerprint[p][i] ?? 255);
      diff += Math.abs(x - y);
      inkA += x;
      inkB += y;
      dot += x * y;
      sqA += x * x;
      sqB += y * y;
      cells++;
    }
  if (!cells || diff / cells >= SAME_LOOK_MAX_DIFF) return false;

  const linesA = textLines(a);
  const linesB = textLines(b);
  if (linesA.size >= TEXT_LAYER_MIN_LINES && linesB.size >= TEXT_LAYER_MIN_LINES) {
    let shared = 0;
    for (const l of linesA) if (linesB.has(l)) shared++;
    return shared / (linesA.size + linesB.size - shared) >= SAME_TEXT_MIN_SHARE;
  }
  const cosine = sqA && sqB ? dot / Math.sqrt(sqA * sqB) : 0;
  return cosine >= PICTURE_MATCH_MIN_COSINE && Math.min(inkA, inkB) / cells >= PICTURE_MATCH_MIN_INK;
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
const STATEMENTS = /^(?:(?:our|unsere?) )?(mission|vision|tagline|claim|slogan|purpose|values|werte|zweck)\s*:?$/i;
/** "Our Values:" → values; German headings land on the same labels. */
const statementKind = (heading: string) => {
  const k = heading.toLowerCase().replace(/^(?:our|unsere?) /, "").replace(/\s*:$/, "");
  return k === "werte" ? "values" : k === "zweck" ? "purpose" : k;
};
const ENDS_SENTENCE = /[.!?…]["”»’')\]]*$/u;
const wholeWord = (haystack: string, needle: string) =>
  new RegExp(`(^|[^a-z0-9])${needle.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(haystack.toLowerCase());

/**
 * Values a source states in writing: "#0050D8" next to "Signal Blue (primary)", a typeface name next to
 * "Headings", a sentence under "Mission". Works on lines of text with their position, from a PDF or a web page.
 */
export function findDeclared(lines: Line[], families: string[], opts: { colors?: boolean; swatches?: Swatch[] } = {}): Declared[] {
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
        const label = colourName(l, before, above);
        const value = "#" + m[1].toUpperCase();
        if (!out.some((d) => d.kind === "color" && d.value === value && d.page === l.page))
          out.push({ page: l.page, kind: "color", value, label: label.slice(0, 60), role_hint: roleHints(label, "color")[0] ?? "" });
      }

    // ---- statements: what stands under "Mission", "Vision", "Values", "Tagline" …
    // Not only the first line: a mission that wraps over three lines is one sentence, and values are a list.
    // The lines are joined until the sentence ends, a gap opens, or the next heading comes.
    if (STATEMENTS.test(t)) {
      const kind = statementKind(t);
      const parts: string[] = [];
      let prev = l;
      for (let i = 0; i < 8; i++) {
        const height = Math.max(6, prev.bbox[3] - prev.bbox[1]);
        const next = below(prev, i === 0 ? 90 : height * 1.1);
        const text = next?.text.trim() ?? "";
        if (!next || !text || STATEMENTS.test(text)) break;
        const short = text.split(/\s+/).length <= 4 && !ENDS_SENTENCE.test(text);
        // after a finished sentence, a short line without a full stop is the next heading, not more of this statement
        if (i > 0 && kind !== "values" && short && ENDS_SENTENCE.test(parts[parts.length - 1])) break;
        parts.push(text);
        prev = next;
        const soFar = parts.join(" ");
        if (soFar.length >= 400) break;
        if (kind !== "values" && ENDS_SENTENCE.test(text) && soFar.length >= 40) break;
      }
      // a list of short lines ("Curious", "Direct", "Kind") is joined with commas, running text with spaces
      const list = parts.length > 1 && parts.every((p) => p.split(/\s+/).length <= 4 && !ENDS_SENTENCE.test(p));
      const value = (list ? parts.join(", ") : parts.join(" ").replace(/(\p{L})- (\p{Ll})/gu, "$1$2")).slice(0, 400);
      if (value.length >= (kind === "values" ? 6 : 12) && !out.some((d) => d.kind === "statement" && d.label === kind))
        out.push({ page: l.page, kind: "statement", value, label: kind, role_hint: "" });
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
  // CMYK, RGB, Pantone, RAL ... are read block by block, after the hex codes
  if (opts.colors !== false) addPrintValues(lines, opts.swatches ?? [], out, above);
  return out;
}

// ----------------------------------------------------------------------------- CMYK, RGB, Pantone, RAL in writing
// Notations seen in real brand guides: "C100 M70 Y0 K0", "CMYK: 0.18.100.0", "76 | 49 | 0 | 0" after "CMYK",
// "RGB: 252.205.4", "R233 G80 B14", "Pantone: 116 C", "PANTONE 1665 CP", "Pantone 2727C", "RAL 5002", "HKS 43 K".
const NUM = "(\\d{1,3})";
const SEP = "\\s*[/|,;·.\\s]\\s*"; // between components; some guides use a dot
const PANTONE_WORD =
  "(?:Process\\s(?:Blue|Cyan|Magenta|Yellow|Black)|Reflex\\sBlue|Rubine\\sRed|Rhodamine\\sRed|Warm\\sRed|Bright\\sRed|Orange\\s021|Yellow\\s012|Blue\\s072|Violet|Purple|Green|Black(?:\\s[2-7])?|Cool\\sGr[ae]y\\s\\d{1,2}|Warm\\sGr[ae]y\\s\\d{1,2})";
type PrintKind = "hex" | "cmyk" | "rgb" | "pantone" | "ral" | "hks" | "ncs";
const PRINT_VALUES: [PrintKind, RegExp, (m: RegExpMatchArray) => string | number[]][] = [
  ["hex", /#([0-9A-Fa-f]{6})\b/g, (m) => "#" + m[1].toUpperCase()],
  ["cmyk", new RegExp(`\\bC\\s*:?\\s*${NUM}%?${SEP}M\\s*:?\\s*${NUM}%?${SEP}Y\\s*:?\\s*${NUM}%?${SEP}K\\s*:?\\s*${NUM}%?`, "g"), (m) => m.slice(1, 5).map(Number)],
  ["cmyk", new RegExp(`\\b${NUM}\\s*C${SEP}${NUM}\\s*M${SEP}${NUM}\\s*Y${SEP}${NUM}\\s*K\\b`, "g"), (m) => m.slice(1, 5).map(Number)],
  ["cmyk", new RegExp(`\\bCMYK\\s*:?\\s*${NUM}%?${SEP}${NUM}%?${SEP}${NUM}%?${SEP}${NUM}%?(?!\\d)`, "gi"), (m) => m.slice(1, 5).map(Number)],
  ["rgb", new RegExp(`\\bRGB\\s*:?\\s*${NUM}${SEP}${NUM}${SEP}${NUM}(?!\\d)`, "gi"), (m) => m.slice(1, 4).map(Number)],
  ["rgb", new RegExp(`\\bR\\s*:?\\s*${NUM}${SEP}G\\s*:?\\s*${NUM}${SEP}B\\s*:?\\s*${NUM}(?!\\d)`, "g"), (m) => m.slice(1, 4).map(Number)],
  [
    "pantone",
    new RegExp(`\\b(?:Pantone|PMS)\\s*(?:®|™)?\\s*:?\\s*((?:\\d{3,4}|${PANTONE_WORD})\\s?(?:CP|UP|TCX|TPX|TPG|C|U|M)?)(?![A-Za-z0-9])`, "gi"),
    (m) => "PANTONE " + m[1].trim().replace(/\s+/g, " ").replace(/(\d)([A-Z])/i, "$1 $2").toUpperCase(),
  ],
  ["ral", /\bRAL\s*:?\s*(\d{4}|\d{3}\s\d{2}\s\d{2})\b/g, (m) => "RAL " + m[1]],
  ["hks", /\bHKS\s*:?\s*(\d{1,2})\s?([KNEZ])?\b/g, (m) => "HKS " + m[1] + (m[2] ? " " + m[2] : "")],
  ["ncs", /\bNCS\s*:?\s*(S\s?\d{4}-[A-Z]\d{0,2}[A-Z]?)\b/g, (m) => "NCS " + m[1]],
];
/** A line that holds a colour value or only the word for a notation ("HEX", "CMYK:"): not a colour's name. */
const isValueLine = (t: string) =>
  PRINT_VALUES.some(([, re]) => new RegExp(re.source, re.flags.replace("g", "")).test(t)) || /^(hex|rgb|cmyk|pantone|pms|ral|hks|ncs|web|print|screen|digital)\b\s*:?$/i.test(t.trim());

/** A colour's name: the words before the value on its line, else the nearest line above that is not itself a value. */
function colourName(line: Line, before: string, above: (l: Line) => Line | undefined): string {
  const named = (t: string) => /[A-Za-zÄÖÜäöü]{3}/.test(t) && !isValueLine(t);
  if (named(before)) return before;
  for (let l = above(line), i = 0; l && i < 5; l = above(l), i++) if (named(l.text)) return l.text.trim();
  return "";
}

type PrintItem = { line: Line; kind: PrintKind; value: string | number[]; raw: string; before: string };
type PrintBlock = { page: number; bbox: number[]; items: PrintItem[] };

/**
 * Colour values in print notations. The values a guide stacks under one swatch (hex, RGB, CMYK, Pantone) are
 * one block and describe one colour. A block with a hex code adds its other notations to that colour; a
 * block without one becomes a declared colour of its own: from its RGB values, else from its CMYK values
 * (converted by MuPDF), else from the swatch drawn beside a Pantone or RAL name.
 */
function addPrintValues(lines: Line[], swatches: Swatch[], out: Declared[], above: (l: Line) => Line | undefined) {
  const items: PrintItem[] = [];
  for (const l of lines)
    for (const [kind, re, norm] of PRINT_VALUES)
      for (const m of l.text.matchAll(re)) {
        const value = norm(m);
        // a component out of range is a typo in the source ("Y193"): not a value
        if (Array.isArray(value) && value.some((v) => v > (kind === "cmyk" ? 100 : 255))) continue;
        items.push({ line: l, kind, value, raw: m[0], before: l.text.slice(0, m.index).replace(/[:\-–·|]+\s*$/, "").trim() });
      }
  if (!items.some((i) => i.kind !== "hex")) return;

  // same page, same column, stacked within 100 pt of each other, and no second value of the same notation
  const blocks: PrintBlock[] = [];
  for (const it of [...items].sort((a, b) => a.line.page - b.line.page || a.line.bbox[1] - b.line.bbox[1])) {
    const d = it.line.bbox;
    const b = blocks.find(
      (k) =>
        k.page === it.line.page &&
        d[1] - k.bbox[3] < 100 &&
        d[1] >= k.bbox[1] - 2 &&
        Math.min(k.bbox[2], d[2]) - Math.max(k.bbox[0], d[0]) > 0.5 * Math.min(k.bbox[2] - k.bbox[0], d[2] - d[0]) &&
        !k.items.some((i) => i.kind === it.kind && String(i.value) !== String(it.value)),
    );
    if (b) {
      b.items.push(it);
      b.bbox = [Math.min(b.bbox[0], d[0]), Math.min(b.bbox[1], d[1]), Math.max(b.bbox[2], d[2]), Math.max(b.bbox[3], d[3])];
    } else blocks.push({ page: it.line.page, bbox: [...d], items: [it] });
  }

  const hex255 = (v: number[]) => rgbToHex([v[0] / 255, v[1] / 255, v[2] / 255]);
  for (const b of blocks) {
    const get = (k: PrintKind) => b.items.find((i) => i.kind === k);
    const systems: NonNullable<Declared["systems"]> = {};
    for (const k of ["pantone", "ral", "hks", "ncs"] as const) if (get(k)) systems[k] = get(k)!.value as string;
    if (get("cmyk")) systems.cmyk = (get("cmyk")!.value as number[]).join("/");
    if (get("rgb")) systems.rgb = (get("rgb")!.value as number[]).join("/");

    // the colour the block states, as sRGB
    let value: string | null = null;
    let from: Declared["from"] = "hex";
    if (get("hex")) value = get("hex")!.value as string;
    else if (get("rgb")) [value, from] = [hex255(get("rgb")!.value as number[]), "rgb"];
    else if (get("cmyk")) {
      const rgb = toSrgb(mupdf.ColorSpace.DeviceCMYK, (get("cmyk")!.value as number[]).map((v) => v / 100));
      if (rgb) [value, from] = [rgbToHex(rgb), "cmyk"];
    }
    const swatch = nearestSwatch(b, swatches, from === "cmyk" ? null : value);
    if (!value && swatch) [value, from] = [swatch.color, "swatch"];
    if (!value) continue; // a Pantone name with no value and no swatch: nothing to measure against
    const drawn = swatch && from !== "swatch" ? { value: swatch.color, delta_e: Math.round(deltaE00(value, swatch.color) * 10) / 10 } : undefined;

    const known = out.find((d) => d.kind === "color" && d.page === b.page && d.value === value);
    if (known) {
      // the hex code is already a declared colour: it gains its other notations
      if (Object.keys(systems).length) known.systems = { ...known.systems, ...systems };
      if (drawn) known.drawn = drawn;
      continue;
    }
    const label = colourName(b.items[0].line, b.items[0].before, above);
    out.push({ page: b.page, kind: "color", value, label: label.slice(0, 60), role_hint: roleHints(label, "color")[0] ?? "", systems, from, ...(drawn ? { drawn } : {}) });
  }
}

/**
 * The swatch a block of written values describes, by geometry: a shape the block sits on, or one above it
 * or to its left. When the block states a colour, the adjacent shape closest to it in colour is taken.
 */
function nearestSwatch(block: PrintBlock, swatches: Swatch[], want: string | null): Swatch | null {
  const [bx0, by0, bx1, by1] = block.bbox;
  const cands: { s: Swatch; dist: number }[] = [];
  for (const s of swatches) {
    if (s.page !== block.page) continue;
    const ox = Math.min(s.bbox[2], bx1) - Math.max(s.bbox[0], bx0);
    const oy = Math.min(s.bbox[3], by1) - Math.max(s.bbox[1], by0);
    let dist = Infinity;
    if (ox > 0 && oy > 0) dist = 0; // the text is set on the swatch
    else if (ox > 0 && s.bbox[3] <= by0 + 2) dist = by0 - s.bbox[3]; // swatch above
    else if (oy > 0 && s.bbox[2] <= bx0 + 2) dist = bx0 - s.bbox[2]; // swatch to the left
    if (dist > 150) continue;
    if (dist === 0 && s.color === "#FFFFFF" && want !== "#FFFFFF") continue; // white under text is paper
    cands.push({ s, dist });
  }
  cands.sort((a, b) => a.dist - b.dist);
  const seen = new Set<string>();
  const near = cands.filter((c) => !seen.has(c.s.color) && seen.add(c.s.color)).filter((c, i) => i < 3 || (i < 8 && c.dist <= 60));
  if (!near.length) return null;
  if (!want) return near[0].s;
  return near.reduce((best, c) => (deltaE00(want, c.s.color) < deltaE00(want, best.s.color) ? c : best)).s;
}
