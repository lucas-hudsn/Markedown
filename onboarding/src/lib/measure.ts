// Measuring a PDF with MuPDF (the engine behind PyMuPDF, here as WebAssembly so it runs in Node).
// Returns every text run with font, size and colour, every filled shape with colour and area,
// and the values the document itself declares in writing (hex codes, font names).
// No model is involved: code measures.

import * as mupdf from "mupdf";
import { componentsToRgb, rgbToHex } from "./color";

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

export type Fill = { page: number; color: string; area: number; thin: boolean };

export type Declared = {
  page: number;
  kind: "color" | "font";
  value: string;
  label: string; // text found next to it, e.g. "Signal Blue (primary)"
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
};

type Line = { page: number; bbox: number[]; text: string };

const MAX_PAGES = 12;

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

  for (let p = 0; p < pages; p++) {
    const page = doc.loadPage(p);
    const [x0, y0, x1, y1] = page.getBounds();
    const area = Math.max(1, (x1 - x0) * (y1 - y0));
    pageArea.push(area);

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
      },
    });
    page.run(device, mupdf.Matrix.identity);
    device.close();

    // --- a picture of the page, for the labelling model and the UI (first 3 pages) -----------
    if (p < 3) {
      const scale = 720 / Math.max(1, x1 - x0);
      const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false);
      pngs.push(pix.asPNG());
      pix.destroy();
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
    },
    pngs,
  };
}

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

function roleHint(label: string, kind: "color" | "font"): string {
  for (const [re, role] of ROLE_WORDS) {
    if (!re.test(label)) continue;
    if (kind === "font" && (role === "heading" || role === "body")) return role;
    if (kind === "color" && role !== "heading" && role !== "body") return role;
  }
  return "";
}

/** Values the document states in writing: "#0050D8" next to "Signal Blue (primary)", "Headings: Helvetica Neue". */
function findDeclared(lines: Line[], families: string[]): Declared[] {
  const out: Declared[] = [];
  const overlap = (a: number[], b: number[]) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const above = (l: Line) =>
    lines
      .filter((o) => o !== l && o.page === l.page && o.bbox[3] <= l.bbox[1] + 2 && l.bbox[1] - o.bbox[3] < 30 && overlap(o.bbox, l.bbox) > 0)
      .sort((a, b) => b.bbox[3] - a.bbox[3])[0];
  const leftOf = (l: Line) =>
    lines
      .filter((o) => o !== l && o.page === l.page && o.bbox[2] <= l.bbox[0] + 2 && Math.abs((o.bbox[1] + o.bbox[3]) / 2 - (l.bbox[1] + l.bbox[3]) / 2) < 9)
      .sort((a, b) => b.bbox[2] - a.bbox[2])[0];

  for (const l of lines) {
    const t = l.text.trim();
    for (const m of t.matchAll(/#([0-9A-Fa-f]{6})\b/g)) {
      const before = t.slice(0, m.index).replace(/[:\-–·|]+\s*$/, "").trim();
      const label = /[A-Za-zÄÖÜäöü]{3}/.test(before) ? before : (above(l)?.text.trim() ?? "");
      const value = "#" + m[1].toUpperCase();
      if (!out.some((d) => d.kind === "color" && d.value === value && d.page === l.page))
        out.push({ page: l.page, kind: "color", value, label: label.slice(0, 60), role_hint: roleHint(label, "color") });
    }
    if (t.split(/\s+/).length > 9) continue; // a sentence, not a specimen line
    for (const fam of families) {
      if (fam.length < 4 || !t.toLowerCase().includes(fam.toLowerCase())) continue;
      const label = (leftOf(l) ?? above(l))?.text.trim() ?? "";
      const hint = roleHint(label, "font");
      if (!hint) continue; // only count a font name that sits next to "Headings", "Body text" ...
      if (!out.some((d) => d.kind === "font" && d.value === fam && d.role_hint === hint))
        out.push({ page: l.page, kind: "font", value: fam, label: label.slice(0, 60), role_hint: hint });
    }
  }
  return out;
}
