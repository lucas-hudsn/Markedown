// The Instagram profile of a company is found by one search restricted to instagram.com. The answers below are shaped like
// real ones (Zeit für Brot, November 2026); fetch is mocked, no network is used.

import assert from "node:assert/strict";
import { test } from "node:test";
import { researchCompany } from "../src/lib/tavily";
import { instagramCandidates, namedLike } from "../src/lib/social/handle";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

test("research proposes the profile from the instagram search, and not a post", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    if (url.includes("/search") && body.include_domains?.[0] === "instagram.com") {
      return json({
        results: [
          { url: "https://www.instagram.com/p/abc123/", title: "A post", content: "Zeit für Brot post" },
          { url: "https://www.instagram.com/zeitfuerbrot/", title: "Zeit für Brot (@zeitfuerbrot)", content: "Bäckerei in Münster" },
          { url: "https://www.instagram.com/zeitung_de/", title: "Zeitung", content: "news" },
        ],
      });
    }
    if (url.includes("/search")) return json({ results: [] });
    return new Response("", { status: 404 });
  }) as typeof fetch;
  try {
    const research = await researchCompany("Zeit für Brot");
    const insta = research.sources.filter((s) => s.url.includes("instagram.com"));
    assert.deepEqual(insta.map((s) => s.url), ["https://www.instagram.com/zeitfuerbrot/"]);
    const found = instagramCandidates({ name: "Zeit für Brot", research } as never);
    assert.equal(found[0]?.handle, "zeitfuerbrot");
    assert.equal(found[0]?.note, "found by the web research: check that it is your account");
  } finally {
    globalThis.fetch = real;
  }
});

test("namedLike reads German letters as ae, oe, ue and ss", () => {
  assert.ok(namedLike("zeitfuerbrot", "Zeit für Brot"));
  assert.ok(namedLike("muller", "Müller"));
  assert.ok(namedLike("mueller", "Müller"));
  assert.ok(namedLike("strasse_cafe", "Straße Café"));
});

test("a handle that only shares a short first word is not the company's", () => {
  assert.equal(namedLike("zeitung_de", "Zeit für Brot"), false);
  assert.equal(namedLike("zeit.online", "Zeit für Brot"), false);
  assert.ok(namedLike("rewe", "Rewe Group"));
});

test("plainWords keeps dates and year ranges but still drops phone numbers", async () => {
  const { plainWords } = await import("../src/lib/social/instagram");
  assert.equal(plainWords("Since 2015-2020 we grew"), "Since 2015-2020 we grew");
  assert.equal(plainWords("Opened 12/03/2024 in Berlin"), "Opened 12/03/2024 in Berlin");
  assert.equal(plainWords("Drop on 2026-11-29 for all"), "Drop on 2026-11-29 for all");
  assert.equal(plainWords("Call +49 30 1234567 today"), "Call today");
  assert.equal(plainWords("Call 030 1234567 today"), "Call today");
  assert.equal(plainWords("Call (030) 123456 today"), "Call today");
  assert.equal(plainWords("Call 555 123 4567 today"), "Call today");
});
