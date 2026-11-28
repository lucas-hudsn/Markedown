"""FastAPI Server for Sebastian's Scraper & Ivan's Interactive Dashboard (Step 1.5).

Endpoints:
- `GET  /api/health` — Status & active Gemini model routing
- `GET  /api/brand` — Current `master_brand.json` + CSS custom variables
- `POST /api/brand/sync` — Full brand upload (Sebastian) or partial token patch (Ivan) + Qontext sync
- `POST /api/generate/presentation` — LangGraph presentation generator (JSON or SSE streaming)
- `POST /api/generate/presentation/slide/{slide_id}/regenerate` — Single-slide conversational regeneration
- `POST /api/edit/visual` — Nano Banana 2 / Pro (`gemini-3.1-flash-image` / `gemini-3-pro-image`) visual micro-edits
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from src.agents.gemini_client import (
    CRITIC_MODEL,
    DESIGNER_MODEL,
    LITE_MODEL,
    NANO_BANANA_MODEL,
    NANO_BANANA_PRO_MODEL,
    PLANNER_MODEL,
    is_gemini_configured,
)
from src.agents.graph import build_presentation_graph
from src.agents.nodes.slide_designer import regenerate_single_slide
from src.agents.nodes.visual_editor import edit_visual_asset
from src.agents.state import PresentationState
from src.context.brand_store import (
    DEFAULT_BRAND_PATH,
    ONBOARDING_EXAMPLE_BRAND_PATH,
    ONBOARDING_EXAMPLE_PROFILE_PATH,
    export_brand_schema,
    load_brand,
    patch_brand,
    save_brand,
)
from src.context.qontext_client import (
    get_qontext_client,
    record_artifact_memory,
    sync_brand_to_qontext,
)
from src.design_tools.consistency_tools import (
    audit_color_accessibility,
    lint_copy_consistency,
    validate_visual_prompt,
)
from src.design_tools.kit_builder import build_brand_design_kit
from src.models.brand import BrandMaster, BrandPatchRequest
from src.models.presentation import SlideDeck, SlideLayoutType, ThemeVariant
from src.renderers.html_deck import DEFAULT_OUTPUT_DIR, save_rendered_artifacts

app = FastAPI(
    title="Markedown Agentic Engine API",
    version="0.1.0",
    description=(
        "LangGraph + Qontext + Next-Gen Gemini Suite (Gemini 4 Argon, Gemini 3.1 Flash, "
        "Nano Banana 2 / Pro) backend for Sebastian's onboarding scraper and Ivan's dashboard."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

DEFAULT_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/outputs", StaticFiles(directory=str(DEFAULT_OUTPUT_DIR)), name="outputs")

NODE_PROGRESS_LABELS: dict[str, str] = {
    "load_brand_context": "Loading master_brand.json & querying Qontext memory...",
    "build_brand_design_tools": "Building per-brand Design System Kit & WCAG consistency tools...",
    "narrative_planner": f"Planning narrative arc with {PLANNER_MODEL}...",
    "slide_designer": f"Designing structured slides with {DESIGNER_MODEL}...",
    "visual_editor": f"Editing visuals with Nano Banana 2 ({NANO_BANANA_MODEL})...",
    "brand_critic": f"Checking brand consistency with {CRITIC_MODEL}...",
    "render_artifacts": "Compiling HTML/Reveal.js presentation & JSON AST...",
    "sync_memory_to_qontext": "Syncing presentation decisions to Qontext memory...",
}


class GeneratePresentationRequest(BaseModel):
    """Request payload for `POST /api/generate/presentation`."""

    prompt: str = Field(
        ...,
        min_length=3,
        description="Presentation topic or goal (e.g. 'Create an 8-slide enterprise sales deck')",
    )
    slide_count: int = Field(default=7, ge=3, le=12, description="Target number of slides")
    enable_nano_banana: bool = Field(
        default=True,
        description="Whether to run Nano Banana 2 (`gemini-3.1-flash-image`) visual styling pass",
    )
    stream: bool = Field(
        default=False,
        description="If true, streams Server-Sent Events (SSE) progress updates for Ivan's UI",
    )
    brand_path: str | None = Field(
        default=None, description="Optional override path to master_brand.json"
    )


class RegenerateSlideRequest(BaseModel):
    """Request payload for `POST /api/generate/presentation/slide/{slide_id}/regenerate`."""

    instruction: str = Field(
        ...,
        min_length=2,
        description="User feedback (e.g. 'Make this slide punchier and switch to a dark background')",
    )
    deck_id: str | None = Field(
        default=None,
        description="Target deck_id (defaults to the most recently generated deck)",
    )
    theme_variant: ThemeVariant | None = Field(
        default=None, description="Optional explicit theme override ('light', 'dark', 'accent')"
    )
    layout_type: SlideLayoutType | None = Field(
        default=None, description="Optional explicit layout archetype override"
    )
    persist_rule: bool = Field(
        default=True,
        description="Whether to record this preference in Qontext artifact memory",
    )


class VisualEditRequest(BaseModel):
    """Request payload for `POST /api/edit/visual` (Nano Banana 2 / Pro)."""

    prompt: str = Field(
        ...,
        min_length=3,
        description="Conversational edit instruction (e.g. 'Change background to slate and add amber rim lighting')",
    )
    image_url: str | None = Field(
        default=None, description="Source image/mockup URL or asset path to edit"
    )
    slide_id: str | None = Field(
        default=None,
        description="Optional slide_id in the latest deck to bind the edited image to",
    )
    use_pro: bool = Field(
        default=False,
        description="If true, routes to Nano Banana Pro (`gemini-3-pro-image`) instead of Nano Banana 2 (`gemini-3.1-flash-image`)",
    )
    logo_mode: str = Field(
        default="auto",
        description="Creative logo application mode ('auto', 'subtle_watermark', 'product_emboss', 'apparel_stitch', 'ui_header_badge', 'none')",
    )
    save_as_visual_rule: bool = Field(
        default=False,
        description="If true, appends the instruction to `learned_preferences.visual_edit_rules`",
    )


@app.get("/api/health")
def get_health() -> dict[str, Any]:
    """Return service health and configured Gemini model suite."""
    qontext = get_qontext_client()
    return {
        "status": "ok",
        "gemini_live_configured": is_gemini_configured(),
        "qontext_remote_configured": qontext.is_remote_configured,
        "models": {
            "planner": PLANNER_MODEL,
            "designer": DESIGNER_MODEL,
            "critic": CRITIC_MODEL,
            "inline_lite": LITE_MODEL,
            "nano_banana_2": NANO_BANANA_MODEL,
            "nano_banana_pro": NANO_BANANA_PRO_MODEL,
        },
    }


@app.get("/api/brand")
def get_brand() -> dict[str, Any]:
    """Return the active `master_brand.json`, CSS custom properties, and JSON Schema."""
    brand = load_brand()
    return {
        "brand": brand.model_dump(mode="json"),
        "css_variables": brand.to_css_variables(),
        "schema_path": str(export_brand_schema() and "data/master_brand.schema.json"),
    }


@app.post("/api/brand/sync")
def sync_brand_endpoint(payload: dict[str, Any]) -> dict[str, Any]:
    """Accept Sebastian's full `master_brand.json` OR Ivan's partial token updates and sync to Qontext."""
    try:
        if "identity" in payload and isinstance(payload.get("identity"), dict) and "name" in payload["identity"] and "brand_id" in payload:
            # Full BrandMaster payload from Sebastian's scraper
            brand = BrandMaster.model_validate(payload)
            saved_path = save_brand(brand)
            sync_mode = "full_replace"
        else:
            # Partial token/rule patch from Ivan's dashboard controls
            patch_req = BrandPatchRequest.model_validate(payload)
            brand = patch_brand(patch_req)
            saved_path = DEFAULT_BRAND_PATH
            sync_mode = "partial_patch"
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Invalid brand payload: {exc}") from exc

    qontext_receipt = sync_brand_to_qontext(brand)
    design_kit = build_brand_design_kit(brand)
    return {
        "status": "synced",
        "sync_mode": sync_mode,
        "brand_path": str(saved_path),
        "brand": brand.model_dump(mode="json"),
        "css_variables": brand.to_css_variables(),
        "design_kit": design_kit,
        "qontext": qontext_receipt,
    }


class OnboardingImportRequest(BaseModel):
    """Request payload for `POST /api/onboarding/import` to ingest Sebastian's onboarding output."""

    session_id: str | None = Field(
        default=None,
        description="Optional onboarding session ID to fetch from Sebastian's Next.js onboarding server (http://localhost:3100)",
    )
    onboarding_url: str = Field(
        default="http://localhost:3100",
        description="Base URL of Sebastian's onboarding server",
    )
    use_example: bool = Field(
        default=False,
        description="If true, loads Sebastian's `onboarding/data/examples/example-master_brand.json` specimen",
    )
    brand_path: str | None = Field(
        default=None,
        description="Optional local file path to an exported `master_brand.json` from onboarding",
    )
    save_to_default: bool = Field(
        default=True,
        description="Whether to persist the imported onboarding brand as the active brand",
    )


