// Deterministic offline unit tests for cross-track handoff URLs, slug parity with master_brand.json,
// DESIGN.md filename sanitization, and v2 DESIGN.md rendering via brandDesignMd / GET /api/design-md.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import { GET as designMdGet } from "@/app/api/design-md/route";
import { synthesizeBrandIdentity } from "@/lib/brand-synthesis";
import { brandDesignMd, buildDesignMd, type MasterBrandJson } from "@/lib/design-md";
import {
  buildPlatformHandoffUrl,
  buildStudioHandoffUrl,
  DEFAULT_PLATFORM_ORIGIN,
  DEFAULT_STUDIO_ORIGIN,
  resolveBrandId,
  resolveDesignMdFilename,
  sanitizeOrigin,
} from "@/lib/handoff";
import { setModelProvider } from "@/lib/llm";
import { buildMasterBrand } from "@/lib/master-brand";
import { createSession, saveSession } from "@/lib/store";
import type { Session, Token } from "@/lib/types";

const origGeminiKey = process.env.GEMINI_API_KEY;
const origProvider = process.env.MODEL_PROVIDER;
const origPlatformUrl = process.env.NEXT_PUBLIC_PLATFORM_URL;
const origStudioUrl = process.env.NEXT_PUBLIC_STUDIO_URL;

afterEach(async () => {
  if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = origGeminiKey;
  if (origProvider === undefined) delete process.env.MODEL_PROVIDER;
  else process.env.MODEL_PROVIDER = origProvider;
  if (origPlatformUrl === undefined) delete process.env.NEXT_PUBLIC_PLATFORM_URL;
  else process.env.NEXT_PUBLIC_PLATFORM_URL = origPlatformUrl;
  if (origStudioUrl === undefined) delete process.env.NEXT_PUBLIC_STUDIO_URL;
  else process.env.NEXT_PUBLIC_STUDIO_URL = origStudioUrl;
  await setModelProvider(null, { persist: false });
});

function colorToken(tokenPath: string, value: string, name: string): Token {
  return {
    path: tokenPath,
    $type: "color",
    value,
    name,
    role: tokenPath.replace(/^color\./, ""),
    context: "screen-light",
    status: "confirmed",
    confidence: 0.95,
    declared: true,
    score_breakdown: [{ value, share: 0.85, score: 0.95, declared: true, sources: ["brand-sheet.pdf p.1"], evidence: ["e1"], variants: [] }],
    evidence: ["e1"],
  };
}

function fontToken(tokenPath: string, value: string): Token {
  return {
    path: tokenPath,
    $type: "fontFamily",
    value,
    role: tokenPath.replace(/^font\./, ""),
    context: "screen-light",
    status: "confirmed",
    confidence: 0.92,
    declared: true,
    score_breakdown: [{ value, share: 0.85, score: 0.92, declared: true, sources: ["brand-sheet.pdf p.1"], evidence: ["e2"], variants: [] }],
    evidence: ["e2"],
  };
}

function makeBrandSession(name: string | undefined, opts: { website?: string; summary?: string; sector?: string } = {}): Session {
  const s = createSession();
  if (name !== undefined) {
    s.company = {
      name,
      website: opts.website,
      summary: opts.summary ?? `${name} delivers engineered industrial systems.`,
      sector: opts.sector ?? "Manufacturing, wholesale and industrial",
      family: "Manufacturing",
      category: "Industrial equipment",
      confidence: 0.92,
      reason: "Test company fixture",
      research: {
        provider: "tavily",
        mode: "keyless",
        sources: [],
      },
    };
  }
  return s;
}

test("handoff URLs maintain exact brand_id parity with buildMasterBrand for Mustermann, telli, and Nordic Wind Robotics", async () => {
  delete process.env.NEXT_PUBLIC_PLATFORM_URL;
  delete process.env.NEXT_PUBLIC_STUDIO_URL;

  const cases = [
    { name: "Mustermann Präzisionstechnik", expectedId: "mustermann-prazisionstechnik" },
    { name: "telli", expectedId: "telli" },
    { name: "Nordic Wind Robotics", expectedId: "nordic-wind-robotics" },
  ];

  // Also verify against committed Mustermann & telli fixtures when present on disk.
  const mustermannFixturePath = path.join(import.meta.dirname, "..", "..", "data", "examples", "example-master_brand.json");
  if (fs.existsSync(mustermannFixturePath)) {
    const fixture = JSON.parse(fs.readFileSync(mustermannFixturePath, "utf8")) as { brand_id: string };
    assert.equal(fixture.brand_id, "mustermann-prazisionstechnik");
  }
  const telliFixturePath = path.join(import.meta.dirname, "..", "..", "local-examples", "telli", "output", "master_brand.json");
  if (fs.existsSync(telliFixturePath)) {
    const fixture = JSON.parse(fs.readFileSync(telliFixturePath, "utf8")) as { brand_id: string };
    assert.equal(fixture.brand_id, "telli");
  }

  for (const tc of cases) {
    const session = makeBrandSession(tc.name);
    const master = await buildMasterBrand(session);

    assert.equal(master.brand_id, tc.expectedId);
    assert.equal(resolveBrandId(session), master.brand_id);
    assert.equal(
      buildPlatformHandoffUrl(session),
      `${DEFAULT_PLATFORM_ORIGIN}/brand-kit?brand=${encodeURIComponent(master.brand_id)}`,
    );
    assert.equal(
      buildStudioHandoffUrl(session),
      `${DEFAULT_STUDIO_ORIGIN}/?brand=${encodeURIComponent(master.brand_id)}`,
    );
  }

  // Minimal unnamed session matches master_brand.brand_id === "unnamed"
  const unnamedSession = makeBrandSession(undefined);
  const unnamedMaster = await buildMasterBrand(unnamedSession);
  assert.equal(unnamedMaster.brand_id, "unnamed");
  assert.equal(buildPlatformHandoffUrl(unnamedSession), "http://localhost:3200/brand-kit?brand=unnamed");
  assert.equal(buildStudioHandoffUrl(unnamedSession), "http://localhost:8000/?brand=unnamed");
});

