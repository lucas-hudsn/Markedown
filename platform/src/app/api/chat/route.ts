import { fileHealth } from "@/lib/brand";
import { BRAND_TOOL_DECLARATIONS, executeBrandTool, type ToolContext } from "@/lib/brand-tools";
import type { ChatStreamEvent, Message, PageName, ToolCallSummary } from "@/lib/copilot";
import { ARTIFACTS } from "@/lib/demo";
import { generateWithTools, type GeminiContent } from "@/lib/llm";
import { findBrandRecord } from "@/lib/load-brand";

export const dynamic = "force-dynamic";

const MAX_TOOL_STEPS = 10;

const TOOL_STATUS_LABEL: Record<string, string> = {
  get_brand_details: "Inspecting brand file…",
  get_artifact_details: "Inspecting artifact & critic findings…",
  get_design_system: "Reading document design system…",
  get_brand_evidence: "Checking source evidence…",
  check_color_contrast: "Checking WCAG color contrast…",
  update_brand_field: "Saving brand update…",
  manage_brand_rule: "Saving brand rules…",
  open_field_editor: "Opening field editor…",
  navigate_page: "Switching view…",
  generate_brand_image: "Generating brand image with Gemini…",
};

interface ChatRequestBody {
  brandId?: string;
  messages?: Message[];
  page?: PageName;
  scopes?: Record<string, boolean>;
  via?: "text" | "voice";
}

function buildSystemInstruction(ctx: ToolContext, page: string, scopes: Record<string, boolean>, isVoice: boolean): string {
  const view = ctx.brand;
  const health = fileHealth(view, {});
  const enabledScopes = Object.entries(scopes)
    .filter(([, on]) => on)
    .map(([k]) => k);

  return [
    `You are Markedown Copilot, an AI Brand Advisor embedded in the Markedown dashboard for "${view.identity.name}" (brand_id: "${view.brand_id}").`,
    `Active dashboard page: ${page}. Enabled context scopes: ${enabledScopes.join(", ") || "all"}.`,
    "",
    "Rules:",
    isVoice
      ? "- The user spoke via voice: reply in 1-2 short, natural spoken sentences (no markdown tables or long lists) so your answer is fast and easy to listen to."
      : "- Be concise, grounded in the actual JSON data, and direct.",
    "- Execute direct instructions immediately using tools without asking for confirmation first, then briefly summarize what you saved or generated.",
    "- When asked to edit, fill, complete, or fix brand fields (colors, fonts, tagline, mission, vision, target_audience, tone_of_voice, keywords, layout_preferences, rules, avoid list), immediately call `update_brand_field` or `manage_brand_rule` to save them to master_brand.json. Batch multiple field updates in the same turn when filling several fields.",
    "- Use canonical tokens for layout preferences when possible: `border_radius` in (`0px`, `6px`, `8px`, `12px`, `16px`), `style_archetype` in (`minimal-technical`, `bold-editorial`, `corporate-modern`, `warm-human`), and `density` in (`compact`, `balanced`, `spacious`).",
    "- When asked to fill or generate missing visual assets (`logo_light`, `logo_dark`, `favicon`, `hero_image`, or marketing `visual`), call `generate_brand_image` directly without asking first. When filling missing `hero_images`, generate 1 hero image (`kind: \"hero_image\"`) unless the user asks for more.",
    "- Whenever the user asks about a specific artifact (e.g. 'Insurance sales deck', 'SaaS agreement restyle', 'Series B investor pitch', 'Order form template', 'Email signature', 'Hero visuals') or asks which artifact is least on-brand, ALWAYS call `get_artifact_details` first.",
    "- Before answering questions about design systems (slides, invoice, proposal, etc.) or raw onboarding evidence, call `get_design_system` or `get_brand_evidence`.",
    "- When generating HTML documents (offers, invoices, quotes, decks, email signatures), ALWAYS embed the exact real asset URLs from `visuals.assets.logo_light`, `visuals.assets.logo_dark`, or `visuals.assets.favicon` when non-null (never invent fake placeholder `src` filenames); if an asset is null, omit `<img>` and render a styled typographic wordmark instead.",
    "- When checking color accessibility, always call `check_color_contrast` instead of guessing ratios.",
    "",
    "Current master_brand.json:",
    JSON.stringify(view),
    "",
    scopes.Artifacts !== false
      ? `Tracked artifacts (call get_artifact_details for full findings & design system): ${ARTIFACTS.map((a) => `${a.name} (${a.type}, score ${a.score}, ${a.status})`).join(" | ")}`
      : "Artifacts scope is toggled off.",
    `File health: ${health.pct}% (${health.found}/${health.total} fields). Missing fields: ${health.missing.map((m) => `${m.label} (${m.target})`).join(", ") || "none"}.`,
  ].join("\n");
}

