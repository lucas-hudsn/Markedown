import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { config, resolveDefaultProvider } from "@/lib/config";
import { getModelProvider, setModelProvider, sparkChat, toGeminiSchema } from "@/lib/spark";
import type { ModelCall } from "@/lib/types";

const origFetch = globalThis.fetch;
const origKey = process.env.GEMINI_API_KEY;
const origProviderEnv = process.env.MODEL_PROVIDER;

afterEach(async () => {
  globalThis.fetch = origFetch;
  if (origKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = origKey;
  if (origProviderEnv === undefined) delete process.env.MODEL_PROVIDER;
  else process.env.MODEL_PROVIDER = origProviderEnv;
  await setModelProvider(null, { persist: false });
});

test("toGeminiSchema strips additionalProperties and keeps nested constraints", () => {
  const out = toGeminiSchema({
    type: "object",
    additionalProperties: false,
    required: ["tone", "audience"],
    properties: {
      tone: {
        type: "array",
        maxItems: 5,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["word", "n"],
          properties: { word: { type: "string", maxLength: 30 }, n: { type: "integer", minimum: 1, maximum: 9 } },
        },
      },
      audience: { type: "integer", minimum: 0, maximum: 9 },
    },
  });
  assert.equal("additionalProperties" in out, false);
  const props = out.properties as Record<string, Record<string, unknown>>;
  const itemSchema = props.tone.items as Record<string, unknown>;
  assert.equal("additionalProperties" in itemSchema, false);
  assert.deepEqual(itemSchema.required, ["word", "n"]);
  assert.equal((itemSchema.properties as Record<string, Record<string, unknown>>).n.maximum, 9);
});

test("sparkChat routes to Gemini when provider is gemini, sends inline images and JSON schema", async () => {
  process.env.GEMINI_API_KEY = "test-secret-key-xyz";
  await setModelProvider("gemini", { persist: false });
  assert.equal(getModelProvider(), "gemini");

  let capturedUrl = "";
  let capturedHeaders: Record<string, string> = {};
  let capturedBody: Record<string, unknown> = {};

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
    capturedBody = JSON.parse(String(init?.body ?? "{}"));
    return new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: "STOP",
            content: { parts: [{ text: '{"doc_type":"invoice","confidence":0.95,"note":"Invoice header"}' }] },
          },
        ],
        usageMetadata: { candidatesTokenCount: 22 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const log: ModelCall[] = [];
  const res = await sparkChat<{ doc_type: string; confidence: number; note: string }>({
    purpose: "label page 1",
    model: config.spark.models.vision,
    system: "Label this page.",
    user: "What kind of document is this?",
    images: ["iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"],
    schema: {
      type: "object",
      additionalProperties: false,
      properties: { doc_type: { type: "string" }, confidence: { type: "number" }, note: { type: "string" } },
      required: ["doc_type", "confidence", "note"],
    },
    maxTokens: 160,
    log,
  });

  assert.match(capturedUrl, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-.*:generateContent$/);
  assert.equal(capturedUrl.includes("test-secret-key-xyz"), false);
  assert.equal(capturedHeaders["x-goog-api-key"], "test-secret-key-xyz");
  const contents = capturedBody.contents as Array<{ parts: Array<Record<string, unknown>> }>;
  assert.equal((contents[0].parts[0].inlineData as { mimeType: string }).mimeType, "image/png");
  const genCfg = capturedBody.generationConfig as Record<string, unknown>;
  assert.equal(genCfg.responseMimeType, "application/json");
  assert.equal("additionalProperties" in (genCfg.responseSchema as Record<string, unknown>), false);
  assert.equal(res.json?.doc_type, "invoice");
  assert.equal(log.length, 1);
  assert.equal(log[0].host, "generativelanguage.googleapis.com");
  assert.equal(log[0].eval_tokens, 22);
  assert.equal(log[0].ok, true);
});

test("Gemini falls back to next model alias on 404 and never leaks API key in errors", async () => {
  process.env.GEMINI_API_KEY = "super-secret-gemini-key";
  await setModelProvider("gemini", { persist: false });

  const tried: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    tried.push(url);
    if (tried.length === 1) {
      return new Response(JSON.stringify({ error: { message: "Model not found" } }), { status: 404 });
    }
    return new Response(
      JSON.stringify({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"choice":"A"}' }] } }],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const res = await sparkChat<{ choice: string }>({
    purpose: "understand answer",
    model: config.spark.models.fast,
    user: "A",
    schema: { type: "object", properties: { choice: { type: "string", enum: ["A", "B"] } }, required: ["choice"] },
  });
  assert.equal(tried.length, 2);
  assert.equal(res.json?.choice, "A");

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: "Invalid key super-secret-gemini-key" } }), { status: 401 })) as typeof fetch;

  await assert.rejects(
    () => sparkChat({ purpose: "auth failure", model: config.spark.models.fast, user: "hi" }),
    (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      assert.equal(msg.includes("super-secret-gemini-key"), false);
      return true;
    },
  );
});

