// Files of the brand import experiment, next to the sessions in .data/ (nothing hosted):
//   .data/brand-import/cache/<domain>.json        one raw scrape per website, reused for 7 days
//   .data/brand-import/sessions/<sessionId>.json  where a session stands: draft, saved or skipped
//   .data/brand-profiles/<profileId>.json         the confirmed brand profile

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config";
import { CACHE_TTL_MS } from "./config";
import type { BrandImportState, BrandProfile, RawBranding } from "./types";

const SESSION_ID = /^[a-z0-9]{8,32}$/;
const PROFILE_ID = /^bp_[a-f0-9]{16}$/;

export const newProfileId = () => `bp_${randomBytes(8).toString("hex")}`;
export const isProfileId = (id: unknown): id is string => typeof id === "string" && PROFILE_ID.test(id);

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.rename(tmp, file);
}

// ------------------------------------------------------------------------------------ cache

type CacheEntry = { domain: string; fetched_at: string; raw: RawBranding };

function cachePath(domain: string): string {
  const name = domain.toLowerCase().replace(/[^a-z0-9.-]/g, "_").slice(0, 200);
  if (!name || name.startsWith(".")) throw new Error("invalid domain");
  return path.join(config.dataDir, "brand-import", "cache", `${name}.json`);
}

/** The stored scrape for this domain, unless it is older than seven days. */
export async function readCache(domain: string, now = Date.now()): Promise<CacheEntry | null> {
  const entry = await readJson<CacheEntry>(cachePath(domain));
  if (!entry?.raw || !entry.fetched_at) return null;
  const age = now - Date.parse(entry.fetched_at);
  return Number.isFinite(age) && age >= 0 && age < CACHE_TTL_MS ? entry : null;
}

export async function writeCache(domain: string, raw: RawBranding): Promise<void> {
  await writeJson(cachePath(domain), { domain, fetched_at: raw.fetchedAt, raw } satisfies CacheEntry);
}

// ------------------------------------------------------------------------------------ session state

function statePath(sessionId: string): string {
  if (!SESSION_ID.test(sessionId)) throw new Error("invalid session id");
  return path.join(config.dataDir, "brand-import", "sessions", `${sessionId}.json`);
}

export const loadState = (sessionId: string) => readJson<BrandImportState>(statePath(sessionId));

export async function saveState(state: BrandImportState): Promise<void> {
  state.updated_at = new Date().toISOString();
  await writeJson(statePath(state.session_id), state);
}

// ------------------------------------------------------------------------------------ profiles

function profilePath(id: string): string {
  if (!PROFILE_ID.test(id)) throw new Error("invalid profile id");
  return path.join(config.dataDir, "brand-profiles", `${id}.json`);
}

export const loadProfile = (id: string) => readJson<BrandProfile>(profilePath(id));
export const saveProfile = (profile: BrandProfile) => writeJson(profilePath(profile.id), profile);
