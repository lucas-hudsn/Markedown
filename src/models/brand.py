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

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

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


DEFAULT_COLORS: dict[str, str] = {
    "primary": "#0F172A",
    "secondary": "#3B82F6",
    "accent": "#F59E0B",
    "background": "#FFFFFF",
    "surface": "#F8FAFC",
    "text_primary": "#0F172A",
    "text_secondary": "#475569",
}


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
        mode="before",
    )
    @classmethod
    def validate_hex_color(cls, v: Any, info: Any) -> str:
        if v is None or (isinstance(v, str) and not v.strip()):
            return DEFAULT_COLORS.get(info.field_name, "#0F172A")
        return _normalize_hex(str(v))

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


DEFAULT_SCALE: dict[str, str] = {
    "h1": "3.0rem",
    "h2": "2.25rem",
    "body": "1.125rem",
}


class TypographyScale(BaseModel):
    """Typographic size scale tokens (supports both CSS `rem` and measured print `pt`)."""

    model_config = ConfigDict(extra="allow")

    h1: str = Field(default="3.0rem", description="Headline 1 font size")
    h2: str = Field(default="2.25rem", description="Headline 2 font size")
    body: str = Field(default="1.125rem", description="Body copy font size")

    @field_validator("h1", "h2", "body", mode="before")
    @classmethod
    def coerce_null_scale(cls, v: Any, info: Any) -> str:
        if v is None or (isinstance(v, str) and not v.strip()):
            return DEFAULT_SCALE.get(info.field_name, "1.125rem")
        return str(v).strip()


DEFAULT_FONTS: dict[str, str] = {
    "heading_font": "Inter",
    "body_font": "Plus Jakarta Sans",
    "mono_font": "JetBrains Mono",
}


class Typography(BaseModel):
    """Brand font families and size scale."""

    model_config = ConfigDict(extra="allow")

    heading_font: str = Field(default="Inter", description="Font family for slide/section headings")
    body_font: str = Field(default="Plus Jakarta Sans", description="Font family for body copy")
    mono_font: str = Field(default="JetBrains Mono", description="Font family for code/metrics")
    scale: TypographyScale = Field(default_factory=TypographyScale)

    @field_validator("heading_font", "body_font", "mono_font", mode="before")
    @classmethod
    def coerce_null_font(cls, v: Any, info: Any) -> str:
        if v is None or (isinstance(v, str) and not v.strip()):
            return DEFAULT_FONTS.get(info.field_name, "Inter")
        return str(v).strip()

    @field_validator("scale", mode="before")
    @classmethod
    def coerce_null_scale_obj(cls, v: Any) -> Any:
        return v if v is not None else {}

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

    @field_validator("hero_images", "generated_assets", mode="before")
    @classmethod
    def coerce_null_list(cls, v: Any) -> list[str]:
        if v is None:
            return []
        return [str(x) for x in v if x is not None]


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

    @field_validator("border_radius", mode="before")
    @classmethod
    def coerce_border_radius(cls, v: Any) -> str:
        return str(v).strip() if v else "8px"

    @field_validator("style_archetype", mode="before")
    @classmethod
    def coerce_archetype(cls, v: Any) -> str:
        return str(v).strip() if v else "minimal-technical"

    @field_validator("density", mode="before")
    @classmethod
    def coerce_density(cls, v: Any) -> str:
        return str(v).strip() if v else "balanced"


class BrandIdentity(BaseModel):
    """Core positioning, voice, and narrative identity."""

    model_config = ConfigDict(extra="allow")

    name: str = Field(default="Unnamed Brand", min_length=1, description="Company or brand name")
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

    @field_validator("name", mode="before")
    @classmethod
    def coerce_name(cls, v: Any) -> str:
        if v is None or (isinstance(v, str) and not v.strip()):
            return "Unnamed Brand"
        return str(v).strip()

    @field_validator("tagline", "mission", "target_audience", mode="before")
    @classmethod
    def coerce_null_str(cls, v: Any) -> str:
        return str(v).strip() if v is not None else ""

    @field_validator("tone_of_voice", mode="before")
    @classmethod
    def coerce_tone_of_voice(cls, v: Any) -> list[str]:
        if not v:
            return ["authoritative", "concise", "forward-looking"]
        return [str(x).strip() for x in v if x]

    @field_validator("keywords", mode="before")
    @classmethod
    def coerce_keywords(cls, v: Any) -> list[str]:
        if not v:
            return []
        return [str(x).strip() for x in v if x]


class BrandVisuals(BaseModel):
    """Aggregated visual design system extracted or edited for the brand."""

    model_config = ConfigDict(extra="allow")

    colors: ColorPalette = Field(default_factory=ColorPalette)
    typography: Typography = Field(default_factory=Typography)
    assets: BrandAssets = Field(default_factory=BrandAssets)
    layout_preferences: LayoutPreferences = Field(default_factory=LayoutPreferences)

    @field_validator("colors", "typography", "assets", "layout_preferences", mode="before")
    @classmethod
    def coerce_null_nested(cls, v: Any) -> Any:
        return v if v is not None else {}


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

    @field_validator("presentation_rules", "visual_edit_rules", mode="before")
    @classmethod
    def coerce_null_rules(cls, v: Any) -> list[str]:
        if not v:
            return []
        return [str(x).strip() for x in v if x]


class OnboardingSector(BaseModel):
    """Sector classification from Sebastian's onboarding taxonomy."""

    model_config = ConfigDict(extra="allow")

    sector: str = Field(default="", description="Top-level sector")
    family: str = Field(default="", description="Business family")
    category: str = Field(default="", description="Specific category")
    confidence: float = Field(default=0.0, description="Classification confidence (0..1)")


