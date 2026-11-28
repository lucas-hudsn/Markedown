// Test of onboarding/src/lib/logo.ts: logo candidates from PDFs and web pages, and the model's pick.
// Crops, contact sheets and results go to a scratch folder (LOGO_LAB or --out), never into the repo:
// other companies' logos must not be committed.
//
//   node --import ./ts-resolve.mjs --no-warnings logo_test.mts pdf  <file.pdf ...>  [--pick] [--out dir]
//   node --import ./ts-resolve.mjs --no-warnings logo_test.mts web  <url ...>       [--pick] [--out dir]
//   node --import ./ts-resolve.mjs --no-warnings logo_test.mts label <name>=1,2 ... [--out dir]
//
// "label" records, by hand after looking at the sheets, which candidates of a file or site show the true
// logo (0 = none of them). It stores their boxes in <out>/truth.json, so a later run can say at which
// rank the true logo came out and whether the model picked it. CHROME_PATH must be set for "web".
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../../onboarding");
const mupdf = await import(path.resolve(repo, "node_modules/mupdf/dist/mupdf.js"));
const { pdfLogoCandidates, webLogoCandidates, pickLogo } = await import(path.resolve(repo, "src/lib/logo.ts"));
const { openPage } = await import(path.resolve(repo, "src/lib/webpage.ts"));

function safePath(rawPath: string): string {
  if (!rawPath || rawPath.includes("\0") || rawPath.split(/[\\/]/).includes("..")) {
    throw new Error(`Invalid path: ${rawPath}`);
  }
  const abs = path.resolve(rawPath);
  const dir = path.dirname(abs);
  const target = path.resolve(dir, path.basename(abs));
  const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
  if (target !== dir && !target.startsWith(prefix)) throw new Error(`Path escapes parent: ${rawPath}`);
  return target;
}

function safeChild(baseDir: string, rawName: string): string {
  const root = safePath(baseDir);
  const name = path.basename(rawName);
  if (!name || name === "." || name === "..") throw new Error(`Invalid filename: ${rawName}`);
  const target = path.resolve(root, name);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (!target.startsWith(prefix)) throw new Error(`Path escapes directory: ${target}`);
  return target;
}

type Cand = {
  origin: string; how: string; score: number; page?: number; pages?: number[]; bbox?: number[]; url?: string;
  svg?: string; png?: Uint8Array; background?: string; tone?: string; clear_space?: number;
};
type Row = { name: string; kind: "pdf" | "web"; ms: number; candidates: Omit<Cand, "png" | "svg">[]; favicon?: string | null; pick?: { index: number | null; confidence: number; note: string; ms: number } };

