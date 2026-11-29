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
//
// The owner may pick another value for a part of one document in card 6 (design-overrides.ts). Such a pick is
// applied here, inside the resolution, so that everything that follows from it follows: the text colour on a
// chosen band, a secondary that falls back to a chosen primary, the contrast checks. The file marks the value
// "chosen" and says what it replaced. The brand's tokens are not touched.

import archetypesFile from "../../data/document-archetypes.json";
import { sameName } from "./analyze";
import { contrast, deltaE00, isNeutral } from "./color";
import { config } from "./config";
import { readTypeScale } from "./type-scale";
import { sparkChat } from "./spark";
import {
  ALL_DOCUMENTS, DESIGN_SLOTS, SLOT_LABEL, candidatePool, clearDesignChoices, isDesignSlot, picksFor, sameValue, slotKind, writeDesignChoice,
  type Alternative, type ColourUse, type Fit, type PickerDoc, type PickerSlot, type Picks, type PoolEntry,
} from "./design-overrides";
import { chooseLogos, logoMisfit, type LogoRef } from "./logo-choice";
import { loadMeasurement } from "./store";
import { slug } from "./taxonomy";
import type { DesignSlot, Evidence, PlanItem, Session, Token } from "./types";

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

/** What the file says about a value the owner picked by hand: who, when, for which documents, instead of what. */
type Chosen = {
  by: string;
  at: string;
  scope: "document" | "all";
  replaces: { value: string; status: string };
  /** what the sources say about the picked value; null if they no longer show it */
  evidence: { share: number | null; declared: boolean; sources: string[]; where: string } | null;
};
type Resolved = { value: string; token: string | null; name: string | null; status: string; chosen?: Chosen };
type Colors = Record<ColorRole, Resolved>;
type Brand = {
  colors: Colors;
  /** the same roles for print formats: the same values, unless the brand's pages are dark and its paper is not */
  paper: Colors;
  /** the brand's screens are dark and its paper is not: text, background and surface differ between print and screen formats */
  paperDiffers: boolean;
  ownPaperIsDark: boolean;
  fonts: { heading: Resolved; body: Resolved };
  /** the brand's own type scale as ratios to its body size, with the font and weight it names per role */
  scale: Partial<Record<TypeRole, { ratio: number; font: string | null; weight: number | null; line: number | null; from: string }>> | null;
  headingWeight: number;
  /** typefaces the brand guide's type scale names, for the choices of card 6 */
  scaleFonts: string[];
  palette: { token: string; name: string | null; value: string }[];
};

/**
 * `evidence`: the session's evidence rows, where the token's sources matter. A value whose only evidence is the
 * pictures of a social profile's posts is "social_only": approximate pixel counts, not a measurement in the owner's files.
 */
function tokenStatus(t: Token, evidence: Evidence[] = []): string {
  if (t.status === "confirmed" || t.status === "flexible") return t.status;
  if (t.status === "conflict" || t.status === "question") return "open_question";
  if (t.declared) return "declared";
  const rows = evidence.filter((e) => t.evidence.includes(e.id));
  return rows.length && rows.every((e) => e.source_doc_type === "social-profile") ? "social_only" : "measured";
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
    if ((f.kind ?? "pdf") === "web" || f.kind === "social") continue; // a post on a social profile is not paper either
    pages += Math.max(1, f.pages ?? 1);
    for (const e of session.evidence)
      if (e.source_ref === f.id && e.kind === "color" && !e.declared && (e.role === "background" || (e.role === "fill" && e.salience >= 0.5)) && contrast(e.raw_value, "#FFFFFF") > contrast(e.raw_value, "#000000")) dark.add(`${f.id}|${e.page}`);
  }
  return pages > 0 && dark.size / pages > 0.5;
}

const isDark = (hex: string) => contrast(hex, "#FFFFFF") > contrast(hex, "#000000");

/**
 * The eight colour roles for one medium. `picks`: values the owner chose by hand for the document in question;
 * a picked role takes that value, and every role that is worked out from it (a fallback, the text on a band)
 * is worked out from the pick.
 */
