// Firecrawl's brand scan as one more source: from the answer to a measured web page, through the same
// analysis every other source goes through. No key, no network (tests/setup.mjs blocks fetch).

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { analyze } from "@/lib/analyze";
import { recordedAnswer } from "@/lib/brandImport/firecrawlClient";
import { brandScanSource, scanToMeasurement, type BrandScanSource } from "@/lib/brandImport/source";
import { readCache } from "@/lib/brandImport/store";
import type { RawBranding } from "@/lib/brandImport/types";
import { config } from "@/lib/config";
import type { SourceFile } from "@/lib/types";

const asFile = (s: BrandScanSource, id = "f_scan"): SourceFile => ({
  id, name: s.name, kind: s.kind, url: s.url, bytes: s.bytes, sha256: s.sha256, pages: 1, uploaded_at: "", thumbs: [], labels: s.labels,
  stats: { colors: 0, fonts: 0, declared: 0 }, found_by_guide: true, read_by: "firecrawl",
});
const raw = (branding: RawBranding["branding"], extra: Partial<RawBranding> = {}): RawBranding => ({
  requestedUrl: "https://x.example/", fetchedAt: new Date().toISOString(), mock: false, branding, screenshot: null, metadata: {}, markdown: null, warning: null, ...extra,
});
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

test("a scan becomes a measured web page: background, brand colours, text, buttons, named roles", () => {
  const m = scanToMeasurement(
    raw(
      {
        colorScheme: "light",
        colors: { primary: "#FF4C00", secondary: "#F9C2AB", accent: "#0050D8", background: "#F9F9F9", textPrimary: "#262626" },
        typography: { fontFamilies: { primary: "Inter", heading: "Fraunces" }, fontSizes: { h1: "48px", body: "16px" }, fontWeights: { bold: 700 } },
        spacing: { borderRadius: "6px" },
        components: { buttonPrimary: { background: "#FF4C00", textColor: "#FFFFFF", borderRadius: "10px" }, buttonSecondary: { background: "transparent", textColor: "#262626", borderColor: "#262626", borderRadius: "9999px" } },
      },
      { markdown: "# Field service software\n\nPlan the week, route the vans and close the job on site.\n\n- [Pricing](https://x.example/pricing)\n\n![hero](https://x.example/hero.png)\n\n## Why teams switch\n\nSchedules that survive a sick day." },
    ),
  );
  assert.deepEqual({ pages: m.pages, unit: m.unit, source: m.source, body_size: m.body_size, headline: m.headline }, { pages: 1, unit: "px", source: "web", body_size: 16, headline: "Field service software" });
  // text: the page's own words, set as Firecrawl read it. Link targets and pictures are not words.
  assert.deepEqual(
    m.runs.map((r) => [r.family, r.style, r.size, r.color, r.chars]),
    [
      ["Fraunces", "Bold", 48, "#262626", "FieldservicesoftwareWhyteamsswitch".length],
      ["Inter", "Regular", 16, "#262626", "Plantheweek,routethevansandclosethejobonsite.PricingSchedulesthatsurviveasickday.".length],
    ],
  );
  assert.equal(m.text[0].includes("https://"), false);
  // shapes: the background covers the page; each brand colour counts as one button, once
  const [page] = m.page_area;
  assert.equal(page, 1440 * 900);
  assert.deepEqual(m.fills, [
    { page: 1, color: "#F9F9F9", area: page, thin: false, background: true },
    { page: 1, color: "#FF4C00", area: 160 * 44, thin: false },
    { page: 1, color: "#F9C2AB", area: 160 * 44, thin: false },
    { page: 1, color: "#0050D8", area: 160 * 44, thin: false },
  ]);
  assert.deepEqual(m.css?.buttons, [
    { fill: "#FF4C00", text: "#FFFFFF", border: null, radius: 10, pill: false, count: 1 },
    { fill: null, text: "#262626", border: "#262626", radius: 9999, pill: true, count: 1 }, // "transparent" is no fill
  ]);
  assert.deepEqual(m.css?.radii, [{ radius: 6, pill: false, count: 1 }]);
  assert.deepEqual(m.css?.named?.map((n) => [n.role, n.value]), [["primary", "#FF4C00"], ["secondary", "#F9C2AB"], ["accent", "#0050D8"]]);
  // a scan reads, it does not quote: nothing counts as stated in writing, and no font files are claimed
  assert.deepEqual([m.declared, m.css?.vars, m.css?.fonts], [[], [], []]);
});

