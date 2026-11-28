import { NextResponse } from "next/server";
import { fileHealth } from "@/lib/brand";
import { BRAND_TOOL_DECLARATIONS, executeBrandTool, type ToolContext } from "@/lib/brand-tools";
import type { ChatImageAttachment, ChatStreamEvent, Message, PageName, ToolCallSummary } from "@/lib/copilot";
import {
  dbAppendChatMessages,
  dbClearChatMessages,
  dbGetChatMessages,
  dbListArtifacts,
  dbLogEvent,
} from "@/lib/db";
import type { Artifact } from "@/lib/demo";
import {
  loadStoredBrandImage,
  MAX_REFERENCE_IMAGES,
  parseImageDataUrl,
  saveChatReferenceImage,
  type ReferenceImage,
} from "@/lib/image-gen";
import { generateWithTools, type GeminiContent, type GeminiPart } from "@/lib/llm";
import { findBrandRecord } from "@/lib/load-brand";

export const dynamic = "force-dynamic";

const MAX_TOOL_STEPS = 10;
const MAX_INLINE_HISTORY_IMAGES = 6;

const TOOL_STATUS_LABEL: Record<string, string> = {
  get_brand_details: "Inspecting brand file…",
  get_artifact_details: "Inspecting artifact & critic findings…",
  save_artifact: "Saving artifact to ClickHouse…",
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

/** GET /api/chat?brandId=telli — returns persisted Copilot chat messages from ClickHouse. */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const record = await findBrandRecord(searchParams.get("brandId"));
  if (!record) {
    return NextResponse.json({ error: "Brand not found" }, { status: 404 });
  }
  const messages = await dbGetChatMessages(record.brand.brand_id, "copilot").catch(() => []);
  return NextResponse.json({ messages });
}

/** DELETE /api/chat?brandId=telli — clears persisted Copilot chat history in ClickHouse. */
export async function DELETE(req: Request) {
  const { searchParams } = new URL(req.url);
  const record = await findBrandRecord(searchParams.get("brandId"));
  if (!record) {
    return NextResponse.json({ error: "Brand not found" }, { status: 404 });
  }
  await dbClearChatMessages(record.brand.brand_id, "copilot").catch(() => {});
  return NextResponse.json({ cleared: true });
}

function buildSystemInstruction(
  ctx: ToolContext,
  artifacts: Artifact[],
  page: string,
  scopes: Record<string, boolean>,
  isVoice: boolean,
): string {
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
    "- When asked to edit, fill, complete, or fix brand fields (colors, fonts, tagline, mission, vision, target_audience, tone_of_voice, keywords, layout_preferences, rules, avoid list), immediately call `update_brand_field` or `manage_brand_rule` to save them to ClickHouse. Batch multiple field updates in the same turn when filling several fields.",
    "- Use canonical tokens for layout preferences when possible: `border_radius` in (`0px`, `6px`, `8px`, `12px`, `16px`), `style_archetype` in (`minimal-technical`, `bold-editorial`, `corporate-modern`, `warm-human`), and `density` in (`compact`, `balanced`, `spacious`).",
    "- When asked to fill or generate missing visual assets (`logo_light`, `logo_dark`, `favicon`, `hero_image`, or marketing `visual`), call `generate_brand_image` directly without asking first. When filling missing `hero_images`, generate 1 hero image (`kind: \"hero_image\"`) unless the user asks for more.",
    "- When the user attaches/drops reference image(s) in chat and asks to generate a logo or visual from them, inspect the attached image(s), write a concise prompt describing how to adapt their visual motifs and structure to the brand, and call `generate_brand_image` with `reference_image_urls` (or `use_reference_images: true`). If they ask for a logo without specifying light or dark, generate `logo_light` (or both `logo_light` and `logo_dark` if requested).",
    "- Whenever the user asks about a specific artifact or asks which artifact is least on-brand, ALWAYS call `get_artifact_details` first.",
    "- Whenever you create or update a complete HTML document, presentation, or artifact for the user, also call `save_artifact` so it is persisted in ClickHouse and viewable on the Artifacts page.",
    "- Before answering questions about design systems (slides, invoice, proposal, etc.) or raw onboarding evidence, call `get_design_system` or `get_brand_evidence`.",
    "- When generating HTML documents (offers, invoices, quotes, decks, email signatures), ALWAYS embed the exact real asset URLs from `visuals.assets.logo_light`, `visuals.assets.logo_dark`, or `visuals.assets.favicon` when non-null (never invent fake placeholder `src` filenames); if an asset is null, omit `<img>` and render a styled typographic wordmark instead.",
    "- When checking color accessibility, always call `check_color_contrast` instead of guessing ratios.",
    "",
    "Current master_brand.json:",
    JSON.stringify(view),
    "",
    scopes.Artifacts !== false
      ? `Tracked artifacts (call get_artifact_details for full findings & design system): ${artifacts.map((a) => `${a.name} (${a.type}, score ${a.score}, ${a.status})`).join(" | ") || "none yet"}`
      : "Artifacts scope is toggled off.",
    `File health: ${health.pct}% (${health.found}/${health.total} fields). Missing fields: ${health.missing.map((m) => `${m.label} (${m.target})`).join(", ") || "none"}.`,
  ].join("\n");
}

