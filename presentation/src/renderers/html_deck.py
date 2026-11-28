"""Studio-Grade Multi-Aesthetic HTML5 Presentation Renderer (`src/renderers/html_deck.py`).

Compiles any `SlideDeck` AST + `BrandMaster` (`master_brand.json` / `DESIGN.md` tokens) into a
self-contained, keyboard-navigable, print-to-PDF-ready 16:9 HTML5 presentation.

Supports two authentic, brand-driven design systems automatically selected from `BrandMaster`:
1. `editorial-modern` (e.g. telli, AI/software & editorial brands):
   - True 16:9 (1440x810) gallery-paper canvas (`--brand-canvas` / `--brand-background`)
   - Dual-typeface pairing: crisp neo-grotesque display/body (`--brand-font-heading`, `--brand-font-body`)
     + warm literary editorial serif (`--brand-font-editorial`, e.g. Tiempos Text / Newsreader)
   - Full-bleed feathered cover art, Brand Black dark pillar slides with subtle geometric watermarks,
     pure-white elevated cards (`18px` radius), Brand Black inverted anchor cards, two-tone headlines,
     minimal hairline editorial tables, 3x2 bento grids, and frosted-glass closing art cards
2. `swiss-editorial-specimen` (e.g. Mustermann Präzisionstechnik & print-measured industrial brands):
   - Paper-first Swiss technical specimen sheets modeled on `onboarding/data/examples/example-document.html`
   - 0px architectural precision corners, Signal Blue headings & table headers, disciplined single
     Accent callout per slide, and crisp ISO hairline dividers

Zero AI-slop guarantees across BOTH systems:
- Zero CSS `linear-gradient(` / `radial-gradient(` rules
- Zero `border-radius: 999px` pill badges
- Zero `#000000` or rejected `onboarding.avoid` colors/fonts
"""

from __future__ import annotations

import base64
import html
import json
import os
from pathlib import Path

from src.models.brand import BrandMaster
from src.models.presentation import Slide, SlideDeck
from src.security import (
    resolve_contained_path,
    resolve_safe_asset_path,
    sanitize_css_token,
    sanitize_svg_security,
    sanitize_url,
    validate_safe_slug,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs")

CANONICAL_SLIDE_WIDTH = 1440
CANONICAL_SLIDE_HEIGHT = 810
MIN_SLIDE_ASPECT_RATIO = 1.30
MAX_SLIDE_ASPECT_RATIO = 1.85


def resolve_canonical_slide_dimensions(brand: BrandMaster) -> tuple[int, int]:
    """Return validated, uniform `(width_px, height_px)` for every slide in a deck.

    Ensures all slides share a single canonical presentation stage size (defaulting to
    16:9 `1440x810` whenever brand tokens omit or supply distorted dimensions).
    """
    pres_layout = brand.get_effective_presentation_layout()
    raw_w = int(getattr(pres_layout.canvas, "width_px", CANONICAL_SLIDE_WIDTH) or CANONICAL_SLIDE_WIDTH)
    raw_h = int(getattr(pres_layout.canvas, "height_px", CANONICAL_SLIDE_HEIGHT) or CANONICAL_SLIDE_HEIGHT)
    if not (640 <= raw_w <= 3840 and 360 <= raw_h <= 2160):
        return CANONICAL_SLIDE_WIDTH, CANONICAL_SLIDE_HEIGHT
    aspect = raw_w / raw_h
    if aspect < MIN_SLIDE_ASPECT_RATIO or aspect > MAX_SLIDE_ASPECT_RATIO:
        return CANONICAL_SLIDE_WIDTH, CANONICAL_SLIDE_HEIGHT
    return raw_w, raw_h


def format_slide_aspect_label(width_px: int, height_px: int) -> str:
    """Return human-readable canonical aspect ratio label (e.g. `16:9` or `4:3`)."""
    if height_px <= 0:
        return "16:9"
    ratio = width_px / height_px
    if abs(ratio - (16.0 / 9.0)) <= 0.03:
        return "16:9"
    if abs(ratio - (16.0 / 10.0)) <= 0.03:
        return "16:10"
    if abs(ratio - (4.0 / 3.0)) <= 0.03:
        return "4:3"
    return f"{width_px}:{height_px}"

SYSTEM_OR_COMMERCIAL_FONTS = {
    "helvetica",
    "helvetica neue",
    "arial",
    "georgia",
    "times new roman",
    "times",
    "courier new",
    "courier",
    "verdana",
    "tahoma",
    "trebuchet ms",
    "system-ui",
    "sans-serif",
    "serif",
    "monospace",
    "iowan old style",
    "abc diatype",
    "diatype",
    "tiempos",
    "tiempos text",
    "tiempos headline",
}

COMMERCIAL_TO_GOOGLE_FALLBACK: dict[str, tuple[str, str]] = {
    "abc diatype": ("Inter", "wght@400;500;600;700"),
    "diatype": ("Inter", "wght@400;500;600;700"),
    "tiempos": ("Newsreader", "ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400"),
    "tiempos text": ("Newsreader", "ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400"),
    "tiempos headline": ("Newsreader", "ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400"),
}


def _esc(text: str | None) -> str:
    return html.escape(text or "")


def _is_editorial_modern(brand: BrandMaster) -> bool:
    arch = (brand.visuals.layout_preferences.style_archetype or "").strip().lower()
    return arch in {"editorial-modern", "bold-editorial", "editorial"}


def _is_industrial_brand(brand: BrandMaster) -> bool:
    if brand.onboarding and brand.onboarding.sector:
        blob = (
            f"{brand.onboarding.sector.sector} {brand.onboarding.sector.family} "
            f"{brand.onboarding.sector.category}"
        ).lower()
        if any(k in blob for k in ("manufactur", "machine", "industrial", "engineering", "automotive")):
            return True
    mission_blob = f"{brand.identity.name} {brand.identity.mission} {brand.identity.tagline}".lower()
    return any(k in mission_blob for k in ("cnc", "präzision", "prazision", "machin", "tolerance"))


def _build_google_fonts_link(brand: BrandMaster) -> str:
    """Build a Google Fonts `<link>` tag mapping commercial brand fonts to clean open web siblings."""
    t = brand.visuals.typography
    families: list[str] = []
    candidates: list[tuple[str | None, str]] = [
        (t.heading_font, "wght@400;500;600;700"),
        (t.body_font, "wght@400;500;600"),
        (t.editorial_font, "ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400"),
        (t.mono_font, "wght@400;500;600"),
    ]
    if _is_editorial_modern(brand):
        candidates.extend(
            [
                ("Inter", "wght@400;500;600;700"),
                ("Newsreader", "ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400"),
            ]
        )

    for font_name, weights in candidates:
        if not font_name:
            continue
        clean_name = font_name.strip()
        low = clean_name.lower()
        if low in COMMERCIAL_TO_GOOGLE_FALLBACK:
            g_name, g_weights = COMMERCIAL_TO_GOOGLE_FALLBACK[low]
            spec = f"family={g_name.replace(' ', '+')}:{g_weights}"
            if spec not in families:
                families.append(spec)
            continue
        if clean_name and low not in SYSTEM_OR_COMMERCIAL_FONTS:
            spec = f"family={clean_name.replace(' ', '+')}:{weights}"
            if spec not in families:
                families.append(spec)

    if not families:
        return ""
    joined = "&".join(families)
    return (
        '    <link rel="preconnect" href="https://fonts.googleapis.com" />\n'
        '    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />\n'
        f'    <link href="https://fonts.googleapis.com/css2?{joined}&display=swap" rel="stylesheet" />'
    )


def _resolve_local_file(ref: str | None) -> Path | None:
    return resolve_safe_asset_path(ref)


def _file_to_data_uri(path: Path) -> str:
    suffix = path.suffix.lower()
    mime = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
    }.get(suffix, "image/png")
    b64 = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{b64}"


def _resolve_image_src(ref: str | None) -> tuple[str | None, str | None]:
    """Return `(img_src_or_data_uri, inline_svg_raw)` safely without exposing local filesystem paths or XSS."""
    local = _resolve_local_file(ref)
    if local:
        if local.suffix.lower() == ".svg":
            return None, sanitize_svg_security(local.read_text(encoding="utf-8").strip())
        return _file_to_data_uri(local), None
    safe_src = sanitize_url(ref, allow_relative=True, allow_data_image=True)
    if safe_src and not safe_src.startswith("#"):
        # Never leak absolute filesystem paths as web image URLs
        if safe_src.startswith("/") and not safe_src.startswith("/outputs/"):
            return None, None
        return safe_src, None
    return None, None


def _render_brand_logo_lockup(
    brand: BrandMaster,
    subtitle: str = "",
    dark_surface: bool = False,
    compact_editorial: bool = False,
) -> str:
    """Render the brand's official SVG logo lockup (light or inverted dark), with clean fallback."""
    logo_ref = (
        (brand.visuals.assets.logo_dark or brand.visuals.assets.logo_light)
        if dark_surface
        else (brand.visuals.assets.logo_light or brand.visuals.assets.logo_dark)
    )
    local = _resolve_local_file(logo_ref)
    if local and local.suffix.lower() == ".svg":
        svg_raw = sanitize_svg_security(local.read_text(encoding="utf-8").strip())
        cls = "logo logo-svg editorial-logo" if compact_editorial else "logo logo-svg"
        return f'<div class="{cls}">{svg_raw}</div>'

    if compact_editorial:
        is_telli = brand.brand_id.lower() == "telli" or brand.identity.name.strip().lower() == "telli"
        fill = "#FFFFFF" if dark_surface else "var(--brand-text-primary)"
        mark_svg = (
            f'<svg viewBox="0 0 40 40" width="28" height="28" aria-hidden="true">'
            f'<path d="M18.2 3.2C11.4 3.2 7.5 6.8 6.8 12.2C3.6 13.4 2 16.3 2 20C2 23.7 3.6 26.6 6.8 27.8C7.5 33.2 11.4 36.8 18.2 36.8V28.3C14.8 28.3 12.4 26.7 12.4 23.6V16.4C12.4 13.3 14.8 11.7 18.2 11.7V3.2Z" fill="{fill}"/>'
            f'<path d="M21.8 3.2V11.7C25.2 11.7 27.6 13.3 27.6 16.4V23.6C27.6 26.7 25.2 28.3 21.8 28.3V36.8C28.6 36.8 32.5 33.2 33.2 27.8C36.4 26.6 38 23.7 38 20C38 16.3 36.4 13.4 33.2 12.2C32.5 6.8 28.6 3.2 21.8 3.2Z" fill="{fill}"/>'
            f"</svg>"
            if is_telli
            else f'<span class="editorial-mark-box" style="background:{fill};"></span>'
        )
        word_cls = "editorial-wordmark serif-wordmark" if is_telli else "editorial-wordmark"
        return f'<div class="editorial-logo">{mark_svg}<span class="{word_cls}">{_esc(brand.identity.name)}</span></div>'

    return f"""<div class="logo">
                            <div class="mark"></div>
                            <div class="name">
                                {_esc(brand.identity.name)}
                                <small>{_esc(subtitle)}</small>
                            </div>
                        </div>"""


def _render_brand_mark_icon(brand: BrandMaster, color: str = "#FFFFFF", size: int = 20) -> str:
    """Render a crisp inline brand mark SVG for pillar badges and dark-slide watermarks."""
    is_telli = brand.brand_id.lower() == "telli" or brand.identity.name.strip().lower() == "telli"
    if is_telli:
        return (
            f'<svg viewBox="0 0 40 40" width="{size}" height="{size}" aria-hidden="true">'
            f'<path d="M18.2 3.2C11.4 3.2 7.5 6.8 6.8 12.2C3.6 13.4 2 16.3 2 20C2 23.7 3.6 26.6 6.8 27.8C7.5 33.2 11.4 36.8 18.2 36.8V28.3C14.8 28.3 12.4 26.7 12.4 23.6V16.4C12.4 13.3 14.8 11.7 18.2 11.7V3.2Z" fill="{color}"/>'
            f'<path d="M21.8 3.2V11.7C25.2 11.7 27.6 13.3 27.6 16.4V23.6C27.6 26.7 25.2 28.3 21.8 28.3V36.8C28.6 36.8 32.5 33.2 33.2 27.8C36.4 26.6 38 23.7 38 20C38 16.3 36.4 13.4 33.2 12.2C32.5 6.8 28.6 3.2 21.8 3.2Z" fill="{color}"/>'
            f"</svg>"
        )
    return (
        f'<svg viewBox="0 0 24 24" width="{size}" height="{size}" aria-hidden="true">'
        f'<rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="{color}" stroke-width="2.4"/>'
        f'<circle cx="12" cy="12" r="3.5" fill="{color}"/>'
        f"</svg>"
    )


def _render_editorial_icon(icon_hint: str | None, brand: BrandMaster) -> str:
    """Return a clean monoline or brand-mark SVG icon inside a colored square pillar badge."""
    hint = (icon_hint or "brand_mark").lower()
    if hint in {"brand_mark", "telli", "logo"}:
        return _render_brand_mark_icon(brand, "#FFFFFF", 22)
    paths = {
        "phone": '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>',
        "shield": '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
        "bolt": '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
        "chart": '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
        "target": '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
        "check": '<polyline points="20 6 9 17 4 12"/>',
        "layers": '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
        "spark": '<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/>',
    }
    svg_inner = paths.get(hint)
    if not svg_inner:
        return _render_brand_mark_icon(brand, "#FFFFFF", 22)
    return (
        f'<svg viewBox="0 0 24 24" width="21" height="21" fill="none" '
        f'stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        f"{svg_inner}</svg>"
    )


