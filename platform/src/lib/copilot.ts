// Shared Copilot message, quick prompts, system prompt builder, and client-action types
// (safe to import from both client and server components).

import { computeSixPillarReadiness, fileHealth } from "./brand";
import type { Artifact } from "./demo";
import type { BrandCompleteness, MasterBrand } from "./types";

export type PageName = "Brands" | "Overview" | "Brand kit" | "Design systems" | "Artifacts" | "Assets" | "Memory" | "Integrations";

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
  /** Select a node in the Unified Studio's Brand Graph (by id, or by text when the graph could not be read). */
  | { type: "graph_focus"; nodeId?: string; query: string; lens?: string }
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

export interface WorkflowRunCard {
  runId: string;
  pipelineType: string;
  title: string;
  status: string; // e.g. "completed", "awaiting_final_approval", "awaiting_plan_approval", "escalated_to_human", "failed"
  reviewMode: string;
  compositeScore: number | null;
  summary?: string;
  previewUrl?: string;
  artifactId?: string;
  awaitingApproval: boolean;
}

export interface Message {
  from: "agent" | "user";
  text: string;
  refs?: string[];
  tools?: ToolCallSummary[];
  images?: ChatImageAttachment[];
  workflowRuns?: WorkflowRunCard[];
}

export type ChatStreamEvent =
  | { type: "status"; text: string }
  | { type: "user_images"; images: ChatImageAttachment[] }
  | { type: "tool_start"; name: string }
  | { type: "tool_end"; name: string; ok: boolean; refs: string[] }
  | {
      type: "done";
      text: string;
      model: string;
      refs: string[];
      tools: ToolCallSummary[];
      actions: ClientAction[];
      images?: ChatImageAttachment[];
      workflowRuns?: WorkflowRunCard[];
    }
  | { type: "error"; error: string };

const AWAITING_APPROVAL_STATUSES = new Set([
  "awaiting_plan_approval",
  "awaiting_final_approval",
  "escalated_to_human",
]);

export function isAwaitingApprovalStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  const clean = status.trim().toLowerCase();
  return AWAITING_APPROVAL_STATUSES.has(clean) || clean.startsWith("awaiting_");
}

export type WorkflowStatusTone = "sage" | "amber" | "terracotta" | "neutral";

export function workflowStatusTone(status: string | null | undefined): WorkflowStatusTone {
  const clean = (status ?? "").trim().toLowerCase();
  if (!clean) return "neutral";
  if (clean === "completed" || clean === "approved" || clean.startsWith("approved")) return "sage";
  if (isAwaitingApprovalStatus(clean)) return "amber";
  if (clean === "failed" || clean === "rejected" || clean === "error") return "terracotta";
  return "neutral";
}

export function formatWorkflowStatusLabel(status: string | null | undefined): string {
  const trimmed = (status ?? "").trim();
  if (!trimmed) return "Running";
  const clean = trimmed.toLowerCase();
  if (trimmed === "Approved & Published ✓") return trimmed;
  if (clean === "completed") return "Completed ✓";
  if (clean === "approved") return "Approved ✓";
  if (clean === "awaiting_final_approval") return "Awaiting Approval";
  if (clean === "awaiting_plan_approval") return "Plan Approval";
  if (clean === "escalated_to_human") return "Needs Review";
  if (clean === "failed") return "Failed";
  if (clean === "rejected") return "Rejected";
  if (clean === "running" || clean === "queued") return "Running";
  if (clean.startsWith("awaiting_")) return "Awaiting Review";
  return trimmed;
}

const PIPELINE_BADGE_LABELS: Record<string, string> = {
  presentation: "Presentation",
  business_document: "Business Doc",
  sales_collateral: "Sales Collateral",
  landing_page: "Landing Page",
  merch_studio: "Merch Studio",
  merch_pack: "Merch Studio",
  svg_studio: "Brand SVG",
  brand_svg: "Brand SVG",
  visual_edit: "Visual Asset",
  visual_asset: "Visual Asset",
  motion_reel: "Motion Reel",
};

