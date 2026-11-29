// Card 6: the owner clicks a part of a document's picture and picks another value for it.
//
// What can be picked is only what the sources show: the rivals the analysis weighed for that role, the
// colours and typefaces of the rest of the palette, the logo crops found in the other sources. Nothing is
// typed in and nothing is made up. A pick is stored on the session per document and part
// (session.design_overrides); "*" stands for every document, and a document's own pick wins over it.
//
// A pick is not a measurement and not an answer to a question of card 4: tokens, questions, rules and the
// rule set version stay exactly as they are. The design system of that document takes the picked value and
// marks it "chosen"; the brand file lists the picks next to the measured values, never instead of them.
//
// Pure code without server imports: the browser uses it for the names of the click targets and for the
// preview between a click and the server's answer; design-system.ts uses it to apply the picks.

import { scanLogo } from "./logo-choice";
import type { Candidate, DesignChoice, DesignSlot, Session, Token } from "./types";

export const ALL_DOCUMENTS = "*";
export const DESIGN_SLOTS: readonly DesignSlot[] = [
  "color.primary", "color.secondary", "color.accent", "color.text", "color.background", "color.surface",
  "font.heading", "font.body",
  "logo.on_light", "logo.on_dark",
];
export const isDesignSlot = (s: unknown): s is DesignSlot => typeof s === "string" && (DESIGN_SLOTS as readonly string[]).includes(s);
export const SLOT_LABEL: Record<DesignSlot, string> = {
  "color.primary": "Primary colour",
  "color.secondary": "Secondary colour",
  "color.accent": "Accent colour",
  "color.text": "Text colour",
  "color.background": "Background colour",
  "color.surface": "Surface colour",
  "font.heading": "Heading typeface",
  "font.body": "Body typeface",
  "logo.on_light": "Logo on light backgrounds",
  "logo.on_dark": "Logo on dark backgrounds",
};
export const slotKind = (slot: DesignSlot): "color" | "font" | "logo" => slot.split(".")[0] as "color" | "font" | "logo";

/** Typeface names compare without case, spaces or hyphens ("ABCDiatype" is "ABC Diatype"); colours without case. */
const fontKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
export const sameValue = (slot: DesignSlot, a: string, b: string) => (slotKind(slot) === "font" ? fontKey(a) === fontKey(b) : slotKind(slot) === "color" ? a.toUpperCase() === b.toUpperCase() : a === b);

// ------------------------------------------------------------------------------- the picks of one document

/** A stored pick as it applies to one document: its own, or one made for every document. */
export type AppliedChoice = DesignChoice & { scope: "document" | "all" };
export type Picks = Partial<Record<DesignSlot, AppliedChoice>>;

/** The picks that apply to one document: those made for every document, overlaid by its own. */
export function picksFor(session: Session, docId: string): Picks {
  const out: Picks = {};
  const take = (key: string, scope: AppliedChoice["scope"]) => {
    for (const [slot, choice] of Object.entries(session.design_overrides?.[key] ?? {})) if (isDesignSlot(slot) && choice?.value) out[slot] = { ...choice, scope };
  };
  take(ALL_DOCUMENTS, "all");
  take(docId, "document");
  return out;
}

/** Store or remove one pick. `choice` null removes it. Empty entries are not kept. */
export function writeDesignChoice(session: Session, doc: string, slot: DesignSlot, choice: DesignChoice | null) {
  const all = (session.design_overrides ??= {});
  const own = (all[doc] ??= {});
  if (choice) own[slot] = choice;
  else delete own[slot];
  for (const key of Object.keys(all)) if (!Object.keys(all[key]).length) delete all[key];
  if (!Object.keys(all).length) delete session.design_overrides;
}

/** Remove every pick of one document ("*": the picks made for all documents). */
export function clearDesignChoices(session: Session, doc: string) {
  if (!session.design_overrides) return;
  delete session.design_overrides[doc];
  if (!Object.keys(session.design_overrides).length) delete session.design_overrides;
}

// ------------------------------------------------------------------------------- what the sources offer for a part

