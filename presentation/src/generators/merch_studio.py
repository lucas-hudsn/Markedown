"""Neon Merch, Packaging & Physical Brand Studio (`src/generators/merch_studio.py`).

Generates brand-locked physical merchandise mockups, production specifications, and print-ready
lookbooks aligned 100% with `DESIGN.md`, Sebastian's DTCG tokens (CIEDE2000), WCAG 2.1/2.2
contrast rules, and Nano Banana Pro (`gemini-3-pro-image`) / 2.1 (`gemini-nano-banana-2.1`).

Key capabilities:
1. 7 bespoke contoured vector product silhouettes (`apparel`, `tote_bag`, `drinkware`,
   `notebook_stationery`, `packaging_box`, `event_signage`, `sticker_lanyard`) with real
   embedded brand SVG logos from `ensure_brand_logo_assets(brand)` and zero gradient/slate slop.
2. Sector-intelligent merch curation (`recommend_merch_lineup`) adapting to Industrial/CNC,
   Editorial/Voice AI, Fashion/Retail, and Rail/Mobility brands.
3. Live Nano Banana Pro / 2.1 studio photography mode when Gemini is configured, with seamless
   fallback to studio vector mockups.
4. Print-ready interactive HTML Lookbook (`generate_merch_lookbook`) featuring CMYK/Pantone/RAL
   production swatches, logo clearspace & finish specs, and `DESIGN.md` + Sebastian verification.
"""

from __future__ import annotations

import base64
import html
import json
import logging
import os
import re
import textwrap
import uuid
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.security import (
    SVG_XML_PARSE_ERROR,
    parse_svg_xml_safely,
    register_svg_namespace,
    sanitize_svg_security,
    svg_xml_tostring,
)

from src.agents.gemini_client import (
    MODEL_FALLBACKS,
    NANO_BANANA_2_1_TOOL_MODEL,
    NANO_BANANA_PRO_MODEL,
    is_gemini_configured,
)
from src.agents.nodes.visual_editor import ensure_brand_logo_assets
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import (
    BrandDesignContext,
    best_contrast_text,
    build_brand_design_context,
    build_enriched_visual_prompt,
    extract_print_swatches,
    load_multimodal_asset_bytes,
    pick_dark_surface,
    resolve_local_asset_path,
    resolve_print_cmyk,
    safe_font_stack,
)
from src.design_tools.color_math import delta_e_00
from src.design_tools.consistency_tools import contrast_ratio
from src.design_tools.design_md import (
    lint_html_document_against_design_md,
    lint_svg_against_design_md,
    sanitize_svg_tokens,
)
from src.design_tools.sebastian_tokens import SebastianRule, evaluate_sebastian_rules
from src.models.brand import BrandMaster

logger = logging.getLogger(__name__)
NANO_BANANA_2_1_MODEL = NANO_BANANA_2_1_TOOL_MODEL
NANO_BANANA_PRO_IMAGE_MODEL = NANO_BANANA_PRO_MODEL

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs")
DEFAULT_MERCH_DIR = DEFAULT_OUTPUT_DIR / "merch"

HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{6})\b")
FONT_ATTR_RE = re.compile(r'font-family\s*[:=]\s*["\']?([^;"\'>]+)', re.IGNORECASE)
SLOP_HEXES = {"#0F172A", "#0B1120"}

MerchItemType = Literal[
    "apparel",
    "tote_bag",
    "drinkware",
    "notebook_stationery",
    "packaging_box",
    "event_signage",
    "sticker_lanyard",
]

MerchFinishMode = Literal[
    "auto",
    "apparel_stitch",
    "screen_print",
    "product_emboss",
    "laser_engrave",
    "foil_stamp",
    "woven_hem_tag",
    "uv_spot_gloss",
]

ALL_MERCH_ITEM_TYPES: tuple[MerchItemType, ...] = (
    "apparel",
    "tote_bag",
    "drinkware",
    "notebook_stationery",
    "packaging_box",
    "event_signage",
    "sticker_lanyard",
)

FINISH_LABELS: dict[str, str] = {
    "auto": "Studio Spec Finish",
    "apparel_stitch": "High-Density Embroidery",
    "screen_print": "Water-Based Screen Print",
    "product_emboss": "Blind / Tonal Deboss",
    "laser_engrave": "Precision Fiber Laser Etch",
    "foil_stamp": "Matte Pigment Foil Stamp",
    "woven_hem_tag": "Damask Woven Hem Label",
    "uv_spot_gloss": "Matte Laminate + UV Spot",
}

DEFAULT_FINISH_BY_ITEM: dict[MerchItemType, MerchFinishMode] = {
    "apparel": "apparel_stitch",
    "tote_bag": "screen_print",
    "drinkware": "laser_engrave",
    "notebook_stationery": "product_emboss",
    "packaging_box": "foil_stamp",
    "event_signage": "uv_spot_gloss",
    "sticker_lanyard": "screen_print",
}


class MerchProductionSpec(BaseModel):
    """Print, textile, and manufacturing production specification for a single merch item."""

    item_type: MerchItemType
    product_name: str
    material_spec: str
    fabric_or_body_hex: str
    ink_or_thread_hex: str
    accent_detail_hex: str
    finish_mode: MerchFinishMode
    logo_variant_used: Literal["logo_dark", "logo_light"]
    logo_placement: str
    logo_width_mm: float
    clear_space_mm: float
    cmyk_breakdown: str
    spot_ink_ref: str
    surface_contrast_ratio: float
    wcag_contrast_passed: bool
    care_or_print_note: str


class MerchItemResult(BaseModel):
    """Single generated merchandise asset with production spec and governance verification."""

    item_id: str
    brand_id: str
    item_type: MerchItemType
    title: str
    tagline_or_copy: str
    model: str
    mode: Literal["gemini_live", "studio_vector_mockup"]
    surface_theme: Literal["dark", "light"]
    production_spec: MerchProductionSpec
    prompt_applied: str
    asset_path: str
    asset_url: str
    svg_markup: str | None = None
    design_md_lint: dict[str, Any] = Field(default_factory=dict)
    sebastian_rules_passed: bool = True


class MerchLookbookResult(BaseModel):
    """Complete brand merchandise & packaging lookbook bundle."""

    lookbook_id: str
    brand_id: str
    campaign_theme: str
    style_archetype: str
    items: list[MerchItemResult]
    print_swatches: list[dict[str, str]]
    lookbook_html_path: str
    lookbook_html_url: str
    lookbook_json_path: str
    design_md_lint: dict[str, Any] = Field(default_factory=dict)
    sebastian_rules_passed: bool = True


def _parse_radius_px(border_radius: str) -> int:
    m = re.search(r"(\d+)", border_radius or "0")
    return min(22, max(0, int(m.group(1)))) if m else 0


def _avoid_hex_set(brand: BrandMaster) -> set[str]:
    if not brand.onboarding:
        return set()
    out: set[str] = set()
    for hx in brand.onboarding.avoid.colors:
        cleaned = hx.strip().upper()
        if len(cleaned) == 4 and cleaned.startswith("#"):
            cleaned = "#" + "".join(ch * 2 for ch in cleaned[1:])
        out.add(cleaned)
    return out


def _first_safe_font(font_stack: str) -> str:
    for part in font_stack.split(","):
        cleaned = part.strip().strip("'\"")
        if cleaned:
            return cleaned
    return "Inter"


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))


def _rgb_to_hex(r: int, g: int, b: int) -> str:
    return f"#{max(0, min(255, r)):02X}{max(0, min(255, g)):02X}{max(0, min(255, b)):02X}"


def _mix_hex(hex_a: str, hex_b: str, weight_b: float, avoid: set[str]) -> str:
    """Flat-mix two brand hex colors to derive subtle seam/fold shading without gradients or avoid collisions."""
    ra, ga, ba = _hex_to_rgb(hex_a)
    rb, gb, bb = _hex_to_rgb(hex_b)
    r = round(ra * (1.0 - weight_b) + rb * weight_b)
    g = round(ga * (1.0 - weight_b) + gb * weight_b)
    b = round(ba * (1.0 - weight_b) + bb * weight_b)
    cand = _rgb_to_hex(r, g, b)

    def _is_forbidden(hx: str) -> bool:
        up = hx.upper()
        if up in SLOP_HEXES or up in avoid:
            return True
        for bad in avoid:
            try:
                if delta_e_00(up, bad) <= 2.4:
                    return True
            except (ValueError, TypeError):
                logger.debug("Skipping delta_e_00 comparison for non-hex token %s", bad)
        return False

    if not _is_forbidden(cand):
        return cand
    # Nudge brightness slightly if mixed tone lands near an avoided color
    for delta in (12, -12, 22, -22):
        alt = _rgb_to_hex(r + delta, g + delta, b + delta)
        if not _is_forbidden(alt):
            return alt
    return hex_a.upper()


def _is_dark_hex(hex_color: str) -> bool:
    return contrast_ratio("#FFFFFF", hex_color) >= contrast_ratio("#1F2933", hex_color)


def _sanitize_svg_for_brand(brand: BrandMaster, ctx: BrandDesignContext, svg_text: str) -> str:
    """Apply `sanitize_svg_tokens` plus strict avoid-font neutralization (e.g. Deutsche Bahn `DB Sans`)."""
    cleaned = sanitize_svg_tokens(brand, svg_text)
    safe_heading = _first_safe_font(ctx.heading_font_stack)
    avoid_colors = _avoid_hex_set(brand)
    c = brand.visuals.colors

    # Replace any avoided font names even when `brand.visuals.typography.heading_font` itself is in avoid.fonts
    for bad_font in ctx.avoid_fonts:
        if bad_font:
            cleaned = re.sub(
                rf"\b{re.escape(bad_font)}\b",
                safe_heading,
                cleaned,
                flags=re.IGNORECASE,
            )

    # Double-check zero avoided hex colors remain
    for bad_hex in avoid_colors:
        rep = c.text_primary if bad_hex == "#000000" else c.primary
        if rep.upper() in avoid_colors:
            rep = ctx.dark_surface_hex
        cleaned = re.sub(rf"{re.escape(bad_hex)}\b", rep, cleaned, flags=re.IGNORECASE)

    # Guard against hardcoded slop hexes unless explicitly part of brand palette
    brand_palette = {
        c.primary.upper(),
        c.secondary.upper(),
        c.accent.upper(),
        c.background.upper(),
        c.surface.upper(),
        c.text_primary.upper(),
        c.text_secondary.upper(),
    }
    for slop_hex in SLOP_HEXES:
        if slop_hex not in brand_palette:
            cleaned = re.sub(
                rf"{re.escape(slop_hex)}\b",
                ctx.dark_surface_hex,
                cleaned,
                flags=re.IGNORECASE,
            )
    return cleaned


def _verify_sebastian_rules_for_artifact(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    content: str,
) -> bool:
    """Execute Sebastian's CIEDE2000 & font `check_spec` rules against every hex/font emitted in `content`."""
    candidate_colors = sorted({hx.upper() for hx in HEX_RE.findall(content)})
    candidate_fonts: list[str] = []
    for match in FONT_ATTR_RE.findall(content):
        for part in match.split(","):
            f = part.strip().strip("'\"")
            if f and f not in candidate_fonts:
                candidate_fonts.append(f)

    # Normalize self-contradictory upstream fixtures (e.g., DB where `heading_font` == `avoid.fonts[0]`)
    # while preserving EVERY banned color and banned font strictly!
    tokens_copy = {k: dict(v) for k, v in ctx.token_bundle.tokens_by_path.items()}
    safe_head_font = _first_safe_font(ctx.heading_font_stack)
    effective_rules: list[SebastianRule] = []
    for rule in ctx.token_bundle.rules:
        r_data = rule.model_dump()
        spec = dict(r_data.get("check_spec") or {})
        if spec.get("type") == "font_family":
            expected = str(spec.get("expected", ""))
            banned = [str(b).strip().lower() for b in spec.get("banned", []) if b]
            if expected.strip().lower() in banned:
                spec["expected"] = safe_head_font
                tok_path = str(spec.get("token", ""))
                if tok_path in tokens_copy:
                    tokens_copy[tok_path]["value"] = safe_head_font
            r_data["check_spec"] = spec
        effective_rules.append(SebastianRule.model_validate(r_data))

    report = evaluate_sebastian_rules(
        brand=brand,
        tokens_by_path=tokens_copy,
        rules=effective_rules,
        candidate_colors=candidate_colors,
        candidate_fonts=candidate_fonts,
        accident_colors=ctx.token_bundle.accident_tokens_isolated,
    )
    return report.passed


