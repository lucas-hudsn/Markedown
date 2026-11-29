"""Unified LangGraph Workflow Orchestration Engine (`src/workflows/engine.py`).

Unifies all 8 Markedown product generation pipelines behind a single, durable,
human-in-the-loop LangGraph `StateGraph`:

    START
      -> load_context
      -> [plan_artifact | resume: generate_draft | targeted_repair | finalize_and_learn]
      -> [human_plan_gate (staged_checkpoints) -> END | generate_draft]
      -> deterministic_gate
      -> multimodal_and_appeal_gate
      -> gemini_decision_gate
      -> [targeted_repair -> deterministic_gate (bounded loop)
          | human_review_gate -> END
          | finalize_and_learn -> END]

Every stage transition persists atomically to `WorkflowRunStore` (SQLite + JSON) and
invokes optional `on_event` callbacks so SSE endpoints can stream live progress without
blocking on completion.
"""

from __future__ import annotations

import importlib
import json
import logging
import os
import re
import tempfile
import uuid
from abc import ABC, abstractmethod
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, TypedDict

from src import security as _security
from src.context.brand_store import DEFAULT_BRAND_PATH, load_brand
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_audit import (
    BrandFeedbackSignalRequest,
    record_brand_feedback_signal,
)
from src.design_tools.brand_context import (
    BrandDesignContext,
    build_brand_design_context,
)
from src.models.brand import BrandMaster
from src.security import resolve_safe_brand_path
from src.workflows.decision_model import run_gemini_decision_gate
from src.workflows.run_store import WorkflowRunStore, get_run_store
from src.workflows.schemas import (
    HumanFeedbackEntry,
    HumanResponseRequest,
    PipelineDecisionVerdict,
    PipelineType,
    ReviewMode,
    RunStatus,
    TargetedRepairDirective,
    ValidationBundle,
    WorkflowEvent,
    WorkflowRunRecord,
)

logger = logging.getLogger(__name__)

_PIPELINE_TO_FEEDBACK_ARTIFACT_TYPE: dict[
    PipelineType,
    Literal["presentation", "document", "collateral", "landing_page", "merch", "visual"],
] = {
    "presentation": "presentation",
    "merch_pack": "merch",
    "business_document": "document",
    "sales_collateral": "collateral",
    "landing_page": "landing_page",
    "brand_svg": "visual",
    "visual_asset": "visual",
    "motion_reel": "visual",
}

_RESUMABLE_STATUSES: frozenset[RunStatus] = frozenset(
    {
        "awaiting_plan_approval",
        "awaiting_final_approval",
        "escalated_to_human",
    }
)

_FORBIDDEN_OUTPUT_PATH_PARTS: frozenset[str] = frozenset(
    {".git", ".ssh", ".aws", ".gnupg"}
)
_HOST_UNIX_PATH_RE = re.compile(
    r"(?<![A-Za-z0-9_:/])/(?:Users|home|root|private|var|tmp|etc|opt|usr|srv|mnt|Library|System|Volumes|Applications)(?:/[^\s'\"`)\]},;:]+)*"
)
_HOST_WIN_PATH_RE = re.compile(r"[A-Za-z]:\\[^\s'\"`)\]},;]+")


def _validate_workflow_output_dir(raw_output_dir: Any) -> str | None:
    """Validate optional `params['output_dir']` strictly inside allowed output roots."""
    if raw_output_dir is None:
        return None
    if not isinstance(raw_output_dir, (str, Path)):
        raise ValueError("Invalid output_dir: must be a filesystem path string.")  # noqa: TRY004

    cleaned = str(raw_output_dir).strip()
    if not cleaned:
        return None
    if "\x00" in cleaned:
        raise ValueError("Invalid output_dir: null byte is not permitted.")

    candidate = Path(cleaned)
    if not candidate.is_absolute():
        resolved = (_security.PROJECT_ROOT / candidate).resolve()
    else:
        resolved = candidate.resolve()

    if any(part.lower() in _FORBIDDEN_OUTPUT_PATH_PARTS for part in resolved.parts):
        raise ValueError("Invalid output_dir: access to restricted directories is forbidden.")

    allowed_roots: list[Path] = [_security.DEFAULT_OUTPUT_DIR.resolve()]
    if "PYTEST_CURRENT_TEST" in os.environ:
        allowed_roots.append(Path(tempfile.gettempdir()).resolve())

    if not any(resolved.is_relative_to(root) for root in allowed_roots):
        raise ValueError("Invalid output_dir: path must resolve inside the allowed outputs directory.")

    return str(resolved)


def _sanitize_workflow_params(params: dict[str, Any] | None) -> dict[str, Any]:
    """Validate and clean caller `params` before persisting on `WorkflowRunRecord`."""
    cleaned = dict(params or {})
    cleaned.pop("_resolved_brand_path", None)
    if "output_dir" in cleaned:
        validated_dir = _validate_workflow_output_dir(cleaned["output_dir"])
        if validated_dir is None:
            cleaned.pop("output_dir", None)
        else:
            cleaned["output_dir"] = validated_dir
    return cleaned


def _build_adapter_params(state: UnifiedWorkflowState) -> dict[str, Any]:
    """Build internal adapter params with `_resolved_brand_path` without mutating persisted `record.params`."""
    adapter_params = dict(state.get("params") or {})
    brand_path = state.get("brand_path")
    if isinstance(brand_path, str) and brand_path.strip():
        adapter_params["_resolved_brand_path"] = brand_path
    return adapter_params


def _sanitize_error_message(exc: Exception) -> str:
    """Redact raw host filesystem paths from uncaught exception messages stored on `record.error`."""
    raw_msg = f"{type(exc).__name__}: {exc}"
    sanitized = _HOST_UNIX_PATH_RE.sub("<redacted-path>", raw_msg)
    sanitized = _HOST_WIN_PATH_RE.sub("<redacted-path>", sanitized)
    for root in (
        _security.DEFAULT_OUTPUT_DIR,
        _security.PROJECT_ROOT,
        _security.REPO_ROOT,
        Path.home(),
    ):
        try:
            root_str = str(root.resolve())
        except OSError:
            continue
        if root_str and root_str != "/":
            sanitized = sanitized.replace(root_str, "<redacted-path>")
    sanitized = re.sub(r"\s+", " ", sanitized).strip()
    return sanitized[:500]


