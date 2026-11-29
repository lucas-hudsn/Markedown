// The Apify client: what it sends, how it reads the answer, and which of our codes every failure becomes.
// Every HTTP answer in this file comes from a fake handed to the client. The real fetch is blocked in tests/setup.mjs.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fetchInstagramProfile, mapApifyError, readItems, recordedHandles, recording } from "@/lib/social/apify";
import { apifyKey, apifyMock, instagramActor } from "@/lib/social/config";
import { SOCIAL_ERROR_MESSAGES, SocialImportError, socialFailure, type SocialImportErrorCode } from "@/lib/social/types";

type Call = { url: string; init: RequestInit };
type Answer = { status: number; body?: unknown } | Error;

function fakeFetch(answers: Answer[]) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (next instanceof Error) throw next;
    return new Response(next.body === undefined ? null : JSON.stringify(next.body), { status: next.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { impl, calls };
}

const KEY = "apify_api_TESTKEY0123456789";
const live = (f: { impl: typeof fetch }, extra: object = {}) => ({ mock: false, apiKey: KEY, fetchImpl: f.impl, retryDelayMs: 0, timeoutMs: 20_000, ...extra });
const profile = { username: "acme.tools", fullName: "Acme Tools", biography: "We make tools.", private: false, latestPosts: [{ shortCode: "DQabc12345", caption: "Hello" }] };
const ok = { status: 201, body: [profile] };

async function codeOf(run: Promise<unknown>): Promise<SocialImportErrorCode> {
  try {
    await run;
  } catch (err) {
    assert.ok(err instanceof SocialImportError, `expected a SocialImportError, got ${err}`);
    return err.code;
  }
  assert.fail("expected the call to fail");
}
const timeoutError = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

test("the request: the synchronous run endpoint, the key in a header only, one name, a cost cap and a run timeout", async () => {
  const f = fakeFetch([ok]);
  const got = await fetchInstagramProfile("https://www.instagram.com/Acme.Tools/?hl=de", live(f));
  assert.equal(f.calls.length, 1);
  const url = new URL(f.calls[0].url);
  assert.equal(url.origin + url.pathname, "https://api.apify.com/v2/actors/apify~instagram-profile-scraper/run-sync-get-dataset-items");
  assert.equal(url.searchParams.get("timeout"), "15"); // seconds, a little under our own limit of 20 s
  assert.equal(url.searchParams.get("maxTotalChargeUsd"), "0.02");
  assert.equal(url.searchParams.get("omit"), "relatedProfiles,latestIgtvVideos"); // other accounts' data is not even sent to us
  assert.equal(f.calls[0].url.includes(KEY), false, "the key must never be part of the address");
  assert.equal(url.searchParams.has("token"), false);
  assert.equal(f.calls[0].init.method, "POST");
  const headers = f.calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${KEY}`);
  assert.equal(headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(String(f.calls[0].init.body)), { usernames: ["acme.tools"] }); // the name, normalised
  assert.ok(f.calls[0].init.signal instanceof AbortSignal);

  assert.equal(got.via, "apify");
  assert.equal(got.specimen, false);
  assert.equal(got.raw.username, "acme.tools");
});

test("the default run timeout is 90 s, and another actor can be named", async () => {
  const f = fakeFetch([ok]);
  await fetchInstagramProfile("acme.tools", { mock: false, apiKey: KEY, fetchImpl: f.impl, actor: "someone~other-reader" });
  const url = new URL(f.calls[0].url);
  assert.equal(url.searchParams.get("timeout"), "90");
  assert.equal(url.pathname, "/v2/actors/someone~other-reader/run-sync-get-dataset-items");
});

test("no key: NOT_CONFIGURED, and nothing is sent", async () => {
  const f = fakeFetch([ok]);
  assert.equal(await codeOf(fetchInstagramProfile("acme.tools", live(f, { apiKey: "" }))), "NOT_CONFIGURED");
  assert.equal(f.calls.length, 0);
  assert.match(SOCIAL_ERROR_MESSAGES.NOT_CONFIGURED, /not switched on/);
});

test("not a profile name: INVALID_HANDLE, and nothing is sent", async () => {
  const f = fakeFetch([ok]);
  for (const bad of ["", "two words", "https://www.instagram.com/p/DQabc12345/", "https://example.com/acme"]) assert.equal(await codeOf(fetchInstagramProfile(bad, live(f))), "INVALID_HANDLE", bad);
  assert.equal(f.calls.length, 0);
});

test("a refused key (401, 403) → KEY_REFUSED, no retry", async () => {
  for (const [status, type] of [[401, "user-or-token-not-found"], [401, "invalid-token"], [403, "insufficient-permissions"]] as const) {
    const f = fakeFetch([{ status, body: { error: { type, message: "User was not found or authentication token is not valid" } } }]);
    assert.equal(await codeOf(fetchInstagramProfile("acme.tools", live(f))), "KEY_REFUSED");
    assert.equal(f.calls.length, 1);
  }
});

test("402 → NO_CREDITS, no retry", async () => {
  const f = fakeFetch([{ status: 402, body: { error: { type: "not-enough-usage-to-run-paid-actor", message: "…" } } }]);
  assert.equal(await codeOf(fetchInstagramProfile("acme.tools", live(f))), "NO_CREDITS");
  assert.equal(f.calls.length, 1);
});

test("404 → ACTOR_NOT_FOUND: the actor named in APIFY_INSTAGRAM_ACTOR does not exist", async () => {
  const f = fakeFetch([{ status: 404, body: { error: { type: "record-not-found", message: "Actor was not found" } } }]);
  assert.equal(await codeOf(fetchInstagramProfile("acme.tools", live(f))), "ACTOR_NOT_FOUND");
  assert.equal(f.calls.length, 1);
});

test("400 → INVALID_HANDLE, 408 → TIMEOUT: neither is asked a second time", async () => {
  const bad = fakeFetch([{ status: 400, body: { error: { type: "invalid-input", message: "Input is not valid" } } }]);
  assert.equal(await codeOf(fetchInstagramProfile("acme.tools", live(bad))), "INVALID_HANDLE");
  assert.equal(bad.calls.length, 1);
  const slow = fakeFetch([{ status: 408, body: { error: { type: "run-timeout-exceeded", message: "Actor run exceeded the timeout" } } }]);
  assert.equal(await codeOf(fetchInstagramProfile("acme.tools", live(slow))), "TIMEOUT");
  assert.equal(slow.calls.length, 1);
});

test("our own timeout → TIMEOUT without a retry: the run may still be charged, asking again would pay twice", async () => {
  const f = fakeFetch([timeoutError(), ok]);
  assert.equal(await codeOf(fetchInstagramProfile("acme.tools", live(f))), "TIMEOUT");
  assert.equal(f.calls.length, 1);
});

test("429 and 5xx are tried once more; a dropped connection too", async () => {
  const limited = fakeFetch([{ status: 429, body: { error: { type: "rate-limit-exceeded", message: "…" } } }, ok]);
  assert.equal((await fetchInstagramProfile("acme.tools", live(limited))).raw.username, "acme.tools");
  assert.equal(limited.calls.length, 2);

  const stillLimited = fakeFetch([{ status: 429, body: { error: { type: "rate-limit-exceeded", message: "…" } } }]);
  assert.equal(await codeOf(fetchInstagramProfile("acme.tools", live(stillLimited))), "RATE_LIMITED");
  assert.equal(stillLimited.calls.length, 2);

  const down = fakeFetch([{ status: 503, body: { error: { type: "internal-server-error", message: "…" } } }]);
  assert.equal(await codeOf(fetchInstagramProfile("acme.tools", live(down))), "UNKNOWN");
  assert.equal(down.calls.length, 2);

  const dropped = fakeFetch([new TypeError("fetch failed"), ok]);
  assert.equal((await fetchInstagramProfile("acme.tools", live(dropped))).via, "apify");
  assert.equal(dropped.calls.length, 2);
});

test("201 with no usable profile: unknown, private and age-gated accounts each get their own code", async () => {
  const answer = (body: unknown) => codeOf(fetchInstagramProfile("acme.tools", live(fakeFetch([{ status: 201, body }]))));
  // an empty or unreadable answer is a failed run ("try again"), not a statement about the name
  assert.equal(await answer([]), "UNKNOWN");
  assert.equal(await answer({ not: "a list" }), "UNKNOWN");
  assert.equal(await answer(null), "UNKNOWN");
  assert.equal(await answer([{ username: "acme.tools", error: "not_found", errorDescription: "Profile does not exist" }]), "PROFILE_NOT_FOUND");
  assert.equal(await answer([{ error: "no_items", errorDescription: "Empty or private data for provided input" }]), "PROFILE_NOT_FOUND");
  assert.equal(await answer([{ ...profile, private: true, latestPosts: [] }]), "PRIVATE_PROFILE");
  assert.equal(await answer([{ ...profile, isRestrictedProfile: true, restrictionReason: "age", latestPosts: [] }]), "RESTRICTED_PROFILE");
  assert.equal(await answer([{ fullName: "No name" }]), "PROFILE_NOT_FOUND");
  // a restricted profile that still shows posts is read
  assert.equal(readItems([{ ...profile, isRestrictedProfile: true }], "acme.tools").username, "acme.tools");
  // a fully empty account is refused (and never cached); a bio or followers without posts still passes
  assert.equal(await answer([{ username: "telli.ai", biography: null, followersCount: 0, latestPosts: [] }]), "EMPTY_PROFILE");
  assert.equal(readItems([{ username: "telli.ai", biography: "Hello", followersCount: 0, latestPosts: [] }], "telli.ai").username, "telli.ai");
  assert.equal(readItems([{ username: "telli.ai", biography: null, followersCount: 5, latestPosts: [] }], "telli.ai").username, "telli.ai");
  // the row for the asked name is taken, not just the first one
  assert.equal(readItems([{ username: "other" }, profile], "acme.tools").fullName, "Acme Tools");
});

test("Apify's two error shapes are both read: { error: { type } } from the API, { error: \"word\" } from the actor", () => {
  assert.equal(mapApifyError(500, { error: { type: "run-timeout-exceeded", message: "…" } }), "TIMEOUT");
  assert.equal(mapApifyError(500, { error: { type: "monthly-usage-limit-too-low", message: "…" } }), "NO_CREDITS");
  assert.equal(mapApifyError(404, { error: "profile_not_found", errorDescription: "Profile does not exist" }), "PROFILE_NOT_FOUND");
  assert.equal(mapApifyError(500, { error: "internal_error" }), "UNKNOWN");
  assert.equal(mapApifyError(500, null), "UNKNOWN");
  assert.equal(mapApifyError(418, "teapot"), "UNKNOWN");
  // a run that failed or was aborted answers 400: that is "try again", never "your profile name is wrong"
  assert.equal(mapApifyError(400, { error: { type: "run-failed", message: "Actor run did not succeed (run ID: abc, status: FAILED)" } }), "UNKNOWN");
  assert.equal(mapApifyError(400, { error: { type: "run-failed", message: "Actor run did not succeed (run ID: abc, status: ABORTED)" } }), "UNKNOWN");
  assert.equal(mapApifyError(400, { error: { type: "run-failed", message: "Actor run did not succeed (run ID: abc, status: TIMED-OUT)" } }), "TIMEOUT");
  assert.equal(mapApifyError(400, { error: { type: "invalid-input", message: "Input is not valid" } }), "INVALID_HANDLE");
  assert.equal(mapApifyError(400, null), "UNKNOWN");
});

test("no error carries the key, and the owner never sees Apify's own words", async () => {
  const f = fakeFetch([{ status: 401, body: { error: { type: "invalid-token", message: `token ${KEY} is not valid for user u_123 (run r_456)` } } }]);
  try {
    await fetchInstagramProfile("acme.tools", live(f));
    assert.fail("expected the call to fail");
  } catch (err) {
    assert.ok(err instanceof SocialImportError);
    const everything = `${err.message} ${JSON.stringify(err)} ${socialFailure(err)}`;
    assert.equal(everything.includes(KEY), false);
    assert.equal(/u_123|r_456/.test(everything), false);
    assert.equal(err.status, 401);
    assert.equal(socialFailure(err), SOCIAL_ERROR_MESSAGES.KEY_REFUSED);
  }
  assert.equal(socialFailure(new Error("anything else")), SOCIAL_ERROR_MESSAGES.UNKNOWN);
});

test("owner sentences use plain words, no developer terms", () => {
  const jargon = /apify|actor|http|token|api|\.env|env\.local|mock|console|server|credit|key\b|[A-Z]{3,}_[A-Z_]+/i;
  for (const [code, text] of Object.entries(SOCIAL_ERROR_MESSAGES)) assert.equal(jargon.test(text), false, `${code}: ${text}`);
});

test("every code has a sentence that says what to do", () => {
  for (const [code, text] of Object.entries(SOCIAL_ERROR_MESSAGES)) assert.ok(text.length > 30 && /\.$/.test(text), code);
});

// ------------------------------------------------------------------------------- recordings

test("recorded mode: the specimen is read from fixtures/instagram, with its pictures folder, and nothing is called", async () => {
  const f = fakeFetch([ok]);
  const got = await fetchInstagramProfile("@northwindlabs.specimen", { mock: true, fetchImpl: f.impl });
  assert.equal(f.calls.length, 0);
  assert.equal(got.via, "recording");
  assert.equal(got.specimen, true); // written by hand: an invented profile
  assert.equal(got.raw.username, "northwindlabs.specimen");
  assert.ok(got.picturesDir?.endsWith(path.join("fixtures", "instagram", "northwindlabs.specimen")));
  assert.deepEqual(await recordedHandles(), ["northwindlabs.specimen"]);
});

test("recorded mode without a recording: the key is what is missing; with a key it is the recording", async () => {
  assert.equal(await codeOf(fetchInstagramProfile("some.real.company", { mock: true, apiKey: "" })), "NOT_CONFIGURED");
  assert.equal(await codeOf(fetchInstagramProfile("some.real.company", { mock: true, apiKey: KEY })), "NOT_RECORDED");
  assert.equal(await recording("some.real.company"), null); // there is no stand-in for a profile that was not recorded
});

test("recorded mode plays every failure by name, so each message can be seen without a key", async () => {
  for (const [name, code] of [["notfound.specimen", "PROFILE_NOT_FOUND"], ["private.specimen", "PRIVATE_PROFILE"], ["restricted.specimen", "RESTRICTED_PROFILE"], ["nocredits.specimen", "NO_CREDITS"], ["badkey.specimen", "KEY_REFUSED"], ["ratelimited.specimen", "RATE_LIMITED"], ["timeout.specimen", "TIMEOUT"]] as const)
    assert.equal(await codeOf(fetchInstagramProfile(name, { mock: true })), code, name);
});

test("live mode never sends an invented name to Apify: a missing profile is charged like a real one", async () => {
  const f = fakeFetch([ok]);
  const got = await fetchInstagramProfile("northwindlabs.specimen", live(f));
  assert.equal(got.via, "recording");
  assert.equal(await codeOf(fetchInstagramProfile("notfound.specimen", live(f))), "PROFILE_NOT_FOUND");
  assert.equal(await codeOf(fetchInstagramProfile("anything.specimen", live(f))), "PROFILE_NOT_FOUND");
  assert.equal(f.calls.length, 0);
});

test("a recorded answer (not written by hand) counts as a real profile, with the day it was recorded", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ig-fixtures-"));
  await fs.writeFile(path.join(dir, "acme.tools.json"), JSON.stringify({ _fixture: { handwritten: false, recorded_at: "2026-11-20T10:00:00.000Z" }, items: [profile] }));
  await fs.writeFile(path.join(dir, "not a name!.json"), "{}");
  const got = await fetchInstagramProfile("acme.tools", { mock: true, fixturesDir: dir });
  assert.deepEqual([got.via, got.specimen, got.fetchedAt], ["recording", false, "2026-11-20T10:00:00.000Z"]);
  assert.deepEqual(await recordedHandles(dir), ["acme.tools"]);
  await fs.rm(dir, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------- settings

test("settings: three names for the key, and recordings unless a key is there or APIFY_MOCK says otherwise", () => {
  const saved = { ...process.env };
  const set = (env: Record<string, string | undefined>) => {
    for (const name of ["APIFY_API_KEY", "APIFY_TOKEN", "APIFY_API_TOKEN", "APIFY_MOCK", "APIFY_INSTAGRAM_ACTOR"]) delete process.env[name];
    for (const [k, v] of Object.entries(env)) if (v !== undefined) process.env[k] = v;
  };
  try {
    set({});
    assert.deepEqual([apifyKey(), apifyMock()], ["", true]); // no key: recordings only
    set({ APIFY_API_KEY: "  " });
    assert.equal(apifyKey(), ""); // an empty line in .env.local is no key
    set({ APIFY_TOKEN: " t1 " });
    assert.deepEqual([apifyKey(), apifyMock()], ["t1", false]); // a key alone switches the live API on
    set({ APIFY_API_TOKEN: "t2" });
    assert.equal(apifyKey(), "t2");
    set({ APIFY_API_KEY: "k", APIFY_TOKEN: "t1", APIFY_API_TOKEN: "t2" });
    assert.equal(apifyKey(), "k"); // the name this repo documents wins
    set({ APIFY_API_KEY: "k", APIFY_MOCK: "true" });
    assert.equal(apifyMock(), true); // an explicit value always wins
    set({ APIFY_MOCK: "false" });
    assert.equal(apifyMock(), false);

    set({});
    assert.equal(instagramActor(), "apify~instagram-profile-scraper");
    set({ APIFY_INSTAGRAM_ACTOR: "someone/other-reader" });
    assert.equal(instagramActor(), "someone~other-reader");
    set({ APIFY_INSTAGRAM_ACTOR: "../../users/me?x=" });
    assert.equal(instagramActor(), "apify~instagram-profile-scraper"); // it becomes part of an address: nothing odd passes
  } finally {
    for (const name of ["APIFY_API_KEY", "APIFY_TOKEN", "APIFY_API_TOKEN", "APIFY_MOCK", "APIFY_INSTAGRAM_ACTOR"]) delete process.env[name];
    if (saved.APIFY_MOCK !== undefined) process.env.APIFY_MOCK = saved.APIFY_MOCK;
  }
});
