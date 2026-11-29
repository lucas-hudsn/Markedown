// Step 1a of docs/plans/brand-variants.md: the unit tag, the labels behind contextsVisible, the backfill at the
// start of reanalyze, and the tags in the exports. The files are synthetic: named like the DB freight files and
// like telli's. No model, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildMasterBrand } from "@/lib/master-brand";
import { contextsVisible, findUnits, sourceLabels } from "@/lib/scope";
import { reanalyze } from "@/lib/engine";
import { createSession, saveUpload } from "@/lib/store";
import type { Measurement } from "@/lib/measure";
import type { SourceFile } from "@/lib/types";

const cargo = (name: string, text: string[]) => ({ id: name, name, text });
const DB = [
  cargo("db-cargo-preisliste-2026-01.pdf", ["Preisliste", "DB Cargo AG, Rheinstrasse 2, Mainz"]),
  cargo("db-cargo-leistungskatalog-2025-11.pdf", ["Leistungskatalog der DB Cargo AG"]),
  cargo("db-cargo-agb-2026-en.pdf", ["General terms. DB Cargo AG, Mainz"]),
  cargo("db-fahrgastrechte-formular-2025-02-de.pdf", ["DB Fernverkehr AG und DB Dialog GmbH"]),
  cargo("db-daten-und-fakten-2023-de.pdf", ["Daten und Fakten"]),
  cargo("db-cargo-company-deck.pdf", ["Our company"]), // no legal entity on its first pages: joins by name
];

test("the DB freight files show DB Cargo, the passenger files do not", () => {
  const found = findUnits(DB, "Deutsche Bahn");
  assert.deepEqual([...found.keys()].sort(), [DB[0].id, DB[1].id, DB[2].id, DB[5].id].sort());
  assert.ok([...found.values()].every((u) => u.unit === "DB Cargo"));
  assert.match(found.get(DB[0].id)!.why, /DB Cargo/);
});

test("a name on the pages alone, or in the file name alone, is no unit; the company itself is none", () => {
  assert.equal(findUnits([cargo("preisliste.pdf", ["DB Cargo AG"])]).size, 0);
  assert.equal(findUnits([cargo("db-cargo.pdf", ["Preisliste"])]).size, 0);
  assert.equal(findUnits([cargo("zalando-brand.pdf", ["Zalando SE"])]).size, 0);
  assert.equal(findUnits([cargo("deutsche-bahn-brand.pdf", ["Deutsche Bahn AG"])], "Deutsche Bahn").size, 0);
});

test("telli shows nothing new", () => {
  const telli = [cargo("telli-preisliste.pdf", ["telli GmbH, Berlin", "Unsere Preise"]), cargo("telli.de", ["Willkommen bei telli"])];
  assert.equal(findUnits(telli, "telli").size, 0);
  const files: SourceFile[] = [fileOf("telli-preisliste.pdf", {}), fileOf("telli.de", { kind: "web", url: "https://telli.de" })];
  assert.equal(contextsVisible({ files }), false);
});

function fileOf(name: string, patch: Partial<SourceFile>): SourceFile {
  return { id: name, name, kind: "pdf", bytes: 1, sha256: name, pages: 1, uploaded_at: "", thumbs: [], labels: [{ page: 1, doc_type: "other", doc_type_label: "Other", confidence: 1, note: "" }], stats: { colors: 1, fonts: 1, declared: 0 }, ...patch };
}

test("labels appear for a unit, for two sources of a second audience or language, never for a channel alone", () => {
  assert.equal(contextsVisible({ files: [{ scope: { unit: "DB Cargo" } }] }), true);
  assert.equal(contextsVisible({ files: [{ scope: { channel: "web" } }, { scope: { channel: "office" } }, {}] }), false);
  assert.equal(contextsVisible({ files: [{ scope: { audience: "investors" } }, {}] }), false);
  assert.equal(contextsVisible({ files: [{ scope: { audience: "investors" } }, { scope: { audience: "investors" } }] }), true);
  assert.equal(contextsVisible({ files: [{ scope: { locale: "de" } }, { scope: { locale: "en" } }, { scope: { locale: "en" } }] }), false);
  assert.equal(contextsVisible({ files: [{ scope: { locale: "de" } }, { scope: { locale: "de" } }, { scope: { locale: "en" } }, { scope: { locale: "en" } }] }), true);
});

test("the line of labels is plain English", () => {
  assert.deepEqual(sourceLabels({ scope: { unit: "DB Cargo", locale: "de" }, made_with: "Adobe InDesign 20", source_date: "2026-01" }), ["DB Cargo", "German", "designed document", "Jan 2026"]);
  assert.deepEqual(sourceLabels({}), []);
});

// ------------------------------------------------------------------------------- reanalyze and the exports

const measurement = (text: string[]): Measurement => ({
  pages: 1, page_area: [500000], body_size: 10, text, source: "pdf", declared: [], fills: [],
  runs: [{ page: 1, family: "Arial", size: 10, bold: false, color: "#231F20", chars: 200, area: 20000, bbox: [0, 0, 100, 10], sample: "x" } as never],
});

test("reanalyze tags sessions stored before the tags, copies them to the evidence, and the exports carry them", async () => {
  const s = createSession();
  s.company = { name: "Deutsche Bahn" } as never;
  const specs = [
    ["db-cargo-preisliste-2026-01.pdf", ["DB Cargo AG, Mainz"]],
    ["db-cargo-agb-2026-en.pdf", ["DB Cargo AG, Mainz"]],
    ["db-daten-und-fakten-2023-de.pdf", ["Daten und Fakten"]],
  ] as const;
  for (const [name, text] of specs) {
    s.files.push(fileOf(name, {}));
    await saveUpload(s.id, `${name}.measure.json`, JSON.stringify(measurement([...text])));
  }
  await reanalyze(s);
  const [a, b, c] = s.files;
  assert.equal(a.scope?.unit, "DB Cargo");
  assert.equal(b.scope?.unit, "DB Cargo");
  assert.equal(c.scope?.unit, undefined);
  assert.equal(a.source_date, "2026-01");
  assert.equal(c.scope?.locale, "de");
  const ev = s.evidence.filter((e) => e.source_ref === a.id);
  assert.ok(ev.length > 0 && ev.every((e) => e.scope?.unit === "DB Cargo" && e.source_date === "2026-01"));
  assert.equal(s.evidence.find((e) => e.source_ref === c.id)?.scope?.unit, undefined);

  const out = (await buildMasterBrand(s)) as { onboarding: { sources: { name: string; scope?: { unit?: string }; scope_why?: object }[] } };
  const src = out.onboarding.sources;
  assert.equal(src.find((x) => x.name === a.name)?.scope?.unit, "DB Cargo");
  assert.ok(src.find((x) => x.name === a.name)?.scope_why);

  // an owner's tag stays, and a second run changes nothing
  a.scope = { unit: "Freight" };
  await reanalyze(s);
  assert.equal(a.scope.unit, "Freight");
});

test("a session whose sources carry no tag has none in the brand file", async () => {
  const s = createSession();
  s.files.push(fileOf("telli-brand.pdf", {}));
  await saveUpload(s.id, "telli-brand.pdf.measure.json", JSON.stringify(measurement(["Hello"])));
  await reanalyze(s);
  const out = (await buildMasterBrand(s)) as { onboarding: { sources: object[] } };
  assert.deepEqual(Object.keys(out.onboarding.sources[0]).sort(), ["kind", "labelled_as", "name", "pages", "sha256", "url"]);
});
