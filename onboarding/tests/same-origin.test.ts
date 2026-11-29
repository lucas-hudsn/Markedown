import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { POST as postHealth } from "../src/app/api/health/route";
import { GET as getToken } from "../src/app/api/voice/token/route";
import { config } from "../src/lib/config";
import { loadModelProvider } from "../src/lib/spark";

const url = "http://localhost:3100/api/health";
const post = (headers: Record<string, string>, body: unknown = { provider: "gemini" }) =>
  new Request(url, { method: "POST", headers: { host: "localhost:3100", ...headers }, body: JSON.stringify(body) });

describe("same-origin guard", () => {
  it("health: foreign, missing or cross-site requests get 403 and change nothing", async () => {
    const before = await loadModelProvider();
    const foreign: Record<string, string>[] = [{}, { origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }, { origin: "null" }, { origin: "http://localhost:9999" }];
    for (const h of foreign) {
      assert.equal((await postHealth(post(h))).status, 403, JSON.stringify(h));
    }
    assert.equal(await loadModelProvider(), before);
  });

  it("health: an unknown provider name is refused with 403 even from the same origin", async () => {
    assert.equal((await postHealth(post({ origin: "http://localhost:3100" }, { provider: "openai" }))).status, 403);
    assert.equal((await postHealth(post({ origin: "http://localhost:3100" }, {}))).status, 403);
  });

  it("health: the same origin may switch to a known provider", async () => {
    const res = await postHealth(post({ origin: "http://localhost:3100" }, { provider: "spark" }));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).provider, "spark");
    const res2 = await postHealth(post({ "sec-fetch-site": "same-origin" }, { provider: "spark" }));
    assert.equal(res2.status, 200);
  });

  it("voice token: foreign requests get 403, same-origin ones pass the guard", async () => {
    const get = (headers: Record<string, string>) => new Request("http://localhost:3100/api/voice/token", { headers: { host: "localhost:3100", ...headers } });
    assert.equal((await getToken(get({}))).status, 403);
    assert.equal((await getToken(get({ origin: "https://evil.example" }))).status, 403);
    assert.equal((await getToken(get({ "sec-fetch-site": "cross-site" }))).status, 403);
    const saved = config.gradium.apiKey;
    config.gradium.apiKey = "";
    try {
      assert.equal((await getToken(get({ "sec-fetch-site": "same-origin" }))).status, 503); // past the guard, no key
    } finally {
      config.gradium.apiKey = saved;
    }
  });
});
