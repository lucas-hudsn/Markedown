"""FastAPI Router for Brand Governance, Market Appeal Critic & Omnichannel Artifacts (`src/api/holistic_router.py`).

Auto-mounted by `src/api/server.py`. Exposes 8 focused, production-oriented endpoints:
1. `POST /api/brand/audit` — Deterministic 5-pillar completeness/WCAG/DESIGN.md audit + Copilot `stage_edit` patches
2. `POST /api/brand/audit/apply-patch` — Applies an audit patch, diffs `DESIGN.md`, and syncs Qontext
3. `POST /api/brand/firewall-audit` — 4-Gate Brand Compliance Firewall (CIEDE2000, typography, copy, WCAG)
4. `POST /api/brand/feedback-signal` — Closed-loop user feedback -> `learned_preferences` + `DESIGN.md` + Qontext
5. `POST /api/critic/market-appeal` — Lean Gemini-backed external buyer-persuasion critic (with honest fallback)
6. `POST /api/generate/collateral` — Print-ready A4 Sales Collateral (`executive_one_pager`, `competitor_battlecard`, `case_study`)
7. `POST /api/generate/landing-page` — Responsive brand-locked Digital Landing Page
8. `POST /api/generate/merch-lookbook` — Physical Merch & Print Spec Lookbook (Hex/CMYK/Pantone + optional Nano Banana)
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

from src.agents.nodes.market_appeal_critic import ArtifactType, evaluate_market_appeal
from src.context.brand_store import load_brand
from src.design_tools.brand_audit import (
    ApplyAuditPatchRequest,
    BrandFeedbackSignalRequest,
    ComplianceFirewallRequest,
    apply_brand_audit_patch,
    audit_brand_completeness,
    audit_external_vendor_asset,
    record_brand_feedback_signal,
)
from src.generators.omnichannel_artifacts import (
    CollateralType,
    MerchItemKind,
    generate_landing_page,
    generate_merch_lookbook,
    generate_sales_collateral,
)
from src.models.presentation import SlideDeck
from src.security import validate_safe_slug

router = APIRouter(tags=["Brand Governance, Market Appeal & Omnichannel Artifacts"])


class BrandAuditRequest(BaseModel):
    brand_path: str | None = None


class MarketAppealRequest(BaseModel):
    brand_path: str | None = None
    artifact_type: ArtifactType = "presentation"
    artifact_id: str = "artifact-draft"
    deck: SlideDeck | None = None
    headline: str = ""
    sections: list[str] = Field(default_factory=list)
    cta: str = ""
    raw_text: str = ""
    target_goal: str = ""
    record_memory: bool = False


class GenerateCollateralRequest(BaseModel):
    brand_path: str | None = None
    collateral_type: CollateralType = "executive_one_pager"
    focus: str = ""
    recipient_or_competitor: str = ""


class GenerateLandingPageRequest(BaseModel):
    brand_path: str | None = None
    campaign_goal: str = ""
    focus: str = ""


class GenerateMerchLookbookRequest(BaseModel):
    brand_path: str | None = None
    item_kinds: list[MerchItemKind] | None = None
    enable_nano_banana: bool = False


@router.post("/api/brand/audit")
def brand_audit_endpoint(request: BrandAuditRequest | None = None) -> dict[str, Any]:
    """Run the 5-pillar completeness, WCAG, and DESIGN.md audit with Copilot-ready `stage_edit` patch proposals."""
    req = request or BrandAuditRequest()
    brand = load_brand(req.brand_path)
    return audit_brand_completeness(brand).model_dump(mode="json", by_alias=True)


@router.post("/api/brand/audit/apply-patch")
def brand_audit_apply_patch_endpoint(request: ApplyAuditPatchRequest) -> dict[str, Any]:
    """Apply an audit patch to `master_brand.json`, return the `DESIGN.md` diff, and sync Qontext."""
    return apply_brand_audit_patch(request)


@router.post("/api/brand/firewall-audit")
def brand_firewall_audit_endpoint(request: ComplianceFirewallRequest) -> dict[str, Any]:
    """Run the 4-Gate Brand Compliance Firewall (CIEDE2000 colors, typography, voice guardrails, WCAG pairs)."""
    brand = load_brand(request.brand_path)
    return audit_external_vendor_asset(
        brand=brand,
        request=request,
        brand_path=request.brand_path,
    ).model_dump(mode="json")


@router.post("/api/brand/feedback-signal")
def brand_feedback_signal_endpoint(request: BrandFeedbackSignalRequest) -> dict[str, Any]:
    """Record user approval/rejection/edit feedback into `learned_preferences`, diff `DESIGN.md`, and sync Qontext."""
    return record_brand_feedback_signal(request)


@router.post("/api/critic/market-appeal")
def market_appeal_critic_endpoint(request: MarketAppealRequest) -> dict[str, Any]:
    """Evaluate an artifact's external buyer persuasion via Gemini (or honest deterministic fallback when offline)."""
    safe_artifact_id = validate_safe_slug(request.artifact_id, "artifact_id")
    brand = load_brand(request.brand_path)
    return evaluate_market_appeal(
        brand=brand,
        artifact_type=request.artifact_type,
        artifact_id=safe_artifact_id,
        deck=request.deck,
        headline=request.headline,
        sections=request.sections,
        cta=request.cta,
        raw_text=request.raw_text,
        target_goal=request.target_goal,
        brand_path=request.brand_path,
        record_memory=request.record_memory,
    ).model_dump(mode="json")


@router.post("/api/generate/collateral")
def generate_collateral_endpoint(request: GenerateCollateralRequest | None = None) -> dict[str, Any]:
    """Generate print-ready A4 Sales Collateral (`executive_one_pager`, `competitor_battlecard`, `case_study`)."""
    req = request or GenerateCollateralRequest()
    brand = load_brand(req.brand_path)
    return generate_sales_collateral(
        brand=brand,
        collateral_type=req.collateral_type,
        focus=req.focus,
        recipient_or_competitor=req.recipient_or_competitor,
        brand_path=req.brand_path,
    ).model_dump(mode="json")


@router.post("/api/generate/landing-page")
def generate_landing_page_endpoint(request: GenerateLandingPageRequest | None = None) -> dict[str, Any]:
    """Generate a responsive, brand-locked HTML5 landing page."""
    req = request or GenerateLandingPageRequest()
    brand = load_brand(req.brand_path)
    return generate_landing_page(
        brand=brand,
        campaign_goal=req.campaign_goal,
        focus=req.focus,
        brand_path=req.brand_path,
    ).model_dump(mode="json")


@router.post("/api/generate/merch-lookbook")
def generate_merch_lookbook_endpoint(request: GenerateMerchLookbookRequest | None = None) -> dict[str, Any]:
    """Generate a brand-locked Physical Merch & Print Spec Lookbook with Hex/CMYK/Pantone swatches."""
    req = request or GenerateMerchLookbookRequest()
    brand = load_brand(req.brand_path)
    return generate_merch_lookbook(
        brand=brand,
        item_kinds=req.item_kinds,
        enable_nano_banana=req.enable_nano_banana,
        brand_path=req.brand_path,
    ).model_dump(mode="json")
