CREATE DATABASE IF NOT EXISTS markedown;

-- 1. Companies / Brands (latest master_brand.json + full brand-file.json per brand_id)
CREATE TABLE IF NOT EXISTS markedown.brands (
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
ORDER BY (brand_id);

-- 2. Per-document design systems + '_index' per brand
CREATE TABLE IF NOT EXISTS markedown.design_systems (
    brand_id LowCardinality(String),
    doc_id LowCardinality(String),
    label String,
    archetype LowCardinality(String),
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    is_deleted UInt8 DEFAULT 0,
    payload String CODEC(ZSTD(3))
) ENGINE = ReplacingMergeTree(updated_ms)
ORDER BY (brand_id, doc_id);

-- 2b. DESIGN.md (google-labs-code/design.md) written at the end of onboarding: doc_id '_brand' + one per document
CREATE TABLE IF NOT EXISTS markedown.design_md (
    brand_id LowCardinality(String),
    doc_id LowCardinality(String),
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    is_deleted UInt8 DEFAULT 0,
    content String CODEC(ZSTD(3))
) ENGINE = ReplacingMergeTree(updated_ms)
ORDER BY (brand_id, doc_id);

-- 3. Every uploaded / crawled source (PDF, Office, web page) + extracted labels/colors/fonts/samples
CREATE TABLE IF NOT EXISTS markedown.sources (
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
ORDER BY (brand_id, source_key);

-- 4. Every artifact (decks, documents, templates, presentations, generated visuals)
CREATE TABLE IF NOT EXISTS markedown.artifacts (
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
ORDER BY (brand_id, artifact_id);

-- 5. Complete chatbot history (Platform Copilot + Onboarding voice/text guide)
CREATE TABLE IF NOT EXISTS markedown.chat_messages (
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
ORDER BY (brand_id, channel, created_at, seq);

-- 6. Activity feed, brand edit revisions, and LLM / Agent model call telemetry
CREATE TABLE IF NOT EXISTS markedown.events (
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
ORDER BY (brand_id, event_type, created_at, event_id);

-- 7. Full onboarding sessions (replaces .data/sessions/*.json)
CREATE TABLE IF NOT EXISTS markedown.onboarding_sessions (
    session_id String,
    brand_id LowCardinality(String),
    step LowCardinality(String),
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    payload String CODEC(ZSTD(3))
) ENGINE = ReplacingMergeTree(updated_ms)
ORDER BY (session_id);

-- 8. Binary files, uploads, generated assets, caches, and runtime settings
CREATE TABLE IF NOT EXISTS markedown.files (
    scope LowCardinality(String),
    file_key String,
    content_type LowCardinality(String),
    size_bytes UInt64,
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    is_deleted UInt8 DEFAULT 0,
    data_base64 String CODEC(ZSTD(3))
) ENGINE = ReplacingMergeTree(updated_ms)
ORDER BY (scope, file_key);

-- 9. Durable LangGraph 8-pipeline workflow runs & HITL review state
CREATE TABLE IF NOT EXISTS markedown.workflow_runs (
    run_id String,
    brand_id LowCardinality(String),
    pipeline_type LowCardinality(String),
    status LowCardinality(String),
    review_mode LowCardinality(String),
    current_stage LowCardinality(String),
    composite_score UInt8,
    updated_at DateTime64(3, 'UTC'),
    updated_ms UInt64,
    payload String CODEC(ZSTD(3))
) ENGINE = ReplacingMergeTree(updated_ms)
ORDER BY (run_id);

