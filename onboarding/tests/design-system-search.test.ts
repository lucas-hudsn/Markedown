// Which search results count as a company's own design system. The results below are shaped like real ones
// (hosts, titles and snippets as a web search returned them in November 2026); no network is used.

import assert from "node:assert/strict";
import { test } from "node:test";
import { pickBrandPages, designSystemRepos, pickDesignSystemPages, probedPageIsCompanys } from "../src/lib/tavily";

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
  // with the address itself also answering (it is asked directly), the front page is the one that is read
  const front = { url: "https://design-system.deutschebahn.com/", title: "DB UX Design System", content: "", score: 0.5 };
  assert.deepEqual(pickDesignSystemPages("Deutsche Bahn", "https://www.deutschebahn.com", [...tavilyDb, home]).map((p) => p.url), ["https://design-system.deutschebahn.com/core-web"]);
  assert.deepEqual(pickDesignSystemPages("Deutsche Bahn", "https://www.deutschebahn.com", [...tavilyDb, home, front]).map((p) => p.url), ["https://design-system.deutschebahn.com"]);
});

test("a repository homepage on someone else's domain is not taken", () => {
  const home = { url: "https://bahn-design.example.org/", title: "Deutsche Bahn design system", content: "design system", score: 0.5 };
  assert.deepEqual(pickDesignSystemPages("Deutsche Bahn", "https://www.deutschebahn.com", [home]), []);
});

test("Deutsche Telekom: the last word of the name is the domain, and the front page beats a news page of the same site", () => {
  const pages = pickDesignSystemPages("Deutsche Telekom", undefined, [
    { url: "https://www.telekom.design/news-mwc-2025.html", title: "Giving technology a heartbeat through design", content: "Central to this initiative is the OneExperience Design System (ODS).", score: 0.8 },
    { url: "https://www.telekom.design", title: "We are Deutsche Telekom Design & Customer Experience", content: "INTERFACE DESIGN", score: 0.61 },
    { url: "https://metadesign.com/en/work/deutsche-telekom-liquid", title: "Deutsche Telekom — MetaDesign", content: "design system", score: 0.75 },
  ]);
  assert.deepEqual(pages.map((p) => p.url), ["https://www.telekom.design"]);
});

test("Deutsche Bank: a word many companies share is not a domain name on its own", () => {
  assert.deepEqual(pickDesignSystemPages("Deutsche Bank", undefined, [{ url: "https://design.bank.com/", title: "Bank Design System", content: "design system", score: 0.9 }]), []);
});

test("IBM: a design system with a domain of its own counts when its front page says whose it is; a gallery page does not", () => {
  const pages = pickDesignSystemPages("IBM", "https://www.ibm.com", [
    { url: "https://getdesign.md/ibm/design-md", title: "IBM DESIGN.md", content: "Carbon Design System — IBM's open-source design system.", score: 0.7 },
    { url: "https://designsystems.surf/design-systems/ibm", title: "Carbon Design System by IBM", content: "IBM design system", score: 0.7 },
    { url: "https://www.carbondesignsystem.com", title: "Home | Carbon Design System", content: "Carbon is IBM’s enterprise-ready design system.", score: 0.67 },
    { url: "https://www.ibm.com/design/language", title: "IBM Design Language", content: "IBM Design Language", score: 0.5 },
    { url: "https://thedesignsystem.guide", title: "The Design System Guide", content: "Learn design systems.", score: 0.5 },
  ]);
  assert.deepEqual(pages.map((p) => p.url), ["https://www.carbondesignsystem.com", "https://www.ibm.com/design/language"]);
});

test("Bosch: the company's name with what the site is (bosch-ux.com), not just any domain that starts with it", () => {
  const pages = pickDesignSystemPages("Bosch", "https://www.bosch.com", [
    { url: "https://www.bosch-softwaretechnologies.com/en/services/design-studio", title: "Design studio", content: "design system", score: 0.5 },
    { url: "https://www.bosch-ux.com", title: "Bosch User Experience", content: "Methods", score: 0.35 },
  ]);
  assert.deepEqual(pages.map((p) => p.url), ["https://www.bosch-ux.com"]);
});

test("articles, templates, courses and login pages on the company's own site are not its design system", () => {
  const own = (url: string) => ({ url, title: "Design System", content: "design system", score: 0.9 });
  assert.deepEqual(
    pickDesignSystemPages("Zalando", "https://www.zalando.com", [
      own("https://engineering.zalando.com/posts/2022/07/an-introduction-to-the-zalando-design-system.html"),
      own("https://globaldigitalfactory.zalando.com/blog.html"),
      own("https://www.zalando.com/software/templates/design-system"),
      own("https://designsystem.zalando.com/auth"),
      own("https://trailhead.zalando.com/es/content/learn/modules/design-system-basics/learn-about-design-systems"),
    ]),
    [],
  );
});

test("a subdomain that answers is trusted only if its page names the company: a taken-over one does not", () => {
  const taken = '<title>subdomain takeover by someone · zeroheight</title><script>{"custom_domain":"styleguide.adobe.com"}</script>';
  assert.equal(probedPageIsCompanys("Adobe", "https://www.adobe.com", "styleguide.adobe.com", taken), false);
  assert.equal(probedPageIsCompanys("Adobe", "https://www.adobe.com", "styleguide.adobe.com", '<title>Styleguide</title><script>{"custom_domain":"styleguide.adobe.com"}</script>'), false);
  assert.equal(probedPageIsCompanys("Porsche", "https://www.porsche.com", "brand.porsche.com", "<title>Porsche Brand Guide</title>"), true);
  assert.equal(probedPageIsCompanys("Deutsche Bahn", "https://www.deutschebahn.com", "design-system.deutschebahn.com", '<title>\nDB UX</title><a href="https://www.deutschebahn.com/impressum">Deutsche Bahn AG</a>'), true);
});

test("a press release is not taken as a brand page, a short brand page and brand paths are", () => {
  const hit = (url: string, title: string) => ({ url, title, content: "x", score: 0.8 });
  const urls = (r: ReturnType<typeof pickBrandPages>) => r.map((p) => p.url);
  assert.deepEqual(
    pickBrandPages([hit("https://corporate.zalando.com/en/fashion/zalando-unveils-new-brand-positioning-focus-quality-lifestyle-and-inspiration-updates-brand", "Zalando unveils new brand positioning ... updates brand identity")], "zalando.com"),
    [],
  );
  assert.deepEqual(urls(pickBrandPages([hit("https://corporate.zalando.com/company/brand-identity", "Brand identity")], "zalando.com")), ["https://corporate.zalando.com/company/brand-identity"]);
  assert.deepEqual(
    urls(pickBrandPages([hit("https://corporate.zalando.com/brand", "Zalando announces its brand"), hit("https://corporate.zalando.com/press-kit/logos", "Zalando announces logos")], "zalando.com")),
    ["https://corporate.zalando.com/brand", "https://corporate.zalando.com/press-kit/logos"],
  );
});
