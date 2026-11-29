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

test("helper: a model failure reads the same plain sentence on either provider, naming no provider or jargon", async () => {
  for (const provider of ["spark", "gemini"] as const) {
    await setModelProvider(provider, { persist: false });
    const company = modelFailureMessage(sparkError(), { company: "Acme" });
    const answer = modelFailureMessage(sparkError(), "answer");
    assert.equal(company, "I couldn't work out what Acme does just now. Try again in a minute, or tell me in one sentence what you do.");
    assert.equal(answer, "Sorry, I couldn't understand that just now. You can use the buttons on the page instead.");
    for (const m of [company, answer]) assert.doesNotMatch(m, /Spark|Gemini|classif|model/i);
  }
});

test("helper: any other error blames neither", () => {
  for (const m of [modelFailureMessage(new Error("x"), { company: "Acme" }), modelFailureMessage(new TypeError("x"), "answer")]) {
    assert.doesNotMatch(m, /Spark|Gemini/);
  }
  assert.match(modelFailureMessage(new Error("x"), { company: "Acme" }), /Something went wrong while reading your company/);
  assert.match(modelFailureMessage(new Error("x"), "answer"), /something went wrong on my side/);
});

test("setCompany: a failed model call says the plain sentence on either provider", async () => {
  for (const provider of ["spark", "gemini"] as const) {
    if (provider === "gemini") process.env.GEMINI_API_KEY = "test-key";
    await setModelProvider(provider, { persist: false });
    const s = createSession();
    await saveSession(s);
    const out = text(await setCompany(s, { name: "Acme" }));
    assert.match(out, /couldn't work out what Acme does just now/);
    assert.doesNotMatch(out, /Spark|Gemini/);
  }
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
