import { NextResponse } from "next/server";
import { findBrandRecord, loadDesignSystemFile } from "@/lib/load-brand";

export const dynamic = "force-dynamic";

/**
 * GET /api/design-systems?brandId=telli&docId=presentation
 * - Without docId: returns { index, firstDoc }
 * - With docId: returns { doc }
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const brandId = url.searchParams.get("brandId");
  const docId = url.searchParams.get("docId");

  const record = await findBrandRecord(brandId);
  if (!record) {
    return NextResponse.json({ error: "Brand not found" }, { status: 404 });
  }

  if (docId) {
    const doc = await loadDesignSystemFile(record.brand.brand_id, docId);
    if (!doc) {
      return NextResponse.json({ error: `Design system "${docId}" not found` }, { status: 404 });
    }
    return NextResponse.json({ doc });
  }

  const index = (await loadDesignSystemFile(record.brand.brand_id)) as {
    documents?: Array<{ id: string }>;
  } | null;

  if (!index) {
    return NextResponse.json({ index: null, doc: null });
  }

  const firstId = index.documents?.[0]?.id;
  const doc = firstId ? await loadDesignSystemFile(record.brand.brand_id, firstId) : null;
  return NextResponse.json({ index, doc });
}
