"""Unit tests for the HTTP ClickHouse Bridge (`src/context/clickhouse_store.py`) and `db/init/01_schema.sql`."""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from src.api import advisor_router as advisor_router_mod
from src.api import workflows_router as workflows_router_mod
from src.context import clickhouse_store
from src.context.brand_store import SAMPLE_MASTER_BRAND_PATH, load_brand
from src.workflows.run_store import WorkflowRunStore

REPO_ROOT = Path(__file__).resolve().parents[2]
SCHEMA_SQL_PATH = REPO_ROOT / "db" / "init" / "01_schema.sql"


class InMemoryClickHouseServer:
    """Stateful ClickHouse HTTP mock server backed by `httpx.MockTransport`."""

    def __init__(self, *, online: bool = True, database: str = "markedown") -> None:
        self.online = online
        self.database = database
        self.requests: list[httpx.Request] = []
        self.ddl_statements: list[str] = []
        self.brands: dict[str, dict[str, Any]] = {}
        self.artifacts: dict[tuple[str, str], dict[str, Any]] = {}
        self.workflow_runs: dict[str, dict[str, Any]] = {}
        self.events: list[dict[str, Any]] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)

        if not self.online:
            raise httpx.ConnectError("Connection refused", request=request)

        if request.method == "GET" and request.url.path == "/ping":
            return httpx.Response(200, text="Ok.\n")

        if request.method == "POST" and "query" not in request.url.params:
            ddl = request.content.decode("utf-8")
            self.ddl_statements.append(ddl)
            return httpx.Response(200, text="")

        query = request.url.params.get("query", "")
        if request.method == "POST" and query.upper().startswith("INSERT INTO "):
            body_text = request.content.decode("utf-8")
            rows = [json.loads(line) for line in body_text.splitlines() if line.strip()]
            self._handle_insert(query, rows)
            return httpx.Response(200, text="")

        if request.method == "GET" and query.upper().startswith("SELECT "):
            return self._handle_select(query, dict(request.url.params))

        return httpx.Response(400, text=f"Unsupported request: {request.method} {request.url}")

    def _handle_insert(self, query: str, rows: list[dict[str, Any]]) -> None:
        match = re.match(r"INSERT INTO\s+([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s+FORMAT JSONEachRow", query)
        assert match is not None, f"Unexpected INSERT SQL: {query}"
        db_name, table = match.group(1), match.group(2)
        assert db_name == self.database

        for row in rows:
            if table == "brands":
                self.brands[str(row["brand_id"])] = row
            elif table == "artifacts":
                key = (str(row["brand_id"]), str(row["artifact_id"]))
                self.artifacts[key] = row
            elif table == "workflow_runs":
                self.workflow_runs[str(row["run_id"])] = row
            elif table == "events":
                self.events.append(row)
            else:
                raise AssertionError(f"Unexpected insert table: {table}")

    def _handle_select(self, query: str, params: dict[str, str]) -> httpx.Response:
        def _ndjson(items: list[dict[str, Any]]) -> httpx.Response:
            body = "\n".join(json.dumps(item, ensure_ascii=False) for item in items)
            if body:
                body += "\n"
            return httpx.Response(200, text=body)

        if f"FROM {self.database}.brands FINAL" in query:
            if "SELECT brand_file_json" in query:
                brand_id = params.get("param_brand_id", "")
                row = self.brands.get(brand_id)
                return _ndjson(
                    [{"brand_file_json": row["brand_file_json"]}] if row else []
                )
            if "WHERE brand_id = {brand_id:String}" in query:
                brand_id = params.get("param_brand_id", "")
                row = self.brands.get(brand_id)
                if row and int(row.get("is_deleted", 0)) == 0:
                    return _ndjson([{"payload": row["payload"]}])
                return _ndjson([])
            active = [
                r for r in self.brands.values() if int(r.get("is_deleted", 0)) == 0
            ]
            active.sort(key=lambda r: str(r.get("name", "")))
            return _ndjson([{"payload": r["payload"]} for r in active])

        if f"FROM {self.database}.artifacts FINAL" in query:
            brand_id = params.get("param_brand_id", "")
            matched = [
                r
                for r in self.artifacts.values()
                if r.get("brand_id") == brand_id and int(r.get("is_deleted", 0)) == 0
            ]
            matched.sort(key=lambda r: int(r.get("updated_ms", 0)), reverse=True)
            return _ndjson([{"payload": r["payload"]} for r in matched])

        if f"FROM {self.database}.workflow_runs FINAL" in query:
            brand_id = params.get("param_brand_id")
            limit = int(params.get("param_limit", "50"))
            matched = list(self.workflow_runs.values())
            if brand_id is not None:
                matched = [r for r in matched if r.get("brand_id") == brand_id]
            matched.sort(key=lambda r: int(r.get("updated_ms", 0)), reverse=True)
            return _ndjson([{"payload": r["payload"]} for r in matched[:limit]])

        return httpx.Response(400, text=f"Unhandled SELECT: {query}")


