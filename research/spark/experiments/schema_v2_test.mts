// Test of onboarding/src/lib/master-brand-v2.ts: builds master_brand.json v2 for real sessions and for
// constructed edge cases, checks what JSON Schema cannot express, then validates every file against
// research/spark/schema/master_brand.v2.schema.json with Python jsonschema (draft 2020-12, format checks).
//
// Run from the onboarding/ folder:
//   ONBOARDING_DATA_DIR=$PWD/.data node --import ../research/spark/experiments/extract/ts-resolve.mjs --no-warnings \
//     ../research/spark/experiments/schema_v2_test.mts
// Optional: V2_OUT (where the files go; a scratch folder, never the repo), V2_PYTHON (a Python with jsonschema).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function safePath(rawPath: string): string {
  if (!rawPath || rawPath.includes("\0") || rawPath.split(/[\\/]/).includes("..")) {
    throw new Error(`Invalid path: ${rawPath}`);
  }
  const abs = path.resolve(rawPath);
  const dir = path.dirname(abs);
  const target = path.resolve(dir, path.basename(abs));
  const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
  if (target !== dir && !target.startsWith(prefix)) throw new Error(`Path escapes parent: ${rawPath}`);
  return target;
}

function safeChild(baseDir: string, rawName: string): string {
  const root = safePath(baseDir);
  const name = path.basename(rawName);
  if (!name || name === "." || name === "..") throw new Error(`Invalid filename: ${rawName}`);
  const target = path.resolve(root, name);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (!target.startsWith(prefix)) throw new Error(`Path escapes directory: ${target}`);
  return target;
}

// taxonomy.ts imports two .json files without an import attribute; Next.js allows that, plain Node does not
registerHooks({
  load(url, context, next) {
    if (url.startsWith("file:") && url.endsWith(".json")) {
      const target = path.resolve(fileURLToPath(url));
      const repoPrefix = REPO.endsWith(path.sep) ? REPO : REPO + path.sep;
      if (!target.startsWith(repoPrefix)) throw new Error(`JSON import escapes repo: ${target}`);
      return { format: "json", source: readFileSync(target), shortCircuit: true };
    }
    return next(url, context);
  },
});

const LIB = path.resolve(REPO, "onboarding/src/lib");
const SCRATCH = path.join(os.tmpdir(), "markedown-v2-lab");
const OUT = safePath(process.env.V2_OUT ?? path.join(SCRATCH, "out"));
const PYTHON = safePath(process.env.V2_PYTHON ?? path.join(SCRATCH, "schema-lab/.venv/bin/python"));
const SCHEMA = path.resolve(REPO, "research/spark/schema/master_brand.v2.schema.json");
const DATA = safePath(process.env.ONBOARDING_DATA_DIR ?? path.join(process.cwd(), ".data"));

const { buildMasterBrand } = await import(path.resolve(LIB, "master-brand.ts"));
const { toV2 } = await import(path.resolve(LIB, "master-brand-v2.ts"));
const { createSession } = await import(path.resolve(LIB, "store.ts"));
const { contrast } = await import(path.resolve(LIB, "color.ts"));

type Json = Record<string, any>;
const NS = "app.markedown";

// ------------------------------------------------------------------------------------ cases

