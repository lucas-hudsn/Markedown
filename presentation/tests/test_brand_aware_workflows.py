"""Comprehensive Cross-Brand Verification Suite for All Upgraded Non-Presentation Workflows.

Validates that EVERY generation workflow outside the presentation engine matches the flagship
presentation workflow's brand-awareness, anti-AI-slop discipline, WCAG contrast, and Sebastian
CIEDE2000 compliance across all 4 real brands (`telli`, `Mustermann`, `Zalando`, `Deutsche Bahn`):
1. Neon SVG Studio (`POST /api/generate/svg` + 6 categories + brand logo system)
2. Neon Merch Studio (`POST /api/generate/merch` + `POST /api/generate/merch/lookbook` + 7 silhouettes)
3. Nano Banana Edition A (`harmonize_scraped_assets`, `composite_brand_logo`, `micro_edit_visual`)
4. Omnichannel Artifacts (`generate_sales_collateral`, `generate_landing_page`, `generate_merch_lookbook`)
5. Business Document Templates (`POST /api/generate/document` across distinct archetypes + sibling design-systems)
6. Veo 3 / Genie 4 Motion Reels (3 modes × 3 aspect ratios) & Live Voice Advisor
7. Brand Design Kit (`build_brand_design_kit` + `workbench_lint`)
8. Inline Copy Tweaks (`tweak_copy_inline` — banned cliché removal, verified metrics, <300ms)
9. Generalized Artifact Vision Critic (`POST /api/critic/artifact`)
10. Tool-Use Engine (`invoke_generate_branded_svg_tool`, `invoke_generate_merch_item_tool`, `invoke_generate_merch_lookbook_tool`)
"""

from __future__ import annotations

import defusedxml.ElementTree as ET
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from src.agents.tool_use_engine import (
    invoke_generate_branded_svg_tool,
    invoke_generate_merch_item_tool,
    invoke_generate_merch_lookbook_tool,
)
from src.api.server import app
from src.context.brand_store import load_brand
from src.design_tools.design_md import (
    lint_html_document_against_design_md,
    lint_svg_against_design_md,
)
from src.design_tools.kit_builder import build_brand_design_kit
from src.generators.merch_studio import generate_merch_item, generate_merch_lookbook
from src.generators.svg_studio import build_brand_logo_svgs, generate_branded_svg
from src.multimodal.inline_copy import InlineCopyTweakRequest, tweak_copy_inline

try:
    from src.generators.omnichannel_artifacts import (
        generate_landing_page,
        generate_sales_collateral,
    )
    from src.generators.omnichannel_artifacts import (
        generate_merch_lookbook as generate_omnichannel_merch,
    )

    HAS_OMNICHANNEL_ARTIFACTS = True
except ImportError:
    HAS_OMNICHANNEL_ARTIFACTS = False
from src.multimodal.motion_and_voice import (
    VeoMotionRequest,
    generate_veo_motion_asset,
    run_live_voice_advisor_turn,
)
from src.multimodal.nano_banana import (
    composite_brand_logo,
    harmonize_scraped_assets,
    micro_edit_visual,
)
from src.multimodal.vision_critic import critique_visual_artifact
from src.renderers.document_templates import render_planned_document

PRESENTATION_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = PRESENTATION_ROOT.parent

REAL_BRAND_PATHS: list[tuple[str, Path, bool]] = [
    ("telli", PRESENTATION_ROOT / "data" / "telli_master_brand.json", False),
    ("mustermann", PRESENTATION_ROOT / "data" / "sample_master_brand.json", True),
    ("zalando", REPO_ROOT / "onboarding" / "local-examples" / "zalando" / "output" / "master_brand.json", False),
    ("deutsche-bahn", REPO_ROOT / "onboarding" / "local-examples" / "deutsche-bahn" / "output" / "master_brand.json", False),
]


def _assert_zero_slop(text: str, is_industrial: bool) -> None:
    assert "<linearGradient" not in text
    assert "<radialGradient" not in text
    assert "linear-gradient(" not in text
    assert "radial-gradient(" not in text
    assert "border-radius: 999px" not in text
    assert "#0B1120" not in text.upper()
    assert "#0F172A" not in text.upper()
    assert "DTCG Token Lock:" not in text
    assert "Verified Specimen Asset" not in text
    assert "SYSTEM ARCHITECTURE SPECIMEN" not in text
    if not is_industrial:
        low = text.lower()
        assert "42crmo4" not in low
        assert "exw musterstadt" not in low
        assert "beispiel antriebstechnik" not in low
        assert "max mustermann" not in low