@pytest.fixture(autouse=True)
def _clean_clickhouse_state(monkeypatch: pytest.MonkeyPatch) -> None:
    """Ensure every test starts with clean env vars, empty caches, and no stale transport."""
    clickhouse_store.reset_clickhouse_state()
    monkeypatch.delenv("CLICKHOUSE_DISABLED", raising=False)
    monkeypatch.setenv("CLICKHOUSE_URL", "http://localhost:8123")
    monkeypatch.setenv("CLICKHOUSE_USER", "markedown")
    monkeypatch.setenv("CLICKHOUSE_PASSWORD", "markedown")
    monkeypatch.setenv("CLICKHOUSE_DATABASE", "markedown")
    yield
    clickhouse_store.reset_clickhouse_state()


# ---------------------------------------------------------------------------
# 1. Offline, Disabled, and Fallback Resilience
# ---------------------------------------------------------------------------


def test_disabled_mode_skips_network_and_returns_safe_fallbacks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    server = InMemoryClickHouseServer(online=True)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))
    monkeypatch.setenv("CLICKHOUSE_DISABLED", "1")

    assert clickhouse_store.is_clickhouse_available() is False
    status = clickhouse_store.get_clickhouse_status()
    assert status == {
        "mode": "fallback",
        "reachable": False,
        "url": "http://localhost:8123",
        "database": "markedown",
    }
    assert clickhouse_store.ensure_workflow_runs_table() is False
    assert clickhouse_store.list_brands_from_db() == []
    assert clickhouse_store.get_brand_from_db("telli") is None
    assert clickhouse_store.upsert_brand_to_db({"brand_id": "telli", "identity": {"name": "telli"}}) is False
    assert clickhouse_store.upsert_artifact_to_db("telli", {"id": "a1", "name": "Deck", "type": "Pitch deck"}) is False
    assert clickhouse_store.list_artifacts_from_db("telli") == []
    assert clickhouse_store.upsert_workflow_run_to_db({"run_id": "run-1", "brand_id": "telli"}) is False
    assert clickhouse_store.list_workflow_runs_from_db("telli") == []
    assert clickhouse_store.log_event_to_db("telli", "activity", "Engine", "noop") is False
    assert server.requests == []


def test_offline_server_degrades_gracefully_without_raising() -> None:
    server = InMemoryClickHouseServer(online=False)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))

    assert clickhouse_store.is_clickhouse_available() is False
    assert clickhouse_store.get_clickhouse_status()["mode"] == "fallback"
    assert clickhouse_store.ensure_workflow_runs_table() is False
    assert clickhouse_store.list_brands_from_db() == []
    assert clickhouse_store.get_brand_from_db("mustermann-prazisionstechnik") is None
    assert clickhouse_store.upsert_brand_to_db({"brand_id": "x", "identity": {"name": "X"}}) is False
    assert clickhouse_store.upsert_artifact_to_db("x", {"id": "a", "name": "Deck", "type": "Deck"}) is False
    assert clickhouse_store.list_artifacts_from_db("x") == []
    assert clickhouse_store.upsert_workflow_run_to_db({"run_id": "r1", "brand_id": "x"}) is False
    assert clickhouse_store.list_workflow_runs_from_db() == []
    assert clickhouse_store.log_event_to_db("x", "activity", "Test", "offline") is False

    # Because offline probe result is cached for 5s, only 1 /ping attempt was issued across all 11 calls
    ping_reqs = [r for r in server.requests if r.url.path == "/ping"]
    assert len(ping_reqs) == 1