/** The newest stored session of each kind, so the test keeps working when session ids change. */
function storedSessions(): { name: string; session: Json }[] {
  const dir = safeChild(DATA, "sessions");
  if (!existsSync(dir)) return [];
  const all = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(safeChild(dir, f), "utf8")) as Json).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  const kinds = (s: Json) => new Set<string>(s.files.map((f: Json) => f.kind ?? "pdf"));
  const only = (s: Json, kind: string) => s.files.length > 0 && [...kinds(s)].every((k) => k === kind);
  const specimen = (s: Json) => s.files.some((f: Json) => f.name === "example-document.pdf");
  // newest first; "richest" prefers the session with the most tokens, so a thin later run does not replace the full one
  const richest = [...all].sort((a, b) => b.tokens.length + b.rules.length - (a.tokens.length + a.rules.length));
  const fullWeb = richest.find((s) => only(s, "web") && s.tokens.length > 0);
  const picks: [string, (s: Json) => boolean][] = [
    ["specimen (example PDF, answered)", (s) => specimen(s) && s.step === "done"],
    ["web pages (brand portal + website, the richest session)", (s) => s === fullWeb],
    ["web pages (newest session)", (s) => only(s, "web") && s.tokens.length > 0 && s !== fullWeb],
    ["PDF-only brand (no guide, no answers)", (s) => only(s, "pdf") && !specimen(s) && s.tokens.length > 0 && s.files.length === 1],
    ["office files (PowerPoint + Word)", (s) => kinds(s).has("office") && s.files.length > 1],
    ["office file (PowerPoint template only)", (s) => only(s, "office") && s.files.length === 1],
    ["specimen with an open question", (s) => specimen(s) && s.questions.some((q: Json) => q.status === "open")],
    ["company and plan only (stored)", (s) => !!s.company && s.files.length === 0],
  ];
  return picks.flatMap(([name, test]) => {
    const session = all.find(test);
    return session ? [{ name, session }] : [];
  });
}

const colour = (pathName: string, value: string, extra: Json = {}): Json => ({ path: pathName, $type: "color", value, role: pathName.split(".")[1], context: "screen-light", status: "derived", confidence: 0.9, declared: false, score_breakdown: [], evidence: [], ...extra });
const font = (pathName: string, value: string, extra: Json = {}): Json => ({ path: pathName, $type: "fontFamily", value, role: pathName.split(".")[1], context: "screen-light", status: "derived", confidence: 0.9, declared: false, score_breakdown: [], evidence: [], ...extra });
const company = (name: string): Json => ({ name, summary: "", sector: "Other", family: "Other", category: "Other", confidence: 0, reason: "", research: { provider: "tavily", mode: "unavailable", sources: [] } });

/** Sessions that do not exist on disk: the corners the stored ones do not reach. */
function constructed(): { name: string; session: Json }[] {
  const make = (id: string, name: string | null, tokens: Json[]): Json => ({ ...createSession(), id, updated_at: "2026-11-28T12:00:00.000Z", ...(name ? { company: company(name) } : {}), tokens });
  return [
    { name: "edge: empty session, company name only", session: make("edge000000000001", "Leer & Söhne GmbH", []) },
    { name: "edge: nothing at all, not even a company", session: make("edge000000000002", null, []) },
    {
      name: "edge: no colour with a hue (black, white, greys)",
      session: make("edge000000000003", "Grau AG", [colour("color.text", "#111111", { declared: true, name: "Ink" }), colour("color.background", "#FFFFFF", { declared: true, name: "Paper" }), colour("color.mid-grey", "#8A8A8A", { declared: true, name: "Mid grey" }), font("font.body", "Courier Prime Mono")]),
    },
    {
      name: "edge: dark-page brand (light text on near-black)",
      session: make("edge000000000004", "Nachtwerk", [colour("color.background", "#0B0F14", { context: "screen-dark" }), colour("color.text", "#F2F4F7", { context: "screen-dark" }), colour("color.primary", "#7CFFB2", { context: "screen-dark", declared: true, name: "Signal mint" }), colour("color.accent", "#FF5C8A", { context: "screen-dark" }), font("font.heading", "Space Grotesk"), font("font.body", "Inter Sans")]),
    },
    {
      name: "edge: light primary that cannot carry white text, text colour only",
      session: make("edge000000000005", "Gelb & Co", [colour("color.primary", "#FFE600", { declared: true, name: "Yellow", status: "confirmed", confirmed_by: "onboarding user", confirmed_at: "2026-11-28T11:00:00.000Z" }), colour("color.text", "#3A3A3A")]),
    },
  ];
}

/**
 * Parts of v1 that need a measurement on disk (print values, a website's button, a typed scale in points, a guide's
 * voice) and that no stored session shows together. The v1 object is patched by hand; nothing here is a real brand.
 */
