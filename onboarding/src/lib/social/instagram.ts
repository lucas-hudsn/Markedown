// A company's public Instagram profile as one more source for the onboarding, next to its files and web pages.
//
// Why: a website alone often says too little about a brand. A profile adds the brand's own short texts, the
// pictures it publishes and its mark. It is social content, not a brand guide, and every part is used as that:
//
//   bio and captions   The brand's own words. Code strips hashtags, mentions, links and emoji and hands the text
//                      to the same reading a company's "about" page gets: a local model may point at words that
//                      say how the brand sounds or whom it speaks to, code checks that each word stands in the
//                      sentence, and the result is a candidate the owner confirms (card 5). Nothing a caption
//                      says becomes a rule, and nothing goes into the brand's voice unconfirmed.
//   hashtags           Counted by code and shown with the source. Not used as keywords of the brand: a campaign
//                      tag says what a post was about, not what the brand stands for.
//   post pictures      Kept as small copies (the thumbnails of the source) and counted in the pixels: a graphic
//                      post gives its flat colours, a photo gives nothing. These are approximate (JPEG) and count
//                      as "Instagram profile" evidence with authority 0.2, half of an ordinary document, and the
//                      whole profile counts once however many posts it has (analyze.ts). No typeface can be read
//                      from a picture, and a post is no page: it does not decide light or dark paper.
//   profile picture    A logo candidate. It is kept only when the vision model takes it for the company's logo,
//                      it ranks behind every mark found in a document or on the website, and "looks right"
//                      never confirms it: a profile picture alone is not proof of a logo.
//   link in the bio    Compared with the company's website. The same site: the right account, and the page is
//                      proposed in card 2. Another site: said next to the source, so a wrong account is noticed.
//   numbers            Followers, posts: shown as Instagram gives them, used for nothing.
//
// Never kept: other accounts' data (related profiles, tagged users, comments), Apify's run details, and
// Instagram's signed picture links, which expire within days and would tell Meta who looks at this page.

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { segment, voiceSentences } from "../guide-rules";
import type { LogoCandidate } from "../logo";
import type { Measurement } from "../measure";
import type { PageLabel } from "../types";
import { fetchInstagramProfile, type FetchedProfile, type FetchProfileOptions } from "./apify";
import { MAX_POSTS, SOCIAL_LIVE_READS_MAX, apifyMock } from "./config";
import { instagramUrl, normalizeHandle, onOwnSite } from "./handle";
import { PICTURE_MAX_BYTES, colorsOfPicture, downloadPicture, instagramPictureUrl, pictureKind, toThumb } from "./images";
import { readCachedProfile, writeCachedProfile, writeMissingProfile, type PostPicture, type ProfilePictures } from "./store";
import { SocialImportError, type InstagramPost, type InstagramProfile, type RawInstagramPost, type RawInstagramProfile, type SocialSummary } from "./types";

/** The id of the label a profile's pictures carry. Not a document type of any plan: a profile ticks nothing there. */
export const SOCIAL_DOC_TYPE = "social-profile";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** A string from outside: no control characters, trimmed, cut. */
const str = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max);
  return s || null;
};
/** A count from outside. Instagram hides some (likes come as -1): those are "not known", not zero. */
const count = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

function publicLink(v: unknown): string | null {
  const s = str(v, 300);
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return /^https?:$/.test(u.protocol) && u.hostname.includes(".") && !u.username ? u.toString() : null;
  } catch {
    return null;
  }
}

