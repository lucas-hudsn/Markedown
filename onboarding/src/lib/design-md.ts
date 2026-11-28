// master_brand.json and design-systems/<doc>.json → DESIGN.md (google-labs-code/design.md, version "alpha").
//
// A DESIGN.md is YAML tokens (normative values) plus Markdown prose (why and how). The tokens are what an agent
// will apply without asking, so only values the brand's sources give go into the YAML:
//   - in:   confirmed, declared, measured, flexible, css_variable, and open_question (the leading value, flagged in
//           prose and under Known Gaps); in a document file also values marked "computed" (on-colours, white paper)
//   - name: a colour whose role is only assumed from palette order goes in under the brand's own name, not a role
//   - out:  derived, fallback, default and not_found values. They are listed under "## Known Gaps", never invented.
// Sizes: the spec allows px, em and rem only. pt and mm are written in px at 96 dpi (1 pt = 4/3 px, 1 mm = 96/25.4
// px), which is what CSS means by them, and the source value stays in the prose.
// Sections follow the spec order; "Known Gaps" is an extra section at the end (unknown sections are allowed).
//
// Pure: no I/O, no clock, no model. Every brand fact comes from the input JSON.

import { contrast } from "./color";

// ------------------------------------------------------------------------------- input shapes (what the files hold)

type Status = string;
type PaletteEntry = { token: string; name: string | null; value: string; status?: Status; print?: Record<string, string> };
type TypeRow = { role: string; font: string; weight: number | null; size: string; line_height: string | number | null };
type Rule = { statement: string; about?: string | null; kind?: string | null; source?: string | null };

export type MasterBrandJson = {
  brand_id?: string;
  source_url?: string | null;
  updated_at?: string;
  identity?: { name?: string | null; tagline?: string | null; mission?: string | null; target_audience?: string | null; tone_of_voice?: string[]; keywords?: string[] };
  visuals?: {
    colors?: Record<string, string | null>;
    typography?: { heading_font?: string | null; body_font?: string | null; mono_font?: string | null; scale?: Record<string, string | null> };
    assets?: { logo_light?: string | null; logo_dark?: string | null; favicon?: string | null };
    layout_preferences?: { border_radius?: string | null };
  };
  learned_preferences?: Record<string, string[] | undefined>;
  onboarding?: {
    summary?: string | null;
    vision?: string | null;
    values?: string | null;
    purpose?: string | null;
    sector?: { sector?: string; family?: string; category?: string } | null;
    palette?: PaletteEntry[];
    type_scale?: TypeRow[] | null;
    web_fonts?: { family: string; weights: string[] }[] | null;
    field_status?: Record<string, Status>;
    derived?: Record<string, string>;
    companions?: {
      on_primary?: { value: string; ratio: number; passes_aa: boolean } | null;
      on_secondary?: { value: string; ratio: number; passes_aa: boolean } | null;
      on_accent?: { value: string; ratio: number; passes_aa: boolean } | null;
      border?: { value: string; status: Status } | null;
      contrast?: { pair: string; ratio: number; passes_aa: boolean }[];
    };
    shape?: { box_radius?: string | null; box_radii?: { radius: string; boxes: number }[]; button_radius?: string | null; main_button?: { fill: string | null; text: string | null; seen: number } | null } | null;
    dark?: Record<string, string> | null;
    avoid?: { colors: string[]; fonts: string[] };
    rule_candidates?: Rule[];
    voice_candidates?: { kind: string; words: string[]; quote: string; source: string }[];
    spacing_hints?: { source: string; base_unit: string }[];
    source_notes?: string[];
    open_question_details?: { token: string; question: string; options: string[] }[];
    parked_questions?: { token: string; question: string; options: string[] }[];
  };
};

type DsColor = { value: string; token: string | null; name: string | null; status: Status };
type DsBlockColor = { role: string; token: string | null; value: string; computed?: string };
export type DesignSystemJson = {
  brand?: { id?: string; name?: string | null };
  document: {
    id: string;
    label: string;
    why?: string;
    archetype?: { id: string; label: string };
    medium?: string;
    page?: { format?: string; width?: number; height?: number | null; unit?: string; orientation?: string; margins?: Record<string, number>; columns?: number };
    priced?: boolean;
    has_example?: boolean;
  };
  colors: Record<string, DsColor>;
  palette?: PaletteEntry[];
  logo?: { on_light?: { source: string } | null; on_dark?: { source: string } | null; position?: string | null } | null;
  typography: { unit: string; body_size: string; roles: Record<string, { font: string; size: string; weight: number; line_height: number; source: string }> };
  blocks: { id: string; label: string; required: boolean; holds: string[]; type_role: string; colors: Record<string, DsBlockColor>; contrast: { pair: string; ratio: number; needs: number; passes: boolean }[] }[];
  rules?: { brand?: { statement: string }[]; avoid?: { colors: string[]; fonts: string[] }; format_guidance?: string[] };
  examples?: { source: string; drift: { what: string; expected: string; found: string }[] }[];
  status?: { ready?: boolean; open_questions?: string[]; notes?: string[] };
};

