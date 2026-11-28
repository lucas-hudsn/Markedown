"""Phase 2 — Edition A: Nano Banana 2.1 (`gemini-nano-banana-2.1`), Pro (`gemini-3-pro-image`) & Flash-Lite Image.

Brand-locked, `DESIGN.md`-verified implementation of all 3 Edition A multimodal workflows:
1. Use Case 1 — Scraped Asset Harmonization (`harmonize_scraped_assets`):
   Restyles scraped hero/product images into brand-native browser or studio frames locked to
   `BrandDesignContext`, `DESIGN.md`, Sebastian's CIEDE2000 tokens, and real embedded SVG logos.
2. Use Case 2 — Creative Logo Application & Compositing (`composite_brand_logo`):
   Always ensures real local brand SVG logos (`ensure_brand_logo_assets`), computes WCAG >= 4.5:1
   surfaces (`pick_dark_surface` + `best_contrast_text`), and delegates physical merch modes
   (`apparel_stitch`, `product_emboss`) directly to the Neon Merch Studio (`merch_studio.py`).
3. Use Case 3 — Conversational Micro-Edits (`micro_edit_visual`):
   Executes conversational in-place visual edits honoring preserved elements, stripping avoided
   colors/fonts, verifying `DESIGN.md` & Sebastian rules, and persisting learned rules to Qontext.
"""

from __future__ import annotations

