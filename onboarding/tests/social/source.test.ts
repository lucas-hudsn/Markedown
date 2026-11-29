// An Instagram profile as one more source: from Apify's answer to a profile in our own terms, to the source the
// engine registers, through the one analysis every source goes through, and into a session the way the API
// routes do it. No key and no network (tests/setup.mjs blocks fetch); a live answer is played by a fake fetch.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { POST as uploadRoute } from "@/app/api/upload/route";
import { analyze } from "@/lib/analyze";
import { confirmLooksRight, hear, profileLine, ingestUrl, ingestUrls, reanalyze } from "@/lib/engine";
import { guideReadingReason } from "@/lib/guide-reading";
import { chooseLogos } from "@/lib/logo-choice";
import { buildDesignSystems } from "@/lib/design-system";
import { buildMasterBrand } from "@/lib/master-brand";
import { buildMasterBrandV2 } from "@/lib/master-brand-v2";
import { recording } from "@/lib/social/apify";
import { instagramSource, normalizeProfile, plainWords, profileToMeasurement, toSource, voiceText, type InstagramSource } from "@/lib/social/instagram";
import { readCachedProfile } from "@/lib/social/store";
import { SOCIAL_ERROR_MESSAGES, SocialImportError } from "@/lib/social/types";
import { createSession, loadMeasurement, loadSession, readUpload, saveSession, saveUpload } from "@/lib/store";
import type { EngineResult, PlanItem, Session, SourceFile } from "@/lib/types";