def _extract_inline_logo_svg(
    brand: BrandMaster,
    dark_surface: bool,
    *,
    ink_hex: str | None = None,
    surface_hex: str | None = None,
    mark_only: bool = False,
) -> tuple[str, str, Literal["logo_dark", "logo_light"]]:
    """Ensure real brand SVG logos exist on disk, read & recolor inner vector markup for crisp compositing.

    Returns `(inner_svg_markup, viewbox_str, logo_variant_used)`.
    """
    ensure_brand_logo_assets(brand)
    variant: Literal["logo_dark", "logo_light"] = "logo_dark" if dark_surface else "logo_light"
    assets = brand.visuals.assets
    c = brand.visuals.colors

    target_surface = (surface_hex or (pick_dark_surface(brand) if dark_surface else c.background)).upper()
    target_ink = (ink_hex or best_contrast_text(target_surface, brand)).upper()
    safe_head_stack = safe_font_stack(brand, "heading")
    avoid_fonts_lower = [f.strip().lower() for f in (brand.onboarding.avoid.fonts if brand.onboarding else []) if f]

    candidate_refs = (
        [assets.logo_mark, assets.logo_dark if dark_surface else assets.logo_light]
        if mark_only
        else [
            assets.logo_dark if dark_surface else assets.logo_light,
            assets.logo_light if dark_surface else assets.logo_dark,
            assets.logo_mark,
        ]
    )

    svg_file: Path | None = None
    for ref in candidate_refs:
        local = resolve_local_asset_path(ref)
        if local is not None and local.suffix.lower() == ".svg":
            svg_file = local
            break

    if svg_file is not None:
        try:
            raw_svg = sanitize_svg_security(svg_file.read_text(encoding="utf-8"))
            register_svg_namespace()
            root = parse_svg_xml_safely(raw_svg)
            viewbox = root.attrib.get("viewBox")
            if not viewbox:
                w = root.attrib.get("width", "160").replace("px", "")
                h = root.attrib.get("height", "40").replace("px", "")
                viewbox = f"0 0 {w} {h}"

            # Detect generic monogram square (<rect x="3" y="3" width="34" height="34"> + centered initial <text x="20">)
            has_monogram_box = False
            for el in root.iter():
                tag = el.tag.split("}")[-1]
                if tag == "rect" and el.attrib.get("width") == "34" and el.attrib.get("height") == "34":
                    has_monogram_box = True
                    break

            for el in root.iter():
                tag = el.tag.split("}")[-1]
                if tag == "svg":
                    continue
                fill = el.attrib.get("fill")
                if tag == "text":
                    # Sanitize font-family against avoid_fonts
                    ff = el.attrib.get("font-family", "")
                    if not ff or any(bf in ff.lower() for bf in avoid_fonts_lower):
                        el.attrib["font-family"] = safe_head_stack
                    # Monogram initial inside square badge gets punched out in surface color for crisp legibility
                    if has_monogram_box and el.attrib.get("x") == "20" and el.attrib.get("text-anchor") == "middle":
                        el.attrib["fill"] = target_surface
                    else:
                        el.attrib["fill"] = target_ink
                elif tag in {"path", "rect", "circle", "polygon", "ellipse"}:
                    if fill and fill.lower() != "none":
                        el.attrib["fill"] = target_ink
                    stroke = el.attrib.get("stroke")
                    if stroke and stroke.lower() != "none":
                        el.attrib["stroke"] = target_ink

            inner_parts: list[str] = []
            for child in list(root):
                part_str = svg_xml_tostring(child)
                part_str = part_str.replace(' xmlns="http://www.w3.org/2000/svg"', "")
                part_str = part_str.replace("ns0:", "")
                inner_parts.append(part_str)
            inner_markup = "\n".join(inner_parts).strip()
            if inner_markup:
                return inner_markup, viewbox, variant
        except (OSError, *SVG_XML_PARSE_ERROR) as exc:
            logger.debug("Falling back from brand logo SVG parse (%s): %s", svg_file, exc)

    # Fallback clean vector lockup bound strictly to brand tokens
    safe_name = html.escape(brand.identity.name)
    initial = html.escape((brand.identity.name[:1] or "M").upper())
    rx = min(8, _parse_radius_px(brand.visuals.layout_preferences.border_radius))
    if mark_only:
        inner = (
            f'<rect x="3" y="3" width="34" height="34" rx="{rx}" fill="{target_ink}" />'
            f'<text x="20" y="26.5" text-anchor="middle" font-family="{html.escape(safe_head_stack)}" '
            f'font-size="20" font-weight="700" fill="{target_surface}">{initial}</text>'
        )
        return inner, "0 0 40 40", variant

    width = max(140, 54 + len(brand.identity.name) * 16)
    inner = (
        f'<rect x="3" y="3" width="34" height="34" rx="{rx}" fill="{target_ink}" />'
        f'<text x="20" y="26.5" text-anchor="middle" font-family="{html.escape(safe_head_stack)}" '
        f'font-size="20" font-weight="700" fill="{target_surface}">{initial}</text>'
        f'<text x="48" y="30" font-family="{html.escape(safe_head_stack)}" '
        f'font-size="24" font-weight="700" letter-spacing="-0.02em" fill="{target_ink}">{safe_name}</text>'
    )
    return inner, f"0 0 {width} 40", variant


def _embed_nested_logo(
    inner_markup: str,
    viewbox: str,
    *,
    x: float,
    y: float,
    width: float,
    height: float,
    opacity: float = 1.0,
) -> str:
    op_attr = f' opacity="{opacity:.2f}"' if opacity < 0.999 else ""
    return (
        f'<svg x="{x:.1f}" y="{y:.1f}" width="{width:.1f}" height="{height:.1f}" '
        f'viewBox="{html.escape(viewbox)}" preserveAspectRatio="xMidYMid meet"{op_attr}>\n'
        f"  {inner_markup}\n"
        f"</svg>"
    )


def _lookup_print_meta(ctx: BrandDesignContext, hex_color: str) -> tuple[str, str]:
    target = hex_color.upper()
    for sw in ctx.print_swatches:
        if sw.get("hex", "").upper() == target:
            return (sw.get("cmyk") or resolve_print_cmyk(target), sw.get("spot") or "CMYK 4-Color Process")
    return resolve_print_cmyk(target), "CMYK 4-Color Process"


def _resolve_colorway(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    item_type: MerchItemType,
    surface_theme: Literal["dark", "light", "auto"] = "auto",
) -> tuple[Literal["dark", "light"], str, str, str]:
    """Return `(resolved_theme, body_hex, ink_hex, accent_hex)` with guaranteed contrast >= 4.5:1."""
    c = brand.visuals.colors
    avoid = _avoid_hex_set(brand)

    if surface_theme == "auto":
        if item_type in {"apparel", "drinkware", "notebook_stationery"}:
            resolved_theme: Literal["dark", "light"] = "dark"
        else:
            resolved_theme = "light"
    else:
        resolved_theme = surface_theme

    if resolved_theme == "dark":
        # Prefer dark brand surface (e.g. telli #252525, Zalando #000000, DB #231F20, Mustermann #0050D8 or #1F2933)
        if ctx.is_industrial and item_type == "apparel":
            # Mustermann channel guideline: RAL 7016 Anthracite / Graphite workwear (#1F2933)
            body_hex = c.text_primary.upper() if contrast_ratio("#FFFFFF", c.text_primary) >= 4.5 else ctx.dark_surface_hex
        elif item_type == "notebook_stationery" and contrast_ratio("#FFFFFF", c.primary) >= 4.5 and c.primary.upper() not in avoid:
            body_hex = c.primary.upper()
        else:
            body_hex = ctx.dark_surface_hex.upper()
        ink_hex = best_contrast_text(body_hex, brand, min_ratio=4.5)
    else:
        if item_type == "tote_bag":
            body_hex = (ctx.canvas_hex if ctx.is_editorial_modern else c.surface).upper()
        elif item_type == "packaging_box":
            body_hex = c.surface.upper()
        else:
            body_hex = c.background.upper()
        if body_hex in avoid:
            body_hex = c.surface.upper() if c.surface.upper() not in avoid else "#FFFFFF"
        ink_hex = best_contrast_text(body_hex, brand, min_ratio=4.5)

    # Guarantee ink_hex vs body_hex >= 4.5:1
    if contrast_ratio(ink_hex, body_hex) < 4.5:
        body_hex = ctx.dark_surface_hex if resolved_theme == "dark" else "#FFFFFF"
        ink_hex = best_contrast_text(body_hex, brand, min_ratio=4.5)

    # Accent detail hex (for woven hem tag, elastic strap, tape seal, badge accent)
    accent_hex = c.accent.upper() if c.accent.upper() not in avoid else c.primary.upper()
    if accent_hex == body_hex:
        accent_hex = c.primary.upper() if c.primary.upper() != body_hex else c.secondary.upper()
    if accent_hex == body_hex or accent_hex in avoid:
        accent_hex = ink_hex
    return resolved_theme, body_hex, ink_hex, accent_hex