def _render_customer_logo_tile(item: dict[str, str]) -> str:
    """Render a crisp typographic customer wordmark tile matching telli's Slide 4 logo grid."""
    name = item.get("name", "")
    accent = item.get("accent_color", "#252525")
    style = (item.get("style") or "bold").lower()
    low = name.strip().lower()

    if low == "sky":
        inner = '<span style="font-weight:700;font-size:32px;letter-spacing:-0.04em;color:#E11D48;">s</span><span style="font-weight:700;font-size:32px;letter-spacing:-0.04em;color:#9333EA;">k</span><span style="font-weight:700;font-size:32px;letter-spacing:-0.04em;color:#2563EB;">y</span>'
    elif low in {"telefónica", "telefonica"}:
        dots = (
            '<svg viewBox="0 0 28 28" width="26" height="26" style="margin-right:8px;vertical-align:-4px;">'
            '<circle cx="5" cy="6" r="3" fill="#0066FF"/><circle cx="14" cy="6" r="3" fill="#0066FF"/><circle cx="23" cy="6" r="3" fill="#0066FF"/>'
            '<circle cx="14" cy="14" r="3" fill="#0066FF"/><circle cx="14" cy="22" r="3" fill="#0066FF"/>'
            "</svg>"
        )
        inner = f'{dots}<span style="font-weight:600;font-size:23px;letter-spacing:-0.02em;color:#0066FF;">{_esc(name)}</span>'
    elif low == "viessmann":
        inner = '<span style="font-weight:800;font-size:22px;letter-spacing:0.06em;color:#E30613;">VIE<span style="letter-spacing:-0.02em;">SS</span>MANN</span>'
    elif low == "enpal":
        inner = '<span style="font-weight:700;font-size:28px;letter-spacing:-0.03em;color:#0E2A38;">Enpal</span><span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:#FFB000;margin-left:5px;vertical-align:2px;"></span>'
    elif low == "wüstenrot" or low == "wustenrot":
        inner = '<span style="display:inline-block;background:#FF5A1F;color:#FFFFFF;font-weight:800;font-size:12px;padding:6px 5px;margin-right:8px;line-height:1;">W&amp;W</span><span style="font-weight:700;font-size:22px;letter-spacing:-0.02em;color:#252525;">wüstenrot</span>'
    elif low == "vaillant":
        inner = '<span style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:12px;border:2px solid #007A5E;color:#007A5E;font-weight:800;font-size:12px;margin-right:8px;">V</span><span style="font-weight:700;font-size:25px;letter-spacing:-0.02em;color:#007A5E;">Vaillant</span>'
    elif low == "hornbach":
        inner = '<span style="border:2px solid #252525;padding:3px 10px;background:#F97316;color:#FFFFFF;font-weight:800;font-size:19px;letter-spacing:0.04em;">HORNBACH</span>'
    elif low == "verivox":
        inner = '<span style="display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:14px;background:#F25C05;color:#FFFFFF;font-weight:800;font-size:18px;margin-right:3px;">V</span><span style="font-weight:600;font-size:25px;letter-spacing:-0.02em;color:#F25C05;">erivox</span>'
    elif low == "engel & völkers":
        inner = '<span style="font-family:var(--brand-font-editorial);font-weight:600;font-size:19px;letter-spacing:0.04em;color:#252525;">ENGEL&amp;VÖLKERS</span>'
    elif low == "1komma5°":
        inner = '<span style="font-weight:800;font-size:21px;letter-spacing:0.02em;color:#252525;">1KOMMA5°</span>'
    else:
        font_family = "var(--brand-font-editorial)" if style == "serif" else "var(--brand-font-heading)"
        weight = "600" if style == "serif" else "700"
        inner = f'<span style="font-family:{font_family};font-weight:{weight};font-size:23px;letter-spacing:-0.02em;color:{_esc(accent)};">{_esc(name)}</span>'

    return f'<div class="ed-logo-tile">{inner}</div>'


def _render_editorial_ui_card(slide: Slide, brand: BrandMaster) -> str:
    """Render bespoke product/editorial right-hand card visuals modeled on telli's booklet & candidate guide."""
    card_type = (slide.visual_card_type or "").strip().lower()
    mark_blue = _render_brand_mark_icon(brand, "var(--brand-primary)", 26)

    if card_type == "voice_workflow_ui":
        return f"""
        <div class="ed-product-card">
            <div class="ed-ui-row">
                <div class="ed-ui-pill-card">
                    <div class="ed-ui-kicker-row">
                        <span class="ed-ui-dot ed-dot-green"></span>
                        <strong>Incoming call</strong>
                        <span class="ed-ui-muted">Customer · 0:08</span>
                    </div>
                    <div class="ed-waveform" aria-hidden="true">
                        <span style="height:10px"></span><span style="height:22px"></span><span style="height:16px"></span>
                        <span style="height:28px"></span><span style="height:14px"></span><span style="height:26px"></span>
                        <span style="height:18px"></span><span style="height:24px"></span><span style="height:12px"></span>
                        <span style="height:20px"></span><span style="height:14px"></span><span style="height:10px"></span>
                    </div>
                </div>
                <div class="ed-ui-hub">{mark_blue}</div>
            </div>
            <div class="ed-ui-quote-bubble">
                <div class="ed-ui-micro">{_esc(brand.identity.name)} AI agent · telli Duo</div>
                <p>“No problem — I see your Thursday visit at 9 AM. I’m moving it to Monday at 2 PM and logging the confirmation.”</p>
            </div>
            <div class="ed-ui-outcomes">
                <div class="ed-ui-outcome-item">
                    <span class="ed-ui-check">✓</span>
                    <div><strong>Appointment rescheduled</strong><span>Mon, 2:00 PM · Confirmed via WhatsApp</span></div>
                </div>
                <div class="ed-ui-outcome-item">
                    <span class="ed-ui-check">✓</span>
                    <div><strong>CRM outcome logged</strong><span>Sentiment: Positive · Transfer needed: No</span></div>
                </div>
            </div>
        </div>
        """.strip()

    if card_type == "duo_assistant_ui":
        return f"""
        <div class="ed-duo-stack">
            <div class="ed-duo-card">
                <div class="ed-duo-badge-col ed-bg-orange">
                    {_render_brand_mark_icon(brand, "#FFFFFF", 36)}
                    <span>telli Duo</span>
                </div>
                <div class="ed-duo-body-col">
                    <div class="ed-micro-tag">Conversation architecture</div>
                    <p>One model speaks and listens in real time while a reasoning model checks systems and books mid-call — zero awkward pauses.</p>
                    <div class="ed-duo-meter-row">
                        <span>Speaks &amp; listens</span>
                        <div class="ed-mini-bars"><i style="height:14px"></i><i style="height:20px"></i><i style="height:11px"></i><i style="height:18px"></i><i style="height:15px"></i><i style="height:9px"></i></div>
                    </div>
                    <div class="ed-duo-meter-row">
                        <span>Thinks &amp; acts</span>
                        <div class="ed-mini-track"><div class="ed-mini-fill-orange"></div></div>
                    </div>
                </div>
            </div>
            <div class="ed-duo-card">
                <div class="ed-duo-body-col">
                    <div class="ed-micro-tag">AI builder assistant</div>
                    <p>Describe changes in plain language. Charlie updates prompts, verifies them across simulated calls, and awaits team approval.</p>
                    <div class="ed-charlie-box">
                        <div class="ed-charlie-prompt">“Verify the meter number before booking.”</div>
                        <div class="ed-charlie-footer">
                            <span class="ed-charlie-ok">✓ Tested in 120 simulations</span>
                            <span class="ed-charlie-btn">Approve</span>
                        </div>
                    </div>
                </div>
                <div class="ed-duo-badge-col ed-bg-blue">
                    {_render_brand_mark_icon(brand, "#FFFFFF", 36)}
                    <span>Charlie</span>
                </div>
            </div>
        </div>
        """.strip()

    # Default editorial narrative card (modeled on Slide 2 of telli-candidate-guide.pdf)
    card_heading = _esc(slide.cta_label or f"How {brand.identity.name} works in practice.")
    paragraphs = [
        f'<p class="ed-letter-p">{_esc(b)}</p>' for b in slide.body_blocks[:3]
    ]
    author_block = ""
    if slide.quote_author:
        author_img_src, _ = _resolve_image_src(slide.quote_attribution_image)
        initials = "".join(part[:1].upper() for part in slide.quote_author.split()[:2]) or "T"
        avatar = (
            f'<img src="{_esc(author_img_src)}" alt="{_esc(slide.quote_author)}" class="ed-avatar-img" />'
            if author_img_src
            else f'<div class="ed-avatar-mono">{_esc(initials)}</div>'
        )
        author_block = f"""
        <div class="ed-letter-footer">
            {avatar}
            <div>
                <div class="ed-author-name">{_esc(slide.quote_author)}</div>
                <div class="ed-author-role">{_esc(slide.quote_role or brand.identity.name)}</div>
            </div>
        </div>
        """
    return f"""
    <div class="ed-white-card ed-letter-card">
        <h3 class="ed-letter-title">{card_heading}</h3>
        {''.join(paragraphs)}
        {author_block}
    </div>
    """.strip()


def _wrap_editorial_section(
    slide: Slide,
    extra_classes: str,
    theme: str,
    stage_inner: str,
    *,
    page_w: int = CANONICAL_SLIDE_WIDTH,
    page_h: int = CANONICAL_SLIDE_HEIGHT,
) -> str:
    """Wrap canonical fixed-size editorial slide stage inside a uniform-aspect viewport section."""
    cls = f"slide-section ed-slide {extra_classes} theme-{_esc(theme)} archetype-{_esc(slide.layout_type)}".replace("  ", " ")
    aspect_label = format_slide_aspect_label(page_w, page_h)
    return f"""
    <section
        id="{_esc(slide.slide_id)}"
        class="{cls}"
        data-slide-id="{_esc(slide.slide_id)}"
        data-layout="{_esc(slide.layout_type)}"
        data-theme="{_esc(theme)}"
        data-slide-width="{page_w}"
        data-slide-height="{page_h}"
        data-slide-aspect="{aspect_label}"
    >
        <div class="ed-stage">
            {stage_inner}
        </div>
        <aside class="notes">{_esc(slide.speaker_notes)}</aside>
    </section>
    """.strip()