export function formatPipelineBadgeLabel(pipelineType: string): string {
  const key = pipelineType.trim().toLowerCase();
  if (PIPELINE_BADGE_LABELS[key]) return PIPELINE_BADGE_LABELS[key];
  return key
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ") || "Pipeline";
}

/** Normalizes Agentic Engine (:8000) preview paths to Platform's SSRF-safe `/api/engine/...` proxy path. */
export function normalizeEnginePreviewUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // Reject control characters, backslashes, and raw/encoded path traversal segments.
  if (/[\u0000-\u001f\\]|(?:^|\/)\.\.(?:\/|$)|%2e%2e|%2f|%5c/i.test(trimmed)) {
    return null;
  }
  if (trimmed.startsWith("/api/engine/")) return trimmed;
  if (trimmed.startsWith("/outputs/") || trimmed.startsWith("/base-templates/")) {
    return `/api/engine${trimmed}`;
  }
  if (trimmed.startsWith("outputs/") || trimmed.startsWith("base-templates/")) {
    return `/api/engine/${trimmed}`;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (
        (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
        parsed.port === "8000" &&
        (parsed.pathname.startsWith("/outputs/") || parsed.pathname.startsWith("/base-templates/"))
      ) {
        return `/api/engine${parsed.pathname}${parsed.search}`;
      }
      return null;
    } catch {
      return null;
    }
  }
  if (trimmed.startsWith("/api/assets/") && !trimmed.startsWith("//")) return trimmed;
  return null;
}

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

export const GUIDED_INTERVIEW_THRESHOLD = 85;
export const GUIDED_INTERVIEW_EVENT = "markedown:start-interview";

export interface GuidedInterviewItem {
  pillar_id: string;
  label: string;
  score: number;
  missing_signals: string[];
  kickoffPrompt: string;
  quickAnswers: string[];
}

const INTERVIEW_PILLAR_LABELS: Record<string, string> = {
  core_identity: "Core Identity & Legal",
  target_market_icp: "Target Market & ICP",
  visual_accessibility: "Color System & WCAG",
  typography_hierarchy: "Typography & Grid",
  voice_messaging_proofs: "Voice & Proof Pillars",
  guardrails_constraints: "Guardrails & Constraints",
};

const INTERVIEW_QUICK_ANSWERS: Record<string, string[]> = {
  core_identity: [
    "Yes, save that",
    "Propose tagline, mission & flagship offerings",
    "Draft our company boilerplate & legal imprint",
  ],
  target_market_icp: [
    "Yes, save that",
    "Propose 2 buyer personas & key objections",
    "Map 2 competitors & our differentiators",
  ],
  visual_accessibility: [
    "Yes, save that",
    "Fix WCAG contrast & missing color roles",
    "Define photography & visual grammar rules",
  ],
  typography_hierarchy: [
    "Yes, save that",
    "Propose mono font & full H1–body scale",
    "Set corner radius, density & grid archetype",
  ],
  voice_messaging_proofs: [
    "Yes, save that",
    "Draft 3 proof pillars with concrete metrics",
    "Set voice sliders, banned phrases & rewrites",
  ],
  guardrails_constraints: [
    "Yes, save that",
    "Add off-brand avoid colors & fonts",
    "Add slide, copywriting & document rules",
  ],
};

const DEFAULT_QUICK_ANSWERS = [
  "Yes, save that",
  "Propose concrete on-brand defaults",
  "Show another option",
];

/** Forces a live recomputation of the 6-pillar readiness scorecard from current brand fields. */
export function computeLiveReadiness(brand: MasterBrand): BrandCompleteness {
  return computeSixPillarReadiness({
    ...brand,
    onboarding: { ...brand.onboarding, completeness: null },
  });
}

