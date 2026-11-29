"""FastAPI Server for Sebastian's Onboarding Pipeline & Ivan's Interactive Dashboard (Step 1.5).

Endpoints:
- `GET  /api/health` — Status & active Gemini model routing
- `GET  /api/brand` — Current `master_brand.json` + CSS custom variables
- `POST /api/brand/sync` — Full brand upload (Sebastian) or partial token patch (Ivan) + DESIGN.md compile/lint/diff + Qontext sync
- `GET  /api/brand/design-md` — Returns the compiled per-brand `DESIGN.md` specification + spec lint report
- `POST /api/brand/lint` — Runs `lint_design_md`, `lint_artifact_against_design_md`, WCAG audit, and diff check on demand
- `POST /api/generate/presentation` — LangGraph presentation generator (JSON or SSE streaming)
- `POST /api/generate/presentation/slide/{slide_id}/regenerate` — Single-slide conversational regeneration + DESIGN.md re-lint
- `POST /api/edit/visual` — Nano Banana 2 / Pro (`gemini-3.1-flash-image` / `gemini-3-pro-image`) visual micro-edits
"""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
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
from src.api.advisor_router import router as advisor_router
from src.api.phase2_router import router as phase2_router
from src.api.workflows_router import router as workflows_router
from src.assets.base_catalog import BUILTIN_BASE_TEMPLATES_DIR

try:
    from src.api.holistic_router import router as holistic_router
except ImportError:
    holistic_router = None
try:
    from src.api.workspace_router import router as workspace_router
except ImportError:
    workspace_router = None
try:
    from src.api.graph_router import router as graph_router
except ImportError:
    graph_router = None
from src.context.brand_store import (
    DEFAULT_BRAND_PATH,
    LIVE_MASTER_BRAND_PATH,
    ONBOARDING_EXAMPLE_BRAND_PATH,
    ONBOARDING_EXAMPLE_PROFILE_PATH,
    export_brand_schema,
    load_brand,
    patch_brand,
    save_brand,
)
from src.context.clickhouse_store import (
    get_clickhouse_status,
    upsert_artifact_to_db,
    upsert_brand_to_db,
)
from src.context.qontext_client import (
    get_qontext_client,
    record_artifact_memory,
    sync_brand_to_qontext,
)
from src.design_tools.adaptive_theme import build_adaptive_theme
from src.design_tools.consistency_tools import (
    audit_color_accessibility,
    lint_copy_consistency,
    validate_visual_prompt,
)
from src.design_tools.design_md import (
    compile_design_md,
    diff_design_md,
    lint_artifact_against_design_md,
    lint_design_md,
)
from src.design_tools.designspecs_validator import (
    audit_design_md_designspecs,
    detect_framework_defaults_and_plausibility,
)
from src.design_tools.figma_eval import evaluate_artifact_figma_eval
from src.design_tools.kit_builder import DEFAULT_KITS_DIR, build_brand_design_kit
from src.models.brand import BrandMaster, BrandPatchRequest
from src.models.presentation import SlideDeck, SlideLayoutType, ThemeVariant
from src.renderers.html_deck import DEFAULT_OUTPUT_DIR, save_rendered_artifacts
from src.security import (
    build_security_headers,
    get_cors_settings,
    resolve_contained_path,
    resolve_safe_brand_path,
    validate_onboarding_base_url,
    validate_safe_slug,
    validate_session_id,
)

logger = logging.getLogger(__name__)

app = FastAPI(
    title="Markedown Agentic Engine API",
    version="0.2.0",
    description=(
        "DESIGN.md + LangGraph + Qontext + Next-Gen Gemini Suite (Gemini 4 Argon, Gemini 3.1 Flash, "
        "Nano Banana 2 / Pro) backend for Sebastian's onboarding pipeline and Ivan's dashboard."
    ),
)

_cors_origins, _cors_credentials = get_cors_settings()
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=_cors_credentials,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Requested-With", "Accept"],
)


@app.middleware("http")
async def add_security_headers_middleware(request: Request, call_next: Any) -> Any:
    """Attach OWASP security headers to every HTTP response."""
    response = await call_next(request)
    for header_name, header_val in build_security_headers(request.url.path).items():
        response.headers.setdefault(header_name, header_val)
    return response


