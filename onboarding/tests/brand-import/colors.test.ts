import assert from "node:assert/strict";
import { test } from "node:test";
import { isHex, toHex } from "@/lib/brandImport/colors";

test("hex in every length comes out as uppercase six digits", () => {
  assert.equal(toHex("#ff6b35"), "#FF6B35");
  assert.equal(toHex("#FFF"), "#FFFFFF");
  assert.equal(toHex("  #0af "), "#00AAFF");
  assert.equal(toHex("#11223344", "#FFFFFF"), "#C0C4C9"); // alpha 0x44 = 26.7 %: 17 → 192, 34 → 196, 51 → 201 over white
  assert.equal(toHex("#000F"), "#000000");
});

test("rgb() and rgba(), with commas, spaces, percentages and a slash", () => {
  assert.equal(toHex("rgb(0, 78, 137)"), "#004E89");
  assert.equal(toHex("rgb(242 244 248)"), "#F2F4F8");
  assert.equal(toHex("RGB(100%, 0%, 50%)"), "#FF0080");
  assert.equal(toHex("rgba(255, 0, 0, 1)"), "#FF0000");
  assert.equal(toHex("rgb(0 0 0 / 100%)"), "#000000");
  assert.equal(toHex("rgb(300, -5, 12.6)"), "#FF000D"); // clamped and rounded
});

test("hsl() and hsla(), including units on the hue", () => {
  assert.equal(toHex("hsl(0, 100%, 50%)"), "#FF0000");
  assert.equal(toHex("hsl(120 100% 25%)"), "#008000");
  assert.equal(toHex("hsl(210deg 50% 40%)"), "#336699");
  assert.equal(toHex("hsl(0.5turn 100% 50%)"), "#00FFFF");
  assert.equal(toHex("hsla(240, 100%, 50%, 1)"), "#0000FF");
  assert.equal(toHex("hsl(-120, 100%, 50%)"), "#0000FF");
  assert.equal(toHex("hsl(0, 0%, 100%)"), "#FFFFFF");
});

test("named colours", () => {
  assert.equal(toHex("seagreen"), "#2E8B57");
  assert.equal(toHex("RebeccaPurple"), "#663399");
  assert.equal(toHex("white"), "#FFFFFF");
  assert.equal(toHex("grey"), toHex("gray"));
});

test("a half-transparent colour is laid over the backdrop", () => {
  assert.equal(toHex("rgba(0, 0, 0, 0.5)", "#FFFFFF"), "#808080");
  assert.equal(toHex("rgba(255, 255, 255, 0.5)", "#000000"), "#808080");
  assert.equal(toHex("rgb(26 26 26 / 70%)", "#FFFDF9"), "#5F5E5D");
  assert.equal(toHex("hsla(0, 100%, 50%, 0.25)", "#0000FF"), "#4000BF");
  assert.equal(toHex("rgba(0,0,0,.5)", null), "#808080"); // no backdrop known: white
});

test("fully transparent and invalid values are dropped", () => {
  for (const value of ["transparent", "rgba(0, 0, 0, 0)", "#0000", "", "   ", "none", "inherit", "currentColor", "var(--brand)", "oklch(60% 0.2 30)", "#12", "#12345", "#ggg", "rgb(1, 2)", "rgb(a, b, c)", "hsl(10, 20, 30)", "notacolour", null, undefined, 16711680, {}, []])
    assert.equal(toHex(value), null, `expected ${JSON.stringify(value)} to be dropped`);
});

test("isHex accepts only the form we store", () => {
  assert.equal(isHex("#FF6B35"), true);
  for (const value of ["#ff6b35", "#FFF", "FF6B35", null, 7]) assert.equal(isHex(value), false);
});