function resolveColors(session: Session, medium: "print" | "screen", ownPaperIsDark: boolean, picks: Picks = {}): Colors {
  const tok = (p: string) => session.tokens.find((t) => t.path === p && t.status !== "accident");
  const picked = (slot: DesignSlot): Resolved | null => {
    const pick = picks[slot];
    if (!pick) return null;
    // the pick may be a colour the palette names: then the file names that token too
    const named = session.tokens.find((t) => t.$type === "color" && t.status !== "accident" && t.value.toUpperCase() === pick.value.toUpperCase());
    return { value: pick.value.toUpperCase(), token: named?.path ?? null, name: named?.name ?? null, status: "chosen" };
  };
  const via = (r: Resolved, role: string) => (r.status === "chosen" ? `the ${role} colour chosen by the owner` : (r.token ?? "a default"));
  const measured = (p: string, fallback?: Resolved, note = "fallback", from = ""): Resolved => {
    const t = tok(p);
    if (t) return { value: t.value, token: t.path, name: t.name ?? null, status: tokenStatus(t, session.evidence) };
    return fallback
      ? { value: fallback.value, token: fallback.token, name: fallback.name, status: `${note}: no ${p.split(".")[1]} found, using ${via(fallback, from)}` }
      : { value: "", token: null, name: null, status: "not_found" };
  };
  const use = (slot: DesignSlot, fallback?: Resolved, from = "") => picked(slot) ?? measured(slot, fallback, "fallback", from);

  // Ink and page as measured. They decide whether a print format needs paper colours, before any pick is looked at:
  // a pick changes one document, not what the brand's paper is.
  let text = measured("color.text", { value: "#1A1A1A", token: null, name: null, status: "" }, "default");
  let background = measured("color.background", { value: "#FFFFFF", token: null, name: null, status: "" }, "default");
  // a brand without any colour of its own leads with its text colour as measured, on paper too (as before picks existed)
  const lead = picked("color.text") ?? text;
  // Paper. A brand whose pages are dark on screen does not print its letters on black. Unless its own paper
  // documents are dark too, every print format gets white paper, the brand's own dark colour as ink and a
  // light tint of it as surface. Each of the three says that it was worked out, and from what.
  const forPaper = medium === "print" && isDark(background.value) && !ownPaperIsDark;
  if (forPaper) {
    const stated = (r: Resolved) => Number(r.status === "declared" || r.status === "confirmed");
    const darks = [measured("color.surface", background), background].filter((c) => c.token && contrast(c.value, "#FFFFFF") >= 7).sort((a, b) => stated(b) - stated(a) || contrast(b.value, "#FFFFFF") - contrast(a.value, "#FFFFFF"));
    text = darks[0]
      ? { ...darks[0], status: `computed: on white paper the text takes your dark ${darks[0].token === "color.background" ? "background" : "surface"} colour` }
      : { value: "#1A1A1A", token: null, name: null, status: "computed: near-black, because none of your dark colours is dark enough to read on white paper" };
    background = { value: "#FFFFFF", token: null, name: "White", status: "computed: paper is white. Your dark background is for screens, and none of your paper documents is dark" };
  }
  text = picked("color.text") ?? text;
  background = picked("color.background") ?? background;
  const surface =
    picked("color.surface") ??
    (forPaper
      ? { value: mix(text.value, background.value, 0.06), token: null, name: null, status: "computed: a light tint of the text colour, because your surface colour is made for dark pages" }
      : measured("color.surface", background, "fallback", "background"));

  // No colour is named or weighed as the primary: lead with a colour the brand does have (its accent, else its
  // secondary) before falling back to the text colour. Before, such a brand got black covers and table heads.
  const have = (slot: DesignSlot) => picked(slot) ?? (tok(slot) ? measured(slot) : null);
  const hued = (["color.accent", "color.secondary"] as const).map((slot) => ({ slot, r: have(slot) })).find((x) => x.r && !isNeutral(x.r.value));
  const primary =
    picked("color.primary") ??
    (!tok("color.primary") && hued ? { value: hued.r!.value, token: hued.r!.token, name: hued.r!.name, status: `fallback: no primary found, using ${hued.slot}` } : measured("color.primary", lead, "fallback", "text"));
  const best = (on: Resolved): Resolved => {
    const options = [background, { value: "#FFFFFF", token: null, name: "White", status: "" }, text].filter((o) => o.value);
    const pick = options.map((o) => ({ o, c: contrast(o.value, on.value) })).sort((a, b) => b.c - a.c)[0];
    return { value: pick.o.value, token: pick.o.token, name: pick.o.name, status: `computed: best contrast on ${on.token ?? on.value} (${pick.c.toFixed(1)}:1)` };
  };
  const accent = use("color.accent", primary, "primary");
  const colors: Colors = {
    text,
    background,
    surface,
    primary,
    secondary: use("color.secondary", primary, "primary"),
    accent,
    "on-primary": best(primary),
    "on-accent": best(accent),
  };
  // a secondary assumed from palette order, the same way master_brand.json does it
  if (!tok("color.secondary") && !picks["color.secondary"]) {
    const next = session.tokens.find((t) => t.$type === "color" && t.declared && t.status !== "accident" && !/^color\.(text|background|surface|accent|primary)$/.test(t.path) && !isNeutral(t.value));
    if (next && tok("color.primary")?.declared) colors.secondary = { value: next.value, token: next.path, name: next.name ?? null, status: "palette_order" };
  }
  return colors;
}

async function resolveBrand(session: Session): Promise<Brand> {
  const tok = (p: string) => session.tokens.find((t) => t.path === p && t.status !== "accident");
  const ownPaperIsDark = paperIsDark(session);
  const colors = resolveColors(session, "screen", ownPaperIsDark);
  const paper = resolveColors(session, "print", ownPaperIsDark);
  const paperDiffers = isDark(colors.background.value) && !ownPaperIsDark;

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
    paperDiffers,
    ownPaperIsDark,
    fonts,
    scale,
    headingWeight,
    scaleFonts: [...new Set(Object.values(scale ?? {}).map((r) => r?.font).filter((f): f is string => !!f))],
    palette: session.tokens.filter((t) => t.$type === "color" && t.status !== "accident").map((t) => ({ token: t.path, name: t.name ?? null, value: t.value })),
  };
}

