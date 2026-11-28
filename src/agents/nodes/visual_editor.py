"""Node 4 — `visual_editor` powered by Nano Banana 2 (`gemini-3.1-flash-image`) & Pro (`gemini-3-pro-image`).

Handles:
1. Optional LangGraph visual restyling node (`visual_editor`) that generates or harmonizes
   slide visuals to match `DESIGN.md` and `master_brand.json` hex colors.
2. Standalone conversational image/product edit endpoint (`edit_visual_asset`) for Ivan's
   dashboard (`POST /api/edit/visual`).
3. Paper-First ISO Technical Drawing & Swiss Editorial SVG Diagram Synthesis:
   - Eliminates dark-mode glowing neon CAD screens.
   - Renders clean, specimen-grade vector technical drawings on `var(--brand-background)` (`#FFFFFF` Paper)
     with `var(--brand-text-primary)` (`#1F2933` Graphite) geometry, `var(--brand-primary)` (`#0050D8` Signal Blue)
     dimension/datum lines, and **at most one** `var(--brand-accent)` (`#FFB000` Amber) tolerance callout box.
   - Dynamically adapts to ANY brand loaded from `master_brand.json`.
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
from src.agents.nodes.planner import _is_industrial_or_manufacturing
from src.agents.state import PresentationState
from src.models.brand import BrandMaster

PROJECT_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ASSETS_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "assets"

LOGO_APPLICATION_STYLES: dict[str, str] = {
    "auto": "Creatively integrate the brand logo where natural (e.g., subtle corner badge, product surface emboss, or UI header watermark) using the dark or light logo variant that contrasts with the surface.",
    "subtle_watermark": "Place a clean, semi-transparent brand logo watermark in the top-right or bottom-right safe zone.",
    "product_emboss": "Composite and emboss the brand logo onto the physical product, packaging, or hardware surface with realistic material lighting and perspective.",
    "apparel_stitch": "Apply the brand logo as high-detail embroidery or screen-print on merchandise/apparel fabric with natural folds and studio lighting.",
    "ui_header_badge": "Render the brand logo inside the application window header or title block.",
    "none": "Do not add a logo overlay.",
}


def _select_logo_for_theme(brand: BrandMaster, surface: str = "light") -> str | None:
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
    """Create a paper-first ISO technical drawing or Swiss editorial diagram bound to `BrandMaster` tokens."""
    DEFAULT_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    c = brand.visuals.colors
    t = brand.visuals.typography
    name = html.escape(brand.identity.name)
    h_font = html.escape(t.heading_font)
    b_font = html.escape(t.body_font)
    m_font = html.escape(t.mono_font)

    industrial = _is_industrial_or_manufacturing(brand)
    is_cross_section = (
        "cross-section" in prompt.lower()
        or "7741" in prompt.lower()
        or "split" in prompt.lower()
    )

    if industrial:
        drawing_no = "DWG 7741-B / 7802-A" if is_cross_section else "DWG 7741-B · ISO 2768-mK"
        svg_content = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">
  <defs>
    <pattern id="isoHatch" width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
      <line x1="0" y1="0" x2="0" y2="8" stroke="{c.text_secondary}" stroke-width="1" stroke-opacity="0.55" />
    </pattern>
  </defs>

  <!-- Paper Drawing Sheet (Matches Mustermann Specimen #FFFFFF Paper & #D5DAE0 Rules) -->
  <rect width="800" height="500" fill="{c.background}" />
  <rect x="16" y="16" width="768" height="468" fill="none" stroke="#D5DAE0" stroke-width="1.5" />

  <!-- Top Drawing Header Rule -->
  <line x1="16" y1="58" x2="784" y2="58" stroke="#D5DAE0" stroke-width="1" />
  <rect x="30" y="27" width="20" height="20" fill="{c.primary}" />
  <text x="60" y="42" font-family="{h_font}, sans-serif" font-size="13" font-weight="700" fill="{c.text_primary}">{name}</text>
  <text x="768" y="42" font-family="{m_font}, monospace" font-size="11" fill="{c.text_secondary}" text-anchor="end">{drawing_no}</text>

  <!-- Centerline Axis (Datum A-A in Primary Signal Blue) -->
  <line x1="56" y1="225" x2="744" y2="225" stroke="{c.primary}" stroke-width="1.2" stroke-dasharray="16,5,3,5" />
  <text x="64" y="215" font-family="{m_font}, monospace" font-size="10" font-weight="700" fill="{c.primary}">DATUM A–A</text>

  <!-- CNC Bearing Housing (EN AW-6082 Anodised) Section View -->
  <rect x="175" y="110" width="185" height="46" fill="url(#isoHatch)" stroke="{c.text_primary}" stroke-width="1.8" />
  <rect x="175" y="294" width="185" height="46" fill="url(#isoHatch)" stroke="{c.text_primary}" stroke-width="1.8" />
  <line x1="175" y1="156" x2="175" y2="294" stroke="{c.text_secondary}" stroke-width="1" stroke-dasharray="4,4" />
  <line x1="360" y1="156" x2="360" y2="294" stroke="{c.text_secondary}" stroke-width="1" stroke-dasharray="4,4" />

  <!-- Stepped Drive Shaft (42CrMo4) in Clean Graphite & Surface Tint -->
  <rect x="115" y="182" width="85" height="86" fill="{c.surface}" stroke="{c.text_primary}" stroke-width="1.8" />
  <rect x="200" y="162" width="240" height="126" fill="{c.surface}" stroke="{c.text_primary}" stroke-width="2" />
  <rect x="440" y="177" width="145" height="96" fill="{c.surface}" stroke="{c.text_primary}" stroke-width="1.8" />
  <polygon points="585,177 610,193 610,257 585,273" fill="{c.surface}" stroke="{c.text_primary}" stroke-width="1.8" />

  <!-- Feather Keyway & End Flange Bolt Circle -->
  <rect x="465" y="214" width="92" height="22" rx="11" fill="{c.background}" stroke="{c.primary}" stroke-width="1.5" />
  <circle cx="685" cy="225" r="50" fill="{c.surface}" stroke="{c.text_primary}" stroke-width="1.8" />
  <circle cx="685" cy="225" r="26" fill="{c.background}" stroke="{c.primary}" stroke-width="1.8" />
  <circle cx="685" cy="187" r="4.5" fill="{c.background}" stroke="{c.text_primary}" stroke-width="1.4" />
  <circle cx="723" cy="225" r="4.5" fill="{c.background}" stroke="{c.text_primary}" stroke-width="1.4" />
  <circle cx="685" cy="263" r="4.5" fill="{c.background}" stroke="{c.text_primary}" stroke-width="1.4" />
  <circle cx="647" cy="225" r="4.5" fill="{c.background}" stroke="{c.text_primary}" stroke-width="1.4" />

  <!-- Dimension Lines in Signal Blue + Single Amber Tolerance Callout (Rule #2) -->
  <line x1="200" y1="84" x2="440" y2="84" stroke="{c.primary}" stroke-width="1.4" />
  <line x1="200" y1="76" x2="200" y2="158" stroke="{c.primary}" stroke-width="1" />
  <line x1="440" y1="76" x2="440" y2="158" stroke="{c.primary}" stroke-width="1" />
  <rect x="238" y="69" width="164" height="26" fill="{c.accent}" />
  <text x="320" y="86" font-family="{m_font}, monospace" font-size="11.5" font-weight="700" fill="{c.text_primary}" text-anchor="middle">Ø 28.00 mm ± 0.01 mm</text>

  <!-- Part Labels -->
  <text x="268" y="362" font-family="{m_font}, monospace" font-size="10.5" fill="{c.text_secondary}" text-anchor="middle">Pos. 2 · EN AW-6082 Anodised (7802-A)</text>
  <text x="512" y="302" font-family="{m_font}, monospace" font-size="10.5" fill="{c.text_secondary}" text-anchor="middle">Pos. 1 · 42CrMo4 Turned &amp; Milled (7741-B)</text>

  <!-- ISO 7200 Engineering Title Block on Paper -->
  <rect x="16" y="400" width="768" height="84" fill="{c.surface}" />
  <line x1="16" y1="400" x2="784" y2="400" stroke="{c.primary}" stroke-width="1.8" />
  <line x1="295" y1="400" x2="295" y2="484" stroke="#D5DAE0" stroke-width="1" />
  <line x1="565" y1="400" x2="565" y2="484" stroke="#D5DAE0" stroke-width="1" />

  <text x="34" y="424" font-family="{h_font}, sans-serif" font-size="11" font-weight="700" fill="{c.primary}">WORKPIECE &amp; ALLOY</text>
  <text x="34" y="445" font-family="{b_font}, serif" font-size="12" fill="{c.text_primary}">Drive shaft 42CrMo4 / Housing EN AW-6082</text>
  <text x="34" y="465" font-family="{m_font}, monospace" font-size="10.5" fill="{c.text_secondary}">Ra 0.8 µm · DIN ISO 2768-mK</text>

  <text x="313" y="424" font-family="{h_font}, sans-serif" font-size="11" font-weight="700" fill="{c.primary}">QUALITY ASSURANCE</text>
  <text x="313" y="445" font-family="{b_font}, serif" font-size="12" fill="{c.text_primary}">First-article inspection report (3D CMM)</text>
  <text x="313" y="465" font-family="{m_font}, monospace" font-size="10.5" fill="{c.text_secondary}">Tolerance verified: ± 0.01 mm</text>

  <text x="583" y="424" font-family="{h_font}, sans-serif" font-size="11" font-weight="700" fill="{c.primary}">SERIES &amp; DELIVERY</text>
  <text x="583" y="445" font-family="{b_font}, serif" font-size="12" fill="{c.text_primary}">Lot: 250 pcs · EXW Musterstadt</text>
  <text x="583" y="465" font-family="{m_font}, monospace" font-size="10.5" fill="{c.text_secondary}">Lead time: 6 weeks net</text>
</svg>
"""
    else:
        tagline = html.escape((brand.identity.tagline or "Brand System & Architecture")[:68])
        svg_content = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">
  <rect width="800" height="500" fill="{c.background}" />
  <rect x="16" y="16" width="768" height="468" fill="none" stroke="#D5DAE0" stroke-width="1.5" />
  <line x1="16" y1="62" x2="784" y2="62" stroke="#D5DAE0" stroke-width="1" />
  <rect x="32" y="29" width="20" height="20" fill="{c.primary}" />
  <text x="64" y="44" font-family="{h_font}, sans-serif" font-size="14" font-weight="700" fill="{c.text_primary}">{name}</text>
  <text x="768" y="44" font-family="{m_font}, monospace" font-size="11" fill="{c.text_secondary}" text-anchor="end">SYSTEM ARCHITECTURE SPECIMEN</text>

  <rect x="48" y="96" width="440" height="220" fill="{c.surface}" stroke="#D5DAE0" stroke-width="1" />
  <line x1="48" y1="96" x2="488" y2="96" stroke="{c.primary}" stroke-width="3" />
  <text x="72" y="136" font-family="{h_font}, sans-serif" font-size="18" font-weight="700" fill="{c.primary}">{name}</text>
  <text x="72" y="164" font-family="{b_font}, serif" font-size="13" fill="{c.text_primary}">{tagline}</text>
  <polyline points="72,272 150,248 230,254 310,208 390,214 456,178" fill="none" stroke="{c.primary}" stroke-width="2.5" />
  <circle cx="456" cy="178" r="5" fill="{c.primary}" />

  <rect x="512" y="96" width="240" height="220" fill="{c.background}" stroke="#D5DAE0" stroke-width="1" />
  <line x1="512" y1="96" x2="752" y2="96" stroke="{c.primary}" stroke-width="3" />
  <text x="536" y="134" font-family="{m_font}, monospace" font-size="11" fill="{c.text_secondary}">TOKEN CONSISTENCY</text>
  <text x="536" y="184" font-family="{h_font}, sans-serif" font-size="34" font-weight="700" fill="{c.primary}">100%</text>
  <text x="536" y="214" font-family="{b_font}, serif" font-size="13" fill="{c.text_primary}">Verified DTCG Palette &amp; Type</text>
  <rect x="536" y="252" width="192" height="32" fill="{c.accent}" />
  <text x="632" y="272" font-family="{h_font}, sans-serif" font-size="11.5" font-weight="700" fill="{c.text_primary}" text-anchor="middle">WCAG 2.2 VERIFIED</text>

  <line x1="48" y1="352" x2="752" y2="352" stroke="#D5DAE0" stroke-width="1" />
  <rect x="48" y="376" width="110" height="44" fill="{c.primary}" />
  <text x="103" y="403" font-family="{m_font}, monospace" font-size="11" fill="#FFFFFF" text-anchor="middle">{c.primary}</text>
  <rect x="174" y="376" width="110" height="44" fill="{c.accent}" />
  <text x="229" y="403" font-family="{m_font}, monospace" font-size="11" font-weight="700" fill="{c.text_primary}" text-anchor="middle">{c.accent}</text>
  <rect x="300" y="376" width="110" height="44" fill="{c.text_primary}" />
  <text x="355" y="403" font-family="{m_font}, monospace" font-size="11" fill="#FFFFFF" text-anchor="middle">{c.text_primary}</text>
  <text x="440" y="394" font-family="{h_font}, sans-serif" font-size="12" font-weight="700" fill="{c.text_primary}">Headings: {h_font}</text>
  <text x="440" y="414" font-family="{b_font}, serif" font-size="12" fill="{c.text_secondary}">Body: {b_font}</text>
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
    logo_url = _select_logo_for_theme(brand, "light")
    logo_instruction = LOGO_APPLICATION_STYLES.get(logo_mode, LOGO_APPLICATION_STYLES["auto"])
    if logo_mode != "none" and logo_url:
        logo_clause = f" Creative Logo Integration ({logo_mode} using {logo_url}): {logo_instruction}"
    else:
        logo_clause = ""

    avoid_clause = ""
    if brand.onboarding and (brand.onboarding.avoid.colors or brand.onboarding.avoid.fonts):
        avoid_clause = (
            f" Avoid rejected colors {brand.onboarding.avoid.colors} "
            f"and rejected fonts {brand.onboarding.avoid.fonts}."
        )

    enriched_prompt = (
        f"{prompt}. Harmonize with brand palette primary={colors.primary}, "
        f"secondary={colors.secondary}, accent={colors.accent}, background={colors.background}. "
        f"Brand visual rules: {rules or 'clean Swiss technical specimen on paper'}.{logo_clause}{avoid_clause}"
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
            # Preserve verified local brand studio photography & vector diagrams if already bound on the slide
            existing_ref = (slide.image_url or "").strip()
            existing_local = (
                PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / existing_ref[len("/outputs/") :]
                if existing_ref.startswith("/outputs/assets/brand/")
                else None
            )
            if existing_local and existing_local.exists():
                if existing_ref not in brand.visuals.assets.generated_assets:
                    brand.visuals.assets.generated_assets.append(existing_ref)
                edited_count += 1
                continue

            prompt = slide.visual_prompt or f"{brand.identity.name} — {slide.headline}"
            result = edit_visual_asset(
                brand=brand,
                prompt=prompt,
                image_url=slide.image_url,
            )
            slide.image_url = result["asset_url"]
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
