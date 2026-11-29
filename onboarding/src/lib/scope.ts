// Where a source applies: which audience, channel and language it was made for, when, and with what.
// Pure code: it reads the address, the file name, the text and the file's own metadata, and names a tag only
// where a word or pattern says so. No signal, no tag. It never returns an author name.

import hints from "../../data/context-hints.json";

export type ScopeAxis = "unit" | "audience" | "channel" | "locale";
export type Scope = { unit?: string; audience?: string; channel?: string; locale?: string };
export type ScopeReason = string;
export type SourceMeta = { producer?: string; creator?: string; application?: string; date?: string; lang?: string };
export type TagInput = {
  address?: string;
  name: string;
  text?: string[];
  kind?: "pdf" | "web" | "office" | "social";
  pages?: number;
  meta?: SourceMeta;
};
export type Tagged = { scope: Scope; why: Partial<Record<ScopeAxis, ScopeReason>>; source_date?: string; made_with?: string };

const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
const fold = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

function parts(address?: string): { host: string; labels: string[]; path: string[] } | null {
  if (!address) return null;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(address) ? address : `https://${address}`);
    return { host: u.hostname.toLowerCase(), labels: u.hostname.toLowerCase().split("."), path: u.pathname.toLowerCase().split("/").filter(Boolean) };
  } catch {
    return null;
  }
}

function matchWord(groups: Record<string, string[]>, tokens: string[]): { key: string; word: string } | null {
  for (const [key, list] of Object.entries(groups)) for (const w of list) if (tokens.includes(fold(w))) return { key, word: w };
  return null;
}

// The opening text is only trusted for multi-word cues ("press release"): single everyday words
// ("media", "system", "digital") say nothing about who a document is for.
function matchPhrase(groups: Record<string, string[]>, tokens: string[]): { key: string; word: string } | null {
  const joined = ` ${tokens.join(" ")} `;
  for (const [key, list] of Object.entries(groups)) for (const w of list) if (joined.includes(` ${words(w).join(" ")} `)) return { key, word: w };
  return null;
}

export function tagSource(input: TagInput): Tagged {
  const scope: Scope = {};
  const why: Partial<Record<ScopeAxis, ScopeReason>> = {};
  const a = parts(input.address);
  const text = (input.text ?? []).join(" ").slice(0, 4000);

  // audience and channel: the address first (strongest), then the file name, then the opening of the text
  const sites: { tokens: string[]; reason: (w: string) => string; phrases?: boolean }[] = [];
  if (a) {
    // the registrable part of the host is the company's name, not a hint: look at subdomains only
    const sub = a.labels.slice(0, Math.max(0, a.labels.length - 2)).flatMap((l) => words(l));
    sites.push({ tokens: sub, reason: (w) => `the address is ${a.host} ("${w}")` });
    sites.push({ tokens: a.path.flatMap(words), reason: (w) => `the address path has "${w}"` });
  }
  sites.push({ tokens: words(input.name), reason: (w) => `the file name has "${w}"` });
  sites.push({ tokens: words(text.slice(0, 400)), reason: (w) => `the first lines say "${w}"`, phrases: true });
  for (const s of sites) {
    if (!scope.audience) {
      const m = s.phrases ? matchPhrase(hints.text_cues.audience, s.tokens) : matchWord(hints.audience, s.tokens);
      if (m) {
        scope.audience = m.key;
        why.audience = s.reason(m.word);
      }
    }
    if (!scope.channel) {
      const m = s.phrases ? matchPhrase(hints.text_cues.channel, s.tokens) : matchWord(hints.channel, s.tokens);
      if (m) {
        scope.channel = m.key;
        why.channel = s.reason(m.word);
      }
    }
  }
  if (!scope.channel && input.kind === "office") {
    scope.channel = "office";
    why.channel = "it is a PowerPoint or Word file";
  }

  // locale: html lang, then a subdomain or path code, then the file name
  const codes = new Set(hints.locale.codes);
  const lang = input.meta?.lang?.toLowerCase().match(/^[a-z]{2}/)?.[0];
  if (lang && codes.has(lang)) {
    scope.locale = lang;
    why.locale = `the page says its language is ${lang}`;
  }
  if (!scope.locale && a) {
    const sub = a.labels.slice(0, Math.max(0, a.labels.length - 2)).find((l) => codes.has(l));
    const seg = a.path.map((p) => p.split(/[-_]/)[0]).find((p) => codes.has(p) && p.length === 2) ;
    const hit = sub ?? seg;
    if (hit) {
      scope.locale = hit;
      why.locale = sub ? `the address starts with ${sub}.` : `the address path has /${hit}/`;
    }
  }
  if (!scope.locale) {
    const t = words(input.name);
    const w = t.find((x) => x in hints.locale.words);
    const c = t.find((x) => x.length === 2 && codes.has(x));
    const hit = w ? (hints.locale.words as Record<string, string>)[w] : c;
    if (hit) {
      scope.locale = hit;
      why.locale = `the file name has "${w ?? c}"`;
    }
  }

  const out: Tagged = { scope, why };

  // date: metadata, then a year or month in the file name, then the text
  const meta = input.meta;
  const fromMeta = meta?.date?.match(/(?:D:)?((?:19|20)\d{2})[-:]?(\d{2})?/);
  const fromName = input.name.match(/(?:^|[^0-9])(?<![0-9xX])((?:19|20)\d{2})(?:[-_.](0[1-9]|1[0-2]))?(?![0-9xXpP])/);
  const fromText = text.match(/(?:©|copyright|stand|version|as of|edition)\D{0,12}((?:19|20)\d{2})/i);
  const pick = fromMeta ?? fromName ?? fromText;
  if (pick) out.source_date = pick[2] && /^(0[1-9]|1[0-2])$/.test(pick[2]) ? `${pick[1]}-${pick[2]}` : pick[1];

  const made = [meta?.producer, meta?.creator, meta?.application].map((s) => s?.replace(/\s+/g, " ").trim()).filter((s): s is string => !!s && s.length < 80);
  if (made.length) out.made_with = made[0];
  return out;
}

