"""FastAPI Router for Phase 2: Optional Gemini Editions & Multimodal Enhancements (`src/api/phase2_router.py`).

Exposes modular endpoints for all 4 Phase 2 Gemini Editions:
- Edition A (Nano Banana 2 & Nano Banana Pro):
  - `POST /api/edit/visual/harmonize` — Use Case 1: Scraped Asset Harmonization
  - `POST /api/edit/visual/logo-composite` — Use Case 2: Creative Logo Application & Compositing
  - `POST /api/edit/visual/micro-edit` — Use Case 3: Conversational Micro-Edits in Ivan's Dashboard
- Edition B (Multimodal Vision Critic — `gemini-3.1-flash` Vision):
  - `POST /api/critic/vision` — Inspects a slide or canvas snapshot for contrast, overflow, and logo placement
- Edition C (Ultra-Fast Inline Copy Tweaks — `gemini-3.1-flash-lite`):
  - `POST /api/edit/copy-inline` — Sub-300ms hover actions ("shorten", "more_formal", "add_metric_callout", etc.)
- Edition D (Motion & Voice Stretch Goals — `Veo 3` & `Gemini 3.1 Live`):
  - `POST /api/generate/motion` — Veo 3 (`veo-3.0-generate-001`) title slide loop & 5s rotating merch reel
  - `POST /api/live/voice-turn` — Gemini 3.1 Native Audio / Live API (`gemini-3.1-flash-native-audio`) voice advisor turn
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from src.context.brand_store import load_brand
from src.design_tools.color_math import delta_e_00, hex_to_oklch, is_neutral
from src.design_tools.sebastian_tokens import (
    compile_sebastian_design_tokens,
    evaluate_sebastian_rules,
)
from src.generators.merch_studio import (
    MerchFinishMode,
    MerchItemType,
    generate_merch_item,
    generate_merch_lookbook,
)
from src.generators.svg_studio import SvgCategory, generate_branded_svg
from src.models.presentation import Slide, SlideDeck
from src.multimodal.inline_copy import InlineCopyTweakRequest, tweak_copy_inline
from src.multimodal.model_registry import (
    GEMINI_4_HYDROGEN_MODEL,
    ThinkingLevel,
    get_phase2_model_catalog,
)
from src.multimodal.motion_and_voice import (
    VeoMotionRequest,
    generate_veo_motion_asset,
    run_live_voice_advisor_turn,
)
from src.multimodal.nano_banana import (
    LogoModeType,
    composite_brand_logo,
    harmonize_scraped_assets,
    micro_edit_visual,
)
from src.multimodal.vision_critic import (
    critique_slide_visual_multimodal,
    critique_visual_artifact,
)
from src.renderers.document_templates import (
    SUPPORTED_PLANNED_DOC_TYPES,
    PlannedDocType,
    render_planned_document,
)
from src.renderers.html_deck import DEFAULT_OUTPUT_DIR, save_rendered_artifacts
from src.security import (
    resolve_contained_path,
    resolve_safe_asset_path,
    validate_safe_slug,
)
from src.skills.skill_registry import summarize_skills_for_tool_context

router = APIRouter(tags=["Phase 2 — Multimodal Gemini Editions"])


def _load_deck_or_none(deck_id: str | None = None) -> SlideDeck | None:
    if deck_id:
        safe_deck_id = validate_safe_slug(deck_id, "deck_id")
        candidate = resolve_contained_path(DEFAULT_OUTPUT_DIR, safe_deck_id, "deck.json")
    else:
        candidate = resolve_contained_path(DEFAULT_OUTPUT_DIR, "latest_deck.json")
    if not candidate.exists():
        return None
    try:
        return SlideDeck.model_validate_json(candidate.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


class HarmonizeAssetsEndpointRequest(BaseModel):
    """Request payload for `POST /api/edit/visual/harmonize` (Edition A Use Case 1)."""

    image_urls: list[str] | None = Field(
        default=None,
        description="Scraped image URLs to harmonize (defaults to `master_brand.json.visuals.assets.hero_images`)",
    )
    frame_style: str = Field(
        default="dark-mode browser frame with subtle accent rim glow",
        description="Target studio frame style",
    )
    logo_mode: LogoModeType = Field(default="ui_header_badge")
    use_pro: bool = Field(default=False)
    use_lite: bool = Field(
        default=False,
        description="If true, uses `gemini-3.1-flash-lite-image` for ultra-low latency",
    )
    model_override: str | None = Field(
        default=None,
        description="Optional image model override (defaults to `gemini-nano-banana-2.1`)",
    )
    persist_to_brand: bool = Field(default=True)
    brand_path: str | None = Field(default=None)


class LogoCompositeEndpointRequest(BaseModel):
    """Request payload for `POST /api/edit/visual/logo-composite` (Edition A Use Case 2)."""

    prompt: str = Field(
        ...,
        min_length=3,
        description="Product, apparel, or scene prompt to composite the brand logo onto",
    )
    logo_mode: LogoModeType = Field(
        default="product_emboss",
        description="One of: 'auto', 'product_emboss', 'apparel_stitch', 'ui_header_badge', 'subtle_watermark', 'none'",
    )
    surface_theme: Literal["dark", "light"] = Field(default="dark")
    image_url: str | None = Field(default=None)
    base_template_id: str | None = Field(default=None)
    use_pro: bool = Field(default=True)
    brand_path: str | None = Field(default=None)


class MicroEditEndpointRequest(BaseModel):
    """Request payload for `POST /api/edit/visual/micro-edit` (Edition A Use Case 3)."""

    instruction: str = Field(
        ...,
        min_length=3,
        description="Conversational micro-edit instruction (e.g. 'Add a coffee cup next to the laptop')",
    )
    image_url: str | None = Field(default=None)
    base_template_id: str | None = Field(default=None)
    preserved_elements: list[str] | None = Field(default=None)
    logo_mode: LogoModeType = Field(default="auto")
    use_pro: bool = Field(default=False)
    use_lite: bool = Field(
        default=False,
        description="If true, uses `gemini-3.1-flash-lite-image` for ultra-low latency",
    )
    model_override: str | None = Field(
        default=None,
        description="Optional image model override (defaults to `gemini-nano-banana-2.1`)",
    )
    slide_id: str | None = Field(default=None)
    deck_id: str | None = Field(default=None)
    save_as_visual_rule: bool = Field(default=True)
    brand_path: str | None = Field(default=None)


class VisionCriticEndpointRequest(BaseModel):
    """Request payload for `POST /api/critic/vision` (Edition B Multimodal Vision Critic)."""

    slide_id: str = Field(default="slide-1", description="Slide ID to inspect")
    deck_id: str | None = Field(default=None, description="Optional deck_id to load slide from")
    slide: dict[str, Any] | None = Field(
        default=None,
        description="Optional explicit Slide JSON payload (if inspecting an unsaved canvas state)",
    )
    image_path_or_url: str | None = Field(default=None)
    image_base64: str | None = Field(default=None)
    foreground_hex_override: str | None = Field(default=None)
    background_hex_override: str | None = Field(default=None)
    logo_variant_override: str | None = Field(default=None)
    model_override: str | None = Field(
        default=None,
        description="Optional vision model override (defaults to `gemini-4-neon`; also supports `gemini-4-carbon`, `gemini-4-hydrogen`, `gemini-3.1-flash`)",
    )
    thinking_level: ThinkingLevel = Field(
        default="high",
        description="Gemini 4 thinking level ('low', 'medium', 'high', 'xhigh')",
    )
    brand_path: str | None = Field(default=None)


class LiveVoiceTurnEndpointRequest(BaseModel):
    """Request payload for `POST /api/live/voice-turn` (Edition D Gemini 3.1 Native Audio / Live API)."""

    user_transcript: str | None = Field(
        default=None,
        description="Spoken user utterance transcript (or omit if passing audio_base64_input)",
    )
    audio_base64_input: str | None = Field(
        default=None,
        description="Optional base64-encoded PCM/WAV audio input from microphone",
    )
    voice_name: str = Field(default="Puck", description="Gemini Live voice persona")
    slide_id: str | None = Field(default=None, description="Currently viewed slide on dashboard")
    brand_path: str | None = Field(default=None)


@router.get("/api/models/gemini-suite")
def get_gemini_suite_catalog_endpoint() -> dict[str, Any]:
    """Return the complete Gemini 4 (Neon, Hydrogen, Carbon, Argon), Gemini 3.5 Flash-Lite, Nano Banana 2.1/Pro/Lite, Omni 1.2 & Genie 4 model catalog."""
    return get_phase2_model_catalog()


@router.post("/api/edit/visual/harmonize")
def harmonize_scraped_assets_endpoint(
    request: HarmonizeAssetsEndpointRequest,
) -> dict[str, Any]:
    """Edition A (Use Case 1): Harmonize scraped hero/product images to match brand hex tokens."""
    brand = load_brand(request.brand_path)
    result = harmonize_scraped_assets(
        brand=brand,
        image_urls=request.image_urls,
        frame_style=request.frame_style,
        logo_mode=request.logo_mode,
        use_pro=request.use_pro,
        use_lite=request.use_lite,
        model_override=request.model_override,
        persist_to_brand=request.persist_to_brand,
    )
    return {
        "status": "harmonized",
        "result": result.model_dump(mode="json"),
    }


@router.post("/api/edit/visual/logo-composite")
def logo_composite_endpoint(request: LogoCompositeEndpointRequest) -> dict[str, Any]:
    """Edition A (Use Case 2): Creative Logo Application & Compositing (`product_emboss`, `apparel_stitch`, etc.)."""
    brand = load_brand(request.brand_path)
    result = composite_brand_logo(
        brand=brand,
        prompt=request.prompt,
        logo_mode=request.logo_mode,
        surface_theme=request.surface_theme,
        image_url=request.image_url,
        use_pro=request.use_pro,
        base_template_id=request.base_template_id,
    )
    return {
        "status": "composited",
        "result": result.model_dump(mode="json"),
    }


@router.post("/api/edit/visual/micro-edit")
def micro_edit_visual_endpoint(request: MicroEditEndpointRequest) -> dict[str, Any]:
    """Edition A (Use Case 3): Conversational in-place micro-edits with Qontext rule persistence."""
    brand = load_brand(request.brand_path)
    result = micro_edit_visual(
        brand=brand,
        instruction=request.instruction,
        image_url=request.image_url,
        preserved_elements=request.preserved_elements,
        logo_mode=request.logo_mode,
        use_pro=request.use_pro,
        use_lite=request.use_lite,
        model_override=request.model_override,
        slide_id=request.slide_id,
        save_as_visual_rule=request.save_as_visual_rule,
        base_template_id=request.base_template_id,
    )

    if request.slide_id:
        deck = _load_deck_or_none(request.deck_id)
        if deck is not None:
            for s in deck.slides:
                if s.slide_id == request.slide_id:
                    s.image_url = result.asset_url
                    save_rendered_artifacts(deck=deck, brand=brand)
                    break

    return {
        "status": "micro_edited",
        "result": result.model_dump(mode="json"),
    }


@router.post("/api/critic/vision")
def vision_critic_endpoint(request: VisionCriticEndpointRequest) -> dict[str, Any]:
    """Edition B: Multimodal Vision Critic (`gemini-3.1-flash` Vision) for rendered slide & canvas snapshots."""
    safe_slide_id = validate_safe_slug(request.slide_id, "slide_id")
    brand = load_brand(request.brand_path)
    target_slide: Slide | None = None

    if request.slide is not None:
        target_slide = Slide.model_validate(request.slide)
    else:
        deck = _load_deck_or_none(request.deck_id)
        if deck is not None:
            for s in deck.slides:
                if s.slide_id == safe_slide_id:
                    target_slide = s
                    break
        if target_slide is None:
            target_slide = Slide(
                slide_id=safe_slide_id,
                layout_type="hero_title",
                theme_variant="dark",
                headline=f"{brand.identity.name}: {brand.identity.tagline or 'Executive Overview'}",
                subheadline=brand.identity.mission,
                body_blocks=["Key capability 1", "Key capability 2", "Key capability 3"],
            )

    report = critique_slide_visual_multimodal(
        brand=brand,
        slide=target_slide,
        image_path_or_url=request.image_path_or_url or target_slide.image_url,
        image_base64=request.image_base64,
        foreground_hex_override=request.foreground_hex_override,
        background_hex_override=request.background_hex_override,
        logo_variant_override=request.logo_variant_override,
        model_override=request.model_override,
        thinking_level=request.thinking_level,
    )
    return {
        "status": "inspected",
        "vision_critique": report.model_dump(mode="json"),
    }


@router.post("/api/edit/copy-inline")
def inline_copy_tweak_endpoint(
    request: InlineCopyTweakRequest,
    brand_path: str | None = None,
) -> dict[str, Any]:
    """Edition C: Ultra-Fast Inline Copy Tweaks (`gemini-3.1-flash-lite`) for hover actions."""
    brand = load_brand(brand_path)
    result = tweak_copy_inline(brand=brand, request=request)
    return {
        "status": "tweaked",
        "tweak": result.model_dump(mode="json"),
    }


@router.post("/api/generate/motion")
def generate_motion_endpoint(
    request: VeoMotionRequest,
    brand_path: str | None = None,
) -> dict[str, Any]:
    """Edition D: Veo 3 (`veo-3.0-generate-001`) animated title slide background & 5s rotating merch reel."""
    brand = load_brand(brand_path)
    result = generate_veo_motion_asset(brand=brand, request=request)
    return {
        "status": "generated",
        "motion": result.model_dump(mode="json"),
    }


@router.post("/api/live/voice-turn")
def live_voice_turn_endpoint(request: LiveVoiceTurnEndpointRequest) -> dict[str, Any]:
    """Edition D: Gemini 3.1 Native Audio / Live API (`gemini-3.1-flash-native-audio`) voice advisor turn."""
    brand = load_brand(request.brand_path)
    result = run_live_voice_advisor_turn(
        brand=brand,
        user_transcript=request.user_transcript,
        audio_base64_input=request.audio_base64_input,
        voice_name=request.voice_name,
        slide_id=request.slide_id,
    )
    return {
        "status": "completed",
        "voice_turn": result.model_dump(mode="json"),
    }


class CheckSebastianRulesRequest(BaseModel):
    """Request payload for `POST /api/brand/check-rules` (Sebastian's exact `check_spec` CIEDE2000 & font verifier)."""

    brand_path: str | None = Field(default=None)
    candidate_colors: list[str] = Field(
        default_factory=list,
        description="Hex colors to check against confirmed tokens, `banned` colors, and `tolerance_de00: 2`",
    )
    candidate_fonts: list[str] = Field(
        default_factory=list,
        description="Font families to check against confirmed typefaces and `banned` fonts",
    )


class GeneratePlannedDocumentRequest(BaseModel):
    """Request payload for `POST /api/generate/document` (Sebastian's `document_plan` touchpoint generator)."""

    doc_type: PlannedDocType = Field(
        default="offer",
        description="Document type from Sebastian's onboarding `document_plan` ('offer', 'datasheet', 'invoice', 'delivery-note', 'quality-plan', 'business-letter', 'email-signature')",
    )
    custom_focus: str | None = Field(
        default=None,
        description="Optional focus or project title for the document",
    )
    model_override: str | None = Field(
        default=None,
        description="Model invoking the document template tool (defaults to `gemini-4-hydrogen`)",
    )
    brand_path: str | None = Field(default=None)


@router.get("/api/skills")
def get_design_skills_endpoint() -> dict[str, Any]:
    """Return all loaded deterministic design skills (`sebastian-design-tokens`, `slide-archetype-system`, `business-document-templates`) and slot blueprints."""
    return summarize_skills_for_tool_context()


@router.get("/api/brand/sebastian-tokens")
def get_sebastian_design_tokens_endpoint(
    brand_path: str | None = None,
) -> dict[str, Any]:
    """Return the complete compiled Sebastian DTCG token bundle (`markedown.onboarding/v0.1` + OKLCH companions + CIEDE2000 rules)."""
    brand = load_brand(brand_path)
    bundle = compile_sebastian_design_tokens(brand)
    return {
        "status": "compiled",
        "brand_id": brand.brand_id,
        "token_bundle": bundle.model_dump(mode="json"),
    }


@router.post("/api/brand/check-rules")
def check_sebastian_rules_endpoint(
    request: CheckSebastianRulesRequest,
) -> dict[str, Any]:
    """Execute Sebastian's exact `check_spec` rules (`color_equals` with CIEDE2000 `tolerance_de00: 2` and `font_family`) on demand."""
    brand = load_brand(request.brand_path)
    bundle = compile_sebastian_design_tokens(brand)
    report = evaluate_sebastian_rules(
        brand=brand,
        tokens_by_path=bundle.tokens_by_path,
        rules=bundle.rules,
        candidate_colors=request.candidate_colors,
        candidate_fonts=request.candidate_fonts,
        accident_colors=bundle.accident_tokens_isolated,
    )
    color_diagnostics = []
    for hx in request.candidate_colors:
        if hx.startswith("#"):
            try:
                color_diagnostics.append(
                    {
                        "hex": hx.upper(),
                        "oklch": hex_to_oklch(hx),
                        "is_neutral": is_neutral(hx),
                        "de00_to_primary": round(
                            delta_e_00(hx, brand.visuals.colors.primary), 2
                        ),
                    }
                )
            except (ValueError, TypeError):
                continue

    return {
        "brand_id": brand.brand_id,
        "rule_evaluation": report.model_dump(mode="json"),
        "color_diagnostics": color_diagnostics,
    }


@router.post("/api/generate/document")
def generate_planned_document_endpoint(
    request: GeneratePlannedDocumentRequest,
) -> dict[str, Any]:
    """Generate an A4/digital business document from Sebastian's `document_plan` via deterministic skill templates and DTCG tokens."""
    brand = load_brand(request.brand_path)
    active_model = request.model_override or GEMINI_4_HYDROGEN_MODEL
    rendered = render_planned_document(
        brand=brand,
        doc_type=request.doc_type,
        custom_focus=request.custom_focus,
        model_used=active_model,
        brand_path=request.brand_path,
    )
    return {
        "status": "generated",
        "supported_doc_types": list(SUPPORTED_PLANNED_DOC_TYPES),
        "document": rendered.model_dump(mode="json"),
    }


class GenerateSvgEndpointRequest(BaseModel):
    """Request payload for `POST /api/generate/svg` (Neon SVG Studio)."""

    prompt: str = Field(..., min_length=3, description="Prompt describing the SVG visual to synthesize")
    category: SvgCategory = Field(
        default="auto",
        description="One of: 'auto', 'editorial_illustration', 'technical_blueprint', 'system_architecture', 'data_infographic', 'social_card', 'logo_lockup'",
    )
    aspect_ratio: str = Field(default="16:10", description="Aspect ratio ('16:10', '16:9', '1:1', '4:3', '1200x630')")
    surface_theme: Literal["auto", "light", "dark"] = Field(default="auto")
    model_override: str | None = Field(default=None)
    brand_path: str | None = Field(default=None)


class GenerateMerchItemEndpointRequest(BaseModel):
    """Request payload for `POST /api/generate/merch` (Single Brand Merch Studio Item)."""

    item_type: MerchItemType = Field(
        default="apparel",
        description="One of: 'apparel', 'tote_bag', 'drinkware', 'notebook_stationery', 'packaging_box', 'event_signage', 'sticker_lanyard'",
    )
    prompt: str = Field(default="", description="Optional campaign/custom creative direction")
    colorway: str = Field(default="auto", description="Target garment/body colorway ('auto', 'dark', 'light', 'primary', 'accent', or #RRGGBB)")
    finish_mode: MerchFinishMode = Field(default="auto")
    surface_theme: Literal["auto", "dark", "light"] = Field(default="auto")
    base_template_id: str | None = Field(default=None)
    base_image_url: str | None = Field(default=None)
    use_pro: bool = Field(default=True)
    brand_path: str | None = Field(default=None)


class GenerateMerchStudioLookbookRequest(BaseModel):
    """Request payload for `POST /api/generate/merch/lookbook` (Full Merch Studio Lookbook)."""

    campaign_theme: str = Field(default="", description="Optional campaign or event theme")
    item_types: list[MerchItemType] | None = Field(default=None, description="Optional subset of merch silhouettes")
    base_template_overrides: dict[str, str] | None = Field(default=None)
    use_pro: bool = Field(default=True)
    brand_path: str | None = Field(default=None)


class CritiqueArtifactEndpointRequest(BaseModel):
    """Request payload for `POST /api/critic/artifact` (Generalized Artifact Vision & DESIGN.md Critic)."""

    asset_path: str = Field(..., min_length=1, description="Local path or `/outputs/...` URL to inspect")
    artifact_type: str = Field(default="svg", description="Artifact kind ('svg', 'merch', 'motion', 'image')")
    prompt: str = Field(default="")
    model_override: str | None = Field(default=None)
    thinking_level: ThinkingLevel = Field(default="high")
    brand_path: str | None = Field(default=None)


@router.post("/api/generate/svg")
def generate_branded_svg_endpoint(request: GenerateSvgEndpointRequest) -> dict[str, Any]:
    """Generate a brand-locked, DESIGN.md & CIEDE2000 verified vector SVG visual via Neon SVG Studio."""
    brand = load_brand(request.brand_path)
    result = generate_branded_svg(
        brand=brand,
        prompt=request.prompt,
        category=request.category,
        aspect_ratio=request.aspect_ratio,
        surface_theme=request.surface_theme,
        model_override=request.model_override,
        brand_path=request.brand_path,
    )
    return {
        "status": "generated",
        "svg": result.model_dump(mode="json"),
    }


@router.post("/api/generate/merch")
def generate_merch_item_endpoint(request: GenerateMerchItemEndpointRequest) -> dict[str, Any]:
    """Generate a brand-locked physical merch/packaging mockup + CMYK/Pantone production specification."""
    brand = load_brand(request.brand_path)
    result = generate_merch_item(
        brand=brand,
        item_type=request.item_type,
        prompt=request.prompt,
        colorway=request.colorway,
        finish_mode=request.finish_mode,
        surface_theme=request.surface_theme,
        use_pro=request.use_pro,
        brand_path=request.brand_path,
        base_template_id=request.base_template_id,
        base_image_url=request.base_image_url,
    )
    return {
        "status": "generated",
        "merch": result.model_dump(mode="json"),
    }


@router.post("/api/generate/merch/lookbook")
def generate_merch_studio_lookbook_endpoint(
    request: GenerateMerchStudioLookbookRequest | None = None,
) -> dict[str, Any]:
    """Generate a complete, print-ready Merch Studio Lookbook with contoured vector silhouettes & CMYK/Pantone specs."""
    req = request or GenerateMerchStudioLookbookRequest()
    brand = load_brand(req.brand_path)
    result = generate_merch_lookbook(
        brand=brand,
        campaign_theme=req.campaign_theme,
        item_types=req.item_types,
        use_pro=req.use_pro,
        brand_path=req.brand_path,
        base_template_overrides=req.base_template_overrides,
    )
    return {
        "status": "generated",
        "lookbook": result.model_dump(mode="json"),
    }


@router.post("/api/critic/artifact")
def critique_visual_artifact_endpoint(request: CritiqueArtifactEndpointRequest) -> dict[str, Any]:
    """Run generalized multimodal Vision + DESIGN.md + Sebastian CIEDE2000 critique on any generated SVG/merch/motion/image artifact."""
    brand = load_brand(request.brand_path)
    safe_asset = resolve_safe_asset_path(request.asset_path)
    if safe_asset is None:
        raise HTTPException(
            status_code=400,
            detail="Invalid or inaccessible asset_path. Assets must reside in allowed output directories.",
        )
    report = critique_visual_artifact(
        brand=brand,
        asset_path=safe_asset,
        artifact_type=request.artifact_type,
        prompt=request.prompt,
        model_override=request.model_override,
        thinking_level=request.thinking_level,
    )
    return {
        "status": "inspected",
        "vision_critique": report.model_dump(mode="json"),
    }