// ----------------------------------------------------------------------------------- one document

type Fonts = Brand["fonts"];
const HEADING_ROLES: TypeRole[] = ["title", "h1", "h2"];
const isHeading = (role: TypeRole) => HEADING_ROLES.includes(role);

/** The two typefaces of one document: the brand's, unless the owner picked another for it. */
function docFonts(session: Session, brand: Brand, picks: Picks): Fonts {
  const h = picks["font.heading"];
  const b = picks["font.body"];
  if (!h && !b) return brand.fonts;
  const chosen = (value: string): Resolved => ({
    value,
    token: session.tokens.find((t) => t.$type === "fontFamily" && t.status !== "accident" && sameName(t.value) === sameName(value))?.path ?? null,
    name: null,
    status: "chosen",
  });
  // a role the brand has no typeface for follows the other role, also where that one was picked
  const follows = (r: Resolved) => /^(fallback|not_found)/.test(r.status);
  return {
    heading: h ? chosen(h.value) : b && follows(brand.fonts.heading) ? { ...chosen(b.value), status: "fallback: no heading typeface found, using the body typeface chosen by the owner" } : brand.fonts.heading,
    body: b ? chosen(b.value) : h && follows(brand.fonts.body) ? { ...chosen(h.value), status: "fallback: no body typeface found, using the heading typeface chosen by the owner" } : brand.fonts.body,
  };
}

