// Experiments 2c and part of 2e. Page size, margins, column grid, leading, paragraph spacing, tracking, uppercase.
//   node geometry.mjs file.pdf [...]        JSON=1 prints the result object instead of the summary
import path from "node:path";
import { mupdf, openPdf, top, bump, pathInfo } from "./lib.mjs";

const MAXP = Number(process.env.MAXP ?? 12);
const round = (v, step) => Math.round(v / step) * step;
const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : NaN);
/** The most common value after rounding to `step`, with its share of all values. */
export function mode(values, step, weights) {
  const m = new Map();
  values.forEach((v, i) => bump(m, round(v, step).toFixed(2), weights ? weights[i] : 1));
  const total = [...m.values()].reduce((a, b) => a + b, 0);
  const [k, n] = [...m.entries()].sort((a, b) => b[1] - a[1])[0] ?? [NaN, 0];
  return { value: Number(k), share: total ? n / total : 0, hist: m };
}

const PAPER = [["A4", 595.28, 841.89], ["A3", 841.89, 1190.55], ["A5", 419.53, 595.28], ["Letter", 612, 792], ["Legal", 612, 1008]];
export function pageFormat(w, h) {
  for (const [name, pw, ph] of PAPER) {
    if (Math.abs(w - pw) < 2 && Math.abs(h - ph) < 2) return `${name} portrait`;
    if (Math.abs(w - ph) < 2 && Math.abs(h - pw) < 2) return `${name} landscape`;
  }
  const r = w / h;
  for (const [name, v] of [["16:9", 16 / 9], ["4:3", 4 / 3], ["16:10", 1.6], ["1:1", 1]]) if (Math.abs(r - v) < 0.01) return `${name} screen`;
  return "custom";
}

export function readLines(doc, maxPages = MAXP) {
  const pages = [];
  for (let p = 0; p < Math.min(doc.countPages(), maxPages); p++) {
    const page = doc.loadPage(p);
    const [x0, y0, x1, y1] = page.getBounds();
    const lines = [];
    let line = null, block = 0;
    page.toStructuredText("preserve-whitespace").walk({
      beginTextBlock() { block++; },
      beginLine(bbox, wmode, dir) { line = { block, bbox: [...bbox], horizontal: Math.abs(dir[0]) > 0.99, chars: [] }; },
      onChar(c, origin, font, size, quad) {
        line.chars.push({ c, x: origin[0], y: origin[1], size, font: font.getName(), w: quad[2] - quad[0] });
      },
      endLine() {
        const vis = line.chars.filter((ch) => ch.c.trim());
        if (!vis.length || !line.horizontal) return;
        const sizes = new Map();
        for (const ch of vis) bump(sizes, round(ch.size, 0.25));
        line.size = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0][0];
        line.baseline = median(vis.map((ch) => ch.y));
        line.text = line.chars.map((ch) => ch.c).join("").trim();
        line.n = vis.length;
        line.x0 = vis[0].x;
        line.x1 = line.bbox[2];
        // tracking: distance between neighbouring glyph origins minus the glyph's own advance width
        const extra = [];
        for (let i = 0; i + 1 < line.chars.length; i++) {
          const a = line.chars[i], b = line.chars[i + 1];
          if (!a.c.trim() || !b.c.trim() || a.font !== b.font || a.size !== b.size || a.w <= 0) continue;
          extra.push((b.x - a.x - a.w) / a.size);
        }
        line.tracking = extra.length >= 4 ? median(extra) : null;
        const letters = line.text.replace(/[^\p{L}]/gu, "");
        line.upper = letters.length >= 4 && letters === letters.toUpperCase() && letters !== letters.toLowerCase();
        lines.push(line);
      },
    });
    // everything drawn that is not a page background: shapes, rules, pictures
    const drawn = [];
    const area = (x1 - x0) * (y1 - y0);
    const add = (b) => { if ((b[2] - b[0]) * (b[3] - b[1]) < 0.85 * area && b[2] > x0 && b[0] < x1 && b[3] > y0 && b[1] < y1) drawn.push(b); };
    const dev = new mupdf.Device({
      fillPath(pth, eo, ctm, cs, color, alpha) { if (alpha > 0.1) add(pathInfo(pth, ctm).bbox); },
      strokePath(pth, st, ctm) { add(pathInfo(pth, ctm).bbox); },
      fillImage(img, ctm) { const xs = [ctm[4], ctm[4] + ctm[0], ctm[4] + ctm[2], ctm[4] + ctm[0] + ctm[2]], ys = [ctm[5], ctm[5] + ctm[1], ctm[5] + ctm[3], ctm[5] + ctm[1] + ctm[3]]; add([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]); },
    });
    page.run(dev, mupdf.Matrix.identity);
    dev.close();
    pages.push({ n: p + 1, w: x1 - x0, h: y1 - y0, lines, drawn });
  }
  return pages;
}

