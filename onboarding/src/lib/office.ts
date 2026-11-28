// Measuring a PowerPoint (.pptx) or Word (.docx) file, in the same shape a PDF is measured in.
// An office file is a ZIP of XML parts. Nothing is rendered here: fonts, sizes and colours are the values
// the file states, followed through its own inheritance (slide → layout → master → theme in PowerPoint,
// run → style → document defaults → theme in Word). No model is involved: code measures.
//
// The file is untrusted. The ZIP is read from its directory with hard limits, relationships that point
// outside the file are never followed, nothing is fetched, and the XML reader knows no DTD and no entities
// beyond the five built-in ones.

import { inflateRawSync } from "node:zlib";
import { hexToRgb, rgbToHex, type RGB } from "./color";
import type { Declared, Fill, Measurement, TextRun } from "./measure";

const MAX_INFLATED = 60 * 1024 * 1024; // all parts of one file together: a zip bomb stops here
const MAX_PART = 16 * 1024 * 1024; // one XML part
const MAX_ENTRIES = 5000;
const MAX_PAGES = 40; // slides, or pages of a Word file
const MAX_LAYOUTS = 60;
const MAX_PARAGRAPHS = 20_000;
const MAX_XML_NODES = 400_000;
const MAX_XML_DEPTH = 120;

// ----------------------------------------------------------------------------- the ZIP container
type Zip = { has(name: string): boolean; read(name: string): string | null };

function openZip(data: Uint8Array): Zip | null {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) return null; // "PK\x03\x04"
  // The directory of a ZIP sits at its end; the record pointing to it is within the last 64 KB.
  const stop = Math.max(0, buf.length - 22 - 0xffff);
  let end = buf.length - 22;
  while (end >= stop && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < stop) return null;
  // A ZIP64 archive (4 GB and more) states 0xFFFFFFFF here, which is past the end: it yields no entries.
  let pos = buf.readUInt32LE(end + 16);
  const count = Math.min(buf.readUInt16LE(end + 10), MAX_ENTRIES);
  const entries = new Map<string, { method: number; packed: number; offset: number; encrypted: boolean }>();
  for (let i = 0; i < count && pos + 46 <= buf.length && buf.readUInt32LE(pos) === 0x02014b50; i++) {
    const nameLength = buf.readUInt16LE(pos + 28);
    const name = buf.toString("utf8", pos + 46, pos + 46 + nameLength);
    if (!entries.has(name))
      entries.set(name, { encrypted: (buf.readUInt16LE(pos + 8) & 1) === 1, method: buf.readUInt16LE(pos + 10), packed: buf.readUInt32LE(pos + 20), offset: buf.readUInt32LE(pos + 42) });
    pos += 46 + nameLength + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
  }
  let budget = MAX_INFLATED;
  return {
    has: (name) => entries.has(name),
    read(name) {
      const e = entries.get(name);
      if (!e || e.encrypted || budget <= 0 || e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) return null;
      const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
      const packed = buf.subarray(start, start + e.packed);
      // The size the directory claims is not trusted: inflating itself stops at the limit.
      const limit = Math.min(MAX_PART, budget);
      let out: Buffer;
      try {
        if (e.method === 8) out = inflateRawSync(packed, { maxOutputLength: limit });
        else if (e.method === 0 && packed.length <= limit) out = packed;
        else return null;
      } catch {
        return null; // corrupt or larger than the limit: a part that cannot be read counts as absent
      }
      budget -= out.length;
      return out.toString("utf8");
    },
  };
}

// ----------------------------------------------------------------------------- a small, tolerant XML reader
// Tags are kept without their namespace prefix ("a:solidFill" → "solidFill"): the prefix is the writer's
// choice, the local names do not collide within the parts read here. An attribute is kept under its full
// name and under its local name ("w:val" → "val"), where a plain attribute wins ("id" over "r:id").
// Attribute tables have no prototype: a name such as "constructor" in the file must find nothing.
type Node = { tag: string; attrs: Record<string, string>; kids: Node[]; text: string };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.indexOf("&") < 0
    ? s
    : s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-z]{2,4});/g, (all, e: string) => {
        if (e[0] !== "#") return ENTITIES[e] ?? all; // an entity the document declares itself stays unexpanded
        const code = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
      });

