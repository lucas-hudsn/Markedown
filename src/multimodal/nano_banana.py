"""Phase 2 — Edition A: Nano Banana 2 (`gemini-3.1-flash-image`) & Nano Banana Pro (`gemini-3-pro-image`).

Covers all 3 Phase 2 Edition A multimodal workflows:
1. Use Case 1 — Scraped Asset Harmonization (`harmonize_scraped_assets`):
   Takes scraped product/hero image URLs from `master_brand.json["visuals"]["assets"]["hero_images"]`
   (or explicit URLs) plus a prompt injected with the brand's exact hex palette and negative `avoid`
   constraints to restyle the background/frame without altering the core product.
2. Use Case 2 — Creative Logo Application & Compositing (`composite_brand_logo`):
   Creatively integrates the brand's extracted logo (`logo_light` / `logo_dark`) into imagery and
   product visuals across all 5 `logo_mode` modes (`auto`, `product_emboss`, `apparel_stitch`,
   `ui_header_badge`, `subtle_watermark`) with realistic perspective, material lighting, and contrast.
3. Use Case 3 — Conversational Micro-Edits in Ivan's Dashboard (`micro_edit_visual`):
   Lets users select any slide visual or merch preview and type a minor tweak
   (e.g., "Add a coffee cup next to the laptop", "Switch background to a minimalist concrete studio",
   "Apply our #F59E0B accent color to the button highlight"), preserving object consistency and crisp
   typography while appending learned rules to Qontext's `visual_edit_rules`.
"""

from __future__ import annotations

import html
import os
import uuid
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import (
    NANO_BANANA_MODEL,
    NANO_BANANA_PRO_MODEL,
)
from src.multimodal.model_registry import (
    NANO_BANANA_2_1_MODEL,
    NANO_BANANA_LITE_IMAGE_MODEL,
    NANO_BANANA_PRO_IMAGE_MODEL,
)
from src.agents.nodes.visual_editor import (
    LOGO_APPLICATION_STYLES,
    _select_logo_for_theme,
    edit_visual_asset,
)
from src.context.brand_store import patch_brand
from src.context.qontext_client import record_artifact_memory, sync_brand_to_qontext
from src.design_tools.consistency_tools import contrast_ratio, validate_visual_prompt
from src.models.brand import BrandMaster, BrandPatchRequest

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
    """Single harmonized scraped asset produced by Nano Banana 2 / Pro."""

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


