// One design system per planned document.
//
// master_brand.json says what the brand is. A design system file says how one kind of document
// (an offer, a pitch deck, a SaaS agreement ...) is built from it:
//   - the format: page, margins, blocks                      from data/document-archetypes.json
//   - every colour, typeface and proportion                  from the brand's tokens, by code
//   - sizes: the brand's own type scale, kept in proportion and capped for the format
//   - contrast of every text-on-fill pair                    computed (WCAG 2.2)
//   - what the uploaded examples of this document do wrong   measured ("drift")
// No model writes a value. A model is asked only which format an unfamiliar document type takes.

import fs from "node:fs/promises";
import path from "node:path";
import archetypesFile from "../../data/document-archetypes.json";
import { sameName } from "./analyze";
import { contrast, deltaE00, isNeutral } from "./color";
import { config } from "./config";
import { readTypeScale } from "./type-scale";
import { sparkChat } from "./spark";
import { chooseLogos, type LogoRef } from "./logo-choice";
import { loadMeasurement } from "./store";
import { slug } from "./taxonomy";
import type { Evidence, PlanItem, Session, Token } from "./types";

type ColorRole = "text" | "background" | "surface" | "primary" | "secondary" | "accent" | "on-primary" | "on-accent";
type TypeRole = "title" | "h1" | "h2" | "lead" | "body" | "small" | "caption";
const TYPE_ROLES: TypeRole[] = ["title", "h1", "h2", "lead", "body", "small", "caption"];

type Block = {
  id: string;
  label: string;
  required: boolean;
  priced_only?: boolean;
  holds: string[];
  type: TypeRole;
  text: ColorRole;
  fill?: ColorRole;
  header?: { fill: ColorRole; text: ColorRole };
  rule?: ColorRole;
};
type Archetype = {
  label: string;
  medium: "print" | "screen";
  page: Record<string, unknown>;
  body_size: number;
  size_unit: "pt" | "px";
  max_ratio: Record<string, number>;
  blocks: Block[];
  guidance: string[];
};
const catalogue = archetypesFile as unknown as { archetypes: Record<string, Archetype>; match: { archetype: string; pattern: string }[]; priced: string };
export const ARCHETYPES = catalogue.archetypes;

/** The format a document type takes, by its name. null if the name says nothing. */
export function archetypeFor(id: string, label: string): string | null {
  const hay = `${id.replace(/-/g, " ")} ${label}`.toLowerCase();
  return catalogue.match.find((m) => new RegExp(m.pattern).test(hay))?.archetype ?? null;
}

/** Every planned document gets a format. Unfamiliar names are put to the fast model, which may only pick from the list. */
export async function assignArchetypes(session: Session): Promise<boolean> {
  let changed = false;
  const unknown: PlanItem[] = [];
  for (const p of session.plan) {
    if (p.archetype && ARCHETYPES[p.archetype]) continue;
    const a = archetypeFor(p.id, p.label);
    if (a) (p.archetype = a), (changed = true);
    else if (p.selected) unknown.push(p);
  }
  if (!unknown.length) return changed;
  const ids = Object.keys(ARCHETYPES);
  try {
    const { json } = await sparkChat<{ assignments: { document: string; format: string }[] }>({
      purpose: "pick a format for new document types",
      model: config.spark.models.fast,
      system: "You sort business document types into page formats. Pick only from the given formats.",
      user:
        "Answer as JSON. For each document type, pick the format it is usually produced in.\n\nFormats:\n" +
        ids.map((id) => `- ${id}: ${ARCHETYPES[id].label} (${ARCHETYPES[id].medium}, ${String(ARCHETYPES[id].page.format)})`).join("\n") +
        "\n\nDocument types:\n" +
        unknown.map((p) => `- ${p.id}: ${p.label}`).join("\n"),
      schema: {
        type: "object",
        properties: {
          assignments: {
            type: "array",
            items: { type: "object", properties: { document: { type: "string", enum: unknown.map((p) => p.id) }, format: { type: "string", enum: ids } }, required: ["document", "format"] },
          },
        },
        required: ["assignments"],
      },
      maxTokens: 60 + unknown.length * 40,
      log: session.model_calls,
    });
    for (const a of json?.assignments ?? []) {
      const p = unknown.find((x) => x.id === a.document);
      if (p && ARCHETYPES[a.format]) p.archetype = a.format;
    }
  } catch (err) {
    console.error("[design-system] format pick failed:", err instanceof Error ? err.message : err);
  }
  for (const p of unknown) p.archetype ??= "report"; // a plain multi-page document is the safe default
  return true;
}