function typography(a: Archetype, brand: Brand, fonts: Fonts = brand.fonts, picks: Picks = {}) {
  const roles: Record<string, { font: string; size: string; weight: number; line_height: number; source: string }> = {};
  const step = a.size_unit === "pt" ? 2 : 1; // half points in print, whole pixels on screen
  const floor = a.size_unit === "pt" ? 6 : 11;
  for (const role of TYPE_ROLES) {
    const cap = role === "body" ? 1 : (a.max_ratio[role] ?? 1);
    const own = brand.scale?.[role];
    const large = role === "title" || role === "h1" || role === "h2" || role === "lead";
    const ratio = own ? (large ? Math.min(own.ratio, cap) : role === "body" ? 1 : own.ratio) : cap;
    const size = Math.max(floor, Math.round(a.body_size * ratio * step) / step);
    const heading = isHeading(role);
    const face = heading ? fonts.heading : fonts.body;
    const measuredFace = heading ? brand.fonts.heading : brand.fonts.body;
    // A typeface the owner picked for this document beats the one the brand's type scale names for the role:
    // the pick is about this document, the scale about the brand.
    const picked = face !== measuredFace;
    const pick = picks[heading ? "font.heading" : "font.body"] ?? picks[heading ? "font.body" : "font.heading"];
    const sizeFrom = own
      ? large && own.ratio > cap
        ? `the brand's ${own.from}, kept in proportion and capped at ${cap}× body for this format`
        : `the brand's ${own.from}, in proportion to a ${a.body_size}${a.size_unit} body`
      : brand.scale
        ? `format default (${cap}× body); the brand's type scale has no size for this role`
        : `format default (${cap}× body); the brand states no type scale`;
    roles[role] = {
      font: picked ? face.value : (own?.font ?? face.value),
      size: `${size}${a.size_unit}`,
      weight: own?.weight ?? (heading ? brand.headingWeight : 400),
      line_height: Math.round((own?.line ?? (heading ? 1.15 : role === "caption" || role === "small" ? 1.35 : 1.45)) * 100) / 100,
      source: picked ? `typeface chosen by the owner for ${pick?.scope === "all" ? "every document" : "this document"} instead of ${(own?.font ?? measuredFace.value) || "none"}, not measured; size: ${sizeFrom}` : sizeFrom,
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

/** The owner's own examples of a document: the files whose pages were labelled as it. */
const isExampleOf = (item: PlanItem, f: Session["files"][number]) => item.covered_by.includes(f.id) || f.labels[0]?.doc_type === item.id;

function examples(session: Session, item: PlanItem, brand: Brand, colors: Colors, fonts: Fonts = brand.fonts) {
  const out = [];
  // a colour the owner picked for this document is not a stray colour in an example of it
  const paletteValues = [...brand.palette.map((p) => p.value), ...Object.values(colors).filter((c) => c.status === "chosen").map((c) => c.value)];
  for (const f of session.files) {
    if (!isExampleOf(item, f)) continue;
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
    if (measured.body_font && fonts.body.value && differs(measured.body_font, fonts.body.value)) drift.push({ what: "body typeface", expected: fonts.body.value, found: measured.body_font });
    // the type scale's title face excuses an example only while the heading typeface is the brand's own, not one picked for this document
    if (measured.heading_font && fonts.heading.value && differs(measured.heading_font, fonts.heading.value) && (fonts.heading !== brand.fonts.heading || differs(measured.heading_font, brand.scale?.title?.font)))
      drift.push({ what: "heading typeface", expected: fonts.heading.value, found: measured.heading_font });
    if (measured.text_color && (colors.text.token || colors.text.status === "chosen") && deltaE00(measured.text_color, colors.text.value) >= 5) drift.push({ what: "text colour", expected: colors.text.value, found: measured.text_color });
    for (const c of measured.colors_with_hue) if (paletteValues.length && !paletteValues.some((p) => deltaE00(p, c) < 5)) drift.push({ what: "colour outside the palette", expected: "a palette colour", found: c });
    // the first pages of the owner's own document, as pictures: what the design is to be held against
    const page_images = f.thumbs.slice(0, 2).map((t) => `/api/file?sessionId=${session.id}&name=${t}`);
    out.push({ source: f.name, file_id: f.id, kind: f.kind ?? "pdf", url: f.url ?? null, pages: f.pages, page_images, measured, drift });
  }
  return out;
}

/** The blocks of a format, each with its typeface and its colours as they stand in this document, and the contrast of every pair. */
function blocksOf(a: Archetype, type: ReturnType<typeof typography>, C: Colors, priced: boolean) {
  const color = (role: ColorRole) => ({ role, token: C[role].token, value: C[role].value });
  // A divider line has to show on the page. If its colour is (nearly) the background, it becomes a tint of the text colour.
  const rule = (role: ColorRole) => {
    const c = color(role);
    if (contrast(c.value, C.background.value) >= 1.12) return c;
    return { role, token: null, value: mix(C.text.value, C.background.value, 0.16), computed: "16 % of the text colour on the background, because the brand has no separate surface colour" };
  };
  return a.blocks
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
}

const isPriced = (item: PlanItem) => new RegExp(catalogue.priced).test(`${item.id.replace(/-/g, " ")} ${item.label}`.toLowerCase());
const hasColourPick = (picks: Picks) => DESIGN_SLOTS.some((s) => slotKind(s) === "color" && picks[s]);

function buildOne(session: Session, item: PlanItem, brand: Brand) {
  const archetypeId = item.archetype && ARCHETYPES[item.archetype] ? item.archetype : "report";
  const a = ARCHETYPES[archetypeId];
  const priced = isPriced(item);
  // what the owner picked by hand for this document, or for every document (card 6)
  const picks = picksFor(session, item.id);
  const fonts = docFonts(session, brand, picks);
  const type = typography(a, brand, fonts, picks);
  // a print format takes the brand's colours for paper, a screen format those for screens (mostly the same)
  const measuredColors = a.medium === "print" ? brand.paper : brand.colors;
  const resolved = hasColourPick(picks) ? resolveColors(session, a.medium, brand.ownPaperIsDark, picks) : measuredColors;
  const blocks = blocksOf(a, type, resolved, priced);

  const ex = examples(session, item, brand, resolved, fonts);
  // which logo this document carries and where: from the owner's own examples of it first
  const exIds = ex.map((e) => e.file_id);
  const forced = { on_light: picks["logo.on_light"]?.value, on_dark: picks["logo.on_dark"]?.value };
  const logos = chooseLogos(session.files, exIds, forced);
  const measuredLogos = forced.on_light || forced.on_dark ? chooseLogos(session.files, exIds) : logos;

  // Every pick, as the file states it: what was chosen, by whom, for which documents, instead of what, and what
  // the sources say about the chosen value. A pick is never listed as a measurement.
  const owner_choices = DESIGN_SLOTS.flatMap((slot) => {
    const pick = picks[slot];
    if (!pick) return [];
    const kind = slotKind(slot);
    const role = slot.split(".")[1];
    const logoRole = role as "on_light" | "on_dark";
    const entry = candidatePool(session, slot, brand.scaleFonts).find((e) => sameValue(slot, e.value, pick.value));
    const was =
      kind === "color" ? measuredColors[role as ColorRole] : kind === "font" ? brand.fonts[role as "heading" | "body"] : { value: measuredLogos[logoRole]?.source ?? "", status: measuredLogos[logoRole] ? "measured" : "not_found" };
    // a logo whose source has lost its crop cannot be shown: the ranking decides again, and the file says so
    const applied = kind !== "logo" || logos[logoRole]?.file_id === pick.value;
    // A document's own pick on top of a pick for all documents stands in place of that pick, not of the measured
    // value: taking it back leads to the pick for all documents, and the file and the card say so.
    const shared = pick.scope === "document" ? session.design_overrides?.[ALL_DOCUMENTS]?.[slot] : undefined;
    return [
      {
        part: slot,
        label: SLOT_LABEL[slot],
        value: kind === "logo" ? (entry?.name ?? pick.value) : pick.value,
        scope: pick.scope === "all" ? ("all documents" as const) : ("this document" as const),
        chosen_by: pick.chosen_by,
        chosen_at: pick.chosen_at,
        replaces: shared
          ? { value: kind === "logo" ? (session.files.find((f) => f.id === shared.value)?.name ?? shared.value) : shared.value, status: "chosen" }
          : { value: was.value, status: was.status },
        evidence: entry ? { share: entry.share, declared: entry.declared, sources: entry.sources, where: entry.where } : null,
        still_found: !!entry,
        applied,
        note: !applied
          ? "The source this logo was picked from has no logo any more, so the measured logo is used."
          : entry
            ? "Chosen by the owner, not measured. The brand's tokens stay as they are."
            : "Your sources no longer show this value. It stays in use because the owner chose it.",
      },
    ];
  });
  const chosen = (slot: DesignSlot): Chosen | undefined => {
    const c = owner_choices.find((x) => x.part === slot && x.applied);
    return c ? { by: c.chosen_by, at: c.chosen_at, scope: c.scope === "all documents" ? "all" : "document", replaces: c.replaces, evidence: c.evidence } : undefined;
  };
  const C = resolved === measuredColors ? resolved : (Object.fromEntries(Object.entries(resolved).map(([role, r]) => [role, r.status === "chosen" ? { ...r, chosen: chosen(`color.${role}` as DesignSlot) } : r])) as Colors);
  const logoRef = (l: LogoRef | null, slot: DesignSlot) => {
    if (!l) return null;
    const by = chosen(slot);
    return { url: l.url ?? `/api/file?sessionId=${session.id}&name=${l.image}`, source: l.source, found: l.how, background: l.background, tone: l.tone, vector_copy: l.vector, ...(l.found_by ? { found_by: l.found_by, confirmed: false } : {}), ...(by ? { chosen: by } : {}) };
  };

  const usedRoles = new Set<ColorRole>(a.blocks.flatMap((b) => [b.text, b.fill, b.header?.fill, b.header?.text, b.rule].filter(Boolean) as ColorRole[]));
  const used = [...[...usedRoles].map((r) => C[r]), fonts.heading, fonts.body];
  const count = (re: RegExp) => used.filter((u) => re.test(u.status)).length;
  // an open question does not hold up a part the owner has decided for this document
  const open = session.questions.filter((q) => q.status === "open" && used.some((u) => u.status !== "chosen" && u.token === q.token_path)).map((q) => q.title);
  const failing = blocks.flatMap((b) => b.contrast.filter((c) => !c.passes).map((c) => `${b.label}: ${c.pair} is ${c.ratio}:1, needs ${c.needs}:1`));
  const notes = [
    ...used.filter((u) => /^(fallback|default)/.test(u.status)).map((u) => u.status),
    ...failing,
    ...owner_choices.map((c) =>
      c.applied
        ? `${c.label}: ${c.value} is the owner's choice for ${c.scope}, not a measurement. It stands in place of ${c.replaces.value || "nothing"} (${c.replaces.status.replace(/^(fallback|computed|default): /, "")}).${c.still_found ? "" : " Your sources no longer show this value."}`
        : `${c.label}: ${c.note}`,
    ),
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
    logo: { on_light: logoRef(logos.on_light, "logo.on_light"), on_dark: logoRef(logos.on_dark, "logo.on_dark"), position: logos.position, position_from: logos.position_from },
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
    // values the owner picked by hand for this document in card 6; empty: everything above is as measured
    owner_choices,
    status: {
      // ready = text, background, primary and both typefaces come from the brand or were chosen by its owner, no question is open, every pair passes
      ready: !open.length && !failing.length && [C.text, C.background, C.primary, fonts.heading, fonts.body].every((v) => (v.token || /^computed/.test(v.status) || v.status === "chosen") && !/^(fallback|default|not_found)/.test(v.status)),
      values: {
        confirmed: count(/^confirmed$/),
        declared: count(/^declared$/),
        measured: count(/^measured$/),
        flexible: count(/^flexible$/),
        computed: count(/^computed/),
        assumed: count(/^(palette_order|fallback|default)/),
        chosen: owner_choices.filter((c) => c.applied).length,
      },
      open_questions: open,
      drift_in_examples: ex.reduce((n, e) => n + e.drift.length, 0),
      notes,
    },
    css_variables: css,
  };
}

export type DesignSystem = ReturnType<typeof buildOne>;

async function buildAll(session: Session) {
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
        chosen: d.status.values.chosen, // values the owner picked by hand for this document
      };
    }),
  };
  return { brand, items, index, documents };
}

