import { NextResponse } from "next/server";
import { dbLogEvent, dbUpsertArtifact } from "@/lib/db";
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

  const started = Date.now();
  try {
    const result = await generateBrandAssetImage({
      brand: record.brand,
      prompt,
      kind,
    });
    const durationMs = Date.now() - started;

    const title =
      kind !== "visual"
        ? `${record.brand.identity.name} ${kind.replace("_", " ")}`
        : prompt.length > 48
          ? `${prompt.slice(0, 48)}…`
          : prompt;

    const artifact = await dbUpsertArtifact(
      record.brand.brand_id,
      {
        id: `vis-${Date.now().toString(36)}`,
        name: title,
        type: `Generated · ${kind.replace("_", " ")}`,
        category: "Visuals",
        score: 95,
        updated: "Just now",
        status: "Approved",
        summary: prompt || `Generated ${kind.replace("_", " ")} using ${result.model}.`,
        criticFindings: [],
        imageUrl: result.url,
        prompt: prompt || result.enforcedPrompt,
        model: result.model,
      },
      { actor: "Nano Banana", logActivity: false },
    ).catch(() => null);

    await dbLogEvent({
      brandId: record.brand.brand_id,
      eventType: "model_call",
      actor: "Nano Banana",
      summary: `generated ${kind} with ${result.model}`,
      durationMs,
      ok: true,
      payload: { kind, model: result.model, prompt, url: result.url },
    });

    return NextResponse.json({ ...result, artifact });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Image generation failed";
    await dbLogEvent({
      brandId: record.brand.brand_id,
      eventType: "model_call",
      actor: "Nano Banana",
      tone: "accent",
      summary: `failed to generate ${kind}: ${msg}`,
      durationMs: Date.now() - started,
      ok: false,
      payload: { kind, prompt, error: msg },
    });
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
