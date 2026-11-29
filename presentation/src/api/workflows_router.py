"""Unified Agentic Workflows & Curated Base Templates API Router (`src/api/workflows_router.py`).

Exposes durable LangGraph workflow execution, live SSE streaming, human-in-the-loop
pause/resume checkpoints, and zero-dependency curated/custom blank studio base template
management:
- `POST /api/workflows/runs` — Start any of the 8 product pipelines (JSON or live SSE stream)
- `GET  /api/workflows/runs` — List persisted runs with filters & pending approval count
- `GET  /api/workflows/runs/{run_id}` — Fetch full persisted run record
- `GET  /api/workflows/runs/{run_id}/stream` — Replay stored workflow events over SSE
- `POST /api/workflows/runs/{run_id}/respond` — Resume a paused/escalated run with human input
- `GET  /api/assets/base-templates` — List built-in and brand-specific custom blank templates
- `POST /api/assets/base-templates/upload` — Upload a custom blank photo (stdlib multipart or JSON base64)
"""

from __future__ import annotations

import base64
import json
import logging
import os
import queue
import tempfile
import threading
from collections.abc import Iterator
from email.parser import BytesParser
from email.policy import default as email_default_policy
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ValidationError, field_validator

from src import security as security_mod
from src.assets.base_catalog import (
    BaseTemplateEntry,
    PrintZoneSpec,
    VariantTone,
    list_base_templates,
    save_custom_base_template,
)
from src.context.clickhouse_store import list_workflow_runs_from_db
from src.security import (
    PROJECT_ROOT,
    REPO_ROOT,
    resolve_safe_asset_path,
    resolve_safe_brand_path,
    validate_safe_slug,
)
from src.workflows.engine import (
    format_sse_event,
    iter_workflow_events,
    resume_workflow_run,
    start_workflow_run,
)
from src.workflows.run_store import get_run_store
from src.workflows.schemas import (
    HumanResponseRequest,
    PipelineType,
    ReviewMode,
    WorkflowEvent,
    WorkflowRunRecord,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Unified Agentic Workflows & Base Templates"])

_MAX_UPLOAD_BODY_BYTES = 12 * 1024 * 1024  # 12 MB strict upload body cap
_MAX_WORKFLOW_PROMPT_CHARS = 4000
_MAX_WORKFLOW_FEEDBACK_CHARS = 4000
_MAX_PARAMS_DEPTH = 6
_MAX_TARGET_IDS = 50
_AWAITING_HUMAN_STATUSES: frozenset[str] = frozenset(
    {
        "awaiting_plan_approval",
        "awaiting_final_approval",
        "escalated_to_human",
    }
)
_VALID_VARIANT_TONES: frozenset[str] = frozenset({"light", "dark", "neutral"})
_STRIPPED_CLIENT_PARAM_KEYS: frozenset[str] = frozenset(
    {"output_dir", "brand_path", "_resolved_brand_path"}
)
_PROMPT_PARAM_KEYS: frozenset[str] = frozenset(
    {
        "prompt",
        "topic",
        "campaign_theme",
        "campaign_goal",
        "custom_focus",
        "focus",
        "instruction",
        "feedback",
        "human_feedback",
    }
)
_ABS_OS_PATH_PREFIXES: tuple[str, ...] = (
    "/Users/",
    "/home/",
    "/var/",
    "/private/",
    "/tmp/",
    "/etc/",
    "/opt/",
    "C:\\",
)


def _require_safe_slug(value: str, field_name: str) -> str:
    """Validate a path/query slug parameter, raising clean HTTP 400 on traversal or invalid format."""
    try:
        return validate_safe_slug(value, field_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _sanitize_client_params(
    params: dict[str, Any] | None,
    *,
    _depth: int = 0,
) -> dict[str, Any]:
    """Strip client-supplied filesystem path keys and sanitize prompt/text fields before execution."""
    if _depth > _MAX_PARAMS_DEPTH:
        raise ValueError("params nesting depth exceeds maximum allowed limit.")
    if not isinstance(params, dict):
        return {}
    cleaned: dict[str, Any] = {}
    for key, val in params.items():
        if key in _STRIPPED_CLIENT_PARAM_KEYS:
            continue
        if key in _PROMPT_PARAM_KEYS:
            if val is None:
                continue
            if not isinstance(val, str):
                raise ValueError(f"Parameter '{key}' must be a string.")
            text = val.replace("\x00", "").strip()
            if not text:
                continue
            if len(text) > _MAX_WORKFLOW_PROMPT_CHARS:
                raise ValueError(
                    f"Parameter '{key}' exceeds maximum length of {_MAX_WORKFLOW_PROMPT_CHARS} characters."
                )
            cleaned[key] = text
        elif key == "base_template_id":
            if val is None:
                continue
            if not isinstance(val, str):
                raise ValueError("Parameter 'base_template_id' must be a string.")
            tpl_id = val.strip()
            if tpl_id:
                cleaned[key] = validate_safe_slug(tpl_id, "base_template_id")
        elif isinstance(val, dict):
            cleaned[key] = _sanitize_client_params(val, _depth=_depth + 1)
        else:
            cleaned[key] = val
    return cleaned


def _extract_compliance_score(run: WorkflowRunRecord) -> int | None:
    """Derive a canonical 0-100 compliance score from decision verdict, validation, or payloads."""
    if run.decision is not None:
        return max(0, min(100, round(run.decision.composite_score)))
    if run.validation is not None:
        return max(0, min(100, round(run.validation.deterministic_score)))
    for payload in (run.final_payload, run.draft_payload):
        if not isinstance(payload, dict):
            continue
        for key in ("compliance_score", "composite_score", "score"):
            raw_val = payload.get(key)
            if isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool):
                return max(0, min(100, round(raw_val)))
        comp = payload.get("compliance")
        if (
            isinstance(comp, dict)
            and isinstance(comp.get("score"), (int, float))
            and not isinstance(comp.get("score"), bool)
        ):
            return max(0, min(100, round(comp["score"])))
    return None


def _parse_clickhouse_run(raw: dict[str, Any]) -> WorkflowRunRecord | None:
    """Best-effort parse of a ClickHouse `workflow_runs` payload into `WorkflowRunRecord`."""
    if not isinstance(raw, dict):
        return None
    try:
        record = WorkflowRunRecord.model_validate(raw)
        validate_safe_slug(record.run_id, "run_id")
        return record
    except (ValidationError, ValueError):
        pass

    run_id = str(raw.get("run_id") or "").strip()
    if not run_id:
        return None
    try:
        validate_safe_slug(run_id, "run_id")
    except ValueError:
        return None

    hydrated = dict(raw)
    hydrated.setdefault("brand_id", "unknown")
    hydrated.setdefault("brand_name", str(hydrated.get("brand_id") or "Unknown Brand"))
    hydrated.setdefault("brand_path", "")
    hydrated.setdefault("pipeline_type", "presentation")
    hydrated.setdefault("status", "queued")
    hydrated.setdefault("review_mode", "autonomous")
    hydrated.setdefault("current_stage", str(hydrated.get("status") or "queued"))
    hydrated.setdefault("created_at", str(hydrated.get("updated_at") or ""))
    hydrated.setdefault("updated_at", str(hydrated.get("created_at") or ""))

    if isinstance(hydrated.get("decision"), dict):
        dec = dict(hydrated["decision"])
        dec.setdefault("decision_model", "clickhouse-archived")
        dec.setdefault("evaluation_mode", "deterministic_decision_fallback")
        dec.setdefault("rationale", "Loaded from ClickHouse workflow run archive.")
        dec.setdefault("confidence", 1.0)
        dec.setdefault("composite_score", int(hydrated.get("composite_score") or 0))
        hydrated["decision"] = dec

    try:
        return WorkflowRunRecord.model_validate(hydrated)
    except ValidationError:
        return None


def _find_run_in_clickhouse(safe_run_id: str) -> WorkflowRunRecord | None:
    """Fall back to ClickHouse `workflow_runs` when `safe_run_id` is absent from local SQLite/JSON."""
    try:
        ch_runs = list_workflow_runs_from_db(limit=200)
    except Exception as exc:  # noqa: BLE001
        logger.warning(
            "ClickHouse workflow run lookup fallback failed for '%s': %s",
            safe_run_id,
            type(exc).__name__,
        )
        return None
    for raw in ch_runs:
        if isinstance(raw, dict) and str(raw.get("run_id") or "").strip() == safe_run_id:
            parsed = _parse_clickhouse_run(raw)
            if parsed is not None:
                return parsed
    return None


def _list_runs_with_clickhouse_fallback(
    *,
    brand_id: str | None,
    pipeline_type: str | None,
    status: str | None,
    pending_only: bool,
    limit: int,
) -> tuple[list[WorkflowRunRecord], int]:
    """List workflow runs from local SQLite/JSON, merging remote ClickHouse runs when available."""
    store = get_run_store()
    local_runs = store.list_runs(
        brand_id=brand_id,
        pipeline_type=pipeline_type,
        status=status,
        pending_only=pending_only,
        limit=limit,
    )
    pending_count = store.count_pending_approvals(brand_id=brand_id)

    try:
        ch_raw_runs = list_workflow_runs_from_db(brand_id=brand_id, limit=max(limit, 50))
    except Exception as exc:  # noqa: BLE001
        logger.warning(
            "ClickHouse workflow runs listing fallback failed: %s",
            type(exc).__name__,
        )
        ch_raw_runs = []

    if not ch_raw_runs:
        return local_runs, pending_count

    merged_by_id: dict[str, WorkflowRunRecord] = {r.run_id: r for r in local_runs}
    extra_pending_ids: set[str] = set()

    for raw in ch_raw_runs:
        parsed = _parse_clickhouse_run(raw)
        if parsed is None or parsed.run_id in merged_by_id:
            continue
        # Local SQLite/JSON store is authoritative whenever a run_id exists locally.
        try:
            if store.get_run(parsed.run_id) is not None:
                continue
        except ValueError:
            continue

        if brand_id and parsed.brand_id != brand_id:
            continue
        if parsed.status in _AWAITING_HUMAN_STATUSES:
            extra_pending_ids.add(parsed.run_id)
        if pipeline_type and parsed.pipeline_type != pipeline_type:
            continue
        if status and parsed.status != status:
            continue
        if pending_only and parsed.status not in _AWAITING_HUMAN_STATUSES:
            continue
        merged_by_id[parsed.run_id] = parsed

    merged = sorted(
        merged_by_id.values(),
        key=lambda r: (r.updated_at or "", r.created_at or ""),
        reverse=True,
    )[:limit]
    return merged, pending_count + len(extra_pending_ids)


def _summarize_runs(runs: list[dict[str, Any]], pending_count: int) -> dict[str, Any]:
    """Build clean aggregate summary metadata for Studio and Platform dashboards."""
    by_status: dict[str, int] = {}
    scores: list[int] = []
    for item in runs:
        st = str(item.get("status") or "unknown")
        by_status[st] = by_status.get(st, 0) + 1
        sc = item.get("compliance_score")
        if isinstance(sc, (int, float)) and not isinstance(sc, bool):
            scores.append(round(sc))
    avg_score = round(sum(scores) / len(scores)) if scores else None
    return {
        "total": len(runs),
        "pending_approvals": pending_count,
        "by_status": by_status,
        "average_compliance_score": avg_score,
    }


def _to_safe_public_ref(raw_path: str, *, allow_pytest_tmp: bool = False) -> str:
    """Convert an internal filesystem path into a safe repo-relative reference without OS path leaks."""
    cleaned = (raw_path or "").strip()
    if not cleaned:
        return ""
    if cleaned.startswith(("/outputs/", "/base-templates/")) or not Path(cleaned).is_absolute():
        return cleaned

    try:
        resolved = Path(cleaned).resolve()
    except OSError:
        return Path(cleaned).name

    output_root = security_mod.DEFAULT_OUTPUT_DIR.resolve()
    if resolved.is_relative_to(output_root):
        if allow_pytest_tmp and "PYTEST_CURRENT_TEST" in os.environ:
            tmp_root = Path(tempfile.gettempdir()).resolve()
            if resolved.is_relative_to(tmp_root):
                return str(resolved)
        rel = resolved.relative_to(output_root).as_posix()
        return f"outputs/{rel}"

    base_tpl_root = (PROJECT_ROOT / "assets" / "base_templates").resolve()
    if resolved.is_relative_to(base_tpl_root):
        rel = resolved.relative_to(base_tpl_root).as_posix()
        return f"assets/base_templates/{rel}"

    for root in (REPO_ROOT.resolve(), PROJECT_ROOT.resolve()):
        if resolved.is_relative_to(root):
            return resolved.relative_to(root).as_posix()

    if allow_pytest_tmp and "PYTEST_CURRENT_TEST" in os.environ:
        tmp_root = Path(tempfile.gettempdir()).resolve()
        if resolved.is_relative_to(tmp_root):
            return str(resolved)

    return resolved.name


def _looks_like_abs_os_path(value: str) -> bool:
    if value.startswith(("/outputs/", "/base-templates/", "/api/", "/app/")):
        return False
    repo_prefix = str(REPO_ROOT.resolve())
    return value.startswith(repo_prefix) or value.startswith(_ABS_OS_PATH_PREFIXES)


def _sanitize_nested_http_value(value: Any) -> Any:
    """Recursively strip internal `*_path` fields and scrub raw OS paths from HTTP responses."""
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for key, item in value.items():
            if isinstance(key, str) and key.endswith("_path"):
                continue
            out[key] = _sanitize_nested_http_value(item)
        return out
    if isinstance(value, list):
        return [_sanitize_nested_http_value(item) for item in value]
    if isinstance(value, str) and _looks_like_abs_os_path(value):
        return _to_safe_public_ref(value, allow_pytest_tmp=False)
    return value


def _sanitize_run_for_http(run: WorkflowRunRecord) -> dict[str, Any]:
    """Serialize a `WorkflowRunRecord` for HTTP/SSE without leaking server OS filesystem paths."""
    raw = run.model_dump(mode="json")
    safe_brand_path = _to_safe_public_ref(str(raw.get("brand_path") or ""), allow_pytest_tmp=False)
    sanitized: dict[str, Any] = {}
    for key, val in raw.items():
        if key == "brand_path":
            sanitized[key] = safe_brand_path
        elif key.endswith("_path"):
            continue
        elif key == "error" and isinstance(val, str) and _looks_like_abs_os_path(val):
            sanitized[key] = "Workflow execution failed. Check server logs for details."
        else:
            sanitized[key] = _sanitize_nested_http_value(val)
    sanitized["compliance_score"] = _extract_compliance_score(run)
    sanitized["decision_verdict"] = run.decision.verdict if run.decision is not None else None
    return sanitized


def _sanitize_template_for_http(tpl: BaseTemplateEntry) -> dict[str, Any]:
    """Serialize a `BaseTemplateEntry` for HTTP without leaking `/Users/...` absolute OS paths."""
    data = tpl.model_dump(mode="json")
    data["image_path"] = _to_safe_public_ref(tpl.image_path, allow_pytest_tmp=True)
    return data


def _sanitize_sse_error(exc: Exception) -> str:
    """Return a clean user-facing SSE error string without internal filesystem paths or tracebacks."""
    if isinstance(exc, ValueError):
        msg = str(exc).strip()
        if msg and "/" not in msg and "\\" not in msg and len(msg) <= 240:
            return msg
    return "Workflow execution failed. Check server logs for details."


class StartWorkflowRunRequest(BaseModel):
    """Request payload for `POST /api/workflows/runs`."""

    pipeline_type: PipelineType
    brand_path: str | None = None
    review_mode: ReviewMode = "autonomous"
    max_revisions: int = Field(default=2, ge=0, le=5)
    escalation_confidence_threshold: float = Field(default=0.78, ge=0.0, le=1.0)
    params: dict[str, Any] = Field(default_factory=dict)
    stream: bool = False

    @field_validator("params", mode="before")
    @classmethod
    def _coerce_null_params(cls, value: Any) -> Any:
        if value is None:
            return {}
        return value

    @field_validator("params")
    @classmethod
    def _validate_and_sanitize_params(cls, value: dict[str, Any]) -> dict[str, Any]:
        return _sanitize_client_params(value)


class UploadBaseTemplateJsonRequest(BaseModel):
    """JSON base64 fallback payload for `POST /api/assets/base-templates/upload`."""

    brand_id: str = Field(..., min_length=1)
    item_type: str = Field(..., min_length=1)
    label: str = Field(default="")
    variant_tone: VariantTone = "neutral"
    filename: str = Field(default="upload.png")
    image_base64: str = Field(..., min_length=1)
    print_zone: PrintZoneSpec | None = None
    material_physics: str = Field(default="Studio-lit blank product photograph")


@router.post("/api/workflows/runs")
def start_workflow_run_endpoint(
    request: StartWorkflowRunRequest,
    stream: bool = Query(default=False, description="Enable live SSE streaming via query param"),
) -> Any:
    """Start any of the 8 unified Markedown workflows in synchronous JSON or live SSE streaming mode."""
    resolved_brand_path: str | None = None
    if request.brand_path:
        try:
            resolved_brand_path = str(resolve_safe_brand_path(request.brand_path))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="Brand file not found.") from exc

    try:
        safe_params = _sanitize_client_params(request.params)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    if request.stream or stream:
        event_queue: queue.Queue[tuple[str, dict[str, Any]] | object] = queue.Queue()
        sentinel = object()
        captured_run_id = ""

        def _on_event(evt: WorkflowEvent) -> None:
            nonlocal captured_run_id
            if evt.data and evt.data.get("run_id"):
                captured_run_id = str(evt.data["run_id"])

            if evt.event_type == "run_failed":
                stage_status = "failed"
            elif evt.event_type == "human_gate_paused":
                stage_status = "paused"
            elif evt.event_type == "run_started":
                stage_status = "running"
            else:
                stage_status = "completed"

            event_queue.put(
                (
                    "stage",
                    {
                        "run_id": captured_run_id or None,
                        "event_type": evt.event_type,
                        "stage": evt.stage,
                        "status": stage_status,
                        "message": evt.message,
                        "timestamp": evt.timestamp,
                        "data": _sanitize_nested_http_value(evt.data),
                    },
                )
            )

        def _worker() -> None:
            try:
                run = start_workflow_run(
                    request.pipeline_type,
                    brand_path=resolved_brand_path,
                    params=safe_params,
                    review_mode=request.review_mode,
                    max_revisions=request.max_revisions,
                    escalation_confidence_threshold=request.escalation_confidence_threshold,
                    on_event=_on_event,
                )
                run_dict = _sanitize_run_for_http(run)
                if run.status in _AWAITING_HUMAN_STATUSES:
                    last_message = (
                        run.events[-1].message
                        if run.events
                        else f"Workflow run '{run.run_id}' paused for human review."
                    )
                    event_queue.put(
                        (
                            "awaiting_human",
                            {
                                "run_id": run.run_id,
                                "status": run.status,
                                "stage": run.current_stage,
                                "message": last_message,
                                "run": run_dict,
                            },
                        )
                    )
                else:
                    event_queue.put(
                        (
                            "complete",
                            {
                                "run_id": run.run_id,
                                "status": run.status,
                                "run": run_dict,
                            },
                        )
                    )
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "Streaming workflow run failed for pipeline '%s': %s",
                    request.pipeline_type,
                    exc,
                )
                event_queue.put(("error", {"detail": _sanitize_sse_error(exc)}))
            finally:
                event_queue.put(sentinel)

        worker = threading.Thread(target=_worker, daemon=True)
        worker.start()

        def _event_stream() -> Iterator[str]:
            try:
                while True:
                    item = event_queue.get()
                    if item is sentinel:
                        break
                    event_type, payload = item  # type: ignore[misc]
                    yield format_sse_event(event_type, payload)
            finally:
                worker.join(timeout=1.0)

        return StreamingResponse(
            _event_stream(),
            media_type="text/event-stream",
            headers={"X-Accel-Buffering": "no"},
        )

    try:
        run = start_workflow_run(
            request.pipeline_type,
            brand_path=resolved_brand_path,
            params=safe_params,
            review_mode=request.review_mode,
            max_revisions=request.max_revisions,
            escalation_confidence_threshold=request.escalation_confidence_threshold,
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=404,
            detail="Requested brand or workflow resource not found.",
        ) from exc
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail="Invalid workflow run configuration.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=_sanitize_sse_error(exc)) from exc

    return {
        "status": run.status,
        "run": _sanitize_run_for_http(run),
    }


