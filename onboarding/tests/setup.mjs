// Loaded before every test file (npm test → node --import ./tests/setup.mjs --test …).
//
// 1. No test may reach the network: fetch is replaced by one that throws. A test that needs an HTTP answer
//    hands its own fake to the code under test.
// 2. Mock mode on, feature flag on, no API key, and a throw-away data folder.
// 3. Node runs the .ts sources directly, but the app writes imports the bundler way ("./config", "@/lib/…").
//    A small resolve hook maps those to the files.

import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "markedown-brand-import-"));
process.on("exit", () => fs.rmSync(dataDir, { recursive: true, force: true }));

process.env.ONBOARDING_DATA_DIR = dataDir;
process.env.FIRECRAWL_MOCK = "true";
process.env.FEATURE_BRAND_IMPORT = "true";
delete process.env.FIRECRAWL_API_KEY;

globalThis.fetch = async (input) => {
  throw new Error(`tests must not use the network (tried ${typeof input === "string" ? input : (input?.url ?? input)})`);
};

const exists = (file) => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL?.startsWith("file:") ? fileURLToPath(context.parentURL) : null;
    const ours = parent && !parent.includes(`${path.sep}node_modules${path.sep}`);
    let base = null;
    if (specifier.startsWith("@/")) base = path.join(root, "src", specifier.slice(2));
    else if (ours && /^\.{1,2}\//.test(specifier) && !path.extname(specifier)) base = path.resolve(path.dirname(parent), specifier);
    if (base) for (const ext of [".ts", ".tsx", "/index.ts"]) if (exists(base + ext)) return nextResolve(pathToFileURL(base + ext).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      // "next/server": the package has no exports map, so Node wants the file name spelled out
      if (err?.code === "ERR_MODULE_NOT_FOUND" && /^[a-z@][^:]*\/[^.]+$/.test(specifier)) return nextResolve(`${specifier}.js`, context);
      throw err;
    }
  },
});
