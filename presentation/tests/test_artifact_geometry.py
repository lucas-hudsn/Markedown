"""Phase 4B Verification Suite — Non-Slide Artifact Geometry & Visual Craft Lock.

Validates crisp geometry, print fidelity, responsive framing, XML safety, and WCAG AA
contrast across both `sample_master_brand.json` (Mustermann) and `telli_master_brand.json`
for every non-slide artifact renderer:
1. Neon SVG Studio (`svg_studio.py`) — all 6 categories, light/dark themes, brand logos,
   long/special-char brand taglines & labels, and post-processed LLM SVG geometry lock.
2. Business Document Templates (`document_templates.py`) — ISO A4 `210mm × 297mm` sheet
   geometry, `@page` & `@media print` fidelity, `table-layout: fixed` + `tabular-nums`,
   and compact `560px` centered email signatures.
3. Omnichannel Sales Collateral (`omnichannel_artifacts.py`) — A4 framing (`210mm × 297mm`)
   and WCAG-verified badge/callout contrast (zero white-on-bright-accent failures).
4. Responsive HTML5 Landing Pages (`omnichannel_artifacts.py`) — mobile breakpoints,
   `clamp(2rem, 4.5vw, 3.6rem)` hero typography, `:focus-visible` rings, and zero raw
   horizontal-overflow traps.
5. Physical Merch & Print Spec Lookbooks (`omnichannel_artifacts.py`) — grid card framing,
   explicit `aspect-ratio` + `object-fit: contain` stages, WCAG-verified Hex/CMYK/Pantone
   spec pills, and clean `@media print` styling.
"""

from __future__ import annotations

import re
from pathlib import Path

import defusedxml.ElementTree as ET
import pytest
from src.context.brand_store import load_brand
from src.design_tools.consistency_tools import contrast_ratio
from src.design_tools.design_md import (
    lint_html_document_against_design_md,
    lint_svg_against_design_md,
)
from src.generators.omnichannel_artifacts import (
    generate_landing_page,
    generate_merch_lookbook,
    generate_sales_collateral,
)
from src.generators.svg_studio import (
    _deep_sanitize_svg,
    build_brand_logo_svgs,
    enforce_svg_geometry,
    generate_branded_svg,
)
from src.renderers.document_templates import render_planned_document

PRESENTATION_ROOT = Path(__file__).resolve().parents[1]

CORE_BRANDS: list[tuple[str, Path]] = [
    ("mustermann", PRESENTATION_ROOT / "data" / "sample_master_brand.json"),
    ("telli", PRESENTATION_ROOT / "data" / "telli_master_brand.json"),
]

ALL_SVG_CATEGORIES = (
    "editorial_illustration",
    "technical_blueprint",
    "system_architecture",
    "data_infographic",
    "social_card",
    "logo_lockup",
)


def _assert_valid_svg_root_geometry(svg_markup: str, *, context: str) -> ET.Element:
    root = ET.fromstring(svg_markup)
    view_box = root.attrib.get("viewBox", "").strip()
    assert view_box, f"{context}: missing viewBox"
    vb_parts = [float(tok) for tok in re.split(r"[\s,]+", view_box)]
    assert len(vb_parts) == 4, f"{context}: invalid viewBox '{view_box}'"
    assert vb_parts[2] > 0 and vb_parts[3] > 0, f"{context}: non-positive viewBox '{view_box}'"

    par = root.attrib.get("preserveAspectRatio", "").strip()
    assert par == "xMidYMid meet", f"{context}: expected preserveAspectRatio='xMidYMid meet', got '{par}'"

    w_attr = root.attrib.get("width", "").strip()
    h_attr = root.attrib.get("height", "").strip()
    assert re.match(r"^\d+(?:\.\d+)?$", w_attr), f"{context}: non-numeric width '{w_attr}'"
    assert re.match(r"^\d+(?:\.\d+)?$", h_attr), f"{context}: non-numeric height '{h_attr}'"
    assert float(w_attr) > 0 and float(h_attr) > 0, f"{context}: non-positive width/height"
    return root


