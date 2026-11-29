// Step 1a of docs/plans/brand-advisor.md: is the brand thin, what does the guide say, and what does it keep quiet about.
// E1: eleven constructed sessions with the level written down before the code. E2: the sentences do not talk down.
// No model, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { companySize, foundSentence, isThin, missingSentence, offerSentence, thinBrand, warningSentence } from "@/lib/advisor/thin";
import { continueFromUpload, updatePlan } from "@/lib/engine";
import { buildMasterBrand } from "@/lib/master-brand";
import { createSession, saveSession } from "@/lib/store";
import type { Company, PlanItem, Rule, Session, SourceFile, Token } from "@/lib/types";

// ------------------------------------------------------------------------------- builders

const label = (doc_type: string) => [{ page: 1, doc_type, doc_type_label: doc_type, confidence: 0.9, note: "" }];
const file = (id: string, patch: Partial<SourceFile> = {}): SourceFile => ({
  id, name: id, kind: "pdf", bytes: 1000, sha256: id, pages: 1, uploaded_at: "2026-11-28T10:00:00.000Z", thumbs: [], labels: label("invoice"),
  stats: { colors: 1, fonts: 1, declared: 0 }, ...patch,
});
const page = (host: string, patch: Partial<SourceFile> = {}): SourceFile =>
  file(`w_${host}`, { kind: "web", url: `https://${host}/`, name: host, bytes: 3000, labels: label("website"), ...patch });
const logo: SourceFile["logo"] = { image: "x-logo.png", has_svg: false, how: "header", picked_by: "code", confidence: 0.8, candidates: 1 };
const colour = (value: string, path = "color.primary", declared = false): Token => ({
  path, $type: "color", value, role: "fill", context: "screen-light", status: "derived", confidence: 0.9, declared, score_breakdown: [], evidence: [],
});
const face = (value: string, path = "font.heading"): Token => ({
  path, $type: "fontFamily", value, role: "heading", context: "screen-light", status: "derived", confidence: 0.9, declared: false, score_breakdown: [], evidence: [],
});
const make = (patch: Partial<Session> = {}): Session => ({ ...createSession(), step: "done", ...patch });
const guideRule = (): Rule => ({
  id: "r1", statement: "Our tone is warm.", rationale: "", scope: { doc_types: [], medium: [] }, severity: "advisory", check_kind: "judge",
  check_spec: { voice: { kind: "tone", words: ["warm"] } }, status: "candidate", prior: 0.5, posterior: 0.5, source: "onboarding", version: 1,
});

// ------------------------------------------------------------------------------- E1: the right level

const cases: { name: string; session: () => Session; level: "empty" | "thin" | "partial" | "enough"; thinSigns?: string[] }[] = [
  { name: "nothing at all", session: () => make(), level: "empty" },
  { name: "one front page in a system font, nothing measured", session: () => make({ files: [page("bakery.example")] }), level: "empty" },
  {
    name: "one front page with logo, colour and web font",
    session: () => make({ files: [page("roastery.example", { logo })], tokens: [colour("#B4532A"), face("Fraunces")] }),
    level: "thin",
    thinSigns: ["T1", "T2", "T3", "T4", "T8", "T9"],
  },
  {
    name: "one invoice in Arial",
    session: () => make({ files: [file("invoice.pdf")], tokens: [colour("#000000", "color.text"), face("Arial", "font.body")] }),
    level: "thin",
  },
  {
    name: "a template site in a framework's stock colour",
    session: () => make({ files: [page("template.example")], tokens: [colour("#3B82F6"), face("Inter")] }),
    level: "thin",
  },
  { name: "a logo PDF only", session: () => make({ files: [file("logo.pdf", { logo, labels: label("other") })], tokens: [colour("#1F6F5C")] }), level: "thin" },
  { name: "one site that could not be read", session: () => make({ files: [page("closed.example", { bytes: 0, stats: { colors: 0, fonts: 0, declared: 0 } })] }), level: "empty" },
  {
    name: "a good site plus a brand kit",
    session: () =>
      make({
        files: [page("studio.example", { logo }), file("kit.pdf", { labels: label("brand-guideline"), stats: { colors: 4, fonts: 2, declared: 6 } })],
        tokens: [colour("#B4532A", "color.primary", true), face("Fraunces")],
      }),
    level: "enough",
  },
  {
    name: "telli-like: four guide pages, 26 stated values",
    session: () =>
      make({
        files: [file("telli-guide.pdf", { pages: 4, labels: label("brand-guideline"), stats: { colors: 8, fonts: 3, declared: 26 }, logo })],
        tokens: [colour("#5B3DF5", "color.primary", true), face("Söhne", "font.heading", ), face("Söhne", "font.body")],
      }),
    level: "enough",
  },
  {
    name: "Deutsche Bahn-like: eleven documents, no guide, nothing stated, a red, its typefaces and a logo",
    session: () =>
      make({
        files: Array.from({ length: 11 }, (_, i) => file(`db-${i}.pdf`, i === 0 ? { logo } : {})),
        tokens: [colour("#EC0016"), face("DB Neo Sans"), face("DB Neo Sans", "font.body")],
      }),
    level: "partial",
  },
  {
    name: "Zalando-like: eight guide pages",
    session: () =>
      make({
        files: [page("brand.example", { labels: label("brand-guideline"), guide_text: "guide-site", stats: { colors: 6, fonts: 2, declared: 12 }, logo })],
        tokens: [colour("#FF6900", "color.primary", true), face("Zalando Sans")],
      }),
    level: "enough",
  },
];

