import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DESIGN_SECTORS, sectorCompanies, sectorDesignDefault, sectorDesignPattern } from "@/lib/sector-design";

test("every sector and family of the taxonomy has an entry, also the ones with no company", () => {
  const taxonomy = JSON.parse(fs.readFileSync(path.join("data", "chatgpt_business_taxonomy.json"), "utf8")).taxonomy;
  assert.deepEqual(DESIGN_SECTORS, Object.keys(taxonomy));
  assert.equal(DESIGN_SECTORS.length, 21);
  for (const [sector, families] of Object.entries(taxonomy)) {
    for (const family of Object.keys(families as object)) assert.ok(sectorDesignPattern(sector, family), `${sector} > ${family}`);
  }
  const empty = sectorDesignPattern("Home, building and property services")!;
  assert.equal(empty.companies, 0);
  assert.equal(empty.coverage, "none");
});

test("a sector's companies add up to its count and each links to its file", () => {
  for (const sector of DESIGN_SECTORS) {
    const list = sectorCompanies(sector);
    assert.equal(list.length, sectorDesignPattern(sector)!.companies, sector);
    for (const c of list) assert.match(c.source_url, /^https:\/\/github\.com\/.+\/DESIGN\.md$/i, c.slug);
  }
  assert.equal(DESIGN_SECTORS.reduce((n, s) => n + sectorCompanies(s).length, 0), 701);
});

test("Zalando and Deutsche Bahn sit in their sectors with their brand colours", () => {
  const zalando = sectorCompanies("Shopping and retail", "Apparel and accessories").find((c) => c.slug === "zalando");
  assert.equal(zalando?.brand_hex, "#ff4c00");
  const db = sectorCompanies("Transportation and logistics", "Passenger transportation").find((c) => c.slug === "deutschebahn");
  assert.equal(db?.brand_hex, "#ec0016");
});

test("a default is offered only where coverage is strong", () => {
  assert.equal(sectorDesignDefault("Technology, media and communications", "Software and digital products")?.scope, "family");
  // a thin family falls back to its strong sector
  assert.equal(sectorDesignDefault("Finance, insurance and legal", "Insurance")?.scope, "sector");
  assert.equal(sectorDesignDefault("Transportation and logistics", "Passenger transportation"), undefined);
  assert.equal(sectorDesignDefault("Health and medical"), undefined);
  assert.equal(sectorDesignDefault("No such sector"), undefined);
});

test("the two DESIGN.md import fixtures are the files the sector data points to", () => {
  for (const slug of ["zalando", "deutschebahn"]) {
    const text = fs.readFileSync(path.join("fixtures", "design-md", slug, "DESIGN.md"), "utf8");
    assert.match(text, /^---\nname: /);
    const diagnostics = JSON.parse(fs.readFileSync(path.join("fixtures", "design-md", slug, "linter_diagnostics.json"), "utf8"));
    assert.equal(diagnostics.filter((d: { severity: string }) => d.severity === "error").length, 0);
    assert.equal(diagnostics.filter((d: { severity: string }) => d.severity === "warning").length, 31);
  }
});