@pytest.mark.parametrize("label,brand_path,is_industrial", REAL_BRAND_PATHS)
def test_svg_studio_all_categories_and_logos_across_brands(
    tmp_path: Path,
    label: str,
    brand_path: Path,
    is_industrial: bool,
) -> None:
    brand = load_brand(brand_path)
    logos = build_brand_logo_svgs(brand)
    assert set(logos.keys()) >= {"logo_light", "logo_dark", "logo_mark", "logo_mono_black", "favicon"}
    for variant, markup in logos.items():
        ET.fromstring(markup)
        lint = lint_svg_against_design_md(brand, markup, artifact_label=f"{label}-{variant}.svg")
        assert lint.passed is True, f"{label} {variant} lint failed: {lint.issues}"

    for cat in (
        "editorial_illustration",
        "technical_blueprint",
        "system_architecture",
        "data_infographic",
        "social_card",
        "logo_lockup",
    ):
        asset = generate_branded_svg(
            brand=brand,
            prompt=f"{brand.identity.name} {cat.replace('_', ' ')} showcase",
            category=cat,  # type: ignore[arg-type]
            aspect_ratio="1200x630" if cat == "social_card" else "16:10",
            output_dir=tmp_path / "svg",
            brand_path=brand_path,
            record_memory=False,
        )
        assert Path(asset.svg_path).exists()
        ET.fromstring(asset.svg_markup)
        assert asset.design_md_lint["passed"] is True
        assert asset.design_md_lint["score"] == 100
        assert asset.sebastian_rules_passed is True
        assert asset.contrast_verified is True
        _assert_zero_slop(asset.svg_markup, is_industrial)


@pytest.mark.parametrize("label,brand_path,is_industrial", REAL_BRAND_PATHS)
def test_merch_studio_items_lookbook_and_nano_banana_across_brands(
    tmp_path: Path,
    label: str,
    brand_path: Path,
    is_industrial: bool,
) -> None:
    brand = load_brand(brand_path)

    # 1. Full Merch Studio Lookbook
    lookbook = generate_merch_lookbook(
        brand=brand,
        campaign_theme="2026 European Summit Collection",
        output_dir=tmp_path / "merch",
        brand_path=brand_path,
    )
    assert len(lookbook.items) >= 4
    assert lookbook.design_md_lint["passed"] is True
    assert lookbook.design_md_lint["score"] == 100
    assert lookbook.sebastian_rules_passed is True
    html_text = Path(lookbook.lookbook_html_path).read_text(encoding="utf-8")
    _assert_zero_slop(html_text, is_industrial)
    for item in lookbook.items:
        assert item.production_spec.surface_contrast_ratio >= 4.5
        assert item.production_spec.wcag_contrast_passed is True
        assert item.design_md_lint["passed"] is True
        assert item.sebastian_rules_passed is True

    # 2. All 7 individual merch silhouettes
    for item_type in (
        "apparel",
        "tote_bag",
        "drinkware",
        "notebook_stationery",
        "packaging_box",
        "event_signage",
        "sticker_lanyard",
    ):
        merch = generate_merch_item(
            brand=brand,
            item_type=item_type,  # type: ignore[arg-type]
            prompt=f"Official {brand.identity.name} {item_type}",
            output_dir=tmp_path / "merch_items",
            brand_path=brand_path,
        )
        assert Path(merch.asset_path).exists()
        assert merch.svg_markup is not None
        ET.fromstring(merch.svg_markup)
        assert merch.design_md_lint["passed"] is True
        assert merch.production_spec.surface_contrast_ratio >= 4.5
        _assert_zero_slop(merch.svg_markup, is_industrial)

    # 3. Nano Banana Edition A (Harmonize, Logo Composite, Micro-Edit)
    harm = harmonize_scraped_assets(
        brand=brand,
        image_urls=[f"{brand.source_url.rstrip('/')}/hero.png"],
        persist_to_brand=False,
    )
    assert harm.harmonized_assets[0].design_md_lint["passed"] is True
    assert harm.harmonized_assets[0].sebastian_rules_passed is True

    for mode in ("apparel_stitch", "product_emboss", "ui_header_badge", "subtle_watermark"):
        comp = composite_brand_logo(
            brand=brand,
            prompt=f"{brand.identity.name} studio mockup for {mode}",
            logo_mode=mode,  # type: ignore[arg-type]
            surface_theme="dark",
        )
        assert comp.contrast_ratio_on_surface >= 4.5
        assert ".example.com" not in comp.logo_asset_used
        assert comp.design_md_lint["passed"] is True
        assert comp.sebastian_rules_passed is True
        svg_text = Path(comp.asset_path).read_text(encoding="utf-8")
        _assert_zero_slop(svg_text, is_industrial)

    micro = micro_edit_visual(
        brand=brand,
        instruction="Refine lighting and highlight primary accent with #2F6BFF and Arial",
        save_as_visual_rule=False,
    )
    assert micro.design_md_lint["passed"] is True
    assert micro.sebastian_rules_passed is True
    _assert_zero_slop(Path(micro.asset_path).read_text(encoding="utf-8"), is_industrial)


