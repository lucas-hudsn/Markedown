// The team's data contract: master_brand.json (see "Data Contract" in the repo README).
// The generation engine and the dashboard read this file; onboarding produces it.
//
// Rules for this mapping:
//   - Every key of the contract is present. A value onboarding did not find is null (or an empty list).
//     Nothing is invented: no tagline, mission, tone of voice or logo comes from a model.
//   - Colours and fonts are the declared, measured or human-confirmed tokens.
//   - Mission and tagline are copied word for word from a source that states them, or stay null.
//   - One extra top-level key, `onboarding`, says how sure each value is and carries what the
//     contract has no place for (palette, sector, document plan, rejected values). Pass strict to leave it out.

import fs from "node:fs/promises";
import path from "node:path";
import { isNeutral } from "./color";
import { config } from "./config";
import type { Measurement } from "./measure";
import { loadMeasurement } from "./store";
import { slug } from "./taxonomy";
import type { Session, SourceFile, Token } from "./types";

/** How a value got into the file. */
export type FieldStatus =
  | "confirmed" // a human chose it in onboarding
  | "declared" // a source states it in writing (a brand guide names it); nobody has confirmed it yet
  | "measured" // code measured it in the files; nobody has confirmed it yet
  | "website_headline" // the largest headline on the company's website, used as the tagline
  | "palette_order" // a declared brand colour; its role here is assumed from its place in the palette
  | "flexible" // a human said both candidates are fine
  | "open_question" // the sources disagree and the question is not answered; the value is the current leader
  | "not_found"; // onboarding has no evidence for it

type Loaded = { file: SourceFile; m: Measurement };