function buildInterviewItem(
  brand: MasterBrand,
  pillar: BrandCompleteness["pillars"][number],
): GuidedInterviewItem {
  const label = INTERVIEW_PILLAR_LABELS[pillar.pillar_id] ?? pillar.label;
  const topGaps = pillar.missing_signals.slice(0, 3).join("; ");
  const firstQuestion = pillar.recommended_questions[0];

  const kickoffPrompt = [
    `Let's run a Guided Brand Deepening Interview for ${brand.identity.name} on "${label}" (currently ${pillar.score}%).`,
    topGaps ? `Priority gaps: ${topGaps}.` : "",
    firstQuestion ? `Focus question: ${firstQuestion}` : "",
    `Ask me one concise question at a time and include concrete, on-brand draft suggestions grounded in ${brand.identity.name}'s existing profile so I can simply reply "Yes, save that" or adjust it. Save confirmed answers directly using your Brand Builder tools.`,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    pillar_id: pillar.pillar_id,
    label,
    score: pillar.score,
    missing_signals: [...pillar.missing_signals],
    kickoffPrompt,
    quickAnswers: [...(INTERVIEW_QUICK_ANSWERS[pillar.pillar_id] ?? DEFAULT_QUICK_ANSWERS)],
  };
}

/**
 * Inspects live 6-pillar readiness and returns an ordered queue of weak pillars
 * (`score < 85`, sorted lowest score first) for the Guided Brand Deepening Interview.
 */
export function buildGuidedInterviewQueue(brand: MasterBrand): GuidedInterviewItem[] {
  const readiness = computeLiveReadiness(brand);
  return readiness.pillars
    .filter((p) => p.score < GUIDED_INTERVIEW_THRESHOLD)
    .sort((a, b) => a.score - b.score)
    .map((pillar) => buildInterviewItem(brand, pillar));
}

/** Builds a live GuidedInterviewItem for a specific pillar ID (even after it crosses >= 85%). */
export function getGuidedInterviewItemForPillar(
  brand: MasterBrand,
  pillarId: string,
): GuidedInterviewItem | null {
  const readiness = computeLiveReadiness(brand);
  const pillar = readiness.pillars.find((p) => p.pillar_id === pillarId);
  return pillar ? buildInterviewItem(brand, pillar) : null;
}

// Client-side handoff when ReadinessPillarsBar triggers Guided Interview while Copilot is collapsed.
interface PendingGuidedInterview {
  brandId: string;
  pillarId?: string;
  ts: number;
}

let pendingGuidedInterview: PendingGuidedInterview | null = null;

export function queuePendingGuidedInterview(brandId: string, pillarId?: string): void {
  pendingGuidedInterview = { brandId, pillarId, ts: Date.now() };
}

export function consumePendingGuidedInterview(brandId: string): { pillarId?: string } | null {
  if (!pendingGuidedInterview) return null;
  const ageMs = Date.now() - pendingGuidedInterview.ts;
  if (pendingGuidedInterview.brandId !== brandId || ageMs > 15_000) {
    pendingGuidedInterview = null;
    return null;
  }
  const result = { pillarId: pendingGuidedInterview.pillarId };
  pendingGuidedInterview = null;
  return result;
}

export type ToolOutcomeTone = "sage" | "terracotta" | "neutral" | "error";
export type ToolOutcomeCategory = "advisor" | "pipeline" | "builder" | "guardrail" | "visual" | "inspect";

export interface ToolOutcomeMeta {
  name: string;
  label: string;
  tone: ToolOutcomeTone;
  category: ToolOutcomeCategory;
  featured: boolean;
  ok: boolean;
  running: boolean;
}

interface ToolBadgeSpec {
  doneLabel: string;
  runningLabel: string;
  errorLabel?: string;
  tone: Exclude<ToolOutcomeTone, "error">;
  category: ToolOutcomeCategory;
  featured: boolean;
}

