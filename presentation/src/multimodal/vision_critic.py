"""Phase 2 — Edition B: Multimodal Vision Critic (`gemini-4-neon` Vision + Generalized Artifact Linter).

Inspects rendered slide snapshots, SVG/PNG/JPEG/WEBP canvas exports, Merch mockups, Motion frames, or
`Slide` ASTs paired with visual frames alongside `master_brand.json`, `DESIGN.md`, and Sebastian's
CIEDE2000 rule engine to catch visual bugs that text-only critics miss:
1. Low contrast text over images or clashing foreground/background surfaces (using true `pick_dark_surface`)
2. Overflowing headlines, dense text blocks, or clipped card copy
3. Awkward, missing, or low-contrast logo placement (e.g. dark logo on dark background)
4. Off-brand colors, onboarding-rejected (`avoid`) hex tokens/fonts, gradients, hardcoded dark slate,
   or cross-brand leakage inside SVG or raster visuals
5. Real multimodal Gemini Vision calls (`types.Part.from_bytes`) whenever raster imagery is present
"""

from __future__ import annotations

import base64
import binascii
import html
import logging
import os
import re
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import (
    MODEL_FALLBACKS,
    generate_structured,
    is_gemini_configured,
)
from src.design_tools.brand_context import (
    BrandDesignContext,
    best_contrast_text,
    build_brand_design_context,
    load_multimodal_asset_bytes,
    pick_dark_surface,
    resolve_local_asset_path,
)
from src.design_tools.consistency_tools import contrast_ratio
from src.design_tools.design_md import (
    lint_svg_against_design_md,
    sanitize_svg_tokens,
)
from src.design_tools.rasterizer import rasterize_svg_to_png
from src.design_tools.sebastian_tokens import evaluate_sebastian_rules
from src.models.brand import BrandMaster
from src.models.presentation import Slide
from src.multimodal.model_registry import (
    GEMINI_4_NEON_MODEL,
    ThinkingLevel,
)
from src.security import (
    resolve_contained_path,
    resolve_safe_asset_path,
    validate_safe_slug,
)


def _ensure_brand_logos(brand: BrandMaster) -> None:
    """Lazy-import `ensure_brand_logo_assets` to avoid circular imports with `src.agents`."""
    from src.agents.nodes.visual_editor import ensure_brand_logo_assets

    ensure_brand_logo_assets(brand)

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs")
DEFAULT_VISION_SNAPSHOTS_DIR = DEFAULT_OUTPUT_DIR / "vision_snapshots"

HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
FONT_FAMILY_ATTR_RE = re.compile(r'font-family=["\']([^"\']+)["\']', re.IGNORECASE)
RECT_FILL_RE = re.compile(r'<rect[^>]*\bfill=["\'](#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))["\']', re.IGNORECASE)
TEXT_FILL_RE = re.compile(r'<text[^>]*\bfill=["\'](#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))["\']', re.IGNORECASE)

VisionIssueCategory = Literal[
    "low_contrast_over_image",
    "headline_overflow",
    "logo_placement",
    "off_brand_visual_color",
    "layout_crowding",
    "ai_slop_violation",
    "typography_violation",
    "cross_brand_leakage",
]


class VisionCritiqueIssue(BaseModel):
    """Single multimodal visual defect detected by Gemini Vision + deterministic inspection."""

    category: VisionIssueCategory
    severity: Literal["error", "warning"] = "error"
    region: str = Field(
        default="canvas",
        description="Visual region on the slide/artifact (e.g. 'header', 'hero_image_overlay', 'logo_zone', 'visual_frame')",
    )
    description: str
    remediation: str
    suggested_token_or_value: str | None = None


class VisionCritiqueReport(BaseModel):
    """Structured multimodal evaluation returned by `critique_slide_visual_multimodal` and `critique_visual_artifact`."""

    brand_id: str
    slide_id: str
    model: str = GEMINI_4_NEON_MODEL
    thinking_level: ThinkingLevel = "high"
    mode: Literal["gemini_multimodal_live", "deterministic_vision_inspector"] = (
        "deterministic_vision_inspector"
    )
    passed: bool
    visual_score: int = Field(ge=0, le=100)
    contrast_ratio_measured: float
    headline_pixel_width_estimate: int
    logo_status: str
    snapshot_path: str
    snapshot_url: str
    summary: str
    issues: list[VisionCritiqueIssue] = Field(default_factory=list)


def _first_safe_font(font_stack: str, fallback: str = "Inter") -> str:
    for item in font_stack.split(","):
        cleaned = item.strip().strip("'\"")
        if cleaned:
            return cleaned
    return fallback


def _sanitize_inline_svg_for_brand(brand: BrandMaster, ctx: BrandDesignContext, raw_svg: str) -> str:
    cleaned = sanitize_svg_tokens(brand, raw_svg)
    safe_heading = _first_safe_font(ctx.heading_font_stack, "Inter")
    for bad_font in ctx.avoid_fonts:
        cleaned = re.sub(rf"\b{re.escape(bad_font)}\b", safe_heading, cleaned, flags=re.IGNORECASE)
    return cleaned.strip()


