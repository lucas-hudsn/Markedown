// From measurements to evidence, tokens and "which one is right?" questions.
//
// This is a first, simplified version of BUILD_PLAN §5:
//   score(candidate) = D × Σ_rows  A × P × role weight
//     D declaredness  1.5 if a source names the value in writing, else 1.0
//     A authority     0.9 brand guideline, 0.5 website (computed styles), 0.4 any other document,
//                     0.2 a social profile (Instagram): its pictures show the brand in use, approximately
//                     (JPEG pixels), next to photos of anything, so it weighs half of a document
//     P salience      share of the page (shape area, or estimated text area)
//     N noise         0.8 for the styling of a brand guide itself: a value the guide uses for its own
//                     layout but never names (a portal's UI font) is not evidence of brand usage
//   A source counts once however many pages it has. Recency is not scored yet (uploads carry no reliable date).
//
// Decision per role:
//   two candidates ≥ 0.25 each                         → conflict → question      (plan)
//   declared value is not the most-used one            → conflict → question      (plan)
//   rival ≥ 0.10 while < 3 independent sources back    → question  (our assumption: with thin
//   the leader (pages of one website are one source)      evidence we cannot tell drift from intent)
//   rival ≥ 0.10 and no source uses both values        → question  (the sources disagree with each
//                                                         other; one long document must not outvote the rest)
//   rival < 0.05 from one source                       → accident, kept as evidence, never asked
//   otherwise                                          → derived
// Colours merge at ΔE00 < 2, count as near variants at < 5, and compete inside one hue family.
// Two colours of one family that only ever appear together (the rival is seen nowhere the leader is not)
// are a design, not a drift: no question. From 10 ΔE00 apart the second one becomes a token of its own.
//
// Which colour plays which role:
//   written next to the value ("Signal Blue (primary)")  wins
//   a stylesheet names it (--primary, --brand) and the page paints with it, or it fills the page's main
//   button                                                → a hint: it names the role, it adds no weight
//   otherwise                                            → by weight
// Ink and paper are not always grey: a navy text colour or a cream page counts as a neutral, unless
// the brand names it as a brand colour. A dark page turns the roles round: light text, dark background.
// A typeface seen under a shorter name ("Diatype") counts for the declared name that contains it ("ABC Diatype").

import { deltaE00, hexToOklch, hueDistance, isNeutral } from "./color";
import type { Measurement } from "./measure";
import type { Candidate, Evidence, PageLabel, Question, QuestionOption, Session, SourceFile, Token } from "./types";

const BRAND_ROLES = new Set(["primary", "secondary", "accent"]);
const ROLE_WEIGHT: Record<string, number> = { heading: 1.0, fill: 0.8, body: 0.6, background: 0.4, divider: 0.2 };
const AUTHORITY: Record<string, number> = { "brand-guideline": 0.9, website: 0.5, "social-profile": 0.2 };
/** The label a social profile's pictures carry (social/instagram.ts). A post is no page of a document. */
const SOCIAL_DOC_TYPE = "social-profile";
const AUTHORITY_DOCUMENT = 0.4;
const D_DECLARED = 1.5;
const GUIDE_STYLING_NOISE = 0.8;
const CONFLICT_SHARE = 0.25;
const THIN_EVIDENCE_SHARE = 0.1;
const ACCIDENT_SHARE = 0.05;
const SHADE_APART = 10; // ΔE00 from which a second colour of the same hue is a colour of its own, not a variant

export type MeasuredFile = { file: SourceFile; m: Measurement };

function labelOf(labels: PageLabel[], page: number): PageLabel | undefined {
  return labels.find((x) => x.page === page) ?? labels[0];
}