function toPost(raw: RawInstagramPost, profileUrl: string): InstagramPost {
  const code = typeof raw.shortCode === "string" && /^[A-Za-z0-9_-]{5,40}$/.test(raw.shortCode) ? raw.shortCode : null;
  const caption = str(raw.caption, 2200) ?? "";
  const listed = Array.isArray(raw.hashtags) ? raw.hashtags.filter((h): h is string => typeof h === "string") : [...caption.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]);
  const hashtags = [...new Set(listed.map((h) => h.replace(/^#/, "").toLowerCase()).filter((h) => /^[\p{L}\p{N}_]{1,60}$/u.test(h)))].slice(0, 30);
  const when = typeof raw.timestamp === "string" && Number.isFinite(Date.parse(raw.timestamp)) ? new Date(raw.timestamp).toISOString() : null;
  // a carousel's first picture is enough; a video is shown by its cover, the film itself is never fetched
  const pictures = [raw.displayUrl, ...(Array.isArray(raw.images) ? raw.images : [])];
  const image = pictures.find((p) => instagramPictureUrl(p));
  return {
    url: code ? `https://www.instagram.com/p/${code}/` : profileUrl,
    type: raw.type === "Video" ? "video" : raw.type === "Sidecar" ? "carousel" : "image",
    caption,
    hashtags,
    posted_at: when,
    likes: count(raw.likesCount),
    comments: count(raw.commentsCount),
    pinned: raw.isPinned === true,
    image_url: typeof image === "string" ? image : null,
  };
}

/** Apify's row → a profile in our own terms. Every value is checked; what this feature does not read is dropped here. */
export function normalizeProfile(raw: RawInstagramProfile, meta: Pick<FetchedProfile, "via" | "specimen" | "fetchedAt">): InstagramProfile {
  const handle = normalizeHandle(raw.username);
  if (!handle) throw new SocialImportError("PROFILE_NOT_FOUND", "the answer names no profile");
  const url = instagramUrl(handle);
  const posts = (Array.isArray(raw.latestPosts) ? raw.latestPosts : []).filter(isObject).slice(0, MAX_POSTS).map((p) => toPost(p as RawInstagramPost, url));
  const category = str(raw.businessCategoryName, 80);
  const avatar = [raw.profilePicUrlHD, raw.profilePicUrl].find((p) => instagramPictureUrl(p));
  return {
    handle,
    full_name: str(raw.fullName, 120),
    bio: str(raw.biography, 600),
    external_url: publicLink(raw.externalUrl),
    followers: count(raw.followersCount),
    following: count(raw.followsCount),
    posts_total: count(raw.postsCount),
    verified: raw.verified === true,
    category: category && category !== "None" ? category : null, // older answers say the text "None"
    avatar_url: typeof avatar === "string" ? avatar : null,
    posts,
    fetched_at: meta.fetchedAt,
    via: meta.via,
    specimen: meta.specimen,
  };
}

// ------------------------------------------------------------------------------------ the words

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}‍️⃣]/gu;

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
/** A run of digits with the usual separators; only runs of seven or more digits count as a phone number. */
const PHONE = /(?<![\p{L}\p{N}])\+?\d[\d\s().\-/]{5,}\d(?![\p{L}\p{N}])/gu;

const DATE_LIKE = /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{4}\s*[-–]\s*\d{4})$/;

/** A run counts as a phone number only if it starts with + or 0, has a bracketed area code, or has nine or more digits; dates and year ranges never do. */
function isPhoneNumber(run: string): boolean {
  const t = run.trim();
  if (DATE_LIKE.test(t)) return false;
  const digits = t.replace(/\D/g, "").length;
  if (digits < 7) return false;
  return t.startsWith("+") || t.startsWith("0") || /\(\d+\)/.test(t) || digits >= 9;
}

/** Stands in for a removed @name while the sentence around it is tidied. */
const MENTION = "\uE000";
const M = MENTION;
const JOIN = "(?:,|&|(?<![\\p{L}])(?:and|or|und|oder)(?![\\p{L}]))";
const PREP = "(?<![\\p{L}])(?:with|w/|by|from|to|for|via|feat\\.?|ft\\.?|mit|von|bei|an|für|zu)";
const TAIL = "(?=\\s*(?:[.,!?;:)\\]]|$))";

