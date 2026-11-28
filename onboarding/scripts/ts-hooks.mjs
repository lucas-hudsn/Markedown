// Lets plain Node run the app's .ts sources: the app writes imports the bundler way ("./config", "@/lib/…",
// "next/server"), and this resolve hook maps them to the files. Used by the tests and by the scripts that
// call the app's own code (import it before the first import of a .ts file that has imports of its own).

import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const exists = (file) => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

registerHooks({
  // The app imports its data files the bundler way (import x from "./data.json"); Node wants the type spelled out.
  load(url, context, nextLoad) {
    if (url.endsWith(".json") && !context.importAttributes?.type) return nextLoad(url, { ...context, importAttributes: { ...context.importAttributes, type: "json" } });
    return nextLoad(url, context);
  },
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
