"""Automated Test Suite for Pipeline Design Intelligence Upgrades:
1. DB UX Theme Builder Adaptive Theme Engine (`color_math.py`, `adaptive_theme.py`)
2. DesignSpecs Validator, Framework Default Detector & `@google/design.md` 0.4.0 Compiler (`designspecs_validator.py`)
3. FigmaEval `G0` Prerequisite Gate, 22-Criterion Rubric & Defect-Localized Repair Mapper (`figma_eval.py`)
4. End-to-End Wiring Across Brand Context, Brand Kit, Decision Router, Unified Pipeline Adapters, LangGraph & FastAPI.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from src.agents.graph import build_presentation_graph
from src.api.server import app
from src.context.brand_store import load_brand
from src.design_tools.adaptive_theme import (
    DB_LUMINANCE_STEPS,
    SPEAKING_COLOR_MAPPINGS,
    build_adaptive_theme,
    map_density_to_tonality,
)
from src.design_tools.brand_context import build_brand_design_context
from src.design_tools.color_math import (
    apca_contrast_lc,
    delta_e_00,
    derive_hairline_border_oklch,
    derive_interactive_state_tokens,
    derive_secondary_text_oklch,
    derive_type_scale_ladder,
    hex_to_hsluv,
    hsluv_to_hex,
    wcag_contrast,
)
from src.design_tools.design_md import compile_design_md, lint_design_md
from src.design_tools.designspecs_validator import (
    audit_design_md_designspecs,
    compile_google_design_md_v04,
    detect_framework_defaults_and_plausibility,
)
from src.design_tools.figma_eval import (
    FIGMA_EVAL_CRITERIA_SPEC,
    FIGMA_EVAL_MAX_SCORE,
    evaluate_artifact_figma_eval,
)
from src.design_tools.kit_builder import build_brand_design_kit
from src.models.brand import BrandMaster
from src.models.presentation import Slide, SlideDeck
from src.workflows.adapters.collateral_adapter import SalesCollateralPipelineAdapter
from src.workflows.adapters.document_adapter import BusinessDocumentPipelineAdapter
from src.workflows.adapters.landing_page_adapter import LandingPagePipelineAdapter
from src.workflows.adapters.presentation_adapter import PresentationPipelineAdapter
from src.workflows.adapters.svg_adapter import BrandSvgPipelineAdapter
from src.workflows.decision_model import run_gemini_decision_gate
from src.workflows.schemas import ValidationBundle

PRESENTATION_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = PRESENTATION_ROOT.parent
SAMPLE_BRAND_PATH = PRESENTATION_ROOT / "data" / "sample_master_brand.json"
MUSTERMANN_BRAND_PATH = REPO_ROOT / "onboarding" / "data" / "examples" / "example-master_brand.json"
TELLI_BRAND_PATH = REPO_ROOT / "onboarding" / "local-examples" / "telli" / "output" / "master_brand.json"


# ---------------------------------------------------------------------------
# 1. Perceptual Colour Math (HSLuv, APCA Lc, OKLCH Role & Type Derivations)
# ---------------------------------------------------------------------------


def test_hsluv_round_trip_accuracy_and_apca_contrast() -> None:
    for hx in ("#EC0016", "#0050D8", "#FF6900", "#1B7A46", "#646973", "#FFFFFF", "#000000"):
        h, s, l_val = hex_to_hsluv(hx)
        reconstructed = hsluv_to_hex(h, s, l_val)
        assert delta_e_00(hx, reconstructed) < 1.2, f"HSLuv round-trip drift for {hx} -> {reconstructed}"

    assert apca_contrast_lc("#000000", "#FFFFFF") > 100.0
    assert apca_contrast_lc("#FFFFFF", "#000000") < -100.0
    assert apca_contrast_lc("#334455", "#334455") == 0.0


def test_oklch_empirical_derivations_and_type_scale_ladder() -> None:
    sec_light = derive_secondary_text_oklch("#1F2933", "#FFFFFF", min_contrast=4.5)
    assert wcag_contrast(sec_light, "#FFFFFF") >= 4.5

    sec_dark = derive_secondary_text_oklch("#F8FAFC", "#111318", min_contrast=4.5)
    assert wcag_contrast(sec_dark, "#111318") >= 4.5

    border = derive_hairline_border_oklch("#1F2933", "#FFFFFF")
    assert 1.05 <= wcag_contrast(border, "#FFFFFF") <= 2.2

    states = derive_interactive_state_tokens("#0050D8", surface_mode="light", avoid_colors=["#003A9B"])
    assert states["default"] == "#0050D8"
    assert states["hovered"] != "#003A9B"
    assert delta_e_00(states["hovered"], "#003A9B") > 2.0

    ladder = derive_type_scale_ladder(h1_px=48.0, body_px=16.0)
    assert ladder["headline_lg"]["fontSize"] == "48px"
    assert ladder["headline_md"]["fontSize"] == "36px"  # exact 0.75 * h1
    assert ladder["headline_lg"]["letterSpacing"] == "-0.02em"
    assert ladder["body_md"]["lineHeight"] == 1.5


# ---------------------------------------------------------------------------
# 2. DB UX Theme Builder Adaptive Theme Engine
# ---------------------------------------------------------------------------


def test_adaptive_theme_15_step_ramps_speaking_tokens_and_avoid_exclusion() -> None:
    brand = load_brand(SAMPLE_BRAND_PATH)
    avoid_list = list(brand.onboarding.avoid.colors) if brand.onboarding else []
    if "#FF00FF" not in avoid_list:
        brand = brand.model_copy(deep=True)
        if brand.onboarding:
            brand.onboarding.avoid.colors.append("#003A9B")

    theme = build_adaptive_theme(brand)
    assert len(theme.families) == 7
    assert set(theme.families.keys()) == {
        "neutral",
        "brand",
        "accent",
        "informational",
        "successful",
        "warning",
        "critical",
    }

    # Verify 15-step monotonic luminance ramp & neutral step 14 == #FFFFFF
    for fam_name, fam in theme.families.items():
        assert len(fam.steps) == len(DB_LUMINANCE_STEPS) == 15
        lums = [s.luminance for s in fam.steps]
        assert lums == sorted(lums), f"Non-monotonic luminance ramp for {fam_name}: {lums}"
        assert len(fam.speaking_tokens) == len(SPEAKING_COLOR_MAPPINGS)
        assert fam.origin_states.light_contrast >= 4.5
        assert fam.origin_states.dark_contrast >= 4.5

    assert theme.families["neutral"].steps[14].hex == "#FFFFFF"

    # Ensure avoided colors and hardcoded dark-slate slop hexes never leak into CSS output
    css_sheet = theme.to_css_stylesheet()
    assert ":root {" in css_sheet
    assert '[data-color-scheme="dark"]' in css_sheet
    assert "@media (prefers-color-scheme: dark)" in css_sheet
    assert '[data-density="functional"]' in css_sheet
    assert '[data-density="regular"]' in css_sheet
    assert '[data-density="expressive"]' in css_sheet

    for bad_hx in theme.avoid_colors:
        assert bad_hx.lower() not in css_sheet.lower(), f"Avoided color {bad_hx} leaked into adaptive CSS"

    # Verify Style Dictionary & W3C DTCG 2025.10 exports
    sd = theme.to_style_dictionary_json()
    assert sd["meta"]["schema"] == "db-ux-adaptive-theme/v1"
    assert "brand" in sd["color"]["palette"]
    assert "bg-basic-level-1-default" in sd["color"]["semantic"]["neutral"]

    dtcg = theme.to_w3c_dtcg_2025()
    assert dtcg["$schema"].endswith("2025.10/format.json")
    brand_origin = dtcg["color"]["brand"]["origin"]["light"]
    assert brand_origin["$type"] == "color"
    assert brand_origin["$value"]["colorSpace"] == "srgb"
    assert len(brand_origin["$value"]["components"]) == 3
    md_space = dtcg["spacing"]["fixed"]["md"]
    assert md_space["$type"] == "dimension"
    assert md_space["$value"]["unit"] == "rem"


def test_adaptive_theme_density_tonality_progression() -> None:
    brand = load_brand(SAMPLE_BRAND_PATH)
    assert map_density_to_tonality("compact") == "functional"
    assert map_density_to_tonality("balanced") == "regular"
    assert map_density_to_tonality("spacious") == "expressive"

    t_func = build_adaptive_theme(brand, density_override="compact")
    t_reg = build_adaptive_theme(brand, density_override="balanced")
    t_exp = build_adaptive_theme(brand, density_override="spacious")

    def _rem(v: str) -> float:
        return float(v.replace("rem", ""))

    assert _rem(t_func.density.spacing_fixed["md"]) < _rem(t_reg.density.spacing_fixed["md"])
    assert _rem(t_reg.density.spacing_fixed["md"]) < _rem(t_exp.density.spacing_fixed["md"])
    assert _rem(t_func.density.sizing["md"]) < _rem(t_reg.density.sizing["md"])
    assert _rem(t_reg.density.sizing["md"]) < _rem(t_exp.density.sizing["md"])


# ---------------------------------------------------------------------------
# 3. DesignSpecs Validator, Default Detector & `@google/design.md` 0.4.0 Compiler
# ---------------------------------------------------------------------------


def test_designspecs_validator_catches_contradictions_broken_refs_orphans_and_contrast() -> None:
    broken_spec = """---
