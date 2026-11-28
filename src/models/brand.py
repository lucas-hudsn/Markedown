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
        def _to_slide_size(val: str, role: str) -> str:
            raw = val.strip().lower()
            if raw.endswith("pt"):
                try:
                    pts = float(raw[:-2].strip())
                    if role == "h1":
                        return f"{round(max(2.6, min(3.5, (pts / 10.5) * 1.12)), 2)}rem"
                    if role == "h2":
                        return f"{round(max(1.9, min(2.5, (pts / 10.5) * 1.05)), 2)}rem"
                    return f"{round(max(1.12, min(1.3, (pts / 10.5) * 1.12)), 2)}rem"
                except ValueError:
                    pass
            return val

        return {
            "--brand-font-heading": f"'{self.heading_font}', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
            "--brand-font-body": f"'{self.body_font}', Georgia, -apple-system, BlinkMacSystemFont, serif",
            "--brand-font-mono": f"'{self.mono_font}', 'SFMono-Regular', Consolas, monospace",
            "--brand-scale-h1": self.scale.h1,
            "--brand-scale-h2": self.scale.h2,
            "--brand-scale-body": self.scale.body,
            "--brand-slide-h1": _to_slide_size(self.scale.h1, "h1"),
            "--brand-slide-h2": _to_slide_size(self.scale.h2, "h2"),
            "--brand-slide-body": _to_slide_size(self.scale.body, "body"),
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


class PhotographyGrammar(BaseModel):
    """Deterministic lighting, lens, and color-grading rules for Nano Banana 2.1 / Pro."""

    model_config = ConfigDict(extra="allow")

    lighting_style: Literal[
        "high-key-clinical-daylight",
        "dark-studio-rim-lit",
        "industrial-shopfloor-natural",
        "warm-editorial-directional",
        "clean-architectural-diffused",
    ] = "high-key-clinical-daylight"
    color_temperature: Literal["cool-6500k", "neutral-5600k", "warm-4800k"] = "neutral-5600k"
    subject_framing: Literal[
        "macro-precision-detail",
        "isometric-product-cutout",
        "contextual-workspace-hero",
        "human-in-the-loop-operations",
    ] = "macro-precision-detail"
    background_treatment: Literal[
        "pure-paper-isolated",
        "brand-primary-dark-stage",
        "subtle-surface-gradient",
        "shallow-dof-environment",
    ] = "brand-primary-dark-stage"
    surface_materials: list[str] = Field(
        default_factory=lambda: ["brushed CNC aluminum", "anodized steel", "matte technical paper"],
        description="Material textures injected into Nano Banana product/logo compositing prompts",
    )


class IconographyGrammar(BaseModel):
    """Vector stroke, join, and fill geometry for all slide & document icons."""

    model_config = ConfigDict(extra="allow")

    stroke_weight_px: Literal["1.25px", "1.5px", "1.75px", "2.0px"] = "1.5px"
    corner_join: Literal["miter", "round", "bevel"] = "miter"
    line_cap: Literal["square", "butt", "round"] = "square"
    fill_mode: Literal["monoline-stroke", "duotone-accent-fill", "solid-geometric"] = "monoline-stroke"
    grid_size_px: Literal[16, 20, 24] = 24


class DiagramGrammar(BaseModel):
    """Technical diagramming & data visualization conventions for SVG & slide generators."""

    model_config = ConfigDict(extra="allow")

    archetype: Literal[
        "orthographic-cad-dimensioned",
        "isometric-30deg-exploded",
        "system-architecture-block",
        "process-pipeline-chevron",
        "minimal-kpi-sparkline",
    ] = "orthographic-cad-dimensioned"
    connector_style: Literal["orthogonal-90deg", "straight-vector", "curved-bezier"] = "orthogonal-90deg"
    annotation_format: Literal[
        "monospace-callout-with-leader-line",
        "inline-pill-badge",
        "numbered-legend-index",
    ] = "monospace-callout-with-leader-line"
    show_grid_backdrop: bool = True


class VisualGrammar(BaseModel):
    """Complete Visual DNA specification stored on `BrandVisuals.grammar`."""

    model_config = ConfigDict(extra="allow")

    photography: PhotographyGrammar = Field(default_factory=PhotographyGrammar)
    iconography: IconographyGrammar = Field(default_factory=IconographyGrammar)
    diagram: DiagramGrammar = Field(default_factory=DiagramGrammar)


class MarketLocaleProfile(BaseModel):
    """Regional formatting, print layout, and cultural persuasion rules."""

    model_config = ConfigDict(extra="allow")

    locale_code: str = Field(default="en-DE", description="BCP-47 locale tag")
    region_archetype: Literal[
        "dach_industrial_b2b",
        "uk_eu_enterprise",
        "us_enterprise_b2b",
        "global_velocity_b2c",
    ] = "dach_industrial_b2b"
    document_layout_standard: Literal[
        "din_5008_form_b", "iso_a4_commercial", "us_letter_executive"
    ] = "din_5008_form_b"
    measurement_system: Literal["metric_si_strict", "imperial_us", "dual_metric_imperial"] = (
        "metric_si_strict"
    )
    currency_symbol: str = "€"
    salutation_register: Literal[
        "formal_title_last_name", "professional_first_name", "direct_casual"
    ] = "formal_title_last_name"
    persuasion_style: Literal[
        "understated_engineering_proof",
        "compliance_and_tco_governance",
        "roi_multiplier_and_velocity",
        "aspirational_lifestyle_outcome",
    ] = "understated_engineering_proof"
    cultural_dont_phrases: list[str] = Field(
        default_factory=lambda: [
            "10x your",
            "crush your goals",
            "game-changer",
            "supercharge",
            "no-brainer",
        ]
    )


class MarketPersona(BaseModel):
    """Structured Ideal Customer Profile (ICP) & buyer persona."""

    model_config = ConfigDict(extra="allow")

    persona_id: str = Field(default="primary-icp", description="Slug ID for the persona")
    role_title: str = Field(
        default="Technical Decision Maker",
        description="e.g., 'VP of Manufacturing Engineering' or 'Lead Technical Buyer'",
    )
    company_profile: str = Field(
        default="",
        description="e.g., 'Mid-market DACH industrial OEMs (200-2,000 employees)'",
    )
    pain_points: list[str] = Field(
        default_factory=list,
        description="Top 2-4 concrete operational bottlenecks or frustrations",
    )
    evaluation_metrics: list[str] = Field(
        default_factory=list,
        description="Metrics this buyer judges vendors on (e.g., '±0.01mm tolerance', 'lead time < 6 wks', 'TCO')",
    )
    objections: list[str] = Field(
        default_factory=list,
        description="Common buying objections that presentations/offers must preempt",
    )


class MessagingPillar(BaseModel):
    """Core value pillar backed by verifiable proof points."""

    model_config = ConfigDict(extra="allow")

    pillar_id: str = Field(default="pillar-1", description="Slug identifier")
    title: str = Field(
        default="Core Capability",
        description="Short pillar headline (2-5 words), e.g., 'Zero-Defect Metrology'",
    )
    value_claim: str = Field(default="", description="1-sentence explanation of customer benefit")
    proof_points: list[str] = Field(
        default_factory=list,
        description="Quantified metrics, certifications, or concrete technical capabilities",
    )
    example_metric: str = Field(
        default="",
        description="Headline KPI token for cards (e.g., '± 0.01 mm', '99.8%', '6 Wks')",
    )


class CompetitorPositioning(BaseModel):
    """Competitive whitespace and status-quo comparison baseline."""

    model_config = ConfigDict(extra="allow")

    competitor_or_status_quo: str = Field(
        default="Industry Status Quo",
        description="Named competitor or status-quo approach (e.g., 'Legacy Job Shops')",
    )
    their_weakness: str = Field(
        default="",
        description="Where the status quo/competitor falls short",
    )
    our_advantage: str = Field(
        default="",
        description="How this brand wins directly",
    )
    comparison_dimension: str = Field(
        default="Core Capability",
        description="Dimension label for comparison_table slides",
    )
    avoid_visual_cues: list[str] = Field(
        default_factory=list,
        description="Competitor hex colors or visual tropes to avoid",
    )


class VoiceProfile(BaseModel):
    """Calibrated 4-axis voice sliders and copywriting guardrails."""

    model_config = ConfigDict(extra="allow")

    formality: int = Field(default=4, ge=1, le=5, description="1=Conversational .. 5=Institutional")
    technicality: int = Field(default=4, ge=1, le=5, description="1=Plain Outcome .. 5=Deep Spec/Engineering")
    boldness: int = Field(default=3, ge=1, le=5, description="1=Conservative .. 5=Challenger/Provocative")
    warmth: int = Field(default=2, ge=1, le=5, description="1=Clinical/Objective .. 5=Empathetic/Warm")
    preferred_vocabulary: list[str] = Field(
        default_factory=list, description="Domain terms & verbs to favor"
    )
    banned_phrases: list[str] = Field(
        default_factory=lambda: ["synergy", "world-class", "cutting-edge", "seamlessly", "game-changer"],
        description="Clichés and off-brand phrases to block in lint checks",
    )


class PillarScore(BaseModel):
    """Completeness diagnostic for a single brand pillar."""

    model_config = ConfigDict(extra="allow")

    pillar_id: Literal[
        "core_identity",
        "target_market_icp",
        "visual_accessibility",
        "typography_hierarchy",
        "voice_messaging_proofs",
        "guardrails_constraints",
    ]
    label: str
    score: int = Field(ge=0, le=100)
    weight: float = Field(ge=0.0, le=1.0)
    status: Literal["strong", "needs_refinement", "critical_gap"]
    missing_signals: list[str] = Field(default_factory=list)
    recommended_questions: list[str] = Field(default_factory=list)


class BrandCompletenessReport(BaseModel):
    """Holistic 6-pillar readiness report stored on `BrandMaster.onboarding.completeness`."""

    model_config = ConfigDict(extra="allow")

    overall_score: int = Field(ge=0, le=100)
    market_ready: bool = Field(description="True if overall_score >= 80 and all pillars >= 60")
    arrival_scenario: Literal[
        "A_ugly_or_thin_web",
        "B_unstructured_pdfs",
        "C_zero_assets",
        "D_complete_brand",
    ] = "B_unstructured_pdfs"
    pillars: list[PillarScore] = Field(default_factory=list)
    blocking_gaps: list[str] = Field(default_factory=list)
    auto_enriched_fields: list[str] = Field(default_factory=list)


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
    personas: list[MarketPersona] = Field(
        default_factory=list,
        description="Structured Ideal Customer Profile (ICP) buyer personas",
    )
    messaging_pillars: list[MessagingPillar] = Field(
        default_factory=list,
        description="Core value pillars backed by verifiable proof points",
    )
    competitor_positioning: list[CompetitorPositioning] = Field(
        default_factory=list,
        description="Competitive whitespace & status-quo comparison rows",
    )
    voice_profile: VoiceProfile = Field(
        default_factory=VoiceProfile,
        description="Calibrated 4-axis voice sliders and vocabulary guardrails",
    )
    locale_profile: MarketLocaleProfile = Field(
        default_factory=MarketLocaleProfile,
        description="Regional formatting, DIN/ISO print layout, and cultural persuasion rules",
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
    grammar: VisualGrammar = Field(
        default_factory=VisualGrammar,
        description="Photography lighting, iconography geometry, and diagramming conventions",
    )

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
    completeness: BrandCompletenessReport | None = Field(
        default=None,
        description="6-pillar holistic brand readiness diagnostic report",
    )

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
        """Backfill missing identity mission/tagline/audience/keywords and harmonize unfound tokens from `onboarding` metadata."""
        if self.onboarding:
            summary = (self.onboarding.summary or "").strip()
            if not self.identity.mission and summary:
                self.identity.mission = summary

            if not self.identity.tagline and summary:
                # Strip leading brand name if summary begins with it so headlines never repeat the company name twice
                cleaned = summary
                if cleaned.lower().startswith(self.identity.name.lower()):
                    cleaned = cleaned[len(self.identity.name) :].strip(" :,-–—")
                for verb in ("manufactures ", "produces ", "provides ", "builds ", "delivers ", "offers "):
                    if cleaned.lower().startswith(verb):
                        cleaned = cleaned[len(verb) :].strip()
                        break
                if cleaned:
                    cleaned = cleaned[0].upper() + cleaned[1:]
                cleaned = cleaned.rstrip(".")
                if len(cleaned) > 80:
                    words = cleaned[:80].rsplit(" ", 1)[0]
                    cleaned = words.rstrip(",;:")
                self.identity.tagline = cleaned or summary

            if not self.identity.target_audience:
                # Extract explicit "for <audience>" from summary if present
                for_match = re.search(r"\bfor\s+([^.;,]+)", summary, re.IGNORECASE)
                if for_match:
                    extracted_aud = for_match.group(1).strip()
                    self.identity.target_audience = (
                        extracted_aud[0].upper() + extracted_aud[1:]
                        if extracted_aud
                        else "Industrial & commercial buyers"
                    )
                elif self.onboarding.sector:
                    sec = self.onboarding.sector
                    cat = sec.category or sec.family or sec.sector
                    self.identity.target_audience = f"{cat} buyers & engineering teams"

            if not self.identity.keywords:
                kw: list[str] = []
                if self.onboarding.sector:
                    sec = self.onboarding.sector
                    for p in (sec.category, sec.family):
                        if p and p.lower() not in {"other", "general"} and p.lower() not in [x.lower() for x in kw]:
                            kw.append(p)
                for doc in self.onboarding.document_plan[:4]:
                    label = doc.label.split("(")[0].strip()
                    if label and label.lower() not in [x.lower() for x in kw]:
                        kw.append(label)
                if kw:
                    self.identity.keywords = kw[:5]

            # Harmonize unfound secondary/surface colors and h2 print scale in OKLCH space so they never clash with onboarding tokens
            from src.design_tools.color_math import derive_oklch_companion_tokens

            fs = self.onboarding.field_status
            avoid_list = list(self.onboarding.avoid.colors)
            companions = derive_oklch_companion_tokens(
                primary_hex=self.visuals.colors.primary,
                accent_hex=self.visuals.colors.accent,
                text_hex=self.visuals.colors.text_primary,
                background_hex=self.visuals.colors.background,
                avoid_colors=avoid_list,
            )
            if fs.get("visuals.colors.secondary") == "not_found" and self.visuals.colors.secondary == "#3B82F6":
                self.visuals.colors.secondary = companions["secondary"]
            if fs.get("visuals.colors.surface") == "not_found":
                self.visuals.colors.surface = companions["surface"]
            if fs.get("visuals.layout_preferences") == "not_found":
                # Print/PDF-measured brands default to crisp 0px Swiss specimen geometry rather than rounded SaaS cards
                if self.visuals.layout_preferences.border_radius == "8px":
                    self.visuals.layout_preferences.border_radius = "0px"
                if self.visuals.layout_preferences.style_archetype == "minimal-technical":
                    self.visuals.layout_preferences.style_archetype = "swiss-editorial-specimen"
            if (
                fs.get("visuals.typography.scale.h2") == "not_found"
                and self.visuals.typography.scale.h1.lower().endswith("pt")
            ):
                self.visuals.typography.scale.h2 = "18pt"
        return self

    def to_css_variables(self) -> dict[str, str]:
        """Compile all visual tokens into a flat CSS custom property dictionary."""
        from src.design_tools.color_math import derive_oklch_companion_tokens

        avoid_list = list(self.onboarding.avoid.colors) if self.onboarding else []
        companions = derive_oklch_companion_tokens(
            primary_hex=self.visuals.colors.primary,
            accent_hex=self.visuals.colors.accent,
            text_hex=self.visuals.colors.text_primary,
            background_hex=self.visuals.colors.background,
            avoid_colors=avoid_list,
        )
        css_vars: dict[str, str] = {}
        css_vars.update(self.visuals.colors.to_css_variables())
        css_vars.update(self.visuals.typography.to_css_variables())
        css_vars["--brand-border-radius"] = self.visuals.layout_preferences.border_radius
        css_vars["--brand-border"] = companions["border"]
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
