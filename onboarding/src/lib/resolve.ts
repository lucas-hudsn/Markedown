// resolve(brand, { unit, audience, channel, locale, doc_type }): the brand's values for one request.
//
// Reads the `variants` key of master_brand.json (docs/plans/brand-variants.md, section 4) and lays the values the
// owner confirmed for that context over the master. Pure and short, so it can be ported to Python; no Node imports.
// The master is never changed: the answer is a copy. Values that were only observed are never applied.

import archetypesFile from "../../data/document-archetypes.json";
import type { Scope, ScopeAxis } from "./scope";

export type Overlay = {
  scope: Scope;
  set: Record<string, string>; // contract path → value, e.g. "visuals.colors.text_primary"
  replaces?: Record<string, string>; // contract path → the master value it stands in for
  status: "confirmed" | "declared" | "observed";
  confirmed_by?: string;
  confirmed_at?: string;
  sources?: string[];
};
export type ScopedRuleOut = { statement: string; scope: Partial<Record<ScopeAxis, string[]>>; token?: string; replaces?: string };
export type Unit = { id: string; name: string; parent: string | null; inherits: "all" | "none" };
export type VariantsKey = {
  schema: string;
  units?: Unit[];
  audiences: string[];
  channels: string[];
  locales: string[];
  falls_back: { channel: Record<string, string> };
  precedence: { look: ScopeAxis[]; voice: ScopeAxis[] };
  overlays: Overlay[];
  observed: { scope: Scope; field: string; value: string; sources: string[]; note: string }[];
  rules: ScopedRuleOut[];
};

export const VARIANTS_SCHEMA = "markedown.variants/v0.1";
export const DEFAULT_FALLS_BACK = { channel: { office: "document", system: "document" } };
export const DEFAULT_PRECEDENCE = {
  look: ["unit", "channel", "locale", "audience"] as ScopeAxis[],
  voice: ["audience", "locale", "unit", "channel"] as ScopeAxis[],
};

/** Token path → the field of the contract it fills. */
export const FIELD_OF: Record<string, string> = {
  "color.primary": "visuals.colors.primary",
  "color.secondary": "visuals.colors.secondary",
  "color.accent": "visuals.colors.accent",
  "color.background": "visuals.colors.background",
  "color.surface": "visuals.colors.surface",
  "color.text": "visuals.colors.text_primary",
  "font.heading": "visuals.typography.heading_font",
  "font.body": "visuals.typography.body_font",
};

export type Request = { unit?: string; audience?: string; channel?: string; locale?: string; doc_type?: string };
export type Applied = { field: string; value: string; was: unknown; scope: Scope; status: string };
export type Resolved = {
  brand: any;
  applied: Applied[];
  fell_back: ScopeAxis[]; // requested axes that changed nothing
  ambiguous: { field: string; used: Scope; also: Scope }[];
  unknown: Partial<Record<ScopeAxis, string>>; // requested values the brand knows nothing about
};

const AXES: ScopeAxis[] = ["unit", "audience", "channel", "locale"];
const clean = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().toLowerCase() : undefined);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** The channel a document type is made for: slides are office files, social is social, and so on. */
export function channelOfDocType(docType: string): string {
  const archetypes = archetypesFile.archetypes as Record<string, unknown>;
  const text = docType.toLowerCase();
  let arch = archetypes[text] ? text : undefined;
  if (!arch) for (const m of archetypesFile.match as { archetype: string; pattern: string }[]) if (new RegExp(m.pattern, "i").test(text)) { arch = m.archetype; break; }
  if (arch === "slides") return "office";
  if (arch === "social") return "social";
  if (arch === "large-format") return "advert";
  if (arch === "screen-doc" || arch === "email") return "web";
  return "document";
}

function deepGet(o: any, path: string): unknown {
  return path.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);
}
function deepSet(o: any, path: string, value: unknown) {
  const keys = path.split(".");
  let x = o;
  for (const k of keys.slice(0, -1)) {
    if (x[k] == null || typeof x[k] !== "object") x[k] = {};
    x = x[k];
  }
  x[keys[keys.length - 1]] = value;
}

