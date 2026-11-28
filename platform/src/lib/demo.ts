// Placeholder data for parts of the platform that master_brand.json does not cover yet:
// generated artifacts, Brand Critic scores, agent activity and Copilot suggestions.
// Replace with the generation engine / Qontext once those are connected.

import { fmtTime, isHex } from "./brand";
import type { MasterBrand } from "./types";

export type ArtifactStatus = "Approved" | "In review" | "Draft" | "Needs fixes";

export interface Artifact {
  name: string;
  type: string;
  score: number;
  updated: string;
  status: ArtifactStatus;
}

export const ARTIFACTS: Artifact[] = [
  { name: "Insurance sales deck", type: "Sales deck · 11 slides", score: 93, updated: "20 min ago", status: "Approved" },
  { name: "Series B investor pitch", type: "Pitch deck · 14 slides", score: 90, updated: "Yesterday", status: "In review" },
  { name: "Order form template", type: "Document · 2 pages", score: 86, updated: "2 days ago", status: "Draft" },
  { name: "Email signature", type: "Template", score: 97, updated: "3 days ago", status: "Approved" },
  { name: "SaaS agreement restyle", type: "Document · 16 pages", score: 78, updated: "Last week", status: "Needs fixes" },
  { name: "Hero visuals", type: "Generated · 4 images", score: 94, updated: "4 days ago", status: "Approved" },
];

export type ArtifactCategory = "Decks" | "Documents" | "Visuals";
export const artifactCategory = (a: Artifact): ArtifactCategory =>
  /deck/i.test(a.type) ? "Decks" : /generated|image/i.test(a.type) ? "Visuals" : "Documents";

/** A visual made on the Assets page via Google's Gemini image models. */
export interface GeneratedVisual {
  id: number;
  title: string;
  prompt: string;
  bg: string;
  imageUrl?: string;
  model?: string;
  error?: string;
  status: "Generating" | "Draft" | "Published" | "Error";
}

export type Tone = "neutral" | "sage" | "accent";
export interface ActivityEntry {
  time: string;
  agent: string;
  text: string;
  tone: Tone;
}

/** First two entries come from the brand file; the rest are placeholders. */
export function seedActivity(b: MasterBrand): ActivityEntry[] {
  const src = b.onboarding.sources;
  const web = src.filter((s) => s.kind === "web").length;
  const pdf = src.filter((s) => s.kind === "pdf").length;
  const t = fmtTime(b.updated_at);
  const avoid = [...b.onboarding.avoid.colors, ...b.onboarding.avoid.fonts];
  const out: ActivityEntry[] = [
    { time: t, agent: "Brand Extractor", text: `built master_brand.json from ${src.length} sources (${web} web, ${pdf} PDF).`, tone: "neutral" },
  ];
  if (avoid.length) {
    out.push({ time: t, agent: "Qontext", text: `stored ${avoid.length} rule${avoid.length > 1 ? "s" : ""}: ${avoid.map((a) => `avoid ${a}`).join(", ")}.`, tone: "sage" });
  }
  out.push(
    { time: "13:40", agent: "Brand Critic", text: "flagged an off-brand font in the SaaS agreement restyle.", tone: "accent" },
    { time: "12:10", agent: "Narrative Planner", text: "outlined an 11-slide insurance sales deck.", tone: "neutral" },
  );
  return out;
}

/**
 * Copilot suggestions for a field. Brand-specific ones are derived from the brand file itself;
 * the rest are generic defaults. Verbal fields (tone, keywords, audience) get none until the
 * Brand Advisor agent is connected — nothing about a company is written into the code.
 */
export function suggestionsFor(b: MasterBrand, path: string): string[] {
  const c = b.visuals.colors;
  switch (path) {
    case "visuals.typography.heading_font":
    case "visuals.typography.body_font":
      return [...new Set([b.visuals.typography.heading_font, b.visuals.typography.body_font, ...b.onboarding.type_scale.map((t) => t.font)])].filter(
        (f): f is string => !!f,
      );
    case "visuals.colors.text_secondary":
      // The brand's text colour, faded towards its background.
      return isHex(c.text_primary) && isHex(c.background) ? [mix(c.text_primary, c.background, 0.7), mix(c.text_primary, c.background, 0.6)] : [];
    case "visuals.typography.mono_font":
      return ["JetBrains Mono", "IBM Plex Mono"];
    case "visuals.layout_preferences.border_radius":
      return ["8px", "12px", "16px"];
    default:
      return [];
  }
}

function mix(a: string, b: string, weightA: number) {
  const ch = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return (
    "#" +
    [1, 3, 5]
      .map((i) => Math.round(ch(a, i) * weightA + ch(b, i) * (1 - weightA)).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}
