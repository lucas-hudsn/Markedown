import { NextResponse } from "next/server";
import { publishPending, type Pending } from "@/lib/brand";
import { dbListActivity, dbListArtifacts } from "@/lib/db";
import { findBrandRecord, loadDesignSystemFile, saveBrand } from "@/lib/load-brand";
import { normalizeBrand } from "@/lib/seed";
import type { BrandV2Patch, MasterBrand } from "@/lib/types";
import { isAllowedEngineHost } from "@/lib/engine-host";

export const dynamic = "force-dynamic";

const DEFAULT_ENGINE_URL = "http://127.0.0.1:8000";
const ENGINE_SYNC_TIMEOUT_MS = 3_000;

const BLOCKED_MERGE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const IDENTITY_SHORTHAND_KEYS = new Set([
  "personas",
  "messaging_pillars",
  "competitor_positioning",
  "voice_profile",
  "locale_profile",
  "company_profile",
  "legal",
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function deepMergeObjects(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(source)) {
    if (BLOCKED_MERGE_KEYS.has(key) || value === undefined) continue;
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMergeObjects(out[key] as Record<string, unknown>, value);
    } else {
      // Arrays, primitives, and explicit nulls replace atomically.
      out[key] = structuredClone(value);
    }
  }
  return out;
}

function applyV2Patch(base: MasterBrand, patch: BrandV2Patch, bumpVersion: boolean): { next: MasterBrand; touchedSections: string[] } {
  const cloned = structuredClone(base) as unknown as Record<string, unknown>;
  const normalizedPatch: Record<string, unknown> = {};
  const identityShorthand: Record<string, unknown> = {};
  const touchedSections: string[] = [];

  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (BLOCKED_MERGE_KEYS.has(key) || value === undefined) continue;
    if (IDENTITY_SHORTHAND_KEYS.has(key)) {
      identityShorthand[key] = value;
      touchedSections.push(`identity.${key}`);
    } else if (
      key === "source_url" ||
      key === "meta" ||
      key === "identity" ||
      key === "visuals" ||
      key === "learned_preferences" ||
      key === "onboarding"
    ) {
      normalizedPatch[key] = value;
      if (isPlainObject(value)) {
        for (const subKey of Object.keys(value)) {
          if (!BLOCKED_MERGE_KEYS.has(subKey)) touchedSections.push(`${key}.${subKey}`);
        }
      } else {
        touchedSections.push(key);
      }
    }
  }

  if (Object.keys(identityShorthand).length > 0) {
    normalizedPatch.identity = isPlainObject(normalizedPatch.identity)
      ? deepMergeObjects(normalizedPatch.identity, identityShorthand)
      : identityShorthand;
  }

  const merged = deepMergeObjects(cloned, normalizedPatch) as unknown as MasterBrand;
  merged.brand_id = base.brand_id;

  const next = normalizeBrand(merged);
  for (const sectionPath of touchedSections) {
    if (
      sectionPath.startsWith("identity.") ||
      sectionPath.startsWith("visuals.")
    ) {
      next.onboarding.field_status[sectionPath] = "confirmed";
    }
  }

  next.updated_at = new Date().toISOString();
  if (bumpVersion) {
    next.onboarding.rule_set_version += 1;
  }

  return { next, touchedSections };
}

function resolveEngineBaseUrl(): string {
  const raw = process.env.AGENT_ENGINE_URL?.trim() || DEFAULT_ENGINE_URL;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol === "http:" &&
      isAllowedEngineHost(parsed.hostname) &&
      parsed.port &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.origin;
    }
  } catch {
    // Fall back to default localhost engine
  }
  return DEFAULT_ENGINE_URL;
}

/**
 * Fires a non-blocking `POST /api/brand/sync` to the Agentic Engine (:8000) so Platform edits
 * immediately recompile `DESIGN.md` and sync Qontext memory. Silently ignores offline/timeout errors.
 */
function triggerEngineBrandSync(brand: MasterBrand): void {
  const baseUrl = resolveEngineBaseUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENGINE_SYNC_TIMEOUT_MS);

  void fetch(`${baseUrl}/api/brand/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(brand),
    signal: controller.signal,
  })
    .catch(() => {
      // Agentic Engine (:8000) is offline or timed out — ignore gracefully.
    })
    .finally(() => {
      clearTimeout(timer);
    });
}

/** GET /api/brand?brandId=telli — returns active brand, design-systems index, artifacts, and activity. */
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

/** PATCH /api/brand — applies full MasterBrand saves, deep partial `v2Patch` updates, or pending drafts, and syncs to `:8000`. */
export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    brandId?: string;
    pending?: Pending;
    brand?: MasterBrand;
    v2Patch?: BrandV2Patch;
    actor?: string;
    summary?: string;
  } | null;

  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    // 1. Full brand replacement save
    if (body.brand && body.brand.brand_id) {
      const normalized = normalizeBrand(body.brand);
      const saved = await saveBrand(normalized, {
        actor: body.actor ?? "You",
        summary: body.summary,
      });
      triggerEngineBrandSync(saved.brand);
      const activity = await dbListActivity(saved.brand.brand_id, 40).catch(() => []);
      return NextResponse.json({ status: "saved", brand: saved.brand, activity });
    }

    const record = await findBrandRecord(body.brandId);
    if (!record) {
      return NextResponse.json({ error: "Brand not found" }, { status: 404 });
    }

    const pending = body.pending ?? {};
    const pendingEntries = Object.entries(pending);
    const hasV2Patch = isPlainObject(body.v2Patch) && Object.keys(body.v2Patch).length > 0;

    if (pendingEntries.length === 0 && !hasV2Patch) {
      return NextResponse.json({ status: "noop", brand: record.brand });
    }

    // 2. Deep partial v2Patch (with optional combined pending drafts)
    if (hasV2Patch && body.v2Patch) {
      const base = pendingEntries.length > 0 ? publishPending(record.brand, pending) : record.brand;
      const { next, touchedSections } = applyV2Patch(base, body.v2Patch, pendingEntries.length === 0);
      const summary =
        body.summary ??
        (touchedSections.length === 1
          ? `updated ${touchedSections[0]} (v${next.onboarding.rule_set_version}).`
          : `updated ${touchedSections.length || 1} brand section(s) (v${next.onboarding.rule_set_version}).`);
      const saved = await saveBrand(next, {
        actor: body.actor ?? "You",
        summary,
        patch: pendingEntries.length > 0 ? { pending, v2Patch: body.v2Patch } : body.v2Patch,
      });
      triggerEngineBrandSync(saved.brand);
      const activity = await dbListActivity(saved.brand.brand_id, 40).catch(() => []);
      return NextResponse.json({
        status: "patched",
        sections: touchedSections,
        count: touchedSections.length + pendingEntries.length,
        brand: saved.brand,
        activity,
      });
    }

    // 3. Pending draft publish
    const next = publishPending(record.brand, pending);
    const summary =
      body.summary ??
      (pendingEntries.length === 1
        ? `saved ${pendingEntries[0][1].label.toLowerCase()} (v${next.onboarding.rule_set_version}).`
        : `saved ${pendingEntries.length} changes (v${next.onboarding.rule_set_version}).`);
    const saved = await saveBrand(next, {
      actor: body.actor ?? "You",
      summary,
      patch: pending,
    });
    triggerEngineBrandSync(saved.brand);
    const activity = await dbListActivity(saved.brand.brand_id, 40).catch(() => []);
    return NextResponse.json({
      status: "published",
      count: pendingEntries.length,
      brand: saved.brand,
      activity,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save brand" },
      { status: 500 },
    );
  }
}