class OnboardingDocumentPlanItem(BaseModel):
    """Planned document type from Sebastian's onboarding pipeline."""

    model_config = ConfigDict(extra="allow")

    id: str
    label: str
    has_example: bool = False


class OnboardingAvoidTokens(BaseModel):
    """Colors and fonts explicitly rejected by the brand owner during onboarding A/B decisions."""

    model_config = ConfigDict(extra="allow")

    colors: list[str] = Field(default_factory=list, description="Rejected hex colors to avoid")
    fonts: list[str] = Field(default_factory=list, description="Rejected font families to avoid")

    @field_validator("colors", mode="before")
    @classmethod
    def normalize_avoid_colors(cls, v: Any) -> list[str]:
        if not v:
            return []
        normalized: list[str] = []
        for item in v:
            if not item:
                continue
            try:
                normalized.append(_normalize_hex(str(item)))
            except ValueError:
                normalized.append(str(item).strip())
        return normalized

    @field_validator("fonts", mode="before")
    @classmethod
    def normalize_avoid_fonts(cls, v: Any) -> list[str]:
        if not v:
            return []
        return [str(x).strip() for x in v if x]


class OnboardingSourceFile(BaseModel):
    """Uploaded PDF/specimen measured during onboarding."""

    model_config = ConfigDict(extra="allow")

    name: str
    pages: int = 1
    sha256: str = ""


class OnboardingExtension(BaseModel):
    """Extension object written by Sebastian's onboarding app (`onboarding` top-level key)."""

    model_config = ConfigDict(extra="allow")

    note: str | None = None
    summary: str | None = None
    sector: OnboardingSector | None = None
    document_plan: list[OnboardingDocumentPlanItem] = Field(default_factory=list)
    field_status: dict[str, str] = Field(default_factory=dict)
    avoid: OnboardingAvoidTokens = Field(default_factory=OnboardingAvoidTokens)
    open_questions: int = 0
    sources: list[OnboardingSourceFile] = Field(default_factory=list)
    rule_set_version: int = 1

    @field_validator("document_plan", "sources", mode="before")
    @classmethod
    def coerce_null_list(cls, v: Any) -> list[Any]:
        return v if v is not None else []

    @field_validator("field_status", mode="before")
    @classmethod
    def coerce_null_dict(cls, v: Any) -> dict[str, str]:
        return v if v is not None else {}

    @field_validator("avoid", mode="before")
    @classmethod
    def coerce_null_avoid(cls, v: Any) -> Any:
        return v if v is not None else {}


class BrandMaster(BaseModel):
    """Root schema for `master_brand.json` (supports both strict contract and Sebastian's `onboarding` extension)."""

    model_config = ConfigDict(extra="allow")

    brand_id: str = Field(..., min_length=1, description="Slug identifier for the brand")
    source_url: str = Field(default="https://example.com", description="Scraped or provided website URL")
    updated_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        description="ISO-8601 UTC timestamp of last update",
    )
    identity: BrandIdentity
    visuals: BrandVisuals = Field(default_factory=BrandVisuals)
    learned_preferences: LearnedPreferences = Field(default_factory=LearnedPreferences)
    onboarding: OnboardingExtension | None = Field(
        default=None,
        description="Optional onboarding provenance, sector taxonomy, document plan, and rejected tokens from Sebastian's onboarding app",
    )

    @field_validator("source_url", mode="before")
    @classmethod
    def coerce_source_url(cls, v: Any) -> str:
        if v is None or (isinstance(v, str) and not v.strip()):
            return "https://example.com"
        return str(v).strip()

    @model_validator(mode="after")
    def enrich_identity_from_onboarding(self) -> BrandMaster:
        """Backfill missing identity mission/tagline/audience/keywords from `onboarding` metadata when present."""
        if self.onboarding:
            if not self.identity.mission and self.onboarding.summary:
                self.identity.mission = self.onboarding.summary
            if not self.identity.tagline and self.onboarding.summary:
                # Create a concise tagline from the first clause or summary
                summary = self.onboarding.summary.strip()
                self.identity.tagline = summary if len(summary) <= 85 else summary[:82].rstrip() + "..."
            if not self.identity.target_audience and self.onboarding.sector:
                sec = self.onboarding.sector
                parts = [p for p in (sec.category, sec.family, sec.sector) if p]
                if parts:
                    self.identity.target_audience = f"{parts[0]} & {parts[-1]} customers"
            if not self.identity.keywords and self.onboarding.sector:
                sec = self.onboarding.sector
                kw = [
                    p.lower()
                    for p in (sec.category, sec.family, sec.sector)
                    if p and p.lower() not in {"other", "general"}
                ]
                self.identity.keywords = list(dict.fromkeys(kw))
        return self

    def to_css_variables(self) -> dict[str, str]:
        """Compile all visual tokens into a flat CSS custom property dictionary."""
        css_vars: dict[str, str] = {}
        css_vars.update(self.visuals.colors.to_css_variables())
        css_vars.update(self.visuals.typography.to_css_variables())
        css_vars["--brand-border-radius"] = self.visuals.layout_preferences.border_radius
        return css_vars


class BrandPatchRequest(BaseModel):
    """Partial update payload for Ivan's interactive brand controls, Sebastian's onboarding, or Advisor patches."""

    brand_id: str | None = None
    source_url: str | None = None
    identity: dict[str, Any] | None = None
    visuals: dict[str, Any] | None = None
    learned_preferences: dict[str, Any] | None = None
    onboarding: dict[str, Any] | None = None
    append_presentation_rules: list[str] | None = None
    append_visual_edit_rules: list[str] | None = None
