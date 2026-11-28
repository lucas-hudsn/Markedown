import { NextResponse } from "next/server";
import { publishPending, type Pending } from "@/lib/brand";
import { findBrandRecord, loadDesignSystemFile, saveBrand } from "@/lib/load-brand";
import type { MasterBrand } from "@/lib/types";

export const dynamic = "force-dynamic";

/** GET /api/brand?brandId=telli — returns the active master_brand.json + design-systems index. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const brandId = url.searchParams.get("brandId");
  const record = await findBrandRecord(brandId);
  if (!record) {
    return NextResponse.json({ error: "Brand not found" }, { status: 404 });
  }
  const designSystems = await loadDesignSystemFile(record.brand.brand_id);
  return NextResponse.json({
    brand: record.brand,
    designSystems,
  });
}

/** PATCH /api/brand — applies pending drafts (or a full MasterBrand) and writes master_brand.json to disk. */
export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    brandId?: string;
    pending?: Pending;
    brand?: MasterBrand;
  } | null;

  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    if (body.brand && body.brand.brand_id) {
      const saved = await saveBrand(body.brand);
      return NextResponse.json({ status: "saved", brand: saved.brand });
    }

    const record = await findBrandRecord(body.brandId);
    if (!record) {
      return NextResponse.json({ error: "Brand not found" }, { status: 404 });
    }

    const pending = body.pending ?? {};
    const count = Object.keys(pending).length;
    if (count === 0) {
      return NextResponse.json({ status: "noop", brand: record.brand });
    }

    const next = publishPending(record.brand, pending);
    const saved = await saveBrand(next);
    return NextResponse.json({ status: "published", count, brand: saved.brand });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save brand" },
      { status: 500 },
    );
  }
}