@pytest.mark.parametrize("label,brand_path,is_industrial", REAL_BRAND_PATHS)
def test_business_documents_distinct_layouts_across_brands(
    tmp_path: Path,
    label: str,
    brand_path: Path,
    is_industrial: bool,
) -> None:
    brand = load_brand(brand_path)
    for doc_type in (
        "offer",
        "datasheet",
        "invoice",
        "delivery-note",
        "quality-plan",
        "business-letter",
        "email-signature",
        "one-pager",
    ):
        rendered = render_planned_document(
            brand=brand,
            doc_type=doc_type,  # type: ignore[arg-type]
            custom_focus=f"{brand.identity.name} Q4 Commercial Package",
            output_dir=tmp_path / "docs",
            brand_path=brand_path,
        )
        html_text = Path(rendered.html_path).read_text(encoding="utf-8")
        assert rendered.rule_check_passed is True
        assert rendered.design_md_lint["passed"] is True
        assert rendered.design_md_lint["score"] == 100
        _assert_zero_slop(html_text, is_industrial)
        if doc_type in {"email-signature", "business-letter"}:
            assert "Items &amp; Specifications" not in html_text
            assert "Summary / Total" not in html_text
        if doc_type == "email-signature":
            assert 'class="sig-card"' in html_text


@pytest.mark.parametrize("label,brand_path,is_industrial", REAL_BRAND_PATHS)
def test_motion_reels_live_voice_kit_copy_and_omnichannel_across_brands(
    tmp_path: Path,
    label: str,
    brand_path: Path,
    is_industrial: bool,
) -> None:
    brand = load_brand(brand_path)

    # 1. Motion Reels (3 modes × 3 aspect ratios)
    for mode, ratio, expected_vb in (
        ("title_slide_loop", "16:9", "0 0 1280 720"),
        ("merch_product_reel", "9:16", "0 0 720 1280"),
        ("genie_4_world_stage", "1:1", "0 0 960 960"),
    ):
        motion = generate_veo_motion_asset(
            brand=brand,
            request=VeoMotionRequest(
                prompt=f"{brand.identity.name} studio showcase ({mode})",
                motion_mode=mode,  # type: ignore[arg-type]
                duration_seconds=5,
                aspect_ratio=ratio,  # type: ignore[arg-type]
                use_genie_world=(mode == "genie_4_world_stage"),
            ),
        )
        svg_text = Path(motion.motion_asset_path).read_text(encoding="utf-8")
        player_html = Path(motion.player_html_path).read_text(encoding="utf-8")
        assert f'viewBox="{expected_vb}"' in svg_text
        assert motion.design_md_lint["passed"] is True
        assert motion.player_lint["passed"] is True
        assert motion.sebastian_rules_passed is True
        _assert_zero_slop(svg_text, is_industrial)
        _assert_zero_slop(player_html, is_industrial)

    # 2. Live Voice Advisor
    voice = run_live_voice_advisor_turn(
        brand=brand,
        user_transcript="Review our visual consistency and suggest an improvement.",
    )
    if label in {"telli", "mustermann"}:
        assert voice.design_md_valid is True
    else:
        # Raw onboarding exports (Zalando bright orange primary / DB font conflict) honestly trigger remediation actions
        assert len(voice.suggested_actions) >= 1
    assert "rim glow" not in voice.assistant_transcript.lower()
    for act in voice.suggested_actions:
        assert "rim glow" not in act.summary.lower()

    # 3. Brand Design Kit
    kit = build_brand_design_kit(brand, output_dir=tmp_path / "kits")
    assert kit["workbench_lint"]["passed"] is True
    assert kit["workbench_lint"]["score"] == 100
    wb_html = Path(kit["workbench_html_path"]).read_text(encoding="utf-8")
    _assert_zero_slop(wb_html, is_industrial)
    if label == "telli":
        assert "Tiempos Text" in wb_html
    if label == "deutsche-bahn":
        assert "Pantone 485" in wb_html

    # 4. Inline Copy Tweaks (cliché removal + verified metrics + <300ms)
    tweak = tweak_copy_inline(
        brand=brand,
        request=InlineCopyTweakRequest(
            text="Our world-class game-changer platform seamlessly boosts synergy for teams",
            action="add_metric_callout",
            field_type="headline",
        ),
    )
    assert tweak.latency_ms < 300.0
    assert tweak.guardrails_verified is True
    assert tweak.voice_compliance_score == 100
    assert "10x Faster Autonomous Execution" not in tweak.tweaked_text
    assert "game-changer" not in tweak.tweaked_text.lower()
    assert len(tweak.banned_phrases_removed) >= 1

    # 5. Omnichannel Artifacts (Collateral, Landing Page, Omnichannel Merch w/ Nano Banana enabled)
    if HAS_OMNICHANNEL_ARTIFACTS:
        for res in (
            generate_sales_collateral(brand, brand_path=brand_path),
            generate_landing_page(brand, brand_path=brand_path),
            generate_omnichannel_merch(brand, enable_nano_banana=True, brand_path=brand_path),
        ):
            html_out = Path(res.html_path).read_text(encoding="utf-8")
            lint = lint_html_document_against_design_md(brand, html_out, artifact_label=f"{label}-{res.artifact_type}.html")
            assert lint.passed is True, f"{label} {res.artifact_type}: {lint.issues}"
            _assert_zero_slop(html_out, is_industrial)