def _resolve_slide_surface_and_ink(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    theme_variant: str,
    background_override: str | None = None,
    foreground_override: str | None = None,
) -> tuple[str, str, bool]:
    """Resolve authentic slide background & contrast-safe ink using `pick_dark_surface` and `best_contrast_text`."""
    c = brand.visuals.colors
    if background_override:
        bg_hex = background_override
    elif theme_variant == "dark":
        bg_hex = pick_dark_surface(brand)
    elif theme_variant == "accent":
        if ctx.is_editorial_modern:
            bg_hex = ctx.canvas_hex
        elif contrast_ratio(best_contrast_text(c.secondary, brand), c.secondary) >= 4.5:
            bg_hex = c.secondary
        else:
            bg_hex = pick_dark_surface(brand)
    else:
        bg_hex = ctx.canvas_hex if ctx.is_editorial_modern else c.background

    if foreground_override:
        fg_hex = foreground_override
    else:
        fg_hex = best_contrast_text(bg_hex, brand)

    # Determine whether the effective surface is dark (needs inverted dark-surface logo)
    is_dark_bg = contrast_ratio("#FFFFFF", bg_hex) > contrast_ratio(c.text_primary, bg_hex)
    return bg_hex, fg_hex, is_dark_bg


def _extract_inline_logo_svg_element(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    logo_ref: str | None,
    fg_hex: str,
) -> str:
    """Embed a real local brand SVG logo lockup cleanly inside the 1280x720 snapshot, or render a flat badge fallback."""
    resolved = resolve_local_asset_path(logo_ref)
    if resolved and resolved.suffix.lower() == ".svg":
        try:
            raw = _sanitize_inline_svg_for_brand(brand, ctx, resolved.read_text(encoding="utf-8"))
            vb_match = re.search(r'viewBox=["\']([^"\']+)["\']', raw)
            view_box = vb_match.group(1) if vb_match else "0 0 180 40"
            inner_match = re.search(r"<svg[^>]*>(.*)</svg>", raw, flags=re.DOTALL | re.IGNORECASE)
            if inner_match:
                inner = inner_match.group(1).strip()
                return (
                    f'<svg x="0" y="0" width="184" height="42" viewBox="{html.escape(view_box)}" '
                    f'preserveAspectRatio="xMaxYMid meet">{inner}</svg>'
                )
        except (OSError, ValueError) as exc:
            logger.debug("Falling back to flat logo badge for %s: %s", logo_ref, exc)

    rx = "10" if ctx.is_editorial_modern else "0"
    heading_font = html.escape(ctx.heading_font_stack)
    return (
        f'<rect width="184" height="42" rx="{rx}" fill="none" stroke="{html.escape(ctx.border_hex)}" stroke-width="1.5" />'
        f'<text x="92" y="26" font-family="{heading_font}" font-size="14" font-weight="700" '
        f'fill="{html.escape(fg_hex)}" text-anchor="middle">{html.escape(brand.identity.name[:18])}</text>'
    )


def _decode_base64_raster(image_base64: str | None) -> tuple[bytes, str] | None:
    """Decode base64 raster bytes and sniff PNG/JPEG/WEBP MIME type safely."""
    if not image_base64:
        return None
    raw_b64 = image_base64.strip()
    explicit_mime: str | None = None
    if raw_b64.startswith("data:") and "," in raw_b64:
        header, raw_b64 = raw_b64.split(",", 1)
        m = re.match(r"data:(image/[a-zA-Z0-9.+-]+)", header)
        if m:
            explicit_mime = m.group(1).lower()
    try:
        decoded = base64.b64decode(raw_b64, validate=False)
    except (binascii.Error, ValueError):
        return None
    if len(decoded) < 12:
        return None
    if decoded[:8] == b"\x89PNG\r\n\x1a\n":
        return decoded, "image/png"
    if decoded[:3] == b"\xff\xd8\xff":
        return decoded, "image/jpeg"
    if decoded[:4] == b"RIFF" and decoded[8:12] == b"WEBP":
        return decoded, "image/webp"
    if explicit_mime in {"image/png", "image/jpeg", "image/webp"}:
        return decoded, explicit_mime
    return None


def _run_live_gemini_vision_call(
    active_model: str,
    system_prompt: str,
    user_prompt: str,
    raster_data: tuple[bytes, str] | None = None,
) -> VisionCritiqueReport | None:
    """Invoke Gemini multimodal Vision with `types.Part.from_bytes` when raster bytes exist, with safe structured fallback."""
    if not is_gemini_configured():
        return None

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    candidates = MODEL_FALLBACKS.get(active_model, [active_model])

    if raster_data is not None:
        img_bytes, mime_type = raster_data
        try:
            from google import genai  # type: ignore
            from google.genai import types  # type: ignore

            client = genai.Client(
                api_key=api_key,
                http_options=types.HttpOptions(timeout=60000),
            )
            prompt_text = f"{system_prompt}\n\n{user_prompt}"
            img_part = types.Part.from_bytes(data=img_bytes, mime_type=mime_type)
            for candidate in candidates:
                try:
                    response = client.models.generate_content(
                        model=candidate,
                        contents=[prompt_text, img_part],
                        config=types.GenerateContentConfig(
                            response_mime_type="application/json",
                            response_schema=VisionCritiqueReport,
                            temperature=0.1,
                        ),
                    )
                    if response and response.text:
                        return VisionCritiqueReport.model_validate_json(response.text)
                except Exception as exc:  # noqa: BLE001
                    logger.debug("Multimodal Gemini vision call failed for %s: %s", candidate, exc)
                    continue
        except Exception as exc:  # noqa: BLE001
            logger.debug("Falling back from google.genai multimodal client to structured call: %s", exc)

    return generate_structured(
        model_name=active_model,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=VisionCritiqueReport,
        temperature=0.1,
    )


