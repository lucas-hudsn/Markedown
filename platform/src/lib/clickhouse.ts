// Server-only: singleton ClickHouse HTTP client, DDL bootstrap, and typed query/insert helpers.

import { ClickHouseLogLevel, createClient, type ClickHouseClient } from "@clickhouse/client";

const rawDb = process.env.CLICKHOUSE_DATABASE?.trim() || "markedown";
export const CH_DB = /^[a-zA-Z0-9_]+$/.test(rawDb) ? rawDb : "markedown";

export const CH_CONFIG = {
  url: process.env.CLICKHOUSE_URL?.trim() || "http://localhost:8123",
  username: process.env.CLICKHOUSE_USER?.trim() || "markedown",
  password: process.env.CLICKHOUSE_PASSWORD ?? "markedown",
  database: CH_DB,
};

const globalCh = globalThis as unknown as {
  __markedownCh?: ClickHouseClient;
  __markedownChSchema?: Promise<void>;
};

export function getClickHouse(): ClickHouseClient {
  if (!globalCh.__markedownCh) {
    // Connect against `default` and qualify every table with `${CH_DB}.<table>` so schema bootstrap
    // works even before the `markedown` database exists.
    globalCh.__markedownCh = createClient({
      url: CH_CONFIG.url,
      username: CH_CONFIG.username,
      password: CH_CONFIG.password,
      database: "default",
      request_timeout: 15_000,
      log: { level: ClickHouseLogLevel.OFF },
      clickhouse_settings: {
        date_time_input_format: "best_effort",
      },
    });
  }
  return globalCh.__markedownCh;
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
  `CREATE TABLE IF NOT EXISTS ${CH_DB}.artifacts (
    brand_id LowCardinality(String),
    artifact_id String,
    name String,
    type LowCardinality(String),
    category LowCardinality(String),
    design_system_id LowCardinality(String),
    score UInt8,
    status LowCardinality(String),
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    is_deleted UInt8 DEFAULT 0,
    payload String CODEC(ZSTD(3))
  ) ENGINE = ReplacingMergeTree(updated_ms)
  ORDER BY (brand_id, artifact_id)`,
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
  if (!globalCh.__markedownChSchema) {
    globalCh.__markedownChSchema = (async () => {
      const ch = getClickHouse();
      for (const stmt of SCHEMA_STATEMENTS) {
        await ch.command({ query: stmt });
      }
    })().catch((err) => {
      globalCh.__markedownChSchema = undefined;
      throw err;
    });
  }
  return globalCh.__markedownChSchema;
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
  const rs = await getClickHouse().query({
    query,
    query_params,
    format: "JSONEachRow",
  });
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

export async function chCommand(query: string, query_params?: Record<string, unknown>): Promise<void> {
  await ensureSchema();
  await getClickHouse().command({ query, query_params });
}