schema: "@google/design.md/0.4.0"
name: "Broken Test Brand"
colors:
  primary: "#3B82F6"
  background: "#FFFFFF"
  on-surface: "#111111"
  orphan-purple: "#8B5CF6"
typography:
  heading: "Inter 32px bold"
motion:
  fast: "150ms"
components:
  bad-button:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary}"
  broken-card:
    backgroundColor: "{colors.does-not-exist}"
    textColor: "{colors.on-surface}"
---

# Broken Spec

Use `#FF00AA` for marketing hero headers and `#00CC88` for cards.
DON'T: Avoid `#FF0000` in body copy.
"""
    report = audit_design_md_designspecs(broken_spec)
    rule_ids = {f.rule for f in report.findings}
    assert report.passed is False
    assert "typography-must-be-map" in rule_ids
    assert "token-like-ignored" in rule_ids
    assert "broken-ref" in rule_ids
    assert "colors.does-not-exist" in report.broken_refs
    assert "orphaned-tokens" in rule_ids
    assert "colors.orphan-purple" in report.orphaned_tokens
    assert "contrast-ratio" in rule_ids
    assert any(cf["contrast_ratio"] == 1.0 for cf in report.contrast_failures)
    assert "prose-token-contradiction" in rule_ids
    assert "#FF00AA" in report.undeclared_prose_hexes
    assert "#00CC88" in report.undeclared_prose_hexes
    # Negative-constraint hex (`DON'T: Avoid #FF0000`) must NOT trigger undeclared contradiction
    assert "#FF0000" not in report.undeclared_prose_hexes


def test_framework_default_detection_respects_confirmed_provenance() -> None:
    raw = json.loads(SAMPLE_BRAND_PATH.read_text(encoding="utf-8"))
    raw["visuals"]["colors"]["primary"] = "#3B82F6"
    raw["visuals"]["colors"]["surface"] = "#F8FAFC"
    raw["visuals"]["typography"]["heading_font"] = "Inter"
    raw["onboarding"]["field_status"] = {
        "visuals.colors.primary": "defaulted",
        "visuals.colors.surface": "not_found",
        "visuals.typography.heading_font": "defaulted",
    }
    unconfirmed_brand = BrandMaster.model_validate(raw)
    rep_warn = detect_framework_defaults_and_plausibility(unconfirmed_brand)
    assert rep_warn.has_unconfirmed_framework_defaults is True
    warn_fields = {f.field for f in rep_warn.default_findings if f.severity == "warning"}
    assert "visuals.colors.primary" in warn_fields
    assert "visuals.typography.heading_font" in warn_fields

    # Confirm provenance -> no unconfirmed framework default warnings
    raw["onboarding"]["field_status"] = {
        "visuals.colors.primary": "confirmed",
        "visuals.colors.surface": "measured",
        "visuals.typography.heading_font": "confirmed",
        "visuals.typography.body_font": "confirmed",
        "visuals.typography.mono_font": "confirmed",
    }
    confirmed_brand = BrandMaster.model_validate(raw)
    rep_ok = detect_framework_defaults_and_plausibility(confirmed_brand)
    assert rep_ok.has_unconfirmed_framework_defaults is False


@pytest.mark.parametrize(
    "brand_path",
    [
        SAMPLE_BRAND_PATH,
        pytest.param(
            MUSTERMANN_BRAND_PATH,
            marks=pytest.mark.skipif(not MUSTERMANN_BRAND_PATH.exists(), reason="Mustermann fixture absent"),
        ),
        pytest.param(
            TELLI_BRAND_PATH,
            marks=pytest.mark.skipif(not TELLI_BRAND_PATH.exists(), reason="telli fixture absent"),
        ),
    ],
)
def test_compile_google_design_md_v04_zero_errors_zero_warnings_on_real_brands(
    brand_path: Path,
) -> None:
    brand = load_brand(brand_path)
    v04_md = compile_google_design_md_v04(brand)
    audit = audit_design_md_designspecs(v04_md, brand=brand)

    assert audit.spec_format == "google_design_md_v04"
    assert audit.passed is True, f"v0.4 errors for {brand.brand_id}: {audit.findings}"
    assert audit.zero_warnings is True, f"v0.4 warnings for {brand.brand_id}: {audit.findings}"
    assert audit.error_count == 0
    assert audit.warning_count == 0
    assert audit.undeclared_prose_hexes == []
    assert audit.broken_refs == []
    assert audit.orphaned_tokens == []
    assert audit.contrast_failures == []
    assert audit.has_good_bad_exemplars is True
    assert audit.has_provenance is True
    assert audit.has_version_metadata is True
    assert len(audit.covered_topics) >= 11


# ---------------------------------------------------------------------------
# 4. FigmaEval G0 Prerequisite Gate, 22-Criterion Rubric & Failure Modes
# ---------------------------------------------------------------------------


def test_figma_eval_g0_gate_forces_zero_on_blank_and_broken_artifacts() -> None:
    brand = load_brand(SAMPLE_BRAND_PATH)

    # 1. Blank HTML viewport -> G0 FAIL -> score 0.0
    blank_rep = evaluate_artifact_figma_eval(
        brand,
        artifact_type="landing_page",
        artifact_id="blank-page",
        html_content="<html><body><div>Hi</div></body></html>",
        enable_live_vlm=False,
    )
    assert blank_rep.g0.passed is False
    assert blank_rep.raw_score == 0
    assert blank_rep.normalized_score_pct == 0.0
    assert blank_rep.passed is False
    assert any(d.gate_source == "figma_eval:G0" and d.severity == "blocking" for d in blank_rep.repair_directives)

    # 2. Broken local filesystem image path -> G0 FAIL
    broken_img_rep = evaluate_artifact_figma_eval(
        brand,
        artifact_type="landing_page",
        artifact_id="broken-img",
        html_content=(
            "<html><body><h1>Title</h1><p>Substantive copy describing precision engineering systems.</p>"
            '<img src="/Users/secret/local.png" /></body></html>'
        ),
        enable_live_vlm=False,
    )
    assert broken_img_rep.g0.passed is False
    assert "g0_broken_local_filesystem_image" in broken_img_rep.g0.failure_codes
    assert broken_img_rep.normalized_score_pct == 0.0

    # 3. Malformed SVG XML -> G0 FAIL
    bad_svg_rep = evaluate_artifact_figma_eval(
        brand,
        artifact_type="brand_svg",
        artifact_id="bad-svg",
        svg_content="<svg><rect width='100'></svg>",
        enable_live_vlm=False,
    )
    assert bad_svg_rep.g0.passed is False
    assert bad_svg_rep.raw_score == 0


def test_figma_eval_detects_all_5_failure_modes_and_emits_localized_directives() -> None:
    brand = load_brand(SAMPLE_BRAND_PATH)

    # Construct a deck exhibiting empty space, metric conflicts + placeholders, and headline/bullet overflow
    defective_deck = SlideDeck(
        deck_id="deck-defective",
        brand_id=brand.brand_id,
        title="Defective Test Deck",
        user_prompt="Test deck",
        slides=[
            Slide(
                slide_id="slide-1",
                layout_type="hero_title",
                theme_variant="dark",
                headline="Precision CNC machining tolerance ± 0.01 mm for global aerospace and industrial automotive builders everywhere today",
                subheadline="Lorem ipsum placeholder subheadline",
                body_blocks=[
                    "First overly verbose bullet point that deliberately exceeds twenty four words so the FigmaEval overflow detector flags content clipping immediately across slide one.",
                    "Bullet two",
                    "Bullet three",
                    "Bullet four",
                    "Bullet five exceeding max four bullets",
                ],
            ),
            Slide(
                slide_id="slide-2",
                layout_type="hero_title",
                theme_variant="light",
                headline="Empty Sparse Slide",
                subheadline="Short",
                body_blocks=[],
            ),
            Slide(
                slide_id="slide-3",
                layout_type="split_feature",
                theme_variant="light",
                headline="Conflicting Tolerance Spec",
                subheadline="Verified ± 0.05 mm tolerance across series batches",
                body_blocks=["Delivered with ± 0.05 mm repeatability."],
            ),
        ],
    )
    overlap_html = (
        "<html><style>.a{margin-top:-40px;border-radius:3px;} .b{margin-left:-30px;border-radius:5px;} "
        ".c{border-radius:7px;} .d{border-radius:9px;} .e{border-radius:11px;} .f{border-radius:13px;}</style>"
        "<body><h1>Headline</h1><section>Content block with substantial real sentences for evaluation.</section></body></html>"
    )
    rep = evaluate_artifact_figma_eval(
        brand,
        artifact_type="presentation",
        artifact_id="deck-defective",
        deck=defective_deck,
        html_content=overlap_html,
        enable_live_vlm=False,
    )

    assert len(rep.criteria) == 22
    assert [c.key for c in rep.criteria] == [k for k, _, _, _ in FIGMA_EVAL_CRITERIA_SPEC]
    assert sum(d.max_score for d in rep.dimensions) == FIGMA_EVAL_MAX_SCORE == 53
    assert rep.normalized_score_pct == round(100.0 * rep.raw_score / 53.0, 1)

    assert rep.failure_modes.excessive_empty_space is True
    assert rep.failure_modes.data_visual_inconsistency is True
    assert rep.failure_modes.misalignment_uneven_spacing is True
    assert rep.failure_modes.overlapping_elements is True
    assert rep.failure_modes.content_overflow_clipping is True

    # Localized directives pinpoint exact failing slide IDs
    directive_targets = {d.target_id for d in rep.repair_directives}
    directive_sources = {d.gate_source for d in rep.repair_directives}
    assert "slide-1" in directive_targets
    assert "slide-2" in directive_targets
    assert "figma_eval:F1" in directive_sources
    assert "figma_eval:B3" in directive_sources
    assert "figma_eval:D3" in directive_sources


def test_decision_router_enforces_non_overridable_figma_eval_g0_blocker() -> None:
    brand = load_brand(SAMPLE_BRAND_PATH)
    bundle = ValidationBundle(
        deterministic_score=98,
        design_md_passed=True,
        sebastian_rules_passed=True,
        firewall_passed=True,
        commercial_math_passed=True,
        pixel_audit_passed=True,
        figma_eval_score=0,
        figma_eval_raw_score=0,
        figma_eval_g0_passed=False,
        figma_eval_passed=False,
    )
    assert bundle.has_hard_blockers is True

    verdict = run_gemini_decision_gate(
        brand=brand,
        pipeline_type="presentation",
        validation=bundle,
        revision_count=0,
        max_revisions=2,
    )
    assert verdict.composite_score == 0
    assert verdict.verdict == "AUTO_REVISE"
    assert any(d.gate_source == "figma_eval:G0" for d in verdict.directives)


# ---------------------------------------------------------------------------
# 5. End-to-End Integration Across Brand Kit, Adapters, LangGraph & FastAPI
# ---------------------------------------------------------------------------


def test_brand_context_and_kit_builder_emit_adaptive_theme_and_v04_spec(tmp_path: Path) -> None:
    brand = load_brand(SAMPLE_BRAND_PATH)
    ctx = build_brand_design_context(brand)
    assert ctx.adaptive_theme is not None
    assert ctx.designspecs_plausibility is not None
    assert "--brand-adaptive-surface-1" in ctx.css_variables
    assert "--brand-density-tonality" in ctx.css_variables

    kit = build_brand_design_kit(brand, output_dir=tmp_path)
    assert Path(kit["adaptive_theme_css_path"]).is_file()
    assert Path(kit["adaptive_theme_json_path"]).is_file()
    assert Path(kit["design_md_v04_path"]).is_file()
    assert kit["design_md_v04_audit"]["passed"] is True
    assert kit["design_md_v04_audit"]["zero_warnings"] is True
    assert kit["workbench_lint"]["passed"] is True

    lint_rep = lint_design_md(compile_design_md(brand), brand=brand)
    assert lint_rep.valid is True
    assert lint_rep.designspecs_audit is not None


def test_unified_adapters_and_presentation_graph_populate_figma_eval(tmp_path: Path) -> None:
    brand = load_brand(SAMPLE_BRAND_PATH)
    ctx = build_brand_design_context(brand)

    # 1. Presentation adapter
    pres_adapter = PresentationPipelineAdapter()
    pres_params = {"prompt": "Precision CNC capabilities deck", "slide_count": 4, "enable_nano_banana": False, "output_dir": str(tmp_path / "pres")}
    pres_plan = pres_adapter.plan(ctx, pres_params)
    pres_draft = pres_adapter.generate(ctx, pres_plan, pres_params)
    pres_val = pres_adapter.deterministic_validate(ctx, pres_draft, pres_params)
    pres_val = pres_adapter.multimodal_and_appeal_validate(ctx, pres_draft, pres_val, pres_params)
    assert pres_val.figma_eval_g0_passed is True
    assert pres_val.figma_eval_score is not None and pres_val.figma_eval_score >= 70
    assert len(pres_val.figma_eval_criteria) == 22

    # 2. Landing page adapter
    lp_adapter = LandingPagePipelineAdapter()
    lp_params = {"campaign_goal": "Qualified RFQs", "enable_hero_visual": False}
    lp_plan = lp_adapter.plan(ctx, lp_params)
    lp_draft = lp_adapter.generate(ctx, lp_plan, lp_params)
    lp_val = lp_adapter.deterministic_validate(ctx, lp_draft, lp_params)
    lp_val = lp_adapter.multimodal_and_appeal_validate(ctx, lp_draft, lp_val, lp_params)
    assert lp_val.figma_eval_g0_passed is True
    assert lp_val.figma_eval_score is not None and lp_val.figma_eval_score >= 70

    # 3. Sales collateral adapter
    col_adapter = SalesCollateralPipelineAdapter()
    col_params = {"collateral_type": "executive_one_pager", "focus": "Quality assurance"}
    col_plan = col_adapter.plan(ctx, col_params)
    col_draft = col_adapter.generate(ctx, col_plan, col_params)
    col_val = col_adapter.deterministic_validate(ctx, col_draft, col_params)
    col_val = col_adapter.multimodal_and_appeal_validate(ctx, col_draft, col_val, col_params)
    assert col_val.figma_eval_g0_passed is True
    assert col_val.figma_eval_score is not None and col_val.figma_eval_score >= 70

    # 4. Business document adapter
    doc_adapter = BusinessDocumentPipelineAdapter()
    doc_params = {"doc_type": "offer", "output_dir": str(tmp_path / "docs")}
    doc_plan = doc_adapter.plan(ctx, doc_params)
    doc_draft = doc_adapter.generate(ctx, doc_plan, doc_params)
    doc_val = doc_adapter.deterministic_validate(ctx, doc_draft, doc_params)
    doc_val = doc_adapter.multimodal_and_appeal_validate(ctx, doc_draft, doc_val, doc_params)
    assert doc_val.figma_eval_g0_passed is True
    assert doc_val.figma_eval_score is not None and doc_val.figma_eval_score >= 70

    # 5. Brand SVG adapter
    svg_adapter = BrandSvgPipelineAdapter()
    svg_params = {"prompt": "Precision engineering architecture diagram", "output_dir": str(tmp_path / "svgs")}
    svg_plan = svg_adapter.plan(ctx, svg_params)
    svg_draft = svg_adapter.generate(ctx, svg_plan, svg_params)
    svg_val = svg_adapter.deterministic_validate(ctx, svg_draft, svg_params)
    svg_val = svg_adapter.multimodal_and_appeal_validate(ctx, svg_draft, svg_val, svg_params)
    assert svg_val.figma_eval_g0_passed is True
    assert svg_val.figma_eval_score is not None and svg_val.figma_eval_score >= 70

    # 6. Flagship LangGraph presentation workflow
    graph = build_presentation_graph()
    final_state = graph.invoke(
        {
            "brand_path": str(SAMPLE_BRAND_PATH),
            "user_prompt": "Executive CNC capabilities overview",
            "slide_count": 4,
            "enable_nano_banana": False,
            "output_dir": str(tmp_path / "graph_out"),
            "revision_count": 0,
            "max_revisions": 1,
            "events": [],
        }
    )
    assert final_state.get("figma_eval") is not None
    assert final_state["figma_eval"]["g0"]["passed"] is True
    assert len(final_state["figma_eval"]["criteria"]) == 22
    assert final_state.get("adaptive_theme_summary") is not None


def test_fastapi_adaptive_theme_figma_eval_and_enriched_lint_endpoints() -> None:
    client = TestClient(app)

    # 1. GET /api/brand/adaptive-theme
    resp_theme = client.get("/api/brand/adaptive-theme", params={"density": "functional"})
    assert resp_theme.status_code == 200
    data_theme = resp_theme.json()
    assert data_theme["active_tonality"] == "functional"
    assert len(data_theme["luminance_steps"]) == 15
    assert "neutral" in data_theme["families"]
    assert '[data-color-scheme="dark"]' in data_theme["css_stylesheet"]
    assert data_theme["dtcg_2025"]["$schema"].endswith("2025.10/format.json")

    # 2. POST /api/brand/figma-eval
    sample_html = """<!doctype html>
