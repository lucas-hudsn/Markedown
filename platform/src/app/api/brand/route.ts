import { NextResponse } from "next/server";
import { publishPending, type Pending } from "@/lib/brand";
import { dbListActivity, dbListArtifacts } from "@/lib/db";
import { findBrandRecord, loadDesignSystemFile, saveBrand } from "@/lib/load-brand";
import type { MasterBrand } from "@/lib/types";

export const dynamic = "force-dynamic";

/** GET /api/brand?brandId=telli — returns active brand, design-systems index, artifacts, and activity from ClickHouse. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const brandId = url.searchParams.get("brandId");
  const record = await findBrandRecord(brandId);
  if (!record) {
    return NextResponse.json({ error: "Brand not found" }, { status: 404 });
  }
  const id = record.brand.brand_id;
  const [designSystems, artifacts, activity] = await Promise.all([
    loadDesignSystemFile(id).catch(() => null),
    dbListArtifacts(id).catch(() => []),
    dbListActivity(id, 40).catch(() => []),
  ]);
  return NextResponse.json({
    brand: record.brand,
    designSystems,
    artifacts,
    activity,
  });
}

/** PATCH /api/brand — applies pending drafts (or a full MasterBrand) and persists to ClickHouse. */
export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    brandId?: string;
    pending?: Pending;
    brand?: MasterBrand;
    actor?: string;
    summary?: string;
  } | null;

  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    if (body.brand && body.brand.brand_id) {
      const saved = await saveBrand(body.brand, {
        actor: body.actor ?? "You",
        summary: body.summary,
      });
      const activity = await dbListActivity(saved.brand.brand_id, 40).catch(() => []);
      return NextResponse.json({ status: "saved", brand: saved.brand, activity });
    }

    const record = await findBrandRecord(body.brandId);
    if (!record) {
      return NextResponse.json({ error: "Brand not found" }, { status: 404 });
    }

    const pending = body.pending ?? {};
    const entries = Object.entries(pending);
    if (entries.length === 0) {
      return NextResponse.json({ status: "noop", brand: record.brand });
    }

    const next = publishPending(record.brand, pending);
    const summary =
      body.summary ??
      (entries.length === 1
        ? `saved ${entries[0][1].label.toLowerCase()} (v${next.onboarding.rule_set_version}).`
        : `saved ${entries.length} changes (v${next.onboarding.rule_set_version}).`);
    const saved = await saveBrand(next, {
      actor: body.actor ?? "You",
      summary,
      patch: pending,
    });
    const activity = await dbListActivity(saved.brand.brand_id, 40).catch(() => []);
    return NextResponse.json({ status: "published", count: entries.length, brand: saved.brand, activity });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save brand" },
      { status: 500 },
    );
  }
}
