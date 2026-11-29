"""Neon SVG Studio — Brand-Aware Multi-Archetype Vector Synthesis Engine (`src/generators/svg_studio.py`).

Upgrades Markedown's SVG generation to match the flagship presentation engine (`html_deck.py`):
1. Grounded in `build_brand_design_context(brand)` (`DESIGN.md` + Sebastian DTCG tokens + WCAG
   contrast pairs + Qontext memory + verified brand metrics + `onboarding.avoid` guardrails).
2. Archetype-aware Brand Logo System (`build_brand_logo_svgs` & `inline_brand_mark_group`):
   - Preserves `telli`'s dual-lobe segmented clover mark + `Tiempos Text` wordmark.
   - Synthesizes distinctive geometric marks for Industrial/Manufacturing, Retail/Fashion,
     Transport/Logistics, Structural/Architecture, and Editorial-Modern/Software brands.
   - Never emits rejected `onboarding.avoid` colors or fonts.
3. Six publication-grade, prompt-aware flat-vector composition renderers supporting `16:10`,
   `16:9`, `1:1`, `4:3`, and `1200x630` social aspect ratios:
   - `editorial_illustration`
   - `technical_blueprint`
   - `system_architecture`
   - `data_infographic`
   - `social_card`
   - `logo_lockup`
4. Mandatory post-generation verification gate:
   - `sanitize_svg_tokens` + CIEDE2000 & avoided-font auto-remediation
   - `lint_svg_against_design_md` (score == 100 target, XML parse, zero gradients, zero slop)
   - `evaluate_sebastian_rules` (CIEDE2000 ΔE00 check on every emitted hex + font verification)
   - Optional Qontext memory persistence via `record_artifact_memory`.
"""

from __future__ import annotations

import html
import logging
import os
import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlparse

from pydantic import BaseModel, Field

from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import (
    BrandDesignContext,
    best_contrast_text,
    build_brand_design_context,
    build_enriched_visual_prompt,
    is_cnc_machining_brand,
    is_editorial_modern_brand,
    is_industrial_or_manufacturing_brand,
    is_retail_or_fashion_brand,
    is_transport_or_logistics_brand,
    pick_dark_surface,
    safe_font_stack,
)
from src.design_tools.color_math import (
    delta_e_00,
    hex_to_oklch,
    oklch_to_hex,
    wcag_contrast,
)
from src.design_tools.design_md import (
    SLOP_DARK_HEXES,
    lint_svg_against_design_md,
    sanitize_svg_tokens,
)
from src.design_tools.rasterizer import audit_raster_image_pixels, rasterize_svg_to_png
from src.design_tools.sebastian_tokens import (
    HEX_PATTERN,
    SebastianRule,
    evaluate_sebastian_rules,
)
from src.models.brand import BrandMaster

logger = logging.getLogger(__name__)

DEFAULT_SVG_PLANNER_MODEL = os.getenv("GEMINI_NEON_MODEL", "gemini-4-neon")

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs")
DEFAULT_ASSETS_DIR = DEFAULT_OUTPUT_DIR / "assets"

SvgCategory = Literal[
    "auto",
    "editorial_illustration",
    "technical_blueprint",
    "system_architecture",
    "data_infographic",
    "social_card",
    "logo_lockup",
]

ConcreteSvgCategory = Literal[
    "editorial_illustration",
    "technical_blueprint",
    "system_architecture",
    "data_infographic",
    "social_card",
    "logo_lockup",
]

ASPECT_VIEWBOX_MAP: dict[str, tuple[int, int]] = {
    "16:10": (800, 500),
    "16:9": (1280, 720),
    "1:1": (800, 800),
    "4:3": (800, 600),
    "1200x630": (1200, 630),
    "social": (1200, 630),
    "og": (1200, 630),
}


class SvgScenePlan(BaseModel):
    """Structured semantic composition plan for a brand-locked SVG visual."""

    category: ConcreteSvgCategory
    title: str
    subtitle: str
    kicker: str
    accent_metric: str
    nodes: list[dict[str, str]] = Field(
        default_factory=list,
        description="Structured stage/metric items each containing 'label', 'metric', and 'detail'",
    )
    callout_label: str
    visual_motif: str
    surface_theme: Literal["light", "dark"] = "light"


class GeneratedSvgAsset(BaseModel):
    """Verified, brand-locked SVG artifact returned by `generate_branded_svg`."""

    asset_id: str
    brand_id: str
    category: str
    aspect_ratio: str
    surface_theme: Literal["light", "dark"]
    title: str
    model_used: str
    mode: str
    prompt_applied: str
    svg_path: str
    svg_url: str
    svg_markup: str
    raster_preview_path: str | None = None
    raster_preview_url: str | None = None
    vision_qa: dict[str, Any] = Field(default_factory=dict)
    scene_plan: dict[str, Any] = Field(default_factory=dict)
    tokens_bound: dict[str, str]
    design_md_lint: dict[str, Any]
    sebastian_rules_passed: bool
    contrast_verified: bool


@dataclass(frozen=True)
class _SvgPalette:
    """Contrast-checked, avoid-free palette and font tokens compiled for SVG rendering."""

    primary: str
    secondary: str
    accent: str
    background: str
    canvas: str
    surface: str
    text_primary: str
    text_secondary: str
    border: str
    dark_surface: str
    dark_card: str
    dark_border: str
    dark_muted: str
    primary_tint: str
    accent_tint: str
    on_primary: str
    on_accent: str
    on_secondary: str
    on_dark: str
    primary_ink_on_light: str
    primary_ink_on_dark: str
    accent_ink_on_dark: str
    extended_swatches: tuple[str, ...]
    data_series: tuple[str, ...]
    radius_px: int
    font_heading: str
    font_body: str
    font_editorial: str
    font_mono: str
    heading_font_label: str
    body_font_label: str
    mono_font_label: str
    avoid_colors: tuple[str, ...]
    avoid_fonts: tuple[str, ...]


def _esc(value: str | None) -> str:
    return html.escape(value or "", quote=True)


def _norm_hex(value: str) -> str:
    cleaned = value.strip().upper()
    if not cleaned.startswith("#"):
        cleaned = f"#{cleaned}"
    if len(cleaned) == 4:
        cleaned = "#" + "".join(ch * 2 for ch in cleaned[1:])
    return cleaned


def _is_hex_banned(
    hex_val: str,
    avoid_colors: list[str] | tuple[str, ...],
    accident_colors: list[str] | tuple[str, ...] = ("#0000EE",),
    min_de: float = 2.6,
) -> bool:
    norm = _norm_hex(hex_val)
    if norm in SLOP_DARK_HEXES:
        return True
    for bad in (*avoid_colors, *accident_colors):
        if not bad or not bad.startswith("#"):
            continue
        bad_norm = _norm_hex(bad)
        if norm == bad_norm:
            return True
        try:
            if delta_e_00(norm, bad_norm) <= min_de:
                return True
        except (ValueError, TypeError) as exc:
            logger.debug("Skipping delta_e_00 check for %s vs %s: %s", norm, bad_norm, exc)
            continue
    return False


def _safe_oklch_hex(
    L: float,
    C: float,
    h: float,
    avoid_colors: list[str] | tuple[str, ...],
    fallback: str,
) -> str:
    """Convert OKLCH to hex while guaranteeing CIEDE2000 safety from all banned/slop hexes."""
    for step in (0.0, 0.04, -0.04, 0.08, -0.08, 0.12):
        l_try = max(0.08, min(0.98, L + step))
        cand = oklch_to_hex(l_try, C, h).upper()
        if not _is_hex_banned(cand, avoid_colors):
            return cand
    return fallback


def _is_telli_brand(brand: BrandMaster) -> bool:
    return brand.brand_id.strip().lower() == "telli" or brand.identity.name.strip().lower() == "telli"


def _is_structural_or_architecture_brand(brand: BrandMaster) -> bool:
    parts: list[str] = [
        brand.brand_id,
        brand.identity.name,
        brand.identity.tagline,
        brand.identity.mission,
        " ".join(brand.identity.keywords),
    ]
    if brand.onboarding:
        parts.append(brand.onboarding.summary or "")
        if brand.onboarding.sector:
            parts.extend(
                [
                    brand.onboarding.sector.sector,
                    brand.onboarding.sector.family,
                    brand.onboarding.sector.category,
                ]
            )
    blob = " ".join(parts).lower()
    return any(
        k in blob
        for k in (
            "structural engineering",
            "structural calculation",
            "structural design",
            "tragwerk",
            "architecture",
            "bridge",
            "civil engineering",
            "sia 260",
            "bauingenieur",
        )
    )


def _parse_border_radius_px(raw: str | None, brand: BrandMaster) -> int:
    text = (raw or "").strip().lower()
    m = re.search(r"(\d+(?:\.\d+)?)", text)
    if m:
        val = round(float(m.group(1)))
        return max(0, min(20, val))
    return 14 if is_editorial_modern_brand(brand) else 0


def _resolve_non_avoided_font_name(
    brand: BrandMaster,
    role: Literal["heading", "body", "mono"],
) -> str:
    t = brand.visuals.typography
    avoid = {f.strip().lower() for f in (brand.onboarding.avoid.fonts if brand.onboarding else [])}
    if role == "heading":
        for cand in (t.heading_font, t.body_font, "Inter"):
            if cand and cand.strip().lower() not in avoid:
                return cand.strip()
        return "Inter"
    if role == "body":
        for cand in (t.body_font, t.heading_font, "Inter"):
            if cand and cand.strip().lower() not in avoid:
                return cand.strip()
        return "Inter"
    for cand in (t.mono_font, "JetBrains Mono"):
        if cand and cand.strip().lower() not in avoid:
            return cand.strip()
    return "JetBrains Mono"


def _safe_heading_stack(brand: BrandMaster) -> str:
    """Return a clean heading font stack; if `heading_font` itself is in `avoid.fonts`, elevate `body_font`."""
    avoid = {f.strip().lower() for f in (brand.onboarding.avoid.fonts if brand.onboarding else [])}
    base_stack = safe_font_stack(brand, "heading")
    t = brand.visuals.typography
    if t.heading_font.strip().lower() in avoid and t.body_font.strip().lower() not in avoid:
        body_primary = f"'{t.body_font}'" if " " in t.body_font else t.body_font
        if t.body_font.lower() not in base_stack.lower():
            return f"{body_primary}, {base_stack}"
    return base_stack


def _is_dark_hex(hex_val: str) -> bool:
    norm = _norm_hex(hex_val)
    return wcag_contrast("#FFFFFF", norm) >= wcag_contrast("#1F2933", norm)


def _compile_svg_palette(brand: BrandMaster, ctx: BrandDesignContext) -> _SvgPalette:
    c = brand.visuals.colors
    avoid = tuple(ctx.avoid_colors)
    avoid_fonts = tuple(ctx.avoid_fonts)

    primary = _norm_hex(c.primary)
    secondary = _norm_hex(c.secondary)
    accent = _norm_hex(c.accent)
    background = _norm_hex(c.background)
    canvas = _norm_hex(ctx.canvas_hex or c.background)
    surface = _norm_hex(c.surface)
    text_primary = _norm_hex(c.text_primary)
    text_secondary = _norm_hex(c.text_secondary)
    border = _norm_hex(ctx.border_hex)

    # Guarantee light-canvas tokens remain genuinely light with >= 4.5:1 text contrast
    # even for dark-theme brands (e.g. onboarding-v2 telli: background=#101010, surface=#252525, canvas=#F1EFE9).
    if _is_dark_hex(canvas):
        canvas = "#FFFFFF" if not _is_hex_banned("#FFFFFF", avoid) else "#F8F9FA"
    if _is_dark_hex(background):
        background = canvas
    if _is_dark_hex(surface):
        if canvas != "#FFFFFF" and not _is_hex_banned("#FFFFFF", avoid):
            surface = "#FFFFFF"
        else:
            c_ok = hex_to_oklch(canvas)
            surface = _safe_oklch_hex(
                max(0.92, c_ok["L"] - 0.035),
                min(0.014, c_ok["C"]),
                c_ok["h"],
                avoid,
                "#F4F6F9",
            )

    if wcag_contrast(text_primary, canvas) < 4.5 or wcag_contrast(text_primary, surface) < 4.5:
        text_primary = _norm_hex(best_contrast_text(canvas, brand, min_ratio=4.5))
        if wcag_contrast(text_primary, surface) < 4.5:
            text_primary = _norm_hex(best_contrast_text(surface, brand, min_ratio=4.5))

    if (
        wcag_contrast(text_secondary, canvas) < 4.5
        or wcag_contrast(text_secondary, surface) < 4.5
        or _is_hex_banned(text_secondary, avoid)
    ):
        ts_ok = hex_to_oklch(text_secondary)
        resolved_ts = ""
        for target_l in (0.46, 0.42, 0.38, 0.34, 0.30, 0.25):
            cand = oklch_to_hex(target_l, min(ts_ok["C"], 0.025), ts_ok["h"]).upper()
            if (
                not _is_hex_banned(cand, avoid)
                and wcag_contrast(cand, canvas) >= 4.5
                and wcag_contrast(cand, surface) >= 4.5
            ):
                resolved_ts = cand
                break
        text_secondary = resolved_ts or text_primary

    if _is_hex_banned(border, avoid) or (_is_dark_hex(c.background) and _is_dark_hex(border)):
        p_ok_b = hex_to_oklch(primary)
        c_ok_b = hex_to_oklch(canvas)
        border = _safe_oklch_hex(
            0.84,
            min(0.015, max(c_ok_b["C"], p_ok_b["C"] * 0.15)),
            c_ok_b["h"] if c_ok_b["C"] >= 0.005 else p_ok_b["h"],
            avoid,
            "#D5DAE0",
        )

    dark_surface = _norm_hex(ctx.dark_surface_hex)
    if _is_hex_banned(dark_surface, avoid):
        dark_surface = _norm_hex(pick_dark_surface(brand))

    # Derive elevated dark card and border safely away from banned hexes (e.g. Zalando's #1A1A1A) and slop slate
    dark_card = ""
    dark_border = ""
    dark_muted = ""
    primary_on_dark = ""
    accent_on_dark = ""
    if brand.visuals.color_system and brand.visuals.color_system.dark_mode_tokens:
        dm = brand.visuals.color_system.dark_mode_tokens
        cand_card = dm.get("surface", "")
        if cand_card and cand_card.startswith("#") and not _is_hex_banned(cand_card, avoid):
            dark_card = _norm_hex(cand_card)
        cand_border = dm.get("border", "")
        if cand_border and cand_border.startswith("#") and not _is_hex_banned(cand_border, avoid):
            dark_border = _norm_hex(cand_border)
        cand_muted = dm.get("text_secondary", "")
        if cand_muted and cand_muted.startswith("#") and not _is_hex_banned(cand_muted, avoid):
            dark_muted = _norm_hex(cand_muted)
        cand_pod = dm.get("primary_on_dark", "")
        if cand_pod and cand_pod.startswith("#") and not _is_hex_banned(cand_pod, avoid):
            primary_on_dark = _norm_hex(cand_pod)
        cand_aod = dm.get("accent_on_dark", "")
        if cand_aod and cand_aod.startswith("#") and not _is_hex_banned(cand_aod, avoid):
            accent_on_dark = _norm_hex(cand_aod)

    ds_ok = hex_to_oklch(dark_surface)
    p_ok = hex_to_oklch(primary)
    a_ok = hex_to_oklch(accent)

    if not dark_card or dark_card == dark_surface:
        target_l = min(0.36, max(0.24, ds_ok["L"] + 0.09))
        dark_card = _safe_oklch_hex(target_l, min(ds_ok["C"] * 0.85, 0.14), ds_ok["h"], avoid, "#2C2C2C")
    if not dark_border:
        dark_border = _safe_oklch_hex(
            min(0.50, ds_ok["L"] + 0.18),
            min(ds_ok["C"] * 0.65, 0.10),
            ds_ok["h"],
            avoid,
            "#4A4A4A",
        )
    if (
        not dark_muted
        or wcag_contrast(dark_muted, dark_surface) < 4.5
        or wcag_contrast(dark_muted, dark_card) < 4.5
    ):
        dark_muted = _safe_oklch_hex(0.84, min(0.025, p_ok["C"] * 0.15), p_ok["h"], avoid, "#D4D4D4")
        if wcag_contrast(dark_muted, dark_surface) < 4.5 or wcag_contrast(dark_muted, dark_card) < 4.5:
            dark_muted = "#FFFFFF"

    # Primary & Accent soft tints (checked against banned hexes such as DB #FBD9C9 and Zalando #E78860)
    primary_tint = ""
    accent_tint = ""
    if brand.visuals.color_system and brand.visuals.color_system.tonal_scales:
        p_ramp = brand.visuals.color_system.tonal_scales.get("primary", {})
        for step_k in ("100", "50", "200"):
            val = p_ramp.get(step_k, "")
            if val and not _is_hex_banned(val, avoid):
                primary_tint = _norm_hex(val)
                break
        a_ramp = brand.visuals.color_system.tonal_scales.get("accent", {})
        for step_k in ("100", "200", "50"):
            val = a_ramp.get(step_k, "")
            if val and not _is_hex_banned(val, avoid):
                accent_tint = _norm_hex(val)
                break

    if not primary_tint:
        primary_tint = _safe_oklch_hex(0.91, min(0.055, p_ok["C"] * 0.28), p_ok["h"], avoid, surface)
    if not accent_tint:
        accent_tint = _safe_oklch_hex(0.90, min(0.065, a_ok["C"] * 0.30), a_ok["h"], avoid, surface)

    on_primary = _norm_hex(ctx.on_primary_hex)
    if wcag_contrast(on_primary, primary) < 4.5:
        cand_op = _norm_hex(best_contrast_text(primary, brand, min_ratio=4.5))
        if wcag_contrast(cand_op, primary) > wcag_contrast(on_primary, primary):
            on_primary = cand_op

    on_accent = _norm_hex(ctx.on_accent_hex)
    if wcag_contrast(on_accent, accent) < 4.5:
        cand_oa = _norm_hex(best_contrast_text(accent, brand, min_ratio=4.5))
        if wcag_contrast(cand_oa, accent) > wcag_contrast(on_accent, accent):
            on_accent = cand_oa

    on_secondary = _norm_hex(ctx.on_secondary_hex)
    if wcag_contrast(on_secondary, secondary) < 4.5:
        cand_os = _norm_hex(best_contrast_text(secondary, brand, min_ratio=4.5))
        if wcag_contrast(cand_os, secondary) > wcag_contrast(on_secondary, secondary):
            on_secondary = cand_os

    on_dark = _norm_hex(ctx.on_dark_surface_hex)
    if wcag_contrast(on_dark, dark_surface) < 4.5 or wcag_contrast(on_dark, dark_card) < 4.5:
        cand_od = "#FFFFFF" if not _is_hex_banned("#FFFFFF", avoid) else _norm_hex(best_contrast_text(dark_surface, brand, min_ratio=4.5))
        if wcag_contrast(cand_od, dark_surface) >= 4.5 and wcag_contrast(cand_od, dark_card) >= 4.5:
            on_dark = cand_od
        else:
            on_dark = _norm_hex(best_contrast_text(dark_card, brand, min_ratio=4.5))

    # Ensure primary ink used for small/medium text on light canvas passes WCAG AA (>= 4.5:1)
    primary_ink_on_light = (
        primary
        if wcag_contrast(primary, canvas) >= 4.5 and wcag_contrast(primary, surface) >= 4.5
        else text_primary
    )
    if (
        not primary_on_dark
        or wcag_contrast(primary_on_dark, dark_surface) < 4.5
        or wcag_contrast(primary_on_dark, dark_card) < 4.5
    ):
        if wcag_contrast(primary, dark_surface) >= 4.5 and wcag_contrast(primary, dark_card) >= 4.5:
            primary_on_dark = primary
        elif wcag_contrast(primary_tint, dark_surface) >= 4.5 and wcag_contrast(primary_tint, dark_card) >= 4.5:
            primary_on_dark = primary_tint
        else:
            primary_on_dark = on_dark
    if (
        not accent_on_dark
        or wcag_contrast(accent_on_dark, dark_surface) < 4.5
        or wcag_contrast(accent_on_dark, dark_card) < 4.5
    ):
        if wcag_contrast(accent, dark_surface) >= 4.5 and wcag_contrast(accent, dark_card) >= 4.5:
            accent_on_dark = accent
        elif wcag_contrast(accent_tint, dark_surface) >= 4.5 and wcag_contrast(accent_tint, dark_card) >= 4.5:
            accent_on_dark = accent_tint
        else:
            accent_on_dark = on_dark

    # Collect verified extended brand swatches (for painterly landscapes & data series)
    ext_list: list[str] = []

    def _add_ext(hx: str | None) -> None:
        if not hx or not hx.startswith("#"):
            return
        n = _norm_hex(hx)
        if n not in ext_list and not _is_hex_banned(n, avoid):
            ext_list.append(n)

    for core_hx in (primary, secondary, accent, primary_tint, accent_tint):
        _add_ext(core_hx)
    if brand.onboarding and brand.onboarding.palette:
        for sw in brand.onboarding.palette:
            _add_ext(sw.value)
    if brand.visuals.color_system:
        for sw in brand.visuals.color_system.swatches:
            _add_ext(sw.hex)

    series: list[str] = []
    if brand.visuals.color_system and brand.visuals.color_system.data_visualization_palette:
        for hx in brand.visuals.color_system.data_visualization_palette:
            if hx.startswith("#") and not _is_hex_banned(hx, avoid):
                n = _norm_hex(hx)
                if n not in series:
                    series.append(n)
    for fallback_hx in (primary, text_primary, secondary, accent, text_secondary):
        if fallback_hx not in series and not _is_hex_banned(fallback_hx, avoid):
            series.append(fallback_hx)
    if len(series) < 4:
        series.append(primary_tint)

    return _SvgPalette(
        primary=primary,
        secondary=secondary,
        accent=accent,
        background=background,
        canvas=canvas,
        surface=surface,
        text_primary=text_primary,
        text_secondary=text_secondary,
        border=border,
        dark_surface=dark_surface,
        dark_card=dark_card,
        dark_border=dark_border,
        dark_muted=dark_muted,
        primary_tint=primary_tint,
        accent_tint=accent_tint,
        on_primary=on_primary,
        on_accent=on_accent,
        on_secondary=on_secondary,
        on_dark=on_dark,
        primary_ink_on_light=primary_ink_on_light,
        primary_ink_on_dark=primary_on_dark,
        accent_ink_on_dark=accent_on_dark,
        extended_swatches=tuple(ext_list),
        data_series=tuple(series[:6]),
        radius_px=_parse_border_radius_px(ctx.border_radius, brand),
        font_heading=_safe_heading_stack(brand),
        font_body=safe_font_stack(brand, "body"),
        font_editorial=safe_font_stack(brand, "editorial"),
        font_mono=safe_font_stack(brand, "mono"),
        heading_font_label=_resolve_non_avoided_font_name(brand, "heading"),
        body_font_label=_resolve_non_avoided_font_name(brand, "body"),
        mono_font_label=_resolve_non_avoided_font_name(brand, "mono"),
        avoid_colors=avoid,
        avoid_fonts=avoid_fonts,
    )


# ---------------------------------------------------------------------------
# 1. Archetype-Aware Brand Logo System
# ---------------------------------------------------------------------------


def _brand_monogram_initials(brand: BrandMaster) -> str:
    words = [w for w in re.split(r"[\s\-_/&]+", brand.identity.name.strip()) if w and w[0].isalnum()]
    if len(words) >= 2:
        return (words[0][0] + words[1][0]).upper()
    if words:
        return words[0][:2].upper()
    return "MK"


