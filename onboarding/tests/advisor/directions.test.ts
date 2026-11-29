// Step 1b of docs/plans/brand-advisor.md: three directions, E3 for each, and a colour the company's own material
// fixes survives in every direction. No model, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { constraintsOf, directionsFor, themeChecks, themeOf } from "@/lib/advisor/directions";
import { createSession } from "@/lib/store";
import type { Session, Token } from "@/lib/types";

const tok = (path: string, value: string, status: Token["status"] = "derived"): Token => ({
  path, $type: path.startsWith("font") ? "fontFamily" : "color", value, role: "x", context: "screen-light", status, confidence: 0.9, declared: false, score_breakdown: [], evidence: [],
});
const make = (tokens: Token[] = [], sector = ""): Session => {
  const s = createSession();
  return { ...s, tokens, company: sector ? ({ name: "Test", sector } as Session["company"]) : s.company };
};

const HUES = ["#B4532A", "#E0A800", "#2E7D32", "#1F6FB5", "#6A3FA0", "#C2185B", "#E6E6E0", "#FFEE00"];

test("three directions, A B C, ordered by the sector group", () => {
  const care = directionsFor(make([], "Health and medical"));
  assert.deepEqual(care.map((d) => d.id), ["warm", "clear", "editorial"]);
  assert.deepEqual(care.map((d) => d.key), ["A", "B", "C"]);
  const trade = directionsFor(make([], "Automotive and vehicle services"));
  assert.deepEqual(trade.map((d) => d.id), ["workshop", "clear", "bold"]);
  for (const s of [make(), make([], "Something unknown")]) assert.deepEqual(directionsFor(s).map((d) => d.id), ["clear", "editorial", "bold"]);
});

test("constraintsOf: tokens only, neutrals and system faces are not fixed", () => {
  const c = constraintsOf(make([tok("color.primary", "#808080"), tok("color.accent", "#B4532A"), tok("font.heading", "Arial"), tok("font.body", "Fraunces"), tok("color.text", "#222222", "accident")]));
  assert.deepEqual(c.map((x) => x.field), ["color.accent", "font.body"]);
  assert.equal(c[0].settles?.temperature, "warm");
  assert.deepEqual(constraintsOf(make()), []);
});

// E3 for the three directions: with and without a fixed colour (a yellow and a pale grey included).
test("E3: every direction is legible, with and without a fixed colour", () => {
  for (const lead of [null, ...HUES]) {
    const session = make(lead ? [tok("color.primary", lead)] : [], "Food and drink");
    const constraints = constraintsOf(session);
    for (const d of [...directionsFor(session), ...directionsFor(make([], "Finance, insurance and legal"))]) {
      const theme = themeOf(d, constraints);
      const m = themeChecks(theme);
      assert.ok(m.textOnBackground >= 7, `${d.id} ${lead}: text ${m.textOnBackground}`);
      assert.match(theme.background, /^#[0-9A-F]{6}$/i);
      if (theme.accent) {
        assert.ok(m.accentOnBackground! >= 3, `${d.id} ${lead}: accent contrast`);
        assert.ok(m.accentApart! >= 10 || !theme.primary, `${d.id} ${lead}: accent apart`);
      }
      if (!lead) assert.ok(m.primaryOnBackground! >= 3 || d.id === "plain-ink", `${d.id}: primary on paper`);
      assert.ok(theme.headingFont && theme.bodyFont);
    }
  }
});

test("a colour fixed by the company's own material survives in every direction, byte for byte", () => {
  // a pale grey is neutral, so it is not a lead colour; the others are
  for (const lead of HUES.filter((h) => h !== "#E6E6E0")) {
    const session = make([tok("color.primary", lead), tok("color.text", "#1A1A2E"), tok("color.background", "#FAF7F0"), tok("font.heading", "Fraunces")]);
    const constraints = constraintsOf(session);
    for (const sector of ["Health and medical", "Automotive and vehicle services", "Arts, culture and entertainment", "Finance, insurance and legal", ""]) {
      for (const d of directionsFor(make([], sector))) {
        const theme = themeOf(d, constraints);
        assert.equal(theme.primary, lead);
        assert.equal(theme.text, "#1A1A2E");
        assert.equal(theme.background, "#FAF7F0");
        assert.equal(theme.headingFont, "Fraunces");
      }
    }
  }
});

test("the three directions differ from one another", () => {
  const ds = directionsFor(make());
  const themes = ds.map((d) => JSON.stringify(themeOf(d, [])));
  assert.equal(new Set(themes).size, 3);
});
