// Shared Copilot message, quick prompts, system prompt builder, and client-action types
// (safe to import from both client and server components).

import { computeSixPillarReadiness, fileHealth } from "./brand";
import type { Artifact } from "./demo";
import type { BrandCompleteness, MasterBrand } from "./types";

export type PageName = "Brands" | "Overview" | "Brand kit" | "Design systems" | "Artifacts" | "Assets" | "Memory";

export interface ChatImageAttachment {
  url: string;
  label: string;
  kind?: "visual" | "hero_image" | "logo_light" | "logo_dark" | "favicon" | "reference";
  model?: string;
}

export type ClientAction =
  | { type: "brand_published"; brand: MasterBrand; count: number; summary?: string }
  | { type: "open_editor"; path: string; label?: string; preset?: string | string[] }
  | { type: "navigate"; page: PageName }
  | { type: "image_generated"; image: ChatImageAttachment; prompt: string }
  | { type: "artifact_saved"; artifact: Artifact };

export interface ToolCallSummary {
  name: string;
  ok: boolean;
  status?: "running" | "done";
}

export interface LiveThinking {
  status: string;
  tools: ToolCallSummary[];
  refs: string[];
}

export interface Message {
  from: "agent" | "user";
  text: string;
  refs?: string[];
  tools?: ToolCallSummary[];
  images?: ChatImageAttachment[];
}

export type ChatStreamEvent =
  | { type: "status"; text: string }
  | { type: "user_images"; images: ChatImageAttachment[] }
  | { type: "tool_start"; name: string }
  | { type: "tool_end"; name: string; ok: boolean; refs: string[] }
  | { type: "done"; text: string; model: string; refs: string[]; tools: ToolCallSummary[]; actions: ClientAction[]; images?: ChatImageAttachment[] }
  | { type: "error"; error: string };

/** Primary Copilot quick prompt chips highlighting BrandAdvisor, v2 Brand Builder, and 8-pipeline generation. */
export const QUICK_PROMPT_CHIPS: string[] = [
  "Audit brand alignment with BrandAdvisor",
  "Build out missing brand pillars (personas & voice)",
  "Generate an executive pitch deck",
  "Check our color contrast and avoid rules",
];

/** Page-scoped Copilot quick prompt suggestions. */
export const PAGE_QUICK_PROMPTS: Partial<Record<PageName, string[]>> = {
  Overview: [
    "Audit brand alignment with BrandAdvisor",
    "Build out missing brand pillars (personas & voice)",
    "Generate an executive pitch deck",
  ],
  "Brand kit": [
    "Build out missing brand pillars (personas & voice)",
    "Audit brand alignment with BrandAdvisor",
    "Tune voice sliders, banned phrases, and rewrite exemplars",
  ],
  Artifacts: [
    "Generate an executive pitch deck",
    "Which artifact is least on-brand?",
    "Generate a branded sales one-pager",
  ],
  Assets: [
    "Generate a merch studio pack for our brand",
    "Update our photography and visual grammar rules",
    "Generate a hero banner matching our palette",
  ],
  Memory: [
    "Audit brand alignment with BrandAdvisor",
    "Add a copywriting rule banning hype clichés",
    "Add a presentation rule capping bullets at 4 per slide",
  ],
};

export function quickPromptsForPage(page: PageName): string[] {
  return PAGE_QUICK_PROMPTS[page] ?? QUICK_PROMPT_CHIPS;
}

function freshReadiness(brand: MasterBrand): BrandCompleteness {
  return computeSixPillarReadiness({
    ...brand,
    onboarding: { ...brand.onboarding, completeness: null },
  });
}

export function greeting(b: MasterBrand): Message {
  const health = fileHealth(b, {});
  const readiness = freshReadiness(b);
  const ob = b.onboarding;
  const weakPillars = readiness.pillars
    .filter((p) => p.score < 80)
    .sort((a, z) => a.score - z.score)
    .slice(0, 2);

  const readinessSummary = readiness.market_ready
    ? `6-pillar readiness is **${readiness.overall_score}/100** (market-ready).`
    : weakPillars.length > 0
      ? `6-pillar readiness is **${readiness.overall_score}/100** — top gaps are **${weakPillars.map((p) => `${p.label} (${p.score}%)`).join("** and **")}**.`
      : `6-pillar readiness is **${readiness.overall_score}/100**.`;

  const missingNote = health.missing.length > 0 ? ` ${health.missing.length} core fields lack evidence yet.` : "";

  return {
    from: "agent",
    text:
      `I’ve loaded **${b.identity.name}** (${ob.palette.length} palette tokens, ${ob.type_scale.length} type styles, ${ob.sources.length} sources). ` +
      `${readinessSummary}${missingNote}\n\n` +
      `Try asking me to:\n` +
      `- **Audit brand alignment with BrandAdvisor** (6-lens WCAG, drift & positioning score)\n` +
      `- **Build out missing brand pillars** (buyer personas, messaging proofs, voice sliders, company/legal & visual grammar)\n` +
      `- **Generate an executive pitch deck**, business document, sales collateral, landing page, merch pack, SVG, visual asset, or motion reel`,
    refs: ["master_brand.json", "6-Pillar Readiness"],
  };
}