def test_health_cache_ttl_and_force_refresh(monkeypatch: pytest.MonkeyPatch) -> None:
    server = InMemoryClickHouseServer(online=True)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))

    fake_clock = [100.0]
    monkeypatch.setattr(clickhouse_store.time, "monotonic", lambda: fake_clock[0])

    assert clickhouse_store.is_clickhouse_available() is True
    assert clickhouse_store.is_clickhouse_available() is True
    assert len(server.requests) == 1  # Served from 15s cache

    # Still within 15s TTL
    fake_clock[0] = 114.0
    assert clickhouse_store.is_clickhouse_available() is True
    assert len(server.requests) == 1

    # Forced refresh bypasses cache
    assert clickhouse_store.is_clickhouse_available(force=True) is True
    assert len(server.requests) == 2

    # Transition offline & verify short 5s offline TTL detects recovery promptly
    server.online = False
    assert clickhouse_store.is_clickhouse_available(force=True) is False
    assert len(server.requests) == 3

    server.online = True
    fake_clock[0] = 116.0  # Only 2s elapsed (< 5s offline TTL) -> still cached offline
    assert clickhouse_store.is_clickhouse_available() is False
    assert len(server.requests) == 3

    fake_clock[0] = 120.0  # 6s elapsed (>= 5s offline TTL) -> re-probes and detects online
    assert clickhouse_store.is_clickhouse_available() is True
    assert len(server.requests) == 4


# ---------------------------------------------------------------------------
# 2. URL Validation, Credential Hygiene, and SQL Injection Prevention
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_url",
    [
        "file:///etc/passwd",
        "ftp://localhost:8123",
        "gopher://127.0.0.1:8123",
        "http://localhost:notaport",
        "not-a-url",
    ],
)
def test_invalid_clickhouse_url_scheme_rejected_without_network(
    monkeypatch: pytest.MonkeyPatch,
    bad_url: str,
) -> None:
    server = InMemoryClickHouseServer(online=True)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))
    monkeypatch.setenv("CLICKHOUSE_URL", bad_url)

    assert clickhouse_store.is_clickhouse_available() is False
    status = clickhouse_store.get_clickhouse_status()
    assert status["mode"] == "fallback"
    assert status["reachable"] is False
    assert status["url"] == ""
    assert server.requests == []


def test_credentials_stripped_from_status_url_and_never_logged(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    server = InMemoryClickHouseServer(online=False)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))
    monkeypatch.setenv("CLICKHOUSE_URL", "http://alice:super-secret-pw@localhost:8123")
    monkeypatch.setenv("CLICKHOUSE_PASSWORD", "ultra-secret-header-pw")

    with caplog.at_level(logging.DEBUG, logger="src.context.clickhouse_store"):
        status = clickhouse_store.get_clickhouse_status()

    assert status["url"] == "http://localhost:8123"
    assert "super-secret-pw" not in status["url"]
    assert "alice" not in status["url"]
    assert "super-secret-pw" not in caplog.text
    assert "ultra-secret-header-pw" not in caplog.text


def test_invalid_database_name_falls_back_to_safe_default(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    server = InMemoryClickHouseServer(online=True, database="markedown")
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))
    monkeypatch.setenv("CLICKHOUSE_DATABASE", "markedown; DROP TABLE brands --")

    status = clickhouse_store.get_clickhouse_status()
    assert status["database"] == "markedown"
    assert status["mode"] == "online"
    assert clickhouse_store.ensure_workflow_runs_table() is True
    assert all("DROP TABLE" not in ddl for ddl in server.ddl_statements)


def test_parameterized_select_queries_prevent_sql_injection() -> None:
    server = InMemoryClickHouseServer(online=True)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))

    injection_payload = "telli' OR 1=1; DROP TABLE markedown.brands --"
    assert clickhouse_store.get_brand_from_db(injection_payload) is None
    assert clickhouse_store.list_artifacts_from_db(injection_payload) == []
    assert clickhouse_store.list_workflow_runs_from_db(injection_payload, limit=25) == []

    select_reqs = [
        r for r in server.requests if r.method == "GET" and "query" in r.url.params
    ]
    assert len(select_reqs) == 3

    for req in select_reqs:
        sql = req.url.params["query"]
        assert "{brand_id:String}" in sql
        assert injection_payload not in sql
        assert "DROP TABLE" not in sql
        assert req.url.params["param_brand_id"] == injection_payload
        # Auth sent strictly via headers, never URL query params
        assert req.headers.get("x-clickhouse-user") == "markedown"
        assert req.headers.get("x-clickhouse-key") == "markedown"
        assert "password" not in str(req.url).lower()

    # Workflow runs SELECT must also bind limit as parameterized UInt32
    runs_req = select_reqs[2]
    assert "{limit:UInt32}" in runs_req.url.params["query"]
    assert runs_req.url.params["param_limit"] == "25"


