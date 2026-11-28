// Experiment 2b. Logo candidates: vector path groups or images that repeat at the same place across pages.
// Writes an SVG (true vector, rebuilt from the paths) and a PNG crop per candidate, and measures clear space.
//   node logo.mjs file.pdf [outDir]
import fs from "node:fs";
import path from "node:path";
import { mupdf, openPdf, safeOutputPath, safeResolveFile, toSrgb, describeSpace, hex, naiveRgb, pathInfo } from "./lib.mjs";

const MAXP = Number(process.env.MAXP ?? 12);
const q = (v, step = 1.5) => Math.round(v / step) * step;
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const gap = (a, b) => Math.max(0, Math.max(a[0] - b[2], b[0] - a[2]), Math.max(a[1] - b[3], b[1] - a[3]));
const srgbOf = (cs, color) => {
  const d = describeSpace(cs);
  const c = d.kind === "rgb" || d.kind === "gray" || (d.kind === "icc" && d.type === "RGB") ? naiveRgb(color) : toSrgb(cs, color);
  return c ? hex(c) : "#000000";
};

/** Every drawn object of the first pages: vector paths (with their geometry), images and text lines. */
export function readObjects(doc, maxPages = MAXP) {
  const pages = [];
  for (let p = 0; p < Math.min(doc.countPages(), maxPages); p++) {
    const page = doc.loadPage(p);
    const [x0, y0, x1, y1] = page.getBounds();
    const W = x1 - x0, H = y1 - y0;
    const objs = [], text = [];
    const add = (o) => {
      const w = o.bbox[2] - o.bbox[0], h = o.bbox[3] - o.bbox[1];
      if (w * h > 0.3 * W * H || o.bbox[2] < 0 || o.bbox[0] > W || o.bbox[3] < 0 || o.bbox[1] > H) return; // backgrounds, off-page
      if (!(w > 0.2 || h > 0.2)) return;
      // the key says "the same thing at the same place": position, size, colour, complexity
      o.key = `${o.type}|${q(o.bbox[0])}|${q(o.bbox[1])}|${q(w)}|${q(h)}|${o.color ?? ""}|${o.segs?.length ?? o.px}`;
      objs.push(o);
    };
    const dev = new mupdf.Device({
      fillPath(pth, evenOdd, ctm, cs, color, alpha) {
        if (alpha < 0.1) return;
        const { bbox, segs } = pathInfo(pth, ctm);
        add({ type: "fill", bbox, segs, evenOdd, color: srgbOf(cs, color), alpha });
      },
      strokePath(pth, st, ctm, cs, color, alpha) {
        const { bbox, segs } = pathInfo(pth, ctm);
        add({ type: "stroke", bbox, segs, color: srgbOf(cs, color), width: st.getLineWidth() * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) });
      },
      fillImage(img, ctm) {
        const xs = [ctm[4], ctm[4] + ctm[0], ctm[4] + ctm[2], ctm[4] + ctm[0] + ctm[2]], ys = [ctm[5], ctm[5] + ctm[1], ctm[5] + ctm[3], ctm[5] + ctm[1] + ctm[3]];
        add({ type: "image", bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], px: `${img.getWidth()}x${img.getHeight()}` });
      },
    });
    page.run(dev, mupdf.Matrix.identity);
    dev.close();
    let line = null;
    page.toStructuredText().walk({
      beginLine(bbox) { line = { bbox: [...bbox], t: "" }; },
      onChar(c) { line.t += c; },
      endLine() { if (line.t.trim()) text.push(line.bbox); },
    });
    pages.push({ n: p + 1, W, H, objs, text });
  }
  return pages;
}

