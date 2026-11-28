// From measurements to evidence, tokens and "which one is right?" questions.
//
// This is a first, simplified version of BUILD_PLAN §5:
//   score(candidate) = D × Σ_rows  A × P × role weight
//     D declaredness  1.5 if the document names the value in writing, else 1.0
//     A authority     0.9 for a page labelled brand guideline, 0.4 for any other document
//     P salience      share of the page (shape area, or estimated text area)
//   Recency and noise are not scored yet (uploads carry no reliable date).
//
// Decision per role:
//   two candidates ≥ 0.25 each                         → conflict → question      (plan)
//   declared value is not the most-used one            → conflict → question      (plan)
//   rival ≥ 0.10 while < 3 independent files back it   → question  (our assumption: with thin
//                                                         evidence we cannot tell drift from intent)
//   rival < 0.05 from one source                       → accident, kept as evidence, never asked
//   otherwise                                          → derived
// Colours merge at ΔE00 < 2, count as near variants at < 5, and compete inside one hue family.

import { deltaE00, hexToOklch, hueDistance, isNeutral } from "./color";
import type { Measurement } from "./measure";
import type { Candidate, Evidence, PageLabel, Question, QuestionOption, Session, SourceFile, Token } from "./types";

const ROLE_WEIGHT: Record<string, number> = { heading: 1.0, fill: 0.8, body: 0.6, divider: 0.2, declared: 0 };
const AUTHORITY_GUIDELINE = 0.9;
const AUTHORITY_DOCUMENT = 0.4;
const D_DECLARED = 1.5;
const CONFLICT_SHARE = 0.25;
const THIN_EVIDENCE_SHARE = 0.1;
const ACCIDENT_SHARE = 0.05;

export type MeasuredFile = { file: SourceFile; m: Measurement };

function authorityOf(labels: PageLabel[], page: number): number {
  const l = labels.find((x) => x.page === page) ?? labels[0];
  return l?.doc_type === "brand-guideline" ? AUTHORITY_GUIDELINE : AUTHORITY_DOCUMENT;
}

/** One Evidence row per observation (file × page × value × role). */
export function buildEvidence(files: MeasuredFile[]): Evidence[] {
  const rows: Evidence[] = [];
  let n = 0;
  const push = (e: Omit<Evidence, "id">) => rows.push({ id: `ev_${(++n).toString().padStart(3, "0")}`, ...e });

  for (const { file, m } of files) {
    const headingMin = m.body_size * 1.15;
    const base = (page: number) => ({
      source_ref: file.id,
      source_name: file.name,
      location: `p.${page}`,
      page,
      approx: false,
      visible: true,
      authority: authorityOf(file.labels, page),
    });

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
    for (const c of colorAgg.values())
      push({ ...base(c.page), kind: "color", role: c.role, salience: round(c.area / m.page_area[c.page - 1]), raw_value: c.value, sample: c.sample, detail: `text, up to ${c.size} pt`, extractor: "mupdf", declared: false });
    for (const f of fontAgg.values())
      push({ ...base(f.page), kind: "font", role: f.role, salience: round(f.area / m.page_area[f.page - 1]), raw_value: f.value, sample: f.sample, detail: `${f.style}, up to ${f.size} pt`, extractor: "mupdf", declared: false });
    for (const f of m.fills)
      push({ ...base(f.page), kind: "color", role: f.thin ? "divider" : "fill", salience: round(f.area / m.page_area[f.page - 1]), raw_value: f.color, detail: f.thin ? "thin line" : "filled shape", extractor: "mupdf", declared: false });
    for (const d of m.declared)
      push({ ...base(d.page), kind: d.kind, role: d.role_hint || "declared", salience: 0, raw_value: d.value, detail: d.label, extractor: "regex", declared: true });
  }
  return rows;
}

type Cluster = {
  value: string;
  raw: number; // unweighted usage (salience × role weight)
  score: number;
  declared: boolean;
  label: string;
  role_hint: string;
  evidence: string[];
  files: Set<string>;
  sources: Set<string>;
  variants: Set<string>;
  sample: string;
  detail: string;
};

const newCluster = (value: string): Cluster => ({
  value, raw: 0, score: 0, declared: false, label: "", role_hint: "", evidence: [], files: new Set(), sources: new Set(), variants: new Set(), sample: "", detail: "",
});