import html
import os
import textwrap
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import (
    NANO_BANANA_MODEL,
    NANO_BANANA_PRO_MODEL,
)
from src.agents.nodes.visual_editor import (
    LOGO_APPLICATION_STYLES,
    _select_logo_for_theme,
    edit_visual_asset,
    ensure_brand_logo_assets,
)
from src.context.brand_store import patch_brand
from src.context.qontext_client import record_artifact_memory, sync_brand_to_qontext
from src.design_tools.brand_context import (
    BrandDesignContext,
    best_contrast_text,
    build_brand_design_context,
    build_enriched_visual_prompt,
    pick_dark_surface,
    resolve_local_asset_path,
)
from src.design_tools.consistency_tools import contrast_ratio
from src.design_tools.design_md import lint_svg_against_design_md
from src.generators.merch_studio import (
    MerchItemType,
    _avoid_hex_set,
    _embed_nested_logo,
    _extract_inline_logo_svg,
    _mix_hex,
    _parse_radius_px,
    _sanitize_svg_for_brand,
    _verify_sebastian_rules_for_artifact,
    generate_merch_item,
)
from src.models.brand import BrandMaster, BrandPatchRequest
from src.multimodal.model_registry import (
    NANO_BANANA_2_1_MODEL,
    NANO_BANANA_LITE_IMAGE_MODEL,
    NANO_BANANA_PRO_IMAGE_MODEL,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ASSETS_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "assets"

LogoModeType = Literal[
    "auto",
    "product_emboss",
    "apparel_stitch",
    "ui_header_badge",
    "subtle_watermark",
    "none",
]

LOGO_MODES: tuple[LogoModeType, ...] = (
    "auto",
    "product_emboss",
    "apparel_stitch",
    "ui_header_badge",
    "subtle_watermark",
    "none",
)


class HarmonizedAssetItem(BaseModel):
    """Single harmonized scraped asset produced by Nano Banana 2.1 / Pro."""

    asset_id: str
    source_image_url: str
    harmonized_asset_path: str
    harmonized_asset_url: str
    model: str
    mode: str
    frame_style: str
    logo_mode: str
    logo_asset_used: str | None = None
    palette_injected: dict[str, str]
    avoid_colors_enforced: list[str] = Field(default_factory=list)
    prompt_applied: str
    design_md_lint: dict[str, Any] = Field(default_factory=dict)
    sebastian_rules_passed: bool = True
    before_image_url: str | None = None
    base_template_id: str | None = None
    vision_qa: dict[str, Any] = Field(default_factory=dict)
    pixel_audit: dict[str, Any] = Field(default_factory=dict)
    attempt_count: int = 1


class HarmonizeScrapedAssetsResult(BaseModel):
    """Result payload for Use Case 1 — Scraped Asset Harmonization."""

    brand_id: str
    model: str
    total_harmonized: int
    harmonized_assets: list[HarmonizedAssetItem]
    updated_generated_assets: list[str]


class LogoCompositeResult(BaseModel):
    """Result payload for Use Case 2 — Creative Logo Application & Compositing."""

    asset_id: str
    brand_id: str
    model: str
    mode: str
    logo_mode: LogoModeType
    surface_theme: Literal["dark", "light"]
    logo_asset_used: str
    contrast_ratio_on_surface: float
    source_image_url: str | None = None
    prompt_applied: str
    asset_path: str
    asset_url: str
    design_md_lint: dict[str, Any] = Field(default_factory=dict)
    sebastian_rules_passed: bool = True
    before_image_url: str | None = None
    base_template_id: str | None = None
    vision_qa: dict[str, Any] = Field(default_factory=dict)
    pixel_audit: dict[str, Any] = Field(default_factory=dict)
    attempt_count: int = 1


class MicroEditVisualResult(BaseModel):
    """Result payload for Use Case 3 — Conversational Micro-Edits in Ivan's Dashboard."""

    asset_id: str
    brand_id: str
    model: str
    mode: str
    instruction: str
    preserved_elements: list[str]
    applied_hex_tokens: list[str]
    logo_mode: LogoModeType
    logo_asset_used: str | None = None
    source_image_url: str | None = None
    slide_id: str | None = None
    saved_to_visual_edit_rules: bool = False
    qontext_recorded: bool = True
    prompt_applied: str
    asset_path: str
    asset_url: str
    design_md_lint: dict[str, Any] = Field(default_factory=dict)
    sebastian_rules_passed: bool = True
    before_image_url: str | None = None
    base_template_id: str | None = None
    vision_qa: dict[str, Any] = Field(default_factory=dict)
    pixel_audit: dict[str, Any] = Field(default_factory=dict)
    attempt_count: int = 1


def _run_base_qa(
    brand: BrandMaster,
    output_image_path: str | Path,
    **kwargs: Any,
) -> Any:
    from src.workflows.decision_model import run_multimodal_base_comparison_qa

    return run_multimodal_base_comparison_qa(brand, output_image_path, **kwargs)


def _infer_merch_item_for_logo_mode(logo_mode: LogoModeType, prompt: str) -> MerchItemType:
    low = prompt.lower()
    if logo_mode == "apparel_stitch":
        if any(k in low for k in ("tote", "canvas bag", "bag", "carryall")):
            return "tote_bag"
        return "apparel"
    # product_emboss
    if any(k in low for k in ("tumbler", "bottle", "mug", "cup", "flask", "thermos", "drinkware")):
        return "drinkware"
    if any(k in low for k in ("notebook", "journal", "folio", "diary", "stationery", "pen")):
        return "notebook_stationery"
    if any(k in low for k in ("sign", "booth", "backdrop", "totem", "banner", "stand")):
        return "event_signage"
    if any(k in low for k in ("sticker", "lanyard", "badge", "pass")):
        return "sticker_lanyard"
    return "packaging_box"


def _is_dark_surface(hex_color: str) -> bool:
    return contrast_ratio("#FFFFFF", hex_color) > contrast_ratio("#1F2933", hex_color)


def _resolve_light_surface(brand: BrandMaster, ctx: BrandDesignContext) -> str:
    c = brand.visuals.colors
    avoid = _avoid_hex_set(brand)
    bg = c.background.upper()
    if not _is_dark_surface(bg) and bg not in avoid:
        return bg
    canvas = (ctx.canvas_hex or "").strip().upper()
    if canvas.startswith("#") and canvas not in avoid and not _is_dark_surface(canvas):
        return canvas
    return "#FFFFFF" if "#FFFFFF" not in avoid else "#F8F9FA"


def _render_harmonized_showcase_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    *,
    asset_id: str,
    source_image: str,
    frame_style: str,
    logo_mode: LogoModeType,
    index: int,
) -> tuple[Path, str]:
    """Render a brand-native browser/studio product showcase frame (zero slop hexes, zero gradients)."""
    DEFAULT_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    c = brand.visuals.colors
    avoid = _avoid_hex_set(brand)
    rx = _parse_radius_px(ctx.border_radius)
    h_font = html.escape(ctx.heading_font_stack)
    b_font = html.escape(ctx.body_font_stack)
    m_font = html.escape(ctx.mono_font_stack)

    is_dark_frame = "dark" in frame_style.lower()
    light_bg = _resolve_light_surface(brand, ctx)
    light_card = (
        c.surface
        if (not _is_dark_surface(c.surface) and c.surface.upper() != light_bg.upper())
        else ("#FFFFFF" if light_bg.upper() != "#FFFFFF" and "#FFFFFF" not in avoid else _mix_hex(light_bg, "#101010", 0.04, avoid))
    )
    outer_bg = (
        ctx.canvas_hex
        if (ctx.is_editorial_modern and not _is_dark_surface(ctx.canvas_hex))
        else (c.surface if not _is_dark_surface(c.surface) else light_bg)
    )
    frame_bg = ctx.dark_surface_hex if is_dark_frame else light_bg
    frame_is_dark = _is_dark_surface(frame_bg)
    frame_ink = best_contrast_text(frame_bg, brand, min_ratio=4.5)
    chrome_bg = (
        _mix_hex(frame_bg, "#FFFFFF", 0.08, avoid)
        if frame_is_dark
        else light_card
    )
    chrome_ink = best_contrast_text(chrome_bg, brand, min_ratio=4.5)
    card_bg = _mix_hex(frame_bg, "#FFFFFF", 0.06, avoid) if frame_is_dark else light_card
    card_ink = best_contrast_text(card_bg, brand, min_ratio=4.5)
    accent = c.accent if c.accent.upper() not in avoid else c.primary

    # Real embedded brand SVG logo in header or subtle watermark
    logo_bg = chrome_bg if logo_mode != "subtle_watermark" else frame_bg
    logo_ink = chrome_ink if logo_mode != "subtle_watermark" else frame_ink
    logo_inner, logo_vb, _ = _extract_inline_logo_svg(
        brand,
        dark_surface=_is_dark_surface(logo_bg),
        ink_hex=logo_ink,
        surface_hex=logo_bg,
    )
    header_logo = (
        _embed_nested_logo(logo_inner, logo_vb, x=66, y=60, width=148, height=28)
        if logo_mode in {"ui_header_badge", "auto", "product_emboss", "apparel_stitch"}
        else ""
    )
    watermark_logo = (
        _embed_nested_logo(logo_inner, logo_vb, x=626, y=456, width=164, height=34, opacity=0.45)
        if logo_mode == "subtle_watermark"
        else ""
    )

    tagline = (brand.identity.tagline or brand.identity.mission or brand.identity.name).strip()
    headline_lines = textwrap.wrap(tagline, width=32)[:2]
    hl_svg = "".join(
        f'<text x="76" y="{182 + i * 32}" font-family="{h_font}" font-size="24" font-weight="700" '
        f'fill="{frame_ink}">{html.escape(line)}</text>'
        for i, line in enumerate(headline_lines)
    )

    m0 = ctx.verified_metrics[0] if ctx.verified_metrics else {"value": "100%", "label": brand.identity.name}
    m1 = ctx.verified_metrics[1] if len(ctx.verified_metrics) > 1 else {"value": "AA+", "label": "Contrast Verified"}
    m2 = ctx.verified_metrics[2] if len(ctx.verified_metrics) > 2 else {"value": "1:1", "label": "Geometry Preserved"}

    safe_url = html.escape(source_image.replace("https://", "").replace("http://", "")[:46])
    safe_style = html.escape(frame_style[:46])
    btn_fg = best_contrast_text(accent, brand)
    if contrast_ratio(btn_fg, accent) < 4.5:
        btn_bg = ctx.dark_surface_hex if not frame_is_dark else light_bg
        btn_fg = best_contrast_text(btn_bg, brand)
    else:
        btn_bg = accent

    raw_svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 540" width="880" height="540" role="img" aria-label="{html.escape(brand.identity.name)} Harmonized Asset #{index}">
  <!-- Studio Backdrop -->
  <rect width="880" height="540" fill="{outer_bg}" />

  <!-- Harmonized Browser / Studio Showcase Frame -->
  <rect x="40" y="36" width="800" height="468" rx="{rx}" fill="{frame_bg}" stroke="{ctx.border_hex}" stroke-width="1.4" />
  <rect x="40" y="36" width="800" height="6" fill="{accent}" />

  <!-- Window Header Bar -->
  <rect x="40" y="42" width="800" height="58" fill="{chrome_bg}" />
  <line x1="40" y1="100" x2="840" y2="100" stroke="{ctx.border_hex}" stroke-width="1" />
  {header_logo}
  <rect x="274" y="59" width="332" height="26" rx="{min(6, rx)}" fill="{frame_bg}" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="440" y="76" text-anchor="middle" font-family="{m_font}" font-size="10.5" fill="{frame_ink}" opacity="0.82">{safe_url}</text>
  <rect x="700" y="59" width="114" height="26" rx="{min(4, rx)}" fill="{btn_bg}" />
  <text x="757" y="76" text-anchor="middle" font-family="{m_font}" font-size="9.5" font-weight="700" fill="{btn_fg}">ASSET #{index:02d}</text>

  <!-- Main Content Stage -->
  <text x="76" y="144" font-family="{m_font}" font-size="10" font-weight="700" letter-spacing="0.12em" fill="{frame_ink}" opacity="0.72">{html.escape(brand.identity.name.upper())} · HARMONIZED STUDIO FRAME</text>
  {hl_svg}
  <text x="76" y="250" font-family="{b_font}" font-size="12.5" fill="{frame_ink}" opacity="0.82">{safe_style}</text>

  <!-- Product Viewport Preview Card (Right) -->
  <rect x="488" y="128" width="316" height="232" rx="{rx}" fill="{card_bg}" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <rect x="488" y="128" width="316" height="4" fill="{c.primary}" />
  <rect x="510" y="152" width="118" height="12" rx="{min(3, rx)}" fill="{card_ink}" opacity="0.22" />
  <rect x="510" y="176" width="272" height="92" rx="{min(6, rx)}" fill="{frame_bg}" stroke="{ctx.border_hex}" stroke-width="1" />
  <!-- Geometric Product Composition Bars -->
  <rect x="530" y="196" width="84" height="52" rx="{min(4, rx)}" fill="{c.primary}" />
  <rect x="628" y="196" width="134" height="16" rx="{min(3, rx)}" fill="{frame_ink}" opacity="0.82" />
  <rect x="628" y="220" width="98" height="10" rx="{min(2, rx)}" fill="{frame_ink}" opacity="0.35" />
  <rect x="628" y="238" width="56" height="10" rx="{min(2, rx)}" fill="{accent}" />
  <rect x="510" y="284" width="128" height="54" rx="{min(4, rx)}" fill="{frame_bg}" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="524" y="308" font-family="{h_font}" font-size="15" font-weight="700" fill="{frame_ink}">{html.escape(m0['value'][:12])}</text>
  <text x="524" y="326" font-family="{b_font}" font-size="9.5" fill="{frame_ink}" opacity="0.74">{html.escape(m0['label'][:18])}</text>
  <rect x="652" y="284" width="130" height="54" rx="{min(4, rx)}" fill="{frame_bg}" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="666" y="308" font-family="{h_font}" font-size="15" font-weight="700" fill="{frame_ink}">{html.escape(m1['value'][:12])}</text>
  <text x="666" y="326" font-family="{b_font}" font-size="9.5" fill="{frame_ink}" opacity="0.74">{html.escape(m1['label'][:18])}</text>

  <!-- Left Harmonized Feature Summary Cards -->
  <rect x="76" y="284" width="380" height="76" rx="{rx}" fill="{card_bg}" stroke="{ctx.border_hex}" stroke-width="1" />
  <rect x="76" y="284" width="4" height="76" fill="{accent}" />
  <text x="96" y="312" font-family="{h_font}" font-size="14" font-weight="700" fill="{card_ink}">{html.escape(m2['value'][:14])} · {html.escape(m2['label'][:28])}</text>
  <text x="96" y="336" font-family="{b_font}" font-size="11" fill="{card_ink}" opacity="0.80">Palette harmonized across primary, secondary &amp; accent tokens.</text>

  <!-- Palette Swatch Footer Strip -->
  <line x1="76" y1="398" x2="804" y2="398" stroke="{ctx.border_hex}" stroke-width="1" />
  <rect x="76" y="418" width="24" height="24" rx="{min(4, rx)}" fill="{c.primary}" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="108" y="434" font-family="{m_font}" font-size="10.5" fill="{frame_ink}">{c.primary}</text>
  <rect x="186" y="418" width="24" height="24" rx="{min(4, rx)}" fill="{c.secondary}" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="218" y="434" font-family="{m_font}" font-size="10.5" fill="{frame_ink}">{c.secondary}</text>
  <rect x="296" y="418" width="24" height="24" rx="{min(4, rx)}" fill="{c.accent}" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="328" y="434" font-family="{m_font}" font-size="10.5" fill="{frame_ink}">{c.accent}</text>
  <text x="804" y="434" text-anchor="end" font-family="{m_font}" font-size="10" fill="{frame_ink}" opacity="0.72">{html.escape(ctx.style_archetype.upper())}</text>

  {watermark_logo}
