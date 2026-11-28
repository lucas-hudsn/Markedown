// Which search results count as a company's own design system. The results below are shaped like real ones
// (hosts, titles and snippets as a web search returned them in November 2026); no network is used.

import assert from "node:assert/strict";
import { test } from "node:test";
import { designSystemRepos, pickDesignSystemPages } from "../src/lib/tavily";

const db = [
  { url: "https://github.com/db-ux-design-system", title: "DB UX Design System", content: "The DB UX Design System accelerates the development of digital products at Deutsche Bahn.", score: 0.9 },
  { url: "https://www.designsystems.one/design-systems/deutschebahn-db-ux", title: "Deutsche Bahn DB UX Design System | DesignSystems.one", content: "Deutsche Bahn's Apache-2.0 design system for its web estate.", score: 0.85 },
  { url: "https://design-system.deutschebahn.com/core-web/version/latest/foundations/colors", title: "Colors", content: "Foundations of DB UX.", score: 0.6 },
  { url: "https://design-system.deutschebahn.com/", title: "DB UX - Deutsche Bahn", content: "", score: 0.8 },
  { url: "https://zigzag.is/en/work/db-ice-screens", title: "Deutsche Bahn | ICE Screens", content: "We extended Deutsche Bahn's design system into a new medium.", score: 0.7 },
  { url: "https://www.deutschebahn.com/de/konzern/konzernprofil", title: "Konzernprofil", content: "Die Deutsche Bahn ist ein Mobilitätskonzern.", score: 0.5 },
];

test("Deutsche Bahn: the design system on its own subdomain is found, its front page first", () => {
  const pages = pickDesignSystemPages("Deutsche Bahn", "https://www.deutschebahn.com", db);
  assert.deepEqual(pages.map((p) => p.url), ["https://design-system.deutschebahn.com"]);
});

test("Deutsche Bahn: also when the user gave bahn.de as the website", () => {
  const pages = pickDesignSystemPages("Deutsche Bahn", "https://www.bahn.de", db);
  assert.equal(pages[0]?.url, "https://design-system.deutschebahn.com");
});

test("pages about a design system on someone else's site are not the company's", () => {
  const pages = pickDesignSystemPages("Deutsche Bahn", undefined, db);
  for (const p of pages) assert.match(new URL(p.url).hostname, /deutschebahn\.com$/);
});

test("Siemens AG: other endings of the company's name count, product pages named 'design' do not", () => {
  const pages = pickDesignSystemPages("Siemens AG", "https://www.siemens.com", [
    { url: "https://www.siemens.com/en-us/products/pcb/model-based-systems-engineering/multiboard-design/", title: "Multi-Board System Design", content: "Xpedition System Designer replaces manual processes in multi-board systems design.", score: 0.7 },
    { url: "https://ix.siemens.io/", title: "Siemens Industrial Experience", content: "Siemens Industrial Experience is an open-source design system for designers and developers.", score: 0.8 },
    { url: "https://github.com/siemens/ix", title: "siemens/ix: Siemens Industrial Experience is a design system", content: "open-source design system", score: 0.8 },
    { url: "https://www.easy.bi/blog/design-systems-siemens-case-study/", title: "Design Systems for Enterprise: Siemens Case Study", content: "design system", score: 0.7 },
    { url: "https://element.siemens.io/", title: "Overview - Siemens Element Documentation", content: "Siemens Element is a design system that implements the Siemens Design Language in Angular.", score: 0.7 },
  ]);
  assert.deepEqual(pages.map((p) => p.url).sort(), ["https://element.siemens.io", "https://ix.siemens.io"]);
});

test("a company's own GitHub Pages host counts, another account's does not", () => {
  const pages = pickDesignSystemPages("Telekom", "https://www.telekom.com", [
    { url: "https://telekom.github.io/scale/", title: "Scale Design System", content: "Telekom's design system.", score: 0.8 },
    { url: "https://someone.github.io/telekom-design-system/", title: "Telekom Design System clone", content: "design system", score: 0.8 },
  ]);
  assert.deepEqual(pages.map((p) => p.url), ["https://telekom.github.io/scale"]);
});

test("nothing found is nothing returned", () => {
  assert.deepEqual(pickDesignSystemPages("Telli", "https://www.telli.com", [{ url: "https://www.telli.com/pricing", title: "Pricing", content: "Plans", score: 0.9 }]), []);
});

// What Tavily really returned for Deutsche Bahn on 2026-11-28: the code and articles, not the site itself.
const tavilyDb = [
  { url: "https://github.com/db-ux-design-system/core-web", title: "GitHub - db-ux-design-system/core-web: DB UX Design System", content: "DB UX Design System Core for Deutsche Bahn.", score: 0.7 },
  { url: "https://www.dayone.de/en/cases/db-designsystem-bahnx", title: "Design system for enterprises: Bahn X by Deutsche Bahn", content: "design system", score: 0.63 },
  { url: "https://db-ui.github.io", title: "DB UI", content: "", score: 0.53 },
  { url: "https://github.com/db-ux-design-system", title: "DB UX Design System · GitHub", content: "", score: 0.4 },
];

test("the search returned only the code: the repository is followed, and its homepage is the company's", () => {
  assert.deepEqual(pickDesignSystemPages("Deutsche Bahn", "https://www.deutschebahn.com", tavilyDb), []);
  assert.deepEqual(designSystemRepos("Deutsche Bahn", "https://www.deutschebahn.com", tavilyDb), ["db-ux-design-system/core-web"]);
  const home = { url: "https://design-system.deutschebahn.com/core-web/", title: "DB UX Design System Core", content: "DB UX Design System Core", score: 0.5 };
  assert.deepEqual(pickDesignSystemPages("Deutsche Bahn", "https://www.deutschebahn.com", [...tavilyDb, home]).map((p) => p.url), ["https://design-system.deutschebahn.com/core-web"]);
});

test("a repository homepage on someone else's domain is not taken", () => {
  const home = { url: "https://bahn-design.example.org/", title: "Deutsche Bahn design system", content: "design system", score: 0.5 };
  assert.deepEqual(pickDesignSystemPages("Deutsche Bahn", "https://www.deutschebahn.com", [home]), []);
});
