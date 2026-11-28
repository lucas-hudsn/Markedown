// Card 6: the owner clicks a part of a document's picture and picks another value for it.
// What these cases hold down: only values the sources show can be picked; a pick changes the one document
// (or all, when asked) and everything that follows from it; it can be taken back; and every file that leaves
// the app says "chosen by the owner" for it, while the measured tokens stay exactly as they were.
// No model, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { candidatePool, designChoicesExport, picksFor, previewDoc, targetHasChoice, targetName, targetSlots } from "@/lib/design-overrides";
import { DesignChoiceError, applyDesignChoice, buildDesignSystems, buildDesignSystemsWithPicker } from "@/lib/design-system";
import { answer, updatePlan } from "@/lib/engine";
import { chooseLogos } from "@/lib/logo-choice";
import { buildMasterBrand } from "@/lib/master-brand";
import { buildProfile } from "@/lib/profile";
import { createSession, saveUpload } from "@/lib/store";
import type { Candidate, Evidence, PlanItem, Question, Session, SourceFile, Token } from "@/lib/types";

// ------------------------------------------------------------------------------- small builders

const file = (id: string, name: string, patch: Partial<SourceFile> = {}): SourceFile => ({
  id, name, kind: "pdf", bytes: 0, sha256: id, pages: 1, uploaded_at: "", thumbs: [],
  labels: [{ page: 1, doc_type: "other", doc_type_label: "Other", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 }, ...patch,
});
const logo = (how: string, patch: Partial<NonNullable<SourceFile["logo"]>> = {}): NonNullable<SourceFile["logo"]> => ({
  image: "crop.png", has_svg: false, how, picked_by: "model", confidence: 0.9, tone: "dark", background: "#FFFFFF", candidates: 1, ...patch,
});
const cand = (value: string, share: number, patch: Partial<Candidate> = {}): Candidate => ({ value, share, score: share, declared: false, sources: [`file.pdf p.1`], evidence: [], variants: [], ...patch });
const token = (path: string, value: string, patch: Partial<Token> = {}): Token => ({
  path, $type: path.startsWith("font.") ? "fontFamily" : "color", value, role: path.split(".")[1], context: "screen-light", status: "derived", confidence: 1, declared: false, score_breakdown: [], evidence: [], ...patch,
});
const plan = (id: string, label: string, archetype: string, covered_by: string[] = []): PlanItem => ({ id, label, why: "", origin: "core", archetype, selected: true, asked: false, covered_by });
const session = (patch: Partial<Session>): Session => ({ ...createSession(), company: { name: "Example", summary: "", sector: "", family: "", category: "", confidence: 1, reason: "", research: { provider: "tavily", mode: "unavailable", sources: [] } }, ...patch });
const question = (path: string, a: string, b: string, choice?: "A" | "B"): Question => ({
  id: `q_${path}`, kind: path.startsWith("font.") ? "font" : "color", token_path: path, title: `Which ${path.split(".")[1]}?`, spoken: "", reason: "",
  options: [{ key: "A", value: a, title: a, detail: "", share: 0.6, declared: false }, { key: "B", value: b, title: b, detail: "", share: 0.4, declared: false }],
  status: choice ? "answered" : "open", ...(choice ? { answer: { choice, via: "click", at: "" } } : {}),
});

/** A brand with a red the analysis took for the primary, a rival blue, a pale pink, a green accent and two typefaces: an offer and a brochure on the plan. */
const brand = (patch: Partial<Session> = {}) =>
  session({
    tokens: [
      token("color.text", "#1A1A1A", { score_breakdown: [cand("#1A1A1A", 0.7), cand("#000000", 0.3)] }),
      token("color.background", "#FFFFFF"),
      token("color.primary", "#C8102E", { name: "Signal red", declared: true, score_breakdown: [cand("#C8102E", 0.6, { declared: true, variants: ["#C9112F"] }), cand("#0050D8", 0.3), cand("#FBD9C9", 0.1)] }),
      token("color.accent", "#1E7B4F", { score_breakdown: [cand("#1E7B4F", 1)] }),
      token("font.heading", "Inter", { score_breakdown: [cand("Inter", 0.7), cand("Georgia", 0.3, { sample: "Annual report" })] }),
      token("font.body", "Inter", { score_breakdown: [cand("Inter", 1)] }),
    ],
    plan: [plan("offer", "Offer / quote", "letter"), plan("brochure", "Company brochure", "one-pager")],
    ...patch,
  });
type Docs = Awaited<ReturnType<typeof buildDesignSystems>>["documents"];
const build = async (s: Session): Promise<Docs> => (await buildDesignSystems(s)).documents;
const picker = async (s: Session) => (await buildDesignSystemsWithPicker(s)).picker;
const block = (doc: Docs[string], id: string) => doc.blocks.find((b) => b.id === id)!;
/** Everything but the timestamps, for "nothing else changed". */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value, (k, v) => (k === "generated_at" ? undefined : v)));
const values = (alternatives: { value: string }[]) => alternatives.map((a) => a.value);

