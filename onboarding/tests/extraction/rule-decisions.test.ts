// Card 5, "Rules your guide states": the owner's three answers (not a rule, unsure, confirm), reopening a decided
// rule, what a yes does to the brand's voice and what taking it back undoes, and how each state reaches the
// exported files. An unsure rule is kept and listed for review; it is never a rule in force. No model, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "@/app/api/rule/route";
import { buildDesignSystems } from "@/lib/design-system";
import { decideRules, hear } from "@/lib/engine";
import { buildMasterBrand } from "@/lib/master-brand";
import { buildMasterBrandV2 } from "@/lib/master-brand-v2";
import { buildProfile } from "@/lib/profile";
import { applyRuleDecision, decisionSentence, guideRulesByState } from "@/lib/rule-decisions";
import { createSession, loadSession, saveSession } from "@/lib/store";
import type { PlanItem, Rule, Session, SourceFile, Token } from "@/lib/types";

// ------------------------------------------------------------------------------- small builders

const SOURCE = "brand.example.com/guide";
const guideRule = (id: string, statement: string, patch: Partial<Rule> = {}): Rule => ({
  id, statement, rationale: "", scope: { doc_types: ["*"], medium: ["*"] }, severity: "advisory", check_kind: "human_first",
  check_spec: { type: "guide_statement", polarity: "do", topic: "colour", source_name: SOURCE, sentences: [1] }, status: "candidate", prior: 0.5, posterior: 0.5, source: "onboarding", version: 0, ...patch,
});
const voiceRule = (id: string, statement: string, voice: object, patch: Partial<Rule> = {}): Rule =>
  guideRule(id, statement, { check_spec: { type: "guide_statement", polarity: "prefer", topic: "voice", source_name: SOURCE, voice }, ...patch });
/** A rule made from an A/B answer: not a guide rule, so no answer on card 5 may touch it. */
const answerRule = (): Rule => ({
  id: "color-primary-value", statement: "Use #0050D8 for the primary colour; avoid #0A3D91.", rationale: "", scope: { doc_types: ["*"], medium: ["*"] }, severity: "blocking", check_kind: "exact",
  check_spec: { type: "color_equals", token: "color.primary", expected: "#0050D8", banned: ["#0A3D91"], tolerance_de00: 2 }, status: "confirmed", prior: 0.5, posterior: 0.8, source: "onboarding", version: 1, confirmed_by: "onboarding user", confirmed_at: "2026-11-28T09:00:00.000Z",
});
const three = () => [guideRule("g1", "Coral marks one thing per page."), guideRule("g2", "Never set body text in capitals."), guideRule("g3", "Leave the logo alone.")];
const session = (patch: Partial<Session> = {}): Session => ({ ...createSession(), ...patch });
const rule = (s: Session, id: string) => s.rules.find((r) => r.id === id);
const status = (s: Session) => Object.fromEntries(s.rules.map((r) => [r.id, r.status]));

// ------------------------------------------------------------------------------- the three answers, and reopening

test("unsure keeps the rule, says who and when, and is not a yes: no new rule set version", async () => {
  const s = session({ rules: three(), rule_set_version: 4 });
  const { say } = await decideRules(s, ["g2"], "unsure");
  const r = rule(s, "g2")!;
  assert.equal(r.status, "unsure");
  assert.equal(r.unsure_by, "onboarding user");
  assert.match(r.unsure_at!, /^\d{4}-\d\d-\d\dT/);
  assert.equal(r.posterior, 0.5);
  assert.deepEqual([r.confirmed_by, r.confirmed_at], [undefined, undefined]);
  assert.equal(s.rule_set_version, 4);
  assert.equal(s.rules.length, 3);
  assert.deepEqual(say, ["Marked one rule as unsure. It is kept for review and not used as a rule. 2 still to decide, 1 to review."]);
  // the same answer again changes nothing and says nothing
  assert.deepEqual((await decideRules(s, ["g2"], "unsure")).say, []);
  // it was saved
  assert.equal((await loadSession(s.id))!.rules.find((x) => x.id === "g2")!.status, "unsure");
});