<html>
<head><style>:root{--brand-primary:#0050D8;--brand-background:#FFFFFF;--brand-text-primary:#1F2933;}
main{display:grid;gap:24px;}</style></head>
<body>
  <header><h1>Mustermann Precision CNC Capabilities</h1></header>
  <main>
    <section class="card"><h2>± 0.01 mm Repeatability</h2><p>Verified 5-axis CNC turning and milling with 100% 3D CMM first-article inspection across automotive and industrial machine series.</p></section>
    <section class="card"><h2>Direct Engineering Review</h2><p>Upload STEP drawings for a confirmed 24h feasibility check and production quote.</p><button>Request Engineering Quote</button></section>
  </main>
  <footer>Mustermann Präzisionstechnik GmbH</footer>
</body></html>"""
    resp_eval = client.post(
        "/api/brand/figma-eval",
        json={"artifact_type": "landing_page", "artifact_id": "api-test-lp", "html_content": sample_html},
    )
    assert resp_eval.status_code == 200
    data_eval = resp_eval.json()
    assert data_eval["g0"]["passed"] is True
    assert len(data_eval["criteria"]) == 22
    assert data_eval["max_score"] == 53
    assert data_eval["normalized_score_pct"] >= 75.0

    # 3. GET /api/brand/design-md & POST /api/brand/lint enriched diagnostics
    resp_md = client.get("/api/brand/design-md")
    assert resp_md.status_code == 200
    data_md = resp_md.json()
    assert data_md["design_md_v04_audit"]["passed"] is True
    assert data_md["design_md_v04_audit"]["zero_warnings"] is True
    assert "default_plausibility" in data_md

    resp_lint = client.post("/api/brand/lint", json={})
    assert resp_lint.status_code == 200
    data_lint = resp_lint.json()
    assert "designspecs_audit" in data_lint
    assert "default_plausibility" in data_lint