export function geometry(pages) {
  const all = pages.flatMap((p) => p.lines.map((l) => ({ ...l, page: p.n })));
  const body = mode(all.map((l) => l.size), 0.25, all.map((l) => l.n)).value;
  const bodyLines = all.filter((l) => Math.abs(l.size - body) < 0.3 && l.n >= 20);

  // ---- margins: the box that holds all text (and, separately, everything drawn), per page, then the usual value
  const box = (p, items) => ({
    left: Math.min(...items.map((b) => b[0])), top: Math.min(...items.map((b) => b[1])),
    right: p.w - Math.max(...items.map((b) => b[2])), bottom: p.h - Math.max(...items.map((b) => b[3])),
  });
  const usual = (boxes) => Object.fromEntries(["left", "top", "right", "bottom"].map((k) => [k, mode(boxes.map((b) => Math.max(0, b[k])), 1)]));
  const textPages = pages.filter((p) => p.lines.length >= 3);
  const margins = usual(textPages.map((p) => box(p, p.lines.map((l) => l.bbox))));
  const contentMargins = usual(textPages.map((p) => box(p, [...p.lines.map((l) => l.bbox), ...p.drawn.map((b) => [Math.max(0, b[0]), Math.max(0, b[1]), Math.min(p.w, b[2]), Math.min(p.h, b[3])])])));

  // ---- columns, page by page: where body lines start and how wide the widest line of each start is
  const layouts = new Map();
  let indents = 0;
  for (const p of pages) {
    const ls = p.lines.filter((l) => Math.abs(l.size - body) < 0.3 && l.n >= 20);
    if (ls.length < 4) continue;
    const st = mode(ls.map((l) => l.x0), 2);
    let cols = [...st.hist.entries()].map(([k, n]) => ({ x: Number(k), n })).filter((c) => c.n >= Math.max(3, 0.1 * ls.length)).sort((a, b) => a.x - b.x);
    for (const c of cols) {
      const mine = ls.filter((l) => Math.abs(l.x0 - c.x) <= 2);
      c.x = +median(mine.map((l) => l.x0)).toFixed(1); // the bin only finds the cluster; the start is the measured value
      c.width = Math.max(...mine.map((l) => l.bbox[2] - l.x0));
    }
    // a start that lies inside the previous column is an indent (a list, a quotation), not a column
    const real = [];
    for (const c of cols) { const prev = real[real.length - 1]; if (prev && c.x < prev.x + prev.width - 2) { indents++; continue; } real.push(c); }
    const gut = real.slice(1).map((c, i) => c.x - (real[i].x + real[i].width));
    const key = `${real.length} col${real.length > 1 ? "s" : ""}, width ${real.map((c) => Math.round(c.width)).join("/")}${gut.length ? `, gutter ${gut.map((g) => g.toFixed(1)).join("/")}` : ""}, starts ${real.map((c) => c.x).join("/")}`;
    bump(layouts, key);
  }

  // ---- leading and paragraph spacing: baseline distance between consecutive body lines in one column
  const steps = [];
  for (const p of pages) {
    const ls = p.lines.filter((l) => Math.abs(l.size - body) < 0.3).sort((a, b) => a.x0 - b.x0 || a.baseline - b.baseline);
    for (let i = 0; i + 1 < ls.length; i++) {
      const a = ls[i], b = ls[i + 1];
      if (Math.abs(a.x0 - b.x0) > 2) continue;
      const d = b.baseline - a.baseline;
      if (d > 0.5 * body && d < 4 * body) steps.push(d);
    }
  }
  const leading = mode(steps, 0.25);
  const gaps = steps.filter((d) => d > leading.value * 1.15).map((d) => d - leading.value);
  const paragraphGap = gaps.length >= 3 ? mode(gaps, 0.5) : null;

  // ---- tracking and uppercase, per text style (font + size)
  const byStyle = new Map();
  for (const l of all) {
    const font = l.chars.find((ch) => ch.c.trim()).font;
    const k = `${font}|${l.size}`;
    const e = byStyle.get(k) ?? { font, size: l.size, lines: 0, chars: 0, upper: 0, track: [] };
    e.lines++; e.chars += l.n; if (l.upper) e.upper++;
    if (l.tracking != null) e.track.push(l.tracking);
    byStyle.set(k, e);
  }
  const styles = [...byStyle.values()].sort((a, b) => b.size - a.size).map((e) => ({ font: e.font, size: e.size, lines: e.lines, chars: e.chars, uppercase_share: +(e.upper / e.lines).toFixed(2), tracking_em: e.track.length ? +median(e.track).toFixed(3) : null }));
  const gapHist = gaps.length ? [...mode(gaps, 0.5).hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => ({ pt: Number(k), n })) : [];

  return {
    page: { width: +pages[0].w.toFixed(2), height: +pages[0].h.toFixed(2), format: pageFormat(pages[0].w, pages[0].h), same_on_all_pages: pages.every((p) => Math.abs(p.w - pages[0].w) < 1 && Math.abs(p.h - pages[0].h) < 1) },
    margins: Object.fromEntries(Object.entries(margins).map(([k, m]) => [k, { pt: m.value, share_of_pages: +m.share.toFixed(2) }])),
    body_size: body,
    content_margins: Object.fromEntries(Object.entries(contentMargins).map(([k, m]) => [k, { pt: m.value, share_of_pages: +m.share.toFixed(2) }])),
    layouts: [...layouts.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ layout: k, pages: n })), indents,
    leading: { pt: leading.value, ratio: +(leading.value / body).toFixed(3), share: +leading.share.toFixed(2), samples: steps.length },
    paragraph_gaps: gapHist,
    styles,
  };
}