test("an unsure rule can still be confirmed or dropped", async () => {
  const s = session({ rules: three() });
  await decideRules(s, ["g1", "g2"], "unsure");
  await decideRules(s, ["g1"], "confirm");
  const g1 = rule(s, "g1")!;
  assert.deepEqual([g1.status, g1.posterior, g1.confirmed_by, g1.version], ["confirmed", 0.8, "onboarding user", 1]);
  assert.deepEqual([g1.unsure_by, g1.unsure_at], [undefined, undefined]);
  assert.equal(s.rule_set_version, 1);
  const { say } = await decideRules(s, ["g2"], "drop");
  assert.equal(rule(s, "g2"), undefined);
  assert.deepEqual(status(s), { g1: "confirmed", g3: "candidate" });
  assert.deepEqual(say, ["Dropped one rule. 1 still to decide."]);
});

test("a confirmed or unsure rule can be reopened; taking a yes back makes a new rule set version", async () => {
  const s = session({ rules: three() });
  await decideRules(s, ["g1"], "confirm");
  await decideRules(s, ["g2"], "unsure");
  assert.equal(s.rule_set_version, 1);
  await decideRules(s, ["g2"], "reopen"); // unsure → undecided: the confirmed set is the same
  assert.equal(s.rule_set_version, 1);
  const { say } = await decideRules(s, ["g1"], "reopen"); // confirmed → undecided: it is not
  assert.equal(s.rule_set_version, 2);
  assert.deepEqual(status(s), { g1: "candidate", g2: "candidate", g3: "candidate" });
  for (const r of s.rules) assert.deepEqual([r.posterior, r.confirmed_by, r.confirmed_at, r.unsure_by, r.unsure_at], [0.5, undefined, undefined, undefined, undefined]);
  assert.deepEqual(say, ["Reopened one rule. It is undecided again. 3 still to decide."]);
  // a confirmed rule can also go straight to unsure, or be dropped
  await decideRules(s, ["g1", "g3"], "confirm");
  await decideRules(s, ["g1"], "unsure");
  await decideRules(s, ["g3"], "drop");
  assert.deepEqual(status(s), { g1: "unsure", g2: "candidate" });
  assert.equal(s.rule_set_version, 5);
});

test("\"all\" covers the undecided rules only: unsure and confirmed ones stay, and so does a rule from an A/B answer", async () => {
  const s = session({ rules: [...three(), guideRule("g4", "Use sentence case."), answerRule()], rule_set_version: 1 });
  await decideRules(s, ["g1"], "unsure");
  await decideRules(s, ["g2"], "confirm");
  const before = structuredClone(rule(s, "g2"));
  const { say } = await decideRules(s, "all", "confirm");
  assert.deepEqual(status(s), { g1: "unsure", g2: "confirmed", g3: "confirmed", g4: "confirmed", "color-primary-value": "confirmed" });
  assert.deepEqual(rule(s, "g2"), before); // not confirmed a second time
  assert.deepEqual(say, ["Confirmed 2 rules. 1 to review."]);
  // nothing undecided is left: "all" finds nothing, whatever the action
  assert.deepEqual(applyRuleDecision(s, "all", "drop"), []);
  assert.equal(s.rules.length, 5);
  // no answer on this card reaches the A/B rule, even by its id
  const answered = structuredClone(rule(s, "color-primary-value"));
  for (const action of ["unsure", "reopen", "drop", "confirm"] as const) assert.deepEqual(applyRuleDecision(s, ["color-primary-value"], action), []);
  assert.deepEqual(rule(s, "color-primary-value"), answered);
});

test("the groups the card shows, and the sentence the guide says", () => {
  const s = session({ rules: [...three(), answerRule()] });
  applyRuleDecision(s, ["g1"], "unsure");
  applyRuleDecision(s, ["g2"], "confirm");
  const g = guideRulesByState(s.rules);
  assert.deepEqual([g.all.length, g.undecided.map((r) => r.id), g.unsure.map((r) => r.id), g.confirmed.map((r) => r.id)], [3, ["g3"], ["g1"], ["g2"]]);
  assert.equal(decisionSentence("unsure", 2, { undecided: 0, unsure: 2 }), "Marked 2 rules as unsure. They are kept for review and not used as rules. 2 to review.");
  assert.equal(decisionSentence("confirm", 1, { undecided: 0, unsure: 0 }), "Confirmed one rule.");
});

test("unsure rules do not hold up the end: the onboarding finishes and says what waits for review", async () => {
  const file: SourceFile = { id: "f_1", name: "guide.pdf", kind: "pdf", bytes: 0, sha256: "x", pages: 1, uploaded_at: "", thumbs: [], labels: [], stats: { colors: 0, fonts: 0, declared: 0 } };
  const s = session({ step: "upload", plan_confirmed: true, files: [file], rules: three() });
  await decideRules(s, ["g1"], "confirm");
  await decideRules(s, ["g2"], "unsure");
  const { say } = await hear(s, "finish", "text");
  assert.equal(s.step, "done");
  assert.match(say[0], /One rule is confirmed, 1 is waiting for review/);
  assert.equal(rule(s, "g2")!.status, "unsure");
});