const args = process.argv.slice(2);
const mode = args[0];
const flag = (name: string) => args.includes(`--${name}`);
const outAt = args.indexOf("--out");
const rawOut = outAt >= 0 ? args[outAt + 1] : (process.env.LOGO_LAB ?? "");
const inputs = args.slice(1).filter((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--out");
if (!rawOut || !["pdf", "web", "label"].includes(mode) || !inputs.length) {
  console.error("usage: logo_test.mts pdf|web|label <inputs...> [--pick] --out <scratch dir>   (or set LOGO_LAB)");
  process.exit(2);
}
const out = safePath(rawOut);
fs.mkdirSync(out, { recursive: true });
const truthFile = safeChild(out, "truth.json");
const resultsFile = safeChild(out, `results-${mode}.json`);
const truth: Record<string, number[][]> = fs.existsSync(truthFile) ? JSON.parse(fs.readFileSync(truthFile, "utf8")) : {};

// The company a test file belongs to, as the app would know it from the first onboarding step.
const COMPANIES: [RegExp, string][] = [
  [/^db-|bahn\.de/i, "Deutsche Bahn"],
  [/^20\d\d[-_]|zalando/i, "Zalando"],
  [/cepol/i, "CEPOL"],
  [/pci-ssc/i, "PCI Security Standards Council"],
  [/planar/i, "Planar"],
  [/sefari/i, "SEFARI"],
  [/example-document/i, "Mustermann Präzisionstechnik"],
  [/linear\.app/i, "Linear"],
  [/telli\.com/i, "telli"],
];
const companyOf = (name: string) => COMPANIES.find(([re]) => re.test(name))?.[1] ?? (mode === "web" ? name.replace(/^www\./, "").split(".")[0] : undefined);

const iou = (a: number[], b: number[]) => {
  const i = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return i > 0 ? i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i) : 0;
};
/** Is this candidate one of the boxes a person marked as the true logo? */
const isTrue = (name: string, c: { bbox?: number[] } | undefined) => !!c?.bbox && (truth[name] ?? []).some((t) => iou(t, c.bbox!) > 0.6);

/** One picture with all crops of a file side by side (in rank order), so a person can judge them at a glance. */
function contactSheet(pngs: (Uint8Array | undefined)[], cell = 220): Uint8Array {
  const pad = 8;
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, Math.max(1, pngs.length) * (cell + pad) + pad, cell + 2 * pad], false);
  pix.clear(205);
  const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, pix);
  pngs.forEach((png, i) => {
    if (!png) return;
    try {
      const img = new mupdf.Image(png);
      const s = Math.min(cell / img.getWidth(), cell / img.getHeight());
      dev.fillImage(img, [img.getWidth() * s, 0, 0, img.getHeight() * s, pad + i * (cell + pad), pad], 1);
    } catch {
      // a crop MuPDF cannot read stays an empty cell
    }
  });
  dev.close();
  return pix.asPNG();
}

function save(name: string, cands: Cand[]) {
  const safeName = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, "_");
  const dir = safeChild(out, safeName);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  cands.forEach((c, i) => {
    if (c.png) fs.writeFileSync(safeChild(dir, `cand${i + 1}.png`), c.png);
    if (c.svg) fs.writeFileSync(safeChild(dir, `cand${i + 1}.svg`), c.svg);
  });
  fs.writeFileSync(safeChild(out, `${safeName}.sheet.png`), contactSheet(cands.slice(0, 6).map((c) => c.png)));
}

function describe(c: Cand, i: number, name: string) {
  const box = c.bbox ? `[${c.bbox.map((v) => Math.round(v)).join(",")}]` : "";
  const extra = [c.page ? `p${c.page}` : "", box, c.png ? `png ${Math.round(c.png.length / 1024)}k` : "no png", c.svg ? `svg ${Math.round(c.svg.length / 1024)}k` : "", c.tone ?? "", c.background ? `on ${c.background}` : "", c.clear_space !== undefined ? `clear ${c.clear_space}h` : "", c.url ? c.url.slice(0, 90) : ""];
  console.log(`  ${isTrue(name, c) ? "*" : " "}#${i + 1} ${c.score.toFixed(2)}  ${c.how}  | ${extra.filter(Boolean).join("  ")}`);
}

async function judge(name: string, cands: Cand[], row: Row) {
  const rank = cands.findIndex((c) => isTrue(name, c)) + 1;
  const labelled = name in truth;
  let line = labelled ? (rank ? `true logo at rank ${rank}` : truth[name].length ? "true logo NOT among the candidates" : "labelled: no logo among the candidates") : "not labelled yet";
  if (flag("pick")) {
    const t0 = performance.now();
    const pick = await pickLogo(cands, { company: companyOf(name) });
    const ms = Math.round(performance.now() - t0);
    row.pick = { ...pick, ms };
    const ok = pick.index === null ? labelled && !rank : isTrue(name, cands[pick.index]);
    line += `  ->  model: ${pick.index === null ? "none" : `#${pick.index + 1}`} (${pick.confidence.toFixed(2)}, ${ms} ms) "${pick.note}"${labelled ? (ok ? "  RIGHT" : "  WRONG") : ""}`;
  }
  console.log(`  ${line}`);
}

const rows: Row[] = [];

