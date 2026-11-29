import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Text an owner reads must not name vendors or say "specimen".
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the Instagram source labels use plain words", () => {
  const preview = read("src/components/social-preview.tsx");
  const cards = read("src/components/cards.tsx");
  assert.match(preview, /example profile, not a real account/);
  assert.match(preview, /saved copy from the last 7 days/);
  assert.match(preview, /read from Instagram/);
  assert.ok(!/invented specimen|read through Apify|copy kept for 7 days/.test(preview));
  assert.ok(!/invented specimen|read through Apify/.test(cards));
  assert.ok(!/invented specimen|through Apify/.test(read("src/lib/engine.ts").split("\n").filter((l) => l.includes("I read ${posts")).join("\n")));
});

test("the website scan is named in plain words, not by vendor", () => {
  for (const p of ["src/components/cards.tsx", "src/components/brand-sheet.tsx", "src/components/design-gallery.tsx"]) {
    assert.ok(!read(p).includes("Firecrawl's brand scan"), p);
  }
  assert.ok(!read("src/lib/engine.ts").includes("Firecrawl's brand scan of your site"));
  assert.match(read("src/components/brand-sheet.tsx"), /the scan of your website/);
});
