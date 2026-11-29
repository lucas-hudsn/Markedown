// Step 3b, margins only: measured from the lines of a PDF, and used instead of the 20 mm default.
import assert from "node:assert/strict";
import { test } from "node:test";
import { measureMargins, type Line } from "@/lib/measure";
import { toV2 } from "@/lib/master-brand-v2";
import { buildMasterBrand } from "@/lib/master-brand";
import { createSession } from "@/lib/store";

const L = (page: number, bbox: number[]): Line => ({ page, bbox, text: "x" });
const A4 = [0, 0, 595, 842];

test("margins are the median offset from the page edges; thin and picture pages are ignored", () => {
  const lines = [
    L(1, [50, 60, 500, 80]), L(1, [52, 100, 540, 120]), L(1, [50, 700, 545, 780]),
    L(2, [70, 40, 500, 60]), L(2, [70, 100, 520, 120]), L(2, [72, 700, 525, 790]),
    L(3, [10, 10, 20, 20]), L(3, [10, 30, 20, 40]), // picture page: skipped
    L(4, [200, 400, 300, 420]), // fewer than 3 lines: skipped
  ];
  const m = measureMargins(lines, [A4, A4, A4, A4], new Set([3]));
  assert.deepEqual(m, { top: 50, right: 60, bottom: 57, left: 60 });
  assert.equal(measureMargins([L(1, [1, 1, 2, 2])], [A4]), null);
});

test("a measured margin replaces the 20 mm default; without one the default stays", async () => {
  const session = await createSession();
  const v1 = await buildMasterBrand(session);
  const fallback = toV2(v1, session) as any;
  const pm0 = fallback.tokens.component.document["page-margin"];
  assert.match(JSON.stringify(pm0), /"defaulted"/);
  assert.equal(pm0.$value.value, 75.59);
  const measured = toV2(v1, session, { margin: { pt: 60, files: 1 } }) as any;
  const pm = measured.tokens.component.document["page-margin"];
  assert.equal(pm.$value.value, 80);
  assert.equal(pm.$value.unit, "px");
  assert.match(JSON.stringify(pm), /"measured"/);
  assert.match(JSON.stringify(pm), /"pt"/);
});
