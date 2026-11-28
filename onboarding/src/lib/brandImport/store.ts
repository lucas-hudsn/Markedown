// Brand-scan cache stored in ClickHouse `files` (scope: "brand-import", zero local disk files).
//   <domain>.json   one raw Firecrawl answer per website, reused for 7 days
//   <domain>.png    the screenshot of that answer (its link expires after a day)

import { chReadFile, chSaveFile } from "../clickhouse";
import { CACHE_TTL_MS } from "./config";
import type { RawBranding } from "./types";

const SCOPE = "brand-import";
const useMemoryFallback = () => process.env.ONBOARDING_MEMORY_FALLBACK === "1";

const memCache = new Map<string, Buffer>();

type CacheEntry = { domain: string; fetched_at: string; raw: RawBranding };

function cacheKey(domain: string, ext: "json" | "png"): string {
  const name = domain.toLowerCase().replace(/[^a-z0-9.-]/g, "_").slice(0, 200);
  if (!name || name.startsWith(".")) throw new Error("invalid domain");
  return `${name}.${ext}`;
}

async function readBlob(key: string): Promise<Buffer | null> {
  if (useMemoryFallback()) return memCache.get(key) ?? null;
  try {
    const hit = await chReadFile(SCOPE, key);
    return hit?.data ?? null;
  } catch {
    return null;
  }
}

async function writeBlob(key: string, data: Uint8Array | string, contentType: string): Promise<void> {
  const buf = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
  if (useMemoryFallback()) {
    memCache.set(key, buf);
    return;
  }
  await chSaveFile(SCOPE, key, buf, contentType).catch(() => {});
}

/** The stored scrape for this domain, unless it is older than seven days. */
export async function readCache(domain: string, now = Date.now()): Promise<CacheEntry | null> {
  const raw = await readBlob(cacheKey(domain, "json"));
  if (!raw) return null;
  try {
    const entry = JSON.parse(raw.toString("utf8")) as CacheEntry;
    if (!entry?.raw || !entry.fetched_at) return null;
    const age = now - Date.parse(entry.fetched_at);
    return Number.isFinite(age) && age >= 0 && age < CACHE_TTL_MS ? entry : null;
  } catch {
    return null;
  }
}

export async function writeCache(domain: string, raw: RawBranding): Promise<void> {
  const payload: CacheEntry = { domain, fetched_at: raw.fetchedAt, raw };
  await writeBlob(cacheKey(domain, "json"), JSON.stringify(payload), "application/json");
}

/** The screenshot that came with the cached answer, as long as that answer is still in use. */
export async function readCachedScreenshot(domain: string): Promise<Uint8Array | null> {
  if (!(await readCache(domain))) return null;
  const raw = await readBlob(cacheKey(domain, "png"));
  return raw ? new Uint8Array(raw) : null;
}

export async function writeCachedScreenshot(domain: string, png: Uint8Array): Promise<void> {
  await writeBlob(cacheKey(domain, "png"), png, "image/png");
}
