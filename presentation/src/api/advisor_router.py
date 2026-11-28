"""FastAPI Router for the Cross-Track Brand Advice Agent (`src/api/advisor_router.py`).

Exposes 3 focused endpoints across Onboarding, Platform, and Pre-Generation:
- `POST /api/advisor/advise` — 6-lens deterministic + Gemini strategic Brand Advice Report
- `POST /api/advisor/chat` — Grounded conversational brand-strategy Q&A
- `POST /api/advisor/apply` — Applies an executable `ProposedBrandPatch`, recompiles/diffs `DESIGN.md`, and syncs Qontext
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, ValidationError

from src.agents.advisor.brand_advisor import (
    AdvisorLens,
    ApplyAdviceResult,
    BrandAdviceReport,
    BrandAdvisorChatResponse,
    ContextStage,
    ProposedBrandPatch,
    advise_brand,
    apply_advisor_recommendation,
    chat_brand_advisor,
)
from src.context.brand_store import (
    DEFAULT_BRAND_PATH,
    LIVE_MASTER_BRAND_PATH,
    ONBOARDING_EXAMPLE_BRAND_PATH,
    PROJECT_ROOT,
    REPO_ROOT,
    SAMPLE_MASTER_BRAND_PATH,
    convert_onboarding_profile_to_master_dict,
    load_brand,
)
from src.models.brand import BrandMaster
from src.security import (
    DEFAULT_OUTPUT_DIR,
    resolve_safe_brand_path,
    validate_safe_slug,
)

router = APIRouter(prefix="/api/advisor", tags=["Brand Advice Agent"])


class AdviseBrandRequest(BaseModel):
    """Input payload for `POST /api/advisor/advise`."""

    brand_id: str | None = Field(
        default=None, description="Optional brand slug resolved across workspace brand files"
    )
    brand_path: str | None = Field(
        default=None, description="Optional workspace-contained path to master_brand.json"
    )
    brand: dict[str, Any] | None = Field(
        default=None,
        description="Optional inline BrandMaster or onboarding profile dict (ideal for live Onboarding mid-session checks)",
    )
    focus_lenses: list[AdvisorLens] | None = Field(
        default=None,
        description="Optional subset of diagnostic lenses to run (defaults to all 6)",
    )
    context_stage: ContextStage = Field(
        default="platform",
        description="Lifecycle stage calling the advisor (`onboarding`, `platform`, or `pre_generation`)",
    )
    use_llm: bool = Field(
        default=True,
        description="When True, enriches deterministic findings with Gemini 4 strategic synthesis if configured",
    )
    recent_artifacts: list[dict[str, Any]] | None = Field(
        default=None,
        description="Optional recent generated artifact summaries (scores & findings) to detect cross-artifact drift",
    )


class AdvisorChatRequest(BaseModel):
    """Input payload for `POST /api/advisor/chat`."""

    brand_id: str | None = None
    brand_path: str | None = None
    brand: dict[str, Any] | None = None
    message: str = Field(..., min_length=1, description="User question for the Brand Advice Agent")
    history: list[dict[str, str]] | None = Field(
        default=None, description="Optional prior conversation turns (`[{role, content}]`)"
    )
    recent_artifacts: list[dict[str, Any]] | None = None
    use_llm: bool = True


class AdvisorApplyRequest(BaseModel):
    """Input payload for `POST /api/advisor/apply`."""

    brand_id: str | None = None
    brand_path: str | None = None
    brand: dict[str, Any] | None = None
    recommendation_id: str | None = Field(
        default=None, description="Optional ID of the recommendation being applied"
    )
    proposed_patch: ProposedBrandPatch = Field(
        ..., description="Executable patch proposed by the Brand Advice Agent"
    )
    persist: bool = Field(
        default=True,
        description="When True and a file-backed brand is targeted, persists changes safely to disk",
    )


def _find_brand_path_by_id(brand_id: str) -> Path | None:
    """Locate a brand JSON file inside allowed workspace directories by `brand_id`."""
    safe_id = validate_safe_slug(brand_id, "brand_id")

    direct_candidates: list[Path] = [
        DEFAULT_OUTPUT_DIR / "learned_overrides" / f"{safe_id}.json",
        PROJECT_ROOT / "data" / f"{safe_id}_master_brand.json",
        REPO_ROOT / "onboarding" / "local-examples" / safe_id / "output" / "master_brand.json",
        LIVE_MASTER_BRAND_PATH,
        SAMPLE_MASTER_BRAND_PATH,
        ONBOARDING_EXAMPLE_BRAND_PATH,
    ]

    local_examples_dir = REPO_ROOT / "onboarding" / "local-examples"
    if local_examples_dir.is_dir():
        for entry in sorted(local_examples_dir.iterdir(), key=lambda p: p.name.lower()):
            mb = entry / "output" / "master_brand.json"
            if mb.is_file():
                direct_candidates.append(mb)

    data_dir = PROJECT_ROOT / "data"
    if data_dir.is_dir():
        for json_file in sorted(data_dir.glob("*.json")):
            if json_file.name.endswith(".schema.json"):
                continue
            direct_candidates.append(json_file)

    seen: set[Path] = set()
    for candidate in direct_candidates:
        try:
            resolved = candidate.resolve()
        except OSError:
            continue
        if resolved in seen or not resolved.is_file():
            continue
        seen.add(resolved)
        try:
            raw = json.loads(resolved.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(raw, dict) and str(raw.get("brand_id", "")).strip().lower() == safe_id.lower():
            return resolved
    return None


def _resolve_brand_input(
    *,
    brand_dict: dict[str, Any] | None,
    brand_path: str | None,
    brand_id: str | None,
) -> tuple[BrandMaster, Path | None]:
    """Resolve brand from inline dict, CWE-22-validated `brand_path`, `brand_id`, or default brand."""
    if brand_dict is not None:
        raw = dict(brand_dict)
        if (
            "brand_id" not in raw
            and ("brand" in raw or str(raw.get("schema", "")).startswith("markedown.onboarding"))
        ):
            raw = convert_onboarding_profile_to_master_dict(raw)
        try:
            return BrandMaster.model_validate(raw), None
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid inline brand payload: {exc}") from exc

    if brand_path:
        try:
            safe_path = resolve_safe_brand_path(brand_path)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="Brand file not found.") from exc
        return load_brand(safe_path), safe_path

    if brand_id:
        try:
            matched = _find_brand_path_by_id(brand_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if matched is None:
            raise HTTPException(status_code=404, detail=f"Brand '{brand_id}' not found.")
        return load_brand(matched), matched

    return load_brand(None), DEFAULT_BRAND_PATH


@router.post("/advise", response_model=BrandAdviceReport)
def advise_brand_endpoint(request: AdviseBrandRequest | None = None) -> BrandAdviceReport:
    """Run the 6-lens Brand Advice Agent against a live inline brand or stored `master_brand.json`."""
    req = request or AdviseBrandRequest()
    brand, _ = _resolve_brand_input(
        brand_dict=req.brand,
        brand_path=req.brand_path,
        brand_id=req.brand_id,
    )
    return advise_brand(
        brand,
        context_stage=req.context_stage,
        focus_lenses=list(req.focus_lenses) if req.focus_lenses else None,
        recent_artifacts=req.recent_artifacts,
        use_llm=req.use_llm,
    )


@router.post("/chat", response_model=BrandAdvisorChatResponse)
def chat_brand_advisor_endpoint(request: AdvisorChatRequest) -> BrandAdvisorChatResponse:
    """Grounded conversational Q&A backed by deterministic brand diagnostics and Gemini 4."""
    brand, _ = _resolve_brand_input(
        brand_dict=request.brand,
        brand_path=request.brand_path,
        brand_id=request.brand_id,
    )
    return chat_brand_advisor(
        brand,
        request.message,
        history=request.history,
        recent_artifacts=request.recent_artifacts,
        use_llm=request.use_llm,
    )


@router.post("/apply", response_model=ApplyAdviceResult)
def apply_advisor_recommendation_endpoint(request: AdvisorApplyRequest) -> ApplyAdviceResult:
    """Apply a `ProposedBrandPatch`, recompile & diff `DESIGN.md`, and sync Qontext memory."""
    brand, resolved_path = _resolve_brand_input(
        brand_dict=request.brand,
        brand_path=request.brand_path,
        brand_id=request.brand_id,
    )
    try:
        return apply_advisor_recommendation(
            brand,
            request.proposed_patch,
            brand_path=resolved_path,
            save=bool(request.persist and resolved_path is not None),
            recommendation_id=request.recommendation_id,
        )
    except (ValidationError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid brand patch: {exc}") from exc
