// What reaches the brand file after step 1 of docs/plans/extraction-v2.md: whole statements, a tagline that is
// not a news headline, voice candidates that wait for the owner, Firecrawl's extras marked as a scan's reading,
// and a log that keeps every model answer. No model, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeBranding } from "@/lib/brandImport/normalize";
import { recordedAnswer } from "@/lib/brandImport/firecrawlClient";
import { buildMasterBrand } from "@/lib/master-brand";
import { findDeclared, type Line } from "@/lib/measure";
import { createSession, loadModelCalls, saveSession } from "@/lib/store";
import type { ModelCall, Rule, Session, SourceFile } from "@/lib/types";
import { score } from "../../scripts/score-example.mjs";

// ------------------------------------------------------------------------------- statements

/** Lines of one column, 14 px high, `gap` px apart; a blank string leaves a paragraph gap. */
function column(texts: string[], gap = 4): Line[] {
  const lines: Line[] = [];
  let y = 40;
  for (const text of texts) {
    if (!text) {
      y += 30;
      continue;
    }
    lines.push({ page: 1, bbox: [40, y, 480, y + 14], text });
    y += 14 + gap;
  }
  return lines;
}
const statements = (lines: Line[]) => Object.fromEntries(findDeclared(lines, [], { colors: false }).filter((d) => d.kind === "statement").map((d) => [d.label, d.value]));

test("a mission that wraps over several lines is read whole, and stops at its full stop", () => {
  const found = statements(column(["Mission", "Bring intelligence and intention", "to every customer interaction, so that", "no call is ever wasted.", "This paragraph is about something else entirely."]));
  assert.deepEqual(found, { mission: "Bring intelligence and intention to every customer interaction, so that no call is ever wasted." });
});

test("values are a list: short lines are joined with commas", () => {
  const found = statements(column(["Our Values", "Curious", "Direct", "Kind to each other", "", "Vision", "A world where every interaction is worth having."]));
  assert.deepEqual(found, { values: "Curious, Direct, Kind to each other", vision: "A world where every interaction is worth having." });
});

test("the next heading ends a statement, German headings land on the same labels", () => {
  const found = statements(column(["Unsere Mission", "Wir machen Bahnfahren einfach.", "Kontakt", "Unsere Werte:", "Verlässlich", "Offen", "", "Zweck", "Menschen und Güter klimafreundlich verbinden."]));
  assert.deepEqual(found, { mission: "Wir machen Bahnfahren einfach.", values: "Verlässlich, Offen", purpose: "Menschen und Güter klimafreundlich verbinden." });
});

test("a heading with nothing under it, or with a far-away line, gives no statement", () => {
  assert.deepEqual(statements(column(["Mission"])), {});
  const far: Line[] = [{ page: 1, bbox: [40, 40, 480, 54], text: "Mission" }, { page: 1, bbox: [40, 400, 480, 414], text: "A line much further down the page that belongs to something else." }];
  assert.deepEqual(statements(far), {});
});

// ------------------------------------------------------------------------------- the brand file