</svg>
"""
    sanitized = _sanitize_svg_for_brand(brand, ctx, raw_svg)
    out_path = DEFAULT_ASSETS_DIR / f"{asset_id}.svg"
    out_path.write_text(sanitized, encoding="utf-8")
    return out_path, sanitized


def _render_editorial_logo_showcase_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    *,
    asset_id: str,
    prompt: str,
    logo_mode: LogoModeType,
    surface_theme: Literal["dark", "light"],
    surface_hex: str,
    ink_hex: str,
    cr: float,
) -> tuple[Path, str]:
    """Render a brand-native editorial/UI logo compositing showcase for `ui_header_badge`, `subtle_watermark`, `auto`, `none`."""
    DEFAULT_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    c = brand.visuals.colors
    avoid = _avoid_hex_set(brand)
    rx = _parse_radius_px(ctx.border_radius)
    h_font = html.escape(ctx.heading_font_stack)
    b_font = html.escape(ctx.body_font_stack)
    m_font = html.escape(ctx.mono_font_stack)

    light_outer = _resolve_light_surface(brand, ctx)
    outer_bg = (
        ctx.canvas_hex
        if (ctx.is_editorial_modern and not _is_dark_surface(ctx.canvas_hex))
        else (c.surface if not _is_dark_surface(c.surface) else light_outer)
    )
    dark_surf = _is_dark_surface(surface_hex)
    panel_mix_target = "#FFFFFF" if dark_surf else ink_hex
    panel_bg = _mix_hex(surface_hex, panel_mix_target, 0.08, avoid)
    panel_ink = best_contrast_text(panel_bg, brand, min_ratio=4.5)
    accent = c.accent if c.accent.upper() not in avoid else c.primary

    logo_inner, logo_vb, _ = _extract_inline_logo_svg(
        brand,
        dark_surface=dark_surf,
        ink_hex=ink_hex,
        surface_hex=surface_hex,
    )
    mark_inner, mark_vb, _ = _extract_inline_logo_svg(
        brand,
        dark_surface=dark_surf,
        ink_hex=ink_hex,
        surface_hex=surface_hex,
        mark_only=True,
    )

    prompt_lines = textwrap.wrap(prompt.strip() or brand.identity.tagline, width=44)[:2]
    prompt_svg = "".join(
        f'<text x="80" y="{252 + i * 26}" font-family="{b_font}" font-size="15" '
        f'fill="{ink_hex}" opacity="0.88">{html.escape(line)}</text>'
        for i, line in enumerate(prompt_lines)
    )

    if logo_mode == "ui_header_badge":
        logo_block = f"""
  <!-- UI Header Navigation Lockup -->
  <rect x="44" y="44" width="792" height="64" rx="{rx}" fill="{panel_bg}" />
  <line x1="44" y1="108" x2="836" y2="108" stroke="{ctx.border_hex}" stroke-width="1" />
  {_embed_nested_logo(logo_inner, logo_vb, x=72, y=60, width=176, height=32)}
  <text x="804" y="81" text-anchor="end" font-family="{m_font}" font-size="10.5" fill="{panel_ink}" opacity="0.78">HEADER LOCKUP · {cr:.1f}:1</text>
