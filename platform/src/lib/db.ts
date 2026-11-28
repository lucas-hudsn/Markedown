// Server-only: ClickHouse CRUD layer for all Markedown platform entities.
// Every complex document is stored losslessly in a ZSTD-compressed JSON `payload` column alongside
// typed columns for filtering, sorting, and analytics.

import crypto from "node:crypto";
import { fileHealth, fmtTime } from "./brand";
import { CH_DB, chCommand, chInsert, chQuery } from "./clickhouse";
import type { ChatImageAttachment, Message, ToolCallSummary } from "./copilot";
import { artifactCategory, type ActivityEntry, type Artifact, type Tone } from "./demo";
import { ensureSeeded, normalizeBrand } from "./seed";
import type { BrandSource, MasterBrand, OnboardingExtension } from "./types";

// --------------------------------------------------------------------------- Brands

export async function dbListBrands(): Promise<MasterBrand[]> {
  await ensureSeeded();
  const rows = await chQuery<{ payload: string }>(
    `SELECT payload FROM ${CH_DB}.brands FINAL WHERE is_deleted = 0 ORDER BY name ASC`,
  );
  const out: MasterBrand[] = [];
  for (const r of rows) {
    try {
      const parsed = JSON.parse(r.payload) as Omit<MasterBrand, "onboarding"> & {
        onboarding?: Partial<OnboardingExtension>;
      };
      out.push(normalizeBrand(parsed));
    } catch {
      // Skip malformed row
    }
  }
  return out;
}

export async function dbGetBrand(brandId?: string | null): Promise<MasterBrand | null> {
  await ensureSeeded();
  const rows = brandId
    ? await chQuery<{ payload: string }>(
        `SELECT payload FROM ${CH_DB}.brands FINAL WHERE brand_id = {brandId: String} AND is_deleted = 0 LIMIT 1`,
        { brandId },
      )
    : await chQuery<{ payload: string }>(
        `SELECT payload FROM ${CH_DB}.brands FINAL WHERE is_deleted = 0 ORDER BY name ASC LIMIT 1`,
      );
  if (!rows[0]?.payload) return null;
  const parsed = JSON.parse(rows[0].payload) as Omit<MasterBrand, "onboarding"> & {
    onboarding?: Partial<OnboardingExtension>;
  };
  return normalizeBrand(parsed);
}