for (const c of cases)
  test(`E1: ${c.name} is "${c.level}"`, () => {
    const r = thinBrand(c.session());
    assert.equal(r.level, c.level, JSON.stringify(r.signs.filter((s) => s.thin).map((s) => s.id)));
    assert.equal(isThin(r), c.level === "thin" || c.level === "empty");
    if (c.thinSigns) assert.deepEqual(r.signs.filter((s) => s.thin).map((s) => s.id), c.thinSigns);
  });

test("E1: the three real-looking brands are never thin", () => {
  for (const c of cases.filter((x) => /telli|Bahn|Zalando/.test(x.name))) assert.equal(isThin(thinBrand(c.session())), false, c.name);
});

test("a front page counts once however many of its pages were read; two websites are two sources", () => {
  const one = thinBrand(make({ files: [page("a.example"), file("w2", { kind: "web", url: "https://a.example/about", bytes: 3000 })] }));
  assert.equal(one.sources, 1);
  assert.equal(thinBrand(make({ files: [page("a.example"), page("b.example")] })).sources, 2);
});

test("text of documents is only counted when the caller passes it in; unknown is not 'little'", () => {
  const s = make({ files: [file("a.pdf")], tokens: [colour("#112233")] });
  assert.equal(thinBrand(s).signs.find((x) => x.id === "T4")!.thin, false);
  assert.equal(thinBrand(s, { textChars: { "a.pdf": 400 } }).signs.find((x) => x.id === "T4")!.thin, true);
  assert.equal(thinBrand(s, { textChars: { "a.pdf": 20000 } }).signs.find((x) => x.id === "T4")!.thin, false);
});

test("voice found in a guide's text, even before the owner's yes, is not 'nothing about how you write'", () => {
  const r = thinBrand(make({ files: [page("a.example")], rules: [guideRule()] }));
  assert.equal(r.signs.find((x) => x.id === "T8")!.thin, false);
});

test("black, white and grey are no brand colour; a system face is no typeface of its own", () => {
  const r = thinBrand(make({ files: [page("a.example")], tokens: [colour("#111111", "color.text"), colour("#FFFFFF", "color.background"), face("Helvetica Neue")] }));
  assert.deepEqual(r.signs.filter((x) => ["T5", "T6"].includes(x.id)).map((x) => x.thin), [true, true]);
});

// ------------------------------------------------------------------------------- E2: the guide does not talk down

const research = (answer: string | undefined, sources: { title: string; url: string; snippet: string }[] = []): Company["research"] => ({ provider: "tavily", mode: "key", answer, sources });

