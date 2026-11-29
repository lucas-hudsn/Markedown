"""Durable SQLite + JSON Workflow Run Store (`src/workflows/run_store.py`).

Persists every `WorkflowRunRecord` across restarts in:
- `presentation/outputs/pipeline_runs/runs.db` (indexed metadata for fast filtering & pending counts)
- `presentation/outputs/pipeline_runs/<run_id>.json` (full canonical Pydantic state snapshot)

Security guarantees:
- Strictly parameterized SQLite queries (`?` placeholders only — zero dynamic/f-string SQL).
- Strict `validate_safe_slug(run_id, "run_id")` and `resolve_contained_path(runs_dir, f"{safe_id}.json")`.
"""

from __future__ import annotations

import os
import sqlite3
import threading
from datetime import UTC, datetime
from pathlib import Path

from src.context.clickhouse_store import (
    upsert_artifact_to_db,
    upsert_workflow_run_to_db,
)
from src.security import (
    DEFAULT_OUTPUT_DIR,
    resolve_contained_path,
    validate_safe_slug,
)
from src.workflows.schemas import WorkflowRunRecord

DEFAULT_PIPELINE_RUNS_DIR = DEFAULT_OUTPUT_DIR / "pipeline_runs"

_SQL_INIT_TABLE = """
CREATE TABLE IF NOT EXISTS workflow_runs (
    run_id TEXT PRIMARY KEY,
    pipeline_type TEXT NOT NULL,
    brand_id TEXT NOT NULL,
    brand_name TEXT NOT NULL,
    status TEXT NOT NULL,
    review_mode TEXT NOT NULL,
    current_stage TEXT NOT NULL,
    revision_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    json_path TEXT NOT NULL
)
"""

_SQL_INIT_IDX_BRAND_STATUS = """
CREATE INDEX IF NOT EXISTS idx_workflow_runs_brand_status
ON workflow_runs (brand_id, status)
"""

_SQL_INIT_IDX_UPDATED = """
CREATE INDEX IF NOT EXISTS idx_workflow_runs_updated_at
ON workflow_runs (updated_at DESC)
"""

_SQL_UPSERT_RUN = """
INSERT INTO workflow_runs (
    run_id,
    pipeline_type,
    brand_id,
    brand_name,
    status,
    review_mode,
    current_stage,
    revision_count,
    created_at,
    updated_at,
    json_path
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(run_id) DO UPDATE SET
    pipeline_type = excluded.pipeline_type,
    brand_id = excluded.brand_id,
    brand_name = excluded.brand_name,
    status = excluded.status,
    review_mode = excluded.review_mode,
    current_stage = excluded.current_stage,
    revision_count = excluded.revision_count,
    updated_at = excluded.updated_at,
    json_path = excluded.json_path
"""

_SQL_SELECT_ONE = """
SELECT run_id, json_path
FROM workflow_runs
WHERE run_id = ?
"""

_SQL_LIST_RUNS = """
SELECT run_id, json_path
FROM workflow_runs
WHERE (? IS NULL OR brand_id = ?)
  AND (? IS NULL OR pipeline_type = ?)
  AND (? IS NULL OR status = ?)
  AND (? = 0 OR status IN ('awaiting_plan_approval', 'awaiting_final_approval', 'escalated_to_human'))
ORDER BY updated_at DESC, created_at DESC
LIMIT ?
"""

_SQL_COUNT_PENDING = """
SELECT COUNT(*)
FROM workflow_runs
WHERE status IN ('awaiting_plan_approval', 'awaiting_final_approval', 'escalated_to_human')
  AND (? IS NULL OR brand_id = ?)
"""


def _utc_now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