if (mode === "label") {
  // The boxes come from the last run's results, so the labels stay valid when the ranking changes later.
  const last: Row[] = ["pdf", "web"].flatMap((k) => {
    const f = safeChild(out, `results-${k}.json`);
    return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as Row[]) : [];
  });
  for (const item of inputs) {
    const [name, list = ""] = item.split("=");
    const row = last.find((r) => r.name === name);
    if (!row) {
      console.error(`no results for ${name}: run pdf or web first`);
      continue;
    }
    truth[name] = list.split(",").map(Number).filter((n) => n > 0 && row.candidates[n - 1]?.bbox).map((n) => row.candidates[n - 1].bbox!);
    console.log(`${name}: ${truth[name].length} true box(es)`);
  }
  fs.writeFileSync(truthFile, JSON.stringify(truth, null, 1));
  process.exit(0);
}

for (const input of inputs) {
  const name = mode === "pdf" ? path.basename(input, ".pdf") : new URL(/^https?:/.test(input) ? input : `https://${input}`).hostname;
  const row: Row = { name, kind: mode as "pdf" | "web", ms: 0, candidates: [] };
  const t0 = performance.now();
  let cands: Cand[] = [];
  try {
    if (mode === "pdf") {
      const pdfFile = safePath(input);
      const pdfDir = path.dirname(pdfFile);
      const checkedPdf = path.resolve(pdfDir, path.basename(pdfFile));
      if (!checkedPdf.startsWith(pdfDir.endsWith(path.sep) ? pdfDir : pdfDir + path.sep)) {
        throw new Error(`Invalid PDF path: ${input}`);
      }
      cands = pdfLogoCandidates(new Uint8Array(fs.readFileSync(checkedPdf)));
    }
    else {
      // one page load per site, nothing else is fetched from it
      const res = await openPage(input, (page: unknown) => webLogoCandidates(page));
      cands = res.logos;
      row.favicon = res.favicon;
    }
  } catch (err) {
    console.log(`\n=== ${name}: FAILED ${err instanceof Error ? err.message : err}`);
    rows.push(row);
    continue;
  }
  row.ms = Math.round(performance.now() - t0);
  row.candidates = cands.map(({ png: _png, svg: _svg, ...rest }) => rest);
  console.log(`\n=== ${name}: ${cands.length} candidates, ${row.ms} ms${mode === "web" ? `, favicon ${row.favicon}` : ""}`);
  cands.forEach((c, i) => describe(c, i, name));
  save(name, cands);
  await judge(name, cands, row);
  rows.push(row);
}
// Rows of earlier runs stay, so sites and files can be tested one at a time (one page load per site).
const earlier: Row[] = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, "utf8")) : [];
const all = [...earlier.filter((e) => !rows.some((r) => r.name === e.name)), ...rows];
fs.writeFileSync(resultsFile, JSON.stringify(all, null, 1));

// ---- the score card: how often the true logo is first, in the first two, and what the model made of it
const labelled = all.filter((r) => r.name in truth);
if (labelled.length) {
  const rankOf = (r: Row) => r.candidates.findIndex((c) => isTrue(r.name, c)) + 1;
  const has = labelled.filter((r) => truth[r.name].length);
  console.log(`\n--- ${mode}: ${labelled.length} labelled (this run and earlier ones), ${has.length} with a logo among the candidates`);
  console.log(`code alone: rank 1 on ${has.filter((r) => rankOf(r) === 1).length}, rank 1 or 2 on ${has.filter((r) => rankOf(r) === 1 || rankOf(r) === 2).length}, anywhere on ${has.filter((r) => rankOf(r) > 0).length} of ${has.length}`);
  const picked = labelled.filter((r) => r.pick);
  if (picked.length) {
    const right = picked.filter((r) => (r.pick!.index === null ? !rankOf(r) : isTrue(r.name, r.candidates[r.pick!.index!])));
    const ms = picked.map((r) => r.pick!.ms).sort((a, b) => a - b);
    console.log(`with the model: right on ${right.length} of ${picked.length} (a "none" counts as right when no candidate is the logo); pickLogo ${ms[Math.floor(ms.length / 2)]} ms median, ${ms[0]}-${ms[ms.length - 1]} ms`);
  }
}
process.exit(0); // the DevTools client keeps timers alive for 45 s after Chrome has gone