function toGeminiContents(messages: Message[]): GeminiContent[] {
  const trimmed = messages.slice(-16);
  const firstUserIdx = trimmed.findIndex((m) => m.from === "user");
  const slice = firstUserIdx >= 0 ? trimmed.slice(firstUserIdx) : trimmed;

  return slice
    .filter((m) => m.text.trim().length > 0)
    .map((m) => ({
      role: m.from === "user" ? "user" : "model",
      parts: [{ text: m.text }],
    }));
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as ChatRequestBody | null;
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    return new Response(JSON.stringify({ error: "messages array is required" }), { status: 400 });
  }

  const record = await findBrandRecord(body.brandId);
  if (!record) {
    return new Response(JSON.stringify({ error: `Brand "${body.brandId ?? ""}" not found` }), { status: 404 });
  }

  const contents = toGeminiContents(body.messages);
  if (contents.length === 0) {
    return new Response(JSON.stringify({ error: "No user message found" }), { status: 400 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const emit = (ev: ChatStreamEvent) => {
        controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
      };

      const ctx: ToolContext = {
        brand: record.brand,
        actions: [],
        refs: new Set<string>(),
        images: [],
      };

      const toolCalls: ToolCallSummary[] = [];
      let usedModel = "";
      let finalText = "";

      const isVoice = body.via === "voice";

      try {
        emit({ type: "status", text: "Reading brand context…" });

        for (let step = 0; step < MAX_TOOL_STEPS; step++) {
          if (step > 0) emit({ type: "status", text: "Synthesizing answer…" });

          const result = await generateWithTools({
            systemInstruction: buildSystemInstruction(ctx, body.page ?? "Overview", body.scopes ?? {}, isVoice),
            contents,
            tools: BRAND_TOOL_DECLARATIONS,
            fast: isVoice,
          });

          usedModel = result.model;
          const calls = result.parts.filter(
            (p): p is { functionCall: { name: string; args?: Record<string, unknown> } } => "functionCall" in p,
          );

          if (calls.length === 0) {
            finalText = result.parts
              .filter((p): p is { text: string } => "text" in p)
              .map((p) => p.text)
              .join("\n")
              .trim();
            break;
          }

          contents.push({ role: "model", parts: result.parts });

          const responseParts: GeminiContent["parts"] = [];
          for (const part of calls) {
            const { name, args } = part.functionCall;
            emit({ type: "status", text: TOOL_STATUS_LABEL[name] ?? `Running ${name}…` });
            emit({ type: "tool_start", name });

            const output = await executeBrandTool(name, args, ctx);
            const ok = !("error" in output);
            toolCalls.push({ name, ok, status: "done" });
            emit({ type: "tool_end", name, ok, refs: [...ctx.refs] });

            responseParts.push({
              functionResponse: {
                name,
                response: { result: output },
              },
            });
          }
          contents.push({ role: "user", parts: responseParts });
        }

        if (!finalText) {
          finalText = "Done. I've applied the requested actions.";
        }

        emit({
          type: "done",
          text: finalText,
          model: usedModel,
          refs: [...ctx.refs],
          tools: toolCalls,
          actions: ctx.actions,
          images: ctx.images,
        });
      } catch (err) {
        emit({
          type: "error",
          error: err instanceof Error ? err.message : "Chat request failed",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