def _utc_now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def _make_event(
    event_type: str,
    stage: str,
    message: str,
    data: dict[str, Any] | None = None,
) -> WorkflowEvent:
    return WorkflowEvent(
        timestamp=_utc_now_iso(),
        event_type=event_type,
        stage=stage,
        message=message,
        data=data or {},
    )


def format_sse_event(event_type: str, data: dict[str, Any]) -> str:
    """Format an event dictionary as a standard Server-Sent Events (`text/event-stream`) frame."""
    return f"event: {event_type}\ndata: {json.dumps(data)}\n\n"


def _deep_merge_dicts(base: dict[str, Any], updates: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base)
    for key, value in updates.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge_dicts(merged[key], value)
        else:
            merged[key] = value
    return merged


# ---------------------------------------------------------------------------
# 1. Pipeline Adapter Interface & Registry
# ---------------------------------------------------------------------------


class PipelineAdapter(ABC):
    """Contract implemented by each of Markedown's 8 product generation pipelines."""

    pipeline_type: PipelineType
    default_rule_category: Literal["presentation", "visual", "document", "copywriting"] = (
        "presentation"
    )

    @abstractmethod
    def plan(self, ctx: BrandDesignContext, params: dict[str, Any]) -> dict[str, Any]:
        """Produce a structured plan payload (outline, spec, item list, or shot plan)."""

    @abstractmethod
    def generate(
        self,
        ctx: BrandDesignContext,
        plan: dict[str, Any],
        params: dict[str, Any],
    ) -> dict[str, Any]:
        """Execute initial draft generation grounded in `ctx` and `plan`."""

    @abstractmethod
    def deterministic_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        params: dict[str, Any],
    ) -> ValidationBundle:
        """Run fast deterministic checks (DESIGN.md, Sebastian DTCG, firewall, commercial math, pixels)."""

    @abstractmethod
    def multimodal_and_appeal_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        validation: ValidationBundle,
        params: dict[str, Any],
    ) -> ValidationBundle:
        """Enrich `validation` with multimodal Gemini Vision QA and/or Market Appeal evaluation."""

    @abstractmethod
    def targeted_repair(
        self,
        ctx: BrandDesignContext,
        plan: dict[str, Any],
        draft: dict[str, Any],
        directives: list[TargetedRepairDirective],
        human_feedback: str,
        params: dict[str, Any],
    ) -> dict[str, Any]:
        """Apply scoped repairs targeting specific elements/items flagged by gates or humans."""

    @abstractmethod
    def finalize(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        verdict: PipelineDecisionVerdict | None,
        human_history: list[HumanFeedbackEntry],
        params: dict[str, Any],
    ) -> dict[str, Any]:
        """Finalize approved output payload (render/package final receipts & metadata)."""

    def extract_preview_urls(self, draft: dict[str, Any]) -> tuple[str | None, str | None]:
        """Optional helper extracting `(preview_url, before_preview_url)` from a draft payload."""
        preview = (
            draft.get("preview_url")
            or draft.get("html_preview_url")
            or draft.get("html_url")
            or draft.get("asset_url")
            or draft.get("svg_url")
            or draft.get("mockup_url")
        )
        before = draft.get("before_preview_url") or draft.get("base_image_url")
        return (
            str(preview) if isinstance(preview, str) and preview else None,
            str(before) if isinstance(before, str) and before else None,
        )


PIPELINE_ADAPTERS: dict[PipelineType, PipelineAdapter] = {}


def register_adapter(adapter: PipelineAdapter) -> PipelineAdapter:
    """Register a concrete `PipelineAdapter` by its `pipeline_type`."""
    PIPELINE_ADAPTERS[adapter.pipeline_type] = adapter
    return adapter


def get_adapter(pipeline_type: PipelineType) -> PipelineAdapter:
    """Retrieve a registered `PipelineAdapter`, lazily importing `src.workflows.adapters` if present."""
    if pipeline_type not in PIPELINE_ADAPTERS:
        try:
            importlib.import_module("src.workflows.adapters")
        except ImportError:
            pass
    adapter = PIPELINE_ADAPTERS.get(pipeline_type)
    if adapter is None:
        raise ValueError(f"No pipeline adapter registered for pipeline_type='{pipeline_type}'.")
    return adapter


# ---------------------------------------------------------------------------
# 2. Unified LangGraph StateGraph Definition (+ Offline Fallback Graph)
# ---------------------------------------------------------------------------


class UnifiedWorkflowState(TypedDict, total=False):
    run_id: str
    pipeline_type: PipelineType
    brand_path: str
    brand: BrandMaster
    ctx: BrandDesignContext
    params: dict[str, Any]
    review_mode: ReviewMode
    max_revisions: int
    escalation_confidence_threshold: float
    revision_count: int
    status: RunStatus
    current_stage: str
    resume_from: str | None
    plan_payload: dict[str, Any]
    draft_payload: dict[str, Any]
    validation: ValidationBundle | None
    decision: PipelineDecisionVerdict | None
    final_payload: dict[str, Any]
    preview_url: str | None
    before_preview_url: str | None
    pending_human_feedback: str
    pending_directives: list[TargetedRepairDirective]
    human_feedback_history: list[HumanFeedbackEntry]
    events: list[WorkflowEvent]
    error: str | None
    paused: bool


class _FallbackDrawableWorkflowGraph:
    """Mermaid-capable graph descriptor for environments without `langgraph`."""

    def __init__(
        self,
        nodes: dict[str, Callable[[UnifiedWorkflowState], dict[str, Any]]],
        edges: dict[str, str],
        conditional_edges: dict[
            str, tuple[Callable[[UnifiedWorkflowState], str], dict[str, str]]
        ],
        entry_point: str,
    ) -> None:
        self.nodes = nodes
        self.edges = edges
        self.conditional_edges = conditional_edges
        self.entry_point = entry_point

    def draw_mermaid(self) -> str:
        lines = ["graph TD;", "\t__start__([__start__])"]
        for node_name in self.nodes:
            lines.append(f"\t{node_name}({node_name})")
        lines.append("\t__end__([__end__])")
        lines.append(f"\t__start__ --> {self.entry_point};")
        for src, dst in self.edges.items():
            lines.append(f"\t{src} --> {dst};")
        for src, (_, mapping) in self.conditional_edges.items():
            for label, dst in mapping.items():
                lines.append(f"\t{src} -. {label} .-> {dst};")
        return "\n".join(lines) + "\n"