const slug = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
const wholeWord = (haystack: string, needle: string) =>
  new RegExp(`(^|[^a-z0-9])${needle.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(haystack.toLowerCase());
/** Typeface names compare without case, spaces or hyphens: "ABCDiatype" is "ABC Diatype". */
export const sameName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** One Evidence row per observation (source × page × value × role). */
export function buildEvidence(files: MeasuredFile[]): Evidence[] {
  const rows: Evidence[] = [];
  let n = 0;
  const push = (e: Omit<Evidence, "id">) => rows.push({ id: `ev_${(++n).toString().padStart(3, "0")}`, ...e, salience: Math.min(1, e.salience) });

  for (const { file, m } of files) {
    const web = (m.source ?? file.kind) === "web";
    const social = (m.source ?? file.kind) === "social"; // each "page" is the picture of one post
    const measuredBy = web ? "computed" : m.source === "office" ? "office" : "mupdf"; // read from the file's XML, not rendered
    const unit = m.unit ?? "pt";
    const headingMin = m.body_size * 1.15;
    const base = (page: number) => {
      const label = labelOf(file.labels, page);
      return {
        source_ref: file.id,
        source_name: file.name,
        source_type: label?.doc_type_label ?? "",
        source_doc_type: label?.doc_type ?? "",
        source_pages: Math.max(1, m.page_area.length),
        location: web ? "web page" : social ? `post ${page}` : `p.${page}`, // a slide of a deck is a page too
        page,
        approx: false,
        visible: true,
        authority: AUTHORITY[label?.doc_type ?? ""] ?? AUTHORITY_DOCUMENT,
      };
    };

    // colours and fonts of text, grouped per page / value / role
    const colorAgg = new Map<string, { page: number; value: string; role: string; area: number; sample: string; size: number }>();
    const fontAgg = new Map<string, { page: number; value: string; role: string; area: number; sample: string; size: number; style: string }>();
    for (const r of m.runs) {
      const role = r.size >= headingMin ? "heading" : "body";
      const area = r.chars * r.size * r.size * 0.45;
      const ck = `${r.page}|${r.color}|${role}`;
      const c = colorAgg.get(ck) ?? { page: r.page, value: r.color, role, area: 0, sample: "", size: 0 };
      c.area += area;
      if (r.size > c.size && r.sample) [c.size, c.sample] = [r.size, r.sample];
      colorAgg.set(ck, c);
      // For typeface identity a character counts by its size, not its area.
      const fk = `${r.page}|${r.family}|${role}`;
      const f = fontAgg.get(fk) ?? { page: r.page, value: r.family, role, area: 0, sample: "", size: 0, style: r.style };
      f.area += r.chars * r.size * 6;
      if (r.size > f.size && r.sample) [f.size, f.sample, f.style] = [r.size, r.sample, r.style];
      fontAgg.set(fk, f);
    }
    const pageArea = (page: number) => m.page_area[page - 1] ?? m.page_area[0] ?? 1;
    for (const c of colorAgg.values())
      push({ ...base(c.page), kind: "color", role: c.role, salience: round(c.area / pageArea(c.page)), raw_value: c.value, sample: c.sample, detail: `text, up to ${c.size} ${unit}`, extractor: measuredBy, declared: false });
    for (const f of fontAgg.values())
      push({ ...base(f.page), kind: "font", role: f.role, salience: round(f.area / pageArea(f.page)), raw_value: f.value, sample: f.sample, detail: `${f.style}, up to ${f.size} ${unit}`, extractor: measuredBy, declared: false });
    for (const f of m.fills)
      push({
        ...base(f.page), kind: "color", role: f.thin ? "divider" : f.background ? "background" : "fill", salience: round(f.area / pageArea(f.page)), raw_value: f.color,
        detail: (f.thin ? "thin line" : f.background ? "large background" : web ? "background of an element" : "filled shape") + (f.spot ? ` · spot ink “${f.spot}”` : ""), extractor: measuredBy, declared: false,
      });
    for (const d of m.declared)
      if (d.kind !== "statement")
        push({ ...base(d.page), kind: d.kind, role: d.role_hint || "declared", salience: 0, raw_value: d.value, detail: d.label, extractor: "regex", declared: true });
    // picture pages: colours counted in the pixels (flat areas and the colour of the text).
    // On a web page these are the flat colours in its large pictures. They count for a brand guide only:
    // a guide's pictures show the brand's colours, a website's pictures show products and people.
    const pictures = web && (labelOf(file.labels, 1)?.doc_type ?? "") !== "brand-guideline" ? [] : (m.pixels ?? []);
    for (const c of pictures)
      push({
        ...base(c.page), kind: "color", role: c.role === "text" ? "body" : c.role, salience: c.share, raw_value: c.color,
        detail: web ? "flat colour in a picture on the page, counted in the pixels" : social ? "flat colour in the picture of a post, counted in the pixels" : c.role === "text" ? "text colour, counted in the pixels of a picture page" : c.role === "background" ? "page background, counted in the pixels" : "flat area, counted in the pixels",
        extractor: "pixels", declared: false, approx: true,
      });
  }

  // Hints from a website's own stylesheet and buttons. They come last, so a value stated in writing is
  // seen first. A brand guide's page is left out: its stylesheet styles the guide, not the brand.
  for (const { file, m } of files) {
    if (!m.css || (labelOf(file.labels, 1)?.doc_type ?? "") === "brand-guideline") continue;
    const label = labelOf(file.labels, 1);
    const measured = [...new Set([...m.runs.map((r) => r.color), ...m.fills.map((f) => f.color)])];
    const hint = (role: string, value: string, detail: string, extractor: Evidence["extractor"] = "css") => {
      if (isNeutral(value)) return; // "--primary: #252525" is the colour of a button, not a brand hue
      const seen = measured.find((hex) => deltaE00(hex, value) < 2);
      if (!seen) return; // a name for a colour the page never paints with says nothing
      push({
        source_ref: file.id, source_name: file.name, source_type: label?.doc_type_label ?? "", source_doc_type: label?.doc_type ?? "", source_pages: 1,
        location: "web page", page: 1, approx: false, visible: true, authority: AUTHORITY[label?.doc_type ?? ""] ?? AUTHORITY_DOCUMENT,
        kind: "color", role: "hint", hint: role, salience: 0, raw_value: seen, detail, extractor, declared: false,
      });
    };
    for (const v of m.css.vars) if (v.kind === "color" && v.scope === "root" && v.used && BRAND_ROLES.has(v.role)) hint(v.role, v.value, `named ${v.name} in the site's stylesheet`);
    // experiment (FEATURE_BRAND_IMPORT): a brand scan (Firecrawl) names roles too. A model's naming: a hint, no weight.
    for (const n of m.css.named ?? []) if (BRAND_ROLES.has(n.role)) hint(n.role, n.value, `named ${n.role} by ${n.by}`, "scan");
    const mainButton = m.css.buttons.filter((b) => b.fill && !isNeutral(b.fill)).sort((a, b) => b.count - a.count)[0];
    if (mainButton?.fill) hint("primary", mainButton.fill, `fills ${mainButton.count === 1 ? "the main button" : `${mainButton.count} buttons`} on the page`);
  }
  // One typeface, one spelling: "ABCDiatype" in a PDF and "ABC Diatype" on a web page are the same family.
  // The declared spelling wins, else the one with the most word breaks.
  const fontRows = rows.filter((r) => r.kind === "font");
  const spellings = new Map<string, string>();
  for (const r of [...fontRows].sort((a, b) => Number(b.declared) - Number(a.declared) || b.raw_value.split(" ").length - a.raw_value.split(" ").length)) {
    const key = sameName(r.raw_value);
    if (!spellings.has(key)) spellings.set(key, r.raw_value);
  }
  for (const r of fontRows) r.raw_value = spellings.get(sameName(r.raw_value)) ?? r.raw_value;

  // A typeface seen under a shorter name counts for the declared name that contains it.
  const declaredFonts = [...new Set(rows.filter((r) => r.kind === "font" && r.declared).map((r) => r.raw_value))].sort((a, b) => b.length - a.length);
  for (const r of rows) {
    if (r.kind !== "font") continue;
    const full = declaredFonts.find((d) => d !== r.raw_value && d.length > r.raw_value.length && wholeWord(d, r.raw_value));
    if (full) {
      r.detail = `${r.detail ? r.detail + " · " : ""}named “${r.raw_value}” in the source`;
      r.raw_value = full;
    }
  }

  // Noise: what a brand guide uses for its own layout without naming it.
  const declaredColors = rows.filter((r) => r.kind === "color" && r.declared).map((r) => r.raw_value);
  const declaredFontSet = new Set(rows.filter((r) => r.kind === "font" && r.declared).map((r) => r.raw_value));
  for (const r of rows) {
    if (r.declared || r.source_doc_type !== "brand-guideline") continue;
    const named = r.kind === "font" ? declaredFontSet.has(r.raw_value) : declaredColors.some((d) => deltaE00(d, r.raw_value) < 2);
    if (!named) {
      r.noise = GUIDE_STYLING_NOISE;
      r.detail = `${r.detail ? r.detail + " · " : ""}the guide's own styling`;
    }
  }
  return rows;
}