function everyV1Field(): { name: string; session: Json; patch: (v1: Json) => void } {
  const session: Json = {
    ...createSession(),
    id: "edge000000000006",
    updated_at: "2026-11-28T12:00:00.000Z",
    company: company("Voll GmbH"),
    tokens: [colour("color.primary", "#0A3D91", { declared: true, name: "Deep blue" }), colour("color.accent", "#E4572E", { declared: true, name: "Coral" }), colour("color.text", "#1B1B1B", { declared: true, name: "Ink" }), colour("color.background", "#FAF7F2", { declared: true, name: "Paper" }), colour("color.mint", "#2E9E5B", { declared: true, name: "Mint" }), colour("color.fog", "#F1F1EF", { declared: true, name: "Fog" }), font("font.heading", "Voll Serif", { status: "confirmed", confirmed_by: "onboarding user", confirmed_at: "2026-11-28T11:00:00.000Z" }), font("font.body", "Voll Sans")],
    voice: { tone_of_voice: ["plain", "warm"], target_audience: "Owners of small workshops", keywords: ["repair", "by hand"], sources: ["guide.pdf"] },
    files: [
      { id: "f_1", name: "voll.example", kind: "web", url: "https://voll.example/", bytes: 1, sha256: "0".repeat(64), pages: 1, uploaded_at: "2026-11-28T10:00:00.000Z", thumbs: [], labels: [{ page: 1, doc_type: "website", doc_type_label: "Website", confidence: 1, note: "" }], stats: { colors: 1, fonts: 1, declared: 0 }, favicon: "https://voll.example/favicon.ico", logo: { image: "f_1-logo.png", url: "https://voll.example/logo.avif", has_svg: false, how: "image inside the home link in the header", picked_by: "code", confidence: 0.6, tone: "light", background: "#0A3D91", clear_space: 0.5, candidates: 3 } },
      { id: "f_2", name: "guide.pdf", kind: "pdf", bytes: 1, sha256: "1".repeat(64), pages: 2, uploaded_at: "2026-11-28T10:00:00.000Z", thumbs: [], labels: [{ page: 1, doc_type: "brand-guideline", doc_type_label: "Brand guideline", confidence: 1, note: "" }], stats: { colors: 1, fonts: 1, declared: 1 }, logo: { image: "f_2-logo.png", has_svg: true, how: "top left on page 1, vector shapes, mark with its name in text beside it", picked_by: "model", confidence: 1, tone: "colour", background: "#FAF7F2", candidates: 2 } },
    ],
    rules: [
      { id: "guide-f_2-s1", statement: "Coral marks one thing per page.", rationale: "", scope: { doc_types: ["*"], medium: ["*"] }, severity: "advisory", check_kind: "human_first", check_spec: { type: "guide_statement", polarity: "do", topic: "colour", file_id: "f_2", source_name: "guide.pdf", sentences: [1] }, status: "candidate", prior: 0.5, posterior: 0.5, source: "onboarding", version: 0 },
      { id: "color-mint-value", statement: "Use #2E9E5B for mint.", rationale: "The owner chose it.", scope: { doc_types: ["*"], medium: ["*"] }, severity: "blocking", check_kind: "exact", check_spec: { type: "color_equals", token: "color.mint", expected: "#2E9E5B", banned: ["#2E9E5C"], tolerance_de00: 2 }, status: "flexible", prior: 0.5, posterior: 0.8, source: "onboarding", version: 1 },
    ],
  };
  return {
    name: "edge: every v1 field at once (print values, website button, pt scale, voice, two logos), v1 patched by hand",
    session,
    patch: (v1) => {
      const ob = v1.onboarding;
      v1.visuals.layout_preferences = { border_radius: "0.5rem", style_archetype: "something-else", density: "compact" };
      v1.visuals.typography.mono_font = "Voll Mono";
      v1.visuals.typography.scale = { h1: "30pt", h2: "18pt", body: "10pt" };
      Object.assign(ob.field_status, { "visuals.layout_preferences.border_radius": "css_variable", "visuals.typography.mono_font": "css_variable", "visuals.typography.scale.h1": "declared", "visuals.typography.scale.h2": "declared", "visuals.typography.scale.body": "declared", "visuals.layout_preferences.density": "confirmed" });
      ob.palette[0].print = { pantone: "2728 C", cmyk: "100/72/0/0", ral: "5002" };
      ob.palette[1].print = { spot_ink: "PANTONE 1505 C" };
      ob.palette[4].print = { cmyk: "not/four/numbers" };
      ob.type_scale = [{ role: "Display", font: "Voll Display", weight: 300, size: "30pt", line_height: "33pt" }, { role: "Heading 2", font: "Voll Serif", weight: 600, size: "18pt", line_height: "22pt" }, { role: "Heading 3", font: "Voll Serif", weight: 600, size: "14pt", line_height: "0pt" }, { role: "Body", font: "Voll Sans", weight: 400, size: "10pt", line_height: "14pt" }, { role: "Fine Print!", font: "Somebody Else", weight: 400, size: "7pt", line_height: "9pt" }];
      ob.typography_roles = { h1: { role: "Display", font: "Voll Display", weight: 300, size: "30pt", line_height: 1.1 }, h2: { role: "Heading 2", font: "Voll Serif", weight: 600, size: "18pt", line_height: 1.22 }, body: { role: "Body", font: "Voll Sans", weight: 400, size: "10pt", line_height: 1.4 } };
      ob.web_fonts = [{ family: "Voll Sans", weights: ["400", "700", "100 900"] }, { family: "Unrelated", weights: ["400"] }];
      ob.shape = { box_radius: "0.5rem", box_radii: [], button_radius: "pill", main_button: { fill: "#E4572E", text: "#FFFFFF", border: "#B23A17", seen: 4 } };
      ob.companions.border = { value: "#D9D4CB", status: "css_variable" };
      ob.dark = { background: "#101418", text: "#F5F5F5", primary: "#7FB0FF", border: "#2A3138", ring: "#FFFFFF", muted: "not-a-colour" };
      ob.vision = "Things that last.";
      v1.identity.tagline = "Made to be mended.";
      ob.field_status["identity.tagline"] = "declared";
    },
  };
}

