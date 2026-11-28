import { config } from "@/lib/config";
import { json } from "@/lib/http";
import { sparkHealth } from "@/lib/spark";
import type { Health } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const spark = await sparkHealth();
  const models: Health["spark"]["models"] = {};
  for (const [role, name] of Object.entries(config.spark.models)) models[role] = { name, present: spark.models.includes(name) };
  const health: Health = {
    spark: { url: config.spark.baseUrl.replace(/^https?:\/\//, ""), reachable: spark.reachable, version: spark.version, models, error: spark.error },
    gradium: { configured: !!config.gradium.apiKey, voice_id: config.gradium.voiceId, language: config.gradium.language },
    tavily: { mode: config.tavily.apiKey ? "key" : "keyless" },
    master_brand_path: config.masterBrandPath || null,
  };
  return json(health);
}
