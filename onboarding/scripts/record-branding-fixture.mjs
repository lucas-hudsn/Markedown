// Records ONE real Firecrawl response as a fixture for mock mode. Costs about one credit.
//   npm run brand:record                       → https://firecrawl.dev
//   npm run brand:record -- https://telli.com  → another site
// It needs FIRECRAWL_API_KEY in .env.local. The file lands in fixtures/branding/<domain>.json and is then
// what mock mode answers with for that domain. Look at it before committing: it is a copy of a public page.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const key = (process.env.FIRECRAWL_API_KEY ?? "").trim();
if (!key) {
  console.error("FIRECRAWL_API_KEY is not set. Add it to onboarding/.env.local first.");
  process.exit(1);
}

const input = process.argv[2] ?? "https://firecrawl.dev";
const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
const domain = url.hostname.toLowerCase().replace(/^www\./, "");

const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
  method: "POST",
  headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  body: JSON.stringify({ url: url.toString(), formats: ["branding", "screenshot", "markdown"], onlyMainContent: true }),
  signal: AbortSignal.timeout(90_000),
});
const body = await res.json().catch(() => null);
if (!res.ok || !body?.success) {
  console.error(`Firecrawl answered ${res.status}: ${body?.error ?? "no readable body"}`);
  process.exit(1);
}

// keep the fixture small: the page text is not what this feature is about
if (typeof body.data?.markdown === "string") body.data.markdown = body.data.markdown.slice(0, 4000);
const out = {
  _fixture: { handwritten: false, recorded_at: new Date().toISOString(), url: url.toString(), note: "Recorded with scripts/record-branding-fixture.mjs. The screenshot address expires after 24 hours." },
  ...body,
};
const file = path.join(root, "fixtures", "branding", `${domain.replace(/[^a-z0-9.-]/g, "_")}.json`);
await fs.writeFile(file, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${path.relative(root, file)} (credits used: ${body.data?.metadata?.creditsUsed ?? "not reported"})`);
console.log("branding keys:", Object.keys(body.data?.branding ?? {}).join(", ") || "none");
