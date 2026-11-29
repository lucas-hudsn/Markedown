// Step 1c: the answer "each" (both are right, each in its context), the variants in master_brand.json,
// resolve(), and ?channel= on /api/master-brand. Synthetic sources; no model, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { GET as masterBrandGet } from "../src/app/api/master-brand/route";
import { POST as answerPost } from "../src/app/api/answer/route";
import { addQuestionContext } from "@/lib/context-question";
import { answer, quickChoice, reanalyze } from "@/lib/engine";
import { buildMasterBrand } from "@/lib/master-brand";
import { resolve } from "@/lib/resolve";
import { createSession, loadSession, saveSession } from "@/lib/store";
import { reconcileVariants } from "@/lib/variants";
import type { Candidate, Evidence, Session, SourceFile, Token } from "@/lib/types";

const file = (name: string, patch: Partial<SourceFile> = {}): SourceFile => ({
  id: name, name, kind: "pdf", bytes: 1, sha256: name, pages: 1, uploaded_at: "", thumbs: [], labels: [], stats: { colors: 1, fonts: 1, declared: 0 }, ...patch,
});
const row = (f: SourceFile, value: string, kind: "color" | "font"): Evidence => ({
  id: `${f.id}|${value}`, source_ref: f.id, source_name: f.name, location: "p.1", page: 1, kind, role: kind === "color" ? "text" : "heading", salience: 0.5, raw_value: value,
  extractor: "mupdf", declared: false, approx: false, visible: true, authority: 0.4,
});
const cand = (value: string, evs: Evidence[]): Candidate => ({ value, share: 0.5, score: 1, declared: false, sources: [], evidence: evs.map((e) => e.id), variants: [] });

/** A text-colour question: A in four designed documents, B in two Word files and a system print. */
async function textColour(kind: "color" | "font" = "color"): Promise<Session> {
  const [va, vb, path] = kind === "color" ? ["#231F20", "#000000", "color.text"] : ["DB Neo Sans", "Arial", "font.body"];
  const designed = ["a1.pdf", "a2.pdf", "a3.pdf", "a4.pdf"].map((n) => file(n, { scope: { channel: "document" }, source_date: "2025-11" }));
  const office = [file("invoice-1.pdf", { scope: { channel: "office" }, source_date: "2023-04" }), file("invoice-2.pdf", { scope: { channel: "office" }, source_date: "2015-10" }), file("ticket.pdf", { scope: { channel: "system" }, source_date: "2018-12" })];
  const evA = designed.map((f) => row(f, va, kind));
  const evB = office.map((f) => row(f, vb, kind));
  const token = { path, $type: kind === "color" ? "color" : "fontFamily", value: va, role: kind === "color" ? "text" : "body", context: "screen-light", status: "question", confidence: 0.5, declared: false, score_breakdown: [cand(va, evA), cand(vb, evB)], evidence: [] } as Token;
  const opt = (key: "A" | "B", value: string) => ({ key, value, title: value, detail: "", share: 0.5, declared: false });
  const session = { ...createSession(), step: "decide" as const, files: [...designed, ...office], evidence: [...evA, ...evB], tokens: [token] };
  session.questions = [{ id: "q1", kind, token_path: path, title: "Text colour", spoken: "x", reason: "r", options: [opt("A", va), opt("B", vb)], status: "open" }];
  addQuestionContext(session);
  await saveSession(session);
  return session;
}

test("the question offers each: B is confined to office and system documents", async () => {
  const s = await textColour();
  assert.match(s.questions[0].context!.verdict, /^(context|either)$/); // B is also the older side here
  assert.equal(s.questions[0].context?.override, "B");
});