export async function dbGetBrandFile(brandId: string): Promise<Record<string, unknown> | null> {
  await ensureSeeded();
  const rows = await chQuery<{ brand_file_json: string }>(
    `SELECT brand_file_json FROM ${CH_DB}.brands FINAL WHERE brand_id = {brandId: String} AND is_deleted = 0 LIMIT 1`,
    { brandId },
  );
  const raw = rows[0]?.brand_file_json;
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function dbSaveBrand(
  brand: MasterBrand,
  opts?: {
    actor?: string;
    summary?: string;
    tone?: Tone;
    patch?: unknown;
    brandFileJson?: string;
  },
): Promise<MasterBrand> {
  await ensureSeeded();
  const existing =
    opts?.brandFileJson !== undefined
      ? opts.brandFileJson
      : (
          await chQuery<{ brand_file_json: string }>(
            `SELECT brand_file_json FROM ${CH_DB}.brands FINAL WHERE brand_id = {brandId: String} LIMIT 1`,
            { brandId: brand.brand_id },
          )
        )[0]?.brand_file_json ?? "";

  const nowMs = Date.now();
  const nowIso = brand.updated_at || new Date(nowMs).toISOString();
  const health = fileHealth(brand, {});

  await chInsert("brands", [
    {
      brand_id: brand.brand_id,
      name: brand.identity.name,
      sector: brand.onboarding.sector?.sector ?? "",
      source_url: brand.source_url ?? "",
      rule_set_version: brand.onboarding.rule_set_version,
      health_pct: health.pct,
      updated_at: nowIso,
      updated_ms: nowMs,
      is_deleted: 0,
      payload: JSON.stringify(brand),
      brand_file_json: existing,
    },
  ]);

  const actor = opts?.actor ?? "You";
  const summary =
    opts?.summary ?? `saved brand update to ClickHouse (v${brand.onboarding.rule_set_version}).`;
  await dbLogEvent({
    brandId: brand.brand_id,
    eventType: "activity",
    actor,
    tone: opts?.tone ?? "sage",
    summary,
    payload: { rule_set_version: brand.onboarding.rule_set_version, patch: opts?.patch ?? null },
  });
  await dbLogEvent({
    brandId: brand.brand_id,
    eventType: "brand_revision",
    actor,
    tone: opts?.tone ?? "sage",
    summary,
    payload: { rule_set_version: brand.onboarding.rule_set_version, patch: opts?.patch ?? null },
  });

  return brand;
}

// --------------------------------------------------------------------------- Design Systems

export async function dbGetDesignSystem(
  brandId: string,
  docId?: string,
): Promise<Record<string, unknown> | null> {
  await ensureSeeded();
  const key = docId ? docId.replace(/[^a-z0-9_-]/gi, "") : "_index";
  if (!key) return null;
  const rows = await chQuery<{ payload: string }>(
    `SELECT payload FROM ${CH_DB}.design_systems FINAL
     WHERE brand_id = {brandId: String} AND doc_id = {docId: String} AND is_deleted = 0
     LIMIT 1`,
    { brandId, docId: key },
  );
  if (!rows[0]?.payload) return null;
  try {
    return JSON.parse(rows[0].payload) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------------- Sources

export interface StoredSourceRecord {
  source_key: string;
  name: string;
  kind: string;
  url: string;
  labelled_as: string;
  pages: number;
  total_evidence: number;
  local_path: string;
  preview: {
    source: BrandSource;
    remoteUrl: string | null;
    originNote: string | null;
    uploadedAt: string | null;
    labels: Array<{ page: number; doc_type: string; confidence: number | null; note: string }>;
    colors: Array<{ value: string; role: string; count: number; salience: number }>;
    fonts: Array<{ value: string; role: string; count: number; salience: number }>;
    samples: Array<{
      page: number;
      location: string;
      kind: string;
      role: string;
      value: string;
      sample: string | null;
      detail: string | null;
    }>;
    coveredDocs: string[];
    totalEvidence: number;
  };
}

export async function dbGetSource(
  brandId: string,
  sha256: string,
  name: string,
): Promise<StoredSourceRecord | null> {
  await ensureSeeded();
  const rows = await chQuery<{
    source_key: string;
    name: string;
    kind: string;
    url: string;
    labelled_as: string;
    pages: number;
    total_evidence: number;
    local_path: string;
    payload: string;
  }>(
    `SELECT source_key, name, kind, url, labelled_as, pages, total_evidence, local_path, payload
     FROM ${CH_DB}.sources FINAL
     WHERE brand_id = {brandId: String}
       AND is_deleted = 0
       AND (({sha256: String} != '' AND source_key = {sha256: String}) OR ({name: String} != '' AND name = {name: String}))
     LIMIT 1`,
    { brandId, sha256, name },
  );
  const r = rows[0];
  if (!r) return null;
  return {
    source_key: r.source_key,
    name: r.name,
    kind: r.kind,
    url: r.url,
    labelled_as: r.labelled_as,
    pages: Number(r.pages),
    total_evidence: Number(r.total_evidence),
    local_path: r.local_path,
    preview: JSON.parse(r.payload) as StoredSourceRecord["preview"],
  };
}

// --------------------------------------------------------------------------- Artifacts

export async function dbListArtifacts(brandId: string): Promise<Artifact[]> {
  await ensureSeeded();
  const rows = await chQuery<{ payload: string; updated_at: string }>(
    `SELECT payload, updated_at FROM ${CH_DB}.artifacts FINAL
     WHERE brand_id = {brandId: String} AND is_deleted = 0
     ORDER BY updated_ms DESC`,
    { brandId },
  );
  const out: Artifact[] = [];
  for (const r of rows) {
    try {
      const a = JSON.parse(r.payload) as Artifact;
      out.push(a);
    } catch {
      // Skip malformed row
    }
  }
  return out;
}

export async function dbGetArtifact(brandId: string, query: string): Promise<Artifact | null> {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const list = await dbListArtifacts(brandId);
  return (
    list.find((a) => a.id.toLowerCase() === q || a.name.toLowerCase() === q) ??
    list.find((a) => a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q)) ??
    null
  );
}

export async function dbUpsertArtifact(
  brandId: string,
  artifact: Artifact,
  opts?: { actor?: string; logActivity?: boolean },
): Promise<Artifact> {
  await ensureSeeded();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const normalized: Artifact = {
    ...artifact,
    id: artifact.id || `art-${nowMs.toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
    updated: artifact.updated || "Just now",
    createdAt: artifact.createdAt || nowIso,
    category: artifact.category || artifactCategory(artifact),
  };

  await chInsert("artifacts", [
    {
      brand_id: brandId,
      artifact_id: normalized.id,
      name: normalized.name,
      type: normalized.type,
      category: normalized.category ?? artifactCategory(normalized),
      design_system_id: normalized.designSystemId ?? "",
      score: Math.max(0, Math.min(100, Math.round(normalized.score))),
      status: normalized.status,
      updated_at: nowIso,
      updated_ms: nowMs,
      is_deleted: 0,
      payload: JSON.stringify(normalized),
    },
  ]);

  if (opts?.logActivity !== false) {
    await dbLogEvent({
      brandId,
      eventType: "activity",
      actor: opts?.actor ?? "Platform",
      tone: normalized.status === "Needs fixes" ? "accent" : "sage",
      summary: `saved artifact "${normalized.name}" (${normalized.type}, score ${normalized.score}).`,
      payload: { artifact_id: normalized.id, status: normalized.status, score: normalized.score },
    });
  }

  return normalized;
}

export async function dbDeleteArtifact(brandId: string, artifactId: string): Promise<void> {
  await ensureSeeded();
  const nowMs = Date.now();
  await chInsert("artifacts", [
    {
      brand_id: brandId,
      artifact_id: artifactId,
      name: "",
      type: "",
      category: "",
      design_system_id: "",
      score: 0,
      status: "Draft",
      updated_at: new Date(nowMs).toISOString(),
      updated_ms: nowMs,
      is_deleted: 1,
      payload: "{}",
    },
  ]);
}

// --------------------------------------------------------------------------- Chat History

interface ChatRow {
  msg_id: string;
  role: string;
  text: string;
  model: string;
  payload: string;
  created_at: string;
}

export async function dbGetChatMessages(brandId: string, channel = "copilot"): Promise<Message[]> {
  await ensureSeeded();
  const rows = await chQuery<ChatRow>(
    `SELECT msg_id, role, text, model, payload, created_at
     FROM ${CH_DB}.chat_messages
     WHERE brand_id = {brandId: String} AND channel = {channel: String}
     ORDER BY created_at ASC, seq ASC
     LIMIT 200`,
    { brandId, channel },
  );
  return rows.map((r) => {
    let extra: { refs?: string[]; tools?: ToolCallSummary[]; images?: ChatImageAttachment[] } = {};
    try {
      extra = JSON.parse(r.payload) as typeof extra;
    } catch {
      // Ignore invalid metadata
    }
    return {
      from: r.role === "user" ? "user" : "agent",
      text: r.text,
      ...(extra.refs?.length ? { refs: extra.refs } : {}),
      ...(extra.tools?.length ? { tools: extra.tools } : {}),
      ...(extra.images?.length ? { images: extra.images } : {}),
    };
  });
}

let chatSeq = 0;

export async function dbAppendChatMessages(
  brandId: string,
  entries: Array<{
    role: "user" | "agent";
    text: string;
    via?: string;
    model?: string;
    refs?: string[];
    tools?: ToolCallSummary[];
    images?: ChatImageAttachment[];
    actions?: unknown[];
    createdAt?: string;
  }>,
  opts?: { sessionId?: string; channel?: string },
): Promise<void> {
  if (entries.length === 0) return;
  await ensureSeeded();
  const baseMs = Date.now();
  const rows = entries.map((m, i) => ({
    msg_id: crypto.randomUUID(),
    brand_id: brandId,
    session_id: opts?.sessionId ?? "default",
    channel: opts?.channel ?? "copilot",
    seq: ++chatSeq + i,
    role: m.role,
    text: m.text,
    via: m.via ?? "text",
    model: m.model ?? "",
    payload: JSON.stringify({
      ...(m.refs?.length ? { refs: m.refs } : {}),
      ...(m.tools?.length ? { tools: m.tools } : {}),
      ...(m.images?.length ? { images: m.images } : {}),
      ...(m.actions?.length ? { actions: m.actions } : {}),
    }),
    created_at: m.createdAt ?? new Date(baseMs + i).toISOString(),
  }));
  await chInsert("chat_messages", rows);
}

export async function dbClearChatMessages(brandId: string, channel = "copilot"): Promise<void> {
  await ensureSeeded();
  await chCommand(
    `DELETE FROM ${CH_DB}.chat_messages WHERE brand_id = {brandId: String} AND channel = {channel: String}`,
    { brandId, channel },
  );
}

// --------------------------------------------------------------------------- Events & Telemetry

export async function dbListActivity(brandId: string, limit = 40): Promise<ActivityEntry[]> {
  await ensureSeeded();
  const rows = await chQuery<{
    actor: string;
    tone: string;
    summary: string;
    payload: string;
    created_at: string;
  }>(
    `SELECT actor, tone, summary, payload, created_at
     FROM ${CH_DB}.events
     WHERE brand_id = {brandId: String} AND event_type = 'activity'
     ORDER BY created_at DESC
     LIMIT {limit: UInt32}`,
    { brandId, limit },
  );
  return rows.map((r) => {
    const tone: Tone = r.tone === "sage" || r.tone === "accent" ? r.tone : "neutral";
    // Preserve friendly seeded timestamps (like "13:40") if stored in payload, else format UTC HH:MM.
    let time = "";
    try {
      const p = JSON.parse(r.payload) as { time?: string };
      if (p.time) time = p.time;
    } catch {
      // Ignore
    }
    if (!time) {
      const iso = r.created_at.includes("T") ? r.created_at : r.created_at.replace(" ", "T") + "Z";
      time = fmtTime(iso);
    }
    return { time, agent: r.actor, text: r.summary, tone };
  });
}

export async function dbLogEvent(opts: {
  brandId: string;
  eventType: "activity" | "brand_revision" | "model_call";
  actor: string;
  tone?: Tone;
  summary: string;
  durationMs?: number;
  ok?: boolean;
  payload?: unknown;
}): Promise<void> {
  try {
    await chInsert("events", [
      {
        event_id: crypto.randomUUID(),
        brand_id: opts.brandId,
        event_type: opts.eventType,
        actor: opts.actor,
        tone: opts.tone ?? "neutral",
        summary: opts.summary,
        duration_ms: Math.max(0, Math.round(opts.durationMs ?? 0)),
        ok: opts.ok === false ? 0 : 1,
        payload: JSON.stringify(opts.payload ?? {}),
        created_at: new Date().toISOString(),
      },
    ]);
  } catch (err) {
    console.error("[clickhouse] failed to log event:", err instanceof Error ? err.message : err);
  }
}

// --------------------------------------------------------------------------- Binary Files

export async function dbSaveFile(
  scope: string,
  fileKey: string,
  data: Uint8Array | Buffer | string,
  contentType = "application/octet-stream",
): Promise<void> {
  await ensureSeeded();
  const buf = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
  const nowMs = Date.now();
  await chInsert("files", [
    {
      scope,
      file_key: fileKey,
      content_type: contentType,
      size_bytes: buf.byteLength,
      updated_at: new Date(nowMs).toISOString(),
      updated_ms: nowMs,
      is_deleted: 0,
      data_base64: buf.toString("base64"),
    },
  ]);
}

export async function dbReadFile(
  scope: string,
  fileKey: string,
): Promise<{ data: Buffer; contentType: string } | null> {
  await ensureSeeded();
  const rows = await chQuery<{ data_base64: string; content_type: string }>(
    `SELECT data_base64, content_type FROM ${CH_DB}.files FINAL
     WHERE scope = {scope: String} AND file_key = {fileKey: String} AND is_deleted = 0
     LIMIT 1`,
    { scope, fileKey },
  );
  const r = rows[0];
  if (!r) return null;
  return { data: Buffer.from(r.data_base64, "base64"), contentType: r.content_type || "application/octet-stream" };
}

export async function dbHasFile(scope: string, fileKey: string): Promise<boolean> {
  await ensureSeeded();
  const rows = await chQuery<{ ok: number }>(
    `SELECT 1 AS ok FROM ${CH_DB}.files FINAL
     WHERE scope = {scope: String} AND file_key = {fileKey: String} AND is_deleted = 0
     LIMIT 1`,
    { scope, fileKey },
  );
  return rows.length > 0;
}
