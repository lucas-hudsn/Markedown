// The onboarding step end to end, in mock mode: through the same route handlers the page calls.
// No key, no network (tests/setup.mjs blocks fetch), a throw-away data folder.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { GET as tokensGET } from "@/app/api/brand/[id]/tokens/route";
import { GET as logoGET, POST as logoPOST } from "@/app/api/brand-import/logo/route";
import { GET as stateGET, POST as importPOST } from "@/app/api/brand-import/route";
import { POST as savePOST } from "@/app/api/brand-import/save/route";
import { POST as skipPOST } from "@/app/api/brand-import/skip/route";
import { importBrand } from "@/lib/brandImport/service";
import { loadProfile, loadState, readCache } from "@/lib/brandImport/store";
import type { BrandProfile, PublicBrandImportState } from "@/lib/brandImport/types";
import { config } from "@/lib/config";
import { createSession, saveSession } from "@/lib/store";

const post = (route: string, body: unknown) => new Request(`http://test.local${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const get = (route: string) => new Request(`http://test.local${route}`);
const tokens = (id: string, query = "") => tokensGET(get(`/api/brand/${id}/tokens${query}`), { params: Promise.resolve({ id }) });

async function newSession(): Promise<string> {
  const session = createSession();
  await saveSession(session);
  return session.id;
}

test("happy path: address in, draft out, edit, save, export", async () => {
  const sessionId = await newSession();

  // nothing yet
  const before = await stateGET(get(`/api/brand-import?sessionId=${sessionId}`));
  assert.equal(before.status, 200);
  assert.deepEqual(await before.json(), { state: null });

  // 1. "Import brand"
  const imported = await importPOST(post("/api/brand-import", { sessionId, url: "www.northwind-labs.example/?utm_source=test" }));
  assert.equal(imported.status, 200);
  const { state } = (await imported.json()) as { state: PublicBrandImportState };
  assert.equal(state.status, "draft");
  assert.equal(state.source_url, "https://www.northwind-labs.example/");
  assert.equal(state.from_cache, false);
  assert.equal(state.draft?.colors.primary, "#FF6B35");
  assert.equal(state.draft?.meta.mock, true);
  assert.equal(state.draft?.warnings.length, 1);
  assert.equal("raw" in state, false, "the raw payload stays on the server");
  assert.equal(state.profile_id, null);

  // a reload finds the draft again
  const reloaded = (await (await stateGET(get(`/api/brand-import?sessionId=${sessionId}`))).json()) as { state: PublicBrandImportState };
  assert.equal(reloaded.state.status, "draft");

  // 2. the owner fixes the button colour and the tone, then "Looks right, save"
  const edited = structuredClone(state.draft!);
  edited.colors.primary = "#C2410C";
  edited.voice.tone = "plain and practical";
  const saved = await savePOST(post("/api/brand-import/save", { sessionId, brand: edited }));
  assert.equal(saved.status, 200);
  const result = (await saved.json()) as { state: PublicBrandImportState; profile: { id: string; version: number; source: string } };
  assert.deepEqual({ version: result.profile.version, source: result.profile.source }, { version: 1, source: "firecrawl_import" });
  assert.match(result.profile.id, /^bp_[a-f0-9]{16}$/);
  assert.equal(result.state.status, "saved");
  assert.equal(result.state.brand?.colors.primary, "#C2410C");
  assert.deepEqual(result.state.brand?.warnings, [], "white on the darker orange passes 4.5:1");

  // 3. what is on disk: final values and the import as it came, side by side
  const profile = (await loadProfile(result.profile.id)) as BrandProfile;
  assert.equal(profile.version, 1);
  assert.equal(profile.source, "firecrawl_import");
  assert.equal(profile.session_id, sessionId);
  assert.equal(profile.brand.colors.primary, "#C2410C"); // the edit
  assert.equal(profile.brand.voice.tone, "plain and practical");
  assert.equal(profile.import.draft.colors.primary, "#FF6B35"); // the import, untouched
  assert.equal(profile.import.draft.voice.tone, "professional");
  assert.equal(profile.import.raw.branding.colors?.secondary, "rgb(0, 78, 137)"); // raw: exactly what Firecrawl said
  assert.equal(profile.import.raw.mock, true);
  const file = path.join(config.dataDir, "brand-profiles", `${profile.id}.json`);
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).id, profile.id);

  // 4. export for agents
  const dtcg = await tokens(profile.id);
  assert.equal(dtcg.status, 200);
  const json = (await dtcg.json()) as Record<string, Record<string, Record<string, unknown>>>;
  assert.deepEqual(json.color.primary, { $type: "color", $value: "#C2410C" });
  assert.deepEqual(json.font.family, { heading: { $type: "fontFamily", $value: "Fraunces" }, body: { $type: "fontFamily", $value: "Inter" }, mono: { $type: "fontFamily", $value: "Roboto Mono" } });
  assert.deepEqual(json.radius.base, { $type: "dimension", $value: "8px" });
  assert.equal("surface" in json.color, false, "a value that was not detected is left out, not invented");
  const css = await tokens(profile.id, "?format=css");
  assert.match(css.headers.get("Content-Type") ?? "", /^text\/css/);
  const text = await css.text();
  assert.match(text, /--brand-color-primary: #C2410C;/);
  assert.match(text, /--brand-color-text-muted: #5F5E5D;/);
  assert.match(text, /--brand-font-heading: "Fraunces";/);
  assert.match(text, /--brand-radius: 8px;/);

  // 5. saving again writes the next version of the same profile
  const again = (await (await savePOST(post("/api/brand-import/save", { sessionId, brand: edited }))).json()) as { profile: { id: string; version: number } };
  assert.deepEqual(again.profile, { id: profile.id, version: 2, source: "firecrawl_import" });
});

test("partial result: the sparse fixture still gives a draft that can be saved", async () => {
  const sessionId = await newSession();
  const res = await importPOST(post("/api/brand-import", { sessionId, url: "sparse-bakery.example" }));
  const { state } = (await res.json()) as { state: PublicBrandImportState };
  assert.equal(state.draft?.colors.text, null);
  assert.equal(state.draft?.typography.bodyFont, null);
  // the owner fills in what was not detected
  const edited = structuredClone(state.draft!);
  edited.colors.text = "#2B1B10";
  edited.typography.bodyFont = "Georgia";
  const saved = (await (await savePOST(post("/api/brand-import/save", { sessionId, brand: edited }))).json()) as { state: PublicBrandImportState };
  assert.equal(saved.state.brand?.colors.text, "#2B1B10");
  assert.equal(saved.state.brand?.typography.headingFont, "Georgia"); // heading follows body when none is given
  assert.equal(saved.state.brand?.typography.headingFromBody, true);
});

test("skip: the decision is remembered, and nothing is saved", async () => {
  const sessionId = await newSession();
  const res = await skipPOST(post("/api/brand-import/skip", { sessionId }));
  assert.equal(res.status, 200);
  const { state } = (await res.json()) as { state: PublicBrandImportState };
  assert.deepEqual({ status: state.status, profile: state.profile_id, draft: state.draft }, { status: "skipped", profile: null, draft: null });
  assert.equal((await loadState(sessionId))?.status, "skipped");
  // saving without a draft is refused
  assert.equal((await savePOST(post("/api/brand-import/save", { sessionId, brand: {} }))).status, 409);
});

test("a re-import that is dropped goes back to the profile saved before", async () => {
  const sessionId = await newSession();
  await importPOST(post("/api/brand-import", { sessionId, url: "northwind-labs.example" }));
  const first = (await (await savePOST(post("/api/brand-import/save", { sessionId }))).json()) as { profile: { id: string } };

  // import another site on top, then decide against it
  const draft = (await (await importPOST(post("/api/brand-import", { sessionId, url: "darkline.example", force: true }))).json()) as { state: PublicBrandImportState };
  assert.deepEqual({ status: draft.state.status, profile: draft.state.profile_id, primary: draft.state.draft?.colors.primary }, { status: "draft", profile: first.profile.id, primary: "#7C5CFF" });
  const kept = (await (await skipPOST(post("/api/brand-import/skip", { sessionId }))).json()) as { state: PublicBrandImportState };
  assert.equal(kept.state.status, "saved");
  assert.equal(kept.state.profile_id, first.profile.id);
  assert.equal(kept.state.profile_version, 1);
  assert.equal(kept.state.brand?.colors.primary, "#FF6B35");
  assert.equal(kept.state.source_url, "https://northwind-labs.example/");
  assert.equal((await loadProfile(first.profile.id))?.brand.colors.primary, "#FF6B35");
});

test("errors reach the page as a code, a clear sentence and a fitting status", async () => {
  const sessionId = await newSession();
  const cases = [
    ["http://localhost:3100", 400, "INVALID_URL"],
    ["blocked.example", 422, "SITE_BLOCKED"],
    ["timeout.example", 504, "TIMEOUT"],
    ["no-credits.example", 402, "NO_CREDITS"],
    ["rate-limited.example", 429, "RATE_LIMITED"],
    ["unknown.example", 502, "UNKNOWN"],
  ] as const;
  for (const [url, status, code] of cases) {
    const res = await importPOST(post("/api/brand-import", { sessionId, url }));
    assert.equal(res.status, status, url);
    const body = (await res.json()) as { error: string; code: string };
    assert.equal(body.code, code);
    assert.ok(body.error.length > 30, body.error);
  }
  assert.equal(await loadState(sessionId), null, "a failed import leaves no draft behind");
});

test("unknown session → 404", async () => {
  assert.equal((await importPOST(post("/api/brand-import", { sessionId: "0000000000000000", url: "example.com" }))).status, 404);
  assert.equal((await stateGET(get("/api/brand-import?sessionId=nope"))).status, 404);
  assert.equal((await tokens("bp_0000000000000000")).status, 404);
  assert.equal((await tokens("../../etc/passwd")).status, 404);
});

test("logo upload: stored per session, served as a picture that cannot run script", async () => {
  const sessionId = await newSession();
  const form = (file: File) => {
    const f = new FormData();
    f.set("sessionId", sessionId);
    f.set("file", file);
    return new Request("http://test.local/api/brand-import/logo", { method: "POST", body: f });
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#7A4B2A"/></svg>`;
  const up = await logoPOST(form(new File([svg], "logo.svg", { type: "image/svg+xml" })));
  assert.equal(up.status, 200);
  const { url } = (await up.json()) as { url: string };
  assert.match(url, new RegExp(`^/api/brand-import/logo\\?sessionId=${sessionId}&v=\\d+$`));

  const served = await logoGET(get(url));
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("Content-Type"), "image/svg+xml");
  assert.equal(served.headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(served.headers.get("Content-Security-Policy") ?? "", /sandbox/);
  assert.equal(await served.text(), svg);

  // the bytes decide, not the name or the claimed type
  assert.equal((await logoPOST(form(new File(["<html><script>alert(1)</script></html>"], "logo.png", { type: "image/png" })))).status, 415);
  assert.equal((await logoPOST(form(new File([new Uint8Array(2 * 1024 * 1024 + 1)], "big.png", { type: "image/png" })))).status, 413);
});

test("feature flag off: every route answers 404 and nothing is written", async () => {
  const sessionId = await newSession();
  process.env.FEATURE_BRAND_IMPORT = "false";
  try {
    assert.equal((await stateGET(get(`/api/brand-import?sessionId=${sessionId}`))).status, 404);
    assert.equal((await importPOST(post("/api/brand-import", { sessionId, url: "example.com" }))).status, 404);
    assert.equal((await savePOST(post("/api/brand-import/save", { sessionId, brand: {} }))).status, 404);
    assert.equal((await skipPOST(post("/api/brand-import/skip", { sessionId }))).status, 404);
    assert.equal((await logoGET(get(`/api/brand-import/logo?sessionId=${sessionId}`))).status, 404);
    assert.equal((await tokens("bp_0000000000000000")).status, 404);
    assert.equal(await loadState(sessionId), null);
  } finally {
    process.env.FEATURE_BRAND_IMPORT = "true";
  }
  delete process.env.FEATURE_BRAND_IMPORT; // unset means off
  try {
    assert.equal((await stateGET(get(`/api/brand-import?sessionId=${sessionId}`))).status, 404);
  } finally {
    process.env.FEATURE_BRAND_IMPORT = "true";
  }
});

test("cache: a real answer is reused for the same domain, so a second onboarding costs no credit", async () => {
  // "live" mode with a fake Firecrawl that counts its calls
  let calls = 0;
  const fetchImpl = (async () => {
    calls++;
    return new Response(JSON.stringify({ success: true, data: { branding: { colors: { primary: "#123456" } }, metadata: { statusCode: 200 } } }), { status: 200 });
  }) as typeof fetch;
  const liveOpts = { mock: false, apiKey: "fc-test-key", fetchImpl, retryDelayMs: 0 };

  const first = await importBrand(await newSession(), "https://www.cached-brand.example/pricing", liveOpts);
  assert.ok(first.ok);
  assert.equal(first.state.from_cache, false);
  assert.equal(calls, 1);

  // another session, another page on the same domain, with and without www
  const second = await importBrand(await newSession(), "cached-brand.example/?utm_campaign=x", liveOpts);
  assert.ok(second.ok);
  assert.equal(second.state.from_cache, true);
  assert.equal(second.state.draft?.colors.primary, "#123456");
  assert.equal(second.state.draft?.meta.sourceUrl, "https://cached-brand.example/");
  assert.equal(calls, 1, "served from the cache");

  // "Re-import" reads the site again
  const forced = await importBrand(await newSession(), "cached-brand.example", { ...liveOpts, force: true });
  assert.ok(forced.ok);
  assert.equal(forced.state.from_cache, false);
  assert.equal(calls, 2);

  // seven days later the stored copy is no longer used
  const entry = await readCache("cached-brand.example");
  assert.ok(entry);
  const week = 7 * 24 * 60 * 60 * 1000;
  assert.ok(await readCache("cached-brand.example", Date.parse(entry.fetched_at) + week - 1000));
  assert.equal(await readCache("cached-brand.example", Date.parse(entry.fetched_at) + week + 1000), null);

  // fixtures are never written to the cache: they must not stand in for a real read later
  const mocked = await importBrand(await newSession(), "mock-only.example", { mock: true });
  assert.ok(mocked.ok);
  assert.equal(await readCache("mock-only.example"), null);
});