@app.post("/api/onboarding/import")
def import_onboarding_brand_endpoint(request: OnboardingImportRequest) -> dict[str, Any]:
    """Import a `master_brand.json` produced by Sebastian's onboarding pipeline, sync to Qontext, and build its Design Kit."""
    import httpx

    raw_payload: dict[str, Any] | None = None
    source_desc = ""

    if request.use_example:
        if not ONBOARDING_EXAMPLE_BRAND_PATH.exists():
            raise HTTPException(
                status_code=404,
                detail=f"Onboarding example not found at {ONBOARDING_EXAMPLE_BRAND_PATH}",
            )
        raw_payload = json.loads(ONBOARDING_EXAMPLE_BRAND_PATH.read_text(encoding="utf-8"))
        source_desc = str(ONBOARDING_EXAMPLE_BRAND_PATH)
    elif request.brand_path:
        target = Path(request.brand_path)
        if not target.exists():
            raise HTTPException(status_code=404, detail=f"File not found: {target}")
        raw_payload = json.loads(target.read_text(encoding="utf-8"))
        source_desc = str(target)
    elif request.session_id:
        url = f"{request.onboarding_url.rstrip('/')}/api/master-brand?sessionId={request.session_id}"
        try:
            with httpx.Client(timeout=5.0) as client:
                resp = client.get(url)
                resp.raise_for_status()
                raw_payload = resp.json()
                source_desc = url
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Could not fetch session '{request.session_id}' from onboarding server at {url}: {exc}",
            ) from exc
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide `use_example=True`, `brand_path`, or `session_id` to import from onboarding.",
        )

    brand = BrandMaster.model_validate(raw_payload)
    saved_path = save_brand(brand) if request.save_to_default else None
    qontext_receipt = sync_brand_to_qontext(brand)
    design_kit = build_brand_design_kit(brand)

    profile_summary: dict[str, Any] | None = None
    if request.use_example and ONBOARDING_EXAMPLE_PROFILE_PATH.exists():
        full_profile = json.loads(ONBOARDING_EXAMPLE_PROFILE_PATH.read_text(encoding="utf-8"))
        profile_summary = {
            "schema": full_profile.get("schema"),
            "tokens_count": len(full_profile.get("tokens", [])),
            "rules_count": len(full_profile.get("rules", [])),
            "evidence_count": len(full_profile.get("evidence", [])),
            "questions_count": len(full_profile.get("questions", [])),
        }

    return {
        "status": "imported",
        "source": source_desc,
        "saved_path": str(saved_path) if saved_path else None,
        "brand": brand.model_dump(mode="json"),
        "css_variables": brand.to_css_variables(),
        "onboarding_profile_summary": profile_summary,
        "design_kit": design_kit,
        "qontext": qontext_receipt,
    }