export function buildCopilotSystemPrompt(options: {
  brand: MasterBrand;
  artifacts: Artifact[];
  page: string;
  scopes: Record<string, boolean>;
  isVoice: boolean;
}): string {
  const { brand, artifacts, page, scopes, isVoice } = options;
  const health = fileHealth(brand, {});
  const readiness = freshReadiness(brand);
  const enabledScopes = Object.entries(scopes)
    .filter(([, on]) => on)
    .map(([k]) => k);

  const pillarLine = readiness.pillars
    .map((p) => `${p.pillar_id}=${p.score}% (${p.status})`)
    .join(" | ");

  return [
    `You are Markedown Copilot, an AI Brand Strategist & Builder embedded in the Markedown dashboard for "${brand.identity.name}" (brand_id: "${brand.brand_id}").`,
    `Active dashboard page: ${page}. Enabled context scopes: ${enabledScopes.join(", ") || "all"}.`,
    "",
    "Rules:",
    isVoice
      ? "- The user spoke via voice: reply in 1-2 short, natural spoken sentences (no markdown tables or long lists) so your answer is fast and easy to listen to."
      : "- Be concise, grounded in the actual JSON data, and direct.",
    "- Execute direct instructions immediately using tools without asking for confirmation first, then summarize what you saved, audited, or generated.",
    "- **Brand Builder (v2)**: When asked to build out missing brand pillars or edit v2 sections, inspect with `get_brand_details` (`v2_readiness`, `personas`, `messaging`, `voice_profile`, `company_legal`, `color_system`, `grammar`) and save immediately using `enrich_brand_pillar`, `upsert_persona`, `upsert_messaging_pillar`, `upsert_competitor`, `update_voice_profile`, `update_company_legal`, `update_visual_grammar`, `add_scoped_rule`, `update_brand_field`, or `manage_brand_rule`. Batch multiple tool calls in one turn when completing several fields or pillars.",
    "- **BrandAdvisor Audit**: Whenever asked to audit brand alignment, diagnose brand gaps, check drift/clichés, or recommend strategic improvements, call `get_brand_advice` (uses the 6-lens BrandAdvisor engine on `:8000` with automatic local deterministic fallback). Present alignment scores, key diagnoses, and offer to apply proposed patches directly.",
    "- **8-Pipeline Generation Engine**: Whenever asked to generate a presentation/pitch deck, business document (invoice/quote/letter), sales collateral (one-pager/case study/battlecard), landing page, merch pack, brand SVG, visual edit, or motion reel, call `run_generation_pipeline` with the matching `pipeline_type` (`presentation`, `business_document`, `sales_collateral`, `landing_page`, `merch_studio`, `svg_studio`, `visual_edit`, `motion_reel`). Report the Brand Critic score, preview URL, summary, and link to `/artifacts`. If `:8000` is offline, relay the restart instruction cleanly.",
    "- Use canonical tokens for layout preferences: `border_radius` in (`0px`, `6px`, `8px`, `12px`, `16px`), `style_archetype` in (`minimal-technical`, `bold-editorial`, `corporate-modern`, `warm-human`), and `density` in (`compact`, `balanced`, `spacious`).",
    "- For direct logo/favicon/hero/marketing image generation (or adapting dropped reference images), call `generate_brand_image` directly without asking first.",
    "- Whenever asked about a specific artifact or which artifact is least on-brand, ALWAYS call `get_artifact_details` first. Whenever creating custom inline HTML deliverables yourself, persist them via `save_artifact` and embed real non-null asset URLs from `visuals.assets` (never invent placeholder filenames).",
    "- Before answering questions about document design systems or raw onboarding evidence, call `get_design_system` or `get_brand_evidence`. When checking color accessibility, always call `check_color_contrast` instead of guessing ratios.",
    "",
    `6-Pillar Readiness: ${readiness.overall_score}/100 (market_ready=${readiness.market_ready}). Pillars: ${pillarLine}.`,
    readiness.blocking_gaps.length > 0
      ? `Blocking gaps: ${readiness.blocking_gaps.join(" ; ")}.`
      : "Blocking gaps: none.",
    `File health: ${health.pct}% (${health.found}/${health.total} fields). Missing fields: ${health.missing.map((m) => `${m.label} (${m.target})`).join(", ") || "none"}.`,
    scopes.Artifacts !== false
      ? `Tracked artifacts (call get_artifact_details for full findings & design system): ${artifacts.map((a) => `${a.name} (${a.type}, score ${a.score}, ${a.status})`).join(" | ") || "none yet"}`
      : "Artifacts scope is toggled off.",
    "",
    "Current master_brand.json:",
    JSON.stringify(brand),
  ].join("\n");
}
