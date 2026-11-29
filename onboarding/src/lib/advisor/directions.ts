// The three directions shown first (docs/plans/brand-advisor.md, section 2, step 1b).
// Code measures, models only name: nothing here calls a model. The directions and their order per sector come from
// data/advisor-directions.json (hand-written, no colour values); every colour is computed by palette.ts from the
// company's own colour. A value the company's own material fixes is never changed by a direction.

import data from "../../../data/advisor-directions.json";
import { contrast, deltaE00, hexToOklch, isNeutral } from "../color";
import type { BrandTheme } from "../../components/proof";
import type { Session } from "../types";
import { buildPalette } from "./palette";
import { isSystemFace } from "./thin";
import type { Constraint, Direction } from "./types";

type RawDirection = { id: string; name: string; description: string; axes: Record<string, string>; pairing: { heading: string; body: string } };
const DIRECTIONS = data.directions as RawDirection[];
const GROUPS = data.groups as { id: string; sectors: string[]; order: string[] }[];
const KEYS = ["A", "B", "C"] as const;

const norm = (s: string) => s.trim().toLowerCase();

/** The colour paths in the order the design system uses: primary, else accent, else secondary. */
const LEAD_PATHS = ["color.primary", "color.accent", "color.secondary"] as const;

/** What the company's own material fixes. Tokens only; the logo's colour comes in a later phase. */
export function constraintsOf(session: Session): Constraint[] {
  const tok = (path: string) => session.tokens.find((t) => t.path === path && t.status !== "accident" && t.value);
  const out: Constraint[] = [];

  const lead = LEAD_PATHS.map((p) => tok(p)).find((t) => t && !isNeutral(t.value));
  if (lead) {
    const o = hexToOklch(lead.value);
    out.push({
      field: lead.path,
      value: lead.value,
      from: "the main colour found in your own material",
      status: "measured",
      settles: { temperature: o.h < 140 || o.h >= 330 ? "warm" : "cool", volume: o.C >= 0.12 ? "loud" : "quiet" },
    });
  }
  for (const [path, from] of [["color.text", "the text colour found in your own material"], ["color.background", "the background colour found in your own material"]] as const) {
    const t = tok(path);
    if (t) out.push({ field: path, value: t.value, from, status: "measured" });
  }
  for (const [path, from] of [["font.heading", "the heading typeface found in your own material"], ["font.body", "the body typeface found in your own material"]] as const) {
    const t = tok(path);
    if (t && !isSystemFace(t.value)) out.push({ field: path, value: t.value, from, status: "measured" });
  }
  return out;
}

/** The three directions for a company: the order follows the sector group, else the default order. */
export function directionsFor(session: Pick<Session, "company">): Direction[] {
  const sector = norm(session.company?.sector ?? "");
  const group = sector ? GROUPS.find((g) => g.sectors.some((s) => norm(s) === sector)) : undefined;
  const order = (group?.order ?? data.default_order.order).slice(0, 3);
  return order.map((id, i) => {
    const d = DIRECTIONS.find((x) => x.id === id);
    if (!d) throw new Error(`advisor-directions.json: unknown direction ${id}`);
    return { id: d.id, name: d.name, line: d.description, axes: d.axes, fonts: d.pairing, key: KEYS[i] };
  });
}

/** A theme the proof Slide can draw. Fixed values pass through byte for byte; the rest is computed. */
export function themeOf(direction: Direction, constraints: Constraint[], opts: { name?: string; logo?: string | null } = {}): BrandTheme {
  const fixed = (path: string) => constraints.find((c) => c.field === path)?.value;
  const lead = constraints.find((c) => c.settles)?.value ?? null;
  const t = direction.axes.temperature;
  const result = buildPalette(lead, { warm: t === "warm" ? true : t === "cool" ? false : undefined });
  const p = result.palette;

  const paper = fixed("color.background") ?? p.paper;
  const text = fixed("color.text") ?? p.ink;
  const loud = direction.axes.volume === "loud";
  const plain = direction.id === "plain-ink";
  const primary = lead ?? (plain ? p.ink : p.accent);
  // A second colour only in a loud direction, and only if the palette could keep it apart from the lead.
  const accent = loud && result.repaired && p.accent.toUpperCase() !== primary.toUpperCase() ? p.accent : null;

  return {
    name: opts.name ?? "Your company",
    primary,
    accent,
    secondary: null,
    background: paper,
    surface: fixed("color.background") ? paper : p.surface,
    text,
    headingFont: fixed("font.heading") ?? direction.fonts.heading,
    bodyFont: fixed("font.body") ?? direction.fonts.body,
    logo: opts.logo ?? null,
  };
}

/** Measured figures for a theme, for the tests and for the card. Never invented. */
export function themeChecks(theme: BrandTheme) {
  return {
    textOnBackground: contrast(theme.text, theme.background),
    primaryOnBackground: theme.primary ? contrast(theme.primary, theme.background) : null,
    accentOnBackground: theme.accent ? contrast(theme.accent, theme.background) : null,
    accentApart: theme.accent && theme.primary ? deltaE00(theme.accent, theme.primary) : null,
  };
}