class ConsistencyCheckRequest(BaseModel):
    """Request payload for `POST /api/brand/consistency-check`."""

    headlines: list[str] = Field(default_factory=list, description="Headlines to lint")
    bullet_groups: list[list[str]] = Field(
        default_factory=list, description="Slide/section bullet lists to lint"
    )
    visual_prompt: str | None = Field(
        default=None, description="Optional visual prompt to enrich & validate with brand tokens"
    )


@app.get("/api/brand/design-kit")
@app.post("/api/brand/design-kit")
def generate_brand_design_kit_endpoint() -> dict[str, Any]:
    """Compile and return the active brand's Design System Kit (CSS, Tailwind, W3C tokens, WCAG audit & Workbench HTML)."""
    brand = load_brand()
    kit = build_brand_design_kit(brand)
    wcag = audit_color_accessibility(brand)
    return {
        "status": "generated",
        "brand_id": brand.brand_id,
        "design_kit": kit,
        "wcag_audit": wcag.model_dump(mode="json"),
    }


@app.post("/api/brand/consistency-check")
def check_brand_consistency_endpoint(request: ConsistencyCheckRequest) -> dict[str, Any]:
    """Run WCAG accessibility audit, copy consistency linter, and visual prompt token lock."""
    brand = load_brand()
    wcag = audit_color_accessibility(brand)
    copy_report = lint_copy_consistency(
        brand=brand,
        headlines=request.headlines,
        bullet_groups=request.bullet_groups,
    )
    visual_report = (
        validate_visual_prompt(brand, request.visual_prompt)
        if request.visual_prompt
        else None
    )
    return {
        "brand_id": brand.brand_id,
        "wcag_audit": wcag.model_dump(mode="json"),
        "copy_lint": copy_report,
        "visual_prompt_validation": visual_report,
    }


