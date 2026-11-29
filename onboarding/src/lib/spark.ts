// Client for onboarding model calls: Ollama on the DGX Spark (local) or Google Gemini API.
// Every call is recorded so the page can show which model ran, where, how long, and what it said.

import { chDeleteFile, chReadFile, chSaveFile } from "./clickhouse";
import { config, resolveDefaultProvider, type ModelProvider } from "./config";
import type { ModelCall } from "./types";

type ChatOptions = {
  purpose: string;
  model: string;
  system?: string;
  user: string;
  images?: string[]; // base64 PNG/JPEG, no data: prefix
  schema?: Record<string, unknown>; // JSON schema; the model may only answer in this shape
  timeoutMs?: number;
  maxTokens?: number; // hard cap on the answer; a model that runs past it has failed (default 400)
  log?: ModelCall[]; // the call is appended here
  provider?: ModelProvider; // optional per-call override
};

let counter = 0;

/** Models that do not honour think:false and need an empty thinking block put in their mouth. */
const NEEDS_EMPTY_THINK = /(^|[/:])qwen3-vl\b/i;

const GEMINI_HOST = "generativelanguage.googleapis.com";
const GEMINI_FALLBACKS = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-4-neon",
  "gemini-3.6-flash",
  "gemini-2.5-flash",
  "gemini-2.0-flash",
];

// Runtime provider override (persisted in ClickHouse `files` under scope "setting" when changed from the UI).
let providerLoaded = false;
let providerOverride: ModelProvider | null = null;

function envProvider(): ModelProvider {
  return resolveDefaultProvider(process.env);
}

export function getModelProvider(): ModelProvider {
  return providerOverride ?? envProvider();
}

export async function loadModelProvider(): Promise<ModelProvider> {
  if (!providerLoaded && process.env.ONBOARDING_MEMORY_FALLBACK !== "1") {
    providerLoaded = true;
    try {
      const hit = await chReadFile("setting", "model-provider");
      if (hit) {
        const saved = JSON.parse(hit.data.toString("utf8")) as { provider?: string };
        if (saved.provider === "gemini" || saved.provider === "spark") providerOverride = saved.provider;
      }
    } catch {
      // ClickHouse offline or no setting saved yet; use env default.
    }
  }
  return getModelProvider();
}

export async function setModelProvider(provider: ModelProvider | null, opts: { persist?: boolean } = {}): Promise<ModelProvider> {
  providerLoaded = true;
  providerOverride = provider;
  if (opts.persist !== false && process.env.ONBOARDING_MEMORY_FALLBACK !== "1") {
    try {
      if (provider) {
        await chSaveFile("setting", "model-provider", JSON.stringify({ provider }), "application/json");
      } else {
        await chDeleteFile("setting", "model-provider");
      }
    } catch {
      // Best-effort persistence; in-memory override remains active.
    }
  }
  return getModelProvider();
}

export function geminiApiKey(): string {
  return (process.env.GEMINI_API_KEY ?? "").trim();
}

export function geminiModels(): { reason: string; fast: string; vision: string } {
  return {
    reason: process.env.GEMINI_MODEL_REASON?.trim() || config.gemini.models.reason,
    fast: process.env.GEMINI_MODEL_FAST?.trim() || config.gemini.models.fast,
    vision: process.env.GEMINI_MODEL_VISION?.trim() || config.gemini.models.vision,
  };
}

function resolveGeminiModel(requested: string): string {
  if (/^gemini-/i.test(requested)) return requested;
  const g = geminiModels();
  if (requested === config.spark.models.fast) return g.fast;
  if (requested === config.spark.models.vision || requested === config.spark.models.visionFallback) return g.vision;
  return g.reason;
}

const GEMINI_SCHEMA_KEYS = new Set([
  "type",
  "description",
  "enum",
  "required",
  "nullable",
  "maxItems",
  "minItems",
  "minimum",
  "maximum",
  "maxLength",
  "minLength",
]);

/** Convert standard JSON Schema (e.g. with additionalProperties: false) to Gemini's OpenAPI responseSchema subset. */
export function toGeminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let numericEnumBounds: { min: number; max: number } | null = null;
  for (const [k, v] of Object.entries(schema)) {
    if (v === undefined) continue;
    if (k === "properties" && v && typeof v === "object" && !Array.isArray(v)) {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        if (pv && typeof pv === "object" && !Array.isArray(pv)) {
          props[pk] = toGeminiSchema(pv as Record<string, unknown>);
        }
      }
      out.properties = props;
    } else if (k === "items" && v && typeof v === "object" && !Array.isArray(v)) {
      out.items = toGeminiSchema(v as Record<string, unknown>);
    } else if (k === "enum" && Array.isArray(v)) {
      // Gemini's OpenAPI responseSchema rejects non-string enum arrays (e.g. integer enums).
      const isNumericType = schema.type === "integer" || schema.type === "number";
      const allNumbers = v.length > 0 && v.every((item) => typeof item === "number" && Number.isFinite(item));
      if (isNumericType || allNumbers) {
        const nums = v.filter((item): item is number => typeof item === "number" && Number.isFinite(item));
        if (nums.length > 0) {
          numericEnumBounds = { min: Math.min(...nums), max: Math.max(...nums) };
        }
      } else {
        out.enum = v.map((item) => String(item));
      }
    } else if (GEMINI_SCHEMA_KEYS.has(k)) {
      out[k] = v;
    }
  }
  if (numericEnumBounds) {
    out.minimum = out.minimum !== undefined ? Math.max(Number(out.minimum), numericEnumBounds.min) : numericEnumBounds.min;
    out.maximum = out.maximum !== undefined ? Math.min(Number(out.maximum), numericEnumBounds.max) : numericEnumBounds.max;
  }
  return out;
}