function addRow(c: Cluster, e: Evidence) {
  const w = e.salience * (ROLE_WEIGHT[e.role] ?? 0.6);
  c.raw += w;
  c.score += w * e.authority;
  c.evidence.push(e.id);
  c.files.add(e.source_ref);
  c.sources.add(`${e.source_name} ${e.location}`);
  if (e.raw_value !== c.value) c.variants.add(e.raw_value);
  if (e.declared) {
    c.declared = true;
    if (!c.label) c.label = e.detail ?? "";
    if (!c.role_hint && e.role !== "declared") c.role_hint = e.role;
  }
  if (e.sample && e.role === "heading" && e.sample.length > c.sample.length) c.sample = e.sample;
  if (e.sample && !c.sample) c.sample = e.sample;
  if (!c.detail && e.detail && !e.declared) c.detail = e.detail;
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
  const share = rival.score / total;
  const mostUsed = [...cands].sort((a, b) => b.raw - a.raw)[0];
  const declared = cands.find((c) => c.declared);
  if (declared && mostUsed !== declared && mostUsed.raw > 0)
    return { status: "conflict", top: declared, rival: mostUsed, why: "the declared value is not the one your documents use most" };
  if (share >= CONFLICT_SHARE) return { status: "conflict", top, rival, why: "two values each carry a large share of the evidence" };
  if (share >= THIN_EVIDENCE_SHARE && nFiles < 3)
    return { status: "question", top, rival, why: `fewer than 3 independent files, so ${nFiles === 1 ? "one file" : nFiles + " files"} cannot settle it` };
  return { status: "derived", top };
}