/**
 * One value the sources show for a part.
 *   in-use      what stands in the document now although the sources do not offer it for this part: a default, a
 *               fallback, a paper colour that was worked out, a pick the sources no longer show
 *   same-token  a rival the analysis weighed for this very role: only these have a share of its evidence
 *   question    an option of this role's question in card 4 that the list above does not hold
 *   related     measured for a neighbouring role (the accent, a named palette colour, the other typeface)
 *   palette     a value of the rest of the palette (a neutral for a brand colour, a brand colour for a neutral)
 *   type-scale  a typeface the brand guide's type scale names
 *   variant     almost the same colour as a rival above (ΔE00 < 5), as some source has it
 *   logo        the logo crop of one source
 */
export type PoolEntry = {
  value: string; // hex, typeface name, or for a logo the id of its source file
  name: string | null; // the name the brand gives a colour; for a logo the source's name
  origin: "in-use" | "same-token" | "question" | "related" | "palette" | "type-scale" | "variant" | "logo";
  token: string | null; // the token whose evidence this value comes from
  share: number | null; // share of the weighted evidence for this role; null where the value was not weighed for this role
  declared: boolean; // a source names it in writing
  where: string; // one line, in plain words: where it comes from
  sources: string[]; // up to four places it was seen
  source_count: number;
  sample?: string;
  detail?: string;
  ruled_out?: boolean; // the owner decided against it in a question of card 4: it cannot be picked here
  logo?: { image: string; background: string; tone: string | null };
};

const NEUTRAL_SLOTS = ["color.text", "color.background", "color.surface"];
const ROLE_WORDS: Record<string, string> = {
  "color.primary": "your primary colour", "color.secondary": "your secondary colour", "color.accent": "your accent colour",
  "color.text": "your text colour", "color.background": "your background colour", "color.surface": "your surface colour",
  "font.heading": "your heading typeface", "font.body": "your body typeface",
};
const tokenWords = (t: Token) => ROLE_WORDS[t.path] ?? (t.name ? `“${t.name}” in your palette` : "another colour in your palette");
const pct = (share: number) => `${Math.round(share * 100)} %`;
const seenIn = (sources: string[]) => (sources.length ? `seen in ${sources[0]}${sources.length > 1 ? ` and ${sources.length - 1} more ${sources.length === 2 ? "place" : "places"}` : ""}` : "");

/** Values the owner decided against in card 4: the option not taken of an A/B answer. The design systems list them under rules.avoid. */
function ruledOut(session: Session, kind: "color" | "font"): string[] {
  return session.questions.filter((q) => q.kind === kind && q.status === "answered" && (q.answer?.choice === "A" || q.answer?.choice === "B")).map((q) => q.options.find((o) => o.key !== q.answer!.choice)!.value);
}

/**
 * Every value the sources show for one part, the measured rivals of that role first. The same for every
 * document: whether a value fits a particular document is worked out where the document is built.
 * `scaleFonts`: typefaces a brand guide's type scale names (read on the server).
 */