function imageMime(b64: string): string {
  if (b64.startsWith("/9j/")) return "image/jpeg";
  if (b64.startsWith("UklGR")) return "image/webp";
  return "image/png";
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

function redactSecret(msg: string, secret: string): string {
  return secret ? msg.split(secret).join("[redacted]") : msg;
}

type RawGeminiResponse = {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string }> };
  }>;
  usageMetadata?: { candidatesTokenCount?: number };
  error?: { code?: number; message?: string; status?: string };
};

async function runGeminiCall(opts: ChatOptions, call: ModelCall): Promise<void> {
  const apiKey = geminiApiKey();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set in root .env (linked to onboarding/.env.local).");

  const primary = resolveGeminiModel(opts.model);
  const candidates = [primary, ...GEMINI_FALLBACKS].filter((m, i, arr) => arr.indexOf(m) === i);
  const parts: Record<string, unknown>[] = [];
  for (const img of opts.images ?? []) {
    parts.push({ inlineData: { mimeType: imageMime(img), data: img } });
  }
  parts.push({ text: opts.user });

  // Gemini 4 / 2.5 thinking models count internal reasoning tokens against maxOutputTokens.
  // Use a 4096-token floor so structured JSON calls never starve on thinking tokens, and retry up to 8192 on MAX_TOKENS.
  const baseMaxOutputTokens = Math.min(8192, Math.max(opts.maxTokens ?? 400, 4096));
  const baseGenConfig: Record<string, unknown> = {
    temperature: 0,
    maxOutputTokens: baseMaxOutputTokens,
  };
  if (opts.schema) {
    baseGenConfig.responseMimeType = "application/json";
    baseGenConfig.responseSchema = toGeminiSchema(opts.schema);
  }

  let lastError = "Gemini request failed";

  for (const model of candidates) {
    call.model = model;
    const url = `https://${GEMINI_HOST}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const wantsNoThink = /flash|hydrogen|neon|fast|2\.5|gemini-4/i.test(model);

    const attempts: Array<{ disableThinking: boolean; maxTokens: number }> = wantsNoThink
      ? [
          { disableThinking: true, maxTokens: baseMaxOutputTokens },
          { disableThinking: false, maxTokens: Math.max(baseMaxOutputTokens, 8192) },
        ]
      : [
          { disableThinking: false, maxTokens: baseMaxOutputTokens },
          { disableThinking: false, maxTokens: 8192 },
        ];

    for (let ai = 0; ai < attempts.length; ai++) {
      const attempt = attempts[ai];
      const generationConfig = attempt.disableThinking
        ? { ...baseGenConfig, maxOutputTokens: attempt.maxTokens, thinkingConfig: { thinkingBudget: 0 } }
        : { ...baseGenConfig, maxOutputTokens: attempt.maxTokens };
      const body: Record<string, unknown> = {
        contents: [{ role: "user", parts }],
        generationConfig,
      };
      if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };

      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
      });

      const data = (await res.json().catch(() => ({}))) as RawGeminiResponse;
      if (res.ok) {
        const cand = data.candidates?.[0];
        const text = (cand?.content?.parts ?? [])
          .map((p) => p.text ?? "")
          .join("")
          .trim();
        call.output = opts.schema ? stripJsonFence(text) : text;
        call.eval_tokens = data.usageMetadata?.candidatesTokenCount;
        if (cand?.finishReason === "MAX_TOKENS") {
          lastError = `the model ran past its limit of ${attempt.maxTokens} tokens without finishing`;
          // Retry with higher output budget or fall back to the next Gemini model alias (e.g. gemini-4-hydrogen).
          if (ai + 1 < attempts.length) continue;
          break;
        }
        if (!call.output.trim()) {
          lastError = "the model returned an empty answer";
          if (ai + 1 < attempts.length) continue;
          break;
        }
        call.ok = true;
        return;
      }

      const errText = redactSecret(data.error?.message || res.statusText || `HTTP ${res.status}`, apiKey);
      lastError = `Gemini ${model} (HTTP ${res.status}): ${errText.slice(0, 200)}`;

      // Retry the same model without thinkingConfig if that parameter isn't accepted.
      if (attempt.disableThinking && res.status === 400 && /thinking/i.test(errText)) {
        continue;
      }
      // Fall back to the next Gemini model alias only when the model itself isn't found or available.
      if (res.status === 404 || (res.status === 400 && /not found|not supported|unknown model/i.test(errText))) {
        break;
      }
      throw new Error(lastError);
    }
  }

  throw new Error(lastError);
}

export async function sparkChat<T = unknown>(opts: ChatOptions): Promise<{ text: string; json: T | null; call: ModelCall }> {
  const started = Date.now();
  const provider = opts.provider ?? (await loadModelProvider());
  const useGemini = provider === "gemini";

  const call: ModelCall = {
    id: `mc_${started.toString(36)}_${(counter++).toString(36)}`,
    at: new Date(started).toISOString(),
    purpose: opts.purpose,
    model: useGemini ? resolveGeminiModel(opts.model) : opts.model,
    host: useGemini ? GEMINI_HOST : config.spark.baseUrl.replace(/^https?:\/\//, ""),
    ms: 0,
    images: opts.images?.length ?? 0,
    system: opts.system,
    prompt: opts.user,
    output: "",
    ok: false,
  };
  try {
    if (useGemini) {
      await runGeminiCall(opts, call);
    } else {
      const messages: Record<string, unknown>[] = [];
      if (opts.system) messages.push({ role: "system", content: opts.system });
      messages.push({ role: "user", content: opts.user, ...(opts.images?.length ? { images: opts.images } : {}) });
      // qwen3-vl ignores think:false: it thinks out of sight until num_predict runs out and returns nothing
      // (seen 28 Nov: 160 tokens, empty answer). An assistant turn that already holds an empty thinking
      // block makes it answer at once.
      if (NEEDS_EMPTY_THINK.test(opts.model)) messages.push({ role: "assistant", content: "<think>\n\n</think>\n\n" });
      const res = await fetch(`${config.spark.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: opts.model,
          stream: false,
          think: false,
          keep_alive: "15m",
          ...(opts.schema ? { format: opts.schema } : {}),
          // num_predict stops a runaway answer: some models emit endless whitespace under a JSON schema.
          options: { temperature: 0, num_ctx: 8192, num_predict: opts.maxTokens ?? 400 },
          messages,
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
      });
      if (!res.ok) throw new Error(`Spark answered HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = (await res.json()) as {
        message?: { content?: string };
        load_duration?: number;
        eval_count?: number;
        done_reason?: string;
      };
      call.output = data.message?.content ?? "";
      call.load_ms = Math.round((data.load_duration ?? 0) / 1e6);
      call.eval_tokens = data.eval_count;
      if (data.done_reason === "length") throw new Error(`the model ran past its limit of ${opts.maxTokens ?? 400} tokens without finishing`);
      if (!call.output.trim()) throw new Error("the model returned an empty answer");
      call.ok = true;
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    call.error = useGemini ? redactSecret(rawMsg, geminiApiKey()) : rawMsg;
  }
  call.ms = Date.now() - started;
  opts.log?.push(call);
  if (!call.ok) throw new SparkError(call.error ?? "model call failed", call);
  let json: T | null = null;
  if (opts.schema) {
    try {
      json = JSON.parse(call.output) as T;
    } catch {
      call.ok = false;
      call.error = "model did not return valid JSON";
      throw new SparkError(call.error, call);
    }
  }
  return { text: call.output, json, call };
}

export class SparkError extends Error {
  call: ModelCall;
  constructor(message: string, call: ModelCall) {
    super(message);
    this.name = "SparkError";
    this.call = call;
  }
}

export async function sparkHealth(): Promise<{ reachable: boolean; version?: string; models: string[]; error?: string }> {
  try {
    const [v, t] = await Promise.all([
      fetch(`${config.spark.baseUrl}/api/version`, { signal: AbortSignal.timeout(4000) }),
      fetch(`${config.spark.baseUrl}/api/tags`, { signal: AbortSignal.timeout(4000) }),
    ]);
    const version = ((await v.json()) as { version?: string }).version;
    const tags = (await t.json()) as { models?: { name: string }[] };
    return { reachable: true, version, models: (tags.models ?? []).map((m) => m.name) };
  } catch (err) {
    return { reachable: false, models: [], error: err instanceof Error ? err.message : String(err) };
  }
}

export async function geminiHealth(): Promise<{
  configured: boolean;
  reachable: boolean;
  models: Record<string, { name: string; present: boolean }>;
  error?: string;
}> {
  const apiKey = geminiApiKey();
  const configuredModels = geminiModels();
  const buildMap = (present: boolean) =>
    Object.fromEntries(Object.entries(configuredModels).map(([role, name]) => [role, { name, present }]));

  if (!apiKey) {
    return {
      configured: false,
      reachable: false,
      models: buildMap(false),
      error: "Add GEMINI_API_KEY to onboarding/.env.local.",
    };
  }
  try {
    const res = await fetch(`https://${GEMINI_HOST}/v1beta/models?pageSize=1`, {
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      return {
        configured: true,
        reachable: false,
        models: buildMap(false),
        error: redactSecret(errData.error?.message || `HTTP ${res.status}`, apiKey),
      };
    }
    return { configured: true, reachable: true, models: buildMap(true) };
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      models: buildMap(false),
      error: redactSecret(err instanceof Error ? err.message : String(err), apiKey),
    };
  }
}
