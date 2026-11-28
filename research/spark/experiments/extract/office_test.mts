// Test of onboarding/src/lib/office.ts: the reader for .pptx and .docx files.
//   node --import ./ts-resolve.mjs --no-warnings office_test.mts
//   EXTRACT_LAB=/path/to/extract-lab node --import ./ts-resolve.mjs --no-warnings office_test.mts     (adds parts 3 and 4; VERBOSE=1 lists every check)
//
// 1. Hand-written PPTX and DOCX with planted values (built in memory, zipped here): every planted value must come back.
// 2. Hostile input: zip bombs, entity bombs, junk. The reader must stay fast and must not throw where it promises not to.
// 3. Files built with python-pptx / python-docx, if EXTRACT_LAB has a venv/ with both: real library output.
// 4. Real office files in EXTRACT_LAB/downloads and /synthetic, compared with the Python prototype (office_theme.py).
// Nothing is written to the repository; python fixtures go to a temp dir (TMPDIR).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../../onboarding");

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

const lab = process.env.EXTRACT_LAB ? safePath(process.env.EXTRACT_LAB) : ""; // the experiments' scratch directory, not part of the repository
const { isOfficeFile, measureOffice } = await import(path.resolve(repo, "src/lib/office.ts"));

// ----------------------------------------------------------------------------- bookkeeping
const tally: Record<string, [number, number]> = {};
let section = "";
function check(what: string, ok: boolean, detail = "") {
  const t = (tally[section] ??= [0, 0]);
  t[1]++;
  if (ok) t[0]++;
  if (!ok) console.log(`  FAIL ${section}: ${what}${detail ? "  → " + detail : ""}`);
  else if (process.env.VERBOSE) console.log(`  ok   ${section}: ${what}`);
}
const eq = (what: string, got: unknown, want: unknown) => check(what, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const close = (what: string, got: number | undefined, want: number, tol = 0.5) => check(what, got !== undefined && Math.abs(got - want) <= tol, `got ${got}, want ${want}`);
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const nearColor = (a: string, b: string, tol = 2) => channels(a).every((v, i) => Math.abs(v - channels(b)[i]) <= tol);

type M = { pages: number; page_area: number[]; body_size: number; runs: any[]; fills: any[]; declared: any[]; text: string[]; unit?: string; source?: string };
/** A run with exactly this formatting must exist and carry this many characters. */
function run(m: M, page: number, family: string, style: string, size: number, color: string, chars: number, what: string) {
  const r = m.runs.find((x) => x.page === page && x.family === family && x.style === style && x.size === size && nearColor(x.color, color));
  check(`run ${what}: ${family} ${style} ${size} pt ${color}`, !!r && r.chars === chars, r ? `chars ${r.chars}, want ${chars}` : "no such run; page has " + m.runs.filter((x) => x.page === page).map((x) => `${x.family}|${x.style}|${x.size}|${x.color}|${x.chars}`).join("  "));
}
function fill(m: M, page: number, color: string, area: number | null, kind: "fill" | "thin" | "background", what: string) {
  const f = m.fills.find((x) => x.page === page && x.color === color && !!x.thin === (kind === "thin") && !!x.background === (kind === "background"));
  if (area === null) check(`no fill ${what} ${color}`, !f, f ? `found area ${f.area}` : "");
  else check(`fill ${what} ${color} ${kind}`, !!f && Math.abs(f.area - area) <= Math.max(0.5, area * 0.001), f ? `area ${f.area}, want ${area}` : "no such fill");
}
function declared(m: M, kind: string, value: string, label: string, role: string) {
  const d = m.declared.find((x) => x.kind === kind && x.value === value && x.label === label);
  check(`declared ${kind} ${value} "${label}" role "${role}"`, !!d && d.role_hint === role, d ? `role "${d.role_hint}"` : "missing");
}

// ----------------------------------------------------------------------------- a ZIP writer, for the fixtures
function zip(files: Record<string, string | Buffer>): Uint8Array {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const packed = deflateRawSync(raw);
    const nameBytes = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc32(raw), 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, nameBytes, packed);
    directory.push(entry, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const dir = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}

// ----------------------------------------------------------------------------- XML building blocks
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"`;
const WNS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"`;
const TYPES = XML + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`;
const rels = (...list: [string, string, string, boolean?][]) =>
  XML + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  list.map(([id, type, target, external]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${external ? ` TargetMode="External"` : ""}/>`).join("") +
  `</Relationships>`;
const COLORS = { dk1: "101820", lt1: "FAF7F2", dk2: "1B365D", lt2: "E7E6E6", accent1: "4472C4", accent2: "E4002B", accent3: "00A77E", accent4: "FFB81C", accent5: "7A4DFF", accent6: "FF6A13", hlink: "0563C1", folHlink: "954F72" };
const theme = (schemeName: string, colors: Record<string, string>, fontSchemeName: string, major: string, minor: string) =>
  XML + `<a:theme ${NS} name="Planted"><a:themeElements><a:clrScheme name="${schemeName}">` +
  Object.entries(colors).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join("") +
  `</a:clrScheme><a:fontScheme name="${fontSchemeName}"><a:majorFont><a:latin typeface="${major}"/><a:ea typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${minor}"/><a:ea typeface=""/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;

const ext = (cx: number, cy: number) => `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
const solid = (hex: string) => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
const r = (text: string, rPr = `<a:rPr lang="en-US" dirty="0"/>`) => `<a:r>${rPr}<a:t>${text}</a:t></a:r>`;
const p = (inner: string, lvl = 0) => `<a:p>${lvl ? `<a:pPr lvl="${lvl}"/>` : ""}${inner}</a:p>`;
const txBody = (paras: string, lstStyle = "") => `<p:txBody><a:bodyPr/><a:lstStyle>${lstStyle}</a:lstStyle>${paras}</p:txBody>`;
let shapeId = 10;
const sp = (o: { ph?: string; spPr?: string; style?: string; body?: string }) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${++shapeId}" name="s"/><p:cNvSpPr/><p:nvPr>${o.ph ?? ""}</p:nvPr></p:nvSpPr><p:spPr>${o.spPr ?? ""}</p:spPr>${o.style ?? ""}${o.body ?? ""}</p:sp>`;
const tree = (inner: string) =>
  `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${inner}</p:spTree>`;
