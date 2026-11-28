// Server-only: generates on-brand visuals and logos using Google's Gemini Image / Imagen models
// and saves the generated image to platform/public/generated/<brand_id>/<filename>.

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { getGeminiApiKey } from "./llm";
import type { MasterBrand } from "./types";

export type AssetKind = "visual" | "hero_image" | "logo_light" | "logo_dark" | "favicon";

export function generatedAssetsDir(): string {
  if (process.env.GENERATED_ASSETS_DIR) {
    return path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.GENERATED_ASSETS_DIR);
  }
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "public", "generated");
}

const GEMINI_IMAGE_MODELS = [
  process.env.GEMINI_IMAGE_MODEL?.trim() || "gemini-nano-banana-2.1",
  "gemini-3.1-flash-image",
  "gemini-3-pro-image",
  "gemini-3.1-flash-lite-image",
  "gemini-2.5-flash-image",
].filter((m, i, a) => a.indexOf(m) === i);

const IMAGEN_MODELS = ["imagen-4.0-generate-001", "imagen-3.0-generate-002"];

export function buildBrandImagePrompt(brand: MasterBrand, userPrompt: string, kind: AssetKind): string {
  const c = brand.visuals.colors;
  const avoid = brand.onboarding.avoid;
  const paletteLine = [
    c.primary && `primary ${c.primary}`,
    c.secondary && `secondary ${c.secondary}`,
    c.accent && `accent ${c.accent}`,
    c.background && `background ${c.background}`,
    c.text_primary && `text ${c.text_primary}`,
  ]
    .filter(Boolean)
    .join(", ");

  const avoidLine = avoid.colors.length ? `Strictly avoid these colors: ${avoid.colors.join(", ")}.` : "";
  const brandDesc = [brand.identity.name, brand.identity.tagline, brand.onboarding.summary].filter(Boolean).join(" — ");

  if (kind === "logo_light") {
    return [
      `Design a clean, modern, flat vector-style brand logo for "${brand.identity.name}" (${brandDesc}).`,
      `Placed centered on a solid light background (${c.background || "#FFFFFF"}).`,
      `Use the brand palette: ${paletteLine}. ${avoidLine}`,
      `Minimal geometric mark + crisp typography, high contrast, studio brand identity presentation, no clutter or photorealistic mockup.`,
      userPrompt ? `Additional direction: ${userPrompt}` : "",
    ]
      .filter(Boolean)
      .join(" ");
  }

  if (kind === "logo_dark") {
    return [
      `Design a clean, modern, flat vector-style brand logo for "${brand.identity.name}" (${brandDesc}) optimized for dark backgrounds.`,
      `Placed centered on a solid dark background (${c.text_primary || "#18181B"}) with bright high-contrast mark/wordmark.`,
      `Use the brand palette: ${paletteLine}. ${avoidLine}`,
      `Minimal geometric mark, crisp edges, no clutter or photorealistic mockup.`,
      userPrompt ? `Additional direction: ${userPrompt}` : "",
    ]
      .filter(Boolean)
      .join(" ");
  }

  if (kind === "favicon") {
    return [
      `Design a minimal square app icon / favicon emblem for "${brand.identity.name}" (${brandDesc}).`,
      `Bold single geometric symbol, centered with generous padding, readable at 32x32px, no small text.`,
      `Use the brand palette: ${paletteLine}. ${avoidLine}`,
      userPrompt ? `Additional direction: ${userPrompt}` : "",
    ]
      .filter(Boolean)
      .join(" ");
  }

  const rules = brand.learned_preferences.visual_edit_rules.length
    ? `Visual rules: ${brand.learned_preferences.visual_edit_rules.join("; ")}.`
    : "";

  if (kind === "hero_image") {
    return [
      userPrompt.trim() || `Wide editorial hero banner representing "${brand.identity.name}" (${brandDesc}).`,
      `Brand identity: ${brandDesc}.`,
      `Strict color palette: ${paletteLine}. ${avoidLine} ${rules}`,
      `Clean 16:9 widescreen hero composition with clear focal area and uncluttered space for headline overlay, no text or watermarks.`,
    ]
      .filter(Boolean)
      .join(" ");
  }

  return [
    userPrompt.trim(),
    `Brand identity: ${brandDesc}.`,
    `Strict color palette: ${paletteLine}. ${avoidLine} ${rules}`,
    `High-craft editorial marketing design, clean composition, no watermarks.`,
  ]
    .filter(Boolean)
    .join(" ");
}

