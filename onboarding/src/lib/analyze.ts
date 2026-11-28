// From measurements to evidence, tokens and "which one is right?" questions.
//
// This is a first, simplified version of BUILD_PLAN §5:
//   score(candidate) = D × Σ_rows  A × P × role weight
//     D declaredness  1.5 if a source names the value in writing, else 1.0
//     A authority     0.9 brand guideline, 0.5 website (computed styles), 0.4 any other document
//     P salience      share of the page (shape area, or estimated text area)
//     N noise         0.8 for the styling of a brand guide itself: a value the guide uses for its own
//                     layout but never names (a portal's UI font) is not evidence of brand usage
//   A source counts once however many pages it has. Recency is not scored yet (uploads carry no reliable date).
//
// Decision per role:
//   two candidates ≥ 0.25 each                         → conflict → question      (plan)
//   declared value is not the most-used one            → conflict → question      (plan)
//   rival ≥ 0.10 while < 3 independent sources back it → question  (our assumption: with thin
//                                                         evidence we cannot tell drift from intent)
//   rival ≥ 0.10 and no source uses both values        → question  (the sources disagree with each
//                                                         other; one long document must not outvote the rest)
//   rival < 0.05 from one source                       → accident, kept as evidence, never asked
//   otherwise                                          → derived
// Colours merge at ΔE00 < 2, count as near variants at < 5, and compete inside one hue family.
// A typeface seen under a shorter name ("Diatype") counts for the declared name that contains it ("ABC Diatype").

import { deltaE00, hexToOklch, hueDistance, isNeutral } from "./color";
import type { Measurement } from "./measure";
import type { Candidate, Evidence, PageLabel, Question, QuestionOption, Session, SourceFile, Token } from "./types";

const ROLE_WEIGHT: Record<string, number> = { heading: 1.0, fill: 0.8, body: 0.6, background: 0.4, divider: 0.2 };
const AUTHORITY: Record<string, number> = { "brand-guideline": 0.9, website: 0.5 };
const AUTHORITY_DOCUMENT = 0.4;
const D_DECLARED = 1.5;
const GUIDE_STYLING_NOISE = 0.8;
const CONFLICT_SHARE = 0.25;
const THIN_EVIDENCE_SHARE = 0.1;
const ACCIDENT_SHARE = 0.05;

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
        location: web ? "web page" : `p.${page}`,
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
      push({ ...base(c.page), kind: "color", role: c.role, salience: round(c.area / pageArea(c.page)), raw_value: c.value, sample: c.sample, detail: `text, up to ${c.size} ${unit}`, extractor: web ? "computed" : "mupdf", declared: false });
    for (const f of fontAgg.values())
      push({ ...base(f.page), kind: "font", role: f.role, salience: round(f.area / pageArea(f.page)), raw_value: f.value, sample: f.sample, detail: `${f.style}, up to ${f.size} ${unit}`, extractor: web ? "computed" : "mupdf", declared: false });
    for (const f of m.fills)
      push({
        ...base(f.page), kind: "color", role: f.thin ? "divider" : f.background ? "background" : "fill", salience: round(f.area / pageArea(f.page)), raw_value: f.color,
        detail: f.thin ? "thin line" : f.background ? "large background" : web ? "background of an element" : "filled shape", extractor: web ? "computed" : "mupdf", declared: false,
      });
    for (const d of m.declared)
      if (d.kind !== "statement")
        push({ ...base(d.page), kind: d.kind, role: d.role_hint || "declared", salience: 0, raw_value: d.value, detail: d.label, extractor: "regex", declared: true });
    // picture pages: colours counted in the pixels (flat areas and the colour of the text)
    for (const c of m.pixels ?? [])
      push({
        ...base(c.page), kind: "color", role: c.role === "text" ? "body" : c.role, salience: c.share, raw_value: c.color,
        detail: c.role === "text" ? "text colour, counted in the pixels of a picture page" : c.role === "background" ? "page background, counted in the pixels" : "flat area, counted in the pixels",
        extractor: "pixels", declared: false, approx: true,
      });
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
  value, raw: 0, score: 0, declared: false, firstDeclared: Infinity, label: "", role_hint: "", evidence: [], files: new Set(), sources: new Set(), names: new Set(), types: new Set(), variants: new Set(), sample: "", detail: "",
});

