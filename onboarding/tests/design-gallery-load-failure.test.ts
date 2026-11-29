import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// no React test setup exists here: this guards the wiring of the load-failure note in the source
test("the design card says so when its designs cannot be loaded, and offers a retry", () => {
  const src = readFileSync(new URL("../src/components/design-gallery.tsx", import.meta.url), "utf8");
  assert.match(src, /useState\(false\);\s*\n/);
  assert.ok(src.includes("const [loadFailed, setLoadFailed]"));
  assert.match(src, /if \(!r\.ok\) throw new Error\("load"\)/);
  assert.match(src, /setLoadFailed\(true\);\s*setSaving\(false\)/);
  assert.ok(src.includes("The designs could not be loaded. Reload the page or try again."));
  assert.match(src, /setLoadFailed\(false\);\s*setSaved\(\(n\) => n \+ 1\)/);
  // shown above stale designs too, not only in place of the empty card
  assert.match(src, /<>\s*\{loadNote\}/);
});
