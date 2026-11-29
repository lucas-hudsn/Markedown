// Instagram profile names: what counts as one, how the owner may write it, and where the app may propose one.
// Pure code, used by the page and by the server: no network, no model. What an address is stays decided in
// source-input.ts; this file only adds what is particular to a profile.

import { parseSource, splitSourceInput } from "../source-input";
import type { SocialLink } from "./types";

// Instagram's rule for a profile name: letters, digits, dots and underscores, at most 30, no dot at either end
// and no two dots in a row. (From Instagram's sign-up form; not from an API document.)
const HANDLE = /^(?!\.)(?!.*\.\.)[a-z0-9._]{1,30}(?<!\.)$/;

/**
 * "telli", "@telli", "instagram.com/telli", "https://www.instagram.com/telli/?hl=de" → "telli". Anything else,
 * also a link to a post or a reel, → null. For places where a profile is expected: `{ instagram: "…" }` in the
 * API, the record script. In running text use `instagramInText`, which does not take a bare word for a profile.
 */
export function normalizeHandle(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const raw = input.trim().slice(0, 200);
  if (!raw) return null;
  // an address or "@name": the same parser the field of card 2 uses
  if (raw.startsWith("@") || /[/:]/.test(raw)) return handleOf(raw);
  const bare = raw.toLowerCase();
  return HANDLE.test(bare) ? bare : null;
}

/** The profile an address or an "@name" points at, or null when it is anything else (a web page, a post, a word). */
export function handleOf(input: string): string | null {
  const parsed = parseSource(input);
  if (!parsed.ok || parsed.kind !== "instagram" || !parsed.handle) return null;
  const handle = parsed.handle.toLowerCase();
  return HANDLE.test(handle) ? handle : null;
}

export const instagramUrl = (handle: string) => `https://www.instagram.com/${handle}/`;

/**
 * An address on instagram.com that is not a profile (a post, a reel, the bare domain): Instagram shows these
 * to signed-in visitors only, so a row for one says at once what to add instead. Anything else: undefined.
 */
export function notAProfile(url: string): string | undefined {
  try {
    if (!/^(www\.)?(instagram\.com|instagr\.am)$/i.test(new URL(url).hostname) || handleOf(url)) return undefined;
  } catch {
    return undefined;
  }
  return "This is a post or a page on Instagram, not a profile, and Instagram shows it only to signed-in visitors. Add the profile itself, as @name.";
}

/** Letters and digits only, lower case: "Northwind Labs GmbH" and "northwind.labs" compare as "northwindlabs…". */
const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

/** Same, but German letters are spelled out first (ä→ae, ö→oe, ü→ue, ß→ss): "Zeit für Brot" compares as "zeitfuerbrot". */
const squashDe = (s: string) => squash(s.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss"));

// Legal forms and a trailing "Group": a handle may leave them out ("zalando" for "Zalando SE").
const LEGAL = new Set(["se", "ag", "gmbh", "mbh", "kg", "ug", "ohg", "gbr", "ev", "eg", "co", "inc", "ltd", "llc", "corp", "plc", "sa", "sas", "bv", "nv", "ab", "as", "oy", "srl", "spa", "group", "gruppe", "holding"]);

// What a handle commonly adds to a name: "telli.hq", "zalando_official", "thetelli", "telli_de".
const AFFIXES = ["official", "hq", "app", "ai", "group", "the", "de", "germany", "deutschland", "at", "ch", "uk", "us", "eu"];

/** The name without its legal form ("Northwind Labs GmbH & Co. KG" → "Northwind Labs"); the name itself when nothing else is left. */
function withoutLegalForm(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => w !== "&");
  while (words.length > 1 && LEGAL.has(squash(words[words.length - 1]))) words.pop();
  return words.join(" ");
}

/** true when `h` is `base` plus at most two common affixes in front or behind. */
function baseWithAffixes(h: string, base: string): boolean {
  if (base.length < 3) return false;
  if (h === base) return true;
  return AFFIXES.some((a) => (h.startsWith(a) && baseWithAffixes(h.slice(a.length), base)) || (h.endsWith(a) && baseWithAffixes(h.slice(0, -a.length), base)));
}

/**
 * A profile name that reads like the company's name, for the proposal rows of card 2. Squashed (letters and digits
 * only), the handle must be the name, the name without its legal form, or one of those plus a common affix
 * ("official", "hq", "app", "ai", "group", "the", a country). A part of the name never counts: not its first
 * word ("zeit" of "Zeit für Brot"), not a handle that only contains the name ("tellishop", "deutschebahnfans").
 */