// ------------------------------------------------------------------------------- small helpers

/** Statuses whose value is the brand's and may become a token. */
const TOKEN_STATUSES = new Set(["confirmed", "declared", "measured", "flexible", "css_variable", "open_question"]);
const trusted = (s: Status | undefined) => !!s && TOKEN_STATUSES.has(s);

const STATUS_WORDS: Record<string, string> = {
  confirmed: "confirmed by the owner",
  declared: "stated in the brand's sources",
  measured: "measured in the brand's files",
  flexible: "the owner said either candidate is fine",
  css_variable: "named in the website's stylesheet",
  open_question: "the sources disagree; this is the leading value, not confirmed",
  palette_order: "a brand colour; its role is assumed from its place in the palette",
  website_headline: "the website's main headline",
  picked_by_model: "picked by a local vision model, not confirmed",
  guide_text: "copied from the brand guide's text, not confirmed",
  brand_scan: "read by a website scan only, not confirmed",
  derived: "derived by a fixed rule, not seen in the sources",
  not_found: "not found in the sources",
};
const says = (s: Status | undefined) => (s ? (STATUS_WORDS[s] ?? s) : "no status");

const num = (n: number, digits = 2) => String(+n.toFixed(digits));
const key = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** A size as a spec Dimension (px, em, rem). pt becomes px at 96 dpi. null if it is not a size. */
function dimension(size: string | null | undefined): { value: string; px: number | null; from: string | null } | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(px|pt|rem|em)\s*$/i.exec(size ?? "");
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  if (unit === "pt") return { value: `${num((n * 4) / 3)}px`, px: (n * 4) / 3, from: `${num(n)}pt` };
  return { value: `${num(n)}${unit}`, px: unit === "px" ? n : null, from: null };
}
const mmToPx = (mm: number) => `${num((mm * 96) / 25.4, 1)}px`;
const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{3,8}$/i.test(s);
/** Only links that work outside the onboarding app; a session-local /api/file link does not. */
const absolute = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : null);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const colorLine = (x: ColorToken) => bullet(`**\`${x.name}\`** ${x.value}${x.label ? ` (${x.label})` : ""}: ${x.why}.`);
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toUpperCase() === b.toUpperCase();

// ------------------------------------------------------------------------------- YAML (a small, safe emitter)

type Yaml = string | number | boolean | null | Yaml[] | { [k: string]: Yaml | undefined };

function yamlKey(k: string) {
  return /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(k) ? k : JSON.stringify(k);
}
function yamlScalar(v: string | number | boolean | null) {
  if (v === null) return "null";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v); // a JSON string is a valid double-quoted YAML scalar
}
function yaml(v: Yaml, indent = 0): string[] {
  const pad = "  ".repeat(indent);
  const out: string[] = [];
  if (Array.isArray(v)) {
    for (const item of v) {
      if (item !== null && typeof item === "object") {
        const [first, ...rest] = yaml(item, indent + 1);
        out.push(`${pad}- ${first.trimStart()}`, ...rest);
      } else out.push(`${pad}- ${yamlScalar(item)}`);
    }
    return out;
  }
  if (v !== null && typeof v === "object") {
    for (const [k, val] of Object.entries(v)) {
      if (val === undefined) continue;
      if (val !== null && typeof val === "object" && (Array.isArray(val) ? val.length : Object.keys(val).length)) out.push(`${pad}${yamlKey(k)}:`, ...yaml(val, indent + 1));
      else if (val !== null && typeof val === "object") continue; // empty map or list: leave the key out
      else out.push(`${pad}${yamlKey(k)}: ${yamlScalar(val)}`);
    }
    return out;
  }
  return [`${pad}${yamlScalar(v)}`];
}

const frontMatter = (tokens: Record<string, Yaml | undefined>) => ["---", ...yaml(tokens as Yaml), "---"].join("\n");

// ------------------------------------------------------------------------------- shared pieces

type ColorToken = { name: string; value: string; label: string | null; why: string };

