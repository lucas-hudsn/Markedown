"""Zero-extra-dependency HTTP ClickHouse bridge for Markedown (`src/context/clickhouse_store.py`).

Connects Lucas's Python Presentation & Agentic Engine directly to the shared
Markedown ClickHouse database (`db/init/01_schema.sql`) alongside Sebastian's
`onboarding/` and Ivan's `platform/` apps using strictly `httpx` and stdlib.

Design & Security Guarantees:
- Graceful offline fallback: every public CRUD function returns `None`, `[]`,
  or `False` without raising when ClickHouse is unreachable or disabled.
- Fast cached health checks: `GET /ping` (0.5s timeout) cached for 15s when
  online (5s when offline so recovery is detected promptly) — zero hangs.
- Strict SQL safety: database name validated against `^[a-zA-Z0-9_]+$`, table
  names strictly allowlisted, all SELECT/WHERE filters bound via ClickHouse HTTP
  query parameters (`param_<name>` + `{name:Type}` placeholders), and all writes
  sent via `POST /?query=INSERT+INTO+...FORMAT+JSONEachRow` with JSON body.
- Credential hygiene: `CLICKHOUSE_URL` scheme validated (`http`/`https`),
  credentials sent exclusively in `X-ClickHouse-User` / `X-ClickHouse-Key`
  headers and never logged or echoed in status responses.
"""

from __future__ import annotations

import json
import logging
import os
import re
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any
from urllib.parse import urlparse

import httpx

if TYPE_CHECKING:
    from src.models.brand import BrandMaster

logger = logging.getLogger(__name__)

DEFAULT_CLICKHOUSE_URL = "http://localhost:8123"
DEFAULT_CLICKHOUSE_USER = "markedown"
DEFAULT_CLICKHOUSE_PASSWORD = "markedown"
DEFAULT_CLICKHOUSE_DATABASE = "markedown"

_PING_TIMEOUT_S = 0.5
_QUERY_TIMEOUT_S = 5.0
_HEALTH_ONLINE_TTL_S = 15.0
_HEALTH_OFFLINE_TTL_S = 5.0

_DB_NAME_RE = re.compile(r"^[a-zA-Z0-9_]+$")
_ALLOWED_TABLES: frozenset[str] = frozenset(
    {
        "brands",
        "design_systems",
        "sources",
        "artifacts",
        "chat_messages",
        "events",
        "onboarding_sessions",
        "files",
        "workflow_runs",
    }
)
_VALID_TONES: frozenset[str] = frozenset({"neutral", "sage", "accent"})
_VALID_ARTIFACT_STATUSES: frozenset[str] = frozenset(
    {"Approved", "In review", "Draft", "Needs fixes"}
)
_VALID_ARTIFACT_CATEGORIES: frozenset[str] = frozenset({"Decks", "Documents", "Visuals"})
_STATUS_NORMALIZATION_MAP: dict[str, str] = {
    "approved": "Approved",
    "published": "Approved",
    "in review": "In review",
    "in_review": "In review",
    "awaiting_plan_approval": "In review",
    "awaiting_final_approval": "In review",
    "draft": "Draft",
    "queued": "Draft",
    "running": "Draft",
    "needs fixes": "Needs fixes",
    "needs_fixes": "Needs fixes",
    "escalated_to_human": "Needs fixes",
    "rejected": "Needs fixes",
    "failed": "Needs fixes",
}

_STATE_LOCK = threading.Lock()
_HEALTH_CACHE: dict[tuple[str, str, bool], tuple[bool, float]] = {}
_SCHEMA_ENSURED_TARGETS: set[tuple[str, str]] = set()
_HTTP_TRANSPORT: httpx.BaseTransport | None = None


@dataclass(frozen=True)
class _ClickHouseConfig:
    base_url: str
    safe_url: str
    user: str
    password: str
    database: str
    disabled: bool
    valid_url: bool


def _parse_and_validate_url(raw_url: str) -> tuple[str, str] | None:
    """Validate an http/https ClickHouse base URL and strip any embedded credentials."""
    cleaned = (raw_url or "").strip()
    if not cleaned or any(ch in cleaned for ch in ("\x00", "\r", "\n")):
        return None
    parsed = urlparse(cleaned)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"}:
        return None
    if not parsed.hostname:
        return None
    try:
        port = parsed.port
    except ValueError:
        return None

    host = parsed.hostname
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    port_part = f":{port}" if port is not None else ""
    path_part = parsed.path.rstrip("/")
    safe_base = f"{scheme}://{host}{port_part}{path_part}"
    return safe_base, safe_base