def _brand_mark_inner_geometry(
    brand: BrandMaster,
    fill_color: str,
    accent_color: str | None = None,
    surface_bg: str | None = None,
    monochrome: bool = False,
) -> str:
    """Return crisp 40x40 vector mark geometry tailored to the brand's identity and sector."""
    c = brand.visuals.colors
    avoid = list(brand.onboarding.avoid.colors) if brand.onboarding else []
    acc = _norm_hex(accent_color or c.accent)
    if _is_hex_banned(acc, avoid):
        acc = _norm_hex(c.primary)
    fill = _norm_hex(fill_color)
    if _is_hex_banned(fill, avoid):
        fill = _norm_hex(c.text_primary)
    cutout_bg = _norm_hex(surface_bg) if surface_bg else best_contrast_text(fill, brand)
    if _is_hex_banned(cutout_bg, avoid):
        cutout_bg = "#FFFFFF"

    # 1. telli — iconic dual-lobe segmented clover mark
    if _is_telli_brand(brand):
        return (
            f'<path d="M18.2 3.2C11.4 3.2 7.5 6.8 6.8 12.2C3.6 13.4 2 16.3 2 20C2 23.7 3.6 26.6 6.8 27.8'
            f'C7.5 33.2 11.4 36.8 18.2 36.8V28.3C14.8 28.3 12.4 26.7 12.4 23.6V16.4C12.4 13.3 14.8 11.7 18.2 11.7V3.2Z" '
            f'fill="{fill}" />'
            f'<path d="M21.8 3.2V11.7C25.2 11.7 27.6 13.3 27.6 16.4V23.6C27.6 26.7 25.2 28.3 21.8 28.3V36.8'
            f'C28.6 36.8 32.5 33.2 33.2 27.8C36.4 26.6 38 23.7 38 20C38 16.3 36.4 13.4 33.2 12.2'
            f'C32.5 6.8 28.6 3.2 21.8 3.2Z" fill="{fill}" />'
        )

    # 2. Precision CNC Machining (e.g. Mustermann) — 0px Swiss chamfered caliper aperture + calibration tick
    if is_cnc_machining_brand(brand):
        tick_fill = fill if monochrome else acc
        return (
            f'<polygon points="2,2 30,2 30,10 10,10 10,30 30,30 30,22 38,22 38,38 2,38" fill="{fill}" />'
            f'<rect x="15" y="15" width="10" height="10" fill="{fill}" />'
            f'<rect x="31" y="2" width="7" height="7" fill="{tick_fill}" />'
        )

    # 3. Retail / Fashion (e.g. Zalando) — bold asymmetric faceted prism / dynamic chevron mark
    if is_retail_or_fashion_brand(brand):
        prism_fill = fill if monochrome else (_norm_hex(c.primary) if fill != "#FFFFFF" else "#FFFFFF")
        if not monochrome and fill.upper() == "#FFFFFF" and not _is_hex_banned(c.primary, avoid):
            # Zalando brand rule: brand mark shines in Zalando orange whenever colour is permitted
            prism_fill = _norm_hex(c.primary)
        facet_overlay = cutout_bg
        return (
            f'<path d="M8.5 4.5C15.5 4.2 31.8 11.4 34.8 17.6C36.2 20.5 35.4 23.8 32.6 26.2'
            f'C26.5 31.4 15.2 36.4 8.6 35.5C5.2 35.0 3.8 31.4 4.2 25.8L5.4 12.2C5.8 7.6 6.4 4.6 8.5 4.5Z" '
            f'fill="{prism_fill}" />'
            f'<polygon points="14,13 26,20 14,27" fill="{facet_overlay}" fill-opacity="0.22" />'
        )

    # 4. Transport / Logistics / Rail (e.g. Deutsche Bahn) — framed civic rail-badge monogram
    if is_transport_or_logistics_brand(brand):
        initials = _esc(_brand_monogram_initials(brand))
        h_font = _safe_heading_stack(brand)
        badge_stroke = fill
        return (
            f'<rect x="2" y="5" width="36" height="30" rx="4" fill="none" stroke="{badge_stroke}" stroke-width="3.4" />'
            f'<rect x="7" y="10" width="26" height="20" rx="1.5" fill="{fill}" />'
            f'<text x="20" y="25.2" text-anchor="middle" font-family="{_esc(h_font)}" '
            f'font-size="14.5" font-weight="800" letter-spacing="0.04em" fill="{cutout_bg}">{initials}</text>'
        )

    # 5. Structural Engineering / Architecture (e.g. Kessler) — interlocking Swiss cantilever portal
    if _is_structural_or_architecture_brand(brand):
        tick_fill = fill if monochrome else acc
        return (
            f'<rect x="2" y="2" width="36" height="6" fill="{fill}" />'
            f'<rect x="2" y="12" width="11" height="26" fill="{fill}" />'
            f'<rect x="27" y="12" width="11" height="26" fill="{fill}" />'
            f'<polygon points="15,12 25,12 25,22 15,30" fill="{tick_fill}" />'
        )

    # 6. General / Non-CNC Industrial / Energy / Robotics / Software —
    #    architectural 2-letter geometric monogram emblem with chamfered corner accent notch
    initials = _esc(_brand_monogram_initials(brand))
    h_font = _safe_heading_stack(brand)
    rad = _parse_border_radius_px(brand.visuals.layout_preferences.border_radius, brand)
    r_corner = min(6, rad // 2) if rad >= 6 else 0
    mono_ink = _norm_hex(best_contrast_text(fill, brand, min_ratio=4.5))
    if _is_hex_banned(mono_ink, avoid):
        candidates = [
            cand
            for cand in ("#FFFFFF", _norm_hex(c.text_primary), _norm_hex(c.background))
            if not _is_hex_banned(cand, avoid)
        ]
        mono_ink = max(candidates, key=lambda cand: wcag_contrast(cand, fill)) if candidates else "#FFFFFF"
    notch_fill = fill if monochrome else (acc if acc != fill else mono_ink)
    edge_stroke = (
        f' stroke="{mono_ink}" stroke-width="1.4"'
        if surface_bg and wcag_contrast(fill, _norm_hex(surface_bg)) < 1.3
        else ""
    )

    if r_corner >= 3:
        r_notch = min(3, r_corner)
        frame_svg = (
            f'<path d="M {2 + r_corner} 2 L 29 2 L 38 11 L 38 {38 - r_corner} '
            f'Q 38 38 {38 - r_corner} 38 L {2 + r_corner} 38 '
            f'Q 2 38 2 {38 - r_corner} L 2 {2 + r_corner} Q 2 2 {2 + r_corner} 2 Z" '
            f'fill="{fill}"{edge_stroke} />'
            f'<path d="M 32 2 L {38 - r_notch} 2 Q 38 2 38 {2 + r_notch} L 38 8 Z" fill="{notch_fill}" />'
        )
    else:
        frame_svg = (
            f'<polygon points="2,2 29,2 38,11 38,38 2,38" fill="{fill}"{edge_stroke} />'
            f'<polygon points="32,2 38,2 38,8" fill="{notch_fill}" />'
        )
    return (
        f"{frame_svg}"
        f'<text x="19.5" y="25.5" text-anchor="middle" font-family="{_esc(h_font)}" '
        f'font-size="14" font-weight="800" letter-spacing="0.03em" fill="{mono_ink}">{initials}</text>'
    )


def inline_brand_mark_group(
    brand: BrandMaster,
    fill_color: str,
    x: float = 0.0,
    y: float = 0.0,
    size: float = 36.0,
    *,
    accent_color: str | None = None,
    surface_bg: str | None = None,
    monochrome: bool = False,
) -> str:
    """Return an inline `<g>` embedding the brand's real geometric mark positioned at `(x, y)` with width/height `size`."""
    scale = round(size / 40.0, 4)
    inner = _brand_mark_inner_geometry(
        brand,
        fill_color=fill_color,
        accent_color=accent_color,
        surface_bg=surface_bg,
        monochrome=monochrome,
    )
    return f'<g transform="translate({x:.1f}, {y:.1f}) scale({scale})">{inner}</g>'


def build_brand_logo_svgs(brand: BrandMaster) -> dict[str, str]:
    """Synthesize archetype-aware brand logo SVG suite (`logo_light`, `logo_dark`, `logo_mark`, `logo_mono_black`, `favicon`)."""
    c = brand.visuals.colors
    display_name = _fit_svg_text(brand.identity.name, 48)
    safe_name = _esc(display_name)
    is_telli = _is_telli_brand(brand)
    is_retail = is_retail_or_fashion_brand(brand)
    is_transport = is_transport_or_logistics_brand(brand)

    word_font = (
        safe_font_stack(brand, "editorial")
        if is_telli
        else _safe_heading_stack(brand)
    )
    word_weight = "600" if is_telli else "700"
    word_size = "31" if is_telli else "24"
    char_w = 17.0 if is_telli else 15.5
    lockup_w = max(144, round(68 + len(display_name) * char_w))

    avoid = list(brand.onboarding.avoid.colors) if brand.onboarding else []
    light_bg_ref = _norm_hex(c.background)
    if _is_dark_hex(light_bg_ref):
        canvas_cand = _norm_hex(brand._resolve_canvas_hex())
        if not _is_dark_hex(canvas_cand) and not _is_hex_banned(canvas_cand, avoid):
            light_bg_ref = canvas_cand
        else:
            light_bg_ref = "#FFFFFF" if not _is_hex_banned("#FFFFFF", avoid) else "#F8F9FA"
    light_ink = (
        _norm_hex(c.text_primary)
        if wcag_contrast(c.text_primary, light_bg_ref) >= 4.5
        else _norm_hex(best_contrast_text(light_bg_ref, brand, min_ratio=4.5))
    )
    light_mark_color = light_ink if is_telli else c.primary
    dark_mark_color = (
        c.primary
        if (is_retail or is_transport)
        else "#FFFFFF"
    )
    dark_bg_ref = pick_dark_surface(brand)

    def _lockup(
        text_hex: str,
        mark_hex: str,
        *,
        bg_ref: str,
        monochrome: bool = False,
        label_suffix: str = "",
    ) -> str:
        mark_inner = _brand_mark_inner_geometry(
            brand,
            fill_color=mark_hex,
            accent_color=c.accent,
            surface_bg=bg_ref,
            monochrome=monochrome,
        )
        raw = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {lockup_w} 40" '
            f'width="{lockup_w}" height="40" preserveAspectRatio="xMidYMid meet" '
            f'role="img" aria-label="{safe_name}{label_suffix}">\n'
            f"  <g>{mark_inner}</g>\n"
            f'  <text x="50" y="29.5" font-family="{_esc(word_font)}" font-size="{word_size}" '
            f'font-weight="{word_weight}" letter-spacing="-0.02em" fill="{_norm_hex(text_hex)}">{safe_name}</text>\n'
            f"</svg>\n"
        )
        return _deep_sanitize_svg(brand, raw, default_width=lockup_w, default_height=40)

    def _mark(mark_hex: str, *, bg_ref: str, monochrome: bool = False, label_suffix: str = " mark") -> str:
        mark_inner = _brand_mark_inner_geometry(
            brand,
            fill_color=mark_hex,
            accent_color=c.accent,
            surface_bg=bg_ref,
            monochrome=monochrome,
        )
        raw = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" '
            f'width="40" height="40" preserveAspectRatio="xMidYMid meet" '
            f'role="img" aria-label="{safe_name}{label_suffix}">\n'
            f"  <g>{mark_inner}</g>\n"
            f"</svg>\n"
        )
        return _deep_sanitize_svg(brand, raw, default_width=40, default_height=40)

    return {
        "logo_light": _lockup(light_ink, light_mark_color, bg_ref=light_bg_ref),
        "logo_dark": _lockup("#FFFFFF", dark_mark_color, bg_ref=dark_bg_ref, label_suffix=" (dark)"),
        "logo_mark": _mark(light_mark_color, bg_ref=light_bg_ref),
        "logo_mono_black": _lockup(
            light_ink, light_ink, bg_ref=light_bg_ref, monochrome=True, label_suffix=" (monochrome)"
        ),
        "favicon": _mark(c.primary, bg_ref=light_bg_ref, label_suffix=" favicon"),
    }


# ---------------------------------------------------------------------------
# 2. Text Wrapping, Aspect Resolution & Prompt Cleaning
# ---------------------------------------------------------------------------


def _max_chars_for_width(
    avail_px: float,
    font_size: float,
    *,
    mono: bool = False,
    bold: bool = False,
    tracked: bool = False,
) -> int:
    """Estimate conservative character capacity inside `avail_px` so SVG text never clips past its frame."""
    if avail_px <= 0 or font_size <= 0:
        return 4
    factor = 0.74 if tracked else (0.66 if mono else (0.64 if bold else 0.60))
    return max(4, int(avail_px / (font_size * factor)))


def _recover_full_metric_label(brand: BrandMaster, raw_label: str) -> str:
    """Recover full untruncated proof/KPI label from `BrandMaster` when upstream sliced it at 64 chars."""
    cleaned = re.sub(r"\s+", " ", (raw_label or "").strip())
    if not cleaned:
        return ""
    candidates: list[str] = []
    for pillar in brand.identity.messaging_pillars or []:
        candidates.append(pillar.title)
        candidates.extend(pillar.proof_points or [])
    for persona in brand.identity.personas or []:
        candidates.extend(persona.evaluation_metrics or [])
    for cand in candidates:
        cand_clean = re.sub(r"\s+", " ", (cand or "").strip())
        if len(cand_clean) > len(cleaned) and cand_clean.startswith(cleaned):
            return cand_clean
    return cleaned


_MATERIAL_NO_PAREN_RE = re.compile(
    r"\(\s*(?:Material\s+No\.?|Werkstoff-?Nr\.?|Mat\.?\s*No\.?)\s*([0-9A-Za-z._/-]+)[^)]*\)",
    re.IGNORECASE,
)
_STD_CODE_PAREN_RE = re.compile(
    r"\(\s*((?:DIN|EN|ISO|ASTM|SIA)\s+[A-Za-z0-9._/-]+)[^)]*\)",
    re.IGNORECASE,
)
_ALLOY_CODE_TOKEN_RE = re.compile(
    r"^(?:[A-Z][a-z]?[0-9A-Za-z._/-]*\d[0-9A-Za-z._/-]*|[A-Z]{2,}[0-9A-Za-z._/-]*)$"
)


def _strip_unclosed_parens(text: str) -> str:
    """Remove any trailing unclosed `(` clause so truncated SVG labels never leave dangling parentheses."""
    s = text
    while s.count("(") > s.count(")"):
        open_idx = s.rfind("(")
        if open_idx <= 0:
            s = s.replace("(", "", 1).strip()
            break
        prefix = s[:open_idx].rstrip(" ,;:-—–/&·.")
        if not prefix:
            break
        s = prefix
    return s


def _clean_blueprint_spec(text: str | None, max_chars: int) -> str:
    """Condense engineering & material specs cleanly for blueprints without unclosed parentheses or awkward ellipsis."""
    limit = max(4, int(max_chars))
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if len(cleaned) <= limit:
        return cleaned

    # 1. Condense verbose material number qualifiers: `42CrMo4 (Material No. 1.7225, ...)` -> `42CrMo4 (1.7225)`
    condensed = _MATERIAL_NO_PAREN_RE.sub(
        lambda m: f"({m.group(1).rstrip('.,;:')})",
        cleaned,
    )
    condensed = re.sub(r"\s+", " ", condensed).strip()
    if len(condensed) <= limit:
        return condensed

    # 2. Condense verbose standard qualifiers: `(EN 10025-2 structural steel)` -> `(EN 10025-2)`
    condensed_std = _STD_CODE_PAREN_RE.sub(
        lambda m: f"({m.group(1).rstrip('.,;:')})",
        condensed,
    )
    condensed_std = re.sub(r"\s+", " ", condensed_std).strip()
    if len(condensed_std) <= limit:
        return condensed_std

    # 3. For `Base (AlloyCode long prose...)`, keep `Base (AlloyCode)` if it fits, else drop the parenthetical cleanly
    paren_match = re.match(r"^(.+?)\s*\(([^()]+)\)(.*)$", condensed_std)
    if paren_match:
        base = paren_match.group(1).strip()
        inside = paren_match.group(2).strip()
        tail = paren_match.group(3).strip()
        first_tok = inside.split(" ")[0].rstrip(",;:") if inside else ""
        if first_tok and _ALLOY_CODE_TOKEN_RE.match(first_tok):
            short_paren = f"{base} ({first_tok})" + (f" {tail}" if tail else "")
            if len(short_paren) <= limit:
                return short_paren
        without_paren = f"{base} {tail}".strip() if tail else base
        if without_paren and len(without_paren) <= limit:
            return without_paren
        condensed_std = without_paren or condensed_std

    return _fit_svg_text(condensed_std, limit)


def _fit_svg_text(text: str | None, max_chars: int) -> str:
    """Trim single-line SVG text strictly at word/punctuation boundaries, appending `…` only when truncated."""
    limit = max(4, int(max_chars))
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if len(cleaned) <= limit:
        return cleaned

    budget = max(1, limit - 1)
    words = cleaned.split(" ")
    out = ""
    for word in words:
        candidate = f"{out} {word}".strip() if out else word
        if len(candidate) <= budget:
            out = candidate
        else:
            break
    if out:
        trimmed = _strip_unclosed_parens(out.rstrip(" ,;:-—–/&(."))
        if trimmed:
            remainder = cleaned[len(trimmed) :].strip()
            if remainder and re.fullmatch(r"\([^()]*\)", remainder):
                return trimmed
            return f"{trimmed}…"

    # Single leading token exceeds budget: break only at an internal punctuation boundary
    first = words[0]
    parts = [p for p in re.split(r"([-/:_·—–.])", first) if p]
    seg = ""
    for part in parts:
        if len(seg) + len(part) <= budget:
            seg += part
        else:
            break
    seg = _strip_unclosed_parens(seg.rstrip(" ,;:-—–/&(._·"))
    if seg and len(seg) < len(first):
        return f"{seg}…"

    # Unbreakable single word: never chop inside the word
    return f"{first}…" if len(words) > 1 else first


def _wrap_svg_text(text: str, max_chars: int = 36, max_lines: int = 3) -> list[str]:
    """Word-wrap SVG text into bounded lines, never cutting mid-word and appending `…` only when truncated."""
    limit = max(4, int(max_chars))
    line_cap = max(1, int(max_lines))
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return [""]

    # Expand only tokens exceeding `limit` along internal hyphen/slash punctuation boundaries
    tokens: list[tuple[str, bool]] = []
    for raw_word in cleaned.split(" "):
        if len(raw_word) > limit and re.search(r"[-/–—]", raw_word):
            sub_parts = [p for p in re.split(r"(?<=[-/–—])", raw_word) if p]
            for p_idx, part in enumerate(sub_parts):
                tokens.append((part, p_idx == 0))
        else:
            tokens.append((raw_word, True))

    lines: list[str] = []
    current = ""
    truncated = False
    for tok, needs_space in tokens:
        sep = " " if (current and needs_space) else ""
        candidate = f"{current}{sep}{tok}"
        if not current or len(candidate) <= limit:
            current = candidate
        else:
            lines.append(current)
            if len(lines) >= line_cap:
                truncated = True
                current = ""
                break
            current = tok

    if current:
        if len(lines) < line_cap:
            lines.append(current)
        else:
            truncated = True

    if truncated and lines:
        last = lines[-1].rstrip(" ,;:-—–/&(.")
        while len(last) + 1 > limit and " " in last:
            last = last.rsplit(" ", 1)[0].rstrip(" ,;:-—–/&(.")

        # Never leave an unclosed `(` across wrapped lines
        lines[-1] = last
        while " ".join(lines).count("(") > " ".join(lines).count(")"):
            cur = lines[-1]
            if "(" in cur:
                open_idx = cur.rfind("(")
                prefix = cur[:open_idx].rstrip(" ,;:-—–/&·.")
                if prefix:
                    lines[-1] = prefix
                elif len(lines) > 1:
                    lines.pop()
                else:
                    lines[-1] = _strip_unclosed_parens(cur)
                    break
            elif len(lines) > 1:
                lines.pop()
            else:
                break

        last = lines[-1].rstrip(" ,;:-—–/&(.")
        if last:
            prefix_text = " ".join([*lines[:-1], last]).strip()
            remainder = cleaned[len(prefix_text) :].strip() if cleaned.startswith(prefix_text) else ""
            if remainder and re.fullmatch(r"\([^()]*\)", remainder):
                lines[-1] = last
            else:
                lines[-1] = f"{last}…"

    return lines[:line_cap] or [""]


def _svg_multiline_text(
    x: float,
    y: float,
    lines: list[str],
    *,
    line_height: float,
    font_family: str,
    font_size: float,
    fill: str,
    font_weight: str = "600",
    letter_spacing: str = "0em",
    anchor: str = "start",
    font_style: str = "normal",
) -> str:
    tspans = []
    for idx, line in enumerate(lines):
        dy = "0" if idx == 0 else f"{line_height:.1f}"
        tspans.append(f'<tspan x="{x:.1f}" dy="{dy}">{_esc(line)}</tspan>')
    style_attr = f' font-style="{font_style}"' if font_style != "normal" else ""
    ls_attr = f' letter-spacing="{letter_spacing}"' if letter_spacing != "0em" else ""
    return (
        f'<text x="{x:.1f}" y="{y:.1f}" text-anchor="{anchor}" '
        f'font-family="{_esc(font_family)}" font-size="{font_size:.1f}" '
        f'font-weight="{font_weight}"{style_attr}{ls_attr} fill="{fill}">'
        f"{''.join(tspans)}</text>"
    )


def _resolve_viewbox(aspect_ratio: str) -> tuple[int, int]:
    key = (aspect_ratio or "16:10").strip().lower()
    if key in ASPECT_VIEWBOX_MAP:
        return ASPECT_VIEWBOX_MAP[key]
    m_wh = re.match(r"^(\d{3,4})\s*[x×]\s*(\d{3,4})$", key)
    if m_wh:
        return max(400, min(2400, int(m_wh.group(1)))), max(300, min(2400, int(m_wh.group(2))))
    m_ratio = re.match(r"^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$", key)
    if m_ratio:
        rw = float(m_ratio.group(1))
        rh = float(m_ratio.group(2))
        if rw > 0 and rh > 0:
            w = 960
            h = max(400, min(1200, round(w * (rh / rw))))
            return w, h
    return (800, 500)