const SPECIMEN = "northwindlabs.specimen";
const company = (website?: string): NonNullable<Session["company"]> => ({
  name: "Northwind Labs", website, summary: "Field service software.", sector: "Software", family: "Business software", category: "Field service software", confidence: 0.8, reason: "",
  research: { provider: "tavily", mode: "unavailable", sources: [], website },
});
const item = (id: string, label: string): PlanItem => ({ id, label, why: "", origin: "core", selected: true, asked: false, covered_by: [] });
const onCard2 = async (patch: Partial<Session> = {}): Promise<Session> => {
  const s: Session = { ...createSession(), step: "upload", company: company("https://northwind-labs.example"), plan: [item("offer", "Offer / quote"), item("social-post", "Social media post")], ...patch };
  await saveSession(s);
  return s;
};
const asFile = (s: InstagramSource, id = "f_ig"): SourceFile => ({
  id, name: s.name, kind: s.kind, url: s.url, bytes: s.bytes, sha256: s.sha256, pages: s.measurement.pages, uploaded_at: "", thumbs: [], labels: s.labels,
  stats: { colors: 0, fonts: 0, declared: 0 }, social: s.social,
});
const said = (r: EngineResult) => r.say.join(" ");
const post = (body: unknown) => new Request("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const specimenPicture = (name: string) => fs.readFile(path.join(process.cwd(), "fixtures", "instagram", SPECIMEN, name)).then((b) => new Uint8Array(b));

// ------------------------------------------------------------------------------- the answer → a profile

test("Apify's row becomes a profile in our own terms; what this feature does not read is dropped", async () => {
  const rec = (await recording(SPECIMEN))!;
  const p = normalizeProfile(rec.raw, rec);
  assert.deepEqual(
    { handle: p.handle, name: p.full_name, link: p.external_url, followers: p.followers, following: p.following, total: p.posts_total, verified: p.verified, category: p.category, via: p.via, specimen: p.specimen },
    { handle: SPECIMEN, name: "Northwind Labs", link: "https://northwind-labs.example/", followers: 8421, following: 312, total: 187, verified: false, category: "Software Company", via: "recording", specimen: true },
  );
  assert.equal(p.posts.length, 4);
  assert.deepEqual(p.posts.map((x) => [x.type, x.url, x.pinned, x.likes]), [
    ["image", "https://www.instagram.com/p/DQfixture01/", true, 214],
    ["carousel", "https://www.instagram.com/p/DQfixture02/", false, 163],
    ["video", "https://www.instagram.com/p/DQfixture03/", false, 98],
    ["image", "https://www.instagram.com/p/DQfixture04/", false, null], // Instagram hides the count (-1): not known, not zero
  ]);
  assert.deepEqual(p.posts[0].hashtags, ["fieldservice", "dispatch", "northwind"]);
  // a video is shown by its cover; the film is never fetched or kept
  assert.match(p.posts[2].image_url!, /fbcdn\.net\/.*fixture_post03_n\.jpg/);
  // Dropped: other accounts (related profiles, tagged users), the video file, the scraper's own error texts.
  const kept = JSON.stringify(p);
  for (const gone of ["someone.else", "Van Fleet", "relatedProfiles", "taggedUsers", ".mp4", "stack trace", "l.instagram.com", "fbid"]) assert.equal(kept.includes(gone), false, gone);
});

test("every value from outside is checked: wrong types, odd links and too many posts do no harm", () => {
  const p = normalizeProfile(
    {
      username: "Acme.Tools",
      fullName: 42,
      biography: "Tools\u0000 that last.",
      externalUrl: "javascript:alert(1)",
      followersCount: "many",
      postsCount: -3,
      businessCategoryName: "None",
      profilePicUrlHD: "https://evil.example/avatar.jpg",
      latestPosts: [
        ...Array.from({ length: 20 }, (_, i) => ({ shortCode: `DQabcde${String(i).padStart(3, "0")}`, caption: `Post ${i} #Tools #tools`, displayUrl: "https://evil.example/p.jpg", timestamp: "not a date", likesCount: 3 })),
        "not a post",
        null,
      ],
    },
    { via: "apify", specimen: false, fetchedAt: "2026-11-28T10:00:00.000Z" },
  );
  assert.deepEqual([p.handle, p.full_name, p.bio, p.external_url, p.followers, p.posts_total, p.category, p.avatar_url], ["acme.tools", null, "Tools that last.", null, null, null, null, null]);
  assert.equal(p.posts.length, 12); // the latest twelve
  assert.deepEqual([p.posts[0].image_url, p.posts[0].posted_at, p.posts[0].hashtags], [null, null, ["tools"]]); // a picture anywhere but on Instagram's servers is not taken
  assert.throws(() => normalizeProfile({ fullName: "No name" }, { via: "apify", specimen: false, fetchedAt: "" }), SocialImportError);
});

test("the words read for the voice: no empty labels, no certificate or register codes", () => {
  // the cached @zeitfuerbrot bio
  assert.equal(plainWords("Bioland-Backwaren. Vor Ort handgemacht.\n— Jobs: fleissig@zeitfuerbrot.com\nDE-ÖKO-006"), "Bioland-Backwaren. Vor Ort handgemacht.");
  assert.equal(plainWords("Kontakt:\n• Presse:\nBäckerei in Berlin"), "Bäckerei in Berlin");
  assert.equal(plainWords("Bäckerei in Berlin. Jobs: hi@x.de"), "Bäckerei in Berlin.");
  assert.equal(plainWords("Bäckerei seit 1990 — Jobs: hi@x.de"), "Bäckerei seit 1990");
  assert.equal(plainWords("Bio-Qualität, E-Mail-Bestellung, 4-Tage-Woche, COVID-19 vorbei. HRB 12345 USt-IdNr DE123456789"), "Bio-Qualität, E-Mail-Bestellung, 4-Tage-Woche, COVID-19 vorbei.");
  assert.equal(plainWords("Zertifiziert: DE-ÖKO-006\nBrot aus Sauerteig"), "Brot aus Sauerteig");
});

test("the words read for the voice: no hashtags, no other accounts' names, no links, no emoji", () => {
  assert.equal(plainWords("Three things technicians told us this month. Swipe. 👉\n\nThanks @vanfleet.specimen for the ride-along.\n\n#fieldservice #customerstories"), "Three things technicians told us this month. Swipe.\nThanks for the ride-along.");
  assert.equal(plainWords("New in 🇩🇪: https://example.com/de 🚐 #neu"), "New in:");
  assert.equal(plainWords("#only #tags"), "");
  assert.equal(plainWords("Write to hello@acme-tools.de or call +49 (30) 1234 5678. Open since 1998."), "Write to or call. Open since 1998.");
  assert.equal(plainWords("Bookings: info.team+x@mail.example.com or 0171-1234567 today"), "Bookings: or today");
  assert.equal(plainWords("Ships in 2 to 5 days. Order 66 now."), "Ships in 2 to 5 days. Order 66 now.");
  assert.equal(plainWords("Out on the road with @vanfleet.specimen and @acme.crew today. Great day with @vanfleet.specimen."), "Out on the road today.");
  assert.equal(plainWords("Shot on site by @vanfleet.specimen. We fixed 40 vans this week."), "Shot on site. We fixed 40 vans this week.");
  assert.equal(plainWords("New rack system, built with @acme.crew and tested by drivers (@vanfleet.specimen)."), "New rack system, built tested by drivers.");
  assert.equal(plainWords("Built with @acme.crew and tested by drivers every day."), "Built tested by drivers every day.");
  assert.equal(plainWords("Thanks to @vanfleet.specimen, @acme.crew & @tools.de!"), "");
  assert.equal(plainWords("@acme.crew and our dispatchers rolled out the new app."), "our dispatchers rolled out the new app.");
  assert.equal(plainWords("Mit @vanfleet.specimen und dem ganzen Team unterwegs. Danke an @acme.crew."), "dem ganzen Team unterwegs.");
  const text = voiceText({ bio: "Field service software.\n#fieldservice", posts: [{ caption: "We keep it short. #dispatch" }, { caption: "🚐" }, { caption: "Close the job on site." }] as never });
  assert.equal(text, "Instagram bio:\nField service software.\n\nInstagram caption 1:\nWe keep it short.\n\nInstagram caption 3:\nClose the job on site.");
});

// ------------------------------------------------------------------------------- the source and its evidence

test("the recorded specimen becomes a source: its pictures, its summary, and what counts for the voice", async () => {
  const s = await instagramSource(`https://www.instagram.com/${SPECIMEN}/`, { company: company("https://northwind-labs.example") });
  assert.deepEqual([s.name, s.kind, s.url], ["@northwindlabs.specimen on Instagram (specimen)", "social", "https://www.instagram.com/northwindlabs.specimen/"]);
  assert.match(s.sha256, /^[0-9a-f]{64}$/);

  // pictures: one small PNG per post, in the posts' order; the profile picture is a logo candidate with a low score of its own
  assert.equal(s.pngs.length, 4);
  for (const png of s.pngs) assert.deepEqual([...png.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.deepEqual(s.logos.map((l) => [l.origin, l.how, l.score, (l.png?.length ?? 0) > 0]), [["web", "profile picture on Instagram", 0.3, true]]);

  // one label per picture, set by code: no vision model is asked what an Instagram post is
  assert.deepEqual(s.labels.map((l) => [l.page, l.doc_type, l.doc_type_label, l.confidence]), [1, 2, 3, 4].map((n) => [n, "social-profile", "Instagram post", 0]));
  assert.match(s.labels[0].note, /^An invented specimen profile from fixtures\/instagram, not a real account: the bio and the latest 4 posts\. Social content, not a brand guide/);

  const so = s.social;
  assert.deepEqual(
    { handle: so.handle, bio: so.bio?.split("\n")[0], link: so.external_url, match: so.site_match, followers: so.followers, pictures: so.pictures, via: so.via, specimen: so.specimen, cached: so.from_cache },
    { handle: SPECIMEN, bio: "Field service software for teams that fix things.", link: "https://northwind-labs.example/", match: "match", followers: 8421, pictures: 4, via: "recording", specimen: true, cached: false },
  );
  assert.deepEqual(so.posts.map((p) => [p.thumb, p.colors]), [
    [1, ["#FF6B35", "#FFFDF9"]],
    [2, ["#004E89", "#FFFDF9"]],
    [3, ["#FFFDF9", "#FF6B35"]],
    [4, []], // the stand-in for a photo: kept as a picture, no flat colour
  ]);
  assert.deepEqual(so.hashtags.slice(0, 2), [{ tag: "fieldservice", posts: 3 }, { tag: "northwind", posts: 2 }]);
  // 19 words of bio and 82 of captions; four sentences say "we" or "us"
  assert.deepEqual(so.words, { captions: 4, words: 101, about_itself: 4, questions: 1, with_emoji: 2, addresses_reader: 2 });
  // nothing that points at Instagram's picture servers reaches the session, and no other account's data
  const sent = JSON.stringify({ ...s, pngs: [], logos: [] });
  for (const gone of ["cdninstagram", "fbcdn", "someone.else", "Van Fleet", ".mp4"]) assert.equal(sent.includes(gone), false, gone);

  // the measurement: a picture is a "page", its flat colours are the only values; no text runs, no shapes, nothing "stated"
  const m = s.measurement;
  assert.deepEqual({ pages: m.pages, source: m.source, runs: m.runs.length, fills: m.fills.length, declared: m.declared.length, pictures: m.picture_pages }, { pages: 4, source: "social", runs: 0, fills: 0, declared: 0, pictures: 4 });
  assert.equal(m.text.length, 4);
  assert.match(m.text[0], /^Instagram bio:\nField service software for teams that fix things\.\nPlan the week\. Route the vans\. Close the job on site\.\n\nInstagram caption 1:\nMonday, 7:40\./);
  assert.equal(m.text[0].includes("#"), false);
  assert.equal(m.text[0].includes("vanfleet"), false);
  assert.deepEqual(m.text.slice(1), ["", "", ""]);
  assert.ok(m.pixels!.every((c) => c.role === "fill")); // a post has no paper
});

test("the site check: the bio link against the company's website", async () => {
  const other = await instagramSource(SPECIMEN, { company: company("https://another-company.example") });
  assert.equal(other.social.site_match, "other");
  const unknown = await instagramSource(SPECIMEN, { company: company() });
  assert.equal(unknown.social.site_match, "none");
  assert.equal((await instagramSource(SPECIMEN)).social.site_match, "none");
});

test("evidence from a profile: approximate, located by post, at authority 0.2, and the profile counts once", async () => {
  const s = await instagramSource(SPECIMEN);
  const { evidence, tokens, questions } = analyze([{ file: asFile(s), m: s.measurement }], { tokens: [], questions: [] });
  assert.equal(evidence.length, 3); // the near-white paper of each post is dropped
  for (const e of evidence) {
    assert.deepEqual([e.kind, e.extractor, e.approx, e.declared, e.authority, e.source_doc_type, e.source_pages], ["color", "pixels", true, false, 0.2, "social-profile", 4]);
    assert.equal(e.detail, "flat colour in the picture of a post, counted in the pixels");
    assert.match(e.location, /^post [123]$/);
  }
  assert.deepEqual(evidence.map((e) => `${e.location} ${e.raw_value}`), ["post 1 #FF6B35", "post 2 #004E89", "post 3 #FF6B35"]);
  // alone, it still gives a first idea of the palette; no typeface, and nothing to ask
  assert.deepEqual(tokens.map((t) => [t.path, t.value, t.status, t.declared]), [
    ["color.primary", "#FF6B35", "derived", false],
    ["color.accent", "#004E89", "derived", false],
  ]);
  assert.equal(questions.length, 0);
});

test("a profile weighs half of a document, and its dark posts do not make the brand's paper dark", async () => {
  const s = await instagramSource(SPECIMEN);
  // a one-page document on white paper with a green band, and a profile whose posts are black graphics with a red block
  const doc: SourceFile = { id: "f_doc", name: "offer.pdf", kind: "pdf", bytes: 1, sha256: "d", pages: 1, uploaded_at: "", thumbs: [], labels: [{ page: 1, doc_type: "offer", doc_type_label: "Offer", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 } };
  const docM = { pages: 1, page_area: [1000], body_size: 10, runs: [{ page: 1, family: "Inter", raw_font: "Inter", style: "Regular", serif: false, size: 10, color: "#1A1A1A", chars: 400, sample: "Offer" }], fills: [{ page: 1, color: "#0A7D3B", area: 600, thin: false }], declared: [], text: ["Offer"], source: "pdf" as const };
  const dark = { ...s.measurement, pixels: [1, 2, 3, 4].flatMap((page) => [{ page, color: "#0B0B0B", share: 0.8, role: "fill" as const }, { page, color: "#D7263D", share: 0.1, role: "fill" as const }]) };
  const { evidence, tokens } = analyze([{ file: doc, m: docM }, { file: asFile(s), m: dark }], { tokens: [], questions: [] });
  assert.deepEqual([...new Set(evidence.filter((e) => e.source_ref === "f_ig").map((e) => e.authority))], [0.2]);
  assert.deepEqual([...new Set(evidence.filter((e) => e.source_ref === "f_doc").map((e) => e.authority))], [0.4]);
  // the document's green leads; the profile's red is there, behind it
  assert.equal(tokens.find((t) => t.path === "color.primary")?.value, "#0A7D3B");
  // light paper, although four of five "pages" are black posts
  for (const t of tokens.filter((x) => /^color\.(text|background)$/.test(x.path))) assert.equal(t.context, "screen-light", t.path);
  assert.equal(tokens.find((t) => t.path === "color.text")?.value, "#1A1A1A");
});

test("a profile's words are read like a story page: for the voice only, never for rules", async () => {
  const s = await instagramSource(SPECIMEN);
  const file = asFile(s);
  assert.equal(guideReadingReason(file, [file]), "social");
});

test("without a picture the profile is still a source: one page, no colours, the words", () => {
  const p = normalizeProfile({ username: "acme.tools", biography: "We make tools that last.", latestPosts: [{ shortCode: "DQabcde001", caption: "We sharpen. You cut." }] }, { via: "apify", specimen: false, fetchedAt: "2026-11-28T10:00:00.000Z" });
  const s = toSource(p, { avatar: null, posts: [] });
  assert.deepEqual([s.measurement.pages, s.measurement.pixels, s.pngs.length, s.logos.length, s.labels.length], [1, undefined, 0, 0, 1]);
  assert.match(s.labels[0].note, /^Read from the public Instagram profile through Apify: the bio and the latest post, 0 of them with their pictures\./);
  assert.deepEqual(profileToMeasurement(p, { avatar: null, posts: [] }).text, ["Instagram bio:\nWe make tools that last.\n\nInstagram caption 1:\nWe sharpen. You cut."]);
});

// ------------------------------------------------------------------------------- the live path, played

test("live: one run, the pictures copied at once from Instagram's servers only, then kept for a week", async () => {
  const rec = (await recording(SPECIMEN))!;
  const item = { ...rec.raw, username: "acme.tools", profilePicUrlHD: "https://scontent-fra3-1.cdninstagram.com/v/avatar_n.jpg?oe=1", latestPosts: [
    { shortCode: "DQlive00001", caption: "We make tools. #tools", displayUrl: "https://scontent-fra3-1.cdninstagram.com/v/p1_n.jpg?oe=1" },
    { shortCode: "DQlive00002", caption: "A photo.", displayUrl: "https://scontent-fra3-1.cdninstagram.com/v/gone_n.jpg?oe=1" }, // the link has expired
    { shortCode: "DQlive00003", caption: "Hosted elsewhere.", displayUrl: "https://evil.example/p3.jpg" }, // never fetched
  ] };
  const calls: string[] = [];
  const p1 = await specimenPicture("p01.png");
  const avatar = await specimenPicture("avatar.png");
  const fetchImpl = (async (url: string | URL | Request) => {
    const u = String(url);
    calls.push(u.split("?")[0]);
    if (u.startsWith("https://api.apify.com/")) return new Response(JSON.stringify([item]), { status: 201, headers: { "Content-Type": "application/json" } });
    if (u.includes("/p1_n.jpg")) return new Response(p1, { status: 200, headers: { "Content-Type": "image/png" } });
    if (u.includes("/avatar_n.jpg")) return new Response(avatar, { status: 200, headers: { "Content-Type": "image/png" } });
    return new Response("expired", { status: 403, headers: { "Content-Type": "text/plain" } });
  }) as typeof fetch;
  const opts = { mock: false, apiKey: "apify_api_TEST", fetchImpl, retryDelayMs: 0 };

  const first = await instagramSource("@acme.tools", opts);
  assert.deepEqual(calls.filter((c) => c.includes("api.apify.com")).length, 1);
  assert.equal(calls.some((c) => c.includes("evil.example")), false);
  assert.deepEqual([first.social.via, first.social.from_cache, first.social.specimen, first.social.pictures, first.logos.length], ["apify", false, false, 1, 1]);
  assert.deepEqual(first.social.posts.map((p) => p.thumb), [1, null, null]);
  assert.equal(first.name, "@acme.tools on Instagram");
  assert.match(first.labels[0].note, /^Read from the public Instagram profile through Apify: the bio and the latest 3 posts, 1 of them with its picture\./);

  // the same name again: not paid for twice, and Instagram's servers are not asked again either
  const before = calls.length;
  const second = await instagramSource("https://www.instagram.com/acme.tools/", opts);
  assert.equal(calls.length, before);
  assert.deepEqual([second.social.from_cache, second.social.pictures, second.pngs.length, second.logos.length, second.sha256 === first.sha256], [true, 1, 1, 1, true]);
  // what is kept holds no signed link
  const kept = await readCachedProfile("acme.tools");
  assert.ok(kept && kept !== "missing");
  assert.equal(JSON.stringify(kept.profile).includes("cdninstagram"), false);
  // after seven days it is fetched again
  assert.equal(await readCachedProfile("acme.tools", Date.now() + 8 * 24 * 60 * 60 * 1000), null);
});

test("live: a name Instagram does not have is remembered for an hour, because Apify charges for that answer too", async () => {
  let runs = 0;
  const fetchImpl = (async () => {
    runs++;
    return new Response(JSON.stringify([{ username: "no.such.name", error: "not_found", errorDescription: "Profile does not exist" }]), { status: 201, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const opts = { mock: false, apiKey: "apify_api_TEST", fetchImpl, retryDelayMs: 0 };
  await assert.rejects(instagramSource("no.such.name", opts), (err: unknown) => err instanceof SocialImportError && err.code === "PROFILE_NOT_FOUND");
  await assert.rejects(instagramSource("no.such.name", opts), (err: unknown) => err instanceof SocialImportError && err.code === "PROFILE_NOT_FOUND");
  assert.equal(runs, 1);
  assert.equal(await readCachedProfile("no.such.name"), "missing");
  assert.equal(await readCachedProfile("no.such.name", Date.now() + 2 * 60 * 60 * 1000), null);
  // "no_items" (the actor's word for empty or private data) is said like a missing profile, but not remembered
  let empty = 0;
  const noItems = (async () => (empty++, new Response(JSON.stringify([{ error: "no_items", errorDescription: "Empty or private data for provided input" }]), { status: 201 }))) as typeof fetch;
  await assert.rejects(instagramSource("acme.noitems", { ...opts, fetchImpl: noItems }), (err: unknown) => err instanceof SocialImportError && err.code === "PROFILE_NOT_FOUND");
  assert.equal(await readCachedProfile("acme.noitems"), null);
  // other failures are not remembered: a refused key can be fixed and tried again at once
  let refused = 0;
  const bad = (async () => (refused++, new Response(JSON.stringify({ error: { type: "invalid-token", message: "…" } }), { status: 401 }))) as typeof fetch;
  await assert.rejects(instagramSource("acme.other", { ...opts, fetchImpl: bad }));
  await assert.rejects(instagramSource("acme.other", { ...opts, fetchImpl: bad }));
  assert.equal(refused, 2);
});

// ------------------------------------------------------------------------------- into a session, as the routes do it

test("POST /api/upload { instagram }: the specimen comes in as a source of kind social, with thumbnails, evidence and a plain report", async () => {
  const s = await onCard2();
  const res = await uploadRoute(post({ sessionId: s.id, instagram: "@northwindlabs.specimen" }));
  assert.equal(res.status, 200);
  const r = (await res.json()) as EngineResult;
  assert.equal(r.session.files.length, 1);
  const f = r.session.files[0];
  assert.deepEqual([f.kind, f.name, f.url, f.pages, f.thumbs.length, f.guide_text], ["social", "@northwindlabs.specimen on Instagram (specimen)", "https://www.instagram.com/northwindlabs.specimen/", 4, 4, "social"]);
  assert.deepEqual(f.stats, { colors: 2, fonts: 0, declared: 0 });
  assert.equal(f.social?.handle, SPECIMEN);
  assert.equal(f.social?.site_match, "match");
  assert.equal(f.logo, undefined); // no vision model answered in this test, and code alone never takes a profile picture for the logo
  // the pictures are stored with the session, as PNG, and served like every other thumbnail
  for (const t of f.thumbs) assert.deepEqual([...(await readUpload(s.id, t)).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.equal((await loadMeasurement(s.id, f.id))?.source, "social");
  // evidence and first values
  assert.equal(r.session.evidence.length, 3);
  assert.ok(r.session.evidence.every((e) => e.source_ref === f.id && e.approx && e.authority === 0.2));
  assert.deepEqual(r.session.tokens.map((t) => t.value).sort(), ["#004E89", "#FF6B35"]);
  // no rule comes from a caption, and nothing enters the voice without the owner
  assert.deepEqual(r.session.rules, []);
  assert.equal(r.session.voice, undefined);
  // a profile is not a document of the plan: "Social media post" is not ticked off by it
  assert.deepEqual(r.session.plan.find((p) => p.id === "social-post")?.covered_by, []);
  // the guide says what it took and how little it weighs
  assert.match(r.say[0], /^Thanks\. @northwindlabs\.specimen on Instagram \(specimen\) is in\. I read the bio and the latest 4 posts of an example profile\. In 4 pictures I counted 2 flat colours: approximate, and weighted at half of a document\. Typefaces can't be read from pictures\. The bio and captions are read for your voice only; nothing in them counts as a rule\. Its bio links to your website, so I take it to be your account\.$/);
  assert.equal(r.session.step, "plan"); // card 2 is left like after any other source
  // saved: a reload shows the same
  const saved = (await loadSession(s.id))!;
  assert.equal(saved.files[0].social?.posts.length, 4);

  // the brand file lists it as what it is
  const brand = (await buildMasterBrand(saved)) as unknown as { onboarding: { sources: { name: string; kind: string; labelled_as: string }[]; field_status: Record<string, string> } };
  assert.deepEqual(brand.onboarding.sources.map((x) => [x.kind, x.labelled_as]), [["social", "social-profile"]]);

  // asked for again: not read (or paid for) a second time
  const again = (await (await uploadRoute(post({ sessionId: s.id, instagram: "northwindlabs.specimen" }))).json()) as EngineResult;
  assert.equal(again.session.files.length, 1);
  assert.match(said(again), /^I already have @northwindlabs\.specimen on Instagram \(specimen\)\.$/);
});

test("the list of card 2 reads a profile like a page: one request per address, then the closing request", async () => {
  const s = await onCard2();
  const url = "https://www.instagram.com/northwindlabs.specimen/";
  const one = (await (await uploadRoute(post({ sessionId: s.id, urls: [url], more: true }))).json()) as EngineResult;
  assert.deepEqual(one.pages, [{ input: url, state: "read", url, name: "@northwindlabs.specimen on Instagram (specimen)" }]);
  assert.deepEqual(one.say, []); // nothing is said before the closing request
  const closing = await ingestUrls((await loadSession(s.id))!, [], { earlier: [url] });
  assert.match(closing.say[0], /^I read @northwindlabs\.specimen on Instagram \(specimen\)\. I read the bio and the latest 4 posts of an example profile\./);
  assert.equal(closing.session.files.length, 1);
  assert.equal(closing.session.evidence.length, 3);
  // The profile was compared in its own request already: if the closing request never comes (a reload while the
  // list is being read), its colours still count, and the end does not say "found no colour I can use".
  assert.deepEqual([one.session.evidence.length, one.session.tokens.length], [3, 2]);
  assert.equal((await loadSession(s.id))!.tokens.length, 2);
  // a second click on the same row
  const twice = (await (await uploadRoute(post({ sessionId: s.id, urls: [url], more: true }))).json()) as EngineResult;
  assert.deepEqual(twice.pages?.map((p) => p.state), ["have"]);
});

test("no key and no recording: the row says exactly what to do, and the way on stays open", async () => {
  const saved = process.env.APIFY_MOCK;
  delete process.env.APIFY_MOCK; // as on a laptop where the owner has not added the key yet
  try {
    const s = await onCard2();
    const url = "https://www.instagram.com/some.real.company/";
    const r = (await (await uploadRoute(post({ sessionId: s.id, urls: [url], more: true }))).json()) as EngineResult;
    assert.deepEqual(r.pages, [{ input: url, state: "failed", reason: SOCIAL_ERROR_MESSAGES.NOT_CONFIGURED }]);
    assert.equal(r.session.files.length, 0);
    // said to the guide instead of typed into the list
    const heard = await hear((await loadSession(s.id))!, "our Instagram is @some.real.company", "text");
    assert.equal(said(heard), `I couldn't read @some.real.company on Instagram. ${SOCIAL_ERROR_MESSAGES.NOT_CONFIGURED} Try another address or drop in a file. Or say “continue” and I go on without files.`);
    assert.equal(heard.session.step, "upload");
    // the closing request of a click in which only the profile was asked for
    const closing = await ingestUrls((await loadSession(s.id))!, [url]);
    assert.match(said(closing), /^I couldn't read that profile\. instagram\.com\/some\.real\.company: Reading Instagram is not switched on/);
    // and "continue" still leads on
    const on = await hear((await loadSession(s.id))!, "continue", "text");
    assert.equal(on.session.step, "plan");
  } finally {
    if (saved !== undefined) process.env.APIFY_MOCK = saved;
  }
});

test("the API refuses what is not a profile name, and a played failure reads as a sentence", async () => {
  const s = await onCard2();
  const bad = await uploadRoute(post({ sessionId: s.id, instagram: "https://www.instagram.com/p/DQabc12345/" }));
  assert.equal(bad.status, 400);
  assert.match(((await bad.json()) as { error: string }).error, /profile name such as @yourcompany/);
  for (const [name, code] of [["private.specimen", "PRIVATE_PROFILE"], ["notfound.specimen", "PROFILE_NOT_FOUND"], ["nocredits.specimen", "NO_CREDITS"], ["badkey.specimen", "KEY_REFUSED"], ["timeout.specimen", "TIMEOUT"]] as const) {
    const r = await ingestUrl((await loadSession(s.id))!, `https://www.instagram.com/${name}/`);
    assert.ok(said(r).startsWith(`I couldn't read @${name} on Instagram. ${SOCIAL_ERROR_MESSAGES[code]}`), name);
    assert.equal(r.session.files.length, 0);
  }
});

test("“our Instagram is @name”, said to the guide on card 2, reads the profile", async () => {
  const s = await onCard2();
  const r = await hear(s, "our Instagram is @northwindlabs.specimen", "voice");
  assert.equal(r.session.files[0]?.kind, "social");
  assert.match(r.say[0], /^Thanks\. @northwindlabs\.specimen on Instagram \(specimen\) is in\./);
});

test("a profile picture is a logo candidate that “looks right” never confirms, and every other mark ranks before it", async () => {
  const s = await onCard2();
  const r = await ingestUrl(s, `@${SPECIMEN}`);
  const profile = r.session.files[0];
  // as if the vision model had taken the profile picture for the logo, and a document carried a mark too
  profile.logo = { image: `${profile.id}-logo.png`, has_svg: false, how: "profile picture on Instagram", picked_by: "model", confidence: 0.9, candidates: 1 };
  const doc: SourceFile = { id: "f_doc", name: "offer.pdf", kind: "pdf", bytes: 1, sha256: "d", pages: 1, uploaded_at: "", thumbs: [], labels: [{ page: 1, doc_type: "offer", doc_type_label: "Offer", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 }, logo: { image: "f_doc-logo.png", has_svg: false, how: "repeats top left on 2 of 2 pages", picked_by: "code", confidence: 0.6, candidates: 2 } };
  r.session.files.push(doc);
  const confirmed = await confirmLooksRight(r.session);
  assert.equal(confirmed.session.files.find((f) => f.id === "f_doc")?.logo?.confirmed, true);
  assert.equal(confirmed.session.files.find((f) => f.kind === "social")?.logo?.confirmed, undefined);
  assert.equal(chooseLogos(confirmed.session.files).on_light?.file_id, "f_doc");
  // alone, the profile picture is still offered, as a candidate
  assert.equal(chooseLogos([profile]).on_light?.file_id, profile.id);
});

test("live: an empty or cut-off answer is “try again”, not “no such profile”, and the next request reaches Apify", async () => {
  const rec = (await recording(SPECIMEN))!;
  const item = { ...rec.raw, username: "acme.retry", latestPosts: [] };
  const answers = ["[]", '[{"username": "acme.re', JSON.stringify([item])];
  let runs = 0;
  const fetchImpl = (async (url: string | URL | Request) => {
    if (!String(url).startsWith("https://api.apify.com/")) return new Response("gone", { status: 403 });
    return new Response(answers[runs++], { status: 201, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const opts = { mock: false, apiKey: "apify_api_TEST", fetchImpl, retryDelayMs: 0 };
  for (const _ of [1, 2]) {
    await assert.rejects(instagramSource("acme.retry", opts), (err: unknown) => err instanceof SocialImportError && err.code === "UNKNOWN");
    assert.equal(await readCachedProfile("acme.retry"), null);
  }
  // the third run returns the profile: it is asked for and read
  assert.equal((await instagramSource("acme.retry", opts)).social.handle, "acme.retry");
  assert.equal(runs, 3);
});

test("an empty profile is refused and nothing is written to the cache", async () => {
  const fetchImpl = (async () =>
    new Response(JSON.stringify([{ username: "telli.ai", fullName: "Telli", biography: null, followersCount: 0, latestPosts: [] }]), { status: 201, headers: { "Content-Type": "application/json" } })) as typeof fetch;
  const opts = { mock: false, apiKey: "apify_api_TEST", fetchImpl, retryDelayMs: 0 };
  await assert.rejects(instagramSource("telli.ai", opts), (err: unknown) => err instanceof SocialImportError && err.code === "EMPTY_PROFILE");
  assert.equal(await readCachedProfile("telli.ai"), null);
});

// ------------------------------------------------------------------------------- post colours never outrank a document

/** A one-page A4 offer as it is measured: a band 60 pt high across the page and a 24 pt headline in the brand colour, body text in ink. */
const offer = (color: string, declared: { value: string; label: string; role_hint: string }[] = []) => ({
  file: { id: "f_doc", name: "offer.pdf", kind: "pdf", bytes: 1, sha256: "d", pages: 1, uploaded_at: "", thumbs: [], labels: [{ page: 1, doc_type: "offer", doc_type_label: "Offer", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 } } as SourceFile,
  m: {
    pages: 1, page_area: [595 * 842], body_size: 10,
    runs: [
      { page: 1, family: "Inter", raw_font: "Inter", style: "Bold", serif: false, size: 24, color, chars: 20, sample: "Offer 2026-114" },
      { page: 1, family: "Inter", raw_font: "Inter", style: "Regular", serif: false, size: 10, color: "#1A1A1A", chars: 900, sample: "Dear Ms Example" },
    ],
    fills: [{ page: 1, color, area: 595 * 60, thin: false }],
    declared: declared.map((d) => ({ page: 1, kind: "color" as const, ...d })), text: ["Offer"], source: "pdf" as const,
  },
});
const none = { tokens: [], questions: [] };
const value = (tokens: { path: string; value: string }[], path: string) => tokens.find((t) => t.path === path)?.value;

test("a document's brand colour keeps its role next to a profile, in either order, and a post's ground is not the page", async () => {
  const s = await instagramSource(SPECIMEN);
  const ig = { file: asFile(s), m: s.measurement };
  const doc = offer("#0A7D3B");
  assert.equal(value(analyze([doc], none).tokens, "color.primary"), "#0A7D3B");
  for (const files of [[doc, ig], [ig, doc]]) {
    const { tokens, questions } = analyze(files, none);
    // the green covers a few percent of a page, the post colours most of a picture: the document still leads
    assert.deepEqual(tokens.filter((t) => t.$type === "color").map((t) => [t.path, t.value, t.status]), [
      ["color.primary", "#0A7D3B", "derived"],
      ["color.accent", "#FF6B35", "derived"],
      ["color.secondary", "#004E89", "derived"],
      ["color.text", "#1A1A1A", "derived"],
    ]);
    // the offer is on white paper: the cream ground of the posts is not its background
    assert.equal(value(tokens, "color.background"), undefined);
    assert.equal(questions.length, 0);
  }
  // also where the document shows very little of its colour: it is not a stray value because posts are large
  const thin = offer("#0A7D3B");
  thin.m.runs = thin.m.runs.slice(1);
  thin.m.fills = [{ page: 1, color: "#0A7D3B", area: 595 * 8, thin: false }];
  const small = analyze([thin, ig], none).tokens;
  assert.deepEqual([value(small, "color.primary"), small.some((t) => t.status === "accident")], ["#0A7D3B", false]);
});

test("the exact value of a document stands, not the approximate one of a post picture, whichever was read first", async () => {
  const s = await instagramSource(SPECIMEN);
  // as a JPEG gives it: close to the brand colour, not on it
  const jpeg = { ...s.measurement, pixels: s.measurement.pixels!.map((p) => (p.color === "#FF6B35" ? { ...p, color: "#FD6D38" } : p)) };
  for (const files of [[{ file: asFile(s), m: jpeg }, offer("#FF6B35")], [offer("#FF6B35"), { file: asFile(s), m: jpeg }]]) {
    const { tokens } = analyze(files, none);
    assert.equal(value(tokens, "color.primary"), "#FF6B35");
    assert.equal(tokens.some((t) => t.value === "#FD6D38"), false);
  }
});

test("a post colour never stands against a document's colour: no question, also where a value is declared in writing", async () => {
  const s = await instagramSource(SPECIMEN);
  const ig = { file: asFile(s), m: s.measurement };
  // the same hue family, the post colour with the larger weight: the document's value leads and nothing is asked
  const near = analyze([ig, offer("#E8590C")], none);
  assert.equal(value(near.tokens, "color.primary"), "#E8590C");
  assert.equal(near.tokens.find((t) => t.path === "color.primary")?.status, "derived");
  assert.deepEqual(near.questions, []);
  // the post colour is still there as support, with its share
  assert.deepEqual(near.tokens.find((t) => t.path === "color.primary")?.score_breakdown.map((c) => c.value).sort(), ["#E8590C", "#FF6B35"]);

  // declared in writing and used: blues and oranges of the posts sit in the same families and change nothing
  const guide = offer("#004FE1", [{ value: "#004FE1", label: "Hero blue (primary)", role_hint: "primary" }, { value: "#FF480B", label: "Signal orange (accent)", role_hint: "accent" }]);
  const alone = analyze([guide], none);
  const withProfile = analyze([guide, ig], alone);
  assert.deepEqual(withProfile.questions, []);
  assert.deepEqual(withProfile.tokens.filter((t) => /^color\.(primary|accent)$/.test(t.path)).map((t) => [t.path, t.value, t.status]), [["color.primary", "#004FE1", "derived"], ["color.accent", "#FF480B", "derived"]]);
});

// ------------------------------------------------------------------------------- what the files call such a value

test("a colour seen only in post pictures is not exported as “measured”: the brand file and the design systems say where it comes from", async () => {
  const s = await onCard2();
  const r = await ingestUrl(s, `@${SPECIMEN}`);
  const brand = (await buildMasterBrand(r.session)) as unknown as { onboarding: { field_status: Record<string, string>; palette: { token: string; status: string }[] } };
  const fs = brand.onboarding.field_status;
  assert.deepEqual([fs["visuals.colors.primary"], fs["visuals.colors.accent"], fs["visuals.colors.background"]], ["social_profile", "social_profile", "not_found"]); // the near-white paper is no brand colour
  assert.deepEqual(brand.onboarding.palette.map((p) => p.status), ["social_profile", "social_profile"]);
  // v2 has a place for it: measured, to be confirmed, with a note; never "without a status"
  const v2 = JSON.stringify(await buildMasterBrandV2(r.session));
  assert.match(v2, /Counted in the pictures of an Instagram profile: approximate\./);
  assert.doesNotMatch(v2, /v1 gave this value without a status/);
  // card 6 and the design-system files
  const ds = (await buildDesignSystems(r.session)).documents.offer;
  assert.deepEqual([ds.colors.primary.status, ds.colors.accent.status], ["social_only", "social_only"]);

  // the same colour in a document as well: now it is measured
  const doc = offer("#FF6B35");
  r.session.files.push(doc.file);
  await saveUpload(r.session.id, `${doc.file.id}.measure.json`, JSON.stringify(doc.m));
  await reanalyze(r.session);
  const both = (await buildMasterBrand(r.session)) as unknown as { onboarding: { field_status: Record<string, string> } };
  assert.equal(both.onboarding.field_status["visuals.colors.primary"], "measured");
  assert.equal((await buildDesignSystems(r.session)).documents.offer.colors.primary.status, "measured");
});

test("the brand file says how and when a profile was read, and what it gave to the voice", async () => {
  const s = await onCard2();
  const r = await ingestUrl(s, `@${SPECIMEN}`);
  const brand = (await buildMasterBrand(r.session)) as unknown as { onboarding: { social: Record<string, unknown>[] } };
  const so = brand.onboarding.social[0];
  assert.equal(so.read_via, "recording");
  assert.equal(typeof so.fetched_at, "string");
  assert.equal(typeof so.from_cache, "boolean");
  assert.equal(typeof (so.voice_material as { words: number }).words, "number");
  assert.match(String(so.weight_note), /unconfirmed/);
  for (const k of ["network", "handle", "posts_read", "specimen"]) assert.ok(k in so, k);
});

test("master_brand v2 lists logos in v1's order: a profile picture comes after the mark of a document", async () => {
  const s = await onCard2();
  const r = await ingestUrl(s, `@${SPECIMEN}`);
  const profile = r.session.files[0];
  profile.logo = { image: `${profile.id}-logo.png`, has_svg: false, how: "profile picture on Instagram", picked_by: "model", confidence: 0.5, tone: "dark", candidates: 1 };
  const doc: SourceFile = { ...offer("#FF6B35").file, logo: { image: "f_doc-logo.png", has_svg: false, how: "repeats top left on 2 of 2 pages", picked_by: "model", confidence: 0.9, tone: "dark", candidates: 2 } };
  r.session.files.push(doc);
  const v1 = (await buildMasterBrand(r.session)) as unknown as { visuals: { assets: { logo_light: string } } };
  assert.match(v1.visuals.assets.logo_light, /f_doc-logo\.png$/);
  const v2 = (await buildMasterBrandV2(r.session)) as unknown as { assets: { logos: { id: string; url: string }[] } };
  assert.deepEqual(v2.assets.logos.map((l) => [l.id, /f_doc-logo\.png$/.test(l.url)]), [["logo-1", true], ["logo-2", false]]);
});

// ------------------------------------------------------------------------------- read without a click

const sitePage = (): SourceFile => ({
  id: "f_home", name: "northwind-labs.example", kind: "web", url: "https://northwind-labs.example/", bytes: 0, sha256: "home", pages: 1, uploaded_at: "", thumbs: [],
  labels: [{ page: 1, doc_type: "website", doc_type_label: "Website", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 },
});

test("the profile the company's own website links to is read without a click, once", async () => {
  const s = await onCard2({ files: [sitePage()], social_links: [{ network: "instagram", handle: SPECIMEN, from: "northwind-labs.example" }] });
  const r = await ingestUrls(s, [], { earlier: ["https://northwind-labs.example/"] });
  const profiles = r.session.files.filter((f) => f.kind === "social");
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].social?.handle, SPECIMEN);
  assert.match(said(r), /Your website links to @northwindlabs\.specimen on Instagram, so I read that too\./);
  assert.deepEqual(r.session.social_tried, [SPECIMEN]);
  // the next source does not read it a second time
  const again = await ingestUrls((await loadSession(s.id))!, [], { earlier: ["https://northwind-labs.example/"] });
  assert.equal(again.session.files.filter((f) => f.kind === "social").length, 1);
});

test("a profile only a search found, or one this server cannot read, is not read on its own", async () => {
  // found by the web research under the company's name: it stays a proposal to check
  const found = company("https://northwind-labs.example");
  found.research.sources = [{ title: "Northwind Labs", url: `https://www.instagram.com/northwindlabs/`, snippet: "" }] as typeof found.research.sources;
  const a = await ingestUrls(await onCard2({ files: [sitePage()], company: found }), [], { earlier: ["https://northwind-labs.example/"] });
  assert.equal(a.session.files.filter((f) => f.kind === "social").length, 0);
  // linked from the site, but no key and no recording of that name: nothing is tried, so a key added later still reads it
  const b = await ingestUrls(await onCard2({ files: [sitePage()], social_links: [{ network: "instagram", handle: "northwindlabs", from: "northwind-labs.example" }] }), [], { earlier: ["https://northwind-labs.example/"] });
  assert.equal(b.session.files.filter((f) => f.kind === "social").length, 0);
  assert.equal(b.session.social_tried, undefined);
});

test("the next sure profile is tried when the first cannot be read, each name once", async () => {
  const s = await onCard2({
    files: [sitePage()],
    social_links: [
      { network: "instagram", handle: "notfound.specimen", from: "northwind-labs.example" },
      { network: "instagram", handle: SPECIMEN, from: "northwind-labs.example" },
    ],
  });
  const r = await ingestUrls(s, [], { earlier: ["https://northwind-labs.example/"] });
  assert.equal(r.session.files.filter((f) => f.kind === "social")[0]?.social?.handle, SPECIMEN);
  assert.deepEqual(r.session.social_tried, ["notfound.specimen", SPECIMEN]);
  assert.match(said(r), /Your website links to @northwindlabs\.specimen on Instagram, so I read that too\./);
  assert.doesNotMatch(said(r), /could not read it/);
});

test("when no linked profile can be read, the guide says so in one sentence", async () => {
  const s = await onCard2({ files: [sitePage()], social_links: [{ network: "instagram", handle: "notfound.specimen", from: "northwind-labs.example" }] });
  const r = await ingestUrls(s, [], { earlier: ["https://northwind-labs.example/"] });
  assert.equal(r.session.files.filter((f) => f.kind === "social").length, 0);
  assert.match(said(r), /Your website links to @notfound\.specimen on Instagram, but I could not read it: Instagram has no public profile with that name\. Check the spelling\. You can add it again in card 2\./);
  assert.deepEqual(r.session.social_tried, ["notfound.specimen"]);
  const again = await ingestUrls((await loadSession(s.id))!, [], { earlier: ["https://northwind-labs.example/"] });
  assert.doesNotMatch(said(again), /could not read it/);
});

// ------------------------------------------------------------------------------- paper and shadow, photos

test("near-white and near-black tones from a picture are dropped: paper and shadow, not brand colours", () => {
  const p = normalizeProfile({ username: "acme.tools", biography: "Tools." }, { via: "apify", specimen: false, fetchedAt: "2026-11-28T10:00:00.000Z" });
  const png = new Uint8Array([1]);
  const post = (colors: { color: string; share: number }[]) => ({ post: 0, png, colors });
  const m = profileToMeasurement(p, { avatar: null, posts: [post([{ color: "#FFFDF9", share: 0.6 }, { color: "#FF6B35", share: 0.3 }, { color: "#0A0A0A", share: 0.1 }]), post([{ color: "#FFFFFF", share: 0.9 }])] } as never);
  assert.deepEqual(m.pixels?.map((x) => x.color), ["#FF6B35"]);
  const onlyPaper = profileToMeasurement(p, { avatar: null, posts: [post([{ color: "#FAFAFA", share: 0.9 }, { color: "#000000", share: 0.1 }])] } as never);
  assert.equal(onlyPaper.pixels, undefined);
});

test("profileLine says plainly when the pictures are photos without flat brand colours", () => {
  const social = { posts: [{}, {}], pictures: 2, words: { captions: 2, words: 10 }, site_match: "none", via: "apify", specimen: false } as never;
  const photos = profileLine({ social, stats: { colors: 0, fonts: 0, declared: 0 } } as never);
  assert.match(photos, /2 pictures are photos without flat brand colours/);
  assert.doesNotMatch(photos, /I counted/);
  assert.match(profileLine({ social, stats: { colors: 2, fonts: 0, declared: 0 } } as never), /I counted 2 flat colours/);
});
