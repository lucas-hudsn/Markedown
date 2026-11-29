// Step 1b: the sentence about the two sides under each question, and the verdict. Synthetic sources and evidence;
// no model, no network, no scoring.

import assert from "node:assert/strict";
import { test } from "node:test";
import { addQuestionContext, questionContext } from "@/lib/context-question";
import type { Candidate, Evidence, Question, SourceFile, Token } from "@/lib/types";

const file = (name: string, patch: Partial<SourceFile> = {}): SourceFile => ({
  id: name, name, kind: "pdf", bytes: 1, sha256: name, pages: 1, uploaded_at: "", thumbs: [], labels: [], stats: { colors: 1, fonts: 1, declared: 0 }, ...patch,
});
const row = (f: SourceFile, value: string, patch: Partial<Evidence> = {}): Evidence => ({
  id: `${f.id}|${value}`, source_ref: f.id, source_name: f.name, location: "p.1", page: 1, kind: "font", role: "heading", salience: 0.5, raw_value: value,
  extractor: "mupdf", declared: false, approx: false, visible: true, authority: 0.4, ...patch,
});
const cand = (value: string, evs: Evidence[]): Candidate => ({ value, share: 0.5, score: 1, declared: false, sources: [], evidence: evs.map((e) => e.id), variants: [] });

/** Two sides (A leads) over the given files, as the analysis would have stored them. */
function build(kind: "font" | "color", path: string, a: [string, SourceFile[]], b: [string, SourceFile[]]) {
  const evA = a[1].map((f) => row(f, a[0], { kind }));
  const evB = b[1].map((f) => row(f, b[0], { kind }));
  const token = { path, $type: kind === "font" ? "fontFamily" : "color", value: a[0], role: "x", context: "screen-light", status: "question", confidence: 0.5, declared: false, score_breakdown: [cand(a[0], evA), cand(b[0], evB)], evidence: [] } as Token;
  const opt = (key: "A" | "B", value: string) => ({ key, value, title: value, detail: "", share: 0.5, declared: false });
  const q: Question = { id: "q", kind, token_path: path, title: "t", spoken: `Option A is ${a[0]}. Option B is ${b[0]}. Which one is right, A or B?`, reason: "r", options: [opt("A", a[0]), opt("B", b[0])], status: "open" };
  return { tokens: [token], evidence: [...evA, ...evB], files: [...a[1], ...b[1]], questions: [q] };
}

test("typeface: an old and a new source say which side is newer", () => {
  const neo = [file("db-cargo-agb-2026-en.pdf", { source_date: "2026-01" }), file("db-cargo-preisliste.pdf", { source_date: "2025-11" }), file("fahrgastrechte-formular.pdf", { source_date: "2025-11" })];
  const old = [file("db-one-pager.pdf", { source_date: "2024-10" }), file("passenger-rights-en.pdf", { source_date: "2019-05" })];
  const s = build("font", "font.heading", ["DB Neo Sans", neo], ["DB Sans", old]);
  const c = questionContext(s.questions[0], s)!;
  assert.equal(c.verdict, "age");
  assert.match(c.says, /A is the newer one/);
  assert.match(c.says, /May 2019 to Oct 2024/);
  assert.equal(c.override, undefined);
  addQuestionContext(s);
  assert.equal(s.questions[0].context?.verdict, "age");
  // the guide says it before it asks, and the question stays last
  assert.match(s.questions[0].spoken, /A is the newer one\. Which one is right, A or B\?$/);
  assert.doesNotMatch(s.questions[0].spoken, /\.pdf/);
});

test("it is the other side when B is newer", () => {
  const s = build("font", "font.body", ["Arial", [file("a.pdf", { source_date: "2019" })]], ["Helvetica", [file("b.pdf", { source_date: "2026-03" })]]);
  assert.match(questionContext(s.questions[0], s)!.says, /B is the newer one/);
});

test("an undated source is unknown, never new", () => {
  const s = build("font", "font.body", ["Arial", [file("a.pdf")]], ["Helvetica", [file("b.pdf", { source_date: "2026-03" })]]);
  const c = questionContext(s.questions[0], s)!;
  assert.equal(c.verdict, "none");
  assert.doesNotMatch(c.says, /newer/);
});