def _validate_database_name(raw_db: str) -> str:
    """Validate ClickHouse database identifier against `^[a-zA-Z0-9_]+$`."""
    cleaned = (raw_db or "").strip()
    if cleaned and _DB_NAME_RE.fullmatch(cleaned):
        return cleaned
    if cleaned:
        logger.warning(
            "[clickhouse] invalid CLICKHOUSE_DATABASE value rejected; falling back to '%s'",
            DEFAULT_CLICKHOUSE_DATABASE,
        )
    return DEFAULT_CLICKHOUSE_DATABASE


def _get_config() -> _ClickHouseConfig:
    disabled_raw = os.getenv("CLICKHOUSE_DISABLED", "").strip().lower()
    disabled = disabled_raw in {"1", "true", "yes", "on"}

    raw_url = os.getenv("CLICKHOUSE_URL", DEFAULT_CLICKHOUSE_URL).strip() or DEFAULT_CLICKHOUSE_URL
    parsed = _parse_and_validate_url(raw_url)
    if parsed is None:
        logger.warning("[clickhouse] invalid CLICKHOUSE_URL scheme or host; running in fallback mode")
        base_url = ""
        safe_url = ""
        valid_url = False
    else:
        base_url, safe_url = parsed
        valid_url = True

    user = os.getenv("CLICKHOUSE_USER", DEFAULT_CLICKHOUSE_USER).strip() or DEFAULT_CLICKHOUSE_USER
    password = os.getenv("CLICKHOUSE_PASSWORD", DEFAULT_CLICKHOUSE_PASSWORD)
    database = _validate_database_name(
        os.getenv("CLICKHOUSE_DATABASE", DEFAULT_CLICKHOUSE_DATABASE)
    )
    return _ClickHouseConfig(
        base_url=base_url,
        safe_url=safe_url,
        user=user,
        password=password,
        database=database,
        disabled=disabled,
        valid_url=valid_url,
    )


def _auth_headers(cfg: _ClickHouseConfig) -> dict[str, str]:
    headers: dict[str, str] = {"X-ClickHouse-User": cfg.user}
    if cfg.password is not None:
        headers["X-ClickHouse-Key"] = cfg.password
    return headers


def _make_client(timeout: float) -> httpx.Client:
    if _HTTP_TRANSPORT is not None:
        return httpx.Client(
            timeout=timeout,
            follow_redirects=False,
            transport=_HTTP_TRANSPORT,
        )
    return httpx.Client(timeout=timeout, follow_redirects=False)


def _utc_now() -> tuple[str, int]:
    now_ms = int(time.time() * 1000)
    dt = datetime.fromtimestamp(now_ms / 1000.0, tz=UTC)
    iso = dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{now_ms % 1000:03d}Z"
    return iso, now_ms


def _mark_health(cfg: _ClickHouseConfig, reachable: bool) -> None:
    cache_key = (cfg.base_url, cfg.database, cfg.disabled)
    with _STATE_LOCK:
        _HEALTH_CACHE[cache_key] = (reachable, time.monotonic())


def set_clickhouse_transport(transport: httpx.BaseTransport | None) -> None:
    """Install or clear a custom `httpx.BaseTransport` (used for deterministic unit tests)."""
    global _HTTP_TRANSPORT
    with _STATE_LOCK:
        _HTTP_TRANSPORT = transport


def reset_clickhouse_state() -> None:
    """Reset cached health status, schema-init markers, and test transport."""
    global _HTTP_TRANSPORT
    with _STATE_LOCK:
        _HEALTH_CACHE.clear()
        _SCHEMA_ENSURED_TARGETS.clear()
        _HTTP_TRANSPORT = None


def is_clickhouse_available(force: bool = False) -> bool:
    """Check whether ClickHouse responds on `GET /ping` (0.5s timeout, cached for 15s online / 5s offline)."""
    cfg = _get_config()
    if cfg.disabled or not cfg.valid_url:
        return False

    cache_key = (cfg.base_url, cfg.database, cfg.disabled)
    now = time.monotonic()
    if not force:
        with _STATE_LOCK:
            cached = _HEALTH_CACHE.get(cache_key)
        if cached is not None:
            prev_ok, checked_at = cached
            ttl = _HEALTH_ONLINE_TTL_S if prev_ok else _HEALTH_OFFLINE_TTL_S
            if (now - checked_at) < ttl:
                return prev_ok

    reachable = False
    try:
        with _make_client(_PING_TIMEOUT_S) as client:
            resp = client.get(f"{cfg.base_url}/ping")
            reachable = resp.status_code == 200
    except (httpx.HTTPError, OSError) as exc:
        logger.debug("[clickhouse] ping failed for %s: %s", cfg.safe_url, type(exc).__name__)
        reachable = False

    _mark_health(cfg, reachable)
    return reachable


