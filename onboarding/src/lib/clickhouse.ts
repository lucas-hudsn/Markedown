// Server-only: ClickHouse client and persistence sync for onboarding sessions, brands, design systems,
// sources, transcripts, and model calls.

import crypto from "node:crypto";
import { ClickHouseLogLevel, createClient, type ClickHouseClient } from "@clickhouse/client";
import { config } from "./config";
import type { ModelCall, Session } from "./types";

const CH_DB = /^[a-zA-Z0-9_]+$/.test(config.clickhouse.database) ? config.clickhouse.database : "markedown";

const globalCh = globalThis as unknown as {
  __onbCh?: ClickHouseClient;
  __onbChSchema?: Promise<void>;
};

export function getClickHouse(): ClickHouseClient {
  if (!globalCh.__onbCh) {
    globalCh.__onbCh = createClient({
      url: config.clickhouse.url,
      username: config.clickhouse.username,
      password: config.clickhouse.password,
      database: "default",
      request_timeout: 15_000,
      log: { level: ClickHouseLogLevel.OFF },
      clickhouse_settings: {
        date_time_input_format: "best_effort",
      },
    });
  }
  return globalCh.__onbCh;
}

const SCHEMA_STATEMENTS = [
  `CREATE DATABASE IF NOT EXISTS ${CH_DB}`,
  `CREATE TABLE IF NOT EXISTS ${CH_DB}.brands (
    brand_id LowCardinality(String),
    name String,
    sector LowCardinality(String),
    source_url String,
    rule_set_version UInt32,
    health_pct UInt8,
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    is_deleted UInt8 DEFAULT 0,
    payload String CODEC(ZSTD(3)),
    brand_file_json String CODEC(ZSTD(3))
  ) ENGINE = ReplacingMergeTree(updated_ms)
  ORDER BY (brand_id)`,
  `CREATE TABLE IF NOT EXISTS ${CH_DB}.design_systems (
    brand_id LowCardinality(String),
    doc_id LowCardinality(String),
    label String,
    archetype LowCardinality(String),
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    is_deleted UInt8 DEFAULT 0,
    payload String CODEC(ZSTD(3))
  ) ENGINE = ReplacingMergeTree(updated_ms)
  ORDER BY (brand_id, doc_id)`,
  `CREATE TABLE IF NOT EXISTS ${CH_DB}.design_md (
    brand_id LowCardinality(String),
    doc_id LowCardinality(String),
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    is_deleted UInt8 DEFAULT 0,
    content String CODEC(ZSTD(3))
  ) ENGINE = ReplacingMergeTree(updated_ms)
  ORDER BY (brand_id, doc_id)`,
  `CREATE TABLE IF NOT EXISTS ${CH_DB}.sources (
    brand_id LowCardinality(String),
    source_key String,
    name String,
    kind LowCardinality(String),
    url String,
    labelled_as LowCardinality(String),
    pages UInt32,
    total_evidence UInt32,
    local_path String,
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    is_deleted UInt8 DEFAULT 0,
    payload String CODEC(ZSTD(3))
  ) ENGINE = ReplacingMergeTree(updated_ms)
  ORDER BY (brand_id, source_key)`,
  `CREATE TABLE IF NOT EXISTS ${CH_DB}.chat_messages (
    msg_id String,
    brand_id LowCardinality(String),
    session_id String,
    channel LowCardinality(String),
    seq UInt32,
    role LowCardinality(String),
    text String,
    via LowCardinality(String),
    model LowCardinality(String),
    payload String CODEC(ZSTD(3)),
    created_at DateTime64(3, 'UTC')
  ) ENGINE = MergeTree()
  ORDER BY (brand_id, channel, created_at, seq)`,
  `CREATE TABLE IF NOT EXISTS ${CH_DB}.events (
    event_id String,
    brand_id LowCardinality(String),
    event_type LowCardinality(String),
    actor LowCardinality(String),
    tone LowCardinality(String),
    summary String,
    duration_ms UInt32,
    ok UInt8,
    payload String CODEC(ZSTD(3)),
    created_at DateTime64(3, 'UTC')
  ) ENGINE = MergeTree()
  ORDER BY (brand_id, event_type, created_at, event_id)`,
  `CREATE TABLE IF NOT EXISTS ${CH_DB}.onboarding_sessions (
    session_id String,
    brand_id LowCardinality(String),
    step LowCardinality(String),
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    payload String CODEC(ZSTD(3))
  ) ENGINE = ReplacingMergeTree(updated_ms)
  ORDER BY (session_id)`,
  `CREATE TABLE IF NOT EXISTS ${CH_DB}.files (
    scope LowCardinality(String),
    file_key String,
    content_type LowCardinality(String),
    size_bytes UInt64,
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    is_deleted UInt8 DEFAULT 0,
    data_base64 String CODEC(ZSTD(3))
  ) ENGINE = ReplacingMergeTree(updated_ms)
  ORDER BY (scope, file_key)`,
];