// ------------------------------------------------------------------------------------ checks JSON Schema cannot express

const isTok = (n: unknown): n is Json => !!n && typeof n === "object" && "$value" in (n as Json);
const get = (tree: Json, p: string): unknown => p.split(".").reduce<any>((n, k) => (n && typeof n === "object" ? n[k] : undefined), tree);
function* walk(node: unknown, p = ""): Generator<[string, Json]> {
  if (isTok(node)) yield [p, node];
  else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) if (!k.startsWith("$")) yield* walk(v, p ? `${p}.${k}` : k);
}
const refs = (v: unknown): string[] => (typeof v === "string" ? (/^\{.+\}$/.test(v) ? [v.slice(1, -1)] : []) : v && typeof v === "object" ? Object.values(v).flatMap(refs) : []);
function resolve(p: string, trees: Json[]): { type: string; value: any } {
  const seen: string[] = [];
  for (;;) {
    if (seen.includes(p)) throw new Error(`cycle ${seen.join(" → ")} → ${p}`);
    seen.push(p);
    const node = trees.map((t) => get(t, p)).find(isTok);
    if (!node) throw new Error(`unresolved alias {${p}}`);
    if (typeof node.$value !== "string" || !node.$value.startsWith("{")) return { type: node.$type, value: node.$value };
    p = node.$value.slice(1, -1);
  }
}