class Colors {
  list: ColorToken[] = [];
  add(name: string, value: string | null | undefined, label: string | null, why: string) {
    if (!isHex(value) || this.list.some((c) => c.name === name)) return false;
    this.list.push({ name, value: value.toUpperCase(), label, why });
    return true;
  }
  has(name: string) {
    return this.list.some((c) => c.name === name);
  }
  /** The token that holds this value: the preferred name first, else any. */
  find(value: string, prefer?: string) {
    return this.list.find((c) => c.name === prefer && same(c.value, value)) ?? this.list.find((c) => same(c.value, value));
  }
  yaml() {
    return Object.fromEntries(this.list.map((c) => [c.name, c.value]));
  }
}

type TypeToken = { name: string; fontFamily?: string; fontSize?: string; fontWeight?: number; lineHeight?: number; why: string };
const typeYaml = (list: TypeToken[]) =>
  Object.fromEntries(list.map((t) => [t.name, { fontFamily: t.fontFamily, fontSize: t.fontSize, fontWeight: t.fontWeight, lineHeight: t.lineHeight }]));

/** A type-scale role name ("Heading 2", "Body large", "Eyebrow") → a spec typography level. */
function levelName(role: string): string | null {
  const r = role.trim().toLowerCase();
  const table: [RegExp, string][] = [
    [/^(heading|headline|h) ?1$|^display( ?1| large| l| xl)?$|^title$/, "display-lg"],
    [/^(heading|headline|h) ?2$/, "headline-lg"],
    [/^(heading|headline|h) ?3$/, "headline-md"],
    [/^(heading|headline|h) ?4$/, "headline-sm"],
    [/^(heading|headline|h) ?5$/, "title-md"],
    [/^(heading|headline|h) ?6$/, "title-sm"],
    [/^(body|text) ?(large|lg|l)$|^lead$|^intro$/, "body-lg"],
    [/^body( ?(text|copy|regular|default|medium|md|m|1))?$|^paragraph$/, "body-md"],
    [/^(body|text) ?(small|sm|s)$|^small$/, "body-sm"],
    [/^(eyebrow|overline)$/, "label-sm"],
    [/^(label|caption)$/, "label-md"],
  ];
  return table.find(([re]) => re.test(r))?.[1] ?? null;
}

/** Corner radii the brand's website gives: boxes (`md`) and buttons (`button`, or `full` for pills). */
function roundedTokens(master: MasterBrandJson | undefined) {
  const out: { name: string; value: string; why: string }[] = [];
  const fs = master?.onboarding?.field_status ?? {};
  const radius = master?.visuals?.layout_preferences?.border_radius;
  const radiusStatus = fs["visuals.layout_preferences.border_radius"];
  const d = trusted(radiusStatus) ? dimension(radius) : null;
  if (d) out.push({ name: "md", value: d.value, why: `boxes and cards; ${says(radiusStatus)}` });
  const button = master?.onboarding?.shape?.button_radius;
  if (button === "pill") out.push({ name: "full", value: "9999px", why: "buttons are pills on the website (measured)" });
  else {
    const b = dimension(button);
    if (b) out.push({ name: "button", value: b.value, why: "buttons on the website (measured)" });
  }
  return out;
}

const bullet = (s: string) => `- ${s}`;
const section = (title: string, lines: unknown[]) => {
  const body = lines.filter((l): l is string => typeof l === "string");
  return body.length ? [`## ${title}`, "", ...body, ""] : [];
};

// ------------------------------------------------------------------------------- brand → DESIGN.md

