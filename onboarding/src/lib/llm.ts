// Provider-neutral LLM facade for onboarding model calls (Google Gemini API or local Ollama / DGX Spark).
// Prefer importing from "./llm" in new code so callers remain decoupled from Spark-specific naming,
// while existing "./spark" imports continue to work without breaking changes.

import { config, type ModelProvider } from "./config";
import {
  geminiApiKey,
  geminiHealth,
  geminiModels,
  getModelProvider,
  loadModelProvider,
  setModelProvider,
  SparkError,
  sparkChat,
  sparkHealth,
  toGeminiSchema,
} from "./spark";
import type { ModelCall } from "./types";

export {
  sparkChat as llmChat,
  SparkError as LlmError,
  getModelProvider,
  loadModelProvider,
  setModelProvider,
  geminiApiKey,
  geminiModels,
  toGeminiSchema,
  geminiHealth,
  sparkHealth,
};

export type { ModelCall, ModelProvider };
export type LlmChatOptions = Parameters<typeof sparkChat>[0];
export type LlmChatResult<T = unknown> = {
  text: string;
  json: T | null;
  call: ModelCall;
};

export type ActiveModelSummary = {
  provider: ModelProvider;
  host: string;
  models: {
    reason: string;
    fast: string;
    vision: string;
  };
};

const GEMINI_HOST = "generativelanguage.googleapis.com";

/**
 * Provider-neutral summary of the active model backend for UI status indicators and telemetry.
 */
export function activeModelSummary(provider: ModelProvider = getModelProvider()): ActiveModelSummary {
  if (provider === "gemini") {
    const models = geminiModels();
    return {
      provider: "gemini",
      host: GEMINI_HOST,
      models: {
        reason: models.reason,
        fast: models.fast,
        vision: models.vision,
      },
    };
  }
  return {
    provider: "spark",
    host: config.spark.baseUrl.replace(/^https?:\/\//, ""),
    models: {
      reason: config.spark.models.reason,
      fast: config.spark.models.fast,
      vision: config.spark.models.vision,
    },
  };
}
