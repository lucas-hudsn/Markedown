import path from "node:path";

/** Server-side configuration. Secrets stay here and never reach the browser. */
export const config = {
  spark: {
    /** Ollama on the DGX Spark. Set SPARK_OLLAMA_URL in .env.local. */
    baseUrl: (process.env.SPARK_OLLAMA_URL ?? "http://localhost:11434").replace(/\/+$/, ""),
    models: {
      reason: process.env.SPARK_MODEL_REASON ?? "qwen3.8:27b",
      fast: process.env.SPARK_MODEL_FAST ?? "qwen3.5:9b",
      vision: process.env.SPARK_MODEL_VISION ?? "qwen3-vl:8b",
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
  dataDir: process.env.ONBOARDING_DATA_DIR ?? path.join(process.cwd(), ".data"),
  /** Keep the team's master_brand.json up to date at this path (relative to onboarding/). */
  masterBrandPath: process.env.MASTER_BRAND_PATH ?? "../data/master_brand.json",
  /** Agentic Generation Engine API (Lucas's FastAPI + LangGraph + Qontext server). */
  agentEngineUrl: (process.env.AGENT_ENGINE_URL ?? "http://localhost:8000").replace(/\/+$/, ""),
  projectDir: process.cwd(),
};