const TOOL_BADGE_SPECS: Record<string, ToolBadgeSpec> = {
  get_brand_advice: {
    doneLabel: "BrandAdvisor · 6-Lens Audit",
    runningLabel: "BrandAdvisor · Auditing…",
    errorLabel: "BrandAdvisor · Audit Issue",
    tone: "terracotta",
    category: "advisor",
    featured: true,
  },
  run_generation_pipeline: {
    doneLabel: "8-Pipeline Studio · Generated",
    runningLabel: "8-Pipeline Studio · Generating…",
    errorLabel: "8-Pipeline Studio · Failed",
    tone: "terracotta",
    category: "pipeline",
    featured: true,
  },
  enrich_brand_pillar: {
    doneLabel: "Brand Builder · Pillar Updated",
    runningLabel: "Brand Builder · Enriching Pillar…",
    tone: "sage",
    category: "builder",
    featured: true,
  },
  upsert_persona: {
    doneLabel: "Brand Builder · Persona Saved",
    runningLabel: "Brand Builder · Saving Persona…",
    tone: "sage",
    category: "builder",
    featured: true,
  },
  upsert_messaging_pillar: {
    doneLabel: "Brand Builder · Proof Pillar Saved",
    runningLabel: "Brand Builder · Saving Proof Pillar…",
    tone: "sage",
    category: "builder",
    featured: true,
  },
  upsert_competitor: {
    doneLabel: "Brand Builder · Competitor Saved",
    runningLabel: "Brand Builder · Saving Competitor…",
    tone: "sage",
    category: "builder",
    featured: true,
  },
  update_voice_profile: {
    doneLabel: "Brand Builder · Voice Profile Saved",
    runningLabel: "Brand Builder · Updating Voice…",
    tone: "sage",
    category: "builder",
    featured: true,
  },
  update_company_legal: {
    doneLabel: "Brand Builder · Company & Legal Saved",
    runningLabel: "Brand Builder · Saving Legal…",
    tone: "sage",
    category: "builder",
    featured: true,
  },
  update_visual_grammar: {
    doneLabel: "Brand Builder · Visual Grammar Saved",
    runningLabel: "Brand Builder · Saving Grammar…",
    tone: "sage",
    category: "builder",
    featured: true,
  },
  add_scoped_rule: {
    doneLabel: "Guardrails · Scoped Rule Added",
    runningLabel: "Guardrails · Adding Rule…",
    tone: "sage",
    category: "guardrail",
    featured: true,
  },
  manage_brand_rule: {
    doneLabel: "Guardrails · Rules Updated",
    runningLabel: "Guardrails · Updating Rules…",
    tone: "sage",
    category: "guardrail",
    featured: true,
  },
  update_brand_field: {
    doneLabel: "Brand File · Field Saved",
    runningLabel: "Brand File · Saving Field…",
    tone: "sage",
    category: "builder",
    featured: true,
  },
  check_color_contrast: {
    doneLabel: "WCAG Audit · Contrast Checked",
    runningLabel: "WCAG Audit · Checking Contrast…",
    tone: "sage",
    category: "advisor",
    featured: true,
  },
  generate_brand_image: {
    doneLabel: "Visual Studio · Asset Generated",
    runningLabel: "Visual Studio · Generating Asset…",
    tone: "terracotta",
    category: "visual",
    featured: true,
  },
  save_artifact: {
    doneLabel: "Artifacts · Saved to Studio",
    runningLabel: "Artifacts · Saving…",
    tone: "sage",
    category: "pipeline",
    featured: true,
  },
  get_brand_details: {
    doneLabel: "Brand File · Inspected",
    runningLabel: "Brand File · Reading…",
    tone: "neutral",
    category: "inspect",
    featured: false,
  },
  get_artifact_details: {
    doneLabel: "Artifacts · Inspected",
    runningLabel: "Artifacts · Inspecting…",
    tone: "neutral",
    category: "inspect",
    featured: false,
  },
  get_design_system: {
    doneLabel: "Design System · Loaded",
    runningLabel: "Design System · Reading…",
    tone: "neutral",
    category: "inspect",
    featured: false,
  },
  get_brand_evidence: {
    doneLabel: "Sources · Evidence Checked",
    runningLabel: "Sources · Checking…",
    tone: "neutral",
    category: "inspect",
    featured: false,
  },
  open_field_editor: {
    doneLabel: "Editor · Opened",
    runningLabel: "Editor · Opening…",
    tone: "neutral",
    category: "inspect",
    featured: false,
  },
  show_in_graph: {
    doneLabel: "Brand Graph · Selected",
    runningLabel: "Brand Graph · Finding node…",
    tone: "neutral",
    category: "inspect",
    featured: false,
  },
  get_brand_graph: {
    doneLabel: "Brand Graph · Traced",
    runningLabel: "Brand Graph · Reading…",
    tone: "neutral",
    category: "inspect",
    featured: false,
  },
  update_graph_node: {
    doneLabel: "Brand Graph · Node Updated",
    runningLabel: "Brand Graph · Updating Node…",
    tone: "sage",
    category: "builder",
    featured: true,
  },
  confirm_graph_nodes: {
    doneLabel: "Brand Graph · Nodes Confirmed",
    runningLabel: "Brand Graph · Confirming…",
    tone: "sage",
    category: "builder",
    featured: true,
  },
  simulate_graph_change: {
    doneLabel: "Brand Graph · Blast Radius Simulated",
    runningLabel: "Brand Graph · Simulating…",
    tone: "sage",
    category: "advisor",
    featured: true,
  },
  add_graph_memory: {
    doneLabel: "Graph Memory · Rule Recorded",
    runningLabel: "Graph Memory · Recording…",
    tone: "sage",
    category: "guardrail",
    featured: true,
  },
  query_graph_memory: {
    doneLabel: "Graph Memory · Searched",
    runningLabel: "Graph Memory · Searching…",
    tone: "neutral",
    category: "inspect",
    featured: false,
  },
  navigate_page: {
    doneLabel: "Workspace · View Switched",
    runningLabel: "Workspace · Navigating…",
    tone: "neutral",
    category: "inspect",
    featured: false,
  },
};