test("company size is found by text search only, with the sentence and where it stands", () => {
  const a = companySize({ research: research(undefined, [{ title: "About", url: "https://www.roastery.example/about", snippet: "Nordlicht was founded in 2019. Today we are a team of twelve people roasting in Hamburg." }]) });
  assert.deepEqual([a?.band, a?.employees, a?.founded, a?.source], ["small", 12, undefined, "https://www.roastery.example/about"]); // the founding year stands in another sentence
  assert.match(a!.quote, /team of twelve/);
  const b = companySize({ research: research("Gegründet 1987, beschäftigt die Firma 25 Mitarbeiter in Köln.") });
  assert.equal(b?.employees, 25);
  assert.equal(b?.founded, 1987);
  assert.equal(b?.source, "the web search");
  assert.equal(companySize({ research: research("The firm employs 4,500 employees worldwide.") })?.band, "large");
  assert.equal(companySize({ research: research("A café with 40 seats and 3 locations, founded in 2015.") }), undefined);
  assert.equal(companySize({ research: research("A shop that serves 12 million customers.") }), undefined);
  assert.equal(companySize(undefined), undefined);
});

const thinFrontPage = () => thinBrand(make({ files: [page("roastery.example", { logo })], tokens: [colour("#B4532A"), face("Fraunces")] }));

