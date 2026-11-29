// The logo Firecrawl's brand scan names is offered where the logo is chosen: below the app's own crops, marked
// as found by the scan, never confirmed. Recorded answers only: no key, no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { brandScanSource } from "@/lib/brandImport/source";
import { candidatePool } from "@/lib/design-overrides";
import { chooseLogos, scanLogo } from "@/lib/logo-choice";
import { buildMasterBrand } from "@/lib/master-brand";
import { buildMasterBrandV2 } from "@/lib/master-brand-v2";
import { createSession } from "@/lib/store";
import type { Session, SourceFile } from "@/lib/types";

async function scanFile(url = "https://www.firecrawl.dev/"): Promise<SourceFile> {
  const s = await brandScanSource(url, { mock: true });
  assert.ok(s);
  return {
    id: "f_scan", name: s.name, kind: s.kind, url: s.url, bytes: s.bytes, sha256: s.sha256, pages: 1, uploaded_at: "", thumbs: [], labels: s.labels,
    stats: { colors: 0, fonts: 0, declared: 0 }, found_by_guide: true, read_by: "firecrawl", scan: s.draft,
  };
}
const crop = (patch: Partial<NonNullable<SourceFile["logo"]>> = {}): NonNullable<SourceFile["logo"]> => ({
  image: "crop.png", has_svg: false, how: "top left on page 1", picked_by: "model", confidence: 0.9, tone: "dark", background: "#FFFFFF", candidates: 1, ...patch,
});
const own = (patch: Partial<SourceFile> = {}): SourceFile => ({
  id: "f_pdf", name: "invoice.pdf", kind: "pdf", bytes: 0, sha256: "x", pages: 1, uploaded_at: "", thumbs: [],
  labels: [{ page: 1, doc_type: "other", doc_type_label: "Other", confidence: 0.9, note: "" }], stats: { colors: 0, fonts: 0, declared: 0 }, logo: crop(), ...patch,
});
const sessionOf = (files: SourceFile[]): Session => ({ ...createSession(), files });

test("the scan's logo is read from the recorded answer: an inline SVG, offered by address", async () => {
  const f = await scanFile();
  const s = scanLogo(f);
  assert.ok(s);
  assert.equal(s.vector, true);
  assert.match(s.url, /^data:image\/svg\+xml/);
});

test("with no crop of the app's own, the scan's logo is offered for light backgrounds, marked as the scan's, never confirmed", async () => {
  const f = await scanFile();
  const c = chooseLogos([f]);
  assert.equal(c.on_light?.file_id, "f_scan");
  assert.equal(c.on_light?.found_by, "scan");
  assert.equal(c.on_light?.confirmed, false);
  assert.equal(c.on_light?.image, ""); // an SVG cannot be cropped: no PNG is claimed
  assert.equal(c.on_light?.vector, true);
  assert.equal(c.on_dark, null); // its colour is unknown: never offered for dark backgrounds
});

test("the app's own crops come first, even a poor one", async () => {
  const f = await scanFile();
  const dimmed = own({ logo: crop({ how: "image inside the home link in the header, behind an overlay", picked_by: "code", confidence: 0.2 }) });
  assert.equal(chooseLogos([f, dimmed]).on_light?.file_id, "f_pdf");
  // but a crop that cannot stand on a light page loses to it
  const white = own({ logo: crop({ tone: "light" }) });
  assert.equal(chooseLogos([white, f]).on_light?.file_id, "f_scan");
});

test("a scan that only found a browser icon or a share picture offers no logo", async () => {
  const f = await scanFile();
  f.scan!.assets = { ...f.scan!.assets, logoSource: "favicon" };
  assert.equal(scanLogo(f), null);
  assert.equal(chooseLogos([f]).on_light, null);
  f.scan!.assets = { ...f.scan!.assets, logoSource: "logo", logoUrl: "javascript:alert(1)" };
  assert.equal(scanLogo(f), null);
});

test("the owner can pick the scan's logo by hand; it is listed after the crops", async () => {
  const f = await scanFile();
  const s = sessionOf([own(), f]);
  const pool = candidatePool(s, "logo.on_light");
  assert.deepEqual(pool.map((e) => e.value), ["f_pdf", "f_scan"]);
  assert.match(pool[1].where, /brand scan.*not confirmed/);
  assert.equal(chooseLogos(s.files, [], { on_light: "f_scan" }).on_light?.found_by, "scan");
});

test("the brand file lists the scan's logo as a brand-scan value, never as confirmed", async () => {
  const f = await scanFile();
  const v1 = (await buildMasterBrand(sessionOf([f]))) as unknown as { visuals: { assets: { logo_light: string | null } }; onboarding: { field_status: Record<string, string>; logo: { picked_by: string; confirmed?: boolean; vector_copy: boolean }[] | null } };
  assert.match(v1.visuals.assets.logo_light ?? "", /^data:image\/svg\+xml/);
  assert.equal(v1.onboarding.field_status["visuals.assets.logo_light"], "brand_scan");
  assert.equal(v1.onboarding.field_status["visuals.assets.logo_dark"], "not_found");
  assert.deepEqual(v1.onboarding.logo?.map((l) => [l.picked_by, l.confirmed, l.vector_copy]), [["brand_scan", false, true]]);
  const v2 = (await buildMasterBrandV2(sessionOf([f]))) as unknown as { assets: { logos: Record<string, unknown>[] } };
  assert.deepEqual(v2.assets.logos.map((l) => [l.format, l.approved]), [["svg", false]]);
  // the v2 schema allows only these keys on a logo (additionalProperties: false)
  const allowed = new Set(["id", "variant", "for_background", "format", "url", "sha256", "width", "height", "clear_space", "min_size", "allowed_backgrounds", "status", "approved", "license_verified", "evidence"]);
  for (const l of v2.assets.logos) assert.deepEqual(Object.keys(l).filter((k) => !allowed.has(k)), []);
});

test("a crop of the app's own keeps the brand file's logo; the scan's is listed beside it", async () => {
  const f = await scanFile();
  const v1 = (await buildMasterBrand(sessionOf([own(), f]))) as unknown as { visuals: { assets: { logo_light: string } }; onboarding: { field_status: Record<string, string>; logo: unknown[] } };
  assert.match(v1.visuals.assets.logo_light, /crop\.png$/);
  assert.notEqual(v1.onboarding.field_status["visuals.assets.logo_light"], "brand_scan");
  assert.equal(v1.onboarding.logo.length, 2);
});
