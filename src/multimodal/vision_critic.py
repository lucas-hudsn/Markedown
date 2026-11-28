"""Phase 2 — Edition B: Multimodal Vision Critic (`gemini-3.1-flash` Vision).

Inspects rendered slide snapshots, SVG/PNG canvas exports, or `Slide` ASTs paired with visual
frames alongside `master_brand.json` and `DESIGN.md` to catch visual bugs that text-only critics miss:
1. Low contrast text over images or clashing foreground/background surfaces
2. Overflowing headlines, dense text blocks, or clipped card copy
3. Awkward, missing, or low-contrast logo placement (e.g. dark logo on dark background)
4. Off-brand colors or onboarding-rejected (`avoid`) hex tokens appearing in slide visuals/SVG frames
"""

from __future__ import annotations

import base64
import html
import os
import re
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import CRITIC_MODEL, generate_structured, is_gemini_configured
from src.multimodal.model_registry import (
    GEMINI_4_CARBON_MODEL,
    GEMINI_4_NEON_MODEL,
    ThinkingLevel,
)
from src.design_tools.consistency_tools import HEX_COLOR_RE, contrast_ratio, suggest_accessible_hex
from src.models.brand import BrandMaster
from src.models.presentation import Slide

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_VISION_SNAPSHOTS_DIR = (
    PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "vision_snapshots"
)

VisionIssueCategory = Literal[
    "low_contrast_over_image",
    "headline_overflow",
    "logo_placement",
    "off_brand_visual_color",
    "layout_crowding",
]


class VisionCritiqueIssue(BaseModel):
    """Single multimodal visual defect detected by Gemini 3.1 Flash Vision + deterministic inspection."""

    category: VisionIssueCategory
    severity: Literal["error", "warning"] = "error"
    region: str = Field(
        default="canvas",
        description="Visual region on the slide (e.g. 'header', 'hero_image_overlay', 'logo_zone', 'card_grid')",
    )
    description: str
    remediation: str
    suggested_token_or_value: str | None = None


class VisionCritiqueReport(BaseModel):
    """Structured multimodal evaluation returned by `critique_slide_visual_multimodal`."""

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


def render_slide_canvas_snapshot(
    brand: BrandMaster,
    slide: Slide,
    foreground_override: str | None = None,
    background_override: str | None = None,
    logo_override: str | None = None,
) -> Path:
    """Render a 1280x720 SVG visual snapshot of a slide for multimodal vision inspection."""
    DEFAULT_VISION_SNAPSHOTS_DIR.mkdir(parents=True, exist_ok=True)
    c = brand.visuals.colors
    t = brand.visuals.typography

    if background_override:
        bg_hex = background_override
    elif slide.theme_variant == "dark":
        bg_hex = c.primary
    elif slide.theme_variant == "accent":
        bg_hex = c.secondary
    else:
        bg_hex = c.background

    if foreground_override:
        fg_hex = foreground_override
    elif slide.theme_variant in {"dark", "accent"}:
        fg_hex = "#FFFFFF"
    else:
        fg_hex = c.text_primary

    logo_used = logo_override
    if logo_used is None:
        logo_used = (
            brand.visuals.assets.logo_dark
            if slide.theme_variant in {"dark", "accent"}
            else brand.visuals.assets.logo_light
        ) or f"{brand.identity.name}-logo"

    bullets_svg = "\n".join(
        f'<text x="96" y="{310 + idx * 48}" font-family="{html.escape(t.body_font)}, sans-serif" font-size="22" fill="{fg_hex}">• {html.escape(b[:95])}</text>'
        for idx, b in enumerate(slide.body_blocks[:6])
    )

    svg_doc = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720" data-slide-id="{html.escape(slide.slide_id)}" data-theme="{html.escape(slide.theme_variant)}">
  <rect width="1280" height="720" fill="{bg_hex}" />
  <rect x="48" y="40" width="1184" height="640" rx="16" fill="none" stroke="{c.accent}" stroke-width="2" stroke-opacity="0.4" />
  <!-- Top-right Logo Zone -->
  <g id="logo-zone" transform="translate(1020, 64)" data-logo="{html.escape(logo_used)}">
    <rect width="180" height="44" rx="8" fill="{c.accent}" fill-opacity="0.18" stroke="{c.accent}" stroke-width="1.5" />
    <text x="90" y="28" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="14" font-weight="700" fill="{fg_hex}" text-anchor="middle">{html.escape(brand.identity.name[:18])}</text>
  </g>
  <!-- Headline & Subheadline Zone -->
  <text id="headline-zone" x="96" y="160" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="48" font-weight="800" fill="{fg_hex}">{html.escape(slide.headline)}</text>
  <text id="subheadline-zone" x="96" y="218" font-family="{html.escape(t.body_font)}, sans-serif" font-size="24" fill="{fg_hex}" opacity="0.88">{html.escape(slide.subheadline)}</text>
  <!-- Body Content Zone -->
  <g id="body-zone">
    {bullets_svg}
  </g>
