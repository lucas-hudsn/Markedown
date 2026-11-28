// master_brand.json and design-systems/<doc>.json → DESIGN.md. What the official format requires (keys, units,
// references, section order) and what onboarding promises (no derived or fallback value becomes a token).
// Runs on the committed example outputs and on small hand-made inputs. No model, no network.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { brandDesignMd, buildDesignMd, documentDesignMd, type DesignSystemJson, type MasterBrandJson } from "@/lib/design-md";

const examples = path.join(import.meta.dirname, "..", "..", "local-examples");
const brands = ["telli", "deutsche-bahn", "zalando"].filter((b) => fs.existsSync(path.join(examples, b, "output", "master_brand.json")));
const readJson = <T>(...p: string[]) => JSON.parse(fs.readFileSync(path.join(examples, ...p), "utf8")) as T;
const masterOf = (b: string) => readJson<MasterBrandJson>(b, "output", "master_brand.json");
const docsOf = (b: string) => {
  const dir = path.join(examples, b, "output", "design-systems");
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "index.json").map((f) => readJson<DesignSystemJson>(b, "output", "design-systems", f)) : [];
};

// ------------------------------------------------------------------------------- reading what was written

/** The front matter as flat dotted paths → scalar text (enough for the block YAML the converter writes). */
function tokens(md: string): Map<string, string> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(md);
  assert.ok(m, "front matter at the very top");
  const out = new Map<string, string>();
  const stack: { indent: number; key: string }[] = [];
  for (const line of m[1].split("\n")) {
    const kv = /^( *)(?:- )?("[^"]+"|[^:\s][^:]*):(?: (.*))?$/.exec(line);
    if (!kv) continue;
    const indent = kv[1].length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const k = kv[2].replace(/^"|"$/g, "");
    if (kv[3] === undefined) stack.push({ indent, key: k });
    else out.set([...stack.map((s) => s.key), k].join("."), kv[3].replace(/^"|"$/g, ""));
  }
  return out;
}
const headings = (md: string) => [...md.matchAll(/^## (.+)$/gm)].map((x) => x[1]);
const sectionText = (md: string, title: string) => md.split(`## ${title}\n`)[1]?.split(/\n## /)[0] ?? "";

const SCHEMA_KEYS = new Set(["version", "name", "description", "omitted", "colors", "typography", "rounded", "spacing", "motion", "components"]);
const SPEC_ORDER = ["Overview", "Colors", "Typography", "Layout", "Elevation & Depth", "Shapes", "Motion & Micro-interaction", "Voice & Content Strategy", "Components", "Do's and Don'ts"];

function assertSpecShape(md: string, label: string) {
  const t = tokens(md);
  assert.equal(t.get("version"), "alpha", `${label}: version`);
  for (const k of t.keys()) assert.ok(SCHEMA_KEYS.has(k.split(".")[0]), `${label}: ${k} is not a DESIGN.md key`);
  for (const [k, v] of t) {
    if (/^(typography\.[^.]+\.(fontSize|letterSpacing)|rounded\.|spacing\.(?!columns))/.test(k)) assert.match(v, /^-?\d+(\.\d+)?(px|em|rem)$/, `${label}: ${k} = ${v}`);
    if (k.startsWith("colors.")) assert.match(v, /^#[0-9A-F]{6}$/, `${label}: ${k} = ${v}`);
    if (k.startsWith("components.")) {
      const ref = /^\{(.+)\}$/.exec(v)?.[1];
      if (ref?.startsWith("typography.")) assert.ok([...t.keys()].some((x) => x.startsWith(`${ref}.`)), `${label}: ${k} → {${ref}} is defined`);
      else if (ref) assert.ok(t.has(ref), `${label}: ${k} → {${ref}} is defined`);
    }
  }
  assert.ok(t.has("colors.primary") || md.includes("Primary:"), `${label}: a primary token, or a Known Gap saying why not`);
  const known = headings(md).filter((h) => SPEC_ORDER.includes(h));
  assert.deepEqual(known, [...known].sort((a, b) => SPEC_ORDER.indexOf(a) - SPEC_ORDER.indexOf(b)), `${label}: sections in spec order`);
  assert.equal(new Set(headings(md)).size, headings(md).length, `${label}: no section twice`);
}

// ------------------------------------------------------------------------------- the committed examples

test("every example brand and document converts to a DESIGN.md of the official shape", () => {
  assert.ok(brands.length, "at least one example output is committed");
  for (const b of brands) {
    const master = masterOf(b);
    assertSpecShape(brandDesignMd(master), `${b}/DESIGN.md`);
    for (const ds of docsOf(b)) assertSpecShape(documentDesignMd(ds, master), `${b}/${ds.document.id}/DESIGN.md`);
  }
});

test("the end of onboarding writes one DESIGN.md for the brand and one per planned document", () => {
  const b = brands[0];
  const docs = Object.fromEntries(docsOf(b).map((d) => [d.document.id, d]));
  const out = buildDesignMd(masterOf(b), { documents: docs });
  assert.equal(out.brand, brandDesignMd(masterOf(b)));
  assert.deepEqual(Object.keys(out.documents).sort(), Object.keys(docs).sort());
  assert.deepEqual(buildDesignMd(masterOf(b), null).documents, {});
});

test("a derived value is never a token; it is named under Known Gaps", () => {
  for (const b of brands) {
    const master = masterOf(b);
    const md = brandDesignMd(master);
    const t = tokens(md);
    const fs_ = master.onboarding?.field_status ?? {};
    for (const [field, status] of Object.entries(fs_)) {
      if (status !== "derived" || !field.startsWith("visuals.colors.")) continue;
      const value = master.visuals!.colors![field.split(".").pop()!]!;
      const asToken = [...t.entries()].filter(([k, v]) => k.startsWith("colors.") && v === value.toUpperCase());
      // the same hex may also be a real brand colour under another role; it must not appear *because of* this field
      const roleName = { secondary: "secondary", accent: "tertiary", surface: "surface", text_secondary: "on-surface-variant" }[field.split(".").pop()!];
      assert.ok(!asToken.some(([k]) => k === `colors.${roleName}`), `${b}: derived ${field} is not exported as ${roleName}`);
      assert.match(sectionText(md, "Known Gaps"), new RegExp(value), `${b}: ${field} is listed as a gap`);
    }
  }
});

test("telli: a secondary assumed from palette order keeps its own name; pt-free px sizes; the owner's rejection is a Don't", { skip: !brands.includes("telli") }, () => {
  const md = brandDesignMd(masterOf("telli"));
  const t = tokens(md);
  assert.equal(t.get("colors.secondary"), undefined);
  assert.equal(t.get("colors.medium-blue"), "#2C72F5");
  assert.equal(t.get("components.button-primary.backgroundColor"), "{colors.primary}");
  assert.equal(t.get("typography.display-lg.fontFamily"), "Tiempos Text");
  assert.match(sectionText(md, "Do's and Don'ts"), /Don't set text in Arial/);
  // the website's dark set is a stylesheet default, not exported
  assert.ok(![...t.values()].includes("#020618"));
});

test("a print document: pt and mm become px at 96 dpi, the source units stay in the prose", () => {
  const ds = docsOf(brands[0]).find((d) => d.typography.unit === "pt" && d.document.page?.unit === "mm");
  assert.ok(ds, "an example print document");
  const md = documentDesignMd(ds!, masterOf(brands[0]));
  const t = tokens(md);
  const body = ds!.typography.roles.body;
  assert.equal(t.get("typography.body-md.fontSize"), `${+((parseFloat(body.size) * 4) / 3).toFixed(2)}px`);
  assert.equal(t.get("spacing.page-margin-left"), `${+((ds!.document.page!.margins!.left * 96) / 25.4).toFixed(1)}px`);
  assert.match(sectionText(md, "Layout"), new RegExp(`left ${ds!.document.page!.margins!.left} mm`));
  assert.match(sectionText(md, "Typography"), new RegExp(`\\(${body.size}\\)`));
});

// ------------------------------------------------------------------------------- hand-made edge cases

const bare = (patch: Partial<MasterBrandJson["onboarding"]> = {}, colors: Record<string, string | null> = {}, status: Record<string, string> = {}): MasterBrandJson => ({
  brand_id: "example",
  identity: { name: "Example" },
  visuals: { colors: { primary: null, ...colors }, typography: {}, assets: { logo_light: "/api/file?sessionId=abc&name=x.png" }, layout_preferences: {} },
  onboarding: { field_status: status, ...patch },
});

test("no primary in the sources: no invented one, the gap says so, nothing else breaks", () => {
  const md = brandDesignMd(bare());
  assert.equal(tokens(md).get("colors.primary"), undefined);
  assert.match(sectionText(md, "Known Gaps"), /Primary: not found/);
  assert.ok(!md.includes("sessionId"), "a session-local logo link is not written");
  assertSpecShape(md, "bare");
});

test("an unconfirmed leading value is a token and is flagged; a button under 4.5:1 is not a component", () => {
  const md = brandDesignMd(
    bare({ shape: { main_button: { fill: "#FFDD00", text: "#FFFFFF", seen: 4 } } }, { primary: "#FFDD00", text_primary: "#222222" }, { "visuals.colors.primary": "open_question", "visuals.colors.text_primary": "declared" }),
  );
  const t = tokens(md);
  assert.equal(t.get("colors.primary"), "#FFDD00");
  assert.match(sectionText(md, "Colors"), /the sources disagree/);
  assert.equal(t.get("components.button-primary.backgroundColor"), undefined);
  assert.match(sectionText(md, "Known Gaps"), /Main button: #FFFFFF on #FFDD00 is 1\.\d+:1/);
});

test("strings with quotes and colons stay valid YAML", () => {
  const md = brandDesignMd({ ...bare(), identity: { name: 'Ex: "Quoted" & Co' } });
  assert.equal(tokens(md).get("name"), String.raw`Ex: \"Quoted\" & Co`);
  assert.match(md, /^name: "Ex: \\"Quoted\\" & Co"$/m);
});
