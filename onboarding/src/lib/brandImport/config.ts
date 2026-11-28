// Settings for the brand import experiment. Read on every call (not once at start-up) so tests can switch them.
// Server only: the key never leaves this process.

const on = (v: string | undefined) => v === "true" || v === "1";
const off = (v: string | undefined) => v === "false" || v === "0";

/** FEATURE_BRAND_IMPORT: the whole feature. Off unless set to true. */
export function brandImportEnabled(): boolean {
  return on(process.env.FEATURE_BRAND_IMPORT?.trim().toLowerCase());
}

/**
 * FIRECRAWL_MOCK: fixtures instead of the API. On by default in development and tests,
 * off by default only when NODE_ENV is "production". An explicit true/false always wins.
 */
export function firecrawlMock(): boolean {
  const v = process.env.FIRECRAWL_MOCK?.trim().toLowerCase();
  if (on(v)) return true;
  if (off(v)) return false;
  return process.env.NODE_ENV !== "production";
}

export function firecrawlApiKey(): string {
  return (process.env.FIRECRAWL_API_KEY ?? "").trim();
}

export const FIRECRAWL_ENDPOINT = "https://api.firecrawl.dev/v2/scrape";
/** how long one attempt may take on our side */
export const FIRECRAWL_TIMEOUT_MS = 45_000;
/** how long a cached response for a domain is reused */
export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