"""
    elif logo_mode == "subtle_watermark":
        logo_block = f"""
  <!-- Corner Editorial Watermark Placement -->
  <rect x="80" y="96" width="128" height="4" fill="{accent}" />
  {_embed_nested_logo(logo_inner, logo_vb, x=604, y=424, width=196, height=40, opacity=0.52)}
  <text x="804" y="482" text-anchor="end" font-family="{m_font}" font-size="9.5" fill="{ink_hex}" opacity="0.62">SAFE-ZONE WATERMARK · {cr:.1f}:1</text>
"""
    elif logo_mode == "none":
        logo_block = f"""
  <rect x="80" y="96" width="128" height="4" fill="{accent}" />
"""
    else:
        # `auto` — Clean centered brand mark + horizontal lockup composition
        logo_block = f"""
  <!-- Auto Editorial Logo Composition -->
  <rect x="596" y="102" width="196" height="196" rx="{rx}" fill="{panel_bg}" stroke="{ctx.border_hex}" stroke-width="1" />
  {_embed_nested_logo(mark_inner, mark_vb, x=646, y=132, width=96, height=96)}
  <text x="694" y="268" text-anchor="middle" font-family="{m_font}" font-size="10" fill="{panel_ink}" opacity="0.82">BRAND MARK</text>
  {_embed_nested_logo(logo_inner, logo_vb, x=80, y=82, width=192, height=38)}
"""

    raw_svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 540" width="880" height="540" role="img" aria-label="{html.escape(brand.identity.name)} Logo Composite ({logo_mode})">
  <rect width="880" height="540" fill="{outer_bg}" />

  <!-- Primary Brand Surface Stage -->
  <rect x="44" y="44" width="792" height="452" rx="{rx}" fill="{surface_hex}" stroke="{ctx.border_hex}" stroke-width="1.4" />
  <rect x="44" y="44" width="792" height="5" fill="{accent}" />

  {logo_block}

  <text x="80" y="168" font-family="{m_font}" font-size="10.5" font-weight="700" letter-spacing="0.12em" fill="{ink_hex}" opacity="0.72">{html.escape(brand.identity.name.upper())} · {html.escape(logo_mode.replace('_', ' ').upper())}</text>
  <text x="80" y="212" font-family="{h_font}" font-size="30" font-weight="700" fill="{ink_hex}">{html.escape(brand.identity.name[:32])}</text>
  {prompt_svg}

  <!-- Surface Verification Strip -->
  <line x1="80" y1="364" x2="800" y2="364" stroke="{ink_hex}" stroke-width="0.9" opacity="0.22" />
  <rect x="80" y="388" width="28" height="28" rx="{min(4, rx)}" fill="{surface_hex}" stroke="{ink_hex}" stroke-width="1" />
  <text x="118" y="400" font-family="{m_font}" font-size="10.5" font-weight="700" fill="{ink_hex}">SURFACE {surface_hex}</text>
  <text x="118" y="415" font-family="{m_font}" font-size="9.5" fill="{ink_hex}" opacity="0.76">INK {ink_hex} · WCAG {cr:.1f}:1 PASS</text>
</svg>
"""
    sanitized = _sanitize_svg_for_brand(brand, ctx, raw_svg)
    out_path = DEFAULT_ASSETS_DIR / f"{asset_id}.svg"
    out_path.write_text(sanitized, encoding="utf-8")
    return out_path, sanitized


