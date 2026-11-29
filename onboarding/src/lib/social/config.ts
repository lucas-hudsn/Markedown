// Settings for the social import (Instagram through Apify). Read on every call, not once at start-up, so tests
// can switch them and a key added to .env.local counts without a rebuild. Server only: the key never leaves this
// process. It goes into one request header (apify.ts) and nowhere else: not into a URL, a log, an error or a result.

const on = (v: string | undefined) => v === "true" || v === "1";
const off = (v: string | undefined) => v === "false" || v === "0";

/** APIFY_API_KEY is the name this repo documents; APIFY_TOKEN is Apify's own name for the same thing. */
const KEY_NAMES = ["APIFY_API_KEY", "APIFY_TOKEN", "APIFY_API_TOKEN"] as const;

/** The first of the three names that is set. */
export function apifyKey(): string {
  for (const name of KEY_NAMES) {
    const value = (process.env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
}

/**
 * APIFY_MOCK: recordings instead of the API. true: only fixtures/instagram/<handle>.json is used, nothing is
 * called and nothing is charged. false: the live API. Not set: live exactly when a key is there, so pasting the
 * key is the only step; without a key a recording still works, which keeps tests and key-less demos off the network.
 */
export function apifyMock(): boolean {
  const v = process.env.APIFY_MOCK?.trim().toLowerCase();
  if (on(v)) return true;
  if (off(v)) return false;
  return !apifyKey();
}

const DEFAULT_ACTOR = "apify~instagram-profile-scraper";

/** APIFY_INSTAGRAM_ACTOR: another actor with the same input and output, as "user~name" or an actor id. */
export function instagramActor(): string {
  const v = (process.env.APIFY_INSTAGRAM_ACTOR ?? "").trim().replace("/", "~");
  // it becomes part of a URL path: letters, digits, dots, dashes and one tilde, nothing else
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}(~[A-Za-z0-9][A-Za-z0-9._-]{0,60})?$/.test(v) ? v : DEFAULT_ACTOR;
}

export const APIFY_BASE = "https://api.apify.com/v2";
/** The run's own limit, in seconds, sent to Apify. The actor's default is hours; the synchronous endpoint gives up at 300 s. */
export const APIFY_RUN_TIMEOUT_S = 90;
/** How long we wait for the answer: a little longer, so Apify's own timeout answer arrives before we hang up. */
export const APIFY_CLIENT_TIMEOUT_MS = 100_000;
/** The most one run may cost. One profile is about $0.003 (28 Nov 2026); this is the ceiling if that ever changes. */
export const APIFY_MAX_CHARGE_USD = 0.02;
/** The most Instagram profiles one session may have read live (paid). Recordings and stored copies do not count. */
export const SOCIAL_LIVE_READS_MAX = 5;
/** How long a fetched profile is reused: the same handle is not paid for twice in a week. */
export const SOCIAL_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** A handle Instagram does not have is charged like one it has: remember the miss for an hour. */
export const NOT_FOUND_TTL_MS = 60 * 60 * 1000;
/** Posts read from one profile. The actor returns the latest 12. */
export const MAX_POSTS = 12;
