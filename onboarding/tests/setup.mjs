// Loaded before every test file (npm test → node --import ./tests/setup.mjs --test …).
//
// 1. No test may reach the network: fetch is replaced by one that throws. A test that needs an HTTP answer
//    hands its own fake to the code under test.
// 2. Mock mode on, feature flag on, no API key, and a throw-away data folder.
// 3. Node runs the .ts sources directly; scripts/ts-hooks.mjs maps the app's bundler-style imports to the files.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "../scripts/ts-hooks.mjs";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "markedown-brand-import-"));
process.on("exit", () => fs.rmSync(dataDir, { recursive: true, force: true }));

process.env.ONBOARDING_DATA_DIR = dataDir;
process.env.FIRECRAWL_MOCK = "true";
process.env.FEATURE_BRAND_IMPORT = "true";
delete process.env.FIRECRAWL_API_KEY;

globalThis.fetch = async (input) => {
  throw new Error(`tests must not use the network (tried ${typeof input === "string" ? input : (input?.url ?? input)})`);
};