def _map_design_md_issue_to_vision(
    issue_code: str,
    severity: Literal["error", "warning"],
    region: str,
    message: str,
    remediation: str,
    suggested_value: str | None = None,
) -> VisionCritiqueIssue:
    """Map `lint_svg_against_design_md` issue codes into structured `VisionCritiqueIssue` records."""
    if issue_code in {"AI_SLOP_GRADIENT", "DEBUG_PLACEHOLDER_LEAKAGE", "MALFORMED_SVG_XML", "INVALID_SVG_ROOT"}:
        cat: VisionIssueCategory = "ai_slop_violation"
    elif issue_code == "SVG_REJECTED_FONT":
        cat = "typography_violation"
    elif issue_code == "CROSS_BRAND_LEAKAGE":
        cat = "cross_brand_leakage"
    else:
        cat = "off_brand_visual_color"

    return VisionCritiqueIssue(
        category=cat,
        severity=severity,
        region=region,
        description=f"[{issue_code}] {message}",
        remediation=remediation,
        suggested_token_or_value=suggested_value,
    )


def _merge_svg_lint_findings(
    brand: BrandMaster,
    svg_text: str,
    artifact_label: str,
    issues: list[VisionCritiqueIssue],
    region: str = "visual_frame",
) -> None:
    """Run `lint_svg_against_design_md` on an SVG string and merge unique findings into `issues`."""
    lint_report = lint_svg_against_design_md(
        brand=brand,
        svg_content=svg_text,
        artifact_label=artifact_label,
    )
    existing_descs = {i.description.lower() for i in issues}
    c = brand.visuals.colors
    for item in lint_report.issues:
        suggested = (
            c.primary
            if item.code in {"SVG_REJECTED_COLOR", "AI_SLOP_HARDCODED_SLATE"}
            else (brand.visuals.typography.heading_font if item.code == "SVG_REJECTED_FONT" else None)
        )
        mapped = _map_design_md_issue_to_vision(
            issue_code=item.code,
            severity=item.severity,
            region=region,
            message=item.message,
            remediation=item.remediation,
            suggested_value=suggested,
        )
        if mapped.description.lower() not in existing_descs:
            issues.append(mapped)
            existing_descs.add(mapped.description.lower())


def render_slide_canvas_snapshot(
    brand: BrandMaster,
    slide: Slide,
    foreground_override: str | None = None,
    background_override: str | None = None,
    logo_override: str | None = None,
) -> Path:
    """Render a 1280x720 `style_archetype`-aware SVG snapshot of a slide with embedded brand SVG logo lockup."""
    DEFAULT_VISION_SNAPSHOTS_DIR.mkdir(parents=True, exist_ok=True)
    _ensure_brand_logos(brand)
    ctx = build_brand_design_context(brand)
    c = brand.visuals.colors

    bg_hex, fg_hex, is_dark_bg = _resolve_slide_surface_and_ink(
        brand=brand,
        ctx=ctx,
        theme_variant=slide.theme_variant,
        background_override=background_override,
        foreground_override=foreground_override,
    )

    logo_used = logo_override
    if logo_used is None:
        logo_used = (
            brand.visuals.assets.logo_dark if is_dark_bg else brand.visuals.assets.logo_light
        ) or f"{brand.identity.name}-logo"

    logo_markup = _extract_inline_logo_svg_element(brand, ctx, logo_used, fg_hex)

    is_editorial = ctx.is_editorial_modern
    radius_match = re.search(r"(\d+)", ctx.border_radius or "0")
    frame_rx = radius_match.group(1) if (is_editorial and radius_match and int(radius_match.group(1)) > 0) else ("18" if is_editorial else "0")

    heading_stack = html.escape(ctx.heading_font_stack)
    body_stack = html.escape(ctx.body_font_stack)
    sub_stack = html.escape(ctx.editorial_font_stack if is_editorial else ctx.body_font_stack)

    # Frame & surface styling by archetype (zero gradients, zero hardcoded #0F172A, zero avoided tokens)
    if is_editorial:
        card_fill = c.surface if not is_dark_bg else bg_hex
        card_stroke = ctx.border_hex if not is_dark_bg else fg_hex
        card_stroke_opacity = "0.85" if not is_dark_bg else "0.2"
        frame_markup = (
            f'<rect x="48" y="40" width="1184" height="640" rx="{frame_rx}" '
            f'fill="{html.escape(card_fill)}" stroke="{html.escape(card_stroke)}" '
            f'stroke-width="1.5" stroke-opacity="{card_stroke_opacity}" />'
        )
        accent_bar = (
            f'<rect x="96" y="106" width="56" height="4" rx="2" fill="{html.escape(c.primary if not is_dark_bg else c.accent)}" />'
        )
    else:
        frame_stroke = ctx.border_hex if not is_dark_bg else fg_hex
        frame_stroke_opacity = "1" if not is_dark_bg else "0.25"
        frame_markup = (
            f'<rect x="48" y="40" width="1184" height="640" rx="0" fill="none" '
            f'stroke="{html.escape(frame_stroke)}" stroke-width="1.5" stroke-opacity="{frame_stroke_opacity}" />'
        )
        top_rule_color = c.primary if not is_dark_bg else c.accent
        accent_bar = (
            f'<rect x="48" y="40" width="1184" height="5" fill="{html.escape(top_rule_color)}" />'
        )

    bullets_svg = "\n".join(
        f'    <text x="96" y="{318 + idx * 48}" font-family="{body_stack}" font-size="22" '
        f'fill="{html.escape(fg_hex)}">• {html.escape(b[:95])}</text>'
        for idx, b in enumerate(slide.body_blocks[:6])
    )

    svg_doc = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720" data-slide-id="{html.escape(slide.slide_id)}" data-theme="{html.escape(slide.theme_variant)}" data-archetype="{html.escape(ctx.style_archetype)}">
  <rect width="1280" height="720" fill="{html.escape(bg_hex)}" />
  {frame_markup}
  {accent_bar}
  <!-- Top-right Brand Logo Lockup -->
  <g id="logo-zone" transform="translate(1012, 62)" data-logo="{html.escape(logo_used)}">
    {logo_markup}
  </g>
  <!-- Headline & Subheadline Zone -->
  <text id="headline-zone" x="96" y="168" font-family="{heading_stack}" font-size="46" font-weight="700" fill="{html.escape(fg_hex)}">{html.escape(slide.headline)}</text>
  <text id="subheadline-zone" x="96" y="224" font-family="{sub_stack}" font-size="24" fill="{html.escape(fg_hex)}" opacity="0.86">{html.escape(slide.subheadline)}</text>
  <!-- Body Content Zone -->
  <g id="body-zone">
{bullets_svg}
  </g>
