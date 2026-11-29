// Integrations directory: the tools a brand file can be used in.
// MOCK DATA — none of these connections exists yet. The page only shows what is planned.
// Gemini is the first one being built; when it goes live, give it a "connected" state here.

export type IntegrationId = "gemini" | "claude" | "chatgpt" | "claude-code" | "codex";

export type IntegrationCategory = "AI assistants" | "Coding agents";

/** in_progress = being built now, planned = shown as a preview only. */
export type IntegrationStatus = "in_progress" | "planned";

export interface Integration {
  id: IntegrationId;
  name: string;
  vendor: string;
  category: IntegrationCategory;
  status: IntegrationStatus;
  /** One sentence on what the brand file does in that tool. */
  description: (brandName: string) => string;
}

export const INTEGRATION_CATEGORIES: IntegrationCategory[] = ["AI assistants", "Coding agents"];

/** Singular form of a category for a card's meta line ("Google · AI assistant"). */
export const CATEGORY_KIND: Record<IntegrationCategory, string> = {
  "AI assistants": "AI assistant",
  "Coding agents": "Coding agent",
};

export const STATUS_LABEL: Record<IntegrationStatus, string> = {
  in_progress: "In progress",
  planned: "Planned",
};

export const INTEGRATIONS: Integration[] = [
  {
    id: "gemini",
    name: "Gemini",
    vendor: "Google",
    category: "AI assistants",
    status: "in_progress",
    description: (b) => `Write copy, slides and images in Gemini that follow the ${b} brand file.`,
  },
  {
    id: "claude",
    name: "Claude",
    vendor: "Anthropic",
    category: "AI assistants",
    status: "planned",
    description: (b) => `Bring the ${b} brand file and design systems into Claude chats.`,
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    vendor: "OpenAI",
    category: "AI assistants",
    status: "planned",
    description: (b) => `Bring the ${b} brand file and design systems into ChatGPT chats.`,
  },
  {
    id: "claude-code",
    name: "Claude Code",
    vendor: "Anthropic",
    category: "Coding agents",
    status: "planned",
    description: (b) => `Let Claude Code build pages and components with the ${b} colors, type and rules.`,
  },
  {
    id: "codex",
    name: "Codex",
    vendor: "OpenAI",
    category: "Coding agents",
    status: "planned",
    description: (b) => `Let Codex build pages and components with the ${b} colors, type and rules.`,
  },
];
