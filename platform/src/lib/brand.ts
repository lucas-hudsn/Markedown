// Pure helpers over master_brand.json: paths, labels, field status, contrast, file health.
// Safe to import from client components.

import type { ColorRole, FieldStatus, MasterBrand } from "./types";

export type FieldType = "color" | "list" | "font" | "text";
export type Pending = Record<string, { label: string; from: string; to: unknown }>;
export type DisplayStatus = FieldStatus | "edited";

// ---------- paths

export const get = (o: unknown, p: string): unknown =>
  p.split(".").reduce<unknown>((x, k) => (x == null ? undefined : (x as Record<string, unknown>)[k]), o);

export function setPath(o: unknown, p: string, v: unknown) {
  const ks = p.split(".");
  let c = o as Record<string, unknown>;
  for (const k of ks.slice(0, -1)) {
    if (c[k] == null) c[k] = {};
    c = c[k] as Record<string, unknown>;
  }
  c[ks[ks.length - 1]] = v;
}

/** The brand as it will look once the pending drafts are published. */
export function applyPending(b: MasterBrand, pending: Pending): MasterBrand {
  const o = structuredClone(b);
  for (const [p, d] of Object.entries(pending)) setPath(o, p, d.to);
  return o;
}

// ---------- values

export const fmt = (v: unknown) =>
  Array.isArray(v) ? (v.length ? v.join(", ") : "Not found") : v == null || v === "" ? "Not found" : String(v);

export const isHex = (h: unknown): h is string => typeof h === "string" && /^#[0-9a-f]{6}$/i.test(h);