@router.get("/api/workflows/runs")
def list_workflow_runs_endpoint(
    brand_id: str | None = Query(default=None),
    pipeline_type: str | None = Query(default=None),
    status: str | None = Query(default=None),
    pending_only: bool = Query(default=False),
    limit: int = Query(default=30, ge=1, le=200),
) -> dict[str, Any]:
    """List durable workflow runs ordered most-recent first with ClickHouse fallback & summary metadata."""
    safe_brand = (
        _require_safe_slug(brand_id, "brand_id")
        if brand_id is not None and brand_id.strip()
        else None
    )
    clean_pipeline = pipeline_type.strip() if pipeline_type and pipeline_type.strip() else None
    clean_status = status.strip() if status and status.strip() else None

    runs, pending_count = _list_runs_with_clickhouse_fallback(
        brand_id=safe_brand,
        pipeline_type=clean_pipeline,
        status=clean_status,
        pending_only=pending_only,
        limit=limit,
    )
    sanitized_runs = [_sanitize_run_for_http(r) for r in runs]
    return {
        "count": len(sanitized_runs),
        "pending_count": pending_count,
        "runs": sanitized_runs,
        "summary": _summarize_runs(sanitized_runs, pending_count),
    }


@router.get("/api/workflows/runs/{run_id}")
def get_workflow_run_endpoint(run_id: str) -> dict[str, Any]:
    """Return a single persisted `WorkflowRunRecord` by `run_id` (local store with ClickHouse fallback)."""
    safe_run_id = _require_safe_slug(run_id, "run_id")
    run = get_run_store().get_run(safe_run_id)
    source = "local"
    if run is None:
        run = _find_run_in_clickhouse(safe_run_id)
        source = "clickhouse"
    if run is None:
        raise HTTPException(status_code=404, detail=f"Workflow run '{safe_run_id}' not found.")
    return {"run": _sanitize_run_for_http(run), "source": source}