/** Aliases, provenance, the flat block against the tree, and every contrast claim recomputed from the colours. */
function semanticProblems(doc: Json): { problems: string[]; aliases: number; claims: number; pairs: number } {
  const problems: string[] = [];
  const base = doc.tokens as Json;
  const contexts: [string, Json[]][] = [["base", [base]]];
  for (const [mode, m] of Object.entries(doc.modes as Record<string, Json>)) {
    if (!(m.default in m.contexts)) problems.push(`mode ${mode}: default "${m.default}" is not one of its contexts`);
    for (const [name, ctx] of Object.entries(m.contexts as Record<string, Json>)) contexts.push([`${mode}=${name}`, [ctx, base]]);
  }
  let aliases = 0;
  let claims = 0;
  for (const [label, trees] of contexts) {
    for (const [p, t] of walk(trees[0])) {
      for (const r of refs(t.$value)) {
        aliases++;
        try {
          const target = resolve(r, trees);
          if (typeof t.$value === "string" && target.type !== t.$type) problems.push(`${label}:${p} is ${t.$type} but points at a ${target.type}`);
        } catch (e) {
          problems.push(`${label}:${p}: ${(e as Error).message}`);
        }
      }
      const prov = t.$extensions?.[NS] as Json | undefined;
      if (!prov) {
        problems.push(`${label}:${p}: no provenance`);
        continue;
      }
      for (const f of prov.from ?? []) if (get(base, f) === undefined) problems.push(`${label}:${p}: from "${f}" does not exist`);
      if (prov.rule && !(prov.rule in doc.derivation_rules)) problems.push(`${label}:${p}: rule ${prov.rule} is not in derivation_rules`);
      for (const e of prov.evidence ?? []) if (!(Number(e.slice(3)) >= 1 && Number(e.slice(3)) <= doc.evidence_ref.rows)) problems.push(`${label}:${p}: evidence ${e} out of range`);
      if (prov.contrast) {
        claims++;
        try {
          const ratio = contrast(resolve(p, trees).value.hex, resolve(prov.contrast.against, trees).value.hex);
          if (Math.abs(ratio - prov.contrast.wcag) > 0.006) problems.push(`${label}:${p}: states ${prov.contrast.wcag}:1 against ${prov.contrast.against}, measured ${ratio.toFixed(3)}`);
          if (prov.contrast.passes_4_5 !== undefined && prov.contrast.passes_4_5 !== ratio >= 4.5) problems.push(`${label}:${p}: passes_4_5 is wrong (${ratio.toFixed(3)})`);
          if (prov.contrast.passes_3 !== undefined && prov.contrast.passes_3 !== ratio >= 3) problems.push(`${label}:${p}: passes_3 is wrong (${ratio.toFixed(3)})`);
        } catch (e) {
          problems.push(`${label}:${p}: contrast: ${(e as Error).message}`);
        }
      }
    }
  }
  // every component that sets text on a fill says how well it reads there, in the base tree
  let pairs = 0;
  const visit = (node: Json, p: string) => {
    if (isTok(node)) return;
    if (isTok(node.color) && isTok(node.background)) {
      pairs++;
      const claim = node.color.$extensions[NS].contrast;
      if (!claim) problems.push(`${p}: text on a fill without a stated contrast`);
      else if (claim.against !== `${p}.background`) problems.push(`${p}.color states its contrast against ${claim.against}, not its own background`);
    }
    for (const [k, v] of Object.entries(node)) if (!k.startsWith("$") && v && typeof v === "object") visit(v as Json, `${p}.${k}`);
  };
  visit(base.component as Json, "component");
  // the slide parts stand on the slide background
  for (const part of ["title", "heading", "body", "caption"]) {
    pairs++;
    const claim = (get(base, `component.slide.${part}.color`) as Json | undefined)?.$extensions[NS].contrast;
    if (claim?.against !== "component.slide.background") problems.push(`component.slide.${part}.color: no contrast against the slide background`);
  }
  // the quality block's pairs, in every theme
  const themes = (doc.modes.theme.contexts ?? {}) as Record<string, Json>;
  for (const row of doc.quality.contrast_pairs as Json[]) {
    const trees = [themes[row.theme] ?? {}, base];
    const [f, b] = [resolve(row.foreground, trees).value.hex, resolve(row.background, trees).value.hex];
    if (f !== row.fg_hex || b !== row.bg_hex) problems.push(`quality pair ${row.foreground}/${row.background} [${row.theme}]: hex values do not match the tokens`);
    if (row.pass !== contrast(f, b) >= row.min) problems.push(`quality pair ${row.foreground}/${row.background} [${row.theme}]: pass=${row.pass} but ${contrast(f, b).toFixed(3)} vs ${row.min}`);
  }
  // the flat block is the projection of the tree
  const hex = (p: string) => resolve(p, [base]).value.hex as string;
  const c = doc.visuals.colors;
  for (const [flat, token] of Object.entries({ primary: "primary", secondary: "secondary", accent: "accent", background: "background", surface: "surface", text_primary: "on-surface", text_secondary: "on-surface-variant", on_primary: "on-primary", on_secondary: "on-secondary", on_accent: "on-accent", outline: "outline", outline_variant: "outline-variant" })) {
    if (String(c[flat]).toUpperCase() !== hex(`color.role.${token}`)) problems.push(`flat colors.${flat} ${c[flat]} is not color.role.${token} ${hex(`color.role.${token}`)}`);
  }
  (c.chart as string[]).forEach((h, i) => h === hex(`color.chart.${i + 1}`) || problems.push(`flat chart[${i}] differs from color.chart.${i + 1}`));
  const t = doc.visuals.typography;
  for (const role of ["heading", "body", "mono"]) if (t[`${role}_font`] !== resolve(`font.family.${role}`, [base]).value[0]) problems.push(`flat ${role}_font is not the first entry of font.family.${role}`);
  for (const k of ["h1", "h2", "body"]) if (t.scale[k] !== `${resolve(`type.${k}`, [base]).value.fontSize.value}px`) problems.push(`flat scale.${k} is not type.${k}`);
  for (const f of doc.fonts as Json[]) for (const r of f.roles) if (JSON.stringify(resolve(`font.family.${r}`, [base]).value) !== JSON.stringify(f.stack)) problems.push(`fonts[${f.family}].stack is not font.family.${r}`);
  return { problems, aliases, claims, pairs };
}