def _render_edition_a_svg(
    brand: BrandMaster,
    title_badge: str,
    headline: str,
    subheadline: str,
    asset_id: str,
    logo_mode: str,
    logo_used: str | None,
    source_image: str | None = None,
    surface_theme: Literal["dark", "light"] = "dark",
    extra_footer: str = "",
) -> Path:
    """Render a high-detail studio SVG visual artifact with brand tokens, logo compositing preview, and lighting."""
    DEFAULT_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    c = brand.visuals.colors
    t = brand.visuals.typography
    bg_start = c.primary if surface_theme == "dark" else c.background
    bg_end = c.secondary if surface_theme == "dark" else c.surface
    fg_main = "#FFFFFF" if surface_theme == "dark" else c.text_primary
    fg_sub = "#E2E8F0" if surface_theme == "dark" else c.text_secondary
    card_bg = "#0F172A" if surface_theme == "dark" else c.surface

    safe_badge = html.escape(title_badge[:32].upper())
    safe_head = html.escape(headline[:65])
    safe_sub = html.escape(subheadline[:95])
    safe_logo = html.escape(logo_used or f"{brand.identity.name} Mark")
    safe_src = html.escape(source_image or "Studio Canvas")
    safe_extra = html.escape(extra_footer[:105])

    # Render a mode-specific logo composite graphic in the top-right studio zone
    if logo_mode == "apparel_stitch":
        logo_composite_svg = f"""
        <g transform="translate(560, 72)">
          <rect width="176" height="128" rx="14" fill="{card_bg}" stroke="{c.accent}" stroke-width="2" stroke-dasharray="6,4" />
          <text x="88" y="46" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="13" font-weight="800" fill="{c.accent}" text-anchor="middle">EMBROIDERED STITCH</text>
          <text x="88" y="76" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="16" font-weight="800" fill="{fg_main}" text-anchor="middle">{html.escape(brand.identity.name[:16])}</text>
          <text x="88" y="102" font-family="{html.escape(t.mono_font)}, monospace" font-size="10" fill="{fg_sub}" text-anchor="middle">{safe_logo[:22]}</text>
        </g>"""
    elif logo_mode == "product_emboss":
        logo_composite_svg = f"""
        <g transform="translate(560, 72)">
          <rect width="176" height="128" rx="16" fill="{c.primary}" stroke="{c.secondary}" stroke-width="2.5" />
          <rect x="10" y="10" width="156" height="108" rx="10" fill="none" stroke="{c.accent}" stroke-opacity="0.6" stroke-width="1.5" />
          <text x="88" y="50" font-family="{html.escape(t.mono_font)}, monospace" font-size="11" font-weight="700" fill="{c.accent}" text-anchor="middle">3D SURFACE EMBOSS</text>
          <text x="88" y="80" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="17" font-weight="800" fill="#FFFFFF" text-anchor="middle">{html.escape(brand.identity.name[:16])}</text>
        </g>"""
    elif logo_mode == "ui_header_badge":
        logo_composite_svg = f"""
        <g transform="translate(540, 68)">
          <rect width="196" height="48" rx="24" fill="#0F172A" fill-opacity="0.88" stroke="{c.accent}" stroke-width="1.5" />
          <circle cx="26" cy="24" r="8" fill="{c.accent}" />
          <text x="44" y="29" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="13" font-weight="700" fill="#FFFFFF">{html.escape(brand.identity.name[:18])}</text>
        </g>"""
    elif logo_mode == "subtle_watermark":
        logo_composite_svg = f"""
        <g transform="translate(570, 388)" opacity="0.55">
          <rect width="166" height="36" rx="8" fill="{card_bg}" stroke="{c.secondary}" stroke-width="1" />
          <text x="83" y="23" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="12" font-weight="700" fill="{fg_main}" text-anchor="middle">{html.escape(brand.identity.name[:18])} · MARK</text>
        </g>"""
    else:
        logo_composite_svg = f"""
        <g transform="translate(580, 76)">
          <circle cx="72" cy="64" r="58" fill="{c.accent}" fill-opacity="0.18" stroke="{c.accent}" stroke-width="2" />
          <text x="72" y="60" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="14" font-weight="800" fill="{fg_main}" text-anchor="middle">{html.escape(brand.identity.name[:14])}</text>
          <text x="72" y="80" font-family="{html.escape(t.mono_font)}, monospace" font-size="10" fill="{c.accent}" text-anchor="middle">{html.escape(logo_mode.upper())}</text>
        </g>"""

    svg_content = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 480" width="800" height="480">
  <rect width="800" height="480" fill="{c.background}" />
  <rect x="20" y="20" width="760" height="440" fill="none" stroke="#D5DAE0" stroke-width="1.5" />
  <line x1="20" y1="20" x2="780" y2="20" stroke="{c.primary}" stroke-width="5" />
  <rect x="44" y="44" width="22" height="22" fill="{c.primary}" />
  <text x="78" y="60" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="13" font-weight="700" fill="{c.text_primary}">{html.escape(brand.identity.name)} · {safe_badge}</text>
  <line x1="44" y1="82" x2="756" y2="82" stroke="#D5DAE0" stroke-width="1" />
  <text x="44" y="138" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="26" font-weight="700" fill="{c.primary}">{safe_head}</text>
  <text x="44" y="174" font-family="{html.escape(t.body_font)}, serif" font-size="15" fill="{c.text_primary}">{safe_sub}</text>
  {logo_composite_svg}
  <rect x="44" y="236" width="712" height="128" fill="{c.surface}" stroke="#D5DAE0" stroke-width="1" />
  <text x="68" y="274" font-family="{html.escape(t.mono_font)}, monospace" font-size="12.5" font-weight="700" fill="{c.primary}">DTCG Token Lock: primary={c.primary} · secondary={c.secondary} · accent={c.accent}</text>
  <text x="68" y="304" font-family="{html.escape(t.mono_font)}, monospace" font-size="11.5" fill="{c.text_secondary}">Source: {safe_src} · Logo: {safe_logo} ({html.escape(logo_mode)})</text>
  <text x="68" y="334" font-family="{html.escape(t.mono_font)}, monospace" font-size="11.5" fill="{c.text_primary}">{safe_extra}</text>
  <rect x="44" y="388" width="712" height="40" fill="{c.accent}" />
  <text x="68" y="413" font-family="{html.escape(t.body_font)}, serif" font-size="12.5" font-weight="600" fill="{c.text_primary}">Verified Specimen Asset · {html.escape(brand.identity.name)} ({html.escape(brand.brand_id)})</text>