# ---------------------------------------------------------------------------
# 3. Lossless BrandMaster v2.0 Round-Trip (`sample_master_brand.json`)
# ---------------------------------------------------------------------------


def test_brand_v2_lossless_round_trip_and_activity_event() -> None:
    server = InMemoryClickHouseServer(online=True)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))

    raw_sample = json.loads(SAMPLE_MASTER_BRAND_PATH.read_text(encoding="utf-8"))
    brand_model = load_brand(SAMPLE_MASTER_BRAND_PATH)

    # First upsert via Pydantic BrandMaster with explicit brand_file_json
    brand_file_stub = json.dumps({"schema": "markedown.onboarding/v0.1", "sources": []})
    ok = clickhouse_store.upsert_brand_to_db(
        brand_model,
        brand_file_json=brand_file_stub,
    )
    assert ok is True

    # Verify INSERT request used POST /?query=INSERT+INTO+...FORMAT+JSONEachRow + best_effort
    brand_inserts = [
        r
        for r in server.requests
        if r.method == "POST"
        and "INSERT INTO markedown.brands FORMAT JSONEachRow" in r.url.params.get("query", "")
    ]
    assert len(brand_inserts) == 1
    assert brand_inserts[0].url.params.get("date_time_input_format") == "best_effort"

    # Verify stored typed columns and full v2.0 lossless payload
    stored_row = server.brands[brand_model.brand_id]
    assert stored_row["brand_id"] == "mustermann-prazisionstechnik"
    assert stored_row["name"] == "Mustermann Präzisionstechnik"
    assert stored_row["is_deleted"] == 0
    assert stored_row["brand_file_json"] == brand_file_stub
    assert 0 <= stored_row["health_pct"] <= 100

    fetched = clickhouse_store.get_brand_from_db(brand_model.brand_id)
    assert fetched is not None
    assert fetched["brand_id"] == brand_model.brand_id
    assert fetched["meta"]["schema_version"] == "markedown.brand/v2.0"
    assert fetched["visuals"]["color_system"]["swatches"][0]["hex"] == "#0050D8"
    assert fetched["identity"]["company_profile"]["legal_name"] == "Mustermann Präzisionstechnik GmbH"
    assert fetched == brand_model.model_dump(mode="json")

    # Second upsert as raw dict without brand_file_json preserves existing brand_file_json
    assert clickhouse_store.upsert_brand_to_db(raw_sample, health_pct=94) is True
    assert server.brands[brand_model.brand_id]["health_pct"] == 94
    assert server.brands[brand_model.brand_id]["brand_file_json"] == brand_file_stub

    # Add a second brand and verify alphabetical listing from list_brands_from_db
    second_brand = {
        "brand_id": "acme-robotics",
        "source_url": "https://acme.example",
        "updated_at": "2026-11-28T22:50:00Z",
        "identity": {"name": "Acme Robotics"},
        "visuals": {"colors": {"primary": "#112233"}},
        "onboarding": {"rule_set_version": 2, "field_status": {"identity.name": "confirmed"}},
    }
    assert clickhouse_store.upsert_brand_to_db(second_brand) is True

    listed = clickhouse_store.list_brands_from_db()
    assert [b["brand_id"] for b in listed] == ["acme-robotics", "mustermann-prazisionstechnik"]

    # Verify activity events were logged to markedown.events
    activity_events = [e for e in server.events if e["event_type"] == "activity"]
    assert len(activity_events) == 3
    assert activity_events[0]["brand_id"] == "mustermann-prazisionstechnik"
    assert activity_events[0]["tone"] == "sage"
    assert activity_events[0]["ok"] == 1


# ---------------------------------------------------------------------------
# 4. Artifacts Matching Platform `Artifact` Contract + Event Logging
# ---------------------------------------------------------------------------


