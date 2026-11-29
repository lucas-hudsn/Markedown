// The company's own site is recognised by name even when the name has umlauts, and the free
// company card is checked before a second, paid search. No network: fetch is stubbed.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ownSite, researchCompany } from "../src/lib/tavily";

test("Zeit für Brot: zeitfuerbrot.com is its own site", () => {
  assert.equal(ownSite("Zeit für Brot", [{ url: "https://zeitfuerbrot.com/en", title: "Zeit für Brot | Bakery" }]), "https://www.zeitfuerbrot.com");
});

test("the accent-stripped spelling of the domain matches too", () => {
  assert.equal(ownSite("Zeit für Brot", [{ url: "https://zeitfurbrot.com/", title: "Zeit fur Brot" }]), "https://zeitfurbrot.com");
});

test("ö and ß in a name match the transliterated domain", () => {
  assert.equal(ownSite("Müller Backwaren", [{ url: "https://mueller-backwaren.de", title: "Müller Backwaren" }]), undefined);
  assert.equal(ownSite("Müller Backwaren", [{ url: "https://muellerbackwaren.de/", title: "Müller Backwaren GmbH" }]), "https://muellerbackwaren.de");
  assert.equal(ownSite("Weiß Bräu", [{ url: "https://weissbraeu.de/", title: "Weiß Bräu" }]), "https://weissbraeu.de");
});

test("a prefix of the domain is still not the company's site", () => {
  assert.equal(ownSite("Telli", [{ url: "https://telliind.com", title: "Telli" }]), undefined);
});

test("names without umlauts behave as before", () => {
  assert.equal(ownSite("Telli", [{ url: "https://www.telli.com/de", title: "Telli | Home" }]), "https://www.telli.com");
  assert.equal(ownSite("Telli", [{ url: "https://telli.com", title: "Something else" }]), undefined);
  assert.equal(ownSite("AB", [{ url: "https://ab.com", title: "AB" }]), undefined);
});

test("researchCompany reads the company card before it spends a second search", async () => {
  const realFetch = globalThis.fetch;
  const queries: string[] = [];
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (url.endsWith("/search")) {
      queries.push(String(body.query));
      const results = queries.length === 1
        ? [{ url: "https://tavily.com/knowledge/company/Cm12Yi94ZfLW", title: "Zeit für Brot", content: "Bakery. Website: zeitfuerbrot.com" }]
        : [];
      return new Response(JSON.stringify({ results }), { status: 200 });
    }
    if (url.endsWith("/extract")) return new Response(JSON.stringify({ results: [] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  try {
    const r = await researchCompany("Zeit für Brot");
    assert.equal(r?.website, "https://zeitfuerbrot.com");
    assert.equal(queries.some((q) => /official website/.test(q)), false);
  } finally {
    globalThis.fetch = realFetch;
  }
});
