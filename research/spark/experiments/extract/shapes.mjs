// Experiment 2d. Corner radii of rounded rectangles, stroke widths and colours, gradients (shadings).
//   node shapes.mjs file.pdf [...]
import path from "node:path";
import { mupdf, openPdf, toSrgb, describeSpace, hex, naiveRgb, pathInfo, top, bump } from "./lib.mjs";

const MAXP = Number(process.env.MAXP ?? 12);
const srgbOf = (cs, color) => {
  const d = describeSpace(cs);
  const direct = d.kind === "rgb" || d.kind === "gray" || (d.kind === "icc" && d.type === "RGB");
  const c = direct ? naiveRgb(color) : toSrgb(cs, color);
  return c ? hex(c) : null;
};

/**
 * Is this path an axis-aligned rounded rectangle, and what is its corner radius?
 * A rounded rectangle is 4 straight edges and 4 corner curves. Each corner curve starts on one edge and ends on the
 * neighbouring one, so |dx| = |dy| = radius between its end points. Returns null for anything else
 * (a circle is the special case radius = half the side; it is reported as pill/circle).
 */
export function roundedRect(segs, bbox) {
  const curves = [];
  let cur = null, lines = 0;
  for (const s of segs) {
    if (s[0] === "M") cur = [s[1], s[2]];
    else if (s[0] === "L") { if (Math.hypot(s[1] - cur[0], s[2] - cur[1]) > 0.01) lines++; cur = [s[1], s[2]]; }
    else if (s[0] === "C") { curves.push({ from: cur, to: [s[5], s[6]] }); cur = [s[5], s[6]]; }
  }
  if (curves.length !== 4 || lines > 5) return null;
  const radii = [];
  for (const c of curves) {
    const dx = Math.abs(c.to[0] - c.from[0]), dy = Math.abs(c.to[1] - c.from[1]);
    if (Math.abs(dx - dy) > 0.05 * Math.max(dx, dy) + 0.05) return null; // elliptical corner or not a corner
    // every corner curve must touch the bounding box on two sides
    const onEdge = (p) => [Math.abs(p[0] - bbox[0]), Math.abs(p[0] - bbox[2]), Math.abs(p[1] - bbox[1]), Math.abs(p[1] - bbox[3])].some((d) => d < 0.05);
    if (!onEdge(c.from) || !onEdge(c.to)) return null;
    radii.push((dx + dy) / 2);
  }
  const r = radii.reduce((a, b) => a + b, 0) / 4;
  if (radii.some((x) => Math.abs(x - r) > 0.05 * r + 0.05)) return null; // four different corners
  const w = bbox[2] - bbox[0], h = bbox[3] - bbox[1];
  return { radius: r, w, h, pill: r >= Math.min(w, h) / 2 - 0.1 };
}

for (const file of process.argv.slice(2)) {
  const doc = openPdf(file);
  const pages = Math.min(doc.countPages(), MAXP);
  const radii = new Map(), widths = new Map(), strokeCols = new Map(), ratio = new Map();
  let rounded = 0, pills = 0, plainRects = 0, shades = 0, fills = 0, strokes = 0, thinFillsAsRules = 0, dashed = 0;
  const examples = [];
  for (let p = 0; p < pages; p++) {
    const page = doc.loadPage(p);
    const note = (kind) => (pth, ctm, w) => {
      const { bbox, segs } = pathInfo(pth, ctm);
      const rr = roundedRect(segs, bbox);
      if (rr && rr.w >= 8 && rr.h >= 8) {
        if (rr.pill) pills++;
        else {
          rounded++;
          bump(radii, Math.round(rr.radius * 2) / 2);
          bump(ratio, (rr.radius / Math.min(rr.w, rr.h)).toFixed(2));
          if (examples.length < 6) examples.push(`p${p + 1} ${kind} ${rr.w.toFixed(0)}x${rr.h.toFixed(0)} r=${rr.radius.toFixed(2)}`);
        }
      } else if (segs.filter((s) => s[0] === "C").length === 0 && segs.filter((s) => s[0] === "L").length >= 3 && bbox[2] - bbox[0] >= 8 && bbox[3] - bbox[1] >= 8) plainRects++;
      return bbox;
    };
    const dev = new mupdf.Device({
      fillPath(pth, eo, ctm, cs, color, alpha) {
        fills++;
        const bbox = note("fill")(pth, ctm);
        const t = Math.min(bbox[2] - bbox[0], bbox[3] - bbox[1]);
        // many producers (Chrome, Word) draw rules as thin filled rectangles, not strokes
        if (t > 0.05 && t < 3 && Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]) > 20) { thinFillsAsRules++; bump(widths, `${(Math.round(t * 20) / 20).toFixed(2)} (fill)`); const c = srgbOf(cs, color); if (c) bump(strokeCols, c); }
      },
      strokePath(pth, st, ctm, cs, color, alpha) {
        strokes++;
        note("stroke")(pth, ctm);
        const scale = Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])); // line width is in user space
        const w = st.getLineWidth() * scale;
        bump(widths, (Math.round(w * 20) / 20).toFixed(2));
        if (st.getDashes()?.length) dashed++;
        const c = srgbOf(cs, color);
        if (c) bump(strokeCols, c);
      },
      fillShade() { shades++; },
    });
    page.run(dev, mupdf.Matrix.identity);
    dev.close();
  }
  console.log(`\n=== ${path.basename(file)} (${pages}/${doc.countPages()} pages): ${fills} fills, ${strokes} strokes`);
  console.log(` rounded rectangles: ${rounded} (plus ${pills} pills/circles, ${plainRects} square-cornered)`);
  console.log(` corner radii in pt: ${top(radii, 8, (k, v) => `${k} (${v}x)`) || "-"}`);
  console.log(` radius / short side: ${top(ratio, 6, (k, v) => `${k} (${v}x)`) || "-"}`);
  if (examples.length) console.log(`   e.g. ${examples.join(" | ")}`);
  console.log(` stroke widths in pt: ${top(widths, 8, (k, v) => `${k} (${v}x)`) || "-"}   dashed: ${dashed}, rules drawn as thin fills: ${thinFillsAsRules}`);
  console.log(` stroke colours: ${top(strokeCols, 8, (k, v) => `${k} (${v}x)`) || "-"}`);
  console.log(` gradients (shadings): ${shades}`);
}
