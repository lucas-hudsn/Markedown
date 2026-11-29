// Why two sources disagree, said in plain words. For every A/B question it finds the sources behind each side
// (through the stored candidates and evidence rows), reads their tags (unit, audience, channel, language, date)
// and gives one verdict: the sides belong to different contexts, one side is newer, both, or neither.
// Pure code, no model, nothing here changes a value or the scoring: it only adds a sentence and a verdict.

import type { Candidate, Evidence, Question, Session, SourceFile } from "./types";
import type { Scope, ScopeAxis } from "./scope";

type Context = NonNullable<Question["context"]>;
type Side = { files: SourceFile[]; declaredInGuide: boolean };

const AXES: ScopeAxis[] = ["unit", "audience", "channel", "locale"];
// values that sit under one parent: a Word file and a system print are both "documents"
const PARENT: Record<string, string> = { office: "document", system: "document" };
const LANGUAGES: Record<string, string> = { de: "German", en: "English", fr: "French", es: "Spanish", it: "Italian", nl: "Dutch", pt: "Portuguese", sv: "Swedish", da: "Danish", pl: "Polish", ja: "Japanese", zh: "Chinese" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const hostOf = (f: SourceFile) => {
  if (f.kind === "web" && f.url) {
    try {
      return new URL(/^[a-z]+:\/\//i.test(f.url) ? f.url : `https://${f.url}`).hostname.replace(/^www\./, "");
    } catch {}
  }
  return undefined;
};
/** Pages of one website are one source, as the analysis counts them. */
const originOf = (f: SourceFile) => hostOf(f) ?? f.id;

function independent(files: SourceFile[]): SourceFile[] {
  const seen = new Map<string, SourceFile>();
  for (const f of files) if (!seen.has(originOf(f))) seen.set(originOf(f), f);
  return [...seen.values()];
}

/** "2024-03" as a month number; a bare year is the whole year, so it covers January to December. */
function span(date?: string): [number, number] | null {
  const m = date?.match(/^(\d{4})(?:-(\d{2}))?$/);
  if (!m) return null;
  const y = Number(m[1]) * 12;
  return m[2] ? [y + Number(m[2]) - 1, y + Number(m[2]) - 1] : [y, y + 11];
}
const fmtDate = (d: string) => {
  const m = d.match(/^(\d{4})(?:-(\d{2}))?$/);
  return m ? (m[2] ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : m[1]) : d;
};

function dateRange(files: SourceFile[]): { from: string; to: string; lo: number; hi: number; undated: number } | null {
  const dated = files.filter((f) => span(f.source_date));
  if (!dated.length) return null;
  const sorted = [...dated].sort((a, b) => span(a.source_date)![0] - span(b.source_date)![0]);
  const newest = [...dated].sort((a, b) => span(b.source_date)![1] - span(a.source_date)![1])[0];
  return {
    from: sorted[0].source_date!,
    to: newest.source_date!,
    lo: span(sorted[0].source_date)![0],
    hi: span(newest.source_date)![1],
    undated: files.length - dated.length,
  };
}

function sideOf(cand: Candidate | undefined, evidence: Map<string, Evidence>, files: Map<string, SourceFile>): Side | null {
  if (!cand) return null;
  const rows = cand.evidence.map((id) => evidence.get(id)).filter((e): e is Evidence => !!e);
  const found = new Map<string, SourceFile>();
  for (const e of rows) {
    const f = files.get(e.source_ref);
    if (f) found.set(f.id, f);
  }
  if (!found.size) return null;
  return { files: [...found.values()], declaredInGuide: rows.some((e) => e.declared && e.source_doc_type === "brand-guideline") };
}

const find = (cands: Candidate[], value: string) => cands.find((c) => c.value === value) ?? cands.find((c) => c.variants.includes(value));

// ------------------------------------------------------------------------------------------- the tests

type Confined = { axis: ScopeAxis; values: string[]; exceptions: SourceFile[] };

/**
 * The one value (or the sibling values of one parent) a side is confined to on an axis, when the side has
 * enough independent sources, or a brand guide states it. A source with another known tag breaks the pattern;
 * a source with no tag on that axis is tolerated once, in a side of three or more sources.
 */
function confinedTo(side: Side, other: Side, axis: ScopeAxis): Confined | null {
  const sources = independent(side.files);
  const known = sources.filter((f) => f.scope?.[axis]);
  const unknown = sources.filter((f) => !f.scope?.[axis]);
  if (!known.length) return null;
  const values = [...new Set(known.map((f) => f.scope![axis]!))];
  if (values.length > 1 && new Set(values.map((v) => PARENT[v] ?? v)).size > 1) return null;
  if (sources.length < 2 && !side.declaredInGuide) return null;
  if (unknown.length > 1 || (unknown.length === 1 && sources.length < 3)) return null;
  // no source of the other side carries one of these values (a source on both sides counts for both)
  if (other.files.some((f) => f.scope?.[axis] && values.includes(f.scope[axis]!))) return null;
  return { axis, values, exceptions: unknown };
}

/** Every dated source of one side is newer than every dated source of the other. Undated sources are unknown, never new. */
function newerSide(a: Side, b: Side): "A" | "B" | null {
  const ra = dateRange(a.files);
  const rb = dateRange(b.files);
  if (!ra || !rb) return null;
  if (ra.lo > rb.hi) return "A";
  if (rb.lo > ra.hi) return "B";
  return null;
}

// ----------------------------------------------------------------------------------------- the sentences

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const nameOf = (f: SourceFile, spoken: boolean) => {
  const host = hostOf(f);
  if (host) return host;
  return spoken ? f.name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[-_]+/g, " ") : f.name;
};
const listOf = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

function describe(side: Side, spoken: boolean): string {
  const sources = independent(side.files);
  const names = sources.map((f) => nameOf(f, spoken));
  const who = sources.length <= 4 ? listOf(names) : `${plural(sources.length, "source", "sources")}, among them ${listOf(names.slice(0, 3))}`;
  const r = dateRange(sources);
  let when = "";
  if (r) when = r.from === r.to ? ` (${fmtDate(r.from)}${r.undated ? `, ${r.undated} undated` : ""})` : ` (${fmtDate(r.from)} to ${fmtDate(r.to)}${r.undated ? `, ${r.undated} undated` : ""})`;
  return `${who}${when}`;
}

const AUDIENCE_PLURAL: Record<string, string> = { investors: "documents for investors", press: "documents for press", careers: "documents for candidates", candidates: "documents for candidates" };
const CHANNEL_PLURAL: Record<string, string> = { office: "Word and PowerPoint files", system: "documents printed by a system", print: "print pieces", web: "web pages", document: "documents", advert: "adverts", social: "social posts" };
export function contextPhrase(axis: ScopeAxis, values: string[]): string {
  const one = (v: string) => (axis === "unit" ? `${v} documents` : axis === "locale" ? `${LANGUAGES[v] ?? v} documents` : axis === "audience" ? AUDIENCE_PLURAL[v] ?? `documents for ${v}` : CHANNEL_PLURAL[v] ?? v);
  return listOf(values.map(one));
}

function sentences(a: Side, b: Side, extra: string, spoken: boolean): string {
  return `A is used in ${describe(a, spoken)}. B is used in ${describe(b, spoken)}.${extra ? ` ${extra}` : ""}`;
}

// -------------------------------------------------------------------------------------------- the verdict

/** The verdict and the sentence about the two sides for one question. Undefined when the sources behind a side cannot be found. */
export function questionContext(q: Question, session: Pick<Session, "tokens" | "evidence" | "files">): (Context & { spoken: string }) | undefined {
  const token = session.tokens.find((t) => t.path === q.token_path);
  if (!token) return undefined;
  const evidence = new Map(session.evidence.map((e) => [e.id, e]));
  const files = new Map(session.files.map((f) => [f.id, f]));
  const a = sideOf(find(token.score_breakdown, q.options[0].value), evidence, files);
  const b = sideOf(find(token.score_breakdown, q.options[1].value), evidence, files);
  if (!a || !b) return undefined;

  // context: one axis on which a side is confined and the other side never goes
  let found: { confined: Confined; override: "A" | "B"; exceptions: SourceFile[] } | null = null;
  for (const axis of AXES) {
    const ca = confinedTo(a, b, axis);
    const cb = confinedTo(b, a, axis);
    if (!ca && !cb) continue;
    let override: "A" | "B";
    if (ca && cb) override = a.declaredInGuide && !b.declaredInGuide ? "B" : !a.declaredInGuide && b.declaredInGuide ? "A" : "B";
    else override = ca ? "A" : "B";
    const confined = (override === "A" ? ca : cb)!;
    found = { confined, override, exceptions: confined.exceptions };
    break;
  }
  const newer = newerSide(a, b);

  const scopes: Scope[] = found ? found.confined.values.map((v) => ({ [found!.confined.axis]: v })) : [];
  const exceptions = found ? found.exceptions.map((f) => `${nameOf(f, false)} has no tag for this`) : [];
  const phrase = found ? contextPhrase(found.confined.axis, found.confined.values) : "";
  const side = found?.override;
  const extra = (spoken: boolean) => {
    const age = newer ? `${newer} is the newer one.` : "";
    const only = found ? `${side} appears only in ${phrase}.` : "";
    const bits = found && newer ? [only, age.replace("is the newer one", "is also the newer one")] : [only, age];
    return bits.filter(Boolean).join(" ");
  };
  const verdict: Context["verdict"] = found && newer ? "either" : found ? "context" : newer ? "age" : "none";
  return {
    verdict,
    ...(found ? { axis: found.confined.axis, override: found.override, scopes } : {}),
    says: sentences(a, b, extra(false), false),
    spoken: sentences(a, b, extra(true), true),
    exceptions,
  };
}

/** Puts the verdict and the sentence on every question, and the sentence into what the guide says. Runs after each analysis. */
export function addQuestionContext(session: Pick<Session, "tokens" | "evidence" | "files" | "questions">) {
  for (const q of session.questions) {
    const c = questionContext(q, session);
    if (!c) {
      delete q.context;
      continue;
    }
    const { spoken, ...stored } = c;
    q.context = stored;
    // the guide reads the sentence before it asks; the closing question stays last
    const ask = q.spoken.match(/\s*(Which [^.?]*\?)$/);
    q.spoken = ask ? `${q.spoken.slice(0, ask.index)} ${spoken} ${ask[1]}` : `${q.spoken} ${spoken}`;
  }
}

/** Can this question be answered "each"? Only when the sides were found to belong to different contexts. */
export function offersEach(q: Pick<Question, "context">): boolean {
  const c = q.context;
  return !!c && (c.verdict === "context" || c.verdict === "either") && !!c.override && !!c.axis && !!c.scopes?.length;
}

/** What the third button promises, written out in full before the click. */
export function eachPromise(q: Question): string | null {
  if (!offersEach(q)) return null;
  const c = q.context!;
  const over = q.options[c.override === "A" ? 0 : 1];
  const master = q.options[c.override === "A" ? 1 : 0];
  const values = c.scopes!.map((s) => s[c.axis!]!).filter(Boolean);
  return `${over.value} in ${contextPhrase(c.axis!, values)}, ${master.value} everywhere else`;
}