test("handoff URL builders accept valid http/https origins and sanitize unsafe schemes cleanly", () => {
  const session = makeBrandSession("Nordic Wind Robotics");

  assert.equal(
    buildPlatformHandoffUrl(session, "https://platform.markedown.ai/ignored/path?foo=1#bar"),
    "https://platform.markedown.ai/brand-kit?brand=nordic-wind-robotics",
  );
  assert.equal(
    buildStudioHandoffUrl(session, "http://127.0.0.1:8080///"),
    "http://127.0.0.1:8080/?brand=nordic-wind-robotics",
  );

  for (const badOrigin of [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "ftp://evil.example.com",
    "https://user:pass@evil.example.com",
    "localhost:3200",
    "not a valid url",
    "   ",
  ]) {
    assert.equal(sanitizeOrigin(badOrigin, DEFAULT_PLATFORM_ORIGIN), DEFAULT_PLATFORM_ORIGIN, `rejects ${badOrigin}`);
    assert.equal(
      buildPlatformHandoffUrl(session, badOrigin),
      "http://localhost:3200/brand-kit?brand=nordic-wind-robotics",
    );
    assert.equal(
      buildStudioHandoffUrl(session, badOrigin),
      "http://localhost:8000/?brand=nordic-wind-robotics",
    );
  }
});

test("resolveDesignMdFilename sanitizes unicode, punctuation, path traversal, and empty names", () => {
  assert.equal(resolveDesignMdFilename(makeBrandSession("Mustermann Präzisionstechnik")), "mustermann-prazisionstechnik-DESIGN.md");
  assert.equal(resolveDesignMdFilename(makeBrandSession("Müller & Söhne — GmbH / 2026!")), "muller-sohne-gmbh-2026-DESIGN.md");
  assert.equal(resolveDesignMdFilename(makeBrandSession("Nordic Wind Robotics")), "nordic-wind-robotics-DESIGN.md");
  assert.equal(resolveDesignMdFilename(makeBrandSession("../../../etc/passwd")), "etc-passwd-DESIGN.md");
  assert.equal(resolveDesignMdFilename(makeBrandSession("🔥🔥🔥")), "unnamed-DESIGN.md");
  assert.equal(resolveDesignMdFilename(makeBrandSession(undefined)), "unnamed-DESIGN.md");

  // Long brand names truncate cleanly without trailing double hyphens
  const longName = "Nordic Offshore Wind & Autonomous Blade Inspection Robotics GmbH";
  const filename = resolveDesignMdFilename(makeBrandSession(longName));
  assert.ok(filename.endsWith("-DESIGN.md"));
  assert.ok(!filename.includes("--DESIGN.md"), `unexpected double hyphen in ${filename}`);
  assert.match(filename, /^[a-z0-9-]+-DESIGN\.md$/);
});

test("brandDesignMd renders valid non-empty DESIGN.md with brand name and hex tokens for a synthesized v2 session", async () => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.MODEL_PROVIDER;
  await setModelProvider(null, { persist: false });

  const session = makeBrandSession("Nordic Wind Robotics", {
    website: "https://nordicwindrobotics.example.com",
    summary: "Autonomous turbine-blade inspection and maintenance drones for offshore wind operators.",
  });
  session.plan_confirmed = true;
  session.step = "done";
  session.tokens = [
    colorToken("color.primary", "#0B5D7A", "Fjord Teal"),
    colorToken("color.accent", "#E67E22", "Beacon Amber"),
    colorToken("color.background", "#FFFFFF", "Arctic Paper"),
    colorToken("color.text", "#1A2226", "Basalt Ink"),
    fontToken("font.heading", "Space Grotesk"),
    fontToken("font.body", "Inter"),
  ];

  // Synthesize v2 enrichment deterministically offline
  const synth = await synthesizeBrandIdentity(session);
  assert.equal(synth.mode, "fallback");
  session.enrichment = synth.enrichment;
  session.rule_set_version += 1;
  await saveSession(session);

  const master = await buildMasterBrand(session);
  assert.equal(master.brand_id, "nordic-wind-robotics");

  const md = brandDesignMd(master as unknown as MasterBrandJson);
  assert.ok(md.length > 200, "Expected substantial DESIGN.md output");
  assert.match(md, /^---\n/, "Expected YAML front matter header");
  assert.match(md, /^version: "alpha"$/m, "Expected alpha spec version");
  assert.ok(md.includes("Nordic Wind Robotics"), "Expected brand name in DESIGN.md");
  assert.ok(md.includes("#0B5D7A"), "Expected primary hex #0B5D7A in DESIGN.md");
  assert.ok(md.includes("#E67E22"), "Expected accent hex #E67E22 in DESIGN.md");
  assert.ok(md.includes("#1A2226"), "Expected text hex #1A2226 in DESIGN.md");
  assert.ok(md.includes("## Colors"), "Expected Colors section in DESIGN.md");
  assert.ok(md.includes("## Typography"), "Expected Typography section in DESIGN.md");

  // buildDesignMd wrapper returns identical brand markdown
  const bundled = buildDesignMd(master as unknown as MasterBrandJson, null);
  assert.equal(bundled.brand, md);

  // Live API endpoint /api/design-md?sessionId=... returns matching markdown
  const res = await designMdGet(new Request(`http://localhost:3100/api/design-md?sessionId=${encodeURIComponent(session.id)}`));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/markdown/i);
  assert.equal(await res.text(), md);
});