// ------------------------------------------------------------------------------- voice

const tone = (id: string, words: string[], patch: Partial<Rule> = {}) => voiceRule(id, `We are ${words.join(" and ")} in everything we write (${id}).`, { kind: "tone", words }, patch);
const audience = (id: string, statement: string, patch: Partial<Rule> = {}) => voiceRule(id, statement, { kind: "audience" }, patch);
/** Read through a function, because an assertion on `s.voice` narrows its type for the rest of a test. */
const voiceOf = (s: Session): Session["voice"] => s.voice;

test("words from an unsure tone rule are not taken into the voice; a yes takes them, and taking the yes back removes them", async () => {
  const s = session({ rules: [tone("v1", ["Warm", "direct"]), audience("v2", "We write for operations leaders.")] });
  await decideRules(s, ["v1", "v2"], "unsure");
  assert.equal(s.voice, undefined);

  await decideRules(s, ["v1", "v2"], "confirm");
  assert.deepEqual(s.voice, { tone_of_voice: ["warm", "direct"], target_audience: "We write for operations leaders.", keywords: [], sources: [SOURCE], confirmed: true });

  await decideRules(s, ["v1"], "unsure"); // the audience is still confirmed
  assert.deepEqual(s.voice, { tone_of_voice: [], target_audience: "We write for operations leaders.", keywords: [], sources: [SOURCE], confirmed: true });
  await decideRules(s, ["v2"], "reopen");
  assert.deepEqual(s.voice, { tone_of_voice: [], target_audience: null, keywords: [], sources: [] });
  assert.ok(s.rules.every((r) => r.voice_taken === undefined));

  await decideRules(s, ["v1"], "confirm");
  await decideRules(s, ["v1"], "drop"); // "Not us" on a confirmed tone
  const left = voiceOf(s)!;
  assert.deepEqual([left.tone_of_voice, left.confirmed], [[], undefined]);
});

test("taking a yes back removes only what that yes added: words the guide states outright, or another confirmed rule names, stay", async () => {
  const stated = { tone_of_voice: ["plain", "warm"], target_audience: "Stated outright in the guide.", keywords: ["field service"], sources: ["guide.pdf"] };
  const s = session({ voice: structuredClone(stated), rules: [tone("v1", ["warm", "direct"]), tone("v2", ["direct", "precise"]), audience("v3", "We write for operations leaders.")] });
  await decideRules(s, ["v1", "v2", "v3"], "confirm");
  assert.deepEqual(s.voice!.tone_of_voice, ["plain", "warm", "direct", "precise"]);
  assert.equal(s.voice!.target_audience, stated.target_audience); // the stated one stands

  await decideRules(s, ["v1"], "unsure");
  // "warm" is the guide's own word, "direct" is still confirmed through v2
  assert.deepEqual(s.voice!.tone_of_voice, ["plain", "warm", "direct", "precise"]);
  await decideRules(s, ["v2"], "unsure");
  assert.deepEqual(s.voice!.tone_of_voice, ["plain", "warm"]);
  await decideRules(s, ["v3"], "drop");
  assert.deepEqual(s.voice, stated); // back to what the guide states, no "confirmed" left
});

test("a rule confirmed before the note of what it added existed gives back the words it names", async () => {
  const s = session({
    voice: { tone_of_voice: ["warm", "direct"], target_audience: "We write for operations leaders.", keywords: [], sources: [SOURCE], confirmed: true },
    rules: [tone("v1", ["warm", "direct"], { status: "confirmed", posterior: 0.8 }), audience("v2", "We write for operations leaders.", { status: "confirmed", posterior: 0.8 })],
  });
  await decideRules(s, ["v1"], "unsure");
  assert.deepEqual([s.voice!.tone_of_voice, s.voice!.target_audience, s.voice!.confirmed], [[], "We write for operations leaders.", true]);
  await decideRules(s, ["v2"], "unsure");
  assert.deepEqual([s.voice!.target_audience, s.voice!.confirmed], [null, undefined]);
});

// ------------------------------------------------------------------------------- the exported files

