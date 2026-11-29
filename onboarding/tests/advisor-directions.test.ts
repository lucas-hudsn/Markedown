// The hand-written advisor directions: shape, allowed values, no colours, and full sector coverage.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { DESIGN_SECTORS } from "../src/lib/sector-design";

const raw = readFileSync(new URL("../data/advisor-directions.json", import.meta.url), "utf8");
const file = JSON.parse(raw);
const SANS = ["Inter", "Public Sans", "IBM Plex Sans", "Manrope", "Space Grotesk", "Source Sans 3"];
const SERIF = ["Source Serif 4", "Newsreader", "Fraunces", "Playfair Display"];
const ids: string[] = file.directions.map((d: { id: string }) => d.id);

test("six directions with unique ids", () => {
  assert.equal(file.directions.length, 6);
  assert.equal(new Set(ids).size, 6);
});

test("all seven axes are set to an allowed value", () => {
  const axes = Object.keys(file.axes);
  assert.equal(axes.length, 7);
  for (const d of file.directions) {
    assert.deepEqual(Object.keys(d.axes).sort(), [...axes].sort());
    for (const a of axes) assert.ok([...file.axes[a], "middle"].includes(d.axes[a]), `${d.id}.${a}`);
  }
});

test("no colour values anywhere", () => {
  assert.doesNotMatch(raw, /#[0-9a-fA-F]{3,8}\b|rgba?\(|oklch\(/);
});

test("pairings come from the list, Inter in one direction, Editorial has a serif heading", () => {
  for (const d of file.directions) {
    assert.ok([...SANS, ...SERIF].includes(d.pairing.heading), d.id);
    assert.ok([...SANS, ...SERIF].includes(d.pairing.body), d.id);
  }
  const withInter = file.directions.filter((d: { pairing: { heading: string; body: string } }) => d.pairing.heading === "Inter" || d.pairing.body === "Inter");
  assert.equal(withInter.length, 1);
  const editorial = file.directions.find((d: { id: string }) => d.id === "editorial");
  assert.ok(SERIF.includes(editorial.pairing.heading));
});

test("groups cover every sector exactly once", () => {
  const all: string[] = file.groups.flatMap((g: { sectors: string[] }) => g.sectors);
  assert.equal(file.groups.length, 5);
  assert.equal(all.length, new Set(all).size);
  assert.deepEqual([...all].sort(), [...DESIGN_SECTORS].sort());
});

test("every order has three distinct valid direction ids", () => {
  const orders = [...file.groups.map((g: { order: string[] }) => g.order), file.default_order.order];
  for (const o of orders) {
    assert.equal(o.length, 3);
    assert.equal(new Set(o).size, 3);
    for (const id of o) assert.ok(ids.includes(id), id);
  }
  assert.deepEqual(file.default_order.order, ["clear", "editorial", "bold"]);
});
