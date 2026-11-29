// One run of Apify's Instagram profile reader for one profile name, or a recording of such an answer.
// Server only. The key is read here and goes into one request header: not into the address, an error, a log or
// a result. Plain fetch on purpose, like the Firecrawl client next door: one POST does not need Apify's SDK.
//
// The call (https://docs.apify.com/api/v2/act-run-sync-get-dataset-items-post, checked 28 Nov 2026):
//   POST /v2/actors/apify~instagram-profile-scraper/run-sync-get-dataset-items   body { usernames: ["name"] }
//   201 with a bare JSON array of dataset items; a profile that does not exist is an item with `error`.
//   The endpoint itself gives up after 300 s with 408; we set a much shorter run timeout.

import fs from "node:fs/promises";
import path from "node:path";
import { APIFY_BASE, APIFY_CLIENT_TIMEOUT_MS, APIFY_MAX_CHARGE_USD, APIFY_RUN_TIMEOUT_S, apifyKey, apifyMock, instagramActor } from "./config";
import { normalizeHandle } from "./handle";
import { SocialImportError, type RawInstagramProfile, type SocialImportErrorCode } from "./types";

export type FetchProfileOptions = {
  /** tests hand in their own fetch; nothing else should */
  fetchImpl?: typeof fetch;
  apiKey?: string;
  mock?: boolean;
  timeoutMs?: number;
  /** pause before the one retry */
  retryDelayMs?: number;
  fixturesDir?: string;
  actor?: string;
};

/** What a fetch gives back: the raw item, and where it came from. */
export type FetchedProfile = {
  raw: RawInstagramProfile;
  via: "apify" | "recording";
  /** an invented profile written by hand for tests and demos, not an answer Apify ever gave */
  specimen: boolean;
  /** recordings only: the folder that holds the pictures saved with it (avatar.png, p01.png …), if any */
  picturesDir?: string;
  fetchedAt: string;
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * HTTP status and error body of a failed call → one of our codes. Apify's API answers
 * { error: { type, message } }; the actor's own rows and its other endpoint answer { error: "word" }. Both are read.
 * The status decides first: Apify's documented type names and the ones seen in real answers differ.
 */
export function mapApifyError(status: number, body: unknown): SocialImportErrorCode {
  const b = isObject(body) ? body : {};
  const e = b.error;
  const type = isObject(e) && typeof e.type === "string" ? e.type : typeof e === "string" ? e : "";
  const message = isObject(e) && typeof e.message === "string" ? e.message : typeof b.errorDescription === "string" ? b.errorDescription : "";
  const said = `${type} ${message}`.toLowerCase();
  if (status === 401 || status === 403) return "KEY_REFUSED";
  if (status === 402 || /not-enough-usage|usage-limit|payment-required|insufficient credit|not enough credit/.test(said)) return "NO_CREDITS";
  if (status === 429 || /rate-limit/.test(said)) return "RATE_LIMITED";
  if (status === 408 || /timeout|timed[- ]out/.test(said)) return "TIMEOUT";
  if (status === 404) return /profile|not_found/.test(said) && !/actor|record/.test(said) ? "PROFILE_NOT_FOUND" : "ACTOR_NOT_FOUND";
  // A run that failed or was aborted answers 400 "run-failed". The name was checked before the request, so a 400
  // is about the name only when Apify says the input is invalid; anything else is "try again", not "fix your name".
  if (/run-failed|did not succeed/.test(said)) return "UNKNOWN";
  if (status === 400) return /invalid-input/.test(said) ? "INVALID_HANDLE" : "UNKNOWN";
  return "UNKNOWN";
}

/**
 * A 2xx answer → the one profile in it. Throws when the answer holds no usable profile: an empty list, a row
 * that says "not_found", a private or an age-gated account. A missing profile arrives as a row with `error`,
 * so an empty or unreadable answer is a failed run (UNKNOWN, "try again"), not a statement about the name.
 */
export function readItems(body: unknown, handle: string): RawInstagramProfile {
  const items = Array.isArray(body) ? body.filter(isObject) : [];
  if (!items.length) throw new SocialImportError("UNKNOWN", "the answer holds no profile");
  const item = (items.find((i) => typeof i.username === "string" && i.username.toLowerCase() === handle) ?? items[0]) as RawInstagramProfile;
  if (typeof item.error === "string" && item.error) {
    // "not_found": no such profile. "no_items": "empty or private data" in the actor's own words; which of the
    // two it was is not said, so the owner is told to check the name.
    const word = item.error.toLowerCase();
    const err = new SocialImportError(/not_found|no_items/.test(word) ? "PROFILE_NOT_FOUND" : /private/.test(word) ? "PRIVATE_PROFILE" : "UNKNOWN", "the actor's row carries an error instead of a profile");
    // only the outright "not_found" is remembered; "no_items" may be a blocked run on a profile that exists
    if (/not_found/.test(word)) err.cacheable = true;
    throw err;
  }
  if (item.private === true) throw new SocialImportError("PRIVATE_PROFILE", "the profile is private");
  const posts = Array.isArray(item.latestPosts) ? item.latestPosts.length : 0;
  if (item.isRestrictedProfile === true && !posts) throw new SocialImportError("RESTRICTED_PROFILE", "the profile is restricted");
  if (typeof item.username !== "string" || !item.username.trim()) throw new SocialImportError("PROFILE_NOT_FOUND", "the answer names no profile");
  // A fully empty account (no posts, no bio, no followers) is blocked or unused: nothing to read, and not cached.
  const bio = typeof item.biography === "string" ? item.biography.trim() : "";
  const followers = typeof item.followersCount === "number" ? item.followersCount : 0;
  if (!posts && !bio && !(followers > 0)) throw new SocialImportError("EMPTY_PROFILE", "no posts, no bio, no followers");
  return item;
}

// ------------------------------------------------------------------------------------ recordings

/** Profile names that play an error in mock mode, so every message can be seen without a key. They are never sent to Apify. */
const MOCK_ERRORS: Record<string, SocialImportErrorCode> = {
  "notfound.specimen": "PROFILE_NOT_FOUND",
  "private.specimen": "PRIVATE_PROFILE",
  "restricted.specimen": "RESTRICTED_PROFILE",
  "nocredits.specimen": "NO_CREDITS",
  "badkey.specimen": "KEY_REFUSED",
  "ratelimited.specimen": "RATE_LIMITED",
  "timeout.specimen": "TIMEOUT",
  "empty.specimen": "EMPTY_PROFILE",
};

/** True for a profile name that plays an error in mock mode: trying it costs nothing and sends nothing. */
export const playsMockError = (handle: string): boolean => handle in MOCK_ERRORS;

export function fixturesDir(): string {
  return path.join(process.cwd(), "fixtures", "instagram");
}

type Fixture = { _fixture?: { handwritten?: boolean; recorded_at?: string }; items?: unknown };

/**
 * The answer kept for exactly this profile name in fixtures/instagram/<name>.json, or null. There is no stand-in:
 * another profile's recording as this company's source would put someone else's words and colours into its brand file.
 */
export async function recording(handle: string, dir: string = fixturesDir()): Promise<FetchedProfile | null> {
  let body: Fixture;
  try {
    body = JSON.parse(await fs.readFile(path.join(dir, `${handle}.json`), "utf8")) as Fixture;
  } catch {
    return null;
  }
  const raw = readItems(body.items, handle);
  const recordedAt = typeof body._fixture?.recorded_at === "string" && Number.isFinite(Date.parse(body._fixture.recorded_at)) ? body._fixture.recorded_at : new Date().toISOString();
  return { raw, via: "recording", specimen: body._fixture?.handwritten !== false, picturesDir: path.join(/*turbopackIgnore: true*/ dir, handle), fetchedAt: recordedAt };
}

/** The profile names that have a recording: the page uses it to say up front which ones can be read without a key. */
export async function recordedHandles(dir: string = fixturesDir()): Promise<string[]> {
  const names = await fs.readdir(/*turbopackIgnore: true*/ dir).catch(() => [] as string[]);
  return names.filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)).filter((n) => normalizeHandle(n) === n).sort();
}