export function candidatePool(session: Session, slot: DesignSlot, scaleFonts: string[] = []): PoolEntry[] {
  const kind = slotKind(slot);
  if (kind === "logo") {
    // the logo the brand scan named comes last: offered by its address, not cropped, never confirmed
    const scanned: PoolEntry[] = session.files
      .filter((f) => !f.logo && scanLogo(f))
      .map((f) => ({
        value: f.id, name: f.name, origin: "logo" as const, token: null, share: null, declared: false,
        where: "named by Firecrawl's brand scan of the website, not cropped here, not confirmed",
        sources: [f.name], source_count: 1,
        logo: { image: scanLogo(f)!.url, background: "#FFFFFF", tone: null },
      }));
    return [...session.files
      .filter((f) => f.logo)
      .map((f) => ({
        value: f.id,
        name: f.name,
        origin: "logo" as const,
        token: null,
        share: null,
        declared: false,
        where: `${f.logo!.how} · ${f.logo!.confirmed ? "confirmed by you" : f.logo!.picked_by === "model" ? "picked by a local vision model, not confirmed" : "picked by code, not confirmed"}`,
        sources: [f.name],
        source_count: 1,
        logo: { image: `/api/file?sessionId=${session.id}&name=${f.logo!.image}`, background: f.logo!.background ?? "#FFFFFF", tone: f.logo!.tone ?? null },
      })), ...scanned];
  }

  const out: PoolEntry[] = [];
  const seen = new Set<string>();
  const avoid = ruledOut(session, kind);
  const key = (v: string) => (kind === "font" ? fontKey(v) : v.toUpperCase());
  const add = (e: Omit<PoolEntry, "source_count" | "sources"> & { sources?: string[] }) => {
    const value = kind === "color" ? e.value.toUpperCase() : e.value;
    if (!value || (kind === "color" && !/^#[0-9A-F]{6}$/.test(value)) || seen.has(key(value))) return;
    seen.add(key(value));
    const sources = e.sources ?? [];
    out.push({ ...e, value, sources: sources.slice(0, 4), source_count: sources.length, ...(avoid.some((a) => sameValue(slot, a, value)) ? { ruled_out: true } : {}) });
  };
  const tokens = session.tokens.filter((t) => t.status !== "accident" && t.$type === (kind === "color" ? "color" : "fontFamily"));
  const own = tokens.find((t) => t.path === slot);
  const ofCandidate = (c: Candidate) => ({ declared: c.declared, sources: c.sources, sample: c.sample, detail: c.detail });

  // 1. the rivals weighed for this role, in the order of their share
  for (const c of own?.score_breakdown ?? [])
    add({ value: c.value, name: own && sameValue(slot, c.value, own.value) ? (own.name ?? null) : null, origin: "same-token", token: slot, share: c.share, where: seenIn(c.sources) || `weighed for ${ROLE_WORDS[slot]}`, ...ofCandidate(c) });
  if (own) add({ value: own.value, name: own.name ?? null, origin: "same-token", token: slot, share: null, declared: own.declared, where: own.declared ? "stated in your sources" : "measured in your sources" });

  // 2. both options of this role's question, also where one ranks below the list
  for (const q of session.questions.filter((q) => q.token_path === slot))
    for (const o of q.options) add({ value: o.value, name: null, origin: "question", token: slot, share: o.share, declared: o.declared, where: `an option of “${q.title}” in card 4`, sample: o.sample, detail: o.detail });

  // 3. what was measured for the neighbouring roles: a brand colour for a brand colour, a neutral for a neutral
  const family = (t: Token) => (kind === "font" ? true : NEUTRAL_SLOTS.includes(t.path) === NEUTRAL_SLOTS.includes(slot));
  for (const t of tokens.filter((t) => t.path !== slot && family(t))) {
    const lead = t.score_breakdown.find((c) => sameValue(slot, c.value, t.value));
    add({ value: t.value, name: t.name ?? null, origin: "related", token: t.path, share: null, declared: t.declared, where: `${tokenWords(t)}${lead ? `, ${seenIn(lead.sources)}` : ""}`, sources: lead?.sources, sample: lead?.sample, detail: lead?.detail });
    for (const c of t.score_breakdown.filter((c) => c.share >= 0.05))
      add({ value: c.value, name: null, origin: "related", token: t.path, share: null, where: `${pct(c.share)} of what was measured for ${tokenWords(t)}`, ...ofCandidate(c) });
  }
  if (kind === "font") for (const f of scaleFonts) add({ value: f, name: null, origin: "type-scale", token: null, share: null, declared: true, where: "named in your brand guide's type scale" });

  // 4. the rest of the palette, as values only
  if (kind === "color") for (const t of tokens.filter((t) => t.path !== slot && !family(t))) add({ value: t.value, name: t.name ?? null, origin: "palette", token: t.path, share: null, declared: t.declared, where: tokenWords(t) });

  // 5. near values of the rivals above: almost the same colour, but the exact value some source has
  if (kind === "color")
    for (const c of own?.score_breakdown ?? [])
      for (const v of c.variants.slice(0, 3)) add({ value: v, name: null, origin: "variant", token: slot, share: null, declared: false, where: `almost the same as ${c.value}, counted together with it`, sources: [] });
  return out;
}

// ------------------------------------------------------------------------------- what the page gets: one document's parts and their choices

export type Fit = { ok: boolean; note: string | null };
/** How a part of a document draws a colour: as a band (or a table's head row), as text, as a line, or as the page itself. */
export type ColourUse = "fill" | "text" | "line" | "page";
export type Alternative = PoolEntry & {
  label: string; // "Hero blue · #004FE1", "ABC Diatype", the source of a logo
  current: boolean; // in use in this document right now
  measured_pick: boolean; // what this document shows without any pick: measured, or a default or fallback where nothing was
  fit: Fit;
  /**
   * A colour as it would stand in this document, per way the document draws that role: on what, with which
   * text, in which part (the first one that draws it that way). Read off a trial build, not estimated.
   */
  preview?: Partial<Record<ColourUse, { background: string; color: string; part: string }>>;
};
export type PickerSlot = {
  slot: DesignSlot;
  label: string;
  current: string; // the value in use; "" when the sources have none
  current_label: string;
  status: string; // the design system's own status word for it: measured, declared, chosen, "fallback: …"
  chosen: { scope: "document" | "all"; at: string; replaces: { value: string; status: string } } | null;
  used_by: string[]; // labels of the parts of this document that draw it; empty: this document does not draw it
  alternatives: Alternative[]; // the current value included
  can_apply_to_all: boolean;
  note: string | null; // why there is nothing to pick
  all_note: string | null; // why a pick cannot be made for all documents
};
export type PickerDoc = {
  document: string;
  label: string;
  slots: Record<DesignSlot, PickerSlot>;
  /** per block of the document: its label, the parts a click on it can change (the most specific first), and how it draws each colour */
  blocks: Record<string, { label: string; slots: DesignSlot[]; uses: Partial<Record<DesignSlot, ColourUse>> }>;
  paper: DesignSlot[];
  other_documents: number;
};

/** What a click in the picture, or on a line of the facts, points at. */
export type PickTarget =
  | { kind: "block"; block: string }
  | { kind: "logo"; on: "light" | "dark" }
  | { kind: "sheet"; title: string; blocks: string[] | null } // blocks null: only the paper itself
  | { kind: "slot"; slot: DesignSlot };

const uniq = <T,>(list: T[]) => [...new Set(list)];

export function targetSlots(info: PickerDoc, target: PickTarget): DesignSlot[] {
  if (target.kind === "block") return info.blocks[target.block]?.slots ?? [];
  if (target.kind === "logo") return target.on === "dark" ? ["logo.on_dark", "logo.on_light"] : ["logo.on_light", "logo.on_dark"];
  if (target.kind === "slot") return [target.slot];
  if (!target.blocks) return info.paper;
  return uniq([...target.blocks.flatMap((b) => info.blocks[b]?.slots ?? []), ...info.paper, "logo.on_light", "logo.on_dark"] as DesignSlot[]);
}

export function targetTitle(info: PickerDoc, target: PickTarget): string {
  if (target.kind === "block") return info.blocks[target.block]?.label ?? target.block;
  if (target.kind === "logo") return "Logo";
  if (target.kind === "slot") return SLOT_LABEL[target.slot];
  return target.title;
}

/**
 * Is there something to pick for this part: another value that fits this document, or a pick to take back?
 * A part whose only other values would not be readable here is not offered as a target in the picture. Its
 * sheet still lists them, with the note on why they do not fit.
 */
export const slotHasChoice = (s: PickerSlot | undefined) => !!s && (!!s.chosen || s.alternatives.some((a) => !a.current && !a.ruled_out && a.fit.ok));
export const targetHasChoice = (info: PickerDoc, target: PickTarget) => targetSlots(info, target).some((s) => slotHasChoice(info.slots[s]));

/** The accessible name of a click target: "Subject: primary colour Hero blue · #004FE1. Change". */
export function targetName(info: PickerDoc, target: PickTarget): string {
  const parts = targetSlots(info, target)
    .map((s) => info.slots[s])
    .filter((s) => s && (s.current || slotHasChoice(s)))
    .slice(0, 2)
    .map((s) => `${s.label.toLowerCase()} ${s.current_label || "none found"}`);
  const title = targetTitle(info, target);
  if (target.kind === "slot") return `${title}: ${info.slots[target.slot]?.current_label || "none found"}. Change`;
  return `${title}${parts.length ? `: ${parts.join(", ")}` : ""}. Change`;
}

// ------------------------------------------------------------------------------- the preview between a click and the server's answer

type PreviewColor = { role?: string; value: string; status?: string };
type PreviewType = { font: string };
type PreviewDoc = {
  colors: Record<string, PreviewColor>;
  typography: { roles: Record<string, PreviewType> };
  blocks: { type_role: string; typography: PreviewType; colors: Record<string, PreviewColor> }[];
  logo?: { on_light: unknown; on_dark: unknown } | null;
};
const HEADING_ROLES = ["title", "h1", "h2"];

/**
 * The document with one value swapped, for the moment between the click and the server's answer. It swaps
 * the value wherever the document draws that role and nothing more: what follows from it (the text colour
 * on a new band, a pale colour that falls back to the text colour) is the server's to work out, and its
 * rebuilt design replaces this picture as soon as the save has landed.
 */
export function previewDoc<T extends PreviewDoc>(doc: T, slot: DesignSlot, alt: Pick<Alternative, "value" | "name" | "where" | "logo">): T {
  const kind = slotKind(slot);
  const role = slot.split(".")[1];
  if (kind === "color") {
    const swap = (c: PreviewColor) => (c.role === role ? { ...c, value: alt.value } : c);
    return {
      ...doc,
      colors: { ...doc.colors, ...(doc.colors[role] ? { [role]: { ...doc.colors[role], value: alt.value, status: "chosen" } } : {}) },
      blocks: doc.blocks.map((b) => ({ ...b, colors: Object.fromEntries(Object.entries(b.colors).map(([k, c]) => [k, swap(c)])) })),
    };
  }
  if (kind === "font") {
    const mine = (r: string) => HEADING_ROLES.includes(r) === (role === "heading");
    return {
      ...doc,
      typography: { ...doc.typography, roles: Object.fromEntries(Object.entries(doc.typography.roles).map(([r, t]) => [r, mine(r) ? { ...t, font: alt.value } : t])) },
      blocks: doc.blocks.map((b) => (mine(b.type_role) ? { ...b, typography: { ...b.typography, font: alt.value } } : b)),
    };
  }
  if (!alt.logo) return doc;
  const ref = { url: alt.logo.image, source: alt.name ?? "", found: alt.where, background: alt.logo.background, tone: alt.logo.tone, vector_copy: false };
  return { ...doc, logo: { on_light: null, on_dark: null, position: null, position_from: null, ...doc.logo, [role]: ref } };
}

// ------------------------------------------------------------------------------- the brand file

/**
 * The picks as the brand file lists them: next to the measured values, never in their place. A logo is
 * named by its source, not by a file id nobody outside this session can read.
 */
export function designChoicesExport(session: Session) {
  // the documents that have a design system: ticked on the plan, or shown by a file (as buildAll and document_plan take them)
  const plan = new Map(session.plan.filter((p) => p.selected || p.covered_by.length).map((p) => [p.id, p.label]));
  const out: {
    document: string;
    document_label: string;
    part: DesignSlot;
    part_label: string;
    value: string;
    chosen_by: string;
    chosen_at: string;
    replaced_when_chosen: { value: string; status: string } | null;
    note: string;
  }[] = [];
  for (const [doc, picks] of Object.entries(session.design_overrides ?? {})) {
    if (doc !== ALL_DOCUMENTS && !plan.has(doc)) continue; // a pick for a document that left the plan applies to nothing
    for (const [slot, choice] of Object.entries(picks)) {
      if (!isDesignSlot(slot) || !choice?.value) continue;
      const logoSource = slotKind(slot) === "logo" ? session.files.find((f) => f.id === choice.value)?.name : undefined;
      out.push({
        document: doc,
        document_label: doc === ALL_DOCUMENTS ? "every document" : (plan.get(doc) ?? doc),
        part: slot,
        part_label: SLOT_LABEL[slot],
        value: slotKind(slot) === "logo" ? (logoSource ?? "a source that is no longer part of this session") : choice.value,
        chosen_by: choice.chosen_by,
        chosen_at: choice.chosen_at,
        replaced_when_chosen: choice.replaced ?? null,
        note: `Chosen by the owner for the design of ${doc === ALL_DOCUMENTS ? "every document" : "this document"}. Not a measurement and not a brand-wide rule: the tokens and the contract values above stay as measured.`,
      });
    }
  }
  return out;
}