// ----------------------------------------------------------------------------------- the brand, resolved once

type Resolved = { value: string; token: string | null; name: string | null; status: string };
type Brand = {
  colors: Record<ColorRole, Resolved>;
  /** the same roles for print formats: `colors` itself, unless the brand's pages are dark and its paper is not */
  paper: Record<ColorRole, Resolved>;
  fonts: { heading: Resolved; body: Resolved };
  /** the brand's own type scale as ratios to its body size, with the font and weight it names per role */
  scale: Partial<Record<TypeRole, { ratio: number; font: string | null; weight: number | null; line: number | null; from: string }>> | null;
  headingWeight: number;
  palette: { token: string; name: string | null; value: string }[];
};

function tokenStatus(t: Token): string {
  if (t.status === "confirmed" || t.status === "flexible") return t.status;
  if (t.status === "conflict" || t.status === "question") return "open_question";
  return t.declared ? "declared" : "measured";
}

/** Mix two colours in sRGB: `amount` of a over b. */
function mix(a: string, b: string, amount: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return "#" + [0, 1, 2].map((i) => Math.round(ch(a, i) * amount + ch(b, i) * (1 - amount)).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Do the owner's own PDFs and office files paint most of their pages dark? (A deck of dark slides does.) */
function paperIsDark(session: Session): boolean {
  let pages = 0;
  const dark = new Set<string>();
  for (const f of session.files) {
    if ((f.kind ?? "pdf") === "web") continue;
    pages += Math.max(1, f.pages ?? 1);
    for (const e of session.evidence)
      if (e.source_ref === f.id && e.kind === "color" && !e.declared && (e.role === "background" || (e.role === "fill" && e.salience >= 0.5)) && contrast(e.raw_value, "#FFFFFF") > contrast(e.raw_value, "#000000")) dark.add(`${f.id}|${e.page}`);
  }
  return pages > 0 && dark.size / pages > 0.5;
}

async function resolveBrand(session: Session): Promise<Brand> {
  const tok = (p: string) => session.tokens.find((t) => t.path === p && t.status !== "accident");
  const use = (p: string, fallback?: Resolved, note = "fallback"): Resolved => {
    const t = tok(p);
    if (t) return { value: t.value, token: t.path, name: t.name ?? null, status: tokenStatus(t) };
    return fallback ? { ...fallback, status: `${note}: no ${p.split(".")[1]} found, using ${fallback.token ?? "a default"}` } : { value: "", token: null, name: null, status: "not_found" };
  };
  const text = use("color.text", { value: "#1A1A1A", token: null, name: null, status: "" }, "default");
  const background = use("color.background", { value: "#FFFFFF", token: null, name: null, status: "" }, "default");
  // No colour is named or weighed as the primary: lead with a colour the brand does have (its accent, else its
  // secondary) before falling back to the text colour. Before, such a brand got black covers and table heads.
  const hued = [tok("color.accent"), tok("color.secondary")].find((t) => t && !isNeutral(t.value));
  const primary =
    !tok("color.primary") && hued ? { value: hued.value, token: hued.path, name: hued.name ?? null, status: `fallback: no primary found, using ${hued.path}` } : use("color.primary", text);
  const best = (on: Resolved, page = background, ink = text): Resolved => {
    const options = [page, { value: "#FFFFFF", token: null, name: "White", status: "" }, ink].filter((o) => o.value);
    const pick = options.map((o) => ({ o, c: contrast(o.value, on.value) })).sort((a, b) => b.c - a.c)[0];
    return { value: pick.o.value, token: pick.o.token, name: pick.o.name, status: `computed: best contrast on ${on.token ?? on.value} (${pick.c.toFixed(1)}:1)` };
  };
  const accent = use("color.accent", primary);
  const colors: Brand["colors"] = {
    text,
    background,
    surface: use("color.surface", background),
    primary,
    secondary: use("color.secondary", primary),
    accent,
    "on-primary": best(primary),
    "on-accent": best(accent),
  };
  // a secondary assumed from palette order, the same way master_brand.json does it
  if (!tok("color.secondary")) {
    const next = session.tokens.find((t) => t.$type === "color" && t.declared && t.status !== "accident" && !/^color\.(text|background|surface|accent|primary)$/.test(t.path) && !isNeutral(t.value));
    if (next && tok("color.primary")?.declared) colors.secondary = { value: next.value, token: next.path, name: next.name ?? null, status: "palette_order" };
  }

  // Paper. A brand whose pages are dark on screen does not print its letters on black. Unless its own paper
  // documents are dark too, every print format gets white paper, the brand's own dark colour as ink and a
  // light tint of it as surface. Each of the three says that it was worked out, and from what.
  let paper = colors;
  const isDark = (hex: string) => contrast(hex, "#FFFFFF") > contrast(hex, "#000000");
  if (isDark(background.value) && !paperIsDark(session)) {
    const named = (r: Resolved) => Number(r.status === "declared" || r.status === "confirmed");
    const darks = [colors.surface, background].filter((c) => c.token && contrast(c.value, "#FFFFFF") >= 7).sort((a, b) => named(b) - named(a) || contrast(b.value, "#FFFFFF") - contrast(a.value, "#FFFFFF"));
    const ink: Resolved = darks[0]
      ? { ...darks[0], status: `computed: on white paper the text takes your dark ${darks[0].token === "color.background" ? "background" : "surface"} colour` }
      : { value: "#1A1A1A", token: null, name: null, status: "computed: near-black, because none of your dark colours is dark enough to read on white paper" };
    const page: Resolved = { value: "#FFFFFF", token: null, name: "White", status: "computed: paper is white. Your dark background is for screens, and none of your paper documents is dark" };
    paper = {
      ...colors,
      text: ink,
      background: page,
      surface: { value: mix(ink.value, page.value, 0.06), token: null, name: null, status: "computed: a light tint of the text colour, because your surface colour is made for dark pages" },
      "on-primary": best(primary, page, ink),
      "on-accent": best(accent, page, ink),
    };
  }

  const heading = tok("font.heading");
  const body = tok("font.body");
  const fonts = {
    heading: heading ? { value: heading.value, token: heading.path, name: null, status: tokenStatus(heading) } : { value: body?.value ?? "", token: body ? "font.body" : null, name: null, status: body ? "fallback: no heading typeface found, using font.body" : "not_found" },
    body: body ? { value: body.value, token: body.path, name: null, status: tokenStatus(body) } : { value: heading?.value ?? "", token: heading ? "font.heading" : null, name: null, status: heading ? "fallback: no body typeface found, using font.heading" : "not_found" },
  };
  const known = [...new Set([heading?.value, body?.value, ...(heading?.score_breakdown ?? []).filter((c) => c.declared).map((c) => c.value)].filter(Boolean) as string[])];
  const canonical = (name: string) => known.find((k) => k.toLowerCase() === name.toLowerCase() || new RegExp(`(^|[^a-z0-9])${name.toLowerCase().replace(/[^a-z0-9 ]/g, "")}([^a-z0-9]|$)`).test(k.toLowerCase())) ?? name;

  // the brand's own type scale, if a guide states one
  let scale: Brand["scale"] = null;
  for (const f of session.files) {
    if (f.labels[0]?.doc_type !== "brand-guideline") continue;
    const m = await loadMeasurement(session.id, f.id);
    const read = m ? readTypeScale(m.text.join("\n"), m.unit ?? "px") : null;
    if (!read?.rows.length) continue;
    const row = (re: RegExp) => read.rows.find((r) => re.test(r.role));
    const base = row(/^body$/i)?.size;
    if (!base) continue;
    const pick = (re: RegExp) => {
      const r = row(re);
      return r ? { ratio: r.size / base, font: canonical(r.font), weight: r.weight, line: r.line / r.size, from: `“${r.role}” in ${f.name}` } : undefined;
    };
    scale = {
      title: pick(/^(heading 1|h1|display|title)$/i),
      h1: pick(/^(heading 2|h2)$/i),
      h2: pick(/^(heading 4|h4)$/i) ?? pick(/^(heading 3|h3)$/i),
      lead: pick(/^(body large|lead|intro)$/i),
      body: pick(/^body$/i),
      small: pick(/^(body small|small)$/i),
      caption: pick(/^(eyebrow|caption|label)$/i),
    };
    break;
  }
  // without a stated scale: is the heading typeface used bold in the sources?
  const headingRows = session.evidence.filter((e) => e.kind === "font" && e.role === "heading" && !e.declared && e.raw_value === heading?.value);
  const headingWeight = headingRows.some((e) => /bold|semibold|black/i.test(e.detail ?? "")) ? 700 : 400;

  return {
    colors,
    paper,
    fonts,
    scale,
    headingWeight,
    palette: session.tokens.filter((t) => t.$type === "color" && t.status !== "accident").map((t) => ({ token: t.path, name: t.name ?? null, value: t.value })),
  };
}

// ----------------------------------------------------------------------------------- one document

function typography(a: Archetype, brand: Brand) {
  const roles: Record<string, { font: string; size: string; weight: number; line_height: number; source: string }> = {};
  const step = a.size_unit === "pt" ? 2 : 1; // half points in print, whole pixels on screen
  const floor = a.size_unit === "pt" ? 6 : 11;
  for (const role of TYPE_ROLES) {
    const cap = role === "body" ? 1 : (a.max_ratio[role] ?? 1);
    const own = brand.scale?.[role];
    const large = role === "title" || role === "h1" || role === "h2" || role === "lead";
    const ratio = own ? (large ? Math.min(own.ratio, cap) : role === "body" ? 1 : own.ratio) : cap;
    const size = Math.max(floor, Math.round(a.body_size * ratio * step) / step);
    const heading = role === "title" || role === "h1" || role === "h2";
    roles[role] = {
      font: own?.font ?? (heading ? brand.fonts.heading.value : brand.fonts.body.value),
      size: `${size}${a.size_unit}`,
      weight: own?.weight ?? (heading ? brand.headingWeight : 400),
      line_height: Math.round((own?.line ?? (heading ? 1.15 : role === "caption" || role === "small" ? 1.35 : 1.45)) * 100) / 100,
      source: own
        ? large && own.ratio > cap
          ? `the brand's ${own.from}, kept in proportion and capped at ${cap}× body for this format`
          : `the brand's ${own.from}, in proportion to a ${a.body_size}${a.size_unit} body`
        : brand.scale
          ? `format default (${cap}× body); the brand's type scale has no size for this role`
          : `format default (${cap}× body); the brand states no type scale`,
    };
  }
  return roles;
}

function wcag(textHex: string, fillHex: string, sizeLabel: string, weight: number, unit: string) {
  const ratio = contrast(textHex, fillHex);
  const size = parseFloat(sizeLabel);
  const large = unit === "pt" ? size >= 18 || (size >= 14 && weight >= 700) : size >= 24 || (size >= 18.66 && weight >= 700);
  const need = large ? 3 : 4.5;
  return { ratio: Math.round(ratio * 100) / 100, needs: need, passes: ratio >= need };
}

function examples(session: Session, item: PlanItem, brand: Brand, colors: Brand["colors"]) {
  const out = [];
  const paletteValues = brand.palette.map((p) => p.value);
  for (const f of session.files) {
    if (!item.covered_by.includes(f.id) && f.labels[0]?.doc_type !== item.id) continue;
    const rows = session.evidence.filter((e) => e.source_ref === f.id && !e.declared);
    const top = (filter: (e: Evidence) => boolean) => {
      const sums = new Map<string, number>();
      for (const e of rows.filter(filter)) sums.set(e.raw_value, (sums.get(e.raw_value) ?? 0) + e.salience);
      return [...sums.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    };
    const measured = {
      heading_font: top((e) => e.kind === "font" && e.role === "heading"),
      body_font: top((e) => e.kind === "font" && e.role === "body"),
      text_color: top((e) => e.kind === "color" && e.role === "body" && isNeutral(e.raw_value)),
      colors_with_hue: [...new Set(rows.filter((e) => e.kind === "color" && !isNeutral(e.raw_value) && e.salience >= 0.0005).sort((a, b) => b.salience - a.salience).map((e) => e.raw_value))].slice(0, 4),
    };
    const drift: { what: string; expected: string; found: string }[] = [];
    // typeface names compare without case, spaces or hyphens: "ABCDiatype" in a PDF is "ABC Diatype"
    const differs = (a: string, b: string | null | undefined) => !b || sameName(a) !== sameName(b);
    if (measured.body_font && brand.fonts.body.value && differs(measured.body_font, brand.fonts.body.value)) drift.push({ what: "body typeface", expected: brand.fonts.body.value, found: measured.body_font });
    if (measured.heading_font && brand.fonts.heading.value && differs(measured.heading_font, brand.fonts.heading.value) && differs(measured.heading_font, brand.scale?.title?.font))
      drift.push({ what: "heading typeface", expected: brand.fonts.heading.value, found: measured.heading_font });
    if (measured.text_color && colors.text.token && deltaE00(measured.text_color, colors.text.value) >= 5) drift.push({ what: "text colour", expected: colors.text.value, found: measured.text_color });
    for (const c of measured.colors_with_hue) if (paletteValues.length && !paletteValues.some((p) => deltaE00(p, c) < 5)) drift.push({ what: "colour outside the palette", expected: "a palette colour", found: c });
    // the first pages of the owner's own document, as pictures: what the design is to be held against
    const page_images = f.thumbs.slice(0, 2).map((t) => `/api/file?sessionId=${session.id}&name=${t}`);
    out.push({ source: f.name, file_id: f.id, kind: f.kind ?? "pdf", url: f.url ?? null, pages: f.pages, page_images, measured, drift });
  }
  return out;
}

function buildOne(session: Session, item: PlanItem, brand: Brand) {
  const archetypeId = item.archetype && ARCHETYPES[item.archetype] ? item.archetype : "report";
  const a = ARCHETYPES[archetypeId];
  const priced = new RegExp(catalogue.priced).test(`${item.id.replace(/-/g, " ")} ${item.label}`.toLowerCase());
  const type = typography(a, brand);
  // a print format takes the brand's colours for paper, a screen format those for screens (mostly the same)
  const C = a.medium === "print" ? brand.paper : brand.colors;
  const color = (role: ColorRole) => ({ role, token: C[role].token, value: C[role].value });
  // A divider line has to show on the page. If its colour is (nearly) the background, it becomes a tint of the text colour.
  const rule = (role: ColorRole) => {
    const c = color(role);
    if (contrast(c.value, C.background.value) >= 1.12) return c;
    return { role, token: null, value: mix(C.text.value, C.background.value, 0.16), computed: "16 % of the text colour on the background, because the brand has no separate surface colour" };
  };
  const blocks = a.blocks
    .filter((b) => !b.priced_only || priced)
    .map((b) => {
      const t = type[b.type];
      const colors: Record<string, { role: ColorRole; token: string | null; value: string; computed?: string }> = { text: color(b.text) };
      // A brand colour used for text has to be readable where it stands. A pale one (a pink, a cream) is not:
      // the block is then set in the text colour, and the file says so. Large numbers in pale pink on white
      // are what a brand without a strong colour got before.
      const under = b.fill ? color(b.fill).value : C.background.value;
      if (b.text !== "text" && !b.text.startsWith("on-") && contrast(colors.text.value, under) < 3)
        colors.text = { role: "text", token: C.text.token, value: C.text.value, computed: `the ${b.text} colour is too light to read here (${contrast(color(b.text).value, under).toFixed(1)}:1), so the text colour is used` };
      if (b.fill) colors.fill = color(b.fill);
      if (b.header) (colors.header_fill = color(b.header.fill)), (colors.header_text = color(b.header.text));
      if (b.rule) colors.rule = rule(b.rule);
      const checks = [{ pair: `text on ${b.fill ?? "background"}`, ...wcag(colors.text.value, (colors.fill ?? color("background")).value, t.size, t.weight, a.size_unit) }];
      if (b.header) checks.push({ pair: "header text on header fill", ...wcag(colors.header_text.value, colors.header_fill.value, t.size, 700, a.size_unit) });
      return { id: b.id, label: b.label, required: b.required, holds: b.holds, type_role: b.type, typography: { font: t.font, size: t.size, weight: t.weight, line_height: t.line_height }, colors, contrast: checks };
    });

  const ex = examples(session, item, brand, C);
  // which logo this document carries and where: from the owner's own examples of it first
  const logos = chooseLogos(session.files, ex.map((e) => e.file_id));
  const logoRef = (l: LogoRef | null) => (l ? { url: `/api/file?sessionId=${session.id}&name=${l.image}`, source: l.source, found: l.how, background: l.background, tone: l.tone, vector_copy: l.vector } : null);
  const usedRoles = new Set<ColorRole>(a.blocks.flatMap((b) => [b.text, b.fill, b.header?.fill, b.header?.text, b.rule].filter(Boolean) as ColorRole[]));
  const used = [...[...usedRoles].map((r) => C[r]), brand.fonts.heading, brand.fonts.body];
  const count = (re: RegExp) => used.filter((u) => re.test(u.status)).length;
  const open = session.questions.filter((q) => q.status === "open" && used.some((u) => u.token === q.token_path)).map((q) => q.title);
  const failing = blocks.flatMap((b) => b.contrast.filter((c) => !c.passes).map((c) => `${b.label}: ${c.pair} is ${c.ratio}:1, needs ${c.needs}:1`));
  const notes = [
    ...used.filter((u) => /^(fallback|default)/.test(u.status)).map((u) => u.status),
    ...failing,
    ...(ex.length ? [] : ["No example of this document was uploaded: the format is a convention, the values are the brand's."]),
  ];
  const css: Record<string, string> = {
    "--brand-primary": C.primary.value,
    "--brand-secondary": C.secondary.value,
    "--brand-accent": C.accent.value,
    "--brand-background": C.background.value,
    "--brand-surface": C.surface.value,
    "--brand-text-primary": C.text.value,
    "--brand-on-primary": C["on-primary"].value,
    "--brand-on-accent": C["on-accent"].value,
    "--brand-font-heading": `'${type.h1.font}', system-ui, sans-serif`,
    "--brand-font-title": `'${type.title.font}', system-ui, sans-serif`,
    "--brand-font-body": `'${type.body.font}', system-ui, sans-serif`,
  };
  for (const r of TYPE_ROLES) css[`--doc-size-${r}`] = type[r].size;

  return {
    schema: "markedown.design-system/v0.1",
    generated_at: new Date().toISOString(),
    brand: { id: slug(session.company?.name ?? "unnamed"), name: session.company?.name ?? null, rule_set_version: session.rule_set_version },
    document: {
      id: item.id,
      label: item.label,
      why: item.why,
      origin: item.origin,
      archetype: { id: archetypeId, label: a.label },
      medium: a.medium,
      page: a.page,
      priced,
      has_example: ex.length > 0,
    },
    colors: C,
    palette: brand.palette,
    // The mark for light and for dark backgrounds, as cropped from the sources (not confirmed by a person), and
    // where the brand's own documents carry it. null: the sources have none.
    logo: { on_light: logoRef(logos.on_light), on_dark: logoRef(logos.on_dark), position: logos.position, position_from: logos.position_from },
    typography: { unit: a.size_unit, body_size: `${a.body_size}${a.size_unit}`, roles: type },
    blocks,
    rules: {
      brand: session.rules.filter((r) => r.status === "confirmed" && !r.check_spec.voice).map((r) => ({ id: r.id, statement: r.statement, check_kind: r.check_kind, check_spec: r.check_spec })),
      avoid: {
        colors: session.questions.filter((q) => q.kind === "color" && q.status === "answered" && (q.answer?.choice === "A" || q.answer?.choice === "B")).map((q) => q.options.find((o) => o.key !== q.answer!.choice)!.value),
        fonts: session.questions.filter((q) => q.kind === "font" && q.status === "answered" && (q.answer?.choice === "A" || q.answer?.choice === "B")).map((q) => q.options.find((o) => o.key !== q.answer!.choice)!.value),
      },
      format_guidance: a.guidance, // conventions of the format, not rules the brand stated
    },
    examples: ex,
    status: {
      // ready = text, background, primary and both typefaces come from the brand, no question is open, every pair passes
      ready: !open.length && !failing.length && [C.text, C.background, C.primary, brand.fonts.heading, brand.fonts.body].every((v) => (v.token || /^computed/.test(v.status)) && !/^(fallback|default|not_found)/.test(v.status)),
      values: { confirmed: count(/^confirmed$/), declared: count(/^declared$/), measured: count(/^measured$/), flexible: count(/^flexible$/), computed: count(/^computed/), assumed: count(/^(palette_order|fallback|default)/) },
      open_questions: open,
      drift_in_examples: ex.reduce((n, e) => n + e.drift.length, 0),
      notes,
    },
    css_variables: css,
  };
}

export type DesignSystem = ReturnType<typeof buildOne>;

export async function buildDesignSystems(session: Session) {
  const brand = await resolveBrand(session);
  const items = session.plan.filter((p) => p.selected || p.covered_by.length);
  const documents: Record<string, DesignSystem> = {};
  for (const item of items) documents[item.id] = buildOne(session, item, brand);
  const index = {
    schema: "markedown.design-system-index/v0.1",
    generated_at: new Date().toISOString(),
    brand_id: slug(session.company?.name ?? "unnamed"),
    brand_name: session.company?.name ?? null,
    rule_set_version: session.rule_set_version,
    count: items.length,
    documents: items.map((p) => {
      const d = documents[p.id];
      return {
        id: p.id,
        label: p.label,
        file: `${p.id}.json`,
        archetype: d.document.archetype.id,
        medium: d.document.medium,
        format: String((d.document.page as { format?: string }).format ?? ""),
        has_example: d.document.has_example,
        drift_in_examples: d.status.drift_in_examples,
        ready: d.status.ready,
      };
    }),
  };
  return { index, documents };
}

/** Writes index.json and one file per document into <designSystemsPath>/<brand_id>/. */
export async function writeDesignSystemFiles(session: Session): Promise<string | null> {
  if (!config.designSystemsPath || !session.company || !session.tokens.length) return null;
  const { index, documents } = await buildDesignSystems(session);
  const dir = path.resolve(config.projectDir, config.designSystemsPath, index.brand_id);
  await fs.mkdir(dir, { recursive: true });
  // drop the files of documents that have left the plan (only files this app listed before)
  try {
    const previous = JSON.parse(await fs.readFile(path.join(dir, "index.json"), "utf8")) as { documents?: { file?: string }[] };
    for (const d of previous.documents ?? []) {
      if (d.file && /^[a-z0-9-]+\.json$/.test(d.file) && !index.documents.some((x) => x.file === d.file)) await fs.rm(path.join(dir, d.file), { force: true });
    }
  } catch {
    /* first run */
  }
  for (const [id, doc] of Object.entries(documents)) await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify(doc, null, 2) + "\n");
  await fs.writeFile(path.join(dir, "index.json"), JSON.stringify(index, null, 2) + "\n");
  return dir;
}
