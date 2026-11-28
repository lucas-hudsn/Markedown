"""Canonical Pydantic v2 models for `master_brand.json` (Step 1.1).

Shared data contract across:
- Sebastian (Onboarding & Website Brand Scraper -> `master_brand.json`)
- Lucas (LangGraph + Qontext + Gemini 4 Argon / 3.1 Flash / Nano Banana 2 Engine)
- Ivan (Interactive Dashboard, Live Artifact Canvas & Brand Controls)
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

HEX_COLOR_PATTERN = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")


def _normalize_hex(value: str) -> str:
    cleaned = value.strip()
    if not cleaned.startswith("#"):
        cleaned = f"#{cleaned}"
    if not HEX_COLOR_PATTERN.match(cleaned):
        raise ValueError(f"Invalid hex color '{value}'. Expected #RGB or #RRGGBB.")
    if len(cleaned) == 4:
        cleaned = "#" + "".join(ch * 2 for ch in cleaned[1:])
    return cleaned.upper()


class ColorPalette(BaseModel):
    """Core semantic color tokens for the brand."""

    model_config = ConfigDict(extra="allow")

    primary: str = Field(default="#0F172A", description="Primary brand hex color")
    secondary: str = Field(default="#3B82F6", description="Secondary supporting hex color")
    accent: str = Field(default="#F59E0B", description="Highlight/CTA accent hex color")
    background: str = Field(default="#FFFFFF", description="Default light slide/page background")
    surface: str = Field(default="#F8FAFC", description="Card/elevated surface hex color")
    text_primary: str = Field(default="#0F172A", description="Primary body/heading text hex color")
    text_secondary: str = Field(default="#475569", description="Muted/secondary text hex color")

    @field_validator(
        "primary",
        "secondary",
        "accent",
        "background",
        "surface",
        "text_primary",
        "text_secondary",
    )
    @classmethod
    def validate_hex_color(cls, v: str) -> str:
        return _normalize_hex(v)

    def to_css_variables(self) -> dict[str, str]:
        """Export color tokens as CSS custom properties for Ivan's canvas & HTML decks."""
        return {
            "--brand-primary": self.primary,
            "--brand-secondary": self.secondary,
            "--brand-accent": self.accent,
            "--brand-background": self.background,
            "--brand-surface": self.surface,
            "--brand-text-primary": self.text_primary,
            "--brand-text-secondary": self.text_secondary,
        }


class TypographyScale(BaseModel):
    """Typographic size scale tokens."""

    model_config = ConfigDict(extra="allow")

    h1: str = Field(default="3.0rem", description="Headline 1 font size")
    h2: str = Field(default="2.25rem", description="Headline 2 font size")
    body: str = Field(default="1.125rem", description="Body copy font size")


class Typography(BaseModel):
    """Brand font families and size scale."""

    model_config = ConfigDict(extra="allow")

    heading_font: str = Field(default="Inter", description="Font family for slide/section headings")
    body_font: str = Field(default="Plus Jakarta Sans", description="Font family for body copy")
    mono_font: str = Field(default="JetBrains Mono", description="Font family for code/metrics")
    scale: TypographyScale = Field(default_factory=TypographyScale)

    def to_css_variables(self) -> dict[str, str]:
        return {
            "--brand-font-heading": f"'{self.heading_font}', system-ui, sans-serif",
            "--brand-font-body": f"'{self.body_font}', system-ui, sans-serif",
            "--brand-font-mono": f"'{self.mono_font}', monospace",
            "--brand-scale-h1": self.scale.h1,
            "--brand-scale-h2": self.scale.h2,
            "--brand-scale-body": self.scale.body,
        }


class BrandAssets(BaseModel):
    """Scraped and Nano Banana generated brand imagery & logos."""

    model_config = ConfigDict(extra="allow")

    logo_light: str | None = Field(
        default=None, description="Logo URL/path for light backgrounds"
    )
    logo_dark: str | None = Field(
        default=None, description="Logo URL/path for dark backgrounds"
    )
    favicon: str | None = Field(default=None, description="Brand favicon URL/path")
    hero_images: list[str] = Field(
        default_factory=list, description="Scraped product/hero image URLs"
    )
    generated_assets: list[str] = Field(
        default_factory=list,
        description="Nano Banana 2 / Pro generated or edited asset URLs/paths",
    )


class LayoutPreferences(BaseModel):
    """Visual layout and density tokens."""

    model_config = ConfigDict(extra="allow")

    border_radius: str = Field(default="8px", description="Component card border radius")
    style_archetype: str = Field(
        default="minimal-technical",
        description="Overall design archetype (e.g. minimal-technical, bold-editorial, corporate-modern)",
    )
    density: Literal["compact", "balanced", "spacious"] | str = Field(
        default="balanced", description="Content density preference"
    )


class BrandIdentity(BaseModel):
    """Core positioning, voice, and narrative identity."""

    model_config = ConfigDict(extra="allow")

    name: str = Field(..., min_length=1, description="Company or brand name")
    tagline: str = Field(default="", description="Primary brand tagline or value proposition")
    mission: str = Field(default="", description="Core mission statement")
    target_audience: str = Field(default="", description="Primary ICP / target audience")
    tone_of_voice: list[str] = Field(
        default_factory=lambda: ["authoritative", "concise", "forward-looking"],
        description="Adjectives defining brand voice",
    )
    keywords: list[str] = Field(
        default_factory=list,
        description="Key domain terms, differentiators, and pillar concepts",
    )


class BrandVisuals(BaseModel):
    """Aggregated visual design system extracted or edited for the brand."""

    model_config = ConfigDict(extra="allow")

    colors: ColorPalette = Field(default_factory=ColorPalette)
    typography: Typography = Field(default_factory=Typography)
    assets: BrandAssets = Field(default_factory=BrandAssets)
    layout_preferences: LayoutPreferences = Field(default_factory=LayoutPreferences)


class LearnedPreferences(BaseModel):
    """Living brand rules accumulated from user edits and Qontext memory."""

    model_config = ConfigDict(extra="allow")

    presentation_rules: list[str] = Field(
        default_factory=list,
        description="Rules enforced on slide generation and critique",
    )
    visual_edit_rules: list[str] = Field(
        default_factory=list,
        description="Rules enforced on Nano Banana 2 image/product edits",
    )


class BrandMaster(BaseModel):
    """Root schema for `master_brand.json`."""

    model_config = ConfigDict(extra="allow")

    brand_id: str = Field(..., min_length=1, description="Slug identifier for the brand")
    source_url: str = Field(default="https://example.com", description="Scraped website URL")
    updated_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        description="ISO-8601 UTC timestamp of last update",
    )
    identity: BrandIdentity
    visuals: BrandVisuals = Field(default_factory=BrandVisuals)
    learned_preferences: LearnedPreferences = Field(default_factory=LearnedPreferences)

    def to_css_variables(self) -> dict[str, str]:
        """Compile all visual tokens into a flat CSS custom property dictionary."""
        css_vars: dict[str, str] = {}
        css_vars.update(self.visuals.colors.to_css_variables())
        css_vars.update(self.visuals.typography.to_css_variables())
        css_vars["--brand-border-radius"] = self.visuals.layout_preferences.border_radius
        return css_vars


class BrandPatchRequest(BaseModel):
    """Partial update payload for Ivan's interactive brand controls or Advisor patches."""

    brand_id: str | None = None
    source_url: str | None = None
    identity: dict[str, Any] | None = None
    visuals: dict[str, Any] | None = None
    learned_preferences: dict[str, Any] | None = None
    append_presentation_rules: list[str] | None = None
    append_visual_edit_rules: list[str] | None = None
