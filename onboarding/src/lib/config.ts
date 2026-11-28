export type ModelProvider = "spark" | "gemini";

/**
 * Resolve default model provider from environment:
 * - Explicit MODEL_PROVIDER=spark -> "spark"
 * - Explicit MODEL_PROVIDER=gemini -> "gemini"
 * - Unset MODEL_PROVIDER: auto-select "gemini" whenever GEMINI_API_KEY is non-empty, else "spark".
 */
export function resolveDefaultProvider(env: Record<string, string | undefined> = process.env): ModelProvider {
  const raw = env.MODEL_PROVIDER?.trim().toLowerCase();
  if (raw === "spark") return "spark";
  if (raw === "gemini") return "gemini";
  return (env.GEMINI_API_KEY ?? "").trim() ? "gemini" : "spark";
}

/** Server-side configuration. Secrets stay here and never reach the browser. */
export const config = {
  /** Which LLM backend runs onboarding calls by default: "gemini" (Google Gemini API) or "spark" (local Ollama). */
  modelProvider: resolveDefaultProvider(),
  spark: {
    /** Ollama on the DGX Spark. Set SPARK_OLLAMA_URL in .env.local. */
    baseUrl: (process.env.SPARK_OLLAMA_URL ?? "http://localhost:11434").replace(/\/+$/, ""),
    models: {
      reason: process.env.SPARK_MODEL_REASON ?? "qwen3.8:27b",
      fast: process.env.SPARK_MODEL_FAST ?? "qwen3.5:9b",
      // gemma4:12b first: qwen3-vl:8b sometimes runs away under a JSON schema (seen 28 Nov on the Spark).
      vision: process.env.SPARK_MODEL_VISION ?? "gemma4:12b",
      visionFallback: process.env.SPARK_MODEL_VISION_FALLBACK ?? "qwen3-vl:8b",
    },
  },
  gemini: {
    apiKey: (process.env.GEMINI_API_KEY ?? "").trim(),
    models: {
      reason: process.env.GEMINI_MODEL_REASON?.trim() || "gemini-4-neon",
      fast: process.env.GEMINI_MODEL_FAST?.trim() || "gemini-4-hydrogen",
      vision: process.env.GEMINI_MODEL_VISION?.trim() || "gemini-4-hydrogen",
    },
  },
  gradium: {
    apiKey: process.env.GRADIUM_API_KEY ?? "",
    voiceId: process.env.GRADIUM_VOICE_ID ?? "Bla6SbVMczYnOhfK",
    language: process.env.GRADIUM_LANGUAGE ?? "en",
  },
  tavily: {
    apiKey: process.env.TAVILY_API_KEY ?? "",
  },
  /**
   * After the web research the guide reads the company's own front page and brand pages as sources.
   * Set READ_COMPANY_WEB=0 to switch that off (then only files and pages the user names are read).
   */
  readCompanyWeb: process.env.READ_COMPANY_WEB !== "0",
  /**
   * How many "which one is right?" questions one onboarding may ask. The rest is parked: the leading
   * value is kept, unconfirmed, and the owner can still ask for the question. 2 suits a short demo.
   */
  questionBudget: Math.max(0, Number(process.env.QUESTION_BUDGET ?? 10) || 0),
  /** Agentic Generation Engine API (Lucas's FastAPI + LangGraph + Qontext server). */
  agentEngineUrl: (process.env.AGENT_ENGINE_URL ?? "http://localhost:8000").replace(/\/+$/, ""),
  /** Optional: an example set for a real brand in local-examples/<name>/example.json. */
  exampleSet: process.env.EXAMPLE_SET ?? "",
  projectDir: process.cwd(),
  clickhouse: {
    url: (process.env.CLICKHOUSE_URL ?? "http://localhost:8123").trim(),
    username: (process.env.CLICKHOUSE_USER ?? "markedown").trim(),
    password: process.env.CLICKHOUSE_PASSWORD ?? "markedown",
    database: (process.env.CLICKHOUSE_DATABASE ?? "markedown").trim() || "markedown",
  },
};