test("resolveDefaultProvider and getModelProvider default to gemini when GEMINI_API_KEY is set", async () => {
  await setModelProvider(null, { persist: false });

  assert.equal(resolveDefaultProvider({ GEMINI_API_KEY: "abc123" }), "gemini");
  assert.equal(resolveDefaultProvider({ GEMINI_API_KEY: "" }), "spark");
  assert.equal(resolveDefaultProvider({}), "spark");
  assert.equal(resolveDefaultProvider({ MODEL_PROVIDER: "spark", GEMINI_API_KEY: "abc123" }), "spark");
  assert.equal(resolveDefaultProvider({ MODEL_PROVIDER: "gemini", GEMINI_API_KEY: "" }), "gemini");

  delete process.env.MODEL_PROVIDER;
  process.env.GEMINI_API_KEY = "live-test-key";
  assert.equal(getModelProvider(), "gemini");

  process.env.MODEL_PROVIDER = "spark";
  assert.equal(getModelProvider(), "spark");

  delete process.env.MODEL_PROVIDER;
  process.env.GEMINI_API_KEY = "";
  assert.equal(getModelProvider(), "spark");
});

test("toGeminiSchema converts integer/number enum arrays to minimum/maximum while preserving string enums and descriptions", () => {
  const out = toGeminiSchema({
    type: "object",
    additionalProperties: false,
    properties: {
      logo: { type: "integer", enum: [0, 1, 2, 3], description: "Image index 0..3" },
      kind: { type: "string", enum: ["tagline", "news", "offer"] },
      score: { type: "number", enum: [0.5, 1.0, 1.5] },
    },
    required: ["logo", "kind"],
  });
  const props = out.properties as Record<string, Record<string, unknown>>;
  assert.deepEqual(props.logo, { type: "integer", minimum: 0, maximum: 3, description: "Image index 0..3" });
  assert.equal("enum" in props.logo, false);
  assert.deepEqual(props.kind, { type: "string", enum: ["tagline", "news", "offer"] });
  assert.deepEqual(props.score, { type: "number", minimum: 0.5, maximum: 1.5 });
});

test("runGeminiCall supports maxTokens up to 4096 without capping at 1024", async () => {
  process.env.GEMINI_API_KEY = "test-key-4096";
  delete process.env.MODEL_PROVIDER;
  await setModelProvider(null, { persist: false });

  let capturedMaxTokens = 0;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { generationConfig?: { maxOutputTokens?: number } };
    capturedMaxTokens = body.generationConfig?.maxOutputTokens ?? 0;
    return new Response(
      JSON.stringify({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"ok":true}' }] } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const res = await sparkChat<{ ok: boolean }>({
    purpose: "deep synthesis",
    model: config.spark.models.reason,
    user: "Synthesize brand profile",
    schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
    maxTokens: 4096,
  });
  assert.equal(res.json?.ok, true);
  assert.equal(capturedMaxTokens, 4096);
});

test("runGeminiCall retries with higher budget and falls back cleanly on MAX_TOKENS thinking exhaustion", async () => {
  process.env.GEMINI_API_KEY = "test-key-thinking";
  delete process.env.MODEL_PROVIDER;
  await setModelProvider(null, { persist: false });

  const attempts: Array<{ url: string; maxOutputTokens?: number; thinkingBudget?: number }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      generationConfig?: { maxOutputTokens?: number; thinkingConfig?: { thinkingBudget?: number } };
    };
    attempts.push({
      url: String(input),
      maxOutputTokens: body.generationConfig?.maxOutputTokens,
      thinkingBudget: body.generationConfig?.thinkingConfig?.thinkingBudget,
    });
    if (attempts.length === 1) {
      // Simulate a thinking model rejecting thinkingBudget: 0
      return new Response(JSON.stringify({ error: { message: "Thinking budget 0 is not supported for this model" } }), {
        status: 400,
      });
    }
    if (attempts.length === 2) {
      // Simulate hitting MAX_TOKENS on the first model even without thinkingBudget: 0
      return new Response(
        JSON.stringify({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "" }] } }] }),
        { status: 200 },
      );
    }
    // Third call falls back to gemini-4-hydrogen and returns clean JSON
    return new Response(
      JSON.stringify({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"sector":"Architecture"}' }] } }],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const res = await sparkChat<{ sector: string }>({
    purpose: "classify sector",
    model: config.spark.models.reason,
    user: "Classify Public Realm Lab",
    schema: { type: "object", properties: { sector: { type: "string" } }, required: ["sector"] },
    maxTokens: 400,
  });

  assert.equal(res.json?.sector, "Architecture");
  assert.equal(attempts.length, 3);
  assert.equal(attempts[0].maxOutputTokens, 4096);
  assert.equal(attempts[0].thinkingBudget, 0);
  assert.equal(attempts[1].maxOutputTokens, 8192);
  assert.match(attempts[2].url, /gemini-4-hydrogen/);
});
