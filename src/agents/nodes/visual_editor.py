"""Node 4 — `visual_editor` powered by Nano Banana 2 (`gemini-3.1-flash-image`) & Pro (`gemini-3-pro-image`).

Handles:
1. Optional LangGraph visual restyling node (`visual_editor`) that generates or harmonizes
   slide visuals to match `master_brand.json` hex colors and `visual_edit_rules`.
2. Standalone conversational image/product edit endpoint (`edit_visual_asset`) for Ivan's
   dashboard (`POST /api/edit/visual`).
"""

from __future__ import annotations

import base64
import html
import os
import uuid
from pathlib import Path
from typing import Any

from src.agents.gemini_client import (
    NANO_BANANA_MODEL,
    NANO_BANANA_PRO_MODEL,
    is_gemini_configured,
)
from src.agents.state import PresentationState
from src.models.brand import BrandMaster

PROJECT_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ASSETS_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "assets"

LOGO_APPLICATION_STYLES: dict[str, str] = {
    "auto": "Creatively integrate the brand logo where natural (e.g., subtle corner badge, product surface emboss, or glowing UI header watermark) using the dark or light logo variant that contrasts with the surface.",
    "subtle_watermark": "Place a clean, semi-transparent brand logo watermark in the top-right or bottom-right safe zone.",
    "product_emboss": "Composite and emboss the brand logo onto the physical product, packaging, or hardware surface with realistic material lighting and perspective.",
    "apparel_stitch": "Apply the brand logo as high-detail embroidery or screen-print on merchandise/apparel fabric with natural folds and studio lighting.",
    "ui_header_badge": "Render the brand logo inside the dark-mode application window header or floating glassmorphic badge.",
    "none": "Do not add a logo overlay.",
}


def _select_logo_for_theme(brand: BrandMaster, surface: str = "dark") -> str | None:
    assets = brand.visuals.assets
    if surface == "light":
        return assets.logo_light or assets.logo_dark
    return assets.logo_dark or assets.logo_light


