// Server-only: generates on-brand visuals and logos using Google's latest Gemini Image models (Nano Banana Pro / 2)
// and stores them in ClickHouse `files` (scope: "generated", served via /generated/<brand_id>/<filename>).

import crypto from "node:crypto";
import { dbReadFile, dbSaveFile } from "./db";
import { getGeminiApiKey } from "./llm";
import type { MasterBrand } from "./types";

export type AssetKind = "visual" | "hero_image" | "logo_light" | "logo_dark" | "favicon";

export interface ReferenceImage {
  data: Buffer;
  mimeType: string;
  label?: string;
  url?: string;
}

export const MAX_REFERENCE_IMAGES = 4;
export const MAX_REFERENCE_IMAGE_BYTES = 8 * 1024 * 1024;

const DATA_IMAGE_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;
const GENERATED_PATH_RE = /^\/generated\/([a-z0-9_-]{1,80})\/([a-z0-9._-]{1,160})$/i;
const SAFE_SESSION = /^[a-z0-9]{8,32}$/;
const SAFE_UPLOAD_NAME = /^[A-Za-z0-9._-]{1,120}$/;

export function sanitizeBrandSegment(brandId: string): string {
  return brandId.replace(/[^a-z0-9_-]/gi, "") || "brand";
}

export function parseImageDataUrl(url: string): { data: Buffer; mimeType: string } | null {
  const m = DATA_IMAGE_RE.exec(url.trim());
  if (!m) return null;
  const rawMime = m[1].toLowerCase();
  const mimeType = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  const b64 = m[2].replace(/\s+/g, "");
  // Quick pre-check before allocating buffer
  if (Math.ceil((b64.length * 3) / 4) > MAX_REFERENCE_IMAGE_BYTES + 4) return null;
  const data = Buffer.from(b64, "base64");
  if (data.byteLength === 0 || data.byteLength > MAX_REFERENCE_IMAGE_BYTES) return null;
  return { data, mimeType };
}

export async function saveChatReferenceImage(
  brandId: string,
  image: { data: Buffer; mimeType: string },
): Promise<string> {
  const ext =
    image.mimeType === "image/jpeg"
      ? "jpg"
      : image.mimeType === "image/webp"
        ? "webp"
        : image.mimeType === "image/gif"
          ? "gif"
          : "png";
  const safeBrand = sanitizeBrandSegment(brandId);
  const fileName = `ref-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.${ext}`;
  await dbSaveFile("generated", `${safeBrand}/${fileName}`, image.data, image.mimeType);
  return `/generated/${safeBrand}/${fileName}`;
}

export async function loadStoredBrandImage(brandId: string, url: string): Promise<ReferenceImage | null> {
  const trimmed = url.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("data:")) {
    const parsed = parseImageDataUrl(trimmed);
    return parsed ? { ...parsed, url: trimmed } : null;
  }

  const gen = GENERATED_PATH_RE.exec(trimmed);
  if (gen) {
    const [, brand, file] = gen;
    if (file.includes("..") || brand.toLowerCase() !== sanitizeBrandSegment(brandId).toLowerCase()) {
      return null;
    }
    const stored = await dbReadFile("generated", `${brand}/${file}`).catch(() => null);
    if (!stored || !stored.contentType.startsWith("image/") || stored.contentType === "image/svg+xml") {
      return null;
    }
    if (stored.data.byteLength === 0 || stored.data.byteLength > MAX_REFERENCE_IMAGE_BYTES) return null;
    return { data: stored.data, mimeType: stored.contentType, url: trimmed };
  }

  if (trimmed.startsWith("/api/file?")) {
    const params = new URLSearchParams(trimmed.slice("/api/file?".length));
    const sessionId = params.get("sessionId") ?? "";
    const name = params.get("name") ?? "";
    if (!SAFE_SESSION.test(sessionId) || !SAFE_UPLOAD_NAME.test(name) || name.includes("..") || !name.endsWith(".png")) {
      return null;
    }
    const stored = await dbReadFile("upload", `${sessionId}/${name}`).catch(() => null);
    if (!stored || stored.data.byteLength === 0 || stored.data.byteLength > MAX_REFERENCE_IMAGE_BYTES) {
      return null;
    }
    return { data: stored.data, mimeType: stored.contentType || "image/png", url: trimmed };
  }

  return null;
}