function luminance(h: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export const fieldType = (p: string): FieldType =>
  /colors\.|palette\./.test(p) ? "color" : /tone_of_voice|keywords|hero_images|generated_assets/.test(p) ? "list" : /_font$/.test(p) ? "font" : "text";

/** CSS stack for previewing a brand font before its files are uploaded. */
export const fontStack = (f: unknown) =>
  typeof f === "string" && /tiempos/i.test(f) ? 'Georgia, "Times New Roman", serif' : `"${f}", var(--font-body)`;

export const paletteName = (b: MasterBrand, hex: string | null | undefined) =>
  hex ? b.onboarding.palette.find((p) => p.value.toLowerCase() === hex.toLowerCase())?.name ?? null : null;

// ---------- labels

export const ROLES: [ColorRole, string][] = [
  ["primary", "Primary"],
  ["secondary", "Secondary"],
  ["accent", "Accent"],
  ["background", "Background"],
  ["surface", "Surface"],
  ["text_primary", "Text"],
  ["text_secondary", "Text muted"],
];

export const LABEL: Record<string, string> = {
  "identity.tagline": "Tagline",
  "identity.mission": "Mission",
  "onboarding.vision": "Vision",
  "identity.target_audience": "Target audience",
  "identity.tone_of_voice": "Tone of voice",
  "identity.keywords": "Keywords",
  "visuals.typography.heading_font": "Heading font",
  "visuals.typography.body_font": "Body font",
  "visuals.typography.mono_font": "Mono font",
  "visuals.assets.logo_light": "Logo",
  "visuals.assets.logo_dark": "Logo (dark)",
  "visuals.assets.favicon": "Favicon",
  "visuals.assets.hero_images": "Hero images",
  "visuals.assets.generated_assets": "Generated assets",
  "visuals.layout_preferences.border_radius": "Corner radius",
  "visuals.layout_preferences.style_archetype": "Style archetype",
  "visuals.layout_preferences.density": "Layout density",
  ...Object.fromEntries(ROLES.map(([k, l]) => [`visuals.colors.${k}`, l])),
};

export function labelFor(path: string): string {
  if (LABEL[path]) return LABEL[path];
  const last = path.split(".").pop() ?? path;
  const spaced = last.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** field_status keys that cover a whole group, and the field the editor opens for them. */
export const MISSING_TARGET: Record<string, string> = {
  "visuals.assets": "visuals.assets.logo_light",
  "visuals.layout_preferences": "visuals.layout_preferences.border_radius",
};

export const STATUS_TAG: Record<DisplayStatus, [string, string]> = {
  confirmed: ["tag tag-accent-2", "Confirmed"],
  declared: ["tag tag-neutral", "Declared"],
  measured: ["tag tag-neutral", "Measured"],
  palette_order: ["tag tag-neutral", "Inferred"],
  flexible: ["tag tag-neutral", "Flexible"],
  website_headline: ["tag tag-neutral", "From headline"],
  open_question: ["tag tag-accent", "Open question"],
  not_found: ["tag tag-accent", "Missing"],
  edited: ["tag tag-outline", "Draft"],
};

// ---------- status

function statusKey(b: MasterBrand, p: string) {
  if (b.onboarding.field_status[p]) return p;
  return Object.keys(MISSING_TARGET).find((k) => MISSING_TARGET[k] === p) ?? p;
}

export function statusOf(b: MasterBrand, pending: Pending, p: string): DisplayStatus {
  if (pending[p]) return "edited";
  const m = p.match(/^onboarding\.palette\.(\d+)/);
  if (m) return b.onboarding.palette[Number(m[1])]?.status ?? "declared";
  return b.onboarding.field_status[statusKey(b, p)] ?? "declared";
}

export const tagFor = (b: MasterBrand, pending: Pending, p: string) => STATUS_TAG[statusOf(b, pending, p)] ?? STATUS_TAG.declared;

/** Marks published fields as confirmed and bumps the rule set version. */
export function publishPending(b: MasterBrand, pending: Pending): MasterBrand {
  const out = applyPending(b, pending);
  for (const p of Object.keys(pending)) {
    const m = p.match(/^onboarding\.palette\.(\d+)/);
    if (m) out.onboarding.palette[Number(m[1])].status = "confirmed";
    else if (!p.startsWith("learned")) out.onboarding.field_status[statusKey(b, p)] = "confirmed";
  }
  out.learned_preferences.presentation_rules = out.learned_preferences.presentation_rules.filter((r) => r && r.trim());
  out.updated_at = new Date().toISOString();
  out.onboarding.rule_set_version += 1;
  return out;
}

/** Which source backs a field, by the kind of source onboarding labelled it as. */
export function evidence(b: MasterBrand, p: string) {
  const src = b.onboarding.sources;
  const find = (re: RegExp) => src.find((s) => re.test(s.name));
  const hit = /colors|palette/.test(p)
    ? find(/colou?r/i)
    : /typography/.test(p)
      ? find(/typo|font/i)
      : /tagline/.test(p)
        ? src.find((s) => s.labelled_as === "website")
        : /mission|vision/.test(p)
          ? find(/story|about|mission/i)
          : undefined;
  return hit ? `Source · ${hit.name}` : "No source evidence";
}

// ---------- file health

export interface Health {
  pct: number;
  found: number;
  total: number;
  segs: { label: string; n: number; color: string }[];
  missing: { key: string; target: string; label: string }[];
}

export function fileHealth(b: MasterBrand, pending: Pending): Health {
  const fs = b.onboarding.field_status;
  const keys = Object.keys(fs);
  const st = (k: string) => (pending[MISSING_TARGET[k] ?? k] ? "edited" : fs[k]);
  const n = { c: 0, d: 0, i: 0, m: 0 };
  for (const k of keys) {
    const s = st(k);
    if (s === "confirmed" || s === "edited") n.c++;
    else if (s === "declared") n.d++;
    else if (s === "not_found") n.m++;
    else n.i++;
  }
  const found = keys.length - n.m;
  return {
    pct: keys.length ? Math.round((found / keys.length) * 100) : 0,
    found,
    total: keys.length,
    segs: [
      { label: "Confirmed", n: n.c, color: "var(--color-accent-2-600)" },
      { label: "Declared", n: n.d, color: "var(--color-neutral-800)" },
      { label: "Inferred", n: n.i, color: "var(--color-neutral-500)" },
      { label: "Missing", n: n.m, color: "var(--color-accent)" },
    ],
    missing: keys
      .filter((k) => st(k) === "not_found")
      .map((k) => {
        const target = MISSING_TARGET[k] ?? k;
        return { key: k, target, label: labelFor(target) };
      }),
  };
}

// ---------- dates (UTC, so server and client render the same text)

const UTC = { timeZone: "UTC" } as const;
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { ...UTC, hour: "2-digit", minute: "2-digit" });
export const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { ...UTC, day: "numeric", month: "short" });

export const syncedLabel = (b: MasterBrand) =>
  `${b.onboarding.sources.length} sources · updated ${fmtDay(b.updated_at)}, ${fmtTime(b.updated_at)} UTC · v${b.onboarding.rule_set_version}`;