function humanizeToolName(name: string): string {
  return name
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Formats a raw Copilot tool call into a human-friendly outcome pill descriptor. */
export function formatToolOutcome(tool: ToolCallSummary): ToolOutcomeMeta {
  const running = tool.status === "running";
  const spec = TOOL_BADGE_SPECS[tool.name];
  if (!spec) {
    const clean = humanizeToolName(tool.name) || "Action";
    return {
      name: tool.name,
      label: running ? `${clean}…` : clean,
      tone: running ? "neutral" : tool.ok ? "sage" : "error",
      category: "inspect",
      featured: false,
      ok: tool.ok,
      running,
    };
  }

  return {
    name: tool.name,
    label: running ? spec.runningLabel : tool.ok ? spec.doneLabel : spec.errorLabel ?? `${spec.doneLabel} (failed)`,
    tone: running ? "neutral" : tool.ok ? spec.tone : "error",
    category: spec.category,
    featured: spec.featured,
    ok: tool.ok,
    running,
  };
}

/** Deduplicates repeated identical tool outcomes (e.g. saving 2 personas) with a compact count. */
export function summarizeToolOutcomes(
  tools?: ToolCallSummary[],
  onlyFeatured = false,
): Array<ToolOutcomeMeta & { count: number; key: string }> {
  if (!tools || tools.length === 0) return [];
  const grouped = new Map<string, ToolOutcomeMeta & { count: number; key: string }>();

  for (const raw of tools) {
    const meta = formatToolOutcome(raw);
    if (onlyFeatured && !meta.featured && meta.ok && !meta.running) continue;
    const key = `${meta.name}:${meta.running ? "run" : meta.ok ? "ok" : "err"}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      grouped.set(key, { ...meta, count: 1, key });
    }
  }
  return Array.from(grouped.values());
}

function freshReadiness(brand: MasterBrand): BrandCompleteness {
  return computeLiveReadiness(brand);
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
  /** Compact Brand Knowledge Graph digest from the Agentic Engine; null when it is unreachable. */
  graphDigest?: string | null;
}): string {
  const { brand, artifacts, page, scopes, isVoice, graphDigest } = options;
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
    "- **Guided Brand Deepening Interview**: When the user starts a Guided Brand Deepening Interview for a pillar, ask one focused question at a time, offer concrete draft values grounded in the brand so they can reply \"Yes, save that\", and persist confirmed answers immediately with your Brand Builder tools before proposing the next gap.",
    "- **BrandAdvisor Audit**: Whenever asked to audit brand alignment, diagnose brand gaps, check drift/clichés, or recommend strategic improvements, call `get_brand_advice` (uses the 6-lens BrandAdvisor engine on `:8000` with automatic local deterministic fallback). Present alignment scores, key diagnoses, and offer to apply proposed patches directly.",
    "- **8-Pipeline Generation Engine**: Whenever asked to generate a presentation/pitch deck, business document (invoice/quote/letter), sales collateral (one-pager/case study/battlecard), landing page, merch pack, brand SVG, visual edit, or motion reel, call `run_generation_pipeline` with the matching `pipeline_type` (`presentation`, `business_document`, `sales_collateral`, `landing_page`, `merch_studio`, `svg_studio`, `visual_edit`, `motion_reel`). Set `review_mode: \"final_approval\"` whenever the user asks to review or approve before publishing, `\"staged_checkpoints\"` for plan + final checkpoints, or `\"autonomous\"` otherwise. Report the Brand Critic score, preview URL, summary, and link to `/artifacts`. If `:8000` is offline, relay the restart instruction cleanly.",
    "- Use canonical tokens for layout preferences: `border_radius` in (`0px`, `6px`, `8px`, `12px`, `16px`), `style_archetype` in (`minimal-technical`, `bold-editorial`, `corporate-modern`, `warm-human`), and `density` in (`compact`, `balanced`, `spacious`).",
    "- For direct logo/favicon/hero/marketing image generation (or adapting dropped reference images), call `generate_brand_image` directly without asking first.",
    "- Whenever asked about a specific artifact or which artifact is least on-brand, ALWAYS call `get_artifact_details` first. Whenever creating custom inline HTML deliverables yourself, persist them via `save_artifact` and embed real non-null asset URLs from `visuals.assets` (never invent placeholder filenames).",
    "- Before answering questions about document design systems or raw onboarding evidence, call `get_design_system` or `get_brand_evidence`. When checking color accessibility, always call `check_color_contrast` instead of guessing ratios.",
    "- **Brand Knowledge Graph**: The graph links sources → brand DNA tokens → rules → design systems → artifacts. For questions about lineage, conflicts, drift, blast radius or what depends on a token, use the digest below and `get_brand_graph` (with `focus_node_id` to trace one node). To change the graph, call `update_graph_node` (edit a node's value) or `confirm_graph_nodes` (resolve fragile unconfirmed hubs, only after the user confirms); preview color changes with `simulate_graph_change`; whenever the user asks to show, find, highlight or locate something, call `show_in_graph` so the node is selected in the graph on screen, then explain it in one or two sentences; store durable graph rules with `add_graph_memory` and look them up with `query_graph_memory`. After a graph write, report the cohesion and conflict change from `graph_before`/`graph_after`.",
    "",
    graphDigest ? `${graphDigest}\n` : "Brand Knowledge Graph: unavailable this turn (Agentic Engine offline); graph tools will report the error.\n",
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
