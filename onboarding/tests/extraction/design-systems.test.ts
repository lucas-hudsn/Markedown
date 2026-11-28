// What a design system says about a document, and the two readings of the sources it rests on.
// Every case here was first seen as a wrong picture: black invoices for telli, pink covers for Deutsche Bahn,
// a dimmed logo, pale numbers nobody could read. No model, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, type MeasuredFile } from "@/lib/analyze";
import { contrast } from "@/lib/color";
import { buildDesignSystems } from "@/lib/design-system";
import { chooseLogos, positionOf } from "@/lib/logo-choice";
import type { Measurement, TextRun } from "@/lib/measure";
import { createSession } from "@/lib/store";
import type { Evidence, PlanItem, Session, SourceFile, Token } from "@/lib/types";

// ------------------------------------------------------------------------------- small builders

const file = (id: string, name: string, patch: Partial<SourceFile> = {}): SourceFile => ({
  id, name, kind: "pdf", bytes: 0, sha256: id, pages: 1, uploaded_at: "", thumbs: [],
  labels: [{ page: 1, doc_type: "other", doc_type_label: "Other", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 }, ...patch,
});
const page = (name: string, docType: "website" | "brand-guideline", patch: Partial<SourceFile> = {}) =>
  file(`f_${name.replace(/[^a-z0-9]/gi, "")}`, name, { kind: "web", url: `https://${name}`, labels: [{ page: 1, doc_type: docType, doc_type_label: docType, confidence: 0.9, note: "" }], ...patch });
const logo = (how: string, patch: Partial<NonNullable<SourceFile["logo"]>> = {}): NonNullable<SourceFile["logo"]> => ({
  image: "crop.png", has_svg: false, how, picked_by: "model", confidence: 0.9, tone: "dark", background: "#FFFFFF", candidates: 1, ...patch,
});
const token = (path: string, value: string, patch: Partial<Token> = {}): Token => ({
  path, $type: path.startsWith("font.") ? "fontFamily" : "color", value, role: path.split(".")[1], context: "screen-light", status: "derived", confidence: 1, declared: false, score_breakdown: [], evidence: [], ...patch,
});
const plan = (id: string, label: string, archetype: string, covered_by: string[] = []): PlanItem => ({ id, label, why: "", origin: "core", archetype, selected: true, asked: false, covered_by });
const fonts = [token("font.heading", "Inter"), token("font.body", "Inter")];
const session = (patch: Partial<Session>): Session => ({ ...createSession(), company: { name: "Example", summary: "", sector: "", family: "", category: "", confidence: 1 } as Session["company"], ...patch });
type Doc = Awaited<ReturnType<typeof buildDesignSystems>>["documents"][string];
const build = async (s: Session) => (await buildDesignSystems(s)).documents;
const block = (doc: Doc, id: string) => doc.blocks.find((b) => b.id === id)!;

// ------------------------------------------------------------------------------- which logo, and where

test("a logo cropped behind a cookie banner loses to a clean one", () => {
  const dimmed = page("example.com/en", "website", { logo: logo("image inside the home link in the header, behind an overlay") });
  const clean = page("shop.example.com", "website", { logo: logo("image inside the home link in the header") });
  assert.equal(chooseLogos([dimmed, clean]).on_light?.source, "shop.example.com");
});

test("a light mark is the logo for dark backgrounds, never for light ones", () => {
  const white = file("f1", "cover.pdf", { logo: logo("top left on page 1", { tone: "light", background: "#E4000C" }) });
  const only = chooseLogos([white]);
  assert.equal(only.on_light, null);
  assert.equal(only.on_dark?.source, "cover.pdf");
  const dark = file("f2", "invoice.pdf", { logo: logo("top left on page 1") });
  const both = chooseLogos([white, dark]);
  assert.equal(both.on_light?.source, "invoice.pdf");
  assert.equal(both.on_dark?.source, "cover.pdf");
});

test("where the logo sits comes from the owner's own examples of the document, else from their documents, never from a website", () => {
  assert.equal(positionOf("repeats top right on 12 of the first 12 pages, image"), "top right");
  assert.equal(positionOf("image inside the home link in the header"), null);
  const site = page("example.com", "website", { logo: logo("image inside the home link in the header") });
  const invoice = file("f_inv", "invoice.pdf", { logo: logo("top right on page 1, image") });
  const decks = [1, 2].map((n) => file(`f_deck${n}`, `deck-${n}.pdf`, { logo: logo("repeats top left on 8 of 8 pages") }));
  assert.equal(chooseLogos([site]).position, null);
  const general = chooseLogos([site, invoice, ...decks]);
  assert.deepEqual([general.position, general.position_from], ["top left", "your documents"]);
  const own = chooseLogos([site, invoice, ...decks], ["f_inv"]);
  assert.deepEqual([own.position, own.position_from], ["top right", "your own examples of this document"]);
  assert.equal(own.on_light?.source, "invoice.pdf");
});

// ------------------------------------------------------------------------------- one design system

test("a brand without a named primary leads with a colour it has, not with black", async () => {
  const docs = await build(session({ tokens: [token("color.text", "#1A1A1A"), token("color.background", "#FFFFFF"), token("color.accent", "#FF4C00"), ...fonts], plan: [plan("offer", "Offer / quote", "letter")] }));
  assert.equal(docs.offer.colors.primary.value, "#FF4C00");
  assert.match(docs.offer.colors.primary.status, /no primary found, using color\.accent/);
  assert.equal(block(docs.offer, "subject").colors.text.value, "#FF4C00");
});

test("a brand colour too pale to read as text is replaced by the text colour, and the file says so", async () => {
  const docs = await build(session({ tokens: [token("color.text", "#231F20"), token("color.background", "#FFFFFF"), token("color.primary", "#FBD9C9"), ...fonts], plan: [plan("offer", "Offer / quote", "letter"), plan("brochure", "Company brochure", "one-pager")] }));
  const subject = block(docs.offer, "subject").colors.text;
  assert.equal(subject.value, "#231F20");
  assert.match(subject.computed ?? "", /too light to read/);
  // as a fill it stays: the cover is pink, with the text colour on it
  const hero = block(docs.brochure, "hero");
  assert.equal(hero.colors.fill.value, "#FBD9C9");
  assert.ok(hero.contrast.every((c) => c.passes));
});

const darkBrand = [token("color.text", "#FFFFFF", { context: "screen-dark" }), token("color.background", "#101010", { context: "screen-dark" }), token("color.surface", "#252525", { context: "screen-dark", declared: true, name: "Brand black" }), token("color.primary", "#004FE1"), ...fonts];

test("a brand that is dark on screen still prints its letters on white paper", async () => {
  const docs = await build(session({ tokens: darkBrand, files: [file("f1", "terms.pdf", { pages: 12 })], plan: [plan("offer", "Offer / quote", "letter"), plan("deck", "Presentation deck", "slides")] }));
  const paper = docs.offer.colors;
  assert.equal(paper.background.value, "#FFFFFF");
  assert.match(paper.background.status, /paper is white/);
  assert.equal(paper.text.value, "#252525"); // the dark colour the brand names, before its darker unnamed one
  assert.match(paper.text.status, /dark surface colour/);
  assert.ok(contrast(paper.surface.value, "#FFFFFF") < 1.3, "the surface is a light tint");
  assert.ok(block(docs.offer, "body").contrast.every((c) => c.passes));
  assert.equal(docs.offer.css_variables["--brand-background"], "#FFFFFF");
  // a screen format keeps the screen's colours
  assert.equal(docs.deck.colors.background.value, "#101010");
  assert.equal(docs.deck.colors.text.value, "#FFFFFF");
});

test("... unless its own paper documents are dark too", async () => {
  const deck = file("f1", "deck.pdf", { pages: 4 });
  const evidence = [1, 2, 3].map((p) => ({ id: `ev_${p}`, kind: "color", role: "fill", salience: 0.9, raw_value: "#101010", source_ref: "f1", page: p, declared: false }) as unknown as Evidence);
  const docs = await build(session({ tokens: darkBrand, files: [deck], evidence, plan: [plan("offer", "Offer / quote", "letter")] }));
  assert.equal(docs.offer.colors.background.value, "#101010");
});

test("the design system names the logo, its place and the pages of the owner's own example", async () => {
  const files = [
    page("example.com/en", "website", { logo: logo("image inside the home link in the header, behind an overlay") }),
    file("f_inv", "invoice-2026.pdf", { pages: 3, thumbs: ["f_inv-p1.png", "f_inv-p2.png", "f_inv-p3.png"], logo: logo("top left on page 1, image", { image: "f_inv-logo.png" }) }),
    file("f_cover", "brochure.pdf", { logo: logo("top right on page 1", { tone: "light", background: "#E4000C", image: "f_cover-logo.png" }) }),
  ];
  const s = session({ tokens: [token("color.text", "#1A1A1A"), token("color.background", "#FFFFFF"), token("color.primary", "#EC0016"), ...fonts], files, plan: [plan("invoice", "Invoice", "letter", ["f_inv"])] });
  const doc = (await build(s)).invoice;
  assert.equal(doc.logo.on_light?.source, "invoice-2026.pdf");
  assert.equal(doc.logo.on_light?.url, `/api/file?sessionId=${s.id}&name=f_inv-logo.png`);
  assert.equal(doc.logo.on_dark?.source, "brochure.pdf");
  assert.equal(doc.logo.on_dark?.background, "#E4000C");
  assert.deepEqual([doc.logo.position, doc.logo.position_from], ["top left", "your own examples of this document"]);
  assert.deepEqual(doc.examples[0].page_images, [`/api/file?sessionId=${s.id}&name=f_inv-p1.png`, `/api/file?sessionId=${s.id}&name=f_inv-p2.png`]);
});

// ------------------------------------------------------------------------------- what the sources are read as

const SCREEN = 1440 * 900;
const A4 = 595 * 842;
const run = (color: string, patch: Partial<TextRun> = {}): TextRun => ({ page: 1, family: "Inter", raw_font: "Inter", style: "Regular", serif: false, size: 16, color, chars: 600, sample: "Sample text", ...patch });
const measured = (patch: Partial<Measurement>): Measurement => ({ pages: 1, page_area: [SCREEN], body_size: 16, runs: [], fills: [], declared: [], text: [""], unit: "px", source: "web", ...patch });
const webPage = (name: string, docType: "website" | "brand-guideline", background: string, ink: string, patch: Partial<Measurement> = {}): MeasuredFile => ({
  file: page(name, docType),
  m: measured({ fills: [{ page: 1, color: background, area: SCREEN, thin: false, background: true }], runs: [run(ink)], ...patch }),
});
const contract = (pages: number): MeasuredFile => ({
  file: file("f_terms", "terms-of-service.pdf", { pages }),
  m: measured({ pages, page_area: Array.from({ length: pages }, () => A4), body_size: 10, unit: "pt", source: "pdf", runs: Array.from({ length: pages }, (_, i) => run("#000000", { page: i + 1, size: 10, chars: 2400 })) }),
});
const colours = (files: MeasuredFile[]) => Object.fromEntries(analyze(files, { tokens: [], questions: [] }).tokens.filter((t) => t.$type === "color").map((t) => [t.path, t.value]));
const isDark = (hex: string) => contrast(hex, "#FFFFFF") > contrast(hex, "#000000");

test("a dark brand portal does not make the brand dark: its website and its paper decide (the telli case)", () => {
  const portal = ["colors", "typography", "story"].map((p) => webPage(`brand.example.com/${p}`, "brand-guideline", "#101010", "#FAFAFA"));
  const c = colours([webPage("example.com", "website", "#FCFAF5", "#252525"), ...portal, contract(12)]);
  assert.equal(c["color.background"], "#FCFAF5");
  assert.ok(isDark(c["color.text"]), `text ${c["color.text"]} is dark`);
});

test("paper counts as a light page even when it is the only light source", () => {
  const portal = ["colors", "typography", "story"].map((p) => webPage(`brand.example.com/${p}`, "brand-guideline", "#101010", "#FAFAFA"));
  assert.ok(isDark(colours([...portal, contract(12)])["color.text"]));
});

test("a website that is dark is read as dark, and a guide alone decides when nothing else shows a page", () => {
  assert.ok(!isDark(colours([webPage("example.com", "website", "#101010", "#FAFAFA")])["color.text"]));
  const portalOnly = ["colors", "typography"].map((p) => webPage(`brand.example.com/${p}`, "brand-guideline", "#101010", "#FAFAFA"));
  assert.ok(!isDark(colours(portalOnly)["color.text"]));
});

test("the red every button is filled with leads the reds, not a pale form background (the Deutsche Bahn case)", () => {
  const button = { fill: "#EC0016", text: "#FFFFFF", border: null, radius: 4, pill: false, count: 5 };
  const site: MeasuredFile = {
    file: page("example.com", "website"),
    m: measured({
      fills: [{ page: 1, color: "#FFFFFF", area: SCREEN, thin: false, background: true }, { page: 1, color: "#EC0016", area: 5 * 160 * 44, thin: false }],
      runs: [run("#1A1A1A")],
      css: { vars: [], fonts: [], buttons: [button], radii: [] },
    }),
  };
  const paper = (id: string, color: string, share: number): MeasuredFile => ({
    file: file(id, `${id}.pdf`),
    m: measured({ page_area: [A4], body_size: 10, unit: "pt", source: "pdf", fills: [{ page: 1, color, area: A4 * share, thin: false }], runs: [run("#1A1A1A", { size: 10, chars: 1800 })] }),
  });
  const c = colours([site, paper("f_onepager", "#ED1C24", 0.17), paper("f_pricelist", "#ED1C24", 0.09), paper("f_form", "#FBD9C9", 0.9)]);
  assert.equal(c["color.primary"], "#EC0016");
  assert.notEqual(c["color.accent"], "#FBD9C9");
});
