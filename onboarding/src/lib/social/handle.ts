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

/** A profile name that reads like the company's name: "telli" for telli, "zalando_official" for Zalando SE. For the proposal rows of card 2. */
export function namedLike(handle: string, companyName: string | undefined): boolean {
  const h = squash(handle);
  if (h.length < 3) return false;
  const name = companyName ?? "";
  const firstWord = name.trim().split(/\s+/)[0] ?? "";
  const multiWord = /\S\s+\S/.test(name.trim());
  // two spellings of the name: plain ("muller") and with German letters spelled out ("mueller")
  return [squash, squashDe].some((fold) => {
    // the first word of the name is what a handle usually keeps ("zalando" of "Zalando SE")
    const first = fold(firstWord);
    const whole = fold(name);
    // a short first word ("Zeit" of "Zeit für Brot") is also the start of unrelated names: then the whole name must match
    const firstOk = first.length >= 3 && h.includes(first) && !(multiWord && first.length < 5 && !h.includes(whole));
    return firstOk || (whole.length >= 3 && (h.includes(whole) || whole.includes(h)));
  });
}

// first words of company names that are also everyday words: "our Instagram is great" names no profile, also for Great Lakes Brewing
const EVERYDAY = new Set(["best", "continue", "first", "good", "great", "next", "your"]);

/**
 * A bare word after "our Instagram is" is stricter than a proposal row of card 2 (namedLike): it leads to a paid
 * read at once. The word must start with the whole company name, or with its first word when that has at least
 * four letters and is not an everyday word.
 */
function spokenLike(word: string, companyName: string | undefined): boolean {
  const h = squash(word);
  const whole = squash(companyName ?? "");
  const first = squash((companyName ?? "").trim().split(/\s+/)[0] ?? "");
  return (whole.length >= 3 && h.startsWith(whole)) || (first.length >= 4 && !EVERYDAY.has(first) && h.startsWith(first));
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
