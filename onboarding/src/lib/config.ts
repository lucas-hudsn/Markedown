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
   * How many "which one is right?" questions one onboarding may ask. The rest is parked: the leading
   * value is kept, unconfirmed, and the owner can still ask for the question. 2 suits a short demo.
   */
  questionBudget: Math.max(0, Number(process.env.QUESTION_BUDGET ?? 10) || 0),
  dataDir: process.env.ONBOARDING_DATA_DIR ?? path.join(process.cwd(), ".data"),
  /** Optional: keep the team's master_brand.json up to date at this path (relative to onboarding/). */
  masterBrandPath: process.env.MASTER_BRAND_PATH ?? "",
  /** Optional: a local example set in local-examples/<name>/example.json (real brand material, never committed). */
  exampleSet: process.env.EXAMPLE_SET ?? "",
  projectDir: process.cwd(),
};