type Cluster = {
  value: string;
  raw: number; // unweighted usage (salience × role weight)
  score: number;
  declared: boolean;
  firstDeclared: number; // position of the earliest declared row, for "first named wins the role"
  label: string;
  role_hint: string;
  hinted: boolean; // the role hint comes from a stylesheet name or a button, not from writing next to the value
  shown: boolean; // a brand guide shows this colour in a picture: not written down, but the guide vouches for it
  solid: boolean; // seen in a document, a guide or a web page; false: only in the pictures of a social profile's posts
  evidence: string[];
  files: Set<string>;
  sources: Set<string>;
  names: Set<string>;
  types: Set<string>;
  variants: Set<string>;
  sample: string;
  detail: string;
};

const newCluster = (value: string): Cluster => ({
  value, raw: 0, score: 0, declared: false, firstDeclared: Infinity, label: "", role_hint: "", hinted: false, shown: false, solid: false, evidence: [], files: new Set(), sources: new Set(), names: new Set(), types: new Set(), variants: new Set(), sample: "", detail: "",
});

function addRow(c: Cluster, e: Evidence, position: number) {
  const w = (e.salience * (ROLE_WEIGHT[e.role] ?? 0) * (1 - (e.noise ?? 0))) / (e.source_pages ?? 1);
  c.raw += w;
  c.score += w * e.authority;
  if (e.source_doc_type !== SOCIAL_DOC_TYPE) c.solid = true;
  c.evidence.push(e.id);
  c.files.add(e.source_ref);
  c.sources.add(e.location === "web page" ? e.source_name : `${e.source_name} ${e.location}`);
  c.names.add(e.source_name);
  if (e.source_type) c.types.add(e.source_type);
  if (e.raw_value !== c.value) c.variants.add(e.raw_value);
  if (e.declared) {
    c.declared = true;
    if (position < c.firstDeclared) {
      c.firstDeclared = position;
      c.label = e.detail ?? c.label;
    }
    if ((!c.role_hint || c.hinted) && e.role !== "declared") [c.role_hint, c.hinted] = [e.role, false];
  }
  if (e.role === "hint" && e.hint && !c.role_hint) [c.role_hint, c.hinted] = [e.hint, true];
  if (e.extractor === "pixels" && e.source_doc_type === "brand-guideline") c.shown = true;
  if (e.sample && e.role === "heading" && e.sample.length > c.sample.length) c.sample = e.sample;
  if (e.sample && !c.sample) c.sample = e.sample;
  if (!c.detail && e.detail && !e.declared) c.detail = e.detail;
}

function merge(into: Cluster, c: Cluster) {
  into.score += c.score;
  into.raw += c.raw;
  into.evidence.push(...c.evidence);
  for (const k of ["sources", "files", "names", "types"] as const) c[k].forEach((s) => into[k].add(s));
  into.variants.add(c.value);
  c.variants.forEach((v) => into.variants.add(v));
  if (c.shown) into.shown = true;
  if (c.solid) into.solid = true;
  // what a stylesheet or a button says about the folded colour holds for the colour it is folded into
  if (c.role_hint && !into.role_hint) [into.role_hint, into.hinted] = [c.role_hint, c.hinted];
}

const toCandidate = (c: Cluster, total: number): Candidate => ({
  value: c.value,
  share: round(total > 0 ? c.score / total : 0),
  score: round(c.score, 5),
  declared: c.declared,
  sources: [...c.sources],
  evidence: c.evidence,
  variants: [...c.variants],
  sample: c.sample || undefined,
  detail: c.detail || undefined,
});

// shade: a second value that is seen only where the leader is seen too. It is part of the design
// (a tint, muted text, a second typeface with its own job), not a drift between documents: no question.
type Decision = { status: Token["status"]; top: Cluster; rival?: Cluster; shade?: Cluster; why?: string };

const together = (top: Cluster, rival: Cluster) => top.declared === rival.declared && [...rival.sources].every((s) => top.sources.has(s));

/**
 * How many independent sources a set of files is. Pages of one website are one source: three pages of
 * the same site do not confirm each other. A PDF counts for itself.
 */
function independentSources(fileIds: Iterable<string>, originOf: Map<string, string>): number {
  return new Set([...fileIds].map((id) => originOf.get(id) ?? id)).size;
}