def _extract_css_rule_colors(html_text: str, selector_regex: str) -> tuple[str, str]:
    match = re.search(
        rf"{selector_regex}\s*\{{([^}}]+)\}}",
        html_text,
        flags=re.IGNORECASE | re.DOTALL,
    )
    assert match is not None, f"CSS rule for `{selector_regex}` not found"
    body = match.group(1)
    bg_m = re.search(r"background(?:-color)?\s*:\s*(#[0-9a-fA-F]{3,6})\b", body)
    fg_m = re.search(r"(?<![a-z-])color\s*:\s*(#[0-9a-fA-F]{3,6})\b", body)
    assert bg_m is not None, f"Background hex not found in `{selector_regex}` rule"
    assert fg_m is not None, f"Foreground color hex not found in `{selector_regex}` rule"
    return fg_m.group(1).upper(), bg_m.group(1).upper()


# ---------------------------------------------------------------------------
# 1. Neon SVG Studio — Vector Geometry, Text Framing, XML Safety & Contrast
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("label,brand_path", CORE_BRANDS)
def test_svg_studio_geometry_long_labels_and_dark_light_contrast(
    tmp_path: Path,
    label: str,
    brand_path: Path,
) -> None:
    brand = load_brand(brand_path).model_copy(deep=True)
    # Stress-test long brand tagline, special XML characters (&, <, >), and long prompt
    brand.identity.tagline = (
        "Ultra-precise R&D < 0.01 mm & > 99.9% end-to-end automated verification across "
        "every European enterprise manufacturing, engineering & customer operations workflow"
    )
    avoid_fonts_lower = {f.strip().lower() for f in (brand.onboarding.avoid.fonts if brand.onboarding else [])}

    # Brand logo lockups & marks
    logos = build_brand_logo_svgs(brand)
    for variant, markup in logos.items():
        _assert_valid_svg_root_geometry(markup, context=f"{label}:{variant}")
        lint = lint_svg_against_design_md(brand, markup, artifact_label=f"{label}-{variant}.svg")
        assert lint.passed is True, f"{label} {variant}: {lint.issues}"

    # All 6 categories across light and dark themes
    for category in ALL_SVG_CATEGORIES:
        for theme in ("light", "dark"):
            asset = generate_branded_svg(
                brand=brand,
                prompt=(
                    f"{brand.identity.name} R&D < 0.01 mm & > 99% long multi-stage "
                    f"{category.replace('_', ' ')} showcase with extended architectural annotations"
                ),
                category=category,  # type: ignore[arg-type]
                aspect_ratio="1200x630" if category == "social_card" else "16:10",
                surface_theme=theme,  # type: ignore[arg-type]
                output_dir=tmp_path / f"svg_{label}_{theme}",
                brand_path=brand_path,
                record_memory=False,
            )
            root = _assert_valid_svg_root_geometry(
                asset.svg_markup,
                context=f"{label}:{category}:{theme}",
            )
            lint = lint_svg_against_design_md(
                brand,
                asset.svg_markup,
                artifact_label=f"{label}-{category}-{theme}.svg",
            )
            assert lint.passed is True, f"{label} {category} ({theme}): {lint.issues}"
            assert lint.score == 100
            assert asset.sebastian_rules_passed is True
            assert asset.contrast_verified is True

            # Verify no single rendered SVG text line is excessively long (no unclipped overflow text)
            for elem in root.iter():
                if elem.tag.endswith("text") or elem.tag.endswith("tspan"):
                    txt = (elem.text or "").strip()
                    if txt:
                        assert len(txt) <= 96, (
                            f"{label} {category} ({theme}) emitted overly long text line ({len(txt)} chars): {txt!r}"
                        )
                    ff = elem.attrib.get("font-family", "")
                    for bad_font in avoid_fonts_lower:
                        assert bad_font not in ff.lower(), (
                            f"{label} {category} ({theme}) leaked avoided font '{bad_font}' in font-family='{ff}'"
                        )