class _CompiledFallbackWorkflowGraph:
    """Lightweight LangGraph-compatible compiled state machine for offline fallback."""

    def __init__(
        self,
        nodes: dict[str, Callable[[UnifiedWorkflowState], dict[str, Any]]],
        edges: dict[str, str],
        conditional_edges: dict[
            str, tuple[Callable[[UnifiedWorkflowState], str], dict[str, str]]
        ],
        entry_point: str,
    ) -> None:
        self.nodes = nodes
        self.edges = edges
        self.conditional_edges = conditional_edges
        self.entry_point = entry_point

    def get_graph(self, xray: bool = False) -> _FallbackDrawableWorkflowGraph:
        return _FallbackDrawableWorkflowGraph(
            nodes=self.nodes,
            edges=self.edges,
            conditional_edges=self.conditional_edges,
            entry_point=self.entry_point,
        )

    def stream(
        self,
        initial_state: UnifiedWorkflowState,
        config: dict[str, Any] | None = None,
    ) -> Iterator[dict[str, dict[str, Any]]]:
        limit = int((config or {}).get("recursion_limit", 40))
        state: UnifiedWorkflowState = dict(initial_state)  # type: ignore[assignment]
        current: str | None = self.entry_point
        steps = 0

        while current and current != "__end__":
            steps += 1
            if steps > limit:
                raise RuntimeError(f"Workflow exceeded recursion limit ({limit}).")
            updates = self.nodes[current](state)
            state.update(updates)  # type: ignore[typeddict-item]
            yield {current: updates}

            if current in self.conditional_edges:
                router_fn, mapping = self.conditional_edges[current]
                route_key = router_fn(state)
                current = mapping.get(route_key, route_key)
            else:
                current = self.edges.get(current, "__end__")

    def invoke(
        self,
        initial_state: UnifiedWorkflowState,
        config: dict[str, Any] | None = None,
    ) -> UnifiedWorkflowState:
        state: UnifiedWorkflowState = dict(initial_state)  # type: ignore[assignment]
        for step_output in self.stream(initial_state, config=config):
            for updates in step_output.values():
                state.update(updates)  # type: ignore[typeddict-item]
        return state