export function brandDesignMd(master: MasterBrandJson): string {
  const id = master.identity ?? {};
  const vis = master.visuals ?? {};
  const ob = master.onboarding ?? {};
  const fs = ob.field_status ?? {};
  const c = vis.colors ?? {};
  const t = vis.typography ?? {};
  const palette = ob.palette ?? [];
  const name = id.name ?? master.brand_id ?? "Unnamed brand";
  const gaps: string[] = [];
  const nameOf = (value: string) => palette.find((p) => same(p.value, value))?.name ?? null;

  // ---- colours
  const colors = new Colors();
  const role = (field: string, yamlName: string, what: string) => {
    const value = c[field];
    const status = fs[`visuals.colors.${field}`];
    if (!value) {
      gaps.push(`${what}: ${says(status ?? "not_found")}.`);
      return false;
    }
    if (status === "palette_order") {
      const own = palette.find((p) => same(p.value, value));
      const custom = own ? key(own.token.replace(/^color\./, "")) : null;
      if (custom && !colors.has(custom)) colors.add(custom, value, own?.name ?? null, `listed in the palette; it would be the ${what.toLowerCase()} by its place in the palette, which nobody has confirmed`);
      gaps.push(`${what}: no colour is named as such. ${value} is ${says(status)}, so it is exported under its own name, not as \`${yamlName}\`.`);
      return false;
    }
    if (!trusted(status)) {
      gaps.push(`${what}: ${value} is ${says(status)}${ob.derived?.[`visuals.colors.${field}`] ? ` (${ob.derived[`visuals.colors.${field}`]})` : ""}. Not exported as a token.`);
      return false;
    }
    return colors.add(yamlName, value, nameOf(value), says(status));
  };
  const onColor = (base: string, pair: { value: string; ratio: number; passes_aa: boolean } | null | undefined) => {
    if (!colors.has(base) || !pair) return;
    if (pair.passes_aa) colors.add(`on-${base}`, pair.value, nameOf(pair.value), `text on ${base}: computed, the best of the brand's own text and paper colours (${num(pair.ratio)}:1)`);
    else gaps.push(`Text on ${base}: the best available colour reaches only ${num(pair.ratio)}:1, under WCAG AA 4.5:1. No \`on-${base}\` token; use ${base} for large text or shapes only.`);
  };
  role("primary", "primary", "Primary");
  onColor("primary", ob.companions?.on_primary);
  role("secondary", "secondary", "Secondary");
  onColor("secondary", ob.companions?.on_secondary);
  role("accent", "tertiary", "Accent");
  onColor("tertiary", ob.companions?.on_accent);
  role("background", "background", "Background");
  role("surface", "surface", "Surface");
  if (role("text_primary", "on-background", "Text")) colors.add("on-surface", c.text_primary, nameOf(c.text_primary!), "the same text colour, on surfaces");
  role("text_secondary", "on-surface-variant", "Secondary text");
  const border = ob.companions?.border;
  if (border && trusted(border.status)) colors.add("outline", border.value, nameOf(border.value), `rules and frames; ${says(border.status)}`);
  // the rest of the palette under the brand's own names
  for (const p of palette) {
    if (p.status === "derived" || colors.find(p.value)) continue;
    const n = key(p.token.replace(/^color\./, ""));
    if (n) colors.add(n, p.value, p.name, says(p.status ?? "declared"));
  }

  // ---- typography
  const type: TypeToken[] = [];
  const fontStatus = (font: string) =>
    same(font, t.heading_font) ? fs["visuals.typography.heading_font"] : same(font, t.body_font) ? fs["visuals.typography.body_font"] : "declared";
  let converted = false;
  if (ob.type_scale?.length) {
    for (const row of ob.type_scale) {
      const d = dimension(row.size);
      const line = typeof row.line_height === "number" ? row.line_height : dimension(row.line_height ?? "");
      const ratio = typeof line === "number" ? line : line && d && line.px !== null && d.px ? line.px / d.px : null;
      let n = levelName(row.role) ?? key(row.role);
      if (type.some((x) => x.name === n)) n = key(row.role);
      if (!n || type.some((x) => x.name === n)) continue;
      converted ||= !!d?.from;
      type.push({ name: n, fontFamily: row.font || undefined, fontSize: d?.value, fontWeight: row.weight ?? undefined, lineHeight: ratio ? +ratio.toFixed(3) : undefined, why: `“${row.role}” in the brand's type scale${d?.from ? ` (${d.from})` : ""}` });
    }
  } else {
    const level = (n: string, font: string | null | undefined, fontField: string, size: string | null | undefined, sizeField: string, what: string) => {
      const f = trusted(fs[fontField]) ? font : null;
      const d = trusted(fs[sizeField]) ? dimension(size) : null;
      if (!f && !d) return gaps.push(`${what}: no typeface or size in the sources.`);
      converted ||= !!d?.from;
      type.push({ name: n, fontFamily: f ?? undefined, fontSize: d?.value, why: `${what}; typeface ${says(fs[fontField])}, size ${says(fs[sizeField])}${d?.from ? ` (${d.from})` : ""}` });
    };
    level("display-lg", t.heading_font, "visuals.typography.heading_font", t.scale?.h1, "visuals.typography.scale.h1", "Top heading");
    level("headline-lg", t.heading_font, "visuals.typography.heading_font", t.scale?.h2, "visuals.typography.scale.h2", "Second heading");
    level("body-md", t.body_font, "visuals.typography.body_font", t.scale?.body, "visuals.typography.scale.body", "Body text");
  }
  if (t.mono_font && trusted(fs["visuals.typography.mono_font"])) type.push({ name: "mono", fontFamily: t.mono_font, why: `code and figures; ${says(fs["visuals.typography.mono_font"])}` });

  // ---- shapes and components
  const rounded = roundedTokens(master);
  const components: Record<string, Yaml> = {};
  const btn = ob.shape?.main_button;
  if (btn && isHex(btn.fill) && isHex(btn.text)) {
    const ratio = contrast(btn.fill, btn.text);
    const ref = (value: string, prefer: string) => {
      const tok = colors.find(value, prefer);
      return tok ? `{colors.${tok.name}}` : value.toUpperCase();
    };
    if (ratio >= 4.5) {
      const r = rounded.find((x) => x.name === "button" || x.name === "full");
      components["button-primary"] = { backgroundColor: ref(btn.fill, "primary"), textColor: ref(btn.text, "on-primary"), rounded: r ? `{rounded.${r.name}}` : undefined };
    } else gaps.push(`Main button: ${btn.text} on ${btn.fill} is ${num(ratio)}:1, under WCAG AA 4.5:1, so no button token is exported.`);
  }

  // ---- what the YAML leaves out
  const omitted: Yaml[] = [{ section: "spacing", reason: "Onboarding does not measure spacing yet." }];
  if (!rounded.length) omitted.push({ section: "rounded", reason: "No corner radius in the sources." });
  if (!type.length) omitted.push({ section: "typography", reason: "No typeface or type scale in the sources." });

  const tagline = id.tagline && ["declared", "confirmed", "website_headline"].includes(fs["identity.tagline"] ?? "") ? id.tagline : null;
  const yamlText = frontMatter({
    version: "alpha",
    name,
    description: tagline ?? undefined,
    omitted,
    colors: colors.yaml(),
    typography: typeYaml(type),
    rounded: Object.fromEntries(rounded.map((r) => [r.name, r.value])),
    components,
  });

  // ---- prose
  const assets = vis.assets ?? {};
  const sector = ob.sector ? [ob.sector.sector, ob.sector.family, ob.sector.category].filter(Boolean).join(" → ") : null;
  const voiceRules = (ob.rule_candidates ?? []).filter((r) => r.about === "voice");
  const otherRules = (ob.rule_candidates ?? []).filter((r) => r.about !== "voice");
  const confirmed = Object.values(master.learned_preferences ?? {}).flatMap((x) => x ?? []);
  const avoid = ob.avoid ?? { colors: [], fonts: [] };
  const printOf = (value: string) => {
    const p = palette.find((x) => same(x.value, value))?.print;
    return p ? ` Print: ${Object.entries(p).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(", ")}.` : "";
  };

  for (const q of ob.open_question_details ?? []) gaps.push(`Open question (${q.token}): ${q.question} Options: ${q.options.join(", ")}.`);
  for (const q of ob.parked_questions ?? []) gaps.push(`Not asked (${q.token}): ${q.question} Options: ${q.options.join(", ")}. The leading value is exported.`);
  for (const n of ob.source_notes ?? []) gaps.push(n);
  if (ob.dark && Object.keys(ob.dark).length)
    gaps.push(`The website's stylesheet defines a dark colour set (${Object.entries(ob.dark).map(([k, v]) => `${k} ${v}`).join(", ")}). It is not exported: nobody checked that the site uses it, and framework stylesheets ship such sets by default.`);
  for (const f of ["visuals.assets.logo_light", "visuals.assets.logo_dark"]) if (fs[f] && fs[f] !== "confirmed" && fs[f] !== "not_found") gaps.push(`${f.split(".").pop()}: ${says(fs[f])}.`);
  if (["identity.tone_of_voice", "identity.target_audience"].some((f) => fs[f] === "guide_text")) gaps.push("Tone of voice and audience are copied from the brand guide's text and not confirmed.");

  const lines = [
    `# ${name}`,
    "",
    `Design system for ${name}, written from onboarding's master_brand.json${master.updated_at ? ` (${master.updated_at.slice(0, 10)})` : ""}. Every token value comes from the brand's own sources; what the sources do not settle is listed under Known Gaps, not filled in.`,
    "",
    ...section("Overview", [
      tagline && bullet(`**Tagline:** “${tagline}” (${says(fs["identity.tagline"])}).`),
      id.mission && bullet(`**Mission:** “${id.mission}”`),
      ob.vision && bullet(`**Vision:** “${ob.vision}”`),
      ob.values && bullet(`**Values:** “${ob.values}”`),
      ob.purpose && bullet(`**Purpose:** “${ob.purpose}”`),
      ob.summary && bullet(`**What the company does:** ${ob.summary}`),
      sector && bullet(`**Sector:** ${sector}.`),
      master.source_url && bullet(`**Website:** ${master.source_url}`),
      absolute(assets.logo_light) && bullet(`**Logo for light backgrounds:** ${assets.logo_light}`),
      absolute(assets.logo_dark) && bullet(`**Logo for dark backgrounds:** ${assets.logo_dark}`),
      absolute(assets.favicon) && bullet(`**Icon:** ${assets.favicon}`),
      [assets.logo_light, assets.logo_dark].some((u) => u && !absolute(u)) && bullet("**Logo:** cropped from the uploaded files; the crops are in the onboarding app, not at a public address."),
    ]),
    ...section("Colors", [
      ...colors.list.map((x) => colorLine(x).replace(/\.$/, `.${printOf(x.value)}`)),
      ...(ob.companions?.contrast ?? []).map((p) => bullet(`Contrast, ${p.pair}: ${num(p.ratio)}:1${p.passes_aa ? "" : ", under WCAG AA 4.5:1"}.`)),
    ]),
    ...section("Typography", [
      ...type.map((x) => bullet(`**\`${x.name}\`**${x.fontFamily ? ` ${x.fontFamily}` : ""}${x.fontSize ? `, ${x.fontSize}` : ""}${x.fontWeight ? `, weight ${x.fontWeight}` : ""}: ${x.why}.`)),
      ...(ob.web_fonts ?? []).map((f) => bullet(`The website loads **${f.family}** in weights ${f.weights.join(", ")}.`)),
      converted && "\nSizes stated in pt are written in px at 96 dpi (1 pt = 4/3 px); the pt value is given in brackets.",
    ]),
    ...section("Layout", [...(ob.spacing_hints ?? []).map((h) => bullet(`A website scan of ${h.source} reads a spacing unit of ${h.base_unit} (a hint, not exported).`))]),
    ...section("Shapes", [
      ...rounded.map((r) => bullet(`\`rounded.${r.name}\` ${r.value}: ${r.why}.`)),
      ob.shape?.box_radii?.length && bullet(`Corner radii counted on the website: ${ob.shape.box_radii.map((r) => `${r.radius} (${plural(r.boxes, "box", "boxes")})`).join(", ")}.`),
    ]),
    ...section("Voice & Content Strategy", [
      id.tone_of_voice?.length && bullet(`**Tone of voice:** ${id.tone_of_voice.join(", ")} (${says(fs["identity.tone_of_voice"])}).`),
      id.target_audience && bullet(`**Audience:** ${id.target_audience} (${says(fs["identity.target_audience"])}).`),
      id.keywords?.length && bullet(`**Keywords:** ${id.keywords.join(", ")}.`),
      ...(ob.voice_candidates ?? []).map((v) => bullet(`**${v.kind} (not confirmed):** ${v.words.join(", ")}, from “${v.quote}” (${v.source}).`)),
      ...voiceRules.map((r) => bullet(`${r.statement} (${r.source ?? "brand guide"}, not confirmed)`)),
    ]),
    ...section("Components", [
      components["button-primary"] && bullet(`**\`button-primary\`:** the filled button the website shows most (seen ${plural(btn!.seen, "time", "times")}): ${btn!.text} on ${btn!.fill}.`),
    ]),
    ...section("Do's and Don'ts", [
      ...confirmed.map((r) => bullet(`${r} (confirmed by the owner)`)),
      ...otherRules.map((r) => bullet(`${r.statement} (${r.source ?? "brand guide"}, not confirmed)`)),
      ...avoid.colors.map((v) => bullet(`Don't use ${v}: the owner rejected it in onboarding.`)),
      ...avoid.fonts.map((v) => bullet(`Don't set text in ${v}: the owner rejected it in onboarding.`)),
      ...(ob.companions?.contrast ?? []).filter((p) => !p.passes_aa).map((p) => bullet(`Don't use ${p.pair} for body text (${num(p.ratio)}:1).`)),
    ]),
    ...section("Known Gaps", gaps.map(bullet)),
  ];
  return `${yamlText}\n\n${lines.join("\n").trimEnd()}\n`;
}

