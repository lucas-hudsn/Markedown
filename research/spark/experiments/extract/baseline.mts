// Experiment 1. Runs the product's own measurePdf (onboarding/src/lib/measure.ts) on files and prints a compact summary.
//   node --import ./ts-resolve.mjs --no-warnings baseline.mts file.pdf [...]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../onboarding");
const { measurePdf } = await import(path.resolve(repo, "src/lib/measure.ts"));
for (const f of process.argv.slice(2)) {
  if (!f || f.includes("\0") || f.split(/[\\/]/).includes("..")) {
    throw new Error(`Invalid input file path: ${f}`);
  }
  const abs = path.resolve(f);
  const dir = path.dirname(abs);
  const safePath = path.resolve(dir, path.basename(abs));
  if (!safePath.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep)) {
    throw new Error(`Resolved path escapes directory: ${f}`);
  }
  const t0 = performance.now();
  const { measurement: m } = measurePdf(new Uint8Array(fs.readFileSync(safePath)));
  const ms = Math.round(performance.now() - t0);
  const byFam = new Map<string, number>();
  for (const r of m.runs) byFam.set(`${r.family} ${r.style}`, (byFam.get(`${r.family} ${r.style}`) ?? 0) + r.chars);
  const sizes = new Map<number, number>();
  for (const r of m.runs) sizes.set(r.size, (sizes.get(r.size) ?? 0) + r.chars);
  const textCol = new Map<string, number>();
  for (const r of m.runs) textCol.set(r.color, (textCol.get(r.color) ?? 0) + r.chars);
  const fillCol = new Map<string, number>();
  for (const x of m.fills) fillCol.set(x.color + (x.thin ? " thin" : ""), (fillCol.get(x.color + (x.thin ? " thin" : "")) ?? 0) + x.area);
  const top = (mp: Map<any, number>, n = 10) => [...mp.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k}:${Math.round(v)}`).join("  ");
  console.log(`\n=== ${path.basename(f)}  pages=${m.pages} measured=${m.page_area.length} ${ms}ms body=${m.body_size}`);
  console.log(" fonts   ", top(byFam));
  console.log(" sizes   ", top(sizes, 14));
  console.log(" textcol ", top(textCol));
  console.log(" fills   ", top(fillCol, 12));
  console.log(" declared", JSON.stringify(m.declared));
}