// ------------------------------------------------------------------------------- what can be picked

test("the choices for a colour are what the sources show: the weighed rivals first with their share, then the rest of the palette, then near values", () => {
  const pool = candidatePool(brand(), "color.primary");
  assert.deepEqual(values(pool), ["#C8102E", "#0050D8", "#FBD9C9", "#1E7B4F", "#1A1A1A", "#FFFFFF", "#C9112F"]);
  assert.deepEqual(pool.map((e) => e.origin), ["same-token", "same-token", "same-token", "related", "palette", "palette", "variant"]);
  // a share of the evidence only where the value was weighed for this very role
  assert.deepEqual(pool.map((e) => e.share), [0.6, 0.3, 0.1, null, null, null, null]);
  assert.equal(pool[0].name, "Signal red");
  assert.equal(pool[0].declared, true);
  assert.match(pool[3].where, /your accent colour/);
});

test("both options of a question are offered, and the one the owner decided against in card 4 cannot be picked", async () => {
  const s = brand({ questions: [question("font.heading", "Inter", "Futura", "A")] });
  const pool = candidatePool(s, "font.heading");
  assert.deepEqual(values(pool), ["Inter", "Georgia", "Futura"]);
  assert.equal(pool[2].ruled_out, true);
  await assert.rejects(applyDesignChoice(s, { doc: "offer", slot: "font.heading", value: "Futura" }), DesignChoiceError);
  assert.equal(s.design_overrides, undefined);
});

test("a part with one measured value offers nothing and says so; such a block is not a click target", async () => {
  const s = session({ tokens: [token("color.text", "#1A1A1A"), token("color.background", "#FFFFFF"), token("font.heading", "Inter"), token("font.body", "Inter")], plan: [plan("offer", "Offer / quote", "letter")] });
  const info = (await picker(s)).offer;
  assert.deepEqual(values(info.slots["font.body"].alternatives), ["Inter"]);
  assert.equal(info.slots["font.body"].alternatives[0].current, true);
  assert.match(info.slots["font.body"].note ?? "", /only this one value/);
  assert.equal(info.slots["logo.on_light"].note, "No logo was found in your sources.");
  assert.equal(targetHasChoice(info, { kind: "block", block: "body" }), false);
  assert.equal(info.other_documents, 0);
  assert.equal(info.slots["color.text"].can_apply_to_all, false);
});

test("every block of the picture knows what a click on it can change, the most specific part first", async () => {
  const info = (await picker(brand())).offer;
  assert.deepEqual(info.blocks.subject.slots, ["color.primary", "font.heading"]);
  assert.deepEqual(info.blocks["items-table"].slots, ["color.primary", "font.body", "color.surface", "color.text"]);
  assert.deepEqual(info.blocks.notice.slots, ["color.accent", "font.body"]);
  assert.deepEqual(targetSlots(info, { kind: "sheet", title: "Page", blocks: null }), ["color.background", "color.text"]);
  assert.deepEqual(targetSlots(info, { kind: "logo", on: "dark" }), ["logo.on_dark", "logo.on_light"]);
  assert.equal(targetName(info, { kind: "block", block: "subject" }), "Subject line: primary colour Signal red · #C8102E, heading typeface Inter. Change");
  assert.equal(targetName(info, { kind: "slot", slot: "font.heading" }), "Heading typeface: Inter. Change");
  assert.equal(targetHasChoice(info, { kind: "block", block: "subject" }), true);
  assert.deepEqual(info.slots["color.primary"].used_by, ["Subject line", "Items table", "Totals"]);
  assert.deepEqual(info.slots["color.secondary"].used_by, []);
});