export function namedLike(handle: string, companyName: string | undefined): boolean {
  const h = squash(handle);
  if (h.length < 3) return false;
  const name = companyName ?? "";
  // two spellings: plain ("muller") and with German letters spelled out ("mueller")
  return [squash, squashDe].some((fold) => {
    const bases = [fold(name), fold(withoutLegalForm(name))];
    return bases.some((base) => baseWithAffixes(h, base));
  });
}

/** true when the handle is the company's name itself, squashed, without any affix: "zeitfuerbrot" yes, "zeitfuerbrot.uk" no. */
export function isNameItself(handle: string, companyName: string | undefined): boolean {
  const h = squash(handle);
  const name = companyName ?? "";
  return h.length >= 3 && [squash, squashDe].some((fold) => h === fold(name) || h === fold(withoutLegalForm(name)));
}

// first words of company names that are also everyday words: "our Instagram is great" names no profile, also for Great Lakes Brewing
const EVERYDAY = new Set(["best", "continue", "first", "good", "great", "next", "your"]);

/**
 * A bare word after "our Instagram is" is stricter than a proposal row of card 2 (namedLike): it leads to a paid
 * read at once. The word must start with the whole company name, or with its first word when that has at least
 * four letters and is not an everyday word.
 */
function spokenLike(word: string, companyName: string | undefined): boolean {
  const name = (companyName ?? "").trim();
  // two spellings, as in namedLike: "zeitfurbrot" and "zeitfuerbrot" both match "Zeit für Brot"
  return [squash, squashDe].some((fold) => {
    const h = fold(word);
    const whole = fold(name);
    const first = fold(name.split(/\s+/)[0] ?? "");
    return (whole.length >= 3 && h.startsWith(whole)) || (first.length >= 4 && !EVERYDAY.has(first) && h.startsWith(first));
  });
}

/**
 * The profile a typed or spoken sentence names, or null. "@telli" and an instagram.com address always count.
 * A bare word after "our Instagram is" counts only when it reads like the company's name: speech arrives
 * without the "@", and "our Instagram is great" must not send the reader to the profile of someone called great.
 */
export function instagramInText(text: string, companyName?: string): string | null {
  for (const piece of splitSourceInput(text)) {
    const handle = handleOf(piece);
    if (handle) return handle;
  }
  const said = /\b(?:instagram|insta)\b(?:\s+(?:handle|account|profile|name|page|channel))?\s*(?:is|=|:|,)?\s*(?:called|named|at|under)?\s+([a-z0-9._]{3,30})(?![a-z0-9._/])/i.exec(text);
  const word = said?.[1].replace(/\.+$/, "").toLowerCase();
  return word && HANDLE.test(word) && spokenLike(word, companyName) ? word : null;
}

export type InstagramCandidate = { handle: string; url: string; note: string };

type CompanyLike = { name: string; website?: string; research: { website?: string; sources: { url: string; snippet: string }[] } };

const hostOf = (url: string | undefined): string => {
  try {
    return new URL(/^https?:\/\//i.test(url ?? "") ? url! : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** true when `url` is a page of the company's own site, or of a host under it (brand.telli.com for telli.com). */
export function onOwnSite(url: string | undefined, company: Pick<CompanyLike, "website" | "research"> | undefined): boolean {
  const site = hostOf(company?.website ?? company?.research.website);
  const host = hostOf(url);
  // both need a dot: "com" is not a site that telli.com lies under
  return site.includes(".") && host.includes(".") && (host === site || host.endsWith(`.${site}`) || site.endsWith(`.${host}`));
}

/**
 * Instagram profiles the app may propose in card 2, the surest first, at most two. A proposal is a row the owner
 * can remove; nothing is read, and nothing is paid, before they press "Read".
 *   1. a profile a page of the company's own site links to (collected while that page was measured)
 *   2. a profile the company's own site names in the text the web research read
 *   3. a search result that is a profile named like the company: this one says "check that it is yours"
 */
export function instagramCandidates(company: CompanyLike | undefined, links: SocialLink[] = []): InstagramCandidate[] {
  const out: InstagramCandidate[] = [];
  const add = (handle: string | null, note: string) => {
    if (handle && !out.some((c) => c.handle === handle)) out.push({ handle, url: instagramUrl(handle), note });
  };
  for (const l of links) if (l.network === "instagram") add(normalizeHandle(l.handle), `linked from ${l.from.slice(0, 60)}`);
  for (const s of company?.research.sources ?? []) {
    if (!onOwnSite(s.url, company)) continue;
    for (const m of s.snippet.matchAll(/(?:https?:\/\/)?(?:www\.)?instagram\.com\/[A-Za-z0-9._]{1,30}\/?/g)) add(handleOf(m[0]), "named on your website");
  }
  for (const s of company?.research.sources ?? []) {
    const handle = handleOf(s.url);
    if (handle && namedLike(handle, company?.name)) add(handle, "found by the web research: check that it is your account");
  }
  return out.slice(0, 2);
}