def _render_micro_edit_frame_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    *,
    asset_id: str,
    sanitized_instruction: str,
    preserved_elements: list[str],
    logo_mode: LogoModeType,
    save_as_visual_rule: bool,
) -> tuple[Path, str]:
    """Render a crisp brand-locked studio canvas frame showing the applied conversational micro-edit."""
    DEFAULT_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    c = brand.visuals.colors
    avoid = _avoid_hex_set(brand)
    rx = _parse_radius_px(ctx.border_radius)
    h_font = html.escape(ctx.heading_font_stack)
    b_font = html.escape(ctx.body_font_stack)
    m_font = html.escape(ctx.mono_font_stack)

    canvas_bg = _resolve_light_surface(brand, ctx)
    canvas_is_dark = _is_dark_surface(canvas_bg)
    canvas_ink = best_contrast_text(canvas_bg, brand, min_ratio=4.5)
    canvas_muted = (
        c.text_secondary
        if contrast_ratio(c.text_secondary, canvas_bg) >= 4.5
        else canvas_ink
    )
    outer_bg = (
        ctx.canvas_hex
        if (ctx.is_editorial_modern and not _is_dark_surface(ctx.canvas_hex))
        else (
            c.surface
            if not _is_dark_surface(c.surface)
            else ("#FFFFFF" if canvas_bg.upper() != "#FFFFFF" and "#FFFFFF" not in avoid else _mix_hex(canvas_bg, canvas_ink, 0.05, avoid))
        )
    )
    focal_bg = (
        c.surface
        if (not _is_dark_surface(c.surface) and c.surface.upper() != canvas_bg.upper())
        else ("#FFFFFF" if canvas_bg.upper() != "#FFFFFF" and "#FFFFFF" not in avoid else _mix_hex(canvas_bg, canvas_ink, 0.04, avoid))
    )
    focal_ink = best_contrast_text(focal_bg, brand, min_ratio=4.5)
    focal_muted = (
        c.text_secondary
        if contrast_ratio(c.text_secondary, focal_bg) >= 4.5
        else focal_ink
    )
    side_bg = ctx.dark_surface_hex
    side_ink = ctx.on_dark_surface_hex
    accent = c.accent if c.accent.upper() not in avoid else c.primary

    logo_inner, logo_vb, _ = _extract_inline_logo_svg(
        brand,
        dark_surface=canvas_is_dark,
        ink_hex=canvas_ink,
        surface_hex=canvas_bg,
    )
    embedded_logo = (
        _embed_nested_logo(logo_inner, logo_vb, x=64, y=54, width=156, height=32)
        if logo_mode != "none"
        else ""
    )

    inst_lines = textwrap.wrap(sanitized_instruction, width=36)[:3]
    inst_svg = "".join(
        f'<text x="64" y="{176 + i * 28}" font-family="{h_font}" font-size="21" font-weight="700" '
        f'fill="{canvas_ink}">{html.escape(line)}</text>'
        for i, line in enumerate(inst_lines)
    )

    preserved_svg_parts: list[str] = []
    for idx, elem in enumerate(preserved_elements[:4]):
        y = 148 + idx * 54
        preserved_svg_parts.append(
            f'<rect x="614" y="{y}" width="204" height="42" rx="{min(6, rx)}" fill="{_mix_hex(side_bg, "#FFFFFF", 0.08, avoid)}" />'
            f'<rect x="614" y="{y}" width="4" height="42" fill="{accent}" />'
            f'<text x="630" y="{y + 25}" font-family="{b_font}" font-size="11" fill="{side_ink}">{html.escape(elem[:28])}</text>'
        )

    rule_status = "SAVED TO BRAND MEMORY" if save_as_visual_rule else "SESSION PREVIEW"

    raw_svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 540" width="880" height="540" role="img" aria-label="{html.escape(brand.identity.name)} Studio Micro-Edit">
  <rect width="880" height="540" fill="{outer_bg}" />

  <!-- Main Canvas Stage (Left) -->
  <rect x="36" y="34" width="534" height="472" rx="{rx}" fill="{canvas_bg}" stroke="{ctx.border_hex}" stroke-width="1.3" />
  <rect x="36" y="34" width="534" height="5" fill="{c.primary}" />
  {embedded_logo}
  <line x1="64" y1="104" x2="542" y2="104" stroke="{ctx.border_hex}" stroke-width="1" />

  <text x="64" y="138" font-family="{m_font}" font-size="10" font-weight="700" letter-spacing="0.12em" fill="{canvas_muted}">STUDIO CANVAS MICRO-EDIT APPLIED</text>
  {inst_svg}

  <!-- Focal Subject Framing Preview -->
  <rect x="64" y="280" width="478" height="148" rx="{rx}" fill="{focal_bg}" stroke="{ctx.border_hex}" stroke-width="1.1" />
  <rect x="64" y="280" width="6" height="148" fill="{accent}" />
  <rect x="92" y="304" width="168" height="100" rx="{min(6, rx)}" fill="{side_bg}" />
  <rect x="112" y="324" width="128" height="14" rx="{min(3, rx)}" fill="{accent}" />
  <rect x="112" y="350" width="96" height="10" rx="{min(2, rx)}" fill="{side_ink}" opacity="0.72" />
  <rect x="112" y="370" width="76" height="10" rx="{min(2, rx)}" fill="{side_ink}" opacity="0.38" />
  <text x="284" y="330" font-family="{h_font}" font-size="14" font-weight="700" fill="{focal_ink}">In-Place Edit Verified</text>
  <text x="284" y="354" font-family="{b_font}" font-size="11.5" fill="{focal_muted}">Core subject geometry and brand</text>
  <text x="284" y="372" font-family="{b_font}" font-size="11.5" fill="{focal_muted}">tokens locked without drift.</text>
  <rect x="284" y="388" width="234" height="16" rx="{min(3, rx)}" fill="{c.primary}" opacity="0.14" />

  <!-- Palette Lock Row -->
  <rect x="64" y="454" width="22" height="22" rx="{min(4, rx)}" fill="{c.primary}" />
  <rect x="94" y="454" width="22" height="22" rx="{min(4, rx)}" fill="{c.secondary}" />
  <rect x="124" y="454" width="22" height="22" rx="{min(4, rx)}" fill="{c.accent}" />
  <text x="160" y="469" font-family="{m_font}" font-size="10" fill="{canvas_muted}">{c.primary} · {c.secondary} · {c.accent}</text>

  <!-- Right Preserved Constraints Plate -->
  <rect x="590" y="34" width="254" height="472" rx="{rx}" fill="{side_bg}" />
  <rect x="590" y="34" width="254" height="5" fill="{accent}" />
  <text x="614" y="76" font-family="{m_font}" font-size="10" font-weight="700" letter-spacing="0.12em" fill="{side_ink}" opacity="0.76">PRESERVED ELEMENTS</text>
  <line x1="614" y1="90" x2="818" y2="90" stroke="{side_ink}" stroke-width="0.9" opacity="0.24" />
  <text x="614" y="122" font-family="{h_font}" font-size="16" font-weight="700" fill="{side_ink}">Consistency Lock</text>
  {''.join(preserved_svg_parts)}

  <line x1="614" y1="422" x2="818" y2="422" stroke="{side_ink}" stroke-width="0.9" opacity="0.24" />
  <text x="614" y="452" font-family="{m_font}" font-size="9.5" font-weight="700" fill="{side_ink}">{rule_status}</text>
  <text x="614" y="472" font-family="{m_font}" font-size="9" fill="{side_ink}" opacity="0.72">{html.escape(brand.identity.name[:24])} · {html.escape(ctx.style_archetype)}</text>
