// A session may read only a few Instagram profiles live (paid). Recordings and stored copies do not count, and a
// failing cache write shows in the server log as a code, never the key.

import assert from "node:assert/strict";
import { test } from "node:test";
import { recording } from "@/lib/social/apify";
import { SOCIAL_LIVE_READS_MAX } from "@/lib/social/config";
import { instagramSource } from "@/lib/social/instagram";
import { saver, writeCachedProfile } from "@/lib/social/store";
import { SOCIAL_ERROR_MESSAGES, SocialImportError } from "@/lib/social/types";

const SPECIMEN = "northwindlabs.specimen";

async function liveFake(handle: string, calls: { n: number }) {
  const rec = (await recording(SPECIMEN))!;
  const item = { ...rec.raw, username: handle, latestPosts: [] };
  return (async (url: string | URL | Request) => {
    if (!String(url).startsWith("https://api.apify.com/")) return new Response("gone", { status: 403 });
    calls.n++;
    return new Response(JSON.stringify([item]), { status: 201, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

test("a session reads at most five profiles live; the sixth is refused with a plain sentence and no call", async () => {
  const session: { social_live_reads?: number } = {};
  const calls = { n: 0 };
  for (let i = 0; i < SOCIAL_LIVE_READS_MAX; i++) {
    const h = `cap.live${i}`;
    await instagramSource(h, { mock: false, apiKey: "apify_api_TEST", fetchImpl: await liveFake(h, calls), retryDelayMs: 0, session });
  }
  assert.equal(calls.n, SOCIAL_LIVE_READS_MAX);
  assert.equal(session.social_live_reads, SOCIAL_LIVE_READS_MAX);
  await assert.rejects(
    instagramSource("cap.sixth", { mock: false, apiKey: "apify_api_TEST", fetchImpl: await liveFake("cap.sixth", calls), retryDelayMs: 0, session }),
    (err: unknown) => err instanceof SocialImportError && err.code === "LIVE_LIMIT" && err.message === SOCIAL_ERROR_MESSAGES.LIVE_LIMIT,
  );
  assert.equal(calls.n, SOCIAL_LIVE_READS_MAX, "Apify was not called for the sixth");
  assert.match(SOCIAL_ERROR_MESSAGES.LIVE_LIMIT, /limit/);
});

test("recordings and stored copies do not count against the cap", async () => {
  const session = { social_live_reads: SOCIAL_LIVE_READS_MAX };
  // a recording (mock) still works at the cap
  await instagramSource(SPECIMEN, { mock: true, session });
  // so does a stored copy
  const calls = { n: 0 };
  await instagramSource("cap.stored", { mock: false, apiKey: "apify_api_TEST", fetchImpl: await liveFake("cap.stored", calls), retryDelayMs: 0, session: {} });
  assert.equal(calls.n, 1);
  const again = await instagramSource("cap.stored", { mock: false, apiKey: "apify_api_TEST", fetchImpl: await liveFake("cap.stored", calls), session });
  assert.equal(again.social.from_cache, true);
  assert.equal(calls.n, 1);
  assert.equal(session.social_live_reads, SOCIAL_LIVE_READS_MAX);
});

test("a failing cache write is logged by code only", async () => {
  const prev = process.env.ONBOARDING_MEMORY_FALLBACK;
  delete process.env.ONBOARDING_MEMORY_FALLBACK; // the store path; the saver below fails, nothing reaches a database
  const realSave = saver.save;
  saver.save = async () => {
    throw Object.assign(new Error("secret apify_api_KEY"), { code: "ECONNREFUSED" });
  };
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => void logged.push(a.join(" "));
  try {
    const rec = (await recording(SPECIMEN))!;
    const { normalizeProfile } = await import("@/lib/social/instagram");
    const profile = normalizeProfile({ ...rec.raw, username: "cap.nowrite" }, rec);
    await writeCachedProfile(profile, { avatar: null, posts: [] });
  } finally {
    console.error = orig;
    saver.save = realSave;
    if (prev === undefined) delete process.env.ONBOARDING_MEMORY_FALLBACK;
    else process.env.ONBOARDING_MEMORY_FALLBACK = prev;
  }
  assert.ok(logged.some((l) => /^\[social-import\] cache write failed \(/.test(l)), logged.join("|"));
  assert.ok(logged.some((l) => l.includes("ECONNREFUSED")));
  assert.ok(!logged.some((l) => /apify_api|secret/i.test(l)));
});