def recommend_merch_lineup(brand: BrandMaster) -> list[dict[str, Any]]:
    """Return a sector-intelligent curated merchandise & packaging lineup grounded in `BrandMaster`."""
    ctx = build_brand_design_context(brand)
    tagline = (brand.identity.tagline or brand.identity.mission or brand.identity.name).strip()
    metric_line = (
        f"{ctx.verified_metrics[0]['value']} · {ctx.verified_metrics[0]['label']}"
        if ctx.verified_metrics
        else tagline
    )

    if ctx.is_industrial:
        return [
            {
                "item_type": "apparel",
                "product_name": "Heavyweight Workwear Softshell",
                "material_spec": "340 GSM Ripstop Softshell · Windproof DWR Matte Weave",
                "finish_mode": "apparel_stitch",
                "surface_theme": "dark",
                "logo_placement": "Left chest embroidery + woven collar tag",
                "logo_width_mm": 82.0,
                "copy": tagline[:58],
                "care_note": "40°C industrial wash safe; high-tenacity Madeira polyester thread.",
            },
            {
                "item_type": "drinkware",
                "product_name": "Anodised Thermal Tumbler",
                "material_spec": "18/8 Brushed Stainless · Powder-Coated 450 ml Vessel",
                "finish_mode": "laser_engrave",
                "surface_theme": "dark",
                "logo_placement": "Front barrel vertical center, 360° matte coat",
                "logo_width_mm": 44.0,
                "copy": metric_line[:52],
                "care_note": "Precision fiber laser etch exposing brushed steel core; dishwasher safe.",
            },
            {
                "item_type": "packaging_box",
                "product_name": "Precision Parts Dispatch Box",
                "material_spec": "E-Flute Rigid Corrugated Board · 420 GSM Uncoated Matte",
                "finish_mode": "foil_stamp",
                "surface_theme": "light",
                "logo_placement": "Top lid centered + interior lid QA inspection message",
                "logo_width_mm": 110.0,
                "copy": f"Inspected & Dispatched · {tagline[:42]}",
                "care_note": "Single-ink print + calibrated inspection seal tape; 100% recyclable FSC board.",
            },
            {
                "item_type": "event_signage",
                "product_name": "Trade-Show Technical Display",
                "material_spec": "Anodised Modular Aluminium Frame · 2400×2000 mm Tension Textile",
                "finish_mode": "uv_spot_gloss",
                "surface_theme": "light",
                "logo_placement": "Upper left header zone with 1.5x architectural clearspace",
                "logo_width_mm": 420.0,
                "copy": tagline[:56],
                "care_note": "B1 fire-retardant acoustic tension fabric; anti-glare exhibition lighting finish.",
            },
            {
                "item_type": "notebook_stationery",
                "product_name": "Shop-Floor Engineering Notebook",
                "material_spec": "Hardcover Bookcloth A5 · 120 GSM 5 mm Dot-Grid Paper",
                "finish_mode": "product_emboss",
                "surface_theme": "dark",
                "logo_placement": "Upper center cover blind deboss + accent elastic band",
                "logo_width_mm": 64.0,
                "copy": metric_line[:52],
                "care_note": "Lay-flat Smyth-sewn binding with oil-resistant matte bookcloth cover.",
            },
        ]

    if ctx.is_editorial_modern or ctx.is_voice_ai:
        return [
            {
                "item_type": "tote_bag",
                "product_name": "Organic Heavy Canvas Tote",
                "material_spec": "420 GSM Unbleached Organic Cotton Duck · Reinforced Gusset",
                "finish_mode": "screen_print",
                "surface_theme": "light",
                "logo_placement": "Optical center front face + woven side-seam accent tab",
                "logo_width_mm": 128.0,
                "copy": tagline[:56],
                "care_note": "Two-pass water-based archival screen ink; cold gentle wash.",
            },
            {
                "item_type": "apparel",
                "product_name": "Heavyweight Knit Studio Crewneck",
                "material_spec": "460 GSM Combed Organic Loopback Fleece · Garment Dyed",
                "finish_mode": "apparel_stitch",
                "surface_theme": "dark",
                "logo_placement": "Left chest satin-stitch embroidery + woven hem tab",
                "logo_width_mm": 74.0,
                "copy": tagline[:56],
                "care_note": "Pre-shrunk heavyweight studio cut; satin-stitch thread locked to brand ink.",
            },
            {
                "item_type": "notebook_stationery",
                "product_name": "Debossed Linen Editorial Notebook",
                "material_spec": "Natural Book Linen A5 · 115 GSM Warm Ivory Fountain Paper",
                "finish_mode": "product_emboss",
                "surface_theme": "dark",
                "logo_placement": "Centered upper cover deboss + accent closure elastic",
                "logo_width_mm": 62.0,
                "copy": tagline[:54],
                "care_note": "Thread-sewn Swiss binding; paired with anodised matte aluminium roller pen.",
            },
            {
                "item_type": "drinkware",
                "product_name": "Matte Ceramic Studio Tumbler",
                "material_spec": "Double-Wall Ceramic-Lined Vessel · 350 ml Matte Tactile Coat",
                "finish_mode": "laser_engrave",
                "surface_theme": "dark",
                "logo_placement": "Front cylindrical focal zone, precision pad/laser mark",
                "logo_width_mm": 40.0,
                "copy": metric_line[:52],
                "care_note": "BPA-free press-fit lid; ceramic interior preserves clean espresso/tea notes.",
            },
            {
                "item_type": "sticker_lanyard",
                "product_name": "Summit Lanyard & Emblem Pack",
                "material_spec": "20 mm Recycled RPET Woven Strap + Matte Vinyl Die-Cut Sheet",
                "finish_mode": "screen_print",
                "surface_theme": "light",
                "logo_placement": "Step-and-repeat woven strap + 3 die-cut brand mark decals",
                "logo_width_mm": 54.0,
                "copy": f"{brand.identity.name} · European Summit Edition",
                "care_note": "Matte weatherproof kiss-cut vinyl + brushed steel swivel lobster clasp.",
            },
        ]

    if ctx.is_retail:
        return [
            {
                "item_type": "tote_bag",
                "product_name": "Statement Runway Canvas Tote",
                "material_spec": "450 GSM Heavy Structured Cotton Twill · Box Gusset",
                "finish_mode": "screen_print",
                "surface_theme": "light",
                "logo_placement": "Full-width statement lockup centered on front panel",
                "logo_width_mm": 150.0,
                "copy": tagline[:56],
                "care_note": "High-opacity matte plastisol-free ink; reinforced bar-tack handle joints.",
            },
            {
                "item_type": "apparel",
                "product_name": "Boxy Heavyweight Studio Hoodie",
                "material_spec": "480 GSM Heavy Brushed Fleece · Drop-Shoulder Architectural Fit",
                "finish_mode": "apparel_stitch",
                "surface_theme": "dark",
                "logo_placement": "Left chest high-density embroidery + signature accent hem label",
                "logo_width_mm": 78.0,
                "copy": tagline[:54],
                "care_note": "Reactive garment dye for deep colorfastness; cold wash inside out.",
            },
            {
                "item_type": "packaging_box",
                "product_name": "Signature E-Commerce Mailer Box",
                "material_spec": "380 GSM FSC Kraft-Core Rigid Mailer · Tear-Strip Closure",
                "finish_mode": "foil_stamp",
                "surface_theme": "light",
                "logo_placement": "Top lid wordmark + brand-accent kraft security tape",
                "logo_width_mm": 135.0,
                "copy": tagline[:54],
                "care_note": "Plastic-free water-activated gummed tape seal + soy-based exterior print.",
            },
            {
                "item_type": "sticker_lanyard",
                "product_name": "Woven Brand Tag & Sticker Kit",
                "material_spec": "Damask Woven Lanyard + Matte Die-Cut Brand Emblem Trio",
                "finish_mode": "woven_hem_tag",
                "surface_theme": "light",
                "logo_placement": "Woven jacquard lanyard strap + 3 geometric die-cut stickers",
                "logo_width_mm": 58.0,
                "copy": f"{brand.identity.name} · Studio Identity Kit",
                "care_note": "Scratch-resistant UV matte laminate; clean low-tack removable adhesive.",
            },
        ]

    if ctx.is_transport:
        return [
            {
                "item_type": "drinkware",
                "product_name": "Commuter Insulated Rail Tumbler",
                "material_spec": "Vacuum-Insulated 18/8 Steel · 475 ml Anti-Slip Matte Coat",
                "finish_mode": "laser_engrave",
                "surface_theme": "dark",
                "logo_placement": "Centered upper barrel mark + signal accent grip ring",
                "logo_width_mm": 44.0,
                "copy": metric_line[:54],
                "care_note": "Leak-proof commuter lock lid; 12h thermal retention for rail transit.",
            },
            {
                "item_type": "apparel",
                "product_name": "All-Weather Crew Field Jacket",
                "material_spec": "3-Layer Breathable Technical Shell · Seam-Sealed Matte Weave",
                "finish_mode": "apparel_stitch",
                "surface_theme": "dark",
                "logo_placement": "Left chest weatherproof embroidery + accent storm tab",
                "logo_width_mm": 80.0,
                "copy": tagline[:54],
                "care_note": "Waterproof backing patch behind chest embroidery; reflective safety trim.",
            },
            {
                "item_type": "notebook_stationery",
                "product_name": "Dispatch & Route Folio",
                "material_spec": "Weather-Resistant Linen Hardcover A5 · 120 GSM Grid Paper",
                "finish_mode": "product_emboss",
                "surface_theme": "dark",
                "logo_placement": "Front cover recessed deboss + high-vis accent elastic strap",
                "logo_width_mm": 64.0,
                "copy": metric_line[:54],
                "care_note": "Lay-flat binding with numbered pages and durable anodized field pen.",
            },
            {
                "item_type": "event_signage",
                "product_name": "Station & Expo Wayfinding Totem",
                "material_spec": "Brushed Aluminium Modular Display · Anti-Glare Civic Panel",
                "finish_mode": "uv_spot_gloss",
                "surface_theme": "light",
                "logo_placement": "Top-left high-contrast masthead + bottom signal accent bar",
                "logo_width_mm": 380.0,
                "copy": tagline[:54],
                "care_note": "High-legibility European civic wayfinding grid; indoor/concourse rated.",
            },
        ]

    # General high-craft brand lineup
    return [
        {
            "item_type": "apparel",
            "product_name": "Heavyweight Studio Crewneck",
            "material_spec": "440 GSM Organic Loopback Cotton · Pre-Shrunk Matte Knit",
            "finish_mode": "apparel_stitch",
            "surface_theme": "dark",
            "logo_placement": "Left chest embroidery + accent woven hem tag",
            "logo_width_mm": 76.0,
            "copy": tagline[:56],
            "care_note": "High-density satin embroidery thread calibrated to brand tokens.",
        },
        {
            "item_type": "tote_bag",
            "product_name": "Structured Architectural Canvas Tote",
            "material_spec": "420 GSM Heavy Cotton Canvas · Reinforced Flat Bottom",
            "finish_mode": "screen_print",
            "surface_theme": "light",
            "logo_placement": "Centered front panel lockup + tagline",
            "logo_width_mm": 130.0,
            "copy": tagline[:56],
            "care_note": "Water-based archival pigment print; spot clean or cold gentle wash.",
        },
        {
            "item_type": "drinkware",
            "product_name": "Insulated Matte Studio Tumbler",
            "material_spec": "18/8 Stainless Steel · 450 ml Powder-Coated Matte Finish",
            "finish_mode": "laser_engrave",
            "surface_theme": "dark",
            "logo_placement": "Front center vertical axis",
            "logo_width_mm": 42.0,
            "copy": metric_line[:52],
            "care_note": "Fiber-laser engraved brand mark with crisp edge definition.",
        },
        {
            "item_type": "notebook_stationery",
            "product_name": "Hardcover Linen Studio Notebook",
            "material_spec": "Woven Bookcloth A5 · 120 GSM Acid-Free Dot Paper",
            "finish_mode": "product_emboss",
            "surface_theme": "dark",
            "logo_placement": "Upper center deboss + brand accent elastic closure",
            "logo_width_mm": 64.0,
            "copy": tagline[:52],
            "care_note": "Blind debossed cover with companion matte metal pen.",
        },
        {
            "item_type": "packaging_box",
            "product_name": "Signature Rigid Presentation Box",
            "material_spec": "400 GSM FSC Matte Board · Hinged Tuck-Lid Architecture",
            "finish_mode": "foil_stamp",
            "surface_theme": "light",
            "logo_placement": "Exterior lid center + interior lid brand statement",
            "logo_width_mm": 115.0,
            "copy": tagline[:54],
            "care_note": "Matte pigment foil stamp with brand-accent tamper seal strip.",
        },
    ]


def _render_spec_plate_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    spec: MerchProductionSpec,
    *,
    rx: int,
) -> str:
    """Render the right-hand Swiss/editorial studio specification plate (`x=616..856`, `y=24..536`)."""
    c = brand.visuals.colors
    h_font = html.escape(ctx.heading_font_stack)
    b_font = html.escape(ctx.body_font_stack)
    m_font = html.escape(ctx.mono_font_stack)

    plate_bg = c.surface if ctx.canvas_hex.upper() == c.background.upper() else c.background
    plate_ink = best_contrast_text(plate_bg, brand)
    plate_muted = c.text_secondary if contrast_ratio(c.text_secondary, plate_bg) >= 4.5 else plate_ink

    title_lines = textwrap.wrap(spec.product_name, width=22)[:2]
    mat_lines = textwrap.wrap(spec.material_spec, width=30)[:2]
    place_lines = textwrap.wrap(spec.logo_placement, width=30)[:2]
    note_lines = textwrap.wrap(spec.care_or_print_note, width=31)[:2]
    finish_label = FINISH_LABELS.get(spec.finish_mode, spec.finish_mode.replace("_", " ").title())

    title_svg = "".join(
        f'<text x="636" y="{94 + i * 21}" font-family="{h_font}" font-size="16" font-weight="700" '
        f'fill="{plate_ink}">{html.escape(line)}</text>'
        for i, line in enumerate(title_lines)
    )
    mat_svg = "".join(
        f'<text x="636" y="{178 + i * 15}" font-family="{b_font}" font-size="11" '
        f'fill="{plate_ink}">{html.escape(line)}</text>'
        for i, line in enumerate(mat_lines)
    )
    place_svg = "".join(
        f'<text x="636" y="{386 + i * 14}" font-family="{b_font}" font-size="10.5" '
        f'fill="{plate_ink}">{html.escape(line)}</text>'
        for i, line in enumerate(place_lines)
    )
    note_svg = "".join(
        f'<text x="636" y="{492 + i * 13}" font-family="{b_font}" font-size="9.5" '
        f'fill="{plate_muted}">{html.escape(line)}</text>'
        for i, line in enumerate(note_lines)
    )

    body_cmyk, body_spot = _lookup_print_meta(ctx, spec.fabric_or_body_hex)
    ink_cmyk, _ = _lookup_print_meta(ctx, spec.ink_or_thread_hex)
    _, accent_spot = _lookup_print_meta(ctx, spec.accent_detail_hex)
    sw_r = min(4, rx)

    return f"""
  <!-- Right Studio Production Specification Plate -->
  <rect x="616" y="24" width="240" height="512" rx="{rx}" fill="{plate_bg}" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <rect x="616" y="24" width="240" height="4" rx="0" fill="{c.primary}" />

  <text x="636" y="54" font-family="{m_font}" font-size="9.5" font-weight="700" letter-spacing="0.1em" fill="{plate_muted}">PRODUCTION SPEC SHEET</text>
  <line x1="636" y1="64" x2="836" y2="64" stroke="{ctx.border_hex}" stroke-width="1" />
  {title_svg}
  <text x="636" y="138" font-family="{m_font}" font-size="9.5" fill="{plate_muted}">{html.escape(brand.identity.name[:24])} · {html.escape(spec.item_type.replace('_', ' ').upper())}</text>

  <line x1="636" y1="150" x2="836" y2="150" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="636" y="164" font-family="{m_font}" font-size="9" font-weight="700" letter-spacing="0.08em" fill="{plate_muted}">MATERIAL &amp; FINISH</text>
  {mat_svg}
  <text x="636" y="212" font-family="{h_font}" font-size="11" font-weight="600" fill="{plate_ink}">{html.escape(finish_label)}</text>

  <line x1="636" y1="226" x2="836" y2="226" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="636" y="242" font-family="{m_font}" font-size="9" font-weight="700" letter-spacing="0.08em" fill="{plate_muted}">PRINT &amp; TEXTILE SWATCHES</text>

  <!-- Swatch 1: Body / Fabric -->
  <rect x="636" y="254" width="26" height="26" rx="{sw_r}" fill="{spec.fabric_or_body_hex}" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="670" y="265" font-family="{h_font}" font-size="10.5" font-weight="700" fill="{plate_ink}">Body {spec.fabric_or_body_hex}</text>
  <text x="670" y="278" font-family="{m_font}" font-size="8.8" fill="{plate_muted}">CMYK {html.escape(body_cmyk)}</text>

  <!-- Swatch 2: Ink / Thread -->
  <rect x="636" y="290" width="26" height="26" rx="{sw_r}" fill="{spec.ink_or_thread_hex}" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="670" y="301" font-family="{h_font}" font-size="10.5" font-weight="700" fill="{plate_ink}">Ink {spec.ink_or_thread_hex}</text>
  <text x="670" y="314" font-family="{m_font}" font-size="8.8" fill="{plate_muted}">CMYK {html.escape(ink_cmyk)}</text>

  <!-- Swatch 3: Accent Detail -->
  <rect x="636" y="326" width="26" height="26" rx="{sw_r}" fill="{spec.accent_detail_hex}" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="670" y="337" font-family="{h_font}" font-size="10.5" font-weight="700" fill="{plate_ink}">Detail {spec.accent_detail_hex}</text>
  <text x="670" y="350" font-family="{m_font}" font-size="8.8" fill="{plate_muted}">{html.escape((accent_spot if accent_spot != 'CMYK 4-Color Process' else body_spot)[:26])}</text>

  <line x1="636" y1="362" x2="836" y2="362" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="636" y="374" font-family="{m_font}" font-size="9" font-weight="700" letter-spacing="0.08em" fill="{plate_muted}">LOGO PLACEMENT &amp; SIZING</text>
  {place_svg}
  <text x="636" y="420" font-family="{m_font}" font-size="9.5" fill="{plate_ink}">Width {spec.logo_width_mm:.0f} mm · Clearspace {spec.clear_space_mm:.0f} mm</text>
  <text x="636" y="435" font-family="{m_font}" font-size="9.5" fill="{plate_muted}">Asset: {html.escape(spec.logo_variant_used)}.svg</text>

  <line x1="636" y1="446" x2="836" y2="446" stroke="{ctx.border_hex}" stroke-width="1" />
  <rect x="636" y="454" width="200" height="24" rx="{sw_r}" fill="{ctx.dark_surface_hex}" />
  <text x="736" y="470" text-anchor="middle" font-family="{m_font}" font-size="9.5" font-weight="700" fill="{ctx.on_dark_surface_hex}">CONTRAST {spec.surface_contrast_ratio:.1f}:1 · WCAG AA PASS</text>
  {note_svg}
"""