/** v1 keys that v2 may change, and only with an entry in onboarding.v2_changes. */
function backwardProblems(v1: Json, v2: Json): string[] {
  const problems: string[] = [];
  const changed = new Set<string>((v2.onboarding.v2_changes as Json[]).map((x) => x.field));
  const visit = (a: unknown, b: unknown, p: string) => {
    if (["onboarding.note", "onboarding.field_status", "onboarding.derived"].includes(p)) return; // extended, checked below
    if (a && typeof a === "object" && !Array.isArray(a)) {
      for (const [k, v] of Object.entries(a)) {
        if (b === null || typeof b !== "object" || !(k in (b as Json))) problems.push(`v1 key ${p ? `${p}.` : ""}${k} is missing in v2`);
        else visit(v, (b as Json)[k], p ? `${p}.${k}` : k);
      }
    } else if (JSON.stringify(a) !== JSON.stringify(b) && !changed.has(p)) problems.push(`v1 value at ${p} changed (${JSON.stringify(a)} → ${JSON.stringify(b)}) without an entry in v2_changes`);
  };
  visit(v1, v2, "");
  for (const [k, v] of Object.entries((v1.onboarding?.field_status ?? {}) as Json)) if (v2.onboarding.field_status[k] !== v && !changed.has(k)) problems.push(`field_status.${k} changed without an entry in v2_changes`);
  for (const [k, v] of Object.entries((v1.onboarding?.derived ?? {}) as Json)) if (v2.onboarding.derived[k] !== v) problems.push(`onboarding.derived.${k} changed`);
  return problems;
}

// ------------------------------------------------------------------------------------ run

mkdirSync(OUT, { recursive: true });
const cases: { name: string; session: Json; patch?: (v1: Json) => void; strict?: boolean }[] = [...storedSessions(), ...constructed(), everyV1Field()];
const strictOf = cases.find((c) => c.name.startsWith("web pages")) ?? cases[0];
const rows: { name: string; file: string; compactFile: string; full: number; compact: number; min: number; minCompact: number; tokens: number; score: string; problems: string[]; notes: string }[] = [];

