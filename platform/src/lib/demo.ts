// Placeholder data for parts of the platform that master_brand.json does not cover yet:
// generated artifacts, Brand Critic scores, agent activity and Copilot suggestions.
// Replace with the generation engine / Qontext once those are connected.

import { fmtTime, isHex } from "./brand";
import type { MasterBrand } from "./types";

export type ArtifactStatus = "Approved" | "In review" | "Draft" | "Needs fixes";

export interface Artifact {
  id: string;
  name: string;
  type: string;
  category?: ArtifactCategory;
  designSystemId?: string;
  score: number;
  updated: string;
  status: ArtifactStatus;
  summary: string;
  criticFindings: string[];
  usedTokens?: {
    colors?: string[];
    fonts?: string[];
  };
  /** Optional rendered HTML or slide HTML array persisted directly in ClickHouse. */
  html?: string;
  slides?: string[];
  /** Optional generated visual asset metadata persisted directly in ClickHouse. */
  imageUrl?: string;
  prompt?: string;
  model?: string;
  createdAt?: string;
}

export const ARTIFACTS: Artifact[] = [
  {
    id: "insurance-sales-deck",
    name: "Insurance sales deck",
    type: "Sales deck · 11 slides",
    designSystemId: "pitch-deck",
    score: 93,
    updated: "20 min ago",
    status: "Approved",
    summary: "11-slide outbound sales presentation for B2C insurance leaders pitching AI voice automation.",
    usedTokens: { colors: ["#004FE1", "#FCFAF5", "#252525", "#FF480B"], fonts: ["Tiempos Text", "ABC Diatype"] },
    criticFindings: [
      "Slide 6 uses Orange (#FF480B) for small 14px table labels on Offwhite (#FCFAF5) — contrast is 3.2:1 (passes Large/UI only, below 4.5:1 AA normal text).",
      "Slide 8 has 5 bullet points (exceeds the 4-bullet max guidance for content slides).",
    ],
  },
  {
    id: "series-b-investor-pitch",
    name: "Series B investor pitch",
    type: "Pitch deck · 14 slides",
    designSystemId: "pitch-deck",
    score: 90,
    updated: "Yesterday",
    status: "In review",
    summary: "14-slide fundraising deck covering ARR growth, customer voice call volume, and roadmap.",
    usedTokens: { colors: ["#004FE1", "#2C72F5", "#FFFFFF", "#252525"], fonts: ["Tiempos Text", "ABC Diatype"] },
    criticFindings: [
      "Cover and closing slides use different background fills (Hero blue #004FE1 vs White #FFFFFF); format guidance says title, divider, and closing slides should share one background.",
      "Slide 11 KPI table lacks a defined mono font fallback because `visuals.typography.mono_font` is not set yet.",
      "Copy tone varies between formal investor prose and casual marketing slogans because `identity.tone_of_voice` is still missing.",
    ],
  },
  {
    id: "order-form-template",
    name: "Order form template",
    type: "Document · 2 pages",
    designSystemId: "order-form",
    score: 86,
    updated: "2 days ago",
    status: "Draft",
    summary: "2-page A4 commercial order form with pricing tiers, call volume commitments, and signature block.",
    usedTokens: { colors: ["#004FE1", "#FFFFFF", "#252525", "#000000"], fonts: ["ABC Diatype"] },
    criticFindings: [
      "Table border rules and fine print use pure black (#000000), which is on the brand avoid list — replace with Off black (#252525).",
      "Header logo slot is still empty until `visuals.assets.logo_light` is published.",
      "Muted captions hardcode #666666 because `visuals.colors.text_secondary` is not yet defined.",
    ],
  },
  {
    id: "email-signature",
    name: "Email signature",
    type: "Template",
    designSystemId: "email-signature",
    score: 97,
    updated: "3 days ago",
    status: "Approved",
    summary: "600px responsive HTML email signature with name, title, tagline, and brand mark.",
    usedTokens: { colors: ["#004FE1", "#252525", "#FFFFFF"], fonts: ["ABC Diatype"] },
    criticFindings: [
      "Uses text-only brand name because `visuals.assets.logo_light` was missing when generated.",
    ],
  },
  {
    id: "saas-agreement-restyle",
    name: "SaaS agreement restyle",
    type: "Document · 16 pages",
    designSystemId: "saas-agreement",
    score: 78,
    updated: "Last week",
    status: "Needs fixes",
    summary: "16-page A4 customer SaaS Terms of Service restyled from uploaded legal PDFs.",
    usedTokens: { colors: ["#000000", "#004FE1", "#FFFFFF"], fonts: ["Arial", "ABC Diatype"] },
    criticFindings: [
      "Body text falls back to Arial (explicitly on the avoid list) instead of ABC Diatype.",
      "Headings and clause text use pure black (#000000, on the avoid list) instead of Off black (#252525).",
      "Measured 4 drift instances across uploaded agreement examples in `design-systems/saas-agreement.json`.",
    ],
  },
  {
    id: "hero-visuals",
    name: "Hero visuals",
    type: "Generated · 4 images",
    designSystemId: "presentation",
    score: 94,
    updated: "4 days ago",
    status: "Approved",
    summary: "Set of 4 marketing hero graphics generated with Nano Banana using telli's Hero blue, Offwhite, and Orange accents.",
    usedTokens: { colors: ["#004FE1", "#2C72F5", "#FF480B", "#FCFAF5"] },
    criticFindings: [
      "Image #3 uses slightly softer corner radius (16px) because `visuals.layout_preferences.border_radius` is unset.",
    ],
  },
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
    out.push({ time: t, agent: "Brand Memory", text: `stored ${avoid.length} rule${avoid.length > 1 ? "s" : ""}: ${avoid.map((a) => `avoid ${a}`).join(", ")}.`, tone: "sage" });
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