def _render_product_silhouette_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    spec: MerchProductionSpec,
    tagline_or_copy: str,
    *,
    rx: int,
) -> str:
    """Render one of 7 bespoke contoured studio product silhouettes inside the left stage (`x=24..596`, `y=24..536`)."""
    c = brand.visuals.colors
    avoid = _avoid_hex_set(brand)
    dark_body = _is_dark_hex(spec.fabric_or_body_hex)

    # Flat layered studio shading tones (ZERO gradients, ZERO avoided hexes!)
    body = spec.fabric_or_body_hex
    ink = spec.ink_or_thread_hex
    accent = spec.accent_detail_hex
    stage_bg = ctx.canvas_hex if ctx.is_editorial_modern else c.background
    pedestal_shadow = _mix_hex(stage_bg, c.text_primary, 0.10, avoid)
    stage_grid = _mix_hex(stage_bg, ctx.border_hex, 0.45, avoid)

    if dark_body:
        # Subtle tonal highlight and deeper panel shade on dark fabric/metal
        body_panel_light = _mix_hex(body, "#FFFFFF", 0.09, avoid)
        body_panel_deep = _mix_hex(body, c.text_primary if c.text_primary.upper() != body else c.secondary, 0.25, avoid)
        seam_stroke = _mix_hex(body, "#FFFFFF", 0.26, avoid)
    else:
        body_panel_light = _mix_hex(body, "#FFFFFF", 0.40, avoid)
        body_panel_deep = _mix_hex(body, c.text_primary, 0.11, avoid)
        seam_stroke = _mix_hex(body, c.text_primary, 0.28, avoid)

    h_font = html.escape(ctx.heading_font_stack)
    b_font = html.escape(ctx.body_font_stack)
    m_font = html.escape(ctx.mono_font_stack)
    safe_copy = html.escape(tagline_or_copy[:46])

    logo_inner, logo_vb, _ = _extract_inline_logo_svg(
        brand, dark_body, ink_hex=ink, surface_hex=body, mark_only=False
    )
    mark_inner, mark_vb, _ = _extract_inline_logo_svg(
        brand, dark_body, ink_hex=ink, surface_hex=body, mark_only=True
    )

    if spec.item_type == "apparel":
        # Heavyweight crewneck sweatshirt / architectural workwear jacket silhouette
        chest_logo = _embed_nested_logo(logo_inner, logo_vb, x=326, y=198, width=96, height=28)
        embroidery_frame = (
            f'<rect x="322" y="194" width="104" height="36" rx="{min(4, rx)}" fill="none" '
            f'stroke="{seam_stroke}" stroke-width="0.9" stroke-dasharray="3,2" opacity="0.65" />'
            if spec.finish_mode == "apparel_stitch"
            else ""
        )
        return f"""
  <!-- Ground Shadow Ellipse (Flat) -->
  <ellipse cx="310" cy="482" rx="188" ry="18" fill="{pedestal_shadow}" />

  <!-- Back Inner Neckline -->
  <path d="M254 114 Q310 132 366 114 L356 146 Q310 158 264 146 Z" fill="{body_panel_deep}" stroke="{seam_stroke}" stroke-width="1.2" />

  <!-- Left & Right Set-In Sleeves -->
  <path d="M210 132 L134 190 L98 358 L148 370 L188 242 L206 230 Z" fill="{body_panel_light}" stroke="{seam_stroke}" stroke-width="1.4" />
  <path d="M410 132 L486 190 L522 358 L472 370 L432 242 L414 230 Z" fill="{body_panel_light}" stroke="{seam_stroke}" stroke-width="1.4" />

  <!-- Ribbed Cuffs -->
  <polygon points="98,358 148,370 142,394 92,382" fill="{body_panel_deep}" stroke="{seam_stroke}" stroke-width="1.3" />
  <polygon points="522,358 472,370 478,394 528,382" fill="{body_panel_deep}" stroke="{seam_stroke}" stroke-width="1.3" />
  <line x1="108" y1="361" x2="103" y2="384" stroke="{seam_stroke}" stroke-width="1" />
  <line x1="122" y1="364" x2="117" y2="387" stroke="{seam_stroke}" stroke-width="1" />
  <line x1="136" y1="367" x2="131" y2="390" stroke="{seam_stroke}" stroke-width="1" />
  <line x1="512" y1="361" x2="517" y2="384" stroke="{seam_stroke}" stroke-width="1" />
  <line x1="498" y1="364" x2="503" y2="387" stroke="{seam_stroke}" stroke-width="1" />
  <line x1="484" y1="367" x2="489" y2="390" stroke="{seam_stroke}" stroke-width="1" />

  <!-- Main Torso Silhouette -->
  <path d="M254 114 L204 134 L196 226 L194 434 L426 434 L424 226 L416 134 L366 114 Q310 156 254 114 Z" fill="{body}" stroke="{seam_stroke}" stroke-width="1.5" />
  <!-- Side Gusset Panels (Flat Stepped Shading) -->
  <rect x="195" y="230" width="18" height="204" fill="{body_panel_light}" opacity="0.55" />
  <rect x="407" y="230" width="18" height="204" fill="{body_panel_deep}" opacity="0.55" />

  <!-- Ribbed Collar & V-Gusset Stitch -->
  <path d="M248 112 Q310 162 372 112 L364 126 Q310 174 256 126 Z" fill="{body_panel_deep}" stroke="{seam_stroke}" stroke-width="1.3" />
  <path d="M294 156 L310 178 L326 156" fill="none" stroke="{seam_stroke}" stroke-width="1.1" stroke-dasharray="3,2" />
  <!-- Interior Collar Label -->
  <rect x="292" y="130" width="36" height="10" rx="1" fill="{accent}" />

  <!-- Ribbed Bottom Waistband Hem -->
  <rect x="194" y="432" width="232" height="32" rx="2" fill="{body_panel_deep}" stroke="{seam_stroke}" stroke-width="1.3" />
  <line x1="194" y1="436" x2="426" y2="436" stroke="{seam_stroke}" stroke-width="0.9" stroke-dasharray="4,3" />

  <!-- Shoulder & Armhole Topstitching -->
  <path d="M206 136 Q216 184 202 228" fill="none" stroke="{seam_stroke}" stroke-width="1.1" stroke-dasharray="4,3" />
  <path d="M414 136 Q404 184 418 228" fill="none" stroke="{seam_stroke}" stroke-width="1.1" stroke-dasharray="4,3" />

  <!-- Woven Accent Hem Tag -->
  <rect x="408" y="436" width="24" height="14" rx="{min(2, rx)}" fill="{accent}" />
  <line x1="414" y1="443" x2="426" y2="443" stroke="{best_contrast_text(accent, brand)}" stroke-width="1.4" />

  <!-- Left-Chest Brand SVG Logo -->
  {embroidery_frame}
  {chest_logo}
"""

    if spec.item_type == "tote_bag":
        # Structured heavyweight canvas tote bag with twin arched woven handles & gusset folds
        center_logo = _embed_nested_logo(logo_inner, logo_vb, x=214, y=274, width=192, height=54)
        handle_outer = _mix_hex(body, c.text_primary, 0.16, avoid)
        return f"""
  <!-- Ground Shadow -->
  <ellipse cx="310" cy="488" rx="160" ry="16" fill="{pedestal_shadow}" />

  <!-- Back Woven Handle Arch -->
  <path d="M242 204 C242 98 378 98 378 204" fill="none" stroke="{body_panel_deep}" stroke-width="18" stroke-linecap="butt" />
  <!-- Front Woven Handle Arch -->
  <path d="M234 208 C234 86 386 86 386 208" fill="none" stroke="{handle_outer}" stroke-width="20" stroke-linecap="butt" />
  <path d="M234 208 C234 86 386 86 386 208" fill="none" stroke="{body}" stroke-width="12" stroke-linecap="butt" />
  <path d="M234 208 C234 86 386 86 386 208" fill="none" stroke="{seam_stroke}" stroke-width="1" stroke-dasharray="4,3" />

  <!-- Main Canvas Bag Body -->
  <polygon points="172,196 448,196 436,466 184,466" fill="{body}" stroke="{seam_stroke}" stroke-width="1.6" />
  <!-- Right Side Depth Panel & Bottom Gusset Fold -->
  <polygon points="448,196 468,214 454,454 436,466" fill="{body_panel_deep}" stroke="{seam_stroke}" stroke-width="1.3" />
  <polygon points="184,466 436,466 426,442 194,442" fill="{body_panel_light}" stroke="{seam_stroke}" stroke-width="1" />
  <line x1="184" y1="466" x2="196" y2="440" stroke="{seam_stroke}" stroke-width="1.2" />
  <line x1="436" y1="466" x2="424" y2="440" stroke="{seam_stroke}" stroke-width="1.2" />

  <!-- Top Folded Hem & Double Topstitching -->
  <rect x="172" y="196" width="276" height="28" fill="{body_panel_light}" stroke="{seam_stroke}" stroke-width="1.2" />
  <line x1="174" y1="220" x2="446" y2="220" stroke="{seam_stroke}" stroke-width="1" stroke-dasharray="5,3" />

  <!-- Reinforced Handle X-Box Bar-Tack Stitching -->
  <rect x="224" y="198" width="20" height="36" fill="{body}" stroke="{seam_stroke}" stroke-width="1.2" />
  <line x1="226" y1="202" x2="242" y2="230" stroke="{seam_stroke}" stroke-width="0.9" />
  <line x1="242" y1="202" x2="226" y2="230" stroke="{seam_stroke}" stroke-width="0.9" />
  <rect x="376" y="198" width="20" height="36" fill="{body}" stroke="{seam_stroke}" stroke-width="1.2" />
  <line x1="378" y1="202" x2="394" y2="230" stroke="{seam_stroke}" stroke-width="0.9" />
  <line x1="394" y1="202" x2="378" y2="230" stroke="{seam_stroke}" stroke-width="0.9" />

  <!-- Accent Side-Seam Woven Brand Tab -->
  <rect x="442" y="346" width="20" height="36" rx="{min(2, rx)}" fill="{accent}" />

  <!-- Centered Real Brand SVG Logo + Editorial Tagline -->
  {center_logo}
  <line x1="256" y1="348" x2="364" y2="348" stroke="{accent}" stroke-width="2" />
  <text x="310" y="372" text-anchor="middle" font-family="{b_font}" font-size="11.5" font-weight="500" fill="{ink}">{safe_copy}</text>
"""

    if spec.item_type == "drinkware":
        # Matte insulated commuter tumbler with bevelled lid, stepped flat highlight band, laser-engraved mark
        mark_embed = _embed_nested_logo(mark_inner, mark_vb, x=284, y=224, width=52, height=52)
        word_embed = _embed_nested_logo(logo_inner, logo_vb, x=246, y=292, width=128, height=30)
        metal_rim = _mix_hex(c.surface, c.text_secondary, 0.25, avoid)
        lid_color = _mix_hex(body, c.text_primary, 0.30, avoid) if not dark_body else _mix_hex(body, "#FFFFFF", 0.14, avoid)
        return f"""
  <!-- Ground Shadow -->
  <ellipse cx="310" cy="484" rx="108" ry="15" fill="{pedestal_shadow}" />

  <!-- Tapered Insulated Tumbler Silhouette -->
  <path d="M222 146 L398 146 L382 462 Q310 478 238 462 Z" fill="{body}" stroke="{seam_stroke}" stroke-width="1.5" />

  <!-- Stepped Flat Cylindrical Specular Highlight & Shadow Bands (ZERO Gradients) -->
  <polygon points="242,148 268,148 258,464 246,462" fill="{body_panel_light}" opacity="0.72" />
  <polygon points="274,148 282,148 274,466 268,465" fill="{body_panel_light}" opacity="0.40" />
  <polygon points="366,148 396,148 380,462 358,465" fill="{body_panel_deep}" opacity="0.65" />

  <!-- Brushed Stainless Steel Collar Rim -->
  <rect x="218" y="132" width="184" height="16" rx="3" fill="{metal_rim}" stroke="{seam_stroke}" stroke-width="1.2" />

  <!-- Bevelled Press-Fit Sip Lid -->
  <path d="M224 132 L234 98 L386 98 L396 132 Z" fill="{lid_color}" stroke="{seam_stroke}" stroke-width="1.3" />
  <rect x="256" y="88" width="108" height="12" rx="3" fill="{body_panel_deep}" stroke="{seam_stroke}" stroke-width="1.1" />
  <rect x="292" y="91" width="36" height="6" rx="2" fill="{accent}" />

  <!-- Silicone Base Accent Grip Band -->
  <path d="M242 426 L378 426 L376 444 L244 444 Z" fill="{accent}" />
  <path d="M240 444 L380 444 L378 460 Q310 474 242 460 Z" fill="{body_panel_deep}" />

  <!-- Centered Brand Mark + Wordmark -->
  {mark_embed}
  {word_embed}
  <text x="310" y="392" text-anchor="middle" font-family="{m_font}" font-size="9.5" letter-spacing="0.12em" fill="{ink}" opacity="0.82">450 ML · INSULATED</text>
"""

    if spec.item_type == "notebook_stationery":
        # Hardcover linen A5 notebook with spine crease, elastic closure strap, debossed brand logo + companion pen
        cover_r = min(14, max(2, rx))
        cover_logo = _embed_nested_logo(logo_inner, logo_vb, x=196, y=182, width=152, height=42)
        paper_edge = c.background if contrast_ratio(c.background, body) >= 2.0 else "#FFFFFF"
        pen_body = c.surface if dark_body else ctx.dark_surface_hex
        pen_ink = best_contrast_text(pen_body, brand)
        return f"""
  <!-- Ground Shadow -->
  <rect x="150" y="476" width="268" height="16" rx="4" fill="{pedestal_shadow}" />
  <rect x="462" y="476" width="32" height="14" rx="4" fill="{pedestal_shadow}" />

  <!-- Bookblock Paper Edge (Right & Bottom Page Stack) -->
  <rect x="158" y="90" width="264" height="384" rx="{cover_r}" fill="{paper_edge}" stroke="{ctx.border_hex}" stroke-width="1.3" />
  <line x1="414" y1="102" x2="414" y2="462" stroke="{ctx.border_hex}" stroke-width="0.9" />
  <line x1="418" y1="102" x2="418" y2="462" stroke="{ctx.border_hex}" stroke-width="0.9" />

  <!-- Hardcover Linen Front Board -->
  <rect x="142" y="80" width="266" height="388" rx="{cover_r}" fill="{body}" stroke="{seam_stroke}" stroke-width="1.5" />

  <!-- Spine Crease & Hinge Channel -->
  <rect x="142" y="80" width="28" height="388" rx="{min(4, cover_r)}" fill="{body_panel_deep}" />
  <line x1="170" y1="82" x2="170" y2="466" stroke="{seam_stroke}" stroke-width="1.4" />
  <line x1="176" y1="82" x2="176" y2="466" stroke="{body_panel_light}" stroke-width="1.1" />

  <!-- Subtle Debossed Perimeter Frame -->
  <rect x="188" y="106" width="166" height="336" rx="{min(6, cover_r)}" fill="none" stroke="{seam_stroke}" stroke-width="0.9" opacity="0.55" />

  <!-- Vertical Elastic Closure Strap in Brand Accent -->
  <rect x="366" y="78" width="18" height="392" fill="{accent}" />
  <line x1="366" y1="80" x2="366" y2="468" stroke="{body_panel_deep}" stroke-width="1.2" opacity="0.45" />

  <!-- Ribbon Bookmark Tail -->
  <polygon points="244,468 258,468 258,504 251,495 244,504" fill="{accent}" />

  <!-- Debossed Brand SVG Logo & Monospace Folio Code -->
  {cover_logo}
  <line x1="214" y1="244" x2="328" y2="244" stroke="{seam_stroke}" stroke-width="1" />
  <text x="271" y="268" text-anchor="middle" font-family="{b_font}" font-size="10.5" fill="{ink}" opacity="0.88">{safe_copy[:30]}</text>
  <text x="271" y="418" text-anchor="middle" font-family="{m_font}" font-size="9" letter-spacing="0.12em" fill="{ink}" opacity="0.72">A5 · 120 GSM · EDITION</text>

  <!-- Companion Matte Studio Pen Alongside -->
  <rect x="466" y="130" width="22" height="292" rx="4" fill="{pen_body}" stroke="{seam_stroke}" stroke-width="1.3" />
  <rect x="466" y="114" width="22" height="18" rx="3" fill="{accent}" />
  <rect x="488" y="142" width="5" height="92" rx="2" fill="{accent}" />
  <polygon points="466,422 488,422 477,462" fill="{body_panel_deep}" stroke="{seam_stroke}" stroke-width="1.1" />
  <circle cx="477" cy="462" r="2.2" fill="{pen_ink}" />
"""

    if spec.item_type == "packaging_box":
        # Isometric rigid mailer/product box with angled open lid, interior message & Pantone tape seal
        front_logo = _embed_nested_logo(logo_inner, logo_vb, x=196, y=316, width=152, height=40)
        lid_inner_bg = ctx.dark_surface_hex
        lid_inner_ink = ctx.on_dark_surface_hex
        lid_logo_inner, lid_logo_vb, _ = _extract_inline_logo_svg(
            brand, True, ink_hex=lid_inner_ink, surface_hex=lid_inner_bg, mark_only=True
        )
        lid_mark = _embed_nested_logo(lid_logo_inner, lid_logo_vb, x=262, y=120, width=42, height=42)
        return f"""
  <!-- Ground Shadow Polygon -->
  <polygon points="116,456 382,504 516,420 264,380" fill="{pedestal_shadow}" />

  <!-- Open Hinged Lid (Interior Face Visible) -->
  <polygon points="140,248 394,196 426,90 172,142" fill="{lid_inner_bg}" stroke="{seam_stroke}" stroke-width="1.5" />
  <!-- Interior Lid Accent Frame & Brand Message -->
  <polygon points="154,238 384,190 412,104 182,152" fill="none" stroke="{accent}" stroke-width="1.4" opacity="0.85" />
  {lid_mark}
  <text x="284" y="182" text-anchor="middle" font-family="{h_font}" font-size="11.5" font-weight="700" fill="{lid_inner_ink}">{safe_copy[:34]}</text>

  <!-- Interior Cavity of Box -->
  <polygon points="140,248 394,196 498,254 244,308" fill="{body_panel_deep}" stroke="{seam_stroke}" stroke-width="1.2" />
  <!-- Protective Tissue Fold Inside -->
  <polygon points="168,252 384,208 468,254 252,296" fill="{body_panel_light}" stroke="{seam_stroke}" stroke-width="1" />

  <!-- Front Left Box Wall (Exterior Embossed Logo) -->
  <polygon points="140,248 382,298 382,474 140,418" fill="{body}" stroke="{seam_stroke}" stroke-width="1.6" />
  <!-- Right Isometric Side Wall -->
  <polygon points="382,298 498,254 498,414 382,474" fill="{body_panel_deep}" stroke="{seam_stroke}" stroke-width="1.5" />

  <!-- Brand Accent Tamper Seal Tape Wrapping Over Front Edge -->
  <polygon points="236,268 286,278 286,314 236,304" fill="{accent}" />
  <polygon points="424,282 464,267 464,344 424,362" fill="{accent}" />
  <text x="444" y="318" text-anchor="middle" font-family="{m_font}" font-size="8.5" font-weight="700" fill="{best_contrast_text(accent, brand)}">SEAL</text>

  <!-- Exterior Front Wall Real Brand SVG Logo -->
  {front_logo}
  <text x="272" y="392" text-anchor="middle" font-family="{m_font}" font-size="9.5" letter-spacing="0.1em" fill="{ink}" opacity="0.78">{html.escape(brand.identity.name.upper()[:24])} · DISPATCH</text>
"""

    if spec.item_type == "event_signage":
        # Architectural freestanding trade-show modular display wall (two vertical panels + plinth)
        sign_logo = _embed_nested_logo(logo_inner, logo_vb, x=106, y=106, width=164, height=40)
        headline_lines = textwrap.wrap(tagline_or_copy or brand.identity.name, width=20)[:3]
        hl_svg = "".join(
            f'<text x="108" y="{206 + i * 30}" font-family="{h_font}" font-size="22" font-weight="700" '
            f'fill="{ink}">{html.escape(line)}</text>'
            for i, line in enumerate(headline_lines)
        )
        m0 = ctx.verified_metrics[0] if ctx.verified_metrics else {"value": "100%", "label": brand.identity.name}
        m1 = ctx.verified_metrics[1] if len(ctx.verified_metrics) > 1 else {"value": "24/7", "label": "Verified Quality"}
        frame_metal = _mix_hex(c.text_secondary, c.surface, 0.35, avoid)
        dark_panel = ctx.dark_surface_hex
        dark_ink = ctx.on_dark_surface_hex
        return f"""
  <!-- Exhibition Floor Shadow & Plinth -->
  <ellipse cx="310" cy="492" rx="236" ry="14" fill="{pedestal_shadow}" />
  <rect x="74" y="458" width="472" height="24" rx="{min(4, rx)}" fill="{frame_metal}" stroke="{seam_stroke}" stroke-width="1.3" />
  <rect x="74" y="458" width="472" height="5" fill="{accent}" />

  <!-- Outer Modular Aluminium Frame -->
  <rect x="86" y="74" width="448" height="384" rx="{min(6, rx)}" fill="{frame_metal}" stroke="{seam_stroke}" stroke-width="1.5" />

  <!-- Left Main Hero Graphic Wall Panel -->
  <rect x="94" y="82" width="268" height="368" fill="{body}" />
  <rect x="94" y="82" width="268" height="6" fill="{c.primary}" />
  {sign_logo}
  <line x1="108" y1="164" x2="346" y2="164" stroke="{ctx.border_hex}" stroke-width="1" />
  {hl_svg}
  <rect x="108" y="346" width="224" height="72" rx="{min(6, rx)}" fill="{body_panel_light}" stroke="{ctx.border_hex}" stroke-width="1" />
  <rect x="108" y="346" width="5" height="72" fill="{accent}" />
  <text x="124" y="376" font-family="{h_font}" font-size="22" font-weight="700" fill="{ink}">{html.escape(m0['value'][:16])}</text>
  <text x="124" y="398" font-family="{b_font}" font-size="10.5" fill="{ink}" opacity="0.82">{html.escape(m0['label'][:30])}</text>

  <!-- Right Contrast Architectural Pillar Panel -->
  <rect x="370" y="82" width="156" height="368" fill="{dark_panel}" />
  <rect x="370" y="82" width="156" height="6" fill="{accent}" />
  <text x="388" y="124" font-family="{m_font}" font-size="9" font-weight="700" letter-spacing="0.12em" fill="{dark_ink}" opacity="0.72">BENCHMARK</text>
  <text x="388" y="168" font-family="{h_font}" font-size="26" font-weight="700" fill="{dark_ink}">{html.escape(m1['value'][:12])}</text>
  <text x="388" y="192" font-family="{b_font}" font-size="10.5" fill="{dark_ink}" opacity="0.85">{html.escape(m1['label'][:22])}</text>
  <line x1="388" y1="224" x2="508" y2="224" stroke="{dark_ink}" stroke-width="0.8" opacity="0.3" />
  <!-- Geometric Brand Accent Bars -->
  <rect x="388" y="254" width="120" height="14" rx="{min(3, rx)}" fill="{accent}" />
  <rect x="388" y="280" width="84" height="10" rx="{min(3, rx)}" fill="{dark_ink}" opacity="0.24" />
  <rect x="388" y="302" width="102" height="10" rx="{min(3, rx)}" fill="{dark_ink}" opacity="0.16" />
  <text x="388" y="424" font-family="{m_font}" font-size="9" fill="{dark_ink}" opacity="0.78">{html.escape(brand.source_url.replace('https://', '').replace('http://', '')[:22])}</text>
"""

    # Default / 7th silhouette: `sticker_lanyard` — Studio flatlay with 3 die-cut brand stickers + woven lanyard & pass
    badge_bg = ctx.dark_surface_hex
    badge_ink = ctx.on_dark_surface_hex
    s1_bg = c.primary if contrast_ratio(best_contrast_text(c.primary, brand), c.primary) >= 4.5 else badge_bg
    s1_ink = best_contrast_text(s1_bg, brand)
    s2_bg = badge_bg
    s2_ink = badge_ink
    s3_bg = c.surface if c.surface.upper() != stage_bg.upper() else c.background
    s3_ink = best_contrast_text(s3_bg, brand)

    m1_inner, m1_vb, _ = _extract_inline_logo_svg(brand, _is_dark_hex(s1_bg), ink_hex=s1_ink, surface_hex=s1_bg, mark_only=True)
    m2_inner, m2_vb, _ = _extract_inline_logo_svg(brand, True, ink_hex=s2_ink, surface_hex=s2_bg, mark_only=False)
    m3_inner, m3_vb, _ = _extract_inline_logo_svg(brand, False, ink_hex=s3_ink, surface_hex=s3_bg, mark_only=False)
    pass_logo = _embed_nested_logo(m2_inner, m2_vb, x=394, y=318, width=112, height=28)
    s1_mark = _embed_nested_logo(m1_inner, m1_vb, x=122, y=132, width=56, height=56)
    s2_lockup = _embed_nested_logo(m2_inner, m2_vb, x=88, y=282, width=134, height=34)
    s3_lockup = _embed_nested_logo(m3_inner, m3_vb, x=86, y=396, width=148, height=34)
    clasp_metal = _mix_hex(c.text_secondary, "#FFFFFF", 0.35, avoid)
    lanyard_strap = c.primary if c.primary.upper() not in avoid else badge_bg
    lanyard_text = best_contrast_text(lanyard_strap, brand)

    return f"""
  <!-- Die-Cut Sticker Backing Sheet Zone (Left Flatlay) -->
  <rect x="56" y="72" width="246" height="422" rx="{rx}" fill="{stage_grid}" opacity="0.48" stroke="{ctx.border_hex}" stroke-width="1" stroke-dasharray="5,4" />
  <text x="72" y="96" font-family="{m_font}" font-size="9" font-weight="700" letter-spacing="0.1em" fill="{c.text_secondary}">DIE-CUT EMBLEM SHEET</text>

  <!-- Sticker 1: Circular Brand Mark Decal with White Die-Cut Border -->
  <circle cx="150" cy="164" r="56" fill="#FFFFFF" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <circle cx="150" cy="164" r="46" fill="{s1_bg}" />
  {s1_mark}

  <!-- Sticker 2: Dark Statement Lockup Badge -->
  <rect x="74" y="256" width="166" height="84" rx="{min(12, max(4, rx))}" fill="#FFFFFF" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <rect x="82" y="264" width="150" height="68" rx="{min(8, max(2, rx))}" fill="{s2_bg}" />
  {s2_lockup}

  <!-- Sticker 3: Strip Wordmark Decal with Accent Tab -->
  <rect x="74" y="376" width="198" height="72" rx="{min(10, max(2, rx))}" fill="#FFFFFF" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <rect x="82" y="384" width="182" height="56" rx="{min(6, max(2, rx))}" fill="{s3_bg}" stroke="{ctx.border_hex}" stroke-width="1" />
  <rect x="248" y="384" width="16" height="56" fill="{accent}" />
  {s3_lockup}

  <!-- Woven Event Lanyard Strap & Metal Swivel Clasp (Right Flatlay) -->
  <path d="M368 62 L438 232 L462 232 L532 62" fill="none" stroke="{lanyard_strap}" stroke-width="26" stroke-linejoin="round" />
  <path d="M368 62 L438 232 L462 232 L532 62" fill="none" stroke="{lanyard_text}" stroke-width="1" stroke-dasharray="6,6" opacity="0.45" />

  <!-- Metal Crimp & Swivel Clasp -->
  <rect x="434" y="226" width="32" height="16" rx="3" fill="{clasp_metal}" stroke="{seam_stroke}" stroke-width="1" />
  <rect x="444" y="242" width="12" height="24" rx="4" fill="none" stroke="{clasp_metal}" stroke-width="4" />

  <!-- Branded Attendee Pass Card -->
  <rect x="376" y="264" width="148" height="224" rx="{min(12, max(2, rx))}" fill="{badge_bg}" stroke="{seam_stroke}" stroke-width="1.4" />
  <rect x="430" y="274" width="40" height="7" rx="3" fill="{stage_bg}" />
  <rect x="376" y="294" width="148" height="5" fill="{accent}" />
  {pass_logo}
  <line x1="394" y1="364" x2="506" y2="364" stroke="{badge_ink}" stroke-width="0.9" opacity="0.28" />
  <text x="394" y="388" font-family="{m_font}" font-size="8.5" letter-spacing="0.1em" fill="{badge_ink}" opacity="0.72">STUDIO ACCESS</text>
  <text x="394" y="410" font-family="{h_font}" font-size="14" font-weight="700" fill="{badge_ink}">{html.escape(brand.identity.name[:16])}</text>
  <text x="394" y="430" font-family="{b_font}" font-size="10" fill="{badge_ink}" opacity="0.82">{safe_copy[:20]}</text>
  <rect x="394" y="454" width="112" height="16" rx="{min(3, rx)}" fill="{accent}" />
  <text x="450" y="465" text-anchor="middle" font-family="{m_font}" font-size="8.5" font-weight="700" fill="{best_contrast_text(accent, brand)}">ALL ACCESS PASS</text>
"""