async function toGeminiContents(
  messages: Message[],
  resolveImage: (url: string) => Promise<ReferenceImage | null>,
): Promise<GeminiContent[]> {
  const trimmed = messages.slice(-16);
  const firstUserIdx = trimmed.findIndex((m) => m.from === "user");
  const slice = firstUserIdx >= 0 ? trimmed.slice(firstUserIdx) : trimmed;

  // Budget inline vision images from newest to oldest so the latest user turn always gets full pixels.
  const inlineIndices = new Set<number>();
  let remaining = MAX_INLINE_HISTORY_IMAGES;
  for (let i = slice.length - 1; i >= 0 && remaining > 0; i--) {
    const m = slice[i];
    if (m.from === "user" && m.images?.length) {
      inlineIndices.add(i);
      remaining -= Math.min(m.images.length, MAX_REFERENCE_IMAGES);
    }
  }

  const out: GeminiContent[] = [];
  for (let i = 0; i < slice.length; i++) {
    const m = slice[i];
    const parts: GeminiPart[] = [];

    if (m.from === "user") {
      const imgs = (m.images ?? []).slice(0, MAX_REFERENCE_IMAGES);
      if (imgs.length > 0 && inlineIndices.has(i)) {
        for (const img of imgs) {
          const loaded = await resolveImage(img.url);
          if (loaded) {
            parts.push({ inlineData: { mimeType: loaded.mimeType, data: loaded.data.toString("base64") } });
          }
        }
      }
      if (imgs.length > 0) {
        const list = imgs.map((img) => `"${img.label}" (${img.url})`).join(", ");
        parts.push({ text: `[Attached reference images: ${list}]` });
      }
      if (m.text.trim()) {
        parts.push({ text: m.text });
      } else if (imgs.length > 0) {
        parts.push({ text: "Please inspect the attached reference image(s)." });
      }
    } else {
      if (m.text.trim()) {
        parts.push({ text: m.text });
      }
      if (m.images?.length) {
        const list = m.images.map((img) => `"${img.label}" (${img.url})`).join(", ");
        parts.push({ text: `[Generated images: ${list}]` });
      }
    }

    if (parts.length > 0) {
      out.push({ role: m.from === "user" ? "user" : "model", parts });
    }
  }
  return out;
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

  const brandId = record.brand.brand_id;
  const imageCache = new Map<string, ReferenceImage>();
  let persistedLatestUserImages: ChatImageAttachment[] | null = null;

  // Persist any uploaded data:image/* attachments to ClickHouse files so history & follow-ups stay lightweight.
  const normalizedMessages: Message[] = [];
  const latestUserIdx = body.messages.findLastIndex((m) => m.from === "user");

  for (let i = 0; i < body.messages.length; i++) {
    const m = body.messages[i];
    if (m.from !== "user" || !Array.isArray(m.images) || m.images.length === 0) {
      normalizedMessages.push(m);
      continue;
    }
    if (i === latestUserIdx && m.images.length > MAX_REFERENCE_IMAGES) {
      return new Response(
        JSON.stringify({ error: `Up to ${MAX_REFERENCE_IMAGES} reference images can be attached per message.` }),
        { status: 400 },
      );
    }

    const savedList: ChatImageAttachment[] = [];
    let replacedAny = false;
    for (const rawImg of m.images.slice(0, MAX_REFERENCE_IMAGES)) {
      const url = typeof rawImg?.url === "string" ? rawImg.url.trim() : "";
      const label = (typeof rawImg?.label === "string" ? rawImg.label.trim() : "") || "Reference image";
      if (!url) continue;

      if (url.startsWith("data:")) {
        const parsed = parseImageDataUrl(url);
        if (!parsed) {
          return new Response(
            JSON.stringify({ error: `Invalid or oversized image "${label}" (max 8 MB; PNG, JPEG, WebP, or GIF).` }),
            { status: 400 },
          );
        }
        const storedUrl = await saveChatReferenceImage(brandId, parsed).catch(() => url);
        const ref: ReferenceImage = { ...parsed, label, url: storedUrl };
        imageCache.set(url, ref);
        imageCache.set(storedUrl, ref);
        if (storedUrl !== url) replacedAny = true;
        savedList.push({ url: storedUrl, label, kind: "reference" });
      } else {
        savedList.push({ ...rawImg, url, label, kind: rawImg.kind ?? "reference" });
      }
    }

    if (i === latestUserIdx && replacedAny) {
      persistedLatestUserImages = savedList;
    }
    normalizedMessages.push({ ...m, images: savedList });
  }

  const resolveImage = async (url: string): Promise<ReferenceImage | null> => {
    const key = url.trim();
    if (!key) return null;
    if (imageCache.has(key)) return imageCache.get(key) ?? null;
    const loaded = await loadStoredBrandImage(brandId, key);
    if (loaded) imageCache.set(key, loaded);
    return loaded;
  };

  const contents = await toGeminiContents(normalizedMessages, resolveImage);
  if (contents.length === 0) {
    return new Response(JSON.stringify({ error: "No user message found" }), { status: 400 });
  }

  const artifacts = await dbListArtifacts(brandId).catch(() => []);
  const latestUserMsg = latestUserIdx >= 0 ? normalizedMessages[latestUserIdx] : undefined;
  const via = body.via === "voice" ? "voice" : "text";

  const turnReferenceImages: ReferenceImage[] = [];
  if (latestUserMsg?.images?.length) {
    for (const img of latestUserMsg.images) {
      const loaded = await resolveImage(img.url);
      if (loaded) turnReferenceImages.push({ ...loaded, label: img.label });
    }
  }

  let recentReferenceImages = turnReferenceImages;
  if (recentReferenceImages.length === 0) {
    const lastWithImages = [...normalizedMessages].reverse().find((m) => m.from === "user" && m.images?.length);
    if (lastWithImages?.images?.length) {
      const resolved: ReferenceImage[] = [];
      for (const img of lastWithImages.images.slice(0, MAX_REFERENCE_IMAGES)) {
        const loaded = await resolveImage(img.url);
        if (loaded) resolved.push({ ...loaded, label: img.label });
      }
      recentReferenceImages = resolved;
    }
  }

  if (latestUserMsg && (latestUserMsg.text.trim() || latestUserMsg.images?.length)) {
    await dbAppendChatMessages(brandId, [
      {
        role: "user",
        text: latestUserMsg.text,
        via,
        images: latestUserMsg.images,
      },
    ]).catch(() => {});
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
        turnReferenceImages,
        recentReferenceImages,
        resolveImage,
      };

      const toolCalls: ToolCallSummary[] = [];
      let usedModel = "";
      let finalText = "";
      const started = Date.now();
      const isVoice = via === "voice";

      try {
        if (persistedLatestUserImages) {
          emit({ type: "user_images", images: persistedLatestUserImages });
        }
        emit({ type: "status", text: "Reading brand context…" });

        for (let step = 0; step < MAX_TOOL_STEPS; step++) {
          if (step > 0) emit({ type: "status", text: "Synthesizing answer…" });

          const result = await generateWithTools({
            systemInstruction: buildSystemInstruction(ctx, artifacts, body.page ?? "Overview", body.scopes ?? {}, isVoice),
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

        const refs = [...ctx.refs];
        await dbAppendChatMessages(brandId, [
          {
            role: "agent",
            text: finalText,
            via,
            model: usedModel,
            refs,
            tools: toolCalls,
            images: ctx.images,
            actions: ctx.actions,
          },
        ]).catch(() => {});

        await dbLogEvent({
          brandId,
          eventType: "model_call",
          actor: "Copilot",
          summary: `${usedModel || "gemini"} answered (${toolCalls.length} tool calls)`,
          durationMs: Date.now() - started,
          ok: true,
          payload: { model: usedModel, via, page: body.page, tools: toolCalls.map((t) => t.name) },
        });

        emit({
          type: "done",
          text: finalText,
          model: usedModel,
          refs,
          tools: toolCalls,
          actions: ctx.actions,
          images: ctx.images,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Chat request failed";
        await dbLogEvent({
          brandId,
          eventType: "model_call",
          actor: "Copilot",
          tone: "accent",
          summary: `chat error: ${msg}`,
          durationMs: Date.now() - started,
          ok: false,
          payload: { model: usedModel, via, error: msg },
        });
        emit({ type: "error", error: msg });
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
