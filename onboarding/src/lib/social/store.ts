// What was read from an Instagram profile, kept so the same name is not paid for twice in a week.
// Stored in ClickHouse `files` under the scope "social-import" (no file on the local disk), like the brand scan:
//   instagram_<name>.json           the profile in our own terms, and the colours counted in each picture
//   instagram_<name>_avatar.png     the profile picture
//   instagram_<name>_p01.png …      the post pictures, already shrunk
// The pictures are part of the entry on purpose: Instagram's links to them expire within days, so a profile
// that is reused from here never asks Instagram's servers again. A name Instagram does not have is remembered
// for an hour, because Apify charges for that answer too.

import { chReadFile, chSaveFile } from "../clickhouse";
import { NOT_FOUND_TTL_MS, SOCIAL_CACHE_TTL_MS } from "./config";
import type { PictureColor } from "./images";
import type { InstagramProfile } from "./types";

const SCOPE = "social-import";
const useMemoryFallback = () => process.env.ONBOARDING_MEMORY_FALLBACK === "1";
/** The function that stores a file; a test swaps it to make the write fail. */
export const saver = { save: chSaveFile };
const memCache = new Map<string, Buffer>();

/** A picture of a post: which post (index in profile.posts), the stored copy and the colours counted in the original. */
export type PostPicture = { post: number; png: Uint8Array; colors: PictureColor[] };
export type ProfilePictures = { avatar: Uint8Array | null; posts: PostPicture[] };

type CacheEntry =
  | { handle: string; fetched_at: string; profile: InstagramProfile; avatar: boolean; pictures: { post: number; colors: PictureColor[] }[] }
  | { handle: string; fetched_at: string; missing: true };

function key(handle: string, rest: string): string {
  if (!/^[a-z0-9._]{1,30}$/.test(handle)) throw new Error("invalid profile name");
  return `instagram_${handle}${rest}`;
}

async function readBlob(name: string): Promise<Buffer | null> {
  if (useMemoryFallback()) return memCache.get(name) ?? null;
  try {
    return (await chReadFile(SCOPE, name))?.data ?? null;
  } catch {
    return null; // no store: the profile is simply fetched again
  }
}

async function writeBlob(name: string, data: Uint8Array | string, contentType: string): Promise<void> {
  const buf = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
  if (useMemoryFallback()) {
    memCache.set(name, buf);
    return;
  }
  // a failed save is not fatal (the profile is read again next time, and paid for again), but it is not silent: code only, never the key
  await saver.save(SCOPE, name, buf, contentType).catch((err: unknown) => {
    const code = (err as { code?: unknown } | null)?.code;
    console.error(`[social-import] cache write failed (${typeof code === "string" || typeof code === "number" ? code : "unknown"})`);
  });
}

async function readEntry(handle: string): Promise<CacheEntry | null> {
  const raw = await readBlob(key(handle, ".json"));
  if (!raw) return null;
  try {
    const entry = JSON.parse(raw.toString("utf8")) as CacheEntry;
    return entry?.fetched_at ? entry : null;
  } catch {
    return null;
  }
}

const fresh = (fetchedAt: string, ttl: number, now: number) => {
  const age = now - Date.parse(fetchedAt);
  return Number.isFinite(age) && age >= 0 && age < ttl;
};

export type CachedProfile = { profile: InstagramProfile; pictures: ProfilePictures };

/**
 * The stored profile with its pictures, unless it is older than seven days; "missing" when Apify said within
 * the last hour that Instagram has no such profile; null when nothing usable is stored.
 */
export async function readCachedProfile(handle: string, now = Date.now()): Promise<CachedProfile | "missing" | null> {
  const entry = await readEntry(handle);
  if (!entry) return null;
  if ("missing" in entry) return fresh(entry.fetched_at, NOT_FOUND_TTL_MS, now) ? "missing" : null;
  if (!entry.profile || !fresh(entry.fetched_at, SOCIAL_CACHE_TTL_MS, now)) return null;
  const avatar = entry.avatar ? await readBlob(key(handle, "_avatar.png")) : null;
  const posts: PostPicture[] = [];
  for (const [i, p] of (entry.pictures ?? []).entries()) {
    const png = await readBlob(key(handle, `_p${String(i + 1).padStart(2, "0")}.png`));
    if (png) posts.push({ post: p.post, png: new Uint8Array(png), colors: p.colors ?? [] });
  }
  return { profile: entry.profile, pictures: { avatar: avatar ? new Uint8Array(avatar) : null, posts } };
}

/** Stores a profile as read. The signed picture links are taken out first: they are of no use later and are not ours to keep. */
export async function writeCachedProfile(profile: InstagramProfile, pictures: ProfilePictures): Promise<void> {
  const clean: InstagramProfile = { ...profile, avatar_url: null, posts: profile.posts.map((p) => ({ ...p, image_url: null })) };
  const entry: CacheEntry = { handle: profile.handle, fetched_at: profile.fetched_at, profile: clean, avatar: !!pictures.avatar, pictures: pictures.posts.map((p) => ({ post: p.post, colors: p.colors })) };
  if (pictures.avatar) await writeBlob(key(profile.handle, "_avatar.png"), pictures.avatar, "image/png");
  for (const [i, p] of pictures.posts.entries()) await writeBlob(key(profile.handle, `_p${String(i + 1).padStart(2, "0")}.png`), p.png, "image/png");
  // the entry last: a reader that finds it also finds its pictures
  await writeBlob(key(profile.handle, ".json"), JSON.stringify(entry), "application/json");
}

export async function writeMissingProfile(handle: string, now = Date.now()): Promise<void> {
  const entry: CacheEntry = { handle, fetched_at: new Date(now).toISOString(), missing: true };
  await writeBlob(key(handle, ".json"), JSON.stringify(entry), "application/json");
}
