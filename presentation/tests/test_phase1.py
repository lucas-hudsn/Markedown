"""Comprehensive End-to-End Test Suite for Stage 1 (Steps 1.1 through 1.6)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from src.agents.graph import run_presentation_workflow
from src.agents.nodes.brand_critic import evaluate_deck_rules
from src.api.server import app
from src.context.brand_store import (
    DEFAULT_BRAND_PATH,
    DEFAULT_SCHEMA_PATH,
    ONBOARDING_EXAMPLE_BRAND_PATH,
    export_brand_schema,
    load_brand,
    patch_brand,
)
from src.context.qontext_client import QontextClient
from src.design_tools.design_md import (
    compile_design_md,
    diff_design_md,
    lint_artifact_against_design_md,
    lint_design_md,
)
from src.models.brand import BrandMaster, BrandPatchRequest
from src.models.presentation import ALL_SLIDE_LAYOUTS, Slide, SlideDeck
from src.renderers.html_deck import render_deck_to_html


def test_step_1_1_brand_schema_and_onboarding_fixture(tmp_path: Path) -> None:
    """Verify Step 1.1: BrandMaster validation on Sebastian's onboarding structure, CSS variables, and JSON Schema export."""
    brand = load_brand(DEFAULT_BRAND_PATH)
    assert isinstance(brand, BrandMaster)
    assert brand.brand_id == "mustermann-prazisionstechnik"
    assert brand.identity.name == "Mustermann Präzisionstechnik"
    # Verify tagline is cleanly extracted without repeating the company name or mid-word truncation
    assert not brand.identity.tagline.lower().startswith("mustermann")
    assert not brand.identity.tagline.endswith("...")
    assert "CNC precision parts" in brand.identity.tagline

    css_vars = brand.to_css_variables()
    assert css_vars["--brand-primary"] == "#0050D8"
    assert css_vars["--brand-accent"] == "#FFB000"
    assert css_vars["--brand-secondary"] == "#003A9B"
    assert "--brand-font-heading" in css_vars
    assert "--brand-slide-h1" in css_vars

    schema_out = tmp_path / "master_brand.schema.json"
    schema = export_brand_schema(schema_out)
    assert schema_out.exists()
    assert DEFAULT_SCHEMA_PATH.exists()
    assert schema["title"] == "MarkedownMasterBrand"
    assert "identity" in schema["properties"]
    assert "visuals" in schema["properties"]
    assert "onboarding" in schema["properties"]


def test_step_1_2_qontext_memory_adapter_and_local_fallback(tmp_path: Path) -> None:
    """Verify Step 1.2: Qontext sync (including DESIGN.md), local Markdown generation, and context retrieval."""
    brand = load_brand(DEFAULT_BRAND_PATH)
    client = QontextClient(api_key="", local_dir=tmp_path / "qontext_memory")

    receipt = client.sync_brand_to_qontext(brand)
    assert receipt["mode"] == "local_fallback"
    brand_dir = tmp_path / "qontext_memory" / brand.brand_id
    assert (brand_dir / "DESIGN.md").exists()
    assert (brand_dir / "brand-identity.md").exists()
    assert (brand_dir / "visual-tokens.md").exists()
    assert (brand_dir / "voice-guidelines.md").exists()
    assert (brand_dir / "artifact-history.md").exists()

    context = client.query_brand_context(brand.brand_id, "Signal Blue heading rules and tolerance format")
    assert "#0050D8" in context
    assert "Helvetica Neue" in context

    hist = client.record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="presentation",
        summary="Created 6-slide CNC precision machining pitch deck",
        new_rules=["Write measurements with a unit and a tolerance, for example 12.00 mm ± 0.01 mm."],
    )
    assert Path(hist["history_file"]).exists()
    assert "12.00 mm ± 0.01 mm" in Path(hist["history_file"]).read_text(encoding="utf-8")


