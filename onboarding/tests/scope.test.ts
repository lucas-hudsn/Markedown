import assert from "node:assert/strict";
import { test } from "node:test";
import { pdfMeta, tagSource } from "../src/lib/scope";

const cases: [string, Parameters<typeof tagSource>[0], Record<string, string | undefined>][] = [
  ["english press subdomain", { address: "https://press.example.com/", name: "page" }, { audience: "press" }],
  ["german press name", { name: "Presse-Kit-2023.pdf" }, { audience: "press", locale: undefined }],
  ["german careers path", { address: "https://example.de/karriere/jobs", name: "x" }, { audience: "careers" }],
  ["investor phrase in text", { name: "report.pdf", text: ["Investor Relations presentation Q3"] }, { audience: "investors" }],
  ["press phrase in text", { name: "x.pdf", text: ["Our press release template"] }, { audience: "press" }],
  ["everyday words in text give no scope", { name: "brand.pdf", text: ["Social media guidelines. Design system for digital and online print, word and app and UI, IR."] }, {}],
  ["everyday words still count in the file name", { name: "design-system.pdf" }, { channel: "system" }],
  ["print channel by name", { name: "Broschüre_print.pdf" }, { channel: "print" }],
  ["office kind", { name: "deck.pptx", kind: "office" }, { channel: "office" }],
  ["locale from path", { address: "https://example.com/de/brand", name: "x" }, { locale: "de" }],
  ["locale from subdomain", { address: "https://fr.example.com", name: "x" }, { locale: "fr" }],
  ["locale from html lang", { address: "https://example.com", name: "x", meta: { lang: "en-GB" } }, { locale: "en" }],
  ["no signal", { address: "https://example.com/about", name: "brand.pdf", text: ["Our colours"] }, {}],
  ["company name is not a hint", { address: "https://press-company.com", name: "x" }, {}],
];

for (const [title, input, want] of cases)
  test(`scope: ${title}`, () => {
    const t = tagSource(input);
    for (const k of ["audience", "channel", "locale", "unit"] as const) {
      assert.equal(t.scope[k], want[k], k);
      assert.equal(!!t.why[k], !!t.scope[k], `reason only with a tag: ${k}`);
    }
  });

test("scope: no signal returns nothing at all", () => {
  const t = tagSource({ name: "brand.pdf", text: ["Hello"] });
  assert.deepEqual(t, { scope: {}, why: {} });
});

test("scope: reasons are plain sentences naming the address", () => {
  assert.match(tagSource({ address: "https://press.example.com/", name: "p" }).why.audience!, /press\.example\.com/);
});

test("scope: dates and tools come from names and metadata, never an author", () => {
  assert.equal(tagSource({ name: "Guidelines_2023-05.pdf" }).source_date, "2023-05");
  assert.equal(tagSource({ name: "guide.pdf", text: ["© 2021 Example"] }).source_date, "2021");
  assert.equal(tagSource({ name: "x.pdf", meta: { date: "D:20190304120000", producer: "Adobe InDesign 18", creator: "Jane Doe?" } }).made_with, "Adobe InDesign 18");
  assert.equal(tagSource({ name: "x.pdf" }).made_with, undefined);
  assert.equal(tagSource({ name: "x.pdf" }).source_date, undefined);
  assert.equal("author" in tagSource({ name: "x.pdf" }), false);
});

test("scope: pdfMeta reads Producer and Creator only", () => {
  const m = pdfMeta("<< /Producer (Skia/PDF m120) /Creator (Chrome) /Author (Someone) /CreationDate (D:20240102) >>");
  assert.deepEqual(m, { producer: "Skia/PDF m120", creator: "Chrome", date: "20240102" });
});

test("tagSource: image sizes in a file name are not a date", () => {
  assert.equal(tagSource({ name: "brand_1920x1080.pdf" }).source_date, undefined);
  assert.equal(tagSource({ name: "poster-2000x3000.pdf" }).source_date, undefined);
  assert.equal(tagSource({ name: "clip_1080x1920.pdf" }).source_date, undefined);
  assert.equal(tagSource({ name: "Guidelines_2023-05.pdf" }).source_date, "2023-05");
});
