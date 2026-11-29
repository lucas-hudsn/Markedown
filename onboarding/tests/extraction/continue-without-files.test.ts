// Card 2 must always have a way on: with no file at all, with only what the guide read on the website, when
// an example set's files are not on this laptop, when every page failed to read. And the end of such a session
// must say what was not measured instead of "your brand file is ready, with a design system for each".
// The engine runs as the API routes call it; no model answers (fetch throws in tests) and no page is opened.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { POST as continueRoute } from "@/app/api/continue/route";
import { POST as uploadRoute } from "@/app/api/upload/route";
import { config } from "@/lib/config";
import { buildDesignSystems } from "@/lib/design-system";
import { chSyncBrandOutputs } from "@/lib/clickhouse";
import { answer, confirmLooksRight, continueFromUpload, hear, ingest, ingestExample, ingestUrls, listExampleSets, meansGoOn, stepAfterCompany, unpark, updatePlan } from "@/lib/engine";
import { buildMasterBrand } from "@/lib/master-brand";
import { measurePdf } from "@/lib/measure";
import { buildProfile } from "@/lib/profile";
import { createSession, loadSession, saveSession, saveUpload } from "@/lib/store";
import type { EngineResult, PlanItem, Question, Session, SourceFile, Token } from "@/lib/types";

// ------------------------------------------------------------------------------- small builders

