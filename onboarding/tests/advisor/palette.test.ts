// Palette module: OKLCH round trip, gamut, contrast repair, tint, determinism.

import assert from "node:assert/strict";
import { test } from "node:test";
import { hexToOklch, hexToRgb } from "../../src/lib/color";
import { buildPalette, oklchToHex } from "../../src/lib/advisor/palette";

const HEX = /^#[0-9A-F]{6}$/;
const h2 = (n: number) => n.toString(16).padStart(2, "0");

function grid(): string[] {
  const out: string[] = [];
  for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51)
    out.push(("#" + h2(r) + h2(g) + h2(b)).toUpperCase());
  return out;
}

test("round trip hexToOklch to oklchToHex stays within 2 per channel", () => {
  for (const hex of grid()) {
    const back = hexToRgb(oklchToHex(hexToOklch(hex)));
    const orig = hexToRgb(hex);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(back[i] - orig[i]) * 255 <= 2, hex);
  }
});

test("out-of-gamut colours give a valid hex and keep lightness", () => {
  for (const h of [0, 90, 180, 270]) {
    const hex = oklchToHex({ L: 0.6, C: 0.6, h });
    assert.match(hex, HEX);
    assert.ok(Math.abs(hexToOklch(hex).L - 0.6) < 0.03);
  }
  assert.match(oklchToHex({ L: 1.4, C: 0.5, h: 10 }), HEX);
  assert.match(oklchToHex({ L: -1, C: 0.5, h: 10 }), HEX);
});

test("contrast figures hold for a grid of leads and fixed cases", () => {
  const leads: (string | null)[] = ["#FFD400", "#E5E5E5", "#FFFFFF", "#000000", null];
  for (let h = 0; h <= 350; h += 30)
    for (const L of [0.3, 0.55, 0.8, 0.95])
      for (const C of [0.02, 0.08, 0.15, 0.25]) leads.push(oklchToHex({ L, C, h }));
  for (const lead of leads) {
    const r = buildPalette(lead);
    const p = r.palette;
    for (const v of Object.values(p)) assert.match(v, HEX);
    assert.ok(r.contrast.inkOnPaper >= 7, `ink ${lead}`);
    assert.ok(r.contrast.textSecondOnPaper >= 4.5, `second ${lead}`);
    assert.ok(r.repaired, `repaired ${lead}`);
    assert.ok(r.contrast.accentOnPaper >= 3, `accent ${lead}`);
    if (lead) assert.ok((r.accentDeltaE ?? 0) >= 10, `deltaE ${lead}`);
  }
});

test("warm and cool tint change the paper hue", () => {
  const w = buildPalette("#3366CC", { warm: true });
  const c = buildPalette("#3366CC", { warm: false });
  assert.equal(w.tint, "warm");
  assert.equal(c.tint, "cool");
  assert.notEqual(w.palette.paper, c.palette.paper);
  const dh = Math.abs(hexToOklch(w.palette.paper).h - hexToOklch(c.palette.paper).h);
  assert.ok(dh > 90);
});

test("default tint follows the lead hue", () => {
  assert.equal(buildPalette("#E8501E").tint, "warm");
  assert.equal(buildPalette("#2255DD").tint, "cool");
});

test("deterministic", () => {
  assert.deepEqual(buildPalette("#FFD400"), buildPalette("#FFD400"));
});
