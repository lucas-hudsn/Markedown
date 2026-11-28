import { NextResponse } from "next/server";
import { dbDeleteArtifact, dbListArtifacts, dbUpsertArtifact } from "@/lib/db";
import type { Artifact } from "@/lib/demo";
import { findBrandRecord } from "@/lib/load-brand";

export const dynamic = "force-dynamic";

/** GET /api/artifacts?brandId=telli — list all artifacts for a brand from ClickHouse. */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const record = await findBrandRecord(searchParams.get("brandId"));
  if (!record) {
    return NextResponse.json({ error: "Brand not found" }, { status: 404 });
  }
  const artifacts = await dbListArtifacts(record.brand.brand_id);
  return NextResponse.json({ artifacts });
}

/** POST /api/artifacts — create or update an artifact (deck, presentation, document, or visual) in ClickHouse. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    brandId?: string;
    artifact?: Partial<Artifact>;
    actor?: string;
  } | null;

  if (!body?.artifact?.name) {
    return NextResponse.json({ error: "artifact.name is required" }, { status: 400 });
  }

  const record = await findBrandRecord(body.brandId);
  if (!record) {
    return NextResponse.json({ error: "Brand not found" }, { status: 404 });
  }

  const a = body.artifact;
  const name = a.name!.trim();
  const saved = await dbUpsertArtifact(
    record.brand.brand_id,
    {
      id: a.id || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `art-${Date.now()}`,
      name,
      type: a.type || "Document",
      category: a.category,
      designSystemId: a.designSystemId,
      score: typeof a.score === "number" ? a.score : 90,
      updated: a.updated || "Just now",
      status: a.status || "Draft",
      summary: a.summary || "",
      criticFindings: Array.isArray(a.criticFindings) ? a.criticFindings : [],
      usedTokens: a.usedTokens,
      html: a.html,
      slides: a.slides,
      imageUrl: a.imageUrl,
      prompt: a.prompt,
      model: a.model,
      createdAt: a.createdAt,
    },
    { actor: body.actor ?? "You" },
  );
  return NextResponse.json({ artifact: saved });
}

/** DELETE /api/artifacts?brandId=telli&artifactId=... — soft-delete an artifact in ClickHouse. */
export async function DELETE(req: Request) {
  const { searchParams } = new URL(req.url);
  const brandId = searchParams.get("brandId");
  const artifactId = searchParams.get("artifactId");
  if (!brandId || !artifactId) {
    return NextResponse.json({ error: "brandId and artifactId are required" }, { status: 400 });
  }
  await dbDeleteArtifact(brandId, artifactId);
  return NextResponse.json({ deleted: true, artifactId });
}
