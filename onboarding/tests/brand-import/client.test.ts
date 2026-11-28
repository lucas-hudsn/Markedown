import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchBranding, mapFirecrawlError, recordedAnswer } from "@/lib/brandImport/firecrawlClient";
import { BrandImportError, ERROR_MESSAGES, type BrandImportErrorCode } from "@/lib/brandImport/types";

// Every HTTP answer in this file comes from a fake handed to fetchBranding. The real fetch is blocked in tests/setup.mjs.

type Call = { url: string; init: RequestInit };
type Answer = { status: number; body?: unknown } | Error;

function fakeFetch(answers: Answer[]) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (next instanceof Error) throw next;
    return new Response(next.body === undefined ? null : JSON.stringify(next.body), { status: next.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { impl, calls };
}

const live = (f: { impl: typeof fetch }, extra: object = {}) => ({ mock: false, apiKey: "fc-test-key", fetchImpl: f.impl, retryDelayMs: 0, timeoutMs: 6000, ...extra });
const ok = { status: 200, body: { success: true, data: { branding: { colors: { primary: "#FF6B35" } }, screenshot: "https://storage.example/shot.png", markdown: "# Hi", metadata: { statusCode: 200, sourceURL: "https://example.com/" } } } };

async function codeOf(run: Promise<unknown>): Promise<BrandImportErrorCode> {
  try {
    await run;
  } catch (err) {
    assert.ok(err instanceof BrandImportError, `expected a BrandImportError, got ${err}`);
    return err.code;
  }
  assert.fail("expected the call to fail");
}

const timeoutError = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

test("the request: endpoint, bearer key, the three formats, main content only", async () => {
  const f = fakeFetch([ok]);
  const raw = await fetchBranding("example.com/?utm_source=newsletter", live(f));
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, "https://api.firecrawl.dev/v2/scrape");
  assert.equal(f.calls[0].init.method, "POST");
  const headers = f.calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer fc-test-key");
  assert.equal(headers["Content-Type"], "application/json");
  const body = JSON.parse(String(f.calls[0].init.body));
  assert.equal(body.url, "https://example.com/"); // normalised, tracking stripped
  assert.deepEqual(body.formats, ["branding", "screenshot", "markdown"]);
  assert.equal(body.onlyMainContent, true);
  assert.equal(body.timeout, 1000); // ms, a little under our own limit
  assert.equal("maxAge" in body, false);
  assert.ok(f.calls[0].init.signal instanceof AbortSignal);

  assert.equal(raw.mock, false);
  assert.equal(raw.requestedUrl, "https://example.com/");
  assert.deepEqual(raw.branding, { colors: { primary: "#FF6B35" } });
  assert.equal(raw.screenshot, "https://storage.example/shot.png");
  assert.equal(raw.markdown, "# Hi");
});

test("a forced re-import asks Firecrawl for a fresh read", async () => {
  const f = fakeFetch([ok]);
  await fetchBranding("example.com", live(f, { fresh: true }));
  assert.equal(JSON.parse(String(f.calls[0].init.body)).maxAge, 0);
});

test("402 → NO_CREDITS, no retry", async () => {
  const f = fakeFetch([{ status: 402, body: { success: false, error: "Payment required to access this resource.", code: "insufficient_credits" } }]);
  assert.equal(await codeOf(fetchBranding("example.com", live(f))), "NO_CREDITS");
  assert.equal(f.calls.length, 1);
});

test("429 → RATE_LIMITED, no retry", async () => {
  const f = fakeFetch([{ status: 429, body: { error: "Request rate limit exceeded. Please wait and try again later." } }]);
  assert.equal(await codeOf(fetchBranding("example.com", live(f))), "RATE_LIMITED");
  assert.equal(f.calls.length, 1);
});

