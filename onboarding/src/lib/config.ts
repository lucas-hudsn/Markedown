import path from "node:path";

/** Server-side configuration. Secrets stay here and never reach the browser. */
export const config = {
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
  dataDir: process.env.ONBOARDING_DATA_DIR ?? path.join(process.cwd(), ".data"),
  /** Keep the team's master_brand.json up to date at this path (relative to onboarding/). */
  masterBrandPath: process.env.MASTER_BRAND_PATH ?? "../data/master_brand.json",
  /** Agentic Generation Engine API (Lucas's FastAPI + LangGraph + Qontext server). */
  agentEngineUrl: (process.env.AGENT_ENGINE_URL ?? "http://localhost:8000").replace(/\/+$/, ""),
  /** One design system JSON per planned document is written here, in <brand_id>/ (relative to onboarding/). */
  designSystemsPath: process.env.DESIGN_SYSTEMS_PATH ?? ".data/design-systems",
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
