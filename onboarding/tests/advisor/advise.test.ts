// Step 1b of docs/plans/brand-advisor.md, the route and engine path: start shows three directions, an answer records
// the pick, "Not now" records the no, and neither changes a field of the brand file. No model, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "@/app/api/advisor/route";
import { directionsFor } from "@/lib/advisor/directions";
import { advise, directionKey, hear } from "@/lib/engine";
import { buildMasterBrand } from "@/lib/master-brand";
import { createSession, loadSession, saveSession } from "@/lib/store";
import type { Session, Token } from "@/lib/types";

const tok = (path: string, value: string): Token => ({
  path, $type: path.startsWith("font") ? "fontFamily" : "color", value, role: "x", context: "screen-light", status: "derived", confidence: 0.9, declared: false, score_breakdown: [], evidence: [],
});
const req = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });

async function ended(tokens: Token[] = [tok("color.primary", "#B4532A")]): Promise<Session> {
  const s: Session = {
    ...createSession(), step: "done", plan_confirmed: true, tokens,
    company: { name: "Nordlicht", sector: "Food and drink" } as Session["company"],
  };
  await saveSession(s);
  return s;
}
/** The contract fields of the brand file: everything but the onboarding extension. */
const contract = async (s: Session) => {
  const { onboarding, updated_at: _t, ...rest } = (await buildMasterBrand(s)) as Record<string, any>;
  return { rest: JSON.parse(JSON.stringify(rest)), open_questions: onboarding.open_questions };
};

test("route: start shows three directions, answer B records the pick, contract fields stay the same", async () => {
  const s = await ended();
  const before = await contract(s);

  let res = await POST(req({ sessionId: s.id, action: "start" }));
  assert.equal(res.status, 200);
  let body = await res.json();
  const ids = directionsFor(s).map((d) => d.id);
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual(body.session.advisor.shown, ids);
  assert.equal(body.session.advisor.state, "asking");
  assert.equal(body.session.advisor.kept[0].value, "#B4532A");

  res = await POST(req({ sessionId: s.id, action: "answer", choice: "B" }));
  body = await res.json();
  assert.equal(body.session.advisor.state, "picked");
  assert.match(body.say.join(" "), /wrote it into your brand file/);
  assert.match(body.say.join(" "), /as your preference\. Nothing else has changed yet/);
  assert.doesNotMatch(body.say.join(" "), /next version|starting point/);

  const stored = (await loadSession(s.id))!;
  assert.equal(stored.advisor?.answers?.length, 1);
  assert.equal(stored.advisor?.answers?.[0].choice, ids[1]);
  assert.equal(stored.advisor?.answers?.[0].key, "B");

  const file = (await buildMasterBrand(stored)) as any;
  assert.deepEqual(file.onboarding.advisor.answers.map((a: any) => [a.pair, a.choice, a.via]), [["direction", ids[1], "click"]]);
  assert.deepEqual(file.onboarding.advisor.kept_from_sources, [{ field: "visuals.colors.primary", value: "#B4532A", status: "measured", from: "the main colour found in your own material" }]);
  const after = await contract(stored);
  assert.deepEqual(after, before);
  assert.equal(typeof after.open_questions, "number");
  assert.equal(file.visuals.colors.primary, "#B4532A");
  assert.equal(file.visuals.colors.background, null); // the advisor wrote no value
});

test("route: decline records the no and changes no field; bad input is refused", async () => {
  const s = await ended([]);
  const before = await contract(s);
  assert.equal((await POST(req({ sessionId: "nope", action: "start" }))).status, 404);
  assert.equal((await POST(req({ sessionId: s.id, action: "dance" }))).status, 400);
  assert.equal((await POST(req({ sessionId: s.id, action: "answer", choice: "D" }))).status, 400);
  const res = await POST(req({ sessionId: s.id, action: "decline" }));
  assert.equal(res.status, 200);
  const stored = (await loadSession(s.id))!;
  assert.equal(stored.advisor?.state, "declined");
  assert.deepEqual(await contract(stored), before);
  assert.equal(((await buildMasterBrand(stored)) as any).onboarding.advisor.answers, undefined);
});

test("an answer before the directions were shown records nothing", async () => {
  const s = await ended();
  const r = await advise(s, { action: "answer", choice: "A" });
  assert.equal(r.session.advisor?.answers, undefined);
  assert.match(r.say.join(" "), /help me with the brand/);
});

test("A, B, C are understood by code: letters, positions and names", () => {
  const shown = [{ key: "A" as const, name: "Clear" }, { key: "B" as const, name: "Editorial" }, { key: "C" as const, name: "Bold" }];
  for (const [said, key] of [["B", "B"], ["option c", "C"], ["the first one", "A"], ["second", "B"], ["the bold one", "C"], ["Editorial.", "B"]] as const) assert.equal(directionKey(said, shown), key, said);
  for (const said of ["add an invoice", "https://example.com", "I like them all"]) assert.equal(directionKey(said, shown), null, said);
});

test("hear: the offer, then 'B' by voice records the pick with what was heard; other talk is not taken", async () => {
  const s = await ended();
  s.advisor = { state: "offered", thin: { level: "thin", signs: [], found: [], missing: [], sources: 1, text_chars: 0 } };
  await saveSession(s);
  let r = await hear(s, "yes please", "voice");
  assert.equal(r.session.advisor?.state, "asking");
  r = await hear(s, "B", "voice");
  assert.equal(r.session.advisor?.state, "picked");
  const a = r.session.advisor!.answers![0];
  assert.deepEqual([a.key, a.via, a.heard], ["B", "voice", "B"]);
  r = await hear(s, "the first one", "text");
  assert.equal(r.session.advisor?.answers?.length, 2);
  assert.equal(r.session.advisor?.answers?.[1].choice, directionsFor(s)[0].id);
});

test("hear: 'help me with the brand' starts it from a done session, 'not now' declines it", async () => {
  const s = await ended();
  let r = await hear(s, "Please help me with the brand", "text");
  assert.equal(r.session.advisor?.state, "asking");
  r = await hear(s, "not now", "text");
  assert.equal(r.session.advisor?.state, "declined");
});
