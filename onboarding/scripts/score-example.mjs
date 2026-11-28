// How much of the brand did a run get out? Reads local-examples/<name>/output/master_brand.json and prints,
// per part of the brand, how many fields are filled, then checks the run against expected.json (what is
// known to be right for that company). No model, no network: it only reads files.
//   npm run score                 every example set that has an output
//   npm run score -- zalando      one set
//   npm run score -- zalando --json
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const names = args.filter((a) => !a.startsWith("--"));

const read = async (file) => {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
};
/** "onboarding.voice_candidates" → the value at that path, or undefined. */
export const at = (obj, dotted) => dotted.split(".").reduce((v, k) => (v == null ? undefined : v[k]), obj);
export const filled = (v) => (Array.isArray(v) ? v.length > 0 : typeof v === "string" ? v.trim().length > 0 : v !== null && v !== undefined);

/** The parts of a brand, each with the fields of the brand file that hold it. */
export const PARTS = [
  ["colours", ["primary", "secondary", "accent", "background", "surface", "text_primary", "text_secondary"].map((k) => `visuals.colors.${k}`)],
  ["typefaces", ["visuals.typography.heading_font", "visuals.typography.body_font", "visuals.typography.mono_font", "visuals.typography.scale.h1", "visuals.typography.scale.h2", "visuals.typography.scale.body"]],
  ["logo", ["visuals.assets.logo_light", "visuals.assets.logo_dark", "visuals.assets.favicon"]],
  ["voice", ["identity.tone_of_voice", "identity.target_audience", "identity.keywords"]],
  ["story", ["identity.tagline", "identity.mission", "onboarding.vision", "onboarding.values"]],
  ["look", ["visuals.layout_preferences.border_radius", "visuals.layout_preferences.style_archetype", "visuals.layout_preferences.density"]],
  ["pictures", ["visuals.assets.hero_images"]],
];

/** What waits for the owner's yes: found, not yet counted. */
const WAITING = [
  ["voice candidates", "onboarding.voice_candidates"],
  ["rule candidates", "onboarding.rule_candidates"],
  ["tagline candidates", "onboarding.tagline_candidates"],
  ["voice hints from a scan", "onboarding.voice_hints"],
];

export function score(brand, expected) {
  const parts = PARTS.map(([name, fields]) => {
    const missing = fields.filter((f) => !filled(at(brand, f)));
    return { part: name, filled: fields.length - missing.length, of: fields.length, missing };
  });
  const waiting = Object.fromEntries(WAITING.map(([label, f]) => [label, Array.isArray(at(brand, f)) ? at(brand, f).length : 0]));
  const checks = [];
  const e = expected ?? {};
  const same = (a, b) => (typeof a === "string" && typeof b === "string" ? a.toLowerCase() === b.toLowerCase() : JSON.stringify(a) === JSON.stringify(b));
  for (const [f, want] of Object.entries(e.equals ?? {})) checks.push({ check: `${f} is ${JSON.stringify(want)}`, ok: same(at(brand, f), want), got: at(brand, f) ?? null });
  for (const [f, wrong] of Object.entries(e.not_equals ?? {})) checks.push({ check: `${f} is not ${JSON.stringify(wrong)}`, ok: !same(at(brand, f), wrong), got: at(brand, f) ?? null });
  for (const f of e.filled ?? []) checks.push({ check: `${f} is filled`, ok: filled(at(brand, f)), got: at(brand, f) ?? null });
  for (const group of e.filled_any ?? []) checks.push({ check: `one of ${group.join(" / ")} is filled`, ok: group.some((f) => filled(at(brand, f))), got: null });
  for (const f of e.empty ?? []) checks.push({ check: `${f} stays empty`, ok: !filled(at(brand, f)), got: at(brand, f) ?? null });
  for (const [f, needle] of Object.entries(e.some_source_contains ?? {})) {
    const list = Array.isArray(at(brand, f)) ? at(brand, f) : [];
    checks.push({ check: `${f} has an entry from “${needle}”`, ok: list.some((x) => JSON.stringify(x).includes(needle)), got: list.length });
  }
  return { parts, waiting, checks, passed: checks.filter((c) => c.ok).length };
}

async function main() {
  const dir = path.join(root, "local-examples");
  const sets = names.length ? names : (await fs.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const all = {};
  for (const name of sets) {
    const brand = await read(path.join(dir, name, "output", "master_brand.json"));
    if (!brand) {
      if (!asJson) console.log(`\n${name}: no output yet (run it with EXAMPLE_SET=${name} and npm run example:local)`);
      continue;
    }
    const expected = await read(path.join(dir, name, "expected.json"));
    const calls = await read(path.join(dir, name, "output", "model-calls.json"));
    const result = { generated_at: brand.updated_at, ...score(brand, expected), model_calls: calls ? { calls: calls.calls, failed: calls.failed } : null };
    all[name] = result;
    if (asJson) continue;
    console.log(`\n${name}  (run of ${String(brand.updated_at).slice(0, 16).replace("T", " ")})`);
    for (const p of result.parts) console.log(`  ${p.part.padEnd(10)} ${String(p.filled).padStart(2)} of ${p.of}${p.missing.length ? `   missing: ${p.missing.map((f) => f.split(".").pop()).join(", ")}` : ""}`);
    const waits = Object.entries(result.waiting).filter(([, n]) => n > 0);
    console.log(`  waiting for the owner's yes: ${waits.length ? waits.map(([k, n]) => `${n} ${k}`).join(", ") : "nothing"}`);
    if (result.model_calls) console.log(`  model calls: ${result.model_calls.calls}, failed: ${result.model_calls.failed}`);
    else console.log("  model calls: not kept in this run (it was made before answers were stored)");
    if (!expected) console.log("  no expected.json for this set");
    else {
      console.log(`  known answers: ${result.passed} of ${result.checks.length} hold`);
      for (const c of result.checks) if (!c.ok) console.log(`    ✗ ${c.check}${c.got !== null ? `   (is ${JSON.stringify(c.got).slice(0, 90)})` : ""}`);
    }
  }
  if (asJson) console.log(JSON.stringify(all, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