// ------------------------------------------------------------------------------------ the call

/**
 * One public Instagram profile, as Apify's reader returns it. Throws a SocialImportError with a code the page
 * can explain. One retry after a dropped connection, a 5xx or a 429; none after a timeout or any other 4xx:
 * a run that timed out on our side may still be charged, and asking again would pay twice.
 */
export async function fetchInstagramProfile(input: string, opts: FetchProfileOptions = {}): Promise<FetchedProfile> {
  const handle = normalizeHandle(input);
  if (!handle) throw new SocialImportError("INVALID_HANDLE");
  const dir = opts.fixturesDir ?? fixturesDir();
  const apiKey = opts.apiKey ?? apifyKey();
  const played = MOCK_ERRORS[handle];

  if (opts.mock ?? apifyMock()) {
    if (played) throw new SocialImportError(played, `mock mode plays ${played} for this name`);
    const kept = await recording(handle, dir);
    if (kept) return kept;
    // nothing recorded: say what would make it readable. Without a key that is the key.
    throw new SocialImportError(apiKey ? "NOT_RECORDED" : "NOT_CONFIGURED");
  }
  // An invented profile is never asked for at Apify: a name Instagram does not have is charged like one it has.
  const specimen = await recording(handle, dir).catch(() => null);
  if (specimen?.specimen) return specimen;
  if (played || handle.endsWith(".specimen")) throw new SocialImportError(played ?? "PROFILE_NOT_FOUND", "a specimen name is not sent to Apify");
  if (!apiKey) throw new SocialImportError("NOT_CONFIGURED");

  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? APIFY_CLIENT_TIMEOUT_MS;
  // the run's own limit, a little under ours, so Apify's timeout answer arrives before we hang up
  const runSeconds = Math.max(5, Math.min(APIFY_RUN_TIMEOUT_S, Math.floor(timeoutMs / 1000) - 5));
  const query = new URLSearchParams({ timeout: String(runSeconds), maxTotalChargeUsd: String(APIFY_MAX_CHARGE_USD), omit: "relatedProfiles,latestIgtvVideos" });
  const url = `${APIFY_BASE}/actors/${opts.actor ?? instagramActor()}/run-sync-get-dataset-items?${query}`;

  let last = new SocialImportError("UNKNOWN");
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt > 1) await sleep(opts.retryDelayMs ?? 1500);
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ usernames: [handle] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") throw new SocialImportError("TIMEOUT", `no answer within ${timeoutMs} ms`);
      last = new SocialImportError("UNKNOWN", "the request did not reach Apify");
      continue; // a dropped connection: try once more
    }
    const body: unknown = await res.json().catch(() => null);
    if (res.ok) return { raw: readItems(body, handle), via: "apify", specimen: false, fetchedAt: new Date().toISOString() };

    last = new SocialImportError(mapApifyError(res.status, body), `Apify answered ${res.status}`, res.status);
    if (last.code === "PROFILE_NOT_FOUND") last.cacheable = true; // Apify's own 404 for the profile
    if (!(res.status >= 500 || res.status === 429)) break;
  }
  throw last;
}
