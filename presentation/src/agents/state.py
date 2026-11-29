"""Shared LangGraph state definition for the Presentation Generator (Step 1.4)."""

from __future__ import annotations

from typing import Any, TypedDict

from src.models.brand import BrandMaster
from src.models.presentation import BrandCritique, PresentationOutline, SlideDeck


class PresentationState(TypedDict, total=False):
    """Typed state flowing through the LangGraph presentation pipeline."""

    brand_path: str
    brand: BrandMaster
    qontext_context: str
    design_md: str
    design_md_lint: dict[str, Any]
    user_prompt: str
    slide_count: int
    enable_nano_banana: bool
    outline: PresentationOutline
    deck: SlideDeck
    critique: BrandCritique
    artifact_lint: dict[str, Any]
    revision_count: int
    max_revisions: int
    output_dir: str
    design_kit: dict[str, Any]
    sebastian_token_bundle: dict[str, Any]
    tool_calls: list[dict[str, Any]]
    rendered_artifacts: dict[str, Any]
    qontext_sync_receipt: dict[str, Any]
    events: list[dict[str, Any]]
    review_mode: str
    vision_reports: list[dict[str, Any]]
    market_appeal: dict[str, Any]
    figma_eval: dict[str, Any]
    adaptive_theme_summary: dict[str, Any]
    decision_verdict: dict[str, Any]
    human_feedback_history: list[dict[str, Any]]
    targeted_slide_ids: list[str]