def test_step_1_3_presentation_models_and_html_renderer() -> None:
    """Verify Step 1.3: All 7 slide archetypes validate and render with CSS variables and no broken Google Font requests."""
    brand = load_brand(DEFAULT_BRAND_PATH)
    assert len(ALL_SLIDE_LAYOUTS) == 7

    slides = [
        Slide(
            slide_id=f"slide-{i + 1}",
            layout_type=layout,
            theme_variant="dark" if i == 0 else "light",
            headline=f"Precision CNC Capability {i + 1}",
            subheadline="Turned and milled parts to ± 0.01 mm tolerance",
            body_blocks=["42CrMo4 drive shafts", "EN AW-6082 anodised housings"],
            brand_rationale="Aligned with Mustermann Präzisionstechnik DESIGN.md.",
        )
        for i, layout in enumerate(ALL_SLIDE_LAYOUTS)
    ]
    deck = SlideDeck(
        deck_id="test-deck-7",
        brand_id=brand.brand_id,
        title="Mustermann Präzisionstechnik Capabilities Deck",
        slides=slides,
    )
    html_out = render_deck_to_html(deck, brand)
    assert "--brand-primary: #0050D8;" in html_out
    assert "--brand-accent: #FFB000;" in html_out
    # System fonts Helvetica Neue and Georgia must not be requested from fonts.googleapis.com
    assert "family=Helvetica+Neue" not in html_out
    assert "family=Georgia" not in html_out
    for layout in ALL_SLIDE_LAYOUTS:
        assert f"archetype-{layout}" in html_out


def test_step_1_4_langgraph_workflow_and_critic_loop(tmp_path: Path) -> None:
    """Verify Step 1.4: Full LangGraph pipeline, DESIGN.md compilation/linting, Gemini routing, and critic."""
    final_state = run_presentation_workflow(
        prompt="Create a 7-slide precision CNC capabilities & quality assurance pitch deck for machine builders",
        brand_path=str(DEFAULT_BRAND_PATH),
        slide_count=7,
        enable_nano_banana=True,
        output_dir=str(tmp_path / "outputs"),
    )

    deck = final_state["deck"]
    critique = final_state["critique"]
    artifacts = final_state["rendered_artifacts"]
    design_md_lint = final_state["design_md_lint"]
    artifact_lint = final_state["artifact_lint"]

    assert len(deck.slides) == 7
    assert deck.model_routing["planner"] == "gemini-4-argon"
    assert deck.model_routing["designer"] == "gemini-3.1-flash"
    assert deck.model_routing["visual_editor"] == "gemini-3.1-flash-image"
    assert design_md_lint["valid"] is True
    assert artifact_lint["passed"] is True
    assert artifact_lint["score"] >= 90
    assert critique.passed is True
    assert critique.score >= 85
    assert Path(artifacts["html_path"]).exists()
    assert Path(artifacts["json_path"]).exists()
    assert Path(artifacts["design_md_path"]).exists()

    # Verify rendered HTML has inline SVG diagrams and zero broken /Users/ paths
    rendered_html = Path(artifacts["html_path"]).read_text(encoding="utf-8")
    assert "<svg" in rendered_html
    assert 'src="/Users/' not in rendered_html

    # Also verify BrandCritic catches violations when a slide has >4 bullets or light cover
    bad_deck = deck.model_copy(deep=True)
    bad_deck.slides[0].theme_variant = "light"
    bad_deck.slides[1].body_blocks = ["1", "2", "3", "4", "5"]
    failed_critique = evaluate_deck_rules(bad_deck, final_state["brand"])
    assert len(failed_critique.violations) >= 2
    assert failed_critique.passed is False