cases.push({ name: `${strictOf.name}, built from the strict v1 (no onboarding block)`, session: strictOf.session, strict: true });
let firstFull: Json | null = null;
for (const [i, c] of cases.entries()) {
  const v1 = await buildMasterBrand(c.session, { strict: !!c.strict });
  c.patch?.(v1);
  const before = JSON.stringify(v1);
  const full = toV2(v1, c.session) as Json;
  const compact = toV2(v1, c.session, { compact: true }) as Json;
  const problems: string[] = [];
  if (JSON.stringify(v1) !== before) problems.push("toV2 changed its input");
  if (JSON.stringify(toV2(v1, c.session)) !== JSON.stringify(full)) problems.push("toV2 is not deterministic");
  firstFull ??= full;
  const sem = semanticProblems(full);
  const semCompact = semanticProblems(compact);
  problems.push(...sem.problems, ...semCompact.problems.map((p) => `compact: ${p}`), ...backwardProblems(v1, full));
  if (JSON.stringify(compact).includes('"evidence":[')) problems.push("compact: still carries evidence lists");
  if (compact.tokens.color.ramp) problems.push("compact: still carries ramps");
  const file = safeChild(OUT, `case-${String(i + 1).padStart(2, "0")}.v2.json`);
  const compactFile = safeChild(OUT, `case-${String(i + 1).padStart(2, "0")}.v2.compact.json`);
  writeFileSync(file, JSON.stringify(full, null, 2) + "\n");
  writeFileSync(compactFile, JSON.stringify(compact, null, 2) + "\n");
  const failing = (full.quality.contrast_pairs as Json[]).filter((r) => !r.pass).length;
  rows.push({
    name: c.name,
    file,
    compactFile,
    full: Buffer.byteLength(JSON.stringify(full, null, 2)),
    compact: Buffer.byteLength(JSON.stringify(compact, null, 2)),
    tokens: full.quality.tokens.total,
    score: `${full.quality.score} ${full.quality.grade}`,
    problems,
    min: Buffer.byteLength(JSON.stringify(full)),
    minCompact: Buffer.byteLength(JSON.stringify(compact)),
    notes: `${sem.aliases} aliases, ${sem.claims} contrast claims, ${sem.pairs} component pairs, ${full.quality.contrast_pairs.length} quality pairs (${failing} reported as failing), ${full.onboarding.v2_changes.length} v1 fields filled or converted`,
  });
}

// The checks must be able to fail: each of these damages a copy of the first file in one place.
const damage: [string, "semantic" | "schema", (d: Json) => void][] = [
  ["an alias that points nowhere", "semantic", (d) => (d.tokens.color.role["on-primary"].$value = "{color.role.nothing}")],
  ["an alias cycle", "semantic", (d) => (d.tokens.color.role.background.$value = "{color.role.surface}", d.tokens.color.role.surface.$value = "{color.role.background}")],
  ["a contrast claim that passes when it does not", "semantic", (d) => ((d.tokens.color.role["on-primary"].$value = d.tokens.color.role.primary.$value), 0)],
  ["a component text colour without a stated contrast", "semantic", (d) => delete d.tokens.component.card.color.$extensions[NS].contrast],
  ["a quality pair with a wrong verdict", "semantic", (d) => (d.quality.contrast_pairs[0].pass = !d.quality.contrast_pairs[0].pass)],
  ["a flat colour that differs from its token", "semantic", (d) => (d.visuals.colors.primary = "#123456")],
  ["a `from` path that does not exist", "semantic", (d) => (d.tokens.color.role["on-primary"].$extensions[NS].from = ["color.role.gone"])],
  ["a rule id missing from derivation_rules", "semantic", (d) => delete d.derivation_rules[d.tokens.color.role["on-primary"].$extensions[NS].rule]],
  ["a null flat colour", "schema", (d) => (d.visuals.colors.secondary = null)],
  ["pt in the flat scale", "schema", (d) => (d.visuals.typography.scale.body = "11pt")],
  ["a token without provenance", "schema", (d) => delete d.tokens.color.role.primary.$extensions],
  ["a derived token without a rule", "schema", (d) => delete d.tokens.color.role["on-primary"].$extensions[NS].rule],
  ["a v1 status in a token's status field", "schema", (d) => (d.tokens.color.role.primary.$extensions[NS].status = "css_variable")],
  ["a hex string as a DTCG colour", "schema", (d) => (d.tokens.color.chart["1"].$value = "#004FE1")],
  ["typography without letterSpacing", "schema", (d) => delete d.tokens.type.body.$value.letterSpacing],
  ["a missing required role", "schema", (d) => delete d.tokens.color.role["on-surface-variant"]],
  ["an unknown rule check type", "schema", (d) => (d.rules[0].check.type = "guide_statement")],
  ["an unknown archetype", "schema", (d) => (d.visuals.layout_preferences.style_archetype = "brutalist")],
];
const mutants = damage.map(([what, kind, fn], i) => {
  const d = JSON.parse(JSON.stringify(firstFull)) as Json;
  fn(d);
  const file = safeChild(OUT, `mutant-${String(i + 1).padStart(2, "0")}.json`);
  writeFileSync(file, JSON.stringify(d));
  let caught = false;
  if (kind === "semantic") {
    try {
      caught = semanticProblems(d).problems.length > 0;
    } catch {
      caught = true; // a file so broken that a check cannot even walk it
    }
  }
  return { what, kind, file, caught };
});