export async function buildDesignSystems(session: Session) {
  const { index, documents } = await buildAll(session);
  return { index, documents };
}

// ----------------------------------------------------------------------------------- card 6: what can be picked, and picking

const PICKABLE: ColorRole[] = ["text", "background", "surface", "primary", "secondary", "accent"];
const NEUTRAL_SLOTS: DesignSlot[] = ["color.text", "color.background", "color.surface"];
const colourSlot = (role: ColorRole | undefined): DesignSlot | null => (role && PICKABLE.includes(role) ? (`color.${role}` as DesignSlot) : null);
const quoted = (labels: string[]) => {
  const names = [...new Set(labels)].map((l) => `“${l}”`);
  return names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(" and ");
};
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const unprefixed = (status: string) => status.replace(/^(fallback|computed|default): /, "").replace(/_/g, " ");

/**
 * What card 6 needs to let the owner pick: per part of the document the value in use, every value the sources
 * offer for it, and for each of those how it would stand in this very document. "How it would stand" is not
 * estimated: the document's colours and blocks are built once more with that value in place, and the notes
 * are read off the result (a pale colour that falls back to the text colour, a pair that stops being readable).
 */
function buildPicker(session: Session, item: PlanItem, brand: Brand, doc: DesignSystem, pools: Map<DesignSlot, PoolEntry[]>, otherDocuments: number): PickerDoc {
  const a = ARCHETYPES[doc.document.archetype.id];
  const drawn = a.blocks.filter((b) => !b.priced_only || doc.document.priced);
  const picks = picksFor(session, item.id);
  const fonts = docFonts(session, brand, picks);
  const type = typography(a, brand, fonts, picks);
  const measuredColors = a.medium === "print" ? brand.paper : brand.colors;
  const exIds = doc.examples.map((e) => e.file_id);
  const logos = chooseLogos(session.files, exIds, { on_light: picks["logo.on_light"]?.value, on_dark: picks["logo.on_dark"]?.value });
  const measuredLogos = chooseLogos(session.files, exIds);
  const failingNow = new Set(doc.blocks.flatMap((b) => b.contrast.filter((c) => !c.passes).map((c) => `${b.id}|${c.pair}`)));

  // a click on a block can change: its band, its table head, its coloured text, its typeface, its line, its plain text colour
  const blocks: PickerDoc["blocks"] = {};
  for (const b of drawn) {
    const text = colourSlot(b.text);
    const slots = [colourSlot(b.fill), colourSlot(b.header?.fill), text !== "color.text" ? text : null, isHeading(b.type) ? "font.heading" : "font.body", colourSlot(b.rule), text === "color.text" ? text : null, colourSlot(b.header?.text)];
    const uses: Partial<Record<DesignSlot, ColourUse>> = {};
    for (const [role, use] of [[b.rule, "line"], [b.header?.text, "text"], [b.text, "text"], [b.header?.fill, "fill"], [b.fill, "fill"]] as const) {
      const slot = colourSlot(role);
      if (slot) uses[slot] = use;
    }
    blocks[b.id] = { label: b.label, slots: [...new Set(slots.filter((s): s is DesignSlot => !!s))], uses };
  }

  const colourOption = (slot: DesignSlot, value: string): Pick<Alternative, "fit" | "preview"> => {
    const role = slot.split(".")[1] as ColorRole;
    const C = resolveColors(session, a.medium, brand.ownPaperIsDark, { ...picks, [slot]: { value, scope: "document", chosen_by: "", chosen_at: "" } });
    const built = blocksOf(a, type, C, doc.document.priced);
    const of = (id: string) => built.find((x) => x.id === id)!;
    const notes: string[] = [];
    const asText = drawn.filter((b) => b.text === role && of(b.id).colors.text.computed);
    if (asText.length) {
      const under = of(asText[0].id).colors.fill?.value ?? C.background.value;
      notes.push(`Too light to read as text in ${quoted(asText.map((b) => b.label))} (${contrast(value, under).toFixed(1)}:1): the text colour is used there instead.`);
    }
    const asLine = drawn.filter((b) => b.rule === role && of(b.id).colors.rule?.computed);
    if (asLine.length) notes.push(`Too close to the page colour to show as a line in ${quoted(asLine.map((b) => b.label))}: a tint of the text colour is drawn instead.`);
    const fails = built.flatMap((b) => b.contrast.filter((c) => !c.passes && !failingNow.has(`${b.id}|${c.pair}`)).map((c) => ({ label: b.label, ...c })));
    if (fails.length) notes.push(`${upperFirst(fails[0].pair)} in “${fails[0].label}” would reach ${fails[0].ratio}:1 and needs ${fails[0].needs}:1${fails.length > 1 ? `, and ${fails.length - 1} more ${fails.length === 2 ? "pair" : "pairs"} would stop being readable` : ""}.`);

    // the first place this document draws the role in each way (band, text, line), as it would look
    const band = drawn.find((b) => b.fill === role);
    const head = drawn.find((b) => b.header?.fill === role);
    const words = drawn.find((b) => b.text === role);
    const line = drawn.find((b) => b.rule === role);
    const preview: NonNullable<Alternative["preview"]> = {};
    if (role === "background") preview.page = { background: C.background.value, color: C.text.value, part: "Page" };
    if (band) preview.fill = { background: of(band.id).colors.fill.value, color: of(band.id).colors.text.value, part: band.label };
    else if (head) preview.fill = { background: of(head.id).colors.header_fill.value, color: of(head.id).colors.header_text.value, part: `${head.label}, head row` };
    if (words) preview.text = { background: of(words.id).colors.fill?.value ?? C.background.value, color: of(words.id).colors.text.value, part: words.label };
    if (line) preview.line = { background: C.background.value, color: of(line.id).colors.rule.value, part: line.label };
    // a role this document does not draw: the colour itself, with black or white on it
    if (!Object.keys(preview).length) preview.fill = { background: C[role].value, color: contrast("#FFFFFF", C[role].value) >= contrast("#000000", C[role].value) ? "#FFFFFF" : "#000000", part: "" };
    return { fit: { ok: !notes.length, note: notes.join(" ") || null }, preview };
  };

  const slotInfo = (slot: DesignSlot): PickerSlot => {
    const kind = slotKind(slot);
    const role = slot.split(".")[1];
    const logoRole = role as "on_light" | "on_dark";
    const fontRole = role as "heading" | "body";
    // what this document shows now (a brand guide's type scale can name more than one face for the headings), and what it shows without a pick
    const current =
      kind === "color"
        ? [doc.colors[role as ColorRole].value]
        : kind === "font"
          ? [...new Set(TYPE_ROLES.filter((r) => isHeading(r) === (role === "heading")).map((r) => type[r].font))]
          : [logos[logoRole]?.file_id ?? ""];
    const was =
      kind === "color"
        ? measuredColors[role as ColorRole]
        : kind === "font"
          ? brand.fonts[fontRole]
          : { value: measuredLogos[logoRole]?.file_id ?? "", status: measuredLogos[logoRole] ? "measured" : "not_found" };
    const choice = doc.owner_choices.find((c) => c.part === slot && c.applied);
    const status = kind === "color" ? doc.colors[role as ColorRole].status : kind === "font" ? fonts[fontRole].status : choice ? "chosen" : was.status;

    const entries = [...(pools.get(slot) ?? [])];
    // A value in use that the sources do not offer for this part (a default, a paper colour that was worked out,
    // a pick the sources no longer show) is listed as what it is, so the owner sees what stands there.
    for (const v of [...new Set([...current, was.value])].filter(Boolean))
      if (!entries.some((e) => sameValue(slot, e.value, v)))
        entries.unshift({ value: v, name: kind === "color" && sameValue(slot, v, was.value) ? measuredColors[role as ColorRole].name : null, origin: "in-use", token: null, share: null, declared: false, where: sameValue(slot, v, was.value) ? `not measured for this part: ${unprefixed(was.status)}` : "no longer in your sources", sources: [], source_count: 0 });

    const alternatives: Alternative[] = entries.map((e) => ({
      ...e,
      label: kind === "color" ? `${e.name ? `${e.name} · ` : ""}${e.value}` : (kind === "logo" ? (e.name ?? e.value) : e.value),
      current: current.some((v) => sameValue(slot, v, e.value)),
      measured_pick: !!was.value && sameValue(slot, e.value, was.value),
      ...(kind === "color"
        ? colourOption(slot, e.value)
        : { fit: ((): Fit => {
            const f = kind === "logo" ? session.files.find((x) => x.id === e.value) : undefined;
            const note = f?.logo ? logoMisfit(f, logoRole === "on_light" ? "light" : "dark") : null;
            return { ok: !note, note };
          })() }),
    }));
    const pickable = alternatives.filter((x) => !x.current && !x.ruled_out).length;
    const neutralOnPaper = NEUTRAL_SLOTS.includes(slot) && brand.paperDiffers;
    return {
      slot,
      label: SLOT_LABEL[slot],
      current: current[0] ?? "",
      current_label: alternatives.filter((x) => x.current).map((x) => x.label).join(" and "),
      status,
      chosen: choice ? { scope: choice.scope === "all documents" ? "all" : "document", at: choice.chosen_at, replaces: choice.replaces } : null,
      used_by: kind === "logo" ? ["Logo"] : [...(slot === "color.background" ? ["Page"] : []), ...drawn.filter((b) => blocks[b.id].slots.includes(slot)).map((b) => b.label)],
      alternatives,
      can_apply_to_all: otherDocuments > 0 && !neutralOnPaper,
      note:
        kind === "logo" && !entries.length
          ? "No logo was found in your sources."
          : !pickable && !choice
            ? kind === "logo"
              ? "Only this one logo was found in your sources."
              : current[0]
                ? "Your sources show only this one value for it. Add another file or page in card 2 to get a choice."
                : "Your sources show no value for it. Add another file or page in card 2."
            : null,
      all_note: neutralOnPaper ? "Your screens are dark and your paper is not, so this one is picked per document." : otherDocuments > 0 ? null : "This is the only document on your plan.",
    };
  };

  return {
    document: item.id,
    label: item.label,
    slots: Object.fromEntries(DESIGN_SLOTS.map((s) => [s, slotInfo(s)])) as Record<DesignSlot, PickerSlot>,
    blocks,
    paper: ["color.background", "color.text"],
    other_documents: otherDocuments,
  };
}

