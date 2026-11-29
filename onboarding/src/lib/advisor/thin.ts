// Detecting a thin brand, honestly (docs/plans/brand-advisor.md, section 1).
// Pure code, no Node imports, so the page can use it too. Code counts signs in what the session already holds; no
// model is asked. Evidence, not size: a big company whose site could not be read can look thin, and a ten-person
// studio with a brand guide is not thin. Company size changes one sentence of the guide and never opens or closes the offer.

import { isNeutral } from "../color";
import type { Company, Session, SourceFile } from "../types";
import type { ThinReport, ThinSignId } from "./types";

/** Under this many characters of text the sources are too short for a model to read a voice from (about 1,500 tokens). */
export const THIN_TEXT_CHARS = 6000;
/** From this many of the seven signs T3 to T9 the advisor is offered. A first guess: five to ten real runs should move it. */
export const THIN_FROM = 4;

const list = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** Faces every computer or template ships: they say nothing about a brand. */
const SYSTEM_FACE = /^(arial|helvetica|times|calibri|cambria|segoe ui|roboto$|verdana|tahoma|georgia$|trebuchet|lucida|courier|liberation|dejavu|system-ui|ui-|-apple-system|blinkmacsystemfont|sf pro|sans-serif|serif|monospace)/i;
export const isSystemFace =(name: string) => SYSTEM_FACE.test(name.trim().replace(/^["']/, ""));

const typeOf = (f: SourceFile) => f.labels[0]?.doc_type ?? "";
/** All pages of one website are one source (as analyze.ts groups them). */
function originOf(f: SourceFile): string {
  if (f.kind === "web" && f.url) {
    try {
      return new URL(f.url).hostname.replace(/^www\./, "");
    } catch {}
  }
  return f.id;
}
const hasHue = (hex: string) => {
  try {
    return !isNeutral(hex);
  } catch {
    return false;
  }
};

export type ThinOptions = {
  /** Text length of files that are not web pages (a PDF's text), by file id. The session does not hold it. Missing: unknown, so T4 is not counted for that file. */
  textChars?: Record<string, number>;
};

/**
 * Nine signs of a thin brand, read from the session. T1 and T2 are a gate: with a brand guide, or with values stated in
 * writing, the normal path has what it needs. Then T3 to T9 are counted.
 */
export function thinBrand(session: Pick<Session, "files" | "tokens" | "voice" | "rules" | "company">, opts: ThinOptions = {}): ThinReport {
  const files = session.files;
  const tokens = session.tokens.filter((t) => t.status !== "accident");
  const web = files.filter((f) => f.kind === "web");
  const docs = files.filter((f) => f.kind !== "web" && f.kind !== "social");
  const sources = new Set(files.map(originOf)).size;

  const guide = files.some((f) => typeOf(f) === "brand-guideline" || f.guide_text === "guide" || f.guide_text === "guide-site");
  const declared = files.reduce((n, f) => n + f.stats.declared, 0) + session.tokens.filter((t) => t.declared).length;

  const knownDocText = docs.every((f) => opts.textChars?.[f.id] !== undefined) && !files.some((f) => f.kind === "social");
  const textChars = web.reduce((n, f) => n + f.bytes, 0) + docs.reduce((n, f) => n + (opts.textChars?.[f.id] ?? 0), 0);

  const colours = tokens.filter((t) => t.$type === "color" && hasHue(t.value));
  const faces = tokens.filter((t) => t.$type === "fontFamily" && (t.path === "font.heading" || t.path === "font.body"));
  const ownFace = faces.filter((t) => !isSystemFace(t.value));
  const logo = files.some((f) => f.logo);
  const voice = !!session.voice && (session.voice.tone_of_voice.length > 0 || !!session.voice.target_audience);
  const voiceCandidate = session.rules.some((r) => typeof r.check_spec?.voice === "object" && r.check_spec.voice !== null);
  const story = files.some((f) => f.headline?.home && f.headline.kind === "tagline" && typeOf(f) !== "brand-guideline");

  const sign = (id: ThinSignId, thin: boolean, says: string) => ({ id, thin, says });
  const signs = [
    sign("T1", !guide, guide ? "A brand guide is among the sources." : "No brand guide among the sources."),
    sign("T2", declared === 0, declared ? "Values are stated in writing." : "No value is stated in writing."),
    sign("T3", sources < 3, sources < 3 ? (sources === 1 ? "One source." : sources ? `${sources} sources.` : "No source.") : `${sources} independent sources.`),
    // unknown text of a file is not counted as little: only what was read is measured
    sign("T4", knownDocText && textChars < THIN_TEXT_CHARS, knownDocText && textChars < THIN_TEXT_CHARS ? "Little text to read how the brand speaks." : "Enough text to read."),
    sign("T5", !colours.length, colours.length ? "A brand colour was found." : "No brand colour, only black, white or grey."),
    sign("T6", !ownFace.length, ownFace.length ? "A typeface of its own was found." : "No typeface of its own, none or only one every computer ships."),
    sign("T7", !logo, logo ? "A logo was found." : "No logo."),
    sign("T8", !voice && !voiceCandidate, voice || voiceCandidate ? "Words about the voice were found." : "Nothing about how the brand speaks."),
    sign("T9", !story, story ? "A tagline was found." : "No tagline, mission or values."),
  ];

  const countThin = signs.filter((s) => !["T1", "T2"].includes(s.id) && s.thin).length;
  const gate = signs[0].thin && signs[1].thin;
  const level: ThinReport["level"] = !gate ? "enough" : countThin === 7 && !tokens.length ? "empty" : countThin >= THIN_FROM ? "thin" : countThin >= 1 ? "partial" : "enough";

  // what was found, in the order a sentence reads best; then what was not
  const found: string[] = [];
  const webOrigins = new Set(web.map(originOf));
  if (web.length === 1) found.push("your front page");
  else if (web.length > 1) found.push(webOrigins.size === 1 ? "your website" : `${web.length} web pages`);
  if (docs.length) found.push(docs.length === 1 ? "one document" : `${docs.length} documents`);
  if (files.some((f) => f.kind === "social")) found.push("a social profile");
  if (logo) found.push("a logo");
  if (colours.length) found.push(colours.length === 1 ? `the colour ${colours[0].value}` : `${colours.length} colours, first ${colours[0].value}`);
  if (ownFace.length) found.push(`the typeface ${ownFace[0].value}`);
  if (voice) found.push("words about how you sound");
  if (story) found.push("a tagline");
  const missing: string[] = [];
  if (!guide) missing.push("no brand guide");
  if (!docs.length) missing.push("no document");
  if (!colours.length) missing.push("no brand colour");
  if (!ownFace.length) missing.push("no typeface of your own");
  if (!logo) missing.push("no logo");
  if (!voice && !voiceCandidate) missing.push("nothing about how you write");
  if (!story) missing.push("no tagline or mission");

  return { level, signs, found, missing, sources, text_chars: textChars };
}

/** The advisor is offered for these two levels. */
export const isThin = (r: Pick<ThinReport, "level">) => r.level === "thin" || r.level === "empty";

// ------------------------------------------------------------------------------------ company size, by text search only

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
};
const NUM = String.raw`(\d{1,3}(?:[.,]\d{3})+|\d+|${Object.keys(WORD_NUMBERS).join("|")})`;
const WHO = String.raw`(?:employees|staff|team members|co-?workers|Mitarbeiter(?:innen|:innen)?|Mitarbeitende|Beschäftigte|Angestellte)`;
const EMPLOYEES = [
  new RegExp(String.raw`\b${NUM}\s*\+?\s*(?:full[- ]time\s+|festangestellte\s+)?${WHO}`, "i"),
  new RegExp(String.raw`\b(?:team|staff|workforce|crew)\s+of\s+(?:about\s+|around\s+|over\s+|more than\s+|nearly\s+)?${NUM}\b`, "i"),
  new RegExp(String.raw`\bemploys\s+(?:about\s+|around\s+|over\s+|more than\s+|nearly\s+)?${NUM}\b`, "i"),
  new RegExp(String.raw`\bTeam\s+von\s+(?:rund\s+|etwa\s+|über\s+)?${NUM}\b`, "i"),
];
const FOUNDED = /\b(?:founded|established|started|since|gegründet|gründung|seit)\s+(?:in\s+|im\s+jahr\s+|im\s+)?(1[89]\d\d|20[0-3]\d)\b/i;

const toNumber = (raw: string): number | undefined => {
  const w = WORD_NUMBERS[raw.toLowerCase()];
  if (w) return w;
  const n = Number(raw.replace(/[.,](?=\d{3}\b)/g, ""));
  return Number.isFinite(n) && n >= 1 && n <= 2_000_000 ? n : undefined;
};
const bandOf = (n: number): NonNullable<Company["size"]>["band"] => (n < 10 ? "micro" : n < 50 ? "small" : n < 250 ? "medium" : "large");

/**
 * A head count, and a founding year if the same sentence has one, taken from the research text the session holds.
 * A hit keeps the sentence and the address it stands in. No hit: undefined, and the guide does not mention size.
 */
export function companySize(company: Pick<Company, "research"> | undefined): Company["size"] {
  const r = company?.research;
  if (!r) return undefined;
  const texts: { text: string; source: string }[] = [
    ...(r.answer ? [{ text: r.answer, source: "the web search" }] : []),
    ...[...r.sources, ...(r.brand_pages ?? [])].map((s) => ({ text: `${s.title}. ${s.snippet}`, source: s.url })),
  ];
  for (const { text, source } of texts) {
    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      for (const re of EMPLOYEES) {
        const m = re.exec(sentence);
        const employees = m && toNumber(m[1]);
        if (!employees) continue;
        const fy = FOUNDED.exec(sentence);
        const founded = fy ? Number(fy[1]) : undefined;
        const at = m.index;
        const quote = sentence.length <= 240 ? sentence : sentence.slice(Math.max(0, at - 100), at + 140);
        return { band: bandOf(employees), employees, ...(founded && founded <= new Date().getFullYear() ? { founded } : {}), quote: quote.trim(), source };
      }
    }
  }
  return undefined;
}

// ------------------------------------------------------------------------------------ the guide's sentences

const hostOf = (source: string) => {
  try {
    return new URL(source).hostname.replace(/^www\./, "");
  } catch {
    return source;
  }
};

/** "Here is what I have: your front page, a logo and the colour #B4532A." */
export function foundSentence(r: Pick<ThinReport, "found">): string {
  return r.found.length ? `Here is what I have: ${list(r.found)}.` : "I have nothing to measure yet.";
}

/** "I found no brand guide, no document and nothing about how you write." Said after what was found, never before. */
export function missingSentence(r: Pick<ThinReport, "missing">): string {
  return r.missing.length ? `I found ${list(r.missing)}.` : "";
}

/** One sentence about size, only with the words it comes from and where. */
export function sizeSentence(size: Company["size"]): string {
  if (!size) return "";
  const where = size.source === "the web search" ? "the web search" : hostOf(size.source);
  return `In ${where} I read “${size.quote}”; teams of that size often have not written their brand down.`;
}

/**
 * What the guide adds at the end of a session whose brand is thin: what was found, what was not, and an offer to help.
 * Empty string when the advisor is not offered. "I found", never "you have".
 */
export function offerSentence(r: ThinReport, size?: Company["size"]): string {
  if (!isThin(r)) return "";
  if (!r.sources)
    return "I have nothing to measure yet. I can still help you get to a first brand: I show you a few directions and you react. Or add a file or a web page first, then I start from what is yours.";
  // a large company is not helped by a beginner's starting point first: the guide asks for its brand guide
  if (size?.band === "large")
    return `${foundSentence(r)} ${missingSentence(r)} If you have a brand guide, drop it in. If you want, I can also help you build a starting point.`.replace(/\s+/g, " ").trim();
  const keeps = r.found.some((f) => f === "a logo") || r.found.some((f) => f.startsWith("the colour") || /colours, first/.test(f));
  return [
    foundSentence(r),
    missingSentence(r),
    sizeSentence(size),
    "I can help you build the rest. I show you a few directions and you tell me which is more you.",
    keeps ? "What I found in your own material stays as it is." : "",
    "Shall we?",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The owner said no. */
export const DECLINED_SENTENCE = "Fine. Your brand file lists what is missing. Say “help me with the brand” whenever you want.";

/** The second sentence of the warning on the brand file card: what was found and what was not. */
export function warningSentence(r: Pick<ThinReport, "found" | "missing">): string {
  return [r.found.length ? `I found ${list(r.found)}.` : "", missingSentence(r)].filter(Boolean).join(" ");
}