function decide(cands: Cluster[], originOf: Map<string, string>): Decision {
  // A flat colour in a post picture covers most of that picture, a brand colour a few percent of a page: by
  // weight alone one post would outvote a document, and by raw use it would stand against a value declared in
  // writing. So a value seen only in a social profile's pictures never competes with one that a document, a guide
  // or a web page shows: it stays in the candidates as support, and it leads only where nothing else is there.
  const firm = cands.filter((c) => c.solid);
  if (firm.length && firm.length < cands.length) return decide(firm, originOf);
  const total = cands.reduce((s, c) => s + c.score, 0) || 1;
  const byScore = [...cands].sort((a, b) => b.score - a.score);
  const top = byScore[0];
  const rival = byScore[1];
  if (!rival) return { status: "derived", top };
  const mostUsed = [...cands].sort((a, b) => b.raw - a.raw)[0];
  const declared = byScore.find((c) => c.declared);
  if (declared && mostUsed !== declared && mostUsed.raw > 0) {
    const share = mostUsed.score / total;
    // a stray value that is merely the only one seen in use is not a rival
    if (share >= ACCIDENT_SHARE && together(declared, mostUsed)) return { status: "derived", top: declared, shade: mostUsed };
    if (share >= ACCIDENT_SHARE)
      return {
        status: "conflict",
        top: declared,
        rival: mostUsed,
        why: mostUsed.declared ? "both are declared in writing, and the other one is used more" : "the declared value is not the one your documents use most",
      };
  }
  // A colour a brand guide shows in a picture (a swatch, a specification sheet) is not written down, but
  // the guide vouches for it. If the documents mostly use another colour of that family, that is the old
  // colour against the new one: the guide's colour leads and the owner is asked. Measured on Zalando,
  // 28 Nov: the guide shows #FF4C00 at a fifth of the weight, three older documents use #FF6900.
  const shown = declared ? undefined : byScore.find((c) => c.shown);
  if (shown && mostUsed !== shown && !mostUsed.shown && shown.score / total >= THIN_EVIDENCE_SHARE && mostUsed.score / total >= ACCIDENT_SHARE && !together(shown, mostUsed))
    return { status: "question", top: shown, rival: mostUsed, why: "your brand guide shows one colour and your documents mostly use another" };

  const share = rival.score / total;
  if (share >= THIN_EVIDENCE_SHARE && together(top, rival)) return { status: "derived", top, shade: rival };
  if (share >= CONFLICT_SHARE)
    return { status: "conflict", top, rival, why: top.declared && rival.declared ? "both are declared in writing" : "two values each carry a large share of the evidence" };
  // thin evidence: what counts is how many independent sources back the leader, not how many were uploaded
  const backing = independentSources(top.files, originOf);
  if (share >= THIN_EVIDENCE_SHARE && backing < 3)
    return { status: "question", top, rival, why: `only ${backing === 1 ? "one independent source backs" : backing + " independent sources back"} the leading value, and that cannot settle it` };
  // The two values never meet in one source: the sources disagree with each other. One long document
  // (a contract in Arial) must not outvote the rest without anyone being asked.
  if (share >= THIN_EVIDENCE_SHARE && ![...rival.files].some((f) => top.files.has(f)))
    return { status: "question", top, rival, why: "no source uses both, so your sources disagree with each other" };
  return { status: "derived", top };
}