@pytest.mark.parametrize("label,brand_path", CORE_BRANDS)
def test_svg_post_processing_hardens_raw_llm_svgs(
    label: str,
    brand_path: Path,
) -> None:
    brand = load_brand(brand_path)
    avoid_font = brand.onboarding.avoid.fonts[0] if (brand.onboarding and brand.onboarding.avoid.fonts) else "Arial"
    avoid_color = brand.onboarding.avoid.colors[0] if (brand.onboarding and brand.onboarding.avoid.colors) else "#000000"

    # Simulate messy post-processed LLM SVG: missing viewBox, missing preserveAspectRatio, % width, raw &, <, >
    raw_llm_svg = (
        f'<svg width="100%" height="auto">'
        f'<rect width="960" height="540" fill="{brand.visuals.colors.background}" />'
        f'<text x="40" y="80" font-family="{avoid_font}, sans-serif" fill="{avoid_color}">'
        f"R&D Precision < 0.01 mm & Latency > 99% Guaranteed"
        f"</text>"
        f"</svg>"
    )
    sanitized = _deep_sanitize_svg(brand, raw_llm_svg, default_width=960, default_height=540)
    root = _assert_valid_svg_root_geometry(sanitized, context=f"{label}:raw-llm")
    assert root.attrib["viewBox"] == "0 0 960 540"
    assert root.attrib["width"] == "960"
    assert root.attrib["height"] == "540"
    lint = lint_svg_against_design_md(brand, sanitized, artifact_label=f"{label}-llm.svg")
    assert lint.passed is True, f"{label} raw LLM SVG lint failed: {lint.issues}"

    # Verify enforce_svg_geometry derives viewBox from numeric width/height when viewBox is absent
    minimal = '<svg width="640" height="400"><rect width="640" height="400" fill="#FFFFFF" /></svg>'
    normalized = enforce_svg_geometry(minimal)
    norm_root = _assert_valid_svg_root_geometry(normalized, context=f"{label}:minimal")
    assert norm_root.attrib["viewBox"] == "0 0 640 400"


# ---------------------------------------------------------------------------
# 2. ISO A4 Business Documents & Compact Email Signatures
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("label,brand_path", CORE_BRANDS)
@pytest.mark.parametrize("doc_type", ("offer", "invoice", "datasheet", "business-letter"))
def test_business_documents_a4_geometry_print_css_and_lint(
    tmp_path: Path,
    label: str,
    brand_path: Path,
    doc_type: str,
) -> None:
    brand = load_brand(brand_path)
    rendered = render_planned_document(
        brand=brand,
        doc_type=doc_type,  # type: ignore[arg-type]
        custom_focus=f"{brand.identity.name} Q4 Commercial & Technical Package",
        output_dir=tmp_path / f"docs_{label}",
        brand_path=brand_path,
    )
    html_text = Path(rendered.html_path).read_text(encoding="utf-8")

    # True ISO A4 sheet geometry & print fidelity
    assert "width: 210mm;" in html_text
    assert "min-height: 297mm;" in html_text
    assert "@page { size: A4; margin: 0; }" in html_text
    assert "@media print" in html_text
    assert "print-color-adjust: exact;" in html_text
    assert "break-inside: avoid;" in html_text

    # Table & numeric stability
    assert "table-layout: fixed;" in html_text
    assert "overflow-wrap: anywhere;" in html_text
    assert "font-variant-numeric: tabular-nums;" in html_text
    if doc_type in {"offer", "invoice", "datasheet"}:
        assert "<colgroup>" in html_text

    # Inline SVGs carry preserveAspectRatio
    for svg_tag in re.findall(r"<svg\b[^>]*>", html_text, flags=re.IGNORECASE):
        assert "preserveAspectRatio" in svg_tag

    lint = lint_html_document_against_design_md(
        brand,
        html_text,
        artifact_label=f"{label}-{doc_type}.html",
    )
    assert lint.passed is True, f"{label} {doc_type} lint failed: {lint.issues}"
    assert lint.score == 100
    assert rendered.rule_check_passed is True


