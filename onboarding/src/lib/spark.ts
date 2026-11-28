// Client for the local models: Ollama on the DGX Spark.
// Every call is recorded so the page can show which model ran, where, how long, and what it said.

import { config } from "./config";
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
};

let counter = 0;

/** Models that do not honour think:false and need an empty thinking block put in their mouth. */
const NEEDS_EMPTY_THINK = /(^|[/:])qwen3-vl\b/i;

export async function sparkChat<T = unknown>(opts: ChatOptions): Promise<{ text: string; json: T | null; call: ModelCall }> {
  const started = Date.now();
  const call: ModelCall = {
    id: `mc_${started.toString(36)}_${(counter++).toString(36)}`,
    at: new Date(started).toISOString(),
    purpose: opts.purpose,
    model: opts.model,
    host: config.spark.baseUrl.replace(/^https?:\/\//, ""),
    ms: 0,
    images: opts.images?.length ?? 0,
    system: opts.system,
    prompt: opts.user,
    output: "",
    ok: false,
  };
  try {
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
  } catch (err) {
    call.error = err instanceof Error ? err.message : String(err);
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