const MAP = `accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"`;
const level = (n: number, attrs: string, inner: string) => `<a:lvl${n}pPr><a:defRPr ${attrs}>${inner}</a:defRPr></a:lvl${n}pPr>`;
const scheme = (name: string, mods = "") => `<a:solidFill><a:schemeClr val="${name}">${mods}</a:schemeClr></a:solidFill>`;

// ============================================================================= 1a. hand-written PPTX
function plantedPptx(): Record<string, string> {
  const master =
    XML + `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>` +
    tree(
      sp({ ph: `<p:ph type="title"/>`, spPr: ext(9144000, 1270000), body: txBody(p(r("Click to edit Master title style"))) }) +
        sp({ ph: `<p:ph type="body" idx="1"/>`, spPr: ext(9144000, 3810000), body: txBody(p(r("Click to edit Master text styles"))) }) +
        sp({ spPr: ext(12192000, 127000) + solid("E4002B") }), // a brand bar on the master: 960 × 10 pt
    ) +
    // an unusual colour map on purpose: text is dk2, "tx2" is dk1
    `</p:cSld><p:clrMap bg1="lt1" tx1="dk2" bg2="lt2" tx2="dk1" ${MAP}/><p:txStyles>` +
    `<p:titleStyle>${level(1, `sz="4400" b="1"`, scheme("tx1") + `<a:latin typeface="Master Title Face"/>`)}</p:titleStyle>` +
    `<p:bodyStyle>${level(1, `sz="2000"`, scheme("tx1") + `<a:latin typeface="+mn-lt"/>`)}${level(2, `sz="1600" i="1"`, scheme("tx2") + `<a:latin typeface="+mn-lt"/>`)}</p:bodyStyle>` +
    `<p:otherStyle>${level(1, `sz="1800"`, scheme("tx1") + `<a:latin typeface="+mn-lt"/>`)}</p:otherStyle></p:txStyles></p:sldMaster>`;

  const layout1 =
    XML + `<p:sldLayout ${NS}><p:cSld name="Title Only">` +
    tree(
      sp({ ph: `<p:ph type="title"/>`, spPr: ext(6350000, 1270000), body: txBody(p(r("Click to edit Master title style")), level(1, `sz="4000"`, scheme("accent2") + `<a:latin typeface="Layout Grotesk"/>`)) }) +
        sp({ ph: `<p:ph idx="1"/>`, spPr: ext(5080000, 2540000) + solid("F0F0F0"), body: txBody(p(r("Click to edit Master text styles"))) }) + // 400 × 200 pt, filled
        sp({ spPr: ext(1270000, 12700) + solid("00A77E") }), // a hairline on the layout: 100 × 1 pt
    ) +
    `</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  // layout 2: its own background, hides the master's shapes, has no title placeholder of its own
  const layout2 = XML + `<p:sldLayout ${NS} showMasterSp="0"><p:cSld name="Dark"><p:bg><p:bgPr>${solid("222222")}</p:bgPr></p:bg>${tree("")}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

  const slide1 =
    XML + `<p:sld ${NS}><p:cSld>` +
    tree(
      sp({ ph: `<p:ph type="title"/>`, body: txBody(p(r("Planted Title"))) }) +
        sp({
          ph: `<p:ph idx="1"/>`,
          body: txBody(
            p(r("Body level one")) +
              p(r("Second level"), 1) +
              p(r("Explicit run", `<a:rPr lang="en-US" sz="1400" b="1" i="1">${solid("00AA55")}<a:latin typeface="Explicit Mono"/></a:rPr>`)) +
              p(r("Darker", `<a:rPr>${scheme("accent1", `<a:lumMod val="75000"/>`)}</a:rPr>`) + r("Lighter", `<a:rPr>${scheme("accent1", `<a:lumMod val="20000"/><a:lumOff val="80000"/>`)}</a:rPr>`)) +
              p(r("link", `<a:rPr><a:hlinkClick r:id="rId9"/></a:rPr>`)),
          ),
        }) +
        sp({ spPr: ext(2540000, 635000), body: txBody(p(r("Plain box"))) }) + // a text box: nothing stated
        sp({ spPr: ext(2540000, 1270000), style: `<p:style><a:lnRef idx="1"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent3"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>`, body: txBody(p(r("On shape"))) }) +
        sp({ spPr: ext(1270000, 635000) + solid("123456") }) + // 100 × 50 pt
        sp({ spPr: ext(1270000, 635000) + `<a:noFill/>`, style: `<p:style><a:fillRef idx="1"><a:srgbClr val="999999"/></a:fillRef></p:style>` }) + // noFill beats the style
        sp({ spPr: ext(1270000, 635000) + `<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="777777"/></a:gs></a:gsLst></a:gradFill>` }) +
        // a group shown at twice the size of its inner coordinates: the 50 × 50 child is 100 × 100 on the slide
        `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="90" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2540000" cy="2540000"/><a:chOff x="0" y="0"/><a:chExt cx="1270000" cy="1270000"/></a:xfrm></p:grpSpPr>${sp({ spPr: ext(635000, 635000) + solid("ABCDEF") })}</p:grpSp>` +
        `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="91" name="c"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${ext(2540000, 0)}<a:prstGeom prst="line"/><a:ln w="25400">${solid("FF00FF")}</a:ln></p:spPr></p:cxnSp>` +
        `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="92" name="c"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${ext(2540000, 0)}<a:prstGeom prst="line"/><a:ln w="12700">${solid("00FFFF")}</a:ln></p:spPr></p:cxnSp>` +
        `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="93" name="t"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tr h="370840"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${p(r("Cell text"))}</a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>` +
        `<mc:AlternateContent><mc:Choice Requires="p14">${sp({ spPr: ext(2540000, 635000), body: txBody(p(r("Choice text"))) })}</mc:Choice><mc:Fallback>${sp({ spPr: ext(2540000, 635000), body: txBody(p(r("Fallback text"))) })}</mc:Fallback></mc:AlternateContent>`,
    ) +
    `</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  const slide2 = XML + `<p:sld ${NS}><p:cSld>${tree(sp({ ph: `<p:ph type="title"/>`, body: txBody(p(r("Second"))) }))}</p:cSld></p:sld>`;
  // slide 3: own background, own colour map (text becomes lt1), hides layout and master shapes
  const slide3 =
    XML + `<p:sld ${NS} showMasterSp="0"><p:cSld><p:bg><p:bgPr>${solid("0A0B0C")}</p:bgPr></p:bg>${tree(sp({ spPr: ext(2540000, 635000), body: txBody(p(r("Inverted"))) }))}</p:cSld>` +
    `<p:clrMapOvr><a:overrideClrMapping bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" ${MAP}/></p:clrMapOvr></p:sld>`;

  return {
    "[Content_Types].xml": TYPES,
    "_rels/.rels": rels(["rId1", "officeDocument", "ppt/presentation.xml"]),
    // the slides are listed 1, 2, 3 while the relationship ids and file names are shuffled
    "ppt/presentation.xml":
      XML + `<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId7"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId5"/></p:sldIdLst>` +
      `<p:sldSz cx="12192000" cy="6858000"/><p:defaultTextStyle>${level(1, `sz="1800"`, scheme("tx1") + `<a:latin typeface="+mn-lt"/>`)}</p:defaultTextStyle></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels(["rId3", "slide", "slides/slide9.xml"], ["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId5", "slide", "slides/slide2.xml"], ["rId7", "slide", "slides/slide5.xml"], ["rId8", "theme", "theme/theme1.xml"]),
    "ppt/theme/theme1.xml": theme("Planted", COLORS, "Planted", "Brand Display", "Brand Text"),
    "ppt/slideMasters/slideMaster1.xml": master,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels(["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"], ["rId3", "theme", "../theme/theme1.xml"]),
    "ppt/slideLayouts/slideLayout1.xml": layout1,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels(["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]),
    "ppt/slideLayouts/slideLayout2.xml": layout2,
    "ppt/slideLayouts/_rels/slideLayout2.xml.rels": rels(["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]),
    "ppt/slides/slide5.xml": slide1,
    "ppt/slides/_rels/slide5.xml.rels": rels(["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId9", "hyperlink", "https://example.invalid/never-fetched", true]),
    "ppt/slides/slide9.xml": slide2,
    "ppt/slides/_rels/slide9.xml.rels": rels(["rId1", "slideLayout", "../slideLayouts/slideLayout2.xml"]),
    "ppt/slides/slide2.xml": slide3,
    "ppt/slides/_rels/slide2.xml.rels": rels(["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]),
  };
}

section = "planted pptx";
{
  const data = zip(plantedPptx());
  eq("isOfficeFile by content, wrong extension", isOfficeFile("deck.docx", data), "pptx");
  const { measurement: m, pngs, kind } = measureOffice("deck.pptx", data) as { measurement: M; pngs: Uint8Array[]; kind: string };
  eq("kind", kind, "pptx");
  eq("pngs", pngs.length, 0);
  eq("pages", m.pages, 3);
  eq("page_area (960 × 540 pt, per slide)", m.page_area, [518400, 518400, 518400]);
  eq("unit", m.unit, "pt");
  // slide 1: inheritance, one level at a time
  run(m, 1, "Layout Grotesk", "Bold", 40, "#E4002B", 12, "title: font, size, colour from the layout placeholder, bold from the master title style");
  run(m, 1, "Brand Text", "Regular", 20, "#1B365D", 12, "body level 1: master body style, +mn-lt → theme, tx1 → dk2 through the colour map");
  run(m, 1, "Brand Text", "Italic", 16, "#101820", 11, "body level 2: second list level of the master body style");
  run(m, 1, "Explicit Mono", "Bold Italic", 14, "#00AA55", 11, "explicit run properties");
  run(m, 1, "Brand Text", "Regular", 20, "#2F5496", 6, "accent1 lumMod 75 % (Office: 2F5496)");
  run(m, 1, "Brand Text", "Regular", 20, "#D9E2F3", 7, "accent1 lumMod 20 % lumOff 80 % (Office: D9E2F3)");
  run(m, 1, "Brand Text", "Regular", 20, "#0563C1", 4, "hyperlink colour");
  run(m, 1, "Brand Text", "Regular", 18, "#1B365D", 8 + 8 + 10, "text box + table cell + mc:Choice, all on the defaults");
  run(m, 1, "Brand Text", "Regular", 18, "#FAF7F2", 7, "text on a styled shape: colour from its fontRef");
  check("mc:Fallback is not read a second time", !m.text[0].includes("Fallback"));
  check("prompt text of layout and master is not on the slide", !m.text.join("\n").includes("Click to edit"));
  check("text of slide 1", m.text[0].startsWith("Planted Title\nBody level one\nSecond level"), m.text[0]);
  fill(m, 1, "#FAF7F2", 518400, "background", "slide background from the master (bgRef bg1 → lt1)");
  fill(m, 1, "#E4002B", 9600, "fill", "bar on the master");
  fill(m, 1, "#00A77E", 100, "thin", "hairline on the layout");
  fill(m, 1, "#F0F0F0", 80000, "fill", "placeholder fill and size inherited from the layout");
  fill(m, 1, "#00A77E", 20000, "fill", "shape filled through its style (fillRef accent3)");
  fill(m, 1, "#123456", 5000, "fill", "explicit solid fill");
  fill(m, 1, "#ABCDEF", 10000, "fill", "shape in a group scaled 2 ×");
  fill(m, 1, "#FF00FF", 400, "fill", "2 pt line of 200 pt");
  fill(m, 1, "#00FFFF", 200, "thin", "1 pt line of 200 pt");
  fill(m, 1, "#999999", null, "fill", "noFill");
  fill(m, 1, "#777777", null, "fill", "gradient");
  // slide 2
  run(m, 2, "Master Title Face", "Bold", 44, "#1B365D", 6, "title without a layout placeholder: master title style");
  fill(m, 2, "#222222", 518400, "background", "background of the layout");
  fill(m, 2, "#E4002B", null, "fill", "master bar hidden by the layout (showMasterSp=0)");
  // slide 3
  run(m, 3, "Brand Text", "Regular", 18, "#FAF7F2", 8, "slide overrides the colour map: tx1 → lt1");
  fill(m, 3, "#0A0B0C", 518400, "background", "the slide's own background");
  fill(m, 3, "#E4002B", null, "fill", "master bar hidden by the slide");
  fill(m, 3, "#00A77E", null, "thin", "layout hairline hidden by the slide");
  // declared
  for (const [slot, hex] of Object.entries(COLORS)) declared(m, "color", "#" + hex, `Theme colour ${slot}`, slot === "dk2" ? "text" : slot === "lt1" ? "background" : "");
  declared(m, "font", "Brand Display", "Theme font (headings)", "heading");
  declared(m, "font", "Brand Text", "Theme font (body)", "body");
  declared(m, "font", "Master Title Face", "Slide master title font", "heading");
  declared(m, "font", "Layout Grotesk", `Layout "Title Only" title font`, "heading");
  eq("no font declared from a theme reference (+mn-lt)", m.declared.filter((d) => d.kind === "font").length, 4);
  // names that exist on every JavaScript object must not be found as theme slots or attributes
  const odd = plantedPptx();
  odd["ppt/slides/slide5.xml"] = odd["ppt/slides/slide5.xml"].replace(`val="accent1"`, `val="constructor"`).replace(`<p:ph idx="1"/>`, `<p:ph idx="1" type="__proto__" toString="x"/>`);
  const mo = measureOffice("odd.pptx", zip(odd)).measurement as M;
  run(mo, 1, "Brand Text", "Regular", 20, "#1B365D", 12 + 6, "a scheme colour named 'constructor' resolves to nothing, the text keeps the inherited colour");
  eq("body_size: the size with the most characters", m.body_size, 18);
}

// ============================================================================= 1b. hand-written DOCX
const wr = (text: string, rPr = "") => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const wp = (inner: string, pPr = "") => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${inner}</w:p>`;
const wstyle = (type: string, id: string, name: string, inner: string, extra = "") => `<w:style w:type="${type}" w:styleId="${id}"${extra}><w:name w:val="${name}"/>${inner}</w:style>`;
function plantedDocx(o: { stock?: boolean; body?: string; pages?: number } = {}): Record<string, string> {
  const styles =
    XML + `<w:styles ${WNS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>` +
    wstyle("paragraph", "Standard", "Normal", "", ` w:default="1"`) +
    // German Word: the id is translated, the name is not. The theme reference wins over w:ascii next to it.
    wstyle("paragraph", "berschrift1", "heading 1", `<w:basedOn w:val="Standard"/><w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:ascii="Ignored Face"/><w:b/><w:color w:val="1F3864"/><w:sz w:val="32"/></w:rPr>`) +
    wstyle("paragraph", "berschrift2", "heading 2", `<w:basedOn w:val="berschrift1"/><w:rPr><w:i/><w:sz w:val="26"/></w:rPr>`) +
    wstyle("paragraph", "Titel", "Title", `<w:basedOn w:val="Standard"/><w:rPr><w:rFonts w:ascii="${o.stock ? "Arial" : "Title Face"}" w:hAnsi="x"/><w:color w:val="auto"/><w:sz w:val="56"/></w:rPr>`) +
    wstyle("character", "Akzent", "Accent", `<w:rPr><w:b/><w:color w:val="E4002B"/></w:rPr>`) +
    wstyle("character", "Hyperlink", "Hyperlink", `<w:rPr><w:color w:val="0563C1" w:themeColor="hyperlink"/><w:u w:val="single"/></w:rPr>`) +
    wstyle("paragraph", "LoopA", "Loop A", `<w:basedOn w:val="LoopB"/><w:rPr><w:sz w:val="30"/></w:rPr>`) +
    wstyle("paragraph", "LoopB", "Loop B", `<w:basedOn w:val="LoopA"/>`) +
    `</w:styles>`;
  const body =
    o.body ??
    wp(wr("Planted Document"), `<w:pStyle w:val="Titel"/>`) +
      wp(wr("Heading One"), `<w:pStyle w:val="berschrift1"/>`) +
      wp(wr("Heading Two"), `<w:pStyle w:val="berschrift2"/>`) +
      wp(
        wr("Plain body text here. ") +
          wr("explicit ", `<w:rFonts w:ascii="Run Face" w:hAnsi="Run Face"/><w:color w:val="FF0000"/><w:sz w:val="18"/>`) +
          wr("accented ", `<w:rStyle w:val="Akzent"/>`) +
          wr("themed", `<w:color w:themeColor="accent3"/>`) +
          `<w:del><w:r><w:delText>deleted words</w:delText></w:r></w:del>` +
          `<w:hyperlink r:id="rId7">${wr("link", `<w:rStyle w:val="Hyperlink"/>`)}</w:hyperlink>`,
      ) +
      wp(wr("Shaded"), `<w:shd w:val="clear" w:color="auto" w:fill="FFF2CC"/>`) +
      `<w:tbl><w:tr><w:tc><w:tcPr><w:tcW w:w="2880" w:type="dxa"/><w:shd w:val="clear" w:fill="1B365D"/></w:tcPr>${wp(wr("Cell A"))}</w:tc><w:tc><w:tcPr><w:tcW w:w="2880" w:type="dxa"/></w:tcPr>${wp(wr("Cell B"))}</w:tc></w:tr></w:tbl>` +
      // a text box: Word writes it twice, once for new readers and once for old ones
      wp(`<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><w:txbxContent>${wp(wr("Box text"))}</w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>${wp(wr("Box text"))}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r>`) +
      wp(wr("Loop"), `<w:pStyle w:val="LoopA"/>`) +
      wp(`<w:r><w:br w:type="page"/></w:r>`) +
      wp(wr("Second page"));
  return {
    "[Content_Types].xml": TYPES,
    "_rels/.rels": rels(["rId1", "officeDocument", "word/document.xml"]),
    "word/document.xml": XML + `<w:document ${WNS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`,
    "word/_rels/document.xml.rels": rels(["rId1", "styles", "styles.xml"], ["rId2", "theme", "theme/theme1.xml"], ["rId3", "header", "header1.xml"], ["rId7", "hyperlink", "https://example.invalid/never-fetched", true]),
    "word/styles.xml": styles,
    "word/header1.xml": XML + `<w:hdr ${WNS}>${wp(wr("Letterhead Inc", `<w:color w:val="4472C4"/><w:sz w:val="16"/>`))}</w:hdr>`,
    "word/theme/theme1.xml": o.stock ? theme("Office", { ...COLORS, accent1: "4F81BD" }, "Office", "Calibri", "Cambria") : theme("Planted Doc", COLORS, "Planted Doc", "Doc Display", "Doc Text"),
    "docProps/app.xml": XML + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Pages>${o.pages ?? 3}</Pages></Properties>`,
  };
}

section = "planted docx";
{
  const data = zip(plantedDocx());
  eq("isOfficeFile by content, wrong extension", isOfficeFile("letter.pptx", data), "docx");
  const { measurement: m, kind } = measureOffice("letter.docx", data) as { measurement: M; kind: string };
  eq("kind", kind, "docx");
  const a4 = (11906 / 20) * (16838 / 20);
  eq("pages: what Word stated (3) over what the breaks show (2)", m.pages, 3);
  eq("pages measured", m.page_area.length, 2);
  close("page_area A4", m.page_area[0], a4, 0.01);
  run(m, 1, "Title Face", "Regular", 28, "#000000", 15, "Title style: explicit font, half-points, colour auto");
  run(m, 1, "Doc Display", "Bold", 16, "#1F3864", 10, "Heading 1: theme major font wins over w:ascii, style colour");
  run(m, 1, "Doc Display", "Bold Italic", 13, "#1F3864", 10, "Heading 2: font, colour, bold through basedOn");
  run(m, 1, "Doc Text", "Regular", 11, "#000000", 18 + 6 + 5 + 5 + 7, "default paragraph style → docDefaults → theme minor (body, Shaded, 2 cells, text box once)");
  run(m, 1, "Run Face", "Regular", 9, "#FF0000", 8, "explicit run properties");
  run(m, 1, "Doc Text", "Bold", 11, "#E4002B", 8, "character style (rStyle)");
  run(m, 1, "Doc Text", "Regular", 11, "#00A77E", 6, "themeColor without a hex → theme accent3");
  run(m, 1, "Doc Text", "Regular", 11, "#0563C1", 4, "hyperlink through its character style");
  run(m, 1, "Doc Text", "Regular", 15, "#000000", 4, "styles based on each other in a circle do not hang");
  run(m, 1, "Doc Text", "Regular", 8, "#4472C4", 13, "header text, counted on page 1");
  run(m, 2, "Doc Text", "Regular", 11, "#000000", 10, "text after a manual page break is on page 2");
  check("deleted text (tracked change) is not read", !m.text.join("\n").includes("deleted"));
  const contentW = 11906 / 20 - 144;
  fill(m, 1, "#FFF2CC", contentW * 11 * 1.2, "fill", "paragraph shading (estimate: one line)");
  fill(m, 1, "#1B365D", 144 * 14, "fill", "table cell shading (estimate: cell width × one line)");
  for (const [slot, hex] of Object.entries(COLORS)) declared(m, "color", "#" + hex, `Theme colour ${slot}`, slot === "dk1" ? "text" : slot === "lt1" ? "background" : "");
  declared(m, "font", "Doc Display", "Theme font (headings)", "heading");
  declared(m, "font", "Doc Text", "Theme font (body)", "body");
  declared(m, "font", "Title Face", `Style "Title"`, "heading");
  eq("fonts declared: one row per typeface and role", m.declared.filter((d) => d.kind === "font").map((d) => `${d.value}|${d.role_hint}`), ["Doc Display|heading", "Doc Text|body", "Title Face|heading"]);
  eq("body_size", m.body_size, 11);

  // Word's own page marks: a manual break followed by the mark Word leaves on the next page is one break, not two
  const marked = wp(wr("One")) + wp(`<w:r><w:br w:type="page"/></w:r>`) + wp(`<w:r><w:lastRenderedPageBreak/><w:t>Two</w:t></w:r>`) + wp(`<w:r><w:t>still two </w:t><w:lastRenderedPageBreak/><w:t>Three</w:t></w:r>`);
  const m2 = measureOffice("m.docx", zip(plantedDocx({ body: marked, pages: 1 }))).measurement as M;
  eq("pages from Word's page marks", [m2.pages, m2.page_area.length], [3, 3]);
  eq("text per page", m2.text.map((t) => t.replace(/\s+/g, " ").trim().replace("Letterhead Inc ", "")), ["One", "Two still two", "Three"]);

  // A file that never touched the Office theme: its palette and fonts are not "stated by the brand"
  const m3 = measureOffice("s.docx", zip(plantedDocx({ stock: true }))).measurement as M;
  eq("stock Office theme: no theme colours declared", m3.declared.filter((d) => d.kind === "color").length, 0);
  eq("stock Office theme: only the explicitly set font is declared", m3.declared.filter((d) => d.kind === "font").map((d) => `${d.value}|${d.label}|${d.role_hint}`), [`Arial|Style "Title"|heading`]);
  const odd = plantedDocx({ body: wp(wr("odd", `<w:color w:themeColor="constructor"/><w:rStyle w:val="__proto__"/>`), `<w:pStyle w:val="toString"/>`) });
  run(measureOffice("odd.docx", zip(odd)).measurement as M, 1, "Doc Text", "Regular", 11, "#000000", 3, "theme colour and styles named like object members resolve to nothing");
  run(m3, 1, "Calibri", "Bold", 16, "#1F3864", 10, "stock theme fonts are still measured in the runs");
}

// ============================================================================= 2. hostile input
section = "hostile input";
{
  const timed = <T,>(fn: () => T): [T, number] => {
    const t0 = performance.now();
    const v = fn();
    return [v, performance.now() - t0];
  };
  const throws = (fn: () => unknown) => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };
  const junk = new Uint8Array(4096).map((_, i) => (i * 7919) % 251);
  eq("random bytes", isOfficeFile("a.pptx", junk), null);
  eq("empty", isOfficeFile("a.docx", new Uint8Array(0)), null);
  eq("PK magic, then junk", isOfficeFile("a.pptx", new Uint8Array([0x50, 0x4b, 3, 4, ...junk])), null);
  const good = zip(plantedPptx());
  eq("a ZIP cut in half", isOfficeFile("a.pptx", good.slice(0, good.length >> 1)), null);
  eq("a ZIP that is not an office file", isOfficeFile("a.pptx", zip({ "[Content_Types].xml": TYPES, "xl/workbook.xml": "<workbook/>" })), null);
  check("measureOffice throws on a non-office file", throws(() => measureOffice("a.pptx", junk)));
  // the directory lies about sizes and offsets
  const lying = Buffer.from(good);
  for (let i = 0; i + 46 < lying.length; i++) if (lying.readUInt32LE(i) === 0x02014b50) lying.writeUInt32LE(0xfffffff0, i + 42);
  check("offsets that point outside the file", !throws(() => measureOffice("a.pptx", new Uint8Array(lying))));

  // one part that inflates to 200 MB: refused at the per-part limit
  const files = plantedPptx();
  const bomb = zip({ ...files, "ppt/slides/slide5.xml": Buffer.alloc(200 * 1024 * 1024, 0x20) });
  const [res, ms] = timed(() => measureOffice("bomb.pptx", bomb).measurement as M);
  check(`200 MB part is not inflated (${Math.round(ms)} ms, file ${bomb.length} bytes)`, ms < 3000 && res.pages === 3 && !res.text[0]);
  // six slides of 15 MB each: every one is under the per-part limit, together they pass the 60 MB budget
  const pad = `<!--${" ".repeat(15 * 1024 * 1024)}-->`;
  const many: Record<string, string> = { ...files };
  const ids: string[] = [];
  for (let i = 1; i <= 6; i++) {
    many[`ppt/slides/big${i}.xml`] = XML + `<p:sld ${NS}>${pad}<p:cSld>${tree(sp({ spPr: ext(1, 1), body: txBody(p(r("slide " + i))) }))}</p:cSld></p:sld>`;
    ids.push(`big${i}`);
  }
  many["ppt/presentation.xml"] = XML + `<p:presentation ${NS}><p:sldIdLst>${ids.map((id, i) => `<p:sldId id="${300 + i}" r:id="${id}"/>`).join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`;
  many["ppt/_rels/presentation.xml.rels"] = rels(...ids.map((id): [string, string, string] => [id, "slide", `slides/${id}.xml`]));
  const [res2, ms2] = timed(() => measureOffice("many.pptx", zip(many)).measurement as M);
  eq(`total inflate budget: 90 MB of parts, reading stops near 60 MB (${Math.round(ms2)} ms)`, res2.text.map((t) => !!t), [true, true, true, false, false, false]);

  // entities: a "billion laughs" document is never expanded, a DTD is skipped
  let dtd = `<!DOCTYPE lolz [<!ENTITY a0 "lollollollollollollollollollol">`;
  for (let i = 1; i < 12; i++) dtd += `<!ENTITY a${i} "${`&a${i - 1};`.repeat(10)}">`;
  const laughs = plantedDocx({ body: wp(wr("&a11; ok &amp; &#x41;&#66; &lt;")) });
  laughs["word/document.xml"] = laughs["word/document.xml"].replace(`<w:document`, dtd + `]>\n<w:document`);
  const [res3, ms3] = timed(() => measureOffice("laughs.docx", zip(laughs)).measurement as M);
  check(`entity bomb stays unexpanded (${Math.round(ms3)} ms)`, ms3 < 500 && res3.runs.reduce((s, x) => s + x.chars, 0) < 60 && res3.text[0].includes("ok & AB <"), res3.text[0]);

  // 200 000 nested elements, and megabytes of broken tags: no stack overflow, no quadratic stall
  const deep = plantedDocx({ body: "<w:tbl>".repeat(200_000) + wp(wr("deep")) + "</w:tbl>".repeat(200_000) + wp(wr("after")) });
  const [res4, ms4] = timed(() => measureOffice("deep.docx", zip(deep)).measurement as M);
  check(`deep nesting (${Math.round(ms4)} ms)`, ms4 < 3000 && res4.text[0].includes("after"), res4.text[0].slice(0, 80));
  for (const [name, junkXml] of [["unclosed quotes", `<a "`.repeat(2_000_000)], ["unclosed tags", "<".repeat(4_000_000)], ["one endless tag", "<a " + "b ".repeat(4_000_000)], ["attributes without end", "<a " + `x="1" `.repeat(10_000) + ">" + "<b y='".repeat(500_000)]] as const) {
    const broken = plantedDocx({});
    broken["word/document.xml"] = junkXml;
    const [, ms5] = timed(() => measureOffice("broken.docx", zip(broken)));
    check(`broken XML, ${name} (${Math.round(ms5)} ms)`, ms5 < 3000);
  }
  // 45 slides: all are counted, 40 are measured
  const deck: Record<string, string> = { ...files };
  const slideIds = Array.from({ length: 45 }, (_, i) => `s${i + 1}`);
  for (const id of slideIds) deck[`ppt/slides/${id}.xml`] = XML + `<p:sld ${NS}><p:cSld>${tree(sp({ spPr: ext(1, 1), body: txBody(p(r(id))) }))}</p:cSld></p:sld>`;
  deck["ppt/presentation.xml"] = XML + `<p:presentation ${NS}><p:sldIdLst>${slideIds.map((id, i) => `<p:sldId id="${300 + i}" r:id="${id}"/>`).join("")}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`;
  deck["ppt/_rels/presentation.xml.rels"] = rels(...slideIds.map((id): [string, string, string] => [id, "slide", `slides/${id}.xml`]));
  const m45 = measureOffice("45.pptx", zip(deck)).measurement as M;
  eq("45 slides: pages / measured / highest page with a run", [m45.pages, m45.page_area.length, Math.max(...m45.runs.map((x) => x.page))], [45, 40, 40]);
  // a layout "outside the file" is not followed
  const outside = plantedPptx();
  outside["ppt/slides/_rels/slide5.xml.rels"] = rels(["rId1", "slideLayout", "file:///etc/passwd", true], ["rId2", "slideLayout", "../../../../../etc/passwd"]);
  check("external and escaping relationship targets", !throws(() => measureOffice("o.pptx", zip(outside))));
}

// ============================================================================= 3. built by python-pptx / python-docx
const python = lab ? path.resolve(lab, "venv/bin/python") : "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "office-test-"));
section = "python-built";
if (python && fs.existsSync(python)) {
  const script = safeChild(tmp, "build_fixtures.py");
  const builtDir = safeChild(tmp, "built");
  fs.mkdirSync(builtDir);
  fs.writeFileSync(
    script,
    `import sys
from pptx import Presentation
from pptx.util import Pt, Inches, Emu
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_THEME_COLOR
from pptx.enum.shapes import MSO_SHAPE
out = sys.argv[1]
prs = Presentation()
s = prs.slides.add_slide(prs.slide_layouts[1])          # "Title and Content"
s.shapes.title.text = "Library title"
s.placeholders[1].text = "Library body text"
box = s.shapes.add_textbox(Inches(1), Inches(1), Inches(3), Inches(1))
run = box.text_frame.paragraphs[0].add_run()
run.text = "Planted run"
run.font.name = "Planted Sans"; run.font.size = Pt(27); run.font.bold = True; run.font.color.rgb = RGBColor(0x12, 0x34, 0x56)
rect = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(1), Inches(3), Inches(2), Inches(1))
rect.fill.solid(); rect.fill.fore_color.rgb = RGBColor(0xAB, 0x12, 0x34)
themed = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(4), Inches(3), Inches(1), Inches(1))
themed.fill.solid(); themed.fill.fore_color.theme_color = MSO_THEME_COLOR.ACCENT_2
themed.text_frame.text = "On accent"
plain = s.shapes.add_shape(MSO_SHAPE.OVAL, Inches(6), Inches(3), Inches(1), Inches(2))     # fill only from its style
s2 = prs.slides.add_slide(prs.slide_layouts[6])
s2.background.fill.solid(); s2.background.fill.fore_color.rgb = RGBColor(0x0F, 0x1E, 0x2D)
prs.save(out + "/built.pptx")

from docx import Document
from docx.shared import Pt as DPt, Mm, RGBColor as DRGB
d = Document()
sec = d.sections[0]; sec.page_width = Mm(210); sec.page_height = Mm(297)
d.styles["Normal"].font.name = "Georgia"; d.styles["Normal"].font.size = DPt(10.5)
d.add_heading("Library heading", level=1)
para = d.add_paragraph("Normal text from the library. ")
r = para.add_run("Planted run"); r.font.name = "Planted Serif"; r.font.size = DPt(13); r.font.bold = True; r.font.color.rgb = DRGB(0xC0, 0x10, 0x20)
d.add_page_break()
d.add_paragraph("On the second page")
d.save(out + "/built.docx")
`,
  );
  execFileSync(python, ["-I", script, builtDir]);
  const pm = measureOffice("built.pptx", new Uint8Array(fs.readFileSync(safeChild(builtDir, "built.pptx")))).measurement as M;
  eq("pptx pages", [pm.pages, pm.page_area], [2, [720 * 540, 720 * 540]]);
  run(pm, 1, "Planted Sans", "Bold", 27, "#123456", 10, "planted run in a text box");
  run(pm, 1, "Calibri", "Regular", 44, "#000000", 12, "title: the default template's master title style");
  run(pm, 1, "Calibri", "Regular", 32, "#000000", 15, "body: the default template's master body style");
  run(pm, 1, "Calibri", "Regular", 18, "#FFFFFF", 8, "text on an autoshape: lt1 from the shape's fontRef");
  fill(pm, 1, "#AB1234", 144 * 72, "fill", "planted rectangle 2 × 1 in");
  fill(pm, 1, "#C0504D", 72 * 72, "fill", "theme colour accent2 as fill");
  fill(pm, 1, "#4F81BD", 72 * 144, "fill", "autoshape filled through its style (accent1)");
  fill(pm, 1, "#FFFFFF", 720 * 540, "background", "background from the master");
  fill(pm, 2, "#0F1E2D", 720 * 540, "background", "planted slide background");
  eq("python-pptx default template is the stock Office theme: nothing declared", pm.declared.length, 0);

  const dm = measureOffice("built.docx", new Uint8Array(fs.readFileSync(safeChild(builtDir, "built.docx")))).measurement as M;
  close("docx page_area A4", dm.page_area[0], 595.3 * 841.9, 60);
  eq("docx pages (manual break)", dm.page_area.length, 2);
  run(dm, 1, "Planted Serif", "Bold", 13, "#C01020", 10, "planted run");
  run(dm, 1, "Georgia", "Regular", 10.5, "#000000", 25, "Normal style set to Georgia 10.5");
  run(dm, 1, "Calibri", "Bold", 14, "#365F91", 14, "Heading 1 of the default template: theme major font, 14 pt, 365F91");
  run(dm, 2, "Georgia", "Regular", 10.5, "#000000", 15, "second page");
  declared(dm, "font", "Georgia", `Style "Normal"`, "body");
  eq("docx: stock theme, so only the Normal style is declared", dm.declared.length, 1);
} else console.log(`  (python-built fixtures skipped: set EXTRACT_LAB to a directory with venv/bin/python, python-pptx and python-docx)`);

// ============================================================================= 4. real files against the Python prototype
section = "real files vs prototype";
const prototype = path.resolve(here, "office_theme.py");
const realFiles = (lab ? [safeChild(lab, "downloads"), safeChild(lab, "synthetic")] : []).flatMap((dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(pptx|docx|potx|dotx)$/i.test(f)).map((f) => safeChild(dir, f)) : []));
for (const file of realFiles) {
  const checkedFile = safePath(file);
  const fileDir = path.dirname(checkedFile);
  const target = path.resolve(fileDir, path.basename(checkedFile));
  if (!target.startsWith(fileDir.endsWith(path.sep) ? fileDir : fileDir + path.sep)) {
    throw new Error(`Invalid office file path: ${file}`);
  }
  const data = new Uint8Array(fs.readFileSync(target));
  const t0 = performance.now();
  const { measurement: m, kind } = measureOffice(path.basename(file), data) as { measurement: M; kind: string };
  const ms = Math.round(performance.now() - t0);
  const top = (key: (r: any) => string) => {
    const by = new Map<string, number>();
    for (const x of m.runs) by.set(key(x), (by.get(key(x)) ?? 0) + x.chars);
    return [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}:${v}`).join("  ");
  };
  console.log(`\n=== ${path.basename(file)} (${kind})  pages=${m.pages} measured=${m.page_area.length} ${ms} ms body=${m.body_size}`);
  console.log("  fonts   ", top((x) => `${x.family} ${x.style}`));
  console.log("  sizes   ", top((x) => String(x.size)));
  console.log("  textcol ", top((x) => x.color));
  console.log("  fills   ", m.fills.map((f) => `p${f.page} ${f.color}${f.thin ? " thin" : f.background ? " bg" : ""}:${Math.round(f.area)}`).slice(0, 12).join("  "));
  console.log("  declared", m.declared.map((d) => `${d.value} [${d.label}${d.role_hint ? " → " + d.role_hint : ""}]`).join("; "));
  if (!fs.existsSync(prototype)) continue;
  const proto = JSON.parse(execFileSync("python3", ["-I", prototype, "--json", file], { encoding: "utf8", maxBuffer: 64 << 20 }));
  const name = path.basename(file);
  eq(`${name}: kind`, kind, proto.kind);
  const th = proto.themes[0];
  const stock = /^office/i.test(th.colour_scheme) && ["#4F81BD", "#5B9BD5", "#4472C4", "#156082"].includes(th.colours.accent1);
  if (stock) eq(`${name}: stock Office palette, not declared`, m.declared.filter((d) => d.kind === "color").length, 0);
  else for (const [slot, hex] of Object.entries(th.colours)) check(`${name}: theme colour ${slot} ${hex}`, m.declared.some((d) => d.kind === "color" && d.value === hex && d.label === `Theme colour ${slot}`));
  if (kind === "pptx") {
    eq(`${name}: slide count`, m.pages, proto.slides);
    close(`${name}: slide area`, m.page_area[0], proto.slide_size_pt[0] * proto.slide_size_pt[1], 0.01);
    // every font the prototype found written on a title or body placeholder's list style must be declared here
    const wanted = new Set<string>();
    for (const group of [...proto.masters, ...proto.layouts]) for (const ph of group.placeholders) if (ph.font && !ph.font.startsWith("+") && /title|body|subTitle|obj/i.test(ph.type)) wanted.add(ph.font);
    for (const font of wanted) check(`${name}: placeholder font "${font}" is declared`, m.declared.some((d) => d.kind === "font" && d.value === font));
    // every text colour measured on a slide must be one the prototype resolved for a placeholder, or a theme colour
    const known = new Set<string>(Object.values(th.colours) as string[]);
    for (const group of [...proto.masters, ...proto.layouts]) {
      for (const ph of group.placeholders) if (ph.colour_resolved ?? ph.colour) known.add(ph.colour_resolved ?? ph.colour);
      for (const st of Object.values(group.text_styles ?? {}) as any[]) if (st.colour_resolved ?? st.colour) known.add(st.colour_resolved ?? st.colour);
    }
    for (const color of new Set(m.runs.map((x) => x.color))) check(`${name}: text colour ${color} is one the prototype knows`, known.has(color));
    // and the fonts measured on the slides are the ones written on the layouts, where the prototype found them
    const families = new Set(m.runs.map((x) => x.family));
    const protoFonts = new Set<string>([th.heading_font, th.body_font, ...wanted]);
    for (const fam of families) check(`${name}: measured family "${fam}" is one the prototype knows`, protoFonts.has(fam));
  } else {
    if (proto.page_size_pt) close(`${name}: page area`, m.page_area[0], proto.page_size_pt[0] * proto.page_size_pt[1], 0.01);
    for (const st of proto.styles) {
      const label = ({ "heading 1": "Heading 1", "heading 2": "Heading 2", title: "Title", normal: "Normal" } as Record<string, string>)[String(st.name).toLowerCase()];
      const mine = m.declared.find((d) => d.kind === "font" && d.label === `Style "${label}"`);
      // a style the document uses must show up in the runs with the size and colour the prototype read from it
      if (st.used && st.size_pt) check(`${name}: style ${st.name}: a run of ${st.size_pt} pt ${st.colour ?? ""}`, m.runs.some((x) => x.size === st.size_pt && (!st.colour || x.color === st.colour)));
      // Fonts are only printed: the prototype prefers w:ascii, Word (and office.ts) the theme reference next to it.
      if (label && st.font) console.log(`  style ${label}: prototype says "${st.font}", office.ts declares ${mine ? `"${mine.value}"` : "nothing (stock theme font)"}`);
    }
  }
}
if (!realFiles.length) console.log(`  (real files skipped: no office files under EXTRACT_LAB)`);

fs.rmSync(tmp, { recursive: true, force: true });
console.log("\n--- result");
let failed = 0;
for (const [name, [ok, all]] of Object.entries(tally)) {
  console.log(`  ${name.padEnd(26)} ${ok} of ${all}`);
  failed += all - ok;
}
process.exit(failed ? 1 : 0);