def test_step_1_5_fastapi_endpoints_and_sse() -> None:
    """Verify Step 1.5: FastAPI endpoints (/brand/sync, /brand/design-md, /brand/lint, /generate/presentation, SSE, /regenerate, /edit/visual)."""
    client = TestClient(app)

    # 1. Health check
    health_resp = client.get("/api/health")
    assert health_resp.status_code == 200
    assert health_resp.json()["models"]["planner"] == "gemini-4-argon"

    # 2. Brand sync (partial token update from Ivan's dashboard) + DESIGN.md diff
    brand_before = load_brand(DEFAULT_BRAND_PATH)
    sync_resp = client.post(
        "/api/brand/sync",
        json={
            "visuals": {"colors": {"accent": "#FFB000"}},
            "append_presentation_rules": [
                "Use #0050D8 for the primary colour (Signal Blue); avoid #2F6BFF."
            ],
        },
    )
    assert sync_resp.status_code == 200
    sync_data = sync_resp.json()
    assert sync_data["status"] == "synced"
    assert sync_data["css_variables"]["--brand-accent"] == "#FFB000"
    assert "design_md_lint" in sync_data
    assert sync_data["design_md_lint"]["valid"] is True
    assert "design_md_diff" in sync_data

    # 3. GET /api/brand/design-md
    dmd_resp = client.get("/api/brand/design-md")
    assert dmd_resp.status_code == 200
    dmd_data = dmd_resp.json()
    assert dmd_data["brand_id"] == "mustermann-prazisionstechnik"
    assert 'schema: "design.md/v1"' in dmd_data["design_md"]
    assert dmd_data["lint_report"]["valid"] is True

    # 4. Presentation generation (JSON response)
    gen_resp = client.post(
        "/api/generate/presentation",
        json={
            "prompt": "Precision CNC turning and milling offer deck for machine builders",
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
    assert gen_data["artifact_lint"]["passed"] is True

    # 5. POST /api/brand/lint (on-demand DESIGN.md spec + artifact + WCAG + diff linter)
    lint_api_resp = client.post(
        "/api/brand/lint",
        json={
            "deck_id": deck_id,
            "visual_prompt": "CNC turned 42CrMo4 drive shaft in Signal Blue",
        },
    )
    assert lint_api_resp.status_code == 200
    lint_api_data = lint_api_resp.json()
    assert lint_api_data["design_md_lint"]["valid"] is True
    assert lint_api_data["artifact_lint"]["passed"] is True
    assert "#0050D8" in lint_api_data["visual_prompt_validation"]["enforced_prompt"]

    # 6. Presentation generation (SSE streaming response for Ivan's UI)
    sse_resp = client.post(
        "/api/generate/presentation",
        json={
            "prompt": "3D CMM Quality Assurance & ISO Inspection Overview",
            "slide_count": 5,
            "enable_nano_banana": False,
            "stream": True,
        },
    )
    assert sse_resp.status_code == 200
    assert "event: progress" in sse_resp.text
    assert "event: complete" in sse_resp.text
    assert "DESIGN.md" in sse_resp.text

    # 7. Single slide regeneration + artifact re-lint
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
    assert "artifact_lint" in regen_data

    # 8. Nano Banana 2 visual edit endpoint
    vis_resp = client.post(
        "/api/edit/visual",
        json={
            "prompt": "CAD cross-section of 42CrMo4 drive shaft with Ø 28.00 mm ± 0.01 mm callout",
            "slide_id": "slide-1",
            "use_pro": False,
        },
    )
    assert vis_resp.status_code == 200
    vis_data = vis_resp.json()
    assert vis_data["status"] == "edited"
    assert vis_data["visual"]["model"] == "gemini-3.1-flash-image"
    assert Path(vis_data["visual"]["asset_path"]).exists()

    # Restore sample_master_brand.json timestamp cleanly
    patch_brand(BrandPatchRequest(brand_id=brand_before.brand_id))


def test_step_1_6_design_md_compiler_linter_diff_and_onboarding_sectors(tmp_path: Path) -> None:
    """Verify Step 1.6: DESIGN.md spec linter, artifact linter, diffing engine, and multi-sector onboarding compatibility."""
    assert ONBOARDING_EXAMPLE_BRAND_PATH.exists()

    # 1. Load Sebastian's exact example-master_brand.json
    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    design_md_text = compile_design_md(brand)
    spec_lint = lint_design_md(design_md_text, brand=brand)
    assert spec_lint.valid is True
    assert spec_lint.score == 100
    assert len(spec_lint.missing_sections) == 0

    # 2. Verify lint_design_md catches missing sections, missing DO/DON'T, and avoid token collisions
    broken_md = "---\nschema: wrong\n---\n# Broken\n## 1. Brand & Aesthetic Philosophy\n"
    broken_lint = lint_design_md(broken_md, brand=brand)
    assert broken_lint.valid is False
    assert any(i.code == "INVALID_SCHEMA_VERSION" for i in broken_lint.issues)
    assert any(i.code == "MISSING_SECTION" for i in broken_lint.issues)
    assert any(i.code == "MISSING_GUARDRAILS" for i in broken_lint.issues)

    # 3. Verify diff_design_md tracks token updates, guardrail additions, and WCAG deltas
    modified_brand = brand.model_copy(deep=True)
    modified_brand.visuals.colors.accent = "#E09900"
    modified_brand.learned_preferences.presentation_rules.append(
        "Include drawing revision numbers on every technical table."
    )
    modified_md = compile_design_md(modified_brand)
    diff = diff_design_md(design_md_text, modified_md, previous_brand=brand, current_brand=modified_brand)
    assert diff.has_changes is True
    assert any(tc.path == "colors.accent" and tc.current == "#E09900" for tc in diff.token_changes)
    assert len(diff.added_rules) >= 1

    # 4. Verify lint_artifact_against_design_md catches all the bugs from the earlier bad run:
    #    - rejected onboarding color (#2F6BFF) & font (Arial)
    #    - meta-prompt leakage ("Hook the audience with...")
    #    - mid-word truncation ("...for m...")
    #    - off-sector SaaS drift ("Qontext", "every sprint")
    #    - broken local filesystem <img src="/Users/...">
    final_state = run_presentation_workflow(
        prompt="Create a 6-slide precision CNC capabilities pitch deck for machine builders",
        brand_path=str(ONBOARDING_EXAMPLE_BRAND_PATH),
        slide_count=6,
        enable_nano_banana=True,
        output_dir=str(tmp_path / "outputs"),
    )
    clean_deck = final_state["deck"]
    clean_report = lint_artifact_against_design_md(brand=brand, deck=clean_deck)
    assert clean_report.passed is True
    assert len(clean_report.issues) == 0

    flawed_deck = clean_deck.model_copy(deep=True)
    flawed_deck.slides[0].headline = "Mustermann: manufactures CNC parts for m..."
    flawed_deck.slides[0].subheadline = "Hook the audience with the core value proposition and brand authority."
    flawed_deck.slides[1].body_blocks = ["Every team stays synchronized via Qontext every sprint"]
    flawed_deck.slides[2].visual_prompt = "Banner in #2F6BFF with Arial headings"
    flawed_html = '<img src="/Users/lucashud/Projects/Markedown/outputs/assets/broken.svg" />'

    flawed_report = lint_artifact_against_design_md(
        brand=brand,
        deck=flawed_deck,
        html_content=flawed_html,
    )
    assert flawed_report.passed is False
    issue_codes = {i.code for i in flawed_report.issues}
    assert "TRUNCATED_COPY_ARTIFACT" in issue_codes
    assert "META_PROMPT_LEAKAGE" in issue_codes
    assert "OFF_SECTOR_TEMPLATE_DRIFT" in issue_codes
    assert "REJECTED_ONBOARDING_COLOR" in issue_codes
    assert "REJECTED_ONBOARDING_FONT" in issue_codes
    assert "BROKEN_FILESYSTEM_IMAGE_SRC" in issue_codes