const poolsOf = (session: Session, brand: Brand) => new Map(DESIGN_SLOTS.map((s) => [s, candidatePool(session, s, brand.scaleFonts)]));

/** The design systems plus, per document, what the owner can pick in card 6. The picker is for the page; it is not part of any file. */
export async function buildDesignSystemsWithPicker(session: Session) {
  const { brand, items, index, documents } = await buildAll(session);
  const pools = poolsOf(session, brand);
  const picker: Record<string, PickerDoc> = {};
  for (const item of items) picker[item.id] = buildPicker(session, item, brand, documents[item.id], pools, items.length - 1);
  return { index, documents, picker };
}

/** A pick that cannot be taken: the message says why, in words for the owner. */
export class DesignChoiceError extends Error {}
export type DesignChoiceInput = { doc: unknown; slot?: unknown; value?: unknown; reset?: unknown };

/**
 * Store, change or take back a pick of card 6 on the session (nothing is saved here).
 *   { doc, slot, value }        pick `value` for that part of that document; doc "*": for every document
 *   { doc, slot, value: null }  take that pick back
 *   { doc, reset: true }        take back every pick of that document ("*": every pick made for all documents)
 * Only a value the sources show for that part can be picked. Picking the value that stands there anyway takes
 * the pick back instead of storing a "choice" that changes nothing. Tokens, questions and rules are not touched.
 */
