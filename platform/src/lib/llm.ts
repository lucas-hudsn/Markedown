// Server-only: thin Google Gemini REST client with tool calling and automatic model fallback.
// Uses GEMINI_API_KEY from environment (zero external SDK dependencies).

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: {
    type: "OBJECT";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export type GeminiPart =
  | { text: string }
  | { functionCall: { name: string; args?: Record<string, unknown> } }
  | { functionResponse: { name: string; response: Record<string, unknown> } };

export interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

export interface GeminiGenerateResult {
  model: string;
  parts: GeminiPart[];
}

// Cheapest & fastest Gemini 4 tier first, with graceful fallback if a model alias is unavailable on the API key.
export const DEFAULT_GEMINI_MODEL = process.env.GEMINI_CHAT_MODEL?.trim() || "gemini-4-hydrogen";

const MODEL_FALLBACKS = [
  DEFAULT_GEMINI_MODEL,
  "gemini-2.5-flash-lite",
  "gemini-4-neon",
  "gemini-2.5-flash",
].filter((m, i, arr) => arr.indexOf(m) === i);

export function getGeminiApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === "your_gemini_api_key_here") return null;
  return key;
}

interface RawGeminiResponse {
  candidates?: Array<{
    content?: {
      role?: string;
      parts?: GeminiPart[];
    };
  }>;
  error?: { code?: number; message?: string; status?: string };
}

export async function generateWithTools(options: {
  systemInstruction: string;
  contents: GeminiContent[];
  tools: GeminiFunctionDeclaration[];
  temperature?: number;
  fast?: boolean;
}): Promise<GeminiGenerateResult> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in platform/.env.local.");
  }

  let lastError = "Unknown Gemini API error";

  for (const model of MODEL_FALLBACKS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const generationConfig: Record<string, unknown> = {
      temperature: options.temperature ?? 0.3,
    };
    // Disable thinking tokens in fast/voice mode on flash models for lowest latency
    if (options.fast && /flash|hydrogen/i.test(model)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }
    const body = {
      systemInstruction: {
        parts: [{ text: options.systemInstruction }],
      },
      contents: options.contents,
      tools: options.tools.length > 0 ? [{ functionDeclarations: options.tools }] : undefined,
      generationConfig,
    };

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => ({}))) as RawGeminiResponse;

    if (res.ok) {
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      return { model, parts };
    }

    lastError = `${model} (${res.status}): ${data.error?.message || res.statusText}`;

    // Only fall back to the next model when the model ID isn't found or isn't enabled for this key.
    if (res.status !== 404 && res.status !== 400) {
      throw new Error(lastError);
    }
  }

  throw new Error(`All Gemini models failed. Last error: ${lastError}`);
}
