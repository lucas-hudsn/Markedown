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

import html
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
from src.generators.merch_studio import (
    _build_lookbook_hero_title,
)
from src.generators.merch_studio import (
    generate_merch_lookbook as generate_studio_merch_lookbook,
)
from src.generators.omnichannel_artifacts import (
    _smart_trim,
    generate_landing_page,
    generate_merch_lookbook,
    generate_sales_collateral,
)
from src.generators.svg_studio import (
    _deep_sanitize_svg,
    _fit_svg_text,
    _wrap_svg_text,
    build_brand_logo_svgs,
    enforce_svg_geometry,
    generate_branded_svg,
)
from src.renderers.document_templates import render_planned_document

PRESENTATION_ROOT = Path(__file__).resolve().parents[1]
MUSTERMANN_PATH = PRESENTATION_ROOT / "data" / "sample_master_brand.json"
TELLI_PATH = PRESENTATION_ROOT / "data" / "telli_master_brand.json"

CORE_BRANDS: list[tuple[str, Path]] = [
    ("mustermann", MUSTERMANN_PATH),
    ("telli", TELLI_PATH),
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


# ---------------------------------------------------------------------------
# 6. Regression Guards — Word-Safe Trimming, Merch Title Dedup & SVG Pillar Integrity
# ---------------------------------------------------------------------------


def test_smart_trim_never_chops_mid_word_and_preserves_full_proof_labels() -> None:
    """Verify `_smart_trim` breaks strictly on word boundaries and never emits broken fragments."""
    ra_proof = "Bearing journals held to Ø 28.00 mm ± 0.01 mm with Ra 0.8 µm finish"
    series_proof = "Consistent repeatability from 1-piece prototypes to 250+ unit series lots"

    # When trimmed tightly (64 chars), ends on a complete word — never `fin` or `se`
    ra_trimmed = _smart_trim(ra_proof, 64)
    assert len(ra_trimmed) <= 64
    assert not ra_trimmed.endswith("fin")
    assert ra_proof.split()[: len(ra_trimmed.split())] == ra_trimmed.split()

    series_trimmed = _smart_trim(series_proof, 64)
    assert len(series_trimmed) <= 64
    assert not series_trimmed.endswith("se")
    assert series_proof.split()[: len(series_trimmed.split())] == series_trimmed.split()

    # With the upgraded 76-char stat label budget, full proof descriptions render untouched
    assert _smart_trim(ra_proof, 76) == ra_proof
    assert _smart_trim(series_proof, 76) == series_proof

    # Trailing punctuation before the cut boundary is stripped cleanly
    punct_trimmed = _smart_trim("Precision turning, 5-axis milling, and anodising", 20)
    assert punct_trimmed == "Precision turning"

    # Trailing dangling separators and prepositions/conjunctions are always stripped cleanly
    assert _smart_trim("Precision turning, 5-axis milling, and anodising", 38) == "Precision turning, 5-axis milling"
    assert _smart_trim("Mustermann Präzisionstechnik: CNC precision parts", 30) == "Mustermann Präzisionstechnik"
    assert _smart_trim("CNC precision parts — Core Differentiation", 21) == "CNC precision parts"
    assert _smart_trim("CNC precision parts – Core Differentiation", 21) == "CNC precision parts"
    assert _smart_trim("CNC precision parts - Core Differentiation", 21) == "CNC precision parts"
    assert _smart_trim("Core Differentiation & ROI Benchmarks", 22) == "Core Differentiation"
    assert _smart_trim("Signal Blue · Amber · Graphite", 14) == "Signal Blue"
    assert _smart_trim("Precision shafts with calibrated metrology", 21) == "Precision shafts"
    assert _smart_trim("Precision shafts for European machine builders", 20) == "Precision shafts"
    assert _smart_trim("Turning or milling operations across plants", 10) == "Turning"


def test_sales_collateral_headline_concise_and_zero_dangling_suffix() -> None:
    """Verify A4 collateral headlines stay concise (<= 86 chars) with zero dangling `— Core` truncation."""
    mustermann_path = PRESENTATION_ROOT / "data" / "sample_master_brand.json"
    mustermann = load_brand(mustermann_path)

    res = generate_sales_collateral(
        mustermann,
        collateral_type="executive_one_pager",
        focus="Core Differentiation & ROI",
        brand_path=mustermann_path,
    )
    html_text = Path(res.html_path).read_text(encoding="utf-8")
    h1_match = re.search(r"<h1>(.*?)</h1>", html_text, flags=re.IGNORECASE | re.DOTALL)
    assert h1_match is not None
    headline = html.unescape(h1_match.group(1)).strip()

    assert headline == res.title
    assert len(headline) <= 86, f"Collateral headline too long ({len(headline)} chars): {headline!r}"
    assert not headline.endswith("— Core"), f"Collateral headline has dangling suffix: {headline!r}"
    assert "Core Differentiation & ROI" in headline
    assert not re.search(r"(?:—|–|:|-|,|&|·|\band|\bor|\bwith|\bfor)\s*$", headline, flags=re.IGNORECASE)

    # Also verify long focus strings, empty focus, and battlecard/case_study stay concise without dangling fragments
    long_focus = (
        "Core Differentiation & ROI Across Multi-Plant DACH Industrial CNC Precision Supply Chains"
    )
    for ctype, focus_val in (
        ("executive_one_pager", long_focus),
        ("executive_one_pager", ""),
        ("competitor_battlecard", "Core Differentiation & ROI"),
        ("case_study", "Core Differentiation & ROI"),
    ):
        out = generate_sales_collateral(
            mustermann,
            collateral_type=ctype,  # type: ignore[arg-type]
            focus=focus_val,
            brand_path=mustermann_path,
        )
        assert len(out.title) <= 86, f"{ctype} headline too long ({len(out.title)} chars): {out.title!r}"
        assert not out.title.endswith("— Core"), f"{ctype} headline has dangling suffix: {out.title!r}"
        assert not re.search(r"(?:—|–|:|-|,|&|·|\band|\bor|\bwith|\bfor)\s*$", out.title, flags=re.IGNORECASE)


@pytest.mark.parametrize("aspect_ratio", ("16:10", "16:9"))
def test_telli_four_card_svg_renders_complete_pillar_titles_without_ellipsis(
    tmp_path: Path,
    aspect_ratio: str,
) -> None:
    """Verify 4-column `system_architecture` SVG renders all 4 telli pillar titles completely with zero ellipsis."""
    telli_path = PRESENTATION_ROOT / "data" / "telli_master_brand.json"
    telli = load_brand(telli_path).model_copy(deep=True)
    # Stress-test the full 38-char 4th pillar variant alongside telli's 3 other pillars
    telli.identity.messaging_pillars[3].title = "Built to European Enterprise Standards"
    expected_titles = [p.title for p in telli.identity.messaging_pillars[:4]]
    assert len(expected_titles) == 4

    asset = generate_branded_svg(
        brand=telli,
        prompt="telli Duo real-time voice and reasoning architecture",
        category="system_architecture",
        aspect_ratio=aspect_ratio,
        surface_theme="light",
        output_dir=tmp_path / f"telli_4col_{aspect_ratio.replace(':', 'x')}",
        brand_path=telli_path,
        record_memory=False,
    )
    root = _assert_valid_svg_root_geometry(asset.svg_markup, context=f"telli:4col:{aspect_ratio}")
    assert asset.design_md_lint["passed"] is True
    assert asset.design_md_lint["score"] == 100
    assert asset.sebastian_rules_passed is True
    assert asset.contrast_verified is True

    heading_blocks: list[str] = []
    for elem in root.iter():
        if elem.tag.endswith("text") and elem.attrib.get("font-weight") == "700":
            tspans = [((ts.text or "").strip()) for ts in elem if ts.tag.endswith("tspan")]
            if tspans:
                heading_blocks.append(" ".join(t for t in tspans if t))

    for expected_title in expected_titles:
        assert expected_title in heading_blocks, (
            f"telli 4-card ({aspect_ratio}) missing complete pillar title {expected_title!r}; "
            f"rendered headings={heading_blocks!r}"
        )
        matched = next(b for b in heading_blocks if b == expected_title)
        assert "…" not in matched and "..." not in matched, (
            f"telli 4-card ({aspect_ratio}) title was truncated: {matched!r}"
        )


@pytest.mark.parametrize("label,brand_path", CORE_BRANDS)
def test_omnichannel_stat_labels_have_zero_mid_word_fragments(
    label: str,
    brand_path: Path,
) -> None:
    """Verify A4 collateral and landing page stat boxes render complete proof labels without mid-word slices."""
    brand = load_brand(brand_path)

    collateral = generate_sales_collateral(
        brand,
        collateral_type="executive_one_pager",
        focus="Precision Operations",
        brand_path=brand_path,
    )
    collateral_html = Path(collateral.html_path).read_text(encoding="utf-8")

    landing = generate_landing_page(
        brand,
        campaign_goal="Qualified Enterprise Pipeline",
        focus=f"{brand.identity.name} Overview",
        brand_path=brand_path,
    )
    landing_html = Path(landing.html_path).read_text(encoding="utf-8")

    if label == "mustermann":
        assert "Ra 0.8 µm finish" in collateral_html
        assert "Ra 0.8 µm fin<" not in collateral_html
        assert "Ra 0.8 µm finish" in landing_html
        assert "250+ unit series lots" in landing_html
        assert "250+ unit se<" not in landing_html

    # Verify every rendered metric/stat label matches a complete prefix of words from the brand corpus
    corpus_words: set[str] = set()
    for pillar in brand.identity.messaging_pillars or []:
        corpus_words.update(pillar.title.split())
        for pt in pillar.proof_points or []:
            corpus_words.update(pt.split())
    for persona in brand.identity.personas or []:
        for em in persona.evaluation_metrics or []:
            corpus_words.update(em.split())

    for doc_name, doc_html, cls in (
        ("collateral", collateral_html, "metric-lbl"),
        ("landing", landing_html, "stat-lbl"),
    ):
        labels = [
            html.unescape(m.strip())
            for m in re.findall(rf'<div class="{cls}">(.*?)</div>', doc_html, flags=re.DOTALL)
        ]
        assert labels, f"{label} {doc_name}: expected rendered {cls} labels"
        for lbl in labels:
            last_word = lbl.split()[-1]
            assert last_word in corpus_words, (
                f"{label} {doc_name} {cls} appears mid-word truncated (trailing token {last_word!r} in {lbl!r})"
            )


@pytest.mark.parametrize("label,brand_path", CORE_BRANDS)
def test_merch_lookbook_h1_never_duplicates_brand_name_and_aligns_hero_meta(
    tmp_path: Path,
    label: str,
    brand_path: Path,
) -> None:
    """Verify Merch Lookbook H1 never repeats `brand.identity.name` and lays out hero copy + meta crisply."""
    brand = load_brand(brand_path)
    brand_name_low = brand.identity.name.lower()

    # 1. Omnichannel lookbook wrapper
    omni_res = generate_merch_lookbook(
        brand,
        enable_nano_banana=False,
        brand_path=brand_path,
    )
    omni_html = Path(omni_res.html_path).read_text(encoding="utf-8")
    h1_match = re.search(r"<h1>(.*?)</h1>", omni_html, flags=re.IGNORECASE | re.DOTALL)
    assert h1_match is not None, f"{label}: missing <h1> in omnichannel lookbook"
    h1_text = html.unescape(h1_match.group(1)).strip()
    assert h1_text.lower().count(brand_name_low) == 1, (
        f"{label}: lookbook H1 duplicated brand name: {h1_text!r}"
    )

    # Hero 2-column responsive flex alignment & mobile stacking rules
    assert 'class="hero-copy"' in omni_html
    assert 'class="hero-meta"' in omni_html
    assert "justify-content: space-between;" in omni_html
    assert "align-items: flex-end;" in omni_html
    assert "gap: 24px;" in omni_html
    assert "flex-direction: column;" in omni_html

    # 2. Direct merch_studio lookbook when campaign_theme already starts with brand name
    direct_dup = generate_studio_merch_lookbook(
        brand=brand,
        campaign_theme=f"{brand.identity.name} Merch & Print Spec Lookbook",
        item_types=["apparel"],
        use_pro=False,
        output_dir=tmp_path / f"merch_dup_{label}",
        brand_path=brand_path,
        enable_nano_banana=False,
        record_memory=False,
    )
    direct_html = Path(direct_dup.lookbook_html_path).read_text(encoding="utf-8")
    h1_direct = re.search(r"<h1>(.*?)</h1>", direct_html, flags=re.IGNORECASE | re.DOTALL)
    assert h1_direct is not None
    h1_direct_text = html.unescape(h1_direct.group(1)).strip()
    assert h1_direct_text.lower().count(brand_name_low) == 1, (
        f"{label}: direct merch_studio lookbook H1 duplicated brand name: {h1_direct_text!r}"
    )

    # 3. Direct title builder edge case: substring inside another word ("telli" in "Intelligent") must still prepend
    assert _build_lookbook_hero_title("telli", "Intelligent Operations Pack") == "telli — Intelligent Operations Pack"
    assert (
        _build_lookbook_hero_title("Mustermann Präzisionstechnik", "Mustermann Präzisionstechnik Merch & Print Spec Lookbook")
        == "Mustermann Präzisionstechnik Merch & Print Spec Lookbook"
    )


@pytest.mark.parametrize("label,brand_path", CORE_BRANDS)
def test_svg_system_architecture_complete_pillars_without_mid_word_breaks(
    tmp_path: Path,
    label: str,
    brand_path: Path,
) -> None:
    """Verify SVG `_fit_svg_text`/`_wrap_svg_text` and `system_architecture` never chop words mid-word."""
    # Direct helper checks: clean word boundaries + ellipsis ONLY when truncated
    sample = "Every order ships with a calibrated Zeiss Contura 3D first-article inspection protocol"
    fitted = _fit_svg_text(sample, 82)
    assert len(fitted) <= 82
    assert fitted.endswith("…")
    assert "prot" not in fitted
    assert _fit_svg_text("Short complete phrase", 40) == "Short complete phrase"

    wrapped_full = _wrap_svg_text(sample, max_chars=29, max_lines=5)
    assert " ".join(wrapped_full) == sample
    assert not wrapped_full[-1].endswith("…")

    wrapped_trunc = _wrap_svg_text(sample, max_chars=24, max_lines=2)
    assert len(wrapped_trunc) == 2
    assert wrapped_trunc[-1].endswith("…")
    last_word = wrapped_trunc[-1].rstrip("…").split()[-1]
    assert last_word in sample.split(), f"_wrap_svg_text broke mid-word: {wrapped_trunc!r}"

    # Render real `system_architecture` SVG and inspect all emitted `<tspan>` / `<text>` content
    brand = load_brand(brand_path)
    asset = generate_branded_svg(
        brand=brand,
        prompt=f"{brand.identity.name} core system architecture",
        category="system_architecture",
        aspect_ratio="16:10",
        surface_theme="light",
        output_dir=tmp_path / f"arch_{label}",
        brand_path=brand_path,
        record_memory=False,
    )
    root = _assert_valid_svg_root_geometry(asset.svg_markup, context=f"{label}:system_architecture")
    rendered_blocks: list[str] = []
    for elem in root.iter():
        if elem.tag.endswith("text"):
            tspans = [((ts.text or "").strip()) for ts in elem if ts.tag.endswith("tspan")]
            if tspans:
                rendered_blocks.append(" ".join(t for t in tspans if t))
            elif (elem.text or "").strip():
                rendered_blocks.append((elem.text or "").strip())

    full_rendered = "\n".join(rendered_blocks)
    assert re.search(r"\binspection prot\b", full_rendered) is None

    if label == "mustermann":
        # All 3 Mustermann pillar descriptions fit completely across the expanded 5-line card budget
        for pillar in brand.identity.messaging_pillars or []:
            assert pillar.value_claim in rendered_blocks, (
                f"Expected complete Mustermann pillar sentence {pillar.value_claim!r} in {rendered_blocks!r}"
            )
        assert "first-article inspection protocol" in full_rendered
        assert "EN 10204 3.1 material traceability." in full_rendered
        assert "mating tolerances." in full_rendered
        assert "6-week EXW schedule." in full_rendered
    else:
        # For telli's 4-card layout, verify every pillar description renders cleanly without mid-word breaks
        source_tokens: set[str] = set()
        for pillar in brand.identity.messaging_pillars or []:
            for tok in (pillar.value_claim or "").split():
                clean_tok = tok.strip(".,;:()")
                source_tokens.add(clean_tok)
                for sub in re.split(r"[-/]", clean_tok):
                    if sub:
                        source_tokens.add(sub)
        matched_pillars = 0
        for pillar in brand.identity.messaging_pillars or []:
            lead = " ".join((pillar.value_claim or "").split()[:2])
            block = next((b for b in rendered_blocks if b.startswith(lead)), None)
            assert block is not None, f"{label}: missing rendered card description for pillar '{pillar.title}'"
            matched_pillars += 1
            for tok in block.split():
                clean_tok = tok.rstrip("…").strip(".,;:()")
                if clean_tok:
                    assert clean_tok in source_tokens, (
                        f"{label}: mid-word fragment {clean_tok!r} in rendered card block {block!r}"
                    )
        assert matched_pillars == 4


def test_round5_datasheet_invoice_and_email_signature_craft(tmp_path: Path) -> None:
    """Round 5A regression lock: zero mid-word datasheet truncations, single-dash H1,
    aligned DIN 5008 invoice metadata rows, and balanced email-signature layouts."""
    m_brand = load_brand(MUSTERMANN_PATH)
    t_brand = load_brand(TELLI_PATH)

    # 1. Mustermann Datasheet: single-dash title, full KPIs, full compliance badges, DIN footer
    ds = render_planned_document(
        m_brand,
        doc_type="datasheet",
        custom_focus="Drive Shaft 7741-B & Housing 7802-A",
        output_dir=tmp_path / "r5_ds",
    )
    ds_html = Path(ds.html_path).read_text(encoding="utf-8")
    h1_match = re.search(r"<h1[^>]*>(.*?)</h1>", ds_html, flags=re.DOTALL | re.IGNORECASE)
    assert h1_match is not None
    h1_text = html.unescape(re.sub(r"<[^>]+>", "", h1_match.group(1))).strip()
    assert h1_text == "Product Datasheet — Drive Shaft 7741-B & Housing 7802-A"
    assert "DIN ISO 1101" in ds_html
    assert "1-piece prototypes" in ds_html
    assert "prototyp<" not in ds_html
    assert "Inspection &amp; Mater<" not in ds_html
    assert "Geometric T<" not in ds_html
    assert "Surface P<" not in ds_html
    assert "Material Traceability" in ds_html
    assert "Geometric Tolerances" in ds_html
    assert "<footer" in ds_html and "Musterstraße 1" in ds_html

    # 2. Mustermann Invoice: paired metadata rows, clean Reference label (no stale 'Ref / Valid')
    inv = render_planned_document(m_brand, doc_type="invoice", output_dir=tmp_path / "r5_inv")
    inv_html = Path(inv.html_path).read_text(encoding="utf-8")
    assert "Ref /" not in inv_html
    assert "Reference" in inv_html
    assert "kv-row" in inv_html or "meta-row" in inv_html

    # 3. Email signatures: wide-lockup handling for Mustermann and stacked links for telli
    es_m = render_planned_document(m_brand, doc_type="email-signature", output_dir=tmp_path / "r5_esm")
    es_t = render_planned_document(t_brand, doc_type="email-signature", output_dir=tmp_path / "r5_est")
    es_m_html = Path(es_m.html_path).read_text(encoding="utf-8")
    es_t_html = Path(es_t.html_path).read_text(encoding="utf-8")
    assert "sig-wide-lockup" in es_m_html
    assert "sig-link-row" in es_t_html
    assert "hello@telli.com" in es_t_html


def test_round5_battlecard_and_case_study_craft() -> None:
    """Round 5B regression lock: distinct battlecard competitor rows, preserved acronyms in
    case study prose, and actionable CTA pill copy (never bare brand name)."""
    m_brand = load_brand(MUSTERMANN_PATH)
    t_brand = load_brand(TELLI_PATH)

    bc = generate_sales_collateral(
        t_brand,
        collateral_type="competitor_battlecard",
        focus="AI Voice Agents vs Legacy Call Centers",
        recipient_or_competitor="Legacy Outsourcing BPO",
    )
    bc_html = Path(bc.html_path).read_text(encoding="utf-8")
    assert "sheet-battlecard" in bc_html
    alt_cells = re.findall(r'<td class="col-alt">(.*?)</td>', bc_html, flags=re.DOTALL)
    assert len(alt_cells) == 3
    assert len({c.strip() for c in alt_cells}) == 3, f"Duplicate battlecard alt cells: {alt_cells!r}"
    cta_bc = re.search(r'<div class="cta-pill">(.*?)</div>', bc_html, flags=re.DOTALL)
    assert cta_bc is not None and cta_bc.group(1).strip().lower() != t_brand.identity.name.lower()

    cs = generate_sales_collateral(
        m_brand,
        collateral_type="case_study",
        focus="Zero-Defect 5-Axis Drive Shaft Ramp for Industrial OEM",
        recipient_or_competitor="Beispiel Antriebstechnik AG",
    )
    cs_html = Path(cs.html_path).read_text(encoding="utf-8")
    for preserved in ("Maschinenbau", "OEMs", "DACH", "Europe", "CNC", "3D CMM"):
        assert preserved in cs_html, f"Expected acronym/proper noun {preserved!r} preserved in case study"
    for corrupted in ("maschinenbau", "oems,", "in dach", "3d cmm"):
        assert corrupted not in cs_html, f"Found lowercased corruption {corrupted!r} in case study"
    cta_cs = re.search(r'<div class="cta-pill">(.*?)</div>', cs_html, flags=re.DOTALL)
    assert cta_cs is not None and cta_cs.group(1).strip() != m_brand.identity.name


def test_round5_blueprint_and_infographic_svg_zero_truncation(tmp_path: Path) -> None:
    """Round 5C regression lock: zero unclosed parens or ellipsis chops in dark blueprint
    and zero truncated headline KPIs or 2-line cutoffs in data infographic mini cards."""
    m_brand = load_brand(MUSTERMANN_PATH)
    t_brand = load_brand(TELLI_PATH)

    bp = generate_branded_svg(
        m_brand,
        "5-Axis CNC Spindle & Drive Shaft Tolerance Architecture",
        category="technical_blueprint",
        surface_theme="dark",
        output_dir=tmp_path / "r5_bp",
        record_memory=False,
    )
    _assert_valid_svg_root_geometry(bp.svg_markup, context="r5:blueprint")
    assert "42CrMo4 (1.7225)" in bp.svg_markup
    assert "EN AW-6082 T6 (AlSi1MgMn)" in bp.svg_markup
    assert "..." not in bp.svg_markup and "…" not in bp.svg_markup
    # Verify balanced parentheses across all text nodes
    bp_root = ET.fromstring(bp.svg_markup)
    for elem in bp_root.iter():
        txt = (elem.text or "").strip()
        if txt:
            assert txt.count("(") == txt.count(")"), f"Unbalanced parens in blueprint text: {txt!r}"

    ig = generate_branded_svg(
        t_brand,
        "AI Voice Agent Conversion & ROI Funnel Metrics",
        category="data_infographic",
        surface_theme="light",
        output_dir=tmp_path / "r5_ig",
        record_memory=False,
    )
    _assert_valid_svg_root_geometry(ig.svg_markup, context="r5:infographic")
    assert "+30% Bookings" in ig.svg_markup
    assert "+30%…" not in ig.svg_markup and "+30%..." not in ig.svg_markup
    assert "European" in ig.svg_markup and "languages" in ig.svg_markup
    assert "..." not in ig.svg_markup and "…" not in ig.svg_markup


def test_round7_fresh_industrial_brand_zero_mustermann_or_telli_leak(tmp_path: Path) -> None:
    """Round 7 regression lock: a brand-new industrial/robotics brand whose tagline contains
    'Intelligence' and 'structural diagnostics' must NEVER leak Mustermann CNC copy,
    telli Duo / Charlie AI copy, or Mustermann/Kessler sector logos."""
    from src.design_tools.brand_context import (
        is_cnc_machining_brand,
        is_industrial_or_manufacturing_brand,
        is_telli_voice_ai_brand,
    )
    from src.models.brand import BrandMaster

    nordic = BrandMaster.model_validate(
        {
            "brand_id": "nordic-wind-robotics",
            "identity": {
                "name": "Nordic Wind Robotics",
                "tagline": "Zero-Downtime Offshore Blade Intelligence",
                "mission": "Keep North Sea wind fleets spinning safely with autonomous 0.3 mm blade diagnostics.",
                "target_audience": "Offshore wind asset managers across Northern Europe.",
                "tone_of_voice": "Crisp, marine-engineering precision",
                "keywords": ["offshore wind", "autonomous inspection", "LiDAR", "North Sea"],
                "messaging_pillars": [
                    {
                        "pillar_id": "blade_lidar",
                        "title": "Sub-Millimeter Blade Diagnostics",
                        "value_claim": "Autonomous UAV drones detect 0.3 mm surface cracks across 110 m offshore turbine blades.",
                        "proof_points": ["0.3 mm crack resolution across 48+ North Sea offshore turbines"],
                        "example_metric": "0.3 mm",
                    },
                    {
                        "pillar_id": "weather_envelope",
                        "title": "All-Weather Offshore Autonomy",
                        "value_claim": "Weather-hardened UAV inspection flights operate reliably in up to 18 m/s wind speeds.",
                        "proof_points": ["Rated to 18 m/s North Sea wind envelope"],
                        "example_metric": "18 m/s",
                    },
                    {
                        "pillar_id": "downtime_cut",
                        "title": "Rapid Fleet Turnaround",
                        "value_claim": "Predictive maintenance scheduling cuts unplanned turbine inspection downtime by 65%.",
                        "proof_points": ["65% turbine downtime reduction and 99.4% fleet uptime"],
                        "example_metric": "65%",
                    },
                ],
            },
            "visuals": {
                "colors": {
                    "primary": "#162B3A",
                    "secondary": "#0E6B74",
                    "accent": "#E58E26",
                    "background": "#F5F8FA",
                    "surface": "#FFFFFF",
                    "text_primary": "#101D27",
                },
                "typography": {
                    "heading_font": "Space Grotesk",
                    "body_font": "Inter",
                    "mono_font": "JetBrains Mono",
                },
                "layout_preferences": {
                    "border_radius": "0px",
                    "style_archetype": "swiss-editorial-specimen",
                    "density": "balanced",
                },
            },
            "onboarding": {
                "summary": "Autonomous blade-inspection drones and predictive structural diagnostics for offshore wind operators.",
                "sector": {
                    "sector": "Energy, renewables and industrial technology",
                    "family": "Industrial",
                    "category": "Offshore wind robotics",
                },
            },
        }
    )

    assert is_industrial_or_manufacturing_brand(nordic) is True
    assert is_cnc_machining_brand(nordic) is False
    assert is_telli_voice_ai_brand(nordic) is False

    # Logo lockup must render NW architectural monogram across all variants, NOT Mustermann C-block
    logos = build_brand_logo_svgs(nordic)
    assert logos
    assert all(">NW<" in markup for markup in logos.values())
    assert all('points="2,2 30,2 30,10' not in markup for markup in logos.values())

    # Offer, One-Pager, Landing, Merch, and SVG must contain ZERO Mustermann or telli leaks
    offer = render_planned_document(
        nordic,
        doc_type="offer",
        custom_focus="Autonomous 48-Turbine Offshore Inspection Fleet",
        output_dir=tmp_path / "nw_offer",
    )
    onepager = generate_sales_collateral(
        nordic,
        collateral_type="executive_one_pager",
        focus="Autonomous North Sea Blade Inspection Program",
    )
    merch = generate_merch_lookbook(nordic)
    svg_arch = generate_branded_svg(
        nordic,
        "Autonomous Offshore Drone Swarm & LiDAR Diagnostics Pipeline",
        category="system_architecture",
        surface_theme="light",
        output_dir=tmp_path / "nw_svg",
        record_memory=False,
    )

    forbidden = (
        "42CrMo4",
        "AW-6082",
        "Musterstadt",
        "Zeiss Contura",
        "Beispiel Antriebstechnik",
        "3D CMM",
        "± 0.01 mm",
        "telli Duo",
        "Charlie AI",
        "Anna Lindholm",
        "Precision Parts Dispatch",
        "Lukas Nordic",
    )
    for label, text in (
        ("offer", Path(offer.html_path).read_text(encoding="utf-8")),
        ("onepager", Path(onepager.html_path).read_text(encoding="utf-8")),
        ("merch", Path(merch.html_path).read_text(encoding="utf-8")),
        ("svg_arch", svg_arch.svg_markup),
    ):
        for bad in forbidden:
            assert bad not in text, f"Contamination leak {bad!r} in fresh-brand {label}"
        assert "Europe. with verifiable" not in text


def test_round9_consumer_hospitality_brand_zero_fashion_leak_and_editorial_svgs(tmp_path: Path) -> None:
    """Round 9 regression lock: a warm-editorial consumer/hospitality brand (Solstice Roastery)
    must NOT trigger Zalando/fashion copy, must render non-blank clipped editorial & social SVGs,
    must keep Pos./Qty un-wrapped, and must punch out dark-hero monogram initials cleanly."""
    from src.design_tools.brand_context import is_retail_or_fashion_brand
    from src.models.brand import BrandMaster

    solstice = BrandMaster.model_validate(
        {
            "brand_id": "solstice-roastery",
            "identity": {
                "name": "Solstice Roastery",
                "tagline": "Single-Origin Craft, Roasted to Order",
                "mission": "Connect specialty cafes and hospitality hosts with small-lot coffee roasted within 48 hours.",
                "target_audience": "Independent specialty cafe owners and boutique hotel F&B directors across Europe.",
                "tone_of_voice": "Warm, sensory, unhurried, grounded in origin craft",
                "keywords": ["direct-trade coffee", "single-origin", "small-batch", "hospitality"],
                "messaging_pillars": [
                    {
                        "pillar_id": "roastery_craft",
                        "title": "Specialty Coffee Roastery",
                        "value_claim": "Direct-trade single-origin espresso and filter roasts crafted in small batches.",
                        "proof_points": ["Roasting within 48 hours of dispatch"],
                        "example_metric": "48 hours",
                    },
                    {
                        "pillar_id": "provenance",
                        "title": "Consistent Craft & Provenance",
                        "value_claim": "120+ European cafes and boutique hotels backed by transparent harvest sourcing.",
                        "proof_points": ["120+ European cafes and boutique hotels"],
                        "example_metric": "120+",
                    },
                    {
                        "pillar_id": "fulfillment",
                        "title": "Direct Partner Fulfillment",
                        "value_claim": "100% farm-gate price transparency delivered directly to partners without unnecessary handoffs.",
                        "proof_points": ["100% farm-gate price transparency"],
                        "example_metric": "100%",
                    },
                ],
            },
            "visuals": {
                "colors": {
                    "primary": "#3B2316",
                    "secondary": "#8C4220",
                    "accent": "#D98A2B",
                    "background": "#FAF5EE",
                    "surface": "#FFFFFF",
                    "text_primary": "#23150E",
                },
                "typography": {
                    "heading_font": "Playfair Display",
                    "body_font": "DM Sans",
                    "mono_font": "IBM Plex Mono",
                },
                "layout_preferences": {
                    "border_radius": "12px",
                    "style_archetype": "editorial-warm",
                    "density": "balanced",
                },
            },
            "onboarding": {
                "summary": "Direct-trade specialty coffee roastery for cafes and boutique hotels.",
                "sector": {
                    "sector": "Food, beverage and hospitality",
                    "family": "Consumer",
                    "category": "Specialty coffee roastery",
                },
            },
        }
    )

    assert is_retail_or_fashion_brand(solstice) is False

    offer = render_planned_document(
        solstice,
        doc_type="offer",
        custom_focus="Seasonal Single-Origin Espresso Program for Boutique Hotels",
        output_dir=tmp_path / "sr_offer",
    )
    onepager = generate_sales_collateral(
        solstice,
        collateral_type="executive_one_pager",
        focus="Direct-Trade Wholesale Roasting Partnership",
    )
    merch = generate_merch_lookbook(solstice)
    social = generate_branded_svg(
        solstice,
        "Autumn Ethiopia Guji Single-Origin Harvest Release",
        category="social_card",
        aspect_ratio="1200x630",
        surface_theme="light",
        output_dir=tmp_path / "sr_social",
        record_memory=False,
    )
    editorial = generate_branded_svg(
        solstice,
        "From Highland Harvest to 48-Hour Small-Batch Roast",
        category="editorial_illustration",
        surface_theme="light",
        output_dir=tmp_path / "sr_editorial",
        record_memory=False,
    )

    offer_html = Path(offer.html_path).read_text(encoding="utf-8")
    onepager_html = Path(onepager.html_path).read_text(encoding="utf-8")
    merch_html = Path(merch.html_path).read_text(encoding="utf-8")

    # Zero fashion / CNC / telli contamination and zero dangling 'without unnecessary.'
    forbidden = (
        "Atelier Nord Fashion",
        "apparel and footwear",
        "Fulfilment Solutions (ZFS)",
        "textile labeling",
        "Statement Runway",
        "without unnecessary.",
        "42CrMo4",
        "telli Duo",
    )
    for label, content in (
        ("offer", offer_html),
        ("onepager", onepager_html),
        ("merch", merch_html),
        ("social", social.svg_markup),
        ("editorial", editorial.svg_markup),
    ):
        for bad in forbidden:
            assert bad not in content, f"Found {bad!r} in Solstice {label}"

    # Pos. non-wrap + Qty non-wrap in offer
    assert 'style="white-space:nowrap;">Pos.</th>' in offer_html
    assert "col-qty" in offer_html

    # Dark hero monogram in merch must punch out SR in dark surface color, never #FFFFFF on #FFFFFF
    hero_match = re.search(r'<header class="hero-header">.*?</header>', merch_html, flags=re.DOTALL)
    assert hero_match is not None
    hero_html = hero_match.group(0)
    assert 'fill="#FFFFFF">SR</text>' not in hero_html
    assert ">SR</text>" in hero_html

    # Social card & editorial illustration must have clipPath containment and layered medallion artwork
    assert "<clipPath" in social.svg_markup and ">SR<" in social.svg_markup
    assert "<clipPath" in editorial.svg_markup and ">SR<" in editorial.svg_markup



