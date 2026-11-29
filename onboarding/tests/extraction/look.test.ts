// Step 2a of docs/plans/extraction-v2.md: style and density of a front page or cover. Density is measured by code;
// a model only picks from the lists, and is used only when its density matches the measured one.
// The model is mocked: no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseLook, densityOf, readLook, textShare, type AskLook, type Look } from "@/lib/look";
import { buildMasterBrand } from "@/lib/master-brand";
import { buildMasterBrandV2 } from "@/lib/master-brand-v2";
import type { Measurement } from "@/lib/measure";
import { createSession, saveSession } from "@/lib/store";
import type { SourceFile } from "@/lib/types";

const run = (chars: number, size: number, page = 1) => ({ page, family: "X", raw_font: "X", style: "Regular", serif: false, size, color: "#000000", chars, sample: "" });
const measurement = (chars: number): Measurement => ({ pages: 1, page_area: [1_000_000], body_size: 16, runs: chars ? [run(chars, 16)] : [], fills: [], declared: [], text: [""] });
const png = new Uint8Array([1, 2, 3]);
const says = (style: string, density: string): AskLook => async () => ({ answer: { note: "a page", style, density }, model: "mock" });

test("density is text area over page area, measured only from the page asked about", () => {
  assert.equal(textShare(measurement(0)), null);
  assert.equal(densityOf(textShare(measurement(100))), "spacious");
  assert.equal(densityOf(textShare(measurement(1500))), "balanced");
  assert.equal(densityOf(textShare(measurement(5000))), "compact");
  assert.equal(densityOf(null), null);
  const twoPages = { ...measurement(0), runs: [run(5000, 16, 2)] };
  assert.equal(textShare(twoPages, 1), null);
});

test("a model pick that matches the measured density is kept, marked as picked by a model", async () => {
  const look = await readLook(png, measurement(100), 1, "", says("minimal-technical", "spacious"));
  assert.deepEqual([look.agreed, look.style, look.measured_density, look.picked_by], [true, "minimal-technical", "spacious", "model"]);
});

test("a model that disagrees with the measured density, fails, or answers off the list is not used", async () => {
  assert.equal((await readLook(png, measurement(100), 1, "", says("playful", "compact"))).agreed, false);
  const failed = await readLook(png, measurement(100), 1, "", async () => { throw new Error("no answer"); });
  assert.deepEqual([failed.agreed, failed.style], [false, null]);
  const off = await readLook(png, measurement(100), 1, "", says("brutalist", "spacious"));
  assert.deepEqual([off.agreed, off.style], [false, null]);
  assert.equal((await readLook(png, measurement(0), 1, "", says("playful", "spacious"))).agreed, false);
});

test("the most common agreed style wins, a disagreeing page counts for nothing", () => {
  const l = (style: Look["style"], d: Look["measured_density"], agreed: boolean): Look => ({ page: 1, measured_density: d, text_share: 0, style, model_density: d, model: "m", note: "", agreed, picked_by: "model" });
  assert.deepEqual(chooseLook([l("playful", "compact", false), l("warm-human", "spacious", true), l("warm-human", "spacious", true), l("playful", "balanced", true)]), { style: "warm-human", density: "spacious" });
  assert.equal(chooseLook([l("playful", "compact", false)]), null);
});

const site = (look?: Look): SourceFile => ({
  id: "f_home", name: "example.com", kind: "web", url: "https://example.com", bytes: 0, sha256: "x", pages: 1, uploaded_at: "", thumbs: [],
  labels: [{ page: 1, doc_type: "website", doc_type_label: "Website", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 }, ...(look ? { look } : {}),
});
type Ext = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

test("the brand file takes style and density only from an agreed pick, and keeps the shape", async () => {
  const look = await readLook(png, measurement(100), 1, "", says("warm-human", "spacious"));
  const session = { ...createSession(), files: [site(look)] };
  await saveSession(session);
  const out = (await buildMasterBrand(session)) as unknown as { visuals: Ext; onboarding: Ext };
  assert.deepEqual(out.visuals.layout_preferences, { border_radius: null, style_archetype: "warm-human", density: "spacious" });
  assert.equal(out.onboarding.field_status["visuals.layout_preferences.style_archetype"], "picked_by_model");
  assert.equal(typeof out.onboarding.open_questions, "number");
  const v2 = (await buildMasterBrandV2(session)) as Ext;
  assert.ok(JSON.stringify(v2).includes("style.model-pick.v1"));

  const disagree = { ...createSession(), files: [site(await readLook(png, measurement(100), 1, "", says("warm-human", "compact")))] };
  await saveSession(disagree);
  const open = (await buildMasterBrand(disagree)) as unknown as { visuals: Ext; onboarding: Ext };
  assert.deepEqual([open.visuals.layout_preferences.style_archetype, open.visuals.layout_preferences.density], [null, null]);
  assert.equal(open.onboarding.field_status["visuals.layout_preferences.density"], "not_found");
});