export function analyze(files: MeasuredFile[], previous: Pick<Session, "tokens" | "questions">): { evidence: Evidence[]; tokens: Token[]; questions: Question[] } {
  const evidence = buildEvidence(files);
  const position = new Map(evidence.map((e, i) => [e.id, i]));
  const add = (c: Cluster, e: Evidence) => addRow(c, e, position.get(e.id) ?? 0);
  const originOf = new Map(files.map(({ file }) => [file.id, origin(file)]));
  const tokens: Token[] = [];
  const questions: Question[] = [];
  const usedPaths = new Set<string>();
  const uniquePath = (base: string) => {
    let p = base;
    for (let i = 2; usedPaths.has(p); i++) p = `${base}-${i}`;
    usedPaths.add(p);
    return p;
  };

  // ================================================================ colours with a hue
  const colorRows = evidence.filter((e) => e.kind === "color");
  // Ink and paper: greys, and the very dark or very light colours with a little hue in them (navy text,
  // a cream page), unless the brand itself names that colour as a brand colour.
  const brandNamed = colorRows.filter((e) => (e.declared && BRAND_ROLES.has(e.role)) || e.role === "hint").map((e) => e.raw_value);
  // ... and a slate grey that the sources only ever set text in (muted text with a blue cast).
  const use = new Map<string, { text: number; other: number }>();
  for (const e of colorRows) {
    if (e.declared || e.role === "hint") continue;
    const u = use.get(e.raw_value) ?? { text: 0, other: 0 };
    if (e.role === "body" || e.role === "heading") u.text += e.salience;
    else u.other += e.salience;
    use.set(e.raw_value, u);
  }
  const onlyText = (hex: string) => {
    const u = use.get(hex);
    return !!u && u.text > 0 && u.text >= 9 * u.other && hexToOklch(hex).C < 0.06;
  };
  const plainCache = new Map<string, boolean>();
  const plain = (hex: string) => {
    let v = plainCache.get(hex);
    if (v === undefined) {
      v = isNeutral(hex) || ((inkOrPaper(hex) || onlyText(hex)) && !brandNamed.some((b) => deltaE00(b, hex) < 2));
      plainCache.set(hex, v);
    }
    return v;
  };
  const chromatic = colorRows.filter((e) => !plain(e.raw_value));
  const neutral = colorRows.filter((e) => plain(e.raw_value));
  // Which way round is the page? Large backgrounds decide. Two corrections, both measured on telli (28 Nov),
  // whose brand portal is dark while its website is cream and its contracts are on white paper:
  //  - a brand guide's own page is the guide's styling, like its fonts: a dark documentation portal is not
  //    the brand's page. Unless the guide names that colour, its page only decides when no website and no
  //    document shows a page at all;
  //  - a paper document's white page is not a shape in the file, so it counted for nothing. Every page of a
  //    PDF or office file that paints no large background now counts as one light page.
  // A post on a social profile is no page: a black graphic there does not make the brand's paper dark.
  const largeBackground = (e: Evidence) => !e.declared && e.source_doc_type !== SOCIAL_DOC_TYPE && (e.role === "background" || (e.role === "fill" && e.salience >= 0.5));
  const paperWeight = (isDark: boolean, guideStyling: boolean) =>
    neutral
      .filter((e) => largeBackground(e) && !!e.noise === guideStyling && (isDark ? hexToOklch(e.raw_value).L < 0.4 : hexToOklch(e.raw_value).L > 0.8))
      .reduce((s, e) => s + (e.salience * e.authority) / (e.source_pages ?? 1), 0);
  let barePaper = 0;
  for (const { file, m } of files) {
    if ((m.source ?? file.kind) === "web" || (m.source ?? file.kind) === "social") continue; // neither is paper
    const pages = Math.max(1, m.page_area.length);
    const painted = new Set(colorRows.filter((e) => e.source_ref === file.id && largeBackground(e)).map((e) => e.page)).size;
    barePaper += ((AUTHORITY[labelOf(file.labels, 1)?.doc_type ?? ""] ?? AUTHORITY_DOCUMENT) * Math.max(0, pages - painted)) / pages;
  }
  const lightSide = paperWeight(false, false) + barePaper;
  const darkSide = paperWeight(true, false);
  const darkPage = lightSide + darkSide > 0 ? darkSide > lightSide : paperWeight(true, true) > paperWeight(false, true);
  const context: Token["context"] = darkPage ? "screen-dark" : "screen-light";

  // merge at ΔE00 < 2; a declared hex is the representative of its cluster. An exact value from a document or a
  // page goes before the approximate one counted in a post picture, whichever source was read first.
  const order = [...new Set([...chromatic.filter((e) => e.declared), ...chromatic.filter((e) => e.source_doc_type !== SOCIAL_DOC_TYPE), ...chromatic].map((e) => e.raw_value))];
  const clusters: Cluster[] = [];
  const clusterOf = new Map<string, Cluster>();
  for (const hex of order) {
    let c = clusters.find((k) => deltaE00(k.value, hex) < 2);
    if (!c) clusters.push((c = newCluster(hex)));
    clusterOf.set(hex, c);
  }
  for (const e of chromatic) add(clusterOf.get(e.raw_value)!, e);
  for (const c of clusters) if (c.declared) c.score *= D_DECLARED;

  // hue families: the rivals for one role. Two declared colours are never rivals.
  const families: Cluster[][] = [];
  // Nor are two colours a stylesheet gives different jobs ("--primary" and "--secondary", both blue).
  const otherJob = (f: Cluster[], c: Cluster) => !!c.role_hint && f.some((x) => x.role_hint && x.role_hint !== c.role_hint);
  for (const c of [...clusters].sort((a, b) => Number(b.declared) - Number(a.declared) || Number(!!b.role_hint) - Number(!!a.role_hint) || a.firstDeclared - b.firstDeclared || b.score - a.score)) {
    const fam = families.find((f) => !(c.declared && f[0].declared) && !otherJob(f, c) && hueDistance(f[0].value, c.value) < 25 && deltaE00(f[0].value, c.value) < 40);
    if (fam) fam.push(c);
    else families.push([c]);
  }
  const totalChromatic = clusters.reduce((s, c) => s + c.score, 0) || 1;
  // without what was seen only in a social profile's pictures: the large flat colours of posts must not make a
  // document's own colour look like a stray value
  const totalSolid = clusters.filter((c) => c.solid).reduce((s, c) => s + c.score, 0) || totalChromatic;
  const famDeclared = (f: Cluster[]) => Math.min(...f.map((c) => c.firstDeclared));
  // Declared colours take their names in the order the source lists them; the rest follow by weight. A colour seen
  // only in a social profile's pictures takes a role after every colour of a document, a guide or a web page.
  const famSolid = (f: Cluster[]) => Number(f.some((c) => c.solid));
  families.sort((a, b) => famDeclared(a) - famDeclared(b) || famSolid(b) - famSolid(a) || sum(b) - sum(a));
  // roles somebody already claims: by a hint on a colour, or in writing next to a grey ("Black (primary)")
  const reserved = new Set([...clusters.map((c) => c.role_hint), ...neutral.filter((e) => e.declared && BRAND_ROLES.has(e.role)).map((e) => e.role)].filter(Boolean));
  const usedRoles = new Set<string>();

  for (const fam of families) {
    // fold near variants (ΔE00 < 5) into the stronger neighbour. A colour the site's stylesheet names or its
    // main button is filled with is the stronger one, whatever its area: before, Deutsche Bahn's #EC0016
    // (every button on its sites) was folded into the #ED1C24 of older PDFs, lost that mark, and a pale pink
    // form background led the reds.
    const hintedFirst = (c: Cluster) => Number(!!c.role_hint && c.hinted);
    const cands: Cluster[] = [];
    for (const c of [...fam].sort((a, b) => Number(b.declared) - Number(a.declared) || hintedFirst(b) - hintedFirst(a) || Number(b.solid) - Number(a.solid) || b.score - a.score)) {
      const near = cands.find((k) => deltaE00(k.value, c.value) < 5 && !(k.declared && c.declared));
      if (near) merge(near, c);
      else cands.push(c);
    }
    // The colour a stylesheet names, or that fills the main button, leads its family: a name and real use
    // say more about which blue is "the" blue than area does. Writing next to a value still wins.
    const named = cands.some((c) => c.declared) ? undefined : cands.find((c) => c.role_hint && c.hinted);
    let d: Decision = named ? { status: "derived", top: named } : decide(cands, originOf);
    // A second colour of the design (see Decision.shade): near the leader it stays a candidate; clearly
    // apart (10 ΔE00 or more) it becomes a token of its own, named after the leader.
    const shades: Cluster[] = [];
    for (let guard = 0; guard < 6 && !named && d.shade && cands.length > 1 && deltaE00(d.top.value, d.shade.value) >= SHADE_APART; guard++) {
      cands.splice(cands.indexOf(d.shade), 1);
      shades.push(d.shade);
      d = decide(cands, originOf);
    }
    const famScore = cands.reduce((s, c) => s + c.score, 0);
    const famTotal = famScore || 1;
    const anyDeclared = cands.some((c) => c.declared);
    const isStray = !anyDeclared && !named && famScore / (cands.some((c) => c.solid) ? totalSolid : totalChromatic) < ACCIDENT_SHARE && new Set(cands.flatMap((c) => [...c.files])).size <= 1;

    // role name: the role word next to the first declared colour ("primary"), else a hint on any colour of
    // the family, else the colour's own name, else by rank
    const lead = cands.find((c) => c.declared) ?? d.top;
    const hintIn = lead.role_hint || [...cands, ...shades].find((c) => c.role_hint)?.role_hint || "";
    let role: string;
    if (isStray) role = `stray-${tokens.filter((t) => t.status === "accident").length + 1}`;
    else if (hintIn && !usedRoles.has(hintIn)) role = hintIn;
    // a slot of an office theme ("Theme colour accent1") is a place in a file format, not a name the brand gave
    else if (lead.declared && nameFromLabel(lead.label) && !/^theme colou?r\b/i.test(lead.label)) role = slug(nameFromLabel(lead.label));
    else role = ["primary", "accent", "secondary"].find((r) => !usedRoles.has(r) && !reserved.has(r)) ?? "extra";
    usedRoles.add(role);

    const token: Token = {
      path: uniquePath(`color.${role}`),
      $type: "color",
      value: d.top.value,
      name: nameFromLabel(d.top.label) || undefined,
      role,
      context: "screen-light",
      status: isStray ? "accident" : d.status,
      confidence: round(d.top.score / famTotal) || (d.top.declared ? 1 : 0),
      declared: d.top.declared,
      score_breakdown: cands.sort((a, b) => b.score - a.score).slice(0, 5).map((c) => toCandidate(c, famTotal)),
      evidence: d.top.evidence,
    };
    tokens.push(token);
    if (!isStray && d.rival) questions.push(colorQuestion(token, d.top, d.rival, famTotal, d.why ?? ""));
    if (!isStray)
      for (const shade of shades) {
        const tone = hexToOklch(shade.value).L > hexToOklch(d.top.value).L ? "light" : "dark";
        tokens.push({
          path: uniquePath(`color.${role}-${tone}`), $type: "color", value: shade.value, role: `${role}-${tone}`, context,
          status: "derived", confidence: 1, declared: shade.declared, score_breakdown: [toCandidate(shade, shade.score || 1)], evidence: shade.evidence,
        });
      }
  }

  // ================================================================ neutrals: text, background, surface, named greys
  const neutralClusters = (rows: Evidence[]): Cluster[] => {
    const out: Cluster[] = [];
    for (const e of rows) {
      let c = out.find((k) => deltaE00(k.value, e.raw_value) < 2);
      if (!c) out.push((c = newCluster(e.raw_value)));
      add(c, e);
    }
    return out;
  };
  const declaredNeutral = neutral.filter((e) => e.declared);
  const claimed = new Set<string>(); // declared neutral rows that ended up in a role

  // text colour: the dark neutrals text is actually set in, plus what is declared for it
  // the ink side: dark on a light page, light on a dark one
  const dark = (hex: string) => (darkPage ? hexToOklch(hex).L > 0.7 : hexToOklch(hex).L < 0.62);
  const textUse = neutral.filter((e) => !e.declared && (e.role === "body" || e.role === "heading") && dark(e.raw_value));
  const textClusters = neutralClusters(textUse);
  for (const e of declaredNeutral.filter((x) => dark(x.raw_value))) {
    const c = textClusters.find((k) => deltaE00(k.value, e.raw_value) < 2);
    if (c && !BRAND_ROLES.has(e.role)) {
      add(c, e);
      c.value = e.raw_value;
      claimed.add(e.id);
    } else if (e.role === "text") {
      const fresh = newCluster(e.raw_value);
      add(fresh, e);
      textClusters.push(fresh);
      claimed.add(e.id);
    }
  }
  if (textClusters.length) {
    for (const c of textClusters) if (c.declared) c.score *= D_DECLARED;
    // near-blacks within 5 ΔE00 of a stronger neighbour are the same intent
    const cands: Cluster[] = [];
    for (const c of textClusters.sort((a, b) => Number(b.declared) - Number(a.declared) || b.score - a.score)) {
      const near = cands.find((k) => deltaE00(k.value, c.value) < 5 && !(k.declared && c.declared));
      if (near) merge(near, c);
      else cands.push(c);
    }
    const total = sum(cands);
    const d = decide(cands, originOf);
    usedPaths.add("color.text");
    const token: Token = {
      path: "color.text", $type: "color", value: d.top.value, name: nameFromLabel(d.top.label) || undefined, role: "text", context,
      status: d.status, confidence: round(d.top.score / (total || 1)) || (d.top.declared ? 1 : 0), declared: d.top.declared,
      score_breakdown: cands.sort((a, b) => b.score - a.score).slice(0, 4).map((c) => toCandidate(c, total)), evidence: d.top.evidence,
    };
    tokens.push(token);
    if (d.rival && d.rival.score / (total || 1) >= ACCIDENT_SHARE) questions.push(colorQuestion(token, d.top, d.rival, total, d.why ?? ""));
    else token.status = "derived";
  }

  // background and surface: declared as such, else the light neutrals that cover the most area
  // the paper side
  const light = (hex: string) => (darkPage ? hexToOklch(hex).L < 0.4 : hexToOklch(hex).L >= 0.9);
  const declaredBg = declaredNeutral.find((e) => e.role === "background");
  // a post is no page: its cream or white ground is the background only when a social profile is all there is
  const onlySocial = files.every(({ file, m }) => (m.source ?? file.kind) === "social");
  const bgUse = neutralClusters(neutral.filter((e) => !e.declared && (onlySocial || e.source_doc_type !== SOCIAL_DOC_TYPE) && (e.role === "background" || e.role === "fill") && light(e.raw_value)));
  for (const e of declaredNeutral.filter((x) => light(x.raw_value))) {
    const c = bgUse.find((k) => deltaE00(k.value, e.raw_value) < 1.2);
    if (c) {
      add(c, e);
      c.value = e.raw_value;
    }
  }
  bgUse.sort((a, b) => b.score - a.score);
  const bgTotal = sum(bgUse) || 1;
  const bgTop = declaredBg ? (bgUse.find((c) => deltaE00(c.value, declaredBg.raw_value) < 1.2) ?? null) : (bgUse[0] ?? null);
  if (declaredBg || bgTop) {
    const c = bgTop ?? (() => { const x = newCluster(declaredBg!.raw_value); add(x, declaredBg!); return x; })();
    c.evidence.forEach((id) => claimed.add(id));
    usedPaths.add("color.background");
    tokens.push({
      path: "color.background", $type: "color", value: c.value, name: nameFromLabel(c.label) || undefined, role: "background", context,
      status: "derived", confidence: declaredBg ? 1 : round(c.score / bgTotal), declared: c.declared,
      score_breakdown: (bgUse.length ? bgUse : [c]).slice(0, 4).map((x) => toCandidate(x, bgTotal)), evidence: c.evidence,
    });
    const surface = bgUse.find((x) => x !== c && x.score / bgTotal >= 0.05);
    if (surface) {
      surface.evidence.forEach((id) => claimed.add(id));
      usedPaths.add("color.surface");
      tokens.push({
        path: "color.surface", $type: "color", value: surface.value, name: nameFromLabel(surface.label) || undefined, role: "surface", context,
        status: "derived", confidence: round(surface.score / bgTotal), declared: surface.declared, score_breakdown: [toCandidate(surface, bgTotal)], evidence: surface.evidence,
      });
    }
  }
  // the rest of a declared neutral palette keeps its own names
  for (const e of declaredNeutral) {
    // "Black (primary)": the brand's primary is a neutral. It takes the role its guide gives it,
    // also when the same black is the text colour.
    const brandRole = BRAND_ROLES.has(e.role) && !usedPaths.has(`color.${e.role}`) ? e.role : "";
    if (claimed.has(e.id) || (!brandRole && tokens.some((t) => t.$type === "color" && deltaE00(t.value, e.raw_value) < 1.2 && plain(t.value)))) continue;
    const name = nameFromLabel(e.detail ?? "");
    if (!name && !brandRole) continue;
    tokens.push({
      path: uniquePath(`color.${brandRole || slug(name)}`), $type: "color", value: e.raw_value, name: name || undefined, role: brandRole || slug(name), context: "screen-light",
      status: "derived", confidence: 1, declared: true, score_breakdown: [], evidence: [e.id],
    });
  }

  // ================================================================ typefaces
  for (const role of ["heading", "body"] as const) {
    const rows = evidence.filter((e) => e.kind === "font" && e.role === role);
    if (!rows.length) continue;
    const cands = groupExact(rows, add);
    for (const c of cands) if (c.declared) c.score *= D_DECLARED;
    const total = sum(cands);
    const d = decide(cands, originOf);
    const token: Token = {
      path: `font.${role}`, $type: "fontFamily", value: d.top.value, role, context: "screen-light",
      status: d.status, confidence: round(d.top.score / (total || 1)) || (d.top.declared ? 1 : 0), declared: d.top.declared,
      score_breakdown: cands.sort((a, b) => b.score - a.score).slice(0, 5).map((c) => toCandidate(c, total)), evidence: d.top.evidence,
    };
    tokens.push(token);
    if (d.rival && d.rival.score / (total || 1) >= ACCIDENT_SHARE) questions.push(fontQuestion(token, role, d.top, d.rival, total, d.why ?? ""));
    else token.status = "derived";
  }

  // ================================================================ keep what a human already decided
  // The questions worth asking come first.
  for (const q of questions) q.priority = questionPriority(q);
  questions.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

  // A decision belongs to the values it was made about, not to a path. The path of a brand colour depends
  // on rank and order ("color.accent", "color.extra-2"), so a new source can hand a path to another hue
  // family; restoring by path alone would then stamp the old value onto the wrong token.
  const fixedPath = (p: string) => /^font\.|^color\.(text|background|surface)$/.test(p);
  const same = (t: Pick<Token, "$type">, a: string, b: string) => (t.$type === "color" ? deltaE00(a, b) < 2 : a === b);
  const knows = (t: Token, value: string) => [t.value, ...t.score_breakdown.flatMap((c) => [c.value, ...c.variants])].some((v) => same(t, v, value));
  for (const q of questions) {
    const values = q.options.map((o) => o.value).sort().join("|");
    const old =
      previous.questions.find((p) => p.id === q.id) ??
      // the same pair of values asked again under a path that moved
      previous.questions.find((p) => p.kind === q.kind && p.status !== "open" && !fixedPath(p.token_path) && !fixedPath(q.token_path) && p.options.map((o) => o.value).sort().join("|") === values);
    if (old && old.status !== "open") Object.assign(q, { status: old.status, answer: old.answer });
  }
  // a chosen value can rank below the candidates a token lists; its answered question still names it
  const answeredAbout = (t: Token, value: string) => questions.some((q) => q.token_path === t.path && q.status !== "open" && q.options.some((o) => same(t, o.value, value)));
  const decided = previous.tokens.filter((p) => p.status === "confirmed" || p.status === "flexible");
  const restored = new Set<Token>();
  for (const t of tokens) {
    const old =
      decided.find((p) => p.path === t.path && p.$type === t.$type && (knows(t, p.value) || answeredAbout(t, p.value))) ??
      (fixedPath(t.path) ? undefined : decided.find((p) => p.$type === t.$type && !fixedPath(p.path) && !restored.has(p) && !tokens.some((x) => x.path === p.path && knows(x, p.value)) && knows(t, p.value)));
    if (!old) continue;
    const q = questions.find((x) => x.token_path === t.path);
    if (q && q.status === "open") continue;
    restored.add(old);
    Object.assign(t, { value: old.value, status: old.status, confidence: old.confidence, confirmed_by: old.confirmed_by, confirmed_at: old.confirmed_at });
  }
  return { evidence, tokens, questions };
}