/** Groups objects whose boxes are closer than `tol` pt (single linkage). */
function cluster(objs, tol) {
  const parent = objs.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const order = objs.map((o, i) => i).sort((a, b) => objs[a].bbox[0] - objs[b].bbox[0]);
  for (let a = 0; a < order.length; a++)
    for (let b = a + 1; b < order.length; b++) {
      const A = objs[order[a]], B = objs[order[b]];
      if (B.bbox[0] - A.bbox[2] > tol) { if (B.bbox[0] - A.bbox[0] > 400) break; continue; }
      if (gap(A.bbox, B.bbox) <= tol) parent[find(order[a])] = find(order[b]);
    }
  const groups = new Map();
  objs.forEach((o, i) => { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)).push(o); });
  return [...groups.values()];
}

export function logoCandidates(pages) {
  // 1. page furniture: objects that sit at the same place on several pages
  const seenOn = new Map();
  for (const p of pages) for (const k of new Set(p.objs.map((o) => o.key))) seenOn.set(k, [...(seenOn.get(k) ?? []), p.n]);
  const need = Math.max(2, Math.ceil(0.3 * pages.length));
  const out = [];
  const consider = (members, p, repeatPages) => {
    const bbox = members.map((o) => o.bbox).reduce(union);
    const w = bbox[2] - bbox[0], h = bbox[3] - bbox[1];
    const curves = members.reduce((n, o) => n + (o.segs?.filter((s) => s[0] === "C").length ?? 0), 0);
    const segs = members.reduce((n, o) => n + (o.segs?.length ?? 0), 0);
    const images = members.filter((o) => o.type === "image").length;
    if (w < 10 || h < 6 || w > 0.6 * p.W || h > 0.4 * p.H) return; // too small to be a mark, or a banner/photo
    if (!images && segs < 12) return; // a bar, a rule, a plain box
    const corner = (bbox[1] < 0.2 * p.H || bbox[3] > 0.82 * p.H) && (bbox[0] < 0.3 * p.W || bbox[2] > 0.7 * p.W);
    // clear space: distance to the nearest other object or text line on this page
    const others = [...p.objs.filter((o) => !members.includes(o)).map((o) => o.bbox), ...p.text];
    const clear = others.length ? Math.min(...others.map((b) => gap(bbox, b))) : Infinity;
    const colors = [...new Set(members.map((o) => o.color).filter(Boolean))];
    const score = (repeatPages.length >= need ? 2 : 0) + (corner ? 1 : 0) + (curves >= 8 ? 1 : 0) + (p.n === 1 ? 0.5 : 0) + (images ? 0 : 0.25);
    out.push({ page: p.n, bbox: bbox.map((v) => +v.toFixed(1)), pages: repeatPages, paths: members.length - images, images, curves, colors: colors.slice(0, 6), corner, clear_space_pt: +clear.toFixed(1), clear_space_in_heights: +(clear / h).toFixed(2), score, members });
  };
  const first = new Map(); // one candidate per repeating group: keyed by its rounded box
  for (const p of pages) {
    const rep = p.objs.filter((o) => seenOn.get(o.key).length >= need);
    for (const g of cluster(rep, 4)) {
      const bbox = g.map((o) => o.bbox).reduce(union);
      const k = bbox.map((v) => q(v, 3)).join(",");
      const pagesOf = g.map((o) => seenOn.get(o.key)).reduce((a, b) => a.filter((x) => b.includes(x)));
      if (first.has(k)) { first.get(k).clear.push(p); continue; }
      const before = out.length;
      consider(g, p, pagesOf);
      if (out.length > before) first.set(k, { cand: out[out.length - 1], clear: [] });
    }
  }
  // clear space of a repeating mark: the smallest value over all its pages
  for (const { cand, clear } of first.values())
    for (const p of clear) {
      const others = [...p.objs.filter((o) => gap(o.bbox, cand.bbox) > 0 || !cand.members.some((m) => m.key === o.key)).map((o) => o.bbox), ...p.text].filter((b) => gap(cand.bbox, b) > 0);
      if (others.length) cand.clear_space_pt = Math.min(cand.clear_space_pt, +Math.min(...others.map((b) => gap(cand.bbox, b))).toFixed(1));
      cand.clear_space_in_heights = +(cand.clear_space_pt / (cand.bbox[3] - cand.bbox[1])).toFixed(2);
    }
  // 2. page 1 on its own (a cover or a one-pager has no repetition): every compact vector group or image
  const p1 = pages[0];
  for (const g of cluster(p1.objs.filter((o) => seenOn.get(o.key).length < need), 4)) consider(g, p1, [1]);
  return out.sort((a, b) => b.score - a.score);
}