test("each colour is checked against what it would sit on in this document: a pale one is flagged, with what happens instead", async () => {
  const info = (await picker(brand())).offer;
  const alt = (value: string) => info.slots["color.primary"].alternatives.find((a) => a.value === value)!;
  assert.deepEqual([alt("#C8102E").current, alt("#C8102E").measured_pick, alt("#C8102E").fit.ok], [true, true, true]);
  assert.equal(alt("#0050D8").fit.ok, true);
  assert.equal(alt("#FBD9C9").fit.ok, false);
  assert.match(alt("#FBD9C9").fit.note ?? "", /Too light to read as text in “Subject line” \(1\.\d:1\): the text colour is used there instead/);
  // the preview is read off the document built with that value: per way it draws the role, the first part that does
  assert.deepEqual(alt("#0050D8").preview, {
    fill: { background: "#0050D8", color: "#FFFFFF", part: "Items table, head row" },
    text: { background: "#FFFFFF", color: "#0050D8", part: "Subject line" },
    line: { background: "#FFFFFF", color: "#0050D8", part: "Totals" },
  });
  // the pale one as text: the preview shows the text colour that would be used instead, not a pink nobody could read
  assert.deepEqual(alt("#FBD9C9").preview?.text, { background: "#FFFFFF", color: "#1A1A1A", part: "Subject line" });
  assert.deepEqual(info.blocks.subject.uses, { "color.primary": "text" });
  assert.deepEqual(info.blocks["items-table"].uses, { "color.surface": "line", "color.text": "text", "color.primary": "fill" });
  // white as text colour: unreadable on the page, and the list says so
  const white = info.slots["color.text"].alternatives.find((a) => a.value === "#FFFFFF")!;
  assert.equal(white.fit.ok, false);
  assert.match(white.fit.note ?? "", /would reach 1:1 and needs 4\.5:1/);
});

// ------------------------------------------------------------------------------- picking

test("without a pick the design systems are what they were", async () => {
  const before = await build(brand());
  const after = await build(brand({ design_overrides: {} }));
  assert.deepEqual(plain(after), plain(before));
  assert.deepEqual(before.offer.owner_choices, []);
  assert.equal(before.offer.status.values.chosen, 0);
  assert.equal(before.offer.colors.primary.status, "declared");
});