export async function ensureSchema(): Promise<void> {
  if (!globalCh.__onbChSchema) {
    globalCh.__onbChSchema = (async () => {
      const ch = getClickHouse();
      for (const stmt of SCHEMA_STATEMENTS) {
        await ch.command({ query: stmt });
      }
    })().catch((err) => {
      globalCh.__onbChSchema = undefined;
      throw err;
    });
  }
  return globalCh.__onbChSchema;
}

export async function chPing(): Promise<boolean> {
  try {
    const res = await getClickHouse().ping();
    return res.success;
  } catch {
    return false;
  }
}

export async function chQuery<T = Record<string, unknown>>(
  query: string,
  query_params?: Record<string, unknown>,
): Promise<T[]> {
  await ensureSchema();
  const rs = await getClickHouse().query({ query, query_params, format: "JSONEachRow" });
  return rs.json<T>();
}

export async function chInsert<T extends Record<string, unknown>>(table: string, values: T[]): Promise<void> {
  if (values.length === 0) return;
  await ensureSchema();
  await getClickHouse().insert({
    table: `${CH_DB}.${table}`,
    values,
    format: "JSONEachRow",
    clickhouse_settings: {
      async_insert: 1,
      wait_for_async_insert: 1,
      date_time_input_format: "best_effort",
    },
  });
}

// Track how many transcript turns and model calls were already flushed per session to avoid duplicates.
const syncedTranscript = new Map<string, number>();
const syncedModelCalls = new Map<string, Set<string>>();

export async function chLoadSession(sessionId: string): Promise<Session | null> {
  // A ClickHouse error propagates: null means "queried fine, no such session".
  const rows = await chQuery<{ payload: string }>(
    `SELECT payload FROM ${CH_DB}.onboarding_sessions FINAL WHERE session_id = {sessionId: String} LIMIT 1`,
    { sessionId },
  );
  if (!rows[0]?.payload) return null;
  try {
    const session = JSON.parse(rows[0].payload) as Session;
    syncedTranscript.set(session.id, session.transcript.length);
    syncedModelCalls.set(session.id, new Set(session.model_calls.map((c) => c.id)));
    return session;
  } catch {
    return null; // a corrupt row
  }
}

export async function chSaveSession(session: Session, brandId: string): Promise<void> {
  const nowMs = Date.now();
  await chInsert("onboarding_sessions", [
    {
      session_id: session.id,
      brand_id: brandId,
      step: session.step,
      updated_at: session.updated_at || new Date(nowMs).toISOString(),
      updated_ms: nowMs,
      payload: JSON.stringify(session),
    },
  ]);

  // Append newly added transcript turns to `chat_messages`
  const prevTurns = syncedTranscript.get(session.id) ?? 0;
  if (session.transcript.length > prevTurns) {
    const fresh = session.transcript.slice(prevTurns);
    await chInsert(
      "chat_messages",
      fresh.map((t, idx) => ({
        msg_id: crypto.randomUUID(),
        brand_id: brandId || session.id,
        session_id: session.id,
        channel: "onboarding",
        seq: prevTurns + idx + 1,
        role: t.who === "user" ? "user" : "agent",
        text: t.text,
        via: t.via ?? "text",
        model: "",
        payload: "{}",
        created_at: t.at || new Date(nowMs + idx).toISOString(),
      })),
    );
    syncedTranscript.set(session.id, session.transcript.length);
  }

  // Append newly recorded model calls to `events` (never truncated in ClickHouse)
  const seen = syncedModelCalls.get(session.id) ?? new Set<string>();
  const freshCalls = session.model_calls.filter((c) => !seen.has(c.id));
  if (freshCalls.length > 0) {
    await chInsert(
      "events",
      freshCalls.map((c) => ({
        event_id: c.id || crypto.randomUUID(),
        brand_id: brandId || session.id,
        event_type: "model_call",
        actor: "Onboarding",
        tone: c.ok ? "neutral" : "accent",
        summary: `${c.model}: ${c.purpose}${c.error ? ` (${c.error})` : ""}`,
        duration_ms: Math.max(0, Math.round(c.ms)),
        ok: c.ok ? 1 : 0,
        payload: JSON.stringify({ ...c, _session_id: session.id }),
        created_at: c.at || new Date(nowMs).toISOString(),
      })),
    );
    for (const c of freshCalls) seen.add(c.id);
    syncedModelCalls.set(session.id, seen);
  }
}