export async function applyDesignChoice(session: Session, input: DesignChoiceInput): Promise<void> {
  const items = session.plan.filter((p) => p.selected || p.covered_by.length);
  const forAll = input.doc === ALL_DOCUMENTS;
  const item = items.find((p) => p.id === input.doc);
  if (!forAll && !item) throw new DesignChoiceError("no design system for that document");
  const doc = forAll ? ALL_DOCUMENTS : item!.id;
  if (input.reset) return clearDesignChoices(session, doc);
  if (!isDesignSlot(input.slot)) throw new DesignChoiceError(`slot must be one of: ${DESIGN_SLOTS.join(", ")}`);
  const slot = input.slot;
  if (input.value === null || input.value === undefined || input.value === "") return writeDesignChoice(session, doc, slot, null);
  if (typeof input.value !== "string") throw new DesignChoiceError("value must be a string, or null to take the pick back");

  const brand = await resolveBrand(session);
  const part = SLOT_LABEL[slot].toLowerCase();
  const entry = candidatePool(session, slot, brand.scaleFonts).find((e) => sameValue(slot, e.value, input.value as string));
  if (!entry) throw new DesignChoiceError(`“${input.value}” is not one of the values your sources show for the ${part}`);
  if (entry.ruled_out) throw new DesignChoiceError(`you decided against ${entry.value} in card 4, so it cannot be picked for the ${part}`);
  if (forAll && NEUTRAL_SLOTS.includes(slot) && brand.paperDiffers) throw new DesignChoiceError(`your screens are dark and your paper is not, so the ${part} is picked per document`);

  // what stands in a document for this part, given the picks that apply to it
  const standing = (p: PlanItem, picks: Picks): { value: string; status: string; label?: string } => {
    const a = ARCHETYPES[p.archetype && ARCHETYPES[p.archetype] ? p.archetype : "report"];
    const role = slot.split(".")[1];
    if (slotKind(slot) === "color") return (hasColourPick(picks) ? resolveColors(session, a.medium, brand.ownPaperIsDark, picks) : a.medium === "print" ? brand.paper : brand.colors)[role as ColorRole];
    if (slotKind(slot) === "font") return docFonts(session, brand, picks)[role as "heading" | "body"];
    const logo = chooseLogos(session.files, session.files.filter((f) => isExampleOf(p, f)).map((f) => f.id), { on_light: picks["logo.on_light"]?.value, on_dark: picks["logo.on_dark"]?.value })[role as "on_light" | "on_dark"];
    // a logo is compared by its source file and recorded by that file's name, which a reader of the brand file can make sense of
    return { value: logo?.file_id ?? "", status: logo ? "measured" : "not_found", label: logo?.source ?? "" };
  };
  const without = (p: PlanItem, scope: "document" | "all") => {
    const picks = picksFor(session, p.id);
    // for one document: what it shows without a pick of its own; for all: what it shows without any pick for this part
    if (scope === "all" || picks[slot]?.scope === "document") delete picks[slot];
    if (scope === "document") {
      const shared = session.design_overrides?.[ALL_DOCUMENTS]?.[slot];
      if (shared) picks[slot] = { ...shared, scope: "all" };
    }
    return standing(p, picks);
  };
  const stamp = (replaced: { value: string; status: string; label?: string }) => ({ value: entry.value, chosen_by: "onboarding user", chosen_at: new Date().toISOString(), replaced: { value: replaced.label ?? replaced.value, status: replaced.status } });

  if (!forAll) {
    const was = without(item!, "document");
    return writeDesignChoice(session, doc, slot, sameValue(slot, was.value, entry.value) ? null : stamp(was));
  }
  // For every document: one pick replaces the documents' own picks for this part. That is what "all" says.
  for (const key of Object.keys(session.design_overrides ?? {})) if (key !== ALL_DOCUMENTS && session.design_overrides?.[key]?.[slot]) writeDesignChoice(session, key, slot, null);
  const stood = items.map((p) => without(p, "all"));
  const same = stood.length > 0 && stood.every((s) => sameValue(slot, s.value, entry.value));
  const agree = stood.every((s) => s.value === stood[0]?.value);
  writeDesignChoice(session, doc, slot, same ? null : stamp(agree && stood[0] ? stood[0] : { value: "", status: "differs from document to document" }));
}