def _sse_event(event_type: str, data: dict[str, Any]) -> str:
    return f"event: {event_type}\ndata: {json.dumps(data)}\n\n"


@app.post("/api/generate/presentation")
def generate_presentation_endpoint(
    request: GeneratePresentationRequest,
    stream: bool = Query(default=False, description="Enable SSE streaming via query param"),
) -> Any:
    """Run the LangGraph presentation workflow (supports synchronous JSON and SSE streaming)."""
    graph = build_presentation_graph()
    initial_state: PresentationState = {
        "brand_path": request.brand_path or str(DEFAULT_BRAND_PATH),
        "user_prompt": request.prompt,
        "slide_count": request.slide_count,
        "enable_nano_banana": request.enable_nano_banana,
        "revision_count": 0,
        "max_revisions": 2,
        "events": [],
    }

    if request.stream or stream:
        def event_generator() -> Iterator[str]:
            final_state: PresentationState = dict(initial_state)  # type: ignore[assignment]
            for step_output in graph.stream(initial_state):
                for node_name, node_state in step_output.items():
                    final_state.update(node_state)  # type: ignore[typeddict-item]
                    latest_event = (
                        final_state.get("events", [])[-1]
                        if final_state.get("events")
                        else {}
                    )
                    yield _sse_event(
                        "progress",
                        {
                            "node": node_name,
                            "status_text": NODE_PROGRESS_LABELS.get(node_name, node_name),
                            "detail": latest_event,
                        },
                    )

            deck: SlideDeck = final_state["deck"]
            critique = final_state["critique"]
            artifacts = final_state["rendered_artifacts"]
            yield _sse_event(
                "complete",
                {
                    "deck_id": deck.deck_id,
                    "deck": deck.model_dump(mode="json"),
                    "critique": critique.model_dump(mode="json"),
                    "artifacts": artifacts,
                    "html_preview_url": f"/outputs/{deck.deck_id}/deck.html",
                },
            )

        return StreamingResponse(event_generator(), media_type="text/event-stream")

    final_state = graph.invoke(initial_state)
    deck = final_state["deck"]
    critique = final_state["critique"]
    artifacts = final_state["rendered_artifacts"]

    return {
        "status": "completed",
        "deck_id": deck.deck_id,
        "deck": deck.model_dump(mode="json"),
        "critique": critique.model_dump(mode="json"),
        "artifacts": artifacts,
        "html_preview_url": f"/outputs/{deck.deck_id}/deck.html",
        "events": final_state.get("events", []),
    }


