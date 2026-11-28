// Voice by quote: a model may point at words, code decides what is kept. These tests are the code's side:
// which sentences a model gets to see, and what happens to each kind of answer. No model, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkQuotedVoice, segment, voiceSentences, type GuideSentence } from "@/lib/guide-rules";
import { CUES_FOR_UNLABELLED, guideReadingReason, isHomePage, isStoryPage } from "@/lib/guide-reading";
import { ruleCues } from "@/lib/guide-rules";
import type { SourceFile } from "@/lib/types";

const s = (index: number, text: string, heading?: string): GuideSentence => ({ index, text, heading });
const STORY = [
  s(0, "We started telli in 2023 in Berlin.", "Our story"),
  s(1, "We are thoughtful, relevant and meaningful in everything we write.", "How we sound"),
  s(2, "We are clear, not clever.", "How we sound"),
  s(3, "We never sound patronising or cold.", "How we sound"),
  s(4, "We write for operations leaders who run high-volume customer teams.", "Who we speak to"),
  s(5, "Our platform handles more than a million calls a month.", "Product"),
];

test("the model's words are kept only when they stand in the sentence it named", () => {
  const out = checkQuotedVoice({ tone: [{ word: "thoughtful", n: 2 }, { word: "relevant", n: 2 }, { word: "meaningful", n: 2 }, { word: "clear", n: 3 }], audience: 5 }, STORY);
  assert.deepEqual(out.tone, [
    { word: "thoughtful", sentence: 1 },
    { word: "relevant", sentence: 1 },
    { word: "meaningful", sentence: 1 },
    { word: "clear", sentence: 2 },
  ]);
  assert.deepEqual(out.audience, { text: "We write for operations leaders who run high-volume customer teams.", sentence: 4 });
  assert.equal(out.dropped, 0);
});

test("an invented word, a word from another sentence, and a word the brand says it is not are all dropped", () => {
  const out = checkQuotedVoice(
    {
      tone: [
        { word: "innovative", n: 2 }, // nowhere in the text
        { word: "thoughtful", n: 6 }, // real word, wrong sentence
        { word: "clever", n: 3 }, // "clear, not clever"
        { word: "patronising", n: 4 }, // "never sound patronising"
        { word: "cold", n: 4 }, // "never sound patronising or cold"
        { word: "voice", n: 2 }, // not a tone word
        { word: "thought", n: 2 }, // part of a word is not the word
        { word: "relevant and meaningful", n: 2 }, // more than one word
      ],
      audience: 0,
    },
    STORY,
  );
  assert.deepEqual(out.tone, []);
  assert.equal(out.audience, null);
  assert.equal(out.dropped, 8);
  // a sentence number code did not hand out, for a word or for the audience
  const wrong = checkQuotedVoice({ tone: [{ word: "clear", n: 99 }, { word: "clear", n: 0 }], audience: 42 }, STORY);
  assert.deepEqual([wrong.tone, wrong.audience, wrong.dropped], [[], null, 3]);
});

test("the word is stored as the source writes it, once, and at most five", () => {
  const text = [s(0, "Our voice is Warm, direct, honest, curious, calm, bold and kind.", "Voice")];
  const out = checkQuotedVoice({ tone: ["warm", "WARM", "direct", "honest", "curious", "calm", "bold"].map((word) => ({ word, n: 1 })), audience: 0 }, text);
  assert.deepEqual(out.tone.map((t) => t.word), ["Warm", "direct", "honest", "curious", "calm"]);
});

test("a negation covers the list after it, until the sentence turns", () => {
  const text = [s(0, "We are never patronising, cold or stiff, but always warm and direct.", "Voice"), s(1, "We avoid jargon and stay plain.", "Voice")];
  const out = checkQuotedVoice({ tone: ["patronising", "cold", "stiff", "warm", "direct"].map((word) => ({ word, n: 1 })), audience: 0 }, text);
  assert.deepEqual(out.tone.map((t) => t.word), ["warm", "direct"]);
  // careful rather than clever: after "avoid" nothing is taken, even the word that would have been right
  assert.deepEqual(checkQuotedVoice({ tone: [{ word: "plain", n: 2 }], audience: 0 }, text).tone, []);
});

