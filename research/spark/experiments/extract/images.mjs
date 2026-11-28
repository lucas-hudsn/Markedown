// Experiment 2f. Dominant colours of embedded raster images (k-means in OKLab), and what to do with a scanned page
// (no text layer, one page-sized image): colours from the rendered page instead of from vector fills.
//   node images.mjs file.pdf [...]
import path from "node:path";
import { mupdf, openPdf, hex } from "./lib.mjs";

const MAXP = Number(process.env.MAXP ?? 12);
const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const gam = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
export function toOklab(r, g, b) {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
export function fromOklab(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

/** Up to `max` evenly spaced RGB samples of a pixmap, as OKLab triples. */
function samples(pix, max = 6000) {
  const rgb = pix.getColorSpace()?.isRGB() ? pix : pix.convertToColorSpace(mupdf.ColorSpace.DeviceRGB, false);
  const px = rgb.getPixels(), n = rgb.getNumberOfComponents() + (rgb.getAlpha() ? 1 : 0), w = rgb.getWidth(), h = rgb.getHeight(), stride = rgb.getStride();
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / max)));
  const out = [];
  for (let y = Math.floor(step / 2); y < h; y += step)
    for (let x = Math.floor(step / 2); x < w; x += step) {
      const i = y * stride + x * n;
      out.push(toOklab(px[i] / 255, px[i + 1] / 255, px[i + 2] / 255));
    }
  return out;
}

/** k-means with deterministic farthest-point seeding. Returns clusters sorted by share, near-duplicates merged. */
export function dominant(points, k = 5, merge = 0.04) {
  if (!points.length) return [];
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const centers = [points[0]];
  while (centers.length < k) {
    let best = null, bd = -1;
    for (const p of points) { const d = Math.min(...centers.map((c) => d2(p, c))); if (d > bd) { bd = d; best = p; } }
    if (bd < 1e-6) break;
    centers.push(best);
  }
  let assign = new Array(points.length).fill(0);
  for (let it = 0; it < 12; it++) {
    const sum = centers.map(() => [0, 0, 0, 0]);
    points.forEach((p, i) => {
      let b = 0, bd = Infinity;
      centers.forEach((c, j) => { const d = d2(p, c); if (d < bd) { bd = d; b = j; } });
      assign[i] = b; sum[b][0] += p[0]; sum[b][1] += p[1]; sum[b][2] += p[2]; sum[b][3]++;
    });
    sum.forEach((s, j) => { if (s[3]) centers[j] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  let cl = centers.map((c, j) => ({ lab: c, n: assign.filter((a) => a === j).length })).filter((c) => c.n).sort((a, b) => b.n - a.n);
  const out = [];
  for (const c of cl) { const m = out.find((o) => Math.sqrt(d2(o.lab, c.lab)) < merge); if (m) m.n += c.n; else out.push({ ...c }); }
  return out.map((c) => ({ hex: hex(fromOklab(...c.lab)), share: +(c.n / points.length).toFixed(3), lightness: +c.lab[0].toFixed(2), chroma: +Math.hypot(c.lab[1], c.lab[2]).toFixed(3) }));
}

const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain)
  for (const file of process.argv.slice(2)) {
    const doc = openPdf(file);
    const pages = Math.min(doc.countPages(), MAXP);
    console.log(`\n=== ${path.basename(file)}`);
    let nImg = 0;
    const seen = new Set(), pooled = [];
    for (let p = 0; p < pages; p++) {
      const page = doc.loadPage(p);
      const [x0, y0, x1, y1] = page.getBounds();
      const pageArea = (x1 - x0) * (y1 - y0);
      let chars = 0, covered = 0;
      page.toStructuredText().walk({ onChar(c) { if (c.trim()) chars++; } });
      const imgs = [];
      const dev = new mupdf.Device({
        fillImage(img, ctm) {
          const area = Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]);
          covered = Math.max(covered, area / pageArea);
          const key = `${img.getWidth()}x${img.getHeight()}:${Math.round(area)}`;
          if (img.getWidth() * img.getHeight() < 64 * 64 || area < 0.01 * pageArea || seen.has(key)) return; // icons, repeats
          seen.add(key);
          imgs.push({ img, area });
        },
      });
      page.run(dev, mupdf.Matrix.identity);
      dev.close();
      for (const { img, area } of imgs) {
        nImg++;
        const pts = samples(img.toPixmap());
        pooled.push(...pts.filter((_, i) => i % 4 === 0));
        if (nImg <= 4) console.log(`  p${p + 1} image ${img.getWidth()}x${img.getHeight()} (${Math.round((100 * area) / pageArea)} % of page): ${dominant(pts).map((c) => `${c.hex} ${Math.round(c.share * 100)}%`).join("  ")}`);
      }
      // a scan: (almost) no text, one image over (almost) the whole page -> measure the rendering instead
      if (chars < 20 && covered > 0.85) {
        const s = 100 / 72;
        const pix = page.toPixmap(mupdf.Matrix.scale(s, s), mupdf.ColorSpace.DeviceRGB, false);
        const all = samples(pix, 40000);
        const paper = dominant(all, 6)[0];
        const ink = all.filter((q) => Math.hypot(q[1], q[2]) > 0.04); // chromatic pixels only
        console.log(`  p${p + 1} SCANNED (chars ${chars}, image covers ${Math.round(covered * 100)} %): background ${paper.hex} ${Math.round(paper.share * 100)}%; chromatic colours: ${dominant(ink, 6, 0.05).map((c) => `${c.hex} ${Math.round((c.share * ink.length * 100) / all.length)}%`).join("  ")}`);
      }
    }
    if (nImg) console.log(`  ${nImg} pictures; pooled palette: ${dominant(pooled, 6, 0.06).map((c) => `${c.hex} ${Math.round(c.share * 100)}% (L ${c.lightness}, C ${c.chroma})`).join("  ")}`);
    else console.log("  no pictures above icon size");
  }
