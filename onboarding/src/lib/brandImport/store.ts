// What the brand scan keeps on disk, next to the sessions in .data/ (nothing hosted):
//   .data/brand-import/cache/<domain>.json   one raw Firecrawl answer per website, reused for 7 days
//   .data/brand-import/cache/<domain>.png    the screenshot of that answer (its link expires after a day)

import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config";
import { CACHE_TTL_MS } from "./config";
import type { RawBranding } from "./types";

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

/** The screenshot that came with the cached answer, as long as that answer is still in use. */
export async function readCachedScreenshot(domain: string): Promise<Uint8Array | null> {
  if (!(await readCache(domain))) return null;
  try {
    return new Uint8Array(await fs.readFile(cachePath(domain).replace(/\.json$/, ".png")));
  } catch {
    return null;
  }
}

export async function writeCachedScreenshot(domain: string, png: Uint8Array): Promise<void> {
  const file = cachePath(domain).replace(/\.json$/, ".png");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, png);
}