test("what the scan does not say is not made up", () => {
  // no text colour: a typeface cannot be weighed without the text it is set in
  const noText = scanToMeasurement(raw({ colors: { primary: "#7A4B2A", background: "#FFF" }, typography: { fontFamilies: { primary: "Inter" } } }, { markdown: "# Bakery\n\nBread." }));
  assert.deepEqual(noText.runs, []);
  assert.deepEqual(noText.fills.map((f) => f.color), ["#FFFFFF", "#7A4B2A"]);
  // nothing at all
  const empty = scanToMeasurement(raw({}));
  assert.deepEqual([empty.runs, empty.fills, empty.css?.buttons, empty.css?.named], [[], [], [], []]);
  // a long page: its text never counts for more than a quarter of the page
  const long = scanToMeasurement(raw({ colors: { textPrimary: "#111111" }, typography: { fontFamilies: { primary: "Inter" } } }, { markdown: "word ".repeat(20000) }));
  const textArea = long.runs.reduce((sum, r) => sum + r.chars * r.size * r.size * 0.45, 0);
  assert.ok(textArea / long.page_area[0] <= 0.2501, `text share ${textArea / long.page_area[0]}`);
  // no headline in the text: the page title is the headline
  const titled = scanToMeasurement(raw({ colors: { textPrimary: "#111111" }, typography: { fontFamilies: { heading: "Fraunces" } } }, { markdown: "Just a line.", metadata: { title: "Darkline · Observability" } }));
  assert.deepEqual(titled.runs.map((r) => [r.family, r.sample]), [["Fraunces", "Darkline · Observability"]]);
});

