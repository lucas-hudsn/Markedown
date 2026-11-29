import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withSessionLock, sessionFrom } from "../src/lib/http";
import { createSession, loadSession, saveSession } from "../src/lib/store";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("withSessionLock", () => {
  it("runs tasks for one id in order, never overlapping", async () => {
    const log: string[] = [];
    let running = 0;
    const task = (name: string, ms: number) => () =>
      (async () => {
        running++;
        assert.equal(running, 1);
        log.push(`start ${name}`);
        await sleep(ms);
        log.push(`end ${name}`);
        running--;
        return name;
      })();
    const out = await Promise.all([withSessionLock("a", task("1", 30)), withSessionLock("a", task("2", 5)), withSessionLock("a", task("3", 15))]);
    assert.deepEqual(out, ["1", "2", "3"]);
    assert.deepEqual(log, ["start 1", "end 1", "start 2", "end 2", "start 3", "end 3"]);
  });

  it("a rejected task does not block the next one", async () => {
    const first = withSessionLock("b", async () => {
      await sleep(5);
      throw new Error("boom");
    });
    const second = withSessionLock("b", async () => "ok");
    await assert.rejects(first, /boom/);
    assert.equal(await second, "ok");
  });

  it("different ids run in parallel", async () => {
    let both = 0;
    let running = 0;
    const t = () => async () => {
      running++;
      both = Math.max(both, running);
      await sleep(20);
      running--;
    };
    await Promise.all([withSessionLock("x", t()), withSessionLock("y", t())]);
    assert.equal(both, 2);
  });

  it("keeps three overlapping changes to one session", async () => {
    const s = createSession();
    s.plan = [
      { id: "p1", selected: false },
      { id: "p2", selected: false },
    ] as never;
    await saveSession(s);
    // each request loads fresh, works for a while, then saves the whole session
    const change = (edit: (x: NonNullable<Awaited<ReturnType<typeof sessionFrom>>>) => void, ms: number) =>
      withSessionLock(s.id, async () => {
        const cur = (await sessionFrom(s.id))!;
        await sleep(ms);
        edit(cur);
        await saveSession(cur);
      });
    await Promise.all([
      change((x) => void (x.plan[0].selected = true), 20),
      change((x) => void (x.plan[1].selected = true), 5),
      change((x) => void x.transcript.push({ who: "user", text: "hello", at: "now", via: "voice" }), 10),
    ]);
    const after = (await loadSession(s.id))!;
    assert.equal(after.plan[0].selected, true);
    assert.equal(after.plan[1].selected, true);
    assert.equal(after.transcript.some((t) => t.text === "hello"), true);
  });
});