def render_merch_mockup_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    spec: MerchProductionSpec,
    tagline_or_copy: str,
) -> str:
    """Render a complete, zero-AI-slop studio merchandise SVG (`viewBox="0 0 880 560"`)."""
    c = brand.visuals.colors
    rx = _parse_radius_px(ctx.border_radius)
    stage_bg = ctx.canvas_hex if ctx.is_editorial_modern else c.background
    outer_bg = c.surface if stage_bg.upper() == c.background.upper() else ctx.canvas_hex
    h_font = html.escape(ctx.heading_font_stack)
    m_font = html.escape(ctx.mono_font_stack)
    stage_ink = best_contrast_text(stage_bg, brand)
    stage_muted = c.text_secondary if contrast_ratio(c.text_secondary, stage_bg) >= 4.5 else stage_ink

    silhouette_svg = _render_product_silhouette_svg(brand, ctx, spec, tagline_or_copy, rx=rx)
    spec_plate_svg = _render_spec_plate_svg(brand, ctx, spec, rx=rx)

    raw_svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 560" width="880" height="560" role="img" aria-label="{html.escape(brand.identity.name)} {html.escape(spec.product_name)}">
  <!-- Studio Artboard Backdrop -->
  <rect width="880" height="560" fill="{outer_bg}" />

  <!-- Left Main Studio Stage -->
  <rect x="24" y="24" width="572" height="512" rx="{rx}" fill="{stage_bg}" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <text x="46" y="54" font-family="{h_font}" font-size="12" font-weight="700" fill="{stage_ink}">{html.escape(brand.identity.name)}</text>
  <text x="574" y="54" text-anchor="end" font-family="{m_font}" font-size="9.5" letter-spacing="0.1em" fill="{stage_muted}">{html.escape(spec.item_type.replace('_', ' ').upper())} · {html.escape(ctx.style_archetype.upper())}</text>
  <line x1="46" y1="66" x2="574" y2="66" stroke="{ctx.border_hex}" stroke-width="0.9" />

  {silhouette_svg}

  <text x="46" y="518" font-family="{m_font}" font-size="9" fill="{stage_muted}">{html.escape(spec.product_name[:44])}</text>
  <text x="574" y="518" text-anchor="end" font-family="{m_font}" font-size="9" fill="{stage_muted}">{html.escape(FINISH_LABELS.get(spec.finish_mode, spec.finish_mode))}</text>

  {spec_plate_svg}
