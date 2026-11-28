// Tests for onboarding/src/lib/discover.ts.
//   unit checks only (no network):   node --import ./ts-resolve.mjs --no-warnings discover_test.mts
//   plus one live run per site:      ... discover_test.mts --live            (the six default sites)
//                                    ... discover_test.mts --live linear.app (only the sites named)
// Live runs need CHROME_PATH. Each site is discovered exactly once per run; results go to $DISCOVER_OUT as JSON.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const repo = process.env.ONBOARDING ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../onboarding");
const d = await import(path.join(repo, "src/lib/discover.ts"));

let checks = 0;
const ok = (value: unknown, label: string) => { assert.ok(value, label); checks++; };
const eq = (a: unknown, b: unknown, label: string) => { assert.deepStrictEqual(a, b, label); checks++; };
const U = (s: string) => new URL(s);

// --- URL normalisation and registrable domain
eq(d.normaliseUrl("https://www.Example.com/Brand/?utm_source=x#top"), "example.com/brand", "www, slash, case, tracking and fragment are dropped");
eq(d.normaliseUrl("http://example.com/brand/index.html"), d.normaliseUrl("https://www.example.com/brand"), "index.html and scheme do not make a new page");
ok(d.normaliseUrl("https://example.com/p?id=2") !== d.normaliseUrl("https://example.com/p?id=3"), "a real query parameter keeps pages apart");
eq(d.registrableDomain("newsroom.dm.de"), "dm.de", "sub-domain stripped");
eq(d.registrableDomain("www.shop.example.co.uk"), "example.co.uk", "two-part public suffix");
eq(d.registrableDomain("styleguide.bundesregierung.de"), "bundesregierung.de", "long name, plain suffix");

// --- hosted-portal hosts
eq(d.portalName("acme.frontify.com", "/d/abc"), "Frontify", "customer portal on Frontify");
eq(d.portalName("www.frontify.com", "/en/"), null, "the vendor's own website is not a portal");
eq(d.portalName("brandfolder.com", "/acme"), "Brandfolder", "path-style portal");
eq(d.portalName("brandfolder.com", "/"), null, "path-style portal needs a path");
eq(d.portalName("acme.github.io", "/design/"), "GitHub Pages", "github.io");
eq(d.portalName("storybook.acme.com", "/"), "Storybook", "storybook sub-domain");
eq(d.portalName("docs.acme.com", "/storybook/index.html"), "Storybook", "storybook path");
eq(d.portalName("github.com", "/acme"), null, "github.com itself is not on the list");
eq(d.portalName("evil-frontify.com.example.org", "/"), null, "look-alike host is not a portal");

// --- vocabulary, English and German
eq(d.classify("Brand guidelines", U("https://x.com/brand"))?.kind, "brand-guide", "text and path agree");
ok(d.classify("Brand guidelines", U("https://x.com/brand"))?.both, "agreement is recorded");
eq(d.classify("Marke", U("https://x.de/unternehmen/marke"))?.kind, "brand-guide", "German singular");
eq(d.classify("Marken", U("https://x.de/marken")), null, "product brands (plural) are not the brand guide");
eq(d.classify("Our brands", U("https://x.com/brands")), null, "English plural neither");
eq(d.classify("Corporate Design", U("https://x.de/cd"))?.kind, "brand-guide", "Corporate Design");
eq(d.classify("Presse & Medien", U("https://x.de/a/b/c/d"))?.kind, "press", "text decides on a deep path");
eq(d.classify("Über uns", U("https://x.de/ueber-uns"))?.kind, "about", "umlauts survive");
eq(d.classify("Design System", U("https://x.com/ds"))?.kind, "design-system", "design system");
eq(d.classify("", U("https://x.com/en/brand-assets"))?.kind, "brand-guide", "path alone, hyphen read as space");
eq(d.classify("", U("https://x.com/newsroom/2024/our-brand-wins-award")), null, "a news article is not a hub");
eq(d.classify("", U("https://x.com/a/b/c/press")), null, "four segments deep is not a hub by path");
eq(d.classify("Telekom is the most valuable brand in Europe again this year", U("https://x.com/n/123")), null, "a headline is not a link name");
eq(d.classify("CI/CD", U("https://x.com/product/ci-cd")), null, "CI/CD is not corporate identity");
eq(d.classify("Social Media", U("https://x.com/social")), null, "social media is not the press room");

// --- scoring: hubs over leaves
const footerBrand = d.scoreOf("brand-guide", 0.9, "footer", U("https://x.com/brand"), true);
ok(footerBrand > d.scoreOf("brand-guide", 0.9, "sitemap", U("https://x.com/brand")), "a footer link beats a sitemap entry");
ok(footerBrand > d.scoreOf("press", 1, "footer", U("https://x.com/press"), true), "guide beats press");
ok(d.scoreOf("press", 1, "body", U("https://x.com/a/b/c/d/e")) < d.scoreOf("press", 1, "body", U("https://x.com/press")), "depth costs points");
ok(d.scoreOf("press", 1, "body", U("https://x.com/news/2023/x")) < 0.4, "a dated page scores low");
ok(footerBrand <= 1 && footerBrand >= 0, "score stays in 0..1");