// ------------------------------------------------------------------------------- everything at once

/** The brand's DESIGN.md and one per planned document, as written at the end of onboarding. */
export function buildDesignMd(master: MasterBrandJson, designSystems: { documents: Record<string, unknown> } | null): { brand: string; documents: Record<string, string> } {
  const documents: Record<string, string> = {};
  for (const [id, ds] of Object.entries(designSystems?.documents ?? {})) documents[id] = documentDesignMd(ds as DesignSystemJson, master);
  return { brand: brandDesignMd(master), documents };
}

// ------------------------------------------------------------------------------- one document → DESIGN.md

const DOC_COLOR_NAMES: Record<string, string[]> = {
  primary: ["primary"],
  "on-primary": ["on-primary"],
  secondary: ["secondary"],
  accent: ["tertiary"],
  "on-accent": ["on-tertiary"],
  background: ["background"],
  surface: ["surface"],
  text: ["on-background", "on-surface"],
};
const DOC_TYPE_NAMES: Record<string, string> = { title: "display-lg", h1: "headline-lg", h2: "headline-md", lead: "body-lg", body: "body-md", small: "body-sm", caption: "label-md" };

export function documentDesignMd(ds: DesignSystemJson, master?: MasterBrandJson): string {
  const doc = ds.document;
  const brandName = ds.brand?.name ?? master?.identity?.name ?? "Unnamed brand";
  const gaps: string[] = [];

  // ---- colours: the roles this document uses
  const colors = new Colors();
  for (const [roleName, yamlNames] of Object.entries(DOC_COLOR_NAMES)) {
    const col = ds.colors[roleName];
    if (!col) continue;
    const s = col.status ?? "";
    if (trusted(s) || s.startsWith("computed")) {
      for (const n of yamlNames) colors.add(n, col.value, col.name, s.startsWith("computed") ? s : says(s));
    } else if (s === "palette_order" && col.token) {
      colors.add(key(col.token.replace(/^color\./, "")), col.value, col.name, `${says(s)}; this document uses it as its ${roleName} colour`);
      gaps.push(`${roleName}: no colour is named as such; ${col.value} (${col.name ?? col.token}) stands in, by its place in the palette.`);
    } else gaps.push(`${roleName}: ${s || "not found"}. Not exported as a token.`);
  }

  // ---- typography
  const unit = ds.typography.unit;
  const type: TypeToken[] = [];
  for (const [roleName, r] of Object.entries(ds.typography.roles)) {
    const d = dimension(r.size);
    type.push({ name: DOC_TYPE_NAMES[roleName] ?? key(roleName), fontFamily: r.font || undefined, fontSize: d?.value, fontWeight: r.weight, lineHeight: r.line_height, why: `${roleName}${d?.from ? ` (${d.from})` : ""}: ${r.source}` });
    if (!r.font) gaps.push(`${roleName}: no typeface in the sources.`);
  }
  const typeRef = (roleName: string) => {
    const n = DOC_TYPE_NAMES[roleName] ?? key(roleName);
    return type.some((x) => x.name === n) ? `{typography.${n}}` : undefined;
  };

  // ---- page
  const page = doc.page ?? {};
  const margins = page.margins ?? {};
  const toDim = (v: number) => (page.unit === "mm" ? mmToPx(v) : `${num(v)}px`);
  const spacing: Record<string, Yaml> = {};
  for (const side of ["top", "right", "bottom", "left"]) if (typeof margins[side] === "number") spacing[`page-margin-${side}`] = toDim(margins[side]);
  if (typeof page.columns === "number") spacing.columns = page.columns;

  // ---- components: one per block; a colour is a reference to a token where one holds it
  const rounded = roundedTokens(master);
  const components: Record<string, Yaml> = {};
  const colorRef = (c: DsBlockColor | undefined, where: string) => {
    if (!c) return undefined;
    const prefer = DOC_COLOR_NAMES[c.role]?.[0];
    const tok = colors.find(c.value, prefer);
    if (tok) return `{colors.${tok.name}}`;
    if (c.computed) return c.value.toUpperCase();
    gaps.push(`${where}: its ${c.role} colour is not a brand value, so the component leaves it out.`);
    return undefined;
  };
  for (const b of ds.blocks) {
    components[b.id] = {
      backgroundColor: colorRef(b.colors.fill, b.label),
      textColor: colorRef(b.colors.text, b.label),
      typography: typeRef(b.type_role),
      rounded: b.colors.fill && rounded.find((r) => r.name === "md") ? "{rounded.md}" : undefined,
    };
    if (b.colors.header_fill) components[`${b.id}-header`] = { backgroundColor: colorRef(b.colors.header_fill, `${b.label} header`), textColor: colorRef(b.colors.header_text, `${b.label} header`) };
    if (b.colors.rule) components[`${b.id}-rule`] = { backgroundColor: colorRef(b.colors.rule, `${b.label} rule`) };
  }
  // A palette colour standing in for a role that no block of this document uses is noise here (the brand file has it).
  const used = new Set(Object.values(components).flatMap((c) => Object.values(c as Record<string, unknown>)).filter((v): v is string => typeof v === "string"));
  colors.list = colors.list.filter((x) => Object.values(DOC_COLOR_NAMES).flat().includes(x.name) || used.has(`{colors.${x.name}}`));

  for (const n of ds.status?.notes ?? []) gaps.push(n);
  for (const q of ds.status?.open_questions ?? []) gaps.push(`Open question: ${q}`);
  for (const e of ds.examples ?? []) for (const d of e.drift) gaps.push(`The uploaded ${e.source} differs: ${d.what} is ${d.found}, the design system says ${d.expected}.`);

  const yamlText = frontMatter({
    version: "alpha",
    name: `${brandName} ${doc.label}`,
    description: doc.why || undefined,
    omitted: rounded.length ? undefined : [{ section: "rounded", reason: "No corner radius in the sources." }],
    colors: colors.yaml(),
    typography: typeYaml(type),
    rounded: Object.fromEntries(rounded.map((r) => [r.name, r.value])),
    spacing,
    components,
  });

  const rules = ds.rules ?? {};
  const fmtPage = [page.format, page.width && page.height ? `${page.width} × ${page.height} ${page.unit}` : page.width ? `${page.width} ${page.unit} wide` : null, page.orientation].filter(Boolean).join(", ");
  const lines = [
    `# ${brandName}: ${doc.label}`,
    "",
    `How the ${doc.label.toLowerCase()} is built from ${brandName}'s brand, written from onboarding's design system for this document. The brand-wide DESIGN.md (one folder up) holds the full palette, voice and rules.`,
    "",
    ...section("Overview", [
      doc.why && bullet(`**Why this document:** ${doc.why}`),
      doc.archetype && bullet(`**Format:** ${doc.archetype.label} (${doc.medium ?? "print"}).`),
      bullet(`**Status:** ${ds.status?.ready ? "ready: every value it uses comes from the brand and every text pair passes" : "not ready yet, see Known Gaps"}.`),
      bullet(doc.has_example ? "**Examples:** the owner uploaded an example of this document." : "**Examples:** none uploaded; the format is a convention, the values are the brand's."),
      ds.logo?.on_light && bullet(`**Logo on light backgrounds:** from ${ds.logo.on_light.source}${ds.logo.position ? `, placed ${ds.logo.position}` : ""}.`),
      ds.logo?.on_dark && bullet(`**Logo on dark backgrounds:** from ${ds.logo.on_dark.source}.`),
    ]),
    ...section("Colors", colors.list.map(colorLine)),
    ...section("Typography", [
      bullet(`Body size ${ds.typography.body_size}${unit === "pt" ? ` (${dimension(ds.typography.body_size)?.value} at 96 dpi)` : ""}; every other size keeps the brand's proportions to it.`),
      ...type.map((x) => bullet(`**\`${x.name}\`**${x.fontFamily ? ` ${x.fontFamily}` : ""}${x.fontSize ? `, ${x.fontSize}` : ""}, weight ${x.fontWeight}: ${x.why}.`)),
      unit === "pt" && "\nThis is a print format: sizes are written in px at 96 dpi (1 pt = 4/3 px), the pt value is given in brackets.",
    ]),
    ...section("Layout", [
      fmtPage && bullet(`**Page:** ${fmtPage}.`),
      Object.keys(margins).length && bullet(`**Margins:** ${["top", "right", "bottom", "left"].map((s) => `${s} ${margins[s]} ${page.unit}`).join(", ")}${page.unit === "mm" ? " (tokens in px at 96 dpi)" : ""}.`),
      page.columns && bullet(`**Grid:** ${page.columns} columns.`),
    ]),
    ...section("Shapes", rounded.map((r) => bullet(`\`rounded.${r.name}\` ${r.value}: ${r.why}.`))),
    ...section(
      "Components",
      ds.blocks.map((b) =>
        bullet(`**\`${b.id}\`** ${b.label}${b.required ? "" : " (optional)"}: holds ${b.holds.join(", ")}. ${b.contrast.map((k) => `${k.pair} ${num(k.ratio)}:1 (needs ${k.needs}:1${k.passes ? "" : ", fails"})`).join("; ")}.`),
      ),
    ),
    ...section("Do's and Don'ts", [
      ...(rules.brand ?? []).map((r) => bullet(`${r.statement} (confirmed by the owner)`)),
      ...(rules.format_guidance ?? []).map((g) => bullet(`${g} (a convention of this format)`)),
      ...(rules.avoid?.colors ?? []).map((v) => bullet(`Don't use ${v}: the owner rejected it in onboarding.`)),
      ...(rules.avoid?.fonts ?? []).map((v) => bullet(`Don't set text in ${v}: the owner rejected it in onboarding.`)),
      ...ds.blocks.flatMap((b) => b.contrast.filter((k) => !k.passes).map((k) => bullet(`Don't set small text in the ${b.label.toLowerCase()} as it stands: ${k.pair} is ${num(k.ratio)}:1, needs ${k.needs}:1.`))),
    ]),
    ...section("Known Gaps", [...new Set(gaps)].map(bullet)),
  ];
  return `${yamlText}\n\n${lines.join("\n").trimEnd()}\n`;
}
