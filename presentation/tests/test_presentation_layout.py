"""Focused tests for JSON-driven 16:9 slide spacing, chrome, typography, and archetype geometry."""

from __future__ import annotations

from pathlib import Path

from src.design_tools.design_md import (
    compile_design_md,
    diff_design_md,
    lint_artifact_against_design_md,
    lint_design_md,
)
from src.design_tools.slide_layout_extractor import (
    REQUIRED_SLIDE_LAYOUT_CSS_VARS,
    apply_presentation_layout_to_brand,
    audit_deck_layout_consistency,
    extract_presentation_layout_from_geometry,
)
from src.models.brand import BrandMaster
from src.models.presentation import Slide, SlideCard, SlideDeck
from src.renderers.html_deck import render_deck_to_html


def test_telli_json_contains_measured_presentation_layout_tokens() -> None:
    """Verify telli_master_brand.json persists all measured spacing & layout tokens and emits matching --slide-* vars."""
    telli_path = Path(__file__).resolve().parents[1] / "data" / "telli_master_brand.json"
    brand = BrandMaster.model_validate_json(telli_path.read_text(encoding="utf-8"))

    sp = brand.visuals.spatial_and_surface
    assert sp is not None and sp.presentation_layout is not None
    pl = sp.presentation_layout
    assert pl.provenance == "measured"
    assert pl.source_reference == "telli-candidate-guide.pdf"
    assert pl.measured_pages == 13
    assert pl.canvas.width_px == 1440
    assert pl.canvas.height_px == 810
    assert pl.canvas.padding_top == "60px"
    assert pl.canvas.padding_left == "72px"
    assert pl.chrome.logo_height == "38px"
    assert pl.chrome.topbar_margin_bottom == "51px"
    assert pl.typography.eyebrow_size == "19.5px"
    assert pl.typography.headline_size == "54px"
    assert pl.archetypes.cover.right_column_width == "442px"
    assert pl.archetypes.three_column_grid.card_height == "308px"
    assert pl.archetypes.contrast_split.card_height == "384px"
    assert pl.archetypes.kpi_feature_split.total_height == "388px"
    assert pl.archetypes.process_timeline.card_height == "348px"
    assert pl.archetypes.bento_grid.tile_height == "200px"
    assert pl.archetypes.closing_cta.overlay_padding_top == "197px"

    css_vars = brand.to_css_variables()
    for var_name in REQUIRED_SLIDE_LAYOUT_CSS_VARS:
        assert var_name in css_vars


def test_mutating_json_layout_tokens_propagates_to_html_and_catches_drift() -> None:
    """Verify changing spacing tokens in master_brand.json flows into HTML & DESIGN.md and drift is caught."""
    telli_path = Path(__file__).resolve().parents[1] / "data" / "telli_master_brand.json"
    brand = BrandMaster.model_validate_json(telli_path.read_text(encoding="utf-8"))

    deck = SlideDeck(
        deck_id="deck-telli-layout-test",
        brand_id=brand.brand_id,
        title="telli Layout Consistency Test",
        slides=[
            Slide(
                slide_id="slide-1",
                layout_type="hero_title",
                theme_variant="dark",
                eyebrow="ENTERPRISE OVERVIEW",
                headline="Every customer call, handled by telli.",
                subheadline="Bring intelligence and intention to every customer interaction.",
            ),
            Slide(
                slide_id="slide-2",
                layout_type="three_column_grid",
                theme_variant="light",
                eyebrow="HOW IT WORKS",
                headline="How telli transforms customer operations.",
                cards=[
                    SlideCard(title="Pick up", bullets=["Instant answer"]),
                    SlideCard(title="Act", bullets=["Live CRM execution"]),
                    SlideCard(title="Learn", bullets=["Simulated verification"]),
                ],
            ),
            Slide(
                slide_id="slide-3",
                layout_type="closing_cta",
                theme_variant="dark",
                headline="Questions? Let's get back in touch.",
                contact_lines=["Berlin HQ · Paris · Marseille"],
                cta_url="https://www.telli.com",
            ),
        ],
    )

    html = render_deck_to_html(deck, brand)
    assert audit_deck_layout_consistency(brand, html)["passed"] is True
    assert lint_artifact_against_design_md(brand=brand, deck=deck, html_content=html).passed is True
    assert 'class="ed-stage"' in html
    assert "scaleEditorialSlides" in html
    assert "--slide-headline-weight: 500;" in html
    assert "--slide-card-title-weight: 500;" in html
    assert "--slide-3col-foot-border: none;" in html

    md_before = compile_design_md(brand)
    assert lint_design_md(md_before, brand).valid is True

    mutated = brand.model_copy(deep=True)
    assert mutated.visuals.spatial_and_surface and mutated.visuals.spatial_and_surface.presentation_layout
    mutated.visuals.spatial_and_surface.presentation_layout.canvas.padding_left = "88px"
    mutated.visuals.spatial_and_surface.presentation_layout.typography.headline_size = "58px"
    mutated.visuals.spatial_and_surface.presentation_layout.archetypes.three_column_grid.card_height = "330px"
    mutated.visuals.spatial_and_surface.presentation_layout.archetypes.bento_grid.grid_gap = "28px"

    mutated_html = render_deck_to_html(deck, mutated)
    assert "--slide-padding: 60px 72px 70px 88px;" in mutated_html
    assert "--slide-headline-size: 58px;" in mutated_html
    assert "--slide-3col-card-h: 330px;" in mutated_html
    assert "--slide-bento-gap: 28px;" in mutated_html
    assert audit_deck_layout_consistency(mutated, mutated_html)["passed"] is True

    drift_lint = lint_artifact_against_design_md(brand=mutated, deck=deck, html_content=html)
    assert drift_lint.passed is False
    assert "LAYOUT_TOKEN_DRIFT" in {i.code for i in drift_lint.issues}

    diff = diff_design_md(md_before, compile_design_md(mutated), previous_brand=brand, current_brand=mutated)
    assert diff.has_changes is True
    assert any("presentation_layout" in tc.path or "spacing" in tc.path for tc in diff.token_changes)