export function resolve(brand: any, req: Request = {}): Resolved {
  const out: Resolved = { brand: clone(brand), applied: [], fell_back: [], ambiguous: [], unknown: {} };
  const v: VariantsKey | undefined = brand?.variants;
  const wanted: Scope = {
    unit: clean(req.unit),
    audience: clean(req.audience),
    channel: clean(req.channel) ?? (req.doc_type ? channelOfDocType(req.doc_type) : undefined),
    locale: clean(req.locale),
  };
  if (!AXES.some((a) => wanted[a])) return out;

  // the chain of each axis: the value, then what it falls back to
  const units = new Map((v?.units ?? []).map((u) => [u.id, u]));
  const parentOfChannel: Record<string, string> = v?.falls_back?.channel ?? DEFAULT_FALLS_BACK.channel;
  const chain: Record<ScopeAxis, string[]> = { unit: [], audience: [], channel: [], locale: [] };
  if (wanted.unit) {
    if (!units.has(wanted.unit)) out.unknown.unit = wanted.unit;
    else for (let u: Unit | undefined = units.get(wanted.unit), n = 0; u && n < 20; u = u.parent ? units.get(u.parent) : undefined, n++) chain.unit.push(u.id);
  }
  if (wanted.audience) {
    chain.audience = [wanted.audience];
    if (!(v?.audiences ?? []).includes(wanted.audience)) out.unknown.audience = wanted.audience;
  }
  if (wanted.channel) {
    for (let c: string | undefined = wanted.channel, n = 0; c && n < 5; c = parentOfChannel[c], n++) chain.channel.push(c);
    if (!chain.channel.some((c) => (v?.channels ?? []).includes(c) || Object.values(parentOfChannel).includes(c))) out.unknown.channel = wanted.channel;
  }
  if (wanted.locale) {
    for (let l = wanted.locale; l; l = l.includes("-") ? l.slice(0, l.lastIndexOf("-")) : "") chain.locale.push(l);
    if (!chain.locale.some((l) => (v?.locales ?? []).includes(l))) out.unknown.locale = wanted.locale;
  }

  const rank = (o: { scope: Scope }, axis: ScopeAxis) => {
    const named = o.scope[axis];
    return named ? chain[axis].indexOf(named) : 99; // naming the axis beats not naming it; a nearer link beats a farther one
  };
  const matches = (o: { scope: Scope }) => AXES.every((a) => !o.scope[a] || chain[a].includes(o.scope[a]!));
  const isVoice = (field: string) => field.startsWith("identity.");
  const order = (field: string) => (isVoice(field) ? v?.precedence?.voice : v?.precedence?.look) ?? (isVoice(field) ? DEFAULT_PRECEDENCE.voice : DEFAULT_PRECEDENCE.look);

  // only what the owner confirmed (or a guide declared) counts; an observed value is never applied
  const live = (v?.overlays ?? []).filter((o) => (o.status === "confirmed" || o.status === "declared") && matches(o));
  const fields = [...new Set(live.flatMap((o) => Object.keys(o.set)))];
  const used = new Set<ScopeAxis>();
  for (const field of fields) {
    const cands = live.filter((o) => field in o.set);
    const axes = order(field);
    const best = cands.reduce((a, b) => {
      for (const ax of axes) {
        const d = rank(b, ax) - rank(a, ax);
        if (d !== 0) return d < 0 ? b : a;
      }
      return a;
    });
    for (const other of cands) {
      if (other === best) continue;
      const differs = AXES.some((a) => other.scope[a] && other.scope[a] !== best.scope[a]);
      if (differs) out.ambiguous.push({ field, used: best.scope, also: other.scope });
    }
    out.applied.push({ field, value: best.set[field], was: deepGet(brand, field) ?? null, scope: best.scope, status: best.status });
    deepSet(out.brand, field, best.set[field]);
    if (out.brand.onboarding?.field_status) out.brand.onboarding.field_status[field] = best.status;
    for (const a of AXES) if (best.scope[a]) used.add(a);
  }
  // a unit with its own identity never receives the parent's look: nothing of its own means null, not the master
  const closed = chain.unit.some((id) => units.get(id)?.inherits === "none");
  if (closed)
    for (const field of Object.values(FIELD_OF)) if (!out.applied.some((a) => a.field === field) && deepGet(out.brand, field) != null) deepSet(out.brand, field, null);
  out.fell_back = AXES.filter((a) => chain[a].length && !used.has(a));

  // rules: the master's, plus the scoped ones that match; a scoped rule takes the place of the master sentence it names
  const prefs = out.brand.learned_preferences;
  if (prefs && Array.isArray(prefs.presentation_rules)) {
    const hit = (v?.rules ?? []).filter((r) => AXES.every((a) => !r.scope[a]?.length || r.scope[a]!.some((x) => chain[a].includes(x))));
    const dropped = new Set(hit.map((r) => r.replaces).filter(Boolean));
    prefs.presentation_rules = [...prefs.presentation_rules.filter((s: string) => !dropped.has(s)), ...hit.map((r) => r.statement)];
  }

  if (out.brand.onboarding) {
    out.brand.onboarding.resolved_for = {
      requested: Object.fromEntries(AXES.filter((a) => wanted[a]).map((a) => [a, wanted[a]])),
      applied: out.applied.map((a) => ({ field: a.field, value: a.value, scope: a.scope })),
      fell_back: out.fell_back,
      ambiguous: out.ambiguous,
      unknown: out.unknown,
    };
  }
  return out;
}