// --- ranking and caps
const cand = (url: string, kind: string, score: number, extra = {}) => ({ url, kind, title: url, why: "test", score, gated: false, measurable: true, ...extra });
const ranked = d.rank([
  cand("https://x.com/", "homepage", 1),
  ...Array.from({ length: 40 }, (_, i) => cand(`https://x.com/news/${i}`, "press", 0.3)),
  ...Array.from({ length: 9 }, (_, i) => cand(`https://x.com/f${i}.pdf`, "pdf", 0.4, { measurable: false })),
  ...Array.from({ length: 6 }, (_, i) => cand(`https://x.com/brand${i}`, "brand-guide", 0.9 - i / 100)),
  cand("https://brand.x.com/", "brand-guide", 0.95, { gated: true, measurable: false }),
]);
eq(ranked.filter((s: any) => s.kind === "press").length, 3, "40 press pages are cut to 3");
eq(ranked.filter((s: any) => s.kind === "pdf").length, 4, "PDF cap is 4");
ok(ranked.length <= 15, "at most 15 sources");
eq(ranked[0].kind, "homepage", "homepage first");
ok(ranked.filter((s: any) => s.default_on).length <= 5, "at most 5 pre-ticked");
ok(!ranked.find((s: any) => s.gated)?.default_on, "a gated page is never pre-ticked");
ok(ranked.filter((s: any) => s.kind === "pdf").every((s: any) => !s.default_on), "PDFs are never pre-ticked");

// --- robots.txt
const robots = d.parseRobots(["# hello", "User-agent: Googlebot", "Disallow: /only-google", "", "User-agent: *", "User-agent: Other", "Disallow: /intern/", "Disallow: /*.json$", "Allow: /intern/presse", "Crawl-delay: 2", "Sitemap: https://x.de/sitemap.xml", "User-agent: Bad", "Disallow: /"].join("\n"));
eq(robots.sitemaps, ["https://x.de/sitemap.xml"], "sitemap line found");
eq(robots.disallow, ["/intern/", "/*.json$"], "only the * group's rules, not Googlebot's or Bad's");
eq(robots.delay, 2, "crawl delay");
ok(!d.robotsAllows(robots, "/intern/plan"), "disallowed prefix");
ok(d.robotsAllows(robots, "/intern/presse"), "longer Allow wins");
ok(!d.robotsAllows(robots, "/data/a.json") && d.robotsAllows(robots, "/data/a.json5"), "wildcard and end anchor");
ok(d.robotsAllows(robots, "/only-google") && d.robotsAllows(robots, "/brand"), "other groups do not bind us");
ok(!d.robotsAllows(d.parseRobots("User-agent: *\nDisallow: /"), "/brand"), "Disallow: / closes everything");
ok(d.robotsAllows(d.parseRobots("User-agent: *\nDisallow:"), "/brand"), "an empty Disallow allows everything");

// --- control comparison (soft 404)
const control = { status: 200, url: "https://x.com/", length: 5120 };
ok(d.looksLikeControl({ status: 200, url: "https://www.x.com/", length: null }, control), "same final address as the control");
ok(d.looksLikeControl({ status: 200, url: "https://x.com/brand", length: 5120 }, control), "same size as the control");
ok(!d.looksLikeControl({ status: 200, url: "https://x.com/brand", length: 9000 }, control), "a different page is a real hit");
ok(!d.looksLikeControl({ status: 200, url: "https://x.com/brand", length: 9000 }, { status: 404, url: "https://x.com/zzz", length: 300 }), "a real 404 site: 200 is a hit");
ok(!d.looksLikeControl({ status: 200, url: "https://x.com/brand", length: null }, null), "no control, no comparison");

// --- input guard (no request is made: the address is refused first)
await assert.rejects(() => d.discoverSources("http://localhost:3100"), "loopback is refused"); checks++;
await assert.rejects(() => d.discoverSources("http://192.168.1.10/brand"), "private range is refused"); checks++;

console.log(`unit checks passed: ${checks}`);

// ----------------------------------------------------------------------------- live
const args = process.argv.slice(2);
if (args.includes("--live")) {
  const named = args.filter((a) => !a.startsWith("--"));
  const sites = named.length ? named : ["linear.app", "ebmpapst.com", "telekom.com", "dm.de", "bundesregierung.de", "telli.com"];
  const outDir = process.env.DISCOVER_OUT ?? "";
  if (outDir) fs.mkdirSync(outDir, { recursive: true });
  for (const site of sites) {
    const t0 = performance.now();
    try {
      const r = await d.discoverSources(site);
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      console.log(`\n=== ${site}  domain=${r.domain}  requests=${r.requests}  ${secs}s  sources=${r.sources.length}`);
      for (const s of r.sources)
        console.log(`  ${s.default_on ? "[x]" : "[ ]"} ${s.score.toFixed(2)} ${s.kind.padEnd(13)} ${s.gated ? "GATED " : ""}${s.measurable ? "" : "(not measurable) "}${s.title}\n        ${s.url}\n        ${s.why}`);
      for (const n of r.notes) console.log(`  note: ${n}`);
      assert.ok(r.requests <= 40 && r.sources.length <= 15 && r.sources.filter((s: any) => s.default_on).length <= 5, "limits hold");
      assert.ok(r.sources.every((s: any) => /^https?:\/\//.test(s.url) && s.title.length <= 80 && s.score >= 0 && s.score <= 1), "output shape holds");
      if (outDir) fs.writeFileSync(path.join(outDir, `${site}.json`), JSON.stringify({ ...r, seconds: Number(secs) }, null, 2));
    } catch (err) {
      console.log(`\n=== ${site}  FAILED after ${((performance.now() - t0) / 1000).toFixed(1)}s: ${err instanceof Error ? err.message : err}`);
    }
  }
}
