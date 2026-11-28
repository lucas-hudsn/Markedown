// One call to Firecrawl's scrape endpoint with the `branding` format, or a fixture in mock mode.
// Server only. The API key is read here and goes nowhere else: not into errors, logs or results.
//
// Plain fetch on purpose (see docs/experiments/firecrawl-branding.md): one POST does not need the SDK.

import fs from "node:fs/promises";
import path from "node:path";
import { FIRECRAWL_ENDPOINT, FIRECRAWL_TIMEOUT_MS, firecrawlApiKey, firecrawlMock } from "./config";
import { BrandImportError, type BrandImportErrorCode, type FirecrawlBranding, type RawBranding } from "./types";
import { normalizeUrl } from "./url";

export type FetchBrandingOptions = {
  /** tests hand in their own fetch; nothing else should */
  fetchImpl?: typeof fetch;
  apiKey?: string;
  mock?: boolean;
  timeoutMs?: number;
  /** pause before the one retry */
  retryDelayMs?: number;
  /** ask Firecrawl for a fresh read instead of its own cached copy */
  fresh?: boolean;
  fixturesDir?: string;
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** HTTP status and error body of a failed call → one of our codes. */
export function mapFirecrawlError(status: number, body: unknown): BrandImportErrorCode {
  const b = isObject(body) ? body : {};
  const code = typeof b.code === "string" ? b.code : "";
  const message = typeof b.error === "string" ? b.error : typeof b.message === "string" ? b.message : "";
  const said = `${code} ${message}`.toLowerCase();
  if (status === 402 || /insufficient[_ ]credits|payment required/.test(said)) return "NO_CREDITS";
  if (status === 429 || /rate limit/.test(said)) return "RATE_LIMITED";
  if (status === 408 || /timeout|timed out/.test(said)) return "TIMEOUT";
  if (status === 401) return "NOT_CONFIGURED";
  if (status === 403 || /not supported|no longer supported|blocked|forbidden|robots\.txt/.test(said)) return "SITE_BLOCKED";
  if (/dns|invalid url|url is invalid|unsupported protocol|err_name_not_resolved/.test(said)) return "INVALID_URL";
  if (status === 400 || status === 422) return "INVALID_URL";
  return "UNKNOWN";
}

/** A 2xx envelope → RawBranding. A page that answered "forbidden" to the scraper counts as blocked. */
export function readScrapeResponse(body: unknown, requestedUrl: string, extra: { mock: boolean; fixture?: string }): RawBranding {
  const envelope = isObject(body) ? body : {};
  if (envelope.success === false) throw new BrandImportError(mapFirecrawlError(200, envelope), "Firecrawl answered success: false");
  const data = isObject(envelope.data) ? envelope.data : {};
  const metadata = isObject(data.metadata) ? data.metadata : {};
  const pageStatus = typeof metadata.statusCode === "number" ? metadata.statusCode : 200;
  if (pageStatus === 401 || pageStatus === 403 || pageStatus === 451) throw new BrandImportError("SITE_BLOCKED", `the page answered ${pageStatus}`);
  if (pageStatus === 404 || pageStatus === 410) throw new BrandImportError("INVALID_URL", `the page answered ${pageStatus}`);
  return {
    requestedUrl,
    fetchedAt: new Date().toISOString(),
    mock: extra.mock,
    fixture: extra.fixture,
    branding: (isObject(data.branding) ? data.branding : {}) as FirecrawlBranding,
    screenshot: typeof data.screenshot === "string" ? data.screenshot : null,
    metadata,
    markdown: typeof data.markdown === "string" ? data.markdown.slice(0, 20_000) : null,
    warning: typeof data.warning === "string" ? data.warning : typeof envelope.warning === "string" ? envelope.warning : null,
  };
}

// ------------------------------------------------------------------------------------ mock mode

/** Hosts that play an error in mock mode, so every message can be seen without a key. */
const MOCK_ERRORS: Record<string, BrandImportErrorCode> = {
  "blocked.example": "SITE_BLOCKED",
  "timeout.example": "TIMEOUT",
  "no-credits.example": "NO_CREDITS",
  "rate-limited.example": "RATE_LIMITED",
  "unknown.example": "UNKNOWN",
};

export function fixturesDir(): string {
  return path.join(process.cwd(), "fixtures", "branding");
}

/** A fixture recorded for exactly this domain wins; otherwise "dark" and "sparse" in the name pick those; else the complete one. */
async function fromFixture(url: string, domain: string, dir: string): Promise<RawBranding> {
  const played = MOCK_ERRORS[domain];
  if (played) throw new BrandImportError(played, `mock mode plays ${played} for ${domain}`);
  const own = `${domain.replace(/[^a-z0-9.-]/g, "_")}.json`;
  const names = [own, /dark/.test(domain) ? "dark.json" : /sparse|minimal/.test(domain) ? "sparse.json" : "complete.json"];
  for (const name of names) {
    let body: unknown;
    try {
      body = JSON.parse(await fs.readFile(path.join(dir, name), "utf8"));
    } catch {
      continue;
    }
    return readScrapeResponse(body, url, { mock: true, fixture: name });
  }
  throw new BrandImportError("UNKNOWN", `no fixture found in ${dir}`);
}

/**
 * The answer recorded for exactly this domain (fixtures/branding/<domain>.json), or null.
 * Used where a made-up sample would do harm: as a source of a real onboarding.
 */
export async function recordedAnswer(inputUrl: string, dir: string = fixturesDir()): Promise<RawBranding | null> {
  const { url, domain } = normalizeUrl(inputUrl);
  const name = `${domain.replace(/[^a-z0-9.-]/g, "_")}.json`;
  try {
    const body = JSON.parse(await fs.readFile(path.join(dir, name), "utf8")) as { _fixture?: { handwritten?: boolean } };
    if (body._fixture?.handwritten !== false) return null; // only a real, recorded answer
    return readScrapeResponse(body, url, { mock: true, fixture: name });
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------ the call

/**
 * The brand of one website, as Firecrawl sees it. Throws a BrandImportError with a code the UI can explain.
 * One retry after a timeout or a 5xx answer; none after a 4xx.
 */
export async function fetchBranding(inputUrl: string, opts: FetchBrandingOptions = {}): Promise<RawBranding> {
  const { url, domain } = normalizeUrl(inputUrl);
  if (opts.mock ?? firecrawlMock()) return fromFixture(url, domain, opts.fixturesDir ?? fixturesDir());

  const apiKey = opts.apiKey ?? firecrawlApiKey();
  if (!apiKey) throw new BrandImportError("NOT_CONFIGURED", "FIRECRAWL_API_KEY is empty");
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? FIRECRAWL_TIMEOUT_MS;

  let last = new BrandImportError("UNKNOWN");
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt > 1) await sleep(opts.retryDelayMs ?? 1500);
    let res: Response;
    try {
      res = await doFetch(FIRECRAWL_ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          formats: ["branding", "screenshot", "markdown"],
          onlyMainContent: true,
          // Firecrawl's own limit, a little under ours, so its timeout answer arrives before we hang up
          timeout: Math.max(1000, timeoutMs - 5000),
          ...(opts.fresh ? { maxAge: 0 } : {}),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      last = name === "TimeoutError" || name === "AbortError" ? new BrandImportError("TIMEOUT", `no answer within ${timeoutMs} ms`) : new BrandImportError("UNKNOWN", "the request did not reach Firecrawl");
      continue; // a timeout or a dropped connection: try once more
    }

    const body: unknown = await res.json().catch(() => null);
    if (res.ok) return readScrapeResponse(body, url, { mock: false });

    last = new BrandImportError(mapFirecrawlError(res.status, body), `Firecrawl answered ${res.status}`, res.status);
    const retry = res.status >= 500 || res.status === 408;
    if (!retry) break;
  }
  throw last;
}
