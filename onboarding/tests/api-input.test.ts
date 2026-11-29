import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { POST as postCompany } from "../src/app/api/company/route";
import { POST as postPlan } from "../src/app/api/plan/route";
import { createSession, loadSession, saveSession } from "../src/lib/store";

const req = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });

async function sessionWithPlan() {
  const s = createSession();
  s.plan = [{ id: "p1", label: "One", why: "", origin: "model", selected: false, asked: false, covered_by: [] }] as never;
  await saveSession(s);
  return s;
}

describe("api input checks", () => {
  it("company: a missing session is 404, a bad name is 400", async () => {
    assert.equal((await postCompany(req({ sessionId: "nope", name: "A" }))).status, 404);
    const s = await sessionWithPlan();
    assert.equal((await postCompany(req({ sessionId: s.id, name: 5 }))).status, 400);
    assert.equal((await postCompany(req({ sessionId: s.id, name: "  " }))).status, 400);
  });

  it("company: wrong-typed website and description do not crash", async () => {
    const s = await sessionWithPlan();
    const res = await postCompany(req({ sessionId: s.id, name: "Acme", website: 123, description: {} }));
    assert.notEqual(res.status, 500);
  });

  it("plan: missing session is 404", async () => {
    assert.equal((await postPlan(req({ sessionId: "nope" }))).status, 404);
  });

  it("plan: bad toggle entries are ignored", async () => {
    const s = await sessionWithPlan();
    const res = await postPlan(req({ sessionId: s.id, toggle: [null, 5, { id: 1 }, { id: "p1", selected: "yes" }, { id: "p1", selected: true }] }));
    assert.equal(res.status, 200);
    assert.equal((await loadSession(s.id))!.plan.find((p) => p.id === "p1")!.selected, true);
  });

  it("plan: at most 50 added items", async () => {
    const s = await sessionWithPlan();
    const add = Array.from({ length: 200 }, (_, i) => `Doc ${i}`);
    const res = await postPlan(req({ sessionId: s.id, add }));
    assert.equal(res.status, 200);
    assert.equal((await loadSession(s.id))!.plan.length, 1 + 50);
  });
});