def _clean_prompt_to_headline(prompt: str, brand: BrandMaster) -> str:
    """Turn a user request prompt into crisp customer-facing display title copy."""
    text = re.sub(r"\s+", " ", (prompt or "").strip())
    # Strip prompt instruction lead-ins
    lead_re = re.compile(
        r"^(?:create|generate|design|render|build|make|draw|produce|craft)\s+"
        r"(?:an?\s+)?(?:clean\s+|minimal(?:ist)?\s+|editorial\s+|swiss\s+|branded\s+|high[- ]contrast\s+)?"
        r"(?:svg\s+|vector\s+)?(?:illustration|diagram|blueprint|infographic|social\s+card|card|banner|visual|graphic|artwork|cover|hero|lockup|chart|schematic|cross[- ]section)?\s*"
        r"(?:of|for|showing|depicting|about|highlighting|featuring)?\s*",
        re.IGNORECASE,
    )
    cleaned = lead_re.sub("", text).strip(" .,:;-—")
    # Strip explicit hex codes and technical prompt clauses if present
    cleaned = re.sub(r"#[0-9a-fA-F]{3,6}\b", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .,:;-—")
    if len(cleaned) < 6:
        cleaned = brand.identity.tagline or brand.identity.name
    # Capitalize cleanly while preserving lowercase `telli` rule
    if cleaned and not _is_telli_brand(brand) and cleaned[0].islower():
        cleaned = cleaned[0].upper() + cleaned[1:]
    words = cleaned.split()
    if len(words) > 10:
        cleaned = " ".join(words[:10]).rstrip(",;:-—")
    return cleaned


def _extract_domain(url: str | None) -> str:
    if not url:
        return ""
    try:
        host = urlparse(url).netloc or url
        return host.replace("www.", "").strip("/")
    except ValueError:
        return ""


# ---------------------------------------------------------------------------
# 3. Auto-Category Routing & Scene Planner (Gemini 4 Neon + Offline Engine)
# ---------------------------------------------------------------------------


def route_svg_category(
    brand: BrandMaster,
    prompt: str,
    requested: SvgCategory = "auto",
) -> ConcreteSvgCategory:
    """Intelligently route `category='auto'` from prompt intent + brand sector & archetype."""
    if requested != "auto":
        return requested

    p = (prompt or "").lower()

    if any(
        k in p
        for k in (
            "logo",
            "wordmark",
            "brand mark",
            "monogram",
            "lockup",
            "clearspace",
            "favicon",
            "identity specimen",
        )
    ):
        return "logo_lockup"

    if any(
        k in p
        for k in (
            "cross-section",
            "cross section",
            "cad",
            "blueprint",
            "shaft",
            "bearing housing",
            "bridge",
            "schematic",
            "elevation",
            "iso 2768",
            "iso 7200",
            "dwg",
            "7741",
            "tolerance",
            "corridor",
            "rolling stock",
            "viaduct",
            "cmm",
            "metrology",
            "cnc",
        )
    ):
        return "technical_blueprint"

    if any(
        k in p
        for k in (
            "social",
            "banner",
            "linkedin",
            "og image",
            "og-image",
            "share card",
            "announcement",
            "launch card",
            "newsletter header",
            "post card",
        )
    ):
        return "social_card"

    if any(
        k in p
        for k in (
            "metric",
            "kpi",
            "chart",
            "growth",
            "report",
            "comparison",
            "benchmark",
            "infographic",
            "roi",
            "quarterly",
            "stats",
            "throughput",
            "revenue",
            "impact numbers",
        )
    ):
        return "data_infographic"

    if any(
        k in p
        for k in (
            "architecture",
            "workflow",
            "pipeline",
            "diagram",
            "system",
            "platform",
            "integration",
            "orchestration",
            "process flow",
            "journey",
            "duo",
            "agent flow",
        )
    ):
        return "system_architecture"

    if any(
        k in p
        for k in (
            "landscape",
            "horizon",
            "editorial",
            "illustration",
            "cover",
            "hero",
            "artwork",
            "poster",
            "campaign",
            "lookbook",
            "runway",
            "scene",
        )
    ):
        return "editorial_illustration"

    # Brand-archetype intelligent default
    if is_editorial_modern_brand(brand) or is_retail_or_fashion_brand(brand):
        return "editorial_illustration"
    if (
        is_industrial_or_manufacturing_brand(brand)
        or is_transport_or_logistics_brand(brand)
        or _is_structural_or_architecture_brand(brand)
    ):
        return "technical_blueprint"
    return "system_architecture"


def _resolve_surface_theme(
    prompt: str,
    requested: Literal["auto", "light", "dark"],
) -> Literal["light", "dark"]:
    if requested in ("light", "dark"):
        return requested
    p = (prompt or "").lower()
    if any(k in p for k in ("dark mode", "dark theme", "dark background", "inverted", "night", "noir", "obsidian")):
        return "dark"
    return "light"


def _build_deterministic_scene_plan(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    prompt: str,
    category: ConcreteSvgCategory,
    surface_theme: Literal["light", "dark"],
) -> SvgScenePlan:
    """Build a deeply domain-grounded, prompt-aware `SvgScenePlan` offline with zero cross-brand leakage."""
    title = _clean_prompt_to_headline(prompt, brand)
    is_cnc = is_cnc_machining_brand(brand)
    raw_metrics = list(ctx.verified_metrics or [])
    if not is_cnc:
        # Guard against upstream sector-fallback CNC metrics leaking onto non-CNC industrial/robotics brands
        metrics = [
            m
            for m in raw_metrics
            if not (
                m.get("source") == "sector"
                and any(
                    tok in f"{m.get('value', '')} {m.get('label', '')}".lower()
                    for tok in ("cmm", "cnc", "0.01 mm", "42crmo4", "first-article")
                )
            )
        ]
    else:
        metrics = raw_metrics
    top_metric = metrics[0]["value"] if metrics else "99.9%"
    top_metric_label = (
        _recover_full_metric_label(brand, metrics[0]["label"])
        if metrics
        else f"{brand.identity.name} Standard"
    )

    # Subtitle grounded in brand identity / onboarding summary
    subtitle = (
        brand.identity.tagline
        or (brand.onboarding.summary if brand.onboarding and brand.onboarding.summary else "")
        or brand.identity.mission
        or f"{brand.identity.name} visual system"
    )
    subtitle = re.sub(r"\s+", " ", subtitle).strip()
    if len(subtitle) > 108:
        subtitle = " ".join(subtitle.split()[:15]).rstrip(",;:-—")

    # Domain-tailored nodes (3-4 rich stages/bars)
    nodes: list[dict[str, str]] = []
    if brand.identity.messaging_pillars:
        for idx, pillar in enumerate(brand.identity.messaging_pillars[:4], start=1):
            nodes.append(
                {
                    "label": _fit_svg_text(pillar.title, 56),
                    "metric": pillar.example_metric or (metrics[idx - 1]["value"] if idx <= len(metrics) else f"0{idx}"),
                    "detail": _fit_svg_text(
                        pillar.value_claim or (pillar.proof_points[0] if pillar.proof_points else ""),
                        180,
                    ),
                }
            )
    elif brand.identity.company_profile and brand.identity.company_profile.flagship_offerings:
        for idx, off in enumerate(brand.identity.company_profile.flagship_offerings[:4], start=1):
            nodes.append(
                {
                    "label": _fit_svg_text(off.name, 56),
                    "metric": off.drawing_or_sku or f"0{idx}",
                    "detail": _fit_svg_text(
                        off.key_specs[0] if off.key_specs else off.qa_standard,
                        180,
                    ),
                }
            )

    # Sector-specific fallback nodes when a brand JSON has minimal messaging_pillars (e.g. Zalando / DB / Kessler)
    if len(nodes) < 3:
        if is_retail_or_fashion_brand(brand):
            nodes = [
                {
                    "label": "Curated Assortment",
                    "metric": "25+ Markets",
                    "detail": "Fashion, footwear, accessories and beauty across Europe",
                },
                {
                    "label": "Editorial Discovery",
                    "metric": "4.8/5",
                    "detail": "Quality, lifestyle storytelling and personalized sizing",
                },
                {
                    "label": "Partner Platform",
                    "metric": "99.4%",
                    "detail": "Direct brand integration, fulfillment and transparent logistics",
                },
                {
                    "label": "Customer Delivery",
                    "metric": "Pan-EU",
                    "detail": "Seamless returns, real-time parcel tracking and care",
                },
            ]
        elif is_transport_or_logistics_brand(brand):
            nodes = [
                {
                    "label": "Corridor Planning",
                    "metric": "100% EU",
                    "detail": "Intermodal European rail and freight routing architecture",
                },
                {
                    "label": "Electric Traction",
                    "metric": "80% Less CO₂",
                    "detail": "Low-emission passenger and freight rail network operations",
                },
                {
                    "label": "Dispatch Telemetry",
                    "metric": "24/7",
                    "detail": "Live headway control, timetable integrity and station sync",
                },
                {
                    "label": "Terminal Handover",
                    "metric": "DIN / UIC",
                    "detail": "Verified intermodal freight transfer and passenger connections",
                },
            ]
        elif _is_structural_or_architecture_brand(brand):
            nodes = [
                {
                    "label": "Load Analysis",
                    "metric": "SIA 260",
                    "detail": "Structural load modeling and seismic verification",
                },
                {
                    "label": "Composite Span",
                    "metric": "Timber + RC",
                    "detail": "Engineered timber-concrete bridge girder cross-section",
                },
                {
                    "label": "Joint Detailing",
                    "metric": "EC5 / ISO",
                    "detail": "Shear connectors, bearing seats and durability detailing",
                },
                {
                    "label": "Site Verification",
                    "metric": "100% QA",
                    "detail": "Public infrastructure acceptance and lifecycle monitoring",
                },
            ]
        elif is_cnc:
            nodes = [
                {
                    "label": "CAD / DFM Review",
                    "metric": "ISO 2768-mK",
                    "detail": "Drawing tolerance verification and alloy heat traceability",
                },
                {
                    "label": "5-Axis CNC Machining",
                    "metric": top_metric,
                    "detail": "Turned and milled precision geometries in single clamping",
                },
                {
                    "label": "3D CMM Inspection",
                    "metric": "100% FAI",
                    "detail": "Calibrated coordinate metrology and roughness verification",
                },
                {
                    "label": "Series Dispatch",
                    "metric": "6 Weeks",
                    "detail": "Binding series schedule with full certificate package",
                },
            ]
        else:
            kws = brand.identity.keywords or ["Design System", "Operations", "Verification", "Delivery"]
            while len(nodes) < 4:
                idx = len(nodes)
                m_item = metrics[idx % len(metrics)] if metrics else {"value": f"0{idx + 1}", "label": "Verified"}
                kw = kws[idx % len(kws)]
                nodes.append(
                    {
                        "label": _fit_svg_text(kw, 38),
                        "metric": m_item["value"],
                        "detail": _fit_svg_text(_recover_full_metric_label(brand, m_item["label"]), 140),
                    }
                )

    kicker_map: dict[ConcreteSvgCategory, str] = {
        "editorial_illustration": f"{brand.identity.name.upper()} · VISUAL STORY",
        "technical_blueprint": (
            f"{brand.identity.name.upper()} · ENGINEERING BLUEPRINT"
            if (is_industrial_or_manufacturing_brand(brand) or _is_structural_or_architecture_brand(brand))
            else f"{brand.identity.name.upper()} · TECHNICAL SCHEMATIC"
        ),
        "system_architecture": f"{brand.identity.name.upper()} · SYSTEM ARCHITECTURE",
        "data_infographic": f"{brand.identity.name.upper()} · KEY PERFORMANCE METRICS",
        "social_card": f"{brand.identity.name.upper()} · FEATURED BRIEF",
        "logo_lockup": f"{brand.identity.name.upper()} · BRAND IDENTITY SYSTEM",
    }

    if _is_telli_brand(brand):
        kicker_map = {k: v.replace("TELLI", "telli") for k, v in kicker_map.items()}

    motif_map = {
        "editorial_illustration": (
            "warm_editorial_horizon"
            if is_editorial_modern_brand(brand)
            else "fashion_prism_runway"
            if is_retail_or_fashion_brand(brand)
            else "rail_viaduct_horizon"
            if is_transport_or_logistics_brand(brand)
            else "architectural_monolith"
        ),
        "technical_blueprint": (
            "cnc_assembly"
            if is_cnc
            else "rail_corridor"
            if is_transport_or_logistics_brand(brand)
            else "bridge_elevation"
            if _is_structural_or_architecture_brand(brand)
            else "platform_schematic"
        ),
        "system_architecture": "orthogonal_stage_pipeline",
        "data_infographic": "editorial_kpi_bars",
        "social_card": "asymmetric_editorial_split",
        "logo_lockup": "dual_surface_identity_grid",
    }

    return SvgScenePlan(
        category=category,
        title=title,
        subtitle=subtitle,
        kicker=kicker_map[category],
        accent_metric=top_metric,
        nodes=nodes[:4],
        callout_label=_fit_svg_text(top_metric_label, 56),
        visual_motif=motif_map[category],
        surface_theme=surface_theme,
    )


def plan_svg_scene(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    prompt: str,
    category: ConcreteSvgCategory,
    surface_theme: Literal["auto", "light", "dark"] = "auto",
    model_override: str | None = None,
) -> tuple[SvgScenePlan, str, str]:
    """Plan semantic SVG composition via Gemini 4 Neon when live, or smart deterministic planner offline."""
    from src.agents.gemini_client import generate_structured, is_gemini_configured

    resolved_theme = _resolve_surface_theme(prompt, surface_theme)
    fallback_plan = _build_deterministic_scene_plan(brand, ctx, prompt, category, resolved_theme)
    model_name = model_override or DEFAULT_SVG_PLANNER_MODEL

    if is_gemini_configured():
        avoid_colors_str = ", ".join(ctx.avoid_colors) or "none"
        avoid_fonts_str = ", ".join(ctx.avoid_fonts) or "none"
        metrics_str = "; ".join(f"{m['value']} ({m['label']})" for m in ctx.verified_metrics[:5])
        system_prompt = (
            f"You are the Neon SVG Studio art director for {brand.identity.name} ({brand.brand_id}). "
            f"Design a structured SvgScenePlan for category='{category}' and surface_theme='{resolved_theme}'. "
            f"Style archetype: {ctx.style_archetype}. Tone: {', '.join(ctx.voice_guardrails.get('tone_of_voice', []))}. "
            f"Verified brand metrics: {metrics_str}. "
            f"STRICT GUARDRAILS: Never include banned phrases ({', '.join(ctx.voice_guardrails.get('banned_phrases', [])[:8])}), "
            f"never mention rejected colors ({avoid_colors_str}) or rejected fonts ({avoid_fonts_str}), "
            f"keep title <= 8 crisp words, subtitle <= 14 words, and 3-4 concrete nodes each with keys 'label', 'metric', 'detail'."
        )
        user_prompt = (
            f"User request: {prompt}\n"
            f"Brand tagline: {brand.identity.tagline}\n"
            f"Brand summary: {brand.onboarding.summary if brand.onboarding else brand.identity.mission}\n"
            f"Output valid SvgScenePlan JSON with category='{category}' and surface_theme='{resolved_theme}'."
        )
        planned = generate_structured(
            model_name=model_name,
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            schema=SvgScenePlan,
            temperature=0.25,
        )
        if planned is not None:
            # Enforce locked category, theme, and non-empty nodes
            planned.category = category
            planned.surface_theme = resolved_theme
            if not planned.nodes or len(planned.nodes) < 3:
                planned.nodes = fallback_plan.nodes
            else:
                normalized_nodes: list[dict[str, str]] = []
                for idx, item in enumerate(planned.nodes[:4]):
                    normalized_nodes.append(
                        {
                            "label": _fit_svg_text(str(item.get("label") or f"Stage 0{idx + 1}"), 56),
                            "metric": _fit_svg_text(str(item.get("metric") or f"0{idx + 1}"), 24),
                            "detail": _fit_svg_text(str(item.get("detail") or ""), 180),
                        }
                    )
                planned.nodes = normalized_nodes
            return planned, model_name, "gemini_4_neon_planned"

    return fallback_plan, model_name, "deterministic_studio_svg"


# ---------------------------------------------------------------------------
# 4. Six Publication-Grade Flat-Vector Composition Renderers
# ---------------------------------------------------------------------------


def _svg_open(W: int, H: int, aria_label: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" '
        f'width="{W}" height="{H}" preserveAspectRatio="xMidYMid meet" '
        f'role="img" aria-label="{_esc(aria_label)}">'
    )


def _pick_contrasting_layer(
    base_hex: str,
    candidates: tuple[str, ...],
    *,
    min_ratio: float = 1.65,
) -> str:
    """Return the first palette candidate that visibly contrasts with `base_hex`, else the highest-contrast candidate."""
    base_norm = _norm_hex(base_hex)
    best_hex = ""
    best_ratio = 0.0
    for cand in candidates:
        if not cand or not cand.startswith("#"):
            continue
        norm = _norm_hex(cand)
        if norm == base_norm:
            continue
        try:
            ratio = wcag_contrast(norm, base_norm)
        except (ValueError, TypeError):
            continue
        if ratio >= min_ratio:
            return norm
        if ratio > best_ratio:
            best_ratio = ratio
            best_hex = norm
    return best_hex or ("#FFFFFF" if _is_dark_hex(base_norm) else "#1F2933")


def _render_editorial_illustration(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    pal: _SvgPalette,
    plan: SvgScenePlan,
    W: int,
    H: int,
    uid: str,
) -> str:
    """Painterly flat-vector landscape or geometric editorial composition using extended brand swatches."""
    is_dark = plan.surface_theme == "dark"
    bg = pal.dark_surface if is_dark else pal.canvas
    card_bg = pal.dark_card if is_dark else pal.surface
    fg_main = pal.on_dark if is_dark else pal.text_primary
    fg_muted = pal.dark_muted if is_dark else pal.text_secondary
    rule_col = pal.dark_border if is_dark else pal.border
    r = pal.radius_px
    scale = max(0.95, min(1.38, min(W / 800.0, H / 500.0)))
    pad = round(28 * scale)

    # Pick rich extended brand layers safely
    ext = list(pal.extended_swatches)

    def _pick_swatch(target_hex: str, fallback: str) -> str:
        if target_hex.upper() in ext:
            return target_hex.upper()
        return fallback

    layers: list[str] = []

    if is_retail_or_fashion_brand(brand):
        # Bold contemporary European editorial runway & prism composition (e.g. Zalando)
        stripe_w = round(W * 0.38)
        right_x = W - stripe_w
        panel_alt = pal.dark_card if is_dark else pal.surface
        panel_clip_id = f"edPanelClip-{uid}"
        prism_outer = _pick_contrasting_layer(
            pal.primary,
            (
                pal.dark_surface if not is_dark else pal.surface,
                pal.secondary,
                pal.surface,
                pal.canvas,
                pal.on_primary,
            ),
            min_ratio=2.2,
        )
        prism_inner = _pick_contrasting_layer(
            prism_outer,
            (pal.accent, pal.primary, pal.primary_tint, pal.on_primary),
            min_ratio=1.8,
        )
        panel_grid = _pick_contrasting_layer(
            pal.primary,
            (pal.on_primary, pal.accent, pal.primary_tint, pal.on_dark),
            min_ratio=2.4,
        )
        med_bg = _pick_contrasting_layer(
            pal.primary,
            (pal.canvas if not is_dark else pal.dark_surface, pal.surface, pal.on_primary),
            min_ratio=3.0,
        )
        med_mark_fill = _pick_contrasting_layer(
            med_bg,
            (pal.primary, pal.text_primary, pal.on_dark),
            min_ratio=4.5,
        )
        med_r = round(min(stripe_w, H) * 0.14)
        med_cx = right_x + round(stripe_w * 0.72)
        med_cy = round(H * 0.20)
        mark_sz = round(med_r * 1.12)
        layers.extend(
            [
                "  <defs>",
                f'    <clipPath id="{panel_clip_id}"><rect x="{right_x}" y="0" width="{stripe_w}" height="{H}" /></clipPath>',
                "  </defs>",
                f'  <rect width="{W}" height="{H}" fill="{bg}" />',
                f'  <rect x="{right_x}" y="0" width="{stripe_w}" height="{H}" fill="{pal.primary}" />',
                f'  <rect x="{right_x - round(W * 0.08)}" y="0" width="{round(W * 0.08)}" height="{H}" fill="{panel_alt}" />',
                f'  <g clip-path="url(#{panel_clip_id})">',
                # Subtle editorial hairline grid & orbital ring strictly clipped to the right panel
                f'    <line x1="{right_x + round(stripe_w * 0.33)}" y1="0" x2="{right_x + round(stripe_w * 0.33)}" y2="{H}" stroke="{panel_grid}" stroke-width="1" stroke-opacity="0.20" />',
                f'    <line x1="{right_x + round(stripe_w * 0.67)}" y1="0" x2="{right_x + round(stripe_w * 0.67)}" y2="{H}" stroke="{panel_grid}" stroke-width="1" stroke-opacity="0.20" />',
                f'    <line x1="{right_x}" y1="{round(H * 0.50)}" x2="{W}" y2="{round(H * 0.50)}" stroke="{panel_grid}" stroke-width="1" stroke-opacity="0.20" />',
                f'    <circle cx="{right_x + round(stripe_w * 0.52)}" cy="{round(H * 0.52)}" r="{round(stripe_w * 0.44)}" fill="none" stroke="{panel_grid}" stroke-width="1.3" stroke-opacity="0.34" />',
                # Geometric sculptural fashion plinth & prism lines (guaranteed high contrast)
                (
                    f'    <polygon points="{right_x + round(stripe_w * 0.12)},{round(H * 0.16)} '
                    f'{W - round(pad * 0.7)},{round(H * 0.42)} {right_x + round(stripe_w * 0.12)},{round(H * 0.86)}" '
                    f'fill="{prism_outer}" />'
                ),
                (
                    f'    <polygon points="{right_x + round(stripe_w * 0.28)},{round(H * 0.32)} '
                    f'{W - round(pad * 1.4)},{round(H * 0.48)} {right_x + round(stripe_w * 0.28)},{round(H * 0.72)}" '
                    f'fill="{prism_inner}" />'
                ),
                # Monogram emblem medallion in upper-right panel corner
                f'    <circle cx="{med_cx}" cy="{med_cy}" r="{med_r}" fill="{med_bg}" stroke="{panel_grid}" stroke-width="1.4" />',
                f"    {inline_brand_mark_group(brand, med_mark_fill, med_cx - mark_sz / 2, med_cy - mark_sz / 2, mark_sz, accent_color=pal.accent, surface_bg=med_bg)}",
                "  </g>",
                (
                    f'  <line x1="{pad}" y1="{round(H * 0.84)}" x2="{right_x - pad}" y2="{round(H * 0.84)}" '
                    f'stroke="{fg_main}" stroke-width="2" />'
                ),
            ]
        )
        # Editorial headline directly on crisp studio cyclorama (left 54%)
        left_zone_w = max(180, (right_x - round(W * 0.08)) - pad - round(14 * scale))
        mark_fill = pal.primary
        layers.append(
            f"  {inline_brand_mark_group(brand, mark_fill, pad, pad, round(30 * scale), accent_color=pal.accent, surface_bg=bg)}"
        )
        brand_lbl = _fit_svg_text(
            brand.identity.name,
            _max_chars_for_width(left_zone_w - round(40 * scale), 15 * scale, bold=True),
        )
        layers.append(
            f'  <text x="{pad + round(40 * scale)}" y="{pad + round(21 * scale)}" '
            f'font-family="{_esc(pal.font_heading)}" font-size="{round(15 * scale)}" font-weight="700" '
            f'fill="{fg_main}">{_esc(brand_lbl)}</text>'
        )
        kicker_lbl = _fit_svg_text(
            plan.kicker,
            _max_chars_for_width(left_zone_w, 10.5 * scale, mono=True, tracked=True),
        )
        layers.append(
            f'  <text x="{pad}" y="{round(H * 0.30)}" font-family="{_esc(pal.font_mono)}" '
            f'font-size="{round(10.5 * scale)}" font-weight="700" letter-spacing="0.12em" '
            f'fill="{fg_muted}">{_esc(kicker_lbl)}</text>'
        )
        head_max_c = _max_chars_for_width(left_zone_w, 29 * scale, bold=True)
        head_lines = _wrap_svg_text(plan.title, max_chars=head_max_c, max_lines=3)
        head_lh = round(34 * scale)
        layers.append(
            "  "
            + _svg_multiline_text(
                pad,
                round(H * 0.40),
                head_lines,
                line_height=head_lh,
                font_family=pal.font_heading,
                font_size=round(29 * scale),
                fill=fg_main,
                font_weight="700",
                letter_spacing="-0.02em",
            )
        )
        sub_y = round(H * 0.40) + len(head_lines) * head_lh + round(10 * scale)
        sub_lh = round(19 * scale)
        avail_sub_h = round(H * 0.84) - sub_y - round(10 * scale)
        sub_max_lines = max(1, min(2, int(avail_sub_h / max(1, sub_lh))))
        sub_lines = _wrap_svg_text(
            plan.subtitle,
            max_chars=_max_chars_for_width(left_zone_w, 13.5 * scale),
            max_lines=sub_max_lines,
        )
        if avail_sub_h >= sub_lh:
            layers.append(
                "  "
                + _svg_multiline_text(
                    pad,
                    sub_y,
                    sub_lines,
                    line_height=sub_lh,
                    font_family=pal.font_body,
                    font_size=round(13.5 * scale),
                    fill=fg_muted,
                    font_weight="400",
                )
            )
        # Proof badge (strictly accessible ink on canvas)
        badge_y = round(H * 0.87)
        proof_line = _fit_svg_text(
            f"{plan.accent_metric}  ·  {plan.callout_label}",
            _max_chars_for_width(left_zone_w, 11.5 * scale, mono=True),
        )
        layers.append(
            f'  <text x="{pad}" y="{badge_y + round(14 * scale)}" font-family="{_esc(pal.font_mono)}" '
            f'font-size="{round(11.5 * scale)}" font-weight="700" fill="{fg_main}">'
            f'{_esc(proof_line)}</text>'
        )
    elif is_transport_or_logistics_brand(brand):
        layers.append(f'  <rect width="{W}" height="{H}" fill="{bg}" />')
        # Architectural European rail horizon & viaduct (e.g. Deutsche Bahn)
        sky_band = pal.dark_card if is_dark else pal.surface
        hill_col = pal.secondary if pal.secondary != pal.primary else pal.border
        horizon_y = round(H * 0.64)
        layers.extend(
            [
                f'  <rect x="0" y="0" width="{W}" height="{horizon_y}" fill="{sky_band}" />',
                # Stepped European hills in DB secondary green / muted tone
                (
                    f'  <path d="M0 {horizon_y} L0 {round(H * 0.50)} Q {round(W * 0.28)} {round(H * 0.40)} '
                    f'{round(W * 0.56)} {round(H * 0.52)} T {W} {round(H * 0.46)} L {W} {horizon_y} Z" '
                    f'fill="{hill_col}" fill-opacity="0.28" />'
                ),
                # Architectural viaduct deck & clean rhythmic arches
                f'  <rect x="0" y="{horizon_y - 10}" width="{W}" height="14" fill="{pal.text_primary if not is_dark else pal.on_dark}" />',
                f'  <rect x="0" y="{horizon_y + 4}" width="{W}" height="{H - horizon_y}" fill="{bg}" />',
            ]
        )
        arch_count = 6
        arch_span = W / arch_count
        for i in range(arch_count):
            px = round(i * arch_span)
            layers.append(
                f'  <rect x="{px + round(arch_span * 0.44)}" y="{horizon_y + 4}" '
                f'width="{max(10, round(arch_span * 0.12))}" height="{round(H * 0.18)}" '
                f'fill="{rule_col}" />'
            )
        # Sleek flat-vector high-speed train consist crossing the viaduct
        tx = round(W * 0.38)
        tw = round(W * 0.56)
        ty = horizon_y - round(34 * scale)
        th = round(24 * scale)
        train_body = pal.surface if not is_dark else pal.on_dark
        layers.extend(
            [
                (
                    f'  <path d="M {tx} {ty + th} L {tx + round(26 * scale)} {ty} L {tx + tw} {ty} L {tx + tw} {ty + th} Z" '
                    f'fill="{train_body}" stroke="{pal.text_primary if not is_dark else pal.dark_border}" stroke-width="1.5" />'
                ),
                # Signature red rail stripe
                (
                    f'  <rect x="{tx + round(10 * scale)}" y="{ty + round(th * 0.62)}" '
                    f'width="{tw - round(10 * scale)}" height="{max(4, round(th * 0.22))}" fill="{pal.primary}" />'
                ),
                # Cabin window ribbon
                (
                    f'  <rect x="{tx + round(32 * scale)}" y="{ty + round(th * 0.22)}" '
                    f'width="{tw - round(52 * scale)}" height="{max(4, round(th * 0.24))}" fill="{pal.dark_surface}" />'
                ),
            ]
        )
        # Crisp floating civic editorial plate on left
        plate_w = round(W * 0.50)
        plate_h = round(H * 0.44)
        plate_y = pad
        plate_inner_w = max(140, plate_w - 36)
        rail_kicker = _fit_svg_text(
            plan.kicker,
            _max_chars_for_width(plate_inner_w - round(36 * scale), 10 * scale, mono=True, tracked=True),
        )
        layers.extend(
            [
                (
                    f'  <rect x="{pad}" y="{plate_y}" width="{plate_w}" height="{plate_h}" rx="{r}" '
                    f'fill="{card_bg}" stroke="{rule_col}" stroke-width="1.2" />'
                ),
                f'  <rect x="{pad}" y="{plate_y}" width="{plate_w}" height="4" fill="{pal.primary}" />',
                f"  {inline_brand_mark_group(brand, pal.primary, pad + 18, plate_y + 18, round(28 * scale), accent_color=pal.accent, surface_bg=card_bg)}",
                (
                    f'  <text x="{pad + 18 + round(36 * scale)}" y="{plate_y + 18 + round(19 * scale)}" '
                    f'font-family="{_esc(pal.font_mono)}" font-size="{round(10 * scale)}" font-weight="700" '
                    f'letter-spacing="0.09em" fill="{fg_muted}">{_esc(rail_kicker)}</text>'
                ),
            ]
        )
        head_lines = _wrap_svg_text(
            plan.title,
            max_chars=_max_chars_for_width(plate_inner_w, 22 * scale, bold=True),
            max_lines=2,
        )
        head_lh = round(27 * scale)
        layers.append(
            "  "
            + _svg_multiline_text(
                pad + 18,
                plate_y + round(74 * scale),
                head_lines,
                line_height=head_lh,
                font_family=pal.font_heading,
                font_size=round(22 * scale),
                fill=fg_main,
                font_weight="700",
                letter_spacing="-0.02em",
            )
        )
        sub_y = plate_y + round(74 * scale) + len(head_lines) * head_lh + round(6 * scale)
        sub_lh = round(17 * scale)
        avail_sub_h = (plate_y + plate_h - round(12 * scale)) - sub_y
        if avail_sub_h >= sub_lh:
            sub_lines = _wrap_svg_text(
                plan.subtitle,
                max_chars=_max_chars_for_width(plate_inner_w, 12 * scale),
                max_lines=max(1, min(2, int(avail_sub_h / max(1, sub_lh)))),
            )
            layers.append(
                "  "
                + _svg_multiline_text(
                    pad + 18,
                    sub_y,
                    sub_lines,
                    line_height=sub_lh,
                    font_family=pal.font_body,
                    font_size=round(12 * scale),
                    fill=fg_muted,
                    font_weight="400",
                )
            )
        # Bottom metric bar
        pill_w = round(145 * scale)
        rail_metric = _fit_svg_text(
            plan.accent_metric,
            _max_chars_for_width(pill_w - round(16 * scale), 11.5 * scale, mono=True),
        )
        rail_callout = _fit_svg_text(
            plan.callout_label,
            _max_chars_for_width(W - pad - (pad + round(160 * scale)), 12 * scale),
        )
        layers.extend(
            [
                (
                    f'  <rect x="{pad}" y="{H - pad - round(34 * scale)}" width="{pill_w}" '
                    f'height="{round(30 * scale)}" rx="{r}" fill="{pal.primary}" />'
                ),
                (
                    f'  <text x="{pad + round(72.5 * scale)}" y="{H - pad - round(15 * scale)}" text-anchor="middle" '
                    f'font-family="{_esc(pal.font_mono)}" font-size="{round(11.5 * scale)}" font-weight="700" '
                    f'fill="{pal.on_primary}">{_esc(rail_metric)}</text>'
                ),
                (
                    f'  <text x="{pad + round(160 * scale)}" y="{H - pad - round(15 * scale)}" '
                    f'font-family="{_esc(pal.font_body)}" font-size="{round(12 * scale)}" fill="{fg_muted}">'
                    f'{_esc(rail_callout)}</text>'
                ),
            ]
        )
    else:
        # Layered painterly flat-vector horizon + crisp right-hand focal architectural/emblem stage
        wide = (W / H) >= 1.25
        plate_w = round(W * (0.54 if wide else 0.78))
        plate_h = round(H * (0.58 if wide else 0.44))
        plate_x = pad
        plate_y = pad
        stage_gap = round(18 * scale)
        stage_x = plate_x + plate_w + stage_gap
        stage_y = plate_y
        stage_w = max(120, W - stage_x - pad)
        stage_h = plate_h

        canvas_clip_id = f"edCanvasClip-{uid}"
        stage_clip_id = f"edStageClip-{uid}"

        sky_band_1 = pal.dark_card if is_dark else pal.background
        sky_band_2 = pal.primary_tint if not is_dark else pal.dark_border
        warm_band = _pick_swatch("#FF926D", pal.accent_tint)
        meadow_col = _pick_swatch("#304F2E", pal.secondary)
        sun_col = _pick_contrasting_layer(
            sky_band_1,
            (pal.accent, pal.secondary, pal.primary_tint, pal.on_dark),
            min_ratio=1.6,
        )
        horizon_col = (
            _pick_contrasting_layer(
                bg,
                (pal.dark_card, pal.secondary, pal.primary, pal.dark_border),
                min_ratio=1.3,
            )
            if is_dark
            else pal.dark_surface
        )
        hill_mid = _pick_contrasting_layer(
            horizon_col,
            (meadow_col, pal.secondary, pal.accent, pal.primary_tint),
            min_ratio=1.3,
        )
        ring_stroke = _pick_contrasting_layer(
            sky_band_1,
            (pal.primary_ink_on_dark if is_dark else pal.primary, pal.accent, pal.on_dark if is_dark else pal.text_primary),
            min_ratio=2.2,
        )

        defs_lines = [
            "  <defs>",
            f'    <clipPath id="{canvas_clip_id}"><rect x="0" y="0" width="{W}" height="{H}" /></clipPath>',
        ]
        if wide:
            defs_lines.append(
                f'    <clipPath id="{stage_clip_id}"><rect x="{stage_x}" y="{stage_y}" width="{stage_w}" height="{stage_h}" rx="{r}" /></clipPath>'
            )
        defs_lines.append("  </defs>")
        layers.extend(defs_lines)
        layers.append(f'  <rect width="{W}" height="{H}" fill="{bg}" />')

        # Clipped full-bleed flat horizon contours (zero gradients)
        layers.extend(
            [
                f'  <g clip-path="url(#{canvas_clip_id})">',
                f'    <rect x="0" y="0" width="{W}" height="{round(H * 0.58)}" fill="{sky_band_1}" />',
                f'    <rect x="0" y="{round(H * 0.24)}" width="{W}" height="{round(H * 0.16)}" fill="{sky_band_2}" fill-opacity="0.55" />',
                f'    <rect x="0" y="{round(H * 0.40)}" width="{W}" height="{round(H * 0.18)}" fill="{warm_band}" fill-opacity="0.42" />',
                (
                    f'    <path d="M0 {round(H * 0.64)} Q {round(W * 0.24)} {round(H * 0.52)} {round(W * 0.52)} {round(H * 0.61)} '
                    f'T {W} {round(H * 0.56)} L {W} {H} L 0 {H} Z" fill="{pal.primary}" fill-opacity="0.22" />'
                ),
                (
                    f'    <path d="M0 {round(H * 0.72)} Q {round(W * 0.34)} {round(H * 0.61)} {round(W * 0.68)} {round(H * 0.69)} '
                    f'T {W} {round(H * 0.64)} L {W} {H} L 0 {H} Z" fill="{hill_mid}" fill-opacity="0.72" />'
                ),
                (
                    f'    <path d="M0 {round(H * 0.81)} Q {round(W * 0.38)} {round(H * 0.75)} {round(W * 0.74)} {round(H * 0.80)} '
                    f'T {W} {round(H * 0.76)} L {W} {H} L 0 {H} Z" fill="{horizon_col}" />'
                ),
            ]
        )
        if not wide:
            # Square/vertical aspect: crisp sun + orbital emblem centered cleanly in lower-right horizon zone
            sun_cx = round(W * 0.72)
            sun_cy = round(H * 0.64)
            sun_r = round(min(W, H) * 0.11)
            layers.extend(
                [
                    f'    <circle cx="{sun_cx}" cy="{sun_cy}" r="{sun_r}" fill="{sun_col}" />',
                    f'    <circle cx="{sun_cx}" cy="{sun_cy}" r="{round(sun_r * 1.48)}" fill="none" stroke="{ring_stroke}" stroke-width="1.5" stroke-opacity="0.45" />',
                    f'    <circle cx="{sun_cx}" cy="{sun_cy}" r="{round(sun_r * 1.95)}" fill="none" stroke="{ring_stroke}" stroke-width="1.2" stroke-opacity="0.26" />',
                ]
            )
        layers.append("  </g>")

        if wide:
            # Intentional, high-contrast right-hand focal stage clipped strictly to its panel
            stage_base = pal.primary if not is_dark else pal.dark_card
            stage_sec = _pick_contrasting_layer(
                stage_base,
                (pal.secondary, pal.dark_card, pal.primary_tint, pal.surface),
                min_ratio=1.45,
            )
            stage_acc = _pick_contrasting_layer(
                stage_base,
                (pal.accent, pal.accent_tint, pal.primary_tint, pal.on_primary),
                min_ratio=1.65,
            )
            stage_ring = _pick_contrasting_layer(
                stage_base,
                (pal.accent, pal.on_primary, pal.primary_tint, pal.on_dark),
                min_ratio=2.4,
            )
            stage_grid = pal.on_primary if not is_dark else pal.on_dark
            med_bg = _pick_contrasting_layer(
                stage_base,
                (pal.canvas if not is_dark else pal.dark_surface, pal.surface, pal.on_primary),
                min_ratio=3.0,
            )
            med_mark_fill = (
                pal.text_primary
                if _is_telli_brand(brand) and wcag_contrast(pal.text_primary, med_bg) >= 4.5
                else _pick_contrasting_layer(med_bg, (pal.primary, pal.text_primary, pal.on_dark), min_ratio=4.5)
            )
            scx = stage_x + stage_w / 2.0
            scy = stage_y + stage_h * 0.45
            s_rad = min(stage_w, stage_h) * 0.30
            med_r = s_rad * 0.62
            mark_sz = med_r * 1.18
            bar_y = stage_y + stage_h - round(34 * scale)
            sw_h = round(10 * scale)
            sw_w = round(24 * scale)
            stage_metric = _fit_svg_text(plan.accent_metric, 14)
            stage_metric_ink = _pick_contrasting_layer(
                stage_sec,
                (pal.on_primary, pal.on_dark, pal.canvas, pal.text_primary),
                min_ratio=4.5,
            )

            layers.extend(
                [
                    f'  <rect x="{stage_x}" y="{stage_y}" width="{stage_w}" height="{stage_h}" rx="{r}" fill="{stage_base}" />',
                    f'  <g clip-path="url(#{stage_clip_id})">',
                    # Layered flat secondary architectural plane & warm accent quarter-disc
                    (
                        f'    <polygon points="{stage_x},{stage_y + round(stage_h * 0.66)} '
                        f'{stage_x + stage_w},{stage_y + round(stage_h * 0.48)} '
                        f'{stage_x + stage_w},{stage_y + stage_h} {stage_x},{stage_y + stage_h}" '
                        f'fill="{stage_sec}" fill-opacity="0.88" />'
                    ),
                    (
                        f'    <circle cx="{stage_x + stage_w - round(12 * scale)}" cy="{stage_y + round(16 * scale)}" '
                        f'r="{round(s_rad * 0.92)}" fill="{stage_acc}" fill-opacity="0.92" />'
                    ),
                    # Subtle 3x3 hairline architectural grid
                    f'    <line x1="{stage_x + round(stage_w * 0.33)}" y1="{stage_y}" x2="{stage_x + round(stage_w * 0.33)}" y2="{stage_y + stage_h}" stroke="{stage_grid}" stroke-width="1" stroke-opacity="0.16" />',
                    f'    <line x1="{stage_x + round(stage_w * 0.67)}" y1="{stage_y}" x2="{stage_x + round(stage_w * 0.67)}" y2="{stage_y + stage_h}" stroke="{stage_grid}" stroke-width="1" stroke-opacity="0.16" />',
                    f'    <line x1="{stage_x}" y1="{scy:.1f}" x2="{stage_x + stage_w}" y2="{scy:.1f}" stroke="{stage_grid}" stroke-width="1" stroke-opacity="0.16" />',
                    # Concentric orbital rings + compass ticks
                    f'    <circle cx="{scx:.1f}" cy="{scy:.1f}" r="{s_rad * 1.24:.1f}" fill="none" stroke="{stage_ring}" stroke-width="1.2" stroke-opacity="0.46" />',
                    f'    <circle cx="{scx:.1f}" cy="{scy:.1f}" r="{s_rad * 0.92:.1f}" fill="none" stroke="{stage_ring}" stroke-width="1.5" stroke-opacity="0.78" />',
                    f'    <line x1="{scx:.1f}" y1="{scy - s_rad * 1.38:.1f}" x2="{scx:.1f}" y2="{scy - s_rad * 1.06:.1f}" stroke="{stage_ring}" stroke-width="1.4" stroke-opacity="0.72" />',
                    f'    <line x1="{scx:.1f}" y1="{scy + s_rad * 1.06:.1f}" x2="{scx:.1f}" y2="{scy + s_rad * 1.38:.1f}" stroke="{stage_ring}" stroke-width="1.4" stroke-opacity="0.72" />',
                    # High-contrast centerpiece emblem medallion
                    f'    <circle cx="{scx:.1f}" cy="{scy:.1f}" r="{med_r:.1f}" fill="{med_bg}" stroke="{stage_acc}" stroke-width="1.8" />',
                    f"    {inline_brand_mark_group(brand, med_mark_fill, scx - mark_sz / 2, scy - mark_sz / 2, mark_sz, accent_color=pal.accent, surface_bg=med_bg)}",
                    # Compact 3-swatch brand palette bar + verified metric token along panel footer
                    f'    <line x1="{stage_x + round(16 * scale)}" y1="{bar_y - round(10 * scale)}" x2="{stage_x + stage_w - round(16 * scale)}" y2="{bar_y - round(10 * scale)}" stroke="{stage_grid}" stroke-width="1" stroke-opacity="0.24" />',
                    f'    <rect x="{stage_x + round(16 * scale)}" y="{bar_y}" width="{sw_w}" height="{sw_h}" rx="{min(3, r)}" fill="{pal.primary}" stroke="{stage_grid}" stroke-width="0.8" stroke-opacity="0.55" />',
                    f'    <rect x="{stage_x + round(16 * scale) + sw_w + 6}" y="{bar_y}" width="{sw_w}" height="{sw_h}" rx="{min(3, r)}" fill="{stage_sec}" stroke="{stage_grid}" stroke-width="0.8" stroke-opacity="0.55" />',
                    f'    <rect x="{stage_x + round(16 * scale) + (sw_w + 6) * 2}" y="{bar_y}" width="{sw_w}" height="{sw_h}" rx="{min(3, r)}" fill="{stage_acc}" />',
                    (
                        f'    <text x="{stage_x + stage_w - round(16 * scale)}" y="{bar_y + sw_h - 1}" text-anchor="end" '
                        f'font-family="{_esc(pal.font_mono)}" font-size="{round(10 * scale)}" font-weight="700" '
                        f'fill="{stage_metric_ink}">{_esc(stage_metric)}</text>'
                    ),
                    "  </g>",
                    f'  <rect x="{stage_x}" y="{stage_y}" width="{stage_w}" height="{stage_h}" rx="{r}" fill="none" stroke="{rule_col}" stroke-width="1.2" />',
                ]
            )

        # Floating editorial gallery card (left-aligned) with real brand mark & title
        plate_inner_w = max(160, plate_w - round(44 * scale))
        mark_fill = pal.on_dark if is_dark else (pal.text_primary if _is_telli_brand(brand) else pal.primary)
        ed_brand_name = _fit_svg_text(
            brand.identity.name,
            _max_chars_for_width(plate_w - round(80 * scale), 17 * scale, bold=True),
        )
        ed_kicker = _fit_svg_text(
            plan.kicker,
            _max_chars_for_width(plate_inner_w, 9.5 * scale, mono=True, tracked=True),
        )

        layers.extend(
            [
                (
                    f'  <rect x="{plate_x}" y="{plate_y}" width="{plate_w}" height="{plate_h}" rx="{r}" '
                    f'fill="{card_bg}" stroke="{rule_col}" stroke-width="1.2" />'
                ),
                f"  {inline_brand_mark_group(brand, mark_fill, plate_x + round(22 * scale), plate_y + round(20 * scale), round(28 * scale), accent_color=pal.accent, surface_bg=card_bg)}",
                (
                    f'  <text x="{plate_x + round(58 * scale)}" y="{plate_y + round(39 * scale)}" '
                    f'font-family="{_esc(pal.font_editorial if _is_telli_brand(brand) else pal.font_heading)}" '
                    f'font-size="{round(17 * scale)}" font-weight="600" fill="{fg_main}">{_esc(ed_brand_name)}</text>'
                ),
                (
                    f'  <line x1="{plate_x + round(22 * scale)}" y1="{plate_y + round(58 * scale)}" '
                    f'x2="{plate_x + plate_w - round(22 * scale)}" y2="{plate_y + round(58 * scale)}" '
                    f'stroke="{rule_col}" stroke-width="1" />'
                ),
                (
                    f'  <text x="{plate_x + round(22 * scale)}" y="{plate_y + round(80 * scale)}" '
                    f'font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" font-weight="700" '
                    f'letter-spacing="0.1em" fill="{pal.primary_ink_on_dark if is_dark else pal.primary_ink_on_light}">'
                    f'{_esc(ed_kicker)}</text>'
                ),
            ]
        )

        head_lh = round(28 * scale)
        head_lines = _wrap_svg_text(
            plan.title,
            max_chars=_max_chars_for_width(plate_inner_w, 23 * scale, bold=True),
            max_lines=3,
        )
        head_font = pal.font_heading
        layers.append(
            "  "
            + _svg_multiline_text(
                plate_x + round(22 * scale),
                plate_y + round(112 * scale),
                head_lines,
                line_height=head_lh,
                font_family=head_font,
                font_size=round(23 * scale),
                fill=fg_main,
                font_weight="600",
                letter_spacing="-0.02em",
            )
        )
        sub_y = plate_y + round(112 * scale) + len(head_lines) * head_lh + round(8 * scale)
        sub_lh = round(18 * scale)
        avail_sub_h = (plate_y + plate_h - round(14 * scale)) - sub_y
        if avail_sub_h >= sub_lh:
            sub_font = pal.font_editorial if is_editorial_modern_brand(brand) else pal.font_body
            sub_lines = _wrap_svg_text(
                plan.subtitle,
                max_chars=_max_chars_for_width(plate_inner_w, 13 * scale),
                max_lines=max(1, min(2, int(avail_sub_h / max(1, sub_lh)))),
            )
            layers.append(
                "  "
                + _svg_multiline_text(
                    plate_x + round(22 * scale),
                    sub_y,
                    sub_lines,
                    line_height=sub_lh,
                    font_family=sub_font,
                    font_size=round(13 * scale),
                    fill=fg_muted,
                    font_weight="400",
                )
            )

        # Crisp proof stat anchored on horizon footer strip with guaranteed WCAG AA contrast
        foot_y = H - pad - round(6 * scale)
        horizon_ink = (
            pal.on_dark
            if wcag_contrast(pal.on_dark, horizon_col) >= 4.5
            else _norm_hex(best_contrast_text(horizon_col, brand, min_ratio=4.5))
        )
        pill_w = round(132 * scale)
        foot_metric = _fit_svg_text(
            plan.accent_metric,
            _max_chars_for_width(pill_w - round(16 * scale), 11 * scale, mono=True),
        )
        foot_callout = _fit_svg_text(
            plan.callout_label,
            _max_chars_for_width(W - pad - (pad + pill_w + round(14 * scale)), 12 * scale),
        )
        layers.extend(
            [
                (
                    f'  <rect x="{pad}" y="{foot_y - round(24 * scale)}" width="{pill_w}" '
                    f'height="{round(28 * scale)}" rx="{min(8, r)}" fill="{pal.accent}" />'
                ),
                (
                    f'  <text x="{pad + pill_w / 2:.1f}" y="{foot_y - round(6 * scale)}" text-anchor="middle" '
                    f'font-family="{_esc(pal.font_mono)}" font-size="{round(11 * scale)}" font-weight="700" '
                    f'fill="{pal.on_accent}">{_esc(foot_metric)}</text>'
                ),
                (
                    f'  <text x="{pad + pill_w + round(14 * scale)}" y="{foot_y - round(6 * scale)}" '
                    f'font-family="{_esc(pal.font_body)}" font-size="{round(12 * scale)}" fill="{horizon_ink}">'
                    f'{_esc(foot_callout)}</text>'
                ),
            ]
        )

    return _svg_open(W, H, f"{brand.identity.name} — {plan.title}") + "\n" + "\n".join(layers) + "\n</svg>\n"


def _render_technical_blueprint(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    pal: _SvgPalette,
    plan: SvgScenePlan,
    W: int,
    H: int,
    uid: str,
) -> str:
    """Parametric ISO technical engineering drawing adapted to brand sector and user prompt."""
    is_dark = plan.surface_theme == "dark"
    bg = pal.dark_surface if is_dark else pal.background
    panel_bg = pal.dark_card if is_dark else pal.surface
    fg_main = pal.on_dark if is_dark else pal.text_primary
    fg_muted = pal.dark_muted if is_dark else pal.text_secondary
    line_primary = pal.primary_ink_on_dark if is_dark else pal.primary
    rule_col = pal.dark_border if is_dark else pal.border
    scale = max(0.95, min(1.38, min(W / 800.0, H / 500.0)))
    m = round(16 * scale)
    hdr_h = round(42 * scale)
    tb_h = round(96 * scale)
    draw_top = m + hdr_h
    draw_bot = H - m - tb_h
    draw_h = draw_bot - draw_top
    draw_w = W - 2 * m
    cy = draw_top + round(draw_h * 0.50)

    hatch_id = f"isoHatch-{uid}"
    parts: list[str] = [
        "  <defs>",
        f'    <pattern id="{hatch_id}" width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">',
        f'      <line x1="0" y1="0" x2="0" y2="8" stroke="{fg_muted}" stroke-width="1" stroke-opacity="0.48" />',
        "    </pattern>",
        "  </defs>",
        f'  <rect width="{W}" height="{H}" fill="{bg}" />',
        f'  <rect x="{m}" y="{m}" width="{draw_w}" height="{H - 2 * m}" fill="none" stroke="{rule_col}" stroke-width="1.5" />',
        f'  <line x1="{m}" y1="{draw_top}" x2="{W - m}" y2="{draw_top}" stroke="{rule_col}" stroke-width="1" />',
    ]

    # Determine engineering domain & right-side document reference first so top bar uses its full real width
    is_cnc = is_cnc_machining_brand(brand)
    is_rail = is_transport_or_logistics_brand(brand)
    is_struct = _is_structural_or_architecture_brand(brand)
    offerings = (
        brand.identity.company_profile.flagship_offerings
        if (brand.identity.company_profile and brand.identity.company_profile.flagship_offerings)
        else []
    )
    if is_cnc:
        right_ref = offerings[0].drawing_or_sku if offerings and offerings[0].drawing_or_sku else "ISO 2768-mK · REV B"
    elif is_rail:
        right_ref = "UIC CORRIDOR · REV 2026"
    elif is_struct:
        right_ref = "SIA 260 / EC5 · ELEVATION 1:100"
    else:
        right_ref = (
            offerings[0].drawing_or_sku
            if offerings and offerings[0].drawing_or_sku
            else "SCHEMATIC · SPEC REV 2.0"
        )

    # Header with real brand mark & dynamic document reference (full width between mark and right_ref)
    mark_fill = pal.on_dark if is_dark else (pal.text_primary if _is_telli_brand(brand) else pal.primary)
    parts.append(
        f"  {inline_brand_mark_group(brand, mark_fill, m + round(14 * scale), m + round(9 * scale), round(24 * scale), accent_color=pal.accent, surface_bg=bg)}"
    )
    hdr_x = m + round(46 * scale)
    right_ref_x = W - m - round(14 * scale)
    right_ref_px = max(round(88 * scale), round((len(right_ref) * 6.5 + 14) * scale))
    bp_hdr_avail = max(140.0, right_ref_x - right_ref_px - hdr_x - round(18 * scale))
    raw_title = plan.title.strip()
    if raw_title.lower().startswith(brand.identity.name.strip().lower()):
        bp_hdr_raw = raw_title
    else:
        bp_hdr_raw = f"{brand.identity.name} · {raw_title}"
    # Proportional bold heading averages ~0.55em; pick crisp size so complete title renders without `…`
    if len(bp_hdr_raw) * (13.0 * scale * 0.55) <= bp_hdr_avail:
        hdr_fs = round(13.0 * scale, 1)
    elif len(bp_hdr_raw) * (12.0 * scale * 0.55) <= bp_hdr_avail:
        hdr_fs = round(12.0 * scale, 1)
    else:
        hdr_fs = round(11.2 * scale, 1)
    bp_hdr_max_c = min(92, max(16, int(bp_hdr_avail / (hdr_fs * 0.55))))
    bp_hdr_txt = _clean_blueprint_spec(bp_hdr_raw, bp_hdr_max_c)
    parts.append(
        f'  <text x="{hdr_x}" y="{m + round(25 * scale)}" '
        f'font-family="{_esc(pal.font_heading)}" font-size="{hdr_fs:.1f}" font-weight="700" '
        f'fill="{fg_main}">{_esc(bp_hdr_txt)}</text>'
    )
    parts.append(
        f'  <text x="{right_ref_x}" y="{m + round(25 * scale)}" text-anchor="end" '
        f'font-family="{_esc(pal.font_mono)}" font-size="{round(10.5 * scale)}" fill="{fg_muted}">{_esc(right_ref)}</text>'
    )

    if is_cnc:
        part_a_name = offerings[0].name if offerings else "Precision Turned Shaft Assembly"
        part_a_mat_raw = (
            offerings[0].materials[0]
            if (offerings and offerings[0].materials)
            else "Alloy Steel · Hardened"
        )
        part_b_mat_raw = (
            offerings[1].materials[0]
            if (len(offerings) > 1 and offerings[1].materials)
            else "Anodised Aluminium"
        )
        part_a_mat = _clean_blueprint_spec(part_a_mat_raw, 30)
        part_b_mat = _clean_blueprint_spec(part_b_mat_raw, 30)
        qa_raw = (
            offerings[0].qa_standard
            if offerings and offerings[0].qa_standard
            else "100% 3D CMM First-Article QA"
        )
        lead_raw = (
            offerings[0].typical_lead_time
            if offerings and offerings[0].typical_lead_time
            else "Series Lead Time Verified"
        )
        tol_badge = plan.accent_metric if any(ch.isdigit() for ch in plan.accent_metric) else "± 0.01 mm"

        # Centerline Datum A-A
        parts.extend(
            [
                (f'  <line x1="{m + round(36 * scale)}" y1="{cy}" x2="{W - m - round(36 * scale)}" y2="{cy}" '
                f'stroke="{line_primary}" stroke-width="1.2" stroke-dasharray="16,5,3,5" />'),
                (f'  <text x="{m + round(42 * scale)}" y="{cy - round(10 * scale)}" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" font-weight="700" '
                f'fill="{line_primary}">DATUM A–A</text>'),
            ]
        )

        # Parametric CNC housing & stepped drive shaft centered cleanly inside drawing canvas
        cx_assy = m + round(draw_w * 0.44)
        s = min(draw_w / 768.0, draw_h / 342.0)
        hx0 = cx_assy - round(165 * s)
        hw = round(185 * s)
        hh = round(42 * s)
        shaft_h1 = round(78 * s)
        shaft_h2 = round(114 * s)
        shaft_h3 = round(86 * s)
        flange_cx = cx_assy + round(315 * s)

        parts.extend(
            [
                # Hatched bearing housing section top & bottom
                (f'  <rect x="{hx0}" y="{cy - round(102 * s)}" width="{hw}" height="{hh}" '
                f'fill="url(#{hatch_id})" stroke="{fg_main}" stroke-width="1.8" />'),
                (f'  <rect x="{hx0}" y="{cy + round(60 * s)}" width="{hw}" height="{hh}" '
                f'fill="url(#{hatch_id})" stroke="{fg_main}" stroke-width="1.8" />'),
                (f'  <line x1="{hx0}" y1="{cy - round(60 * s)}" x2="{hx0}" y2="{cy + round(60 * s)}" '
                f'stroke="{fg_muted}" stroke-width="1" stroke-dasharray="4,4" />'),
                (f'  <line x1="{hx0 + hw}" y1="{cy - round(60 * s)}" x2="{hx0 + hw}" y2="{cy + round(60 * s)}" '
                f'stroke="{fg_muted}" stroke-width="1" stroke-dasharray="4,4" />'),
                # Stepped turned shaft
                (f'  <rect x="{hx0 - round(58 * s)}" y="{cy - shaft_h1 // 2}" width="{round(82 * s)}" height="{shaft_h1}" '
                f'fill="{panel_bg}" stroke="{fg_main}" stroke-width="1.8" />'),
                (f'  <rect x="{hx0 + round(24 * s)}" y="{cy - shaft_h2 // 2}" width="{round(220 * s)}" height="{shaft_h2}" '
                f'fill="{panel_bg}" stroke="{fg_main}" stroke-width="2" />'),
                (f'  <rect x="{hx0 + round(244 * s)}" y="{cy - shaft_h3 // 2}" width="{round(132 * s)}" height="{shaft_h3}" '
                f'fill="{panel_bg}" stroke="{fg_main}" stroke-width="1.8" />'),
                (f'  <polygon points="{hx0 + round(376 * s)},{cy - shaft_h3 // 2} {hx0 + round(398 * s)},{cy - round(28 * s)} '
                f'{hx0 + round(398 * s)},{cy + round(28 * s)} {hx0 + round(376 * s)},{cy + shaft_h3 // 2}" '
                f'fill="{panel_bg}" stroke="{fg_main}" stroke-width="1.8" />'),
                # Keyway
                (f'  <rect x="{hx0 + round(268 * s)}" y="{cy - round(10 * s)}" width="{round(84 * s)}" height="{round(20 * s)}" '
                f'rx="{round(10 * s)}" fill="{bg}" stroke="{line_primary}" stroke-width="1.5" />'),
                # End flange view
                f'  <circle cx="{flange_cx}" cy="{cy}" r="{round(48 * s)}" fill="{panel_bg}" stroke="{fg_main}" stroke-width="1.8" />',
                f'  <circle cx="{flange_cx}" cy="{cy}" r="{round(24 * s)}" fill="{bg}" stroke="{line_primary}" stroke-width="1.6" />',
                f'  <circle cx="{flange_cx}" cy="{cy - round(36 * s)}" r="{round(4.2 * s)}" fill="{bg}" stroke="{fg_main}" stroke-width="1.3" />',
                f'  <circle cx="{flange_cx + round(36 * s)}" cy="{cy}" r="{round(4.2 * s)}" fill="{bg}" stroke="{fg_main}" stroke-width="1.3" />',
                f'  <circle cx="{flange_cx}" cy="{cy + round(36 * s)}" r="{round(4.2 * s)}" fill="{bg}" stroke="{fg_main}" stroke-width="1.3" />',
                f'  <circle cx="{flange_cx - round(36 * s)}" cy="{cy}" r="{round(4.2 * s)}" fill="{bg}" stroke="{fg_main}" stroke-width="1.3" />',
                # Dimension line & single focal accent tolerance callout
                (f'  <line x1="{hx0 + round(24 * s)}" y1="{cy - round(128 * s)}" x2="{hx0 + round(244 * s)}" y2="{cy - round(128 * s)}" '
                f'stroke="{line_primary}" stroke-width="1.4" />'),
                (f'  <line x1="{hx0 + round(24 * s)}" y1="{cy - round(136 * s)}" x2="{hx0 + round(24 * s)}" y2="{cy - shaft_h2 // 2 - 4}" '
                f'stroke="{line_primary}" stroke-width="1" />'),
                (f'  <line x1="{hx0 + round(244 * s)}" y1="{cy - round(136 * s)}" x2="{hx0 + round(244 * s)}" y2="{cy - shaft_h2 // 2 - 4}" '
                f'stroke="{line_primary}" stroke-width="1" />'),
                f'  <rect x="{hx0 + round(60 * s)}" y="{cy - round(141 * s)}" width="{round(148 * s)}" height="{round(26 * s)}" fill="{pal.accent}" />',
                (f'  <text x="{hx0 + round(134 * s)}" y="{cy - round(124 * s)}" text-anchor="middle" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(11 * scale)}" font-weight="700" '
                f'fill="{pal.on_accent}">{_esc(tol_badge)}</text>'),
                # Part labels (balanced alloy codes, zero unclosed parentheses)
                (f'  <text x="{hx0 + hw // 2}" y="{cy + round(124 * s)}" text-anchor="middle" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(10 * scale)}" fill="{fg_muted}">Pos. 2 · {_esc(part_b_mat)}</text>'),
                (f'  <text x="{hx0 + round(310 * s)}" y="{cy + round(74 * s)}" text-anchor="middle" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(10 * scale)}" fill="{fg_muted}">Pos. 1 · {_esc(part_a_mat)}</text>'),
            ]
        )
        if " + " in qa_raw and len(qa_raw) > 54:
            qa_main, qa_extra = [seg.strip() for seg in qa_raw.split(" + ", 1)]
            qa_sub = f"Tol. {tol_badge} · {qa_extra}"
        else:
            qa_main = qa_raw
            qa_sub = f"Mating tolerance: {tol_badge}"
        tb_cols = [
            ("WORKPIECE & ALLOY", part_a_name, part_a_mat),
            ("QUALITY ASSURANCE", qa_main, qa_sub),
            ("SERIES & DELIVERY", lead_raw, f"{brand.identity.name}"),
        ]
    elif is_rail:
        # European Rail Corridor & Rolling-Stock Elevation Schematic (e.g. Deutsche Bahn)
        rail_y = cy + round(draw_h * 0.08)
        cat_y = cy - round(draw_h * 0.24)
        left_x = m + round(44 * scale)
        right_x = W - m - round(44 * scale)
        span_w = right_x - left_x
        # Catenary & Datum rail line
        parts.extend(
            [
                f'  <line x1="{left_x}" y1="{cat_y}" x2="{right_x}" y2="{cat_y}" stroke="{rule_col}" stroke-width="1.2" stroke-dasharray="10,4" />',
                f'  <line x1="{left_x}" y1="{rail_y}" x2="{right_x}" y2="{rail_y}" stroke="{fg_main}" stroke-width="2.2" />',
                (f'  <text x="{left_x}" y="{cat_y - 8}" font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" '
                f'font-weight="700" fill="{line_primary}">15 kV AC CATENARY · DATUM R–01</text>'),
            ]
        )
        # Catenary masts
        for frac in (0.12, 0.50, 0.88):
            mx = left_x + round(span_w * frac)
            parts.append(f'  <line x1="{mx}" y1="{cat_y - 6}" x2="{mx}" y2="{rail_y}" stroke="{rule_col}" stroke-width="1.5" />')
        # Sleek technical elevation of multi-car consist
        cx0 = left_x + round(span_w * 0.14)
        cw = round(span_w * 0.72)
        ch = round(draw_h * 0.22)
        cy0 = rail_y - ch - 8
        parts.extend(
            [
                (f'  <path d="M {cx0} {cy0 + ch} L {cx0 + round(34 * scale)} {cy0} L {cx0 + cw - round(34 * scale)} {cy0} '
                f'L {cx0 + cw} {cy0 + ch} Z" fill="{panel_bg}" stroke="{fg_main}" stroke-width="1.8" />'),
                # Signature primary red technical stripe
                (f'  <rect x="{cx0 + round(14 * scale)}" y="{cy0 + round(ch * 0.66)}" '
                f'width="{cw - round(28 * scale)}" height="{max(5, round(ch * 0.18))}" fill="{pal.primary}" />'),
                # Window ribbon & coach dividers
                (f'  <rect x="{cx0 + round(44 * scale)}" y="{cy0 + round(ch * 0.22)}" '
                f'width="{cw - round(88 * scale)}" height="{max(6, round(ch * 0.24))}" fill="url(#{hatch_id})" stroke="{fg_main}" stroke-width="1" />'),
                f'  <line x1="{cx0 + cw // 3}" y1="{cy0}" x2="{cx0 + cw // 3}" y2="{cy0 + ch}" stroke="{fg_main}" stroke-width="1.2" />',
                f'  <line x1="{cx0 + (2 * cw) // 3}" y1="{cy0}" x2="{cx0 + (2 * cw) // 3}" y2="{cy0 + ch}" stroke="{fg_main}" stroke-width="1.2" />',
            ]
        )
        # Bogie wheels
        for wf in (0.18, 0.26, 0.46, 0.54, 0.74, 0.82):
            wx = cx0 + round(cw * wf)
            parts.append(
                f'  <circle cx="{wx}" cy="{rail_y - 5}" r="5" fill="{bg}" stroke="{fg_main}" stroke-width="1.6" />'
            )
        # Single focal accent corridor badge
        badge_w = round(176 * scale)
        corridor_badge_txt = _fit_svg_text(
            f"{plan.accent_metric} · CORRIDOR",
            _max_chars_for_width(badge_w - round(16 * scale), 11 * scale, mono=True),
        )
        parts.extend(
            [
                (f'  <rect x="{W // 2 - badge_w // 2}" y="{draw_top + round(16 * scale)}" width="{badge_w}" '
                f'height="{round(26 * scale)}" fill="{pal.accent}" />'),
                (f'  <text x="{W // 2}" y="{draw_top + round(33 * scale)}" text-anchor="middle" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(11 * scale)}" font-weight="700" '
                f'fill="{pal.on_accent}">{_esc(corridor_badge_txt)}</text>'),
            ]
        )
        # Schematic 4-station route strip below rail
        route_y = rail_y + round(draw_h * 0.22)
        parts.append(
            f'  <line x1="{left_x + 20}" y1="{route_y}" x2="{right_x - 20}" y2="{route_y}" stroke="{line_primary}" stroke-width="2" />'
        )
        station_max_c = _max_chars_for_width(span_w / max(3.6, len(plan.nodes[:4]) + 0.4), 9.5 * scale, mono=True)
        for idx, node in enumerate(plan.nodes[:4]):
            nx = left_x + 20 + round((span_w - 40) * (idx / max(1, min(4, len(plan.nodes)) - 1)))
            parts.append(f'  <circle cx="{nx}" cy="{route_y}" r="6" fill="{bg}" stroke="{line_primary}" stroke-width="2.2" />')
            parts.append(
                f'  <text x="{nx}" y="{route_y + round(20 * scale)}" text-anchor="middle" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" font-weight="700" '
                f'fill="{fg_main}">{_esc(_fit_svg_text(node["label"], station_max_c))}</text>'
            )
        tb_cols = [
            ("CORRIDOR SYSTEM", plan.title, "Intermodal Passenger & Freight Rail"),
            ("TRACTION & ENERGY", plan.accent_metric, "Electric 15 kV AC · Pan-European"),
            ("NETWORK OPERATOR", brand.identity.name, plan.callout_label),
        ]
    elif is_struct:
        # Timber-Concrete Composite Bridge Span Elevation (e.g. Kessler Tragwerksplanung)
        left_x = m + round(54 * scale)
        right_x = W - m - round(54 * scale)
        span_w = right_x - left_x
        deck_y = cy - round(draw_h * 0.04)
        # Load arrows
        arrow_top = deck_y - round(44 * scale)
        parts.append(f'  <line x1="{left_x + 24}" y1="{arrow_top}" x2="{right_x - 24}" y2="{arrow_top}" stroke="{line_primary}" stroke-width="1.3" />')
        for i in range(7):
            ax = left_x + 24 + round((span_w - 48) * (i / 6.0))
            parts.append(f'  <line x1="{ax}" y1="{arrow_top}" x2="{ax}" y2="{deck_y - 6}" stroke="{line_primary}" stroke-width="1.2" />')
            parts.append(f'  <polygon points="{ax - 3.5},{deck_y - 11} {ax + 3.5},{deck_y - 11} {ax},{deck_y - 4}" fill="{line_primary}" />')
        # Concrete deck slab + hatched timber girder + piers
        parts.extend(
            [
                f'  <rect x="{left_x}" y="{deck_y}" width="{span_w}" height="{round(14 * scale)}" fill="{panel_bg}" stroke="{fg_main}" stroke-width="1.8" />',
                f'  <rect x="{left_x + 12}" y="{deck_y + round(14 * scale)}" width="{span_w - 24}" height="{round(22 * scale)}" fill="url(#{hatch_id})" stroke="{fg_main}" stroke-width="1.6" />',
                # Tapered piers
                (f'  <polygon points="{left_x + round(span_w * 0.16)},{deck_y + round(36 * scale)} {left_x + round(span_w * 0.21)},{deck_y + round(36 * scale)} '
                f'{left_x + round(span_w * 0.23)},{draw_bot - round(24 * scale)} {left_x + round(span_w * 0.14)},{draw_bot - round(24 * scale)}" '
                f'fill="{panel_bg}" stroke="{fg_main}" stroke-width="1.6" />'),
                (f'  <polygon points="{right_x - round(span_w * 0.21)},{deck_y + round(36 * scale)} {right_x - round(span_w * 0.16)},{deck_y + round(36 * scale)} '
                f'{right_x - round(span_w * 0.14)},{draw_bot - round(24 * scale)} {right_x - round(span_w * 0.23)},{draw_bot - round(24 * scale)}" '
                f'fill="{panel_bg}" stroke="{fg_main}" stroke-width="1.6" />'),
                # Ground datum
                f'  <line x1="{m + 20}" y1="{draw_bot - round(24 * scale)}" x2="{W - m - 20}" y2="{draw_bot - round(24 * scale)}" stroke="{fg_main}" stroke-width="1.5" />',
                # Single accent verification box
                f'  <rect x="{W // 2 - round(92 * scale)}" y="{arrow_top - round(34 * scale)}" width="{round(184 * scale)}" height="{round(25 * scale)}" fill="{pal.accent}" />',
                (f'  <text x="{W // 2}" y="{arrow_top - round(17 * scale)}" text-anchor="middle" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(10.5 * scale)}" font-weight="700" '
                f'fill="{pal.on_accent}">SPAN 48.0 m · SIA 260</text>'),
            ]
        )
        tb_cols = [
            ("STRUCTURAL SYSTEM", plan.title, "Timber-Concrete Composite Deck"),
            ("DESIGN CODE", "SIA 260 / Eurocode 5", f"Verified: {plan.accent_metric}"),
            ("ENGINEERING OFFICE", brand.identity.name, "Public Infrastructure"),
        ]
    else:
        # Modular Platform / Hardware Schematic Blueprint (telli, Zalando, general tech brands)
        # Subtle drafting crosshairs grid
        for gx in range(m + 60, W - m - 40, 80):
            parts.append(f'  <line x1="{gx}" y1="{draw_top + 12}" x2="{gx}" y2="{draw_bot - 12}" stroke="{rule_col}" stroke-width="0.6" stroke-dasharray="2,6" />')
        # Central schematic bus + 3-4 modular hardware/system blocks
        nodes = plan.nodes[:4]
        n_count = max(3, len(nodes))
        gap = round(18 * scale)
        inner_pad = round(28 * scale)
        box_w = (draw_w - 2 * inner_pad - gap * (n_count - 1)) / n_count
        box_h = round(draw_h * 0.44)
        box_y = cy - box_h // 2 + round(10 * scale)

        # Top dimension bracket & single accent callout
        mod_badge_w = round(188 * scale)
        mod_badge_txt = _fit_svg_text(
            plan.accent_metric,
            _max_chars_for_width(mod_badge_w - round(16 * scale), 10.5 * scale, mono=True),
        )
        parts.extend(
            [
                f'  <line x1="{m + inner_pad}" y1="{box_y - round(26 * scale)}" x2="{W - m - inner_pad}" y2="{box_y - round(26 * scale)}" stroke="{line_primary}" stroke-width="1.3" />',
                f'  <rect x="{W // 2 - mod_badge_w // 2}" y="{box_y - round(39 * scale)}" width="{mod_badge_w}" height="{round(25 * scale)}" rx="{min(6, pal.radius_px)}" fill="{pal.accent}" />',
                (f'  <text x="{W // 2}" y="{box_y - round(22 * scale)}" text-anchor="middle" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(10.5 * scale)}" font-weight="700" '
                f'fill="{pal.on_accent}">{_esc(mod_badge_txt)}</text>'),
            ]
        )

        mod_lbl_max_c = _max_chars_for_width(box_w - 20, 12.5 * scale, bold=True)
        mod_met_max_c = _max_chars_for_width(box_w - 20, 11 * scale, mono=True)
        for idx, node in enumerate(nodes):
            bx = m + inner_pad + idx * (box_w + gap)
            parts.extend(
                [
                    (f'  <rect x="{bx:.1f}" y="{box_y:.1f}" width="{box_w:.1f}" height="{box_h:.1f}" '
                    f'rx="{min(8, pal.radius_px)}" fill="{panel_bg}" stroke="{fg_main}" stroke-width="1.5" />'),
                    (f'  <rect x="{bx:.1f}" y="{box_y:.1f}" width="{box_w:.1f}" height="{round(24 * scale)}" '
                    f'fill="url(#{hatch_id})" stroke="{rule_col}" stroke-width="1" />'),
                    (f'  <text x="{bx + 10:.1f}" y="{box_y + round(16 * scale):.1f}" '
                    f'font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" font-weight="700" '
                    f'fill="{line_primary}">MOD 0{idx + 1}</text>'),
                ]
            )
            lbl_lines = _wrap_svg_text(node["label"], max_chars=mod_lbl_max_c, max_lines=3)
            parts.append(
                "  "
                + _svg_multiline_text(
                    bx + 10,
                    box_y + round(48 * scale),
                    lbl_lines,
                    line_height=round(16 * scale),
                    font_family=pal.font_heading,
                    font_size=round(12.5 * scale),
                    fill=fg_main,
                    font_weight="700",
                )
            )
            parts.append(
                f'  <text x="{bx + 10:.1f}" y="{box_y + box_h - round(14 * scale):.1f}" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(11 * scale)}" font-weight="700" '
                f'fill="{line_primary}">{_esc(_fit_svg_text(node["metric"], mod_met_max_c))}</text>'
            )
            if idx < n_count - 1:
                ax1 = bx + box_w
                ax2 = bx + box_w + gap
                ay = box_y + box_h / 2
                parts.append(f'  <line x1="{ax1:.1f}" y1="{ay:.1f}" x2="{ax2 - 4:.1f}" y2="{ay:.1f}" stroke="{line_primary}" stroke-width="1.6" />')
                parts.append(f'  <polygon points="{ax2 - 6:.1f},{ay - 4:.1f} {ax2:.1f},{ay:.1f} {ax2 - 6:.1f},{ay + 4:.1f}" fill="{line_primary}" />')

        tb_cols = [
            ("MODULE SCOPE", plan.title, plan.subtitle),
            ("PRIMARY BENCHMARK", plan.accent_metric, plan.callout_label),
            ("SYSTEM OWNER", brand.identity.name, _extract_domain(brand.source_url) or brand.brand_id),
        ]

    # ISO 7200 3-column engineering title block (2-line wrapped titles + crisp balanced mono specs)
    col1_x = m + round(draw_w * 0.35)
    col2_x = m + round(draw_w * 0.69)
    col_pad = round(14 * scale)
    parts.extend(
        [
            f'  <rect x="{m}" y="{draw_bot}" width="{draw_w}" height="{tb_h}" fill="{panel_bg}" />',
            f'  <line x1="{m}" y1="{draw_bot}" x2="{W - m}" y2="{draw_bot}" stroke="{line_primary}" stroke-width="1.8" />',
            f'  <line x1="{col1_x}" y1="{draw_bot}" x2="{col1_x}" y2="{H - m}" stroke="{rule_col}" stroke-width="1" />',
            f'  <line x1="{col2_x}" y1="{draw_bot}" x2="{col2_x}" y2="{H - m}" stroke="{rule_col}" stroke-width="1" />',
        ]
    )
    col_starts = (m + col_pad, col1_x + col_pad, col2_x + col_pad)
    col_widths = (
        col1_x - m - 2 * col_pad,
        col2_x - col1_x - 2 * col_pad,
        (W - m) - col2_x - 2 * col_pad,
    )
    main_fs = round(11.8 * scale, 1)
    main_lh = round(14.8 * scale, 1)
    sub_fs = round(9.5 * scale, 1)
    for (kicker, main_val, sub_val), cx_txt, col_w in zip(tb_cols, col_starts, col_widths, strict=False):
        main_max_c = max(14, int(col_w / (main_fs * 0.59)))
        main_lines = _wrap_svg_text(main_val, max_chars=main_max_c, max_lines=2)
        sub_fit = _clean_blueprint_spec(sub_val, _max_chars_for_width(col_w, sub_fs, mono=True))
        parts.append(
            f'  <text x="{cx_txt}" y="{draw_bot + round(20 * scale)}" font-family="{_esc(pal.font_heading)}" '
            f'font-size="{round(9.0 * scale, 1):.1f}" font-weight="700" letter-spacing="0.06em" '
            f'fill="{pal.primary_ink_on_dark if is_dark else pal.primary_ink_on_light}">{_esc(kicker)}</text>'
        )
        parts.append(
            "  "
            + _svg_multiline_text(
                cx_txt,
                draw_bot + round(40 * scale),
                main_lines,
                line_height=main_lh,
                font_family=pal.font_body,
                font_size=main_fs,
                fill=fg_main,
                font_weight="600",
            )
        )
        parts.append(
            f'  <text x="{cx_txt}" y="{draw_bot + round(79 * scale)}" font-family="{_esc(pal.font_mono)}" '
            f'font-size="{sub_fs:.1f}" fill="{fg_muted}">{_esc(sub_fit)}</text>'
        )

    return _svg_open(W, H, f"{brand.identity.name} — {plan.title}") + "\n" + "\n".join(parts) + "\n</svg>\n"


def _render_system_architecture(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    pal: _SvgPalette,
    plan: SvgScenePlan,
    W: int,
    H: int,
    uid: str,
) -> str:
    """Prompt-driven 3-to-4-stage architectural pipeline with orthogonal connectors & brand governance bus."""
    is_dark = plan.surface_theme == "dark"
    bg = pal.dark_surface if is_dark else pal.canvas
    card_bg = pal.dark_card if is_dark else pal.surface
    fg_main = pal.on_dark if is_dark else pal.text_primary
    fg_muted = pal.dark_muted if is_dark else pal.text_secondary
    rule_col = pal.dark_border if is_dark else pal.border
    accent_line = pal.primary_ink_on_dark if is_dark else pal.primary
    r = pal.radius_px
    scale = max(0.95, min(1.38, min(W / 800.0, H / 500.0)))
    pad = round(28 * scale)

    parts: list[str] = [f'  <rect width="{W}" height="{H}" fill="{bg}" />']

    # Crisp top brand bar (non-overlapping brand name & right kicker)
    inner_w = W - 2 * pad
    mark_fill = pal.on_dark if is_dark else (pal.text_primary if _is_telli_brand(brand) else pal.primary)
    parts.append(
        f"  {inline_brand_mark_group(brand, mark_fill, pad, pad, round(28 * scale), accent_color=pal.accent, surface_bg=bg)}"
    )
    arch_brand = _fit_svg_text(
        brand.identity.name,
        _max_chars_for_width(inner_w * 0.46 - round(38 * scale), 14 * scale, bold=True),
    )
    arch_kicker = _fit_svg_text(
        plan.kicker,
        _max_chars_for_width(inner_w * 0.46, 10 * scale, mono=True, tracked=True),
    )
    parts.append(
        f'  <text x="{pad + round(38 * scale)}" y="{pad + round(19 * scale)}" '
        f'font-family="{_esc(pal.font_heading)}" font-size="{round(14 * scale)}" font-weight="700" '
        f'fill="{fg_main}">{_esc(arch_brand)}</text>'
    )
    parts.append(
        f'  <text x="{W - pad}" y="{pad + round(19 * scale)}" text-anchor="end" '
        f'font-family="{_esc(pal.font_mono)}" font-size="{round(10 * scale)}" font-weight="700" '
        f'letter-spacing="0.09em" fill="{fg_muted}">{_esc(arch_kicker)}</text>'
    )
    parts.append(
        f'  <line x1="{pad}" y1="{pad + round(38 * scale)}" x2="{W - pad}" y2="{pad + round(38 * scale)}" '
        f'stroke="{rule_col}" stroke-width="1" />'
    )

    # Headline & subheadline
    head_y = pad + round(72 * scale)
    head_lines = _wrap_svg_text(
        plan.title,
        max_chars=_max_chars_for_width(inner_w, 23 * scale, bold=True),
        max_lines=2,
    )
    parts.append(
        "  "
        + _svg_multiline_text(
            pad,
            head_y,
            head_lines,
            line_height=round(28 * scale),
            font_family=pal.font_heading,
            font_size=round(23 * scale),
            fill=fg_main,
            font_weight="700",
            letter_spacing="-0.02em",
        )
    )
    sub_y = head_y + len(head_lines) * round(28 * scale) + round(2 * scale)
    arch_sub = _fit_svg_text(plan.subtitle, min(88, _max_chars_for_width(inner_w, 12.5 * scale)))
    parts.append(
        f'  <text x="{pad}" y="{sub_y}" font-family="{_esc(pal.font_body)}" '
        f'font-size="{round(12.5 * scale)}" fill="{fg_muted}">{_esc(arch_sub)}</text>'
    )

    # Stage grid: 4-across on wide canvases, 2x2 on square canvases
    nodes = plan.nodes[:4]
    grid_top = sub_y + round(26 * scale)
    bus_h = round(44 * scale)
    grid_bot = H - pad - bus_h - round(18 * scale)
    grid_h = max(140, grid_bot - grid_top)
    grid_w = W - 2 * pad
    use_2x2 = (W / H) < 1.25

    is_dense_4col = (not use_2x2) and len(nodes) >= 4
    if use_2x2:
        cols = 2
        gap_x = round(24 * scale)
        gap_y = round(22 * scale)
        cw = (grid_w - gap_x) / 2.0
        ch = (grid_h - gap_y) / 2.0
    else:
        cols = len(nodes)
        gap_x = round((18 if is_dense_4col else 22) * scale)
        gap_y = 0
        cw = (grid_w - gap_x * (cols - 1)) / max(1, cols)
        ch = grid_h

    card_pad_x = round((13 if is_dense_4col else 16) * scale)
    title_fs = min(15.0, round(11.8 * scale, 1)) if is_dense_4col else round(14.5 * scale, 1)
    title_lh = round(title_fs * 1.33, 1) if is_dense_4col else float(round(19 * scale))
    title_max_lines = 3 if len(nodes) >= 4 else 2
    title_offset_y = round((58 if is_dense_4col else 62) * scale)
    det_fs = min(13.0, round(9.8 * scale, 1)) if is_dense_4col else round(11.2 * scale, 1)
    det_lh = round(det_fs * 1.42, 1) if is_dense_4col else float(round(16 * scale))
    det_gap_y = round((9 if is_dense_4col else 6) * scale)

    for idx, node in enumerate(nodes):
        col = idx % cols
        row = idx // cols
        cx = pad + col * (cw + gap_x)
        cy = grid_top + row * (ch + gap_y)

        # Make the final stage an inverted anchor card (signature editorial/Swiss contrast rhythm)
        is_anchor = idx == len(nodes) - 1
        fill_box = (pal.primary if is_dark else pal.dark_surface) if is_anchor else card_bg
        txt_box = (pal.on_primary if is_dark else pal.on_dark) if is_anchor else fg_main
        sub_box = (pal.on_primary if is_dark else pal.dark_muted) if is_anchor else fg_muted
        num_cand = pal.accent_ink_on_dark if is_anchor else (pal.primary_ink_on_dark if is_dark else pal.primary_ink_on_light)
        num_col = num_cand if wcag_contrast(num_cand, fill_box) >= 4.5 else txt_box
        stroke_col = fill_box if is_anchor else rule_col

        parts.extend(
            [
                (f'  <rect x="{cx:.1f}" y="{cy:.1f}" width="{cw:.1f}" height="{ch:.1f}" rx="{r}" '
                f'fill="{fill_box}" stroke="{stroke_col}" stroke-width="1.2" />'),
                (f'  <rect x="{cx:.1f}" y="{cy:.1f}" width="{cw:.1f}" height="4" '
                f'fill="{pal.accent if is_anchor else pal.primary}" />'),
                (f'  <text x="{cx + card_pad_x:.1f}" y="{cy + round(30 * scale):.1f}" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(10.5 * scale)}" font-weight="700" '
                f'fill="{num_col}">0{idx + 1}</text>'),
            ]
        )

        # Metric badge top-right inside card (strictly bounded so it never collides with `01..04` on left)
        max_badge_w = max(round(48 * scale), cw - round((48 if is_dense_4col else 54) * scale))
        m_max_c = _max_chars_for_width(max_badge_w - round(16 * scale), 9.5 * scale, mono=True)
        m_txt = _fit_svg_text(node["metric"], m_max_c)
        m_w = min(max_badge_w, max(round(46 * scale), round((len(m_txt) * 6.8 + 16) * scale)))
        m_fill = pal.accent if is_anchor else (pal.dark_border if is_dark else pal.primary_tint)
        m_fg = pal.on_accent if is_anchor else (pal.on_dark if is_dark else best_contrast_text(pal.primary_tint, brand))
        parts.extend(
            [
                (f'  <rect x="{cx + cw - m_w - round(12 * scale):.1f}" y="{cy + round(15 * scale):.1f}" '
                f'width="{m_w:.1f}" height="{round(22 * scale)}" rx="{min(6, r)}" fill="{m_fill}" />'),
                (f'  <text x="{cx + cw - m_w / 2 - round(12 * scale):.1f}" y="{cy + round(30 * scale):.1f}" '
                f'text-anchor="middle" font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" '
                f'font-weight="700" fill="{m_fg}">{_esc(m_txt)}</text>'),
            ]
        )

        card_text_w = max(80.0, cw - 2 * card_pad_x)
        max_c_lbl = _max_chars_for_width(card_text_w, title_fs, bold=True)
        lbl_lines = _wrap_svg_text(node["label"], max_chars=max_c_lbl, max_lines=title_max_lines)
        title_y = cy + title_offset_y
        parts.append(
            "  "
            + _svg_multiline_text(
                cx + card_pad_x,
                title_y,
                lbl_lines,
                line_height=title_lh,
                font_family=pal.font_heading,
                font_size=title_fs,
                fill=txt_box,
                font_weight="700",
            )
        )
        det_y = title_y + len(lbl_lines) * title_lh + det_gap_y
        avail_det_h = (cy + ch - round(10 * scale)) - det_y
        if avail_det_h >= det_lh:
            max_c_det = _max_chars_for_width(card_text_w, det_fs)
            det_lines = _wrap_svg_text(
                node["detail"],
                max_chars=max_c_det,
                max_lines=max(1, min(5, int(avail_det_h / max(1.0, det_lh)))),
            )
            parts.append(
                "  "
                + _svg_multiline_text(
                    cx + card_pad_x,
                    det_y,
                    det_lines,
                    line_height=det_lh,
                    font_family=pal.font_body,
                    font_size=det_fs,
                    fill=sub_box,
                    font_weight="400",
                )
            )

        # Orthogonal directional connectors between adjacent cards
        if not use_2x2 and idx < len(nodes) - 1 or use_2x2 and col == 0:
            ax1 = cx + cw
            ax2 = cx + cw + gap_x
            ay = cy + ch / 2.0
            parts.append(f'  <line x1="{ax1:.1f}" y1="{ay:.1f}" x2="{ax2 - 6:.1f}" y2="{ay:.1f}" stroke="{accent_line}" stroke-width="1.8" />')
            parts.append(f'  <polygon points="{ax2 - 7:.1f},{ay - 4.5:.1f} {ax2:.1f},{ay:.1f} {ax2 - 7:.1f},{ay + 4.5:.1f}" fill="{accent_line}" />')

    # Bottom Governance & Verification Bus Bar
    bus_y = H - pad - bus_h
    certs = (
        "  ·  ".join(brand.identity.company_profile.certifications[:2])
        if (brand.identity.company_profile and brand.identity.company_profile.certifications)
        else f"{plan.accent_metric}  ·  {plan.callout_label}"
    )
    certs_fit = _fit_svg_text(
        certs,
        _max_chars_for_width(grid_w - round(130 * scale), 11.5 * scale),
    )
    parts.extend(
        [
            (f'  <rect x="{pad}" y="{bus_y}" width="{grid_w}" height="{bus_h}" rx="{r}" '
            f'fill="{card_bg}" stroke="{rule_col}" stroke-width="1.2" />'),
            f'  <rect x="{pad}" y="{bus_y}" width="5" height="{bus_h}" fill="{pal.primary}" />',
            (f'  <text x="{pad + round(18 * scale)}" y="{bus_y + round(27 * scale)}" '
            f'font-family="{_esc(pal.font_mono)}" font-size="{round(10.5 * scale)}" font-weight="700" '
            f'fill="{pal.primary_ink_on_dark if is_dark else pal.primary_ink_on_light}">GOVERNANCE</text>'),
            (f'  <text x="{pad + round(112 * scale)}" y="{bus_y + round(27 * scale)}" '
            f'font-family="{_esc(pal.font_body)}" font-size="{round(11.5 * scale)}" fill="{fg_main}">'
            f'{_esc(certs_fit)}</text>'),
        ]
    )

    return _svg_open(W, H, f"{brand.identity.name} — {plan.title}") + "\n" + "\n".join(parts) + "\n</svg>\n"


def _render_data_infographic(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    pal: _SvgPalette,
    plan: SvgScenePlan,
    W: int,
    H: int,
    uid: str,
) -> str:
    """Publication-grade KPI & horizontal comparative benchmark graphic grounded in real verified brand metrics."""
    is_dark = plan.surface_theme == "dark"
    bg = pal.dark_surface if is_dark else pal.canvas
    card_bg = pal.dark_card if is_dark else pal.surface
    fg_main = pal.on_dark if is_dark else pal.text_primary
    fg_muted = pal.dark_muted if is_dark else pal.text_secondary
    rule_col = pal.dark_border if is_dark else pal.border
    r = pal.radius_px
    scale = max(0.95, min(1.38, min(W / 800.0, H / 500.0)))
    pad = round(28 * scale)

    parts: list[str] = [f'  <rect width="{W}" height="{H}" fill="{bg}" />']

    # Header bar
    inner_w = W - 2 * pad
    mark_fill = pal.on_dark if is_dark else (pal.text_primary if _is_telli_brand(brand) else pal.primary)
    parts.append(
        f"  {inline_brand_mark_group(brand, mark_fill, pad, pad, round(26 * scale), accent_color=pal.accent, surface_bg=bg)}"
    )
    info_kicker = _fit_svg_text(
        plan.kicker,
        _max_chars_for_width(inner_w - round(36 * scale), 10 * scale, mono=True, tracked=True),
    )
    parts.append(
        f'  <text x="{pad + round(36 * scale)}" y="{pad + round(18 * scale)}" '
        f'font-family="{_esc(pal.font_mono)}" font-size="{round(10 * scale)}" font-weight="700" '
        f'letter-spacing="0.09em" fill="{fg_muted}">{_esc(info_kicker)}</text>'
    )
    head_y = pad + round(54 * scale)
    head_lines = _wrap_svg_text(
        plan.title,
        max_chars=_max_chars_for_width(inner_w, 22 * scale, bold=True),
        max_lines=2,
    )
    parts.append(
        "  "
        + _svg_multiline_text(
            pad,
            head_y,
            head_lines,
            line_height=round(27 * scale),
            font_family=pal.font_heading,
            font_size=round(22 * scale),
            fill=fg_main,
            font_weight="700",
            letter_spacing="-0.02em",
        )
    )

    body_top = head_y + len(head_lines) * round(27 * scale) + round(14 * scale)
    foot_h = round(26 * scale)
    body_h = H - body_top - pad - foot_h
    body_w = W - 2 * pad
    stacked = (W / H) < 1.25

    is_cnc = is_cnc_machining_brand(brand)
    metrics = [
        {**m, "label": _recover_full_metric_label(brand, str(m.get("label") or ""))}
        for m in ctx.verified_metrics[:4]
        if is_cnc
        or not (
            m.get("source") == "sector"
            and any(
                tok in f"{m.get('value', '')} {m.get('label', '')}".lower()
                for tok in ("cmm", "cnc", "0.01 mm", "42crmo4", "first-article")
            )
        )
    ] or [
        {"value": n["metric"], "label": n["label"], "source": "plan"} for n in plan.nodes[:4]
    ]
    while len(metrics) < 3:
        metrics.append({"value": f"0{len(metrics) + 1}", "label": brand.identity.name, "source": "brand"})

    if stacked:
        kpi_w = body_w
        kpi_h = round(body_h * 0.36)
        chart_x = pad
        chart_y = body_top + kpi_h + round(18 * scale)
        chart_w = body_w
        chart_h = body_h - kpi_h - round(18 * scale)
    else:
        kpi_w = round(body_w * 0.38)
        kpi_h = body_h
        chart_x = pad + kpi_w + round(20 * scale)
        chart_y = body_top
        chart_w = body_w - kpi_w - round(20 * scale)
        chart_h = body_h

    # Hero Anchor KPI Card (inverted surface for strong hierarchy)
    anchor_bg = pal.primary if is_dark else pal.dark_surface
    anchor_fg = pal.on_primary if is_dark else pal.on_dark
    anchor_sub = pal.on_primary if is_dark else pal.dark_muted
    anchor_kicker_col = (
        pal.accent_ink_on_dark
        if wcag_contrast(pal.accent_ink_on_dark, anchor_bg) >= 4.5
        else anchor_fg
    )
    hero_h = kpi_h if stacked else round(kpi_h * 0.52)
    hero_pad = round(18 * scale)
    hero_inner_w = max(120, kpi_w - 2 * hero_pad)
    m0_val_raw = str(metrics[0]["value"] or "").strip()
    val_fs = 32 * scale if len(m0_val_raw) <= 9 else (25 * scale if len(m0_val_raw) <= 13 else 20 * scale)
    m0_val_fit = _fit_svg_text(m0_val_raw, _max_chars_for_width(hero_inner_w, val_fs, bold=True))
    parts.extend(
        [
            f'  <rect x="{pad}" y="{body_top}" width="{kpi_w}" height="{hero_h}" rx="{r}" fill="{anchor_bg}" />',
            f'  <rect x="{pad}" y="{body_top}" width="{kpi_w}" height="4" fill="{pal.accent}" />',
            (f'  <text x="{pad + hero_pad}" y="{body_top + round(28 * scale)}" '
            f'font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" font-weight="700" '
            f'letter-spacing="0.08em" fill="{anchor_kicker_col}">HEADLINE BENCHMARK</text>'),
            (f'  <text x="{pad + hero_pad}" y="{body_top + round(70 * scale)}" '
            f'font-family="{_esc(pal.font_heading)}" font-size="{round(val_fs)}" font-weight="700" '
            f'fill="{anchor_fg}">{_esc(m0_val_fit)}</text>'),
        ]
    )
    m0_lh = round(17 * scale)
    m0_avail_h = (body_top + hero_h - round(12 * scale)) - (body_top + round(94 * scale))
    m0_lines = _wrap_svg_text(
        metrics[0]["label"],
        max_chars=_max_chars_for_width(hero_inner_w, 12 * scale),
        max_lines=max(1, min(3, int(m0_avail_h / max(1, m0_lh)))) if m0_avail_h > 0 else 1,
    )
    parts.append(
        "  "
        + _svg_multiline_text(
            pad + hero_pad,
            body_top + round(94 * scale),
            m0_lines,
            line_height=m0_lh,
            font_family=pal.font_body,
            font_size=round(12 * scale),
            fill=anchor_sub,
            font_weight="400",
        )
    )

    if not stacked:
        # 2 Supporting KPI mini-cards below the anchor card
        sub_top = body_top + hero_h + round(14 * scale)
        sub_h = kpi_h - hero_h - round(14 * scale)
        sub_gap = round(12 * scale)
        sub_w = (kpi_w - sub_gap) / 2.0
        sub_pad_x = round(12 * scale)
        sub_inner_w = max(68.0, sub_w - 2 * sub_pad_x)
        sub_lbl_fs = round(11.2 * scale, 1)
        sub_lbl_lh = round(15.0 * scale, 1)
        sub_lbl_max_c = max(12, int(sub_inner_w / (sub_lbl_fs * 0.55)))
        for idx, m_item in enumerate(metrics[1:3]):
            sx = pad + idx * (sub_w + sub_gap)
            mv_raw = str(m_item["value"] or "").strip()
            if len(mv_raw) <= 6:
                mv_fs = 22.0 * scale
            elif len(mv_raw) <= 10:
                mv_fs = 18.0 * scale
            elif len(mv_raw) <= 14:
                mv_fs = 15.0 * scale
            else:
                mv_fs = 13.0 * scale
            # Fit the entire KPI metric cleanly inside `sub_inner_w` without ellipsis
            if mv_raw and len(mv_raw) * mv_fs * 0.59 > sub_inner_w:
                mv_fs = max(11.5 * scale, sub_inner_w / (len(mv_raw) * 0.59))
            mv_fs = round(mv_fs, 1)
            if not mv_raw or len(mv_raw) * mv_fs * 0.59 <= sub_inner_w + 0.5:
                mv_lines = [mv_raw]
            else:
                mv_cap = max(6, int(sub_inner_w / (mv_fs * 0.59)))
                mv_lines = _wrap_svg_text(mv_raw, max_chars=mv_cap, max_lines=2)
            mv_lh = round(mv_fs * 1.18, 1)
            mv_y = sub_top + round(34 * scale)
            parts.append(
                f'  <rect x="{sx:.1f}" y="{sub_top}" width="{sub_w:.1f}" height="{sub_h}" rx="{r}" '
                f'fill="{card_bg}" stroke="{rule_col}" stroke-width="1.2" />'
            )
            parts.append(
                "  "
                + _svg_multiline_text(
                    sx + sub_pad_x,
                    mv_y,
                    mv_lines,
                    line_height=mv_lh,
                    font_family=pal.font_heading,
                    font_size=mv_fs,
                    fill=pal.primary_ink_on_dark if is_dark else pal.primary_ink_on_light,
                    font_weight="700",
                )
            )
            sub_lbl_y = mv_y + (len(mv_lines) - 1) * mv_lh + round(22 * scale)
            avail_lbl_h = (sub_top + sub_h - round(12 * scale)) - (sub_lbl_y - sub_lbl_fs)
            lbl_max_lines = max(1, min(4, int(avail_lbl_h / max(1.0, sub_lbl_lh))))
            ml = _wrap_svg_text(
                m_item["label"],
                max_chars=sub_lbl_max_c,
                max_lines=lbl_max_lines,
            )
            parts.append(
                "  "
                + _svg_multiline_text(
                    sx + sub_pad_x,
                    sub_lbl_y,
                    ml,
                    line_height=sub_lbl_lh,
                    font_family=pal.font_body,
                    font_size=sub_lbl_fs,
                    fill=fg_muted,
                    font_weight="400",
                )
            )

    # Comparative Horizontal Bar Panel (real brand nodes + data_series colors)
    parts.extend(
        [
            (f'  <rect x="{chart_x}" y="{chart_y}" width="{chart_w}" height="{chart_h}" rx="{r}" '
            f'fill="{card_bg}" stroke="{rule_col}" stroke-width="1.2" />'),
            (f'  <text x="{chart_x + round(20 * scale)}" y="{chart_y + round(28 * scale)}" '
            f'font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" font-weight="700" '
            f'letter-spacing="0.08em" fill="{fg_muted}">VERIFIED OPERATIONAL PROOF</text>'),
            (f'  <line x1="{chart_x + round(20 * scale)}" y1="{chart_y + round(40 * scale)}" '
            f'x2="{chart_x + chart_w - round(20 * scale)}" y2="{chart_y + round(40 * scale)}" '
            f'stroke="{rule_col}" stroke-width="1" />'),
        ]
    )

    bar_items = plan.nodes[:4]
    bar_ratios = (0.94, 0.82, 0.71, 0.62)
    bar_area_top = chart_y + round(54 * scale)
    bar_area_h = chart_h - round(68 * scale)
    row_step = bar_area_h / max(1, len(bar_items))
    bar_left = chart_x + round(20 * scale)
    bar_max_w = chart_w - round(40 * scale)

    for idx, item in enumerate(bar_items):
        ry = bar_area_top + idx * row_step
        bar_col = pal.data_series[idx % len(pal.data_series)]
        if is_dark and wcag_contrast(bar_col, card_bg) < 2.2:
            bar_col = pal.accent if idx % 2 else pal.primary_ink_on_dark
        track_col = pal.dark_surface if is_dark else pal.canvas
        bar_w = max(round(44 * scale), round(bar_max_w * bar_ratios[idx % len(bar_ratios)]))
        bar_h = max(10, round(13 * scale))

        bar_metric_txt = _fit_svg_text(
            item["metric"],
            _max_chars_for_width(bar_max_w * 0.34, 11.5 * scale, mono=True),
        )
        metric_reserved_px = max(round(64 * scale), round((len(bar_metric_txt) * 7.6 + 16) * scale))
        bar_lbl_txt = _fit_svg_text(
            item["label"],
            _max_chars_for_width(bar_max_w - metric_reserved_px, 12 * scale, bold=True),
        )
        parts.extend(
            [
                (f'  <text x="{bar_left}" y="{ry + round(12 * scale):.1f}" '
                f'font-family="{_esc(pal.font_heading)}" font-size="{round(12 * scale)}" font-weight="600" '
                f'fill="{fg_main}">{_esc(bar_lbl_txt)}</text>'),
                (f'  <text x="{bar_left + bar_max_w}" y="{ry + round(12 * scale):.1f}" text-anchor="end" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(11.5 * scale)}" font-weight="700" '
                f'fill="{pal.primary_ink_on_dark if is_dark else pal.primary_ink_on_light}">{_esc(bar_metric_txt)}</text>'),
                (f'  <rect x="{bar_left}" y="{ry + round(20 * scale):.1f}" width="{bar_max_w}" height="{bar_h}" '
                f'rx="{min(4, r)}" fill="{track_col}" />'),
                (f'  <rect x="{bar_left}" y="{ry + round(20 * scale):.1f}" width="{bar_w}" height="{bar_h}" '
                f'rx="{min(4, r)}" fill="{bar_col}" />'),
            ]
        )

    # Grounding footer
    src_line = _fit_svg_text(
        f"Source: {brand.identity.name} Brand System  ·  {_extract_domain(brand.source_url) or brand.brand_id}",
        _max_chars_for_width(W - 2 * pad, 9.5 * scale, mono=True),
    )
    parts.append(
        f'  <text x="{pad}" y="{H - pad + 4}" font-family="{_esc(pal.font_mono)}" '
        f'font-size="{round(9.5 * scale)}" fill="{fg_muted}">'
        f'{_esc(src_line)}</text>'
    )

    return _svg_open(W, H, f"{brand.identity.name} — {plan.title}") + "\n" + "\n".join(parts) + "\n</svg>\n"


def _render_social_card(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    pal: _SvgPalette,
    plan: SvgScenePlan,
    W: int,
    H: int,
    uid: str,
) -> str:
    """High-craft editorial/Swiss social & OG card with real logo lockup, wrapped display type, and motif."""
    is_dark = plan.surface_theme == "dark"
    bg = pal.dark_surface if is_dark else pal.canvas
    fg_main = pal.on_dark if is_dark else pal.text_primary
    fg_muted = pal.dark_muted if is_dark else pal.text_secondary
    rule_col = pal.dark_border if is_dark else pal.border
    r = pal.radius_px
    scale = max(0.95, min(1.45, min(W / 800.0, H / 500.0)))
    pad = round(38 * scale)

    parts: list[str] = [
        f'  <rect width="{W}" height="{H}" fill="{bg}" />',
        f'  <rect x="0" y="0" width="{W}" height="6" fill="{pal.primary}" />',
    ]

    wide = (W / H) >= 1.25
    if wide:
        motif_x = round(W * 0.63)
        motif_y = round(pad * 0.85)
        motif_w = W - motif_x - pad
        motif_h = H - round(pad * 1.7)
        text_max_w = motif_x - pad - round(24 * scale)
    else:
        motif_x = pad
        motif_y = round(H * 0.62)
        motif_w = W - 2 * pad
        motif_h = H - motif_y - pad - round(24 * scale)
        text_max_w = W - 2 * pad

    # Right (or lower) geometric brand sculpture — strictly clipped to its panel bounds
    motif_bg = pal.dark_card if is_dark else pal.surface
    motif_clip_id = f"scMotifClip-{uid}"
    parts.extend(
        [
            "  <defs>",
            f'    <clipPath id="{motif_clip_id}"><rect x="{motif_x}" y="{motif_y}" width="{motif_w}" height="{motif_h}" rx="{r}" /></clipPath>',
            "  </defs>",
            f'  <rect x="{motif_x}" y="{motif_y}" width="{motif_w}" height="{motif_h}" rx="{r}" fill="{motif_bg}" />',
        ]
    )

    mx = motif_x + motif_w / 2.0
    my = motif_y + motif_h / 2.0
    rad_base = min(motif_w, motif_h) * 0.34
    motif_inner: list[str] = []

    if is_retail_or_fashion_brand(brand):
        facet_main = _pick_contrasting_layer(
            pal.primary,
            (
                pal.dark_surface if not is_dark else pal.surface,
                pal.secondary,
                pal.surface,
                pal.canvas,
                pal.on_primary,
            ),
            min_ratio=2.2,
        )
        facet_accent = _pick_contrasting_layer(
            facet_main,
            (pal.accent, pal.primary, pal.primary_tint, pal.on_primary),
            min_ratio=1.8,
        )
        grid_ink = _pick_contrasting_layer(
            pal.primary,
            (pal.on_primary, pal.accent, pal.primary_tint, pal.on_dark),
            min_ratio=2.4,
        )
        med_bg = _pick_contrasting_layer(
            pal.primary,
            (pal.canvas if not is_dark else pal.dark_surface, pal.surface, pal.on_primary),
            min_ratio=3.0,
        )
        med_mark = _pick_contrasting_layer(
            med_bg,
            (pal.primary, pal.text_primary, pal.on_dark),
            min_ratio=4.5,
        )
        med_r = round(min(motif_w, motif_h) * 0.14)
        med_cx = motif_x + motif_w - med_r - round(18 * scale)
        med_cy = motif_y + med_r + round(18 * scale)
        mark_sz = round(med_r * 1.12)
        motif_inner.extend(
            [
                f'    <rect x="{motif_x}" y="{motif_y}" width="{motif_w}" height="{round(motif_h * 0.58)}" fill="{pal.primary}" />',
                f'    <line x1="{motif_x + round(motif_w * 0.33)}" y1="{motif_y}" x2="{motif_x + round(motif_w * 0.33)}" y2="{motif_y + motif_h}" stroke="{grid_ink}" stroke-width="1" stroke-opacity="0.18" />',
                f'    <line x1="{motif_x + round(motif_w * 0.67)}" y1="{motif_y}" x2="{motif_x + round(motif_w * 0.67)}" y2="{motif_y + motif_h}" stroke="{grid_ink}" stroke-width="1" stroke-opacity="0.18" />',
                f'    <circle cx="{mx:.1f}" cy="{my:.1f}" r="{rad_base * 1.15:.1f}" fill="none" stroke="{grid_ink}" stroke-width="1.2" stroke-opacity="0.34" />',
                (
                    f'    <polygon points="{motif_x + round(motif_w * 0.16)},{motif_y + round(motif_h * 0.18)} '
                    f'{motif_x + round(motif_w * 0.86)},{motif_y + round(motif_h * 0.48)} '
                    f'{motif_x + round(motif_w * 0.16)},{motif_y + round(motif_h * 0.82)}" fill="{facet_main}" />'
                ),
                (
                    f'    <polygon points="{motif_x + round(motif_w * 0.34)},{motif_y + round(motif_h * 0.34)} '
                    f'{motif_x + round(motif_w * 0.68)},{motif_y + round(motif_h * 0.48)} '
                    f'{motif_x + round(motif_w * 0.34)},{motif_y + round(motif_h * 0.64)}" fill="{facet_accent}" />'
                ),
                f'    <circle cx="{med_cx}" cy="{med_cy}" r="{med_r}" fill="{med_bg}" stroke="{grid_ink}" stroke-width="1.3" />',
                f"    {inline_brand_mark_group(brand, med_mark, med_cx - mark_sz / 2, med_cy - mark_sz / 2, mark_sz, accent_color=pal.accent, surface_bg=med_bg)}",
            ]
        )
    elif is_transport_or_logistics_brand(brand):
        corridor_dark = _pick_contrasting_layer(
            motif_bg,
            (pal.dark_surface if not is_dark else pal.on_dark, fg_main, pal.secondary),
            min_ratio=3.0,
        )
        motif_inner.extend(
            [
                f'    <line x1="{motif_x + round(motif_w * 0.25)}" y1="{motif_y}" x2="{motif_x + round(motif_w * 0.25)}" y2="{motif_y + motif_h}" stroke="{rule_col}" stroke-width="1" stroke-opacity="0.45" />',
                f'    <line x1="{motif_x + round(motif_w * 0.75)}" y1="{motif_y}" x2="{motif_x + round(motif_w * 0.75)}" y2="{motif_y + motif_h}" stroke="{rule_col}" stroke-width="1" stroke-opacity="0.45" />',
                f'    <rect x="{motif_x + 18}" y="{my - 48:.1f}" width="{motif_w - 36}" height="14" fill="{pal.primary}" />',
                f'    <rect x="{motif_x + 18}" y="{my - 22:.1f}" width="{round((motif_w - 36) * 0.78)}" height="14" fill="{corridor_dark}" />',
                f'    <rect x="{motif_x + 18}" y="{my + 4:.1f}" width="{round((motif_w - 36) * 0.62)}" height="14" fill="{pal.secondary}" />',
                f'    <rect x="{motif_x + 18}" y="{my + 30:.1f}" width="{motif_w - 36}" height="3" fill="{rule_col}" />',
                f'    <circle cx="{motif_x + motif_w - 28}" cy="{my - 41:.1f}" r="5" fill="{pal.accent}" />',
            ]
        )
    elif is_industrial_or_manufacturing_brand(brand) or _is_structural_or_architecture_brand(brand):
        focal_cy = motif_y + (motif_h * 0.45 if (wide and motif_h >= 240) else motif_h * 0.50)
        sq = round(rad_base * 1.62)
        line_col = pal.primary_ink_on_dark if is_dark else pal.primary
        sec_col = _pick_contrasting_layer(
            motif_bg,
            (pal.secondary, pal.primary_tint if not is_dark else pal.dark_border, line_col),
            min_ratio=1.6,
        )
        med_bg = pal.primary if not is_dark else pal.dark_surface
        med_mark = _pick_contrasting_layer(
            med_bg,
            (pal.on_primary, pal.on_dark, pal.canvas, pal.text_primary),
            min_ratio=4.5,
        )
        med_sz = round(rad_base * 0.66)
        motif_inner.extend(
            [
                # Crisp Swiss blueprint top header rule & subtle secondary corner plane
                f'    <rect x="{motif_x}" y="{motif_y}" width="{motif_w}" height="6" fill="{pal.primary}" />',
                (
                    f'    <polygon points="{motif_x},{motif_y + round(motif_h * 0.72)} '
                    f'{motif_x + motif_w},{motif_y + round(motif_h * 0.58)} '
                    f'{motif_x + motif_w},{motif_y + motif_h} {motif_x},{motif_y + motif_h}" '
                    f'fill="{sec_col}" fill-opacity="0.14" />'
                ),
                f'    <line x1="{motif_x + round(motif_w * 0.25)}" y1="{motif_y}" x2="{motif_x + round(motif_w * 0.25)}" y2="{motif_y + motif_h}" stroke="{rule_col}" stroke-width="1" stroke-opacity="0.45" />',
                f'    <line x1="{motif_x + round(motif_w * 0.75)}" y1="{motif_y}" x2="{motif_x + round(motif_w * 0.75)}" y2="{motif_y + motif_h}" stroke="{rule_col}" stroke-width="1" stroke-opacity="0.45" />',
                f'    <line x1="{motif_x}" y1="{motif_y + round(motif_h * 0.25)}" x2="{motif_x + motif_w}" y2="{motif_y + round(motif_h * 0.25)}" stroke="{rule_col}" stroke-width="1" stroke-opacity="0.45" />',
                f'    <line x1="{motif_x}" y1="{motif_y + round(motif_h * 0.75)}" x2="{motif_x + motif_w}" y2="{motif_y + round(motif_h * 0.75)}" stroke="{rule_col}" stroke-width="1" stroke-opacity="0.45" />',
                (
                    f'    <line x1="{motif_x + 16}" y1="{focal_cy:.1f}" x2="{motif_x + motif_w - 16}" y2="{focal_cy:.1f}" '
                    f'stroke="{line_col}" stroke-width="1.2" stroke-dasharray="10,4,2,4" />'
                ),
                (
                    f'    <line x1="{mx:.1f}" y1="{motif_y + 16}" x2="{mx:.1f}" y2="{motif_y + motif_h - 16}" '
                    f'stroke="{line_col}" stroke-width="1.2" stroke-dasharray="10,4,2,4" />'
                ),
                (
                    f'    <rect x="{mx - sq / 2:.1f}" y="{focal_cy - sq / 2:.1f}" width="{sq}" height="{sq}" '
                    f'fill="none" stroke="{fg_main}" stroke-width="2" />'
                ),
                f'    <circle cx="{mx:.1f}" cy="{focal_cy:.1f}" r="{rad_base * 0.64:.1f}" fill="none" stroke="{line_col}" stroke-width="1.8" />',
                f'    <rect x="{mx - med_sz / 2 - 8:.1f}" y="{focal_cy - med_sz / 2 - 8:.1f}" width="{med_sz + 16}" height="{med_sz + 16}" rx="{min(6, r)}" fill="{med_bg}" />',
                f"    {inline_brand_mark_group(brand, med_mark, mx - med_sz / 2, focal_cy - med_sz / 2, med_sz, accent_color=pal.accent, surface_bg=med_bg)}",
                f'    <rect x="{mx + sq / 2 - 18:.1f}" y="{focal_cy - sq / 2:.1f}" width="18" height="18" fill="{pal.accent}" />',
            ]
        )
        if wide and motif_h >= 240:
            bar_y = motif_y + motif_h - round(34 * scale)
            sw_h = round(11 * scale)
            sw_w = round(26 * scale)
            metric_tok = _fit_svg_text(plan.accent_metric, 14)
            motif_inner.extend(
                [
                    f'    <line x1="{motif_x + round(18 * scale)}" y1="{bar_y - round(10 * scale)}" x2="{motif_x + motif_w - round(18 * scale)}" y2="{bar_y - round(10 * scale)}" stroke="{rule_col}" stroke-width="1" />',
                    f'    <rect x="{motif_x + round(18 * scale)}" y="{bar_y}" width="{sw_w}" height="{sw_h}" rx="{min(3, r)}" fill="{pal.primary}" />',
                    f'    <rect x="{motif_x + round(18 * scale) + sw_w + 6}" y="{bar_y}" width="{sw_w}" height="{sw_h}" rx="{min(3, r)}" fill="{pal.secondary}" />',
                    f'    <rect x="{motif_x + round(18 * scale) + (sw_w + 6) * 2}" y="{bar_y}" width="{sw_w}" height="{sw_h}" rx="{min(3, r)}" fill="{pal.accent}" />',
                    (
                        f'    <text x="{motif_x + motif_w - round(18 * scale)}" y="{bar_y + sw_h - 1}" text-anchor="end" '
                        f'font-family="{_esc(pal.font_mono)}" font-size="{round(10.5 * scale)}" font-weight="700" '
                        f'fill="{fg_main}">{_esc(metric_tok)}</text>'
                    ),
                ]
            )
    else:
        # Layered editorial/consumer/AI focal stage — rich brand geometry with guaranteed contrast
        panel_base = pal.primary if not is_dark else pal.dark_card
        panel_sec = _pick_contrasting_layer(
            panel_base,
            (pal.secondary, pal.dark_card, pal.primary_tint, pal.surface),
            min_ratio=1.45,
        )
        panel_acc = _pick_contrasting_layer(
            panel_base,
            (pal.accent, pal.accent_tint, pal.primary_tint, pal.on_primary),
            min_ratio=1.65,
        )
        ring_ink = _pick_contrasting_layer(
            panel_base,
            (pal.accent, pal.on_primary, pal.primary_tint, pal.on_dark),
            min_ratio=2.4,
        )
        grid_ink = pal.on_primary if not is_dark else pal.on_dark
        med_bg = _pick_contrasting_layer(
            panel_base,
            (pal.canvas if not is_dark else pal.dark_surface, pal.surface, pal.on_primary),
            min_ratio=3.0,
        )
        med_mark = (
            pal.text_primary
            if _is_telli_brand(brand) and wcag_contrast(pal.text_primary, med_bg) >= 4.5
            else _pick_contrasting_layer(med_bg, (pal.primary, pal.text_primary, pal.on_dark), min_ratio=4.5)
        )
        focal_cy = motif_y + (motif_h * 0.45 if (wide and motif_h >= 240) else motif_h * 0.50)
        med_r = rad_base * 0.56
        mark_sz = med_r * 1.18
        motif_inner.extend(
            [
                f'    <rect x="{motif_x}" y="{motif_y}" width="{motif_w}" height="{motif_h}" fill="{panel_base}" />',
                (
                    f'    <polygon points="{motif_x},{motif_y + round(motif_h * 0.68)} '
                    f'{motif_x + motif_w},{motif_y + round(motif_h * 0.48)} '
                    f'{motif_x + motif_w},{motif_y + motif_h} {motif_x},{motif_y + motif_h}" '
                    f'fill="{panel_sec}" fill-opacity="0.88" />'
                ),
                (
                    f'    <circle cx="{motif_x + motif_w - round(12 * scale)}" cy="{motif_y + round(14 * scale)}" '
                    f'r="{rad_base * 0.88:.1f}" fill="{panel_acc}" fill-opacity="0.92" />'
                ),
                # Subtle architectural hairline grid
                f'    <line x1="{motif_x + round(motif_w * 0.33)}" y1="{motif_y}" x2="{motif_x + round(motif_w * 0.33)}" y2="{motif_y + motif_h}" stroke="{grid_ink}" stroke-width="1" stroke-opacity="0.15" />',
                f'    <line x1="{motif_x + round(motif_w * 0.67)}" y1="{motif_y}" x2="{motif_x + round(motif_w * 0.67)}" y2="{motif_y + motif_h}" stroke="{grid_ink}" stroke-width="1" stroke-opacity="0.15" />',
                f'    <line x1="{motif_x}" y1="{focal_cy:.1f}" x2="{motif_x + motif_w}" y2="{focal_cy:.1f}" stroke="{grid_ink}" stroke-width="1" stroke-opacity="0.15" />',
                # Concentric orbital rings + cardinal ticks
                f'    <circle cx="{mx:.1f}" cy="{focal_cy:.1f}" r="{rad_base * 1.16:.1f}" fill="none" stroke="{ring_ink}" stroke-width="1.2" stroke-opacity="0.45" />',
                f'    <circle cx="{mx:.1f}" cy="{focal_cy:.1f}" r="{rad_base * 0.86:.1f}" fill="none" stroke="{ring_ink}" stroke-width="1.6" stroke-opacity="0.78" />',
                f'    <line x1="{mx:.1f}" y1="{focal_cy - rad_base * 1.30:.1f}" x2="{mx:.1f}" y2="{focal_cy - rad_base * 1.00:.1f}" stroke="{ring_ink}" stroke-width="1.4" stroke-opacity="0.72" />',
                f'    <line x1="{mx:.1f}" y1="{focal_cy + rad_base * 1.00:.1f}" x2="{mx:.1f}" y2="{focal_cy + rad_base * 1.30:.1f}" stroke="{ring_ink}" stroke-width="1.4" stroke-opacity="0.72" />',
                # Centerpiece emblem medallion
                f'    <circle cx="{mx:.1f}" cy="{focal_cy:.1f}" r="{med_r:.1f}" fill="{med_bg}" stroke="{panel_acc}" stroke-width="1.8" />',
                f"    {inline_brand_mark_group(brand, med_mark, mx - mark_sz / 2, focal_cy - mark_sz / 2, mark_sz, accent_color=pal.accent, surface_bg=med_bg)}",
            ]
        )
        if wide and motif_h >= 240:
            bar_y = motif_y + motif_h - round(34 * scale)
            sw_h = round(11 * scale)
            sw_w = round(26 * scale)
            metric_tok = _fit_svg_text(plan.accent_metric, 14)
            metric_ink = _pick_contrasting_layer(
                panel_sec,
                (pal.on_primary, pal.on_dark, pal.canvas, pal.text_primary),
                min_ratio=4.5,
            )
            motif_inner.extend(
                [
                    f'    <line x1="{motif_x + round(18 * scale)}" y1="{bar_y - round(10 * scale)}" x2="{motif_x + motif_w - round(18 * scale)}" y2="{bar_y - round(10 * scale)}" stroke="{grid_ink}" stroke-width="1" stroke-opacity="0.24" />',
                    f'    <rect x="{motif_x + round(18 * scale)}" y="{bar_y}" width="{sw_w}" height="{sw_h}" rx="{min(3, r)}" fill="{pal.primary}" stroke="{grid_ink}" stroke-width="0.8" stroke-opacity="0.55" />',
                    f'    <rect x="{motif_x + round(18 * scale) + sw_w + 6}" y="{bar_y}" width="{sw_w}" height="{sw_h}" rx="{min(3, r)}" fill="{panel_sec}" stroke="{grid_ink}" stroke-width="0.8" stroke-opacity="0.55" />',
                    f'    <rect x="{motif_x + round(18 * scale) + (sw_w + 6) * 2}" y="{bar_y}" width="{sw_w}" height="{sw_h}" rx="{min(3, r)}" fill="{panel_acc}" />',
                    (
                        f'    <text x="{motif_x + motif_w - round(18 * scale)}" y="{bar_y + sw_h - 1}" text-anchor="end" '
                        f'font-family="{_esc(pal.font_mono)}" font-size="{round(10.5 * scale)}" font-weight="700" '
                        f'fill="{metric_ink}">{_esc(metric_tok)}</text>'
                    ),
                ]
            )

    parts.append(f'  <g clip-path="url(#{motif_clip_id})">')
    parts.extend(motif_inner)
    parts.append("  </g>")
    parts.append(
        f'  <rect x="{motif_x}" y="{motif_y}" width="{motif_w}" height="{motif_h}" rx="{r}" '
        f'fill="none" stroke="{rule_col}" stroke-width="1.2" />'
    )

    # Left typography zone: Logo lockup + Kicker + Display Headline + Subtitle + Single Proof Badge
    mark_fill = pal.on_dark if is_dark else (pal.text_primary if _is_telli_brand(brand) else pal.primary)
    parts.append(
        f"  {inline_brand_mark_group(brand, mark_fill, pad, pad, round(32 * scale), accent_color=pal.accent, surface_bg=bg)}"
    )
    sc_brand = _fit_svg_text(
        brand.identity.name,
        _max_chars_for_width(text_max_w - round(42 * scale), 19 * scale, bold=True),
    )
    parts.append(
        f'  <text x="{pad + round(42 * scale)}" y="{pad + round(23 * scale)}" '
        f'font-family="{_esc(pal.font_editorial if _is_telli_brand(brand) else pal.font_heading)}" '
        f'font-size="{round(19 * scale)}" font-weight="600" fill="{fg_main}">{_esc(sc_brand)}</text>'
    )

    kicker_y = pad + round(68 * scale)
    sc_kicker = _fit_svg_text(
        plan.kicker,
        _max_chars_for_width(text_max_w - round(30 * scale), 10.5 * scale, mono=True, tracked=True),
    )
    parts.extend(
        [
            f'  <rect x="{pad}" y="{kicker_y - round(10 * scale)}" width="{round(22 * scale)}" height="3" fill="{pal.accent}" />',
            (f'  <text x="{pad + round(30 * scale)}" y="{kicker_y}" font-family="{_esc(pal.font_mono)}" '
            f'font-size="{round(10.5 * scale)}" font-weight="700" letter-spacing="0.1em" '
            f'fill="{fg_muted}">{_esc(sc_kicker)}</text>'),
        ]
    )

    badge_y = (H - pad - round(42 * scale)) if wide else (motif_y - round(46 * scale))
    head_y = kicker_y + round(44 * scale)
    head_lh = round(38 * scale)
    sub_lh = round(21 * scale)
    max_head_chars = _max_chars_for_width(text_max_w, 32 * scale, bold=True)
    # Cap headline lines dynamically so subtitle never collides with the focal proof badge
    avail_text_h = max(head_lh, badge_y - head_y - round(12 * scale))
    max_head_lines = 3 if avail_text_h >= (3 * head_lh + sub_lh + round(14 * scale)) else 2
    head_lines = _wrap_svg_text(plan.title, max_chars=max_head_chars, max_lines=max_head_lines)
    parts.append(
        "  "
        + _svg_multiline_text(
            pad,
            head_y,
            head_lines,
            line_height=head_lh,
            font_family=pal.font_heading,
            font_size=round(32 * scale),
            fill=fg_main,
            font_weight="700",
            letter_spacing="-0.025em",
        )
    )

    sub_y = head_y + len(head_lines) * head_lh + round(10 * scale)
    avail_sub_h = badge_y - sub_y - round(10 * scale)
    if avail_sub_h >= sub_lh:
        max_sub_chars = _max_chars_for_width(text_max_w, 14.5 * scale)
        sub_lines = _wrap_svg_text(
            plan.subtitle,
            max_chars=max_sub_chars,
            max_lines=max(1, min(2, int(avail_sub_h / max(1, sub_lh)))),
        )
        parts.append(
            "  "
            + _svg_multiline_text(
                pad,
                sub_y,
                sub_lines,
                line_height=sub_lh,
                font_family=pal.font_editorial if is_editorial_modern_brand(brand) else pal.font_body,
                font_size=round(14.5 * scale),
                fill=fg_muted,
                font_weight="400",
            )
        )

    # Focal Proof Badge + Domain strip
    badge_txt = _fit_svg_text(
        f"{plan.accent_metric}  ·  {plan.callout_label}",
        _max_chars_for_width(text_max_w - round(28 * scale), 11 * scale, mono=True),
    )
    badge_w = min(text_max_w, max(round(140 * scale), round((len(badge_txt) * 7.2 + 28) * scale)))
    domain_txt = _fit_svg_text(
        _extract_domain(brand.source_url) or brand.brand_id,
        _max_chars_for_width(text_max_w, 10 * scale, mono=True),
    )
    parts.extend(
        [
            f'  <rect x="{pad}" y="{badge_y}" width="{badge_w}" height="{round(34 * scale)}" rx="{min(8, r)}" fill="{pal.accent}" />',
            (f'  <text x="{pad + round(14 * scale)}" y="{badge_y + round(21 * scale)}" '
            f'font-family="{_esc(pal.font_mono)}" font-size="{round(11 * scale)}" font-weight="700" '
            f'fill="{pal.on_accent}">{_esc(badge_txt)}</text>'),
            (f'  <text x="{pad}" y="{H - round(16 * scale)}" font-family="{_esc(pal.font_mono)}" '
            f'font-size="{round(10 * scale)}" fill="{fg_muted}">{_esc(domain_txt)}</text>'),
        ]
    )

    return _svg_open(W, H, f"{brand.identity.name} — {plan.title}") + "\n" + "\n".join(parts) + "\n</svg>\n"


def _render_logo_lockup(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    pal: _SvgPalette,
    plan: SvgScenePlan,
    W: int,
    H: int,
    uid: str,
) -> str:
    """Brand identity lockup specimen showing light + dark surface lockups, clearspace guides, and WCAG swatches."""
    is_dark = plan.surface_theme == "dark"
    bg = pal.dark_surface if is_dark else pal.canvas
    fg_main = pal.on_dark if is_dark else pal.text_primary
    fg_muted = pal.dark_muted if is_dark else pal.text_secondary
    rule_col = pal.dark_border if is_dark else pal.border
    r = pal.radius_px
    scale = max(0.95, min(1.38, min(W / 800.0, H / 500.0)))
    pad = round(28 * scale)
    inner_w = W - 2 * pad

    lk_kicker = _fit_svg_text(
        plan.kicker,
        _max_chars_for_width(inner_w * 0.56, 10 * scale, mono=True, tracked=True),
    )
    parts: list[str] = [
        f'  <rect width="{W}" height="{H}" fill="{bg}" />',
        (f'  <text x="{pad}" y="{pad + round(14 * scale)}" font-family="{_esc(pal.font_mono)}" '
        f'font-size="{round(10 * scale)}" font-weight="700" letter-spacing="0.1em" fill="{fg_muted}">'
        f'{_esc(lk_kicker)}</text>'),
        (f'  <text x="{W - pad}" y="{pad + round(14 * scale)}" text-anchor="end" '
        f'font-family="{_esc(pal.font_mono)}" font-size="{round(10 * scale)}" fill="{fg_muted}">'
        f'{_esc(ctx.style_archetype)} · radius {pal.radius_px}px</text>'),
        (f'  <line x1="{pad}" y1="{pad + round(26 * scale)}" x2="{W - pad}" y2="{pad + round(26 * scale)}" '
        f'stroke="{rule_col}" stroke-width="1" />'),
    ]

    # Dual Light & Dark Surface Lockup Panels
    panels_top = pad + round(42 * scale)
    swatch_h = round(112 * scale)
    panels_h = H - panels_top - pad - swatch_h - round(18 * scale)
    stacked = (W / H) < 1.15
    gap = round(18 * scale)

    if stacked:
        pw = inner_w
        ph = (panels_h - gap) / 2.0
        light_xy = (pad, panels_top)
        dark_xy = (pad, panels_top + ph + gap)
    else:
        pw = (inner_w - gap) / 2.0
        ph = panels_h
        light_xy = (pad, panels_top)
        dark_xy = (pad + pw + gap, panels_top)

    word_font = pal.font_editorial if _is_telli_brand(brand) else pal.font_heading
    mark_sz = round(38 * scale)
    word_avail_w = max(90.0, pw - round(88 * scale) - mark_sz)
    raw_name = brand.identity.name.strip()
    word_sz = round(26 * scale)
    for cand_sz in (26, 21, 17, 14):
        if len(raw_name) <= _max_chars_for_width(word_avail_w, cand_sz * scale, bold=True):
            word_sz = round(cand_sz * scale)
            break
        word_sz = round(14 * scale)
    fitted_wordmark = _fit_svg_text(raw_name, _max_chars_for_width(word_avail_w, float(word_sz), bold=True))

    # Panel 1: Light Surface Lockup with clearspace guide
    lx, ly = light_xy
    l_mark_col = pal.text_primary if _is_telli_brand(brand) else pal.primary
    l_mid_y = ly + ph / 2.0
    parts.extend(
        [
            (f'  <rect x="{lx:.1f}" y="{ly:.1f}" width="{pw:.1f}" height="{ph:.1f}" rx="{r}" '
            f'fill="{pal.background}" stroke="{pal.border}" stroke-width="1.2" />'),
            (f'  <text x="{lx + round(16 * scale):.1f}" y="{ly + round(22 * scale):.1f}" '
            f'font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" font-weight="700" '
            f'fill="{pal.text_secondary}">LIGHT SURFACE  ·  {pal.background}</text>'),
            # Clearspace dashed box
            (f'  <rect x="{lx + round(22 * scale):.1f}" y="{l_mid_y - round(34 * scale):.1f}" '
            f'width="{pw - round(44 * scale):.1f}" height="{round(68 * scale)}" '
            f'fill="none" stroke="{pal.border}" stroke-width="1" stroke-dasharray="4,4" />'),
            f"  {inline_brand_mark_group(brand, l_mark_col, lx + round(36 * scale), l_mid_y - mark_sz / 2.0, mark_sz, accent_color=pal.accent, surface_bg=pal.background)}",
            (f'  <text x="{lx + round(48 * scale) + mark_sz:.1f}" y="{l_mid_y + round(word_sz * 0.34):.1f}" '
            f'font-family="{_esc(word_font)}" font-size="{word_sz}" font-weight="700" '
            f'letter-spacing="-0.02em" fill="{pal.text_primary}">{_esc(fitted_wordmark)}</text>'),
            (f'  <text x="{lx + pw - round(16 * scale):.1f}" y="{ly + ph - round(14 * scale):.1f}" text-anchor="end" '
            f'font-family="{_esc(pal.font_mono)}" font-size="{round(9 * scale)}" fill="{pal.text_secondary}">CLEARSPACE ≥ 1x MARK</text>'),
        ]
    )

    # Panel 2: Dark Surface Lockup
    dx, dy = dark_xy
    d_mark_col = pal.primary if (is_retail_or_fashion_brand(brand) or is_transport_or_logistics_brand(brand)) else "#FFFFFF"
    d_mid_y = dy + ph / 2.0
    parts.extend(
        [
            (f'  <rect x="{dx:.1f}" y="{dy:.1f}" width="{pw:.1f}" height="{ph:.1f}" rx="{r}" '
            f'fill="{pal.dark_surface}" stroke="{pal.dark_border}" stroke-width="1.2" />'),
            (f'  <text x="{dx + round(16 * scale):.1f}" y="{dy + round(22 * scale):.1f}" '
            f'font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" font-weight="700" '
            f'fill="{pal.dark_muted}">DARK SURFACE  ·  {pal.dark_surface}</text>'),
            (f'  <rect x="{dx + round(22 * scale):.1f}" y="{d_mid_y - round(34 * scale):.1f}" '
            f'width="{pw - round(44 * scale):.1f}" height="{round(68 * scale)}" '
            f'fill="none" stroke="{pal.dark_border}" stroke-width="1" stroke-dasharray="4,4" />'),
            f"  {inline_brand_mark_group(brand, d_mark_col, dx + round(36 * scale), d_mid_y - mark_sz / 2.0, mark_sz, accent_color=pal.accent, surface_bg=pal.dark_surface)}",
            (f'  <text x="{dx + round(48 * scale) + mark_sz:.1f}" y="{d_mid_y + round(word_sz * 0.34):.1f}" '
            f'font-family="{_esc(word_font)}" font-size="{word_sz}" font-weight="700" '
            f'letter-spacing="-0.02em" fill="{pal.on_dark}">{_esc(fitted_wordmark)}</text>'),
            (f'  <text x="{dx + pw - round(16 * scale):.1f}" y="{dy + ph - round(14 * scale):.1f}" text-anchor="end" '
            f'font-family="{_esc(pal.font_mono)}" font-size="{round(9 * scale)}" fill="{pal.dark_muted}">INVERTED POLARITY</text>'),
        ]
    )

    # Bottom Swatch & Active Typography Strip (strictly non-avoided font labels!)
    sw_top = H - pad - swatch_h
    sw_items = [
        ("PRIMARY", pal.primary, pal.on_primary),
        ("SECONDARY", pal.secondary, pal.on_secondary),
        ("ACCENT", pal.accent, pal.on_accent),
        ("INK", pal.text_primary, best_contrast_text(pal.text_primary, brand)),
    ]
    sw_gap = round(12 * scale)
    sw_strip_w = round(inner_w * 0.62)
    sw_w = (sw_strip_w - sw_gap * (len(sw_items) - 1)) / len(sw_items)
    sw_h = round(68 * scale)

    for idx, (role_lbl, hx, fg_hx) in enumerate(sw_items):
        sx = pad + idx * (sw_w + sw_gap)
        ratio = wcag_contrast(fg_hx, hx)
        parts.extend(
            [
                f'  <rect x="{sx:.1f}" y="{sw_top}" width="{sw_w:.1f}" height="{sw_h}" rx="{min(6, r)}" fill="{hx}" />',
                (f'  <text x="{sx + round(10 * scale):.1f}" y="{sw_top + round(22 * scale)}" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(8.5 * scale)}" font-weight="700" '
                f'fill="{fg_hx}">{_esc(_fit_svg_text(role_lbl, _max_chars_for_width(sw_w - round(16 * scale), 8.5 * scale, mono=True)))}</text>'),
                (f'  <text x="{sx + round(10 * scale):.1f}" y="{sw_top + round(42 * scale)}" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(10.5 * scale)}" font-weight="700" '
                f'fill="{fg_hx}">{hx}</text>'),
                (f'  <text x="{sx + round(10 * scale):.1f}" y="{sw_top + round(58 * scale)}" '
                f'font-family="{_esc(pal.font_mono)}" font-size="{round(8.5 * scale)}" '
                f'fill="{fg_hx}">{ratio:.1f}:1</text>'),
            ]
        )

    # Typography specimen block right of swatches (strictly using non-avoided labels!)
    ty_x = pad + sw_strip_w + round(20 * scale)
    ty_w = inner_w - sw_strip_w - round(20 * scale)
    ty_inner_w = max(80.0, ty_w - round(28 * scale))
    disp_lbl = _fit_svg_text(f"Display: {pal.heading_font_label}", _max_chars_for_width(ty_inner_w, 12 * scale, bold=True))
    body_lbl = _fit_svg_text(f"Body: {pal.body_font_label}", _max_chars_for_width(ty_inner_w, 11 * scale))
    mono_lbl = _fit_svg_text(f"Mono: {pal.mono_font_label}", _max_chars_for_width(ty_inner_w, 9.5 * scale, mono=True))
    lk_footer = _fit_svg_text(
        f"{brand.identity.name}  ·  Primary {pal.primary}  ·  Accent {pal.accent}",
        _max_chars_for_width(inner_w, 9.5 * scale, mono=True),
    )
    parts.extend(
        [
            (f'  <rect x="{ty_x:.1f}" y="{sw_top}" width="{ty_w:.1f}" height="{sw_h}" rx="{min(6, r)}" '
            f'fill="{pal.dark_card if is_dark else pal.surface}" stroke="{rule_col}" stroke-width="1" />'),
            (f'  <text x="{ty_x + round(14 * scale):.1f}" y="{sw_top + round(24 * scale)}" '
            f'font-family="{_esc(pal.font_heading)}" font-size="{round(12 * scale)}" font-weight="700" '
            f'fill="{fg_main}">{_esc(disp_lbl)}</text>'),
            (f'  <text x="{ty_x + round(14 * scale):.1f}" y="{sw_top + round(43 * scale)}" '
            f'font-family="{_esc(pal.font_body)}" font-size="{round(11 * scale)}" '
            f'fill="{fg_muted}">{_esc(body_lbl)}</text>'),
            (f'  <text x="{ty_x + round(14 * scale):.1f}" y="{sw_top + round(59 * scale)}" '
            f'font-family="{_esc(pal.font_mono)}" font-size="{round(9.5 * scale)}" '
            f'fill="{fg_muted}">{_esc(mono_lbl)}</text>'),
            (f'  <text x="{pad}" y="{H - round(12 * scale)}" font-family="{_esc(pal.font_mono)}" '
            f'font-size="{round(9.5 * scale)}" fill="{fg_muted}">'
            f'{_esc(lk_footer)}</text>'),
        ]
    )

    return _svg_open(W, H, f"{brand.identity.name} — Brand Identity Lockup") + "\n" + "\n".join(parts) + "\n</svg>\n"


# ---------------------------------------------------------------------------
# 5. Sanitization, Auto-Remediation & Sebastian CIEDE2000 Verification Gate
# ---------------------------------------------------------------------------


_XML_BARE_AMP_RE = re.compile(r"&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)")
_XML_BARE_LT_RE = re.compile(r"<(?!/?[a-zA-Z_][\w:.-]*(?:[\s/>]|$)|!--|!\[CDATA\[|\?)")
_SVG_TAG_TOKEN_RE = re.compile(r"(<!--.*?-->|<!\[CDATA\[.*?\]\]>|<\?.*?\?>|<[^>]+>)", re.DOTALL)
_NUMERIC_DIM_RE = re.compile(r"^\s*(\d+(?:\.\d+)?)(?:px)?\s*$", re.IGNORECASE)


def _sanitize_svg_xml_text(svg_content: str) -> str:
    """Escape raw unescaped `&`, `<`, and `>` inside SVG text nodes while preserving valid XML tags & entities."""
    cleaned = _XML_BARE_AMP_RE.sub("&amp;", svg_content or "")
    cleaned = _XML_BARE_LT_RE.sub("&lt;", cleaned)
    parts: list[str] = []
    pos = 0
    for match in _SVG_TAG_TOKEN_RE.finditer(cleaned):
        start, end = match.span()
        if start > pos:
            text_chunk = cleaned[pos:start].replace("<", "&lt;").replace(">", "&gt;")
            parts.append(text_chunk)
        parts.append(match.group(0))
        pos = end
    if pos < len(cleaned):
        parts.append(cleaned[pos:].replace("<", "&lt;").replace(">", "&gt;"))
    return "".join(parts)


def enforce_svg_geometry(
    svg_content: str,
    *,
    default_width: int = 800,
    default_height: int = 500,
) -> str:
    """Guarantee explicit numeric `viewBox`, matching `width`/`height`, and `preserveAspectRatio="xMidYMid meet"`."""
    if not svg_content or "<svg" not in svg_content:
        return svg_content

    def _patch_root(match: re.Match[str]) -> str:
        attrs = match.group(1) or ""
        closing = match.group(2)

        def _get_attr(name: str) -> str | None:
            m = re.search(rf'\b{re.escape(name)}\s*=\s*(?:"([^"]*)"|\'([^\']*)\')', attrs, re.IGNORECASE)
            if not m:
                return None
            return m.group(1) if m.group(1) is not None else m.group(2)

        def _set_or_replace_attr(attr_blob: str, name: str, value: str) -> str:
            pat = re.compile(rf'\b{re.escape(name)}\s*=\s*(?:"[^"]*"|\'[^\']*\')', re.IGNORECASE)
            if pat.search(attr_blob):
                return pat.sub(f'{name}="{value}"', attr_blob, count=1)
            return f'{attr_blob.rstrip()} {name}="{value}"'

        vb_raw = _get_attr("viewBox")
        vb_nums: list[float] | None = None
        if vb_raw:
            tokens = re.split(r"[\s,]+", vb_raw.strip())
            if len(tokens) == 4:
                try:
                    parsed = [float(t) for t in tokens]
                    if parsed[2] > 0 and parsed[3] > 0:
                        vb_nums = parsed
                except ValueError:
                    vb_nums = None

        w_raw = _get_attr("width")
        h_raw = _get_attr("height")
        w_match = _NUMERIC_DIM_RE.match(w_raw or "")
        h_match = _NUMERIC_DIM_RE.match(h_raw or "")

        if vb_nums is not None:
            vb_w = round(vb_nums[2]) if vb_nums[2].is_integer() else round(vb_nums[2], 2)
            vb_h = round(vb_nums[3]) if vb_nums[3].is_integer() else round(vb_nums[3], 2)
        else:
            vb_w = max(1, round(float(w_match.group(1)))) if w_match and float(w_match.group(1)) > 0 else default_width
            vb_h = max(1, round(float(h_match.group(1)))) if h_match and float(h_match.group(1)) > 0 else default_height
            attrs = _set_or_replace_attr(attrs, "viewBox", f"0 0 {vb_w} {vb_h}")

        if not _get_attr("xmlns"):
            attrs = _set_or_replace_attr(attrs, "xmlns", "http://www.w3.org/2000/svg")

        if not w_match or float(w_match.group(1)) <= 0:
            attrs = _set_or_replace_attr(attrs, "width", str(vb_w))
        if not h_match or float(h_match.group(1)) <= 0:
            attrs = _set_or_replace_attr(attrs, "height", str(vb_h))

        if not _get_attr("preserveAspectRatio"):
            attrs = _set_or_replace_attr(attrs, "preserveAspectRatio", "xMidYMid meet")

        return f"<svg{attrs}{closing}"

    return re.sub(r"<svg\b([^>]*?)(/?>)", _patch_root, svg_content, count=1, flags=re.IGNORECASE | re.DOTALL)


def _deep_sanitize_svg(
    brand: BrandMaster,
    svg_content: str,
    *,
    default_width: int = 800,
    default_height: int = 500,
) -> str:
    """Apply `sanitize_svg_tokens`, strict root SVG geometry, XML escaping, and CIEDE2000/font remediation."""
    cleaned = sanitize_svg_tokens(brand, svg_content)
    cleaned = _sanitize_svg_xml_text(cleaned)
    cleaned = enforce_svg_geometry(cleaned, default_width=default_width, default_height=default_height)
    c = brand.visuals.colors
    avoid_colors = list(brand.onboarding.avoid.colors) if brand.onboarding else []
    avoid_fonts = list(brand.onboarding.avoid.fonts) if brand.onboarding else []
    safe_font_repl = _resolve_non_avoided_font_name(brand, "heading")

    # 1. Replace any avoided font (handles cases like Deutsche Bahn where heading_font itself is in avoid.fonts)
    for bad_font in avoid_fonts:
        if bad_font.strip():
            cleaned = re.sub(
                rf"\b{re.escape(bad_font.strip())}\b",
                safe_font_repl,
                cleaned,
                flags=re.IGNORECASE,
            )

    # 2. Replace any hex that matches or falls within CIEDE2000 <= 2.2 of an avoided/accident color, or slop slate
    def _replace_hex(match: re.Match[str]) -> str:
        hx = _norm_hex(match.group(0))
        if hx in SLOP_DARK_HEXES and hx not in {
            _norm_hex(c.primary),
            _norm_hex(c.secondary),
            _norm_hex(c.text_primary),
        }:
            return _norm_hex(c.text_primary)
        for bad in (*avoid_colors, "#0000EE"):
            if not bad or not bad.startswith("#"):
                continue
            bad_norm = _norm_hex(bad)
            try:
                if hx == bad_norm or delta_e_00(hx, bad_norm) <= 2.2:
                    return _norm_hex(c.text_primary) if bad_norm == "#000000" else _norm_hex(c.primary)
            except (ValueError, TypeError) as exc:
                logger.debug("Skipping hex remediation check for %s vs %s: %s", hx, bad_norm, exc)
                continue
        return match.group(0)

    cleaned = HEX_PATTERN.sub(_replace_hex, cleaned)
    return cleaned


def _extract_svg_colors_and_fonts(svg_content: str) -> tuple[list[str], list[str]]:
    hexes: list[str] = []
    for m in HEX_PATTERN.finditer(svg_content):
        hx = _norm_hex(m.group(0))
        if hx not in hexes:
            hexes.append(hx)
    fonts: list[str] = []
    for m in re.finditer(r'font-family="([^"]+)"', svg_content):
        for raw_f in m.group(1).split(","):
            clean_f = html.unescape(raw_f).strip().strip("'\"")
            if clean_f and clean_f not in fonts:
                fonts.append(clean_f)
    return hexes, fonts


def _evaluate_svg_sebastian_rules(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    svg_markup: str,
) -> tuple[bool, list[dict[str, Any]]]:
    """Run Sebastian's exact CIEDE2000 & font `check_spec` rules against every color and font in `svg_markup`."""
    svg_hexes, svg_fonts = _extract_svg_colors_and_fonts(svg_markup)
    avoid_fonts_lower = {f.strip().lower() for f in ctx.avoid_fonts}
    safe_heading = _resolve_non_avoided_font_name(brand, "heading")

    # Normalize tokens/rules if a brand's raw onboarding JSON has a self-contradictory heading_font in avoid.fonts
    eval_tokens: dict[str, dict[str, Any]] = {
        k: dict(v) for k, v in ctx.token_bundle.tokens_by_path.items()
    }
    eval_rules: list[SebastianRule] = []
    for rule in ctx.token_bundle.rules:
        spec = dict(rule.check_spec)
        if spec.get("type") == "font_family":
            expected_f = str(spec.get("expected", ""))
            banned_f = {str(b).strip().lower() for b in spec.get("banned", [])}
            if expected_f.strip().lower() in banned_f or expected_f.strip().lower() in avoid_fonts_lower:
                spec["expected"] = safe_heading
                tok_path = str(spec.get("token", "font.heading"))
                if tok_path in eval_tokens:
                    eval_tokens[tok_path]["value"] = safe_heading
        eval_rules.append(rule.model_copy(update={"check_spec": spec}))

    report = evaluate_sebastian_rules(
        brand=brand,
        tokens_by_path=eval_tokens,
        rules=eval_rules,
        candidate_colors=svg_hexes,
        candidate_fonts=svg_fonts,
        accident_colors=ctx.token_bundle.accident_tokens_isolated or ["#0000EE"],
    )
    return report.passed, [f.model_dump(mode="json") for f in report.findings]


def _verify_svg_contrast(pal: _SvgPalette, surface_theme: Literal["light", "dark"]) -> bool:
    bg = pal.dark_surface if surface_theme == "dark" else pal.canvas
    card_bg = pal.dark_card if surface_theme == "dark" else pal.surface
    fg = pal.on_dark if surface_theme == "dark" else pal.text_primary
    fg_sub = pal.dark_muted if surface_theme == "dark" else pal.text_secondary
    return (
        wcag_contrast(fg, bg) >= 4.5
        and wcag_contrast(fg_sub, bg) >= 4.5
        and wcag_contrast(fg, card_bg) >= 4.5
        and wcag_contrast(fg_sub, card_bg) >= 4.5
        and wcag_contrast(pal.on_dark, pal.dark_surface) >= 4.5
        and wcag_contrast(pal.on_primary, pal.primary) >= 3.0
        and wcag_contrast(pal.on_accent, pal.accent) >= 3.0
    )


# ---------------------------------------------------------------------------
# 6. Public Entrypoints — Plan, Refine, Render & `generate_branded_svg`
# ---------------------------------------------------------------------------


def plan_branded_svg_scene(
    brand: BrandMaster,
    prompt: str,
    *,
    category: SvgCategory = "auto",
    surface_theme: Literal["auto", "light", "dark"] = "auto",
    model_override: str | None = None,
    brand_path: str | Path | None = None,
    ctx: BrandDesignContext | None = None,
) -> tuple[SvgScenePlan, str, str]:
    """Plan a structured `SvgScenePlan` for Plan Gate preview before vector rendering."""
    resolved_ctx = ctx or build_brand_design_context(brand, brand_path=brand_path, query=prompt)
    resolved_category = route_svg_category(brand, prompt, requested=category)
    return plan_svg_scene(
        brand=brand,
        ctx=resolved_ctx,
        prompt=prompt,
        category=resolved_category,
        surface_theme=surface_theme,
        model_override=model_override,
    )


def _scrub_scene_plan_text(brand: BrandMaster, ctx: BrandDesignContext, text: str) -> str:
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    for bad_phrase in ctx.voice_guardrails.get("banned_phrases", []):
        if bad_phrase and bad_phrase.strip():
            cleaned = re.sub(rf"\b{re.escape(bad_phrase.strip())}\b", "verified", cleaned, flags=re.IGNORECASE)
    for bad_hex in ctx.avoid_colors:
        if bad_hex and bad_hex.strip():
            cleaned = re.sub(re.escape(bad_hex.strip()), "", cleaned, flags=re.IGNORECASE)
    safe_font = _resolve_non_avoided_font_name(brand, "heading")
    for bad_font in ctx.avoid_fonts:
        if bad_font and bad_font.strip():
            cleaned = re.sub(rf"\b{re.escape(bad_font.strip())}\b", safe_font, cleaned, flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", cleaned).strip(" ·,-")


def refine_svg_scene_plan(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    plan: SvgScenePlan,
    directives: list[dict[str, Any]],
    human_feedback: str = "",
    *,
    model_override: str | None = None,
) -> SvgScenePlan:
    """Surgically refine an `SvgScenePlan` from Vision QA directives or human feedback (live Gemini + offline fallback)."""
    from src.agents.gemini_client import generate_structured, is_gemini_configured

    model_name = model_override or DEFAULT_SVG_PLANNER_MODEL
    if is_gemini_configured():
        avoid_colors_str = ", ".join(ctx.avoid_colors) or "none"
        avoid_fonts_str = ", ".join(ctx.avoid_fonts) or "none"
        system_prompt = (
            f"You are the Neon SVG Studio art director refining an `SvgScenePlan` for {brand.identity.name}. "
            f"Address only the targeted Vision QA directives and human feedback while keeping category='{plan.category}' "
            f"unless explicitly changed. Keep title <= 8 crisp words, subtitle <= 14 words, and 3-4 concrete nodes "
            f"with keys 'label', 'metric', 'detail'. Never emit banned phrases "
            f"({', '.join(ctx.voice_guardrails.get('banned_phrases', [])[:8]) or 'none'}), "
            f"rejected colors ({avoid_colors_str}), or rejected fonts ({avoid_fonts_str})."
        )
        user_prompt = (
            f"Current SvgScenePlan:\n{plan.model_dump_json(indent=2)}\n\n"
            f"QA Directives:\n{directives}\n\n"
            f"Human Feedback: {human_feedback or 'None'}\n\n"
            f"Verified Metrics: {ctx.verified_metrics[:4]}"
        )
        refined = generate_structured(
            model_name=model_name,
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            schema=SvgScenePlan,
            temperature=0.2,
        )
        if isinstance(refined, SvgScenePlan):
            if not refined.nodes or len(refined.nodes) < 3:
                refined.nodes = list(plan.nodes)
            refined.title = _scrub_scene_plan_text(brand, ctx, refined.title) or plan.title
            refined.subtitle = _scrub_scene_plan_text(brand, ctx, refined.subtitle) or plan.subtitle
            refined.callout_label = _scrub_scene_plan_text(brand, ctx, refined.callout_label) or plan.callout_label
            return refined

    updated = plan.model_copy(deep=True)
    directive_blob = " ".join(
        str(d.get("description") or d.get("message") or d.get("remediation") or d.get("instruction") or "")
        for d in (directives or [])
        if isinstance(d, dict)
    ).lower()
    feedback_clean = _scrub_scene_plan_text(brand, ctx, human_feedback)
    combined_lower = f"{directive_blob} {feedback_clean.lower()}"

    if any(k in combined_lower for k in ("dark mode", "dark theme", "dark surface", "switch to dark")):
        updated.surface_theme = "dark"
    elif any(k in combined_lower for k in ("light mode", "light theme", "light canvas", "switch to light")):
        updated.surface_theme = "light"

    if any(k in combined_lower for k in ("overflow", "shorter", "concise", "headline", "crowding", "clip")):
        words = updated.title.split()
        if len(words) > 6:
            updated.title = " ".join(words[:6]).rstrip(",;:-—")
        sub_words = updated.subtitle.split()
        if len(sub_words) > 12:
            updated.subtitle = " ".join(sub_words[:12]).rstrip(",;:-—")

    if ctx.verified_metrics and (not updated.accent_metric or "metric" in combined_lower):
        updated.accent_metric = ctx.verified_metrics[0]["value"]
        updated.callout_label = _fit_svg_text(
            _recover_full_metric_label(brand, ctx.verified_metrics[0]["label"]),
            56,
        )

    for directive in directives or []:
        if not isinstance(directive, dict):
            continue
        field_name = str(directive.get("field") or directive.get("target") or "").strip()
        val = directive.get("replacement") or directive.get("value")
        if field_name in {"title", "subtitle", "kicker", "accent_metric", "callout_label", "visual_motif"} and isinstance(val, str) and val.strip():
            setattr(updated, field_name, _scrub_scene_plan_text(brand, ctx, val))

    if feedback_clean and not any(
        k in feedback_clean.lower()
        for k in ("dark mode", "dark theme", "light mode", "light theme")
    ):
        if any(k in feedback_clean.lower() for k in ("title", "headline")):
            cleaned_title = _clean_prompt_to_headline(feedback_clean, brand)
            if cleaned_title:
                updated.title = cleaned_title
        else:
            updated.subtitle = _fit_svg_text(feedback_clean, 108)

    updated.title = _scrub_scene_plan_text(brand, ctx, updated.title) or plan.title
    updated.subtitle = _scrub_scene_plan_text(brand, ctx, updated.subtitle) or plan.subtitle
    updated.kicker = _scrub_scene_plan_text(brand, ctx, updated.kicker) or plan.kicker
    updated.callout_label = _scrub_scene_plan_text(brand, ctx, updated.callout_label) or plan.callout_label
    normalized_nodes: list[dict[str, str]] = []
    for idx, node in enumerate(updated.nodes[:4]):
        normalized_nodes.append(
            {
                "label": _fit_svg_text(
                    _scrub_scene_plan_text(brand, ctx, str(node.get("label") or f"Stage 0{idx + 1}")),
                    44,
                ),
                "metric": _fit_svg_text(
                    _scrub_scene_plan_text(brand, ctx, str(node.get("metric") or f"0{idx + 1}")),
                    24,
                ),
                "detail": _fit_svg_text(
                    _scrub_scene_plan_text(brand, ctx, str(node.get("detail") or "")),
                    180,
                ),
            }
        )
    if len(normalized_nodes) >= 3:
        updated.nodes = normalized_nodes
    return updated


def render_branded_svg_from_plan(
    brand: BrandMaster,
    plan: SvgScenePlan,
    prompt: str = "",
    *,
    aspect_ratio: str = "16:10",
    asset_id: str | None = None,
    output_dir: str | Path | None = None,
    model_used: str = DEFAULT_SVG_PLANNER_MODEL,
    mode: str = "deterministic_studio_svg",
    brand_path: str | Path | None = None,
    ctx: BrandDesignContext | None = None,
    record_memory: bool = True,
) -> GeneratedSvgAsset:
    """Render, sanitize, lint, rasterize, and pixel-audit a branded SVG asset from a planned `SvgScenePlan`."""
    resolved_prompt = (prompt or plan.title or brand.identity.name).strip()
    resolved_ctx = ctx or build_brand_design_context(brand, brand_path=brand_path, query=resolved_prompt)
    pal = _compile_svg_palette(brand, resolved_ctx)
    resolved_category = plan.category
    width, height = _resolve_viewbox(aspect_ratio)

    resolved_asset_id = asset_id or f"svg-{brand.brand_id}-{resolved_category[:6]}-{uuid.uuid4().hex[:8]}"
    uid = re.sub(r"[^a-zA-Z0-9_-]", "", resolved_asset_id)[-12:] or uuid.uuid4().hex[:8]

    renderers = {
        "editorial_illustration": _render_editorial_illustration,
        "technical_blueprint": _render_technical_blueprint,
        "system_architecture": _render_system_architecture,
        "data_infographic": _render_data_infographic,
        "social_card": _render_social_card,
        "logo_lockup": _render_logo_lockup,
    }
    raw_svg = renderers[resolved_category](brand, resolved_ctx, pal, plan, width, height, uid)

    # Mandatory Sanitization + Geometry Lock + DESIGN.md Lint + Auto-Remediation Loop
    svg_markup = _deep_sanitize_svg(brand, raw_svg, default_width=width, default_height=height)
    lint_report = lint_svg_against_design_md(
        brand, svg_markup, artifact_label=f"{resolved_asset_id}.svg"
    )
    if not lint_report.passed:
        svg_markup = _deep_sanitize_svg(brand, svg_markup, default_width=width, default_height=height)
        lint_report = lint_svg_against_design_md(
            brand, svg_markup, artifact_label=f"{resolved_asset_id}.svg"
        )

    seb_passed, _seb_findings = _evaluate_svg_sebastian_rules(brand, resolved_ctx, svg_markup)
    contrast_ok = _verify_svg_contrast(pal, plan.surface_theme)

    # Write SVG to disk
    out_dir = Path(output_dir) if output_dir else DEFAULT_ASSETS_DIR
    if not out_dir.is_absolute():
        out_dir = PROJECT_ROOT / out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{resolved_asset_id}.svg"
    out_path.write_text(svg_markup, encoding="utf-8")

    try:
        rel = out_path.resolve().relative_to(DEFAULT_OUTPUT_DIR.resolve())
        svg_url = f"/outputs/{rel.as_posix()}"
    except ValueError:
        svg_url = f"/outputs/assets/{out_path.name}"

    # Rasterize SVG preview to PNG & run deterministic Pillow pixel audit for Vision QA
    raster_preview_path: str | None = None
    raster_preview_url: str | None = None
    vision_qa: dict[str, Any] = {}
    try:
        png_path = rasterize_svg_to_png(out_path, width=1024)
        if png_path is not None and png_path.is_file():
            raster_preview_path = str(png_path)
            try:
                rel_png = png_path.resolve().relative_to(DEFAULT_OUTPUT_DIR.resolve())
                raster_preview_url = f"/outputs/{rel_png.as_posix()}"
            except ValueError:
                raster_preview_url = f"/outputs/assets/{png_path.name}"
            pixel_audit = audit_raster_image_pixels(
                png_path,
                avoid_hexes=resolved_ctx.avoid_colors,
            )
            vision_qa = {
                "pixel_audit": pixel_audit.model_dump(mode="json"),
                "passed": pixel_audit.passed,
                "score": pixel_audit.score,
                "issues": list(pixel_audit.issues),
            }
    except Exception as exc:  # noqa: BLE001
        logger.debug("SVG raster preview / pixel audit skipped for %s: %s", out_path, exc)

    enriched = build_enriched_visual_prompt(
        brand,
        resolved_prompt,
        kind=f"svg_{resolved_category}",
        surface_theme=plan.surface_theme,
    )

    tokens_bound = {
        "color.primary": pal.primary,
        "color.secondary": pal.secondary,
        "color.accent": pal.accent,
        "color.background": pal.background,
        "color.canvas": pal.canvas,
        "color.surface": pal.surface,
        "color.text": pal.text_primary,
        "color.dark_surface": pal.dark_surface,
        "font.heading": pal.heading_font_label,
        "font.body": pal.body_font_label,
        "font.mono": pal.mono_font_label,
        "layout.borderRadius": f"{pal.radius_px}px",
    }

    if record_memory:
        try:
            record_artifact_memory(
                brand_id=brand.brand_id,
                artifact_type=f"svg_{resolved_category}",
                summary=(
                    f"Generated {resolved_category} SVG '{plan.title}' ({width}x{height}, {plan.surface_theme}) "
                    f"— DESIGN.md lint {lint_report.score}/100, Sebastian rules={'PASS' if seb_passed else 'FAIL'}."
                ),
            )
        except (OSError, ValueError, RuntimeError) as exc:
            logger.debug("Qontext artifact memory recording skipped for %s: %s", resolved_asset_id, exc)

    return GeneratedSvgAsset(
        asset_id=resolved_asset_id,
        brand_id=brand.brand_id,
        category=resolved_category,
        aspect_ratio=aspect_ratio,
        surface_theme=plan.surface_theme,
        title=plan.title,
        model_used=model_used,
        mode=mode,
        prompt_applied=enriched["enforced_prompt"],
        svg_path=str(out_path),
        svg_url=svg_url,
        svg_markup=svg_markup,
        raster_preview_path=raster_preview_path,
        raster_preview_url=raster_preview_url,
        vision_qa=vision_qa,
        scene_plan=plan.model_dump(mode="json"),
        tokens_bound=tokens_bound,
        design_md_lint=lint_report.model_dump(mode="json"),
        sebastian_rules_passed=seb_passed,
        contrast_verified=contrast_ok,
    )


def generate_branded_svg(
    brand: BrandMaster,
    prompt: str,
    *,
    category: SvgCategory = "auto",
    aspect_ratio: str = "16:10",
    surface_theme: Literal["auto", "light", "dark"] = "auto",
    asset_id: str | None = None,
    output_dir: str | Path | None = None,
    model_override: str | None = None,
    brand_path: str | Path | None = None,
    record_memory: bool = True,
) -> GeneratedSvgAsset:
    """Generate, sanitize, DESIGN.md-lint, rasterize, and CIEDE2000-verify a publication-grade branded SVG asset."""
    ctx = build_brand_design_context(brand, brand_path=brand_path, query=prompt)
    plan, model_used, mode = plan_branded_svg_scene(
        brand=brand,
        prompt=prompt,
        category=category,
        surface_theme=surface_theme,
        model_override=model_override,
        brand_path=brand_path,
        ctx=ctx,
    )
    return render_branded_svg_from_plan(
        brand=brand,
        plan=plan,
        prompt=prompt,
        aspect_ratio=aspect_ratio,
        asset_id=asset_id,
        output_dir=output_dir,
        model_used=model_used,
        mode=mode,
        brand_path=brand_path,
        ctx=ctx,
        record_memory=record_memory,
    )