const company: Session["company"] = { name: "Example", summary: "", sector: "", family: "", category: "", confidence: 1, reason: "", research: { provider: "tavily", mode: "unavailable", sources: [] } };
const token = (path: string, value: string): Token => ({ path, $type: path.startsWith("font.") ? "fontFamily" : "color", value, role: path.split(".")[1], context: "screen-light", status: "derived", confidence: 1, declared: false, score_breakdown: [], evidence: [] });
const planItem: PlanItem = { id: "letter", label: "Letter", why: "", origin: "core", archetype: "letter", selected: true, asked: false, covered_by: [] };

/** One rule in each state, one voice fact in each state, as decideRules leaves them. */
function decided(): Session {
  const s = session({
    company,
    plan: [planItem],
    tokens: [token("color.primary", "#0050D8"), token("color.text", "#111111"), token("color.background", "#FFFFFF"), token("font.heading", "Inter"), token("font.body", "Inter")],
    rules: [...three(), tone("v1", ["warm"]), tone("v2", ["precise"]), tone("v3", ["bold"])],
  });
  applyRuleDecision(s, ["g1", "v1"], "confirm", "onboarding user", "2026-11-28T10:00:00.000Z");
  applyRuleDecision(s, ["g2", "v2"], "unsure", "onboarding user", "2026-11-28T10:05:00.000Z");
  return s;
}
type Ext = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const who = { unsure_by: "onboarding user", unsure_at: "2026-11-28T10:05:00.000Z" };

test("master_brand.json: an unsure rule is on the review list with who and when, not among the rules or the candidates", async () => {
  const s = decided();
  const out = (await buildMasterBrand(s)) as unknown as { identity: Ext; learned_preferences: Ext; onboarding: Ext };
  assert.deepEqual(out.learned_preferences.presentation_rules, ["Coral marks one thing per page."]);
  assert.deepEqual(out.onboarding.rule_candidates.map((r: Ext) => r.statement), ["Leave the logo alone."]);
  assert.deepEqual(out.onboarding.rules_to_review, [{ id: "g2", statement: "Never set body text in capitals.", about: "colour", kind: "do", source: SOURCE, ...who }]);
  // voice: the confirmed word is the brand's, the unsure one is listed for review, the undecided one waits
  assert.deepEqual(out.identity.tone_of_voice, ["warm"]);
  assert.deepEqual(out.onboarding.voice_candidates.map((v: Ext) => v.words), [["bold"]]);
  assert.deepEqual(out.onboarding.voice_to_review, [{ kind: "tone", words: ["precise"], quote: rule(s, "v2")!.statement, source: SOURCE, ...who }]);
  // the strict contract has no place for open points, and no trace of the unsure rule
  const strict = JSON.stringify(await buildMasterBrand(s, { strict: true }));
  assert.ok(!strict.includes("Never set body text in capitals.") && !strict.includes("precise"));
});

test("master_brand.json v2: the rules list has no unsure rule and only statuses the schema knows; the review list is carried over", async () => {
  const out = (await buildMasterBrandV2(decided())) as { rules: Ext[]; onboarding: Ext; voice: Ext; learned_preferences: Ext };
  const fromGuide = out.rules.filter((r) => r.source === "extraction");
  assert.deepEqual(fromGuide.map((r) => [r.id, r.status]), [["g1", "confirmed"], ["g3", "candidate"]]);
  assert.ok(out.rules.every((r) => ["candidate", "confirmed", "flexible", "rejected", "deprecated"].includes(r.status)));
  assert.deepEqual(out.onboarding.rules_to_review.map((r: Ext) => r.id), ["g2"]);
  assert.deepEqual(out.voice.tone.map((t: Ext) => t.adjective), ["warm"]);
  assert.deepEqual(out.learned_preferences.presentation_rules, ["Coral marks one thing per page."]);
});

test("the full brand file keeps every rule with its status and lists the unsure ones under review", () => {
  const profile = buildProfile(decided());
  assert.deepEqual(Object.fromEntries(profile.rules.map((r) => [r.id, r.status])), { g1: "confirmed", g2: "unsure", g3: "candidate", v1: "confirmed", v2: "unsure", v3: "candidate" });
  assert.deepEqual(profile.gaps.rules_to_review.map((r) => [r.id, r.unsure_by, r.unsure_at]), [["g2", who.unsure_by, who.unsure_at], ["v2", who.unsure_by, who.unsure_at]]);
});

test("a design system carries confirmed brand rules only", async () => {
  const { documents } = await buildDesignSystems(decided());
  const docs = Object.values(documents);
  assert.ok(docs.length > 0);
  for (const doc of docs) assert.deepEqual(doc.rules.brand.map((r) => r.id), ["g1"]);
});

