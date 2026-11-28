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


class ColorSwatchSpec(BaseModel):
    """Cross-medium color swatch with digital, perceptual, and industrial print specifications."""

    model_config = ConfigDict(extra="allow")

    token_path: str = Field(..., description="W3C DTCG path, e.g. 'color.primary'")
    name: str = Field(..., description="Human-readable swatch name, e.g. 'Signal Blue'")
    hex: str = Field(..., description="Canonical sRGB hex value")
    rgb: str = Field(default="", description="sRGB triplet, e.g. 'rgb(0, 80, 216)'")
    oklch: str = Field(default="", description="Perceptual OKLCH coordinate")
    cmyk: str = Field(default="", description="CMYK print process equivalent, e.g. '100 / 63 / 0 / 15'")
    pantone: str | None = Field(default=None, description="Closest Pantone Coated spot equivalent")
    ral: str | None = Field(default=None, description="Closest RAL Classic industrial coating equivalent")
    role: str = Field(default="", description="Semantic role in the design system")
    usage_ratio_target: str = Field(default="", description="Target page/surface share, e.g. '8%' or '≤ 2%'")
    allowed_contexts: list[str] = Field(default_factory=list)
    forbidden_contexts: list[str] = Field(default_factory=list)
    provenance: str = Field(default="confirmed")


class SemanticStatusColors(BaseModel):
    """Functional UI, QA inspection, and document status tokens."""

    model_config = ConfigDict(extra="allow")

    success: str = "#1E7B4F"
    success_surface: str = "#E2F3EA"
    warning: str = "#FFB000"
    warning_text: str = "#8C5E00"
    warning_surface: str = "#FFF8E1"
    error: str = "#B3261E"
    error_surface: str = "#FBE4E1"
    info: str = "#0050D8"
    info_surface: str = "#EBF2FF"
    border_default: str = "#D5DAE0"
    border_strong: str = "#8A94A0"
    focus_ring: str = "#0050D8"


class AccessibleColorPairing(BaseModel):
    """Pre-verified foreground/background WCAG 2.2 pairing."""

    model_config = ConfigDict(extra="allow")

    pair_name: str
    foreground_token: str
    foreground_hex: str
    background_token: str
    background_hex: str
    contrast_ratio: float
    wcag_rating: Literal["AAA", "AA", "AA-Large", "FAIL"] = "AA"
    approved_usage: str = ""


class ExtendedColorSystem(BaseModel):
    """Complete multi-tier W3C DTCG color architecture (primitives, print codes, dark HMI, data viz, WCAG)."""

    model_config = ConfigDict(extra="allow")

    swatches: list[ColorSwatchSpec] = Field(default_factory=list)
    tonal_scales: dict[str, dict[str, str]] = Field(
        default_factory=dict,
        description="OKLCH-calibrated 50–950 tonal scales per color family (primary, accent, neutral)",
    )
    semantic_status: SemanticStatusColors = Field(default_factory=SemanticStatusColors)
    dark_mode_tokens: dict[str, str] = Field(
        default_factory=dict,
        description="Dark slide / industrial HMI color surface mappings",
    )
    data_visualization_palette: list[str] = Field(
        default_factory=list,
        description="Ordered, colorblind-safe chart and telemetry series hexes",
    )
    approved_pairings: list[AccessibleColorPairing] = Field(default_factory=list)
    color_rationing_rules: list[str] = Field(
        default_factory=list,
        description="Strict surface proportion and accent rationing constraints",
    )


class TypeStyleToken(BaseModel):
    """W3C DTCG composite typography token for a specific print, web, or slide role."""

    model_config = ConfigDict(extra="allow")

    font_family: str
    font_size: str
    font_weight: int = 400
    line_height: float | str = 1.5
    letter_spacing: str = "0em"
    text_transform: str = "none"
    font_variant_numeric: str = "normal"
    usage: str = ""


class FontFamilyMeta(BaseModel):
    """Font stack, licensing, and fallback metadata."""

    model_config = ConfigDict(extra="allow")

    name: str
    fallback_stack: str
    source: Literal["system", "google_fonts", "self_hosted", "commercial_license"] = "system"
    weights_available: list[int] = Field(default_factory=lambda: [400, 700])
    license_note: str = ""


