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

export function tagSource(input: TagInput): Tagged {
  const scope: Scope = {};
  const why: Partial<Record<ScopeAxis, ScopeReason>> = {};
  const a = parts(input.address);
  const text = (input.text ?? []).join(" ").slice(0, 4000);

  // audience and channel: the address first (strongest), then the file name, then the opening of the text
  const sites: { tokens: string[]; reason: (w: string) => string }[] = [];
  if (a) {
    // the registrable part of the host is the company's name, not a hint: look at subdomains only
    const sub = a.labels.slice(0, Math.max(0, a.labels.length - 2)).flatMap((l) => words(l));
    sites.push({ tokens: sub, reason: (w) => `the address is ${a.host} ("${w}")` });
    sites.push({ tokens: a.path.flatMap(words), reason: (w) => `the address path has "${w}"` });
  }
  sites.push({ tokens: words(input.name), reason: (w) => `the file name has "${w}"` });
  sites.push({ tokens: words(text.slice(0, 400)), reason: (w) => `the first lines say "${w}"` });
  for (const s of sites) {
    if (!scope.audience) {
      const m = matchWord(hints.audience, s.tokens);
      if (m) {
        scope.audience = m.key;
        why.audience = s.reason(m.word);
      }
    }
    if (!scope.channel) {
      const m = matchWord(hints.channel, s.tokens);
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
  const fromName = input.name.match(/(?:^|[^0-9])((?:19|20)\d{2})(?:[-_.](0[1-9]|1[0-2]))?(?![0-9])/);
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
