// Experiment 2a. Colour spaces, spot names, declared colour values, and the join declared-value <-> drawn swatch.
//   node colours.mjs file.pdf [...]          (MAXP=12 pages by default)
import path from "node:path";
import { mupdf, openPdf, toSrgb, describeSpace, hex, naiveRgb, pathInfo, top, bump } from "./lib.mjs";
import { deltaE00 } from "./deltae.mjs";

const MAXP = Number(process.env.MAXP ?? 12);
const VERBOSE = !!process.env.VERBOSE;

// ---- declared colour values in running text ---------------------------------------------------
// Formats seen in real guides: "C100 M70 Y0 K0", "CMYK: 0.18.100.0", "CMYK  90  40  50  20", "76 | 49 | 0 | 0",
// "RGB: 252.205.4", "R233 G80 B14", "RGB 13 106 111", "Pantone: 116 C", "PANTONE 1665 CP", "Pantone 2727C".
const N = "(\\d{1,3})";
const S = "\\s*[/|,;·.\\s]\\s*"; // separators between components, including the dot some guides use
const PANTONE_NAME = "(?:Process\\s(?:Blue|Cyan|Magenta|Yellow|Black)|Reflex\\sBlue|Rubine\\sRed|Rhodamine\\sRed|Warm\\sRed|Bright\\sRed|Orange\\s021|Yellow\\s012|Blue\\s072|Violet|Purple|Green|Black(?:\\s[2-7])?|Cool\\sGr[ae]y\\s\\d{1,2}|Warm\\sGr[ae]y\\s\\d{1,2})";
export const DECLARED = [
  ["hex", /#([0-9A-Fa-f]{6})\b/g, (m) => "#" + m[1].toUpperCase()],
  ["cmyk", new RegExp(`\\bC\\s*:?\\s*${N}%?${S}M\\s*:?\\s*${N}%?${S}Y\\s*:?\\s*${N}%?${S}K\\s*:?\\s*${N}%?`, "g"), (m) => m.slice(1, 5).map(Number)],
  ["cmyk", new RegExp(`\\b${N}\\s*C${S}${N}\\s*M${S}${N}\\s*Y${S}${N}\\s*K\\b`, "g"), (m) => m.slice(1, 5).map(Number)],
  ["cmyk", new RegExp(`\\bCMYK\\s*:?\\s*${N}%?${S}${N}%?${S}${N}%?${S}${N}%?(?!\\d)`, "gi"), (m) => m.slice(1, 5).map(Number)],
  ["rgb", new RegExp(`\\bRGB\\s*:?\\s*${N}${S}${N}${S}${N}(?!\\d)`, "gi"), (m) => m.slice(1, 4).map(Number)],
  ["rgb", new RegExp(`\\bR\\s*:?\\s*${N}${S}G\\s*:?\\s*${N}${S}B\\s*:?\\s*${N}(?!\\d)`, "g"), (m) => m.slice(1, 4).map(Number)],
  ["pantone", new RegExp(`\\b(?:Pantone|PMS)\\s*(?:®|™)?\\s*:?\\s*((?:\\d{3,4}|${PANTONE_NAME})\\s?(?:CP|UP|TCX|TPX|TPG|C|U|M)?)(?![A-Za-z0-9])`, "gi"), (m) => "PANTONE " + m[1].trim().replace(/\s+/g, " ").replace(/(\d)([A-Z])/i, "$1 $2").toUpperCase()],
  ["ral", /\bRAL\s*:?\s*(\d{4}|\d{3}\s\d{2}\s\d{2})\b/g, (m) => "RAL " + m[1]],
  ["hks", /\bHKS\s*:?\s*(\d{1,2})\s?([KNEZ])?\b/g, (m) => "HKS " + m[1] + (m[2] ? " " + m[2] : "")],
  ["ncs", /\bNCS\s*:?\s*(S\s?\d{4}-[A-Z]\d{0,2}[A-Z]?)\b/g, (m) => "NCS " + m[1]],
];
const rgb255 = (v) => "#" + v.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("").toUpperCase();
/** A declared value as sRGB hex where that needs no colour profile (hex, RGB). CMYK and Pantone are left alone. */
export const declaredHex = (kind, value) => (kind === "hex" ? value : kind === "rgb" ? rgb255(value) : null);

export function findDeclaredColours(lines) {
  const out = [], invalid = [];
  for (const l of lines)
    for (const [kind, re, norm] of DECLARED)
      for (const m of l.text.matchAll(re)) {
        const value = norm(m);
        const bad = (kind === "cmyk" && value.some((v) => v > 100)) || (kind === "rgb" && value.some((v) => v > 255));
        (bad ? invalid : out).push({ page: l.page, kind, value, raw: m[0], bbox: l.bbox });
      }
  return { declared: out, invalid };
}

/** Declared values that belong to one colour: same page, same column, stacked within 100 pt of each other. */
export function groupBlocks(declared) {
  const blocks = [];
  for (const d of [...declared].sort((a, b) => a.page - b.page || a.bbox[1] - b.bbox[1])) {
    const cx = (d.bbox[0] + d.bbox[2]) / 2;
    const b = blocks.find((k) => k.page === d.page && d.bbox[1] - k.bbox[3] < 100 && d.bbox[1] >= k.bbox[1] - 2 &&
      (Math.min(k.bbox[2], d.bbox[2]) - Math.max(k.bbox[0], d.bbox[0]) > 0.5 * Math.min(k.bbox[2] - k.bbox[0], d.bbox[2] - d.bbox[0])) &&
      !k.items.some((i) => i.kind === d.kind && i.kind !== "pantone" && JSON.stringify(i.value) !== JSON.stringify(d.value)));
    if (b) {
      b.items.push(d);
      b.bbox = [Math.min(b.bbox[0], d.bbox[0]), Math.min(b.bbox[1], d.bbox[1]), Math.max(b.bbox[2], d.bbox[2]), Math.max(b.bbox[3], d.bbox[3])];
    } else blocks.push({ page: d.page, bbox: [...d.bbox], items: [d] });
  }
  return blocks;
}

function measure(file) {
  const doc = openPdf(file);
  const pages = Math.min(doc.countPages(), MAXP);
  const fills = [], lines = [], pageAreas = [];
  const spotUse = new Map(), spaceArea = new Map();
  let areaAll = 0, areaWrong = 0, unconverted = 0;
  // A spot colour at 100 % tint is the brand colour itself; DeviceN solids are not resolved here.
  const noteSpot = (n, cs, d, color) => bump(spotUse, `${n} -> ${d.kind === "spot" ? hex(toSrgb(cs, [1])) : "(DeviceN)"}`);
  for (let p = 0; p < pages; p++) {
    const page = doc.loadPage(p);
    const [x0, y0, x1, y1] = page.getBounds();
    const pageArea = (x1 - x0) * (y1 - y0);
    pageAreas.push(pageArea);
    const dev = new mupdf.Device({
      fillPath(pth, eo, ctm, cs, color, alpha) {
        if (alpha < 0.1) return;
        const { bbox, segs } = pathInfo(pth, ctm);
        const w = bbox[2] - bbox[0], h = bbox[3] - bbox[1];
        if (!(w > 0 && h > 0)) return;
        const d = describeSpace(cs);
        const direct = d.kind === "rgb" || d.kind === "gray" || (d.kind === "icc" && d.type !== "CMYK" && /sRGB/i.test(d.profile ?? ""));
        const conv = direct ? naiveRgb(color) : toSrgb(cs, color);
        if (!conv) { unconverted++; return; }
        const srgb = hex(conv);
        const naive = hex(naiveRgb(color));
        const area = w * h;
        if (area < pageArea * 0.92) {
          areaAll += area;
          if (deltaE00(srgb, naive) > 2) areaWrong += area;
          bump(spaceArea, d.kind, area);
        }
        for (const n of d.names) if (!/^(Cyan|Magenta|Yellow|Black|All|None)$/.test(n)) {
          noteSpot(n, cs, d, color);
        }
        const isRect = segs.filter((s) => s[0] === "C").length === 0 && segs.filter((s) => s[0] !== "Z").length <= 5;
        fills.push({ order: fills.length, page: p + 1, bbox, area, srgb, naive, space: d.kind, spot: d.names[0] ?? null, raw: color.map((v) => +v.toFixed(3)), isRect });
      },
      strokePath(pth, st, ctm, cs, color) {
        const d = describeSpace(cs);
        for (const n of d.names) if (!/^(Cyan|Magenta|Yellow|Black|All|None)$/.test(n)) noteSpot(n, cs, d, color);
      },
      fillText(t, ctm, cs, color) {
        const d = describeSpace(cs);
        for (const n of d.names) if (!/^(Cyan|Magenta|Yellow|Black|All|None)$/.test(n)) noteSpot(n, cs, d, color);
      },
    });
    page.run(dev, mupdf.Matrix.identity);
    dev.close();
    let line = null;
    page.toStructuredText("preserve-whitespace").walk({
      beginLine(bbox) { line = { page: p + 1, bbox: [...bbox], text: "" }; },
      onChar(c) { if (line) line.text += c; },
      endLine() { if (line && line.text.trim()) lines.push(line); line = null; },
    });
  }
  return { fills, lines, spotUse, spaceArea, areaAll, areaWrong, unconverted, pageArea: pageAreas, pages, total: doc.countPages() };
}

/**
 * The swatch a block of declared values describes. Candidates are chosen by geometry alone: filled shapes of swatch
 * size that the block sits on, or that lie above it or to its left (the three nearest, plus up to five more within 60 pt). If the block states a hex or
 * RGB value, the candidate closest to it in colour is reported, so "differs" means: none of the adjacent shapes shows it.
 */
export function joinSwatch(block, fills, pageArea) {
  const cands = [];
  const [bx0, by0, bx1, by1] = block.bbox;
  const want = block.items.filter((d) => !d.invalid).map((d) => declaredHex(d.kind, d.value)).filter(Boolean);
  for (const f of fills) {
    if (f.page !== block.page) continue;
    const w = f.bbox[2] - f.bbox[0], h = f.bbox[3] - f.bbox[1];
    if (w < 12 || h < 12 || w * h < 400 || w * h > 0.2 * pageArea) continue; // not a rule or glyph, not a page panel
    const ox = Math.min(f.bbox[2], bx1) - Math.max(f.bbox[0], bx0);
    const oy = Math.min(f.bbox[3], by1) - Math.max(f.bbox[1], by0);
    let dist = Infinity;
    if (ox > 0 && oy > 0) dist = 0; // the text is set on the swatch
    else if (ox > 0 && f.bbox[3] <= by0 + 2) dist = by0 - f.bbox[3]; // swatch above
    else if (oy > 0 && f.bbox[2] <= bx0 + 2) dist = bx0 - f.bbox[2]; // swatch to the left
    if (dist > 150) continue;
    if (dist === 0 && f.srgb === "#FFFFFF" && !want.includes("#FFFFFF")) continue; // white under text is paper
    cands.push({ f, dist });
  }
  cands.sort((a, b) => a.dist - b.dist || b.f.order - a.f.order);
  const seen = new Set();
  const distinct = cands.filter((c) => !seen.has(c.f.srgb) && seen.add(c.f.srgb)); // nearest shape per colour
  const near = distinct.filter((c, i) => i < 3 || (i < 8 && c.dist <= 60));
  if (!near.length) return null;
  if (!want.length) return near[0];
  const de = (c) => Math.min(...want.map((h) => deltaE00(h, c.f.srgb)));
  return near.reduce((best, c) => (de(c) < de(best) ? c : best));
}

for (const file of process.argv.slice(2)) {
  const m = measure(file);
  const { declared, invalid } = findDeclaredColours(m.lines);
  console.log(`\n=== ${path.basename(file)} (${m.pages}/${m.total} pages)`);
  console.log(` fill area by colour space: ${top(m.spaceArea, 8)}`);
  console.log(` fill area the current naive conversion gets wrong (dE00 > 2): ${((100 * m.areaWrong) / Math.max(1, m.areaAll)).toFixed(1)} %`);
  if (m.unconverted) console.log(` fills in a DeviceN space that mupdf.js cannot convert: ${m.unconverted}`);
  console.log(` spot colours named in the file: ${m.spotUse.size ? top(m.spotUse, 12, (k, v) => `${k} (${v}x)`) : "none"}`);
  const kinds = new Map();
  for (const d of declared) bump(kinds, d.kind);
  console.log(` declared in writing: ${declared.length ? top(kinds, 10) : "none"}${invalid.length ? `   out of range (typo in the source?): ${invalid.map((d) => d.raw).join("; ")}` : ""}`);
  const blocks = groupBlocks([...declared, ...invalid.map((d) => ({ ...d, invalid: true }))]);
  let n = 0, withSwatch = 0, match = 0, differ = 0;
  for (const b of blocks) {
    const j = joinSwatch(b, m.fills, m.pageArea[b.page - 1]);
    const sw = j?.f;
    const checks = [];
    for (const d of b.items) {
      if (d.invalid) continue;
      const dh = declaredHex(d.kind, d.value);
      if (!sw) continue;
      if (dh) checks.push(`${d.kind} ${dh} dE00 ${deltaE00(dh, sw.srgb).toFixed(1)}`);
      else if (d.kind === "cmyk" && sw.space === "cmyk") checks.push(`cmyk components ${sw.raw.every((v, i) => Math.abs(v * 100 - d.value[i]) <= 1) ? "equal" : "differ"}`);
      else if (d.kind === "pantone" && sw.spot) checks.push(`spot name ${sw.spot.toUpperCase().replace(/\s+/g, " ") === d.value ? "equal" : "is " + sw.spot}`);
    }
    const des = b.items.filter((d) => !d.invalid).map((d) => declaredHex(d.kind, d.value)).filter(Boolean).map((h) => (sw ? deltaE00(h, sw.srgb) : NaN));
    if (sw) withSwatch++;
    if (des.length && sw) (Math.min(...des) <= 3 ? match++ : differ++);
    if (VERBOSE || n++ < 14)
      console.log(`   p${b.page} {${b.items.map((d) => `${d.invalid ? "INVALID " : ""}${d.kind}:${Array.isArray(d.value) ? d.value.join("/") : d.value}`).join(", ")}}\n        -> ${sw ? `drawn ${sw.srgb} (${sw.space}${sw.spot ? " " + sw.spot : ""}, raw ${JSON.stringify(sw.raw)}, ${j.dist.toFixed(0)} pt away)  ${checks.join("; ")}` : "no swatch found nearby"}`);
  }
  console.log(` blocks: ${blocks.length}, joined to a swatch: ${withSwatch}, declared = drawn (dE00 <= 3): ${match}, declared != drawn: ${differ}`);
}
