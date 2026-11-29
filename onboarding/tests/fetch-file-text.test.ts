import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchFileText, FILE_BUILD_FAILED } from "../src/lib/fetch-file-text";

const realFetch = globalThis.fetch;

test("a failed response shows the plain sentence, not the raw body", async () => {
  globalThis.fetch = (async () => ({ ok: false, status: 500, text: async () => '{"error":"boom"}' })) as unknown as typeof fetch;
  try {
    const out = await fetchFileText("/x");
    assert.equal(out, FILE_BUILD_FAILED);
    assert.ok(!out.includes("boom"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a network error shows the plain sentence", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("network down");
  }) as unknown as typeof fetch;
  try {
    assert.equal(await fetchFileText("/x"), FILE_BUILD_FAILED);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a good response returns its text", async () => {
  globalThis.fetch = (async () => ({ ok: true, status: 200, text: async () => "{}" })) as unknown as typeof fetch;
  try {
    assert.equal(await fetchFileText("/x"), "{}");
  } finally {
    globalThis.fetch = realFetch;
  }
});