/** The document element of an XML part, or undefined. Broken input ends the reading, it never throws. */
function parseXml(xml: string): Node | undefined {
  const root: Node = { tag: "", attrs: Object.create(null), kids: [], text: "" };
  const stack: Node[] = [root];
  let tooDeep = 0;
  let nodes = 0;
  let i = 0;
  while (i < xml.length && nodes < MAX_XML_NODES) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    const top = stack[stack.length - 1];
    // Whitespace between elements is layout of the file; inside <a:t> / <w:t> a lone space is a real space.
    if (lt > i && !tooDeep && (top.tag === "t" || xml.slice(i, lt).trim())) top.text += decode(xml.slice(i, lt));
    if (xml.startsWith("<!--", lt)) {
      const close = xml.indexOf("-->", lt + 4);
      if (close < 0) break;
      i = close + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const close = xml.indexOf("]]>", lt + 9);
      if (close < 0) break;
      if (!tooDeep) top.text += xml.slice(lt + 9, close);
      i = close + 3;
      continue;
    }
    // The end of the tag: the first ">" outside a quoted attribute value. One pass, so junk cannot stall it.
    let gt = lt + 1;
    for (let quote = ""; gt < xml.length; gt++) {
      const c = xml[gt];
      if (quote) quote = c === quote ? "" : quote;
      else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    if (gt >= xml.length) break;
    i = gt + 1;
    const body = xml.slice(lt + 1, gt);
    if (body[0] === "?" || body[0] === "!" || body.length > 65_536) continue; // declaration, DOCTYPE, or not a real tag
    if (body[0] === "/") {
      if (tooDeep) tooDeep--;
      else if (stack.length > 1) stack.pop();
      continue;
    }
    const selfClosing = body.endsWith("/");
    if (tooDeep || stack.length > MAX_XML_DEPTH) {
      if (!selfClosing) tooDeep++;
      continue;
    }
    const name = /^[^\s/]+/.exec(body)?.[0] ?? "";
    const node: Node = { tag: name.slice(name.indexOf(":") + 1), attrs: Object.create(null), kids: [], text: "" };
    for (const m of body.slice(name.length).matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      if (m[1].startsWith("xmlns")) continue;
      const value = decode(m[2] ?? m[3] ?? "");
      const local = m[1].slice(m[1].indexOf(":") + 1);
      node.attrs[m[1]] = value;
      if (local === m[1] || !(local in node.attrs)) node.attrs[local] = value;
    }
    nodes++;
    // <mc:Fallback> repeats the content of its <mc:Choice> for older readers; reading both would count it twice.
    if (node.tag !== "Fallback") top.kids.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root.kids[0];
}

/** The first child with this tag, then that one's first child with the next tag, and so on. */
function kid(n: Node | undefined, ...path: string[]): Node | undefined {
  for (const tag of path) n = n?.kids.find((k) => k.tag === tag);
  return n;
}
const kids = (n: Node | undefined, tag: string): Node[] => n?.kids.filter((k) => k.tag === tag) ?? [];
function descendants(n: Node | undefined, tag: string, out: Node[] = []): Node[] {
  for (const k of n?.kids ?? []) {
    if (k.tag === tag) out.push(k);
    descendants(k, tag, out);
  }
  return out;
}

// ----------------------------------------------------------------------------- parts and their relationships
type Rel = { id: string; type: string; target: string };
type Package = { part(name: string | undefined): Node | undefined; rels(name: string): Rel[] };

function openPackage(zip: Zip): Package {
  const cache = new Map<string, Node | undefined>();
  const part = (name: string | undefined) => {
    if (!name) return undefined;
    if (!cache.has(name)) {
      const xml = zip.read(name);
      cache.set(name, xml === null ? undefined : parseXml(xml));
    }
    return cache.get(name);
  };
  /** Where a part points to, e.g. a slide to its layout. Targets outside the file ("External") are dropped. */
  const rels = (name: string) => {
    const dir = name.slice(0, name.lastIndexOf("/") + 1);
    const out: Rel[] = [];
    for (const r of kids(part(`${dir}_rels/${name.slice(dir.length)}.rels`), "Relationship")) {
      const target = r.attrs.Target;
      if (!target || r.attrs.TargetMode === "External") continue;
      const path: string[] = [];
      for (const s of (target.startsWith("/") ? target : dir + target).split("/")) {
        if (s === "..") path.pop();
        else if (s && s !== ".") path.push(s);
      }
      out.push({ id: r.attrs.Id ?? "", type: (r.attrs.Type ?? "").split("/").pop() ?? "", target: path.join("/") });
    }
    return out;
  };
  return { part, rels };
}

// ----------------------------------------------------------------------------- theme and colours
type Theme = { colors: Record<string, string>; major: string; minor: string; stockColors: boolean; stockFonts: boolean };
type Palette = { theme: Theme; map: Record<string, string> }; // map: the master's "tx1 means dk1" table

/** <a:lumMod val="75000"> and friends, applied to a colour in the order the file lists them. */
function transform(hex: string, mods: Node[]): string | null {
  let rgb = hexToRgb(hex);
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  for (const m of mods) {
    const v = Number(m.attrs.val) / 100000;
    if (!Number.isFinite(v)) continue;
    if (m.tag === "alpha" && v < 0.1) return null; // as good as invisible
    if (m.tag === "lumMod" || m.tag === "lumOff") {
      // lightness in HSL, the way Office computes "Darker 25 %" and "Lighter 80 %"
      const [r, g, b] = rgb;
      const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
      const l0 = (max + min) / 2;
      const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      const s = !d ? 0 : d / (1 - Math.abs(2 * l0 - 1));
      const l = clamp(m.tag === "lumMod" ? l0 * v : l0 + v);
      const a = s * Math.min(l, 1 - l);
      const f = (n: number) => l - a * Math.max(-1, Math.min((n + h * 2) % 12 - 3, 9 - ((n + h * 2) % 12), 1));
      rgb = [f(0), f(8), f(4)];
    }
    // tint mixes with white, shade with black, in linear light. A gamma of 2.2 stands in for the exact
    // curve, so the result can be a step or two off what PowerPoint paints.
    if (m.tag === "tint") rgb = rgb.map((c) => Math.pow(clamp(Math.pow(c, 2.2) * v + 1 - v), 1 / 2.2)) as RGB;
    if (m.tag === "shade") rgb = rgb.map((c) => Math.pow(clamp(Math.pow(c, 2.2) * v), 1 / 2.2)) as RGB;
    // satMod, hueMod, gamma and the rest are not applied: the colour stays as it is at that point.
  }
  return rgbToHex(rgb);
}

/**
 * The colour inside <a:solidFill>, a theme slot, <a:fontRef>, <p:bgRef> …: a hex value, a system colour,
 * or a theme slot ("tx1", "accent2") looked up through the master's colour map. Null when it cannot be told.
 */
function colorOf(holder: Node | undefined, palette?: Palette): string | null {
  for (const c of holder?.kids ?? []) {
    let hex: string | undefined;
    if (c.tag === "srgbClr") hex = c.attrs.val;
    else if (c.tag === "sysClr") hex = c.attrs.lastClr ?? (c.attrs.val === "window" ? "FFFFFF" : "000000");
    else if (c.tag === "prstClr") hex = c.attrs.val === "black" ? "000000" : c.attrs.val === "white" ? "FFFFFF" : undefined;
    else if (c.tag === "schemeClr") hex = palette?.theme.colors[palette.map[c.attrs.val] ?? c.attrs.val]?.slice(1);
    else continue; // scrgbClr, hslClr and other named colours are not read
    return hex && /^[0-9a-f]{6}$/i.test(hex) ? transform("#" + hex, c.kids) : null;
  }
  return null;
}

function readTheme(root: Node | undefined): Theme {
  const el = kid(root, "themeElements");
  const colors: Record<string, string> = Object.create(null);
  for (const slot of kid(el, "clrScheme")?.kids ?? []) {
    const hex = colorOf(slot);
    if (hex) colors[slot.tag] = hex;
  }
  const major = kid(el, "fontScheme", "majorFont", "latin")?.attrs.typeface ?? "";
  const minor = kid(el, "fontScheme", "minorFont", "latin")?.attrs.typeface ?? "";
  // The palette and the fonts every new Office file starts with say nothing about a brand. Counting them as
  // "stated by the source" would make Office blue a brand colour of every file that never touched its theme.
  const named = (n: Node | undefined) => /^office/i.test(n?.attrs.name ?? "");
  return {
    colors, major, minor,
    stockColors: named(kid(el, "clrScheme")) && ["#4F81BD", "#5B9BD5", "#4472C4", "#156082"].includes(colors.accent1),
    stockFonts: named(kid(el, "fontScheme")) && ["Cambria", "Calibri", "Calibri Light", "Aptos Display"].includes(major),
  };
}

// ----------------------------------------------------------------------------- what both readers collect
// A guess from the name: nothing in an office file says whether a typeface has serifs.
const SERIF = /times|georgia|garamond|cambria|baskerville|palatino|bodoni|didot|caslon|minion|merriweather|playfair|constantia|charter|(?<!sans[ -]?)serif/i;

function collector() {
  const runs = new Map<string, TextRun>();
  const fills = new Map<string, Fill>();
  const declared = new Map<string, Declared>();
  const sizeChars = new Map<number, number>();
  const declare = (kind: "color" | "font", value: string, label: string, role_hint: string) => {
    // A typeface is stated once per role, however many layouts repeat it; a colour once per theme slot.
    const key = kind === "font" ? `font|${value}|${role_hint}` : `color|${value}|${label}`;
    const d = declared.get(key);
    // Two masters can use the same theme colour for text and for background: then no role is claimed.
    if (d) d.role_hint = d.role_hint === role_hint ? role_hint : "";
    else declared.set(key, { page: 1, kind, value, label, role_hint });
  };
  return {
    declare,
    run(page: number, family: string, bold: boolean, italic: boolean, size: number, color: string, text: string) {
      const chars = text.replace(/\s/g, "").length;
      if (!chars || !(size > 0) || !family) return;
      const sz = Math.round(size * 2) / 2;
      const style = bold && italic ? "Bold Italic" : bold ? "Bold" : italic ? "Italic" : "Regular";
      const key = `${page}|${family}|${style}|${sz}|${color}`;
      let r = runs.get(key);
      if (!r) runs.set(key, (r = { page, family, raw_font: family, style, serif: SERIF.test(family), size: sz, color, chars: 0, sample: "" }));
      r.chars += chars;
      const sample = text.replace(/\s+/g, " ").trim().slice(0, 64);
      if (sample.length > r.sample.length) r.sample = sample;
      sizeChars.set(sz, (sizeChars.get(sz) ?? 0) + chars);
    },
    fill(page: number, color: string, area: number, thin: boolean, background = false) {
      if (!(area > 0)) return;
      const key = `${page}|${color}|${thin ? "t" : background ? "b" : "f"}`;
      const f = fills.get(key);
      if (f) f.area += area;
      else fills.set(key, { page, color, area, thin, ...(background ? { background } : {}) });
    },
    /** The colour scheme and the two fonts of a theme. Which accent is "primary" is not for this code to guess. */
    theme(theme: Theme, textSlot: string, backgroundSlot: string) {
      if (!theme.stockColors)
        for (const [slot, hex] of Object.entries(theme.colors))
          declare("color", hex, `Theme colour ${slot}`, slot === textSlot ? "text" : slot === backgroundSlot ? "background" : "");
      if (theme.stockFonts) return;
      if (theme.major) declare("font", theme.major, "Theme font (headings)", "heading");
      if (theme.minor) declare("font", theme.minor, "Theme font (body)", "body");
    },
    finish(pages: number, page_area: number[], text: string[]): Measurement {
      const body_size = [...sizeChars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
      // "pdf" until the Measurement type knows "office": the pipeline treats both the same way (points, pages).
      return { pages, page_area, body_size, runs: [...runs.values()], fills: [...fills.values()], declared: [...declared.values()], text, unit: "pt", source: "office" };
    },
  };
}

// ----------------------------------------------------------------------------- PowerPoint
type RunProps = { font?: string; size?: number; color?: string; bold?: boolean; italic?: boolean };

const emu = (v: string | undefined) => (Number(v) || 0) / 12700; // English Metric Units → pt
const placeholder = (sp: Node | undefined) => kid(sp, "nvSpPr", "nvPr", "ph");
/** The master knows three kinds of text: titles, body text, and the small fields (date, footer, slide number). */
const masterType = (type: string | undefined) =>
  type === "title" || type === "ctrTitle" ? "title" : type === "dt" || type === "ftr" || type === "sldNum" ? type : "body";

/** The placeholder a slide's placeholder inherits from: on its layout by number, on the master by kind. */
function findPlaceholder(part: Node | undefined, type: string | undefined, idx?: string): Node | undefined {
  const all = kids(kid(part, "cSld", "spTree"), "sp").filter(placeholder);
  const byIdx = idx === undefined ? undefined : all.find((s) => (placeholder(s)!.attrs.idx ?? "0") === idx);
  return byIdx ?? all.find((s) => masterType(placeholder(s)!.attrs.type) === masterType(type));
}

/** Fills in what a <a:rPr> or <a:defRPr> states and a nearer level has not stated yet. */
function readRunProps(rpr: Node | undefined, into: RunProps, palette: Palette) {
  if (!rpr) return;
  if (rpr.attrs.sz) into.size ??= Number(rpr.attrs.sz) / 100;
  if (rpr.attrs.b) into.bold ??= rpr.attrs.b === "1" || rpr.attrs.b === "true";
  if (rpr.attrs.i) into.italic ??= rpr.attrs.i === "1" || rpr.attrs.i === "true";
  into.font ??= kid(rpr, "latin")?.attrs.typeface || undefined; // Latin script only; "+mj-lt" is resolved at the end
  into.color ??= colorOf(kid(rpr, "solidFill"), palette) ?? undefined; // a gradient on text is not read
}

function measurePptx(pkg: Package): Measurement {
  const out = collector();
  const pres = pkg.part("ppt/presentation.xml");
  const presRels = pkg.rels("ppt/presentation.xml");
  /** Slides and masters in the order the presentation lists them, not the order of the file names. */
  const listed = (list: string, type: string) => {
    const byId = new Map(presRels.map((r) => [r.id, r.target]));
    const ordered = (kid(pres, list)?.kids ?? []).map((n) => byId.get(n.attrs["r:id"] ?? "")).filter((t): t is string => !!t);
    return ordered.length ? ordered : presRels.filter((r) => r.type === type).map((r) => r.target);
  };
  const slideNames = listed("sldIdLst", "slide");
  const pageW = emu(kid(pres, "sldSz")?.attrs.cx) || 720;
  const pageH = emu(kid(pres, "sldSz")?.attrs.cy) || 540;
  const defaults = kid(pres, "defaultTextStyle");
  const themeOf = (master: string | undefined) => readTheme(pkg.part(master && pkg.rels(master).find((r) => r.type === "theme")?.target));
  const text: string[] = [];
  let paragraphs = 0;

  slideNames.slice(0, MAX_PAGES).forEach((slideName, index) => {
    const page = index + 1;
    const slide = pkg.part(slideName);
    const layoutName = pkg.rels(slideName).find((r) => r.type === "slideLayout")?.target;
    const layout = pkg.part(layoutName);
    const masterName = layoutName && pkg.rels(layoutName).find((r) => r.type === "slideMaster")?.target;
    const master = pkg.part(masterName);
    const theme = themeOf(masterName);
    const override = (part: Node | undefined) => kid(part, "clrMapOvr", "overrideClrMapping")?.attrs;
    const palette: Palette = { theme, map: override(slide) ?? override(layout) ?? kid(master, "clrMap")?.attrs ?? {} };
    const lines: string[] = [];

    // Text of one shape. `inherited` are the list styles further up, nearest first; each has one entry per
    // list level (<a:lvl1pPr> … <a:lvl9pPr>), and a paragraph picks the entry of its own level.
    const addText = (body: Node, inherited: (Node | undefined)[], fontRef: Node | undefined, title: boolean) => {
      for (const p of kids(body, "p")) {
        if (++paragraphs > MAX_PARAGRAPHS) return;
        const level = `lvl${Math.min(9, Math.max(1, (Number(kid(p, "pPr")?.attrs.lvl) || 0) + 1))}pPr`;
        let line = "";
        for (const r of p.kids) {
          if (r.tag === "br") line += "\n";
          if (r.tag !== "r" && r.tag !== "fld") continue;
          const props: RunProps = {};
          readRunProps(kid(r, "rPr"), props, palette);
          readRunProps(kid(body, "lstStyle", level, "defRPr"), props, palette);
          if (fontRef) {
            // a drawn shape names its text colour and theme font in its style, e.g. white text on a filled box
            props.color ??= colorOf(fontRef, palette) ?? undefined;
            props.font ??= fontRef.attrs.idx === "major" ? "+mj-lt" : fontRef.attrs.idx === "minor" ? "+mn-lt" : undefined;
          }
          for (const list of inherited) readRunProps(kid(list, level, "defRPr"), props, palette);
          const face = props.font ?? (title ? "+mj-lt" : "+mn-lt");
          const family = (face.startsWith("+mj") ? theme.major : face.startsWith("+mn") ? theme.minor : face) || "Arial";
          const link = kid(r, "rPr", "hlinkClick") ? theme.colors[palette.map.hlink ?? "hlink"] : undefined;
          const color = link ?? props.color ?? theme.colors[palette.map.tx1 ?? "dk1"] ?? "#000000";
          const t = kid(r, "t")?.text ?? "";
          // The stated size counts. Text that PowerPoint shrinks to fit its box (normAutofit) is not scaled down.
          out.run(page, family, !!props.bold, !!props.italic, props.size ?? 18, color, t);
          line += t;
        }
        lines.push(line);
      }
    };

    // One shape: its fill with its area, then its text. `own` is false for the shapes a slide shows from
    // its layout and master; there a placeholder is only a prompt ("Click to edit title") and is skipped.
    const draw = (sp: Node, sx: number, sy: number, own: boolean) => {
      const other = [kid(master, "txStyles", "otherStyle"), defaults];
      if (sp.tag === "graphicFrame") {
        // a table: its text is read with the defaults, its table style (tableStyles.xml) is not resolved
        for (const body of descendants(sp, "txBody")) addText(body, other, undefined, false);
        return;
      }
      const ph = placeholder(sp)?.attrs;
      if (ph && !own) return;
      const onLayout = ph ? findPlaceholder(layout, ph.type, ph.idx ?? "0") : undefined;
      const type = ph?.type ?? placeholder(onLayout)?.attrs.type;
      const onMaster = ph ? findPlaceholder(master, type) : undefined;
      const chain = [sp, onLayout, onMaster];
      const ext = chain.map((s) => kid(s, "spPr", "xfrm", "ext")).find(Boolean)?.attrs;
      const w = Math.min(pageW, emu(ext?.cx) * sx);
      const h = Math.min(pageH, emu(ext?.cy) * sy);
      const spPr = kid(sp, "spPr");
      if (sp.tag === "cxnSp" || kid(spPr, "prstGeom")?.attrs.prst === "line") {
        // a line has no inside: it counts with its length × its width, like a stroked path in a PDF
        const ln = kid(spPr, "ln");
        const ref = kid(sp, "style", "lnRef");
        const stroke = kid(ln, "noFill") ? null : (colorOf(kid(ln, "solidFill"), palette) ?? (ref?.attrs.idx !== "0" ? colorOf(ref, palette) : null));
        const width = emu(ln?.attrs.w ?? "9525");
        if (stroke) out.fill(page, stroke, Math.hypot(w, h) * width, width < 1.6);
      } else {
        // The nearest level that says anything about the fill decides; only a solid fill has one colour.
        // Without any, a drawn shape takes the fill its style refers to (theme fill 1–3, read as that colour).
        const stated = chain.map((s) => kid(s, "spPr")).find((p) => p?.kids.some((k) => /^(solid|no|grad|blip|patt|grp)Fill$/.test(k.tag)));
        const ref = ph ? undefined : kid(sp, "style", "fillRef");
        const fill = stated ? colorOf(kid(stated, "solidFill"), palette) : ref && ref.attrs.idx !== "0" ? colorOf(ref, palette) : null;
        if (fill) out.fill(page, fill, w * h, Math.min(w, h) < 1.6);
      }
      const body = kid(sp, "txBody");
      if (!body) return;
      if (!ph) return addText(body, other, kid(sp, "style", "fontRef"), false);
      const kind = masterType(type) === "title" ? "titleStyle" : masterType(type) === "body" ? "bodyStyle" : "otherStyle";
      addText(body, [kid(onLayout, "txBody", "lstStyle"), kid(onMaster, "txBody", "lstStyle"), kid(master, "txStyles", kind), defaults], undefined, kind === "titleStyle");
    };

    // A group scales its children: they are drawn in the group's own coordinates (chExt) and shown in ext.
    const walk = (tree: Node | undefined, sx: number, sy: number, own: boolean, depth = 0) => {
      for (const n of tree?.kids ?? []) {
        if (n.tag === "sp" || n.tag === "cxnSp" || n.tag === "graphicFrame") draw(n, sx, sy, own);
        else if ((n.tag === "AlternateContent" || n.tag === "Choice") && depth < 30) walk(n, sx, sy, own, depth + 1);
        else if (n.tag === "grpSp" && depth < 30) {
          const xfrm = kid(n, "grpSpPr", "xfrm");
          const [ext, inner] = [kid(xfrm, "ext")?.attrs, kid(xfrm, "chExt")?.attrs];
          walk(n, sx * (emu(ext?.cx) / emu(inner?.cx) || 1), sy * (emu(ext?.cy) / emu(inner?.cy) || 1), own, depth + 1);
        }
      }
    };

    // Background: the slide's own, else the layout's, else the master's. <p:bgRef> points at a theme
    // background style and carries its colour; that colour is taken as the background.
    const bg = [slide, layout, master].map((part) => kid(part, "cSld", "bg")).find(Boolean);
    const bgColor = colorOf(kid(bg, "bgPr", "solidFill"), palette) ?? colorOf(kid(bg, "bgRef"), palette);
    if (bgColor) out.fill(page, bgColor, pageW * pageH, false, true);
    // Logos, bars and fixed text on the layout and master show on every slide that does not switch them off.
    if (slide?.attrs.showMasterSp !== "0") {
      if (layout?.attrs.showMasterSp !== "0") walk(kid(master, "cSld", "spTree"), 1, 1, false);
      walk(kid(layout, "cSld", "spTree"), 1, 1, false);
    }
    walk(kid(slide, "cSld", "spTree"), 1, 1, true);
    text.push(lines.filter((l) => l.trim()).join("\n"));
  });

  // What the file states in writing: the theme, and the fonts set on the title and body text of the masters
  // and layouts. A corporate template often leaves the theme fonts alone and sets its brand fonts there.
  let layouts = 0;
  for (const masterName of listed("sldMasterIdLst", "slideMaster").slice(0, 8)) {
    const master = pkg.part(masterName);
    const map = kid(master, "clrMap")?.attrs ?? {};
    out.theme(themeOf(masterName), map.tx1 ?? "dk1", map.bg1 ?? "lt1");
    const stated = (...from: (Node | undefined)[]) => from.map((n) => kid(n, "lvl1pPr", "defRPr", "latin")?.attrs.typeface).find(Boolean);
    const declareFont = (face: string | undefined, where: string, role: string) => {
      if (face && !face.startsWith("+") && (role === "title" || role === "body")) out.declare("font", face, `${where} ${role} font`, role === "title" ? "heading" : "body");
    };
    declareFont(stated(kid(findPlaceholder(master, "title"), "txBody", "lstStyle"), kid(master, "txStyles", "titleStyle")), "Slide master", "title");
    declareFont(stated(kid(findPlaceholder(master, "body"), "txBody", "lstStyle"), kid(master, "txStyles", "bodyStyle")), "Slide master", "body");
    for (const rel of pkg.rels(masterName).filter((r) => r.type === "slideLayout")) {
      if (++layouts > MAX_LAYOUTS) break;
      const layout = pkg.part(rel.target);
      for (const sp of kids(kid(layout, "cSld", "spTree"), "sp").filter(placeholder)) {
        // Only a text placeholder speaks for the body text; on a chart or picture placeholder the font styles a prompt.
        const type = placeholder(sp)!.attrs.type ?? "obj";
        const role = masterType(type) === "title" ? "title" : /^(body|subTitle|obj)$/.test(type) ? "body" : "";
        declareFont(stated(kid(sp, "txBody", "lstStyle")), `Layout "${kid(layout, "cSld")?.attrs.name ?? ""}"`, role);
      }
    }
  }

  const measured = Math.min(slideNames.length, MAX_PAGES);
  return out.finish(slideNames.length, Array.from({ length: Math.max(1, measured) }, () => pageW * pageH), text);
}

// ----------------------------------------------------------------------------- Word
// Word names the theme slots in words; the theme itself calls them dk1, lt1 …
const WORD_SLOT: Record<string, string> = Object.assign(Object.create(null), {
  text1: "dk1", text2: "dk2", background1: "lt1", background2: "lt2", dark1: "dk1", dark2: "dk2", light1: "lt1", light2: "lt2",
  hyperlink: "hlink", followedHyperlink: "folHlink",
});
const LINE = 14; // pt, one line of body text: the height assumed for a shaded line, as nothing is laid out here

function measureDocx(pkg: Package): Measurement {
  const out = collector();
  const docName = "word/document.xml";
  const doc = pkg.part(docName);
  const docRels = pkg.rels(docName);
  const related = (type: string, fallback: string) => pkg.part(docRels.find((r) => r.type === type)?.target ?? fallback);
  const styles = related("styles", "word/styles.xml");
  const theme = readTheme(related("theme", "word/theme/theme1.xml"));

  const styleById = new Map(kids(styles, "style").map((s) => [s.attrs.styleId, s]));
  const on = (v: string | undefined) => v === "1" || v === "true";
  const normal = kids(styles, "style").find((s) => s.attrs.type === "paragraph" && on(s.attrs.default))?.attrs.styleId;
  const docDefaults = kid(styles, "docDefaults", "rPrDefault", "rPr");
  /** The run properties of a style and of every style it is based on, nearest first. */
  const styleChain = (id: string | undefined): (Node | undefined)[] => {
    const chain: (Node | undefined)[] = [];
    for (const seen = new Set<string>(); id && styleById.has(id) && !seen.has(id) && chain.length < 20; id = kid(styleById.get(id), "basedOn")?.attrs.val) {
      seen.add(id);
      chain.push(kid(styleById.get(id), "rPr"));
    }
    return chain;
  };
  /** What a chain of <w:rPr> states, nearest first. Each property is taken from the nearest level that has it. */
  const resolve = (chain: (Node | undefined)[]) => {
    const p: RunProps & { themed?: boolean } = {};
    const toggle = (n: Node | undefined) => (n ? n.attrs.val !== "0" && n.attrs.val !== "false" && n.attrs.val !== "off" : undefined);
    for (const rpr of chain) {
      const f = kid(rpr, "rFonts")?.attrs;
      if (p.font === undefined && f) {
        // A theme reference ("majorHAnsi") wins over a font name in the same element: that is the rule Word follows.
        const slot = f.asciiTheme ?? f.hAnsiTheme;
        const face = slot ? (slot.startsWith("major") ? theme.major : theme.minor) : (f.ascii ?? f.hAnsi);
        if (face) [p.font, p.themed] = [face, !!slot];
      }
      const sz = Number(kid(rpr, "sz")?.attrs.val);
      if (sz > 0) p.size ??= sz / 2; // half-points
      const c = kid(rpr, "color")?.attrs;
      // Word writes the finished hex next to a theme colour; only without it the theme is asked (tint and shade unapplied).
      if (c && p.color === undefined)
        p.color = /^[0-9a-f]{6}$/i.test(c.val ?? "") ? "#" + c.val.toUpperCase() : c.themeColor ? theme.colors[WORD_SLOT[c.themeColor] ?? c.themeColor] : c.val === "auto" ? "#000000" : undefined;
      p.bold ??= toggle(kid(rpr, "b"));
      p.italic ??= toggle(kid(rpr, "i"));
    }
    return p;
  };

  // Page size and margins of the last section; other sections are assumed to be the same.
  const section = kid(doc, "body", "sectPr") ?? descendants(doc, "sectPr")[0];
  const twips = (v: string | undefined, fallback: number) => (Number(v) > 0 ? Number(v) / 20 : fallback);
  const pageW = twips(kid(section, "pgSz")?.attrs.w, 612);
  const pageH = twips(kid(section, "pgSz")?.attrs.h, 792);
  const contentW = Math.max(72, pageW - twips(kid(section, "pgMar")?.attrs.left, 72) - twips(kid(section, "pgMar")?.attrs.right, 72));
  const shade = (shd: Node | undefined) => (/^[0-9a-f]{6}$/i.test(shd?.attrs.fill ?? "") ? "#" + shd!.attrs.fill.toUpperCase() : null);

  // Word marks where its last layout broke the pages (<w:lastRenderedPageBreak/>). With these marks the text
  // is counted per page as Word showed it; a file without them (written by a library) only has its manual
  // page breaks. Either way a page here is as good as that information, not a rendering.
  const rendered = descendants(doc, "lastRenderedPageBreak").length > 0;
  const text: string[] = [""];
  let page = 1;
  let paragraphs = 0;
  type Para = { rprs: (Node | undefined)[]; text: string; chars: number; size: number };

  const visit = (n: Node | undefined, para: Para | null) => {
    for (const k of n?.kids ?? []) {
      if (k.tag === "p") {
        if (++paragraphs > MAX_PARAGRAPHS) return;
        const pPr = kid(k, "pPr");
        const p: Para = { rprs: styleChain(kid(pPr, "pStyle")?.attrs.val ?? normal), text: "", chars: 0, size: 0 };
        visit(k, p);
        text[page - 1] += p.text + "\n";
        // Shading behind a paragraph. Its area is an estimate: text width × the lines the text would need.
        const fill = shade(kid(pPr, "shd"));
        const size = p.size || 11;
        if (fill && page <= MAX_PAGES) out.fill(page, fill, contentW * size * 1.2 * Math.max(1, Math.ceil((p.chars * size * 0.5) / contentW)), false);
      } else if (k.tag === "r" && para) {
        const rPr = kid(k, "rPr");
        const props = resolve([rPr, ...styleChain(kid(rPr, "rStyle")?.attrs.val), ...para.rprs, docDefaults]);
        const size = props.size ?? 10; // Word's built-in defaults: 10 pt Times New Roman, black
        let t = "";
        const flush = () => {
          if (page <= MAX_PAGES) out.run(page, props.font ?? "Times New Roman", !!props.bold, !!props.italic, size, props.color ?? "#000000", t);
          para.text += t;
          para.chars += t.replace(/\s/g, "").length;
          if (t.trim()) para.size = Math.max(para.size, size);
          t = "";
        };
        for (const c of k.kids) {
          if (c.tag === "t") t += c.text;
          else if (c.tag === "tab" || (c.tag === "br" && c.attrs.type !== "page")) t += " ";
          else if (c.tag === "lastRenderedPageBreak" || (c.tag === "br" && !rendered)) {
            flush();
            text[page - 1] += para.text + "\n"; // the part of the paragraph before the break stays on its page
            para.text = "";
            text[page++] = "";
          }
        }
        flush();
        visit(k, null); // a run can hold a drawing with a text box, which has paragraphs of its own
      } else if (k.tag === "tc") {
        // Shading of a table cell, again estimated: the cell's width × one line per paragraph in it.
        const before = paragraphs;
        visit(k, null);
        const fill = shade(kid(k, "tcPr", "shd"));
        const width = kid(k, "tcPr", "tcW")?.attrs;
        const w = width?.type === "dxa" && Number(width.w) > 0 ? Number(width.w) / 20 : contentW / Math.max(1, kids(n, "tc").length);
        if (fill && page <= MAX_PAGES) out.fill(page, fill, Math.min(w, pageW) * LINE * Math.max(1, paragraphs - before), false);
      } else visit(k, para); // tables, hyperlinks, content controls, text boxes: containers of the above
    }
  };
  // Headers and footers carry the letterhead. They repeat on every page and are counted once, on page 1.
  for (const rel of docRels.filter((r) => r.type === "header" || r.type === "footer").slice(0, 6)) visit(pkg.part(rel.target), null);
  visit(kid(doc, "body"), null);

  out.theme(theme, "dk1", "lt1");
  // The styles a reader of the file would call its typography. Word keeps the English name of a built-in
  // style in every language ("heading 1"), the id is translated ("berschrift1").
  for (const [name, role] of [["Title", "heading"], ["Heading 1", "heading"], ["Heading 2", "heading"], ["Normal", "body"]]) {
    const style = kids(styles, "style").find((s) => kid(s, "name")?.attrs.val?.toLowerCase() === name.toLowerCase());
    const p = style ? resolve([...styleChain(style.attrs.styleId), docDefaults]) : {};
    if (p.font && !(p.themed && theme.stockFonts)) out.declare("font", p.font, `Style "${name}"`, role);
  }

  // The page count Word wrote down at its last save, when it is there and larger than what the marks show.
  const stated = Number(kid(pkg.part("docProps/app.xml"), "Pages")?.text);
  const measured = Math.min(page, MAX_PAGES);
  return out.finish(Math.max(page, stated > 0 && stated < 100_000 ? Math.round(stated) : 0), Array.from({ length: measured }, () => pageW * pageH), text.slice(0, measured).map((t) => t.trim()));
}

// ----------------------------------------------------------------------------- the two entry points
/** "pptx" or "docx" when the bytes are a ZIP with the main part of that format; the file name only breaks a tie. */
export function isOfficeFile(name: string, data: Uint8Array): "pptx" | "docx" | null {
  const zip = openZip(data);
  if (!zip || !zip.has("[Content_Types].xml")) return null;
  const pptx = zip.has("ppt/presentation.xml");
  const docx = zip.has("word/document.xml");
  if (pptx && docx) return /\.do[ct][xm]$/i.test(name) ? "docx" : "pptx";
  return pptx ? "pptx" : docx ? "docx" : null;
}

/** Measures a .pptx or .docx. There is no renderer here, so `pngs` is always empty. */
export function measureOffice(name: string, data: Uint8Array): { measurement: Measurement; pngs: Uint8Array[]; kind: "pptx" | "docx" } {
  const kind = isOfficeFile(name, data);
  const zip = kind && openZip(data);
  if (!kind || !zip) throw new Error("not a PowerPoint or Word file: " + name);
  const pkg = openPackage(zip);
  return { measurement: kind === "pptx" ? measurePptx(pkg) : measureDocx(pkg), pngs: [], kind };
}
