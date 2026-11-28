import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { config } from "@/lib/config";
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
