// Shared Copilot message and client-action types (safe to import from client components).

import { fileHealth } from "./brand";
import type { Artifact } from "./demo";
import type { MasterBrand } from "./types";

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

export function greeting(b: MasterBrand): Message {
  const missing = fileHealth(b, {}).missing.length;
  const ob = b.onboarding;
  return {
    from: "agent",
    text:
      `I’ve read ${b.identity.name}’s brand file: ${ob.palette.length} colors, ${ob.type_scale.length} type styles, ${ob.sources.length} sources.` +
      (missing
        ? ` ${missing} fields have no evidence yet — ask me to inspect them, draft edits, or check contrast.`
        : " Every field has a value. Ask me to audit, edit, or publish updates."),
    refs: ["master_brand.json"],
  };
}