def _render_editorial_slide_section(
    slide: Slide,
    brand: BrandMaster,
    index: int,
    total: int,
    *,
    page_w: int = CANONICAL_SLIDE_WIDTH,
    page_h: int = CANONICAL_SLIDE_HEIGHT,
) -> str:
    """Render a single fixed-aspect slide in the studio-grade `editorial-modern` design grammar."""
    layout = slide.layout_type
    pres_layout = brand.get_effective_presentation_layout()

    def _wrap(extra_classes: str, theme: str, stage_inner: str) -> str:
        return _wrap_editorial_section(
            slide,
            extra_classes,
            theme,
            stage_inner,
            page_w=page_w,
            page_h=page_h,
        )
    eyebrow = _esc(slide.eyebrow)
    eyebrow_html = f'<div class="ed-eyebrow">{eyebrow}</div>' if eyebrow else ""
    headline_cls = "ed-headline ed-headline-serif" if slide.headline_serif else "ed-headline"
    accent_span = (
        f' <span class="ed-headline-accent">{_esc(slide.headline_accent)}</span>'
        if slide.headline_accent
        else ""
    )
    headline_html = f'<h2 class="{headline_cls}">{_esc(slide.headline)}{accent_span}</h2>'
    sub_html = (
        f'<p class="ed-serif-lead">{_esc(slide.subheadline)}</p>' if slide.subheadline else ""
    )
    logo_light = _render_brand_logo_lockup(brand, dark_surface=False, compact_editorial=True)
    logo_dark = _render_brand_logo_lockup(brand, dark_surface=True, compact_editorial=True)

    # 1. Cover Slide — Full-Bleed Feathered Editorial Artwork + Right Cream Typography Column (Slide 1)
    if layout == "hero_title":
        img_src, svg_raw = _resolve_image_src(slide.image_url)
        bg_layer = ""
        if img_src:
            bg_layer = f'<img src="{_esc(img_src)}" alt="" class="ed-cover-bg-img" />'
        elif svg_raw:
            bg_layer = f'<div class="ed-cover-bg-svg">{svg_raw}</div>'
        meta_html = (
            f'<div class="ed-cover-meta">{_esc(slide.metadata_line)}</div>'
            if slide.metadata_line
            else ""
        )
        return _wrap(
            "ed-cover-slide",
            slide.theme_variant,
            f"""
            {bg_layer}
            <div class="ed-cover-right">
                <div class="ed-cover-top">
                    {eyebrow_html}
                    <h1 class="ed-cover-headline">{_esc(slide.headline)}</h1>
                </div>
                <p class="ed-cover-sub">{_esc(slide.subheadline or brand.identity.tagline)}</p>
                <div class="ed-cover-bottom">
                    {meta_html}
                    <div class="ed-cover-logo">{logo_light}</div>
                </div>
            </div>
            """.strip(),
        )

    # 2. Dark 4-Column Pillars Slide — Brand Black #252525 + Giant Subtle Watermark + Trust Strip (Slide 3)
    if layout == "dark_pillars":
        cols_html: list[str] = []
        for idx, card in enumerate(slide.cards[:4], start=1):
            num = _esc(card.metric or f"{idx:02d}")
            cols_html.append(
                f"""
                <div class="ed-dark-pillar">
                    <div class="ed-dark-num">{num}</div>
                    <h3 class="ed-dark-pillar-title">{_esc(card.title)}</h3>
                    <p class="ed-dark-pillar-body">{_esc(card.body)}</p>
                </div>
                """.strip()
            )
        trust_html = ""
        if slide.trust_groups:
            groups: list[str] = []
            for grp in slide.trust_groups[:2]:
                g_label = _esc(str(grp.get("label", "")))
                g_items = "".join(
                    f'<span class="ed-trust-wordmark">{_esc(str(it))}</span>'
                    for it in (grp.get("items") or [])[:5]
                )
                groups.append(
                    f'<div class="ed-trust-group"><div class="ed-trust-label">{g_label}</div><div class="ed-trust-items">{g_items}</div></div>'
                )
            trust_html = f'<div class="ed-trust-bar">{"".join(groups)}</div>'

        wm_px = int("".join(ch for ch in pres_layout.chrome.watermark_size if ch.isdigit()) or "420")
        watermark = _render_brand_mark_icon(brand, "#FFFFFF", wm_px)
        return _wrap(
            "ed-dark-slide",
            "dark",
            f"""
            <div class="ed-dark-watermark" aria-hidden="true">{watermark}</div>
            <div class="ed-inner">
                <div class="ed-topbar-minimal">{logo_dark}</div>
                <div class="ed-dark-header">
                    {eyebrow_html}
                    <h2 class="ed-headline ed-headline-on-dark">{_esc(slide.headline)}</h2>
                    <p class="ed-serif-lead ed-lead-on-dark">{_esc(slide.subheadline)}</p>
                </div>
                <div class="ed-dark-grid cols-{min(max(len(slide.cards), 1), 4)}">
                    {''.join(cols_html)}
                </div>
                {trust_html}
            </div>
            """.strip(),
        )

    # 3. Social Proof + Giant Metrics Slide — Two-Tone Headline + 4x2 White Logo Tiles + Huge KPIs (Slide 4)
    if layout == "social_proof_metrics":
        tiles_html = "".join(_render_customer_logo_tile(lg) for lg in slide.proof_logos[:8])
        metrics_html = "".join(
            f"""
            <div class="ed-big-stat">
                <span class="ed-big-stat-val">{_esc(m.get('value', ''))}</span>
                <span class="ed-big-stat-label">{_esc(m.get('label', ''))}</span>
            </div>
            """.strip()
            for m in slide.big_metrics[:3]
        )
        return _wrap(
            "",
            "light",
            f"""
            <div class="ed-inner">
                <div class="ed-topbar-minimal">{logo_light}</div>
                <div class="ed-header-block ed-proof-header">
                    {eyebrow_html}
                    {headline_html}
                </div>
                <div class="ed-logo-grid">{tiles_html}</div>
                <div class="ed-big-stats-row">{metrics_html}</div>
            </div>
            """.strip(),
        )

    # 4. Asymmetric Editorial Split — Left Statement + Right Floating White Card / Product UI (Slide 2)
    if layout == "split_feature":
        img_src, svg_raw = _resolve_image_src(slide.image_url)
        if slide.visual_card_type or not (img_src or svg_raw):
            right_panel = _render_editorial_ui_card(slide, brand)
        elif img_src:
            right_panel = f'<div class="ed-white-card ed-media-card"><img src="{_esc(img_src)}" alt="{_esc(slide.headline)}" class="ed-card-photo" /></div>'
        else:
            right_panel = f'<div class="ed-white-card ed-media-card">{svg_raw}</div>'
        return _wrap(
            "",
            slide.theme_variant,
            f"""
            <div class="ed-inner">
                <div class="ed-topbar-minimal">{logo_light}</div>
                <div class="ed-split-grid">
                    <div class="ed-split-left">
                        {eyebrow_html}
                        <h2 class="ed-headline ed-split-headline">{_esc(slide.headline)}{accent_span}</h2>
                        {sub_html}
                    </div>
                    <div class="ed-split-right">
                        {right_panel}
                    </div>
                </div>
            </div>
            """.strip(),
        )

    # 5. Three-Column Pillar Cards with Branded Square Icon Badges + Hairline Footnote Strip (Slides 5 & 9)
    if layout == "three_column_grid":
        badge_cycle = list(pres_layout.surface.pillar_badge_palette) or [
            brand.visuals.colors.primary,
            brand.visuals.colors.secondary,
            brand.visuals.colors.accent,
        ]
        cards_markup: list[str] = []
        for idx, card in enumerate(slide.cards[:3]):
            bg_col = card.badge_color or badge_cycle[idx % len(badge_cycle)]
            icon_svg = _render_editorial_icon(card.icon_hint or "brand_mark", brand)
            meta_html = (
                f'<div class="ed-card-meta">{_esc(card.meta_tag)}</div>'
                if card.meta_tag
                else ""
            )
            if card.bullets:
                body_html = (
                    '<ul class="ed-sq-list">'
                    + "".join(f"<li>{_esc(pt)}</li>" for pt in card.bullets[:4])
                    + "</ul>"
                )
            else:
                body_html = f'<p class="ed-card-prose">{_esc(card.body)}</p>'
            footer_html = (
                f'<p class="ed-card-serif-foot">{_esc(card.footer_note)}</p>'
                if card.footer_note
                else ""
            )
            cards_markup.append(
                f"""
                <div class="ed-white-card ed-pillar-card">
                    <div class="ed-pillar-head">
                        <span class="ed-icon-badge" style="background:{_esc(bg_col)};">{icon_svg}</span>
                        <h3 class="ed-pillar-title">{_esc(card.title)}</h3>
                    </div>
                    {meta_html}
                    {body_html}
                    {footer_html}
                </div>
                """.strip()
            )
        footnotes_html = ""
        if slide.footnote_columns:
            fcols = "".join(
                f'<div class="ed-foot-col"><h4>{_esc(fc.get("title", ""))}</h4><p>{_esc(fc.get("body", ""))}</p></div>'
                for fc in slide.footnote_columns[:3]
            )
            footnotes_html = f'<div class="ed-foot-strip">{fcols}</div>'

        sub_3col_html = sub_html if pres_layout.archetypes.three_column_grid.show_subheadline else ""
        return _wrap(
            "",
            "light",
            f"""
            <div class="ed-inner">
                <div class="ed-topbar-minimal">{logo_light}</div>
                <div class="ed-header-block ed-header-3col">
                    {eyebrow_html}
                    {headline_html}
                    {sub_3col_html}
                </div>
                <div class="ed-3col-grid">{''.join(cards_markup)}</div>
                {footnotes_html}
            </div>
            """.strip(),
        )

    # 6. Two-Column Contrast (Elevated White vs Recessed Outlined) or 3-Card Diagnostic (Slide 6)
    if layout == "problem_statement":
        if slide.contrast_left_bullets and slide.contrast_right_bullets:
            left_lis = "".join(f"<li>{_esc(b)}</li>" for b in slide.contrast_left_bullets[:4])
            right_lis = "".join(f"<li>{_esc(b)}</li>" for b in slide.contrast_right_bullets[:4])
            body_area = f"""
            <div class="ed-contrast-grid">
                <div class="ed-white-card ed-contrast-left">
                    <div class="ed-contrast-eyebrow ed-eyebrow-blue">{_esc(slide.contrast_left_title or 'A GREAT FIT')}</div>
                    <ul class="ed-sq-list ed-sq-lg">{left_lis}</ul>
                </div>
                <div class="ed-recessed-card ed-contrast-right">
                    <div class="ed-contrast-eyebrow ed-eyebrow-muted">{_esc(slide.contrast_right_title or 'PROBABLY NOT A FIT')}</div>
                    <ul class="ed-sq-list ed-sq-lg ed-sq-muted">{right_lis}</ul>
                </div>
            </div>
            """
        else:
            cards_html = "".join(
                f"""
                <div class="ed-white-card ed-metric-card">
                    {f'<div class="ed-card-big-num">{_esc(c.metric)}</div>' if c.metric else ''}
                    <h3 class="ed-pillar-title">{_esc(c.title)}</h3>
                    <p class="ed-card-prose">{_esc(c.body)}</p>
                </div>
                """.strip()
                for c in slide.cards[:3]
            )
            body_area = f'<div class="ed-3col-grid">{cards_html}</div>'

        sub_contrast_html = (
            sub_html
            if (pres_layout.archetypes.contrast_split.show_subheadline or not slide.contrast_left_bullets)
            else ""
        )
        return _wrap(
            "",
            "light",
            f"""
            <div class="ed-inner">
                <div class="ed-topbar-minimal">{logo_light}</div>
                <div class="ed-header-block ed-header-contrast">
                    {eyebrow_html}
                    {headline_html}
                    {sub_contrast_html}
                </div>
                {body_area}
            </div>
            """.strip(),
        )

    # 7. KPI Feature Split — Stacked White Big-Number Cards + Brand Black Spec Anchor Card (Slide 7)
    if layout == "kpi_feature_split":
        stat_cards: list[str] = []
        for idx, m in enumerate(slide.big_metrics[:2]):
            val_cls = "ed-kpi-hero" if idx == 0 else "ed-kpi-secondary"
            stat_cards.append(
                f"""
                <div class="ed-white-card ed-kpi-card">
                    <div class="ed-eyebrow">{_esc(m.get('label', ''))}</div>
                    <div class="{val_cls}">{_esc(m.get('value', ''))}</div>
                    {f'<div class="ed-kpi-sub">{_esc(m.get("sub", ""))}</div>' if m.get("sub") else ''}
                </div>
                """.strip()
            )
        dark_rows = "".join(
            f"""
            <div class="ed-dark-kv-row">
                <span class="ed-dark-kv-key">{_esc(r.get('label', ''))}</span>
                <span class="ed-dark-kv-val">{_esc(r.get('value', ''))}</span>
            </div>
            """.strip()
            for r in slide.dark_panel_rows[:6]
        )
        return _wrap(
            "",
            "light",
            f"""
            <div class="ed-inner">
                <div class="ed-topbar-minimal">{logo_light}</div>
                <div class="ed-header-block ed-header-kpi">
                    {eyebrow_html}
                    {headline_html}
                </div>
                <div class="ed-kpi-split-grid">
                    <div class="ed-kpi-left-col">{''.join(stat_cards)}</div>
                    <div class="ed-dark-anchor-card">
                        <div class="ed-eyebrow ed-eyebrow-on-dark">{_esc(slide.dark_panel_title or f'ALSO AT {brand.identity.name.upper()}')}</div>
                        <div class="ed-dark-kv-list">{dark_rows}</div>
                    </div>
                </div>
            </div>
            """.strip(),
        )

    # 8. Process Timeline — 4 Progressive Cards (Steps 1-3 White + Step 4 Brand Black Dark Card) (Slide 8)
    if layout == "process_timeline":
        step_cards: list[str] = []
        for idx, card in enumerate(slide.cards[:4], start=1):
            is_dark = card.dark_card or (idx == len(slide.cards[:4]) and len(slide.cards) >= 4)
            cls = "ed-step-card ed-step-dark" if is_dark else "ed-white-card ed-step-card"
            step_num = _esc(card.metric or str(idx))
            meta = f'<div class="ed-step-meta">{_esc(card.meta_tag)}</div>' if card.meta_tag else ""
            step_cards.append(
                f"""
                <div class="{cls}">
                    <div>
                        <div class="ed-step-num">{step_num}</div>
                        <h3 class="ed-step-title">{_esc(card.title)}</h3>
                        {meta}
                    </div>
                    <p class="ed-step-body">{_esc(card.body)}</p>
                </div>
                """.strip()
            )
        foot_note = (
            f'<div class="ed-timeline-foot"><span class="ed-sq-bullet" aria-hidden="true"></span><span>{_esc(slide.footer_note)}</span></div>'
            if slide.footer_note
            else ""
        )
        return _wrap(
            "",
            "light",
            f"""
            <div class="ed-inner">
                <div class="ed-topbar-minimal">{logo_light}</div>
                <div class="ed-header-block ed-header-timeline">
                    {eyebrow_html}
                    {headline_html}
                </div>
                <div class="ed-4col-grid">{''.join(step_cards)}</div>
                {foot_note}
            </div>
            """.strip(),
        )

    # 9. Minimal Hairline Editorial Evaluation / Comparison Table (Slide 10)
    if layout == "comparison_table":
        headers = slide.table_headers if len(slide.table_headers) == 3 else [
            "DIMENSION",
            brand.identity.name.upper(),
            "LEGACY STANDARD",
        ]
        rows_markup = "".join(
            f"""
            <tr>
                <td class="ed-tbl-dim">{_esc(row.dimension)}</td>
                <td class="ed-tbl-mid">{_esc(row.brand_value)}</td>
                <td class="ed-tbl-right">{_esc(row.status_quo_value)}</td>
            </tr>
            """.strip()
            for row in slide.comparison_rows[:5]
        )
        sub_table_html = "" if len(slide.comparison_rows) >= 5 else sub_html
        return _wrap(
            "",
            "light",
            f"""
            <div class="ed-inner">
                <div class="ed-topbar-minimal">{logo_light}</div>
                <div class="ed-header-block ed-header-table">
                    {eyebrow_html}
                    {headline_html}
                    {sub_table_html}
                </div>
                <table class="ed-table">
                    <thead>
                        <tr>
                            <th class="ed-th-col1">{_esc(headers[0])}</th>
                            <th class="ed-th-col2">{_esc(headers[1])}</th>
                            <th class="ed-th-col3">{_esc(headers[2])}</th>
                        </tr>
                    </thead>
                    <tbody>{rows_markup}</tbody>
                </table>
            </div>
            """.strip(),
        )

    # 10. Bento Grid — 3x2 Principles & Editorial Photo Tile + Dark Anchor Tile (Slide 11)
    if layout == "bento_grid":
        tiles: list[str] = []
        for card in slide.cards[:6]:
            img_src, svg_raw = _resolve_image_src(card.image_url)
            if card.icon_hint == "photo" and (img_src or svg_raw):
                media = (
                    f'<img src="{_esc(img_src)}" alt="{_esc(card.title)}" class="ed-bento-photo" />'
                    if img_src
                    else f'<div class="ed-bento-svg">{svg_raw}</div>'
                )
                tiles.append(f'<div class="ed-bento-media-tile">{media}</div>')
            else:
                cls = "ed-bento-card ed-bento-dark" if card.dark_card else "ed-white-card ed-bento-card"
                motto_html = (
                    f'<div class="ed-bento-motto">{_esc(card.motto)}</div>'
                    if card.motto
                    else ""
                )
                tiles.append(
                    f"""
                    <div class="{cls}">
                        <h3 class="ed-bento-title">{_esc(card.title)}</h3>
                        {motto_html}
                        <p class="ed-bento-body">{_esc(card.body)}</p>
                    </div>
                    """.strip()
                )
        return _wrap(
            "",
            "light",
            f"""
            <div class="ed-inner">
                <div class="ed-topbar-minimal">{logo_light}</div>
                <div class="ed-header-block ed-header-bento">
                    {eyebrow_html}
                    {headline_html}
                </div>
                <div class="ed-bento-grid">{''.join(tiles)}</div>
            </div>
            """.strip(),
        )

    # 11. Editorial Quote Spotlight
    if layout == "quote_spotlight":
        clean_quote = _esc(slide.headline.strip().strip("“”\"'"))
        author = _esc(slide.quote_author or brand.identity.name)
        role = _esc(slide.quote_role or brand.identity.target_audience)
        return _wrap(
            "",
            "light",
            f"""
            <div class="ed-inner">
                <div class="ed-topbar-minimal">{logo_light}</div>
                <div class="ed-quote-stage">
                    {eyebrow_html}
                    <blockquote class="ed-quote-display">“{clean_quote}”</blockquote>
                    {sub_html}
                    <div class="ed-quote-attr">
                        <strong>{author}</strong>
                        <span>{role}</span>
                    </div>
                </div>
            </div>
            """.strip(),
        )

    # 12. Closing CTA — Full-Bleed Horizon Artwork + Frosted Glass Editorial Card + Bottom-Left White Logo (Slide 13)
    img_src, svg_raw = _resolve_image_src(slide.image_url)
    bg_layer = ""
    if img_src:
        bg_layer = f'<img src="{_esc(img_src)}" alt="" class="ed-closing-bg-img" />'
    elif svg_raw:
        bg_layer = f'<div class="ed-closing-bg-svg">{svg_raw}</div>'

    lines_src = slide.contact_lines or slide.body_blocks
    contact_html = "".join(f'<p class="ed-closing-line">{_esc(ln)}</p>' for ln in lines_src[:4])
    cta_url = sanitize_url(slide.cta_url or brand.source_url, allow_relative=False)
    display_url = cta_url.replace("https://", "").replace("http://", "").rstrip("/")
    links_html = (
        f'<div class="ed-closing-links"><a href="{_esc(cta_url)}" target="_blank" rel="noopener noreferrer">{_esc(display_url)}</a>'
        + (f'<span>{_esc(slide.cta_label)}</span>' if slide.cta_label else "")
        + "</div>"
        if display_url
        else ""
    )
    return _wrap(
        "ed-closing-slide",
        "dark",
        f"""
        {bg_layer}
        <div class="ed-closing-overlay">
            <div class="ed-frosted-card">
                <h2 class="ed-closing-headline">{_esc(slide.headline)}</h2>
                <div class="ed-closing-rule"></div>
                <div class="ed-closing-body">
                    {contact_html}
                    {links_html}
                </div>
            </div>
            <div class="ed-closing-logo">{logo_dark}</div>
        </div>
        """.strip(),
    )