def test_artifact_upsert_and_list_matches_platform_contract() -> None:
    server = InMemoryClickHouseServer(online=True)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))

    # Snake_case Python payload gets normalized to Platform's camelCase `Artifact` shape
    deck_payload = {
        "artifact_id": "series-a-pitch-01",
        "name": "Series A investor deck",
        "type": "Pitch deck · 10 slides",
        "design_system_id": "pitch-deck",
        "score": 94.6,
        "status": "approved",
        "summary": "10-slide fundraising deck rendered by Markedown.",
        "critic_findings": ["Slide 4 subtitle slightly tight on mobile viewport."],
        "used_tokens": {
            "colors": ["#0050D8", "#FFFFFF", "#1F2933"],
            "fonts": ["Helvetica Neue", "Georgia"],
        },
        "html": "<html><body>Deck</body></html>",
        "slides": ["<section>1</section>", "<section>2</section>"],
        "preview_url": "/outputs/decks/series-a-pitch-01/index.html",
    }
    assert clickhouse_store.upsert_artifact_to_db("telli", deck_payload) is True

    visual_payload = {
        "id": "hero-banner-02",
        "name": "Homepage hero visual",
        "type": "Generated · 1 image",
        "score": 72,
        "status": "Needs fixes",
        "summary": "Nano Banana 2 hero graphic.",
        "criticFindings": ["Contrast below 4.5:1 on left label."],
        "imageUrl": "/outputs/assets/hero-banner-02.png",
        "prompt": "Minimalist industrial precision macro shot",
        "model": "gemini-3.1-flash-image-preview",
    }
    assert clickhouse_store.upsert_artifact_to_db("telli", visual_payload) is True

    # Verify typed ClickHouse columns for deck row
    deck_row = server.artifacts[("telli", "series-a-pitch-01")]
    assert deck_row["brand_id"] == "telli"
    assert deck_row["artifact_id"] == "series-a-pitch-01"
    assert deck_row["category"] == "Decks"
    assert deck_row["design_system_id"] == "pitch-deck"
    assert deck_row["score"] == 95
    assert deck_row["status"] == "Approved"
    assert deck_row["is_deleted"] == 0

    # Verify Platform `Artifact` keys on retrieved payloads
    listed = clickhouse_store.list_artifacts_from_db("telli")
    assert len(listed) == 2
    by_id = {a["id"]: a for a in listed}

    deck_art = by_id["series-a-pitch-01"]
    assert deck_art["name"] == "Series A investor deck"
    assert deck_art["category"] == "Decks"
    assert deck_art["designSystemId"] == "pitch-deck"
    assert deck_art["score"] == 95
    assert deck_art["status"] == "Approved"
    assert deck_art["updated"] == "Just now"
    assert deck_art["criticFindings"] == ["Slide 4 subtitle slightly tight on mobile viewport."]
    assert deck_art["usedTokens"] == {
        "colors": ["#0050D8", "#FFFFFF", "#1F2933"],
        "fonts": ["Helvetica Neue", "Georgia"],
    }
    assert deck_art["html"] == "<html><body>Deck</body></html>"
    assert deck_art["slides"] == ["<section>1</section>", "<section>2</section>"]
    assert deck_art["preview_url"] == "/outputs/decks/series-a-pitch-01/index.html"
    assert "createdAt" in deck_art

    visual_art = by_id["hero-banner-02"]
    assert visual_art["category"] == "Visuals"
    assert visual_art["status"] == "Needs fixes"
    assert visual_art["imageUrl"] == "/outputs/assets/hero-banner-02.png"

    # Verify event tones: Approved -> sage, Needs fixes -> accent
    assert len(server.events) == 2
    assert server.events[0]["tone"] == "sage"
    assert server.events[1]["tone"] == "accent"
    assert "saved artifact" in server.events[0]["summary"]


# ---------------------------------------------------------------------------
# 5. Workflow Runs Round-Trip & Event Telemetry
# ---------------------------------------------------------------------------