def test_arbitrary_brand_geometry_extraction_roundtrip(tmp_path: Path) -> None:
    """Verify any uploaded reference deck geometry persists into master_brand.json and renders without drift."""
    pages = [
        {
            "page": 1,
            "media_w": 1440.0,
            "media_h": 810.0,
            "lines": [
                {"left": 960.0, "top": 180.0, "right": 1200.0, "bottom": 202.0, "font_px_1440": 18.0, "color": "#6E6E6E", "text": "OVERVIEW"},
                {"left": 960.0, "top": 218.0, "right": 1380.0, "bottom": 282.0, "font_px_1440": 56.0, "color": "#252525", "text": "Brand Headline"},
                {"left": 960.0, "top": 480.0, "right": 1340.0, "bottom": 510.0, "font_px_1440": 26.0, "color": "#252525", "text": "Editorial lead subtitle"},
            ],
        },
        {
            "page": 2,
            "media_w": 1440.0,
            "media_h": 810.0,
            "lines": [
                {"left": 80.0, "top": 152.0, "right": 220.0, "bottom": 176.0, "font_px_1440": 20.0, "color": "#6E6E6E", "text": "CAPABILITIES"},
                {"left": 80.0, "top": 194.0, "right": 900.0, "bottom": 256.0, "font_px_1440": 52.0, "color": "#252525", "text": "Three measured pillars"},
                {"left": 80.0, "top": 668.0, "right": 420.0, "bottom": 740.0, "font_px_1440": 18.0, "color": "#3D3D3D", "text": "Footnote caption"},
            ],
        },
        {
            "page": 3,
            "media_w": 1440.0,
            "media_h": 810.0,
            "lines": [
                {"left": 120.0, "top": 240.0, "right": 520.0, "bottom": 288.0, "font_px_1440": 40.0, "color": "#252525", "text": "Get in touch."},
                {"left": 120.0, "top": 380.0, "right": 440.0, "bottom": 404.0, "font_px_1440": 19.0, "color": "#252525", "text": "hello@acme-studio.eu"},
            ],
        },
    ]
    boxes = {
        2: {
            "bg_hex": "#F1EFE9",
            "white_cards": [
                {"left": 80.0, "top": 320.0, "right": 486.0, "bottom": 640.0, "width": 406.0, "height": 320.0},
                {"left": 516.0, "top": 320.0, "right": 922.0, "bottom": 640.0, "width": 406.0, "height": 320.0},
                {"left": 952.0, "top": 320.0, "right": 1360.0, "bottom": 640.0, "width": 408.0, "height": 320.0},
            ],
            "dark_cards": [],
        }
    }
    layout = extract_presentation_layout_from_geometry(
        pages=pages,
        source_name="acme-deck.pdf",
        card_boxes=boxes,
        logo_metrics={"content": {"left": 80.0, "top": 56.0, "bottom": 96.0, "height": 40.0}},
    )
    brand = BrandMaster.model_validate(
        {
            "brand_id": "acme-studio",
            "source_url": "https://acme-studio.eu",
            "identity": {"name": "Acme Studio", "tagline": "Calm enterprise systems."},
            "visuals": {
                "colors": {
                    "primary": "#004FE1",
                    "secondary": "#2C72F5",
                    "accent": "#FF480B",
                    "background": "#FCFAF5",
                    "surface": "#FFFFFF",
                    "text_primary": "#252525",
                    "text_secondary": "#6E6E6E",
                },
                "layout_preferences": {
                    "border_radius": "18px",
                    "style_archetype": "editorial-modern",
                    "density": "spacious",
                },
            },
        }
    )
    enriched = apply_presentation_layout_to_brand(brand, layout)
    out_json = tmp_path / "acme_master_brand.json"
    out_json.write_text(enriched.model_dump_json(indent=2), encoding="utf-8")
    reloaded = BrandMaster.model_validate_json(out_json.read_text(encoding="utf-8"))

    deck = SlideDeck(
        deck_id="deck-acme-test",
        brand_id=reloaded.brand_id,
        title="Acme Studio Overview",
        slides=[
            Slide(slide_id="slide-1", layout_type="hero_title", theme_variant="dark", headline="Calm enterprise systems."),
            Slide(
                slide_id="slide-2",
                layout_type="three_column_grid",
                theme_variant="light",
                eyebrow="CAPABILITIES",
                headline="Three measured pillars",
                cards=[
                    SlideCard(title="One", bullets=["Consistent margins"]),
                    SlideCard(title="Two", bullets=["Consistent card height"]),
                    SlideCard(title="Three", bullets=["Consistent typography"]),
                ],
            ),
            Slide(slide_id="slide-3", layout_type="closing_cta", theme_variant="dark", headline="Get in touch."),
        ],
    )
    html_out = render_deck_to_html(deck, reloaded)
    assert audit_deck_layout_consistency(reloaded, html_out)["passed"] is True
    assert lint_artifact_against_design_md(brand=reloaded, deck=deck, html_content=html_out).passed is True
