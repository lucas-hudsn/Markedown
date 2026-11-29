// Types for reading a company's public Instagram profile through Apify.
// Everything Apify sends is untrusted and optional: the raw types are loose on purpose, and instagram.ts checks
// every value at run time before it reaches a profile. No import from Node here: the page uses these types too.

/** One row of `latestPosts` as apify/instagram-profile-scraper returns it. Every field may be missing or null. */
export type RawInstagramPost = {
  id?: unknown;
  shortCode?: unknown;
  type?: unknown; // "Image" | "Video" | "Sidecar" (a carousel)
  caption?: unknown;
  hashtags?: unknown;
  mentions?: unknown;
  url?: unknown;
  commentsCount?: unknown;
  likesCount?: unknown;
  displayUrl?: unknown; // signed CDN link of the picture, or of a video's cover; it expires within days
  images?: unknown;
  alt?: unknown;
  timestamp?: unknown;
  isPinned?: unknown;
  [key: string]: unknown;
};

/** One dataset item of apify/instagram-profile-scraper (field names checked against its schema, 28 Nov 2026). */
export type RawInstagramProfile = {
  username?: unknown;
  url?: unknown;
  fullName?: unknown;
  biography?: unknown;
  externalUrl?: unknown;
  followersCount?: unknown;
  followsCount?: unknown;
  postsCount?: unknown;
  isBusinessAccount?: unknown;
  businessCategoryName?: unknown;
  private?: unknown;
  verified?: unknown;
  isRestrictedProfile?: unknown;
  profilePicUrl?: unknown;
  profilePicUrlHD?: unknown;
  latestPosts?: unknown;
  /** set instead of a profile when the actor found none: "not_found", "no_items" */
  error?: unknown;
  errorDescription?: unknown;
  [key: string]: unknown;
};

export type InstagramPost = {
  url: string; // https://www.instagram.com/p/<shortCode>/
  type: "image" | "video" | "carousel";
  caption: string;
  hashtags: string[]; // lower case, without "#"
  posted_at: string | null; // ISO 8601
  likes: number | null;
  comments: number | null;
  pinned: boolean;
  /** Signed CDN link of the picture. Used once, when the profile is fetched; never stored in a session or sent to the page. */
  image_url: string | null;
};

/** A profile in our own terms: only the fields this feature reads. Other accounts' data is dropped before this. */
export type InstagramProfile = {
  handle: string; // lower case, without "@"
  full_name: string | null;
  bio: string | null;
  external_url: string | null; // the link in the bio
  followers: number | null;
  following: number | null;
  posts_total: number | null;
  verified: boolean;
  category: string | null; // what a business account files itself under
  avatar_url: string | null; // signed CDN link, like image_url
  posts: InstagramPost[]; // the latest ones, newest first as Instagram shows them (a pinned post can be older)
  fetched_at: string;
  via: "apify" | "recording";
  /** true for an invented profile from fixtures/instagram (marked `handwritten`): a specimen, not a real account */
  specimen: boolean;
};

/**
 * What was taken from a profile, kept on the source so card 2 can show it. Captions are the brand's own words;
 * the numbers are Instagram's. No link to Instagram's picture servers is in here: the pictures are stored copies.
 */
export type SocialSummary = {
  network: "instagram";
  handle: string;
  full_name: string | null;
  bio: string | null;
  external_url: string | null;
  /** the bio link against the company's website: "match" same site, "other" a different one, "none" no link or no website known */
  site_match: "match" | "other" | "none";
  followers: number | null;
  following: number | null;
  posts_total: number | null;
  verified: boolean;
  category: string | null;
  posts: {
    url: string;
    type: InstagramPost["type"];
    caption: string; // cut to 400 characters
    posted_at: string | null;
    likes: number | null;
    comments: number | null;
    hashtags: string[];
    thumb: number | null; // which of the source's pictures shows this post (1 = the first), null when none was stored
    colors: string[]; // flat colours counted in that picture, strongest first; empty for a photo
  }[];
  /** hashtags by how many of the read posts carry them */
  hashtags: { tag: string; posts: number }[];
  /** counted by code in the bio and the captions: what the voice reading had to work with */
  words: {
    captions: number; // posts with a caption
    words: number; // words in the bio and the captions together
    about_itself: number; // sentences in which the company speaks of itself ("we", "our"): only these are shown to the model
    questions: number; // captions that ask the reader something
    with_emoji: number; // captions with at least one emoji
    addresses_reader: number; // captions that say "you" / "your" / "du" / "ihr" / "Sie"
  };
  pictures: number; // post pictures stored with the source
  via: "apify" | "recording";
  specimen: boolean;
  fetched_at: string;
  from_cache: boolean;
};

