// Lets Node's built-in type stripping load the app's .ts files, which import each other without an extension.
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:") && !/\.[a-z]+$/.test(specifier)) {
      const u = new URL(specifier + ".ts", context.parentURL);
      if (existsSync(fileURLToPath(u))) return { url: u.href, shortCircuit: true, format: "module-typescript" };
    }
    return next(specifier, context);
  },
});
