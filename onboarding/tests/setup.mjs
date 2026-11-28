// Loaded before every test file (npm test → node --import ./tests/setup.mjs --test …).
//
// 1. No test may reach the network: fetch is replaced by one that throws. A test that needs an HTTP answer
//    hands its own fake to the code under test.
// 2. Mock mode on, feature flag on, no API key, and in-memory store fallback (zero disk I/O).
// 3. Node runs the .ts sources directly; scripts/ts-hooks.mjs maps the app's bundler-style imports to the files.

import "../scripts/ts-hooks.mjs";

process.env.ONBOARDING_MEMORY_FALLBACK = "1";
process.env.FIRECRAWL_MOCK = "true";
process.env.FEATURE_BRAND_IMPORT = "true";
delete process.env.FIRECRAWL_API_KEY;
// the social import: recordings only (fixtures/instagram), and no Apify key under any of its names
process.env.APIFY_MOCK = "true";
for (const name of ["APIFY_API_KEY", "APIFY_TOKEN", "APIFY_API_TOKEN", "APIFY_INSTAGRAM_ACTOR"]) delete process.env[name];

globalThis.fetch = async (input) => {
  throw new Error(`tests must not use the network (tried ${typeof input === "string" ? input : (input?.url ?? input)})`);
};