test("answering each: the main value stays, the other is kept for its channels, nothing is banned", async () => {
  const s = await textColour();
  await answer(s, "q1", "each", "click");
  const q = s.questions[0];
  assert.equal(q.status, "answered");
  assert.equal(q.answer?.choice, "each");
  assert.equal(s.tokens[0].value, "#231F20");
  assert.equal(s.tokens[0].status, "confirmed");
  assert.deepEqual(s.variants?.map((v) => [v.scope, v.value, v.replaces, v.field, v.status]), [
    [{ channel: "office" }, "#000000", "#231F20", "visuals.colors.text_primary", "confirmed"],
    [{ channel: "system" }, "#000000", "#231F20", "visuals.colors.text_primary", "confirmed"],
  ]);
  // the master's rule bans nothing; the scoped rule is kept apart from session.rules
  const master = s.rules.find((r) => r.id === "color-text-value")!;
  assert.deepEqual(master.check_spec.banned, []);
  assert.match(master.statement, /#231F20/);
  assert.equal(s.rules.some((r) => /#000000/.test(r.statement)), false);
  assert.equal(s.scoped_rules?.length, 1);
  assert.deepEqual(s.scoped_rules![0].scope.channel, ["office", "system"]);
  assert.match(s.scoped_rules![0].statement, /#000000/);
  assert.equal(s.exemplars.filter((e) => e.polarity === "good").length, 2);
  assert.equal(s.exemplars.some((e) => e.polarity === "bad"), false);
  // nothing on the avoid list
  const file = (await buildMasterBrand(s)) as any;
  assert.deepEqual(file.onboarding.avoid, { colors: [], fonts: [] });
  assert.equal(file.visuals.colors.text_primary, "#231F20");
  assert.equal(file.onboarding.open_questions, 0);
  assert.equal(typeof file.onboarding.open_questions, "number");
});

test("the brand file gets a variants key only after each; the contract fields are the master", async () => {
  const s = await textColour();
  const before = (await buildMasterBrand(s)) as any;
  assert.equal("variants" in before, false);
  await answer(s, "q1", "each", "click");
  const after = (await buildMasterBrand(s)) as any;
  assert.equal(after.variants.schema, "markedown.variants/v0.1");
  assert.deepEqual(after.variants.channels, ["document", "office", "system"]);
  assert.equal(after.variants.overlays.length, 2);
  assert.equal(after.variants.overlays[0].set["visuals.colors.text_primary"], "#000000");
  assert.deepEqual(after.variants.rules[0].scope, { channel: ["office", "system"] });
  assert.equal("variants" in ((await buildMasterBrand(s, { strict: true })) as any), false);
  // scoped data never leaks into the master's lists
  assert.equal(after.learned_preferences.presentation_rules.some((r: string) => /#000000/.test(r)), false);
  assert.equal(after.onboarding.palette.some((p: any) => p.value === "#000000" && p.status === "confirmed"), false);
});

test("resolve: the system channel gets the other value, the plain file keeps the main one", async () => {
  const s = await textColour();
  await answer(s, "q1", "each", "click");
  const brand = (await buildMasterBrand(s)) as any;
  const snapshot = JSON.stringify(brand);
  assert.equal(resolve(brand, {}).brand.visuals.colors.text_primary, "#231F20");
  assert.equal(JSON.stringify(resolve(brand, {}).brand), snapshot); // {} is the master, unchanged
  const sys = resolve(brand, { channel: "system" });
  assert.equal(sys.brand.visuals.colors.text_primary, "#000000");
  assert.equal(sys.brand.onboarding.field_status["visuals.colors.text_primary"], "confirmed");
  assert.equal(sys.brand.onboarding.resolved_for.applied[0].field, "visuals.colors.text_primary");
  // the scoped rule takes the master sentence's place
  assert.deepEqual(sys.brand.learned_preferences.presentation_rules.filter((r: string) => /text/.test(r)).length, 1);
  assert.match(sys.brand.learned_preferences.presentation_rules.join(" "), /#000000/);
  assert.doesNotMatch(sys.brand.learned_preferences.presentation_rules.join(" "), /#231F20/);
  assert.equal(JSON.stringify(brand), snapshot); // the input was not touched
  // a channel with no variant, an unknown one, a document type: slides are office files
  assert.equal(resolve(brand, { channel: "social" }).brand.visuals.colors.text_primary, "#231F20");
  assert.deepEqual(resolve(brand, { channel: "social" }).fell_back, ["channel"]);
  assert.equal(resolve(brand, { doc_type: "presentation" }).brand.visuals.colors.text_primary, "#000000");
  assert.equal(resolve(brand, { channel: "office" }).brand.visuals.colors.text_primary, "#000000");
  assert.equal(resolve(brand, { unit: "db-cargo" }).unknown.unit, "db-cargo");
});

test("resolve: an overlay that is only observed is never applied; a closed unit gets null, not the master's look", () => {
  const brand = {
    visuals: { colors: { primary: "#ff0000" } },
    onboarding: { field_status: {} },
    variants: {
      schema: "x", audiences: [], channels: ["office"], locales: [], falls_back: { channel: {} }, precedence: { look: ["unit", "channel", "locale", "audience"], voice: ["audience", "locale", "unit", "channel"] },
      units: [{ id: "infra", name: "Infra", parent: null, inherits: "none" }],
      overlays: [{ scope: { channel: "office" }, set: { "visuals.colors.primary": "#00ff00" }, status: "observed" }],
      observed: [], rules: [],
    },
  };
  assert.equal(resolve(brand, { channel: "office" }).brand.visuals.colors.primary, "#ff0000");
  assert.equal(resolve(brand, { unit: "infra" }).brand.visuals.colors.primary, null);
});

test("resolve: the nearer axis wins by the order of the field, and the loser is named", () => {
  const brand = {
    visuals: { colors: { primary: "#111111" } },
    identity: { tone_of_voice: ["plain"] },
    onboarding: {},
    variants: {
      schema: "x", audiences: ["investors"], channels: ["office"], locales: ["de"], falls_back: { channel: {} }, precedence: { look: ["unit", "channel", "locale", "audience"], voice: ["audience", "locale", "unit", "channel"] },
      overlays: [
        { scope: { channel: "office" }, set: { "visuals.colors.primary": "#222222" }, status: "confirmed" },
        { scope: { audience: "investors" }, set: { "visuals.colors.primary": "#333333", "identity.tone_of_voice": ["sober"] }, status: "confirmed" },
        { scope: { channel: "office" }, set: { "identity.tone_of_voice": ["short"] }, status: "declared" },
      ],
      observed: [], rules: [],
    },
  };
  const r = resolve(brand, { channel: "office", audience: "investors" });
  assert.equal(r.brand.visuals.colors.primary, "#222222"); // look: channel before audience
  assert.deepEqual(r.brand.identity.tone_of_voice, ["sober"]); // voice: audience before channel
  assert.equal(r.ambiguous.length, 2);
});

test("each is refused where no context separates the sides; nothing is recorded", async () => {
  const s = await textColour();
  s.questions[0].context = { verdict: "age", says: "A is newer.", exceptions: [] };
  const res = await answer(s, "q1", "each", "click");
  assert.equal(s.questions[0].status, "open");
  assert.equal(s.questions[0].answer, undefined);
  assert.equal(s.variants, undefined);
  assert.match(res.say.join(" "), /can't keep one for each/);
});

test("answers A, B, both and neither behave as before", async () => {
  const a = await textColour();
  await answer(a, "q1", "A", "click");
  assert.equal(a.tokens[0].value, "#231F20");
  assert.deepEqual(((await buildMasterBrand(a)) as any).onboarding.avoid.colors, ["#000000"]);
  assert.deepEqual(a.rules.find((r) => r.id === "color-text-value")!.check_spec.banned, ["#000000"]);
  assert.equal(a.variants, undefined);
  assert.equal("variants" in ((await buildMasterBrand(a)) as any), false);

  const b = await textColour();
  await answer(b, "q1", "B", "click");
  assert.equal(b.tokens[0].value, "#000000");
  assert.deepEqual(((await buildMasterBrand(b)) as any).onboarding.avoid.colors, ["#231F20"]);

  const both = await textColour();
  await answer(both, "q1", "both", "click");
  assert.equal(both.tokens[0].status, "flexible");
  assert.equal(both.variants, undefined);

  const neither = await textColour();
  await answer(neither, "q1", "neither", "click");
  assert.equal(neither.questions[0].status, "review");
});

test("a new answer takes back an earlier each", async () => {
  const s = await textColour();
  await answer(s, "q1", "each", "click");
  assert.ok(s.variants?.length && s.scoped_rules?.length);
  await answer(s, "q1", "A", "click");
  assert.equal(s.variants, undefined);
  assert.equal(s.scoped_rules, undefined);
  assert.equal(s.exemplars.some((e) => e.answer_meta.chosen === "each"), false);
});

test("a typeface can be answered each too", async () => {
  const s = await textColour("font");
  await answer(s, "q1", "each", "click");
  assert.equal(s.variants![0].field, "visuals.typography.body_font");
  assert.equal(s.variants![0].value, "Arial");
  assert.match(s.scoped_rules![0].statement, /^Set body text in Arial in /);
});

test("reconcileVariants: kept while the master stands, removed when the master caught up, listed when lost", async () => {
  const s = await textColour();
  await answer(s, "q1", "each", "click");
  reconcileVariants(s);
  assert.equal(s.variants!.length, 2);
  // a new analysis moves the colour to another path: found again by its value
  s.tokens[0].path = "color.secondary";
  reconcileVariants(s);
  assert.equal(s.variants![0].path, "color.secondary");
  assert.equal(s.variants![0].field, "visuals.colors.secondary");
  // no token knows the master value any more: kept and listed, never applied
  s.tokens[0].value = "#123456";
  s.tokens[0].score_breakdown = [];
  reconcileVariants(s);
  assert.equal(s.variants!.length, 2);
  assert.ok(s.variants!.every((v) => v.needs_review));
  const file = (await buildMasterBrand(s)) as any;
  assert.equal(file.variants.overlays.length, 0);
  assert.equal(file.variants.observed.length, 2);
  // the master took the other value: the variant is the same as the master and goes
  s.tokens[0].value = "#000000";
  s.variants = s.variants!.map((v) => ({ ...v, needs_review: undefined, replaces: "#000000", value: "#010101" }));
  s.tokens[0].score_breakdown = [{ value: "#000000", share: 1, score: 1, declared: false, sources: [], evidence: [], variants: [] }];
  reconcileVariants(s);
  assert.equal(s.variants, undefined);
  assert.equal(s.scoped_rules, undefined);
});

test("a re-analysis keeps the each answer and its variants", async () => {
  const s = await textColour();
  await answer(s, "q1", "each", "click");
  await reanalyze(s); // no stored measurements here: the analysis finds nothing, so the variants are listed for review
  assert.ok(s.variants?.length);
});

test("by voice: both on purpose means each, only when the question offers it", () => {
  assert.equal(quickChoice("both, on purpose", true), "each");
  assert.equal(quickChoice("each in its own place", true), "each");
  assert.equal(quickChoice("both, on purpose", false), "both");
  assert.equal(quickChoice("both", true), "both");
  assert.equal(quickChoice("both are fine, they are not that different", true), "both");
  assert.equal(quickChoice("both work here", true), "both");
  assert.equal(quickChoice("neither", true), "neither");
});

test("/api/master-brand: ?channel=system gives the system value, the plain file keeps the main one", async () => {
  const s = await textColour();
  await answer(s, "q1", "each", "click");
  await saveSession(s);
  const get = async (qs: string) => {
    const res = await masterBrandGet(new Request(`http://x/api/master-brand?sessionId=${s.id}${qs}`));
    return { status: res.status, body: (await res.json()) as any };
  };
  assert.equal((await get("")).body.visuals.colors.text_primary, "#231F20");
  assert.equal((await get("&channel=system")).body.visuals.colors.text_primary, "#000000");
  assert.equal((await get("&channel=system")).body.onboarding.resolved_for.requested.channel, "system");
  assert.equal((await get("&doc_type=presentation")).body.visuals.colors.text_primary, "#000000");
  assert.equal((await get("&channel=system&strict=1")).body.visuals.colors.text_primary, "#000000");
  assert.equal("onboarding" in (await get("&channel=system&strict=1")).body, false);
  assert.equal((await get("")).body.visuals.colors.text_primary, "#231F20"); // the stored master did not change
  assert.equal((await get("&channel=nonsense words")).status, 400);
  assert.equal((await get("&channel=system&v=2")).status, 400);
  assert.equal((await get("&locale=de")).body.visuals.colors.text_primary, "#231F20");
});

test("/api/answer accepts each", async () => {
  const s = await textColour();
  const res = await answerPost(new Request("http://x/api/answer", { method: "POST", body: JSON.stringify({ sessionId: s.id, questionId: "q1", choice: "each" }), headers: { "Content-Type": "application/json" } }));
  assert.equal(res.status, 200);
  const saved = await loadSession(s.id);
  assert.equal(saved?.questions[0].answer?.choice, "each");
});

test("changing an each answer to both or neither takes back the main rule and the examples", async () => {
  for (const choice of ["both", "neither"] as const) {
    const s = await textColour();
    await answer(s, "q1", "each", "click");
    assert.ok(s.rules.some((r) => r.id === "color-text-value"));
    assert.ok(s.exemplars.some((e) => e.answer_meta.question_id === "q1"));
    await answer(s, "q1", choice, "click");
    assert.equal(s.rules.some((r) => r.id === "color-text-value"), false);
    assert.equal(s.exemplars.some((e) => e.answer_meta.question_id === "q1"), false);
    assert.equal(s.variants, undefined);
    assert.equal(s.scoped_rules, undefined);
  }
});

test("changing an A answer to both takes back its blocking rule", async () => {
  const s = await textColour();
  await answer(s, "q1", "A", "click");
  await answer(s, "q1", "both", "click");
  assert.equal(s.rules.some((r) => r.id === "color-text-value"), false);
  assert.equal(s.exemplars.some((e) => e.answer_meta.question_id === "q1"), false);
});