export async function buildMasterBrand(session: Session, opts: { strict?: boolean } = {}) {
  const c = session.company;
  const status: Record<string, FieldStatus> = {};
  const token = (p: string) => session.tokens.find((t) => t.path === p && t.status !== "accident");
  const pick = (field: string, t: Token | undefined): string | null => {
    status[field] = !t
      ? "not_found"
      : t.status === "confirmed"
        ? "confirmed"
        : t.status === "flexible"
          ? "flexible"
          : t.status === "conflict" || t.status === "question"
            ? "open_question"
            : t.declared
              ? "declared"
              : "measured";
    return t ? t.value : null;
  };
  const missing = (...fields: string[]) => fields.forEach((f) => (status[f] = "not_found"));

  const loaded: Loaded[] = [];
  for (const file of session.files) {
    const m = await loadMeasurement(session.id, file.id);
    if (m) loaded.push({ file, m });
  }
  const typeOf = (f: SourceFile) => f.labels[0]?.doc_type ?? "";
  const guides = loaded.filter((l) => typeOf(l.file) === "brand-guideline");
  const websites = loaded.filter((l) => typeOf(l.file) === "website");

  // ---- colours
  const text = token("color.text");
  const textSecondary = text?.score_breakdown.find((x) => x.value !== text.value && x.share >= 0.1 && !session.questions.some((q) => q.token_path === "color.text" && q.options.some((o) => o.value === x.value)))?.value ?? null;
  // Secondary: a colour the brand names as such; else the declared colour listed right after the primary
  // (a consumer would otherwise fill the gap with a default that is not a brand colour at all).
  const chromaticDeclared = session.tokens.filter((t) => t.$type === "color" && t.declared && t.status !== "accident" && !/^color\.(text|background|surface|accent|primary)$/.test(t.path) && hasHue(t.value));
  const afterPrimary = token("color.secondary") ? null : (token("color.primary")?.declared ? (chromaticDeclared[0] ?? null) : null);
  const colors = {
    primary: pick("visuals.colors.primary", token("color.primary")),
    secondary: pick("visuals.colors.secondary", token("color.secondary") ?? afterPrimary ?? undefined),
    accent: pick("visuals.colors.accent", token("color.accent")),
    background: pick("visuals.colors.background", token("color.background")),
    surface: pick("visuals.colors.surface", token("color.surface")),
    text_primary: pick("visuals.colors.text_primary", text),
    text_secondary: textSecondary,
  };
  if (afterPrimary) status["visuals.colors.secondary"] = "palette_order";
  status["visuals.colors.text_secondary"] = textSecondary ? "measured" : "not_found";

  // ---- typography: families from the tokens; sizes from a declared type scale, else measured
  const heading = token("font.heading");
  const body = token("font.body");
  const declaredScale = guides.map((g) => readTypeScale(g.m.text.join("\n"), g.m.unit ?? "px")).find((s) => s.rows.length) ?? null;
  let scale: { h1: string | null; h2: string | null; body: string | null };
  if (declaredScale) {
    const row = (re: RegExp) => declaredScale.rows.find((r) => re.test(r.role));
    const size = (r?: { size: number }) => (r ? `${r.size}${declaredScale.unit}` : null);
    scale = { h1: size(row(/^heading 1$|^h1$/i)), h2: size(row(/^heading 2$|^h2$/i)), body: size(row(/^body$/i)) };
    for (const k of ["h1", "h2", "body"] as const) status[`visuals.typography.scale.${k}`] = scale[k] ? "declared" : "not_found";
  } else {
    // measured: the largest heading size and the most common body size, in the unit of the source they come from
    let h1: { size: number; unit: string } | null = null;
    const bodySizes = new Map<string, number>();
    for (const { m } of loaded) {
      const unit = m.unit ?? "pt";
      const headingMin = m.body_size * 1.15;
      for (const r of m.runs) {
        const fam = canonical(r.family, heading?.value, body?.value);
        if (heading && fam === heading.value && r.size >= headingMin && (!h1 || r.size > h1.size)) h1 = { size: r.size, unit };
        if (body && fam === body.value && r.size < headingMin) bodySizes.set(`${r.size}${unit}`, (bodySizes.get(`${r.size}${unit}`) ?? 0) + r.chars);
      }
    }
    const bodySize = [...bodySizes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    scale = { h1: h1 ? `${h1.size}${h1.unit}` : null, h2: null, body: bodySize };
    status["visuals.typography.scale.h1"] = h1 ? "measured" : "not_found";
    status["visuals.typography.scale.h2"] = "not_found";
    status["visuals.typography.scale.body"] = bodySize ? "measured" : "not_found";
  }
  const typography = {
    heading_font: pick("visuals.typography.heading_font", heading),
    body_font: pick("visuals.typography.body_font", body),
    mono_font: null as string | null,
    scale,
  };
  status["visuals.typography.mono_font"] = "not_found";

  // ---- identity: only what a source states word for word
  const statement = (label: RegExp) => {
    for (const l of [...guides, ...websites, ...loaded]) {
      const d = l.m.declared.find((x) => x.kind === "statement" && label.test(x.label));
      if (d) return d.value;
    }
    return null;
  };
  const mission = statement(/^mission$/);
  const vision = statement(/^vision$/);
  const declaredTagline = statement(/^(tagline|claim|slogan)$/);
  const headline = websites.map((w) => w.m.headline).find(Boolean) ?? null;
  const tagline = declaredTagline ?? headline;
  status["identity.tagline"] = declaredTagline ? "declared" : headline ? "website_headline" : "not_found";
  status["identity.mission"] = mission ? "declared" : "not_found";
  missing("identity.target_audience", "identity.tone_of_voice", "identity.keywords", "visuals.assets", "visuals.layout_preferences");

  // ---- what the owner rejected: useful for a critic
  const avoid = { colors: [] as string[], fonts: [] as string[] };
  for (const q of session.questions) {
    if (q.status !== "answered" || (q.answer?.choice !== "A" && q.answer?.choice !== "B")) continue;
    const rejected = q.options.find((o) => o.key !== q.answer!.choice)!.value;
    (q.kind === "color" ? avoid.colors : avoid.fonts).push(rejected);
  }

  const website = c?.website ? (/^https?:\/\//i.test(c.website) ? c.website : `https://${c.website}`) : null;
  const contract = {
    brand_id: slug(c?.name ?? "unnamed"),
    source_url: website,
    updated_at: session.updated_at,
    identity: {
      name: c?.name ?? null,
      tagline,
      mission,
      target_audience: null as string | null,
      tone_of_voice: [] as string[],
      keywords: [] as string[],
    },
    visuals: {
      colors,
      typography,
      assets: {
        logo_light: null as string | null,
        logo_dark: null as string | null,
        favicon: null as string | null,
        hero_images: [] as string[],
        generated_assets: [] as string[],
      },
      layout_preferences: {
        border_radius: null as string | null,
        style_archetype: null as string | null,
        density: null as string | null,
      },
    },
    learned_preferences: {
      // Brand-wide rules the owner confirmed in onboarding. They apply to slides as to any other document.
      presentation_rules: session.rules.filter((r) => r.status === "confirmed").map((r) => r.statement),
      visual_edit_rules: [] as string[],
    },
  };
  if (opts.strict) return contract;

  return {
    ...contract,
    onboarding: {
      note:
        "Extension written by the onboarding app; not part of the master_brand.json contract. " +
        "null means onboarding found no evidence, not that the brand has none. Sizes carry the unit of the source they come from (px on web pages, pt in PDFs).",
      summary: c?.summary ?? null,
      vision,
      sector: c ? { sector: c.sector, family: c.family, category: c.category, confidence: c.confidence } : null,
      // every colour onboarding knows, with the name the brand gives it
      palette: session.tokens
        .filter((t) => t.$type === "color" && t.status !== "accident")
        .map((t) => ({ token: t.path, name: t.name ?? null, value: t.value, status: t.status === "derived" ? (t.declared ? "declared" : "measured") : t.status })),
      type_scale: declaredScale ? declaredScale.rows.map((r) => ({ role: r.role, font: r.font, weight: r.weight, size: `${r.size}${declaredScale.unit}`, line_height: `${r.line}${declaredScale.unit}` })) : null,
      document_plan: session.plan.filter((p) => p.selected || p.covered_by.length).map((p) => ({ id: p.id, label: p.label, has_example: p.covered_by.length > 0 })),
      field_status: status,
      avoid,
      // a number: the generation engine's loader reads it as an integer
      open_questions: session.questions.filter((q) => q.status === "open").length,
      open_question_details: session.questions.filter((q) => q.status === "open").map((q) => ({ token: q.token_path, question: q.title, options: q.options.map((o) => o.value) })),
      sources: session.files.map((f) => ({ name: f.name, kind: f.kind ?? "pdf", url: f.url ?? null, pages: f.pages, labelled_as: f.labels[0]?.doc_type ?? null, sha256: f.sha256 })),
      rule_set_version: session.rule_set_version,
    },
  };
}

const hasHue = (hex: string) => !isNeutral(hex);

/** A typeface seen under a shorter name ("Diatype") counts for the token's full name ("ABC Diatype"). */
function canonical(family: string, ...names: (string | undefined)[]): string {
  for (const n of names) if (n && n !== family && new RegExp(`(^|[^a-z0-9])${family.toLowerCase().replace(/[^a-z0-9 ]/g, "")}([^a-z0-9]|$)`).test(n.toLowerCase())) return n;
  return family;
}

/**
 * A type scale written the way typographers write it, under a role name:
 *   Heading 1
 *   Tiempos 400 · 52/55 · -0.03em
 */
function readTypeScale(text: string, unit: string): { unit: string; rows: { role: string; font: string; weight: number; size: number; line: number }[] } {
  const rows: { role: string; font: string; weight: number; size: number; line: number }[] = [];
  const lines = text.split("\n").map((l) => l.trim());
  for (let i = 1; i < lines.length; i++) {
    const m = /^([A-Za-z][A-Za-z ]{1,30}?)\s+([1-9]00)\s*[·•|,]\s*(\d{1,3}(?:\.\d+)?)\s*\/\s*(\d{1,3}(?:\.\d+)?)\b/.exec(lines[i]);
    if (!m) continue;
    let role = "";
    for (let j = i - 1; j >= Math.max(0, i - 2) && !role; j--) if (/^[A-Za-z][A-Za-z0-9 ]{1,24}$/.test(lines[j])) role = lines[j];
    if (role && !rows.some((r) => r.role === role)) rows.push({ role, font: m[1].trim(), weight: Number(m[2]), size: Number(m[3]), line: Number(m[4]) });
  }
  return { unit, rows };
}

/**
 * Keeps the team's file up to date while onboarding runs, if MASTER_BRAND_PATH is set
 * (for example ../data/master_brand.json). Off by default, so a real company's data
 * never lands in the shared repo folder by accident.
 */
export async function writeMasterBrandFile(session: Session): Promise<string | null> {
  if (!config.masterBrandPath || !session.company) return null;
  const file = path.resolve(config.projectDir, config.masterBrandPath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(await buildMasterBrand(session), null, 2) + "\n");
  await fs.rename(tmp, file);
  return file;
}
