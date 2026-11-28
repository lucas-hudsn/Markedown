"""Unified Markedown Agentic Workflows Package (`src/workflows`).

Provides the shared LangGraph orchestration engine, Tiered Gemini Decision Router
(`gemini-4-carbon` decision gate + `gemini-4-neon` multimodal base-comparison QA),
durable SQLite + JSON run store, and canonical Pydantic v2 workflow schemas.
"""

from src.workflows.decision_model import (
    MerchVisionComparisonResult,
    run_gemini_decision_gate,
    run_multimodal_base_comparison_qa,
)
from src.workflows.engine import (
    PIPELINE_ADAPTERS,
    PipelineAdapter,
    UnifiedWorkflowState,
    build_unified_workflow_graph,
    format_sse_event,
    get_adapter,
    iter_workflow_events,
    register_adapter,
    resume_workflow_run,
    start_workflow_run,
)
from src.workflows.run_store import (
    DEFAULT_PIPELINE_RUNS_DIR,
    WorkflowRunStore,
    get_run_store,
)
from src.workflows.schemas import (
    DecisionAction,
    HumanActionType,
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

__all__ = [
    "DEFAULT_PIPELINE_RUNS_DIR",
    "PIPELINE_ADAPTERS",
    "DecisionAction",
    "HumanActionType",
    "HumanFeedbackEntry",
    "HumanResponseRequest",
    "MerchVisionComparisonResult",
    "PipelineAdapter",
    "PipelineDecisionVerdict",
    "PipelineType",
    "ReviewMode",
    "RunStatus",
    "TargetedRepairDirective",
    "UnifiedWorkflowState",
    "ValidationBundle",
    "WorkflowEvent",
    "WorkflowRunRecord",
    "WorkflowRunStore",
    "build_unified_workflow_graph",
    "format_sse_event",
    "get_adapter",
    "get_run_store",
    "iter_workflow_events",
    "register_adapter",
    "resume_workflow_run",
    "run_gemini_decision_gate",
    "run_multimodal_base_comparison_qa",
    "start_workflow_run",
]