class Typography(BaseModel):
    """Brand font families, print/web/slide scale, and W3C DTCG composite type styles."""

    model_config = ConfigDict(extra="allow")

    heading_font: str = Field(default="Inter", description="Font family for slide/section headings")
    body_font: str = Field(default="Plus Jakarta Sans", description="Font family for body copy")
    editorial_font: str | None = Field(
        default=None,
        description="Optional editorial serif/display companion font (e.g. 'Tiempos Text' paired with 'ABC Diatype')",
    )
    mono_font: str = Field(default="JetBrains Mono", description="Font family for code/metrics")
    scale: TypographyScale = Field(default_factory=TypographyScale)
    font_stacks: dict[str, FontFamilyMeta] = Field(
        default_factory=dict,
        description="Fallback stacks, weights, and licensing metadata for heading, body, and mono fonts",
    )
    type_styles: dict[str, TypeStyleToken] = Field(
        default_factory=dict,
        description="Composite DTCG typography styles (display, h1_print, h1_slide, h2_print, body_print, kicker, table_numeric, etc.)",
    )
    typographic_rules: list[str] = Field(
        default_factory=list,
        description="Alignment, tabular-numeral, line-length, and micro-typography directives",
    )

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

    def to_css_variables(self, avoid_fonts: list[str] | None = None) -> dict[str, str]:
        banned_lower = {f.strip().lower() for f in (avoid_fonts or []) if f}

        def _is_serif_font(name: str) -> bool:
            low = name.lower()
            return any(
                k in low
                for k in (
                    "serif",
                    "tiempos",
                    "georgia",
                    "garamond",
                    "times",
                    "palatino",
                    "baskerville",
                    "newsreader",
                    "playfair",
                    "merriweather",
                    "lora",
                    "caslon",
                    "iowan",
                )
            )

        def _build_stack(primary: str, kind: str) -> str:
            parts: list[str] = [f"'{primary}'"]
            low = primary.lower()
            if kind == "mono":
                fallbacks = ["'JetBrains Mono'", "'SFMono-Regular'", "Consolas", "monospace"]
            elif kind == "editorial" or _is_serif_font(primary):
                fallbacks = [
                    "'Tiempos Text'",
                    "'Newsreader'",
                    "'Source Serif 4'",
                    "'Iowan Old Style'",
                    "Georgia",
                    "serif",
                ]
                if "tiempos" not in low:
                    fallbacks = [f for f in fallbacks if "Tiempos" not in f]
            else:
                fallbacks = [
                    "'Inter'",
                    "'DM Sans'",
                    "-apple-system",
                    "BlinkMacSystemFont",
                    "'Helvetica Neue'",
                    "'Segoe UI'",
                    "sans-serif",
                ]
                if "helvetica" in low:
                    fallbacks = ["-apple-system", "BlinkMacSystemFont", "'Segoe UI'", "sans-serif"]
            for fb in fallbacks:
                clean_fb = fb.strip("'\"").lower()
                if clean_fb == low or clean_fb in banned_lower:
                    continue
                parts.append(fb)
            return ", ".join(parts)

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
            if raw.endswith("px"):
                try:
                    px = float(raw[:-2].strip())
                    if role == "h1":
                        return f"{round(max(2.8, min(3.8, px / 16.0)), 2)}rem"
                    if role == "h2":
                        return f"{round(max(2.1, min(2.8, px / 16.0 * 1.12)), 2)}rem"
                    return f"{round(max(1.05, min(1.25, px / 16.0 * 1.08)), 2)}rem"
                except ValueError:
                    pass
            return val

        editorial_name = self.editorial_font or (
            self.body_font if _is_serif_font(self.body_font) else "Newsreader"
        )
        return {
            "--brand-font-heading": _build_stack(self.heading_font, "heading"),
            "--brand-font-body": _build_stack(self.body_font, "body"),
            "--brand-font-editorial": _build_stack(editorial_name, "editorial"),
            "--brand-font-mono": _build_stack(self.mono_font, "mono"),
            "--brand-scale-h1": self.scale.h1,
            "--brand-scale-h2": self.scale.h2,
            "--brand-scale-body": self.scale.body,
            "--brand-slide-h1": _to_slide_size(self.scale.h1, "h1"),
            "--brand-slide-h2": _to_slide_size(self.scale.h2, "h2"),
            "--brand-slide-body": _to_slide_size(self.scale.body, "body"),
        }