/**
 * How much an answer changes what gets made:
 *   role          the primary colour and the heading face are everywhere; a named extra colour is not
 *   undecided     the entropy of the two shares: 75 / 25 is less open than 50 / 50
 *   visible       two colours 4 ΔE00 apart are hard to tell on a slide; 20 apart is plain to see
 */
const ROLE_IMPACT: Record<string, number> = {
  "color.primary": 1, "font.heading": 0.9, "color.text": 0.7, "font.body": 0.7, "color.background": 0.6, "color.accent": 0.5, "color.secondary": 0.4, "color.surface": 0.2,
};
function questionPriority(q: Question): number {
  const [a, b] = q.options;
  const p = a.share + b.share > 0 ? a.share / (a.share + b.share) : 0.5;
  const undecided = p <= 0 || p >= 1 ? 0 : -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
  const visible = q.kind === "color" ? Math.min(1, deltaE00(a.value, b.value) / 20) : 1;
  // a declared value the documents do not follow is worth asking even when the shares are lopsided
  const floor = a.declared !== b.declared ? 0.5 : 0;
  return round((ROLE_IMPACT[q.token_path] ?? 0.1) * Math.max(undecided, floor) * visible, 3);
}

/** Where a source comes from: the host of a web page, the file itself for a PDF. */
function origin(file: SourceFile): string {
  if (file.kind === "web" && file.url) {
    try {
      return new URL(file.url).hostname.replace(/^www\./, "");
    } catch {}
  }
  return file.id;
}