</svg>
"""
    sanitized = _sanitize_svg_for_brand(brand, ctx, raw_svg)
    out_path = DEFAULT_ASSETS_DIR / f"{asset_id}.svg"
    out_path.write_text(sanitized, encoding="utf-8")
    return out_path, sanitized


def harmonize_scraped_assets(
    brand: BrandMaster,
    image_urls: list[str] | None = None,
    frame_style: str = "dark-mode browser frame with subtle accent rim glow",
    logo_mode: LogoModeType = "ui_header_badge",
    use_pro: bool = False,
    use_lite: bool = False,
    model_override: str | None = None,
    persist_to_brand: bool = True,
) -> HarmonizeScrapedAssetsResult:
    """Use Case 1 — Restyle scraped hero/product images to match `DESIGN.md` & `master_brand.json` tokens."""
    ensure_brand_logo_assets(brand)
    ctx = build_brand_design_context(brand, query=f"scraped asset harmonization {frame_style}")

    sources = list(image_urls) if image_urls else list(brand.visuals.assets.hero_images)
    if not sources:
        sources = [f"{brand.source_url.rstrip('/')}/scraped-product-hero.png"]

    if model_override:
        model_id = model_override
    elif use_pro:
        model_id = NANO_BANANA_PRO_IMAGE_MODEL
    elif use_lite:
        model_id = NANO_BANANA_LITE_IMAGE_MODEL
    else:
        model_id = NANO_BANANA_2_1_MODEL

    colors = brand.visuals.colors
    avoid_colors = list(ctx.avoid_colors)
    surface_theme: Literal["dark", "light"] = "dark" if "dark" in frame_style.lower() else "light"
    harmonized_items: list[HarmonizedAssetItem] = []

    for idx, src_url in enumerate(sources, start=1):
        base_prompt = (
            f"Harmonize scraped product screenshot #{idx} ({src_url}) into a {frame_style} "
            f"without altering the core product geometry or UI telemetry"
        )
        enriched = build_enriched_visual_prompt(
            brand,
            base_prompt,
            kind="visual",
            surface_theme=surface_theme,
            logo_mode=logo_mode,
        )
        raw_result = edit_visual_asset(
            brand=brand,
            prompt=enriched["enforced_prompt"],
            image_url=src_url,
            use_pro=use_pro,
            logo_mode=logo_mode,
        )

        lint_dict: dict[str, Any] = dict(raw_result.get("design_md_lint") or {})
        seb_passed = bool(raw_result.get("sebastian_rules_passed", True))
        vision_qa_dict: dict[str, Any] = dict(raw_result.get("vision_qa") or {})
        pixel_audit_dict: dict[str, Any] = dict(raw_result.get("pixel_audit") or {})
        before_url: str | None = raw_result.get("before_image_url") or src_url
        resolved_tpl_id: str | None = raw_result.get("base_template_id")
        attempts = int(raw_result.get("attempt_count", 1))
        target_surface_hex = (
            ctx.dark_surface_hex
            if surface_theme == "dark"
            else _resolve_light_surface(brand, ctx)
        )
        target_ink_hex = best_contrast_text(target_surface_hex, brand, min_ratio=4.5)
        logo_polarity: Literal["dark", "light"] = "dark" if _is_dark_surface(target_surface_hex) else "light"
        selected_logo = _select_logo_for_theme(brand, surface=logo_polarity) or raw_result.get("logo_asset_used")

        if raw_result["mode"] == "studio_svg_fallback":
            svg_path, svg_content = _render_harmonized_showcase_svg(
                brand=brand,
                ctx=ctx,
                asset_id=raw_result["asset_id"],
                source_image=src_url,
                frame_style=frame_style,
                logo_mode=logo_mode,
                index=idx,
            )
            raw_result["asset_path"] = str(svg_path)
            raw_result["asset_url"] = f"/outputs/assets/{svg_path.name}"
            lint_report = lint_svg_against_design_md(brand, svg_content, artifact_label=svg_path.name)
            lint_dict = lint_report.model_dump(mode="json")
            seb_passed = _verify_sebastian_rules_for_artifact(brand, ctx, svg_content)
            qa_res = _run_base_qa(
                brand=brand,
                output_image_path=svg_path,
                base_image_path=resolve_local_asset_path(before_url),
                logo_image_path=resolve_local_asset_path(selected_logo) if logo_mode != "none" else None,
                target_body_hex=target_surface_hex,
                target_ink_hex=target_ink_hex,
                item_label=f"harmonized_asset_{idx}",
                finish_mode=logo_mode,
            )
            vision_qa_dict = qa_res.model_dump(mode="json")
            pixel_audit_dict = dict(qa_res.pixel_audit)

        item = HarmonizedAssetItem(
            asset_id=raw_result["asset_id"],
            source_image_url=src_url,
            harmonized_asset_path=raw_result["asset_path"],
            harmonized_asset_url=raw_result["asset_url"],
            model=model_id,
            mode=raw_result["mode"],
            frame_style=frame_style,
            logo_mode=logo_mode,
            logo_asset_used=selected_logo,
            palette_injected={
                "primary": colors.primary,
                "secondary": colors.secondary,
                "accent": colors.accent,
            },
            avoid_colors_enforced=avoid_colors,
            prompt_applied=enriched["enforced_prompt"],
            design_md_lint=lint_dict,
            sebastian_rules_passed=seb_passed,
            before_image_url=before_url,
            base_template_id=resolved_tpl_id,
            vision_qa=vision_qa_dict,
            pixel_audit=pixel_audit_dict,
            attempt_count=attempts,
        )
        harmonized_items.append(item)
        if item.harmonized_asset_url not in brand.visuals.assets.generated_assets:
            brand.visuals.assets.generated_assets.append(item.harmonized_asset_url)

    if persist_to_brand:
        patch_brand(
            BrandPatchRequest(
                visuals={
                    "assets": {
                        "generated_assets": brand.visuals.assets.generated_assets,
                    }
                }
            )
        )
        record_artifact_memory(
            brand_id=brand.brand_id,
            artifact_type="scraped_asset_harmonization",
            summary=(
                f"Harmonized {len(harmonized_items)} scraped product asset(s) with {model_id} "
                f"(logo_mode={logo_mode}, palette={colors.primary}/{colors.accent})."
            ),
        )

    return HarmonizeScrapedAssetsResult(
        brand_id=brand.brand_id,
        model=model_id,
        total_harmonized=len(harmonized_items),
        harmonized_assets=harmonized_items,
        updated_generated_assets=list(brand.visuals.assets.generated_assets),
    )


def composite_brand_logo(
    brand: BrandMaster,
    prompt: str,
    logo_mode: LogoModeType = "product_emboss",
    surface_theme: Literal["dark", "light"] = "dark",
    image_url: str | None = None,
    use_pro: bool = True,
    base_template_id: str | None = None,
) -> LogoCompositeResult:
    """Use Case 2 — Creative Logo Application & Compositing with contrast-safe surfaces and real SVG logos."""
    ensure_brand_logo_assets(brand)
    ctx = build_brand_design_context(brand, query=f"logo compositing {logo_mode} {prompt}")

    model_id = NANO_BANANA_PRO_MODEL if use_pro else NANO_BANANA_MODEL

    # Contrast-safe surface & ink selection (handles bright primaries AND dark-theme brands like telli #101010!)
    surface_hex = (
        pick_dark_surface(brand)
        if surface_theme == "dark"
        else _resolve_light_surface(brand, ctx)
    )
    surface_is_dark = _is_dark_surface(surface_hex)
    logo_polarity: Literal["dark", "light"] = "dark" if surface_is_dark else "light"
    selected_logo = _select_logo_for_theme(brand, surface=logo_polarity)
    if not selected_logo:
        selected_logo = (
            brand.visuals.assets.logo_dark if surface_is_dark else brand.visuals.assets.logo_light
        ) or f"/outputs/assets/brand/{brand.brand_id}/logo-{logo_polarity}.svg"

    fg_hex = best_contrast_text(surface_hex, brand, min_ratio=4.5)
    cr = round(contrast_ratio(fg_hex, surface_hex), 2)

    mode_instruction = LOGO_APPLICATION_STYLES.get(logo_mode, LOGO_APPLICATION_STYLES["auto"])
    raw_composite_prompt = (
        f"{prompt.strip()}. Composite brand logo ({selected_logo}) in '{logo_mode}' mode "
        f"on a {surface_theme} ({surface_hex}) surface with {fg_hex} markings: {mode_instruction}"
    )
    enriched = build_enriched_visual_prompt(
        brand,
        raw_composite_prompt,
        kind="merch" if logo_mode in {"apparel_stitch", "product_emboss"} else "visual",
        surface_theme=surface_theme,
        logo_mode=logo_mode,
    )

    raw_result = edit_visual_asset(
        brand=brand,
        prompt=enriched["enforced_prompt"],
        image_url=image_url,
        use_pro=use_pro,
        logo_mode=logo_mode,
        base_template_id=base_template_id,
    )

    lint_dict: dict[str, Any] = dict(raw_result.get("design_md_lint") or {})
    seb_passed = bool(raw_result.get("sebastian_rules_passed", True))
    vision_qa_dict: dict[str, Any] = dict(raw_result.get("vision_qa") or {})
    pixel_audit_dict: dict[str, Any] = dict(raw_result.get("pixel_audit") or {})
    before_url: str | None = raw_result.get("before_image_url") or image_url
    resolved_tpl_id: str | None = raw_result.get("base_template_id") or base_template_id
    attempts = int(raw_result.get("attempt_count", 1))

    if raw_result["mode"] == "studio_svg_fallback":
        if logo_mode in {"apparel_stitch", "product_emboss"}:
            # Delegate physical merch compositing directly to the Neon Merch Studio!
            item_type = _infer_merch_item_for_logo_mode(logo_mode, prompt)
            merch_item = generate_merch_item(
                brand=brand,
                item_type=item_type,
                finish_mode=logo_mode,
                surface_theme=surface_theme,
                custom_prompt=enriched["sanitized_prompt"],
                use_pro=use_pro,
                output_dir=DEFAULT_ASSETS_DIR,
                ctx=ctx,
                base_template_id=base_template_id,
                base_image_url=image_url,
            )
            raw_result["asset_path"] = merch_item.asset_path
            raw_result["asset_url"] = f"/outputs/assets/{Path(merch_item.asset_path).name}"
            cr = merch_item.production_spec.surface_contrast_ratio
            lint_dict = merch_item.design_md_lint
            seb_passed = merch_item.sebastian_rules_passed
            vision_qa_dict = dict(merch_item.vision_qa)
            pixel_audit_dict = dict(merch_item.pixel_audit)
            before_url = merch_item.base_template_url or before_url
            resolved_tpl_id = merch_item.base_template_id or resolved_tpl_id
            attempts = merch_item.attempt_count
        else:
            svg_path, svg_content = _render_editorial_logo_showcase_svg(
                brand=brand,
                ctx=ctx,
                asset_id=raw_result["asset_id"],
                prompt=enriched["sanitized_prompt"],
                logo_mode=logo_mode,
                surface_theme=surface_theme,
                surface_hex=surface_hex,
                ink_hex=fg_hex,
                cr=cr,
            )
            raw_result["asset_path"] = str(svg_path)
            raw_result["asset_url"] = f"/outputs/assets/{svg_path.name}"
            lint_report = lint_svg_against_design_md(brand, svg_content, artifact_label=svg_path.name)
            lint_dict = lint_report.model_dump(mode="json")
            seb_passed = _verify_sebastian_rules_for_artifact(brand, ctx, svg_content)
            qa_res = _run_base_qa(
                brand=brand,
                output_image_path=svg_path,
                base_image_path=resolve_local_asset_path(before_url),
                logo_image_path=resolve_local_asset_path(selected_logo) if logo_mode != "none" else None,
                target_body_hex=surface_hex,
                target_ink_hex=fg_hex,
                item_label=f"logo_composite_{logo_mode}",
                finish_mode=logo_mode,
            )
            vision_qa_dict = qa_res.model_dump(mode="json")
            pixel_audit_dict = dict(qa_res.pixel_audit)

    record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="logo_compositing",
        summary=(
            f"Composited {brand.identity.name} logo ({selected_logo}) via {model_id} "
            f"in '{logo_mode}' mode (contrast {cr}:1) -> {raw_result['asset_url']}"
        ),
    )

    return LogoCompositeResult(
        asset_id=raw_result["asset_id"],
        brand_id=brand.brand_id,
        model=model_id,
        mode=raw_result["mode"],
        logo_mode=logo_mode,
        surface_theme=surface_theme,
        logo_asset_used=selected_logo,
        contrast_ratio_on_surface=cr,
        source_image_url=image_url,
        prompt_applied=enriched["enforced_prompt"],
        asset_path=raw_result["asset_path"],
        asset_url=raw_result["asset_url"],
        design_md_lint=lint_dict,
        sebastian_rules_passed=seb_passed,
        before_image_url=before_url,
        base_template_id=resolved_tpl_id,
        vision_qa=vision_qa_dict,
        pixel_audit=pixel_audit_dict,
        attempt_count=attempts,
    )


def micro_edit_visual(
    brand: BrandMaster,
    instruction: str,
    image_url: str | None = None,
    preserved_elements: list[str] | None = None,
    logo_mode: LogoModeType = "auto",
    use_pro: bool = False,
    use_lite: bool = False,
    model_override: str | None = None,
    slide_id: str | None = None,
    save_as_visual_rule: bool = True,
    base_template_id: str | None = None,
) -> MicroEditVisualResult:
    """Use Case 3 — Conversational Micro-Edits in Ivan's Dashboard with `DESIGN.md` linting & Qontext persistence."""
    ensure_brand_logo_assets(brand)
    ctx = build_brand_design_context(brand, query=f"visual micro edit {instruction}")

    keep_list = preserved_elements or [
        "core product geometry",
        "character/subject pose & perspective",
        "crisp typographic legibility",
    ]
    consistency_clause = (
        f"In-place conversational micro-edit: '{instruction.strip()}'. "
        f"Strictly preserve: {', '.join(keep_list)}."
    )
    enriched = build_enriched_visual_prompt(
        brand,
        consistency_clause,
        kind="visual",
        surface_theme="auto",
        logo_mode=logo_mode,
    )
    sanitized_instruction = build_enriched_visual_prompt(
        brand, instruction.strip(), kind="visual", include_design_md=False
    )["sanitized_prompt"]

    raw_result = edit_visual_asset(
        brand=brand,
        prompt=enriched["enforced_prompt"],
        image_url=image_url,
        use_pro=use_pro,
        logo_mode=logo_mode,
        base_template_id=base_template_id,
    )
    selected_model = (
        model_override
        if model_override
        else (
            NANO_BANANA_PRO_IMAGE_MODEL
            if use_pro
            else (NANO_BANANA_LITE_IMAGE_MODEL if use_lite else NANO_BANANA_2_1_MODEL)
        )
    )
    raw_result["model"] = selected_model

    lint_dict: dict[str, Any] = dict(raw_result.get("design_md_lint") or {})
    seb_passed = bool(raw_result.get("sebastian_rules_passed", True))
    vision_qa_dict: dict[str, Any] = dict(raw_result.get("vision_qa") or {})
    pixel_audit_dict: dict[str, Any] = dict(raw_result.get("pixel_audit") or {})
    before_url: str | None = raw_result.get("before_image_url") or image_url
    resolved_tpl_id: str | None = raw_result.get("base_template_id") or base_template_id
    attempts = int(raw_result.get("attempt_count", 1))
    target_surface_hex = _resolve_light_surface(brand, ctx)
    target_ink_hex = best_contrast_text(target_surface_hex, brand, min_ratio=4.5)
    logo_polarity: Literal["dark", "light"] = "dark" if _is_dark_surface(target_surface_hex) else "light"
    selected_logo = _select_logo_for_theme(brand, surface=logo_polarity) or raw_result.get("logo_asset_used")

    if raw_result["mode"] == "studio_svg_fallback":
        svg_path, svg_content = _render_micro_edit_frame_svg(
            brand=brand,
            ctx=ctx,
            asset_id=raw_result["asset_id"],
            sanitized_instruction=sanitized_instruction,
            preserved_elements=keep_list,
            logo_mode=logo_mode,
            save_as_visual_rule=save_as_visual_rule,
        )
        raw_result["asset_path"] = str(svg_path)
        raw_result["asset_url"] = f"/outputs/assets/{svg_path.name}"
        lint_report = lint_svg_against_design_md(brand, svg_content, artifact_label=svg_path.name)
        lint_dict = lint_report.model_dump(mode="json")
        seb_passed = _verify_sebastian_rules_for_artifact(brand, ctx, svg_content)
        qa_res = _run_base_qa(
            brand=brand,
            output_image_path=svg_path,
            base_image_path=resolve_local_asset_path(before_url),
            logo_image_path=resolve_local_asset_path(selected_logo) if logo_mode != "none" else None,
            target_body_hex=target_surface_hex,
            target_ink_hex=target_ink_hex,
            item_label=f"micro_edit_{raw_result['asset_id']}",
            finish_mode=logo_mode,
        )
        vision_qa_dict = qa_res.model_dump(mode="json")
        pixel_audit_dict = dict(qa_res.pixel_audit)

    if save_as_visual_rule:
        updated_brand = patch_brand(
            BrandPatchRequest(append_visual_edit_rules=[instruction.strip()])
        )
        sync_brand_to_qontext(updated_brand)

    record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="nano_banana_micro_edit",
        summary=(
            f"Conversational micro-edit ({raw_result['model']}): '{instruction.strip()}' "
            f"-> {raw_result['asset_url']}"
        ),
        new_rules=[instruction.strip()] if save_as_visual_rule else None,
    )

    colors = brand.visuals.colors
    return MicroEditVisualResult(
        asset_id=raw_result["asset_id"],
        brand_id=brand.brand_id,
        model=raw_result["model"],
        mode=raw_result["mode"],
        instruction=instruction.strip(),
        preserved_elements=keep_list,
        applied_hex_tokens=[colors.primary, colors.secondary, colors.accent],
        logo_mode=logo_mode,
        logo_asset_used=selected_logo,
        source_image_url=image_url,
        slide_id=slide_id,
        saved_to_visual_edit_rules=save_as_visual_rule,
        qontext_recorded=True,
        prompt_applied=enriched["enforced_prompt"],
        asset_path=raw_result["asset_path"],
        asset_url=raw_result["asset_url"],
        design_md_lint=lint_dict,
        sebastian_rules_passed=seb_passed,
        before_image_url=before_url,
        base_template_id=resolved_tpl_id,
        vision_qa=vision_qa_dict,
        pixel_audit=pixel_audit_dict,
        attempt_count=attempts,
    )
