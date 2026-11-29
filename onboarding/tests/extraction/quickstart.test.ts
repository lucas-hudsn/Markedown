// Deterministic offline unit tests for Welcome Quick-Start input normalization,
// unsafe URL scheme rejection, and curated 1-click example presets.

import assert from "node:assert/strict";
import { test } from "node:test";
import { hasUnsafeUrlScheme, normalizeQuickStartInput, QUICKSTART_PRESETS } from "@/lib/quickstart";

test("normalizes company name paired with bare domain or full https URL", () => {
  assert.deepEqual(normalizeQuickStartInput("Nordic Wind Robotics", "nordicwindrobotics.com"), {
    companyName: "Nordic Wind Robotics",
    website: "https://nordicwindrobotics.com",
    error: null,
  });

  assert.deepEqual(
    normalizeQuickStartInput("  Nordic   Wind Robotics  ", "  https://nordicwindrobotics.com/about/  "),
    {
      companyName: "Nordic Wind Robotics",
      website: "https://nordicwindrobotics.com/about",
      error: null,
    },
  );

  assert.deepEqual(normalizeQuickStartInput("Acme", "http://acme.example.com/"), {
    companyName: "Acme",
    website: "http://acme.example.com",
    error: null,
  });
});

test("derives clean company name and normalized website when URL or bare domain is pasted in company input", () => {
  assert.deepEqual(normalizeQuickStartInput("https://www.telli.com/about"), {
    companyName: "telli",
    website: "https://www.telli.com/about",
    error: null,
  });

  assert.deepEqual(normalizeQuickStartInput("https://www.telli.com/pricing"), {
    companyName: "telli",
    website: "https://www.telli.com/pricing",
    error: null,
  });

  assert.deepEqual(normalizeQuickStartInput("telli.com"), {
    companyName: "telli",
    website: "https://telli.com",
    error: null,
  });

  assert.deepEqual(normalizeQuickStartInput("stripe.com"), {
    companyName: "stripe",
    website: "https://stripe.com",
    error: null,
  });

  assert.deepEqual(normalizeQuickStartInput("www.nordic-wind.co.uk/turbines"), {
    companyName: "nordic wind",
    website: "https://www.nordic-wind.co.uk/turbines",
    error: null,
  });

  // URL pasted into website input while company name is left blank also works in 1 step
  assert.deepEqual(normalizeQuickStartInput("", "https://www.telli.com/pricing"), {
    companyName: "telli",
    website: "https://www.telli.com/pricing",
    error: null,
  });
});

test("accepts company name only with no website", () => {
  assert.deepEqual(normalizeQuickStartInput("Mustermann Präzisionstechnik"), {
    companyName: "Mustermann Präzisionstechnik",
    website: undefined,
    error: null,
  });

  assert.deepEqual(normalizeQuickStartInput("Mustermann Präzisionstechnik", "   "), {
    companyName: "Mustermann Präzisionstechnik",
    website: undefined,
    error: null,
  });
});

test("rejects unsafe URL schemes and malformed URLs in either field", () => {
  const unsafeInputs = [
    "javascript:alert(1)",
    "JAVASCRIPT:void(0)",
    "java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "vbscript:msgbox(1)",
    "ftp://files.example.com/brand.pdf",
    "mailto:hello@telli.com",
  ];

  for (const bad of unsafeInputs) {
    assert.equal(hasUnsafeUrlScheme(bad), true, `hasUnsafeUrlScheme(${bad})`);

    const fromName = normalizeQuickStartInput(bad);
    assert.ok(fromName.error && fromName.error.length > 0, `expected error for name=${bad}`);
    assert.equal(fromName.website, undefined);

    const fromWebsite = normalizeQuickStartInput("Acme", bad);
    assert.ok(fromWebsite.error && fromWebsite.error.length > 0, `expected error for website=${bad}`);
    assert.equal(fromWebsite.website, undefined);
  }

  for (const malformed of [
    "not a url",
    "http://",
    "https://",
    "https://foo..bar",
    "https://user:pass@telli.com",
    "https://localhost:3000",
    "founder@telli.com",
    "justtext",
  ]) {
    const res = normalizeQuickStartInput("Acme", malformed);
    assert.ok(res.error && res.error.length > 0, `expected malformed URL error for ${malformed}`);
    assert.equal(res.website, undefined);
  }

  // Malformed explicit scheme pasted directly into the company-name box
  for (const malformedInName of ["https://", "http://not a valid url", "https://foo..bar"]) {
    const res = normalizeQuickStartInput(malformedInName);
    assert.ok(res.error && res.error.length > 0, `expected error for name=${malformedInName}`);
  }
});

test("rejects blank and whitespace-only inputs", () => {
  for (const [name, site] of [
    ["", undefined],
    ["   ", ""],
    ["\t\n ", "  \n "],
  ] as const) {
    const res = normalizeQuickStartInput(name, site);
    assert.ok(res.error && res.error.length > 0, `expected blank error for (${JSON.stringify(name)}, ${JSON.stringify(site)})`);
    assert.equal(res.companyName, "");
    assert.equal(res.website, undefined);
  }
});

test("QUICKSTART_PRESETS are non-empty, unique, and pass normalizeQuickStartInput cleanly", () => {
  assert.ok(QUICKSTART_PRESETS.length >= 2, "expected curated presets");

  const ids = new Set<string>();
  for (const preset of QUICKSTART_PRESETS) {
    assert.ok(preset.id.trim().length > 0);
    assert.ok(!ids.has(preset.id), `duplicate preset id ${preset.id}`);
    ids.add(preset.id);
    assert.ok(preset.label.trim().length > 0);
    assert.ok(preset.companyName.trim().length > 0);

    const normalized = normalizeQuickStartInput(preset.companyName, preset.website);
    assert.equal(normalized.error, null, `preset ${preset.id} failed normalization: ${normalized.error}`);
    assert.equal(normalized.companyName, preset.companyName);
    assert.equal(normalized.website, preset.website);
  }

  assert.ok(
    QUICKSTART_PRESETS.some((p) => p.companyName === "telli" && p.website === "https://telli.com"),
    "expected telli preset",
  );
  assert.ok(
    QUICKSTART_PRESETS.some((p) => p.companyName === "Mustermann Präzisionstechnik"),
    "expected Mustermann Präzisionstechnik preset",
  );
  assert.ok(
    QUICKSTART_PRESETS.some(
      (p) => p.companyName === "Nordic Wind Robotics" && p.website === "https://nordicwindrobotics.com",
    ),
    "expected Nordic Wind Robotics preset",
  );
});