test("primary colour: every source of each side is named, and no context is invented", () => {
  const brand = [file("brand.zalando.com", { kind: "web", url: "https://brand.zalando.com/a" }), file("deck.pdf")];
  const b = [
    file("supplier-guide-de.pdf", { scope: { audience: "partners", locale: "de" } }),
    file("partner-webinar-qa.pdf", { scope: { audience: "partners" }, source_date: "2020-04" }),
    file("q3-fact-sheet.pdf", { scope: { audience: "investors" }, source_date: "2026-11" }),
  ];
  const s = build("color", "color.primary", ["#FF4C00", brand], ["#FF6900", b]);
  const c = questionContext(s.questions[0], s)!;
  assert.equal(c.verdict, "none");
  for (const n of ["supplier-guide-de.pdf", "partner-webinar-qa.pdf", "q3-fact-sheet.pdf", "brand.zalando.com", "deck.pdf"]) assert.ok(c.says.includes(n), n);
});

test("several pages of one website are one source", () => {
  const pages = [1, 2, 3].map((i) => file(`page${i}`, { kind: "web", url: `https://www.example.com/p${i}` }));
  const s = build("font", "font.body", ["Arial", pages], ["Helvetica", [file("x.pdf")]]);
  const c = questionContext(s.questions[0], s)!;
  assert.match(c.says, /A is used in example\.com\./);
});

test("context: office and system files against designed ones, with one untagged source named", () => {
  const designed = [1, 2, 3].map((i) => file(`designed${i}.pdf`, { scope: { channel: "document" } }));
  const office = [file("invoice.pdf", { scope: { channel: "office" } }), file("ticket.pdf", { scope: { channel: "system" } }), file("voucher.pdf")];
  const s = build("color", "color.text", ["#231F20", designed], ["#000000", office]);
  const c = questionContext(s.questions[0], s)!;
  assert.equal(c.verdict, "context");
  assert.equal(c.axis, "channel");
  assert.equal(c.override, "B");
  assert.deepEqual(c.scopes, [{ channel: "office" }, { channel: "system" }]);
  assert.deepEqual(c.exceptions, ["voucher.pdf has no tag for this"]);
  assert.match(c.says, /B appears only in Word and PowerPoint files and documents printed by a system\./);
});

test("context and age together give the third verdict", () => {
  const designed = [1, 2].map((i) => file(`d${i}.pdf`, { scope: { channel: "document" }, source_date: "2025" }));
  const office = [1, 2].map((i) => file(`o${i}.pdf`, { scope: { channel: "office" }, source_date: "2015" }));
  const s = build("color", "color.text", ["#231F20", designed], ["#000000", office]);
  const c = questionContext(s.questions[0], s)!;
  assert.equal(c.verdict, "either");
  assert.match(c.says, /A is also the newer one/);
});

test("a source of another known context, one source on a side, or two untagged sources break the pattern", () => {
  const a = [file("a1.pdf", { scope: { audience: "customers" } }), file("a2.pdf", { scope: { audience: "customers" } })];
  const mixed = [file("b1.pdf", { scope: { audience: "investors" } }), file("b2.pdf", { scope: { audience: "customers" } })];
  assert.equal(questionContext(build("font", "font.body", ["X", a], ["Y", mixed]).questions[0], build("font", "font.body", ["X", a], ["Y", mixed]))!.verdict, "none");
  const plain = [file("p1.pdf"), file("p2.pdf")];
  const one = build("font", "font.body", ["X", plain], ["Y", [file("b.pdf", { scope: { audience: "investors" } })]]);
  assert.equal(questionContext(one.questions[0], one)!.verdict, "none");
  const two = build("font", "font.body", ["X", plain], ["Y", [file("b1.pdf", { scope: { audience: "investors" } }), file("b2.pdf"), file("b3.pdf")]]);
  assert.equal(questionContext(two.questions[0], two)!.verdict, "none");
});

test("a side that a brand guide states needs no second source", () => {
  const s = build("font", "font.body", ["X", [file("a1.pdf"), file("a2.pdf")]], ["Y", [file("guide.pdf", { scope: { audience: "investors" } })]]);
  s.evidence.find((e) => e.source_ref === "guide.pdf")!.declared = true;
  s.evidence.find((e) => e.source_ref === "guide.pdf")!.source_doc_type = "brand-guideline";
  const c = questionContext(s.questions[0], s)!;
  assert.equal(c.verdict, "context");
  assert.equal(c.override, "B");
});

test("no sources found for a side: no sentence", () => {
  const s = build("font", "font.body", ["X", [file("a.pdf")]], ["Y", [file("b.pdf")]]);
  s.files = [];
  assert.equal(questionContext(s.questions[0], s), undefined);
});