test("a value the sources do not show is refused, and the session stays untouched", async () => {
  const s = brand();
  const before = plain(s);
  await assert.rejects(applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#123456" }), /not one of the values your sources show for the primary colour/);
  await assert.rejects(applyDesignChoice(s, { doc: "offer", slot: "color.nonsense", value: "#0050D8" }), DesignChoiceError);
  await assert.rejects(applyDesignChoice(s, { doc: "no-such-document", slot: "color.primary", value: "#0050D8" }), /no design system for that document/);
  assert.deepEqual(plain(s), before);
});

test("a pick changes that one document, and everything that follows from it; the tokens stay as measured", async () => {
  const s = brand();
  const tokens = plain(s.tokens);
  const before = await build(s);
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#0050d8" });
  assert.equal(s.design_overrides?.offer?.["color.primary"]?.value, "#0050D8");
  assert.deepEqual(s.design_overrides?.offer?.["color.primary"]?.replaced, { value: "#C8102E", status: "declared" });
  const docs = await build(s);
  const offer = docs.offer;
  assert.equal(offer.colors.primary.value, "#0050D8");
  assert.equal(offer.colors.primary.status, "chosen");
  assert.equal(offer.colors.primary.chosen?.scope, "document");
  assert.deepEqual(offer.colors.primary.chosen?.replaces, { value: "#C8102E", status: "declared" });
  assert.equal(offer.colors.primary.chosen?.evidence?.share, 0.3);
  // what follows: the subject line, the table head, the text on it, the CSS variables
  assert.equal(block(offer, "subject").colors.text.value, "#0050D8");
  assert.equal(block(offer, "items-table").colors.header_fill.value, "#0050D8");
  assert.match(offer.colors["on-primary"].status, /best contrast on #0050D8/);
  assert.equal(offer.css_variables["--brand-primary"], "#0050D8");
  assert.equal(offer.css_variables["--brand-secondary"], "#0050D8"); // no secondary of its own: it falls back to the primary of this document
  assert.match(offer.colors.secondary.status, /using the primary colour chosen by the owner/);
  // the file says it in one list, and in its notes
  assert.equal(offer.owner_choices.length, 1);
  assert.deepEqual(
    { part: offer.owner_choices[0].part, value: offer.owner_choices[0].value, scope: offer.owner_choices[0].scope, still_found: offer.owner_choices[0].still_found, applied: offer.owner_choices[0].applied },
    { part: "color.primary", value: "#0050D8", scope: "this document", still_found: true, applied: true },
  );
  assert.equal(offer.status.values.chosen, 1);
  assert.ok(offer.status.notes.some((n) => /Primary colour: #0050D8 is the owner's choice for this document, not a measurement\. It stands in place of #C8102E \(declared\)/.test(n)));
  assert.equal(offer.status.ready, true);
  // the other document, the tokens and the rule set are as before
  assert.deepEqual(plain(docs.brochure), plain(before.brochure));
  assert.deepEqual(plain(s.tokens), tokens);
  assert.equal(s.rule_set_version, 0);
  const index = (await buildDesignSystems(s)).index.documents;
  assert.deepEqual(index.map((d) => [d.id, d.chosen]), [["offer", 1], ["brochure", 0]]);
});

test("a pale colour may be picked, and is then treated like any pale brand colour: text falls back to the text colour", async () => {
  const s = brand();
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#FBD9C9" });
  const offer = (await build(s)).offer;
  assert.equal(offer.colors.primary.value, "#FBD9C9");
  assert.equal(block(offer, "subject").colors.text.value, "#1A1A1A");
  assert.match(block(offer, "subject").colors.text.computed ?? "", /too light to read here/);
  assert.equal(block(offer, "items-table").colors.header_text.value, "#1A1A1A");
});

test("“all documents” is a pick of its own; a document's own pick wins over it, and a later pick for all replaces the single ones", async () => {
  const s = brand();
  await applyDesignChoice(s, { doc: "*", slot: "color.primary", value: "#0050D8" });
  assert.deepEqual(Object.keys(s.design_overrides ?? {}), ["*"]);
  let docs = await build(s);
  assert.deepEqual([docs.offer.colors.primary.value, docs.brochure.colors.primary.value], ["#0050D8", "#0050D8"]);
  assert.equal(docs.brochure.colors.primary.chosen?.scope, "all");
  assert.equal(docs.brochure.owner_choices[0].scope, "all documents");

  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#1E7B4F" });
  docs = await build(s);
  assert.deepEqual([docs.offer.colors.primary.value, docs.brochure.colors.primary.value], ["#1E7B4F", "#0050D8"]);
  assert.equal(picksFor(s, "offer")["color.primary"]?.scope, "document");
  // what the offer's own pick replaced is the pick for all, not the measured red
  assert.equal(s.design_overrides?.offer?.["color.primary"]?.replaced?.value, "#0050D8");
  // picking for the offer what all documents have anyway is no pick of its own
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#0050D8" });
  assert.deepEqual(Object.keys(s.design_overrides ?? {}), ["*"]);

  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#1E7B4F" });
  await applyDesignChoice(s, { doc: "*", slot: "color.primary", value: "#FBD9C9" });
  assert.deepEqual(Object.keys(s.design_overrides ?? {}), ["*"]);
  docs = await build(s);
  assert.deepEqual([docs.offer.colors.primary.value, docs.brochure.colors.primary.value], ["#FBD9C9", "#FBD9C9"]);
});

test("a pick is taken back per part, per document, or by picking the measured value again", async () => {
  const s = brand();
  const before = plain(await build(s));
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#0050D8" });
  await applyDesignChoice(s, { doc: "offer", slot: "font.heading", value: "Georgia" });
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: null });
  assert.deepEqual(Object.keys(s.design_overrides?.offer ?? {}), ["font.heading"]);
  await applyDesignChoice(s, { doc: "offer", reset: true });
  assert.equal(s.design_overrides, undefined);
  assert.deepEqual(plain(await build(s)), before);

  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#0050D8" });
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#C8102E" }); // the measured value: not a "choice"
  assert.equal(s.design_overrides, undefined);

  await applyDesignChoice(s, { doc: "*", slot: "font.heading", value: "Georgia" });
  await applyDesignChoice(s, { doc: "*", reset: true });
  assert.equal(s.design_overrides, undefined);
});

test("a typeface picked for a document beats the face a type scale names, and the example is held against the pick", async () => {
  const guide = file("fguide", "brand.example.com/typography", { kind: "web", labels: [{ page: 1, doc_type: "brand-guideline", doc_type_label: "Brand guideline", confidence: 0.9, note: "" }] });
  const example = file("foffer", "offer.pdf");
  const row = (role: string, value: string): Evidence => ({ id: `e_${role}`, source_ref: "foffer", source_name: "offer.pdf", location: "p.1", page: 1, kind: "font", role, salience: 0.5, raw_value: value, extractor: "mupdf", declared: false, approx: false, visible: true, authority: 0.4 });
  const s = brand({ files: [guide, example], evidence: [row("heading", "Georgia"), row("body", "Inter")], plan: [plan("offer", "Offer / quote", "letter", ["foffer"]), plan("brochure", "Company brochure", "one-pager")] });
  await saveUpload(s.id, "fguide.measure.json", JSON.stringify({ unit: "px", text: ["Heading 1\nTiempos 400 · 52/55\nBody\nInter 400 · 16/24"] }));
  const before = (await build(s)).offer;
  assert.equal(before.typography.roles.title.font, "Tiempos");
  assert.deepEqual(before.examples[0].drift, [{ what: "heading typeface", expected: "Inter", found: "Georgia" }]);
  // the type scale's face is offered too
  const info = (await picker(s)).offer;
  assert.deepEqual(values(info.slots["font.heading"].alternatives), ["Inter", "Georgia", "Tiempos"]);
  assert.equal(info.slots["font.heading"].alternatives[2].origin, "type-scale");
  assert.equal(info.slots["font.heading"].current_label, "Inter and Tiempos");

  await applyDesignChoice(s, { doc: "offer", slot: "font.heading", value: "Georgia" });
  const docs = await build(s);
  assert.deepEqual([docs.offer.typography.roles.title.font, docs.offer.typography.roles.h1.font, docs.offer.typography.roles.body.font], ["Georgia", "Georgia", "Inter"]);
  assert.match(docs.offer.typography.roles.title.source, /^typeface chosen by the owner for this document instead of Tiempos, not measured; size: the brand's “Heading 1”/);
  assert.equal(block(docs.offer, "subject").typography.font, "Georgia");
  assert.equal(docs.offer.css_variables["--brand-font-title"], "'Georgia', system-ui, sans-serif");
  assert.deepEqual(docs.offer.examples[0].drift, []);
  assert.equal(docs.brochure.typography.roles.title.font, "Tiempos");
  assert.equal(docs.offer.owner_choices[0].replaces.value, "Inter");
});

test("the logo of another source can be picked; a source that lost its logo forces nothing, and the file says so", async () => {
  const site = file("fsite", "example.com", { kind: "web", logo: logo("image inside the home link in the header") });
  const invoice = file("finv", "invoice.pdf", { logo: logo("top left on page 1", { image: "invoice-crop.png" }) });
  const cover = file("fcover", "cover.pdf", { logo: logo("top left on page 1", { tone: "light", background: "#C8102E" }) });
  const s = brand({ files: [site, invoice, cover] });
  const info = (await picker(s)).offer;
  assert.deepEqual(values(info.slots["logo.on_light"].alternatives), ["fsite", "finv", "fcover"]);
  const light = (id: string) => info.slots["logo.on_light"].alternatives.find((a) => a.value === id)!;
  assert.equal(light("finv").current, true);
  assert.equal(light("fsite").fit.ok, true);
  assert.match(light("fcover").fit.note ?? "", /A light mark/);
  assert.equal(light("fsite").logo?.image, `/api/file?sessionId=${s.id}&name=crop.png`);

  await applyDesignChoice(s, { doc: "offer", slot: "logo.on_light", value: "fsite" });
  let docs = await build(s);
  assert.equal(docs.offer.logo.on_light?.source, "example.com");
  assert.equal((docs.offer.logo.on_light as { chosen?: { scope: string; replaces: { value: string } } }).chosen?.replaces.value, "invoice.pdf");
  assert.equal(docs.brochure.logo.on_light?.source, "invoice.pdf");
  assert.equal(docs.offer.owner_choices[0].value, "example.com");
  // forced by id, as the picture's own choice of logos does it
  assert.equal(chooseLogos(s.files, [], { on_light: "fsite" }).on_light?.source, "example.com");
  assert.equal(chooseLogos(s.files, [], { on_light: "gone" }).on_light?.source, "invoice.pdf");

  delete site.logo; // the page was read again and its header image is gone
  docs = await build(s);
  assert.equal(docs.offer.logo.on_light?.source, "invoice.pdf");
  assert.equal("chosen" in (docs.offer.logo.on_light ?? {}), false);
  assert.deepEqual([docs.offer.owner_choices[0].applied, docs.offer.owner_choices[0].still_found], [false, false]);
  assert.ok(docs.offer.status.notes.some((n) => /has no logo any more, so the measured logo is used/.test(n)));
  assert.equal(docs.offer.status.values.chosen, 0);
});

test("a pick stays when the sources are read again and no longer show the value; the file says that too", async () => {
  const s = brand();
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#0050D8" });
  s.tokens.find((t) => t.path === "color.primary")!.score_breakdown = [cand("#C8102E", 1)];
  const offer = (await build(s)).offer;
  assert.equal(offer.colors.primary.value, "#0050D8");
  assert.equal(offer.owner_choices[0].still_found, false);
  assert.equal(offer.colors.primary.chosen?.evidence, null);
  assert.ok(offer.status.notes.some((n) => /Your sources no longer show this value/.test(n)));
  // it is shown as what it is, so that it can still be taken back
  const slot = (await picker(s)).offer.slots["color.primary"];
  assert.deepEqual([slot.alternatives[0].value, slot.alternatives[0].current, slot.alternatives[0].where], ["#0050D8", true, "no longer in your sources"]);
});

test("an open question does not hold up a document for which the owner has decided", async () => {
  const s = brand({ questions: [question("color.primary", "#C8102E", "#0050D8")] });
  const before = (await build(s)).offer;
  assert.deepEqual([before.status.ready, before.status.open_questions], [false, ["Which primary?"]]);
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#0050D8" });
  const docs = await build(s);
  assert.deepEqual([docs.offer.status.ready, docs.offer.status.open_questions], [true, []]);
  assert.equal(docs.brochure.status.ready, false);
  assert.equal(s.questions[0].status, "open"); // the question itself is not answered by a pick
});

test("a brand that is dark on screen and light on paper picks text and page colours per document, never for all at once", async () => {
  const s = session({
    tokens: [token("color.text", "#F5F5F5", { score_breakdown: [cand("#F5F5F5", 0.8), cand("#C0C0C0", 0.2)] }), token("color.background", "#0B1020", { declared: true }), token("color.primary", "#FF4C00"), token("font.heading", "Inter"), token("font.body", "Inter")],
    plan: [plan("offer", "Offer / quote", "letter"), plan("deck", "Presentation", "slides")],
  });
  const info = await picker(s);
  assert.equal(info.offer.slots["color.text"].can_apply_to_all, false);
  assert.match(info.offer.slots["color.text"].all_note ?? "", /picked per document/);
  assert.equal(info.offer.slots["color.primary"].can_apply_to_all, true);
  // the paper colour that was worked out is listed as what it is
  assert.deepEqual([info.offer.slots["color.background"].alternatives[0].value, info.offer.slots["color.background"].alternatives[0].current], ["#FFFFFF", true]);
  assert.match(info.offer.slots["color.background"].alternatives[0].where, /^not measured for this part: paper is white/);
  await assert.rejects(applyDesignChoice(s, { doc: "*", slot: "color.text", value: "#C0C0C0" }), /picked per document/);
  await applyDesignChoice(s, { doc: "deck", slot: "color.text", value: "#C0C0C0" });
  const docs = await build(s);
  assert.equal(docs.deck.colors.text.value, "#C0C0C0");
  assert.equal(docs.offer.colors.text.value, "#0B1020"); // the letter keeps its paper colours
});

// ------------------------------------------------------------------------------- the preview and the brand file

test("the preview between a click and the server's answer swaps the value wherever the document draws that role", async () => {
  const s = brand({ files: [file("fsite", "example.com", { kind: "web", logo: logo("header") }), file("finv", "invoice.pdf", { logo: logo("top left on page 1") })] });
  const stored = (await build(s)).offer;
  const info = (await picker(s)).offer;
  const blue = info.slots["color.primary"].alternatives.find((a) => a.value === "#0050D8")!;
  const shown = previewDoc(stored, "color.primary", blue);
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#0050D8" });
  const rebuilt = (await build(s)).offer;
  // for a colour that needs no fallback the preview is what the server builds
  assert.deepEqual(shown.blocks.map((b) => Object.values(b.colors).map((c) => c.value)), rebuilt.blocks.map((b) => Object.values(b.colors).map((c) => c.value)));
  assert.equal(shown.colors.primary.value, "#0050D8");
  assert.equal(stored.colors.primary.value, "#C8102E"); // the stored design is not written to

  const serif = previewDoc(stored, "font.heading", info.slots["font.heading"].alternatives.find((a) => a.value === "Georgia")!);
  assert.deepEqual([serif.typography.roles.title.font, serif.typography.roles.body.font, serif.blocks.find((b) => b.id === "subject")!.typography.font], ["Georgia", "Inter", "Georgia"]);
  const mark = previewDoc(stored, "logo.on_light", info.slots["logo.on_light"].alternatives.find((a) => a.value === "fsite")!);
  assert.equal((mark.logo.on_light as { source: string }).source, "example.com");
});

test("the brand file lists the picks as the owner's choices next to the measured values, never instead of them", async () => {
  const s = brand({ files: [file("fsite", "example.com", { kind: "web", logo: logo("header") })] });
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#0050D8" });
  await applyDesignChoice(s, { doc: "*", slot: "font.heading", value: "Georgia" });
  s.design_overrides!["left-the-plan"] = { "color.accent": { value: "#000000", chosen_by: "onboarding user", chosen_at: "" } };
  const listed = designChoicesExport(s);
  assert.deepEqual(listed.map((c) => [c.document, c.document_label, c.part, c.value, c.chosen_by]), [
    ["offer", "Offer / quote", "color.primary", "#0050D8", "onboarding user"],
    ["*", "every document", "font.heading", "Georgia", "onboarding user"],
  ]);
  assert.deepEqual(listed[0].replaced_when_chosen, { value: "#C8102E", status: "declared" });
  assert.match(listed[0].note, /Not a measurement and not a brand-wide rule/);

  const profile = buildProfile(s);
  assert.equal(profile.design_choices.length, 2);
  assert.equal(profile.tokens.find((t) => t.path === "color.primary")?.value, "#C8102E");
  const master = (await buildMasterBrand(s)) as unknown as { visuals: { colors: { primary: string } }; onboarding: { design_choices: unknown[]; field_status: Record<string, string> } };
  assert.equal(master.onboarding.design_choices.length, 2);
  assert.equal(master.visuals.colors.primary, "#C8102E");
  assert.equal(master.onboarding.field_status["visuals.colors.primary"], "declared");
});

// ------------------------------------------------------------------------------- picks and the answers of card 4

test("an answer in card 4 against a value takes back the picks of that value: no document keeps a colour the owner banned", async () => {
  const s = brand({ questions: [question("color.primary", "#C8102E", "#0050D8")], plan_confirmed: true });
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#0050D8" });
  await applyDesignChoice(s, { doc: "brochure", slot: "color.accent", value: "#0050D8" }); // the same blue for another part
  await applyDesignChoice(s, { doc: "brochure", slot: "font.heading", value: "Georgia" }); // has nothing to do with the question
  assert.equal((await build(s)).offer.colors.primary.value, "#0050D8");
  await answer(s, "q_color.primary", "A", "click");
  // the banned blue is gone from every part of every document; the typeface pick stays
  assert.deepEqual(s.design_overrides, { brochure: { "font.heading": s.design_overrides!.brochure["font.heading"] } });
  const docs = await build(s);
  assert.deepEqual([docs.offer.colors.primary.value, docs.offer.colors.primary.status], ["#C8102E", "confirmed"]);
  assert.deepEqual(docs.offer.owner_choices, []);
  assert.ok(docs.offer.rules.avoid.colors.includes("#0050D8"));
  // a pick of the value the owner chose stays untouched
  const other = brand({ questions: [question("color.primary", "#C8102E", "#0050D8")], plan_confirmed: true });
  await applyDesignChoice(other, { doc: "offer", slot: "color.primary", value: "#0050D8" });
  await answer(other, "q_color.primary", "B", "click");
  assert.equal(other.design_overrides?.offer?.["color.primary"]?.value, "#0050D8");
});

test("a document's own pick on top of a pick for all documents stands in place of that pick, and the file says so", async () => {
  const s = brand();
  await applyDesignChoice(s, { doc: "*", slot: "color.primary", value: "#0050D8" });
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#C8102E" }); // "all blue, except the offer"
  const docs = await build(s);
  assert.deepEqual(docs.offer.owner_choices[0].replaces, { value: "#0050D8", status: "chosen" });
  assert.ok(docs.offer.status.notes.some((n) => /Primary colour: #C8102E is the owner's choice for this document, not a measurement\. It stands in place of #0050D8 \(chosen\)/.test(n)));
  // the brochure's pick for all documents still stands in place of the measured value
  assert.deepEqual(docs.brochure.owner_choices[0].replaces, { value: "#C8102E", status: "declared" });
  // the picker knows that taking the offer's pick back leads to the pick for all documents
  assert.deepEqual((await picker(s)).offer.slots["color.primary"].chosen?.replaces, { value: "#0050D8", status: "chosen" });
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: null });
  assert.equal((await build(s)).offer.colors.primary.value, "#0050D8");
});

test("a default or a fallback in use is listed as what it is, not under “measured”; with no value at all the note says so", async () => {
  // no text colour in the sources: the document uses a default
  const s = session({ tokens: [token("color.background", "#FFFFFF"), token("color.primary", "#C8102E"), token("font.heading", "Inter"), token("font.body", "Inter")], plan: [plan("offer", "Offer / quote", "letter")] });
  const text = (await picker(s)).offer.slots["color.text"];
  const inUse = text.alternatives.find((a) => a.current)!;
  assert.deepEqual([inUse.value, inUse.origin], ["#1A1A1A", "in-use"]);
  assert.match(inUse.where, /^not measured for this part: /);
  assert.equal(text.alternatives.filter((a) => a.origin === "same-token").some((a) => a.current), false);
  // no typeface anywhere: nothing is "the one value"
  const bare = session({ tokens: [token("color.text", "#1A1A1A"), token("color.background", "#FFFFFF")], plan: [plan("offer", "Offer / quote", "letter")] });
  const font = (await picker(bare)).offer.slots["font.heading"];
  assert.deepEqual([font.current, font.note], ["", "Your sources show no value for it. Add another file or page in card 2."]);
});

test("a pick for a document that was unticked from the plan is not exported; ticked again, it is back", async () => {
  const s = brand();
  await applyDesignChoice(s, { doc: "offer", slot: "color.primary", value: "#0050D8" });
  assert.deepEqual(designChoicesExport(s).map((c) => c.document), ["offer"]);
  await updatePlan(s, { toggle: [{ id: "offer", selected: false }] });
  assert.equal((await buildDesignSystems(s)).documents.offer, undefined);
  assert.deepEqual(designChoicesExport(s), []);
  const brandFile = (await buildMasterBrand(s)) as unknown as { onboarding: { design_choices: unknown[] } };
  assert.deepEqual(brandFile.onboarding.design_choices, []);
  // the pick itself is kept on the session and counts again when the document is back on the plan
  await updatePlan(s, { toggle: [{ id: "offer", selected: true }] });
  assert.deepEqual(designChoicesExport(s).map((c) => [c.document, c.value]), [["offer", "#0050D8"]]);
});