/** The Producer, Creator and CreationDate that a PDF names in its info dictionary (plain text scan; no author). */
export function pdfMeta(latin1: string): SourceMeta {
  const grab = (key: string) => {
    const m = latin1.match(new RegExp(`/${key}\\s*\\(([^)]{1,120})\\)`));
    return m ? m[1] : undefined;
  };
  const date = grab("CreationDate");
  return { producer: grab("Producer"), creator: grab("Creator"), date: date?.startsWith("D:") ? date.slice(2) : date };
}

// ---------------------------------------------------------------------------------------------- units
// A unit (DB Cargo) is proposed only where two different kinds of signal agree: a legal-entity string on the
// first pages ("DB Cargo AG") and the same name in the file name. Once a unit is proposed, a further source joins it
// on one signal (its name in the file name). A name that is only the company itself is not a unit.

const LEGAL_FORMS = "AG|GmbH|SE|KG|UG|Ltd|LLC|Inc|PLC|S\\.A\\.|B\\.V\\.|N\\.V\\.|AB|A/S|Oy|SAS|SARL|S\\.r\\.l\\.";
const ENTITY = new RegExp(`((?:[A-ZÄÖÜ][\\wÄÖÜäöüß&-]*\\s+){1,5})(?:${LEGAL_FORMS})(?![\\wÄÖÜäöüß])`, "g");

export type UnitInput = { id: string; name: string; text?: string[]; scope?: Scope };
export type UnitFound = { unit: string; why: string };

function hasRun(tokens: string[], run: string[]): boolean {
  if (!run.length) return false;
  for (let i = 0; i + run.length <= tokens.length; i++) if (run.every((w, j) => tokens[i + j] === w)) return true;
  return false;
}

/** Which sources belong to a unit of the company, by id. Pure: the names of the sources and the first pages of their text. */
export function findUnits(files: UnitInput[], company?: string): Map<string, UnitFound> {
  const own = words(company ?? "").join(" ");
  const units = new Map<string, { name: string; tokens: string[] }>();
  const out = new Map<string, UnitFound>();
  for (const f of files) {
    const nameTokens = words(f.name);
    const first = (f.text ?? []).slice(0, 2).join("\n").slice(0, 6000);
    for (const m of first.matchAll(ENTITY)) {
      const caps = m[1].trim().split(/\s+/);
      for (let n = caps.length; n >= 2; n--) {
        const run = caps.slice(caps.length - n);
        const tokens = run.flatMap(words);
        if (tokens.join(" ") === own || !hasRun(nameTokens, tokens)) continue;
        const id = tokens.join("-");
        if (!units.has(id)) units.set(id, { name: run.join(" "), tokens });
        out.set(f.id, { unit: run.join(" "), why: `the first pages name "${run.join(" ")}" and so does the file name` });
        break;
      }
    }
  }
  for (const f of files) {
    if (out.has(f.id)) continue;
    const nameTokens = words(f.name);
    for (const u of units.values())
      if (hasRun(nameTokens, u.tokens)) {
        out.set(f.id, { unit: u.name, why: `the file name has "${u.name}"` });
        break;
      }
  }
  return out;
}