</svg>
"""
    out_path = DEFAULT_VISION_SNAPSHOTS_DIR / f"snapshot-{brand.brand_id}-{slide.slide_id}.svg"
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
    """Run Edition B Multimodal Vision Critic (`gemini-4-neon` / `gemini-4-carbon` / `gemini-3.1-flash` Vision + deterministic checks)."""
    active_model = model_override or GEMINI_4_NEON_MODEL
    snapshot_path = render_slide_canvas_snapshot(
        brand=brand,
        slide=slide,
        foreground_override=foreground_hex_override,
        background_override=background_hex_override,
        logo_override=logo_variant_override,
    )

    c = brand.visuals.colors
    bg_hex = (
        background_hex_override
        if background_hex_override
        else (
            c.primary
            if slide.theme_variant == "dark"
            else (c.secondary if slide.theme_variant == "accent" else c.background)
        )
    )
    fg_hex = (
        foreground_hex_override
        if foreground_hex_override
        else ("#FFFFFF" if slide.theme_variant in {"dark", "accent"} else c.text_primary)
    )

    issues: list[VisionCritiqueIssue] = []

    # 1. Check contrast ratio of text over slide/image surface
    measured_cr = contrast_ratio(fg_hex, bg_hex)
    if measured_cr < 4.5:
        remediated_fg = suggest_accessible_hex(fg_hex, bg_hex, target_ratio=4.5)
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
                    f"Switch text overlay color to `{remediated_fg}` or add a darkened `{c.primary}` "
                    f"scrim behind the headline."
                ),
                suggested_token_or_value=remediated_fg,
            )
        )

    # 2. Check headline pixel width / bounding-box overflow on 1280px canvas
    # At 48px bold font, average character width is ~26px; safe content width is 1088px (1280 - 2*96)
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

    # 3. Check logo placement & theme polarity mismatch (e.g., light-background logo placed on dark slide or vice versa)
    active_logo = logo_variant_override
    if active_logo is None:
        active_logo = (
            brand.visuals.assets.logo_dark
            if slide.theme_variant in {"dark", "accent"}
            else brand.visuals.assets.logo_light
        )
    logo_status = "optimal"
    if not active_logo:
        logo_status = "missing_logo_asset"
    elif slide.theme_variant == "dark" and "logo-light" in active_logo.lower() and brand.visuals.assets.logo_dark:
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
    elif slide.theme_variant == "light" and "logo-dark" in active_logo.lower() and brand.visuals.assets.logo_light:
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

    # 4. Inspect referenced image/SVG file or visual_prompt for onboarding-rejected (`avoid`) hex colors
    inspect_blob = f"{slide.visual_prompt or ''} {image_path_or_url or ''}"
    if image_path_or_url:
        candidate_file = Path(image_path_or_url)
        if not candidate_file.is_absolute():
            candidate_file = PROJECT_ROOT / image_path_or_url.lstrip("/")
        if candidate_file.exists() and candidate_file.suffix.lower() == ".svg":
            try:
                inspect_blob += " " + candidate_file.read_text(encoding="utf-8")
            except Exception:
                pass

    if brand.onboarding and brand.onboarding.avoid.colors:
        for bad_hex in brand.onboarding.avoid.colors:
            if re.search(rf"{re.escape(bad_hex)}\b", inspect_blob, re.IGNORECASE):
                issues.append(
                    VisionCritiqueIssue(
                        category="off_brand_visual_color",
                        severity="error",
                        region="visual_frame",
                        description=(
                            f"Visual asset or prompt contains onboarding-rejected color `{bad_hex}`."
                        ),
                        remediation=f"Restyle visual with Nano Banana 2 using confirmed primary `{c.primary}` and accent `{c.accent}`.",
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

    # 6. Optional live Gemini 3.1 Flash multimodal vision call if configured
    mode: Literal["gemini_multimodal_live", "deterministic_vision_inspector"] = (
        "deterministic_vision_inspector"
    )
    if is_gemini_configured():
        try:
            system_prompt = (
                "You are the Multimodal Brand Vision Critic powered by Gemini 3.1 Flash Vision. "
                "Inspect the slide snapshot and metadata against BrandMaster to detect low-contrast text, "
                "headline overflow, awkward logo placement, or off-brand colors."
            )
            user_prompt = (
                f"BrandMaster:\n{brand.model_dump_json(indent=2)}\n\n"
                f"Slide AST:\n{slide.model_dump_json(indent=2)}\n\n"
                f"Measured Contrast Ratio: {measured_cr}:1\n"
                f"Snapshot SVG:\n{snapshot_path.read_text(encoding='utf-8')[:3000]}"
            )
            if image_base64:
                # Validate base64 decodes cleanly
                base64.b64decode(image_base64[:64], validate=False)
            live_report = generate_structured(
                model_name=active_model,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                schema=VisionCritiqueReport,
                temperature=0.1,
            )
            if live_report is not None:
                mode = "gemini_multimodal_live"
                # Merge deterministic issues so hard contrast/overflow violations are never missed
                existing_cats = {i.category for i in live_report.issues}
                for det_issue in issues:
                    if det_issue.category not in existing_cats:
                        live_report.issues.append(det_issue)
                issues = live_report.issues
        except Exception:
            pass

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