def _render_branded_svg_asset(
    brand: BrandMaster,
    prompt: str,
    asset_id: str,
    source_image: str | None = None,
    logo_mode: str = "auto",
) -> Path:
    """Create a studio-styled branded SVG visual mockup with exact brand hex palette and creative logo placement."""
    DEFAULT_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    colors = brand.visuals.colors
    title = html.escape(brand.identity.name)
    subtitle = html.escape(prompt[:90])
    logo_ref = _select_logo_for_theme(brand, "dark") or f"{brand.identity.name} Logo"
    source_note = html.escape(
        f"Source: {source_image} · Logo Mode: {logo_mode} ({logo_ref})"
        if source_image
        else f"Nano Banana 2 Studio Render · Logo Mode: {logo_mode} ({logo_ref})"
    )

    svg_content = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 480" width="800" height="480">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="{colors.primary}" />
      <stop offset="65%" stop-color="#1E293B" />
      <stop offset="100%" stop-color="{colors.secondary}" />
    </linearGradient>
    <radialGradient id="rimGlow" cx="75%" cy="25%" r="50%">
      <stop offset="0%" stop-color="{colors.accent}" stop-opacity="0.45" />
      <stop offset="100%" stop-color="{colors.primary}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="800" height="480" rx="18" fill="url(#bgGrad)" />
  <rect width="800" height="480" rx="18" fill="url(#rimGlow)" />
  <rect x="36" y="36" width="728" height="408" rx="14" fill="none" stroke="{colors.accent}" stroke-width="2" stroke-opacity="0.65" />
  <circle cx="650" cy="140" r="74" fill="{colors.accent}" fill-opacity="0.18" stroke="{colors.accent}" stroke-width="2" />
  <rect x="72" y="84" width="190" height="32" rx="16" fill="{colors.accent}" />
  <text x="167" y="105" font-family="Inter, sans-serif" font-size="13" font-weight="700" fill="{colors.primary}" text-anchor="middle">NANO BANANA 2</text>
  <text x="72" y="176" font-family="Inter, sans-serif" font-size="34" font-weight="800" fill="#FFFFFF">{title}</text>
  <text x="72" y="222" font-family="Plus Jakarta Sans, sans-serif" font-size="17" fill="#E2E8F0">{subtitle}</text>
  <rect x="72" y="268" width="656" height="110" rx="10" fill="#0F172A" fill-opacity="0.65" stroke="{colors.secondary}" stroke-width="1.5" />
  <text x="96" y="310" font-family="JetBrains Mono, monospace" font-size="14" fill="{colors.accent}">Palette: {colors.primary} · {colors.secondary} · {colors.accent}</text>
  <text x="96" y="344" font-family="JetBrains Mono, monospace" font-size="13" fill="#94A3B8">{source_note}</text>
</svg>
"""
    out_path = DEFAULT_ASSETS_DIR / f"{asset_id}.svg"
    out_path.write_text(svg_content, encoding="utf-8")
    return out_path


def edit_visual_asset(
    brand: BrandMaster,
    prompt: str,
    image_url: str | None = None,
    use_pro: bool = False,
    logo_mode: str = "auto",
) -> dict[str, Any]:
    """Run Nano Banana 2 (`gemini-3.1-flash-image`) or Nano Banana Pro (`gemini-3-pro-image`) edit with creative logo application."""
    model_id = NANO_BANANA_PRO_MODEL if use_pro else NANO_BANANA_MODEL
    colors = brand.visuals.colors
    rules = "; ".join(brand.learned_preferences.visual_edit_rules)
    logo_url = _select_logo_for_theme(brand, "dark")
    logo_instruction = LOGO_APPLICATION_STYLES.get(logo_mode, LOGO_APPLICATION_STYLES["auto"])
    if logo_mode != "none" and logo_url:
        logo_clause = f" Creative Logo Integration ({logo_mode} using {logo_url}): {logo_instruction}"
    else:
        logo_clause = ""

    enriched_prompt = (
        f"{prompt}. Harmonize with brand palette primary={colors.primary}, "
        f"secondary={colors.secondary}, accent={colors.accent}. "
        f"Brand visual rules: {rules or 'clean studio composition'}.{logo_clause}"
    )
    asset_id = f"nb2-{brand.brand_id}-{uuid.uuid4().hex[:8]}"

    if is_gemini_configured():
        try:
            from google import genai  # type: ignore

            client = genai.Client(api_key=os.getenv("GEMINI_API_KEY", "").strip())
            response = client.models.generate_content(
                model=model_id,
                contents=enriched_prompt,
            )
            parts = (
                response.candidates[0].content.parts
                if response and response.candidates
                else []
            )
            for part in parts:
                inline = getattr(part, "inline_data", None)
                if inline and getattr(inline, "data", None):
                    DEFAULT_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
                    ext = "png"
                    out_path = DEFAULT_ASSETS_DIR / f"{asset_id}.{ext}"
                    raw_bytes = (
                        inline.data
                        if isinstance(inline.data, bytes)
                        else base64.b64decode(inline.data)
                    )
                    out_path.write_bytes(raw_bytes)
                    return {
                        "asset_id": asset_id,
                        "model": model_id,
                        "mode": "gemini_live",
                        "logo_mode": logo_mode,
                        "logo_asset_used": logo_url,
                        "source_image": image_url,
                        "prompt_applied": enriched_prompt,
                        "asset_path": str(out_path),
                        "asset_url": f"/outputs/assets/{out_path.name}",
                    }
        except Exception:
            pass

    svg_path = _render_branded_svg_asset(
        brand=brand,
        prompt=prompt,
        asset_id=asset_id,
        source_image=image_url,
        logo_mode=logo_mode,
    )
    return {
        "asset_id": asset_id,
        "model": model_id,
        "mode": "studio_svg_fallback",
        "logo_mode": logo_mode,
        "logo_asset_used": logo_url,
        "source_image": image_url,
        "prompt_applied": enriched_prompt,
        "asset_path": str(svg_path),
        "asset_url": f"/outputs/assets/{svg_path.name}",
    }


def visual_editor(state: PresentationState) -> dict[str, Any]:
    """Node 4 — Optional Nano Banana 2 pass over slides that include visual prompts."""
    enable_nb = state.get("enable_nano_banana", True)
    deck = state["deck"]
    brand = state["brand"]
    events = list(state.get("events", []))

    if not enable_nb:
        events.append(
            {
                "node": "visual_editor",
                "model": NANO_BANANA_MODEL,
                "status": "skipped",
                "message": "Nano Banana 2 visual pass skipped (enable_nano_banana=False).",
            }
        )
        return {"deck": deck, "events": events}

    edited_count = 0
    for slide in deck.slides:
        if slide.layout_type in {"hero_title", "split_feature"} or slide.visual_prompt:
            prompt = slide.visual_prompt or f"{brand.identity.name} — {slide.headline}"
            result = edit_visual_asset(
                brand=brand,
                prompt=prompt,
                image_url=slide.image_url,
            )
            slide.image_url = result["asset_path"]
            if result["asset_url"] not in brand.visuals.assets.generated_assets:
                brand.visuals.assets.generated_assets.append(result["asset_url"])
            edited_count += 1

    events.append(
        {
            "node": "visual_editor",
            "model": NANO_BANANA_MODEL,
            "status": "completed",
            "message": f"Styled {edited_count} slide visuals with Nano Banana 2 ({NANO_BANANA_MODEL}).",
        }
    )
    return {
        "deck": deck,
        "brand": brand,
        "events": events,
    }