test("what the telli run showed: a word about the logo, a product feature and a noun are not the brand's voice", () => {
  const kit = [
    s(0, "For media, partners, and developers.", "Brand kit"),
    s(1, "The telli logo is a geometric expression of connection, symbolizing telli's comprehensive approach to AI B2C communications.", "Logo"),
    s(2, "The gentle curvature provides an approachability, while it's clean lines and hard edges nod to stability and trust.", "Logo"),
    s(3, "Intuitive no-code agent builder to change and improve conversations with natural text.", "Product"),
    s(4, "We are approachable and we value clarity above cleverness.", "About us"),
  ];
  // only the sentence in which the company speaks of itself is shown to a model at all
  assert.deepEqual(voiceSentences(kit).map((x) => x.index), [4]);
  // and whatever a model answers about the others is dropped by code
  const out = checkQuotedVoice({ tone: [{ word: "comprehensive", n: 2 }, { word: "approachability", n: 3 }, { word: "clean", n: 3 }, { word: "Intuitive", n: 4 }, { word: "approachable", n: 5 }, { word: "clarity", n: 5 }], audience: 1 }, kit);
  assert.deepEqual(out.tone, [{ word: "approachable", sentence: 4 }]);
  assert.equal(out.audience, null); // "For media, partners, and developers" is who the kit is for, not who the brand speaks to
});

test("what the Zalando run showed: mentioning an audience in passing is not naming it", () => {
  const colour = [
    s(0, "Proper contrast not only enhances the aesthetic appeal but also reinforces brand recognition, making our mark instantly recognizable and memorable to our audiences.", "Primary colour"),
    s(1, "Our orange stays the same on every surface we use.", "Primary colour"),
    s(2, "We write for fashion lovers who want to be inspired, not instructed.", "Our voice"),
    s(3, "Our customers expect clear answers before they buy.", "Our voice"),
  ];
  assert.equal(checkQuotedVoice({ tone: [], audience: 1 }, colour).audience, null); // about contrast and the mark
  assert.equal(checkQuotedVoice({ tone: [], audience: 2 }, colour).audience, null); // "we", but no audience named
  assert.equal(checkQuotedVoice({ tone: [], audience: 3 }, colour).audience?.sentence, 2);
  assert.equal(checkQuotedVoice({ tone: [], audience: 4 }, colour).audience?.sentence, 3);
});

test("German: words and negations", () => {
  const text = [s(0, "Wir sind klar, direkt und nahbar.", "Tonalität"), s(1, "Wir klingen nie belehrend und nicht steif.", "Tonalität")];
  const out = checkQuotedVoice({ tone: [{ word: "klar", n: 1 }, { word: "nahbar", n: 1 }, { word: "belehrend", n: 2 }, { word: "steif", n: 2 }], audience: 0 }, text);
  assert.deepEqual(out.tone.map((t) => t.word), ["klar", "nahbar"]);
});

test("garbage answers never throw and never produce a word", () => {
  for (const answer of [null, undefined, "tone", 7, {}, { tone: "warm" }, { tone: [null, 3, {}, { word: 5, n: "2" }] }, { audience: "everyone" }])
    assert.deepEqual({ ...checkQuotedVoice(answer, STORY), dropped: 0 }, { tone: [], audience: null, dropped: 0 });
  // an empty answer is a good answer, and nothing counts as dropped
  assert.equal(checkQuotedVoice({ tone: [], audience: 0 }, STORY).dropped, 0);
});

test("the model is shown the sentences about the voice first, in reading order, within one call's size", () => {
  const filler = Array.from({ length: 200 }, (_, i) => s(i, `Our platform routes call number ${i} to the right agent in under a second.`, "Product"));
  const voice = [s(200, "We are warm and plain-spoken.", "Tone of voice"), s(201, "Our voice is calm.", "Tone of voice")];
  const shown = voiceSentences([...filler, ...voice]);
  assert.ok(shown.length <= 70);
  assert.ok(shown.reduce((n, x) => n + x.text.length, 0) <= 6000);
  // the voice section is at the very end of the page and still gets in
  assert.deepEqual(shown.slice(-2).map((x) => x.index), [200, 201]);
  assert.deepEqual(shown.map((x) => x.index), [...shown.map((x) => x.index)].sort((a, b) => a - b));
  // too little text, or a text that never speaks of the company itself: nothing to ask about
  assert.equal(voiceSentences([s(0, "Hi.")]).length, 0);
  assert.equal(voiceSentences([s(0, "The invoice is due within thirty days of receipt.", "Payment"), s(1, "Delivery takes five working days.", "Delivery")]).length, 0);
});

// ------------------------------------------------------------------------------- which sources get read

