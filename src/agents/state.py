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
    user_prompt: str
    slide_count: int
    enable_nano_banana: bool
    outline: PresentationOutline
    deck: SlideDeck
    critique: BrandCritique
    revision_count: int
    max_revisions: int
    output_dir: str
    design_kit: dict[str, Any]
    rendered_artifacts: dict[str, str]
    qontext_sync_receipt: dict[str, Any]
    events: list[dict[str, Any]]