class WorkflowRunStore:
    """Thread-safe, durable SQLite + JSON persistence store for workflow runs."""

    def __init__(self, runs_dir: str | Path | None = None) -> None:
        if runs_dir is not None:
            self.runs_dir = Path(runs_dir).resolve()
        else:
            output_env = os.getenv("OUTPUT_DIR", "").strip()
            if output_env:
                base = Path(output_env)
                if not base.is_absolute():
                    base = DEFAULT_OUTPUT_DIR.parent / base
                self.runs_dir = (base / "pipeline_runs").resolve()
            else:
                self.runs_dir = DEFAULT_PIPELINE_RUNS_DIR.resolve()

        self.runs_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = resolve_contained_path(self.runs_dir, "runs.db")
        self._lock = threading.RLock()
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.execute("PRAGMA journal_mode=WAL")
        return conn

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(_SQL_INIT_TABLE)
            conn.execute(_SQL_INIT_IDX_BRAND_STATUS)
            conn.execute(_SQL_INIT_IDX_UPDATED)
            conn.commit()

    def _json_path_for(self, run_id: str) -> tuple[str, Path]:
        safe_id = validate_safe_slug(run_id, "run_id")
        target = resolve_contained_path(self.runs_dir, f"{safe_id}.json")
        return safe_id, target

    def _write_json_atomic(self, safe_id: str, target: Path, record: WorkflowRunRecord) -> None:
        tmp_path = resolve_contained_path(self.runs_dir, f".{safe_id}.tmp")
        payload = record.model_dump_json(indent=2) + "\n"
        tmp_path.write_text(payload, encoding="utf-8")
        tmp_path.replace(target)

    def create_run(self, record: WorkflowRunRecord) -> WorkflowRunRecord:
        """Persist a newly initialized `WorkflowRunRecord` to JSON and SQLite."""
        return self.save_run(record)

    def save_run(self, record: WorkflowRunRecord) -> WorkflowRunRecord:
        """Persist or update a `WorkflowRunRecord` atomically in JSON and SQLite."""
        safe_id, json_path = self._json_path_for(record.run_id)
        now_iso = _utc_now_iso()
        if not record.created_at:
            record.created_at = now_iso
        record.updated_at = now_iso

        with self._lock:
            self._write_json_atomic(safe_id, json_path, record)
            with self._connect() as conn:
                conn.execute(
                    _SQL_UPSERT_RUN,
                    (
                        safe_id,
                        record.pipeline_type,
                        record.brand_id,
                        record.brand_name,
                        record.status,
                        record.review_mode,
                        record.current_stage,
                        int(record.revision_count),
                        record.created_at,
                        record.updated_at,
                        str(json_path),
                    ),
                )
                conn.commit()

        # Best-effort live sync to shared ClickHouse database (graceful no-op when offline)
        try:
            payload = record.model_dump(mode="json")
            upsert_workflow_run_to_db(payload)
            if record.status in {"completed", "awaiting_final_approval"} and record.artifacts:
                preview_url = (
                    record.artifacts.get("preview_url")
                    or record.artifacts.get("html_preview_url")
                    or record.artifacts.get("html_url")
                    or record.artifacts.get("asset_url")
                    or ""
                )
                score = int(
                    (record.validation_summary or {}).get("composite_score")
                    or (record.validation_summary or {}).get("overall_score")
                    or 90
                )
                art_title = str(
                    record.artifacts.get("title")
                    or record.artifacts.get("name")
                    or f"{record.brand_name} {record.pipeline_type.replace('_', ' ').title()}"
                )
                html_snippet = ""
                html_path_raw = record.artifacts.get("html_path") or record.artifacts.get("path")
                if isinstance(html_path_raw, str) and html_path_raw.endswith((".html", ".svg")):
                    p = Path(html_path_raw)
                    if p.is_file() and p.stat().st_size <= 450_000:
                        html_snippet = p.read_text(encoding="utf-8", errors="ignore")
                upsert_artifact_to_db(
                    record.brand_id,
                    {
                        "id": str(record.artifacts.get("artifact_id") or record.run_id),
                        "name": art_title,
                        "type": record.pipeline_type.replace("_", " ").title(),
                        "score": score,
                        "status": "Approved" if record.status == "completed" else "In review",
                        "summary": str(record.artifacts.get("summary") or f"Generated via {record.pipeline_type} workflow ({record.run_id})."),
                        "previewUrl": str(preview_url),
                        "html": html_snippet or None,
                        "imageUrl": str(record.artifacts.get("asset_url") or "") or None,
                        "runId": record.run_id,
                        "pipelineType": record.pipeline_type,
                    },
                )
        except Exception:
            pass

        return record

    def get_run(self, run_id: str) -> WorkflowRunRecord | None:
        """Retrieve a single `WorkflowRunRecord` by `run_id`, or return None if absent."""
        safe_id, json_path = self._json_path_for(run_id)
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(_SQL_SELECT_ONE, (safe_id,)).fetchone()
            if row is None and not json_path.is_file():
                return None
            if not json_path.is_file():
                return None
            return WorkflowRunRecord.model_validate_json(json_path.read_text(encoding="utf-8"))

    def list_runs(
        self,
        brand_id: str | None = None,
        pipeline_type: str | None = None,
        status: str | None = None,
        pending_only: bool = False,
        limit: int = 50,
    ) -> list[WorkflowRunRecord]:
        """List stored workflow runs ordered most-recent first with optional filters."""
        safe_limit = max(1, min(500, int(limit)))
        clean_brand = brand_id.strip() if isinstance(brand_id, str) and brand_id.strip() else None
        clean_pipe = (
            pipeline_type.strip()
            if isinstance(pipeline_type, str) and pipeline_type.strip()
            else None
        )
        clean_status = status.strip() if isinstance(status, str) and status.strip() else None
        pending_flag = 1 if pending_only else 0

        with self._lock:
            with self._connect() as conn:
                rows = conn.execute(
                    _SQL_LIST_RUNS,
                    (
                        clean_brand,
                        clean_brand,
                        clean_pipe,
                        clean_pipe,
                        clean_status,
                        clean_status,
                        pending_flag,
                        safe_limit,
                    ),
                ).fetchall()

            results: list[WorkflowRunRecord] = []
            for run_id_val, _stored_path in rows:
                try:
                    _, safe_json = self._json_path_for(str(run_id_val))
                    if safe_json.is_file():
                        results.append(
                            WorkflowRunRecord.model_validate_json(
                                safe_json.read_text(encoding="utf-8")
                            )
                        )
                except (ValueError, OSError):
                    continue
            return results

    def count_pending_approvals(self, brand_id: str | None = None) -> int:
        """Count runs currently paused waiting for human plan approval, final approval, or escalation."""
        clean_brand = brand_id.strip() if isinstance(brand_id, str) and brand_id.strip() else None
        with self._lock, self._connect() as conn:
            row = conn.execute(_SQL_COUNT_PENDING, (clean_brand, clean_brand)).fetchone()
            return int(row[0]) if row else 0


_DEFAULT_STORE: WorkflowRunStore | None = None
_DEFAULT_STORE_LOCK = threading.Lock()


def get_run_store(runs_dir: str | Path | None = None) -> WorkflowRunStore:
    """Return the process-wide `WorkflowRunStore` singleton (or an isolated store when `runs_dir` is given)."""
    if runs_dir is not None:
        return WorkflowRunStore(runs_dir=runs_dir)

    global _DEFAULT_STORE
    with _DEFAULT_STORE_LOCK:
        if _DEFAULT_STORE is None:
            _DEFAULT_STORE = WorkflowRunStore()
        return _DEFAULT_STORE