def get_clickhouse_status() -> dict[str, Any]:
    """Return safe connection status metadata (`mode`, `reachable`, `url`, `database`)."""
    cfg = _get_config()
    reachable = is_clickhouse_available()
    return {
        "mode": "online" if reachable else "fallback",
        "reachable": reachable,
        "url": cfg.safe_url,
        "database": cfg.database,
    }


def _build_schema_statements(db: str) -> list[str]:
    """Build idempotent DDL statements matching `db/init/01_schema.sql`."""
    safe_db = _validate_database_name(db)
    return [
        f"CREATE DATABASE IF NOT EXISTS {safe_db}",
        (
            f"CREATE TABLE IF NOT EXISTS {safe_db}.brands (\n"
            "    brand_id LowCardinality(String),\n"
            "    name String,\n"
            "    sector LowCardinality(String),\n"
            "    source_url String,\n"
            "    rule_set_version UInt32,\n"
            "    health_pct UInt8,\n"
            "    updated_at DateTime64(3, 'UTC'),\n"
            "    updated_ms UInt64,\n"
            "    is_deleted UInt8 DEFAULT 0,\n"
            "    payload String CODEC(ZSTD(3)),\n"
            "    brand_file_json String CODEC(ZSTD(3))\n"
            ") ENGINE = ReplacingMergeTree(updated_ms)\n"
            "ORDER BY (brand_id)"
        ),
        (
            f"CREATE TABLE IF NOT EXISTS {safe_db}.artifacts (\n"
            "    brand_id LowCardinality(String),\n"
            "    artifact_id String,\n"
            "    name String,\n"
            "    type LowCardinality(String),\n"
            "    category LowCardinality(String),\n"
            "    design_system_id LowCardinality(String),\n"
            "    score UInt8,\n"
            "    status LowCardinality(String),\n"
            "    updated_at DateTime64(3, 'UTC'),\n"
            "    updated_ms UInt64,\n"
            "    is_deleted UInt8 DEFAULT 0,\n"
            "    payload String CODEC(ZSTD(3))\n"
            ") ENGINE = ReplacingMergeTree(updated_ms)\n"
            "ORDER BY (brand_id, artifact_id)"
        ),
        (
            f"CREATE TABLE IF NOT EXISTS {safe_db}.events (\n"
            "    event_id String,\n"
            "    brand_id LowCardinality(String),\n"
            "    event_type LowCardinality(String),\n"
            "    actor LowCardinality(String),\n"
            "    tone LowCardinality(String),\n"
            "    summary String,\n"
            "    duration_ms UInt32,\n"
            "    ok UInt8,\n"
            "    payload String CODEC(ZSTD(3)),\n"
            "    created_at DateTime64(3, 'UTC')\n"
            ") ENGINE = MergeTree()\n"
            "ORDER BY (brand_id, event_type, created_at, event_id)"
        ),
        (
            f"CREATE TABLE IF NOT EXISTS {safe_db}.workflow_runs (\n"
            "    run_id String,\n"
            "    brand_id LowCardinality(String),\n"
            "    pipeline_type LowCardinality(String),\n"
            "    status LowCardinality(String),\n"
            "    review_mode LowCardinality(String),\n"
            "    current_stage LowCardinality(String),\n"
            "    composite_score UInt8,\n"
            "    updated_at DateTime64(3, 'UTC'),\n"
            "    updated_ms UInt64,\n"
            "    payload String CODEC(ZSTD(3))\n"
            ") ENGINE = ReplacingMergeTree(updated_ms)\n"
            "ORDER BY (run_id)"
        ),
    ]


def ensure_workflow_runs_table() -> bool:
    """Idempotently create database and `brands`, `artifacts`, `events`, and `workflow_runs` tables."""
    if not is_clickhouse_available():
        return False

    cfg = _get_config()
    headers = {
        **_auth_headers(cfg),
        "Content-Type": "text/plain; charset=utf-8",
    }
    try:
        with _make_client(_QUERY_TIMEOUT_S) as client:
            for stmt in _build_schema_statements(cfg.database):
                resp = client.post(
                    f"{cfg.base_url}/",
                    headers=headers,
                    content=stmt.encode("utf-8"),
                )
                resp.raise_for_status()
        with _STATE_LOCK:
            _SCHEMA_ENSURED_TARGETS.add((cfg.base_url, cfg.database))
        return True
    except (httpx.HTTPError, OSError) as exc:
        logger.warning(
            "[clickhouse] schema bootstrap failed on %s: %s",
            cfg.safe_url,
            type(exc).__name__,
        )
        if isinstance(exc, (httpx.ConnectError, httpx.TimeoutException, OSError)):
            _mark_health(cfg, False)
        return False


