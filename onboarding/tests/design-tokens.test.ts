// Sorting what the browser reports about a stylesheet into the parts of a design system. No browser, no network:
// the input is shaped like what the in-page script returned for design-system.deutschebahn.com.

import assert from "node:assert/strict";
import { test } from "node:test";
import { organizeTokens, parseGuidelinePage, summarize, type RawTokens } from "../src/lib/design-tokens";

const steps = (family: string, n: number) => Array.from({ length: n }, (_, i) => ({ name: `--db-${family}-${i}`, light: `#${(i * 16).toString(16).padStart(2, "0").toUpperCase()}0010` }));
const raw: RawTokens = {
  title: "DB UX Design System",
  url: "https://design-system.deutschebahn.com/",
  defined: 2313,
  colors: [
    ...steps("brand", 15),
    ...steps("neutral", 15),
    ...steps("light-green", 15),
    { name: "--db-brand-origin-base", light: "#EC0016" },
    { name: "--db-brand-origin-hovered", light: "#7B0006" },
    { name: "--db-brand-bg-basic-level-1-default", light: "#FFF8F8", dark: "#280001" },
    { name: "--db-brand-bg-basic-transparent-semi-default", light: "#C00010", alpha: 0.16 },
    { name: "--db-light-green-on-bg-basic-emphasis-90-pressed", light: "#1D3702", dark: "#99FC26" },
    { name: "--db-adaptive-bg-basic-level-1-default", light: "#FFFFFF", dark: "#16181B" },
  ],
  type: [{ name: "--db-type-headline-md", family: "DB Neo Screen Head", weight: "700", size: 32, line_height: 1.25 }],
  sizes: [
    { name: "--db-spacing-fixed-sm", px: 12 },
    { name: "--db-sizing-md", px: 40 },
    { name: "--db-border-radius-xs", px: 0 },
    { name: "--db-border-width-3xs", px: 1 },
    { name: "--db-body-letter-spacing", px: 0.16 },
    { name: "--db-icon-font-size", px: 24 },
  ],
  families: [{ name: "--db-font-family-sans", value: "DB Neo Screen Sans" }],
  shadows: [{ name: "--db-elevation-md", value: "0px 0px 2px -1px #0003" }],
  numbers: [{ name: "--db-opacity-md", value: "0.4" }],
  links: [
    { text: "Button", url: "https://design-system.deutschebahn.com/documentation/components/button" },
    { text: "Drawer", url: "https://design-system.deutschebahn.com/documentation/components/drawer/drawer" },
    { text: "Drawer header", url: "https://design-system.deutschebahn.com/documentation/components/drawer/drawer-header" },
    { text: "Desktop", url: "https://design-system.deutschebahn.com/documentation/components/control-panel/desktop" },
    { text: "Overview", url: "https://design-system.deutschebahn.com/documentation/components/overview" },
    { text: "Colors", url: "https://design-system.deutschebahn.com/documentation/foundation/colors" },
    { text: "GitHub", url: "https://github.com/db-ux-design-system/core-web/tree/main/components/button" },
  ],
};

test("a token system is sorted into palettes, named colours, type, sizes and the site's own pages", () => {
  const t = organizeTokens(raw, "2026-11-29T00:00:00.000Z")!;
  assert.equal(t.prefix, "--db-");
  assert.deepEqual(t.palettes.map((p) => `${p.name}:${p.steps.length}`), ["brand:15", "light-green:15", "neutral:15"]);
  assert.deepEqual(t.palettes[0].steps.slice(0, 3).map((s) => s.step), ["0", "1", "2"]);
  // a named colour goes to the family it belongs to, also when the family's name has two words
  assert.deepEqual(t.semantic_colors.map((g) => `${g.group}:${g.tokens.length}`), ["adaptive:1", "brand:4", "light-green:1"]);
  assert.deepEqual(t.radius, [{ name: "--db-border-radius-xs", px: 0 }]);
  assert.deepEqual(t.border.map((s) => s.name), ["--db-border-width-3xs"]);
  assert.deepEqual(t.spacing.map((s) => s.name), ["--db-spacing-fixed-sm"]); // letter-spacing is not a gap
  assert.deepEqual(t.sizing.map((s) => s.name), ["--db-sizing-md"]);
  assert.deepEqual(t.components.map((c) => c.name), ["Button", "Drawer", "Drawer Header", "Control Panel / Desktop"]);
  assert.deepEqual(t.foundations.map((c) => c.name), ["Colors"]);
  assert.equal(summarize(t, "f_1.tokens.json").brand_color, "#EC0016");
});

test("the brand's colour is the token that names it, not a state of it, a tinted surface or a neutral", () => {
  assert.deepEqual(organizeTokens(raw)!.brand_color, { name: "--db-brand-origin-base", value: "#EC0016" });
  const shadcn = { ...raw, colors: [...steps("gray", 12), { name: "--primary", light: "#252525" }, { name: "--primary-foreground", light: "#FF0000" }] };
  assert.equal(organizeTokens({ ...shadcn, type: [], sizes: raw.sizes.concat(Array.from({ length: 30 }, (_, i) => ({ name: `--space-${i}`, px: i }))) })!.brand_color, undefined);
});

test("a page that only uses a handful of variables has no design system of its own", () => {
  assert.equal(organizeTokens({ ...raw, colors: raw.colors.slice(0, 5), type: [], sizes: [] }), null);
});

test("a component page becomes its guidance under the site's own headings; navigation, scripts and footer are left out", () => {
  const html = `<html><head><title>Button</title><script>var x = "<h1>not this</h1>";</script></head><body>
    <nav><a href="/a">Badge</a><h2>Menu</h2></nav>
    <h1 class="t">Button</h1><p>Buttons initiate actions and confirm decisions &amp; nothing else in the interface does.</p>
    <h2>Playground</h2><div><button>Click</button></div>
    <h2>Guidelines</h2>
    <h3>Hierarchy and primary CTA</h3><p>Use one <b>brand</b> button per view.</p><ul><li>Filled for the main action</li><li>Ghost for the rest</li></ul>
    <h3>Sizes</h3><table><tr><th>Size</th><th>Height</th></tr><tr><td>small</td><td>24px</td></tr></table>
    <h2>Development</h2><h3>Storybook</h3><p>See the live examples.</p><a href="https://ds.example.com/storybook/?path=/docs/button--docs&amp;x=1">React</a>
    <h2>Related Content</h2><p>Link, Badge</p><h3>Link</h3><p>Learn about links.</p>
    <footer><h2>Imprint</h2><p>Example AG</p></footer></body></html>`;
  const g = parseGuidelinePage(html)!;
  assert.equal(g.summary, "Buttons initiate actions and confirm decisions & nothing else in the interface does.");
  assert.deepEqual(g.sections.map((x) => `${x.level} ${x.heading}`), ["2 Overview", "2 Guidelines", "3 Hierarchy and primary CTA", "3 Sizes", "2 Development", "3 Storybook"]);
  assert.equal(g.sections[2].text, "Use one brand button per view.\n- Filled for the main action\n- Ghost for the rest");
  assert.equal(g.sections[3].text, "Size | Height\nsmall | 24px");
  assert.deepEqual(g.storybook, ["https://ds.example.com/storybook/?path=/docs/button--docs&x=1"]);
});

test("a page that is drawn by a script has no guidance to read", () => {
  assert.equal(parseGuidelinePage('<html><body><div id="app"></div><script src="/app.js"></script></body></html>'), null);
  assert.equal(parseGuidelinePage("<html><body><h1>Porsche Design System</h1></body></html>"), null);
});