export async function chLoadModelCalls(sessionId: string): Promise<ModelCall[]> {
  const rows = await chQuery<{ payload: string }>(
    `SELECT payload FROM ${CH_DB}.events
     WHERE event_type = 'model_call' AND JSONExtractString(payload, '_session_id') = {sessionId: String}
     ORDER BY created_at ASC`,
    { sessionId },
  );
  const calls: ModelCall[] = [];
  for (const r of rows) {
    try {
      calls.push(JSON.parse(r.payload) as ModelCall);
    } catch {}
  }
  return calls;
}

export async function chListSessionIds(): Promise<string[]> {
  const rows = await chQuery<{ session_id: string }>(
    `SELECT session_id FROM ${CH_DB}.onboarding_sessions FINAL ORDER BY updated_ms DESC`,
  );
  return rows.map((r) => r.session_id);
}

export async function chSaveFile(
  scope: string,
  fileKey: string,
  data: Uint8Array | Buffer | string,
  contentType = "application/octet-stream",
): Promise<void> {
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

export async function chReadFile(
  scope: string,
  fileKey: string,
): Promise<{ data: Buffer; contentType: string } | null> {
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

export async function chDeleteFile(scope: string, fileKey: string): Promise<void> {
  const nowMs = Date.now();
  await chInsert("files", [
    {
      scope,
      file_key: fileKey,
      content_type: "",
      size_bytes: 0,
      updated_at: new Date(nowMs).toISOString(),
      updated_ms: nowMs,
      is_deleted: 1,
      data_base64: "",
    },
  ]);
}

export async function chSyncBrandOutputs(opts: {
  session: Session;
  masterBrand: Record<string, unknown>;
  profile: Record<string, unknown>;
  designSystems: { index: Record<string, unknown>; documents: Record<string, Record<string, unknown>> } | null;
  /** DESIGN.md text, written once onboarding is done: the brand's (doc_id "_brand") and one per document. */
  designMd?: { brand: string; documents: Record<string, string> } | null;
}): Promise<void> {
  // The tests run with the memory store (tests/setup.mjs sets this): they must not write their invented brands
  // into the shared brand store that platform/ lists.
  if (process.env.ONBOARDING_MEMORY_FALLBACK === "1") return;
  const { session, masterBrand, profile, designSystems, designMd } = opts;
  const brandId = String(masterBrand.brand_id ?? "").trim();
  if (!brandId) return;

  const nowMs = Date.now();
  const nowIso = String(masterBrand.updated_at ?? new Date(nowMs).toISOString());
  const identity = (masterBrand.identity ?? {}) as { name?: string };
  const ob = (masterBrand.onboarding ?? {}) as {
    sector?: { sector?: string };
    field_status?: Record<string, string>;
    sources?: Array<{
      name: string;
      kind: string;
      url: string | null;
      pages: number;
      labelled_as: string;
      sha256: string;
    }>;
  };
  const fsKeys = Object.keys(ob.field_status ?? {});
  const found = fsKeys.filter((k) => ob.field_status?.[k] !== "not_found").length;
  const healthPct = fsKeys.length ? Math.round((found / fsKeys.length) * 100) : 0;

  // 1. Upsert brand + full profile JSON
  await chInsert("brands", [
    {
      brand_id: brandId,
      name: identity.name ?? session.company?.name ?? brandId,
      sector: ob.sector?.sector ?? session.company?.sector ?? "",
      source_url: String(masterBrand.source_url ?? ""),
      rule_set_version: session.rule_set_version,
      health_pct: healthPct,
      updated_at: nowIso,
      updated_ms: nowMs,
      is_deleted: 0,
      payload: JSON.stringify(masterBrand),
      brand_file_json: JSON.stringify(profile),
    },
  ]);

  // 2. Upsert design systems (`_index` + every document)
  if (designSystems) {
    const dsRows: Record<string, unknown>[] = [
      {
        brand_id: brandId,
        doc_id: "_index",
        label: "Index",
        archetype: "_index",
        updated_at: nowIso,
        updated_ms: nowMs,
        is_deleted: 0,
        payload: JSON.stringify(designSystems.index),
      },
    ];
    for (const [docId, doc] of Object.entries(designSystems.documents)) {
      const d = doc as { document?: { label?: string; archetype?: { id?: string } } };
      dsRows.push({
        brand_id: brandId,
        doc_id: docId,
        label: d.document?.label ?? docId,
        archetype: d.document?.archetype?.id ?? "",
        updated_at: nowIso,
        updated_ms: nowMs,
        is_deleted: 0,
        payload: JSON.stringify(doc),
      });
    }
    await chInsert("design_systems", dsRows);
  }

  // 2b. Upsert DESIGN.md files (`_brand` + every document)
  if (designMd) {
    const row = (doc_id: string, content: string) => ({ brand_id: brandId, doc_id, updated_at: nowIso, updated_ms: nowMs, is_deleted: 0, content });
    await chInsert("design_md", [row("_brand", designMd.brand), ...Object.entries(designMd.documents).map(([id, md]) => row(id, md))]);
  }

  // 3. Upsert every measured source + pre-aggregated preview
  const sourceRows: Record<string, unknown>[] = [];
  for (const file of session.files) {
    const matched = session.evidence.filter((ev) => ev.source_ref === file.id || ev.source_name === file.name);
    const colorMap = new Map<string, { value: string; role: string; count: number; salience: number }>();
    const fontMap = new Map<string, { value: string; role: string; count: number; salience: number }>();

    for (const ev of matched) {
      const val = ev.raw_value?.trim();
      if (!val) continue;
      const target = ev.kind === "color" ? colorMap : fontMap;
      const key = ev.kind === "color" ? val.toUpperCase() : val;
      const prev = target.get(key);
      if (prev) {
        prev.count += 1;
        prev.salience += ev.salience;
      } else {
        target.set(key, { value: key, role: ev.role || ev.kind, count: 1, salience: ev.salience });
      }
    }

    const coveredDocs = session.plan.filter((p) => p.covered_by.includes(file.id)).map((p) => p.label || p.id);
    const labelledAs = file.labels[0]?.doc_type ?? "other";
    const localPath = file.kind === "pdf" ? `${session.id}/${file.id}.pdf` : "";

    const preview = {
      source: {
        name: file.name,
        kind: file.kind ?? "pdf",
        url: file.url ?? null,
        pages: file.pages,
        labelled_as: labelledAs,
        sha256: file.sha256,
      },
      remoteUrl: file.url ?? null,
      originNote: null,
      uploadedAt: file.uploaded_at,
      labels: file.labels.map((l) => ({
        page: l.page,
        doc_type: l.doc_type,
        confidence: l.confidence,
        note: l.note,
      })),
      colors: [...colorMap.values()].sort((a, b) => b.salience - a.salience).slice(0, 16),
      fonts: [...fontMap.values()].sort((a, b) => b.salience - a.salience).slice(0, 12),
      samples: matched.slice(0, 24).map((ev) => ({
        page: ev.page,
        location: ev.location,
        kind: ev.kind,
        role: ev.role,
        value: ev.raw_value,
        sample: ev.sample ?? null,
        detail: ev.detail ?? null,
      })),
      coveredDocs,
      totalEvidence: matched.length,
    };

    sourceRows.push({
      brand_id: brandId,
      source_key: file.sha256 || file.id,
      name: file.name,
      kind: file.kind ?? "pdf",
      url: file.url ?? "",
      labelled_as: labelledAs,
      pages: file.pages,
      total_evidence: matched.length,
      local_path: localPath,
      updated_at: nowIso,
      updated_ms: nowMs,
      is_deleted: 0,
      payload: JSON.stringify(preview),
    });
  }
  if (sourceRows.length > 0) await chInsert("sources", sourceRows);

  // 4. Activity log entry
  await chInsert("events", [
    {
      event_id: crypto.randomUUID(),
      brand_id: brandId,
      event_type: "activity",
      actor: "Onboarding",
      tone: "sage",
      summary: `synced brand (${session.files.length} source${session.files.length === 1 ? "" : "s"}, step: ${session.step}, v${session.rule_set_version}).`,
      duration_ms: 0,
      ok: 1,
      payload: JSON.stringify({ session_id: session.id, step: session.step }),
      created_at: nowIso,
    },
  ]);
}