@pytest.mark.parametrize("label,brand_path", CORE_BRANDS)
def test_email_signature_compact_560px_card_zero_overflow(
    tmp_path: Path,
    label: str,
    brand_path: Path,
) -> None:
    brand = load_brand(brand_path)
    rendered = render_planned_document(
        brand=brand,
        doc_type="email-signature",
        output_dir=tmp_path / f"sig_{label}",
        brand_path=brand_path,
    )
    html_text = Path(rendered.html_path).read_text(encoding="utf-8")
    assert 'class="sig-card"' in html_text
    assert "max-width: 560px;" in html_text
    assert "overflow-wrap: anywhere;" in html_text
    assert "@media (max-width: 480px)" in html_text

    lint = lint_html_document_against_design_md(
        brand,
        html_text,
        artifact_label=f"{label}-email-signature.html",
    )
    assert lint.passed is True, f"{label} email-signature lint failed: {lint.issues}"
    assert lint.score == 100


# ---------------------------------------------------------------------------
# 3. A4 Sales Collateral — True A4 Sheet & WCAG Contrast Lock
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("label,brand_path", CORE_BRANDS)
@pytest.mark.parametrize("collateral_type", ("executive_one_pager", "competitor_battlecard", "case_study"))
def test_sales_collateral_a4_framing_and_wcag_badge_contrast(
    label: str,
    brand_path: Path,
    collateral_type: str,
) -> None:
    brand = load_brand(brand_path)
    res = generate_sales_collateral(
        brand,
        collateral_type=collateral_type,  # type: ignore[arg-type]
        focus="Enterprise European Rollout",
        recipient_or_competitor="Legacy Alternative",
        brand_path=brand_path,
    )
    html_text = Path(res.html_path).read_text(encoding="utf-8")

    # A4 sheet framing & print CSS
    assert "width: 210mm;" in html_text
    assert "min-height: 297mm;" in html_text
    assert "@page { size: A4;" in html_text
    assert "@media print" in html_text
    assert "print-color-adjust: exact;" in html_text
    assert "overflow-wrap: break-word;" in html_text
    assert "table-layout: fixed;" in html_text

    # Zero WCAG white-on-bright-accent contrast failures across CTA pill, table header, CTA banner & metric boxes
    for sel in (r"\.cta-pill", r"\bth", r"\.cta-banner", r"\.metric-box"):
        fg_hex, bg_hex = _extract_css_rule_colors(html_text, sel)
        cr = contrast_ratio(fg_hex, bg_hex)
        assert cr >= 4.5, (
            f"{label} {collateral_type} selector `{sel}` failed WCAG AA contrast: "
            f"{fg_hex} on {bg_hex} = {cr:.2f}:1 (< 4.5:1)"
        )

    # Specifically verify Mustermann bright amber accent (#FFB000) never pairs with #FFFFFF
    if label == "mustermann":
        pill_fg, pill_bg = _extract_css_rule_colors(html_text, r"\.cta-pill")
        assert pill_bg == "#FFB000"
        assert pill_fg != "#FFFFFF"

    lint = lint_html_document_against_design_md(
        brand,
        html_text,
        artifact_label=f"{label}-{collateral_type}.html",
    )
    assert lint.passed is True, f"{label} {collateral_type} lint failed: {lint.issues}"
    assert lint.score == 100