/** One sentence after its @names were taken out: no "with and", no "by .", no "()", no leftover joiner; null when under three words remain. */
function tidyMentions(sentence: string): string | null {
  const t = sentence
    .replace(new RegExp(`${M}(?:\\s*${JOIN}\\s*${M})+`, "giu"), M) // "@a, @b and @c" is one gap
    .replace(new RegExp(`[(\\[]\\s*${M}\\s*[)\\]]`, "gu"), " ") // "(@a)" leaves no empty brackets
    .replace(new RegExp(`(?:${PREP}\\s+)+${M}(?:\\s+${JOIN}(?![\\p{L}]))?`, "giu"), " ") // "with @a." / "photo by @a" / "with @a and the crew": the word that pointed at the name goes too
    .replace(new RegExp(`^\\s*${M}\\s+${JOIN}\\s+`, "iu"), "") // "@a and I met"
    .replace(new RegExp(`(?<![\\p{L}])(?:and|or|und|oder|&)\\s*${M}${TAIL}`, "giu"), " ") // "..., and @a."
    .replace(new RegExp(M, "gu"), " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .trim();
  return t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length >= 3 ? t : null;
}

/**
 * Certificate and register codes: "DE-ÖKO-006", "DE-123456", "HRB 12345", "USt-IdNr. DE123456789". Upper-case groups joined
 * by hyphens with a number of three digits (or three groups, one of them a number); ordinary hyphenated words such as
 * "Bio-Qualität", "E-Mail", "4-Tage-Woche" or "COVID-19" stay.
 */
const CODE_GROUPS = /(?<![\p{L}\p{N}-])[\p{Lu}\p{N}]+(?:-[\p{Lu}\p{N}]+)+(?![\p{L}\p{N}-])/gu;
const REGISTER = /(?<![\p{L}\p{N}])(?:HR[AB]|USt-?IdNr\.?|St\.?-?Nr\.?|VAT(?:\s+ID)?)\s*:?\s*(?:[A-Z]{2}\s*)?\d[\d\s./]*\d(?![\p{L}\p{N}])/gu;
function isCode(t: string): boolean {
  const groups = t.split("-");
  if (!/\p{L}/u.test(t)) return false; // "2015-2020", "10-20-30" are numbers, not codes
  const digits = groups.filter((g) => /^\d+$/.test(g) || (/\d/.test(g) && /^[\p{Lu}\p{N}]+$/u.test(g)));
  return digits.some((g) => (g.match(/\d/g) ?? []).length >= 3) || (groups.length >= 3 && digits.length > 0);
}
const DASH = "[—–\\-•·*|]";
/** A label that ends in a colon with nothing after it: a whole line ("Jobs:", "— Jobs:", "• Kontakt:") or the end of a line after a dash or sentence. */
const LABEL_LINE = new RegExp(`^(?:${DASH}\\s*[^\\s:]+(?:\\s+[^\\s:]+){0,3}|[\\p{L}][\\p{L}\\p{N}]*)\\s*:$`, "u");
const LABEL_TAIL = new RegExp(`(?:\\s+${DASH}\\s*[^\\s:.!?]+(?:\\s+[^\\s:.!?]+){0,3}|(?<=[.!?])\\s+[\\p{L}][\\p{L}\\p{N}]*):$`, "u");
function dropEmptyLabel(line: string): string {
  const l = line.trim();
  if (LABEL_LINE.test(l)) return "";
  return l.replace(LABEL_TAIL, "").trim();
}

/** A caption or bio as words to read: no hashtags, no names of other accounts, no links, no email addresses, no phone numbers, no emoji. Line breaks stay. */
export function plainWords(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/https?:\/\/\S+|www\.\S+/gi, " ")
        .replace(EMAIL, " ")
        .replace(PHONE, (m) => (isPhoneNumber(m) ? " " : m))
        .replaceAll(MENTION, " ")
        .replace(/(^|\s)#[\p{L}\p{N}._]+/gu, "$1")
        .replace(/(^|[\s(\[])@[\p{L}\p{N}._]*[\p{L}\p{N}_]/gu, `$1${MENTION}`)
        .replace(EMOJI, " ")
        .replace(REGISTER, " ")
        .replace(CODE_GROUPS, (m) => (isCode(m) ? " " : m))
        .replace(/\s+/g, " ")
        .replace(/\s+([.,!?;:])/g, "$1")
        .trim()
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => (sentence.includes(MENTION) ? tidyMentions(sentence) : sentence))
        .filter((sentence): sentence is string => !!sentence)
        .join(" "),
    )
    .map(dropEmptyLabel)
    .filter((line) => /\p{L}/u.test(line))
    .join("\n");
}

/**
 * The text handed to the voice reading: the bio, then each caption under a heading of its own, so a sentence
 * can be traced to its post. One block; it is what `measurement.text[0]` of the source holds.
 */
export function voiceText(profile: Pick<InstagramProfile, "bio" | "posts">): string {
  const parts: string[] = [];
  const bio = plainWords(profile.bio ?? "");
  if (bio) parts.push(`Instagram bio:\n${bio}`);
  profile.posts.forEach((p, i) => {
    const words = plainWords(p.caption);
    if (words) parts.push(`Instagram caption ${i + 1}:\n${words}`);
  });
  return parts.join("\n\n");
}

const READER = /(?<![\p{L}])(?:you|your|yours|you[’']re|du|dein\p{L}*|dich|dir|euch|eure?\p{L}*)(?![\p{L}])/iu;
const READER_FORMAL = /(?<![\p{L}])(?:Sie|Ihnen|Ihre?[rnms]?)(?![\p{L}])/u; // German "Sie": only with the capital

function wordsOf(profile: InstagramProfile, text: string): SocialSummary["words"] {
  const captions = profile.posts.map((p) => p.caption).filter((c) => plainWords(c));
  return {
    captions: captions.length,
    words: [plainWords(profile.bio ?? ""), ...captions.map(plainWords)].join(" ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length,
    about_itself: voiceSentences(segment(text)).length,
    questions: captions.filter((c) => c.includes("?")).length,
    with_emoji: captions.filter((c) => /\p{Extended_Pictographic}/u.test(c)).length,
    addresses_reader: captions.filter((c) => READER.test(c) || READER_FORMAL.test(c)).length,
  };
}

// ------------------------------------------------------------------------------------ the source

/** What card 2 shows of the profile. Built from the checked profile only; no link to Instagram's picture servers. */
export function summarize(profile: InstagramProfile, pictures: ProfilePictures, opts: { company?: Parameters<typeof onOwnSite>[1]; fromCache?: boolean } = {}): SocialSummary {
  const tags = new Map<string, number>();
  for (const p of profile.posts) for (const h of p.hashtags) tags.set(h, (tags.get(h) ?? 0) + 1);
  const site = opts.company?.website ?? opts.company?.research.website;
  return {
    network: "instagram",
    handle: profile.handle,
    full_name: profile.full_name,
    bio: profile.bio,
    external_url: profile.external_url,
    site_match: !profile.external_url || !site ? "none" : onOwnSite(profile.external_url, opts.company) ? "match" : "other",
    followers: profile.followers,
    following: profile.following,
    posts_total: profile.posts_total,
    verified: profile.verified,
    category: profile.category,
    posts: profile.posts.map((p, i) => {
      const at = pictures.posts.findIndex((x) => x.post === i);
      return {
        url: p.url,
        type: p.type,
        caption: p.caption.length > 400 ? `${p.caption.slice(0, 399)}…` : p.caption,
        posted_at: p.posted_at,
        likes: p.likes,
        comments: p.comments,
        hashtags: p.hashtags.slice(0, 12),
        thumb: at >= 0 ? at + 1 : null,
        colors: at >= 0 ? pictures.posts[at].colors.slice(0, 4).map((c) => c.color) : [],
      };
    }),
    hashtags: [...tags.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([tag, posts]) => ({ tag, posts })),
    words: wordsOf(profile, voiceText(profile)),
    pictures: pictures.posts.length,
    via: profile.via,
    specimen: profile.specimen,
    fetched_at: profile.fetched_at,
    from_cache: !!opts.fromCache,
  };
}

/**
 * The profile in the shape every source has, so it goes through the one analysis. A picture is a "page"; its
 * flat colours are the only measured values. No text runs and no shapes: a picture gives neither typeface nor size.
 */
/**
 * Near-white and near-black tones in a picture are paper, sky and shadow, not brand colours: a photo has plenty
 * of both. Measured, not judged: every channel above 235 or below 20.
 */
export function isPaperOrShadow(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const ch = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  return ch.every((v) => v >= 236) || ch.every((v) => v <= 19);
}

export function profileToMeasurement(profile: InstagramProfile, pictures: ProfilePictures): Measurement {
  const n = Math.max(1, pictures.posts.length);
  const pixels = pictures.posts.flatMap((p, i) =>
    // a post has no paper: its largest flat colour is a colour block like the others, not a page background
    p.colors.filter((c) => !isPaperOrShadow(c.color)).map((c) => ({ page: i + 1, color: c.color, share: c.share, role: "fill" as const })),
  );
  return {
    pages: n,
    page_area: Array.from({ length: n }, () => 1), // the shares are parts of one picture already
    body_size: 10,
    runs: [],
    fills: [],
    declared: [], // a caption states nothing about the brand's design
    text: [voiceText(profile), ...Array.from({ length: n - 1 }, () => "")],
    unit: "px",
    source: "social",
    pixels: pixels.length ? pixels : undefined,
    picture_pages: pictures.posts.length || undefined,
  };
}

export type InstagramSource = {
  name: string;
  kind: "social";
  url: string;
  bytes: number;
  sha256: string;
  measurement: Measurement;
  pngs: Uint8Array[];
  labels: PageLabel[];
  logos: LogoCandidate[];
  social: SocialSummary;
};

function note(profile: InstagramProfile, pictures: number): string {
  const posts = profile.posts.length;
  const from = profile.specimen ? "An invented specimen profile from fixtures/instagram, not a real account" : profile.via === "recording" ? "Read from a recorded answer of Apify's Instagram reader" : "Read from the public Instagram profile through Apify";
  return `${from}: the bio and the latest ${posts === 1 ? "post" : `${posts} posts`}${pictures < posts ? `, ${pictures} of them with ${pictures === 1 ? "its picture" : "their pictures"}` : ""}. Social content, not a brand guide: its colours are approximate and weigh less than your documents.`;
}

/** Pure: a checked profile and its pictures → the source the engine registers. */
export function toSource(profile: InstagramProfile, pictures: ProfilePictures, opts: { company?: Parameters<typeof onOwnSite>[1]; fromCache?: boolean } = {}): InstagramSource {
  const measurement = profileToMeasurement(profile, pictures);
  const n = pictures.posts.length;
  const first = note(profile, n);
  return {
    name: `@${profile.handle} on Instagram${profile.specimen ? " (specimen)" : ""}`.slice(0, 80),
    kind: "social",
    url: instagramUrl(profile.handle),
    bytes: measurement.text[0].length,
    // not the address alone: a web page at that address (never read, but possible) would carry that hash
    sha256: createHash("sha256").update(`instagram-profile:${profile.handle}`).digest("hex"),
    measurement,
    pngs: pictures.posts.map((p) => p.png),
    // one label per picture, set here: a vision model is not asked what an Instagram post is
    labels: Array.from({ length: Math.max(1, n) }, (_, i) => ({ page: i + 1, doc_type: SOCIAL_DOC_TYPE, doc_type_label: "Instagram post", confidence: 0, note: i === 0 ? first : "" })),
    // code's own score stays under what `findLogo` keeps without a model: only a vision model's yes makes it a candidate
    logos: pictures.avatar ? [{ origin: "web", how: "profile picture on Instagram", score: 0.3, png: pictures.avatar }] : [],
    social: summarize(profile, pictures, opts),
  };
}

// ------------------------------------------------------------------------------------ the pictures

const two = (n: number) => String(n).padStart(2, "0");

/** A picture saved next to a recording: fixtures/instagram/<name>/p01.png, …/avatar.jpg. Checked like a download. */
async function recordedPicture(dir: string | undefined, name: string): Promise<Uint8Array | null> {
  if (!dir) return null;
  for (const ext of ["png", "jpg", "jpeg"]) {
    const data = await fs.readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, `${name}.${ext}`)).catch(() => null);
    if (data && data.byteLength <= PICTURE_MAX_BYTES && pictureKind(data)) return new Uint8Array(data);
  }
  return null;
}

/** The profile picture and one picture per post, shrunk and counted. A picture that cannot be had is left out. */
async function loadPictures(profile: InstagramProfile, get: (which: "avatar" | number) => Promise<Uint8Array | null>): Promise<ProfilePictures> {
  const out: ProfilePictures = { avatar: null, posts: [] };
  const avatar = await get("avatar");
  if (avatar) out.avatar = toThumb(avatar, 320);
  const slots: (PostPicture | null)[] = profile.posts.map(() => null);
  // four at a time: quick enough for twelve posts, and not a burst against one server
  for (let start = 0; start < profile.posts.length; start += 4) {
    await Promise.all(
      profile.posts.slice(start, start + 4).map(async (_, k) => {
        const i = start + k;
        const data = await get(i);
        const png = data ? toThumb(data) : null;
        if (data && png) slots[i] = { post: i, png, colors: colorsOfPicture(data) };
      }),
    );
  }
  out.posts = slots.filter((s): s is PostPicture => !!s);
  return out;
}

/**
 * One public Instagram profile, ready to be registered as a source. Throws a SocialImportError whose code the
 * page can explain (no key, a refused key, no credits, a private or unknown profile, a timeout): the owner asked
 * for this source by name, so they are told why it is not there.
 *
 * Live: one Apify run per profile name in seven days (about $0.003), the pictures copied at once.
 * Recorded (APIFY_MOCK=true, or no key): only a recording for exactly this name is used; nothing is called.
 */
export async function instagramSource(input: unknown, opts: FetchProfileOptions & { company?: Parameters<typeof onOwnSite>[1]; session?: { social_live_reads?: number } } = {}): Promise<InstagramSource> {
  const handle = normalizeHandle(input);
  if (!handle) throw new SocialImportError("INVALID_HANDLE");
  const mock = opts.mock ?? apifyMock();

  const cached = mock ? null : await readCachedProfile(handle);
  if (cached === "missing") throw new SocialImportError("PROFILE_NOT_FOUND", "Apify said so within the last hour");
  if (cached) return toSource(cached.profile, cached.pictures, { company: opts.company, fromCache: true });

  // a paid read is about to happen: a session gets a few, so a typed list cannot run up the bill
  if (!mock && opts.session) {
    if ((opts.session.social_live_reads ?? 0) >= SOCIAL_LIVE_READS_MAX) throw new SocialImportError("LIVE_LIMIT");
    opts.session.social_live_reads = (opts.session.social_live_reads ?? 0) + 1; // counted before the call: a miss is charged too
  }
  let fetched: FetchedProfile;
  try {
    fetched = await fetchInstagramProfile(handle, { ...opts, mock });
  } catch (err) {
    // a name Instagram does not have is charged like one it has: do not ask again for an hour. Only when Apify
    // said so outright: an empty or cut-off answer must not lock an existing profile out for an hour.
    if (!mock && err instanceof SocialImportError && err.code === "PROFILE_NOT_FOUND" && err.cacheable && !handle.endsWith(".specimen")) await writeMissingProfile(handle);
    throw err;
  }
  const profile = normalizeProfile(fetched.raw, fetched);
  const doFetch = opts.fetchImpl ?? fetch;
  const pictures =
    fetched.via === "recording"
      ? await loadPictures(profile, (which) => recordedPicture(fetched.picturesDir, which === "avatar" ? "avatar" : `p${two(which + 1)}`))
      : await loadPictures(profile, (which) => downloadPicture(which === "avatar" ? profile.avatar_url : profile.posts[which].image_url, doFetch));
  if (fetched.via === "apify") await writeCachedProfile(profile, pictures);
  return toSource(profile, pictures, { company: opts.company });
}
