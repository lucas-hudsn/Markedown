import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the result card has no dead sync code or hardcoded engine address", () => {
  const src = readFileSync(new URL("../src/components/cards.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes("localhost:8000"));
  assert.ok(!src.includes("syncToEngine"));
  assert.ok(!src.includes("syncState"));
});
