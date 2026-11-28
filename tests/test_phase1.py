"""Comprehensive End-to-End Test Suite for Phase 1 (Steps 1.1 through 1.5)."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from src.agents.graph import run_presentation_workflow
from src.agents.nodes.brand_critic import evaluate_deck_rules
from src.api.server import app
from src.context.brand_store import (
    DEFAULT_BRAND_PATH,
    DEFAULT_SCHEMA_PATH,
    export_brand_schema,
    load_brand,
    patch_brand,
)
from src.context.qontext_client import QontextClient
from src.models.brand import BrandMaster, BrandPatchRequest
from src.models.presentation import ALL_SLIDE_LAYOUTS, Slide, SlideDeck
from src.renderers.html_deck import render_deck_to_html


def test_step_1_1_brand_schema_and_fixture(tmp_path: Path) -> None:
    """Verify Step 1.1: BrandMaster validation, CSS variables, and JSON Schema export."""
    brand = load_brand(DEFAULT_BRAND_PATH)
    assert isinstance(brand, BrandMaster)
    assert brand.brand_id == "acme-corp"
    assert brand.identity.name == "Acme Corp"

    css_vars = brand.to_css_variables()
    assert css_vars["--brand-primary"] == "#0F172A"
    assert css_vars["--brand-accent"] == "#F59E0B"
    assert "--brand-font-heading" in css_vars

    schema_out = tmp_path / "master_brand.schema.json"
    schema = export_brand_schema(schema_out)
    assert schema_out.exists()
    assert DEFAULT_SCHEMA_PATH.exists()
    assert schema["title"] == "MarkedownMasterBrand"
    assert "identity" in schema["properties"]
    assert "visuals" in schema["properties"]


def test_step_1_2_qontext_memory_adapter_and_local_fallback(tmp_path: Path) -> None:
    """Verify Step 1.2: Qontext sync, local Markdown generation, and context retrieval."""
    brand = load_brand(DEFAULT_BRAND_PATH)
    client = QontextClient(api_key="", local_dir=tmp_path / "qontext_memory")

    receipt = client.sync_brand_to_qontext(brand)
    assert receipt["mode"] == "local_fallback"
    brand_dir = tmp_path / "qontext_memory" / brand.brand_id
    assert (brand_dir / "brand-identity.md").exists()
    assert (brand_dir / "visual-tokens.md").exists()
    assert (brand_dir / "voice-guidelines.md").exists()
    assert (brand_dir / "artifact-history.md").exists()

    context = client.query_brand_context(brand.brand_id, "tone of voice and bullet point rules")
    assert "authoritative" in context
    assert "Limit bullet points to maximum 4 per slide" in context

    hist = client.record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="presentation",
        summary="Created 7-slide investor deck",
        new_rules=["Keep headlines under 8 words."],
    )
    assert Path(hist["history_file"]).exists()
    assert "Keep headlines under 8 words." in Path(hist["history_file"]).read_text(encoding="utf-8")


def test_step_1_3_presentation_models_and_html_renderer() -> None:
    """Verify Step 1.3: All 7 slide archetypes validate and render with CSS variables."""
    brand = load_brand(DEFAULT_BRAND_PATH)
    assert len(ALL_SLIDE_LAYOUTS) == 7

    slides = [
        Slide(
            slide_id=f"slide-{i + 1}",
            layout_type=layout,
            theme_variant="dark" if i == 0 else "light",
            headline=f"Headline for {layout}",
            subheadline="Supporting subheadline",
            body_blocks=["Point A", "Point B"],
            brand_rationale="Aligned with Acme Corp minimal-technical style.",
        )
        for i, layout in enumerate(ALL_SLIDE_LAYOUTS)
    ]
    deck = SlideDeck(
        deck_id="test-deck-7",
        brand_id=brand.brand_id,
        title="Acme Corp All Archetypes Deck",
        slides=slides,
    )
    html_out = render_deck_to_html(deck, brand)
    assert "--brand-primary: #0F172A;" in html_out
    for layout in ALL_SLIDE_LAYOUTS:
        assert f"archetype-{layout}" in html_out


def test_step_1_4_langgraph_workflow_and_critic_loop(tmp_path: Path) -> None:
    """Verify Step 1.4: Full LangGraph pipeline, Gemini 4 Argon / 3.1 Flash routing, and critic."""
    final_state = run_presentation_workflow(
        prompt="Create a 7-slide enterprise sales pitch deck",
        brand_path=str(DEFAULT_BRAND_PATH),
        slide_count=7,
        enable_nano_banana=True,
        output_dir=str(tmp_path / "outputs"),
    )

    deck = final_state["deck"]
    critique = final_state["critique"]
    artifacts = final_state["rendered_artifacts"]

    assert len(deck.slides) == 7
    assert deck.model_routing["planner"] == "gemini-4-argon"
    assert deck.model_routing["designer"] == "gemini-3.1-flash"
    assert deck.model_routing["visual_editor"] == "gemini-3.1-flash-image"
    assert critique.passed is True
    assert critique.score >= 85
    assert Path(artifacts["html_path"]).exists()
    assert Path(artifacts["json_path"]).exists()

    # Also verify BrandCritic catches violations when a slide has >4 bullets or light cover
    bad_deck = deck.model_copy(deep=True)
    bad_deck.slides[0].theme_variant = "light"
    bad_deck.slides[1].body_blocks = ["1", "2", "3", "4", "5"]
    failed_critique = evaluate_deck_rules(bad_deck, final_state["brand"])
    assert len(failed_critique.violations) >= 2
    assert failed_critique.passed is False


def test_step_1_5_fastapi_endpoints_and_sse() -> None:
    """Verify Step 1.5: FastAPI endpoints (/brand/sync, /generate/presentation, SSE, /regenerate, /edit/visual)."""
    client = TestClient(app)

    # 1. Health check
    health_resp = client.get("/api/health")
    assert health_resp.status_code == 200
    assert health_resp.json()["models"]["planner"] == "gemini-4-argon"

    # 2. Brand sync (partial token update from Ivan's dashboard)
    brand_before = load_brand(DEFAULT_BRAND_PATH)
    sync_resp = client.post(
        "/api/brand/sync",
        json={
            "visuals": {"colors": {"accent": "#F59E0B"}},
            "append_presentation_rules": ["Always use dark primary backgrounds for title and section divider slides."],
        },
    )
    assert sync_resp.status_code == 200
    assert sync_resp.json()["status"] == "synced"
    assert sync_resp.json()["css_variables"]["--brand-accent"] == "#F59E0B"

    # 3. Presentation generation (JSON response)
    gen_resp = client.post(
        "/api/generate/presentation",
        json={
            "prompt": "Series A Investor Pitch Deck",
            "slide_count": 7,
            "enable_nano_banana": True,
            "stream": False,
        },
    )
    assert gen_resp.status_code == 200
    gen_data = gen_resp.json()
    deck_id = gen_data["deck_id"]
    assert len(gen_data["deck"]["slides"]) == 7
    assert gen_data["critique"]["score"] >= 85

    # 4. Presentation generation (SSE streaming response for Ivan's UI)
    sse_resp = client.post(
        "/api/generate/presentation",
        json={
            "prompt": "Product Launch Keynote",
            "slide_count": 5,
            "enable_nano_banana": False,
            "stream": True,
        },
    )
    assert sse_resp.status_code == 200
    assert "event: progress" in sse_resp.text
    assert "event: complete" in sse_resp.text
    assert "gemini-4-argon" in sse_resp.text

    # 5. Single slide regeneration
    regen_resp = client.post(
        "/api/generate/presentation/slide/slide-2/regenerate",
        json={
            "deck_id": deck_id,
            "instruction": "Make this slide punchier and switch to a dark background",
            "theme_variant": "dark",
        },
    )
    assert regen_resp.status_code == 200
    regen_data = regen_resp.json()
    assert regen_data["slide"]["slide_id"] == "slide-2"
    assert regen_data["slide"]["theme_variant"] == "dark"

    # 6. Nano Banana 2 visual edit endpoint
    vis_resp = client.post(
        "/api/edit/visual",
        json={
            "prompt": "Place laptop mockup on dark slate pedestal with warm amber rim lighting",
            "image_url": "https://acme.example.com/hero.png",
            "slide_id": "slide-1",
            "use_pro": False,
        },
    )
    assert vis_resp.status_code == 200
    vis_data = vis_resp.json()
    assert vis_data["status"] == "edited"
    assert vis_data["visual"]["model"] == "gemini-3.1-flash-image"
    assert Path(vis_data["visual"]["asset_path"]).exists()

    # 7. Per-brand Design System Kit & Consistency Check endpoints
    kit_resp = client.post("/api/brand/design-kit")
    assert kit_resp.status_code == 200
    kit_data = kit_resp.json()
    assert kit_data["status"] == "generated"
    assert Path(kit_data["design_kit"]["css_path"]).exists()
    assert Path(kit_data["design_kit"]["tailwind_config_path"]).exists()
    assert Path(kit_data["design_kit"]["w3c_tokens_path"]).exists()
    assert Path(kit_data["design_kit"]["workbench_html_path"]).exists()

    lint_resp = client.post(
        "/api/brand/consistency-check",
        json={
            "headlines": ["Acme Corp Autonomous Workflows"],
            "bullet_groups": [["Bullet 1", "Bullet 2", "Bullet 3"]],
            "visual_prompt": "Minimalist product dashboard mockup",
        },
    )
    assert lint_resp.status_code == 200
    lint_data = lint_resp.json()
    assert lint_data["copy_lint"]["passed"] is True
    assert "#0F172A" in lint_data["visual_prompt_validation"]["enforced_prompt"]

    # Restore sample_master_brand.json timestamp cleanly
    patch_brand(BrandPatchRequest(brand_id=brand_before.brand_id))


def test_step_1_6_sebastian_onboarding_integration(tmp_path: Path) -> None:
    """Verify end-to-end integration with Sebastian's `onboarding` branch output (`example-master_brand.json`)."""
    from src.context.brand_store import ONBOARDING_EXAMPLE_BRAND_PATH

    assert ONBOARDING_EXAMPLE_BRAND_PATH.exists()

    # 1. Load Sebastian's exact example-master_brand.json (with null fields, pt sizes, and `onboarding` extension)
    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    assert brand.brand_id == "mustermann-prazisionstechnik"
    assert brand.identity.name == "Mustermann Präzisionstechnik"
    assert brand.visuals.colors.primary == "#0050D8"
    assert brand.visuals.colors.accent == "#FFB000"
    assert brand.visuals.typography.heading_font == "Helvetica Neue"
    assert brand.visuals.typography.scale.h1 == "30pt"
    assert brand.visuals.typography.scale.body == "10.5pt"
    # Verify null fields were cleanly coerced to usable defaults and backfilled from onboarding summary/sector
    assert "CNC precision parts" in brand.identity.mission
    assert brand.onboarding is not None
    assert brand.onboarding.sector is not None
    assert brand.onboarding.sector.category == "Machine shop"
    assert "#2F6BFF" in brand.onboarding.avoid.colors
    assert "Arial" in brand.onboarding.avoid.fonts

    # 2. Run the full LangGraph presentation pipeline on Sebastian's Mustermann brand
    final_state = run_presentation_workflow(
        prompt="Create a 6-slide precision CNC capabilities pitch deck for machine builders",
        brand_path=str(ONBOARDING_EXAMPLE_BRAND_PATH),
        slide_count=6,
        enable_nano_banana=True,
        output_dir=str(tmp_path / "outputs"),
    )
    deck = final_state["deck"]
    critique = final_state["critique"]
    design_kit = final_state["design_kit"]
    assert deck.brand_id == "mustermann-prazisionstechnik"
    assert len(deck.slides) == 6
    assert critique.passed is True
    assert Path(design_kit["workbench_html_path"]).exists()
    workbench_html = Path(design_kit["workbench_html_path"]).read_text(encoding="utf-8")
    assert "Onboarding Provenance" in workbench_html
    assert "#2F6BFF" in workbench_html

    # 3. Verify BrandCritic catches rejected onboarding tokens (`#2F6BFF` and `Arial`)
    bad_slide_deck = deck.model_copy(deep=True)
    bad_slide_deck.slides[1].visual_prompt = "Hero banner in #2F6BFF with Arial headings"
    bad_critique = evaluate_deck_rules(bad_slide_deck, brand)
    assert any("#2F6BFF" in v.issue for v in bad_critique.violations)
    assert any("Arial" in v.issue for v in bad_critique.violations)

    # 4. Verify FastAPI `/api/onboarding/import` endpoint
    client = TestClient(app)
    imp_resp = client.post(
        "/api/onboarding/import",
        json={"use_example": True, "save_to_default": False},
    )
    assert imp_resp.status_code == 200
    imp_data = imp_resp.json()
    assert imp_data["status"] == "imported"
    assert imp_data["brand"]["brand_id"] == "mustermann-prazisionstechnik"
    assert imp_data["onboarding_profile_summary"]["tokens_count"] > 0
    assert imp_data["onboarding_profile_summary"]["rules_count"] >= 2