// JSON Schema, draft 2020-12 with format checks, in one Python process for all files
const VALIDATE = `
import json, sys
from jsonschema import Draft202012Validator, FormatChecker
schema = json.load(open(sys.argv[1]))
Draft202012Validator.check_schema(schema)
v = Draft202012Validator(schema, format_checker=FormatChecker())
out = {}
for f in sys.argv[2:]:
    errs = sorted(v.iter_errors(json.load(open(f))), key=lambda e: list(map(str, e.absolute_path)))
    out[f] = ["/".join(map(str, e.absolute_path)) + " :: " + e.message[:160] for e in errs[:12]]
print(json.dumps(out))
`;
let schemaErrors: Record<string, string[]> | null = null;
if (existsSync(PYTHON)) {
  const run = spawnSync(PYTHON, ["-I", "-c", VALIDATE, SCHEMA, ...rows.flatMap((r) => [r.file, r.compactFile]), ...mutants.map((m) => m.file)], { encoding: "utf8", maxBuffer: 1 << 26 });
  if (run.status === 0) schemaErrors = JSON.parse(run.stdout);
  else console.error("schema validation did not run:", run.stderr.slice(0, 2000));
} else console.error(`no Python with jsonschema at ${PYTHON}: set V2_PYTHON. Schema validation skipped.`);

let failed = 0;
for (const r of rows) {
  const schema = schemaErrors ? [...schemaErrors[r.file], ...schemaErrors[r.compactFile].map((e) => `compact: ${e}`)] : ["schema validation skipped"];
  const ok = !schema.length && !r.problems.length;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${r.name}`);
  console.log(`      schema ${schemaErrors ? (schema.length ? `${schema.length} error(s)` : "0 errors (full and compact)") : "skipped"}; ${r.notes}`);
  console.log(`      ${r.tokens} tokens, score ${r.score}; full ${(r.min / 1024).toFixed(1)} KB minified (${(r.full / 1024).toFixed(1)} KB indented), compact ${(r.minCompact / 1024).toFixed(1)} KB minified (${(r.compact / 1024).toFixed(1)} KB indented)`);
  for (const p of [...schema, ...r.problems].slice(0, 15)) console.log(`      - ${p}`);
}
for (const m of mutants) if (m.kind === "schema") m.caught = !!schemaErrors && schemaErrors[m.file].length > 0;
const missed = mutants.filter((m) => !m.caught);
console.log(`\nnegative tests: ${mutants.length - missed.length} of ${mutants.length} deliberate faults caught (${mutants.filter((m) => m.kind === "semantic").length} by the checks here, ${mutants.filter((m) => m.kind === "schema").length} by the schema)`);
for (const m of missed) console.log(`      - NOT caught: ${m.what} (${m.kind})`);
console.log(`${rows.length - failed} of ${rows.length} cases pass. Files: ${OUT}`);
process.exit(failed || missed.length ? 1 : 0);