const web = (name: string, patch: Partial<SourceFile> = {}): SourceFile => ({
  id: `f_${name.replace(/[^a-z0-9]/gi, "")}`.slice(0, 20), name, kind: "web", url: `https://${name}`, bytes: 0, sha256: name, pages: 1, uploaded_at: "", thumbs: [],
  labels: [{ page: 1, doc_type: "website", doc_type_label: "Website", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 }, ...patch,
});
const voiceRule = (id: string, statement: string, voice: object, status: Rule["status"] = "candidate"): Rule => ({
  id, statement, rationale: "", scope: { doc_types: ["*"], medium: ["*"] }, severity: "advisory", check_kind: "human_first",
  check_spec: { type: "guide_statement", polarity: "prefer", topic: "voice", source_name: "brand.example.com/story", voice }, status, prior: 0.5, posterior: 0.5, source: "onboarding", version: 1,
});
async function sessionWith(patch: Partial<Session>): Promise<Session> {
  const session = { ...createSession(), ...patch };
  await saveSession(session);
  return session;
}
type Ext = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const build = async (session: Session) => (await buildMasterBrand(session)) as unknown as { identity: Ext; visuals: Ext; learned_preferences: Ext; onboarding: Ext };

test("the tagline: only a front page's headline that reads as a tagline; a news headline is kept as a candidate", async () => {
  const news = await build(await sessionWith({ files: [web("corporate.example.com/en", { headline: { text: "Example and DFB kick off a five-year partnership", home: true, kind: "news" } })] }));
  assert.equal(news.identity.tagline, null);
  assert.equal(news.onboarding.field_status["identity.tagline"], "not_found");
  assert.deepEqual(news.onboarding.tagline_candidates, [{ text: "Example and DFB kick off a five-year partnership", source: "corporate.example.com/en", front_page: true, read_as: "news" }]);

  const real = await build(await sessionWith({ files: [web("example.com/pricing", { headline: { text: "Plans for every team", home: false, kind: "unknown" } }), web("example.com", { headline: { text: "Field service software for teams that fix things", home: true, kind: "tagline" } })] }));
  assert.equal(real.identity.tagline, "Field service software for teams that fix things");
  assert.equal(real.onboarding.field_status["identity.tagline"], "website_headline");
  assert.deepEqual(real.onboarding.tagline_candidates.map((c: Ext) => c.text), ["Plans for every team"]);

  // a model that did not answer is not a yes
  const unknown = await build(await sessionWith({ files: [web("example.com", { headline: { text: "Welcome", home: true, kind: "unknown" } })] }));
  assert.equal(unknown.identity.tagline, null);
});

test("voice found by quote waits for the owner: not in identity, not among the rules, listed with its quote", async () => {
  const tone = voiceRule("voice-f1-tone-s1", "We are thoughtful, relevant and meaningful in everything we write.", { kind: "tone", words: ["thoughtful", "relevant", "meaningful"] });
  const audience = voiceRule("voice-f1-audience-s4", "We write for operations leaders who run high-volume customer teams.", { kind: "audience" });
  const waiting = await build(await sessionWith({ rules: [tone, audience] }));
  assert.deepEqual(waiting.identity.tone_of_voice, []);
  assert.equal(waiting.identity.target_audience, null);
  assert.equal(waiting.onboarding.field_status["identity.tone_of_voice"], "not_found");
  assert.deepEqual(waiting.onboarding.voice_candidates, [
    { kind: "tone", words: ["thoughtful", "relevant", "meaningful"], quote: tone.statement, source: "brand.example.com/story" },
    { kind: "audience", words: [], quote: audience.statement, source: "brand.example.com/story" },
  ]);
  assert.deepEqual(waiting.onboarding.rule_candidates, []); // a voice fact is not a rule
  assert.deepEqual(waiting.learned_preferences.presentation_rules, []);

  // after the owner's yes (what decideRules does): in the contract fields, marked confirmed, and still not a presentation rule
  const confirmed = await build(
    await sessionWith({
      rules: [{ ...tone, status: "confirmed" }, { ...audience, status: "confirmed" }],
      voice: { tone_of_voice: ["thoughtful", "relevant", "meaningful"], target_audience: audience.statement, keywords: [], sources: ["brand.example.com/story"], confirmed: true },
    }),
  );
  assert.deepEqual(confirmed.identity.tone_of_voice, ["thoughtful", "relevant", "meaningful"]);
  assert.equal(confirmed.identity.target_audience, audience.statement);
  assert.equal(confirmed.onboarding.field_status["identity.tone_of_voice"], "confirmed");
  assert.deepEqual(confirmed.onboarding.voice_candidates, []);
  assert.deepEqual(confirmed.learned_preferences.presentation_rules, []);
});

test("Firecrawl's extras: its voice is a hint kept apart; its code typeface and spacing unit fill gaps, marked as a scan's reading", async () => {
  const raw = (await recordedAnswer("firecrawl.dev"))!;
  const scan = normalizeBranding(raw);
  const out = await build(await sessionWith({ files: [web("firecrawl.dev (Firecrawl brand scan)", { url: "https://firecrawl.dev/", read_by: "firecrawl", scan })] }));
  // a model's guess about the voice never reaches the contract fields
  assert.deepEqual([out.identity.tone_of_voice, out.identity.target_audience, out.identity.keywords], [[], null, []]);
  assert.deepEqual(out.onboarding.voice_hints, [{ source: "firecrawl.dev (Firecrawl brand scan)", tone: "modern", energy: "medium", audience: "developers", note: "A scan's guess from the front page, not the brand's own words." }]);
  assert.equal(out.visuals.typography.mono_font, "Geist Mono");
  assert.equal(out.onboarding.field_status["visuals.typography.mono_font"], "brand_scan");
  assert.deepEqual(out.onboarding.spacing_hints, [{ source: "firecrawl.dev (Firecrawl brand scan)", base_unit: "4px" }]);
  // this answer has no muted text colour, so nothing is put there
  assert.equal(out.visuals.colors.text_secondary, null);

  const muted = await build(await sessionWith({ files: [web("x.example (Firecrawl brand scan)", { read_by: "firecrawl", scan: { ...scan, colors: { ...scan.colors, textMuted: "#6B7280" } } })] }));
  assert.equal(muted.visuals.colors.text_secondary, "#6B7280");
  assert.equal(muted.onboarding.field_status["visuals.colors.text_secondary"], "brand_scan");
  // the team contract keeps its shape
  assert.equal(typeof out.onboarding.open_questions, "number");
  assert.ok(Array.isArray(out.identity.tone_of_voice) && Array.isArray(out.identity.keywords));
});

// ------------------------------------------------------------------------------- checkable runs

test("every model call is kept with its answer, also beyond the 60 the session carries", async () => {
  const session = createSession();
  const call = (i: number, ok = true): ModelCall => ({ id: `c${i}`, at: new Date().toISOString(), purpose: `label page ${i}`, model: "gemma4:12b", host: "spark", ms: 900, images: 1, prompt: `prompt ${i}`, output: ok ? `{"doc_type":"website"}` : "", ok, error: ok ? undefined : "empty answer" });
  for (let i = 0; i < 70; i++) session.model_calls.push(call(i, i !== 7));
  await saveSession(session);
  assert.equal(session.model_calls.length, 60); // what travels to the browser
  for (let i = 70; i < 75; i++) session.model_calls.push(call(i));
  await saveSession(session);
  const kept = await loadModelCalls(session.id);
  assert.equal(kept.length, 75); // nothing lost, nothing written twice
  assert.deepEqual(kept.map((c) => c.id), Array.from({ length: 75 }, (_, i) => `c${i}`));
  assert.deepEqual({ ok: kept[7].ok, error: kept[7].error, output: kept[7].output }, { ok: false, error: "empty answer", output: "" });
  assert.equal(kept[3].output, `{"doc_type":"website"}`);
  assert.deepEqual(await loadModelCalls("0000000000000000"), []);
});

test("the score: how much of each part of the brand is filled, and whether the known answers hold", () => {
  const brand = {
    identity: { tagline: "A news headline", mission: null, tone_of_voice: [], target_audience: null, keywords: [] },
    visuals: { colors: { primary: "#FF4C00", secondary: null, accent: null, background: "#FFFFFF", surface: null, text_primary: "#000000", text_secondary: null }, typography: { heading_font: "Zalando Sans", body_font: "Zalando Sans", mono_font: null, scale: { h1: "36pt", h2: null, body: null } }, assets: { logo_light: "x.png", logo_dark: null, favicon: null, hero_images: [] }, layout_preferences: { border_radius: null, style_archetype: null, density: null } },
    onboarding: { vision: null, values: null, voice_candidates: [{ kind: "tone", words: ["warm"] }], rule_candidates: [{ statement: "x", source: "brand.example.com/writing-style-manual" }] },
  };
  const result = score(brand, { equals: { "visuals.colors.primary": "#ff4c00" }, not_equals: { "identity.tagline": "A news headline" }, filled_any: [["identity.tone_of_voice", "onboarding.voice_candidates"]], empty: ["identity.mission"], some_source_contains: { "onboarding.rule_candidates": "writing-style-manual" } });
  const part = (name: string) => result.parts.find((p) => p.part === name)!;
  assert.deepEqual([part("colours").filled, part("colours").of], [3, 7]);
  assert.deepEqual([part("voice").filled, part("voice").of], [0, 3]);
  assert.deepEqual(part("voice").missing, ["identity.tone_of_voice", "identity.target_audience", "identity.keywords"]);
  assert.equal(result.waiting["voice candidates"], 1);
  assert.deepEqual(result.checks.map((c) => c.ok), [true, false, true, true, true]);
  assert.equal(result.passed, 4);
});
