import { brandImportEnabled, firecrawlApiKey, firecrawlMock } from "@/lib/brandImport/config";
import { chPing } from "@/lib/clickhouse";
import { config, type ModelProvider } from "@/lib/config";
import { listExampleSets, loadExampleSet } from "@/lib/engine";
import { bad, json } from "@/lib/http";
import { refuseForeign } from "@/lib/sameOrigin";
import { recordedHandles } from "@/lib/social/apify";
import { apifyKey, apifyMock } from "@/lib/social/config";
import { geminiHealth, loadModelProvider, setModelProvider, sparkHealth } from "@/lib/spark";
import type { Health } from "@/lib/types";

export const dynamic = "force-dynamic";

async function buildHealth(): Promise<Health> {
  const [provider, spark, gemini, chReachable] = await Promise.all([loadModelProvider(), sparkHealth(), geminiHealth(), chPing()]);
  const models: Health["spark"]["models"] = {};
  for (const [role, name] of Object.entries(config.spark.models)) models[role] = { name, present: spark.models.includes(name) };
  const set = await loadExampleSet();
  return {
    provider,
    spark: { url: config.spark.baseUrl.replace(/^https?:\/\//, ""), reachable: spark.reachable, version: spark.version, models, error: spark.error },
    gemini,
    gradium: { configured: !!config.gradium.apiKey, voice_id: config.gradium.voiceId, language: config.gradium.language },
    tavily: { mode: config.tavily.apiKey ? "key" : "keyless" },
    master_brand_path: null,
    design_systems_path: null,
    brand_import: { enabled: brandImportEnabled(), mode: firecrawlMock() ? "mock" : "live", key: !!firecrawlApiKey() },
    // whether a key is set, never the key; and the profile names that can be read without one
    social: { key: !!apifyKey(), mode: apifyMock() ? "mock" : "live", recorded: await recordedHandles() },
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
}

export async function GET() {
  return json(await buildHealth());
}

export async function POST(req: Request) {
  const refused = refuseForeign(req);
  if (refused) return refused;
  const body = (await req.json().catch(() => null)) as { provider?: string } | null;
  const provider = body?.provider;
  if (provider !== "spark" && provider !== "gemini") {
    return bad('provider must be "spark" or "gemini"', 403);
  }
  await setModelProvider(provider as ModelProvider);
  return json(await buildHealth());
}