def build_unified_workflow_graph(adapter: PipelineAdapter) -> Any:
    """Build and compile the unified LangGraph `StateGraph` bound to `adapter`."""

    def load_context_node(state: UnifiedWorkflowState) -> dict[str, Any]:
        brand_path = state["brand_path"]
        params = dict(state.get("params") or {})
        brand = load_brand(brand_path)
        doc_type = str(params.get("doc_type") or adapter.pipeline_type)
        query = str(params.get("prompt") or params.get("topic") or adapter.pipeline_type)
        ctx = build_brand_design_context(
            brand,
            brand_path=brand_path,
            doc_type=doc_type,
            query=query,
        )
        events = list(state.get("events") or [])
        events.append(
            _make_event(
                "stage_completed",
                "load_context",
                f"Loaded brand context for {brand.identity.name} ({brand.brand_id}) "
                f"with {len(ctx.token_bundle.tokens)} DTCG tokens.",
                {
                    "brand_id": brand.brand_id,
                    "brand_name": brand.identity.name,
                    "style_archetype": ctx.style_archetype,
                    "resume_from": state.get("resume_from"),
                },
            )
        )
        return {
            "brand": brand,
            "ctx": ctx,
            "status": "running",
            "current_stage": "load_context",
            "events": events,
        }

    def route_after_load_context(state: UnifiedWorkflowState) -> str:
        resume_from = state.get("resume_from")
        if resume_from in {"generate_draft", "targeted_repair", "finalize_and_learn"}:
            return resume_from
        return "plan_artifact"

    def plan_artifact_node(state: UnifiedWorkflowState) -> dict[str, Any]:
        ctx = state["ctx"]
        adapter_params = _build_adapter_params(state)
        plan_payload = adapter.plan(ctx, adapter_params)
        events = list(state.get("events") or [])
        events.append(
            _make_event(
                "stage_completed",
                "plan_artifact",
                f"Generated structured plan for '{adapter.pipeline_type}'.",
                {"plan_keys": sorted(plan_payload.keys())},
            )
        )
        return {
            "plan_payload": plan_payload,
            "current_stage": "plan_artifact",
            "events": events,
        }

    def route_after_plan(state: UnifiedWorkflowState) -> str:
        if state.get("review_mode") == "staged_checkpoints":
            return "human_plan_gate"
        return "generate_draft"

    def human_plan_gate_node(state: UnifiedWorkflowState) -> dict[str, Any]:
        events = list(state.get("events") or [])
        events.append(
            _make_event(
                "human_gate_paused",
                "human_plan_gate",
                f"Paused '{adapter.pipeline_type}' run for human plan review before generation.",
                {"status": "awaiting_plan_approval"},
            )
        )
        return {
            "status": "awaiting_plan_approval",
            "current_stage": "human_plan_gate",
            "paused": True,
            "events": events,
        }

    def generate_draft_node(state: UnifiedWorkflowState) -> dict[str, Any]:
        ctx = state["ctx"]
        plan_payload = dict(state.get("plan_payload") or {})
        adapter_params = _build_adapter_params(state)
        draft_payload = adapter.generate(ctx, plan_payload, adapter_params)
        preview_url, before_preview_url = adapter.extract_preview_urls(draft_payload)
        existing_before = state.get("before_preview_url")
        resolved_before = before_preview_url or existing_before
        events = list(state.get("events") or [])
        events.append(
            _make_event(
                "stage_completed",
                "generate_draft",
                f"Generated initial '{adapter.pipeline_type}' draft artifact.",
                {
                    "preview_url": preview_url,
                    "before_preview_url": resolved_before,
                    "draft_keys": sorted(draft_payload.keys()),
                },
            )
        )
        return {
            "draft_payload": draft_payload,
            "preview_url": preview_url,
            "before_preview_url": resolved_before,
            "current_stage": "generate_draft",
            "resume_from": None,
            "events": events,
        }

    def deterministic_gate_node(state: UnifiedWorkflowState) -> dict[str, Any]:
        ctx = state["ctx"]
        draft_payload = dict(state.get("draft_payload") or {})
        adapter_params = _build_adapter_params(state)
        validation = adapter.deterministic_validate(ctx, draft_payload, adapter_params)
        events = list(state.get("events") or [])
        events.append(
            _make_event(
                "validation_completed",
                "deterministic_gate",
                (
                    f"Deterministic gate scored {validation.deterministic_score}/100 "
                    f"(blocking={validation.blocking_count}, warnings={validation.warning_count})."
                ),
                {
                    "deterministic_score": validation.deterministic_score,
                    "design_md_passed": validation.design_md_passed,
                    "sebastian_rules_passed": validation.sebastian_rules_passed,
                    "firewall_passed": validation.firewall_passed,
                    "commercial_math_passed": validation.commercial_math_passed,
                    "pixel_audit_passed": validation.pixel_audit_passed,
                    "blocking_count": validation.blocking_count,
                    "warning_count": validation.warning_count,
                },
            )
        )
        return {
            "validation": validation,
            "current_stage": "deterministic_gate",
            "events": events,
        }

    def multimodal_and_appeal_gate_node(state: UnifiedWorkflowState) -> dict[str, Any]:
        ctx = state["ctx"]
        draft_payload = dict(state.get("draft_payload") or {})
        adapter_params = _build_adapter_params(state)
        base_validation = state.get("validation") or ValidationBundle()
        validation = adapter.multimodal_and_appeal_validate(
            ctx, draft_payload, base_validation, adapter_params
        )
        events = list(state.get("events") or [])
        events.append(
            _make_event(
                "validation_completed",
                "multimodal_and_appeal_gate",
                (
                    f"Multimodal & appeal gate complete "
                    f"(vision={validation.vision_score}, appeal={validation.market_appeal_score})."
                ),
                {
                    "vision_score": validation.vision_score,
                    "vision_mode": validation.vision_mode,
                    "vision_passed": validation.vision_passed,
                    "market_appeal_score": validation.market_appeal_score,
                    "market_appeal_passed": validation.market_appeal_passed,
                },
            )
        )
        return {
            "validation": validation,
            "current_stage": "multimodal_and_appeal_gate",
            "events": events,
        }

    def gemini_decision_gate_node(state: UnifiedWorkflowState) -> dict[str, Any]:
        brand = state["brand"]
        params = dict(state.get("params") or {})
        validation = state.get("validation") or ValidationBundle()
        revision_count = int(state.get("revision_count", 0))
        max_revisions = int(state.get("max_revisions", 2))
        threshold = float(state.get("escalation_confidence_threshold", 0.78))
        draft_payload = dict(state.get("draft_payload") or {})
        summary_str = str(
            draft_payload.get("summary")
            or draft_payload.get("title")
            or params.get("prompt")
            or adapter.pipeline_type
        )[:300]

        decision = run_gemini_decision_gate(
            brand,
            pipeline_type=adapter.pipeline_type,
            validation=validation,
            revision_count=revision_count,
            max_revisions=max_revisions,
            escalation_confidence_threshold=threshold,
            artifact_summary=summary_str,
            human_feedback_history=list(state.get("human_feedback_history") or []),
            auto_escalate_on_uncertainty=bool(
                params.get("auto_escalate_on_uncertainty", True)
            ),
            model_override=params.get("decision_model_override"),
        )
        events = list(state.get("events") or [])
        events.append(
            _make_event(
                "decision_rendered",
                "gemini_decision_gate",
                (
                    f"Decision router verdict: {decision.verdict} "
                    f"(score={decision.composite_score}/100, confidence={decision.confidence:.2f}, "
                    f"mode={decision.evaluation_mode})."
                ),
                {
                    "verdict": decision.verdict,
                    "confidence": decision.confidence,
                    "composite_score": decision.composite_score,
                    "decision_model": decision.decision_model,
                    "evaluation_mode": decision.evaluation_mode,
                    "escalation_reason": decision.escalation_reason,
                    "directives_count": len(decision.directives),
                },
            )
        )
        return {
            "decision": decision,
            "current_stage": "gemini_decision_gate",
            "events": events,
        }

    def route_after_decision(state: UnifiedWorkflowState) -> str:
        decision = state.get("decision")
        revision_count = int(state.get("revision_count", 0))
        max_revisions = int(state.get("max_revisions", 2))
        review_mode = state.get("review_mode", "autonomous")

        if decision is None:
            return "human_review_gate"
        if decision.verdict == "AUTO_REVISE" and revision_count < max_revisions:
            return "targeted_repair"
        if decision.verdict in {"ESCALATE_TO_HUMAN", "REJECT", "AUTO_REVISE"}:
            return "human_review_gate"
        # Verdict == APPROVE
        if review_mode in {"final_approval", "staged_checkpoints"}:
            return "human_review_gate"
        return "finalize_and_learn"

    def targeted_repair_node(state: UnifiedWorkflowState) -> dict[str, Any]:
        ctx = state["ctx"]
        plan_payload = dict(state.get("plan_payload") or {})
        draft_payload = dict(state.get("draft_payload") or {})
        adapter_params = _build_adapter_params(state)
        decision = state.get("decision")

        pending_dirs = list(state.get("pending_directives") or [])
        directives = (
            pending_dirs
            if pending_dirs
            else (list(decision.directives) if decision is not None else [])
        )
        human_feedback = str(state.get("pending_human_feedback") or "")

        repaired_draft = adapter.targeted_repair(
            ctx,
            plan_payload,
            draft_payload,
            directives,
            human_feedback,
            adapter_params,
        )
        new_preview, new_before = adapter.extract_preview_urls(repaired_draft)
        prev_preview = state.get("preview_url")
        prev_before = state.get("before_preview_url")
        resolved_before = new_before or prev_before or (
            prev_preview if prev_preview and prev_preview != new_preview else None
        )
        new_rev = int(state.get("revision_count", 0)) + 1

        events = list(state.get("events") or [])
        events.append(
            _make_event(
                "repair_completed",
                "targeted_repair",
                (
                    f"Completed targeted repair pass #{new_rev} applying "
                    f"{len(directives)} directive(s)."
                ),
                {
                    "revision_count": new_rev,
                    "directives_applied": [d.target_id for d in directives],
                    "preview_url": new_preview or prev_preview,
                    "before_preview_url": resolved_before,
                },
            )
        )
        return {
            "draft_payload": repaired_draft,
            "preview_url": new_preview or prev_preview,
            "before_preview_url": resolved_before,
            "revision_count": new_rev,
            "pending_human_feedback": "",
            "pending_directives": [],
            "resume_from": None,
            "current_stage": "targeted_repair",
            "events": events,
        }

    def human_review_gate_node(state: UnifiedWorkflowState) -> dict[str, Any]:
        decision = state.get("decision")
        if decision is not None and decision.verdict == "REJECT":
            target_status: RunStatus = "rejected"
            msg = f"Workflow rejected by decision router: {decision.rationale}"
        elif decision is not None and decision.verdict == "APPROVE":
            target_status = "awaiting_final_approval"
            msg = (
                f"Artifact passed quality gates ({decision.composite_score}/100) and is "
                "awaiting human final approval."
            )
        else:
            target_status = "escalated_to_human"
            reason = (
                decision.escalation_reason
                if decision and decision.escalation_reason
                else "Quality or confidence threshold requires human review."
            )
            msg = f"Escalated '{adapter.pipeline_type}' run to human reviewer: {reason}"

        events = list(state.get("events") or [])
        events.append(
            _make_event(
                "human_gate_paused" if target_status != "rejected" else "run_rejected",
                "human_review_gate",
                msg,
                {
                    "status": target_status,
                    "verdict": decision.verdict if decision else None,
                    "escalation_reason": decision.escalation_reason if decision else None,
                },
            )
        )
        return {
            "status": target_status,
            "current_stage": "human_review_gate",
            "paused": target_status != "rejected",
            "events": events,
        }

    def finalize_and_learn_node(state: UnifiedWorkflowState) -> dict[str, Any]:
        ctx = state["ctx"]
        brand = state["brand"]
        draft_payload = dict(state.get("draft_payload") or {})
        adapter_params = _build_adapter_params(state)
        decision = state.get("decision")
        human_history = list(state.get("human_feedback_history") or [])

        final_payload = adapter.finalize(
            ctx, draft_payload, decision, human_history, adapter_params
        )
        final_preview, final_before = adapter.extract_preview_urls(final_payload)
        resolved_preview = final_preview or state.get("preview_url")
        resolved_before = final_before or state.get("before_preview_url")

        # Sync finalized artifact summary into Qontext shared brand memory
        qontext_receipt: dict[str, Any] = {}
        try:
            score_txt = f"{decision.composite_score}/100" if decision else "human-approved"
            qontext_receipt = record_artifact_memory(
                brand_id=brand.brand_id,
                artifact_type=adapter.pipeline_type,
                summary=(
                    f"Approved '{adapter.pipeline_type}' run {state['run_id']} for "
                    f"{brand.identity.name} (score={score_txt}, revisions={state.get('revision_count', 0)})."
                ),
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Qontext memory sync skipped during workflow finalization: %s", exc)

        if qontext_receipt and "qontext_receipt" not in final_payload:
            final_payload = {**final_payload, "qontext_receipt": qontext_receipt}

        events = list(state.get("events") or [])
        events.append(
            _make_event(
                "run_approved",
                "finalize_and_learn",
                f"Finalized and approved '{adapter.pipeline_type}' run '{state['run_id']}'.",
                {
                    "preview_url": resolved_preview,
                    "qontext_synced": bool(qontext_receipt),
                },
            )
        )
        return {
            "final_payload": final_payload,
            "preview_url": resolved_preview,
            "before_preview_url": resolved_before,
            "status": "approved",
            "current_stage": "finalize_and_learn",
            "paused": False,
            "resume_from": None,
            "events": events,
        }

    try:
        from langgraph.graph import END, START, StateGraph  # type: ignore

        workflow = StateGraph(UnifiedWorkflowState)
        workflow.add_node("load_context", load_context_node)
        workflow.add_node("plan_artifact", plan_artifact_node)
        workflow.add_node("human_plan_gate", human_plan_gate_node)
        workflow.add_node("generate_draft", generate_draft_node)
        workflow.add_node("deterministic_gate", deterministic_gate_node)
        workflow.add_node("multimodal_and_appeal_gate", multimodal_and_appeal_gate_node)
        workflow.add_node("gemini_decision_gate", gemini_decision_gate_node)
        workflow.add_node("targeted_repair", targeted_repair_node)
        workflow.add_node("human_review_gate", human_review_gate_node)
        workflow.add_node("finalize_and_learn", finalize_and_learn_node)

        workflow.add_edge(START, "load_context")
        workflow.add_conditional_edges(
            "load_context",
            route_after_load_context,
            {
                "plan_artifact": "plan_artifact",
                "generate_draft": "generate_draft",
                "targeted_repair": "targeted_repair",
                "finalize_and_learn": "finalize_and_learn",
            },
        )
        workflow.add_conditional_edges(
            "plan_artifact",
            route_after_plan,
            {
                "human_plan_gate": "human_plan_gate",
                "generate_draft": "generate_draft",
            },
        )
        workflow.add_edge("human_plan_gate", END)
        workflow.add_edge("generate_draft", "deterministic_gate")
        workflow.add_edge("deterministic_gate", "multimodal_and_appeal_gate")
        workflow.add_edge("multimodal_and_appeal_gate", "gemini_decision_gate")
        workflow.add_conditional_edges(
            "gemini_decision_gate",
            route_after_decision,
            {
                "targeted_repair": "targeted_repair",
                "human_review_gate": "human_review_gate",
                "finalize_and_learn": "finalize_and_learn",
            },
        )
        workflow.add_edge("targeted_repair", "deterministic_gate")
        workflow.add_edge("human_review_gate", END)
        workflow.add_edge("finalize_and_learn", END)
        return workflow.compile()
    except ImportError:
        nodes = {
            "load_context": load_context_node,
            "plan_artifact": plan_artifact_node,
            "human_plan_gate": human_plan_gate_node,
            "generate_draft": generate_draft_node,
            "deterministic_gate": deterministic_gate_node,
            "multimodal_and_appeal_gate": multimodal_and_appeal_gate_node,
            "gemini_decision_gate": gemini_decision_gate_node,
            "targeted_repair": targeted_repair_node,
            "human_review_gate": human_review_gate_node,
            "finalize_and_learn": finalize_and_learn_node,
        }
        edges = {
            "human_plan_gate": "__end__",
            "generate_draft": "deterministic_gate",
            "deterministic_gate": "multimodal_and_appeal_gate",
            "multimodal_and_appeal_gate": "gemini_decision_gate",
            "targeted_repair": "deterministic_gate",
            "human_review_gate": "__end__",
            "finalize_and_learn": "__end__",
        }
        conditional_edges = {
            "load_context": (
                route_after_load_context,
                {
                    "plan_artifact": "plan_artifact",
                    "generate_draft": "generate_draft",
                    "targeted_repair": "targeted_repair",
                    "finalize_and_learn": "finalize_and_learn",
                },
            ),
            "plan_artifact": (
                route_after_plan,
                {
                    "human_plan_gate": "human_plan_gate",
                    "generate_draft": "generate_draft",
                },
            ),
            "gemini_decision_gate": (
                route_after_decision,
                {
                    "targeted_repair": "targeted_repair",
                    "human_review_gate": "human_review_gate",
                    "finalize_and_learn": "finalize_and_learn",
                },
            ),
        }
        return _CompiledFallbackWorkflowGraph(
            nodes=nodes,
            edges=edges,
            conditional_edges=conditional_edges,
            entry_point="load_context",
        )


# ---------------------------------------------------------------------------
# 3. Durable Execution, Pause/Resume & SSE Event Helpers
# ---------------------------------------------------------------------------


def _apply_state_to_record(record: WorkflowRunRecord, state: UnifiedWorkflowState) -> None:
    """Sync live graph state fields back onto the durable `WorkflowRunRecord`."""
    if state.get("status"):
        record.status = state["status"]
    if state.get("current_stage"):
        record.current_stage = state["current_stage"]
    if "revision_count" in state:
        record.revision_count = int(state["revision_count"])
    if "plan_payload" in state and state["plan_payload"] is not None:
        record.plan_payload = dict(state["plan_payload"])
    if "draft_payload" in state and state["draft_payload"] is not None:
        record.draft_payload = dict(state["draft_payload"])
    if "validation" in state:
        record.validation = state["validation"]
    if "decision" in state:
        record.decision = state["decision"]
    if "final_payload" in state and state["final_payload"] is not None:
        record.final_payload = dict(state["final_payload"])
    if "preview_url" in state:
        record.preview_url = state["preview_url"]
    if "before_preview_url" in state:
        record.before_preview_url = state["before_preview_url"]
    if "human_feedback_history" in state and state["human_feedback_history"] is not None:
        record.human_feedback_history = list(state["human_feedback_history"])
    if "events" in state and state["events"] is not None:
        record.events = list(state["events"])
    if "error" in state:
        record.error = state["error"]


def _execute_graph_and_persist(
    *,
    adapter: PipelineAdapter,
    record: WorkflowRunRecord,
    initial_state: UnifiedWorkflowState,
    store: WorkflowRunStore,
    on_event: Callable[[WorkflowEvent], None] | None = None,
) -> WorkflowRunRecord:
    """Run the compiled LangGraph workflow step-by-step, persisting & emitting events at every node."""
    graph = build_unified_workflow_graph(adapter)
    recursion_limit = max(35, 16 + int(record.max_revisions) * 8)
    state: UnifiedWorkflowState = dict(initial_state)  # type: ignore[assignment]
    emitted_count = len(record.events)

    try:
        for step_output in graph.stream(
            initial_state,
            config={"recursion_limit": recursion_limit},
        ):
            for updates in step_output.values():
                if isinstance(updates, dict):
                    state.update(updates)  # type: ignore[typeddict-item]
                _apply_state_to_record(record, state)
                store.save_run(record)

                if on_event is not None and len(record.events) > emitted_count:
                    for evt in record.events[emitted_count:]:
                        on_event(evt)
                emitted_count = len(record.events)
    except Exception as exc:
        logger.exception("Workflow run '%s' failed at stage '%s'", record.run_id, record.current_stage)
        record.status = "failed"
        record.error = _sanitize_error_message(exc)
        fail_evt = _make_event(
            "run_failed",
            record.current_stage,
            f"Workflow run failed: {record.error}",
            {"error": record.error},
        )
        record.events.append(fail_evt)
        store.save_run(record)
        if on_event is not None:
            on_event(fail_evt)

    return record


def start_workflow_run(
    pipeline_type: PipelineType,
    *,
    brand_path: str | None = None,
    params: dict[str, Any] | None = None,
    review_mode: ReviewMode = "autonomous",
    max_revisions: int = 2,
    escalation_confidence_threshold: float = 0.78,
    store: WorkflowRunStore | None = None,
    on_event: Callable[[WorkflowEvent], None] | None = None,
) -> WorkflowRunRecord:
    """Create, persist, and execute a new unified workflow run up to completion or a human gate."""
    adapter = get_adapter(pipeline_type)
    clean_params = _sanitize_workflow_params(params)
    resolved_brand_path = (
        str(resolve_safe_brand_path(brand_path)) if brand_path else str(DEFAULT_BRAND_PATH)
    )
    brand = load_brand(resolved_brand_path)

    active_store = store or get_run_store()
    run_id = f"run-{pipeline_type.replace('_', '-')}-{uuid.uuid4().hex[:10]}"
    now_iso = _utc_now_iso()

    start_evt = _make_event(
        "run_started",
        "queued",
        f"Started '{pipeline_type}' workflow for {brand.identity.name} (review_mode={review_mode}).",
        {
            "run_id": run_id,
            "pipeline_type": pipeline_type,
            "brand_id": brand.brand_id,
            "review_mode": review_mode,
        },
    )
    record = WorkflowRunRecord(
        run_id=run_id,
        pipeline_type=pipeline_type,
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        brand_path=resolved_brand_path,
        status="queued",
        review_mode=review_mode,
        current_stage="queued",
        revision_count=0,
        max_revisions=max(0, int(max_revisions)),
        escalation_confidence_threshold=float(
            max(0.0, min(1.0, escalation_confidence_threshold))
        ),
        created_at=now_iso,
        updated_at=now_iso,
        params=clean_params,
        events=[start_evt],
    )
    active_store.create_run(record)
    if on_event is not None:
        on_event(start_evt)

    initial_state: UnifiedWorkflowState = {
        "run_id": record.run_id,
        "pipeline_type": pipeline_type,
        "brand_path": resolved_brand_path,
        "params": clean_params,
        "review_mode": review_mode,
        "max_revisions": record.max_revisions,
        "escalation_confidence_threshold": record.escalation_confidence_threshold,
        "revision_count": 0,
        "status": "running",
        "current_stage": "queued",
        "resume_from": None,
        "plan_payload": {},
        "draft_payload": {},
        "validation": None,
        "decision": None,
        "final_payload": {},
        "preview_url": None,
        "before_preview_url": None,
        "pending_human_feedback": "",
        "pending_directives": [],
        "human_feedback_history": [],
        "events": list(record.events),
        "error": None,
        "paused": False,
    }
    return _execute_graph_and_persist(
        adapter=adapter,
        record=record,
        initial_state=initial_state,
        store=active_store,
        on_event=on_event,
    )


def resume_workflow_run(
    run_id: str,
    response: HumanResponseRequest,
    *,
    store: WorkflowRunStore | None = None,
    on_event: Callable[[WorkflowEvent], None] | None = None,
) -> WorkflowRunRecord:
    """Resume a paused/escalated run with a human decision (`approve`, `revise`, `edit_plan`, `swap_base_image`, `reject`)."""
    active_store = store or get_run_store()
    record = active_store.get_run(run_id)
    if record is None:
        raise FileNotFoundError(f"Workflow run '{run_id}' not found.")

    if record.status not in _RESUMABLE_STATUSES:
        raise ValueError(
            f"Workflow run '{run_id}' has status '{record.status}' and cannot be resumed."
        )

    adapter = get_adapter(record.pipeline_type)
    updated_params = _sanitize_workflow_params(record.params)
    if isinstance(response.plan_edits, dict) and "output_dir" in response.plan_edits:
        _validate_workflow_output_dir(response.plan_edits["output_dir"])
    resolved_brand_path = (
        str(resolve_safe_brand_path(record.brand_path))
        if record.brand_path
        else str(DEFAULT_BRAND_PATH)
    )
    record.brand_path = resolved_brand_path

    # Optional closed-loop brand learning: persist feedback as durable brand rule + DESIGN.md diff + Qontext sync
    persisted_rule: str | None = None
    if response.persist_as_brand_rule:
        signal_map: dict[str, Literal["approve", "reject", "edit", "rule_addition"]] = {
            "approve": "rule_addition" if response.feedback.strip() else "approve",
            "reject": "reject",
            "revise": "rule_addition" if response.feedback.strip() else "edit",
            "edit_plan": "rule_addition" if response.feedback.strip() else "edit",
            "swap_base_image": "edit",
        }
        fb_req = BrandFeedbackSignalRequest(
            brand_path=record.brand_path,
            artifact_id=record.run_id,
            artifact_type=_PIPELINE_TO_FEEDBACK_ARTIFACT_TYPE[record.pipeline_type],
            signal_type=signal_map[response.action],
            category=response.rule_category or adapter.default_rule_category,
            rule_text=response.feedback.strip() or None,
            context_note=response.feedback.strip() or f"Human action '{response.action}' on {record.pipeline_type}",
            persist_to_brand=True,
        )
        fb_result = record_brand_feedback_signal(fb_req)
        persisted_rule = fb_result.get("learned_rule")
        rule_evt = _make_event(
            "brand_rule_persisted",
            record.current_stage,
            f"Persisted brand learning rule into master_brand.json & Qontext: {persisted_rule or 'approval logged'}.",
            {
                "learned_rule": persisted_rule,
                "category": fb_result.get("category"),
                "persisted_to_brand": fb_result.get("persisted_to_brand"),
                "design_md_diff": fb_result.get("design_md_diff"),
            },
        )
        record.events.append(rule_evt)
        if on_event is not None:
            on_event(rule_evt)

    # Log human feedback entry
    fb_entry = HumanFeedbackEntry(
        timestamp=_utc_now_iso(),
        stage=record.current_stage,
        action=response.action,
        feedback=response.feedback,
        target_ids=list(response.target_ids),
        persisted_rule=persisted_rule,
    )
    record.human_feedback_history.append(fb_entry)

    resp_evt = _make_event(
        "human_response_received",
        record.current_stage,
        f"Received human action '{response.action}' at stage '{record.current_stage}'.",
        {
            "action": response.action,
            "target_ids": list(response.target_ids),
            "persist_as_brand_rule": response.persist_as_brand_rule,
            "persisted_rule": persisted_rule,
        },
    )
    record.events.append(resp_evt)
    if on_event is not None:
        on_event(resp_evt)

    # Handle immediate rejection
    if response.action == "reject":
        record.status = "rejected"
        record.current_stage = "human_rejected"
        rej_evt = _make_event(
            "run_rejected",
            "human_rejected",
            response.feedback.strip() or "Workflow run rejected by human reviewer.",
            {"action": "reject"},
        )
        record.events.append(rej_evt)
        active_store.save_run(record)
        if on_event is not None:
            on_event(rej_evt)
        return record

    # Determine next graph resume entrypoint & state updates
    updated_plan = dict(record.plan_payload)
    updated_draft = dict(record.draft_payload)
    pending_directives: list[TargetedRepairDirective] = []
    pending_feedback = response.feedback.strip()
    resume_from: str

    if response.action == "approve":
        if record.status == "awaiting_plan_approval":
            if response.plan_edits:
                updated_plan = _deep_merge_dicts(updated_plan, response.plan_edits)
            resume_from = "generate_draft"
        else:
            resume_from = "finalize_and_learn"

    elif response.action == "edit_plan":
        if response.plan_edits:
            updated_plan = _deep_merge_dicts(updated_plan, response.plan_edits)
        if pending_feedback:
            updated_plan["human_plan_feedback"] = pending_feedback
            updated_params["human_plan_feedback"] = pending_feedback
        if response.base_template_id:
            updated_params["base_template_id"] = response.base_template_id
            updated_plan["base_template_id"] = response.base_template_id
        if response.base_image_url:
            updated_params["base_image_url"] = response.base_image_url
            updated_plan["base_image_url"] = response.base_image_url
        resume_from = "generate_draft"

    elif response.action == "swap_base_image":
        if response.base_template_id:
            updated_params["base_template_id"] = response.base_template_id
            updated_plan["base_template_id"] = response.base_template_id
            if updated_draft:
                updated_draft["base_template_id"] = response.base_template_id
        if response.base_image_url:
            updated_params["base_image_url"] = response.base_image_url
            updated_plan["base_image_url"] = response.base_image_url
            record.before_preview_url = response.base_image_url
            if updated_draft:
                updated_draft["base_image_url"] = response.base_image_url
                updated_draft["before_preview_url"] = response.base_image_url

        if record.status == "awaiting_plan_approval" or not updated_draft:
            resume_from = "generate_draft"
        else:
            targets = list(response.target_ids) or [record.pipeline_type]
            swap_instruction = (
                f"Re-composite artifact onto base_template_id={response.base_template_id or 'unchanged'}, "
                f"base_image_url={response.base_image_url or 'unchanged'}."
                + (f" Additional note: {pending_feedback}" if pending_feedback else "")
            )
            pending_directives = [
                TargetedRepairDirective(
                    target_id=tid,
                    gate_source="human_swap_base_image",
                    severity="blocking",
                    issue=pending_feedback or "Human reviewer requested swapping base template image.",
                    fix_instruction=swap_instruction,
                    suggested_model_tier="pro",
                )
                for tid in targets
            ]
            resume_from = "targeted_repair"

    else:  # response.action == "revise"
        if record.status == "awaiting_plan_approval" or not updated_draft:
            if pending_feedback:
                updated_params["human_feedback"] = pending_feedback
                updated_plan["human_plan_feedback"] = pending_feedback
            if response.plan_edits:
                updated_plan = _deep_merge_dicts(updated_plan, response.plan_edits)
            resume_from = "generate_draft"
        else:
            targets = list(response.target_ids) or [record.pipeline_type]
            pending_directives = [
                TargetedRepairDirective(
                    target_id=tid,
                    gate_source="human_review",
                    severity="blocking",
                    issue=pending_feedback or "Human reviewer requested targeted revision.",
                    fix_instruction=(
                        pending_feedback
                        or "Apply reviewer requested refinements while preserving DESIGN.md compliance."
                    ),
                    suggested_model_tier="pro",
                )
                for tid in targets
            ]
            resume_from = "targeted_repair"

    updated_params = _sanitize_workflow_params(updated_params)
    record.params = updated_params
    record.plan_payload = updated_plan
    record.draft_payload = updated_draft
    record.status = "running"
    record.error = None
    active_store.save_run(record)

    resume_state: UnifiedWorkflowState = {
        "run_id": record.run_id,
        "pipeline_type": record.pipeline_type,
        "brand_path": resolved_brand_path,
        "params": updated_params,
        "review_mode": record.review_mode,
        "max_revisions": record.max_revisions,
        "escalation_confidence_threshold": record.escalation_confidence_threshold,
        "revision_count": record.revision_count,
        "status": "running",
        "current_stage": record.current_stage,
        "resume_from": resume_from,
        "plan_payload": updated_plan,
        "draft_payload": updated_draft,
        "validation": record.validation,
        "decision": record.decision,
        "final_payload": dict(record.final_payload),
        "preview_url": record.preview_url,
        "before_preview_url": record.before_preview_url,
        "pending_human_feedback": pending_feedback,
        "pending_directives": pending_directives,
        "human_feedback_history": list(record.human_feedback_history),
        "events": list(record.events),
        "error": None,
        "paused": False,
    }
    return _execute_graph_and_persist(
        adapter=adapter,
        record=record,
        initial_state=resume_state,
        store=active_store,
        on_event=on_event,
    )


def iter_workflow_events(
    run_id: str,
    *,
    store: WorkflowRunStore | None = None,
) -> Iterator[str]:
    """Yield SSE-formatted event frames for a stored workflow run plus a terminal state snapshot."""
    active_store = store or get_run_store()
    record = active_store.get_run(run_id)
    if record is None:
        yield format_sse_event(
            "error",
            {"run_id": run_id, "message": f"Workflow run '{run_id}' not found."},
        )
        return

    for evt in record.events:
        yield format_sse_event(
            evt.event_type,
            {
                "run_id": record.run_id,
                "pipeline_type": record.pipeline_type,
                "status": record.status,
                **evt.model_dump(mode="json"),
            },
        )

    yield format_sse_event(
        "state",
        {
            "run_id": record.run_id,
            "pipeline_type": record.pipeline_type,
            "brand_id": record.brand_id,
            "status": record.status,
            "current_stage": record.current_stage,
            "revision_count": record.revision_count,
            "preview_url": record.preview_url,
            "before_preview_url": record.before_preview_url,
            "decision": record.decision.model_dump(mode="json") if record.decision else None,
            "error": record.error,
        },
    )