# ---------------------------------------------------------------------------
# Swiss Technical Specimen Renderer (for industrial / print-measured brands)
# ---------------------------------------------------------------------------


def _resolve_visual_markup(slide: Slide, brand: BrandMaster) -> str:
    """Resolve `slide.image_url` to an inline SVG or data URI on clean paper framing."""
    img_src, svg_raw = _resolve_image_src(slide.image_url)
    if svg_raw:
        return f"""
        <figure class="visual-frame">
            <div class="svg-canvas">{svg_raw}</div>
        </figure>
        """.strip()
    if img_src:
        return f"""
        <figure class="visual-frame">
            <img src="{_esc(img_src)}" alt="{_esc(slide.headline)}" class="slide-image" />
        </figure>
        """.strip()

    prompt_preview = slide.visual_prompt or f"{brand.identity.name} technical specification"
    return f"""
    <figure class="visual-frame visual-placeholder">
        <div class="kicker-label">Technical Drawing / Visual Specification</div>
        <p class="visual-prompt-text">{_esc(prompt_preview)}</p>
    </figure>
    """.strip()


def _render_bullets(items: list[str]) -> str:
    if not items:
        return ""
    lis = "\n".join(
        f'<li><span class="row-index">{idx:02d}</span><span class="row-copy">{_esc(item)}</span></li>'
        for idx, item in enumerate(items, start=1)
    )
    return f'<ul class="slide-bullets">\n{lis}\n</ul>'


def _render_cards(slide: Slide) -> str:
    if not slide.cards:
        return _render_bullets(slide.body_blocks)
    cards_html: list[str] = []
    for card in slide.cards:
        metric_badge = (
            f'<div class="card-metric">{_esc(card.metric)}</div>' if card.metric else ""
        )
        cards_html.append(
            f"""
            <div class="brand-card">
                {metric_badge}
                <h3 class="card-title">{_esc(card.title)}</h3>
                <p class="card-body">{_esc(card.body)}</p>
            </div>
            """.strip()
        )
    summary_note = ""
    if slide.body_blocks:
        joined_summary = " · ".join(_esc(b) for b in slide.body_blocks[:3])
        summary_note = f'<div class="grid-summary-line">{joined_summary}</div>'
    return (
        f'<div class="card-grid cols-{min(len(slide.cards), 3)}">'
        + "\n".join(cards_html)
        + "</div>"
        + summary_note
    )


def _render_swiss_slide_inner(slide: Slide, brand: BrandMaster, index: int, total: int) -> str:
    layout = slide.layout_type
    headline = _esc(slide.headline)
    subheadline = (
        f'<p class="slide-subheadline">{_esc(slide.subheadline)}</p>'
        if slide.subheadline
        else ""
    )
    industrial = _is_industrial_brand(brand)

    def _kicker(default_label: str) -> str:
        lbl = slide.eyebrow.strip() if slide.eyebrow else default_label
        return f'<div class="kicker-label">{index:02d} · {_esc(lbl)}</div>'

    if layout == "hero_title":
        cta_note = (
            f'<div class="note-callout"><strong>{_esc(slide.cta_label)}:</strong> {_esc(brand.identity.tagline or slide.subheadline)}</div>'
            if slide.cta_label
            else ""
        )
        if slide.image_url or slide.visual_prompt:
            return f"""
            <div class="layout-hero-split">
                <div class="hero-left">
                    {_kicker('Overview & Specifications')}
                    <h1 class="hero-headline">{headline}</h1>
                    {subheadline}
                    {_render_bullets(slide.body_blocks)}
                    {cta_note}
                </div>
                <div class="hero-right">
                    {_resolve_visual_markup(slide, brand)}
                </div>
            </div>
            """
        return f"""
        <div class="layout-hero-title">
            {_kicker('Overview & Specifications')}
            <h1 class="hero-headline">{headline}</h1>
            {subheadline}
            {_render_bullets(slide.body_blocks)}
            {cta_note}
        </div>
        """

    if layout == "problem_statement":
        return f"""
        <div class="layout-problem-statement">
            {_kicker('Operational Requirements')}
            <h2 class="slide-headline">{headline}</h2>
            {subheadline}
            {_render_cards(slide)}
        </div>
        """

    if layout == "split_feature":
        return f"""
        <div class="layout-split-feature">
            <div class="split-left">
                {_kicker('Technical Capabilities & Tolerances')}
                <h2 class="slide-headline">{headline}</h2>
                {subheadline}
                {_render_bullets(slide.body_blocks)}
            </div>
            <div class="split-right">
                {_resolve_visual_markup(slide, brand)}
            </div>
        </div>
        """

    if layout in {"three_column_grid", "dark_pillars", "bento_grid", "process_timeline"}:
        return f"""
        <div class="layout-three-column-grid">
            {_kicker('Quality Assurance & Delivery Standards')}
            <h2 class="slide-headline">{headline}</h2>
            {subheadline}
            {_render_cards(slide)}
        </div>
        """

    if layout == "quote_spotlight":
        clean_quote = _esc(slide.headline.strip().strip("“”\"'"))
        author = _esc(slide.quote_author or brand.identity.name)
        role = _esc(slide.quote_role or brand.identity.target_audience)
        return f"""
        <div class="layout-quote-spotlight">
            {_kicker('Production Reference')}
            <blockquote class="quote-headline">“{clean_quote}”</blockquote>
            {subheadline}
            {_render_bullets(slide.body_blocks)}
            <div class="quote-attribution">
                <strong>{author}</strong>
                <span>{role}</span>
            </div>
        </div>
        """

    if layout == "comparison_table":
        rows_html: list[str] = []
        for row_idx, row in enumerate(slide.comparison_rows, start=1):
            rows_html.append(
                f"""
                <tr>
                    <td class="col-pos">{row_idx}</td>
                    <td class="col-dim">{_esc(row.dimension)}</td>
                    <td class="col-brand">{_esc(row.brand_value)}</td>
                    <td class="col-status-quo">{_esc(row.status_quo_value)}</td>
                </tr>
                """.strip()
            )
        table_body = "\n".join(rows_html)
        return f"""
        <div class="layout-comparison-table">
            {_kicker('Specification & Commercial Comparison')}
            <h2 class="slide-headline">{headline}</h2>
            {subheadline}
            <table class="brand-table">
                <thead>
                    <tr>
                        <th style="width:44px;">Pos.</th>
                        <th>Specification / Dimension</th>
                        <th>{_esc(brand.identity.name)}</th>
                        <th>Conventional Standard</th>
                    </tr>
                </thead>
                <tbody>
                    {table_body}
                </tbody>
            </table>
        </div>
        """

    cta_label = _esc(slide.cta_label or "Next Steps")
    safe_cta_url = sanitize_url(slide.cta_url or brand.source_url, allow_relative=False)
    cta_url = _esc(safe_cta_url)
    terms_clause = "Delivery EXW · Payment within 30 days net · " if industrial else ""
    cta_link_html = (
        f'<a href="{cta_url}" target="_blank" rel="noopener noreferrer">{cta_url}</a>'
        if cta_url
        else ""
    )
    return f"""
    <div class="layout-closing-cta">
        {_kicker('Next Steps & Contact')}
        <h1 class="hero-headline">{headline}</h1>
        {subheadline}
        {_render_bullets(slide.body_blocks)}
        <div class="note-callout">
            <strong>{cta_label}:</strong> {terms_clause}
            {cta_link_html}
        </div>
    </div>
    """