// ------------------------------------------------------------------------------- the route

const post = async (body: object) => {
  const res = await POST(new Request("http://localhost/api/rule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as Ext };
};

test("POST /api/rule: the four actions, and what it refuses", async () => {
  const s = session({ rules: three() });
  await saveSession(s);
  assert.equal((await post({ sessionId: "0000000000000000", ids: ["g1"], action: "unsure" })).status, 404);
  assert.deepEqual(await post({ sessionId: s.id, ids: ["g1"], action: "maybe" }), { status: 400, body: { error: "action must be confirm, unsure, drop or reopen" } });
  assert.equal((await post({ sessionId: s.id, ids: "g1", action: "unsure" })).status, 400);
  assert.equal((await post({ sessionId: s.id, ids: "all", action: "reopen" })).status, 400);

  const unsure = await post({ sessionId: s.id, ids: ["g1"], action: "unsure" });
  assert.equal(unsure.status, 200);
  assert.equal(unsure.body.session.rules.find((r: Ext) => r.id === "g1").status, "unsure");
  assert.match(unsure.body.say[0], /^Marked one rule as unsure\./);
  await post({ sessionId: s.id, ids: "all", action: "confirm" });
  await post({ sessionId: s.id, ids: ["g2"], action: "reopen" });
  await post({ sessionId: s.id, ids: ["g3"], action: "drop" });
  assert.deepEqual(status((await loadSession(s.id))!), { g1: "unsure", g2: "candidate" });
});

// ------------------------------------------------------------------------------- what a yes confirms, and what the guide keeps

test("a yes to one tone sentence confirms that word only: an audience the guide states, and its own words, stay unconfirmed", async () => {
  const IG = "@northwindlabs.specimen on Instagram";
  const s = session({
    company,
    voice: { tone_of_voice: ["plain"], target_audience: "Stated outright in the guide.", keywords: [], sources: ["guide.pdf"] },
    rules: [voiceRule("ig1", "We keep it warm.", { kind: "tone", words: ["warm"] }, { check_spec: { type: "guide_statement", polarity: "prefer", topic: "voice", source_name: IG, voice: { kind: "tone", words: ["warm"] } } })],
  });
  const status = async () => ((await buildMasterBrand(s)) as unknown as { onboarding: { field_status: Record<string, string> } }).onboarding.field_status;
  assert.deepEqual([(await status())["identity.target_audience"], (await status())["identity.tone_of_voice"]], ["guide_text", "guide_text"]);
  await decideRules(s, ["ig1"], "confirm");
  assert.deepEqual(s.voice!.tone_of_voice, ["plain", "warm"]);
  // the audience was never shown to the owner; "plain" neither: the list as a whole is not confirmed
  assert.deepEqual([(await status())["identity.target_audience"], (await status())["identity.tone_of_voice"]], ["guide_text", "guide_text"]);

  // where every word and the audience sentence come from a yes, they are confirmed
  const all = session({ company, rules: [tone("v1", ["warm", "direct"]), audience("v2", "We write for operations leaders.")] });
  await decideRules(all, ["v1"], "confirm");
  const half = ((await buildMasterBrand(all)) as unknown as { onboarding: { field_status: Record<string, string> } }).onboarding.field_status;
  assert.deepEqual([half["identity.tone_of_voice"], half["identity.target_audience"]], ["confirmed", "not_found"]);
  await decideRules(all, ["v2"], "confirm");
  const full = ((await buildMasterBrand(all)) as unknown as { onboarding: { field_status: Record<string, string> } }).onboarding.field_status;
  assert.deepEqual([full["identity.tone_of_voice"], full["identity.target_audience"]], ["confirmed", "confirmed"]);
});

test("the guide's line after a decision is saved with the session: it is still in the conversation after a reload", async () => {
  const s = session({ rules: three() });
  await saveSession(s);
  for (const [ids, action] of [[["g1"], "unsure"], [["g2"], "confirm"], [["g1"], "reopen"], [["g3"], "drop"]] as const) {
    const r = await decideRules(s, [...ids], action);
    assert.equal(r.say.length, 1, action);
    const saved = (await loadSession(s.id))!;
    assert.equal(saved.transcript.at(-1)!.text, r.say[0], action);
    assert.equal(saved.transcript.length, r.session.transcript.length, action);
  }
  // and the sentence does not call a caption or a story page "your guide's text"
  assert.doesNotMatch(s.transcript.map((t) => t.text).join(" "), /guide's text/);
});
