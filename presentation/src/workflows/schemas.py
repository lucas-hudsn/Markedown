"""Pydantic v2 Schemas for Unified Markedown Agentic Workflows (`src/workflows/schemas.py`).

Defines the canonical data contract shared across all 8 product generation pipelines,
the Tiered Gemini Decision Router (`decision_model.py`), the durable SQLite + JSON
run store (`run_store.py`), the LangGraph orchestration engine (`engine.py`), and
Ivan's dashboard API / SSE streams.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

PipelineType = Literal[
    "presentation",
    "merch_pack",
    "business_document",
    "sales_collateral",
    "landing_page",
    "brand_svg",
    "visual_asset",
    "motion_reel",
]

ReviewMode = Literal["autonomous", "final_approval", "staged_checkpoints"]

DecisionAction = Literal["APPROVE", "AUTO_REVISE", "ESCALATE_TO_HUMAN", "REJECT"]

RunStatus = Literal[
    "queued",
    "running",
    "awaiting_plan_approval",
    "awaiting_final_approval",
    "escalated_to_human",
    "approved",
    "rejected",
    "failed",
]

HumanActionType = Literal[
    "approve",
    "revise",
    "edit_plan",
    "swap_base_image",
    "reject",
]


class TargetedRepairDirective(BaseModel):
    """Single scoped repair instruction emitted by validation gates, decision router, or human review."""

    target_id: str
    gate_source: str
    severity: Literal["blocking", "warning"] = "blocking"
    issue: str
    fix_instruction: str
    suggested_model_tier: Literal["standard", "pro"] = "standard"


class ValidationBundle(BaseModel):
    """Aggregated deterministic, pixel/vision, and external market-appeal validation evidence."""

    deterministic_score: int = Field(default=100, ge=0, le=100)
    design_md_passed: bool = True
    sebastian_rules_passed: bool = True
    firewall_passed: bool = True
    commercial_math_passed: bool = True
    pixel_audit_passed: bool = True
    vision_score: int | None = Field(default=None, ge=0, le=100)
    vision_mode: str | None = None
    vision_passed: bool | None = None
    vision_issues: list[dict[str, Any]] = Field(default_factory=list)
    market_appeal_score: int | None = Field(default=None, ge=0, le=100)
    market_appeal_passed: bool | None = None
    market_appeal_rewrites: list[dict[str, Any]] = Field(default_factory=list)
    figma_eval_score: int | None = Field(default=None, ge=0, le=100)
    figma_eval_raw_score: int | None = Field(default=None, ge=0, le=53)
    figma_eval_g0_passed: bool | None = None
    figma_eval_passed: bool | None = None
    figma_eval_dimensions: dict[str, float] = Field(default_factory=dict)
    figma_eval_criteria: list[dict[str, Any]] = Field(default_factory=list)
    figma_eval_failure_modes: list[str] = Field(default_factory=list)
    figma_eval_directives: list[dict[str, Any]] = Field(default_factory=list)
    designspecs_score: int | None = Field(default=None, ge=0, le=100)
    deterministic_issues: list[dict[str, Any]] = Field(default_factory=list)
    blocking_count: int = 0
    warning_count: int = 0

    @property
    def has_hard_blockers(self) -> bool:
        """Return True if any non-overridable deterministic, pixel, vision, or FigmaEval G0 gate failed."""
        return (
            not self.design_md_passed
            or not self.sebastian_rules_passed
            or not self.firewall_passed
            or not self.commercial_math_passed
            or not self.pixel_audit_passed
            or self.blocking_count > 0
            or (self.vision_passed is False)
            or (self.figma_eval_g0_passed is False)
        )


class PipelineDecisionVerdict(BaseModel):
    """Structured routing verdict produced by the Tiered Gemini Decision Router."""

    verdict: DecisionAction
    confidence: float = Field(ge=0.0, le=1.0)
    composite_score: int = Field(ge=0, le=100)
    decision_model: str
    evaluation_mode: Literal["gemini_live", "deterministic_decision_fallback"]
    rationale: str
    escalation_reason: str | None = None
    directives: list[TargetedRepairDirective] = Field(default_factory=list)
    learned_rule_suggestions: list[str] = Field(default_factory=list)


class HumanResponseRequest(BaseModel):
    """Human-in-the-loop response submitted to resume a paused or escalated workflow run."""

    action: HumanActionType
    feedback: str = ""
    target_ids: list[str] = Field(default_factory=list)
    plan_edits: dict[str, Any] | None = None
    base_template_id: str | None = None
    base_image_url: str | None = None
    persist_as_brand_rule: bool = False
    rule_category: Literal["presentation", "visual", "document", "copywriting"] | None = None


class HumanFeedbackEntry(BaseModel):
    """Recorded audit log entry of a human review action taken during a workflow run."""

    timestamp: str
    stage: str
    action: HumanActionType
    feedback: str = ""
    target_ids: list[str] = Field(default_factory=list)
    persisted_rule: str | None = None


class WorkflowEvent(BaseModel):
    """Single structured lifecycle event emitted by the workflow engine and streamed over SSE."""

    timestamp: str
    event_type: str
    stage: str
    message: str
    data: dict[str, Any] = Field(default_factory=dict)


class WorkflowRunRecord(BaseModel):
    """Durable workflow run state persisted to SQLite + JSON (`outputs/pipeline_runs/`)."""

    run_id: str
    pipeline_type: PipelineType
    brand_id: str
    brand_name: str
    brand_path: str
    status: RunStatus
    review_mode: ReviewMode
    current_stage: str
    revision_count: int = 0
    max_revisions: int = 2
    escalation_confidence_threshold: float = 0.78
    created_at: str
    updated_at: str
    params: dict[str, Any] = Field(default_factory=dict)
    plan_payload: dict[str, Any] = Field(default_factory=dict)
    draft_payload: dict[str, Any] = Field(default_factory=dict)
    validation: ValidationBundle | None = None
    decision: PipelineDecisionVerdict | None = None
    final_payload: dict[str, Any] = Field(default_factory=dict)
    preview_url: str | None = None
    before_preview_url: str | None = None
    human_feedback_history: list[HumanFeedbackEntry] = Field(default_factory=list)
    events: list[WorkflowEvent] = Field(default_factory=list)
    error: str | None = None
