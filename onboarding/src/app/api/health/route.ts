import { brandImportEnabled, firecrawlApiKey, firecrawlMock } from "@/lib/brandImport/config";
import { chPing } from "@/lib/clickhouse";
import { config } from "@/lib/config";
import { listExampleSets, loadExampleSet } from "@/lib/engine";
import { json } from "@/lib/http";
import { sparkHealth } from "@/lib/spark";
import type { Health } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const [spark, chReachable] = await Promise.all([sparkHealth(), chPing()]);
  const models: Health["spark"]["models"] = {};
  for (const [role, name] of Object.entries(config.spark.models)) models[role] = { name, present: spark.models.includes(name) };
  const set = await loadExampleSet();
  const health: Health = {
    spark: { url: config.spark.baseUrl.replace(/^https?:\/\//, ""), reachable: spark.reachable, version: spark.version, models, error: spark.error },
    gradium: { configured: !!config.gradium.apiKey, voice_id: config.gradium.voiceId, language: config.gradium.language },
    tavily: { mode: config.tavily.apiKey ? "key" : "keyless" },
    master_brand_path: config.masterBrandPath || null,
    design_systems_path: config.designSystemsPath || null,
    brand_import: { enabled: brandImportEnabled(), mode: firecrawlMock() ? "mock" : "live", key: !!firecrawlApiKey() },
    example: set
      ? {
          name: set.name,
          company: set.company?.name ? { name: set.company.name, website: set.company.website } : null,
          web: set.sources.filter((s) => s.url).length,
          pdf: set.sources.filter((s) => s.file).length,
        }
      : { name: "specimen", company: null, web: 0, pdf: 1 },
    examples: await listExampleSets(),
    clickhouse: { url: config.clickhouse.url, reachable: chReachable, database: config.clickhouse.database },
  };
  return json(health);
}