const GEMINI_IMAGE_MODELS = [
  process.env.GEMINI_IMAGE_MODEL?.trim() || "gemini-3-pro-image",
  "gemini-3.1-flash-image",
].filter((m, i, a) => a.indexOf(m) === i);

export function buildBrandImagePrompt(
  brand: MasterBrand,
  userPrompt: string,
  kind: AssetKind,
  hasReferences = false,
): string {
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
      hasReferences
        ? `Use the attached reference image(s) as primary visual inspiration for the mark shape, silhouette, geometry, and aesthetic direction, adapting them into an original logo for "${brand.identity.name}" (do not copy unrelated text or watermarks from the reference).`
        : "",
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
      hasReferences
        ? `Use the attached reference image(s) as primary visual inspiration for the mark shape, silhouette, geometry, and aesthetic direction, adapting them into an original high-contrast dark-background logo for "${brand.identity.name}" (do not copy unrelated text or watermarks from the reference).`
        : "",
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
      hasReferences
        ? `Use the attached reference image(s) as visual inspiration for the icon symbol and silhouette, simplifying it into a bold mark readable at 32x32px.`
        : "",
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
      hasReferences ? `Use the attached reference image(s) as visual style and composition inspiration while adapting to the brand identity.` : "",
      `Brand identity: ${brandDesc}.`,
      `Strict color palette: ${paletteLine}. ${avoidLine} ${rules}`,
      `Clean 16:9 widescreen hero composition with clear focal area and uncluttered space for headline overlay, no text or watermarks.`,
    ]
      .filter(Boolean)
      .join(" ");
  }

  return [
    userPrompt.trim(),
    hasReferences ? `Use the attached reference image(s) as visual, style, and composition reference while adapting to the brand identity.` : "",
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
  aspectRatio: string,
  referenceImages: ReferenceImage[] = [],
): Promise<{ data: Buffer; mimeType: string } | { skippedError: string }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    ...referenceImages.map((img) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data.toString("base64"),
      },
    })),
    { text: prompt },
  ];

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseModalities: ["IMAGE", "TEXT"],
        imageConfig: { aspectRatio },
      },
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => res.statusText);
    const detail = `${model} (${res.status}): ${errBody.slice(0, 200)}`;
    if (res.status === 404 || res.status === 400) return { skippedError: detail };
    throw new Error(detail);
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
  return { skippedError: `${model}: returned no image part` };
}

export async function generateBrandAssetImage(options: {
  brand: MasterBrand;
  prompt: string;
  kind?: AssetKind;
  referenceImages?: ReferenceImage[];
}): Promise<{ url: string; model: string; enforcedPrompt: string; kind: AssetKind }> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in platform/.env.");
  }

  const kind: AssetKind = options.kind ?? "visual";
  const refs = (options.referenceImages ?? []).slice(0, MAX_REFERENCE_IMAGES);
  const enforcedPrompt = buildBrandImagePrompt(options.brand, options.prompt, kind, refs.length > 0);
  const aspectRatio = kind === "favicon" ? "1:1" : kind === "visual" ? "4:3" : "16:9";

  let image: { data: Buffer; mimeType: string } | null = null;
  let usedModel = "";
  let lastSkipped = "";

  for (const model of GEMINI_IMAGE_MODELS) {
    const res = await callGeminiImageModel(apiKey, model, enforcedPrompt, aspectRatio, refs);
    if ("data" in res) {
      image = res;
      usedModel = model;
      break;
    }
    lastSkipped = res.skippedError;
  }

  if (!image) {
    throw new Error(
      `No Gemini image model returned an image (tried ${GEMINI_IMAGE_MODELS.join(", ")}${lastSkipped ? ` — ${lastSkipped}` : ""}).`,
    );
  }

  const ext = image.mimeType.includes("jpeg") ? "jpg" : image.mimeType.includes("webp") ? "webp" : "png";
  const safeBrand = sanitizeBrandSegment(options.brand.brand_id);
  const fileName = `${kind}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.${ext}`;
  await dbSaveFile("generated", `${safeBrand}/${fileName}`, image.data, image.mimeType);

  return {
    url: `/generated/${safeBrand}/${fileName}`,
    model: usedModel,
    enforcedPrompt,
    kind,
  };
}