class BrandVisualAsset(BaseModel):
    """Structured brand media asset (photography, background texture, pattern, CAD render, or hero image)."""

    model_config = ConfigDict(extra="allow")

    asset_id: str
    url: str
    category: Literal[
        "hero_photo",
        "background_photo",
        "background_pattern",
        "product_photo",
        "metrology_photo",
        "surface_texture",
        "technical_diagram",
    ] = "hero_photo"
    title: str = ""
    alt_text: str = ""
    aspect_ratio: str = "16:9"
    dominant_surface: Literal["light", "dark", "neutral"] = "light"
    recommended_contexts: list[str] = Field(default_factory=list)
    overlay_scrim_rule: str = ""
    provenance: str = "brand_studio"


class LogoGuidelines(BaseModel):
    """Formal logo lockup geometry, clearspace, sizing, and misuse constraints."""

    model_config = ConfigDict(extra="allow")

    mark_description: str = ""
    clearspace_rule: str = "Maintain minimum clearspace equal to 1x mark height on all four sides."
    minimum_size_print_mm: dict[str, float] = Field(
        default_factory=lambda: {"mark_only": 11.0, "full_lockup_width": 45.0}
    )
    minimum_size_digital_px: dict[str, int] = Field(
        default_factory=lambda: {"mark_only": 24, "full_lockup_width": 140}
    )
    allowed_backgrounds_light_logo: list[str] = Field(default_factory=lambda: ["#FFFFFF", "#F4F6F9"])
    allowed_backgrounds_dark_logo: list[str] = Field(default_factory=lambda: ["#0050D8", "#003A9B", "#1F2933"])
    misuse_rules: list[str] = Field(default_factory=list)


class BrandAssets(BaseModel):
    """Scraped, curated, and generated brand logos, background imagery, and visual assets."""

    model_config = ConfigDict(extra="allow")

    logo_light: str | None = Field(
        default=None, description="Primary horizontal logo URL/path for light backgrounds"
    )
    logo_dark: str | None = Field(
        default=None, description="Inverted horizontal logo URL/path for dark backgrounds"
    )
    logo_stacked_light: str | None = Field(
        default=None, description="Stacked/vertical logo lockup for square placements and covers"
    )
    logo_mark: str | None = Field(
        default=None, description="Standalone geometric brand mark/monogram URL/path"
    )
    logo_mono_black: str | None = Field(
        default=None, description="Single-ink monochrome logo for 1-color print, cartons, and laser etching"
    )
    favicon: str | None = Field(default=None, description="Brand favicon URL/path")
    hero_images: list[str] = Field(
        default_factory=list, description="Primary hero/product image URLs or web-safe paths"
    )
    background_images: list[BrandVisualAsset] = Field(
        default_factory=list,
        description="Structured catalog of hero photos, environmental backgrounds, metrology shots, and surface patterns",
    )
    generated_assets: list[str] = Field(
        default_factory=list,
        description="Nano Banana 2 / Pro generated or edited asset URLs/paths",
    )
    logo_guidelines: LogoGuidelines | None = Field(
        default=None,
        description="Clearspace, minimum sizing, background polarity, and misuse rules for brand marks",
    )

    @field_validator("hero_images", "generated_assets", mode="before")
    @classmethod
    def coerce_null_list(cls, v: Any) -> list[str]:
        if v is None:
            return []
        return [str(x) for x in v if x is not None]

    @field_validator("background_images", mode="before")
    @classmethod
    def coerce_null_bg_list(cls, v: Any) -> list[Any]:
        return v if v is not None else []


class DIN5008PrintGrid(BaseModel):
    """Exact DIN 5008 Form B / ISO 216 A4 geometric specification for German business stationery."""

    model_config = ConfigDict(extra="allow")

    standard: str = "DIN 5008 Form B (ISO 216 A4)"
    page_width_mm: float = 210.0
    page_height_mm: float = 297.0
    margin_left_mm: float = 25.0
    margin_right_mm: float = 20.0
    margin_top_header_zone_mm: float = 45.0
    margin_bottom_mm: float = 20.0
    address_field_mm: dict[str, float] = Field(
        default_factory=lambda: {"x": 20.0, "y": 45.0, "width": 85.0, "height": 45.0}
    )
    info_block_mm: dict[str, float] = Field(
        default_factory=lambda: {"x": 125.0, "y": 50.0, "max_width": 75.0}
    )
    fold_marks_from_top_mm: list[float] = Field(default_factory=lambda: [105.0, 210.0])
    punch_mark_from_top_mm: float = 148.5