/** An Instagram profile linked from a page of the company's own site: proposed in card 2, read only when the owner says so. */
export type SocialLink = { network: "instagram"; handle: string; from: string };

export type SocialImportErrorCode =
  | "NOT_CONFIGURED" // no key on this server
  | "KEY_REFUSED" // Apify answered 401 or 403
  | "NO_CREDITS"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "INVALID_HANDLE"
  | "PROFILE_NOT_FOUND"
  | "PRIVATE_PROFILE"
  | "RESTRICTED_PROFILE"
  | "EMPTY_PROFILE" // a profile with no posts, no bio and no followers: nothing to read, nothing worth remembering
  | "ACTOR_NOT_FOUND" // APIFY_INSTAGRAM_ACTOR names an actor Apify does not have
  | "LIVE_LIMIT" // this session already read its share of profiles live
  | "NOT_RECORDED" // APIFY_MOCK is on and no recording exists for this handle
  | "UNKNOWN";

/** One sentence per code, for the row in card 2 and for the guide: what happened and what to do next. */
export const SOCIAL_ERROR_MESSAGES: Record<SocialImportErrorCode, string> = {
  NOT_CONFIGURED: "Reading Instagram is not switched on for this setup yet. Ask the person who runs your Markedown setup to turn it on, or drop in a file instead.",
  KEY_REFUSED: "The connection that reads Instagram was turned down, so I cannot read the profile right now. Ask the person who runs your Markedown setup to check it, or drop in a file instead.",
  NO_CREDITS: "The service that reads Instagram has run out of its allowance. Ask the person who runs your Markedown setup to top it up, then try again.",
  RATE_LIMITED: "Instagram is getting too many requests right now. Try again in a minute.",
  TIMEOUT: "Instagram did not answer in time. Try again in a minute.",
  INVALID_HANDLE: "That is not an Instagram profile name. Use the name as it stands in the profile's address, like @yourcompany.",
  PROFILE_NOT_FOUND: "Instagram has no public profile with that name. Check the spelling.",
  PRIVATE_PROFILE: "That profile is private, so its posts cannot be read.",
  RESTRICTED_PROFILE: "Instagram shows that profile only to signed-in or adult visitors, so it cannot be read from here.",
  EMPTY_PROFILE: "That Instagram account has no posts and no description yet, so there is nothing to read.",
  ACTOR_NOT_FOUND: "The tool set up to read Instagram could not be found. Ask the person who runs your Markedown setup to fix it, or drop in a file instead.",
  LIVE_LIMIT: "You have reached the limit of 5 new Instagram profiles for this session. Profiles already read are kept; drop in a file for anything else.",
  NOT_RECORDED: "This setup is running in demo mode, and I have no saved copy of that profile. Ask the person who runs your Markedown setup to switch to live reading, or try another address.",
  UNKNOWN: "The Instagram profile could not be read. Try again in a minute.",
};

export class SocialImportError extends Error {
  code: SocialImportErrorCode;
  /** HTTP status of Apify's answer, when there was one. For the server log only. */
  status?: number;
  /**
   * PROFILE_NOT_FOUND only: true when Apify or the actor said outright that no such profile exists. Only then
   * the name is remembered as missing for an hour; an empty or broken answer says nothing about the name.
   */
  cacheable?: boolean;
  constructor(code: SocialImportErrorCode, detail?: string, status?: number) {
    // `detail` never carries the key or a response body: it is written by this module from fixed words
    super(detail ?? SOCIAL_ERROR_MESSAGES[code]);
    this.name = "SocialImportError";
    this.code = code;
    this.status = status;
  }
}

/** The sentence for the owner, for any error. Plain words only, never a service's own words: they may name the account or a run. */
export function socialFailure(err: unknown): string {
  return SOCIAL_ERROR_MESSAGES[err instanceof SocialImportError ? err.code : "UNKNOWN"];
}