def _sanitized_replay_stream(run_id: str) -> Iterator[str]:
    """Replay SSE frames for `run_id` while scrubbing any internal filesystem paths."""
    for frame in iter_workflow_events(run_id):
        event_name = ""
        data_lines: list[str] = []
        for line in frame.splitlines():
            if line.startswith("event:"):
                event_name = line[len("event:") :].strip()
            elif line.startswith("data:"):
                data_lines.append(line[len("data:") :].strip())
        if event_name and data_lines:
            try:
                parsed = json.loads("\n".join(data_lines))
                yield format_sse_event(event_name, _sanitize_nested_http_value(parsed))
                continue
            except ValueError:
                pass
        yield frame


def _sanitized_replay_stream_for_record(record: WorkflowRunRecord) -> Iterator[str]:
    """Replay SSE frames directly from a `WorkflowRunRecord` (used for ClickHouse-only fallback)."""
    for evt in record.events:
        payload = {
            "run_id": record.run_id,
            "pipeline_type": record.pipeline_type,
            "status": record.status,
            **evt.model_dump(mode="json"),
        }
        yield format_sse_event(evt.event_type, _sanitize_nested_http_value(payload))

    state_payload = {
        "run_id": record.run_id,
        "pipeline_type": record.pipeline_type,
        "brand_id": record.brand_id,
        "status": record.status,
        "current_stage": record.current_stage,
        "revision_count": record.revision_count,
        "preview_url": record.preview_url,
        "before_preview_url": record.before_preview_url,
        "compliance_score": _extract_compliance_score(record),
        "decision": record.decision.model_dump(mode="json") if record.decision else None,
        "error": record.error,
    }
    yield format_sse_event("state", _sanitize_nested_http_value(state_payload))


