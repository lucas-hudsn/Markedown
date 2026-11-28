// The team's data contract: master_brand.json (see "Data Contract" in the repo README).
// The generation engine and the dashboard read this file; onboarding produces it.
//
// Rules for this mapping:
//   - Every key of the contract is present. A value onboarding did not find is null (or an empty list).
//     Nothing is invented: no tagline, mission, tone of voice or logo comes from a model.
//   - Colours and fonts are the measured or human-confirmed tokens.
//   - One extra top-level key, `onboarding`, says how sure each value is and carries what the
//     contract has no place for (sector, document plan, rejected values). Pass strict to leave it out.

import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config";
import { loadMeasurement } from "./store";
import { slug } from "./taxonomy";
import type { Session, Token } from "./types";

/** How a value got into the file. */
export type FieldStatus =
  | "confirmed" // a human chose it in onboarding
  | "measured" // code measured it in the files; nobody has confirmed it yet
  | "flexible" // a human said both candidates are fine
  | "open_question" // the files disagree and the question is not answered; the value is the current leader
  | "not_found"; // onboarding has no evidence for it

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
            : "measured";
    return t ? t.value : null;
  };
  const missing = (...fields: string[]) => fields.forEach((f) => (status[f] = "not_found"));

  // ---- colours
  const text = token("color.text");
  const textSecondary = text?.score_breakdown.find((x) => x.value !== text.value && x.share >= 0.1)?.value ?? null;
  const colors = {
    primary: pick("visuals.colors.primary", token("color.primary")),
    secondary: pick("visuals.colors.secondary", token("color.secondary")),
    accent: pick("visuals.colors.accent", token("color.accent")),
    background: pick("visuals.colors.background", token("color.background")),
    surface: null as string | null,
    text_primary: pick("visuals.colors.text_primary", text),
    text_secondary: textSecondary,
  };
  status["visuals.colors.surface"] = "not_found";
  status["visuals.colors.text_secondary"] = textSecondary ? "measured" : "not_found";

  // ---- typography: families from the tokens, sizes from the measurements (print points)
  const heading = token("font.heading");
  const body = token("font.body");
  let h1: number | null = null;
  const bodySizes = new Map<number, number>();
  for (const f of session.files) {
    const m = await loadMeasurement(session.id, f.id);
    if (!m) continue;
    const headingMin = m.body_size * 1.15;
    for (const r of m.runs) {
      if (heading && r.family === heading.value && r.size >= headingMin) h1 = Math.max(h1 ?? 0, r.size);
      if (body && r.family === body.value && r.size < headingMin) bodySizes.set(r.size, (bodySizes.get(r.size) ?? 0) + r.chars);
    }
  }
  const bodySize = [...bodySizes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const typography = {
    heading_font: pick("visuals.typography.heading_font", heading),
    body_font: pick("visuals.typography.body_font", body),
    mono_font: null as string | null,
    scale: { h1: h1 ? `${h1}pt` : null, h2: null as string | null, body: bodySize ? `${bodySize}pt` : null },
  };
  status["visuals.typography.mono_font"] = "not_found";
  status["visuals.typography.scale.h1"] = h1 ? "measured" : "not_found";
  status["visuals.typography.scale.h2"] = "not_found";
  status["visuals.typography.scale.body"] = bodySize ? "measured" : "not_found";

  missing(
    "identity.tagline",
    "identity.mission",
    "identity.target_audience",
    "identity.tone_of_voice",
    "identity.keywords",
    "visuals.assets",
    "visuals.layout_preferences",
  );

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
      tagline: null as string | null,
      mission: null as string | null,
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
        "null means onboarding found no evidence, not that the brand has none. Type sizes are print points measured in the uploaded files.",
      summary: c?.summary ?? null,
      sector: c ? { sector: c.sector, family: c.family, category: c.category, confidence: c.confidence } : null,
      document_plan: session.plan.filter((p) => p.selected || p.covered_by.length).map((p) => ({ id: p.id, label: p.label, has_example: p.covered_by.length > 0 })),
      field_status: status,
      avoid,
      open_questions: session.questions.filter((q) => q.status === "open").length,
      sources: session.files.map((f) => ({ name: f.name, pages: f.pages, sha256: f.sha256 })),
      rule_set_version: session.rule_set_version,
    },
  };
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
  const payload = await buildMasterBrand(session);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(payload, null, 2) + "\n");
  await fs.rename(tmp, file);

  if (config.agentEngineUrl) {
    fetch(`${config.agentEngineUrl}/api/brand/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => {
      // Agentic Engine server may not be running yet; local master_brand.json is still saved.
    });
  }
  return file;
}