class SpatialAndSurfaceTokens(BaseModel):
    """Spacing scale, border radii, stroke weights, elevation, grids, breakpoints, and omitted styles."""

    model_config = ConfigDict(extra="allow")

    base_unit_px: int = 8
    spacing_scale: dict[str, str] = Field(default_factory=dict)
    radii: dict[str, str] = Field(default_factory=dict)
    borders: dict[str, str] = Field(default_factory=dict)
    elevation: dict[str, str] = Field(default_factory=dict)
    grid_web: dict[str, Any] = Field(default_factory=dict)
    grid_slide_16x9: dict[str, Any] = Field(default_factory=dict)
    print_din_5008: DIN5008PrintGrid | None = None
    breakpoints: dict[str, str] = Field(default_factory=dict)
    omitted_styles: list[dict[str, str]] = Field(
        default_factory=list,
        description="Explicitly forbidden visual styles (e.g. gradients, pill badges, drop shadows) with rationale",
    )


class SonicDNA(BaseModel):
    """Brand voice synthesis, acoustic prosody, and sonic mnemonic specification."""

    model_config = ConfigDict(extra="allow")

    voice_persona: str = "Charon"
    speaking_wpm: int = 138
    clause_pause_ms: int = 280
    metric_callout_pause_ms: int = 420
    acoustic_environment: str = "dry-studio-close-mic"
    sonic_chime_frequencies_hz: list[float] = Field(default_factory=lambda: [293.66, 440.0, 659.25])
    prosody_directive: str = (
        "Read technical units and tolerances distinctly; pause 420ms before numerical proof points."
    )


class MotionDNA(BaseModel):
    """Deterministic easing curves, durations, camera choreography, and banned motion tropes."""

    model_config = ConfigDict(extra="allow")

    easing_curve_css: str = "cubic-bezier(0.22, 1, 0.36, 1)"
    easing_curve_dtcg: list[float] = Field(default_factory=lambda: [0.22, 1.0, 0.36, 1.0])
    micro_transition_ms: int = 240
    slide_reveal_ms: int = 680
    camera_movement_archetype: str = "orthographic-macro-dolly"
    genie_world_preset: str = "cleanroom-metrology-lab"
    allow_overshoot_spring: bool = False
    banned_motion_tropes: list[str] = Field(
        default_factory=lambda: [
            "elastic-spring-bounce",
            "handheld-camera-shake",
            "neon-cyberpunk-glitch",
        ]
    )


class SonicMotionDNA(BaseModel):
    """Combined sonic and motion design tokens."""

    model_config = ConfigDict(extra="allow")

    sonic: SonicDNA = Field(default_factory=SonicDNA)
    motion: MotionDNA = Field(default_factory=MotionDNA)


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


class BrandOffering(BaseModel):
    """Structured flagship product, component family, or service specification."""

    model_config = ConfigDict(extra="allow")

    offering_id: str
    name: str
    drawing_or_sku: str = ""
    materials: list[str] = Field(default_factory=list)
    key_specs: list[str] = Field(default_factory=list)
    qa_standard: str = ""
    typical_lead_time: str = ""
    reference_unit_price: str = ""


class CompanyProfile(BaseModel):
    """Structured company heritage, industrial classifications, certifications, and flagship offerings."""

    model_config = ConfigDict(extra="allow")

    legal_name: str = ""
    founded_year: int | None = None
    headquarters: str = ""
    employee_band: str = ""
    industry_codes: dict[str, str] = Field(default_factory=dict)
    brand_archetype: str = ""
    brand_values: list[str] = Field(default_factory=list)
    certifications: list[str] = Field(default_factory=list)
    flagship_offerings: list[BrandOffering] = Field(default_factory=list)
    boilerplate_short: str = ""
    boilerplate_long: str = ""


class LegalAndContactMetadata(BaseModel):
    """Mandatory German/EU imprint (Impressum), commercial terms, and contact metadata for documents."""

    model_config = ConfigDict(extra="allow")

    street_address: str = ""
    postal_code: str = ""
    city: str = ""
    country: str = ""
    commercial_register: str = ""
    managing_directors: list[str] = Field(default_factory=list)
    vat_id: str = ""
    phone: str = ""
    email_sales: str = ""
    email_engineering: str = ""
    website_url: str = ""
    terms_url: str = ""
    default_commercial_terms: dict[str, Any] = Field(default_factory=dict)
    trademark_notice: str = ""
    copyright_template: str = ""
    social_links: dict[str, str] = Field(default_factory=dict)