export function analyze(files: MeasuredFile[], previous: Pick<Session, "tokens" | "questions">): { evidence: Evidence[]; tokens: Token[]; questions: Question[] } {
  const evidence = buildEvidence(files);
  const nFiles = files.length;
  const tokens: Token[] = [];
  const questions: Question[] = [];

  // ---------------------------------------------------------------- colours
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
  for (const e of chromatic) addRow(clusterOf.get(e.raw_value)!, e);
  for (const c of clusters) if (c.declared) c.score *= D_DECLARED;

  // hue families: the rivals for one role
  const families: Cluster[][] = [];
  for (const c of [...clusters].sort((a, b) => Number(b.declared) - Number(a.declared) || b.score - a.score)) {
    const fam = families.find((f) => !(c.declared && f[0].declared) && hueDistance(f[0].value, c.value) < 25 && deltaE00(f[0].value, c.value) < 40);
    if (fam) fam.push(c);
    else families.push([c]);
  }
  const totalChromatic = clusters.reduce((s, c) => s + c.score, 0) || 1;
  // A role name written in the document ("primary", "accent") belongs to that family;
  // undeclared families take the names that are left, strongest first.
  const reserved = new Set(clusters.map((c) => c.role_hint).filter(Boolean));
  const usedRoles = new Set<string>();
  const nextRole = (hint: string) => {
    let role = hint && !usedRoles.has(hint) ? hint : "";
    if (!role) role = ["primary", "accent", "secondary"].find((r) => !usedRoles.has(r) && !reserved.has(r)) ?? `extra-${usedRoles.size + 1}`;
    usedRoles.add(role);
    return role;
  };
  families.sort((a, b) => sum(b) - sum(a));

  for (const fam of families) {
    // fold near variants (ΔE00 < 5) into the stronger neighbour
    const cands: Cluster[] = [];
    for (const c of [...fam].sort((a, b) => Number(b.declared) - Number(a.declared) || b.score - a.score)) {
      const near = cands.find((k) => deltaE00(k.value, c.value) < 5 && !(k.declared && c.declared));
      if (near) {
        near.score += c.score;
        near.raw += c.raw;
        near.evidence.push(...c.evidence);
        c.sources.forEach((s) => near.sources.add(s));
        c.files.forEach((s) => near.files.add(s));
        near.variants.add(c.value);
        c.variants.forEach((v) => near.variants.add(v));
      } else cands.push(c);
    }
    const famTotal = cands.reduce((s, c) => s + c.score, 0) || 1;
    const hinted = cands.find((c) => c.role_hint);
    const isAccidentFamily = !cands.some((c) => c.declared) && famTotal / totalChromatic < ACCIDENT_SHARE && new Set(cands.flatMap((c) => [...c.sources])).size <= 1;
    const d = decide(cands, nFiles);
    const role = isAccidentFamily ? `stray-${tokens.filter((t) => t.status === "accident").length + 1}` : nextRole(hinted?.role_hint ?? "");
    const path = `color.${role}`;
    const breakdown = cands.sort((a, b) => b.score - a.score).map((c) => toCandidate(c, famTotal));
    const token: Token = {
      path,
      $type: "color",
      value: d.top.value,
      name: nameFromLabel(d.top.label) || undefined,
      role,
      context: "screen-light",
      status: isAccidentFamily ? "accident" : d.status,
      confidence: round(d.top.score / famTotal),
      declared: d.top.declared,
      score_breakdown: breakdown,
      evidence: d.top.evidence,
    };
    tokens.push(token);
    if (!isAccidentFamily && d.rival) questions.push(colorQuestion(token, d.top, d.rival, famTotal, d.why ?? ""));
  }

  // neutrals: text colour and background
  const textRows = neutral.filter((e) => (e.role === "body" || e.role === "heading" || (e.declared && e.role === "text")) && hexToOklch(e.raw_value).L < 0.62);
  const textClusters = groupExact(textRows);
  if (textClusters.length) {
    const total = sum(textClusters);
    const top = textClusters.find((c) => c.declared) ?? textClusters[0];
    tokens.push({
      path: "color.text", $type: "color", value: top.value, name: nameFromLabel(top.label) || undefined, role: "text", context: "screen-light",
      status: "derived", confidence: round(top.score / (total || 1)) || (top.declared ? 1 : 0), declared: top.declared,
      score_breakdown: textClusters.slice(0, 4).map((c) => toCandidate(c, total)), evidence: top.evidence,
    });
  }
  const bg = groupExact(neutral.filter((e) => e.declared && e.role === "background"))[0];
  if (bg)
    tokens.push({
      path: "color.background", $type: "color", value: bg.value, name: nameFromLabel(bg.label) || undefined, role: "background", context: "screen-light",
      status: "derived", confidence: 1, declared: true, score_breakdown: [toCandidate(bg, bg.score || 1)], evidence: bg.evidence,
    });

  // ---------------------------------------------------------------- typefaces
  for (const role of ["heading", "body"] as const) {
    const rows = evidence.filter((e) => e.kind === "font" && e.role === role);
    if (!rows.length) continue;
    const cands = groupExact(rows);
    for (const c of cands) if (c.declared) c.score *= D_DECLARED;
    const total = sum(cands);
    const d = decide(cands, nFiles);
    const token: Token = {
      path: `font.${role}`, $type: "fontFamily", value: d.top.value, role, context: "screen-light",
      status: d.status, confidence: round(d.top.score / (total || 1)), declared: d.top.declared,
      score_breakdown: cands.sort((a, b) => b.score - a.score).slice(0, 5).map((c) => toCandidate(c, total)), evidence: d.top.evidence,
    };
    tokens.push(token);
    if (d.rival && d.rival.score / (total || 1) >= ACCIDENT_SHARE) questions.push(fontQuestion(token, role, d.top, d.rival, total, d.why ?? ""));
    else if (d.rival) token.status = "derived";
  }

  // ---------------------------------------------------------------- keep what a human already decided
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

function groupExact(rows: Evidence[]): Cluster[] {
  const map = new Map<string, Cluster>();
  for (const e of rows) {
    const c = map.get(e.raw_value) ?? newCluster(e.raw_value);
    addRow(c, e);
    map.set(e.raw_value, c);
  }
  return [...map.values()].sort((a, b) => b.score - a.score);
}

function colorQuestion(token: Token, a: Cluster, b: Cluster, total: number, why: string): Question {
  const name = token.name ?? `the ${token.role} colour`;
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
    title: `Which ${token.role} colour is right?`,
    spoken:
      `Your files show two versions of ${name}. Option A is the ${tone(la, lb) || "first"} one, ${where(a)}. ` +
      `Option B is the ${tone(lb, la) || "second"} one, ${where(b)}. Which one is right, A or B?`,
    reason: `Asking because ${a.value} ${a.declared ? `is declared${a.label ? ` as "${a.label}"` : ""}` : "leads"} (${pct(a.score / total)} of the weighted evidence) but ${b.value} is used ${whereShort(b)} (${pct(b.score / total)}); they are ${de} ΔE00 apart, and ${why}.`,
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
    reason: `Asking because ${a.value} ${a.declared ? "is declared" : "leads"} (${pct(a.score / total)} of the weighted evidence) but ${what} ${whereShort(b)} are set in ${b.value} (${pct(b.score / total)}), and ${why}.`,
    options: [option("A", a, total, a.value), option("B", b, total, b.value)],
    status: "open",
  };
}

function option(key: "A" | "B", c: Cluster, total: number, title: string): QuestionOption {
  return {
    key,
    value: c.value,
    title,
    detail: `${c.declared ? "Declared in writing" + (c.label ? ` as “${c.label}”` : "") + " · " : ""}seen in ${[...c.sources].slice(0, 3).join(", ")}${c.sources.size > 3 ? " …" : ""}`,
    sample: c.sample || undefined,
    share: round(c.score / (total || 1)),
    declared: c.declared,
  };
}

const colorTitle = (c: Cluster, tone: string) => `${c.value}${tone ? ` · ${tone}` : ""}`;
const where = (c: Cluster) => `${c.declared ? "declared in writing and " : ""}seen on ${humanSources(c)}`;
const whereShort = (c: Cluster) => `on ${humanSources(c)}`;
function humanSources(c: Cluster): string {
  const pages = [...c.sources].map((s) => s.match(/p\.(\d+)$/)?.[1]).filter(Boolean);
  const files = c.files.size;
  const p = pages.length === 1 ? `page ${pages[0]}` : `pages ${pages.slice(0, 4).join(", ")}`;
  return files > 1 ? `${files} files` : p;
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