def test_workflow_runs_upsert_and_filtered_list() -> None:
    server = InMemoryClickHouseServer(online=True)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))

    run_a = {
        "run_id": "run-pres-001",
        "brand_id": "mustermann-prazisionstechnik",
        "pipeline_type": "presentation",
        "status": "awaiting_final_approval",
        "review_mode": "final_approval",
        "current_stage": "decision_router",
        "updated_at": "2026-11-28T22:50:01.000Z",
        "decision": {
            "verdict": "APPROVE",
            "composite_score": 92,
            "confidence": 0.91,
        },
        "preview_url": "/outputs/decks/run-pres-001/index.html",
    }
    run_b = {
        "run_id": "run-doc-002",
        "brand_id": "telli",
        "pipeline_type": "business_document",
        "status": "approved",
        "review_mode": "autonomous",
        "current_stage": "completed",
        "updated_at": "2026-11-28T22:51:00.000Z",
        "validation": {
            "deterministic_score": 88,
        },
    }

    assert clickhouse_store.upsert_workflow_run_to_db(run_a) is True
    assert clickhouse_store.upsert_workflow_run_to_db(run_b) is True

    # Verify typed ClickHouse columns extracted cleanly
    row_a = server.workflow_runs["run-pres-001"]
    assert row_a["pipeline_type"] == "presentation"
    assert row_a["status"] == "awaiting_final_approval"
    assert row_a["review_mode"] == "final_approval"
    assert row_a["current_stage"] == "decision_router"
    assert row_a["composite_score"] == 92

    row_b = server.workflow_runs["run-doc-002"]
    assert row_b["composite_score"] == 88

    # Filtered list
    telli_runs = clickhouse_store.list_workflow_runs_from_db(brand_id="telli", limit=10)
    assert len(telli_runs) == 1
    assert telli_runs[0]["run_id"] == "run-doc-002"

    # Unfiltered list returns all runs
    all_runs = clickhouse_store.list_workflow_runs_from_db(limit=50)
    assert {r["run_id"] for r in all_runs} == {"run-pres-001", "run-doc-002"}

    # Event telemetry helper
    assert (
        clickhouse_store.log_event_to_db(
            brand_id="telli",
            event_type="model_call",
            actor="Decision Router",
            summary="Evaluated run-doc-002 with Gemini 3.1 Pro",
            tone="neutral",
            duration_ms=412,
            ok=True,
            payload={"run_id": "run-doc-002", "score": 88},
        )
        is True
    )
    assert server.events[-1]["event_type"] == "model_call"
    assert server.events[-1]["duration_ms"] == 412
    assert server.events[-1]["ok"] == 1
    assert json.loads(server.events[-1]["payload"]) == {"run_id": "run-doc-002", "score": 88}


# ---------------------------------------------------------------------------
# 6. DDL Parity Check against `db/init/01_schema.sql`
# ---------------------------------------------------------------------------


def test_ensure_workflow_runs_table_ddl_matches_01_schema_sql() -> None:
    server = InMemoryClickHouseServer(online=True)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))

    assert clickhouse_store.ensure_workflow_runs_table() is True
    assert len(server.ddl_statements) == 5
    assert server.ddl_statements[0] == "CREATE DATABASE IF NOT EXISTS markedown"

    schema_sql = SCHEMA_SQL_PATH.read_text(encoding="utf-8")

    # Verify all 9 tables are present in db/init/01_schema.sql
    expected_tables = [
        "markedown.brands",
        "markedown.design_systems",
        "markedown.sources",
        "markedown.artifacts",
        "markedown.chat_messages",
        "markedown.events",
        "markedown.onboarding_sessions",
        "markedown.files",
        "markedown.workflow_runs",
    ]
    for table in expected_tables:
        assert f"CREATE TABLE IF NOT EXISTS {table}" in schema_sql

    def _normalize_sql(sql: str) -> str:
        return re.sub(r"\s+", " ", sql.strip().rstrip(";"))

    # Verify every table DDL created by ensure_workflow_runs_table() matches 01_schema.sql verbatim
    normalized_schema = _normalize_sql(schema_sql)
    for stmt in server.ddl_statements:
        assert _normalize_sql(stmt) in normalized_schema, (
            f"DDL statement drifted from db/init/01_schema.sql:\n{stmt}"
        )


# ---------------------------------------------------------------------------
# 7. Router Integration: Workflow Run Fallback & Advisor Apply Sync Resilience
# ---------------------------------------------------------------------------