test("other 4xx answers are not retried: 400 → INVALID_URL, 401 → NOT_CONFIGURED, 403 → SITE_BLOCKED", async () => {
  for (const [status, code] of [[400, "INVALID_URL"], [422, "INVALID_URL"], [401, "NOT_CONFIGURED"], [403, "SITE_BLOCKED"], [404, "UNKNOWN"]] as const) {
    const f = fakeFetch([{ status, body: { success: false, error: "no" } }]);
    assert.equal(await codeOf(fetchBranding("example.com", live(f))), code, `status ${status}`);
    assert.equal(f.calls.length, 1, `status ${status} must not be retried`);
  }
});

test("5xx is retried once: a second failure → UNKNOWN", async () => {
  const f = fakeFetch([{ status: 500, body: { success: false, code: "UNKNOWN_ERROR", error: "An unexpected error occurred on the server." } }]);
  assert.equal(await codeOf(fetchBranding("example.com", live(f))), "UNKNOWN");
  assert.equal(f.calls.length, 2);
});

test("5xx is retried once: a good second answer is returned", async () => {
  const f = fakeFetch([{ status: 503, body: { success: false, error: "busy" } }, ok]);
  const raw = await fetchBranding("example.com", live(f));
  assert.equal(raw.branding.colors?.primary, "#FF6B35");
  assert.equal(f.calls.length, 2);
});

test("a 5xx answer without a JSON body still maps to UNKNOWN", async () => {
  const f = fakeFetch([{ status: 502 }]);
  assert.equal(await codeOf(fetchBranding("example.com", live(f))), "UNKNOWN");
  assert.equal(f.calls.length, 2);
});

test("our own timeout is retried once, then → TIMEOUT", async () => {
  const f = fakeFetch([timeoutError()]);
  assert.equal(await codeOf(fetchBranding("example.com", live(f))), "TIMEOUT");
  assert.equal(f.calls.length, 2);
});

test("a real abort after the time limit → TIMEOUT", async () => {
  let calls = 0;
  // never answers; gives up only when the signal fires
  const hanging = ((_url: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      calls++;
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    })) as typeof fetch;
  assert.equal(await codeOf(fetchBranding("example.com", { mock: false, apiKey: "fc-test-key", fetchImpl: hanging, retryDelayMs: 0, timeoutMs: 40 })), "TIMEOUT");
  assert.equal(calls, 2);
});

test("Firecrawl's own timeout answer (408, SCRAPE_TIMEOUT) is retried once, then → TIMEOUT", async () => {
  const f = fakeFetch([{ status: 408, body: { success: false, code: "SCRAPE_TIMEOUT", error: "Request timed out" } }]);
  assert.equal(await codeOf(fetchBranding("example.com", live(f))), "TIMEOUT");
  assert.equal(f.calls.length, 2);
});

test("a dropped connection is retried once, then → UNKNOWN", async () => {
  const f = fakeFetch([new TypeError("fetch failed")]);
  assert.equal(await codeOf(fetchBranding("example.com", live(f))), "UNKNOWN");
  assert.equal(f.calls.length, 2);
});

test("a page that refuses the scraper counts as blocked, a missing page as a wrong address", async () => {
  const page = (statusCode: number) => fakeFetch([{ status: 200, body: { success: true, data: { branding: {}, metadata: { statusCode } } } }]);
  assert.equal(await codeOf(fetchBranding("example.com", live(page(403)))), "SITE_BLOCKED");
  assert.equal(await codeOf(fetchBranding("example.com", live(page(451)))), "SITE_BLOCKED");
  assert.equal(await codeOf(fetchBranding("example.com", live(page(404)))), "INVALID_URL");
});

test("error text decides when the status alone does not", () => {
  assert.equal(mapFirecrawlError(500, { error: "This website is no longer supported" }), "SITE_BLOCKED");
  assert.equal(mapFirecrawlError(500, { code: "SCRAPE_DNS_RESOLUTION_ERROR", error: "DNS resolution failed" }), "INVALID_URL");
  assert.equal(mapFirecrawlError(500, { code: "SCRAPE_TIMEOUT" }), "TIMEOUT");
  assert.equal(mapFirecrawlError(403, { error: "Insufficient credits to perform this request" }), "NO_CREDITS");
  assert.equal(mapFirecrawlError(500, null), "UNKNOWN");
  assert.equal(mapFirecrawlError(500, "<html>bad gateway</html>"), "UNKNOWN");
});