# ---------------------------------------------------------------------------
# 4. Responsive HTML5 Landing Pages — Breakpoints, Clamped Type & No Overflow
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("label,brand_path", CORE_BRANDS)
@pytest.mark.parametrize("enable_hero_visual", (False, True))
def test_landing_pages_responsive_breakpoints_clamped_type_and_zero_overflow_traps(
    label: str,
    brand_path: Path,
    enable_hero_visual: bool,
) -> None:
    brand = load_brand(brand_path)
    res = generate_landing_page(
        brand,
        campaign_goal="Qualified Enterprise Pipeline",
        focus=f"{brand.identity.name} Flagship System",
        enable_hero_visual=enable_hero_visual,
        brand_path=brand_path,
    )
    html_text = Path(res.html_path).read_text(encoding="utf-8")

    # Mobile responsive breakpoint collapsing grids to 1 column
    assert "@media (max-width: 768px)" in html_text
    assert "grid-template-columns: 1fr;" in html_text
    assert "clamp(2rem, 4.5vw, 3.6rem)" in html_text
    assert "box-sizing: border-box;" in html_text
    assert "max-width: 100%;" in html_text
    assert ":focus-visible" in html_text
    assert "overflow-x: clip;" in html_text

    # Zero raw fixed-pixel minmax(...) grid traps (every minmax track must guard with min(100%, ...))
    for raw_min in re.findall(r"minmax\(([^,]+),", html_text):
        assert "min(100%" in raw_min, (
            f"{label} landing page has potential mobile horizontal-overflow trap: minmax({raw_min}, ...)"
        )

    if enable_hero_visual:
        for svg_tag in re.findall(r"<svg\b[^>]*>", html_text, flags=re.IGNORECASE):
            assert "preserveAspectRatio" in svg_tag

    lint = lint_html_document_against_design_md(
        brand,
        html_text,
        artifact_label=f"{label}-landing-{enable_hero_visual}.html",
    )
    assert lint.passed is True, f"{label} landing page lint failed: {lint.issues}"
    assert lint.score == 100


# ---------------------------------------------------------------------------
# 5. Merch Lookbooks — Explicit Card Aspect Ratios, Print Specs & WCAG Pills
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("label,brand_path", CORE_BRANDS)
def test_merch_lookbooks_aspect_ratios_print_specs_and_wcag_pills(
    label: str,
    brand_path: Path,
) -> None:
    brand = load_brand(brand_path)
    res = generate_merch_lookbook(
        brand,
        enable_nano_banana=False,
        brand_path=brand_path,
    )
    html_text = Path(res.html_path).read_text(encoding="utf-8")

    # Explicit aspect-ratio framing + object-fit: contain (never distorting/cropping silhouettes)
    assert "aspect-ratio: 16 / 10;" in html_text
    assert "object-fit: contain;" in html_text
    assert "@page { size: A4;" in html_text
    assert "@media print" in html_text
    assert "print-color-adjust: exact;" in html_text
    assert "break-inside: avoid;" in html_text
    assert "CMYK Process" in html_text
    assert "border-radius: 999px" not in html_text

    # Hex / CMYK / Pantone spec pills exist on every merch card and pass WCAG AA >= 4.5:1
    assert 'class="print-spec-pills"' in html_text
    pill_color_pairs = re.findall(
        r'class="spec-pill"\s+style="background-color:(#[0-9a-fA-F]{6});color:(#[0-9a-fA-F]{6});"',
        html_text,
    )
    assert len(pill_color_pairs) >= 12, f"{label} lookbook missing Hex/Ink/Accent spec pills"
    for bg_hex, fg_hex in pill_color_pairs:
        cr = contrast_ratio(fg_hex, bg_hex)
        assert cr >= 4.5, (
            f"{label} lookbook spec pill contrast failed WCAG AA: {fg_hex} on {bg_hex} = {cr:.2f}:1"
        )

    # Every embedded SVG has preserveAspectRatio="xMidYMid meet"
    for svg_tag in re.findall(r"<svg\b[^>]*>", html_text, flags=re.IGNORECASE):
        assert "preserveAspectRatio" in svg_tag

    lint = lint_html_document_against_design_md(
        brand,
        html_text,
        artifact_label=f"{label}-merch-lookbook.html",
    )
    assert lint.passed is True, f"{label} merch lookbook lint failed: {lint.issues}"
    assert lint.score == 100