@router.get("/api/workflows/runs/{run_id}/stream")
def stream_workflow_run_events_endpoint(run_id: str) -> StreamingResponse:
    """Replay stored workflow events and current snapshot for `run_id` as an SSE stream."""
    safe_run_id = _require_safe_slug(run_id, "run_id")
    local_run = get_run_store().get_run(safe_run_id)
    if local_run is not None:
        stream_iter = _sanitized_replay_stream(safe_run_id)
    else:
        ch_run = _find_run_in_clickhouse(safe_run_id)
        if ch_run is None:
            raise HTTPException(status_code=404, detail=f"Workflow run '{safe_run_id}' not found.")
        stream_iter = _sanitized_replay_stream_for_record(ch_run)
    return StreamingResponse(
        stream_iter,
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no"},
    )


@router.post("/api/workflows/runs/{run_id}/respond")
def respond_workflow_run_endpoint(
    run_id: str,
    body: HumanResponseRequest,
) -> dict[str, Any]:
    """Resume a paused or escalated workflow run with a human review decision."""
    safe_run_id = _require_safe_slug(run_id, "run_id")

    cleaned_feedback = (body.feedback or "").replace("\x00", "").strip()
    if len(cleaned_feedback) > _MAX_WORKFLOW_FEEDBACK_CHARS:
        raise HTTPException(
            status_code=422,
            detail=f"feedback must be at most {_MAX_WORKFLOW_FEEDBACK_CHARS} characters.",
        )

    cleaned_targets: list[str] = []
    for raw_target in body.target_ids[:_MAX_TARGET_IDS]:
        target_str = str(raw_target or "").replace("\x00", "").strip()
        if not target_str:
            continue
        if ".." in target_str or "/" in target_str or "\\" in target_str or len(target_str) > 128:
            raise HTTPException(status_code=400, detail="Invalid target_ids entry.")
        cleaned_targets.append(target_str)

    cleaned_plan_edits: dict[str, Any] | None = None
    if body.plan_edits is not None:
        try:
            cleaned_plan_edits = _sanitize_client_params(body.plan_edits)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    cleaned_template_id: str | None = None
    if body.base_template_id is not None and body.base_template_id.strip():
        cleaned_template_id = _require_safe_slug(body.base_template_id, "base_template_id")

    cleaned_base_url: str | None = None
    if body.base_image_url is not None:
        stripped_url = body.base_image_url.strip()
        if "\x00" in body.base_image_url or ".." in body.base_image_url:
            raise HTTPException(status_code=400, detail="Invalid base_image_url.")
        if stripped_url:
            if (
                not stripped_url.startswith(("/outputs/", "/base-templates/"))
                or resolve_safe_asset_path(stripped_url) is None
            ):
                raise HTTPException(
                    status_code=400,
                    detail="Invalid base_image_url. Must reference an existing asset under /outputs/ or /base-templates/.",
                )
            cleaned_base_url = stripped_url

    sanitized_body = body.model_copy(
        update={
            "feedback": cleaned_feedback,
            "target_ids": cleaned_targets,
            "plan_edits": cleaned_plan_edits,
            "base_template_id": cleaned_template_id,
            "base_image_url": cleaned_base_url,
        }
    )

    try:
        run = resume_workflow_run(safe_run_id, sanitized_body)
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=404,
            detail=f"Workflow run '{safe_run_id}' not found.",
        ) from exc
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail="Invalid human response payload.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=_sanitize_sse_error(exc)) from exc

    return {
        "status": run.status,
        "run": _sanitize_run_for_http(run),
    }