type TaggedFile = {
  id: string;
  name: string;
  scope?: Scope;
  scope_why?: Partial<Record<ScopeAxis, ScopeReason>>;
};

/** Puts the unit tag on the sources that belong to one. A tag already there is left alone. Returns true when something changed. */
export function applyUnits(files: TaggedFile[], text: Map<string, string[]>, company?: string): boolean {
  let changed = false;
  const found = findUnits(files.map((f) => ({ id: f.id, name: f.name, text: text.get(f.id) })), company);
  for (const f of files) {
    const u = found.get(f.id);
    if (!u || f.scope?.unit) continue;
    f.scope = { ...f.scope, unit: u.unit };
    f.scope_why = { ...f.scope_why, unit: u.why };
    changed = true;
  }
  return changed;
}

// ---------------------------------------------------------------------------------------------- labels

const LANGUAGES: Record<string, string> = { de: "German", en: "English", fr: "French", es: "Spanish", it: "Italian", nl: "Dutch", pt: "Portuguese", sv: "Swedish", da: "Danish", pl: "Polish", ja: "Japanese", zh: "Chinese" };
const AUDIENCE_LABEL: Record<string, string> = { press: "for press", investors: "for investors", careers: "for candidates", candidates: "for candidates" };
const CHANNEL_LABEL: Record<string, string> = { office: "office file", system: "app or system", print: "print", web: "web" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type LabelFile = { scope?: Scope; source_date?: string; made_with?: string };

/** The small labels under a source, in plain English: unit, language, audience, kind of document, date. Empty when nothing is known. */
export function sourceLabels(f: LabelFile): string[] {
  const s = f.scope ?? {};
  const out: string[] = [];
  if (s.unit) out.push(s.unit);
  if (s.locale) out.push(LANGUAGES[s.locale] ?? s.locale);
  if (s.audience) out.push(AUDIENCE_LABEL[s.audience] ?? s.audience);
  if (s.channel) out.push(CHANNEL_LABEL[s.channel] ?? s.channel);
  else if (f.made_with && /indesign|illustrator|quark|affinity publisher/i.test(f.made_with)) out.push("designed document");
  if (f.source_date) {
    const m = f.source_date.match(/^(\d{4})(?:-(\d{2}))?$/);
    out.push(m ? (m[2] ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : m[1]) : f.source_date);
  }
  return out;
}

/**
 * Whether the labels are worth showing. A small company never sees them: only when a unit was found, or a second
 * audience or a second language has at least two sources. A channel alone never counts: nearly every company has
 * a website and a PDF.
 */
export function contextsVisible(session: { files: { scope?: Scope }[] }): boolean {
  const files = session.files;
  if (files.some((f) => f.scope?.unit)) return true;
  const tally = (axis: "audience" | "locale") => {
    const n = new Map<string, number>();
    for (const f of files) {
      const v = f.scope?.[axis];
      if (v) n.set(v, (n.get(v) ?? 0) + 1);
    }
    return n;
  };
  if ([...tally("audience").values()].some((c) => c >= 2)) return true;
  const loc = [...tally("locale").values()].sort((a, b) => b - a);
  return loc.length >= 2 && loc[1] >= 2;
}

/** What the exports say about where a source applies: only the parts that are known, so a source with no tag adds nothing. */
export function sourceTags(f: { scope?: Scope; scope_why?: Partial<Record<ScopeAxis, ScopeReason>>; source_date?: string; made_with?: string }) {
  return {
    ...(f.scope && Object.keys(f.scope).length ? { scope: f.scope, scope_why: f.scope_why ?? {} } : {}),
    ...(f.source_date ? { source_date: f.source_date } : {}),
    ...(f.made_with ? { made_with: f.made_with } : {}),
  };
}