def test_workflows_router_clickhouse_list_get_stream_fallback_and_input_hardening(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify `workflows_router` falls back to ClickHouse on list/get/stream and rejects bad inputs cleanly."""
    server = InMemoryClickHouseServer(online=True)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))

    # Empty local store forces ClickHouse fallback for list/get/stream
    empty_store = WorkflowRunStore(runs_dir=tmp_path / "empty_pipeline_runs")
    monkeypatch.setattr(workflows_router_mod, "get_run_store", lambda: empty_store)

    assert clickhouse_store.upsert_workflow_run_to_db(
        {
            "run_id": "run-ch-pres-001",
            "brand_id": "telli",
            "brand_name": "telli",
            "pipeline_type": "presentation",
            "status": "awaiting_final_approval",
            "review_mode": "final_approval",
            "current_stage": "human_review_gate",
            "updated_at": "2026-11-28T23:10:00.000Z",
            "decision": {
                "verdict": "APPROVE",
                "composite_score": 93,
                "confidence": 0.92,
            },
            "preview_url": "/outputs/decks/run-ch-pres-001/index.html",
        }
    )
    assert clickhouse_store.upsert_workflow_run_to_db(
        {
            "run_id": "run-ch-doc-002",
            "brand_id": "mustermann-prazisionstechnik",
            "brand_name": "Mustermann Präzisionstechnik",
            "pipeline_type": "business_document",
            "status": "approved",
            "review_mode": "autonomous",
            "current_stage": "finalize_and_learn",
            "updated_at": "2026-11-28T23:12:00.000Z",
            "validation": {
                "deterministic_score": 87,
            },
            "preview_url": "/outputs/documents/run-ch-doc-002.html",
        }
    )

    app = FastAPI()
    app.include_router(workflows_router_mod.router)
    client = TestClient(app)

    # 1. GET /api/workflows/runs merges ClickHouse fallback with clean summary & compliance_score
    list_resp = client.get("/api/workflows/runs")
    assert list_resp.status_code == 200, list_resp.text
    list_body = list_resp.json()
    assert list_body["count"] == 2
    assert list_body["pending_count"] == 1
    assert list_body["summary"]["total"] == 2
    assert list_body["summary"]["pending_approvals"] == 1
    assert list_body["summary"]["average_compliance_score"] == 90
    assert list_body["summary"]["by_status"] == {
        "approved": 1,
        "awaiting_final_approval": 1,
    }

    runs_by_id = {r["run_id"]: r for r in list_body["runs"]}
    assert runs_by_id["run-ch-pres-001"]["compliance_score"] == 93
    assert runs_by_id["run-ch-pres-001"]["decision"]["verdict"] == "APPROVE"
    assert runs_by_id["run-ch-pres-001"]["decision_verdict"] == "APPROVE"
    assert runs_by_id["run-ch-pres-001"]["status"] == "awaiting_final_approval"
    assert runs_by_id["run-ch-doc-002"]["compliance_score"] == 87
    assert runs_by_id["run-ch-doc-002"]["status"] == "approved"

    # 2. Filtered ClickHouse fallback list (`brand_id` + `pending_only`)
    filtered = client.get(
        "/api/workflows/runs",
        params={"brand_id": "telli", "pending_only": "true"},
    )
    assert filtered.status_code == 200
    assert filtered.json()["count"] == 1
    assert filtered.json()["runs"][0]["run_id"] == "run-ch-pres-001"

    # 3. GET /api/workflows/runs/{run_id} falls back to ClickHouse cleanly
    get_resp = client.get("/api/workflows/runs/run-ch-pres-001")
    assert get_resp.status_code == 200, get_resp.text
    assert get_resp.json()["source"] == "clickhouse"
    assert get_resp.json()["run"]["compliance_score"] == 93
    assert get_resp.json()["run"]["decision"]["verdict"] == "APPROVE"

    # 4. GET /api/workflows/runs/{run_id}/stream replays terminal state for ClickHouse-only run
    stream_resp = client.get("/api/workflows/runs/run-ch-pres-001/stream")
    assert stream_resp.status_code == 200
    assert "event: state" in stream_resp.text
    assert "run-ch-pres-001" in stream_resp.text

    # 5. Missing run returns clean 404
    missing_resp = client.get("/api/workflows/runs/run-missing-404")
    assert missing_resp.status_code == 404

    # 6. Standalone router traversal & prompt/feedback length hardening (400 / 422, never 500)
    for bad_run_id in ("..hidden", "bad..traversal", "evil%5Cescape"):
        assert client.get(f"/api/workflows/runs/{bad_run_id}").status_code == 400
        assert client.get(f"/api/workflows/runs/{bad_run_id}/stream").status_code == 400
        assert (
            client.post(
                f"/api/workflows/runs/{bad_run_id}/respond",
                json={"action": "approve"},
            ).status_code
            == 400
        )

    assert client.get("/api/workflows/runs", params={"brand_id": "../etc"}).status_code == 400

    oversized_start = client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": "presentation",
            "params": {"prompt": "p" * 4001},
        },
    )
    assert oversized_start.status_code == 422

    oversized_feedback = client.post(
        "/api/workflows/runs/run-ch-pres-001/respond",
        json={"action": "revise", "feedback": "f" * 4001},
    )
    assert oversized_feedback.status_code == 422


def test_advisor_apply_clickhouse_sync_online_and_non_fatal_offline(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify advisor `/apply` writes through to ClickHouse when online and succeeds non-fatally when offline."""
    from src.context import qontext_client as qontext_mod
    from src.context.qontext_client import QontextClient

    monkeypatch.setattr(
        qontext_mod,
        "_DEFAULT_CLIENT",
        QontextClient(api_key="", local_dir=tmp_path / "qontext_memory"),
    )

    server = InMemoryClickHouseServer(online=True)
    clickhouse_store.set_clickhouse_transport(httpx.MockTransport(server.handler))

    ch_brand = json.loads(SAMPLE_MASTER_BRAND_PATH.read_text(encoding="utf-8"))
    ch_brand["brand_id"] = "ch-advisor-sync-brand"
    ch_brand["identity"]["name"] = "CH Advisor Sync GmbH"
    ch_brand["visuals"]["colors"]["text_secondary"] = "#CBD5E1"
    assert clickhouse_store.upsert_brand_to_db(ch_brand) is True

    app = FastAPI()
    app.include_router(advisor_router_mod.router)
    client = TestClient(app)

    # 1. Online ClickHouse-only brand apply writes updated brand back into ClickHouse
    online_resp = client.post(
        "/api/advisor/apply",
        json={
            "brand_id": "ch-advisor-sync-brand",
            "persist": True,
            "proposed_patch": {
                "field_patches": {"visuals": {"colors": {"text_secondary": "#334155"}}},
                "rule_to_add": "Use #334155 secondary text for AA compliance.",
                "rule_scope": "document_rules",
                "preview_summary": "Update text_secondary to #334155.",
            },
        },
    )
    assert online_resp.status_code == 200, online_resp.text
    assert online_resp.json()["status"] == "applied"

    reloaded_ch = clickhouse_store.get_brand_from_db("ch-advisor-sync-brand")
    assert reloaded_ch is not None
    assert reloaded_ch["visuals"]["colors"]["text_secondary"] == "#334155"
    assert (
        "Use #334155 secondary text for AA compliance."
        in reloaded_ch["learned_preferences"]["document_rules"]
    )

    # 2. ClickHouse offline -> advisor apply still persists to disk and returns HTTP 200 non-fatally
    server.online = False
    assert clickhouse_store.is_clickhouse_available(force=True) is False

    local_brand_file = tmp_path / "offline_apply_brand.json"
    local_brand_file.write_text(json.dumps(ch_brand, indent=2), encoding="utf-8")

    offline_resp = client.post(
        "/api/advisor/apply",
        json={
            "brand_path": str(local_brand_file),
            "persist": True,
            "proposed_patch": {
                "field_patches": {"visuals": {"colors": {"text_secondary": "#1E293B"}}},
                "rule_to_add": "Offline ClickHouse fallback rule.",
                "rule_scope": "presentation_rules",
                "preview_summary": "Update text_secondary while ClickHouse is offline.",
            },
        },
    )
    assert offline_resp.status_code == 200, offline_resp.text
    assert offline_resp.json()["status"] == "applied"
    assert offline_resp.json()["persisted"] is True
    disk_brand = json.loads(local_brand_file.read_text(encoding="utf-8"))
    assert disk_brand["visuals"]["colors"]["text_secondary"] == "#1E293B"

    # 3. Even if ClickHouse upsert raises an unexpected exception, advisor apply stays non-fatal
    def _boom(*args: Any, **kwargs: Any) -> bool:
        raise RuntimeError("Simulated ClickHouse driver failure")

    monkeypatch.setattr(advisor_router_mod, "upsert_brand_to_db", _boom)
    resilient_resp = client.post(
        "/api/advisor/apply",
        json={
            "brand": ch_brand,
            "persist": True,
            "proposed_patch": {
                "field_patches": {"visuals": {"colors": {"text_secondary": "#0F172A"}}},
                "preview_summary": "Ensure advisor apply survives ClickHouse exception.",
            },
        },
    )
    assert resilient_resp.status_code == 200, resilient_resp.text
    assert resilient_resp.json()["updated_brand"]["visuals"]["colors"]["text_secondary"] == "#0F172A"
