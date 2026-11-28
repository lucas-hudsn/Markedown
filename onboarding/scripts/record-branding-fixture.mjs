// One real import through the app's own Firecrawl client, kept as a fixture for mock mode. Costs one credit.
//   npm run brand:record                       → https://firecrawl.dev
//   npm run brand:record -- https://telli.com  → another site
//   npm run brand:record -- telli.com --fresh  → read it again even if a copy from the last 7 days is stored
// It needs FIRECRAWL_API_KEY in .env.local (FIRECRAWL_MOCK and FEATURE_BRAND_IMPORT do not matter here).
// The answer lands in fixtures/branding/<domain>.json, which mock mode then uses for that domain, and in the
// 7-day cache, so importing the same site in the app right afterwards costs nothing.
// Look at the fixture before committing it: it is a copy of a public page.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "./ts-hooks.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root); // the app reads .data/ and fixtures/ relative to its own folder

const { fetchBranding } = await import("../src/lib/brandImport/firecrawlClient.ts");
const { normalizeBranding } = await import("../src/lib/brandImport/normalize.ts");
const { readCache, writeCache } = await import("../src/lib/brandImport/store.ts");
const { BrandImportError, ERROR_MESSAGES } = await import("../src/lib/brandImport/types.ts");
const { normalizeUrl } = await import("../src/lib/brandImport/url.ts");

if (!(process.env.FIRECRAWL_API_KEY ?? "").trim()) {
  console.error("FIRECRAWL_API_KEY is not set. Add it to onboarding/.env.local first.");
  process.exit(1);
}

const args = process.argv.slice(2);
const fresh = args.includes("--fresh");
const input = args.find((a) => !a.startsWith("--")) ?? "https://firecrawl.dev";
const { domain } = normalizeUrl(input);

// credits are limited: a real answer from the last 7 days is used again unless --fresh is given
const stored = fresh ? null : await readCache(domain);
let raw = stored?.raw;
let how = `stored copy from ${stored?.fetched_at}, no credit used`;
if (!raw) {
  const started = Date.now();
  try {
    // mock: false whatever FIRECRAWL_MOCK says: the point of this script is the real answer
    raw = await fetchBranding(input, { mock: false, fresh });
  } catch (err) {
    if (!(err instanceof BrandImportError)) throw err;
    console.error(`${err.code}${err.status ? ` (HTTP ${err.status})` : ""}: ${ERROR_MESSAGES[err.code]}`);
    process.exit(1);
  }
  how = `read in ${((Date.now() - started) / 1000).toFixed(1)} s, credits used: ${raw.metadata.creditsUsed ?? "not reported"}`;
  await writeCache(domain, raw);
}

// What goes into the repository is trimmed: the screenshot link is signed and expires after 24 hours, so its
// signature is dropped; of the page's own meta tags only the ones this feature reads are kept; and of the
// page text only the first lines, enough to show the field.
const KEEP = ["title", "description", "language", "ogTitle", "ogDescription", "ogUrl", "ogImage", "ogSiteName", "favicon", "sourceURL", "url", "statusCode", "contentType", "proxyUsed", "cacheState", "creditsUsed", "concurrencyLimited"];
const metadata = Object.fromEntries(KEEP.filter((k) => k in raw.metadata).map((k) => [k, raw.metadata[k]]));
const unsigned = (link) => {
  try {
    const u = new URL(link);
    u.search = "";
    return u.toString();
  } catch {
    return undefined;
  }
};

// the same envelope Firecrawl sends, cut down to what this feature asks for
const fixture = {
  _fixture: {
    handwritten: false,
    recorded_at: raw.fetchedAt,
    url: raw.requestedUrl,
    note: "A real answer, recorded with scripts/record-branding-fixture.mjs through the app's own client. data.branding is exactly as Firecrawl sent it. Trimmed for the repository: the screenshot link has lost its signature (it expired after 24 hours anyway), metadata keeps only the keys this feature reads, and markdown is cut to its first lines.",
  },
  success: true,
  ...(raw.warning ? { warning: raw.warning } : {}),
  data: {
    markdown: raw.markdown ? `${raw.markdown.slice(0, 200)}…` : undefined,
    screenshot: raw.screenshot ? unsigned(raw.screenshot) : undefined,
    metadata,
    branding: raw.branding,
  },
};
const file = path.join(root, "fixtures", "branding", `${domain.replace(/[^a-z0-9.-]/g, "_")}.json`);
await fs.writeFile(file, JSON.stringify(fixture, null, 2) + "\n");

const draft = normalizeBranding(raw);
const { semantic, ...main } = draft.colors;
console.log(`${raw.requestedUrl} · ${how} · wrote ${path.relative(root, file)}`);
console.log("branding keys:", Object.keys(raw.branding).join(", ") || "none");
console.log("colours:", JSON.stringify(main));
console.log("semantic:", JSON.stringify(semantic));
console.log("fonts:", JSON.stringify({ heading: draft.typography.headingFont, body: draft.typography.bodyFont, mono: draft.typography.monoFont, scale: draft.typography.scale, weights: draft.typography.weights }));
console.log("spacing:", JSON.stringify(draft.spacing), "· scheme:", draft.colorScheme);
console.log("logo:", draft.assets.logoSource, "· screenshot:", draft.assets.screenshotUrl ? "yes" : "no");
console.log("voice:", JSON.stringify(draft.voice));
console.log("coverage:", JSON.stringify(draft.meta.confidence), "· Firecrawl's own confidence:", JSON.stringify(draft.meta.providerConfidence));
console.log("contrast warnings:", draft.warnings.length ? draft.warnings.map((w) => `${w.label} ${w.ratio}:1`).join("; ") : "none");