def test_new_fastapi_endpoints_and_artifact_vision_critic(tmp_path: Path) -> None:
    client = TestClient(app)
    telli_path = str(PRESENTATION_ROOT / "data" / "telli_master_brand.json")

    # 1. POST /api/generate/svg
    svg_resp = client.post(
        "/api/generate/svg",
        json={
            "prompt": "telli Duo real-time voice and reasoning architecture",
            "category": "system_architecture",
            "aspect_ratio": "16:9",
            "brand_path": telli_path,
        },
    )
    assert svg_resp.status_code == 200
    svg_data = svg_resp.json()["svg"]
    assert svg_data["design_md_lint"]["passed"] is True
    assert svg_data["sebastian_rules_passed"] is True

    # 2. POST /api/generate/merch
    merch_resp = client.post(
        "/api/generate/merch",
        json={
            "item_type": "tote_bag",
            "prompt": "Berlin Voice AI Summit editorial canvas tote",
            "brand_path": telli_path,
        },
    )
    assert merch_resp.status_code == 200
    merch_data = merch_resp.json()["merch"]
    assert merch_data["design_md_lint"]["passed"] is True
    assert merch_data["production_spec"]["surface_contrast_ratio"] >= 4.5

    # 3. POST /api/generate/merch/lookbook
    lb_resp = client.post(
        "/api/generate/merch/lookbook",
        json={"campaign_theme": "telli Launch Pack", "brand_path": telli_path},
    )
    assert lb_resp.status_code == 200
    lb_data = lb_resp.json()["lookbook"]
    assert lb_data["design_md_lint"]["passed"] is True
    assert len(lb_data["items"]) >= 4

    # 4. POST /api/critic/artifact — clean SVG passes, defective AI-slop SVG fails
    clean_crit = client.post(
        "/api/critic/artifact",
        json={"asset_path": svg_data["svg_path"], "artifact_type": "svg", "brand_path": telli_path},
    )
    assert clean_crit.status_code == 200
    assert clean_crit.json()["vision_critique"]["passed"] is True

    bad_svg = tmp_path / "slop.svg"
    bad_svg.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 480">'
        '<defs><linearGradient id="g"><stop offset="0%" stop-color="#0B1120"/></linearGradient></defs>'
        '<rect width="800" height="480" fill="#000000"/>'
        '<text x="20" y="40" font-family="Arial" fill="#0F172A">42CrMo4 DTCG Token Lock:</text>'
        "</svg>",
        encoding="utf-8",
    )
    bad_crit = critique_visual_artifact(
        brand=load_brand(telli_path),
        asset_path=bad_svg,
        artifact_type="svg",
    )
    assert bad_crit.passed is False
    assert len(bad_crit.issues) >= 3

    # 5. Tool-Use Engine invocations
    telli_brand = load_brand(telli_path)
    svg_asset, svg_call = invoke_generate_branded_svg_tool(
        telli_brand, "Editorial horizon", category="editorial_illustration", output_dir=str(tmp_path / "t_svg")
    )
    assert svg_call.tool_name == "generate_branded_svg_tool"
    assert svg_asset.design_md_lint["passed"] is True

    merch_item, merch_call = invoke_generate_merch_item_tool(
        telli_brand, item_type="notebook_stationery", output_dir=str(tmp_path / "t_merch")
    )
    assert merch_call.tool_name == "generate_merch_item_tool"
    assert merch_item.design_md_lint["passed"] is True

    merch_lb, lb_call = invoke_generate_merch_lookbook_tool(
        telli_brand, campaign_theme="Enterprise Launch", output_dir=str(tmp_path / "t_lb")
    )
    assert lb_call.tool_name == "generate_merch_lookbook_tool"
    assert merch_lb.design_md_lint["passed"] is True