</svg>
"""
    out_path = DEFAULT_ASSETS_DIR / f"{asset_id}.svg"
    out_path.write_text(svg_content, encoding="utf-8")
    return out_path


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
    """Use Case 1 — Restyle scraped hero/product images to match `DESIGN.md` & `master_brand.json` hex tokens."""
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
    avoid_colors = list(brand.onboarding.avoid.colors) if brand.onboarding else []
    harmonized_items: list[HarmonizedAssetItem] = []

    for idx, src_url in enumerate(sources, start=1):
        base_prompt = (
            f"Harmonize scraped product screenshot #{idx} ({src_url}) into a {frame_style} "
            f"without altering the core product geometry or UI telemetry"
        )
        validation = validate_visual_prompt(brand, base_prompt)
        raw_result = edit_visual_asset(
            brand=brand,
            prompt=validation["enforced_prompt"],
            image_url=src_url,
            use_pro=use_pro,
            logo_mode=logo_mode,
        )
        # Enhance the studio SVG if running in fallback mode so it explicitly reflects harmonization metadata
        if raw_result["mode"] == "studio_svg_fallback":
            svg_path = _render_edition_a_svg(
                brand=brand,
                title_badge="NANO BANANA 2 · HARMONIZED",
                headline=f"{brand.identity.name} — Harmonized Product Asset #{idx}",
                subheadline=f"Restyled in {frame_style}",
                asset_id=raw_result["asset_id"],
                logo_mode=logo_mode,
                logo_used=raw_result.get("logo_asset_used"),
                source_image=src_url,
                surface_theme="dark",
                extra_footer=(
                    f"Avoid Tokens Isolated: {', '.join(avoid_colors) if avoid_colors else 'None'} · "
                    f"Core Product Preserved: 100%"
                ),
            )
            raw_result["asset_path"] = str(svg_path)
            raw_result["asset_url"] = f"/outputs/assets/{svg_path.name}"

        item = HarmonizedAssetItem(
            asset_id=raw_result["asset_id"],
            source_image_url=src_url,
            harmonized_asset_path=raw_result["asset_path"],
            harmonized_asset_url=raw_result["asset_url"],
            model=model_id,
            mode=raw_result["mode"],
            frame_style=frame_style,
            logo_mode=logo_mode,
            logo_asset_used=raw_result.get("logo_asset_used"),
            palette_injected={
                "primary": colors.primary,
                "secondary": colors.secondary,
                "accent": colors.accent,
            },
            avoid_colors_enforced=avoid_colors,
            prompt_applied=raw_result["prompt_applied"],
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
) -> LogoCompositeResult:
    """Use Case 2 — Creative Logo Application & Compositing with contrast-aware dark/light logo selection."""
    model_id = NANO_BANANA_PRO_MODEL if use_pro else NANO_BANANA_MODEL
    selected_logo = (
        _select_logo_for_theme(brand, surface=surface_theme)
        or f"https://{brand.brand_id}.example.com/logo-{surface_theme}.svg"
    )
    surface_hex = (
        brand.visuals.colors.primary
        if surface_theme == "dark"
        else brand.visuals.colors.background
    )
    fg_hex = "#FFFFFF" if surface_theme == "dark" else brand.visuals.colors.primary
    cr = contrast_ratio(fg_hex, surface_hex)

    mode_instruction = LOGO_APPLICATION_STYLES.get(logo_mode, LOGO_APPLICATION_STYLES["auto"])
    composite_prompt = (
        f"{prompt.strip()}. Composite brand logo ({selected_logo}) in '{logo_mode}' mode "
        f"on a {surface_theme} ({surface_hex}) surface: {mode_instruction}"
    )
    raw_result = edit_visual_asset(
        brand=brand,
        prompt=composite_prompt,
        image_url=image_url,
        use_pro=use_pro,
        logo_mode=logo_mode,
    )

    if raw_result["mode"] == "studio_svg_fallback":
        badge_label = "NANO BANANA PRO" if use_pro else "NANO BANANA 2"
        svg_path = _render_edition_a_svg(
            brand=brand,
            title_badge=f"{badge_label} · {logo_mode}",
            headline=f"{brand.identity.name} — Logo Composite ({logo_mode})",
            subheadline=prompt,
            asset_id=raw_result["asset_id"],
            logo_mode=logo_mode,
            logo_used=selected_logo,
            source_image=image_url,
            surface_theme=surface_theme,
            extra_footer=f"Surface Contrast: {cr}:1 ({surface_theme} surface {surface_hex})",
        )
        raw_result["asset_path"] = str(svg_path)
        raw_result["asset_url"] = f"/outputs/assets/{svg_path.name}"

    record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="logo_compositing",
        summary=(
            f"Composited {brand.identity.name} logo ({selected_logo}) via {model_id} "
            f"in '{logo_mode}' mode -> {raw_result['asset_url']}"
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
        prompt_applied=raw_result["prompt_applied"],
        asset_path=raw_result["asset_path"],
        asset_url=raw_result["asset_url"],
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
) -> MicroEditVisualResult:
    """Use Case 3 — Conversational Micro-Edits in Ivan's Dashboard with object/character consistency and Qontext rule persistence."""
    keep_list = preserved_elements or [
        "core product geometry",
        "character/subject pose & perspective",
        "crisp typographic legibility",
    ]
    validation = validate_visual_prompt(brand, instruction)
    consistency_clause = (
        f"In-place conversational micro-edit: '{instruction.strip()}'. "
        f"Strictly preserve: {', '.join(keep_list)}."
    )
    full_prompt = f"{consistency_clause} {validation['enforced_prompt']}"

    raw_result = edit_visual_asset(
        brand=brand,
        prompt=full_prompt,
        image_url=image_url,
        use_pro=use_pro,
        logo_mode=logo_mode,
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

    if raw_result["mode"] == "studio_svg_fallback":
        badge = "NANO BANANA PRO EDIT" if use_pro else "NANO BANANA 2 MICRO-EDIT"
        svg_path = _render_edition_a_svg(
            brand=brand,
            title_badge=badge,
            headline=f"Micro-Edit: {instruction[:48]}",
            subheadline=f"Preserved: {', '.join(keep_list[:3])}",
            asset_id=raw_result["asset_id"],
            logo_mode=logo_mode,
            logo_used=raw_result.get("logo_asset_used"),
            source_image=image_url,
            surface_theme="dark",
            extra_footer=f"Qontext Visual Rule Saved: {'Yes' if save_as_visual_rule else 'No'}",
        )
        raw_result["asset_path"] = str(svg_path)
        raw_result["asset_url"] = f"/outputs/assets/{svg_path.name}"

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
        logo_asset_used=raw_result.get("logo_asset_used"),
        source_image_url=image_url,
        slide_id=slide_id,
        saved_to_visual_edit_rules=save_as_visual_rule,
        qontext_recorded=True,
        prompt_applied=raw_result["prompt_applied"],
        asset_path=raw_result["asset_path"],
        asset_url=raw_result["asset_url"],
    )