async function callGeminiImageModel(
  apiKey: string,
  model: string,
  prompt: string,
): Promise<{ data: Buffer; mimeType: string } | null> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ["IMAGE", "TEXT"],
      },
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => res.statusText);
    if (res.status === 404 || res.status === 400) return null;
    throw new Error(`${model} (${res.status}): ${errBody.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          inlineData?: { mimeType?: string; data?: string };
          inline_data?: { mime_type?: string; data?: string };
        }>;
      };
    }>;
  };

  for (const part of data.candidates?.[0]?.content?.parts ?? []) {
    const inline = part.inlineData ?? (part.inline_data ? { mimeType: part.inline_data.mime_type, data: part.inline_data.data } : undefined);
    if (inline?.data) {
      return {
        data: Buffer.from(inline.data, "base64"),
        mimeType: inline.mimeType || "image/png",
      };
    }
  }
  return null;
}

async function callImagenModel(
  apiKey: string,
  model: string,
  prompt: string,
  aspectRatio: string,
): Promise<{ data: Buffer; mimeType: string } | null> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:predict?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      instances: [{ prompt }],
      parameters: { sampleCount: 1, aspectRatio },
    }),
  });

  if (!res.ok) {
    if (res.status === 404 || res.status === 400) return null;
    const errBody = await res.text().catch(() => res.statusText);
    throw new Error(`${model} (${res.status}): ${errBody.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
  };
  const pred = data.predictions?.[0];
  if (pred?.bytesBase64Encoded) {
    return {
      data: Buffer.from(pred.bytesBase64Encoded, "base64"),
      mimeType: pred.mimeType || "image/png",
    };
  }
  return null;
}

export async function generateBrandAssetImage(options: {
  brand: MasterBrand;
  prompt: string;
  kind?: AssetKind;
}): Promise<{ url: string; model: string; enforcedPrompt: string; kind: AssetKind }> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in platform/.env.");
  }

  const kind: AssetKind = options.kind ?? "visual";
  const enforcedPrompt = buildBrandImagePrompt(options.brand, options.prompt, kind);
  const aspectRatio = kind === "favicon" ? "1:1" : kind === "visual" ? "4:3" : "16:9";

  let image: { data: Buffer; mimeType: string } | null = null;
  let usedModel = "";

  for (const model of GEMINI_IMAGE_MODELS) {
    image = await callGeminiImageModel(apiKey, model, enforcedPrompt);
    if (image) {
      usedModel = model;
      break;
    }
  }

  if (!image) {
    for (const model of IMAGEN_MODELS) {
      image = await callImagenModel(apiKey, model, enforcedPrompt, aspectRatio);
      if (image) {
        usedModel = model;
        break;
      }
    }
  }

  if (!image) {
    throw new Error(
      `No Google image model returned an image (tried ${[...GEMINI_IMAGE_MODELS, ...IMAGEN_MODELS].join(", ")}).`,
    );
  }

  const ext = image.mimeType.includes("jpeg") ? "jpg" : image.mimeType.includes("webp") ? "webp" : "png";
  const safeBrand = options.brand.brand_id.replace(/[^a-z0-9_-]/gi, "") || "brand";
  const fileName = `${kind}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.${ext}`;
  const outDir = path.join(/*turbopackIgnore: true*/ generatedAssetsDir(), safeBrand);
  await fs.mkdir(/*turbopackIgnore: true*/ outDir, { recursive: true });
  await fs.writeFile(path.join(/*turbopackIgnore: true*/ outDir, fileName), image.data);

  return {
    url: `/generated/${safeBrand}/${fileName}`,
    model: usedModel,
    enforcedPrompt,
    kind,
  };
}
