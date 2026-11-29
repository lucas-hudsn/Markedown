// A ClickHouse outage must read as "the store is down" (503), never as "session not found" (404).
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { chLoadModelCalls, chLoadSession } from "../src/lib/clickhouse";
import { STORE_DOWN_MESSAGE } from "../src/lib/http";
import { GET as sessionGet } from "../src/app/api/session/route";
import { GET as modelCallsGet } from "../src/app/api/model-calls/route";

const g = globalThis as unknown as { __onbCh?: unknown; __onbChSchema?: Promise<void> };
let rows: unknown[] = [];
let down = true;
const saved = { ch: undefined as unknown, schema: undefined as Promise<void> | undefined, fallback: process.env.ONBOARDING_MEMORY_FALLBACK };

before(() => {
  saved.ch = g.__onbCh;
  saved.schema = g.__onbChSchema;
  delete process.env.ONBOARDING_MEMORY_FALLBACK;
  g.__onbChSchema = Promise.resolve();
  g.__onbCh = {
    query: async () => {
      if (down) throw new Error("connect ECONNREFUSED");
      return { json: async () => rows };
    },
  };
});
after(() => {
  g.__onbCh = saved.ch;
  g.__onbChSchema = saved.schema;
  if (saved.fallback !== undefined) process.env.ONBOARDING_MEMORY_FALLBACK = saved.fallback;
});

const ID = "abcdef0123456789";
const get = (route: typeof sessionGet, qs: string) => route(new Request(`http://x/api?${qs}`));

describe("store outage", () => {
  it("chLoadSession and chLoadModelCalls reject instead of returning null/empty", async () => {
    down = true;
    await assert.rejects(chLoadSession(ID));
    await assert.rejects(chLoadModelCalls(ID));
  });

  it("GET /api/session answers 503 with the plain message", async () => {
    down = true;
    const res = await get(sessionGet, `id=${ID}`);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, STORE_DOWN_MESSAGE);
  });

  it("the outage message and page fallbacks use no developer words", async () => {
    assert.doesNotMatch(STORE_DOWN_MESSAGE, /clickhouse|docker|http|server/i);
    assert.match(STORE_DOWN_MESSAGE, /not lost/);
    const page = await (await import("node:fs/promises")).readFile(new URL("../src/app/page.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(page, /failed \(HTTP/);
    assert.doesNotMatch(page, /is ClickHouse running/);
  });

  it("GET /api/model-calls answers 503 too", async () => {
    down = true;
    const res = await get(modelCallsGet, `sessionId=${ID}`);
    assert.equal(res.status, 503);
  });

  it("a healthy store without that session still answers 404", async () => {
    down = false;
    rows = [];
    const res = await get(sessionGet, `id=${ID}`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error, "session not found");
  });

  it("a corrupt row reads as not found, a malformed id as 404 without asking the store", async () => {
    down = false;
    rows = [{ payload: "{not json" }];
    assert.equal(await chLoadSession(ID), null);
    down = true; // would 503 if the store were asked
    assert.equal((await get(sessionGet, "id=BAD!")).status, 404);
  });
});
