"""Deterministic Brand Consistency & WCAG 2.1 Accessibility Tools.

Provides reusable design tools for each brand (`BrandMaster`) that can be invoked
by LangGraph agents (`narrative_planner`, `slide_designer`, `brand_critic`, `brand_advisor`),
CLI scripts, and Ivan's interactive dashboard:
1. `audit_color_accessibility(brand)` — WCAG 2.1 contrast matrix + auto-remediated hex suggestions
2. `lint_copy_consistency(brand, headlines, bullet_groups)` — Tone, headline length, and bullet density linter
3. `validate_visual_prompt(brand, raw_prompt)` — Enforces brand hex palette and layout archetype on Nano Banana 2 prompts
"""

from __future__ import annotations

import colorsys
import re
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.models.brand import BrandMaster

HEX_COLOR_RE = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    return int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16)


def _rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    r, g, b = (max(0, min(255, int(round(c)))) for c in rgb)
    return f"#{r:02X}{g:02X}{b:02X}"


def relative_luminance(hex_color: str) -> float:
    """Compute WCAG 2.1 relative luminance for a `#RRGGBB` color."""
    r, g, b = _hex_to_rgb(hex_color)
    channels = []
    for c in (r / 255.0, g / 255.0, b / 255.0):
        if c <= 0.03928:
            channels.append(c / 12.92)
        else:
            channels.append(((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def contrast_ratio(foreground_hex: str, background_hex: str) -> float:
    """Compute WCAG 2.1 contrast ratio between two hex colors (range 1.0 to 21.0)."""
    l1 = relative_luminance(foreground_hex)
    l2 = relative_luminance(background_hex)
    lighter = max(l1, l2)
    darker = min(l1, l2)
    return round((lighter + 0.05) / (darker + 0.05), 2)


def suggest_accessible_hex(
    foreground_hex: str,
    background_hex: str,
    target_ratio: float = 4.5,
) -> str:
    """Adjust lightness in HLS space while preserving brand hue/saturation to meet WCAG contrast."""
    if contrast_ratio(foreground_hex, background_hex) >= target_ratio:
        return foreground_hex.upper()

    r, g, b = _hex_to_rgb(foreground_hex)
    h, lightness, s = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
    bg_lum = relative_luminance(background_hex)

    # Darken if background is light, lighten if background is dark
    direction = -1.0 if bg_lum > 0.5 else 1.0
    best_hex = foreground_hex.upper()
    best_ratio = contrast_ratio(foreground_hex, background_hex)

    for step in range(1, 50):
        candidate_l = max(0.0, min(1.0, lightness + direction * (step * 0.02)))
        cr, cg, cb = colorsys.hls_to_rgb(h, candidate_l, s)
        candidate_hex = _rgb_to_hex((int(cr * 255), int(cg * 255), int(cb * 255)))
        ratio = contrast_ratio(candidate_hex, background_hex)
        if ratio > best_ratio:
            best_ratio = ratio
            best_hex = candidate_hex
        if ratio >= target_ratio:
            return candidate_hex

    return best_hex


class ColorPairAudit(BaseModel):
    """WCAG contrast evaluation for a specific semantic foreground/background pair."""

    pair_name: str
    foreground_token: str
    foreground_hex: str
    background_token: str
    background_hex: str
    contrast_ratio: float
    wcag_aa_normal: bool = Field(description="True if ratio >= 4.5:1")
    wcag_aa_large: bool = Field(description="True if ratio >= 3.0:1")
    wcag_aaa_normal: bool = Field(description="True if ratio >= 7.0:1")
    rating: Literal["AAA", "AA", "AA-Large", "FAIL"]
    suggested_foreground_hex: str | None = Field(
        default=None,
        description="Hue-preserving accessible foreground hex if AA normal fails",
    )


class WCAGAuditReport(BaseModel):
    """Complete accessibility & color harmony audit for a brand."""

    brand_id: str
    overall_passed: bool
    accessibility_score: int = Field(ge=0, le=100)
    pairs: list[ColorPairAudit]
    recommendations: list[str]


def audit_color_accessibility(brand: BrandMaster) -> WCAGAuditReport:
    """Audit all critical semantic color pairings in `BrandMaster` for WCAG 2.1 compliance."""
    c = brand.visuals.colors
    pair_specs = [
        ("Body Text on Light Background", "text_primary", c.text_primary, "background", c.background, 4.5),
        ("Muted Text on Light Surface", "text_secondary", c.text_secondary, "surface", c.surface, 4.5),
        ("White Text on Dark Primary Slide", "#FFFFFF", "#FFFFFF", "primary", c.primary, 4.5),
        ("Accent Badge on Dark Primary Slide", "accent", c.accent, "primary", c.primary, 3.0),
        ("Secondary Highlight on Light Background", "secondary", c.secondary, "background", c.background, 3.0),
        ("Accent CTA Text (Primary) on Accent Button", "primary", c.primary, "accent", c.accent, 4.5),
        ("Accent Highlight on Light Background", "accent", c.accent, "background", c.background, 3.0),
    ]

    pairs: list[ColorPairAudit] = []
    recommendations: list[str] = []
    passed_count = 0

    for label, fg_tok, fg_hex, bg_tok, bg_hex, min_required in pair_specs:
        ratio = contrast_ratio(fg_hex, bg_hex)
        aa_normal = ratio >= 4.5
        aa_large = ratio >= 3.0
        aaa_normal = ratio >= 7.0

        if aaa_normal:
            rating: Literal["AAA", "AA", "AA-Large", "FAIL"] = "AAA"
        elif aa_normal:
            rating = "AA"
        elif aa_large:
            rating = "AA-Large"
        else:
            rating = "FAIL"

        meets_target = ratio >= min_required
        if meets_target:
            passed_count += 1
            suggested = None
        else:
            suggested = suggest_accessible_hex(fg_hex, bg_hex, target_ratio=min_required)
            recommendations.append(
                f"{label} ({fg_hex} on {bg_hex}) has contrast {ratio}:1 "
                f"(target ≥{min_required}:1). Suggested accessible token: {suggested}."
            )

        pairs.append(
            ColorPairAudit(
                pair_name=label,
                foreground_token=fg_tok,
                foreground_hex=fg_hex,
                background_token=bg_tok,
                background_hex=bg_hex,
                contrast_ratio=ratio,
                wcag_aa_normal=aa_normal,
                wcag_aa_large=aa_large,
                wcag_aaa_normal=aaa_normal,
                rating=rating,
                suggested_foreground_hex=suggested,
            )
        )

    score = int(round((passed_count / len(pair_specs)) * 100))
    return WCAGAuditReport(
        brand_id=brand.brand_id,
        overall_passed=passed_count >= len(pair_specs) - 1,
        accessibility_score=score,
        pairs=pairs,
        recommendations=recommendations,
    )


def lint_copy_consistency(
    brand: BrandMaster,
    headlines: list[str],
    bullet_groups: list[list[str]],
) -> dict[str, Any]:
    """Lint headlines and slide/page bullet groups against brand voice & density rules."""
    issues: list[str] = []
    max_bullets = 4

    for idx, headline in enumerate(headlines, start=1):
        word_count = len(headline.split())
        if word_count > 12:
            issues.append(
                f"Headline #{idx} has {word_count} words ('{headline[:45]}...'); "
                f"keep headlines concise (≤12 words) for {brand.identity.name}'s "
                f"{', '.join(brand.identity.tone_of_voice)} voice."
            )

    for idx, bullets in enumerate(bullet_groups, start=1):
        if len(bullets) > max_bullets:
            issues.append(
                f"Section #{idx} has {len(bullets)} bullets (brand rule caps bullets at {max_bullets})."
            )
        for b in bullets:
            if len(b.split()) > 22:
                issues.append(
                    f"Bullet in section #{idx} is too wordy ({len(b.split())} words); keep under 22 words."
                )

    score = max(40, 100 - len(issues) * 10)
    return {
        "brand_id": brand.brand_id,
        "passed": len(issues) == 0,
        "copy_consistency_score": score,
        "tone_target": brand.identity.tone_of_voice,
        "issues": issues,
    }


def validate_visual_prompt(brand: BrandMaster, raw_prompt: str) -> dict[str, Any]:
    """Enforce brand hex palette, style archetype, `DESIGN.md` art direction, and negative constraints on any image prompt."""
    colors = brand.visuals.colors
    typography = brand.visuals.typography
    archetype = brand.visuals.layout_preferences.style_archetype
    rules = brand.learned_preferences.visual_edit_rules

    avoid_colors: list[str] = []
    avoid_fonts: list[str] = []
    sanitized_prompt = raw_prompt.strip()
    if brand.onboarding:
        avoid_colors = list(brand.onboarding.avoid.colors)
        avoid_fonts = list(brand.onboarding.avoid.fonts)
        for bad_hex in avoid_colors:
            sanitized_prompt = re.sub(
                re.escape(bad_hex), colors.primary, sanitized_prompt, flags=re.IGNORECASE
            )
        for bad_font in avoid_fonts:
            sanitized_prompt = re.sub(
                rf"\b{re.escape(bad_font)}\b",
                typography.heading_font,
                sanitized_prompt,
                flags=re.IGNORECASE,
            )

    missing_tokens: list[str] = []
    for hex_code in (colors.primary, colors.secondary, colors.accent):
        if hex_code.lower() not in sanitized_prompt.lower():
            missing_tokens.append(hex_code)

    enforced_prompt = (
        f"{sanitized_prompt} | Brand Design Lock ({brand.identity.name}): "
        f"style={archetype}, primary={colors.primary}, secondary={colors.secondary}, "
        f"accent={colors.accent}, background={colors.background}, surface={colors.surface}, "
        f"ink={colors.text_primary}, fonts={typography.heading_font}/{typography.body_font}, "
        f"radius={brand.visuals.layout_preferences.border_radius}."
    )
    if rules:
        enforced_prompt += f" Learned rules: {'; '.join(rules)}."

    if avoid_colors or avoid_fonts:
        avoid_parts: list[str] = []
        if avoid_colors:
            avoid_parts.append(f"avoid_colors={', '.join(avoid_colors)}")
        if avoid_fonts:
            avoid_parts.append(f"avoid_fonts={', '.join(avoid_fonts)}")
        enforced_prompt += f" Negative constraints: {'; '.join(avoid_parts)}."

    return {
        "brand_id": brand.brand_id,
        "original_prompt": raw_prompt,
        "sanitized_prompt": sanitized_prompt,
        "enforced_prompt": enforced_prompt,
        "injected_hex_tokens": missing_tokens,
        "avoid_colors": avoid_colors,
        "avoid_fonts": avoid_fonts,
        "style_archetype": archetype,
    }