@router.get("/api/assets/base-templates")
def list_base_templates_endpoint(
    brand_id: str | None = Query(default=None),
    item_type: str | None = Query(default=None),
) -> dict[str, Any]:
    """List curated studio blank base templates plus optional brand-specific custom uploads."""
    safe_brand = (
        _require_safe_slug(brand_id, "brand_id")
        if brand_id is not None and brand_id.strip()
        else None
    )
    safe_item_type = (
        _require_safe_slug(item_type, "item_type")
        if item_type is not None and item_type.strip()
        else None
    )
    templates = list_base_templates(item_type=safe_item_type, brand_id=safe_brand)
    return {
        "count": len(templates),
        "templates": [_sanitize_template_for_http(t) for t in templates],
    }


def _parse_multipart_upload(
    content_type: str,
    raw_body: bytes,
) -> tuple[str, str, str, VariantTone, bytes, str, PrintZoneSpec | None, str]:
    """Parse `multipart/form-data` using Python stdlib `email.parser.BytesParser` (no `python-multipart`)."""
    if "\r" in content_type or "\n" in content_type:
        raise HTTPException(status_code=400, detail="Invalid Content-Type header.")

    try:
        header_block = (
            f"Content-Type: {content_type}\r\n"
            "MIME-Version: 1.0\r\n"
            "\r\n"
        ).encode("latin-1")
    except UnicodeEncodeError as exc:
        raise HTTPException(status_code=400, detail="Invalid Content-Type encoding.") from exc

    message = BytesParser(policy=email_default_policy).parsebytes(header_block + raw_body)
    if not message.is_multipart():
        raise HTTPException(status_code=400, detail="Malformed multipart/form-data payload.")

    fields: dict[str, str] = {}
    file_bytes: bytes | None = None
    filename = "upload.png"

    for part in message.iter_parts():
        field_name = part.get_param("name", header="content-disposition")
        if not field_name:
            continue
        payload = part.get_payload(decode=True)
        part_bytes = payload if isinstance(payload, bytes) else b""
        part_filename = part.get_filename()

        if field_name == "file" or (part_filename and file_bytes is None):
            file_bytes = part_bytes
            if part_filename:
                filename = str(part_filename)
        else:
            fields[str(field_name)] = part_bytes.decode("utf-8", errors="replace").strip()

    brand_id = fields.get("brand_id", "").strip()
    item_type = fields.get("item_type", "").strip()
    label = fields.get("label", "").strip()
    variant_tone_raw = (fields.get("variant_tone", "neutral") or "neutral").strip().lower()
    material_physics = (
        fields.get("material_physics", "").strip() or "Studio-lit blank product photograph"
    )
    print_zone_raw = fields.get("print_zone", "").strip()

    if not brand_id:
        raise HTTPException(status_code=400, detail="Missing required form field 'brand_id'.")
    if not item_type:
        raise HTTPException(status_code=400, detail="Missing required form field 'item_type'.")
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Missing uploaded image 'file'.")
    if variant_tone_raw not in _VALID_VARIANT_TONES:
        raise HTTPException(
            status_code=400,
            detail="Invalid variant_tone. Expected 'light', 'dark', or 'neutral'.",
        )
    variant_tone: VariantTone = variant_tone_raw  # type: ignore[assignment]

    print_zone: PrintZoneSpec | None = None
    if print_zone_raw:
        try:
            print_zone = PrintZoneSpec.model_validate(json.loads(print_zone_raw))
        except (ValueError, ValidationError) as exc:
            raise HTTPException(status_code=400, detail=f"Invalid print_zone JSON: {exc}") from exc

    return (
        brand_id,
        item_type,
        label,
        variant_tone,
        file_bytes,
        filename,
        print_zone,
        material_physics,
    )