def _ensure_schema_once(cfg: _ClickHouseConfig) -> bool:
    target = (cfg.base_url, cfg.database)
    with _STATE_LOCK:
        if target in _SCHEMA_ENSURED_TARGETS:
            return True
    return ensure_workflow_runs_table()


def _select_json_rows(
    sql: str,
    query_params: dict[str, Any] | None = None,
) -> list[dict[str, Any]] | None:
    """Execute a read-only parameterized SELECT returning `JSONEachRow` dicts, or `None` on failure."""
    if not is_clickhouse_available():
        return None
    cfg = _get_config()
    if not _ensure_schema_once(cfg):
        return None

    params: dict[str, str] = {"query": sql}
    if query_params:
        for name, value in query_params.items():
            if not _DB_NAME_RE.fullmatch(name):
                raise ValueError(f"Invalid ClickHouse query parameter name: {name!r}")
            params[f"param_{name}"] = str(value)

    try:
        with _make_client(_QUERY_TIMEOUT_S) as client:
            resp = client.get(
                f"{cfg.base_url}/",
                params=params,
                headers=_auth_headers(cfg),
            )
            resp.raise_for_status()
    except (httpx.HTTPError, OSError) as exc:
        logger.warning(
            "[clickhouse] select failed on %s: %s",
            cfg.safe_url,
            type(exc).__name__,
        )
        if isinstance(exc, (httpx.ConnectError, httpx.TimeoutException, OSError)):
            _mark_health(cfg, False)
        return None

    rows: list[dict[str, Any]] = []
    for line in resp.text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        try:
            parsed = json.loads(stripped)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            rows.append(parsed)
    return rows


def _insert_json_rows(table: str, rows: list[dict[str, Any]]) -> bool:
    """Insert rows into an allowlisted table via `POST /?query=INSERT+INTO+...FORMAT+JSONEachRow`."""
    if table not in _ALLOWED_TABLES:
        raise ValueError(f"Unsupported ClickHouse table: {table!r}")
    if not rows:
        return True
    if not is_clickhouse_available():
        return False

    cfg = _get_config()
    if not _ensure_schema_once(cfg):
        return False

    insert_sql = f"INSERT INTO {cfg.database}.{table} FORMAT JSONEachRow"
    ndjson_body = "\n".join(json.dumps(row, ensure_ascii=False) for row in rows) + "\n"
    headers = {
        **_auth_headers(cfg),
        "Content-Type": "application/x-ndjson; charset=utf-8",
    }

    try:
        with _make_client(_QUERY_TIMEOUT_S) as client:
            resp = client.post(
                f"{cfg.base_url}/",
                params={
                    "query": insert_sql,
                    "date_time_input_format": "best_effort",
                },
                headers=headers,
                content=ndjson_body.encode("utf-8"),
            )
            resp.raise_for_status()
        return True
    except (httpx.HTTPError, OSError) as exc:
        logger.warning(
            "[clickhouse] insert into %s.%s failed on %s: %s",
            cfg.database,
            table,
            cfg.safe_url,
            type(exc).__name__,
        )
        if isinstance(exc, (httpx.ConnectError, httpx.TimeoutException, OSError)):
            _mark_health(cfg, False)
        return False


def _compute_brand_health_pct(brand_dict: dict[str, Any]) -> int:
    """Match Platform/Onboarding `field_status` completeness math (0..100)."""
    onboarding = brand_dict.get("onboarding")
    if isinstance(onboarding, dict):
        field_status = onboarding.get("field_status")
        if isinstance(field_status, dict) and field_status:
            keys = list(field_status.keys())
            found = sum(1 for k in keys if field_status.get(k) != "not_found")
            return max(0, min(100, int(round((found / len(keys)) * 100))))
        completeness = onboarding.get("completeness")
        if isinstance(completeness, dict) and completeness.get("overall_score") is not None:
            try:
                return max(0, min(100, int(round(float(completeness["overall_score"])))))
            except (TypeError, ValueError):
                pass
    return 0


def _infer_artifact_category(artifact_type: str) -> str:
    """Match `platform/src/lib/demo.ts:artifactCategory` with extended Python pipeline coverage."""
    if re.search(r"deck|slide|presentation", artifact_type, re.IGNORECASE):
        return "Decks"
    if re.search(
        r"generated|image|visual|svg|merch|motion|reel",
        artifact_type,
        re.IGNORECASE,
    ):
        return "Visuals"
    return "Documents"