function addRow(c: Cluster, e: Evidence, position: number) {
  const w = (e.salience * (ROLE_WEIGHT[e.role] ?? 0) * (1 - (e.noise ?? 0))) / (e.source_pages ?? 1);
  c.raw += w;
  c.score += w * e.authority;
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
    if (!c.role_hint && e.role !== "declared") c.role_hint = e.role;
  }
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

type Decision = { status: Token["status"]; top: Cluster; rival?: Cluster; why?: string };

function decide(cands: Cluster[], nFiles: number): Decision {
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
    if (share >= ACCIDENT_SHARE)
      return {
        status: "conflict",
        top: declared,
        rival: mostUsed,
        why: mostUsed.declared ? "both are declared in writing, and the other one is used more" : "the declared value is not the one your documents use most",
      };
  }
  const share = rival.score / total;
  if (share >= CONFLICT_SHARE)
    return { status: "conflict", top, rival, why: top.declared && rival.declared ? "both are declared in writing" : "two values each carry a large share of the evidence" };
  if (share >= THIN_EVIDENCE_SHARE && nFiles < 3)
    return { status: "question", top, rival, why: `fewer than 3 independent sources, so ${nFiles === 1 ? "one file" : nFiles + " sources"} cannot settle it` };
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
  const nFiles = files.length;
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
  const chromatic = colorRows.filter((e) => !isNeutral(e.raw_value));
  const neutral = colorRows.filter((e) => isNeutral(e.raw_value));

  // merge at ΔE00 < 2; a declared hex is the representative of its cluster
  const order = [...new Set([...chromatic.filter((e) => e.declared), ...chromatic].map((e) => e.raw_value))];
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
  for (const c of [...clusters].sort((a, b) => Number(b.declared) - Number(a.declared) || a.firstDeclared - b.firstDeclared || b.score - a.score)) {
    const fam = families.find((f) => !(c.declared && f[0].declared) && hueDistance(f[0].value, c.value) < 25 && deltaE00(f[0].value, c.value) < 40);
    if (fam) fam.push(c);
    else families.push([c]);
  }
  const totalChromatic = clusters.reduce((s, c) => s + c.score, 0) || 1;
  const famDeclared = (f: Cluster[]) => Math.min(...f.map((c) => c.firstDeclared));
  // Declared colours take their names in the order the source lists them; the rest follow by weight.
  families.sort((a, b) => famDeclared(a) - famDeclared(b) || sum(b) - sum(a));
  const reserved = new Set(clusters.map((c) => c.role_hint).filter(Boolean));
  const usedRoles = new Set<string>();

  for (const fam of families) {
    // fold near variants (ΔE00 < 5) into the stronger neighbour
    const cands: Cluster[] = [];
    for (const c of [...fam].sort((a, b) => Number(b.declared) - Number(a.declared) || b.score - a.score)) {
      const near = cands.find((k) => deltaE00(k.value, c.value) < 5 && !(k.declared && c.declared));
      if (near) merge(near, c);
      else cands.push(c);
    }
    const famTotal = cands.reduce((s, c) => s + c.score, 0) || 1;
    const anyDeclared = cands.some((c) => c.declared);
    const isStray = !anyDeclared && famTotal / totalChromatic < ACCIDENT_SHARE && new Set(cands.flatMap((c) => [...c.files])).size <= 1;
    const d = decide(cands, nFiles);

    // role name: the role word next to the first declared colour ("primary"), else the colour's own name, else by rank
    const lead = cands.find((c) => c.declared) ?? d.top;
    let role: string;
    if (isStray) role = `stray-${tokens.filter((t) => t.status === "accident").length + 1}`;
    else if (lead.role_hint && !usedRoles.has(lead.role_hint)) role = lead.role_hint;
    else if (lead.declared && nameFromLabel(lead.label)) role = slug(nameFromLabel(lead.label));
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
  const dark = (hex: string) => hexToOklch(hex).L < 0.62;
  const textUse = neutral.filter((e) => !e.declared && (e.role === "body" || e.role === "heading") && dark(e.raw_value));
  const textClusters = neutralClusters(textUse);
  for (const e of declaredNeutral.filter((x) => dark(x.raw_value))) {
    const c = textClusters.find((k) => deltaE00(k.value, e.raw_value) < 2);
    if (c) {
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
    const d = decide(cands, nFiles);
    usedPaths.add("color.text");
    const token: Token = {
      path: "color.text", $type: "color", value: d.top.value, name: nameFromLabel(d.top.label) || undefined, role: "text", context: "screen-light",
      status: d.status, confidence: round(d.top.score / (total || 1)) || (d.top.declared ? 1 : 0), declared: d.top.declared,
      score_breakdown: cands.sort((a, b) => b.score - a.score).slice(0, 4).map((c) => toCandidate(c, total)), evidence: d.top.evidence,
    };
    tokens.push(token);
    if (d.rival && d.rival.score / (total || 1) >= ACCIDENT_SHARE) questions.push(colorQuestion(token, d.top, d.rival, total, d.why ?? ""));
    else token.status = "derived";
  }

  // background and surface: declared as such, else the light neutrals that cover the most area
  const light = (hex: string) => hexToOklch(hex).L >= 0.9;
  const declaredBg = declaredNeutral.find((e) => e.role === "background");
  const bgUse = neutralClusters(neutral.filter((e) => !e.declared && (e.role === "background" || e.role === "fill") && light(e.raw_value)));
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
      path: "color.background", $type: "color", value: c.value, name: nameFromLabel(c.label) || undefined, role: "background", context: "screen-light",
      status: "derived", confidence: declaredBg ? 1 : round(c.score / bgTotal), declared: c.declared,
      score_breakdown: (bgUse.length ? bgUse : [c]).slice(0, 4).map((x) => toCandidate(x, bgTotal)), evidence: c.evidence,
    });
    const surface = bgUse.find((x) => x !== c && x.score / bgTotal >= 0.05);
    if (surface) {
      surface.evidence.forEach((id) => claimed.add(id));
      usedPaths.add("color.surface");
      tokens.push({
        path: "color.surface", $type: "color", value: surface.value, name: nameFromLabel(surface.label) || undefined, role: "surface", context: "screen-light",
        status: "derived", confidence: round(surface.score / bgTotal), declared: surface.declared, score_breakdown: [toCandidate(surface, bgTotal)], evidence: surface.evidence,
      });
    }
  }
  // the rest of a declared neutral palette keeps its own names
  for (const e of declaredNeutral) {
    if (claimed.has(e.id) || tokens.some((t) => t.$type === "color" && deltaE00(t.value, e.raw_value) < 1.2 && isNeutral(t.value))) continue;
    const name = nameFromLabel(e.detail ?? "");
    if (!name) continue;
    tokens.push({
      path: uniquePath(`color.${slug(name)}`), $type: "color", value: e.raw_value, name, role: slug(name), context: "screen-light",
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
    const d = decide(cands, nFiles);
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
  for (const q of questions) {
    const old = previous.questions.find((p) => p.id === q.id);
    if (old && old.status !== "open") Object.assign(q, { status: old.status, answer: old.answer });
  }
  for (const t of tokens) {
    const old = previous.tokens.find((p) => p.path === t.path && (p.status === "confirmed" || p.status === "flexible"));
    const q = questions.find((x) => x.token_path === t.path);
    if (old && (!q || q.status !== "open")) Object.assign(t, { value: old.value, status: old.status, confidence: old.confidence, confirmed_by: old.confirmed_by, confirmed_at: old.confirmed_at });
  }
  return { evidence, tokens, questions };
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