test("an invalid address fails before any request", async () => {
  const f = fakeFetch([ok]);
  assert.equal(await codeOf(fetchBranding("http://localhost:3100", live(f))), "INVALID_URL");
  assert.equal(await codeOf(fetchBranding("ftp://example.com", live(f))), "INVALID_URL");
  assert.equal(f.calls.length, 0);
});

test("live mode without a key → NOT_CONFIGURED, and no request", async () => {
  const f = fakeFetch([ok]);
  assert.equal(await codeOf(fetchBranding("example.com", { mock: false, apiKey: "", fetchImpl: f.impl })), "NOT_CONFIGURED");
  assert.equal(f.calls.length, 0);
});

test("the key never appears in an error", async () => {
  const f = fakeFetch([{ status: 401, body: { success: false, error: "Unauthorized: Invalid token fc-test-key" } }]);
  try {
    await fetchBranding("example.com", live(f));
    assert.fail("expected a failure");
  } catch (err) {
    assert.ok(err instanceof BrandImportError);
    assert.ok(!JSON.stringify({ message: err.message, code: err.code, status: err.status }).includes("fc-test-key"));
  }
});

test("mock mode answers from fixtures and never calls fetch", async () => {
  const f = fakeFetch([ok]);
  const raw = await fetchBranding("anything.example", { mock: true, fetchImpl: f.impl });
  assert.equal(raw.mock, true);
  assert.equal(raw.fixture, "complete.json");
  assert.equal(raw.requestedUrl, "https://anything.example/");
  assert.equal((await fetchBranding("dark-site.example", { mock: true })).fixture, "dark.json");
  assert.equal((await fetchBranding("sparse.example", { mock: true })).fixture, "sparse.json");
  assert.equal(f.calls.length, 0);
});

test("mock mode is the default in tests, with no key set", async () => {
  assert.equal(process.env.FIRECRAWL_API_KEY, undefined);
  const raw = await fetchBranding("example.com"); // no options at all; the blocked global fetch would throw
  assert.equal(raw.mock, true);
});

test("a recorded answer exists only for a domain that was really read", async () => {
  const real = await recordedAnswer("https://www.firecrawl.dev/pricing");
  assert.equal(real?.fixture, "firecrawl.dev.json");
  assert.equal(real?.mock, true);
  assert.equal(real?.requestedUrl, "https://www.firecrawl.dev/pricing");
  // the hand-written samples are not answers for anybody's site
  assert.equal(await recordedAnswer("northwind-labs.example"), null);
  assert.equal(await recordedAnswer("complete.example"), null);
  assert.equal(await recordedAnswer("example.com"), null);
});

test("mock mode can play every error, so each message can be seen without a key", async () => {
  for (const [host, code] of [["blocked.example", "SITE_BLOCKED"], ["timeout.example", "TIMEOUT"], ["no-credits.example", "NO_CREDITS"], ["rate-limited.example", "RATE_LIMITED"], ["unknown.example", "UNKNOWN"]] as const)
    assert.equal(await codeOf(fetchBranding(host, { mock: true })), code);
});

test("every error code has its own clear message", () => {
  const codes: BrandImportErrorCode[] = ["INVALID_URL", "SITE_BLOCKED", "TIMEOUT", "NO_CREDITS", "RATE_LIMITED", "NOT_CONFIGURED", "UNKNOWN"];
  const messages = codes.map((c) => ERROR_MESSAGES[c]);
  assert.equal(new Set(messages).size, codes.length);
  for (const m of messages) assert.ok(m.length > 30 && /[.!]$/.test(m), m);
});