</svg>
"""
    # Sanitize clean slides automatically (preserve explicit overrides so defective-slide tests trigger accurately)
    if not foreground_override and not background_override:
        svg_doc = _sanitize_inline_svg_for_brand(brand, ctx, svg_doc) + "\n"

    safe_brand_id = validate_safe_slug(brand.brand_id, "brand_id")
    safe_slide_id = validate_safe_slug(slide.slide_id, "slide_id")
    out_path = resolve_contained_path(
        DEFAULT_VISION_SNAPSHOTS_DIR, f"snapshot-{safe_brand_id}-{safe_slide_id}.svg"
    )
    out_path.write_text(svg_doc, encoding="utf-8")
    return out_path


def critique_slide_visual_multimodal(
    brand: BrandMaster,
    slide: Slide,
    image_path_or_url: str | None = None,
    image_base64: str | None = None,
    foreground_hex_override: str | None = None,
    background_hex_override: str | None = None,
    logo_variant_override: str | None = None,
    model_override: str | None = None,
    thinking_level: ThinkingLevel = "high",
) -> VisionCritiqueReport:
    """Run Edition B Multimodal Vision Critic (`gemini-4-neon` Vision + `DESIGN.md` & SVG deterministic checks)."""
    active_model = model_override or GEMINI_4_NEON_MODEL
    _ensure_brand_logos(brand)
    ctx = build_brand_design_context(brand)

    snapshot_path = render_slide_canvas_snapshot(
        brand=brand,
        slide=slide,
        foreground_override=foreground_hex_override,
        background_override=background_hex_override,
        logo_override=logo_variant_override,
    )

    c = brand.visuals.colors
    bg_hex, fg_hex, is_dark_bg = _resolve_slide_surface_and_ink(
        brand=brand,
        ctx=ctx,
        theme_variant=slide.theme_variant,
        background_override=background_hex_override,
        foreground_override=foreground_hex_override,
    )

    issues: list[VisionCritiqueIssue] = []

    # 1. Check contrast ratio of text over slide/image surface
    measured_cr = contrast_ratio(fg_hex, bg_hex)
    if measured_cr < 4.5:
        remediated_fg = best_contrast_text(bg_hex, brand, min_ratio=4.5)
        issues.append(
            VisionCritiqueIssue(
                category="low_contrast_over_image",
                severity="error",
                region="hero_image_overlay",
                description=(
                    f"Low contrast text over surface/image: foreground `{fg_hex}` on `{bg_hex}` "
                    f"measures only {measured_cr}:1 (WCAG 2.1 AA requires ≥4.5:1)."
                ),
                remediation=(
                    f"Switch text overlay color to `{remediated_fg}` or place a brand dark surface "
                    f"`{ctx.dark_surface_hex}` scrim behind the headline."
                ),
                suggested_token_or_value=remediated_fg,
            )
        )

    # 2. Check headline pixel width / bounding-box overflow on 1280px canvas
    char_count = len(slide.headline.strip())
    word_count = len(slide.headline.split())
    estimated_px_width = char_count * 25
    if estimated_px_width > 1650 or word_count > 12 or char_count > 75:
        issues.append(
            VisionCritiqueIssue(
                category="headline_overflow",
                severity="error",
                region="header",
                description=(
                    f"Headline overflows safe 2-line bounding box on 1280x720 canvas "
                    f"({word_count} words, {char_count} chars, ~{estimated_px_width}px estimated width)."
                ),
                remediation="Shorten headline to ≤12 words (≤68 characters) so it fits cleanly within 2 lines.",
                suggested_token_or_value=" ".join(slide.headline.split()[:10]),
            )
        )

    # 3. Check logo placement & theme polarity mismatch
    active_logo = logo_variant_override
    if active_logo is None:
        active_logo = (
            brand.visuals.assets.logo_dark if is_dark_bg else brand.visuals.assets.logo_light
        )
    logo_status = "optimal"
    if not active_logo:
        logo_status = "missing_logo_asset"
    elif is_dark_bg and "logo-light" in active_logo.lower() and brand.visuals.assets.logo_dark:
        logo_status = "polarity_mismatch"
        issues.append(
            VisionCritiqueIssue(
                category="logo_placement",
                severity="error",
                region="logo_zone",
                description=(
                    f"Logo polarity mismatch: light-background logo (`{active_logo}`) placed on "
                    f"a dark (`{bg_hex}`) slide surface."
                ),
                remediation=f"Use `visuals.assets.logo_dark` (`{brand.visuals.assets.logo_dark}`) on dark slides.",
                suggested_token_or_value=brand.visuals.assets.logo_dark,
            )
        )
    elif not is_dark_bg and "logo-dark" in active_logo.lower() and brand.visuals.assets.logo_light:
        logo_status = "polarity_mismatch"
        issues.append(
            VisionCritiqueIssue(
                category="logo_placement",
                severity="error",
                region="logo_zone",
                description=(
                    f"Logo polarity mismatch: dark-background logo (`{active_logo}`) placed on "
                    f"a light (`{bg_hex}`) slide surface."
                ),
                remediation=f"Use `visuals.assets.logo_light` (`{brand.visuals.assets.logo_light}`) on light slides.",
                suggested_token_or_value=brand.visuals.assets.logo_light,
            )
        )

    # 4. Inspect referenced local SVG asset safely within contained output/brand roots
    svg_asset_text = ""
    resolved_asset = resolve_safe_asset_path(image_path_or_url)

    if resolved_asset and resolved_asset.suffix.lower() == ".svg":
        try:
            svg_asset_text = resolved_asset.read_text(encoding="utf-8")
            _merge_svg_lint_findings(
                brand=brand,
                svg_text=svg_asset_text,
                artifact_label=resolved_asset.name,
                issues=issues,
                region="visual_frame",
            )
        except OSError as exc:
            logger.debug("Could not read referenced SVG asset %s: %s", resolved_asset, exc)

    # Check visual_prompt / URL text for onboarding-rejected colors (avoiding duplicates with SVG lint)
    prompt_blob = f"{slide.visual_prompt or ''} {image_path_or_url or ''}"
    already_flagged_hexes = {
        m.group(0).upper()
        for i in issues
        if i.category == "off_brand_visual_color"
        for m in HEX_RE.finditer(i.description)
    }
    if brand.onboarding and brand.onboarding.avoid.colors:
        for bad_hex in brand.onboarding.avoid.colors:
            norm_bad = bad_hex.strip().upper()
            if norm_bad in already_flagged_hexes:
                continue
            if re.search(rf"{re.escape(bad_hex)}\b", prompt_blob, re.IGNORECASE):
                issues.append(
                    VisionCritiqueIssue(
                        category="off_brand_visual_color",
                        severity="error",
                        region="visual_frame",
                        description=(
                            f"Visual asset or prompt contains onboarding-rejected color `{bad_hex}`."
                        ),
                        remediation=(
                            f"Restyle visual with Nano Banana 2 using confirmed primary `{c.primary}` "
                            f"and accent `{c.accent}`."
                        ),
                        suggested_token_or_value=c.primary,
                    )
                )

    # 5. Check vertical crowding (bullets + cards overflowing 720px height)
    if len(slide.body_blocks) > 4 or (len(slide.body_blocks) >= 4 and len(slide.cards) >= 3):
        issues.append(
            VisionCritiqueIssue(
                category="layout_crowding",
                severity="warning" if len(slide.body_blocks) <= 4 else "error",
                region="body_zone",
                description=(
                    f"Slide stacks {len(slide.body_blocks)} bullets and {len(slide.cards)} cards, "
                    f"crowding the lower third of the 1280x720 canvas."
                ),
                remediation="Limit slides to ≤4 bullets or use cards without redundant long bullet lists.",
            )
        )

    # 6. Optional live Gemini multimodal Vision call (using real raster bytes when provided + DESIGN.md)
    mode: Literal["gemini_multimodal_live", "deterministic_vision_inspector"] = (
        "deterministic_vision_inspector"
    )
    if is_gemini_configured():
        try:
            raster_data = load_multimodal_asset_bytes(image_path_or_url) or _decode_base64_raster(
                image_base64
            )
            system_prompt = (
                f"You are the Multimodal Brand Vision Critic powered by {active_model}. "
                f"Inspect the slide visual, snapshot, and metadata strictly against {brand.identity.name}'s "
                f"DESIGN.md ({ctx.style_archetype}) and FigmaEval UI quality criteria (G0 legibility, "
                f"F1 headline overflow/clipping, D3 overlap & alignment, D4 excessive empty space, "
                f"F2/F4 neutral tonal hierarchy & contrast, logo polarity errors, AI-slop gradients, "
                f"and rejected onboarding colors/fonts). Cite concrete observable region evidence."
            )
            user_prompt = (
                f"DESIGN.md Specification Excerpt:\n{ctx.design_md[:2400]}\n\n"
                f"Slide AST:\n{slide.model_dump_json(indent=2)}\n\n"
                f"Surface Analysis: bg={bg_hex}, fg={fg_hex}, measured_contrast={measured_cr}:1, "
                f"logo_status={logo_status}\n"
                f"Snapshot SVG:\n{snapshot_path.read_text(encoding='utf-8')[:2800]}"
            )
            live_report = _run_live_gemini_vision_call(
                active_model=active_model,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                raster_data=raster_data,
            )
            if live_report is not None:
                mode = "gemini_multimodal_live"
                existing_cats = {i.category for i in live_report.issues}
                for det_issue in issues:
                    if det_issue.category not in existing_cats:
                        live_report.issues.append(det_issue)
                issues = live_report.issues
        except Exception as exc:  # noqa: BLE001
            logger.debug("Live Gemini vision critic fell back to deterministic inspector: %s", exc)

    error_count = sum(1 for i in issues if i.severity == "error")
    warn_count = sum(1 for i in issues if i.severity == "warning")
    visual_score = max(35, 100 - error_count * 18 - warn_count * 7)
    passed = visual_score >= 85 and error_count == 0

    summary = (
        f"Slide '{slide.slide_id}' passed multimodal vision inspection ({visual_score}/100, contrast {measured_cr}:1)."
        if passed
        else f"Slide '{slide.slide_id}' flagged {len(issues)} visual issue(s) ({visual_score}/100, contrast {measured_cr}:1)."
    )

    return VisionCritiqueReport(
        brand_id=brand.brand_id,
        slide_id=slide.slide_id,
        model=active_model,
        thinking_level=thinking_level,
        mode=mode,
        passed=passed,
        visual_score=visual_score,
        contrast_ratio_measured=measured_cr,
        headline_pixel_width_estimate=estimated_px_width,
        logo_status=logo_status,
        snapshot_path=str(snapshot_path),
        snapshot_url=f"/outputs/vision_snapshots/{snapshot_path.name}",
        summary=summary,
        issues=issues,
    )


def _to_outputs_url(path: Path) -> str:
    try:
        rel = path.resolve().relative_to(DEFAULT_OUTPUT_DIR.resolve())
        return f"/outputs/{rel.as_posix()}"
    except (OSError, ValueError):
        return str(path)


def critique_visual_artifact(
    brand: BrandMaster,
    asset_path: str | Path,
    *,
    artifact_type: str = "svg",
    prompt: str = "",
    model_override: str | None = None,
    thinking_level: ThinkingLevel = "high",
) -> VisionCritiqueReport:
    """Generalized Multimodal Vision Critic for ANY generated visual artifact (SVG, Merch mockup, Motion frame, PNG/JPEG/WEBP).

    Combines `lint_svg_against_design_md`, Sebastian's CIEDE2000 rule verification (`evaluate_sebastian_rules`),
    avoided color/font scanning, contrast auditing, and optional real multimodal Gemini Vision inspection.
    """
    active_model = model_override or GEMINI_4_NEON_MODEL
    ctx = build_brand_design_context(brand)
    c = brand.visuals.colors

    raw_ref = str(asset_path)
    resolved = resolve_safe_asset_path(raw_ref)

    artifact_label = resolved.stem if resolved else Path(raw_ref).stem or "missing"
    artifact_id = f"artifact-{artifact_type}-{artifact_label}"
    issues: list[VisionCritiqueIssue] = []

    if resolved is None or not resolved.exists():
        issues.append(
            VisionCritiqueIssue(
                category="ai_slop_violation",
                severity="error",
                region="artifact_file",
                description="Visual artifact file does not exist or is outside allowed asset directories.",
                remediation="Generate and persist the visual artifact before running vision critique.",
            )
        )
        return VisionCritiqueReport(
            brand_id=brand.brand_id,
            slide_id=artifact_id,
            model=active_model,
            thinking_level=thinking_level,
            mode="deterministic_vision_inspector",
            passed=False,
            visual_score=0,
            contrast_ratio_measured=0.0,
            headline_pixel_width_estimate=0,
            logo_status="missing_artifact",
            snapshot_path="",
            snapshot_url="",
            summary=f"Artifact '{artifact_label}' missing or inaccessible on disk (0/100).",
            issues=issues,
        )

    suffix = resolved.suffix.lower()
    measured_cr = contrast_ratio(ctx.ink_dark_hex, ctx.canvas_hex)
    logo_status = "artifact_verified"
    raster_data: tuple[bytes, str] | None = None
    svg_excerpt = ""

    # 1. Inspect SVG artifacts deterministically
    if suffix == ".svg":
        svg_text = resolved.read_text(encoding="utf-8")
        svg_excerpt = svg_text[:3000]

        # 1a. Full DESIGN.md SVG lint (XML, viewBox, avoid colors/fonts, gradients, dark slate, Mustermann leakage, debug labels)
        _merge_svg_lint_findings(
            brand=brand,
            svg_text=svg_text,
            artifact_label=resolved.name,
            issues=issues,
            region="svg_canvas",
        )

        # 1b. Sebastian CIEDE2000 & font rule verification on extracted SVG hexes/fonts
        extracted_hexes = sorted({m.group(0).upper() for m in HEX_RE.finditer(svg_text)})
        extracted_fonts: list[str] = []
        for match in FONT_FAMILY_ATTR_RE.finditer(svg_text):
            for part in match.group(1).split(","):
                f_clean = part.strip().strip("'\"")
                if f_clean and f_clean not in extracted_fonts:
                    extracted_fonts.append(f_clean)

        rule_eval = evaluate_sebastian_rules(
            brand=brand,
            tokens_by_path=ctx.token_bundle.tokens_by_path,
            rules=ctx.token_bundle.rules,
            candidate_colors=extracted_hexes,
            candidate_fonts=extracted_fonts,
            accident_colors=ctx.token_bundle.accident_tokens_isolated,
        )
        extracted_hex_set = set(extracted_hexes)
        extracted_font_lower = {f.lower() for f in extracted_fonts}
        existing_descs = {i.description.lower() for i in issues}

        for finding in rule_eval.findings:
            if finding.passed or not finding.banned_matches:
                continue
            if finding.check_type == "color_equals":
                # Only report hits originating from hexes actually present inside this artifact (including ΔE00 <= 2 near-banned matches)
                artifact_hits = [
                    hit
                    for hit in finding.banned_matches
                    if any(hx in hit.upper() for hx in extracted_hex_set)
                ]
                if artifact_hits:
                    desc = (
                        f"[SEBASTIAN_CIEDE2000] Rule `{finding.rule_id}` flagged artifact color(s) "
                        f"within ΔE00 tolerance of banned/accident palette: {', '.join(artifact_hits)}."
                    )
                    if desc.lower() not in existing_descs:
                        issues.append(
                            VisionCritiqueIssue(
                                category="off_brand_visual_color",
                                severity="error" if finding.severity == "blocking" else "warning",
                                region="svg_palette",
                                description=desc,
                                remediation=f"Replace banned or near-banned colors with confirmed token `{finding.expected}`.",
                                suggested_token_or_value=finding.expected,
                            )
                        )
                        existing_descs.add(desc.lower())
            elif finding.check_type == "font_family":
                artifact_font_hits = [
                    f for f in finding.banned_matches if f.strip().lower() in extracted_font_lower
                ]
                if artifact_font_hits:
                    desc = (
                        f"[SEBASTIAN_FONT_RULE] Rule `{finding.rule_id}` flagged banned font(s) "
                        f"in SVG: {', '.join(artifact_font_hits)}."
                    )
                    if desc.lower() not in existing_descs:
                        issues.append(
                            VisionCritiqueIssue(
                                category="typography_violation",
                                severity="error" if finding.severity == "blocking" else "warning",
                                region="svg_typography",
                                description=desc,
                                remediation=f"Use safe brand font stack `{ctx.heading_font_stack}`.",
                                suggested_token_or_value=_first_safe_font(ctx.heading_font_stack),
                            )
                        )
                        existing_descs.add(desc.lower())

        # 1c. Surface-vs-text contrast check inside SVG (honoring WCAG 2.1 SC 1.4.3 logotype exemption for `#logo-zone`)
        non_logo_svg = re.sub(
            r'<g\b[^>]*\bid=["\']logo-zone["\'][^>]*>.*?</g>',
            "",
            svg_text,
            flags=re.IGNORECASE | re.DOTALL,
        )
        surface_fills = list(dict.fromkeys(m.group(1).upper() for m in RECT_FILL_RE.finditer(non_logo_svg)))
        if not surface_fills:
            surface_fills = [c.background.upper()]
        text_fills = list(dict.fromkeys(m.group(1).upper() for m in TEXT_FILL_RE.finditer(non_logo_svg)))
        if text_fills:
            best_ratios: list[tuple[float, str, str]] = []
            for tf in text_fills:
                best_bg = max(surface_fills, key=lambda bg: contrast_ratio(tf, bg))
                best_ratios.append((contrast_ratio(tf, best_bg), tf, best_bg))
            min_ratio, worst_fg, worst_bg = min(best_ratios, key=lambda item: item[0])
            measured_cr = min_ratio
            if min_ratio < 4.5:
                sugg = best_contrast_text(worst_bg, brand, min_ratio=4.5)
                issues.append(
                    VisionCritiqueIssue(
                        category="low_contrast_over_image",
                        severity="error",
                        region="svg_text",
                        description=(
                            f"SVG text fill `{worst_fg}` fails WCAG AA contrast against all canvas surfaces "
                            f"(best {min_ratio}:1 on `{worst_bg}`)."
                        ),
                        remediation=f"Use contrast-safe brand ink `{sugg}` on `{worst_bg}`.",
                        suggested_token_or_value=sugg,
                    )
                )

        if brand.identity.name.lower() in svg_text.lower() or 'id="logo' in svg_text.lower():
            logo_status = "brand_mark_present"

        # 1d. Rasterize SVG to cached PNG so live Gemini Vision receives real pixels
        try:
            png_path = rasterize_svg_to_png(resolved, width=1024)
            if png_path is not None and png_path.is_file():
                png_bytes = png_path.read_bytes()
                if len(png_bytes) >= 32:
                    raster_data = (png_bytes, "image/png")
        except OSError as exc:
            logger.debug("SVG rasterization for multimodal vision critic skipped: %s", exc)

    # 2. Inspect raster artifacts (PNG / JPEG / WEBP)
    elif suffix in {".png", ".jpg", ".jpeg", ".webp"}:
        raster_data = load_multimodal_asset_bytes(str(resolved))
        if raster_data is None:
            try:
                mime_map = {
                    ".png": "image/png",
                    ".jpg": "image/jpeg",
                    ".jpeg": "image/jpeg",
                    ".webp": "image/webp",
                }
                raster_data = (resolved.read_bytes(), mime_map[suffix])
            except OSError:
                raster_data = None
        if raster_data is None or len(raster_data[0]) < 32:
            issues.append(
                VisionCritiqueIssue(
                    category="ai_slop_violation",
                    severity="error",
                    region="raster_image",
                    description=f"Raster visual `{resolved.name}` is empty or unreadable.",
                    remediation="Re-generate the visual asset with Nano Banana 2.",
                )
            )
        else:
            logo_status = "raster_visual_loaded"

    # 3. Check optional prompt metadata for rejected onboarding colors/fonts
    if prompt:
        for bad_hex in ctx.avoid_colors:
            if re.search(rf"{re.escape(bad_hex)}\b", prompt, re.IGNORECASE):
                issues.append(
                    VisionCritiqueIssue(
                        category="off_brand_visual_color",
                        severity="error",
                        region="prompt_context",
                        description=f"Artifact prompt references onboarding-rejected color `{bad_hex}`.",
                        remediation=f"Use confirmed brand primary `{c.primary}` or ink `{c.text_primary}`.",
                        suggested_token_or_value=c.primary,
                    )
                )
        for bad_font in ctx.avoid_fonts:
            if re.search(rf"\b{re.escape(bad_font)}\b", prompt, re.IGNORECASE):
                issues.append(
                    VisionCritiqueIssue(
                        category="typography_violation",
                        severity="error",
                        region="prompt_context",
                        description=f"Artifact prompt references onboarding-rejected font `{bad_font}`.",
                        remediation=f"Use confirmed brand font `{_first_safe_font(ctx.heading_font_stack)}`.",
                        suggested_token_or_value=_first_safe_font(ctx.heading_font_stack),
                    )
                )

    # 4. Optional live multimodal Gemini Vision critique for raster (or SVG) artifacts
    mode: Literal["gemini_multimodal_live", "deterministic_vision_inspector"] = (
        "deterministic_vision_inspector"
    )
    if is_gemini_configured():
        try:
            system_prompt = (
                f"You are the Multimodal Brand Vision Critic powered by {active_model}. "
                f"Audit this {artifact_type} visual artifact for {brand.identity.name} strictly against DESIGN.md "
                f"({ctx.style_archetype}): check contrast, palette fidelity, logo clarity, typography, and zero AI slop."
            )
            user_prompt = (
                f"Artifact Type: {artifact_type} ({resolved.name})\n"
                f"Generation Prompt: {prompt or 'N/A'}\n"
                f"DESIGN.md Excerpt:\n{ctx.design_md[:2400]}\n"
                + (f"\nSVG Markup Excerpt:\n{svg_excerpt}" if svg_excerpt else "")
            )
            live_report = _run_live_gemini_vision_call(
                active_model=active_model,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                raster_data=raster_data,
            )
            if live_report is not None:
                mode = "gemini_multimodal_live"
                existing_cats = {i.category for i in live_report.issues}
                for det_issue in issues:
                    if det_issue.category not in existing_cats:
                        live_report.issues.append(det_issue)
                issues = live_report.issues
        except Exception as exc:  # noqa: BLE001
            logger.debug("Live Gemini artifact vision critic fell back to deterministic inspector: %s", exc)

    error_count = sum(1 for i in issues if i.severity == "error")
    warn_count = sum(1 for i in issues if i.severity == "warning")
    visual_score = max(0, 100 - error_count * 18 - warn_count * 7)
    passed = error_count == 0 and visual_score >= 85

    summary = (
        f"Artifact '{resolved.name}' ({artifact_type}) passed brand vision critique ({visual_score}/100, contrast {measured_cr}:1)."
        if passed
        else f"Artifact '{resolved.name}' ({artifact_type}) flagged {len(issues)} issue(s) ({visual_score}/100, contrast {measured_cr}:1)."
    )

    return VisionCritiqueReport(
        brand_id=brand.brand_id,
        slide_id=artifact_id,
        model=active_model,
        thinking_level=thinking_level,
        mode=mode,
        passed=passed,
        visual_score=visual_score,
        contrast_ratio_measured=measured_cr,
        headline_pixel_width_estimate=0,
        logo_status=logo_status,
        snapshot_path=str(resolved),
        snapshot_url=_to_outputs_url(resolved),
        summary=summary,
        issues=issues,
    )


def critique_merch_mockup_comparison(
    brand: BrandMaster,
    output_image_path: str | Path,
    *,
    base_image_path: str | Path | None = None,
    logo_image_path: str | Path | None = None,
    target_body_hex: str | None = None,
    target_ink_hex: str | None = None,
    item_label: str = "merch_item",
    finish_mode: str = "screen_print",
    sample_region: tuple[float, float, float, float] | None = None,
    model_override: str | None = None,
) -> Any:
    """Convenience wrapper comparing a merch mockup against its base photo and brand logo."""
    from src.workflows.decision_model import run_multimodal_base_comparison_qa

    return run_multimodal_base_comparison_qa(
        brand,
        output_image_path,
        base_image_path=base_image_path,
        logo_image_path=logo_image_path,
        target_body_hex=target_body_hex,
        target_ink_hex=target_ink_hex,
        item_label=item_label,
        finish_mode=finish_mode,
        sample_region=sample_region,
        model_override=model_override,
    )