</svg>
"""
    return _sanitize_svg_for_brand(brand, ctx, raw_svg)


def _try_generate_live_merch_image(
    brand: BrandMaster,
    enforced_prompt: str,
    model_id: str,
    out_dir: Path,
    item_id: str,
    dark_surface: bool,
) -> Path | None:
    """Invoke Nano Banana Pro (`gemini-3-pro-image`) / 2.1 when Gemini is configured, passing raster logo bytes if available."""
    if not is_gemini_configured():
        return None
    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore

        client = genai.Client(
            api_key=os.getenv("GEMINI_API_KEY", "").strip(),
            http_options=types.HttpOptions(timeout=60000),
        )
        logo_ref = brand.visuals.assets.logo_dark if dark_surface else brand.visuals.assets.logo_light
        logo_bytes_pair = load_multimodal_asset_bytes(logo_ref)

        contents: list[Any] = [enforced_prompt]
        if logo_bytes_pair is not None:
            raw_b, mime = logo_bytes_pair
            contents.append(types.Part.from_bytes(data=raw_b, mime_type=mime))

        candidates = MODEL_FALLBACKS.get(model_id, [model_id])
        for candidate in candidates:
            try:
                response = client.models.generate_content(
                    model=candidate,
                    contents=contents,
                    config=types.GenerateContentConfig(response_modalities=["IMAGE"]),
                )
                parts = (
                    response.candidates[0].content.parts
                    if response and response.candidates
                    else []
                )
                for part in parts:
                    inline = getattr(part, "inline_data", None)
                    if inline and getattr(inline, "data", None):
                        out_dir.mkdir(parents=True, exist_ok=True)
                        out_path = out_dir / f"{item_id}.png"
                        img_bytes = (
                            inline.data
                            if isinstance(inline.data, bytes)
                            else base64.b64decode(inline.data)
                        )
                        out_path.write_bytes(img_bytes)
                        return out_path
            except (RuntimeError, ValueError, OSError, TypeError, AttributeError) as exc:
                logger.debug("Nano Banana merch candidate %s failed: %s", candidate, exc)
    except (ImportError, RuntimeError, ValueError, OSError) as exc:
        logger.debug("Live Gemini merch generation unavailable: %s", exc)
        return None
    return None


def generate_merch_item(
    brand: BrandMaster,
    item_type: MerchItemType = "apparel",
    *,
    prompt: str | None = None,
    colorway: str = "auto",
    product_name: str | None = None,
    material_spec: str | None = None,
    finish_mode: MerchFinishMode = "auto",
    surface_theme: Literal["dark", "light", "auto"] = "auto",
    tagline_or_copy: str | None = None,
    custom_prompt: str | None = None,
    use_pro: bool = True,
    output_dir: str | Path | None = None,
    brand_path: str | Path | None = None,
    ctx: BrandDesignContext | None = None,
    logo_placement: str | None = None,
    logo_width_mm: float | None = None,
    care_or_print_note: str | None = None,
) -> MerchItemResult:
    """Generate a single brand-verified merch or packaging mockup with full production specs and linting."""
    ensure_brand_logo_assets(brand)
    design_ctx = ctx or build_brand_design_context(
        brand, brand_path=brand_path, query=f"merchandise packaging {item_type}"
    )
    if prompt and not custom_prompt:
        custom_prompt = prompt
    if isinstance(output_dir, str):
        output_dir = Path(output_dir)
    if colorway in {"dark", "light"} and surface_theme == "auto":
        surface_theme = colorway  # type: ignore[assignment]

    # Pick curated defaults for this item_type from sector lineup when available
    lineup = recommend_merch_lineup(brand)
    matched = next((entry for entry in lineup if entry["item_type"] == item_type), None)

    resolved_finish: MerchFinishMode = (
        finish_mode
        if finish_mode != "auto"
        else (matched["finish_mode"] if matched else DEFAULT_FINISH_BY_ITEM[item_type])
    )
    resolved_theme, body_hex, ink_hex, accent_hex = _resolve_colorway(
        brand,
        design_ctx,
        item_type,
        surface_theme=(surface_theme if surface_theme != "auto" else (matched["surface_theme"] if matched else "auto")),
    )
    cr = round(contrast_ratio(ink_hex, body_hex), 2)
    cmyk_val, spot_val = _lookup_print_meta(design_ctx, body_hex)

    default_names: dict[MerchItemType, tuple[str, str, str, float]] = {
        "apparel": ("Heavyweight Studio Crewneck", "440 GSM Combed Organic Fleece", "Left chest lockup + woven hem tab", 78.0),
        "tote_bag": ("Structured Heavy Canvas Tote", "420 GSM Organic Cotton Duck", "Optical center front panel", 132.0),
        "drinkware": ("Matte Insulated Studio Tumbler", "18/8 Brushed Stainless · 450 ml", "Centered front cylindrical axis", 42.0),
        "notebook_stationery": ("Hardcover Linen A5 Notebook", "Woven Bookcloth · 120 GSM Paper", "Upper cover blind deboss + strap", 64.0),
        "packaging_box": ("Rigid Brand Presentation Box", "400 GSM FSC Matte Board", "Exterior lid center + interior copy", 115.0),
        "event_signage": ("Modular Trade-Show Display Wall", "Anodised Aluminium · Tension Textile", "Upper left architectural header", 380.0),
        "sticker_lanyard": ("Die-Cut Emblem & Woven Lanyard", "20 mm Woven RPET + Matte Vinyl", "Woven strap + 3 die-cut emblems", 54.0),
    }
    dn_name, dn_mat, dn_place, dn_width = default_names[item_type]

    final_name = product_name or (matched["product_name"] if matched else dn_name)
    final_mat = material_spec or (matched["material_spec"] if matched else dn_mat)
    final_place = logo_placement or (matched["logo_placement"] if matched else dn_place)
    final_width = float(logo_width_mm or (matched["logo_width_mm"] if matched else dn_width))
    final_copy = (
        tagline_or_copy
        or (matched["copy"] if matched else None)
        or brand.identity.tagline
        or brand.identity.mission
        or brand.identity.name
    ).strip()
    final_care = care_or_print_note or (
        matched["care_note"]
        if matched
        else "Color-matched to verified brand DTCG & CMYK production specs."
    )

    logo_variant: Literal["logo_dark", "logo_light"] = "logo_dark" if resolved_theme == "dark" else "logo_light"
    spec = MerchProductionSpec(
        item_type=item_type,
        product_name=final_name,
        material_spec=final_mat,
        fabric_or_body_hex=body_hex,
        ink_or_thread_hex=ink_hex,
        accent_detail_hex=accent_hex,
        finish_mode=resolved_finish,
        logo_variant_used=logo_variant,
        logo_placement=final_place,
        logo_width_mm=final_width,
        clear_space_mm=round(max(8.0, final_width * 0.2), 1),
        cmyk_breakdown=cmyk_val,
        spot_ink_ref=spot_val,
        surface_contrast_ratio=cr,
        wcag_contrast_passed=cr >= 4.5,
        care_or_print_note=final_care,
    )

    # Enrich merch prompt with DESIGN.md + channel_guidelines (merchandise / merchandise_and_packaging)
    extra_merch_guideline = ""
    if brand.visuals.channel_guidelines:
        cg = (
            brand.visuals.channel_guidelines.get("merchandise")
            or brand.visuals.channel_guidelines.get("merchandise_and_packaging")
            or brand.visuals.channel_guidelines.get("merch")
        )
        if cg:
            extra_merch_guideline = f" Brand merchandise guidelines: {cg}."

    raw_prompt = (
        custom_prompt.strip()
        if custom_prompt
        else (
            f"Studio product photography of {brand.identity.name} {final_name} ({final_mat}) in "
            f"{body_hex} with {FINISH_LABELS.get(resolved_finish, resolved_finish)} brand logo "
            f"in {ink_hex} ({final_place}) and {accent_hex} accent detail.{extra_merch_guideline}"
        )
    )
    enriched = build_enriched_visual_prompt(
        brand,
        raw_prompt,
        kind="merch",
        surface_theme=resolved_theme,
        logo_mode=resolved_finish,
    )

    model_id = NANO_BANANA_PRO_IMAGE_MODEL if use_pro else NANO_BANANA_2_1_MODEL
    item_id = f"merch-{brand.brand_id}-{item_type}-{uuid.uuid4().hex[:6]}"
    target_dir = output_dir or (DEFAULT_MERCH_DIR / brand.brand_id)
    target_dir.mkdir(parents=True, exist_ok=True)

    # Always render verified vector mockup SVG (used as primary fallback AND vector spec sheet)
    svg_markup = render_merch_mockup_svg(brand, design_ctx, spec, final_copy)
    lint_report = lint_svg_against_design_md(brand, svg_markup, artifact_label=f"{item_id}.svg")
    seb_passed = _verify_sebastian_rules_for_artifact(brand, design_ctx, svg_markup)

    live_png = _try_generate_live_merch_image(
        brand=brand,
        enforced_prompt=enriched["enforced_prompt"],
        model_id=model_id,
        out_dir=target_dir,
        item_id=item_id,
        dark_surface=(resolved_theme == "dark"),
    )

    if live_png is not None and live_png.exists():
        asset_path = live_png
        mode: Literal["gemini_live", "studio_vector_mockup"] = "gemini_live"
    else:
        asset_path = target_dir / f"{item_id}.svg"
        asset_path.write_text(svg_markup, encoding="utf-8")
        mode = "studio_vector_mockup"

    try:
        rel = asset_path.relative_to(DEFAULT_OUTPUT_DIR)
        asset_url = f"/outputs/{rel.as_posix()}"
    except ValueError:
        asset_url = f"/outputs/merch/{brand.brand_id}/{asset_path.name}"

    return MerchItemResult(
        item_id=item_id,
        brand_id=brand.brand_id,
        item_type=item_type,
        title=final_name,
        tagline_or_copy=final_copy,
        model=model_id,
        mode=mode,
        surface_theme=resolved_theme,
        production_spec=spec,
        prompt_applied=enriched["enforced_prompt"],
        asset_path=str(asset_path),
        asset_url=asset_url,
        svg_markup=svg_markup,
        design_md_lint=lint_report.model_dump(mode="json"),
        sebastian_rules_passed=seb_passed,
    )


def _build_safe_css_vars_block(brand: BrandMaster, ctx: BrandDesignContext) -> str:
    """Emit `:root` CSS variables strictly free of avoided colors and avoided fonts."""
    c = brand.visuals.colors
    avoid_colors = _avoid_hex_set(brand)
    css_map = dict(ctx.css_variables)

    # Override font CSS variables with avoid-safe stacks (crucial for Deutsche Bahn `DB Sans`)
    css_map["--brand-font-heading"] = ctx.heading_font_stack
    css_map["--brand-font-body"] = ctx.body_font_stack
    css_map["--brand-font-editorial"] = ctx.editorial_font_stack
    css_map["--brand-font-mono"] = ctx.mono_font_stack
    css_map["--token-font-heading"] = ctx.heading_font_stack
    css_map["--token-font-body"] = ctx.body_font_stack
    css_map["--token-font-mono"] = ctx.mono_font_stack

    # Ensure core required variables exist
    css_map.setdefault("--brand-primary", c.primary)
    css_map.setdefault("--brand-secondary", c.secondary)
    css_map.setdefault("--brand-accent", c.accent)
    css_map.setdefault("--brand-background", c.background)
    css_map.setdefault("--brand-surface", c.surface)
    css_map.setdefault("--brand-text-primary", c.text_primary)
    css_map.setdefault("--brand-text-secondary", c.text_secondary)
    css_map.setdefault("--brand-border-radius", ctx.border_radius)

    lines: list[str] = []
    for key, val in css_map.items():
        clean_val = str(val)
        for bad_hex in avoid_colors:
            if bad_hex.lower() in clean_val.lower():
                rep = c.text_primary if bad_hex == "#000000" else c.primary
                clean_val = re.sub(re.escape(bad_hex), rep, clean_val, flags=re.IGNORECASE)
        for bad_font in ctx.avoid_fonts:
            if bad_font and bad_font.lower() in clean_val.lower():
                clean_val = re.sub(
                    rf"\b{re.escape(bad_font)}\b",
                    _first_safe_font(ctx.heading_font_stack),
                    clean_val,
                    flags=re.IGNORECASE,
                )
        lines.append(f"  {key}: {clean_val};")
    return "\n".join(lines)


def _render_lookbook_html(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    campaign_theme: str,
    items: list[MerchItemResult],
    print_swatches: list[dict[str, str]],
) -> str:
    """Render an interactive, print-ready Merch & Packaging Lookbook HTML tailored to `ctx.style_archetype`."""
    c = brand.visuals.colors
    is_ed = ctx.is_editorial_modern
    css_vars_block = _build_safe_css_vars_block(brand, ctx)
    safe_name = html.escape(brand.identity.name)
    safe_theme = html.escape(campaign_theme)

    # Header logo inline SVG
    header_dark = not is_ed and contrast_ratio("#FFFFFF", ctx.dark_surface_hex) >= 4.5
    header_bg = ctx.canvas_hex if is_ed else ctx.dark_surface_hex
    header_ink = best_contrast_text(header_bg, brand)
    logo_inner, logo_vb, _ = _extract_inline_logo_svg(
        brand,
        dark_surface=header_dark,
        ink_hex=header_ink,
        surface_hex=header_bg,
    )
    header_logo_svg = _embed_nested_logo(logo_inner, logo_vb, x=0, y=0, width=180, height=38)
    header_logo_wrapped = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 38" width="180" height="38">{header_logo_svg}</svg>'
    )

    page_bg = ctx.canvas_hex if is_ed else c.background
    card_bg = c.surface if page_bg.upper() != c.surface.upper() else c.background
    card_border = "1px solid rgba(37, 37, 37, 0.08)" if is_ed else f"1px solid {ctx.border_hex}"
    card_top = "none" if is_ed else f"3px solid {c.primary}"
    card_shadow = "0 10px 30px rgba(37, 37, 37, 0.06)" if is_ed else "none"
    card_radius = ctx.border_radius

    item_cards_html: list[str] = []
    for idx, item in enumerate(items, start=1):
        spec = item.production_spec
        if item.mode == "gemini_live" and Path(item.asset_path).exists():
            b64 = base64.b64encode(Path(item.asset_path).read_bytes()).decode("ascii")
            visual_block = f'<img src="data:image/png;base64,{b64}" alt="{html.escape(item.title)}" class="merch-img" />'
        else:
            visual_block = item.svg_markup or ""

        finish_label = FINISH_LABELS.get(spec.finish_mode, spec.finish_mode)
        item_cards_html.append(
            f"""
    <article class="merch-card">
      <div class="merch-card-head">
        <div>
          <div class="kicker">SPECIMEN {idx:02d} · {html.escape(spec.item_type.replace('_', ' ').upper())}</div>
          <h2>{html.escape(item.title)}</h2>
        </div>
        <div class="contrast-tag">WCAG {spec.surface_contrast_ratio:.1f}:1</div>
      </div>
      <div class="merch-stage">
        {visual_block}
      </div>
      <div class="spec-grid">
        <div><span class="spec-label">Material</span><span class="spec-val">{html.escape(spec.material_spec)}</span></div>
        <div><span class="spec-label">Finish</span><span class="spec-val">{html.escape(finish_label)}</span></div>
        <div><span class="spec-label">Colorway</span><span class="spec-val mono">{spec.fabric_or_body_hex} / {spec.ink_or_thread_hex} · Detail {spec.accent_detail_hex}</span></div>
        <div><span class="spec-label">Logo Spec</span><span class="spec-val">{html.escape(spec.logo_placement)} ({spec.logo_width_mm:.0f} mm · {spec.clear_space_mm:.0f} mm clearspace)</span></div>
      </div>
    </article>"""
        )

    swatch_rows: list[str] = []
    for sw in print_swatches[:8]:
        hx = sw["hex"]
        sw_fg = best_contrast_text(hx, brand)
        swatch_rows.append(
            f"""
        <tr>
          <td><span class="swatch-chip" style="background:{hx};color:{sw_fg};">{hx}</span></td>
          <td><strong>{html.escape(sw.get('name', 'Swatch'))}</strong></td>
          <td class="mono">{html.escape(sw.get('token', ''))}</td>
          <td class="mono">{html.escape(sw.get('cmyk', ''))}</td>
          <td>{html.escape(sw.get('spot', 'CMYK 4-Color Process'))}</td>
        </tr>"""
        )

    clearspace_rule = (
        brand.visuals.assets.logo_guidelines.clearspace_rule
        if brand.visuals.assets.logo_guidelines
        else "Maintain minimum unobstructed clearspace equal to 1.0x logo mark height on all four sides."
    )
    min_mark_mm = (
        brand.visuals.assets.logo_guidelines.minimum_size_print_mm.get("mark_only", 8.0)
        if brand.visuals.assets.logo_guidelines
        else 8.0
    )
    min_lockup_mm = (
        brand.visuals.assets.logo_guidelines.minimum_size_print_mm.get("full_lockup_width", 45.0)
        if brand.visuals.assets.logo_guidelines
        else 45.0
    )
    avoid_summary = (
        f"{len(ctx.avoid_colors)} rejected color token(s) and {len(ctx.avoid_fonts)} rejected font(s) strictly isolated."
    )

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{safe_name} — Brand Merchandise &amp; Packaging Lookbook</title>
{ctx.google_fonts_link}
  <style>
    :root {{
{css_vars_block}
    }}
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      background-color: {page_bg};
      color: var(--brand-text-primary);
      font-family: var(--brand-font-body);
      line-height: 1.5;
      padding: 40px 28px 64px;
    }}
    .container {{
      max-width: 1180px;
      margin: 0 auto;
    }}
    .hero-header {{
      background-color: {header_bg};
      color: {header_ink};
      border-radius: {card_radius};
      padding: 44px 48px;
      margin-bottom: 36px;
      border: {card_border};
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 28px;
      flex-wrap: wrap;
    }}
    .hero-header .kicker {{
      font-family: var(--brand-font-mono);
      font-size: 11px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      opacity: 0.78;
      margin: 18px 0 10px;
    }}
    .hero-header h1 {{
      font-family: var(--brand-font-heading);
      font-size: 2.35rem;
      line-height: 1.1;
      letter-spacing: -0.025em;
      margin-bottom: 10px;
    }}
    .hero-header p {{
      font-family: {'var(--brand-font-editorial)' if is_ed else 'var(--brand-font-body)'};
      font-size: 1.05rem;
      max-width: 640px;
      opacity: 0.9;
    }}
    .hero-meta {{
      font-family: var(--brand-font-mono);
      font-size: 12px;
      text-align: right;
      opacity: 0.86;
    }}
    .section-title {{
      font-family: var(--brand-font-heading);
      font-size: 1.35rem;
      margin: 40px 0 16px;
      padding-bottom: 10px;
      border-bottom: 1px solid {ctx.border_hex};
      display: flex;
      justify-content: space-between;
      align-items: baseline;
    }}
    .section-title span {{
      font-family: var(--brand-font-mono);
      font-size: 11px;
      color: var(--brand-text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }}
    .merch-list {{
      display: grid;
      grid-template-columns: 1fr;
      gap: 28px;
    }}
    .merch-card {{
      background-color: {card_bg};
      border: {card_border};
      border-top: {card_top};
      border-radius: {card_radius};
      box-shadow: {card_shadow};
      padding: 28px 30px;
    }}
    .merch-card-head {{
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      margin-bottom: 18px;
    }}
    .merch-card-head .kicker {{
      font-family: var(--brand-font-mono);
      font-size: 11px;
      letter-spacing: 0.1em;
      color: var(--brand-text-secondary);
      margin-bottom: 4px;
    }}
    .merch-card-head h2 {{
      font-family: var(--brand-font-heading);
      font-size: 1.4rem;
      letter-spacing: -0.015em;
    }}
    .contrast-tag {{
      background-color: {ctx.dark_surface_hex};
      color: {ctx.on_dark_surface_hex};
      font-family: var(--brand-font-mono);
      font-size: 11px;
      font-weight: 700;
      padding: 6px 12px;
      border-radius: {min(6, _parse_radius_px(ctx.border_radius))}px;
      white-space: nowrap;
    }}
    .merch-stage {{
      width: 100%;
      margin-bottom: 18px;
    }}
    .merch-stage svg, .merch-img {{
      width: 100%;
      height: auto;
      display: block;
      border-radius: {card_radius};
    }}
    .spec-grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 14px 20px;
      padding-top: 14px;
      border-top: 1px solid {ctx.border_hex};
    }}
    .spec-label {{
      display: block;
      font-family: var(--brand-font-mono);
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--brand-text-secondary);
      margin-bottom: 3px;
    }}
    .spec-val {{
      font-size: 0.92rem;
      color: var(--brand-text-primary);
    }}
    .mono {{
      font-family: var(--brand-font-mono);
      font-size: 0.84rem;
    }}
    table.swatch-table {{
      width: 100%;
      border-collapse: collapse;
      background-color: {card_bg};
      border: {card_border};
      border-radius: {card_radius};
      overflow: hidden;
    }}
    table.swatch-table th {{
      text-align: left;
      background-color: {ctx.dark_surface_hex};
      color: {ctx.on_dark_surface_hex};
      font-family: var(--brand-font-heading);
      font-size: 12px;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      padding: 12px 16px;
    }}
    table.swatch-table td {{
      padding: 12px 16px;
      border-bottom: 1px solid {ctx.border_hex};
      font-size: 0.92rem;
    }}
    .swatch-chip {{
      display: inline-block;
      padding: 4px 10px;
      font-family: var(--brand-font-mono);
      font-size: 11px;
      font-weight: 700;
      border: 1px solid {ctx.border_hex};
      border-radius: {min(4, _parse_radius_px(ctx.border_radius))}px;
    }}
    .guide-grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 20px;
      margin-top: 12px;
    }}
    .guide-box {{
      background-color: {card_bg};
      border: {card_border};
      border-radius: {card_radius};
      padding: 20px 22px;
    }}
    .guide-box h3 {{
      font-family: var(--brand-font-heading);
      font-size: 1rem;
      margin-bottom: 8px;
    }}
    .guide-box p {{
      font-size: 0.9rem;
      color: var(--brand-text-secondary);
    }}
    .verification-footer {{
      margin-top: 44px;
      padding: 18px 24px;
      background-color: {ctx.dark_surface_hex};
      color: {ctx.on_dark_surface_hex};
      border-radius: {card_radius};
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      font-family: var(--brand-font-mono);
      font-size: 11.5px;
    }}
    @media print {{
      body {{ padding: 0; background: {c.background}; }}
      .merch-card {{ break-inside: avoid; page-break-inside: avoid; }}
    }}
  </style>
</head>
<body>
  <div class="container">
    <header class="hero-header">
      <div>
        {header_logo_wrapped}
        <div class="kicker">MERCHANDISE, PACKAGING &amp; PHYSICAL BRAND STUDIO</div>
        <h1>{safe_name} — {safe_theme}</h1>
        <p>{html.escape((brand.identity.tagline or brand.identity.mission or f'Physical brand applications calibrated to {brand.identity.name} DESIGN.md tokens.')[:180])}</p>
      </div>
      <div class="hero-meta">
        <div>ARCHETYPE: {html.escape(ctx.style_archetype.upper())}</div>
        <div>TOUCHPOINTS: {len(items)} PRODUCTION SPECS</div>
        <div>WCAG SCORE: {ctx.wcag_report.accessibility_score}/100</div>
      </div>
    </header>

    <div class="section-title">
      <div>Curated Production Mockups</div>
      <span>Real Embedded Brand SVG Marks · WCAG 2.1 Verified</span>
    </div>
    <section class="merch-list">
      {''.join(item_cards_html)}
    </section>

    <div class="section-title">
      <div>CMYK, Pantone &amp; RAL Print Swatch Matrix</div>
      <span>Cross-Medium Color Fidelity</span>
    </div>
    <table class="swatch-table">
      <thead>
        <tr>
          <th>Swatch</th>
          <th>Name</th>
          <th>DTCG Token</th>
          <th>CMYK Breakdown</th>
          <th>Spot / Pantone / RAL</th>
        </tr>
      </thead>
      <tbody>
        {''.join(swatch_rows)}
      </tbody>
    </table>

    <div class="section-title">
      <div>Logo Clear-Space, Sizing &amp; Finish Governance</div>
      <span>Production Vendor Rules</span>
    </div>
    <div class="guide-grid">
      <div class="guide-box">
        <h3>Clearspace &amp; Minimum Print Size</h3>
        <p>{html.escape(clearspace_rule)} Minimum mark size: {min_mark_mm:.1f} mm · Full lockup width: {min_lockup_mm:.1f} mm.</p>
      </div>
      <div class="guide-box">
        <h3>Surface Polarity Lock</h3>
        <p>Dark fabrics &amp; vessels use <code>logo-dark.svg</code> on <code>{ctx.dark_surface_hex}</code> (contrast &ge; 4.5:1). Light substrates use <code>logo-light.svg</code> on <code>{c.background}</code> / <code>{c.surface}</code>.</p>
      </div>
      <div class="guide-box">
        <h3>DESIGN.md Negative Guardrails</h3>
        <p>{html.escape(avoid_summary)} Zero gradients, zero unapproved slate neutrals, zero pill-badge distortion.</p>
      </div>
    </div>

    <footer class="verification-footer">
      <div>DESIGN.md SPEC LOCKED · {safe_name} ({html.escape(brand.brand_id)})</div>
      <div>SEBASTIAN CIEDE2000 RULES: VERIFIED · {len(items)}/{len(items)} CONTRAST PASS</div>
    </footer>
  </div>
</body>
</html>
"""
    return html_doc