const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain)
  for (const file of process.argv.slice(2)) {
    const doc = openPdf(file);
    const g = geometry(readLines(doc));
    if (process.env.JSON) { console.log(JSON.stringify({ file: path.basename(file), ...g })); continue; }
    console.log(`\n=== ${path.basename(file)}`);
    console.log(` page ${g.page.width} x ${g.page.height} pt (${g.page.format})${g.page.same_on_all_pages ? "" : ", sizes differ between pages"}`);
    const fmt = (mm) => Object.entries(mm).map(([k, m]) => `${k} ${m.pt} (${Math.round(m.share_of_pages * 100)} %)`).join(", ");
    console.log(` text margins pt: ${fmt(g.margins)}`);
    console.log(` content margins pt (text + shapes + pictures): ${fmt(g.content_margins)}`);
    console.log(` body ${g.body_size} pt, leading ${g.leading.pt} pt = ${g.leading.ratio} x (${Math.round(g.leading.share * 100)} % of ${g.leading.samples} line steps); extra gaps: ${g.paragraph_gaps.map((x) => `+${x.pt} pt (${x.n}x)`).join(", ") || "-"}`);
    console.log(` layouts: ${g.layouts.slice(0, 4).map((l) => `[${l.layout}] on ${l.pages} p.`).join("  ") || "-"}${g.indents ? `  (${g.indents} indents ignored)` : ""}`);
    const special = g.styles.filter((s) => s.chars >= 8 && (s.uppercase_share >= 0.6 || (s.tracking_em != null && Math.abs(s.tracking_em) >= 0.015)));
    console.log(` tracked or uppercase styles: ${special.slice(0, 8).map((s) => `${s.font.replace(/^[A-Z]{6}\+/, "")} ${s.size}pt${s.uppercase_share >= 0.6 ? " UPPERCASE" : ""}${s.tracking_em ? ` ${s.tracking_em > 0 ? "+" : ""}${s.tracking_em} em` : ""} (${s.lines} lines)`).join(" | ") || "-"}`);
  }
