// Experiment 2e. What a PDF knows about its fonts beyond the PostScript name: embedded or not, subset or not,
// numeric weight (descriptor /FontWeight, OS/2 usWeightClass, CFF Weight, or the style word), and the real family
// name from the embedded font program's own name table / CFF header.
//   node fonts.mjs file.pdf [...]
import path from "node:path";
import { mupdf, openPdf } from "./lib.mjs";

const WEIGHT_WORDS = [[/hairline|thin/i, 100], [/extra\s?light|ultra\s?light|xlight/i, 200], [/semi\s?light|light|\blt\b/i, 300], [/regular|roman|book|normal|\brg\b/i, 400], [/medium|\bmd\b/i, 500],
  [/semi\s?bold|demi\s?bold|demi|\bsb\b/i, 600], [/extra\s?bold|ultra\s?bold|heavy|\bxbd\b/i, 800], [/black|\bblk\b|ultra/i, 900], [/bold|\bbd\b/i, 700]];
/** "HelveticaNeueLTPro-Bd" -> 700. Checked in an order that keeps "SemiBold" from matching "Bold". */
export function weightFromName(name) {
  const style = name.replace(/^[A-Z]{6}\+/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
  const tail = style.includes("-") ? style.slice(style.indexOf("-") + 1) : style;
  for (const [re, w] of [WEIGHT_WORDS[1], WEIGHT_WORDS[5], WEIGHT_WORDS[6], WEIGHT_WORDS[0], WEIGHT_WORDS[2], WEIGHT_WORDS[4], WEIGHT_WORDS[7], WEIGHT_WORDS[8], WEIGHT_WORDS[3]]) if (re.test(tail)) return w;
  return null;
}

/** name table and OS/2 weight of an sfnt font program (TrueType or OpenType). */
export function readSfnt(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = dv.getUint32(0);
  if (tag !== 0x00010000 && tag !== 0x4f54544f && tag !== 0x74727565) return null;
  const out = { tables: [] };
  const n = dv.getUint16(4);
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const t = String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
    const off = dv.getUint32(o + 8), len = dv.getUint32(o + 12);
    out.tables.push(t);
    if (t === "OS/2" && len >= 8) { out.weight = dv.getUint16(off + 4); out.width = dv.getUint16(off + 6); }
    if (t === "name" && len >= 6) {
      const count = dv.getUint16(off + 2), strings = off + dv.getUint16(off + 4);
      out.names = {};
      for (let k = 0; k < count; k++) {
        const r = off + 6 + k * 12;
        const platform = dv.getUint16(r), nameId = dv.getUint16(r + 6), l = dv.getUint16(r + 8), so = strings + dv.getUint16(r + 10);
        if (![1, 2, 4, 6, 16, 17].includes(nameId) || so + l > buf.byteLength) continue;
        let s = "";
        if (platform === 3 || platform === 0) for (let j = 0; j + 1 < l; j += 2) s += String.fromCharCode(dv.getUint16(so + j));
        else for (let j = 0; j < l; j++) s += String.fromCharCode(dv.getUint8(so + j));
        if (s && (platform === 3 || !out.names[nameId])) out.names[nameId] = s;
      }
    }
  }
  return out;
}

const CFF_STD = { 383: "Black", 384: "Bold", 385: "Book", 386: "Light", 387: "Medium", 388: "Regular", 389: "Roman", 390: "Semibold" };
/** FullName, FamilyName and Weight from the Top DICT of a bare CFF font program (FontFile3 /Type1C, /CIDFontType0C). */
export function readCff(buf) {
  try {
    if (buf[0] !== 1) return null;
    let pos = buf[2];
    const index = () => {
      const count = (buf[pos] << 8) | buf[pos + 1];
      if (!count) { pos += 2; return []; }
      const offSize = buf[pos + 2];
      const off = (i) => { let v = 0; for (let k = 0; k < offSize; k++) v = (v << 8) | buf[pos + 3 + i * offSize + k]; return v; };
      const base = pos + 3 + (count + 1) * offSize - 1;
      const items = [];
      for (let i = 0; i < count; i++) items.push(buf.subarray(base + off(i), base + off(i + 1)));
      pos = base + off(count);
      return items;
    };
    const names = index(), tops = index(), strings = index();
    const str = (sid) => (sid >= 391 ? String.fromCharCode(...(strings[sid - 391] ?? [])) : CFF_STD[sid] ?? null);
    const d = tops[0], out = { psName: String.fromCharCode(...names[0]) };
    let stack = [];
    for (let i = 0; i < d.length; ) {
      const b = d[i];
      if (b <= 21) {
        const op = b === 12 ? 1200 + d[++i] : b;
        if (op === 2) out.fullName = str(stack[0]);
        if (op === 3) out.family = str(stack[0]);
        if (op === 4) out.weightName = str(stack[0]);
        stack = []; i++;
      } else if (b === 28) { stack.push((d[i + 1] << 8) | d[i + 2]); i += 3; }
      else if (b === 29) { stack.push((d[i + 1] << 24) | (d[i + 2] << 16) | (d[i + 3] << 8) | d[i + 4]); i += 5; }
      else if (b === 30) { i++; while (i < d.length && (d[i] & 0x0f) !== 0x0f && (d[i] >> 4) !== 0x0f) i++; i++; stack.push(0); }
      else if (b <= 246) { stack.push(b - 139); i++; }
      else if (b <= 250) { stack.push((b - 247) * 256 + d[i + 1] + 108); i += 2; }
      else { stack.push(-(b - 251) * 256 - d[i + 1] - 108); i += 2; }
    }
    return out;
  } catch { return null; }
}