const file = (name: string, patch: Partial<SourceFile> = {}): SourceFile => ({
  id: `f_${name}`, name, kind: "web", url: `https://${name}`, bytes: 0, sha256: name, pages: 1, uploaded_at: "", thumbs: [],
  labels: [{ page: 1, doc_type: "website", doc_type_label: "Website", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 }, ...patch,
});
const guideLabel = [{ page: 1, doc_type: "brand-guideline", doc_type_label: "Brand guideline", confidence: 0.9, note: "" }];

test("a page is read as a guide when it was labelled one, or when its site has one (the Zalando case)", () => {
  const voicePage = file("brand.zalando.com/brand-writing/brand-writing-our-voice", { labels: guideLabel });
  const styleManual = file("brand.zalando.com/brand-writing/writing-style-manual"); // labelled "website" by the vision model
  const corporate = file("corporate.zalando.com/en");
  const files = [voicePage, styleManual, corporate];
  assert.equal(guideReadingReason(voicePage, files), "guide");
  assert.equal(guideReadingReason(styleManual, files), "guide-site");
  assert.equal(guideReadingReason(corporate, files), null); // another host: the corporate site is not the brand portal
  // without the labelled page the manual has no reason of its own
  assert.equal(guideReadingReason(styleManual, [styleManual, corporate]), null);});

test("a brand kit on the marketing site does not make that whole site a guide (the telli case)", () => {
  const home = file("telli.com", { url: "https://www.telli.com/" });
  const kit = file("telli.com/brand-kit", { url: "https://www.telli.com/brand-kit", labels: guideLabel });
  const pricing = file("telli.com/pricing", { url: "https://www.telli.com/pricing" });
  const kitLogos = file("telli.com/brand-kit/logos", { url: "https://www.telli.com/brand-kit/logos" });
  const files = [home, kit, pricing, kitLogos];
  assert.equal(guideReadingReason(home, files), null);
  assert.equal(guideReadingReason(pricing, files), null);
  assert.equal(guideReadingReason(kitLogos, files), "guide-site"); // the same section as the kit
  assert.equal(guideReadingReason(kit, files), "guide");
});

test("a company's own story page is read for its voice; an ordinary page, a PDF and a scan are not", () => {
  for (const url of ["https://brand.telli.com/story", "https://example.com/en/about-us", "https://example.de/unternehmen/werte", "https://example.com/who-we-are/"]) assert.equal(isStoryPage(url), true, url);
  for (const url of ["https://example.com/", "https://example.com/pricing", "https://example.com/blog/our-story-so-far-2026", "https://example.com/aboutface", undefined]) assert.equal(isStoryPage(url), false, String(url));
  const story = file("brand.telli.com/story");
  assert.equal(guideReadingReason(story, [story]), "story");
  const pdf = file("offer.pdf", { kind: "pdf", url: undefined, labels: [{ page: 1, doc_type: "offer", doc_type_label: "Offer", confidence: 0.8, note: "" }] });
  assert.equal(guideReadingReason(pdf, [pdf]), null);
  const scan = file("telli.com/about (Firecrawl brand scan)", { url: "https://telli.com/about", read_by: "firecrawl" });
  assert.equal(guideReadingReason(scan, [scan]), null);
});

test("front pages", () => {
  for (const url of ["https://www.telli.com/", "https://corporate.zalando.com/en", "https://example.com/de-de/", "https://example.com"]) assert.equal(isHomePage(url), true, url);
  for (const url of ["https://example.com/pricing", "https://example.com/en/about", "https://example.com/?campaign=x", "nonsense", undefined]) assert.equal(isHomePage(url), false, String(url));
});

test("a text nobody called a guide needs many directive sentences before it is read: an offer does not have them", () => {
  const offer = segment("Offer 2026-0042\n\nDear Ms Example,\n\nthank you for your enquiry. We offer the following items. Payment is due within 30 days. Please always use the order number in your reply.\n\nKind regards");
  assert.ok(ruleCues(offer).length < CUES_FOR_UNLABELLED);
  const guide = segment(
    "Logo\n\nAlways place the logo top left. Never stretch the logo. Do not use the logo on a busy photo. Keep clear space around the logo.\n\nColour\n\nUse the primary colour for headlines only. Never use the accent colour for body text. Do not combine the secondary colours with each other.\n\nTypography\n\nSet headlines in the heading typeface. Never set body text in capitals.",
  );
  assert.ok(ruleCues(guide).length >= CUES_FOR_UNLABELLED, `only ${ruleCues(guide).length} cues`);
});
