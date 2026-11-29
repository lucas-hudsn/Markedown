import assert from "node:assert/strict";
import test from "node:test";
import { cardSite, ownSite, pickBrandPages } from "../src/lib/tavily";

const hit = (url: string, title: string, score = 0.8) => ({ url, title, content: "x", score });
const urls = (r: { url: string }[]) => r.map((p) => p.url);

test("pickBrandPages: telli brand kit is accepted, an ordinary page on the same domain is not", () => {
  const r = pickBrandPages(
    [hit("https://www.telli.com/brand-kit", "telli brand kit"), hit("https://docs.telli.com/changelog", "Changelog")],
    "telli.com",
  );
  assert.deepEqual(urls(r), ["https://www.telli.com/brand-kit"]);
});

test("pickBrandPages: low score, root path and cap of two", () => {
  assert.deepEqual(pickBrandPages([hit("https://www.telli.com/brand-kit", "Brand kit", 0.3)], "telli.com"), []);
  assert.deepEqual(pickBrandPages([hit("https://www.telli.com/", "Brand guidelines")], "telli.com"), []);
  const many = pickBrandPages(
    [hit("https://www.telli.com/brand", "a"), hit("https://www.telli.com/press-kit", "b"), hit("https://www.telli.com/logos", "c")],
    "telli.com",
  );
  assert.equal(many.length, 2);
});

test("pickBrandPages: Zalando brand hub accepted, press release and blog rejected", () => {
  assert.deepEqual(urls(pickBrandPages([hit("https://brand.zalando.com/brand-assets", "Assets")], "zalando.com")), ["https://brand.zalando.com/brand-assets"]);
  assert.deepEqual(urls(pickBrandPages([hit("https://brand.zalando.com/guide", "Brand guidelines")], "zalando.com")), ["https://brand.zalando.com/guide"]);
  assert.deepEqual(pickBrandPages([hit("https://corporate.zalando.com/en/newsroom/press-releases/our-new-look", "Brand guidelines")], "zalando.com"), []);
  assert.deepEqual(pickBrandPages([hit("https://corporate.zalando.com/blog/2022/our-brand", "Brand guidelines")], "zalando.com"), []);
  assert.deepEqual(pickBrandPages([hit("https://other.com/brand", "Brand kit")], "zalando.com"), []);
});

test("pickBrandPages: Zeit fuer Brot jobs and contact pages give nothing", () => {
  const r = pickBrandPages([hit("https://www.zeitfuerbrot.de/jobs", "Jobs"), hit("https://www.zeitfuerbrot.de/kontakt", "Kontakt")], "zeitfuerbrot.de");
  assert.deepEqual(r, []);
});

test("ownSite: prefers the main host and ignores look-alike domains", () => {
  assert.equal(ownSite("telli", [{ url: "https://www.telli.com/", title: "telli" }, { url: "https://telliind.com", title: "telli" }]), "https://www.telli.com");
  assert.equal(ownSite("telli", [{ url: "https://jobs.telli.com/x", title: "telli jobs" }, { url: "https://telli.com", title: "telli" }]), "https://telli.com");
});

test("ownSite: a person with a similar name is not the company", () => {
  assert.equal(ownSite("Bäckerei Hinterseer", [{ url: "https://www.hansihinterseer.at", title: "Hansi Hinterseer" }]), undefined);
});

test("ownSite: umlaut names are not folded (known limitation)", () => {
  // "Bäckerei" loses the ä, so key becomes "bckereihinterseer" and the real ASCII domain is missed.
  assert.equal(ownSite("Bäckerei Hinterseer", [{ url: "https://www.baeckerei-hinterseer.at", title: "Bäckerei Hinterseer" }]), undefined);
});

test("cardSite: reads the website from Tavily's company card", () => {
  const card = { url: "https://tavily.com/knowledge/company/telekom", title: "Telekom", content: "Founded 1996. Website: www.telekom.com" };
  assert.equal(cardSite("Telekom", [card]), "https://www.telekom.com");
  assert.equal(cardSite("Vodafone", [card]), undefined);
  assert.equal(cardSite("Telekom", [{ ...card, url: "https://example.com/knowledge/company/telekom" }]), undefined);
});