export function readFonts(doc) {
  const fonts = new Map();
  const n = doc.countObjects();
  for (let i = 1; i < n; i++) {
    let o;
    try { o = doc.newIndirect(i).resolve(); } catch { continue; }
    if (!o.isDictionary() || !o.get("Type").isName() || o.get("Type").asName() !== "Font") continue;
    const subtype = o.get("Subtype").asName();
    if (subtype === "CIDFontType0" || subtype === "CIDFontType2") continue; // reached through its Type0 parent
    const base = o.get("BaseFont").isName() ? o.get("BaseFont").asName() : "(no name)";
    let desc = o.get("FontDescriptor");
    if (subtype === "Type0") desc = o.get("DescendantFonts").get(0).get("FontDescriptor");
    const f = { name: base, subtype, subset: /^[A-Z]{6}\+/.test(base), embedded: false, program: null };
    if (desc.isDictionary()) {
      const num = (k) => (desc.get(k).isNumber() ? desc.get(k).asNumber() : null);
      f.descWeight = num("FontWeight"); f.flags = num("Flags"); f.italicAngle = num("ItalicAngle"); f.stemV = num("StemV");
      f.descFamily = desc.get("FontFamily").isString() ? desc.get("FontFamily").asString() : null;
      for (const key of ["FontFile", "FontFile2", "FontFile3"]) {
        const ff = desc.get(key);
        if (!ff.isStream()) continue;
        f.embedded = true;
        f.program = key === "FontFile" ? "Type1" : key === "FontFile2" ? "TrueType" : ff.get("Subtype").isName() ? ff.get("Subtype").asName() : "FontFile3";
        const bytes = ff.readStream().asUint8Array();
        if (key !== "FontFile") { f.sfnt = readSfnt(bytes); if (!f.sfnt) f.cff = readCff(bytes); }
      }
    }
    f.nameWeight = weightFromName(base);
    if (!fonts.has(base)) fonts.set(base, f);
  }
  return [...fonts.values()];
}

const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain) {
  const total = { fonts: 0, embedded: 0, subset: 0, descWeight: 0, os2: 0, nameTable: 0, cffFamily: 0, cffWeight: 0, nameWeight: 0, anyWeight: 0, anyFamily: 0, agree: 0, both: 0 };
  for (const file of process.argv.slice(2)) {
    const fonts = readFonts(openPdf(file));
    console.log(`\n=== ${path.basename(file)}: ${fonts.length} fonts`);
    for (const f of fonts) {
      const fam = f.sfnt?.names?.[16] ?? f.sfnt?.names?.[1] ?? f.cff?.family ?? f.descFamily ?? null;
      const os2 = f.sfnt?.weight ?? null;
      const cffW = f.cff?.weightName ? weightFromName("-" + f.cff.weightName) : null;
      const weight = os2 ?? f.descWeight ?? cffW ?? f.nameWeight;
      total.fonts++; if (f.embedded) total.embedded++; if (f.subset) total.subset++; if (f.descWeight) total.descWeight++; if (os2) total.os2++;
      if (f.sfnt?.names && (f.sfnt.names[1] || f.sfnt.names[16])) total.nameTable++; if (f.cff?.family) total.cffFamily++; if (cffW) total.cffWeight++; if (f.nameWeight) total.nameWeight++;
      if (weight) total.anyWeight++; if (fam) total.anyFamily++;
      const declared = os2 ?? f.descWeight ?? cffW;
      if (declared && f.nameWeight) { total.both++; if (declared === f.nameWeight) total.agree++; }
      if (process.env.QUIET) continue;
      console.log(`  ${f.name.padEnd(38)} ${f.subtype.padEnd(9)} ${f.embedded ? "embedded " + f.program : "NOT embedded"}${f.subset ? " subset" : ""} | weight: desc ${f.descWeight ?? "-"} os2 ${os2 ?? "-"} cff ${f.cff?.weightName ?? "-"} name ${f.nameWeight ?? "-"} | family: ${fam ?? "-"}${f.sfnt ? ` | sfnt tables ${f.sfnt.tables.length}${f.sfnt.tables.includes("name") ? "" : " (no name)"}${f.sfnt.tables.includes("OS/2") ? "" : " (no OS/2)"}` : ""}`);
    }
  }
  console.log(`\nTOTAL ${JSON.stringify(total)}`);
}
