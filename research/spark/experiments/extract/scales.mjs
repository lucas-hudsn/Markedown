// Experiment 3. Do the measured font sizes fit a modular type scale, and do the measured distances fit a base unit?
// Both fits are compared with what random numbers would score, so "it fits" means "better than chance".
//   node scales.mjs file.pdf [...]
import path from "node:path";
import { openPdf, bump } from "./lib.mjs";
import { readLines, geometry } from "./geometry.mjs";

const RATIOS = [[1.067, "minor second"], [1.125, "major second"], [1.2, "minor third"], [1.25, "major third"], [1.333, "perfect fourth"], [1.414, "augmented fourth"], [1.5, "perfect fifth"], [1.618, "golden"]];
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }

/** Mean relative distance of each size from the nearest step of base * ratio^n. */
const scaleError = (sizes, base, ratio) => sizes.reduce((sum, s) => { const n = Math.round(Math.log(s / base) / Math.log(ratio)); return sum + Math.abs(s - base * ratio ** n) / s; }, 0) / sizes.length;

/**
 * Best ratio for a set of sizes, with p = share of random size sets (same count, same range, log-uniform, rounded to
 * 0.25 pt like the real ones) that fit their own best ratio at least as well. p < 0.05 is a scale; p > 0.2 is noise.
 */
export function fitTypeScale(sizes, base) {
  const others = sizes.filter((s) => Math.abs(s - base) > 0.3);
  if (others.length < 3) return null;
  const best = (set) => RATIOS.map(([r, name]) => ({ ratio: r, name, err: scaleError(set, base, r) })).sort((a, b) => a.err - b.err)[0];
  const fit = best(others);
  const lo = Math.log(Math.min(...others)), hi = Math.log(Math.max(...others));
  const rand = rng(12345);
  let better = 0;
  const trials = 2000;
  for (let t = 0; t < trials; t++) {
    const set = others.map(() => Math.round(Math.exp(lo + rand() * (hi - lo)) * 4) / 4);
    if (best(set).err <= fit.err) better++;
  }
  const steps = others.map((s) => { const n = Math.round(Math.log(s / base) / Math.log(fit.ratio)); return { size: s, step: n, ideal: +(base * fit.ratio ** n).toFixed(2), off_pct: +((100 * (s - base * fit.ratio ** n)) / s).toFixed(1) }; });
  return { ...fit, err_pct: +(fit.err * 100).toFixed(2), p: better / trials, steps };
}

/** Share of values within `tol` of a multiple of `unit`, and how many times the share chance alone would give. */
export function fitUnit(values, units, tol = 0.35) {
  return units.map(([unit, label]) => {
    const hit = values.filter((v) => { const m = v / unit; return Math.abs(m - Math.round(m)) * unit <= tol && Math.round(m) >= 1; }).length;
    const chance = Math.min(1, (2 * tol) / unit);
    return { unit: label, share: +(hit / values.length).toFixed(2), lift: +(hit / values.length / chance).toFixed(1) };
  }).sort((a, b) => b.lift - a.lift);
}

const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain)
  for (const file of process.argv.slice(2)) {
    const pages = readLines(openPdf(file));
    const g = geometry(pages);
    // sizes that are really in use: at least 2 lines and 15 characters; rounded to 0.25 pt
    const bySize = new Map();
    for (const s of g.styles) { const e = bySize.get(s.size) ?? { lines: 0, chars: 0 }; e.lines += s.lines; e.chars += s.chars; bySize.set(s.size, e); }
    const sizes = [...bySize.entries()].filter(([, e]) => e.lines >= 2 && e.chars >= 15).map(([s]) => s).sort((a, b) => a - b);
    const scale = fitTypeScale(sizes, g.body_size);
    // distances: baseline steps between consecutive lines of one column (any style), plus margins and gutters
    const dist = [];
    for (const p of pages) {
      const ls = [...p.lines].sort((a, b) => a.baseline - b.baseline);
      for (let i = 0; i < ls.length; i++) {
        const below = ls.slice(i + 1).find((o) => Math.min(o.bbox[2], ls[i].bbox[2]) - Math.max(o.bbox[0], ls[i].bbox[0]) > 0 && o.baseline - ls[i].baseline > 2);
        if (below && below.baseline - ls[i].baseline < 120) dist.push(below.baseline - ls[i].baseline);
      }
    }
    const lead = g.leading.pt;
    const units = [[2, "2 pt"], [4, "4 pt"], [8, "8 pt"], [6, "6 pt"], [5, "5 pt"], [72 / 25.4, "1 mm"], [(72 / 25.4) * 5, "5 mm"], [lead, `leading ${lead} pt`], [lead / 2, `half leading ${lead / 2} pt`]];
    const unit = dist.length >= 10 ? fitUnit(dist, units) : [];
    console.log(`\n=== ${path.basename(file)}`);
    console.log(` sizes in use: ${sizes.join(", ")}  (body ${g.body_size})`);
    if (scale) console.log(` type scale: best ratio ${scale.ratio} (${scale.name}), mean error ${scale.err_pct} %, p = ${scale.p.toFixed(3)} ${scale.p < 0.05 ? "-> a real scale" : scale.p < 0.2 ? "-> weak" : "-> no better than random sizes"}   ${process.env.VERBOSE ? JSON.stringify(scale.steps) : ""}`);
    else console.log(" type scale: fewer than 3 sizes besides body, nothing to fit");
    console.log(` baseline steps (${dist.length} samples): ${unit.slice(0, 4).map((u) => `${u.unit}: ${Math.round(u.share * 100)} % on grid (${u.lift}x chance)`).join("  |  ") || "too few"}`);
  }
