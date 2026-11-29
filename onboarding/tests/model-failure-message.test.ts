// A failed lookup must blame the real cause: the Spark, Gemini, or neither.
// fetch throws in tests, so every model call fails with a SparkError, as it does when the provider is down.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { hear, modelFailureMessage, setCompany } from "@/lib/engine";
import { SparkError, setModelProvider } from "@/lib/spark";
import { createSession, saveSession } from "@/lib/store";
import type { ModelCall, Session } from "@/lib/types";

const origKey = process.env.GEMINI_API_KEY;
afterEach(async () => {
  if (origKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = origKey;
  await setModelProvider(null, { persist: false });
});

const sparkError = () => new SparkError("down", {} as ModelCall);
const text = (r: { messages?: unknown; say?: unknown }) => JSON.stringify(r);
/** A session in which the first read of the model log fails with a plain error, as a bug in register or reanalyze would. */
const broken = async (patch: Partial<Session> = {}): Promise<Session> => {
  const s = { ...createSession(), ...patch } as Session;
  await saveSession(s);
  const calls = s.model_calls;
  let armed = true;
  Object.defineProperty(s, "model_calls", { get() { if (armed) { armed = false; throw new Error("boom"); } return calls; }, configurable: true });
  return s;
};

test("helper: a SparkError on the Spark names the Spark", async () => {
  await setModelProvider("spark", { persist: false });
  const m = modelFailureMessage(sparkError(), { company: "Acme" });
  assert.match(m, /Spark/);
  assert.match(m, /classify Acme/);
  assert.match(modelFailureMessage(sparkError(), "answer"), /Spark/);
});

test("helper: a SparkError on Gemini names Gemini, never the Spark", async () => {
  await setModelProvider("gemini", { persist: false });
  for (const m of [modelFailureMessage(sparkError(), { company: "Acme" }), modelFailureMessage(sparkError(), "answer")]) {
    assert.match(m, /Gemini/);
    assert.doesNotMatch(m, /Spark/);
  }
  assert.match(modelFailureMessage(sparkError(), { company: "Acme" }), /Check the connection/);
});

test("helper: any other error blames neither", () => {
  for (const m of [modelFailureMessage(new Error("x"), { company: "Acme" }), modelFailureMessage(new TypeError("x"), "answer")]) {
    assert.doesNotMatch(m, /Spark|Gemini/);
  }
  assert.match(modelFailureMessage(new Error("x"), { company: "Acme" }), /Something went wrong while reading your company/);
  assert.match(modelFailureMessage(new Error("x"), "answer"), /something went wrong on my side/);
});

test("setCompany: a failed model call on the Spark says Spark", async () => {
  await setModelProvider("spark", { persist: false });
  const s = createSession();
  await saveSession(s);
  assert.match(text(await setCompany(s, { name: "Acme" })), /Spark/);
});

test("setCompany: a failed model call on Gemini says Gemini and not Spark", async () => {
  process.env.GEMINI_API_KEY = "test-key";
  await setModelProvider("gemini", { persist: false });
  const s = createSession();
  await saveSession(s);
  const out = text(await setCompany(s, { name: "Acme" }));
  assert.match(out, /Gemini/);
  assert.doesNotMatch(out, /Spark/);
});

test("setCompany: a plain error later in the step says something went wrong, no provider", async () => {
  await setModelProvider("spark", { persist: false });
  const out = text(await setCompany(await broken(), { name: "Acme" }));
  assert.match(out, /Something went wrong while reading your company/);
  assert.doesNotMatch(out, /Spark|Gemini/);
});

test("hear: a plain error gives the neutral reply", async () => {
  await setModelProvider("spark", { persist: false });
  const s = createSession();
  await saveSession(s);
  let armed = true;
  Object.defineProperty(s, "step", { get() { if (armed) { armed = false; throw new Error("boom"); } return "company"; }, set() {}, configurable: true });
  const out = text(await hear(s, "we make coffee", "typed" as never));
  assert.match(out, /something went wrong on my side/);
  assert.doesNotMatch(out, /Spark|Gemini/);
});