def render_deck_to_html(deck: SlideDeck, brand: BrandMaster) -> str:
    """Compile a `SlideDeck` and `BrandMaster` into a studio-grade uniform-size HTML5 presentation."""
    page_w, page_h = resolve_canonical_slide_dimensions(brand)
    aspect_label = format_slide_aspect_label(page_w, page_h)
    css_vars = brand.to_css_variables()
    # Guarantee `:root` geometry tokens match canonical `(page_w, page_h)` across every slide
    css_vars["--slide-width"] = f"{page_w}px"
    css_vars["--slide-height"] = f"{page_h}px"
    css_vars["--slide-aspect-ratio"] = f"{page_w} / {page_h}"
    deck.css_variables = css_vars
    css_vars_block = "\n        ".join(
        f"{k}: {sanitize_css_token(v)};" for k, v in css_vars.items()
    )
    google_fonts_block = _build_google_fonts_link(brand)
    editorial_mode = _is_editorial_modern(brand)

    subtitle = (
        brand.identity.tagline
        or brand.identity.mission
        or (
            f"{brand.onboarding.sector.category} · {brand.onboarding.sector.family}"
            if (brand.onboarding and brand.onboarding.sector and brand.onboarding.sector.category)
            else "Brand & Executive Presentation"
        )
    )
    logo_lockup_html = _render_brand_logo_lockup(brand, subtitle=subtitle)
    sections: list[str] = []
    total = len(deck.slides)

    for idx, slide in enumerate(deck.slides, start=1):
        if editorial_mode:
            sections.append(
                _render_editorial_slide_section(
                    slide,
                    brand,
                    idx,
                    total,
                    page_w=page_w,
                    page_h=page_h,
                )
            )
        else:
            inner = _render_swiss_slide_inner(slide, brand, idx, total)
            sections.append(
                f"""
                <section
                    id="{_esc(slide.slide_id)}"
                    class="slide-section swiss-slide theme-{_esc(slide.theme_variant)} archetype-{_esc(slide.layout_type)}"
                    data-slide-id="{_esc(slide.slide_id)}"
                    data-layout="{_esc(slide.layout_type)}"
                    data-theme="{_esc(slide.theme_variant)}"
                    data-slide-width="{page_w}"
                    data-slide-height="{page_h}"
                    data-slide-aspect="{aspect_label}"
                >
                    <div class="swiss-stage">
                        <div class="slide-frame">
                            <header class="slide-topbar">
                                {logo_lockup_html}
                                <div class="specimen-meta">
                                    Slide {idx} of {total}
                                </div>
                            </header>
                            <main class="slide-content">
                                <div class="slide-content-inner">
                                    {inner}
                                </div>
                            </main>
                            <footer class="slide-footer">
                                <span>{_esc(brand.identity.name)} · {_esc(brand.identity.target_audience or 'Technical & Commercial Presentation')}</span>
                                <span class="slide-counter">{idx} / {total}</span>
                            </footer>
                        </div>
                    </div>
                    <aside class="notes">{_esc(slide.speaker_notes)}</aside>
                </section>
                """.strip()
            )

    slides_joined = "\n\n".join(sections)
    body_class = "editorial-deck-body" if editorial_mode else "swiss-deck-body"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>{_esc(deck.title)}</title>
{google_fonts_block}
    <style>
        :root {{
        {css_vars_block}
        }}
        * {{
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }}
        body {{
            font-family: var(--brand-font-body);
            background: #E7E4DC;
            color: var(--brand-text-primary);
            overflow-x: hidden;
            line-height: 1.5;
            -webkit-font-smoothing: antialiased;
            -moz-osx-font-smoothing: grayscale;
        }}
        .deck-toolbar {{
            position: fixed;
            bottom: 20px;
            right: 24px;
            z-index: 1000;
            display: flex;
            gap: 8px;
            background: var(--brand-surface);
            padding: 8px 14px;
            border: 1px solid rgba(37, 37, 37, 0.14);
            border-radius: 10px;
            color: var(--brand-text-primary);
            font-family: var(--brand-font-heading);
            font-size: 13px;
            align-items: center;
            box-shadow: 0 10px 28px rgba(37, 37, 37, 0.12);
        }}
        .deck-toolbar button {{
            background: var(--brand-background);
            color: var(--brand-text-primary);
            border: 1px solid rgba(37, 37, 37, 0.14);
            border-radius: 6px;
            padding: 5px 11px;
            cursor: pointer;
            font-family: var(--brand-font-heading);
            font-weight: 600;
            font-size: 12px;
        }}
        .deck-toolbar button.accent-btn {{
            background: var(--brand-primary);
            color: #FFFFFF;
            border-color: var(--brand-primary);
        }}
        .slides-container {{
            display: flex;
            flex-direction: column;
            gap: 36px;
            padding: 36px 24px 96px;
            max-width: calc(var(--slide-width, {page_w}px) + 48px);
            margin: 0 auto;
        }}
        .slide-section {{
            flex: none;
            width: 100%;
            max-width: var(--slide-width, {page_w}px);
            aspect-ratio: var(--slide-aspect-ratio, {page_w} / {page_h});
            position: relative;
            overflow: hidden;
            margin: 0 auto;
        }}
        .deck-size-badge {{
            font-family: var(--brand-font-mono);
            font-size: 11px;
            color: var(--brand-text-secondary);
            padding: 3px 7px;
            border: 1px solid rgba(37, 37, 37, 0.14);
            border-radius: 5px;
            font-variant-numeric: tabular-nums;
        }}
        body.presentation-mode {{
            background: #141414;
            overflow: hidden;
        }}
        body.presentation-mode .slides-container {{
            padding: 0;
            max-width: none;
            width: 100vw;
            height: 100vh;
            gap: 0;
            align-items: center;
            justify-content: center;
        }}
        body.presentation-mode .slide-section {{
            display: none;
            width: min(100vw, calc(100vh * {page_w} / {page_h}));
            height: min(100vh, calc(100vw * {page_h} / {page_w}));
            max-width: none;
            aspect-ratio: var(--slide-aspect-ratio, {page_w} / {page_h});
            border-radius: 0;
            border: none;
            box-shadow: none;
        }}
        body.presentation-mode .slide-section.active-slide {{
            display: block;
        }}

        /* =====================================================================
           STUDIO EDITORIAL-MODERN 16:9 SLIDE SYSTEM (100% JSON TOKEN DRIVEN)
           All canvas, padding, chrome, surface, typography & archetype geometry
           tokens are bound to `--slide-*` emitted from `master_brand.json`.
           `.ed-stage` and `.swiss-stage` preserve exact canonical geometry and
           scale uniformly to any viewport via `--slide-scale` so every slide
           has identical aspect ratio and zero clipping occurs.
           ===================================================================== */
        .editorial-deck-body .slides-container {{
            max-width: calc(var(--slide-width, {page_w}px) + 48px);
        }}
        .ed-slide {{
            width: 100%;
            max-width: var(--slide-width, {page_w}px);
            aspect-ratio: var(--slide-aspect-ratio, {page_w} / {page_h});
            background: var(--brand-canvas, var(--brand-background));
            color: var(--brand-text-primary);
            border-radius: 12px;
            box-shadow: 0 18px 48px rgba(37, 37, 37, 0.10);
            position: relative;
            overflow: hidden;
            margin: 0 auto;
        }}
        .ed-stage,
        .swiss-stage {{
            position: absolute;
            top: 0;
            left: 0;
            width: var(--slide-width, {page_w}px);
            height: var(--slide-height, {page_h}px);
            transform-origin: top left;
            transform: scale(var(--slide-scale, 1));
            display: flex;
            flex-direction: column;
            background: inherit;
            overflow: hidden;
        }}
        .ed-cover-slide .ed-stage {{
            flex-direction: row;
        }}
        .ed-inner {{
            position: relative;
            z-index: 2;
            width: 100%;
            height: 100%;
            padding: var(--slide-padding, 60px 72px 70px 72px);
            display: flex;
            flex-direction: column;
        }}
        .ed-topbar-minimal {{
            flex: none;
            margin-bottom: var(--slide-topbar-mb, 51px);
        }}
        .ed-logo, .editorial-logo {{
            display: inline-flex;
            align-items: center;
            gap: 10px;
        }}
        .editorial-logo svg {{
            height: var(--slide-logo-height, 38px);
            width: auto;
            display: block;
        }}
        .editorial-mark-box {{
            width: 26px;
            height: 26px;
            border-radius: 6px;
            display: inline-block;
        }}
        .editorial-wordmark {{
            font-family: var(--brand-font-heading);
            font-size: 28px;
            font-weight: 600;
            letter-spacing: -0.025em;
            line-height: 1;
        }}
        .editorial-wordmark.serif-wordmark {{
            font-family: var(--brand-font-editorial);
            font-size: 32px;
            font-weight: 500;
        }}
        .ed-header-block {{
            margin-bottom: var(--slide-header-mb, 46px);
        }}
        .ed-header-3col {{
            margin-bottom: var(--slide-3col-header-mb, 66px);
        }}
        .ed-header-3col:has(.ed-serif-lead) {{
            margin-bottom: 24px;
        }}
        .ed-header-contrast {{
            margin-bottom: var(--slide-contrast-header-mb, 64px);
        }}
        .ed-header-contrast:has(.ed-serif-lead) {{
            margin-bottom: 32px;
        }}
        .ed-header-kpi {{
            margin-bottom: var(--slide-kpi-header-mb, 74px);
        }}
        .ed-header-timeline {{
            margin-bottom: var(--slide-timeline-header-mb, 34px);
        }}
        .ed-header-table {{
            margin-bottom: var(--slide-table-header-mb, 44px);
        }}
        .ed-header-bento {{
            margin-bottom: var(--slide-bento-header-mb, 52px);
        }}
        .ed-eyebrow {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-eyebrow-size, 19.5px);
            font-weight: var(--slide-eyebrow-weight, 600);
            letter-spacing: var(--slide-eyebrow-tracking, 0.08em);
            line-height: 1.22;
            text-transform: uppercase;
            color: var(--slide-eyebrow-ink, var(--brand-text-secondary));
            margin-bottom: var(--slide-eyebrow-mb, 18px);
        }}
        .ed-eyebrow-blue {{
            color: var(--brand-primary);
        }}
        .ed-eyebrow-muted {{
            color: var(--slide-eyebrow-ink, var(--brand-text-secondary));
        }}
        .ed-eyebrow-on-dark {{
            color: rgba(252, 250, 245, 0.62);
        }}
        .ed-headline {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-headline-size, 54px);
            font-weight: var(--slide-headline-weight, 500);
            line-height: var(--slide-headline-lh, 1.09);
            letter-spacing: var(--slide-headline-tracking, -0.025em);
            color: var(--brand-text-primary);
            max-width: var(--slide-headline-max-w, 1200px);
        }}
        .ed-headline-serif {{
            font-family: var(--brand-font-editorial);
            font-weight: var(--slide-headline-serif-weight, 400);
            font-size: var(--slide-headline-serif-size, 48px);
            line-height: var(--slide-headline-serif-lh, 1.12);
            letter-spacing: -0.015em;
        }}
        .ed-headline-accent {{
            color: var(--brand-primary);
        }}
        .ed-headline-on-dark {{
            color: #FFFFFF;
            font-size: var(--slide-headline-dark-size, 60px);
        }}
        .ed-serif-lead {{
            font-family: var(--brand-font-editorial);
            font-size: var(--slide-subheadline-size, 27px);
            font-weight: 400;
            line-height: var(--slide-subheadline-lh, 1.30);
            color: var(--slide-body-ink, var(--brand-text-primary));
            margin-top: var(--slide-subheadline-mt, 14px);
            max-width: var(--slide-subheadline-max-w, 860px);
        }}
        .ed-lead-on-dark {{
            color: rgba(252, 250, 245, 0.84);
            font-size: var(--slide-subheadline-size, 27px);
            max-width: var(--slide-subheadline-max-w, 860px);
        }}
        .ed-white-card {{
            background: var(--brand-surface, #FFFFFF);
            border-radius: var(--slide-card-radius, var(--brand-border-radius, 18px));
            border: var(--slide-card-border, 1px solid rgba(37, 37, 37, 0.04));
            box-shadow: var(--slide-card-shadow, 0 10px 30px rgba(37, 37, 37, 0.055));
        }}

        /* --- Slide 1: Cover Bleed-Fade --- */
        .ed-cover-slide {{
            background: var(--brand-background, #FCFAF5);
            flex-direction: row;
        }}
        .ed-cover-bg-img {{
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            object-fit: cover;
            object-position: left center;
            z-index: 1;
        }}
        .ed-cover-bg-svg {{
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            z-index: 1;
        }}
        .ed-cover-bg-svg svg {{
            width: 100%;
            height: 100%;
            display: block;
        }}
        .ed-cover-right {{
            position: relative;
            z-index: 2;
            margin-left: auto;
            width: var(--slide-cover-col-w, 442px);
            height: 100%;
            padding: var(--slide-cover-padding, 187px 55px 66px 0px);
            display: flex;
            flex-direction: column;
            justify-content: space-between;
        }}
        .ed-cover-top .ed-eyebrow {{
            font-size: var(--slide-cover-eyebrow-size, 18px);
            margin-bottom: 14px;
        }}
        .ed-cover-headline {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-cover-headline-size, 57px);
            font-weight: var(--slide-cover-headline-weight, 500);
            line-height: var(--slide-cover-headline-lh, 1.05);
            letter-spacing: -0.035em;
            color: var(--brand-text-primary);
        }}
        .ed-cover-sub {{
            font-family: var(--brand-font-editorial);
            font-size: var(--slide-cover-sub-size, 27px);
            line-height: var(--slide-cover-sub-lh, 1.28);
            color: var(--brand-text-primary);
            max-width: var(--slide-cover-sub-max-w, 360px);
        }}
        .ed-cover-bottom {{
            display: flex;
            flex-direction: column;
            gap: var(--slide-cover-bottom-gap, 24px);
        }}
        .ed-cover-meta {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-cover-meta-size, 18px);
            font-weight: 600;
            letter-spacing: 0.06em;
            text-transform: uppercase;
            color: var(--slide-eyebrow-ink, var(--brand-text-secondary));
        }}
        .ed-cover-logo .editorial-logo svg {{
            height: var(--slide-cover-logo-height, 52px);
        }}

        /* --- Slide 2: Asymmetric Editorial Split --- */
        .ed-split-grid {{
            flex: 1;
            display: grid;
            grid-template-columns: var(--slide-split-cols, 0.96fr 1.04fr);
            gap: var(--slide-split-gap, 64px);
            align-items: center;
        }}
        .ed-split-headline {{
            font-size: var(--slide-headline-split-size, 66px);
            margin-bottom: 18px;
        }}
        .ed-split-left .ed-serif-lead {{
            font-size: var(--slide-split-subheadline-size, 30px);
        }}
        .ed-letter-card {{
            padding: var(--slide-split-card-padding, 46px 48px);
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            min-height: var(--slide-split-card-min-h, 536px);
        }}
        .ed-letter-title {{
            font-family: var(--brand-font-editorial);
            font-size: 27px;
            font-weight: 400;
            line-height: 1.24;
            color: var(--brand-text-primary);
            margin-bottom: 22px;
        }}
        .ed-letter-p {{
            font-family: var(--brand-font-body);
            font-size: var(--slide-card-body-size, 20px);
            line-height: 1.52;
            color: var(--slide-body-ink, #3D3D3D);
            margin-bottom: 18px;
        }}
        .ed-letter-footer {{
            margin-top: 28px;
            padding-top: 24px;
            border-top: 1px solid rgba(37, 37, 37, 0.12);
            display: flex;
            align-items: center;
            gap: 18px;
        }}
        .ed-avatar-img {{
            width: 64px;
            height: 64px;
            border-radius: var(--slide-avatar-radius, 12px);
            object-fit: cover;
        }}
        .ed-avatar-mono {{
            width: 60px;
            height: 60px;
            border-radius: var(--slide-avatar-radius, 12px);
            background: var(--brand-ink-dark, #252525);
            color: #FFFFFF;
            display: flex;
            align-items: center;
            justify-content: center;
            font-family: var(--brand-font-heading);
            font-weight: 600;
            font-size: 20px;
            flex: none;
        }}
        .ed-author-name {{
            font-family: var(--brand-font-heading);
            font-size: 22px;
            font-weight: 600;
            color: var(--brand-text-primary);
        }}
        .ed-author-role {{
            font-size: 18px;
            color: var(--slide-eyebrow-ink, var(--brand-text-secondary));
            margin-top: 2px;
        }}
        .ed-media-card {{
            padding: 18px;
            overflow: hidden;
        }}
        .ed-card-photo {{
            width: 100%;
            height: 440px;
            object-fit: cover;
            border-radius: var(--slide-avatar-radius, 12px);
            display: block;
        }}

        /* --- Bespoke Product UI Cards (telli Booklet Aesthetic) --- */
        .ed-product-card {{
            background: var(--brand-surface, #FFFFFF);
            border-radius: var(--slide-frosted-radius, 22px);
            padding: 34px;
            border: var(--slide-card-border, 1px solid rgba(37, 37, 37, 0.04));
            box-shadow: var(--slide-card-shadow, 0 10px 30px rgba(37, 37, 37, 0.055));
            display: flex;
            flex-direction: column;
            gap: 20px;
        }}
        .ed-ui-row {{
            display: flex;
            align-items: center;
            gap: 18px;
        }}
        .ed-ui-pill-card {{
            flex: 1;
            background: var(--brand-background, #FCFAF5);
            border: 1px solid rgba(37, 37, 37, 0.08);
            border-radius: var(--slide-logo-tile-radius, 16px);
            padding: 18px 20px;
        }}
        .ed-ui-kicker-row {{
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 14px;
            margin-bottom: 12px;
        }}
        .ed-ui-dot {{
            width: 9px;
            height: 9px;
            border-radius: 5px;
            display: inline-block;
        }}
        .ed-dot-green {{
            background: #50BE49;
        }}
        .ed-ui-muted {{
            color: var(--brand-text-secondary);
            margin-left: auto;
            font-size: 13px;
        }}
        .ed-waveform {{
            display: flex;
            align-items: center;
            gap: 6px;
            height: 30px;
        }}
        .ed-waveform span {{
            width: 4px;
            border-radius: 2px;
            background: var(--brand-primary);
            opacity: 0.78;
        }}
        .ed-ui-hub {{
            width: 78px;
            height: 78px;
            border-radius: 20px;
            background: var(--brand-primary-tint, #CFE1FF);
            display: flex;
            align-items: center;
            justify-content: center;
            flex: none;
        }}
        .ed-ui-quote-bubble {{
            background: var(--brand-canvas, #F1EFE9);
            border-radius: var(--slide-logo-tile-radius, 16px);
            padding: 20px 24px;
        }}
        .ed-ui-micro {{
            font-size: 12px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.07em;
            color: var(--brand-primary);
            margin-bottom: 6px;
        }}
        .ed-ui-quote-bubble p {{
            font-family: var(--brand-font-editorial);
            font-size: 20px;
            line-height: 1.38;
            color: var(--brand-text-primary);
        }}
        .ed-ui-outcomes {{
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 14px;
        }}
        .ed-ui-outcome-item {{
            background: var(--brand-background, #FCFAF5);
            border: 1px solid rgba(37, 37, 37, 0.07);
            border-radius: 14px;
            padding: 14px 16px;
            display: flex;
            gap: 10px;
            align-items: flex-start;
        }}
        .ed-ui-check {{
            color: #304F2E;
            font-weight: 700;
            font-size: 15px;
            line-height: 1.2;
        }}
        .ed-ui-outcome-item strong {{
            display: block;
            font-size: 14px;
            color: var(--brand-text-primary);
        }}
        .ed-ui-outcome-item span {{
            display: block;
            font-size: 12.5px;
            color: var(--brand-text-secondary);
            margin-top: 2px;
        }}
        .ed-duo-stack {{
            display: flex;
            flex-direction: column;
            gap: 18px;
        }}
        .ed-duo-card {{
            background: var(--brand-surface, #FFFFFF);
            border-radius: var(--slide-card-radius, 18px);
            border: var(--slide-card-border, 1px solid rgba(37, 37, 37, 0.04));
            box-shadow: var(--slide-card-shadow, 0 10px 30px rgba(37, 37, 37, 0.055));
            overflow: hidden;
            display: grid;
            grid-template-columns: 168px 1fr;
        }}
        .ed-duo-card:nth-child(2) {{
            grid-template-columns: 1fr 168px;
        }}
        .ed-duo-badge-col {{
            padding: 24px 18px;
            color: #FFFFFF;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 14px;
            font-family: var(--brand-font-heading);
            font-size: 20px;
            font-weight: 500;
        }}
        .ed-bg-orange {{
            background: var(--brand-accent, #FF480B);
        }}
        .ed-bg-blue {{
            background: var(--brand-primary, #004FE1);
        }}
        .ed-duo-body-col {{
            padding: 22px 26px;
            display: flex;
            flex-direction: column;
            gap: 12px;
            justify-content: center;
        }}
        .ed-duo-body-col p {{
            font-size: 15px;
            line-height: 1.48;
            color: var(--slide-body-ink, #3D3D3D);
        }}
        .ed-micro-tag {{
            display: inline-block;
            align-self: flex-start;
            font-size: 12px;
            font-weight: 600;
            color: var(--brand-text-primary);
            background: var(--brand-canvas, #F1EFE9);
            padding: 4px 10px;
            border-radius: 6px;
        }}
        .ed-duo-meter-row {{
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 13px;
            font-weight: 500;
            padding: 7px 12px;
            background: var(--brand-background, #FCFAF5);
            border-radius: 8px;
        }}
        .ed-mini-bars {{
            display: flex;
            align-items: center;
            gap: 4px;
            height: 20px;
        }}
        .ed-mini-bars i {{
            display: block;
            width: 3px;
            border-radius: 2px;
            background: var(--brand-primary);
        }}
        .ed-mini-track {{
            width: 88px;
            height: 6px;
            background: #FFE0D4;
            border-radius: 3px;
            overflow: hidden;
        }}
        .ed-mini-fill-orange {{
            width: 68%;
            height: 100%;
            background: var(--brand-accent, #FF480B);
        }}
        .ed-charlie-box {{
            background: var(--brand-background, #FCFAF5);
            border: 1px solid rgba(37, 37, 37, 0.08);
            border-radius: 12px;
            padding: 12px 14px;
        }}
        .ed-charlie-prompt {{
            font-size: 13.5px;
            color: var(--brand-text-primary);
            margin-bottom: 10px;
        }}
        .ed-charlie-footer {{
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 12.5px;
        }}
        .ed-charlie-ok {{
            color: #304F2E;
            font-weight: 600;
        }}
        .ed-charlie-btn {{
            background: var(--brand-primary);
            color: #FFFFFF;
            padding: 4px 12px;
            border-radius: 8px;
            font-weight: 600;
            font-size: 12px;
        }}

        /* --- Slide 3: Dark Brand Black 4-Column Pillars --- */
        .ed-dark-slide {{
            background: var(--brand-ink-dark, #252525);
            color: #FFFFFF;
        }}
        .ed-dark-watermark {{
            position: absolute;
            top: -90px;
            right: -60px;
            opacity: var(--slide-watermark-opacity, 0.065);
            pointer-events: none;
            z-index: 1;
        }}
        .ed-dark-header {{
            margin-bottom: var(--slide-dark-header-mb, 42px);
        }}
        .ed-dark-grid {{
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: var(--slide-dark-grid-gap, 34px);
            margin-bottom: auto;
        }}
        .ed-dark-grid.cols-3 {{
            grid-template-columns: repeat(3, 1fr);
        }}
        .ed-dark-pillar {{
            border-top: var(--slide-dark-hairline, 1px solid rgba(252, 250, 245, 0.16));
            padding-top: var(--slide-dark-pillar-pt, 20px);
        }}
        .ed-dark-num {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-pillar-num-size, 21px);
            font-weight: 600;
            color: var(--slide-dark-accent-ink, #A9C6FF);
            margin-bottom: var(--slide-dark-num-mb, 14px);
            font-variant-numeric: tabular-nums;
        }}
        .ed-dark-pillar-title {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-pillar-title-size, 30px);
            font-weight: var(--slide-card-title-weight, 500);
            line-height: 1.15;
            letter-spacing: -0.015em;
            color: #FFFFFF;
            margin-bottom: var(--slide-dark-title-mb, 14px);
        }}
        .ed-dark-pillar-body {{
            font-size: var(--slide-pillar-body-size, 19.5px);
            line-height: 1.44;
            color: rgba(252, 250, 245, 0.78);
        }}
        .ed-trust-bar {{
            display: flex;
            gap: var(--slide-trust-bar-gap, 76px);
            padding-top: var(--slide-trust-bar-pt, 24px);
            align-items: flex-end;
        }}
        .ed-trust-label {{
            font-size: var(--slide-trust-label-size, 16px);
            font-weight: 600;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: rgba(252, 250, 245, 0.50);
            margin-bottom: 12px;
        }}
        .ed-trust-items {{
            display: flex;
            gap: var(--slide-trust-items-gap, 28px);
            align-items: center;
            flex-wrap: wrap;
        }}
        .ed-trust-wordmark {{
            font-family: var(--brand-font-editorial);
            font-size: var(--slide-trust-wordmark-size, 22px);
            font-weight: 500;
            color: rgba(252, 250, 245, 0.88);
            letter-spacing: -0.01em;
        }}

        /* --- Slide 4: Social Proof + Big Metrics --- */
        .ed-proof-header {{
            margin-bottom: 0;
        }}
        .ed-proof-header .ed-headline {{
            font-size: var(--slide-headline-proof-size, 48px);
            line-height: var(--slide-headline-proof-lh, 1.14);
            max-width: 1120px;
        }}
        .ed-logo-grid {{
            display: grid;
            grid-template-columns: repeat(var(--slide-proof-cols, 4), 1fr);
            gap: var(--slide-proof-grid-gap, 24px);
            margin-top: var(--slide-proof-grid-mt, 72px);
            margin-bottom: auto;
        }}
        .ed-logo-tile {{
            background: var(--brand-surface, #FFFFFF);
            border-radius: var(--slide-logo-tile-radius, 16px);
            height: var(--slide-proof-tile-h, 110px);
            display: flex;
            align-items: center;
            justify-content: center;
            border: var(--slide-card-border, 1px solid rgba(37, 37, 37, 0.04));
            box-shadow: var(--slide-logo-tile-shadow, 0 8px 24px rgba(37, 37, 37, 0.05));
            padding: 16px;
        }}
        .ed-big-stats-row {{
            display: flex;
            gap: var(--slide-proof-stats-gap, 72px);
            align-items: baseline;
            padding-top: var(--slide-proof-stats-pt, 44px);
        }}
        .ed-big-stat {{
            display: flex;
            align-items: baseline;
            gap: 16px;
        }}
        .ed-big-stat-val {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-stat-hero-size, 66px);
            font-weight: var(--slide-stat-weight, 500);
            letter-spacing: -0.03em;
            color: var(--brand-text-primary);
            font-variant-numeric: tabular-nums;
            line-height: 1;
        }}
        .ed-big-stat-label {{
            font-size: var(--slide-stat-label-size, 19px);
            color: var(--slide-eyebrow-ink, var(--brand-text-secondary));
        }}

        /* --- Slide 5 & 9: 3-Column Floating Pillar Cards --- */
        .ed-3col-grid {{
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: var(--slide-3col-gap, 28px);
            height: var(--slide-3col-card-h, 308px);
            align-items: stretch;
        }}
        .ed-pillar-card {{
            padding: var(--slide-3col-card-padding, 36px 34px);
            display: flex;
            flex-direction: column;
        }}
        .ed-pillar-head {{
            display: flex;
            align-items: center;
            gap: 14px;
            margin-bottom: var(--slide-3col-head-mb, 24px);
        }}
        .ed-icon-badge {{
            width: var(--slide-3col-badge-size, 42px);
            height: var(--slide-3col-badge-size, 42px);
            border-radius: var(--slide-badge-radius, 11px);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex: none;
        }}
        .ed-pillar-title {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-card-title-size, 28px);
            font-weight: var(--slide-card-title-weight, 500);
            letter-spacing: -0.02em;
            color: var(--brand-text-primary);
        }}
        .ed-card-meta {{
            font-size: var(--slide-card-meta-size, 16px);
            font-weight: 600;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: var(--slide-eyebrow-ink, var(--brand-text-secondary));
            margin: -8px 0 18px;
        }}
        .ed-sq-list {{
            list-style: none;
            display: flex;
            flex-direction: column;
            gap: var(--slide-3col-bullet-gap, 16px);
        }}
        .ed-sq-list li {{
            position: relative;
            padding-left: 22px;
            font-size: var(--slide-card-body-size, 20px);
            line-height: var(--slide-card-body-lh, 1.46);
            color: var(--slide-body-ink, #3D3D3D);
        }}
        .ed-sq-list li::before {{
            content: "";
            position: absolute;
            left: 0;
            top: 0.54em;
            width: var(--slide-bullet-size, 7px);
            height: var(--slide-bullet-size, 7px);
            background: var(--brand-text-primary);
            border-radius: 1px;
        }}
        .ed-sq-lg {{
            gap: var(--slide-contrast-bullet-gap, 18px);
        }}
        .ed-sq-lg li {{
            font-size: var(--slide-card-body-size, 20px);
            line-height: 1.42;
            color: var(--brand-text-primary);
        }}
        .ed-sq-muted li {{
            color: var(--slide-body-ink, var(--brand-text-secondary));
        }}
        .ed-sq-muted li::before {{
            background: #A09C94;
        }}
        .ed-card-prose {{
            font-size: var(--slide-card-body-size, 20px);
            line-height: var(--slide-card-body-lh, 1.46);
            color: var(--slide-body-ink, #3D3D3D);
        }}
        .ed-card-serif-foot {{
            margin-top: auto;
            padding-top: 20px;
            font-family: var(--brand-font-editorial);
            font-size: 21px;
            line-height: 1.36;
            color: var(--brand-text-primary);
        }}
        .ed-foot-strip {{
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: var(--slide-3col-gap, 28px);
            margin-top: var(--slide-3col-foot-mt, 22px);
        }}
        .ed-foot-col {{
            border-top: var(--slide-3col-foot-border, none);
            padding-top: var(--slide-3col-foot-pt, 8px);
        }}
        .ed-foot-col h4 {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-foot-title-size, 22px);
            font-weight: var(--slide-card-title-weight, 500);
            color: var(--brand-text-primary);
            margin-bottom: 6px;
        }}
        .ed-foot-col p {{
            font-size: var(--slide-foot-body-size, 18px);
            line-height: 1.42;
            color: var(--slide-body-ink, var(--brand-text-secondary));
        }}

        /* --- Slide 6: Elevated vs Recessed Two-Column Contrast --- */
        .ed-contrast-grid {{
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: var(--slide-contrast-gap, 24px);
            height: var(--slide-contrast-card-h, 384px);
            align-items: stretch;
        }}
        .ed-contrast-left, .ed-contrast-right {{
            padding: var(--slide-contrast-card-padding, 36px 40px);
        }}
        .ed-recessed-card {{
            border-radius: var(--slide-card-radius, var(--brand-border-radius, 18px));
            border: var(--slide-recessed-border, 1px solid rgba(37, 37, 37, 0.14));
            background: var(--slide-recessed-bg, rgba(37, 37, 37, 0.015));
        }}
        .ed-contrast-eyebrow {{
            font-size: var(--slide-card-eyebrow-size, 18px);
            font-weight: 700;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            margin-bottom: var(--slide-contrast-eyebrow-mb, 20px);
        }}
        .ed-metric-card {{
            padding: 32px;
            display: flex;
            flex-direction: column;
            gap: 12px;
        }}
        .ed-card-big-num {{
            font-family: var(--brand-font-heading);
            font-size: 40px;
            font-weight: 600;
            letter-spacing: -0.025em;
            color: var(--brand-primary);
            font-variant-numeric: tabular-nums;
        }}

        /* --- Slide 7: Stacked KPI Cards + Dark Anchor Card --- */
        .ed-kpi-split-grid {{
            display: grid;
            grid-template-columns: var(--slide-kpi-cols, 1.39fr 1fr);
            gap: var(--slide-kpi-gap, 36px);
            height: var(--slide-kpi-total-h, 388px);
            align-items: stretch;
        }}
        .ed-kpi-left-col {{
            display: flex;
            flex-direction: column;
            gap: var(--slide-kpi-stack-gap, 22px);
        }}
        .ed-kpi-card {{
            flex: 1;
            padding: var(--slide-kpi-card-padding, 26px 36px);
            display: flex;
            flex-direction: column;
            justify-content: center;
        }}
        .ed-kpi-card .ed-eyebrow {{
            font-size: var(--slide-card-eyebrow-size, 18px);
            margin-bottom: 8px;
        }}
        .ed-kpi-hero {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-kpi-hero-size, 90px);
            font-weight: var(--slide-stat-weight, 500);
            letter-spacing: -0.03em;
            line-height: 1.0;
            color: var(--brand-text-primary);
            font-variant-numeric: tabular-nums;
        }}
        .ed-kpi-card:has(.ed-kpi-sub) .ed-kpi-hero {{
            font-size: calc(var(--slide-kpi-hero-size, 90px) * 0.84);
        }}
        .ed-kpi-secondary {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-kpi-secondary-size, 46px);
            font-weight: var(--slide-stat-weight, 500);
            letter-spacing: -0.025em;
            line-height: 1.08;
            color: var(--brand-text-primary);
            font-variant-numeric: tabular-nums;
        }}
        .ed-kpi-sub {{
            font-size: var(--slide-kpi-sub-size, 17px);
            color: var(--slide-eyebrow-ink, var(--brand-text-secondary));
            margin-top: 8px;
        }}
        .ed-dark-anchor-card {{
            background: var(--brand-ink-dark, #252525);
            color: #FFFFFF;
            border-radius: var(--slide-card-radius, var(--brand-border-radius, 18px));
            padding: var(--slide-kpi-dark-padding, 34px 36px);
            display: flex;
            flex-direction: column;
        }}
        .ed-dark-anchor-card .ed-eyebrow {{
            font-size: var(--slide-card-eyebrow-size, 18px);
            margin-bottom: 10px;
        }}
        .ed-dark-kv-list {{
            margin-top: 6px;
            display: flex;
            flex-direction: column;
            flex: 1;
            justify-content: space-between;
        }}
        .ed-dark-kv-row {{
            display: flex;
            justify-content: space-between;
            align-items: baseline;
            gap: 16px;
            padding: var(--slide-kpi-kv-py, 13px) 0;
            border-top: var(--slide-dark-hairline, 1px solid rgba(252, 250, 245, 0.16));
        }}
        .ed-dark-kv-key {{
            font-size: var(--slide-kv-key-size, 22px);
            font-weight: 500;
            color: #FFFFFF;
        }}
        .ed-dark-kv-val {{
            font-size: var(--slide-kv-val-size, 16.5px);
            color: rgba(252, 250, 245, 0.66);
            text-align: right;
            white-space: nowrap;
        }}

        /* --- Slide 8: 4-Step Process Timeline --- */
        .ed-4col-grid {{
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: var(--slide-timeline-gap, 20px);
            height: var(--slide-timeline-card-h, 348px);
            align-items: stretch;
        }}
        .ed-step-card {{
            padding: var(--slide-timeline-card-padding, 30px 28px);
            display: flex;
            flex-direction: column;
            justify-content: space-between;
        }}
        .ed-step-dark {{
            background: var(--brand-ink-dark, #252525);
            color: #FFFFFF;
            border-radius: var(--slide-card-radius, var(--brand-border-radius, 18px));
        }}
        .ed-step-num {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-step-num-size, 46px);
            font-weight: var(--slide-stat-weight, 500);
            line-height: 1;
            color: var(--brand-primary);
            margin-bottom: var(--slide-timeline-num-mb, 16px);
            font-variant-numeric: tabular-nums;
        }}
        .ed-step-dark .ed-step-num {{
            color: var(--slide-dark-accent-ink, #A9C6FF);
        }}
        .ed-step-title {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-step-title-size, 26px);
            font-weight: var(--slide-card-title-weight, 500);
            line-height: 1.18;
            letter-spacing: -0.015em;
            margin-bottom: 10px;
        }}
        .ed-step-meta {{
            font-size: var(--slide-card-meta-size, 16px);
            font-weight: 600;
            letter-spacing: 0.06em;
            text-transform: uppercase;
            color: var(--slide-eyebrow-ink, var(--brand-text-secondary));
        }}
        .ed-step-dark .ed-step-meta {{
            color: rgba(252, 250, 245, 0.58);
        }}
        .ed-step-body {{
            font-size: var(--slide-step-body-size, 19.5px);
            line-height: 1.44;
            color: var(--slide-body-ink, #3D3D3D);
            margin-top: var(--slide-timeline-body-mt, 28px);
        }}
        .ed-step-dark .ed-step-body {{
            color: rgba(252, 250, 245, 0.82);
        }}
        .ed-timeline-foot {{
            margin-top: var(--slide-timeline-foot-mt, 24px);
            display: flex;
            gap: 12px;
            align-items: center;
            font-size: var(--slide-timeline-foot-size, 19px);
            color: var(--slide-body-ink, #3D3D3D);
        }}
        .ed-sq-bullet {{
            display: inline-block;
            width: var(--slide-bullet-size, 7px);
            height: var(--slide-bullet-size, 7px);
            background: var(--brand-text-primary);
            border-radius: 1px;
            flex: none;
        }}

        /* --- Slide 10: Minimal Hairline Editorial Table --- */
        .ed-table {{
            width: 100%;
            border-collapse: collapse;
            margin-top: 0;
        }}
        .ed-th-col1 {{
            width: var(--slide-table-col1-w, 22%);
        }}
        .ed-th-col2 {{
            width: var(--slide-table-col2-w, 36%);
        }}
        .ed-th-col3 {{
            width: var(--slide-table-col3-w, 42%);
        }}
        .ed-table th {{
            text-align: left;
            font-family: var(--brand-font-heading);
            font-size: var(--slide-table-header-size, 18px);
            font-weight: 600;
            letter-spacing: 0.07em;
            text-transform: uppercase;
            color: var(--slide-eyebrow-ink, var(--brand-text-secondary));
            padding: 0 var(--slide-table-td-pr, 24px) var(--slide-table-th-pb, 16px) 0;
            border-bottom: var(--slide-table-header-border, 1px solid rgba(37, 37, 37, 0.18));
        }}
        .ed-table td {{
            padding: var(--slide-table-td-py, 20px) var(--slide-table-td-pr, 24px) var(--slide-table-td-py, 20px) 0;
            border-bottom: var(--slide-table-row-border, 1px solid rgba(37, 37, 37, 0.11));
            vertical-align: top;
            line-height: 1.40;
        }}
        .ed-table tbody tr:last-child td {{
            border-bottom: none;
        }}
        .ed-tbl-dim {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-table-dim-size, 23px);
            font-weight: var(--slide-card-title-weight, 500);
            color: var(--brand-text-primary);
            letter-spacing: -0.015em;
        }}
        .ed-tbl-mid {{
            font-size: var(--slide-table-cell-size, 19.5px);
            color: var(--slide-body-ink, #3D3D3D);
        }}
        .ed-tbl-right {{
            font-size: var(--slide-table-cell-size, 19.5px);
            color: var(--slide-body-ink, #3D3D3D);
        }}

        /* --- Slide 11: 3x2 Principles Bento Grid --- */
        .ed-bento-grid {{
            display: grid;
            grid-template-columns: repeat(var(--slide-bento-cols, 3), 1fr);
            grid-template-rows: repeat(var(--slide-bento-rows, 2), var(--slide-bento-tile-h, 200px));
            gap: var(--slide-bento-gap, 22px);
        }}
        .ed-bento-card {{
            padding: var(--slide-bento-card-padding, 28px 30px);
            display: flex;
            flex-direction: column;
            justify-content: flex-start;
        }}
        .ed-bento-dark {{
            background: var(--brand-ink-dark, #252525);
            color: #FFFFFF;
            border-radius: var(--slide-card-radius, var(--brand-border-radius, 18px));
        }}
        .ed-bento-title {{
            font-family: var(--brand-font-heading);
            font-size: var(--slide-bento-title-size, 26px);
            font-weight: var(--slide-card-title-weight, 500);
            letter-spacing: -0.015em;
            margin-bottom: 4px;
        }}
        .ed-bento-motto {{
            font-family: var(--brand-font-editorial);
            font-size: var(--slide-bento-motto-size, 20px);
            line-height: 1.24;
            color: var(--brand-primary);
            margin-bottom: 8px;
        }}
        .ed-bento-dark .ed-bento-motto {{
            color: var(--slide-dark-accent-ink, #A9C6FF);
        }}
        .ed-bento-body {{
            font-size: var(--slide-bento-body-size, 17.5px);
            line-height: 1.38;
            color: var(--slide-body-ink, #3D3D3D);
        }}
        .ed-bento-dark .ed-bento-body {{
            color: rgba(252, 250, 245, 0.82);
        }}
        .ed-bento-media-tile {{
            border-radius: var(--slide-card-radius, var(--brand-border-radius, 18px));
            overflow: hidden;
            position: relative;
            background: var(--brand-ink-dark, #252525);
        }}
        .ed-bento-photo {{
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }}
        .ed-bento-svg svg {{
            width: 100%;
            height: 100%;
            display: block;
        }}

        /* --- Quote Spotlight --- */
        .ed-quote-stage {{
            margin: auto 0;
            max-width: 1020px;
        }}
        .ed-quote-display {{
            font-family: var(--brand-font-editorial);
            font-size: var(--slide-headline-serif-size, 48px);
            line-height: 1.24;
            color: var(--brand-text-primary);
            margin-bottom: 24px;
        }}
        .ed-quote-attr strong {{
            display: block;
            font-size: 20px;
            font-weight: 600;
        }}
        .ed-quote-attr span {{
            font-size: 17px;
            color: var(--slide-eyebrow-ink, var(--brand-text-secondary));
        }}

        /* --- Slide 13: Closing Full-Bleed Art + Frosted Glass Card --- */
        .ed-closing-slide {{
            background: var(--brand-primary, #004FE1);
        }}
        .ed-closing-bg-img {{
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            object-fit: cover;
            z-index: 1;
        }}
        .ed-closing-bg-svg {{
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            z-index: 1;
        }}
        .ed-closing-bg-svg svg {{
            width: 100%;
            height: 100%;
            display: block;
        }}
        .ed-closing-overlay {{
            position: relative;
            z-index: 2;
            width: 100%;
            height: 100%;
            padding: var(--slide-closing-padding, 197px 72px 66px);
            display: flex;
            flex-direction: column;
            justify-content: space-between;
        }}
        .ed-frosted-card {{
            max-width: var(--slide-closing-card-max-w, 584px);
            background: var(--slide-frosted-bg, rgba(252, 250, 245, 0.78));
            backdrop-filter: blur(var(--slide-frosted-blur, 18px));
            -webkit-backdrop-filter: blur(var(--slide-frosted-blur, 18px));
            border-radius: var(--slide-frosted-radius, 22px);
            padding: var(--slide-closing-card-padding, 42px 46px);
            border: var(--slide-frosted-border, 1px solid rgba(255, 255, 255, 0.45));
        }}
        .ed-closing-headline {{
            font-family: var(--brand-font-editorial);
            font-size: var(--slide-closing-headline-size, 39px);
            font-weight: 400;
            line-height: 1.14;
            letter-spacing: -0.015em;
            color: var(--brand-text-primary);
        }}
        .ed-closing-rule {{
            height: 1px;
            background: rgba(37, 37, 37, 0.16);
            margin: var(--slide-closing-rule-margin, 24px 0 22px);
        }}
        .ed-closing-line {{
            font-size: var(--slide-closing-body-size, 19.5px);
            line-height: 1.48;
            color: var(--brand-text-primary);
            margin-bottom: var(--slide-closing-line-mb, 12px);
        }}
        .ed-closing-links {{
            display: flex;
            gap: var(--slide-closing-links-gap, 26px);
            margin-top: var(--slide-closing-links-mt, 20px);
            font-size: var(--slide-closing-link-size, 18px);
            font-weight: 500;
            color: var(--brand-text-primary);
        }}
        .ed-closing-links a {{
            color: var(--brand-text-primary);
            text-decoration: none;
            border-bottom: var(--slide-closing-link-border, none);
        }}
        .ed-closing-logo .editorial-logo svg {{
            height: var(--slide-closing-logo-height, 55px);
            filter: drop-shadow(0 2px 12px rgba(37, 37, 37, 0.36));
        }}

        /* =====================================================================
           SWISS EDITORIAL SPECIMEN SYSTEM (INDUSTRIAL / PRINT-MEASURED BRANDS)
           Locked to exact canonical `--slide-width` x `--slide-height` via
           `.swiss-stage` so every slide maintains identical 16:9 geometry.
           ===================================================================== */
        .swiss-deck-body {{
            background: #F3F0E8;
        }}
        .swiss-deck-body .slides-container {{
            max-width: calc(var(--slide-width, {page_w}px) + 48px);
        }}
        .swiss-deck-body .slide-section {{
            width: 100%;
            max-width: var(--slide-width, {page_w}px);
            aspect-ratio: var(--slide-aspect-ratio, {page_w} / {page_h});
            background: var(--brand-background);
            color: var(--brand-text-primary);
            border: 1px solid #D5DAE0;
            border-radius: var(--brand-border-radius);
            box-shadow: 0 12px 32px rgba(22, 23, 26, 0.08);
            position: relative;
            overflow: hidden;
        }}
        .swiss-deck-body .slide-section.theme-dark {{
            background: var(--brand-background);
            color: var(--brand-text-primary);
            border-top: 6px solid var(--brand-primary);
        }}
        .swiss-deck-body .slide-section.theme-accent {{
            background: var(--brand-background);
            color: var(--brand-text-primary);
            border-top: 4px solid var(--brand-secondary);
        }}
        .slide-frame {{
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            width: 100%;
            height: 100%;
            min-height: 0;
            max-width: none;
            padding: 44px 64px 36px;
            margin: 0;
            overflow: hidden;
        }}
        .slide-topbar {{
            flex: none;
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            padding-bottom: 18px;
            border-bottom: 1px solid #D5DAE0;
        }}
        .logo {{
            display: flex;
            align-items: center;
            gap: 14px;
        }}
        .logo.logo-svg svg {{
            height: 44px;
            width: auto;
            display: block;
        }}
        .logo .mark {{
            width: 34px;
            height: 34px;
            background: var(--brand-primary);
            flex: none;
        }}
        .logo .name {{
            font-family: var(--brand-font-heading);
            font-weight: 700;
            font-size: 14.5pt;
            letter-spacing: -0.01em;
            color: var(--brand-text-primary);
            line-height: 1.15;
        }}
        .logo .name small {{
            display: block;
            font-family: var(--brand-font-body);
            font-weight: 400;
            font-size: 8.5pt;
            color: var(--brand-text-secondary);
            letter-spacing: 0.02em;
            margin-top: 2px;
        }}
        .specimen-meta {{
            font-family: var(--brand-font-heading);
            font-size: 7.5pt;
            letter-spacing: 0.12em;
            text-transform: uppercase;
            color: var(--brand-text-secondary);
            padding-top: 4px;
        }}
        .slide-content {{
            flex: 1;
            min-height: 0;
            display: flex;
            flex-direction: column;
            justify-content: center;
            padding: 18px 0;
            overflow: hidden;
        }}
        .slide-content-inner {{
            width: 100%;
            transform-origin: top left;
        }}
        .kicker-label {{
            font-family: var(--brand-font-heading);
            font-size: 8pt;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.12em;
            color: var(--brand-text-secondary);
            margin-bottom: 10px;
        }}
        h1.hero-headline {{
            font-family: var(--brand-font-heading);
            font-size: var(--brand-slide-h1, 2.65rem);
            line-height: 1.1;
            letter-spacing: -0.015em;
            margin-bottom: 12px;
            font-weight: 700;
            color: var(--brand-primary);
        }}
        h2.slide-headline {{
            font-family: var(--brand-font-heading);
            font-size: var(--brand-slide-h2, 1.95rem);
            line-height: 1.15;
            letter-spacing: -0.01em;
            margin-bottom: 10px;
            font-weight: 700;
            color: var(--brand-primary);
        }}
        .slide-subheadline {{
            font-family: var(--brand-font-body);
            font-size: 1.12rem;
            color: var(--brand-text-primary);
            margin-bottom: 22px;
            max-width: 780px;
            line-height: 1.5;
        }}
        .slide-bullets {{
            list-style: none;
            display: grid;
            border-top: 1px solid #D5DAE0;
            margin-top: 14px;
            font-size: var(--brand-slide-body, 1.05rem);
        }}
        .slide-bullets li {{
            display: grid;
            grid-template-columns: 36px 1fr;
            gap: 12px;
            align-items: baseline;
            padding: 10px 0;
            border-bottom: 1px solid #D5DAE0;
            line-height: 1.45;
            color: var(--brand-text-primary);
        }}
        .slide-bullets li .row-index {{
            font-family: var(--brand-font-mono);
            font-size: 0.82rem;
            color: var(--brand-text-secondary);
            font-variant-numeric: tabular-nums;
        }}
        .layout-hero-split, .layout-split-feature {{
            display: grid;
            grid-template-columns: 1.05fr 0.95fr;
            gap: 44px;
            align-items: center;
        }}
        .card-grid {{
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 24px;
            margin-top: 18px;
        }}
        .brand-card {{
            background: var(--brand-background);
            color: var(--brand-text-primary);
            padding: 20px 22px;
            border: 1px solid #D5DAE0;
            border-top: 2.5px solid var(--brand-primary);
            border-radius: var(--brand-border-radius);
        }}
        .card-metric {{
            font-family: var(--brand-font-heading);
            font-size: 1.65rem;
            font-weight: 700;
            color: var(--brand-primary);
            margin-bottom: 6px;
            font-variant-numeric: tabular-nums;
        }}
        .card-title {{
            font-family: var(--brand-font-heading);
            font-size: 1.05rem;
            font-weight: 700;
            margin-bottom: 6px;
            color: var(--brand-text-primary);
        }}
        .card-body {{
            font-family: var(--brand-font-body);
            font-size: 0.96rem;
            line-height: 1.5;
            color: var(--brand-text-primary);
        }}
        .grid-summary-line {{
            margin-top: 16px;
            padding-top: 10px;
            border-top: 1px solid #D5DAE0;
            font-size: 0.9rem;
            color: var(--brand-text-secondary);
        }}
        .visual-frame {{
            border-radius: var(--brand-border-radius);
            border: 1px solid #D5DAE0;
            background: var(--brand-background);
            color: var(--brand-text-primary);
            padding: 8px;
            display: flex;
            flex-direction: column;
            justify-content: center;
            align-items: center;
        }}
        .svg-canvas {{
            width: 100%;
        }}
        .svg-canvas svg {{
            width: 100%;
            height: auto;
            max-height: min(360px, calc(var(--slide-height, {page_h}px) * 0.44));
            display: block;
        }}
        .slide-image {{
            max-width: 100%;
            max-height: min(360px, calc(var(--slide-height, {page_h}px) * 0.44));
            object-fit: contain;
        }}
        .layout-quote-spotlight {{
            max-width: 880px;
            padding: 8px 0 8px 28px;
            border-left: 3px solid var(--brand-primary);
        }}
        .quote-headline {{
            font-family: var(--brand-font-body);
            font-size: 1.6rem;
            line-height: 1.42;
            margin: 8px 0 16px;
            color: var(--brand-text-primary);
        }}
        .quote-attribution {{
            display: flex;
            flex-direction: column;
            gap: 2px;
            margin-top: 16px;
            font-family: var(--brand-font-heading);
            font-size: 0.95rem;
            color: var(--brand-text-primary);
        }}
        .quote-attribution span {{
            font-family: var(--brand-font-body);
            color: var(--brand-text-secondary);
            font-size: 0.88rem;
        }}
        .brand-table {{
            width: 100%;
            border-collapse: collapse;
            margin-top: 14px;
            background: var(--brand-background);
            color: var(--brand-text-primary);
            font-size: 0.96rem;
        }}
        .brand-table th {{
            background: var(--brand-primary);
            color: #FFFFFF;
            font-family: var(--brand-font-heading);
            font-weight: 700;
            text-align: left;
            padding: 10px 14px;
        }}
        .brand-table td {{
            padding: 11px 14px;
            text-align: left;
            border-bottom: 1px solid #D5DAE0;
            vertical-align: top;
        }}
        .col-pos {{
            font-family: var(--brand-font-mono);
            color: var(--brand-text-secondary);
            font-variant-numeric: tabular-nums;
        }}
        .col-dim {{
            font-family: var(--brand-font-heading);
            font-weight: 700;
            color: var(--brand-text-primary);
        }}
        .col-brand {{
            font-weight: 600;
            color: var(--brand-text-primary);
            background: var(--brand-surface);
        }}
        .col-status-quo {{
            color: var(--brand-text-secondary);
        }}
        .note-callout {{
            background: var(--brand-accent);
            color: var(--brand-text-primary);
            padding: 12px 16px;
            margin-top: 22px;
            font-family: var(--brand-font-body);
            font-size: 0.96rem;
            border-radius: var(--brand-border-radius);
        }}
        .note-callout strong {{
            font-family: var(--brand-font-heading);
        }}
        .note-callout a {{
            color: var(--brand-text-primary);
            font-family: var(--brand-font-mono);
            text-decoration: underline;
        }}
        .slide-footer {{
            flex: none;
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding-top: 12px;
            border-top: 1px solid #D5DAE0;
            font-size: 8pt;
            color: var(--brand-text-secondary);
        }}
        .slide-counter {{
            font-family: var(--brand-font-mono);
            font-variant-numeric: tabular-nums;
        }}
        aside.notes {{
            display: none;
        }}
        @page {{
            size: {page_w}px {page_h}px;
            margin: 0;
        }}
        @media print {{
            body {{
                background: #FFFFFF;
            }}
            .deck-toolbar {{
                display: none !important;
            }}
            .slides-container {{
                padding: 0;
                gap: 0;
                max-width: none;
            }}
            .slide-section {{
                page-break-after: always;
                break-after: page;
                page-break-inside: avoid;
                break-inside: avoid;
                border-radius: 0 !important;
                box-shadow: none !important;
                width: var(--slide-width, {page_w}px) !important;
                height: var(--slide-height, {page_h}px) !important;
                max-width: none !important;
                aspect-ratio: var(--slide-aspect-ratio, {page_w} / {page_h}) !important;
            }}
            .slide-section:last-child {{
                page-break-after: auto;
                break-after: auto;
            }}
            .ed-stage,
            .swiss-stage {{
                transform: none !important;
            }}
            .ed-white-card, .ed-logo-tile, .ed-product-card, .ed-duo-card {{
                box-shadow: 0 2px 0 rgba(37, 37, 37, 0.03) !important;
                border: 1px solid rgba(37, 37, 37, 0.055) !important;
            }}
        }}
    </style>
</head>
<body class="{body_class}">
    <div class="deck-toolbar">
        <span>{_esc(brand.identity.name)} (<span id="slideCounterLabel">1 / {total}</span>)</span>
        <span class="deck-size-badge" title="Canonical locked slide dimensions">{aspect_label} · {page_w}×{page_h}</span>
        <button onclick="prevSlide()">← Prev</button>
        <button onclick="nextSlide()">Next →</button>
        <button class="accent-btn" onclick="togglePresentationMode()">Present (F)</button>
    </div>
    <div
        class="slides-container"
        id="slidesContainer"
        data-canonical-width="{page_w}"
        data-canonical-height="{page_h}"
        data-slide-aspect="{aspect_label}"
        data-slide-count="{total}"
    >
{slides_joined}
    </div>
    <script>
        const STAGE_WIDTH = {page_w};
        const STAGE_HEIGHT = {page_h};
        let currentSlide = 0;
        const slides = Array.from(document.querySelectorAll('.slide-section'));
        const counterLabel = document.getElementById('slideCounterLabel');

        function fitSlideContent() {{
            slides.forEach((slide) => {{
                const swissContent = slide.querySelector('.slide-content');
                const swissInner = slide.querySelector('.slide-content-inner');
                if (swissContent && swissInner) {{
                    swissInner.style.transform = '';
                    swissInner.style.width = '100%';
                    const availH = swissContent.clientHeight;
                    const naturalH = swissInner.scrollHeight;
                    if (availH > 0 && naturalH > availH + 2) {{
                        const fit = Math.max(0.76, availH / naturalH);
                        swissInner.style.width = (100 / fit) + '%';
                        swissInner.style.transform = 'scale(' + fit + ')';
                        slide.dataset.overflowFitted = 'true';
                    }} else {{
                        slide.dataset.overflowFitted = 'false';
                    }}
                    return;
                }}
                const edInner = slide.querySelector('.ed-inner');
                if (edInner) {{
                    edInner.style.transform = '';
                    edInner.style.width = '100%';
                    edInner.style.height = '100%';
                    const naturalH = edInner.scrollHeight;
                    if (naturalH > STAGE_HEIGHT + 2) {{
                        const fit = Math.max(0.80, STAGE_HEIGHT / naturalH);
                        edInner.style.transformOrigin = 'top left';
                        edInner.style.width = (100 / fit) + '%';
                        edInner.style.height = (100 / fit) + '%';
                        edInner.style.transform = 'scale(' + fit + ')';
                        slide.dataset.overflowFitted = 'true';
                    }} else {{
                        slide.dataset.overflowFitted = 'false';
                    }}
                }}
            }});
        }}

        function scaleAllSlides() {{
            const isPresenting = document.body.classList.contains('presentation-mode');
            slides.forEach((slide) => {{
                const w = slide.clientWidth;
                const h = slide.clientHeight;
                if (w > 0) {{
                    if (!isPresenting) {{
                        const expectedH = w * (STAGE_HEIGHT / STAGE_WIDTH);
                        if (Math.abs(h - expectedH) > 1.5) {{
                            slide.style.height = expectedH.toFixed(2) + 'px';
                        }} else {{
                            slide.style.height = '';
                        }}
                    }} else {{
                        slide.style.height = '';
                    }}
                    const effectiveH = slide.clientHeight || (w * STAGE_HEIGHT / STAGE_WIDTH);
                    const scale = Math.min(w / STAGE_WIDTH, effectiveH / STAGE_HEIGHT);
                    slide.style.setProperty('--slide-scale', String(scale));
                }}
            }});
            fitSlideContent();
        }}

        function scaleEditorialSlides() {{
            scaleAllSlides();
        }}

        window.__markedownSlideGeometry = function () {{
            const metrics = slides.map((s) => {{
                const rect = s.getBoundingClientRect();
                return {{
                    id: s.dataset.slideId || s.id,
                    width: Math.round(rect.width * 100) / 100,
                    height: Math.round(rect.height * 100) / 100,
                    declaredWidth: Number(s.dataset.slideWidth || STAGE_WIDTH),
                    declaredHeight: Number(s.dataset.slideHeight || STAGE_HEIGHT),
                    overflowFitted: s.dataset.overflowFitted === 'true',
                }};
            }});
            const visible = metrics.filter((m) => m.width > 0 && m.height > 0);
            const uniform = visible.every(
                (m) =>
                    Math.abs(m.width - visible[0].width) <= 1.5 &&
                    Math.abs(m.height - visible[0].height) <= 1.5
            );
            return {{
                canonicalWidth: STAGE_WIDTH,
                canonicalHeight: STAGE_HEIGHT,
                uniform,
                slides: metrics,
            }};
        }};

        function updateActiveSlide() {{
            slides.forEach((s, idx) => {{
                s.classList.toggle('active-slide', idx === currentSlide);
            }});
            if (counterLabel) {{
                counterLabel.textContent = (currentSlide + 1) + ' / ' + slides.length;
            }}
            if (!document.body.classList.contains('presentation-mode') && slides[currentSlide]) {{
                slides[currentSlide].scrollIntoView({{ behavior: 'smooth', block: 'center' }});
            }}
            scaleAllSlides();
        }}

        function nextSlide() {{
            currentSlide = (currentSlide + 1) % slides.length;
            updateActiveSlide();
        }}

        function prevSlide() {{
            currentSlide = (currentSlide - 1 + slides.length) % slides.length;
            updateActiveSlide();
        }}

        function togglePresentationMode() {{
            document.body.classList.toggle('presentation-mode');
            updateActiveSlide();
            requestAnimationFrame(scaleAllSlides);
        }}

        document.addEventListener('keydown', (e) => {{
            if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {{
                e.preventDefault();
                nextSlide();
            }} else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {{
                e.preventDefault();
                prevSlide();
            }} else if (e.key.toLowerCase() === 'f') {{
                togglePresentationMode();
            }}
        }});

        if (slides.length > 0) {{
            slides[0].classList.add('active-slide');
        }}
        scaleAllSlides();
        window.addEventListener('resize', scaleAllSlides);
        if (document.fonts && document.fonts.ready) {{
            document.fonts.ready.then(scaleAllSlides);
        }}
        if (typeof ResizeObserver !== 'undefined') {{
            const ro = new ResizeObserver(scaleAllSlides);
            slides.forEach((s) => ro.observe(s));
        }}
    </script>
</body>
</html>
"""


def save_rendered_artifacts(
    deck: SlideDeck,
    brand: BrandMaster,
    output_dir: str | Path | None = None,
) -> dict[str, str]:
    """Render and write both `deck.html` and `deck.json` to `outputs/<deck_id>/` and `outputs/latest_deck.*`."""
    base_dir = Path(output_dir) if output_dir else DEFAULT_OUTPUT_DIR
    if not base_dir.is_absolute():
        base_dir = PROJECT_ROOT / base_dir

    safe_deck_id = validate_safe_slug(deck.deck_id, "deck_id")
    deck_dir = resolve_contained_path(base_dir, safe_deck_id)
    deck_dir.mkdir(parents=True, exist_ok=True)

    page_w, page_h = resolve_canonical_slide_dimensions(brand)
    aspect_label = format_slide_aspect_label(page_w, page_h)
    html_content = render_deck_to_html(deck, brand)
    json_content = json.dumps(deck.model_dump(mode="json"), indent=2)

    html_path = deck_dir / "deck.html"
    json_path = deck_dir / "deck.json"
    html_path.write_text(html_content, encoding="utf-8")
    json_path.write_text(json_content + "\n", encoding="utf-8")

    latest_html = base_dir / "latest_deck.html"
    latest_json = base_dir / "latest_deck.json"
    latest_html.write_text(html_content, encoding="utf-8")
    latest_json.write_text(json_content + "\n", encoding="utf-8")

    return {
        "deck_id": deck.deck_id,
        "html_path": str(html_path),
        "json_path": str(json_path),
        "latest_html_path": str(latest_html),
        "latest_json_path": str(latest_json),
        "slide_width_px": str(page_w),
        "slide_height_px": str(page_h),
        "slide_aspect_ratio": aspect_label,
    }