@app.exception_handler(ValueError)
async def value_error_exception_handler(request: Request, exc: ValueError) -> JSONResponse:
    """Return a clean 400 Bad Request for path/slug/URL validation errors without leaking internals."""
    logger.warning("Validation error on %s: %s", request.url.path, exc)
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.exception_handler(FileNotFoundError)
async def file_not_found_exception_handler(request: Request, exc: FileNotFoundError) -> JSONResponse:
    """Return a clean 404 Not Found without exposing server filesystem paths."""
    logger.warning("Resource not found on %s: %s", request.url.path, exc)
    return JSONResponse(status_code=404, content={"detail": "Requested resource not found."})

DEFAULT_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/outputs", StaticFiles(directory=str(DEFAULT_OUTPUT_DIR)), name="outputs")
BUILTIN_BASE_TEMPLATES_DIR.mkdir(parents=True, exist_ok=True)
app.mount(
    "/base-templates",
    StaticFiles(directory=str(BUILTIN_BASE_TEMPLATES_DIR)),
    name="base_templates",
)
UI_DIR = Path(__file__).resolve().parents[1] / "ui"
UI_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/app", StaticFiles(directory=str(UI_DIR)), name="unified_ui")
app.include_router(advisor_router)
app.include_router(phase2_router)
app.include_router(workflows_router)
if holistic_router is not None:
    app.include_router(holistic_router)
if workspace_router is not None:
    app.include_router(workspace_router)
if graph_router is not None:
    app.include_router(graph_router)


@app.get("/", include_in_schema=False)
def serve_unified_app() -> FileResponse:
    """Serve the streamlined Unified Markedown App connecting Onboarding, Platform, and Creation Studio."""
    index_file = UI_DIR / "index.html"
    if not index_file.is_file():
        raise HTTPException(status_code=404, detail="Unified app frontend not found.")
    return FileResponse(index_file, media_type="text/html; charset=utf-8")

NODE_PROGRESS_LABELS: dict[str, str] = {
    "load_brand_context": "Loading master_brand.json & querying Qontext memory...",
    "build_brand_design_tools": "Compiling & linting DESIGN.md + WCAG consistency tools...",
    "narrative_planner": f"Planning narrative arc with {PLANNER_MODEL}...",
    "slide_designer": f"Designing structured slides with {DESIGNER_MODEL}...",
    "visual_editor": f"Editing visuals with Nano Banana 2 ({NANO_BANANA_MODEL})...",
    "brand_critic": f"Linting & critiquing against DESIGN.md with {CRITIC_MODEL}...",
    "vision_and_decision": "Running Multimodal Vision QA, Market Appeal & Gemini Decision Gate...",
    "targeted_slide_repair": f"Applying targeted slide repairs with {DESIGNER_MODEL}...",
    "render_artifacts": "Compiling HTML/Reveal.js presentation & JSON AST...",
    "sync_memory_to_qontext": "Syncing presentation summary & DESIGN.md receipt to Qontext...",
}