/** Very dark or very light with only a little hue: the colour of ink or of paper (navy text, a cream page). */
function inkOrPaper(hex: string): boolean {
  const { L, C } = hexToOklch(hex);
  return C < 0.09 && (L < 0.38 || L > 0.93);
}

function groupExact(rows: Evidence[], add: (c: Cluster, e: Evidence) => void): Cluster[] {
  const map = new Map<string, Cluster>();
  for (const e of rows) {
    const c = map.get(e.raw_value) ?? newCluster(e.raw_value);
    add(c, e);
    map.set(e.raw_value, c);
  }
  return [...map.values()].sort((a, b) => b.score - a.score);
}

function colorQuestion(token: Token, a: Cluster, b: Cluster, total: number, why: string): Question {
  const what = token.role === "text" ? "text colour" : `${token.role.replace(/-/g, " ")} colour`;
  const name = token.name ?? `the ${what}`;
  const la = hexToOklch(a.value).L;
  const lb = hexToOklch(b.value).L;
  const tone = (self: number, other: number) => (Math.abs(self - other) < 0.03 ? "" : self > other ? "lighter" : "darker");
  const optA = option("A", a, total, colorTitle(a, tone(la, lb)));
  const optB = option("B", b, total, colorTitle(b, tone(lb, la)));
  const de = deltaE00(a.value, b.value).toFixed(1);
  return {
    id: questionId(token.path, a.value, b.value),
    kind: "color",
    token_path: token.path,
    title: `Which ${what} is right?`,
    spoken:
      `Your sources show two versions of ${name}. Option A is the ${tone(la, lb) || "first"} one, ${where(a)}. ` +
      `Option B is the ${tone(lb, la) || "second"} one, ${where(b)}. Which one is right, A or B?`,
    reason:
      a.declared && b.declared
        ? `Asking because both ${a.value} (${pct(a.score / total)} of the weighted evidence, ${inOrOn(sourcesPhrase(a))}) and ${b.value} (${pct(b.score / total)}, ${inOrOn(sourcesPhrase(b))}) are declared in writing; they are ${de} ΔE00 apart.`
        : `Asking because ${a.value} ${a.declared ? `is declared${a.label ? ` as "${a.label}"` : ""}` : "leads"} (${pct(a.score / total)} of the weighted evidence) but ${b.value} is used ${inOrOn(sourcesPhrase(b))} (${pct(b.score / total)}); they are ${de} ΔE00 apart, and ${why}.`,
    options: [optA, optB],
    status: "open",
  };
}