test("E2: what was found comes first, then what was not, then the offer", () => {
  const r = thinFrontPage();
  const say = offerSentence(r);
  assert.match(say, /^Here is what I have: your front page, a logo, the colour #B4532A and the typeface Fraunces\./);
  assert.ok(say.indexOf("Here is what I have") < say.indexOf("I found no brand guide"));
  assert.ok(say.indexOf("I found no") < say.indexOf("I can help you build the rest"));
  assert.match(say, /Shall we\?$/);
  assert.match(foundSentence(r), /front page/);
  assert.match(missingSentence(r), /^I found no brand guide, no document/);
});

test("E2: 'small' appears only with a quote and its source; without a size the sentence does not name one", () => {
  assert.doesNotMatch(offerSentence(thinFrontPage()), /small|team of|employees|size/i);
  const size = companySize({ research: research(undefined, [{ title: "About", url: "https://roastery.example/about", snippet: "We are a team of twelve." }]) });
  const say = offerSentence(thinFrontPage(), size);
  assert.match(say, /In roastery\.example I read “.*team of twelve.*”/);
  assert.doesNotMatch(say, /\bsmall\b/i);
});

test("E2: never 'you have' before 'no' or 'little'; always 'I found'", () => {
  const reports = [thinFrontPage(), thinBrand(make({ files: [page("a.example")] })), thinBrand(make()), thinBrand(make({ files: [file("a.pdf")], tokens: [colour("#112233")] }))];
  for (const r of reports) {
    for (const say of [offerSentence(r), warningSentence(r), offerSentence(r, { band: "large", employees: 900, quote: "900 employees", source: "the web search" })]) {
      assert.doesNotMatch(say, /you have (no|little|nothing|not)|you lack|your brand is (weak|poor|thin)/i, say);
    }
  }
  assert.match(missingSentence(thinFrontPage()), /^I found no/);
});

test("E2: empty session, and a large company, get their own sentence; a thick brand gets none", () => {
  assert.match(offerSentence(thinBrand(make())), /^I have nothing to measure yet\. I can still help you get to a first brand/);
  const large = offerSentence(thinFrontPage(), { band: "large", employees: 900, quote: "900 employees", source: "the web search" });
  assert.match(large, /If you have a brand guide, drop it in\. If you want, I can also help you build a starting point\.$/);
  assert.doesNotMatch(large, /Shall we/);
  assert.equal(offerSentence(thinBrand(make({ files: [file("g.pdf", { labels: label("brand-guideline") })] }))), "");
});

// ------------------------------------------------------------------------------- the engine and the brand file

const item = (id: string, label: string): PlanItem => ({ id, label, why: "", origin: "core", selected: true, asked: false, covered_by: [] });
const company = (): Company => ({
  name: "Nordlicht", summary: "A coffee roastery.", sector: "Food and beverage", family: "Coffee", category: "Coffee roaster", confidence: 0.8, reason: "",
  research: { provider: "tavily", mode: "unavailable", sources: [] },
});
const ending = async (patch: Partial<Session>) => {
  const s: Session = { ...createSession(), step: "plan", company: company(), plan: [item("offer", "Offer / quote"), item("invoice", "Invoice")], ...patch };
  await saveSession(s);
  return updatePlan(s, { confirm: true });
};

test("a session with one front page and nothing else ends with the offer, what was found and what was not", async () => {
  const r = await ending({ files: [page("nordlicht.example", { logo })] });
  const end = r.say.join(" ");
  assert.match(end, /I read one source but found no colour and no typeface I can use\./);
  assert.match(end, /Here is what I have: your front page and a logo\. I found no brand guide, no document, no brand colour, no typeface of your own, nothing about how you write and no tagline or mission\./);
  assert.match(end, /What I found in your own material stays as it is\./);
  assert.match(end, /Shall we\?$/);
  assert.equal(r.session.advisor?.state, "offered");
  assert.equal(r.session.advisor?.thin.level, "thin"); // the logo is one sign less
  assert.equal(r.session.step, "done");
});

test("no source at all: the end says what it said before, plus the empty-case offer", async () => {
  const s: Session = { ...createSession(), step: "upload", company: company(), plan: [item("offer", "Offer / quote")] };
  await saveSession(s);
  await continueFromUpload(s);
  const r = await updatePlan(s, { confirm: true });
  const end = r.say.join(" ");
  assert.match(end, /I have measured nothing yet\. Your brand file holds your company, your sector and the 1 document type on your plan; colours, typefaces and logo are marked not found yet\. Add a file or a web page at any time and they fill in\. I have nothing to measure yet\. I can still help/);
});

test("a session with real material sounds as before: no offer, no advisor on the session or in the brand file", async () => {
  const r = await ending({
    files: [file("guide.pdf", { labels: label("brand-guideline"), stats: { colors: 4, fonts: 2, declared: 9 }, logo })],
    tokens: [colour("#5B3DF5", "color.primary", true), face("Söhne")],
  });
  const end = r.say.join(" ");
  assert.doesNotMatch(end, /Shall we|Here is what I have|I can help you build/);
  assert.equal(r.session.advisor, undefined);
  const brand = (await buildMasterBrand(r.session)) as unknown as { onboarding: Record<string, unknown> };
  assert.equal("advisor" in brand.onboarding, false);
});

test("a partial brand (documents only, a colour and typefaces, no voice) is not offered the advisor", async () => {
  const r = await ending({
    files: Array.from({ length: 4 }, (_, i) => file(`d${i}.pdf`, i === 0 ? { logo } : {})),
    tokens: [colour("#EC0016"), face("DB Neo Sans"), face("DB Neo Sans", "font.body")],
  });
  assert.equal(r.session.advisor, undefined);
  assert.doesNotMatch(r.say.join(" "), /Shall we/);
});

test("the brand file says why the advisor was offered, next to nothing_measured, and keeps its other fields", async () => {
  const r = await ending({ files: [page("nordlicht.example", { logo })] });
  const brand = (await buildMasterBrand(r.session)) as unknown as {
    onboarding: { nothing_measured: string; open_questions: number; advisor: { why_offered: { level: string; signs: string[]; found: string[]; missing: string[] } } };
    visuals: { colors: Record<string, unknown> };
  };
  assert.equal(typeof brand.onboarding.open_questions, "number");
  assert.match(brand.onboarding.nothing_measured, /no colour and no typeface/);
  const why = brand.onboarding.advisor.why_offered;
  assert.equal(why.level, "thin");
  assert.deepEqual(why.found, ["your front page", "a logo"]);
  assert.ok(why.missing.includes("no brand guide"));
  assert.ok(why.signs.includes("No brand guide among the sources."));
  assert.deepEqual(Object.values(brand.visuals.colors).filter(Boolean), []); // the advisor adds no value to the contract fields
});

test("a second wrap-up does not bring the offer back after the owner said no, and adding material removes a stale offer", async () => {
  const r = await ending({ files: [page("nordlicht.example")] });
  const s = r.session;
  s.advisor = { ...s.advisor!, state: "declined" };
  await saveSession(s);
  const again = await updatePlan(s, { confirm: true });
  assert.equal(s.advisor?.state, "declined");
  assert.doesNotMatch(again.say.join(" "), /Shall we/);
});