class GeneratePresentationRequest(BaseModel):
    """Request payload for `POST /api/generate/presentation`."""

    prompt: str = Field(
        ...,
        min_length=3,
        description="Presentation topic or goal (e.g. 'Create a 6-slide precision CNC capabilities pitch deck')",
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
    review_mode: str = Field(
        default="autonomous",
        description="Review governance mode ('autonomous', 'final_approval', 'staged_checkpoints')",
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
    brand_path: str | None = Field(
        default=None,
        description="Optional override path to master_brand.json",
    )


class VisualEditRequest(BaseModel):
    """Request payload for `POST /api/edit/visual` (Nano Banana 2 / Pro)."""

    prompt: str = Field(
        ...,
        min_length=3,
        description="Conversational edit instruction (e.g. 'Highlight Ø 28.00 mm ± 0.01 mm tolerance in Amber')",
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
    brand_path: str | None = Field(
        default=None,
        description="Optional override path to master_brand.json",
    )


@app.get("/api/health")
def get_health() -> dict[str, Any]:
    """Return service health, ClickHouse connectivity, and configured Gemini model suite."""
    qontext = get_qontext_client()
    return {
        "status": "ok",
        "gemini_live_configured": is_gemini_configured(),
        "qontext_remote_configured": qontext.is_remote_configured,
        "clickhouse": get_clickhouse_status(),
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
    """Accept Sebastian's full `master_brand.json` OR Ivan's partial token updates, compile/lint/diff `DESIGN.md`, and sync to Qontext."""
    prev_brand: BrandMaster | None = None
    try:
        prev_brand = load_brand()
    except (OSError, ValueError):
        prev_brand = None

    try:
        if (
            "identity" in payload
            and isinstance(payload.get("identity"), dict)
            and "name" in payload["identity"]
            and "brand_id" in payload
        ):
            brand = BrandMaster.model_validate(payload)
            saved_path = save_brand(brand, path=LIVE_MASTER_BRAND_PATH)
            sync_mode = "full_replace"
        else:
            patch_req = BrandPatchRequest.model_validate(payload)
            brand = patch_brand(patch_req)
            saved_path = DEFAULT_BRAND_PATH
            sync_mode = "partial_patch"
    except Exception as exc:
        logger.warning("Brand sync validation failed: %s", exc)
        raise HTTPException(
            status_code=422,
            detail="Invalid brand payload. Verify schema fields and token formats.",
        ) from exc

    prev_md = compile_design_md(prev_brand) if prev_brand else None
    design_kit = build_brand_design_kit(brand)
    curr_md_path = Path(design_kit["design_md_path"])
    curr_md = curr_md_path.read_text(encoding="utf-8") if curr_md_path.exists() else compile_design_md(brand)
    diff_report = diff_design_md(prev_md, curr_md, previous_brand=prev_brand, current_brand=brand)
    design_kit["design_md_diff"] = diff_report.model_dump(mode="json")

    qontext_receipt = sync_brand_to_qontext(brand)
    upsert_brand_to_db(brand)
    if diff_report.has_changes:
        record_artifact_memory(
            brand_id=brand.brand_id,
            artifact_type="design_md_sync",
            summary=diff_report.summary,
            new_rules=diff_report.added_rules[:5] if diff_report.added_rules else None,
        )

    return {
        "status": "synced",
        "sync_mode": sync_mode,
        "brand_path": str(saved_path),
        "brand": brand.model_dump(mode="json"),
        "css_variables": brand.to_css_variables(),
        "design_kit": design_kit,
        "design_md_lint": design_kit["design_md_lint"],
        "design_md_diff": diff_report.model_dump(mode="json"),
        "qontext": qontext_receipt,
    }


@app.get("/api/brand/design-md")
def get_brand_design_md_endpoint(
    brand_path: str | None = Query(default=None, description="Optional path to master_brand.json"),
) -> dict[str, Any]:
    """Return the compiled per-brand `DESIGN.md` specification, `@google/design.md` 0.4.0 audit, and spec lint report."""
    brand = load_brand(brand_path) if brand_path else load_brand()
    kit = build_brand_design_kit(brand)
    design_md_path = Path(kit["design_md_path"])
    design_md_text = design_md_path.read_text(encoding="utf-8")
    lint_report = lint_design_md(design_md_text, brand=brand)
    return {
        "brand_id": brand.brand_id,
        "design_md_path": str(design_md_path),
        "design_md_url": kit["design_md_url"],
        "design_md": design_md_text,
        "design_md_v04_url": kit.get("design_md_v04_url"),
        "design_md_v04_audit": kit.get("design_md_v04_audit"),
        "default_plausibility": kit.get("default_plausibility"),
        "lint_report": lint_report.model_dump(mode="json"),
        "wcag_score": kit["wcag_score"],
    }


@app.get("/api/brand/adaptive-theme")
def get_brand_adaptive_theme_endpoint(
    brand_path: str | None = Query(default=None, description="Optional path to master_brand.json"),
    density: str | None = Query(
        default=None,
        description="Optional density tonality override ('functional' | 'regular' | 'expressive' | 'compact' | 'balanced' | 'spacious')",
    ),
) -> dict[str, Any]:
    """Return the compiled DB UX Theme Builder adaptive theme bundle (15-step ramps, 40 speaking tokens, 3 density tonalities, CSS & DTCG 2025.10)."""
    brand = load_brand(brand_path) if brand_path else load_brand()
    bundle = build_adaptive_theme(brand, density_override=density)
    return {
        "brand_id": bundle.brand_id,
        "brand_name": bundle.brand_name,
        "active_tonality": bundle.active_tonality,
        "default_color_scheme": bundle.default_color_scheme,
        "luminance_steps": bundle.luminance_steps,
        "accessibility_summary": bundle.accessibility_summary,
        "css_variables_light": bundle.css_variables_light,
        "css_variables_dark": bundle.css_variables_dark,
        "density_css_variables": bundle.density_css_variables,
        "css_stylesheet": bundle.to_css_stylesheet(),
        "style_dictionary": bundle.to_style_dictionary_json(),
        "dtcg_2025": bundle.to_w3c_dtcg_2025(),
        "families": {
            name: {
                "origin": fam.origin,
                "origin_states": fam.origin_states.model_dump(mode="json"),
                "steps": [st.model_dump(mode="json") for st in fam.steps],
                "speaking_tokens_count": len(fam.speaking_tokens),
            }
            for name, fam in bundle.families.items()
        },
    }


class FigmaEvalRequest(BaseModel):
    """Request payload for `POST /api/brand/figma-eval`."""

    brand_path: str | None = Field(default=None, description="Optional path to master_brand.json")
    artifact_type: str = Field(
        default="presentation",
        description="Artifact kind ('presentation', 'landing_page', 'business_document', 'sales_collateral', 'brand_svg', 'merch_pack', 'motion_reel')",
    )
    artifact_id: str | None = Field(default=None, description="Optional human-readable artifact identifier")
    deck_id: str | None = Field(default=None, description="Optional deck_id to evaluate from outputs/")
    html_content: str | None = Field(default=None, description="Optional inline HTML markup to evaluate")
    svg_content: str | None = Field(default=None, description="Optional inline SVG markup to evaluate")


@app.post("/api/brand/figma-eval")
def evaluate_figma_eval_endpoint(request: FigmaEvalRequest) -> dict[str, Any]:
    """Run FigmaEval `G0` prerequisite gate + 22-criterion rubric evaluation and return defect-localized repair directives."""
    brand = load_brand(request.brand_path) if request.brand_path else load_brand()
    deck_obj: SlideDeck | None = None
    html_text = request.html_content
    if request.deck_id:
        deck_obj, deck_json_path = _load_target_deck(request.deck_id)
        html_candidate = deck_json_path.parent / "deck.html"
        if html_text is None and html_candidate.exists():
            html_text = html_candidate.read_text(encoding="utf-8")
    elif html_text is None and request.svg_content is None and (DEFAULT_OUTPUT_DIR / "latest_deck.json").exists():
        try:
            deck_obj, _ = _load_target_deck(None)
            html_candidate = DEFAULT_OUTPUT_DIR / "latest_deck.html"
            if html_candidate.exists():
                html_text = html_candidate.read_text(encoding="utf-8")
        except (OSError, ValueError, HTTPException):
            deck_obj = None

    report = evaluate_artifact_figma_eval(
        brand=brand,
        artifact_type=request.artifact_type,
        artifact_id=request.artifact_id or request.deck_id,
        deck=deck_obj,
        html_content=html_text,
        svg_content=request.svg_content,
        enable_live_vlm=False,
    )
    return report.model_dump(mode="json")


class BrandLintRequest(BaseModel):
    """Request payload for `POST /api/brand/lint` (Step 1.5 & 1.6)."""

    brand_path: str | None = Field(default=None, description="Optional path to master_brand.json")
    design_md: str | None = Field(
        default=None, description="Optional custom DESIGN.md content to lint and diff against active brand"
    )
    deck_id: str | None = Field(
        default=None, description="Optional deck_id to lint against DESIGN.md"
    )
    headlines: list[str] = Field(default_factory=list, description="Optional headlines to lint")
    bullet_groups: list[list[str]] = Field(
        default_factory=list, description="Optional bullet lists to lint"
    )
    visual_prompt: str | None = Field(
        default=None, description="Optional visual prompt to validate against DESIGN.md tokens"
    )


@app.post("/api/brand/lint")
def lint_brand_and_artifacts_endpoint(request: BrandLintRequest | None = None) -> dict[str, Any]:
    """Run the `DESIGN.md` spec linter, artifact/copy/WCAG linter, and diff check on demand (Step 1.5)."""
    req = request or BrandLintRequest()
    brand = load_brand(req.brand_path) if req.brand_path else load_brand()
    canonical_md = compile_design_md(brand)
    target_md = req.design_md if req.design_md is not None else canonical_md

    spec_lint = lint_design_md(target_md, brand=brand)
    wcag = audit_color_accessibility(brand)

    # Check if an existing DESIGN.md on disk differs
    disk_md_path = resolve_contained_path(
        DEFAULT_KITS_DIR, validate_safe_slug(brand.brand_id, "brand_id"), "DESIGN.md"
    )
    prev_md = disk_md_path.read_text(encoding="utf-8") if disk_md_path.exists() else None
    diff_report = diff_design_md(prev_md, target_md, current_brand=brand)

    deck_obj: SlideDeck | None = None
    html_text: str | None = None
    if req.deck_id:
        deck_obj, deck_json_path = _load_target_deck(req.deck_id)
        html_candidate = deck_json_path.parent / "deck.html"
        if html_candidate.exists():
            html_text = html_candidate.read_text(encoding="utf-8")
    elif (DEFAULT_OUTPUT_DIR / "latest_deck.json").exists():
        try:
            deck_obj, deck_json_path = _load_target_deck(None)
            if deck_obj.brand_id != brand.brand_id:
                deck_obj = None
            else:
                html_candidate = DEFAULT_OUTPUT_DIR / "latest_deck.html"
                if html_candidate.exists():
                    html_text = html_candidate.read_text(encoding="utf-8")
        except (OSError, ValueError, HTTPException):
            deck_obj = None

    artifact_lint = lint_artifact_against_design_md(
        brand=brand,
        deck=deck_obj,
        html_content=html_text,
        design_md_text=target_md,
    )
    copy_lint = lint_copy_consistency(
        brand=brand,
        headlines=req.headlines or ([s.headline for s in deck_obj.slides] if deck_obj else []),
        bullet_groups=req.bullet_groups or ([s.body_blocks for s in deck_obj.slides] if deck_obj else []),
    )
    visual_report = (
        validate_visual_prompt(brand, req.visual_prompt) if req.visual_prompt else None
    )
    designspecs_audit = audit_design_md_designspecs(target_md, brand=brand)
    default_plausibility = detect_framework_defaults_and_plausibility(brand)
    figma_eval_report = (
        evaluate_artifact_figma_eval(
            brand=brand,
            artifact_type="presentation",
            artifact_id=deck_obj.deck_id if deck_obj else f"{brand.brand_id}-html",
            deck=deck_obj,
            html_content=html_text,
            enable_live_vlm=False,
        ).model_dump(mode="json")
        if (deck_obj is not None or html_text)
        else None
    )

    return {
        "brand_id": brand.brand_id,
        "design_md_lint": spec_lint.model_dump(mode="json"),
        "designspecs_audit": designspecs_audit.model_dump(mode="json"),
        "default_plausibility": default_plausibility.model_dump(mode="json"),
        "artifact_lint": artifact_lint.model_dump(mode="json"),
        "figma_eval": figma_eval_report,
        "design_md_diff": diff_report.model_dump(mode="json"),
        "wcag_audit": wcag.model_dump(mode="json"),
        "copy_lint": copy_lint,
        "visual_prompt_validation": visual_report,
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
    """Import a `master_brand.json` produced by Sebastian's onboarding pipeline, sync to Qontext, and build its Design Kit + DESIGN.md."""
    import httpx

    raw_payload: dict[str, Any] | None = None
    source_desc = ""

    if request.use_example:
        if not ONBOARDING_EXAMPLE_BRAND_PATH.exists():
            raise HTTPException(
                status_code=404,
                detail="Onboarding example fixture is not available.",
            )
        raw_payload = json.loads(ONBOARDING_EXAMPLE_BRAND_PATH.read_text(encoding="utf-8"))
        source_desc = "onboarding_example"
    elif request.brand_path:
        target = resolve_safe_brand_path(request.brand_path)
        raw_payload = json.loads(target.read_text(encoding="utf-8"))
        source_desc = target.name
    elif request.session_id:
        base_url = validate_onboarding_base_url(request.onboarding_url)
        safe_session_id = validate_session_id(request.session_id)
        endpoint_url = f"{base_url}/api/master-brand"
        try:
            with httpx.Client(timeout=5.0, follow_redirects=False) as client:
                resp = client.get(endpoint_url, params={"sessionId": safe_session_id})
                resp.raise_for_status()
                raw_payload = resp.json()
                source_desc = f"{base_url}/api/master-brand"
        except Exception as exc:
            logger.warning("Onboarding session fetch failed for session '%s': %s", safe_session_id, exc)
            raise HTTPException(
                status_code=502,
                detail="Could not fetch onboarding session from the configured onboarding server.",
            ) from exc
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide `use_example=True`, `brand_path`, or `session_id` to import from onboarding.",
        )

    brand = BrandMaster.model_validate(raw_payload)
    saved_path = save_brand(brand, path=LIVE_MASTER_BRAND_PATH) if request.save_to_default else None

    full_profile: dict[str, Any] | None = None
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

    design_kit = build_brand_design_kit(brand, onboarding_profile=full_profile)
    qontext_receipt = sync_brand_to_qontext(brand)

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
    """Compile and return the active brand's Design System Kit (DESIGN.md, CSS, Tailwind, W3C tokens, WCAG audit & Workbench HTML)."""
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
    resolved_brand_path = (
        str(resolve_safe_brand_path(request.brand_path))
        if request.brand_path
        else str(DEFAULT_BRAND_PATH)
    )
    graph = build_presentation_graph()
    initial_state: PresentationState = {
        "brand_path": resolved_brand_path,
        "user_prompt": request.prompt,
        "slide_count": request.slide_count,
        "enable_nano_banana": request.enable_nano_banana,
        "review_mode": request.review_mode,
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
            complete_payload: dict[str, Any] = {
                "deck_id": deck.deck_id,
                "deck": deck.model_dump(mode="json"),
                "critique": critique.model_dump(mode="json"),
                "design_md_lint": final_state.get("design_md_lint"),
                "artifact_lint": final_state.get("artifact_lint"),
                "artifacts": artifacts,
                "html_preview_url": f"/outputs/{deck.deck_id}/deck.html",
            }
            if final_state.get("decision_verdict") is not None:
                complete_payload["decision_verdict"] = final_state.get("decision_verdict")
            if final_state.get("vision_reports") is not None:
                complete_payload["vision_reports"] = final_state.get("vision_reports")
            if final_state.get("figma_eval") is not None:
                complete_payload["figma_eval"] = final_state.get("figma_eval")
            yield _sse_event("complete", complete_payload)

        return StreamingResponse(event_generator(), media_type="text/event-stream")

    final_state = graph.invoke(initial_state)
    deck = final_state["deck"]
    critique = final_state["critique"]
    artifacts = final_state["rendered_artifacts"]
    try:
        html_path = Path(str(artifacts.get("html_path", "")))
        html_text = html_path.read_text(encoding="utf-8", errors="ignore") if html_path.is_file() and html_path.stat().st_size <= 450_000 else None
        upsert_artifact_to_db(
            deck.brand_id,
            {
                "id": deck.deck_id,
                "name": deck.title,
                "type": f"Pitch deck · {len(deck.slides)} slides",
                "score": int(critique.score),
                "status": "Approved" if critique.passed else "Needs fixes",
                "summary": deck.subtitle or request.prompt[:160],
                "criticFindings": [v.message for v in critique.violations[:8]],
                "previewUrl": f"/outputs/{deck.deck_id}/deck.html",
                "html": html_text,
            },
        )
    except Exception:
        pass

    response_payload: dict[str, Any] = {
        "status": "completed",
        "deck_id": deck.deck_id,
        "deck": deck.model_dump(mode="json"),
        "critique": critique.model_dump(mode="json"),
        "design_md_lint": final_state.get("design_md_lint"),
        "artifact_lint": final_state.get("artifact_lint"),
        "artifacts": artifacts,
        "html_preview_url": f"/outputs/{deck.deck_id}/deck.html",
        "events": final_state.get("events", []),
    }
    if final_state.get("decision_verdict") is not None:
        response_payload["decision_verdict"] = final_state.get("decision_verdict")
    if final_state.get("vision_reports") is not None:
        response_payload["vision_reports"] = final_state.get("vision_reports")
    if final_state.get("figma_eval") is not None:
        response_payload["figma_eval"] = final_state.get("figma_eval")
    return response_payload


def _load_target_deck(deck_id: str | None = None) -> tuple[SlideDeck, Path]:
    if deck_id:
        safe_deck_id = validate_safe_slug(deck_id, "deck_id")
        candidate = resolve_contained_path(DEFAULT_OUTPUT_DIR, safe_deck_id, "deck.json")
    else:
        candidate = resolve_contained_path(DEFAULT_OUTPUT_DIR, "latest_deck.json")

    if not candidate.exists():
        raise HTTPException(
            status_code=404,
            detail="Requested presentation deck not found. Generate a presentation first.",
        )
    raw = json.loads(candidate.read_text(encoding="utf-8"))
    return SlideDeck.model_validate(raw), candidate


@app.post("/api/generate/presentation/slide/{slide_id}/regenerate")
def regenerate_slide_endpoint(
    slide_id: str,
    request: RegenerateSlideRequest,
) -> dict[str, Any]:
    """Regenerate a single slide given user feedback, re-render, and re-lint against `DESIGN.md`."""
    safe_slide_id = validate_safe_slug(slide_id, "slide_id")
    deck, _ = _load_target_deck(request.deck_id)
    brand = load_brand(request.brand_path) if request.brand_path else load_brand()

    target_idx: int | None = None
    for idx, s in enumerate(deck.slides):
        if s.slide_id == safe_slide_id:
            target_idx = idx
            break

    if target_idx is None:
        raise HTTPException(
            status_code=404,
            detail=f"Slide '{safe_slide_id}' not found in deck '{deck.deck_id}'.",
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

    html_content = Path(artifacts["html_path"]).read_text(encoding="utf-8")
    artifact_lint = lint_artifact_against_design_md(
        brand=brand,
        deck=deck,
        html_content=html_content,
    )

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
        "artifact_lint": artifact_lint.model_dump(mode="json"),
        "artifacts": artifacts,
        "html_preview_url": f"/outputs/{deck.deck_id}/deck.html",
    }


@app.post("/api/edit/visual")
def edit_visual_endpoint(request: VisualEditRequest) -> dict[str, Any]:
    """Dedicated Nano Banana 2 / Pro endpoint for conversational image & product edits."""
    brand = load_brand(request.brand_path) if request.brand_path else load_brand()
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
    try:
        upsert_artifact_to_db(
            brand.brand_id,
            {
                "id": Path(str(result.get("asset_url", "visual"))).stem,
                "name": f"{brand.identity.name} Studio Visual",
                "type": f"Visual · {result.get('model', 'Nano Banana')}",
                "score": 95,
                "status": "Approved",
                "summary": request.prompt[:160],
                "imageUrl": result.get("asset_url"),
                "previewUrl": result.get("asset_url"),
                "prompt": request.prompt,
                "model": result.get("model"),
            },
        )
    except Exception:
        pass

    # Optionally bind to a slide in the latest deck if slide_id is provided
    if request.slide_id:
        try:
            deck, _ = _load_target_deck()
            for slide in deck.slides:
                if slide.slide_id == request.slide_id:
                    slide.image_url = result["asset_url"]
                    save_rendered_artifacts(deck=deck, brand=brand)
                    break
        except HTTPException:
            pass

    return {
        "status": "edited",
        "visual": result,
    }