function fontQuestion(token: Token, role: string, a: Cluster, b: Cluster, total: number, why: string): Question {
  const what = role === "heading" ? "headings" : "body text";
  return {
    id: questionId(token.path, a.value, b.value),
    kind: "font",
    token_path: token.path,
    title: `Which typeface is right for ${what}?`,
    spoken: `For ${what} I found two typefaces. Option A is ${a.value}, ${where(a)}. Option B is ${b.value}, ${where(b)}. Which one is right, A or B?`,
    reason:
      a.declared && b.declared
        ? `Asking because both ${a.value} (${pct(a.score / total)} of the weighted evidence) and ${b.value} (${pct(b.score / total)}) are declared for ${what}, ${inOrOn(sourcesPhrase(a))}. If each has its own job, answer "both".`
        : `Asking because ${a.value} ${a.declared ? "is declared" : "leads"} (${pct(a.score / total)} of the weighted evidence) but ${what} ${inOrOn(sourcesPhrase(b))} ${b.names.size === 1 && !/^pages /.test(sourcesPhrase(b)) ? "is" : "are"} set in ${b.value} (${pct(b.score / total)}), and ${why}.`,
    options: [option("A", a, total, a.value), option("B", b, total, b.value)],
    status: "open",
  };
}

function option(key: "A" | "B", c: Cluster, total: number, title: string): QuestionOption {
  return {
    key,
    value: c.value,
    title,
    detail: `${c.declared ? "Declared in writing" + (c.label ? ` as “${c.label}”` : "") + " · " : ""}seen in ${seenIn(c)}`,
    sample: c.sample || undefined,
    share: round(c.score / (total || 1)),
    declared: c.declared,
  };
}

/** One source: its pages. Several sources: their names. */
function seenIn(c: Cluster): string {
  const items = c.names.size === 1 ? [...c.sources] : [...c.names];
  return `${items.slice(0, 3).join(", ")}${items.length > 3 ? ` and ${items.length - 3} more` : ""}`;
}
const colorTitle = (c: Cluster, tone: string) => `${c.value}${tone ? ` · ${tone}` : ""}`;
const inOrOn = (phrase: string) => `${/^pages? \d/.test(phrase) ? "on" : "in"} ${phrase}`;
const where = (c: Cluster) => `${c.declared ? "declared in writing and " : ""}seen ${inOrOn(sourcesPhrase(c, true))}`;
/** "page 2", "brand.telli.com/colors", "3 sources, among them your SaaS agreement". */
function sourcesPhrase(c: Cluster, spoken = false): string {
  // read aloud, "telli-terms-of-service-en.pdf" becomes "telli terms of service en"
  const names = [...c.names].map((n) => (spoken && /\.pdf$/i.test(n) ? n.replace(/\.pdf$/i, "").replace(/[-_]+/g, " ") : n));
  if (names.length === 1) {
    const pages = [...c.sources].map((s) => s.match(/p\.(\d+)$/)?.[1]).filter(Boolean);
    if (!pages.length) return names[0];
    return pages.length === 1 ? `page ${pages[0]}` : `pages ${pages.slice(0, 4).join(", ")}${pages.length > 4 ? " and more" : ""}`;
  }
  return `${names.length} sources, among them ${names[0]}`;
}

function nameFromLabel(label: string): string {
  return label.replace(/\(.*?\)/g, "").replace(/[:\-–]+$/, "").trim();
}
const questionId = (path: string, a: string, b: string) => `q_${path}_${[a, b].sort().join("_")}`.replace(/[^A-Za-z0-9_.]/g, "").toLowerCase();
const sum = (cs: Cluster[]) => cs.reduce((s, c) => s + c.score, 0);
const pct = (v: number) => `${Math.round(v * 100)} %`;
function round(v: number, digits = 4): number {
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}