class VoiceRewriteExample(BaseModel):
    """Concrete on-brand vs. off-brand copywriting rewrite exemplar."""

    model_config = ConfigDict(extra="allow")

    context: str = ""
    off_brand: str
    on_brand: str
    rationale: str = ""


class VoiceProfile(BaseModel):
    """Calibrated 4-axis voice sliders, copywriting mechanics, and rewrite exemplars."""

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
    grammar_and_mechanics: list[str] = Field(
        default_factory=list,
        description="Unit formatting, punctuation, capitalization, and sentence-structure mechanics",
    )
    sample_rewrites: list[VoiceRewriteExample] = Field(
        default_factory=list,
        description="Before/after copywriting examples anchoring LLM tone",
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
    company_profile: CompanyProfile | None = Field(
        default=None,
        description="Company heritage, certifications, industry codes, boilerplate, and flagship offerings",
    )
    legal: LegalAndContactMetadata | None = Field(
        default=None,
        description="German/EU Impressum, commercial terms, VAT ID, contact channels, and copyright rules",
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
    color_system: ExtendedColorSystem | None = Field(
        default=None,
        description="Full W3C DTCG color architecture: CMYK/Pantone/RAL print specs, OKLCH tonal ramps, status tokens, dark HMI mode, data viz, and WCAG pairs",
    )
    typography: Typography = Field(default_factory=Typography)
    assets: BrandAssets = Field(default_factory=BrandAssets)
    layout_preferences: LayoutPreferences = Field(default_factory=LayoutPreferences)
    spatial_and_surface: SpatialAndSurfaceTokens | None = Field(
        default=None,
        description="Spacing scale, corner radii, hairline borders, elevation, DIN 5008 print grid, responsive breakpoints, and omitted styles",
    )
    grammar: VisualGrammar = Field(
        default_factory=VisualGrammar,
        description="Photography lighting, iconography geometry, and diagramming conventions",
    )
    sonic_motion: SonicMotionDNA | None = Field(
        default=None,
        description="Sonic voice/chime tokens and deterministic motion/easing/camera choreography",
    )
    component_tokens: dict[str, dict[str, Any]] = Field(
        default_factory=dict,
        description="Declarative W3C-style token bindings for buttons, cards, technical tables, callouts, and headers",
    )
    channel_guidelines: dict[str, dict[str, Any]] = Field(
        default_factory=dict,
        description="Channel-specific execution constraints across presentations, print documents, web, email, and merchandise",
    )

    @field_validator("colors", "typography", "assets", "layout_preferences", mode="before")
    @classmethod
    def coerce_null_nested(cls, v: Any) -> Any:
        return v if v is not None else {}


class BrandMeta(BaseModel):
    """Design system versioning, governance, and compliance metadata."""

    model_config = ConfigDict(extra="allow")

    schema_version: str = "markedown.brand/v2.0"
    brand_version: str = "3.1.0"
    design_system_name: str = ""
    status: Literal["draft", "active", "archived"] = "active"
    maintainers: list[str] = Field(default_factory=list)
    accessibility_standard: str = "WCAG_2.2_AA"
    source_authority: str = ""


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
    document_rules: list[str] = Field(
        default_factory=list,
        description="Rules enforced on A4 print/PDF offers, datasheets, invoices, and delivery notes",
    )
    copywriting_rules: list[str] = Field(
        default_factory=list,
        description="Rules enforced on inline copy edits, headlines, and technical descriptions",
    )

    @field_validator(
        "presentation_rules", "visual_edit_rules", "document_rules", "copywriting_rules", mode="before"
    )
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


class OnboardingPaletteSwatch(BaseModel):
    """Named color swatch extracted during Sebastian's onboarding."""

    model_config = ConfigDict(extra="allow")

    token: str = ""
    name: str | None = None
    value: str
    status: str = "declared"


class OnboardingTypeScaleRow(BaseModel):
    """Declared or measured typography scale row extracted during Sebastian's onboarding."""

    model_config = ConfigDict(extra="allow")

    role: str = ""
    font: str = ""
    weight: int = 400
    size: str = ""
    line_height: str = ""


class OnboardingExtension(BaseModel):
    """Extension object written by Sebastian's onboarding app (`onboarding` top-level key)."""

    model_config = ConfigDict(extra="allow")

    note: str | None = None
    summary: str | None = None
    vision: str | None = None
    sector: OnboardingSector | None = None
    palette: list[OnboardingPaletteSwatch] = Field(default_factory=list)
    type_scale: list[OnboardingTypeScaleRow] = Field(default_factory=list)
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

    @field_validator("document_plan", "sources", "palette", "type_scale", mode="before")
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
    meta: BrandMeta | None = Field(
        default=None,
        description="Design system governance, semantic version, maintainers, and accessibility target",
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

            # Extract editorial serif companion font from Sebastian's onboarding type_scale if present
            if not self.visuals.typography.editorial_font and self.onboarding.type_scale:
                serif_hints = ("tiempos", "serif", "georgia", "garamond", "newsreader", "playfair", "merriweather", "lora")
                for row in self.onboarding.type_scale:
                    fname = (row.font or "").strip()
                    if fname and any(h in fname.lower() for h in serif_hints):
                        if fname.lower() == "tiempos":
                            fname = "Tiempos Text"
                        self.visuals.typography.editorial_font = fname
                        break

            # Harmonize unfound secondary/surface/text_secondary colors and layout preferences cleanly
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
            if fs.get("visuals.colors.text_secondary") == "not_found" and self.visuals.colors.text_secondary == "#475569":
                # Derive warm stone muted ink on warm offwhite/tan papers; cool neutral otherwise
                bg_hex = self.visuals.colors.background.upper()
                if bg_hex in {"#FCFAF5", "#F1EFE9", "#F7F5F0", "#FAF8F3"}:
                    self.visuals.colors.text_secondary = "#6F6C65"
                else:
                    self.visuals.colors.text_secondary = "#5B6470"

            if fs.get("visuals.layout_preferences") == "not_found":
                is_print_measured = self.visuals.typography.scale.h1.lower().endswith("pt")
                sector_blob = (
                    f"{self.onboarding.sector.sector} {self.onboarding.sector.family} {self.onboarding.sector.category}"
                    if self.onboarding.sector
                    else ""
                ).lower()
                is_industrial = any(
                    k in sector_blob for k in ("manufactur", "machine", "industrial", "engineering", "automotive")
                )
                if is_print_measured or is_industrial:
                    if self.visuals.layout_preferences.border_radius == "8px":
                        self.visuals.layout_preferences.border_radius = "0px"
                    if self.visuals.layout_preferences.style_archetype == "minimal-technical":
                        self.visuals.layout_preferences.style_archetype = "swiss-editorial-specimen"
                else:
                    if self.visuals.layout_preferences.border_radius == "8px":
                        self.visuals.layout_preferences.border_radius = "18px"
                    if self.visuals.layout_preferences.style_archetype == "minimal-technical":
                        self.visuals.layout_preferences.style_archetype = "editorial-modern"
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
        avoid_fonts = list(self.onboarding.avoid.fonts) if self.onboarding else []
        companions = derive_oklch_companion_tokens(
            primary_hex=self.visuals.colors.primary,
            accent_hex=self.visuals.colors.accent,
            text_hex=self.visuals.colors.text_primary,
            background_hex=self.visuals.colors.background,
            avoid_colors=avoid_list,
        )
        css_vars: dict[str, str] = {}
        css_vars.update(self.visuals.colors.to_css_variables())
        css_vars.update(self.visuals.typography.to_css_variables(avoid_fonts=avoid_fonts))
        css_vars["--brand-border-radius"] = self.visuals.layout_preferences.border_radius
        css_vars["--brand-border"] = companions["border"]

        # Expose extended onboarding palette swatches (Tan canvas, Light blue tint, Brand black, etc.)
        canvas_hex = self.visuals.colors.background
        primary_tint = "#CFE1FF"
        if self.onboarding and self.onboarding.palette:
            for sw in self.onboarding.palette:
                slug = re.sub(r"[^a-z0-9]+", "-", (sw.name or sw.token).lower()).strip("-")
                val = sw.value.upper() if sw.value.startswith("#") else sw.value
                if slug and val not in avoid_list:
                    css_vars[f"--brand-palette-{slug}"] = val
                if sw.token == "color.tan" or (sw.name or "").lower() == "tan":
                    canvas_hex = val
                if sw.token == "color.light-blue" or (sw.name or "").lower() == "light blue":
                    primary_tint = val
        css_vars["--brand-canvas"] = canvas_hex
        css_vars["--brand-ink-dark"] = self.visuals.colors.text_primary
        css_vars["--brand-primary-tint"] = primary_tint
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