test("through the pipeline: the recorded firecrawl.dev answer gives evidence, hints and tokens like any web page", async () => {
  const scan = await brandScanSource("https://www.firecrawl.dev/", { mock: true });
  assert.ok(scan);
  assert.equal(scan.name, "firecrawl.dev (Firecrawl brand scan, recorded answer)");
  assert.equal(scan.kind, "web");
  assert.equal(scan.url, "https://www.firecrawl.dev/");
  assert.equal(scan.favicon, "https://www.firecrawl.dev/favicon.png");
  // its own reading travels with the source, for the preview under it
  assert.deepEqual({ primary: scan.draft.colors.primary, heading: scan.draft.typography.headingFont, mono: scan.draft.typography.monoFont, tone: scan.draft.voice.tone }, { primary: "#FF4C00", heading: "Suisse", mono: "Geist Mono", tone: "modern" });
  assert.deepEqual({ type: scan.labels[0].doc_type, confidence: scan.labels[0].confidence }, { type: "website", confidence: 0 }); // labelled by code, not by a vision model
  assert.match(scan.labels[0].note, /^Read by Firecrawl's brand scan, not by our own reader\. .*tone modern, energy medium, audience developers.*94 %\.$/);

  const { evidence, tokens, questions } = analyze([{ file: asFile(scan), m: scan.measurement }], { tokens: [], questions: [] });
  // measured rows carry weight; the roles Firecrawl names are hints without weight
  const hints = evidence.filter((e) => e.role === "hint");
  assert.deepEqual(hints.filter((e) => e.extractor === "scan").map((e) => [e.hint, e.raw_value, e.salience, e.detail]), [
    ["primary", "#FF4C00", 0, "named primary by Firecrawl's brand scan"],
    ["secondary", "#F9C2AB", 0, "named secondary by Firecrawl's brand scan"],
    ["accent", "#FF4C00", 0, "named accent by Firecrawl's brand scan"], // #FF4D00 is the same orange to the eye: one colour
  ]);
  assert.ok(hints.some((e) => e.extractor === "css" && e.hint === "primary" && e.detail === "fills the main button on the page"));
  const measured = evidence.filter((e) => e.role !== "hint");
  assert.ok(measured.every((e) => e.extractor === "computed" && e.source_doc_type === "website" && e.authority === 0.5 && !e.declared));
  assert.deepEqual(measured.find((e) => e.role === "background")?.raw_value, "#F9F9F9");
  assert.ok(measured.filter((e) => e.role === "fill").every((e) => e.salience < 0.01), "a named colour counts as one button, not more");

  const token = (p: string) => tokens.find((t) => t.path === p)?.value;
  assert.deepEqual(
    { primary: token("color.primary"), secondary: token("color.secondary"), text: token("color.text"), background: token("color.background"), heading: token("font.heading"), body: token("font.body") },
    { primary: "#FF4C00", secondary: "#F9C2AB", text: "#262626", background: "#F9F9F9", heading: "Suisse", body: "Suisse" },
  );
  assert.ok(tokens.every((t) => t.status !== "confirmed"), "nothing a scan says is confirmed: only the owner confirms");
  assert.deepEqual(questions, []);
});

test("next to a brand guide the scan is a website: the guide's written colour keeps the role", async () => {
  const scan = await brandScanSource("firecrawl.dev", { mock: true });
  assert.ok(scan);
  // a guide that names another orange as primary, in writing
  const guide: SourceFile = { ...asFile(scan, "f_guide"), name: "brand-guide.pdf", kind: "pdf", url: undefined, read_by: undefined, labels: [{ page: 1, doc_type: "brand-guideline", doc_type_label: "Brand guideline", confidence: 0.9, note: "" }] };
  const m = {
    pages: 1, page_area: [500000], body_size: 11, text: [""], runs: [],
    fills: [{ page: 1, color: "#E63900", area: 60000, thin: false }],
    declared: [{ page: 1, kind: "color" as const, value: "#E63900", label: "Signal Orange (primary)", role_hint: "primary" }],
  };
  const { tokens } = analyze([{ file: guide, m }, { file: asFile(scan), m: scan.measurement }], { tokens: [], questions: [] });
  const primary = tokens.find((t) => t.path === "color.primary");
  assert.equal(primary?.value, "#E63900");
  assert.equal(primary?.declared, true);
});

test("mock mode: a made-up sample brand never becomes a source", async () => {
  // the hand-written fixtures are another company's colours; as a source they would end up in this one's brand file
  assert.equal(await brandScanSource("https://northwind-labs.example", { mock: true }), null);
  assert.equal(await brandScanSource("telli.com", { mock: true }), null);
  assert.equal(await brandScanSource("telli.com"), null); // mock is the default in tests
});

test("off, invalid or failing: no source, and the onboarding goes on", async () => {
  let calls = 0;
  const failing = (status: number) =>
    (async () => {
      calls++;
      return new Response(JSON.stringify({ success: false, error: "no" }), { status });
    }) as typeof fetch;
  const live = (fetchImpl: typeof fetch) => ({ mock: false, apiKey: "fc-test-key", fetchImpl, retryDelayMs: 0 });

  assert.equal(await brandScanSource("fails.example", live(failing(402))), null); // out of credits
  assert.equal(await brandScanSource("fails.example", live(failing(429))), null);
  assert.equal(await brandScanSource("fails.example", { mock: false, apiKey: "" }), null); // no key
  assert.equal(await brandScanSource("http://localhost:3100", live(failing(500))), null); // never leaves this machine
  assert.equal(await brandScanSource(undefined, live(failing(500))), null); // no website known
  assert.equal(await readCache("fails.example"), null);

  // slower than the company step is willing to wait
  const slow = (() => new Promise(() => {})) as unknown as typeof fetch;
  const started = Date.now();
  assert.equal(await brandScanSource("slow.example", { ...live(slow), budgetMs: 30 }), null);
  assert.ok(Date.now() - started < 2000);

  const before = calls;
  process.env.FEATURE_BRAND_IMPORT = "false";
  try {
    assert.equal(await brandScanSource("firecrawl.dev", { mock: true }), null);
    assert.equal(await brandScanSource("example.com", live(failing(200))), null);
  } finally {
    process.env.FEATURE_BRAND_IMPORT = "true";
  }
  assert.equal(calls, before, "with the flag off nothing is asked");
});

test("real mode: one call per domain, the answer and its screenshot are kept for the next onboarding", async () => {
  const answer = (await recordedAnswer("firecrawl.dev"))!;
  const calls: string[] = [];
  const fetchImpl = (async (url: string | URL | Request) => {
    calls.push(String(url));
    if (String(url).startsWith("https://api.firecrawl.dev/"))
      return new Response(JSON.stringify({ success: true, data: { branding: answer.branding, markdown: "# Scan me\n\nSome words on the page.", screenshot: "https://storage.example/shot.png?Signature=abc", metadata: { statusCode: 200, title: "Scan me" } } }), { status: 200 });
    return new Response(PNG, { status: 200, headers: { "Content-Type": "image/png" } });
  }) as typeof fetch;
  const live = { mock: false, apiKey: "fc-test-key", fetchImpl, retryDelayMs: 0 };

  const first = await brandScanSource("https://www.scanned-brand.example/about?utm_source=x", live);
  assert.ok(first);
  assert.deepEqual({ name: first.name, mock: first.mock, fromCache: first.fromCache, url: first.url }, { name: "scanned-brand.example (Firecrawl brand scan)", mock: false, fromCache: false, url: "https://www.scanned-brand.example/about" });
  assert.deepEqual(calls, ["https://api.firecrawl.dev/v2/scrape", "https://storage.example/shot.png?Signature=abc"]);
  assert.deepEqual([...first.pngs[0]], [...PNG]); // the thumbnail in the list of sources
  assert.equal(first.measurement.runs[0].sample, "Scan me");
  await fs.access(path.join(config.dataDir, "brand-import", "cache", "scanned-brand.example.png"));

  // the next onboarding for the same company: no call at all, same source (same hash, so it is not listed twice)
  const again = await brandScanSource("scanned-brand.example", live);
  assert.ok(again);
  assert.equal(again.fromCache, true);
  assert.equal(again.sha256, first.sha256);
  assert.equal(again.pngs.length, 1);
  assert.equal(calls.length, 2, "served from the cache, screenshot included");
});

test("the screenshot link is an outside address: only a public https PNG is fetched, and it is optional", async () => {
  const answer = (await recordedAnswer("firecrawl.dev"))!;
  const scan = (domain: string, screenshot: string, shot: () => Response) => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      calls.push(String(url));
      if (String(url).startsWith("https://api.firecrawl.dev/")) return new Response(JSON.stringify({ success: true, data: { branding: answer.branding, screenshot, metadata: { statusCode: 200 } } }), { status: 200 });
      return shot();
    }) as typeof fetch;
    return brandScanSource(domain, { mock: false, apiKey: "fc-test-key", fetchImpl, retryDelayMs: 0 }).then((s) => ({ s, calls }));
  };
  const png = () => new Response(PNG, { status: 200 });

  for (const [domain, link] of [["shot-a.example", "http://169.254.169.254/latest/meta-data"], ["shot-b.example", "https://localhost/shot.png"], ["shot-c.example", "http://storage.example/shot.png"], ["shot-d.example", "file:///etc/passwd"]] as const) {
    const { s, calls } = await scan(domain, link, png);
    assert.ok(s, `${link}: the source is still there`);
    assert.deepEqual(s.pngs, [], `${link}: no thumbnail`);
    assert.equal(calls.length, 1, `${link} must not be fetched`);
  }
  // not a PNG, or the storage says no: no thumbnail, but the source stays
  assert.deepEqual((await scan("shot-e.example", "https://storage.example/a.png", () => new Response("<html>", { status: 200 }))).s?.pngs, []);
  assert.deepEqual((await scan("shot-f.example", "https://storage.example/a.png", () => new Response("gone", { status: 403 }))).s?.pngs, []);
});