const company = (name = "Nordlicht Kaffeerösterei"): Session["company"] => ({
  name, summary: "A small coffee roastery.", sector: "Food and beverage", family: "Coffee", category: "Coffee roaster", confidence: 0.8, reason: "",
  research: { provider: "tavily", mode: "unavailable", sources: [] },
});
const item = (id: string, label: string, selected = true): PlanItem => ({ id, label, why: "", origin: "core", selected, asked: false, covered_by: [] });
const plan = () => [item("offer", "Offer / quote"), item("invoice", "Invoice"), item("business-letter", "Business letter"), item("presentation", "Presentation", false)];
const webFile = (id: string, url: string): SourceFile => ({
  id, name: url.replace(/^https?:\/\/(www\.)?/, ""), kind: "web", url, bytes: 100, sha256: `sha-${id}`, pages: 1, uploaded_at: "2026-11-28T10:00:00.000Z", thumbs: [],
  labels: [{ page: 1, doc_type: "website", doc_type_label: "Website", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 }, found_by_guide: true,
});
/** A session as the company step leaves it for a company with no example set: on card 2, plan drafted, nothing read. */
const onCard2 = async (patch: Partial<Session> = {}): Promise<Session> => {
  const s: Session = { ...createSession(), step: "upload", company: company(), plan: plan(), ...patch };
  await saveSession(s);
  return s;
};
const said = (r: EngineResult) => r.say.join(" ");
const post = (body: unknown) => new Request("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
/** The brand file with its onboarding extension (buildMasterBrand's type also covers the strict form without it). */
type BrandFile = {
  identity: { name: string | null };
  visuals: { colors: Record<string, string | null>; typography: { heading_font: string | null; body_font: string | null } };
  onboarding: { nothing_measured: string | null; field_status: Record<string, string>; sources: unknown[]; document_plan: { id: string }[] };
};
const build = async (s: Session) => (await buildMasterBrand(s)) as unknown as BrandFile;
const specimen = () => fs.readFile(path.join(config.projectDir, "data", "examples", "example-document.pdf")).then((b) => new Uint8Array(b));

// ------------------------------------------------------------------------------- the words

test("the guide takes many wordings of “I have nothing more” as the wish to go on, and other sentences not", () => {
  for (const yes of ["skip", "finish", "I'm done", "that's all", "that’s all", "that is everything", "I have no files", "no documents, sorry", "I don't have any", "I don’t have a brand guide", "we haven't got anything", "nothing", "continue without", "continue without files", "go on", "let's move on", "next", "none"])
    assert.ok(meansGoOn(yes), yes);
  for (const yes of ["ok continue", "please continue", "Next.", "I have nothing else", "let's go on without files", "can I skip this?", "I do not have any", "I have not got a brand guide", "not now, skip", "I don’t have any documents, can we go on?"])
    assert.ok(meansGoOn(yes), yes);
  for (const no of ["what can I upload?", "where do I find the PDF", "hello", "our brand is blue", "wait a moment"]) assert.ok(!meansGoOn(no), no);
  // the microphone stays on while the owner collects files: the opposite, a question, or a word in passing is not "go on"
  for (const no of [
    "I'm not done yet", "wait, don't continue yet", "what happens next?", "nothing happens when I drop the file", "the next file is our offer", "no files yet, give me a second",
    "Wait, I am not done yet, one moment", "Can I upload nothing but a logo?", "I'm not finished", "hold on, not yet", "is it done?",
  ])
    assert.ok(!meansGoOn(no), no);
});

test("a sentence that says the opposite of “go on” keeps the session on card 2", async () => {
  for (const words of ["the next file is our offer", "Wait, I am not done yet, one moment", "what happens next?"]) {
    const s = await onCard2();
    const r = await hear(s, words, "voice");
    assert.equal(r.session.step, "upload", words);
    assert.equal(r.session.sources_done, undefined, words);
    assert.doesNotMatch(said(r), /without files\. I have nothing to measure/, words);
  }
});

// ------------------------------------------------------------------------------- a new company with no files

test("continue without files: on to the document plan, said plainly, and kept after a reload", async () => {
  const s = await onCard2();
  const r = await continueFromUpload(s);
  assert.equal(r.session.step, "plan");
  assert.equal(r.session.sources_done, true);
  assert.equal(r.session.plan_confirmed, false);
  assert.match(r.say[0], /^OK, without files\. I have nothing to measure yet, so your brand file will say “not found yet” for colours, typefaces and logo\. You can add a file or a web page at any time\.$/);
  assert.match(r.say[1], /documents you need/); // the plan question follows
  const saved = (await loadSession(s.id))!;
  assert.deepEqual([saved.step, saved.sources_done], ["plan", true]);
  assert.equal(saved.transcript.filter((t) => t.who === "guide").length, 2);
});

test("typed or spoken, the same thing happens: every wording leaves card 2, also with a curly apostrophe", async () => {
  for (const words of ["I have no files", "skip", "finish", "continue without files", "that’s all", "I don’t have any documents, can we go on?"]) {
    const s = await onCard2();
    const r = await hear(s, words, "text");
    assert.equal(r.session.step, "plan", words);
    assert.match(said(r), /OK, without files/, words);
    assert.equal((await loadSession(s.id))!.step, "plan", `${words}: saved`);
  }
});

test("a sentence the guide does not understand on card 2 gets an answer that names the way on, and is saved", async () => {
  const s = await onCard2();
  const r = await hear(s, "what should I do now?", "text");
  assert.equal(r.session.step, "upload");
  assert.match(said(r), /If you have nothing at hand, say “continue” and I go on without files\./);
  const saved = (await loadSession(s.id))!;
  assert.deepEqual(saved.transcript.map((t) => t.who), ["user", "guide"]);
});

test("zero files to the end: the plan can be confirmed, and the end says what was not measured", async () => {
  const s = await onCard2();
  await continueFromUpload(s);
  const r = await updatePlan(s, { confirm: true });
  assert.equal(r.session.step, "done");
  assert.equal(r.session.plan_confirmed, true);
  const end = said(r);
  assert.match(end, /Good, 3 document types on the plan\./);
  assert.match(end, /I have measured nothing yet\. Your brand file holds your company, your sector and the 3 document types on your plan; colours, typefaces and logo are marked not found yet\. Add a file or a web page at any time and they fill in\./);
  assert.doesNotMatch(end, /ready to download|design system for each|rules are confirmed/);
  assert.equal((await loadSession(s.id))!.transcript.at(-1)!.text, r.say.at(-1)); // the guide's last line is saved with the step
  // saying "finish" again at the end repeats that, it does not pretend
  assert.match(said(await hear(s, "finish", "text")), /I have measured nothing yet/);
});

test("the brand file of a session without sources states that nothing was measured; the exports do not crash", async () => {
  const s = await onCard2();
  await continueFromUpload(s);
  await updatePlan(s, { confirm: true });
  const brand = await build(s);
  assert.match(brand.onboarding.nothing_measured!, /^No file and no web page was measured\..*Add a file or a web page/);
  assert.deepEqual(Object.values(brand.visuals.colors).filter(Boolean), []);
  assert.deepEqual([brand.visuals.typography.heading_font, brand.visuals.typography.body_font], [null, null]);
  const status = brand.onboarding.field_status;
  for (const field of ["visuals.colors.primary", "visuals.typography.heading_font", "visuals.typography.body_font", "visuals.assets.logo_light"]) assert.equal(status[field], "not_found", field);
  assert.deepEqual(Object.entries(status).filter(([field, s]) => field.startsWith("visuals.colors.") && s !== "not_found"), []);
  assert.deepEqual(brand.onboarding.sources, []);
  assert.deepEqual(brand.onboarding.document_plan.map((p) => p.id), ["offer", "invoice", "business-letter"]);
  assert.equal(brand.identity.name, "Nordlicht Kaffeerösterei");
  // the other two exports build too: none is "ready", because none has a measured colour or typeface
  const systems = await buildDesignSystems(s);
  assert.equal(systems.index.documents.filter((d: { ready: boolean }) => d.ready).length, 0);
  assert.deepEqual(buildProfile(s).sources, []);
});

test("POST /api/continue: the button's route. An unknown session is a 404", async () => {
  const s = await onCard2();
  const res = await continueRoute(post({ sessionId: s.id }));
  assert.equal(res.status, 200);
  const body = (await res.json()) as EngineResult;
  assert.equal(body.session.step, "plan");
  assert.match(body.say[0], /OK, without files/);
  assert.equal((await continueRoute(post({ sessionId: "0000000000000000" }))).status, 404);
  assert.equal((await continueRoute(post({}))).status, 404);
});

// ------------------------------------------------------------------------------- only what the guide read

test("with only the pages the guide read, continue goes on with those and says so", async () => {
  const s = await onCard2({ files: [webFile("f_1", "https://www.nordlicht.example/"), webFile("f_2", "https://www.nordlicht.example/brand")] });
  const r = await continueFromUpload(s);
  assert.equal(r.session.step, "plan");
  assert.match(r.say[0], /^OK, I go on with what I read on your website: 2 sources\. You can add files at any time\.$/);
});

test("where a session stands after a company lookup: card 2 first, unless the owner has been there", () => {
  const guideRead = webFile("f_1", "https://x.example/");
  const own = { ...webFile("f_2", "https://x.example/brand"), found_by_guide: undefined };
  assert.equal(stepAfterCompany({ files: [] }), "upload");
  assert.equal(stepAfterCompany({ files: [guideRead] }), "upload");
  assert.equal(stepAfterCompany({ files: [guideRead, own] }), "plan");
  // "Reclassify" after going on without files must not throw the owner back to card 2
  assert.equal(stepAfterCompany({ files: [], sources_done: true }), "plan");
  assert.equal(stepAfterCompany({ files: [guideRead], sources_done: true }), "plan");
});

// ------------------------------------------------------------------------------- every page failed to read

test("a batch of addresses that all fail: each gets its reason, the reply names the next step and is saved", async () => {
  const s = await onCard2();
  const r = await ingestUrls(s, ["not a url", "http://localhost:3111/brand"]);
  assert.deepEqual(r.pages, [
    { input: "not a url", state: "failed", reason: "That is not a web address." },
    { input: "http://localhost:3111/brand", state: "failed", reason: "Only public http(s) pages can be read." },
  ]);
  assert.equal(r.session.step, "upload");
  assert.match(said(r), /^I couldn't read those 2 pages\. not a url: That is not a web address\. localhost:3111\/brand: Only public http\(s\) pages can be read\. Try another address or drop in a file\. Or say “continue” and I go on without files\.$/);
  assert.equal((await loadSession(s.id))!.transcript.at(-1)!.text, r.say[0]);
  // and the way on works right after it
  assert.equal((await continueFromUpload(s)).session.step, "plan");
});

test("POST /api/upload { urls }: one request per address with `more`, then a closing request that speaks", async () => {
  const s = await onCard2();
  const one = (await (await uploadRoute(post({ sessionId: s.id, urls: ["not a url"], more: true }))).json()) as EngineResult;
  assert.deepEqual(one.say, []); // nothing is said before the closing request
  assert.deepEqual(one.pages, [{ input: "not a url", state: "failed", reason: "That is not a web address." }]);
  const closing = (await (await uploadRoute(post({ sessionId: s.id, urls: [], earlier: [] }))).json()) as EngineResult;
  assert.deepEqual(closing.pages, []);
  assert.match(closing.say[0], /^I read none of those pages\. .*Or say “continue” and I go on without files\.$/);
  assert.equal(closing.session.step, "upload");
  // the page tells the closing request how many rows failed before it, so the guide does not pass over them
  const withFailures = (await (await uploadRoute(post({ sessionId: s.id, urls: [], earlier: [], failed: 2 }))).json()) as EngineResult;
  assert.equal(withFailures.say[0], "I read none of those pages. 2 pages could not be read: the list on the page says why. Try another address or drop in a file. Or say “continue” and I go on without files.");
  // an empty list without `earlier` is still a bad request, as before
  assert.equal((await uploadRoute(post({ sessionId: s.id, urls: [] }))).status, 400);
});

// ------------------------------------------------------------------------------- example sets

/** A scratch project folder with one example set whose PDF is not there, as on a teammate's laptop. */
async function withScratchExamples<T>(run: () => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "markedown-examples-"));
  const set = path.join(dir, "local-examples", "acme");
  await fs.mkdir(set, { recursive: true });
  await fs.writeFile(
    path.join(set, "example.json"),
    JSON.stringify({ name: "acme", company: { name: "Acme Tools", website: "https://www.acme.example" }, sources: [{ url: "https://www.acme.example/brand" }, { file: "documents/acme-offer.pdf", get_it_from: "https://www.acme.example/downloads (Offer template)" }, { file: "documents/acme-invoice.pdf" }] }),
  );
  const before = { projectDir: config.projectDir, exampleSet: config.exampleSet };
  config.projectDir = dir;
  try {
    return await run();
  } finally {
    Object.assign(config, before);
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test("an example set whose files are not on this laptop: the page learns where they come from, and the reply offers what still works", async () => {
  await withScratchExamples(async () => {
    const [info] = await listExampleSets();
    assert.deepEqual(info.files, [
      { path: "documents/acme-offer.pdf", name: "acme-offer.pdf", present: false, bytes: 0, get_it_from: "https://www.acme.example/downloads (Offer template)" },
      { path: "documents/acme-invoice.pdf", name: "acme-invoice.pdf", present: false, bytes: 0 },
    ]);
    const s = await onCard2({ company: company("Acme Tools") });
    const r = await ingestExample(s, { set: "acme", only: "files", summary: true });
    assert.equal(r.session.step, "upload");
    assert.equal(
      said(r),
      "The Acme Tools files are not on this laptop. They belong in local-examples/acme/documents; local-examples/acme/example.json says where each one comes from. " +
        "Its web page can still be read. You can also drop in files of your own, or say “continue” and I go on without files.",
    );
    assert.equal((await loadSession(s.id))!.transcript.at(-1)!.text, r.say[0]); // saved: still there after a reload
    assert.equal((await continueFromUpload(s)).session.step, "plan");
  });
});

test("“example” never loads another company's material: EXAMPLE_SET is the example of its own company only", async () => {
  await withScratchExamples(async () => {
    config.exampleSet = "acme";
    const s = await onCard2(); // the coffee roastery, not Acme
    const r = await hear(s, "use the example", "text");
    assert.deepEqual(r.session.files, []);
    assert.deepEqual(r.session.tokens, []);
    assert.equal(r.session.step, "upload");
    assert.match(said(r), /^The example on this laptop is Acme Tools's own material\. .*so I leave it out\. Try another address or drop in a file\. Or say “continue” and I go on without files\.$/);
  });
});

// ------------------------------------------------------------------------------- sources that come later, and a set that broke off

test("a file stored but never compared (a one-click set that broke off) is compared when the owner goes on", async () => {
  const s = await onCard2();
  // what a `more` request leaves behind: the file and its measurement are stored, the session has no values yet
  const { measurement } = measurePdf(await specimen());
  const file: SourceFile = { id: "f_broken_off", name: "example-document.pdf", kind: "pdf", bytes: 1, sha256: "abc", pages: measurement.pages, uploaded_at: "2026-11-28T10:00:00.000Z", thumbs: [], labels: [], stats: { colors: 0, fonts: 0, declared: 0 } };
  s.files.push(file);
  await saveUpload(s.id, `${file.id}.measure.json`, JSON.stringify(measurement));
  await saveSession(s);
  assert.equal(s.tokens.length, 0);
  const r = await continueFromUpload(s);
  assert.ok(r.session.tokens.length > 0, "the stored measurement was analysed");
  assert.equal(r.session.step, "plan");
  assert.doesNotMatch(said(r), /without files/);
});

test("a source added after the end still works: the finished, empty session gets its values", async () => {
  const s = await onCard2();
  await continueFromUpload(s);
  await updatePlan(s, { confirm: true });
  assert.deepEqual([s.step, s.tokens.length], ["done", 0]);
  const r = await ingest(s, { name: "example-document.pdf", data: await specimen() });
  assert.ok(r.session.tokens.length > 0);
  assert.ok(r.session.step === "done" || r.session.step === "decide", `step is ${r.session.step}`); // never back to card 2
  assert.equal((await build(r.session)).onboarding.nothing_measured, null);
});

test("a file added while the plan is open keeps the session on the plan; one added after it never steps back to card 2", async () => {
  const s = await onCard2();
  await continueFromUpload(s);
  const onPlan = await ingest(s, { name: "example-document.pdf", data: await specimen() });
  assert.equal(onPlan.session.step, "plan");
  assert.match(said(onPlan), /Back to your documents: is the list complete\?/);
  const end = await updatePlan(s, { confirm: true });
  assert.notEqual(end.session.step, "upload");
  assert.notEqual(end.session.step, "plan");
});

// ------------------------------------------------------------------------------- the list of card 2: what counts as read

test("a page the session already holds is not reported as read: the step stays, and the guide says it has it", async () => {
  // the guide read the front page at the lookup; the owner's click on that row came back "already read"
  const s = await onCard2({ files: [webFile("f_home", "https://www.nordlicht.example/de/home")] });
  const r = await ingestUrls(s, [], { earlier: [], haveEarlier: 1 });
  assert.equal(r.session.step, "upload");
  assert.equal(r.session.sources_done, undefined);
  assert.equal(said(r), "I already have that page.");
  // through the route, as the page sends it
  const viaRoute = (await (await uploadRoute(post({ sessionId: s.id, urls: [], earlier: [], failed: 0, have: 2 }))).json()) as EngineResult;
  assert.equal(viaRoute.session.step, "upload");
  assert.equal(viaRoute.say.join(" "), "I already have those 2 pages.");
  // with a page that failed next to it, the list is named as the place that says why
  const mixed = await ingestUrls(s, [], { earlier: [], haveEarlier: 1, failedEarlier: 1 });
  assert.match(said(mixed), /^I already have that page\. One page could not be read: the list on the page says why\. Try another address/);
  assert.equal(mixed.session.step, "upload");
});

test("a post, a reel or a share link on instagram.com is not opened as a web page: nothing is stored, and the row says what to add", async () => {
  const s = await onCard2();
  const NOT = /^This is a post or a page on Instagram, not a profile, and Instagram shows it only to signed-in visitors\. Add the profile itself, as @name\.$/;
  for (const url of ["https://www.instagram.com/p/ABC123/", "instagram.com/reel/XYZ987/", "https://www.instagram.com/share/abc"]) {
    const r = await ingestUrls(s, [url], { more: true });
    assert.deepEqual(r.pages?.map((p) => p.state), ["failed"], url);
    assert.match(r.pages![0].reason ?? "", NOT, url);
  }
  // typed to the guide, without a scheme
  const typed = await hear(s, "look at our reel instagram.com/reel/XYZ987/", "text");
  assert.match(said(typed), /^I couldn't read that page\. This is a post or a page on Instagram, not a profile.*Add the profile itself, as @name\. Try another address or drop in a file\./);
  assert.deepEqual([typed.session.files.length, typed.session.tokens.length, typed.session.step], [0, 0, "upload"]);
});

test("“I have no files” is the way on, also when a word after “Instagram” reads like the company's name", async () => {
  const s = await onCard2();
  const r = await hear(s, "I have no files, and our instagram is nordlicht", "voice");
  assert.equal(r.session.step, "plan");
  assert.match(said(r), /OK, without files/);
  assert.equal(r.session.files.length, 0);
  // an "@name" is explicit: it is read first, whatever else the sentence says
  const t = await onCard2();
  const read = await hear(t, "no files, but read @northwindlabs.specimen", "text");
  assert.deepEqual(read.session.files.map((f) => f.kind), ["social"]);
});

test("an example set named by id is loaded only into its own company's session", async () => {
  await withScratchExamples(async () => {
    const s = await onCard2(); // the coffee roastery, not Acme
    const res = await uploadRoute(post({ sessionId: s.id, example: "acme", file: "documents/acme-offer.pdf", more: true }));
    const r = (await res.json()) as EngineResult;
    assert.deepEqual(r.session.files, []);
    assert.match(r.say.join(" "), /^The Acme Tools example is Acme Tools's own material\. Loaded here it would put Acme Tools's colours and typefaces into your brand file, so I leave it out\./);
    assert.equal(r.session.step, "upload");
  });
});

// ------------------------------------------------------------------------------- what the guide says is saved with the session

const tok = (path: string, value: string, patch: Partial<Token> = {}): Token => ({ path, $type: path.startsWith("font.") ? "fontFamily" : "color", value, role: path.split(".")[1], context: "screen-light", status: "derived", confidence: 1, declared: false, score_breakdown: [], evidence: [], ...patch });
const ask = (path: string, a: string, b: string, status: Question["status"] = "open"): Question => ({
  id: `q_${path}`, kind: path.startsWith("font.") ? "font" : "color", token_path: path, title: `Which ${path}?`, spoken: `Which one is right for ${path}: A or B?`, reason: "",
  options: [{ key: "A", value: a, title: a, detail: "", share: 0.6, declared: false }, { key: "B", value: b, title: b, detail: "", share: 0.4, declared: false }], status,
});
/** A session in the middle of card 4: two open questions, one parked, one value nothing contradicts. */
const deciding = () =>
  onCard2({
    step: "decide", plan_confirmed: true, sources_done: true,
    tokens: [tok("color.primary", "#C8102E", { status: "conflict" }), tok("font.body", "Inter", { status: "conflict" }), tok("color.accent", "#1E7B4F", { status: "question" }), tok("color.text", "#1A1A1A")],
    questions: [ask("color.primary", "#C8102E", "#0050D8"), ask("font.body", "Inter", "Arial"), ask("color.accent", "#1E7B4F", "#2E8B57", "parked")],
  });

test("every reply of the guide is in the saved conversation: after an answer, a parked question, “looks right”, a spoken answer and a model that does not answer", async () => {
  /** What a reload returns must end with the lines this reply just said. */
  const kept = async (r: EngineResult, what: string) => {
    assert.ok(r.say.length > 0, `${what}: the guide says something`);
    const saved = (await loadSession(r.session.id))!;
    assert.deepEqual(saved.transcript.map((t) => t.text), r.session.transcript.map((t) => t.text), what);
    assert.deepEqual(saved.transcript.slice(-r.say.length).map((t) => [t.who, t.text]), r.say.map((text) => ["guide", text]), what);
    assert.equal(saved.step, r.session.step, what);
  };
  const s = await deciding();
  // an A/B answer by click: the acknowledgement and the next question
  const first = await answer(s, "q_color.primary", "A", "click");
  assert.match(first.say[0], /^Noted: option A it is\./);
  await kept(first, "answer");
  // a parked question asked for after all
  await kept(await unpark(s, "q_color.accent"), "unpark");
  // "looks right"
  await kept(await confirmLooksRight(s), "looks right");
  // a spoken answer the code understands, one it does not (no model answers in tests), and the last one: the wrap-up
  await kept(await hear(s, "option B", "voice"), "spoken answer");
  await kept(await hear(s, "hmm, the rounder one I think", "voice"), "model unreachable");
  const last = await hear(s, "both", "voice");
  assert.equal(last.session.step, "done");
  await kept(last, "last answer");

  // card 3 by voice, with no model reachable: the apology is kept too
  const planning = await onCard2({ step: "plan", sources_done: true });
  await kept(await hear(planning, "we also need a brochure", "voice"), "plan, model unreachable");
  // the decide step with nothing left to decide: the wrap-up, the step and the owner's sentence are all saved
  const empty = await onCard2({ step: "decide", plan_confirmed: true, sources_done: true });
  const end = await hear(empty, "ok", "text");
  assert.equal(end.session.step, "done");
  await kept(end, "nothing open");
  assert.deepEqual((await loadSession(empty.id))!.transcript.map((t) => t.who), ["user", "guide"]);
});

// ------------------------------------------------------------------------------- the tests and the shared brand store

test("no test writes a brand into the shared store: with the memory store, the sync to ClickHouse does nothing", async () => {
  const g = globalThis as unknown as { __onbCh?: unknown };
  const before = g.__onbCh;
  const reached: string[] = [];
  // a client that records every use: if the guard is ever lost, this test fails and the real store is still not touched
  g.__onbCh = new Proxy({}, { get: (_t, prop) => (reached.push(String(prop)), async () => { throw new Error("the brand store was reached from a test"); }) });
  try {
    const s = await onCard2({ company: company("Acme Tools") });
    await chSyncBrandOutputs({ session: s, masterBrand: { brand_id: "acme-tools", identity: { name: "Acme Tools" } }, profile: {}, designSystems: null });
    await continueFromUpload(s); // an engine step of a session with a company: saves, and would sync
    assert.deepEqual(reached, []);
  } finally {
    g.__onbCh = before;
  }
});