def _load_target_deck(deck_id: str | None = None) -> tuple[SlideDeck, Path]:
    if deck_id:
        candidate = DEFAULT_OUTPUT_DIR / deck_id / "deck.json"
    else:
        candidate = DEFAULT_OUTPUT_DIR / "latest_deck.json"

    if not candidate.exists():
        raise HTTPException(
            status_code=404,
            detail=f"Deck not found at {candidate}. Generate a presentation first.",
        )
    raw = json.loads(candidate.read_text(encoding="utf-8"))
    return SlideDeck.model_validate(raw), candidate


@app.post("/api/generate/presentation/slide/{slide_id}/regenerate")
def regenerate_slide_endpoint(
    slide_id: str,
    request: RegenerateSlideRequest,
) -> dict[str, Any]:
    """Regenerate a single slide given user feedback and re-render the HTML/JSON deck."""
    deck, _ = _load_target_deck(request.deck_id)
    brand = load_brand()

    target_idx: int | None = None
    for idx, s in enumerate(deck.slides):
        if s.slide_id == slide_id:
            target_idx = idx
            break

    if target_idx is None:
        raise HTTPException(
            status_code=404,
            detail=f"Slide '{slide_id}' not found in deck '{deck.deck_id}'.",
        )

    updated_slide = regenerate_single_slide(
        brand=brand,
        slide=deck.slides[target_idx],
        instruction=request.instruction,
        theme_variant=request.theme_variant,
        layout_type=request.layout_type,
    )
    deck.slides[target_idx] = updated_slide
    artifacts = save_rendered_artifacts(deck=deck, brand=brand)

    if request.persist_rule:
        record_artifact_memory(
            brand_id=brand.brand_id,
            artifact_type="slide_regeneration",
            summary=f"Regenerated {slide_id} in {deck.deck_id}: '{request.instruction}'",
            new_rules=[request.instruction],
        )

    return {
        "status": "regenerated",
        "deck_id": deck.deck_id,
        "slide_id": slide_id,
        "slide": updated_slide.model_dump(mode="json"),
        "deck": deck.model_dump(mode="json"),
        "artifacts": artifacts,
        "html_preview_url": f"/outputs/{deck.deck_id}/deck.html",
    }


@app.post("/api/edit/visual")
def edit_visual_endpoint(request: VisualEditRequest) -> dict[str, Any]:
    """Dedicated Nano Banana 2 / Pro endpoint for conversational image & product edits."""
    brand = load_brand()
    result = edit_visual_asset(
        brand=brand,
        prompt=request.prompt,
        image_url=request.image_url,
        use_pro=request.use_pro,
        logo_mode=request.logo_mode,
    )

    if request.save_as_visual_rule:
        brand = patch_brand(
            BrandPatchRequest(append_visual_edit_rules=[request.prompt])
        )
        sync_brand_to_qontext(brand)

    record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="nano_banana_visual_edit",
        summary=f"Edited visual ({result['model']}): '{request.prompt}' -> {result['asset_url']}",
        new_rules=[request.prompt] if request.save_as_visual_rule else None,
    )

    # Optionally bind to a slide in the latest deck if slide_id is provided
    if request.slide_id:
        try:
            deck, _ = _load_target_deck()
            for slide in deck.slides:
                if slide.slide_id == request.slide_id:
                    slide.image_url = result["asset_path"]
                    save_rendered_artifacts(deck=deck, brand=brand)
                    break
        except HTTPException:
            pass

    return {
        "status": "edited",
        "visual": result,
    }