/** A stand-alone SVG rebuilt from the candidate's own paths (images are left out). */
export function toSvg(c) {
  const [x0, y0, x1, y1] = c.bbox;
  const d = (segs) => segs.map((s) => (s[0] === "Z" ? "Z" : s[0] + s.slice(1).map((v, i) => (v - (i % 2 ? y0 : x0)).toFixed(2)).join(" "))).join("");
  const body = c.members.filter((o) => o.segs).map((o) =>
    o.type === "fill" ? `<path d="${d(o.segs)}" fill="${o.color}"${o.evenOdd ? ' fill-rule="evenodd"' : ""}${o.alpha < 1 ? ` fill-opacity="${o.alpha.toFixed(2)}"` : ""}/>`
                      : `<path d="${d(o.segs)}" fill="none" stroke="${o.color}" stroke-width="${o.width.toFixed(2)}"/>`).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${(x1 - x0).toFixed(2)} ${(y1 - y0).toFixed(2)}" width="${(x1 - x0).toFixed(2)}pt" height="${(y1 - y0).toFixed(2)}pt">\n${body}\n</svg>\n`;
}

/** A PNG crop of the page at `scale`, with a little margin around the candidate. */
export function toPng(doc, c, scale = 4, pad = 4) {
  const m = mupdf.Matrix.scale(scale, scale);
  const box = [Math.floor((c.bbox[0] - pad) * scale), Math.floor((c.bbox[1] - pad) * scale), Math.ceil((c.bbox[2] + pad) * scale), Math.ceil((c.bbox[3] + pad) * scale)];
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, box, false);
  pix.clear(255);
  const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, pix); // the scale goes into run(), not into the device
  // on a cover the master's logo is often hidden under a picture: crop from the second page it appears on
  doc.loadPage((c.pages[1] ?? c.page) - 1).run(dev, m);
  dev.close();
  return pix.asPNG();
}

const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain) {
  const [file, outDir] = process.argv.slice(2);
  const doc = openPdf(file);
  const t0 = performance.now();
  const pages = readObjects(doc);
  const cands = logoCandidates(pages);
  console.log(`\n=== ${path.basename(file)}: ${pages.reduce((n, p) => n + p.objs.length, 0)} objects on ${pages.length} pages, ${cands.length} candidates, ${Math.round(performance.now() - t0)} ms`);
  cands.slice(0, 6).forEach((c, i) => {
    console.log(` #${i + 1} score ${c.score} p${c.page} bbox [${c.bbox.join(", ")}] ${(c.bbox[2] - c.bbox[0]).toFixed(0)}x${(c.bbox[3] - c.bbox[1]).toFixed(0)} pt, on pages ${c.pages.join(",")}, ${c.paths} paths (${c.curves} curves), ${c.images} images, colours ${c.colors.join(" ")}, clear space ${c.clear_space_pt} pt = ${c.clear_space_in_heights} x height${c.corner ? ", in a corner" : ""}`);
    if (outDir) {
      const safeOutDir = safeResolveFile(outDir);
      fs.mkdirSync(safeOutDir, { recursive: true });
      const stem = path.basename(file, ".pdf").replace(/[^a-zA-Z0-9._-]/g, "_");
      if (c.paths) fs.writeFileSync(safeOutputPath(safeOutDir, `${stem}-cand${i + 1}.svg`), toSvg(c));
      fs.writeFileSync(safeOutputPath(safeOutDir, `${stem}-cand${i + 1}.png`), toPng(doc, c));
    }
  });
}