def _parse_json_base64_upload(
    raw_body: bytes,
) -> tuple[str, str, str, VariantTone, bytes, str, PrintZoneSpec | None, str]:
    """Parse JSON base64 upload fallback `{ brand_id, item_type, label, variant_tone, filename, image_base64, print_zone }`."""
    try:
        raw_payload = json.loads(raw_body.decode("utf-8"))
        parsed = UploadBaseTemplateJsonRequest.model_validate(raw_payload)
    except (UnicodeDecodeError, ValueError, ValidationError) as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid JSON base template upload payload: {exc}",
        ) from exc

    b64_payload = parsed.image_base64.strip()
    if "," in b64_payload and b64_payload.lower().startswith("data:"):
        b64_payload = b64_payload.split(",", 1)[1].strip()
    try:
        image_bytes = base64.b64decode(b64_payload, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 image_base64 data.") from exc

    return (
        parsed.brand_id,
        parsed.item_type,
        parsed.label,
        parsed.variant_tone,
        image_bytes,
        parsed.filename,
        parsed.print_zone,
        parsed.material_physics,
    )


@router.post("/api/assets/base-templates/upload")
async def upload_base_template_endpoint(request: Request) -> dict[str, Any]:
    """Upload a custom blank product/device template via stdlib `multipart/form-data` or JSON base64."""
    content_length_raw = request.headers.get("content-length")
    if content_length_raw is not None:
        try:
            if int(content_length_raw) > _MAX_UPLOAD_BODY_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail="Upload payload exceeds maximum allowed size (12 MB).",
                )
        except ValueError:
            pass

    raw_body = await request.body()
    if len(raw_body) > _MAX_UPLOAD_BODY_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Upload payload exceeds maximum allowed size (12 MB).",
        )

    content_type = (request.headers.get("content-type") or "").strip()
    content_type_low = content_type.lower()

    if "multipart/form-data" in content_type_low:
        (
            brand_id,
            item_type,
            label,
            variant_tone,
            image_bytes,
            filename,
            print_zone,
            material_physics,
        ) = _parse_multipart_upload(content_type, raw_body)
    elif "application/json" in content_type_low:
        (
            brand_id,
            item_type,
            label,
            variant_tone,
            image_bytes,
            filename,
            print_zone,
            material_physics,
        ) = _parse_json_base64_upload(raw_body)
    else:
        raise HTTPException(
            status_code=400,
            detail="Unsupported Content-Type. Send multipart/form-data or application/json.",
        )

    try:
        entry = save_custom_base_template(
            brand_id=brand_id,
            item_type=item_type,
            label=label,
            image_bytes=image_bytes,
            filename=filename,
            variant_tone=variant_tone,
            print_zone=print_zone,
            material_physics=material_physics,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "status": "uploaded",
        "template": _sanitize_template_for_http(entry),
    }
