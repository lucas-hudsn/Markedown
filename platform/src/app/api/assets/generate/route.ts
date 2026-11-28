import { NextResponse } from "next/server";
import { generateBrandAssetImage, type AssetKind } from "@/lib/image-gen";
import { findBrandRecord } from "@/lib/load-brand";

export const dynamic = "force-dynamic";

const VALID_KINDS: AssetKind[] = ["visual", "hero_image", "logo_light", "logo_dark", "favicon"];

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    brandId?: string;
    prompt?: string;
    kind?: AssetKind;
  } | null;

  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const kind: AssetKind = body.kind && VALID_KINDS.includes(body.kind) ? body.kind : "visual";
  const prompt = (body.prompt ?? "").trim();
  if (!prompt && kind === "visual") {
    return NextResponse.json({ error: "prompt is required" }, { status: 400 });
  }

  const record = await findBrandRecord(body.brandId);
  if (!record) {
    return NextResponse.json({ error: `Brand "${body.brandId ?? ""}" not found` }, { status: 404 });
  }

  try {
    const result = await generateBrandAssetImage({
      brand: record.brand,
      prompt,
      kind,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Image generation failed" },
      { status: 502 },
    );
  }
}