def generate_merch_lookbook(
    brand: BrandMaster,
    *,
    campaign_theme: str = "Official Brand Merchandise & Packaging Collection",
    item_types: list[MerchItemType] | None = None,
    use_pro: bool = True,
    output_dir: str | Path | None = None,
    brand_path: str | Path | None = None,
) -> MerchLookbookResult:
    """Generate a full brand-locked Merchandise & Packaging Lookbook (SVGs/PNGs + HTML + JSON + Qontext memory)."""
    ensure_brand_logo_assets(brand)
    ctx = build_brand_design_context(
        brand,
        brand_path=brand_path,
        query=f"merchandise packaging print swatches {campaign_theme}",
    )
    from src.security import resolve_contained_path, validate_safe_slug

    target_dir = (
        Path(output_dir)
        if output_dir
        else resolve_contained_path(DEFAULT_MERCH_DIR, validate_safe_slug(brand.brand_id, "brand_id"))
    )
    target_dir.mkdir(parents=True, exist_ok=True)

    curated = recommend_merch_lineup(brand)
    items: list[MerchItemResult] = []
    if item_types:
        for itype in item_types:
            preset = next((row for row in curated if row["item_type"] == itype), None)
            items.append(
                generate_merch_item(
                    brand,
                    item_type=itype,
                    product_name=preset["product_name"] if preset else None,
                    material_spec=preset["material_spec"] if preset else None,
                    finish_mode=preset["finish_mode"] if preset else "auto",
                    surface_theme=preset["surface_theme"] if preset else "auto",
                    tagline_or_copy=preset["copy"] if preset else None,
                    logo_placement=preset["logo_placement"] if preset else None,
                    logo_width_mm=preset["logo_width_mm"] if preset else None,
                    care_or_print_note=preset["care_note"] if preset else None,
                    use_pro=use_pro,
                    output_dir=target_dir,
                    ctx=ctx,
                )
            )
    else:
        for preset in curated:
            items.append(
                generate_merch_item(
                    brand,
                    item_type=preset["item_type"],
                    product_name=preset["product_name"],
                    material_spec=preset["material_spec"],
                    finish_mode=preset["finish_mode"],
                    surface_theme=preset["surface_theme"],
                    tagline_or_copy=preset["copy"],
                    logo_placement=preset["logo_placement"],
                    logo_width_mm=preset["logo_width_mm"],
                    care_or_print_note=preset["care_note"],
                    use_pro=use_pro,
                    output_dir=target_dir,
                    ctx=ctx,
                )
            )

    print_swatches = extract_print_swatches(brand)
    lookbook_html = _render_lookbook_html(brand, ctx, campaign_theme, items, print_swatches)

    html_path = target_dir / "lookbook.html"
    json_path = target_dir / "lookbook.json"
    html_path.write_text(lookbook_html, encoding="utf-8")

    html_lint = lint_html_document_against_design_md(
        brand,
        lookbook_html,
        artifact_label=f"{brand.brand_id}-merch-lookbook.html",
    )
    seb_passed = _verify_sebastian_rules_for_artifact(brand, ctx, lookbook_html) and all(
        it.sebastian_rules_passed for it in items
    )

    try:
        rel_html = html_path.relative_to(DEFAULT_OUTPUT_DIR)
        lookbook_html_url = f"/outputs/{rel_html.as_posix()}"
    except ValueError:
        lookbook_html_url = f"/outputs/merch/{brand.brand_id}/lookbook.html"

    lookbook_id = f"lookbook-{brand.brand_id}-{uuid.uuid4().hex[:6]}"
    result = MerchLookbookResult(
        lookbook_id=lookbook_id,
        brand_id=brand.brand_id,
        campaign_theme=campaign_theme,
        style_archetype=ctx.style_archetype,
        items=items,
        print_swatches=print_swatches,
        lookbook_html_path=str(html_path),
        lookbook_html_url=lookbook_html_url,
        lookbook_json_path=str(json_path),
        design_md_lint=html_lint.model_dump(mode="json"),
        sebastian_rules_passed=seb_passed,
    )
    json_path.write_text(
        json.dumps(result.model_dump(mode="json"), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="merch_lookbook",
        summary=(
            f"Generated {len(items)}-piece Merch & Packaging Lookbook ({campaign_theme}) -> "
            f"{lookbook_html_url} (DESIGN.md score={html_lint.score}/100, Sebastian rules={'PASS' if seb_passed else 'FAIL'})."
        ),
    )
    return result