def _normalize_artifact_status(raw_status: Any) -> str:
    cleaned = str(raw_status or "").strip()
    if cleaned in _VALID_ARTIFACT_STATUSES:
        return cleaned
    return _STATUS_NORMALIZATION_MAP.get(cleaned.lower(), "Draft")


def normalize_platform_artifact(
    artifact: dict[str, Any],
    *,
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Normalize a Python or Platform artifact dict to match `platform/src/lib/demo.ts:Artifact`."""
    resolved_iso = now_iso or _utc_now()[0]
    raw = dict(artifact)

    artifact_id = str(
        raw.get("id") or raw.get("artifact_id") or f"art-{uuid.uuid4().hex[:10]}"
    ).strip()
    name = str(raw.get("name") or raw.get("title") or artifact_id).strip()
    art_type = str(raw.get("type") or raw.get("artifact_type") or "Document").strip()

    raw_category = str(raw.get("category") or "").strip()
    category = (
        raw_category
        if raw_category in _VALID_ARTIFACT_CATEGORIES
        else _infer_artifact_category(art_type)
    )

    design_system_id = str(
        raw.get("designSystemId") or raw.get("design_system_id") or ""
    ).strip()

    try:
        score = max(0, min(100, int(round(float(raw.get("score") or 0)))))
    except (TypeError, ValueError):
        score = 0

    status = _normalize_artifact_status(raw.get("status"))
    updated = str(raw.get("updated") or "Just now").strip()
    summary = str(raw.get("summary") or "").strip()

    raw_findings = raw.get("criticFindings")
    if raw_findings is None:
        raw_findings = raw.get("critic_findings")
    critic_findings = (
        [str(item) for item in raw_findings if item is not None]
        if isinstance(raw_findings, list)
        else []
    )

    normalized: dict[str, Any] = {
        "id": artifact_id,
        "name": name,
        "type": art_type,
        "category": category,
        "score": score,
        "updated": updated,
        "status": status,
        "summary": summary,
        "criticFindings": critic_findings,
        "createdAt": str(raw.get("createdAt") or raw.get("created_at") or resolved_iso),
    }

    if design_system_id:
        normalized["designSystemId"] = design_system_id

    used_tokens = raw.get("usedTokens")
    if used_tokens is None:
        used_tokens = raw.get("used_tokens")
    if isinstance(used_tokens, dict):
        tokens_clean: dict[str, list[str]] = {}
        if isinstance(used_tokens.get("colors"), list):
            tokens_clean["colors"] = [str(c) for c in used_tokens["colors"] if c is not None]
        if isinstance(used_tokens.get("fonts"), list):
            tokens_clean["fonts"] = [str(f) for f in used_tokens["fonts"] if f is not None]
        if tokens_clean:
            normalized["usedTokens"] = tokens_clean

    if isinstance(raw.get("html"), str) and raw["html"]:
        normalized["html"] = raw["html"]
    if isinstance(raw.get("slides"), list):
        normalized["slides"] = [str(s) for s in raw["slides"] if s is not None]

    image_url = raw.get("imageUrl") if raw.get("imageUrl") is not None else raw.get("image_url")
    if isinstance(image_url, str) and image_url:
        normalized["imageUrl"] = image_url
    if isinstance(raw.get("prompt"), str) and raw["prompt"]:
        normalized["prompt"] = raw["prompt"]
    if isinstance(raw.get("model"), str) and raw["model"]:
        normalized["model"] = raw["model"]

    # Preserve non-conflicting extra engine metadata (e.g. preview_url, run_id, pipeline_type)
    handled_keys = {
        "id",
        "artifact_id",
        "name",
        "title",
        "type",
        "artifact_type",
        "category",
        "designSystemId",
        "design_system_id",
        "score",
        "updated",
        "status",
        "summary",
        "criticFindings",
        "critic_findings",
        "usedTokens",
        "used_tokens",
        "html",
        "slides",
        "imageUrl",
        "image_url",
        "prompt",
        "model",
        "createdAt",
        "created_at",
    }
    for key, value in raw.items():
        if key not in handled_keys and key not in normalized and value is not None:
            normalized[key] = value

    return normalized


# ---------------------------------------------------------------------------
# Public CRUD API
# ---------------------------------------------------------------------------


def list_brands_from_db() -> list[dict[str, Any]]:
    """Read all active brand payloads from `{db}.brands FINAL` ordered by `name ASC`."""
    cfg = _get_config()
    rows = _select_json_rows(
        f"SELECT payload FROM {cfg.database}.brands FINAL "
        "WHERE is_deleted = 0 ORDER BY name ASC FORMAT JSONEachRow"
    )
    if not rows:
        return []

    brands: list[dict[str, Any]] = []
    for row in rows:
        raw_payload = row.get("payload")
        if not isinstance(raw_payload, str) or not raw_payload.strip():
            continue
        try:
            parsed = json.loads(raw_payload)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            brands.append(parsed)
    return brands


def get_brand_from_db(brand_id: str) -> dict[str, Any] | None:
    """Read the latest active brand payload for `brand_id` from `{db}.brands FINAL`."""
    clean_id = (brand_id or "").strip()
    if not clean_id:
        return None

    cfg = _get_config()
    rows = _select_json_rows(
        f"SELECT payload FROM {cfg.database}.brands FINAL "
        "WHERE brand_id = {brand_id:String} AND is_deleted = 0 "
        "LIMIT 1 FORMAT JSONEachRow",
        {"brand_id": clean_id},
    )
    if not rows:
        return None

    raw_payload = rows[0].get("payload")
    if not isinstance(raw_payload, str) or not raw_payload.strip():
        return None
    try:
        parsed = json.loads(raw_payload)
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def upsert_brand_to_db(
    brand: BrandMaster | dict[str, Any],
    health_pct: int | None = None,
    brand_file_json: str = "",
) -> bool:
    """Write lossless `markedown.brand/v2.0` JSON to `{db}.brands` and log an activity event."""
    if hasattr(brand, "model_dump"):
        brand_dict = brand.model_dump(mode="json")  # type: ignore[union-attr]
    elif isinstance(brand, dict):
        brand_dict = dict(brand)
    else:
        return False

    brand_id = str(brand_dict.get("brand_id") or "").strip()
    if not brand_id:
        return False

    if not is_clickhouse_available():
        return False

    cfg = _get_config()
    if not _ensure_schema_once(cfg):
        return False

    # Preserve existing `brand_file_json` when caller does not supply a replacement
    resolved_brand_file_json = brand_file_json
    if resolved_brand_file_json == "":
        existing_rows = _select_json_rows(
            f"SELECT brand_file_json FROM {cfg.database}.brands FINAL "
            "WHERE brand_id = {brand_id:String} LIMIT 1 FORMAT JSONEachRow",
            {"brand_id": brand_id},
        )
        if existing_rows and isinstance(existing_rows[0].get("brand_file_json"), str):
            resolved_brand_file_json = existing_rows[0]["brand_file_json"]

    now_iso, now_ms = _utc_now()
    identity = brand_dict.get("identity") if isinstance(brand_dict.get("identity"), dict) else {}
    onboarding = (
        brand_dict.get("onboarding") if isinstance(brand_dict.get("onboarding"), dict) else {}
    )
    sector_obj = onboarding.get("sector") if isinstance(onboarding.get("sector"), dict) else {}

    name = str(identity.get("name") or brand_id)
    sector = str(sector_obj.get("sector") or "")
    source_url = str(brand_dict.get("source_url") or "")
    try:
        rule_set_version = max(0, int(onboarding.get("rule_set_version") or 1))
    except (TypeError, ValueError):
        rule_set_version = 1

    resolved_health = (
        max(0, min(100, int(round(health_pct))))
        if health_pct is not None
        else _compute_brand_health_pct(brand_dict)
    )
    updated_at = str(brand_dict.get("updated_at") or now_iso)

    inserted = _insert_json_rows(
        "brands",
        [
            {
                "brand_id": brand_id,
                "name": name,
                "sector": sector,
                "source_url": source_url,
                "rule_set_version": rule_set_version,
                "health_pct": resolved_health,
                "updated_at": updated_at,
                "updated_ms": now_ms,
                "is_deleted": 0,
                "payload": json.dumps(brand_dict, ensure_ascii=False),
                "brand_file_json": resolved_brand_file_json,
            }
        ],
    )
    if not inserted:
        return False

    log_event_to_db(
        brand_id=brand_id,
        event_type="activity",
        actor="Presentation Engine",
        summary=f'synced brand "{name}" (v{rule_set_version}) to ClickHouse.',
        tone="sage",
        payload={
            "rule_set_version": rule_set_version,
            "health_pct": resolved_health,
        },
    )
    return True


def upsert_artifact_to_db(brand_id: str, artifact: dict[str, Any]) -> bool:
    """Write a Platform-compatible `Artifact` row to `{db}.artifacts` and log an activity event."""
    clean_brand_id = (brand_id or "").strip()
    if not clean_brand_id or not isinstance(artifact, dict):
        return False

    now_iso, now_ms = _utc_now()
    normalized = normalize_platform_artifact(artifact, now_iso=now_iso)

    inserted = _insert_json_rows(
        "artifacts",
        [
            {
                "brand_id": clean_brand_id,
                "artifact_id": normalized["id"],
                "name": normalized["name"],
                "type": normalized["type"],
                "category": normalized["category"],
                "design_system_id": normalized.get("designSystemId", ""),
                "score": normalized["score"],
                "status": normalized["status"],
                "updated_at": now_iso,
                "updated_ms": now_ms,
                "is_deleted": 0,
                "payload": json.dumps(normalized, ensure_ascii=False),
            }
        ],
    )
    if not inserted:
        return False

    actor = str(artifact.get("actor") or "Presentation Engine")
    log_event_to_db(
        brand_id=clean_brand_id,
        event_type="activity",
        actor=actor,
        summary=(
            f'saved artifact "{normalized["name"]}" '
            f'({normalized["type"]}, score {normalized["score"]}).'
        ),
        tone="accent" if normalized["status"] == "Needs fixes" else "sage",
        payload={
            "artifact_id": normalized["id"],
            "status": normalized["status"],
            "score": normalized["score"],
            "category": normalized["category"],
        },
    )
    return True


def list_artifacts_from_db(brand_id: str) -> list[dict[str, Any]]:
    """Read active Platform-compatible artifact payloads for `brand_id` ordered newest-first."""
    clean_brand_id = (brand_id or "").strip()
    if not clean_brand_id:
        return []

    cfg = _get_config()
    rows = _select_json_rows(
        f"SELECT payload FROM {cfg.database}.artifacts FINAL "
        "WHERE brand_id = {brand_id:String} AND is_deleted = 0 "
        "ORDER BY updated_ms DESC FORMAT JSONEachRow",
        {"brand_id": clean_brand_id},
    )
    if not rows:
        return []

    artifacts: list[dict[str, Any]] = []
    for row in rows:
        raw_payload = row.get("payload")
        if not isinstance(raw_payload, str) or not raw_payload.strip():
            continue
        try:
            parsed = json.loads(raw_payload)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            artifacts.append(parsed)
    return artifacts


def list_sources_from_db(brand_id: str) -> list[dict[str, Any]]:
    """Read active crawled/uploaded source records for `brand_id` from `{db}.sources`."""
    clean_brand_id = (brand_id or "").strip()
    if not clean_brand_id:
        return []

    cfg = _get_config()
    rows = _select_json_rows(
        f"SELECT source_key, name, kind, url, labelled_as, pages, payload "
        f"FROM {cfg.database}.sources FINAL "
        "WHERE brand_id = {brand_id:String} AND is_deleted = 0 "
        "ORDER BY updated_ms DESC FORMAT JSONEachRow",
        {"brand_id": clean_brand_id},
    )
    if not rows:
        return []

    sources: list[dict[str, Any]] = []
    for row in rows:
        entry: dict[str, Any] = {
            "source_key": row.get("source_key"),
            "name": row.get("name"),
            "kind": row.get("kind") or "pdf",
            "url": row.get("url") or None,
            "labelled_as": row.get("labelled_as") or None,
            "pages": int(row.get("pages") or 1),
        }
        raw_payload = row.get("payload")
        if isinstance(raw_payload, str) and raw_payload.strip():
            try:
                parsed = json.loads(raw_payload)
                if isinstance(parsed, dict):
                    entry = {**parsed, **{k: v for k, v in entry.items() if v is not None}}
            except json.JSONDecodeError:
                pass
        if entry.get("name") or entry.get("url"):
            sources.append(entry)
    return sources


def list_design_systems_from_db(brand_id: str) -> list[dict[str, Any]]:
    """Read active per-document design system specs for `brand_id` from `{db}.design_systems`."""
    clean_brand_id = (brand_id or "").strip()
    if not clean_brand_id:
        return []

    cfg = _get_config()
    rows = _select_json_rows(
        f"SELECT doc_id, label, archetype, payload "
        f"FROM {cfg.database}.design_systems FINAL "
        "WHERE brand_id = {brand_id:String} AND is_deleted = 0 AND doc_id != '_index' "
        "ORDER BY updated_ms DESC FORMAT JSONEachRow",
        {"brand_id": clean_brand_id},
    )
    if not rows:
        return []

    systems: list[dict[str, Any]] = []
    for row in rows:
        raw_payload = row.get("payload")
        parsed: dict[str, Any] = {}
        if isinstance(raw_payload, str) and raw_payload.strip():
            try:
                loaded = json.loads(raw_payload)
                if isinstance(loaded, dict):
                    parsed = loaded
            except json.JSONDecodeError:
                pass
        if not parsed:
            parsed = {
                "doc_id": row.get("doc_id"),
                "label": row.get("label") or row.get("doc_id"),
                "archetype": row.get("archetype") or "Document",
            }
        systems.append(parsed)
    return systems


def upsert_workflow_run_to_db(run: dict[str, Any]) -> bool:
    """Persist a LangGraph 8-pipeline workflow run snapshot into `{db}.workflow_runs`."""
    if hasattr(run, "model_dump"):
        run_dict = run.model_dump(mode="json")  # type: ignore[union-attr]
    elif isinstance(run, dict):
        run_dict = dict(run)
    else:
        return False

    run_id = str(run_dict.get("run_id") or "").strip()
    if not run_id:
        return False

    raw_score: Any = run_dict.get("composite_score")
    if raw_score is None and isinstance(run_dict.get("decision"), dict):
        raw_score = run_dict["decision"].get("composite_score")
    if raw_score is None and isinstance(run_dict.get("validation"), dict):
        raw_score = run_dict["validation"].get("deterministic_score")
    try:
        composite_score = max(0, min(100, int(round(float(raw_score or 0)))))
    except (TypeError, ValueError):
        composite_score = 0

    now_iso, now_ms = _utc_now()
    updated_at = str(run_dict.get("updated_at") or now_iso)

    return _insert_json_rows(
        "workflow_runs",
        [
            {
                "run_id": run_id,
                "brand_id": str(run_dict.get("brand_id") or ""),
                "pipeline_type": str(run_dict.get("pipeline_type") or ""),
                "status": str(run_dict.get("status") or "queued"),
                "review_mode": str(run_dict.get("review_mode") or "final_approval"),
                "current_stage": str(run_dict.get("current_stage") or ""),
                "composite_score": composite_score,
                "updated_at": updated_at,
                "updated_ms": now_ms,
                "payload": json.dumps(run_dict, ensure_ascii=False),
            }
        ],
    )


def list_workflow_runs_from_db(
    brand_id: str | None = None,
    limit: int = 50,
) -> list[dict[str, Any]]:
    """Read durable workflow run payloads from `{db}.workflow_runs FINAL` ordered newest-first."""
    try:
        safe_limit = max(1, min(500, int(limit)))
    except (TypeError, ValueError):
        safe_limit = 50

    cfg = _get_config()
    clean_brand = brand_id.strip() if isinstance(brand_id, str) and brand_id.strip() else None

    if clean_brand:
        rows = _select_json_rows(
            f"SELECT payload FROM {cfg.database}.workflow_runs FINAL "
            "WHERE brand_id = {brand_id:String} "
            "ORDER BY updated_ms DESC LIMIT {limit:UInt32} FORMAT JSONEachRow",
            {"brand_id": clean_brand, "limit": safe_limit},
        )
    else:
        rows = _select_json_rows(
            f"SELECT payload FROM {cfg.database}.workflow_runs FINAL "
            "ORDER BY updated_ms DESC LIMIT {limit:UInt32} FORMAT JSONEachRow",
            {"limit": safe_limit},
        )

    if not rows:
        return []

    runs: list[dict[str, Any]] = []
    for row in rows:
        raw_payload = row.get("payload")
        if not isinstance(raw_payload, str) or not raw_payload.strip():
            continue
        try:
            parsed = json.loads(raw_payload)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            runs.append(parsed)
    return runs


def log_event_to_db(
    brand_id: str,
    event_type: str,
    actor: str,
    summary: str,
    *,
    tone: str = "sage",
    duration_ms: int = 0,
    ok: bool = True,
    payload: dict[str, Any] | None = None,
) -> bool:
    """Append an activity, revision, or telemetry event row into `{db}.events`."""
    clean_tone = tone if tone in _VALID_TONES else "neutral"
    now_iso, _ = _utc_now()
    try:
        safe_duration = max(0, int(round(duration_ms)))
    except (TypeError, ValueError):
        safe_duration = 0

    return _insert_json_rows(
        "events",
        [
            {
                "event_id": str(uuid.uuid4()),
                "brand_id": str(brand_id or ""),
                "event_type": str(event_type or "activity"),
                "actor": str(actor or "Presentation Engine"),
                "tone": clean_tone,
                "summary": str(summary or ""),
                "duration_ms": safe_duration,
                "ok": 1 if ok else 0,
                "payload": json.dumps(payload or {}, ensure_ascii=False),
                "created_at": now_iso,
            }
        ],
    )
