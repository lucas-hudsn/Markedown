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


class SlideCanvasSpec(BaseModel):
    """Canonical 16:9 slide canvas dimensions, safe-area padding, and surface colors."""

    model_config = ConfigDict(extra="allow")

    width_px: int = Field(default=1440, ge=640, le=3840)
    height_px: int = Field(default=810, ge=360, le=2160)
    padding_top: str = Field(default="60px", description="Top safe-area margin (logo top y)")
    padding_right: str = Field(default="72px", description="Right safe-area margin")
    padding_bottom: str = Field(default="66px", description="Bottom safe-area margin")
    padding_left: str = Field(default="72px", description="Left safe-area margin")
    canvas_color: str | None = Field(
        default=None, description="Default light slide canvas hex (falls back to --brand-canvas)"
    )
    cover_background: str | None = Field(
        default=None, description="Cover slide background hex (falls back to --brand-background)"
    )
    dark_background: str | None = Field(
        default=None, description="Dark slide background hex (falls back to --brand-ink-dark)"
    )

    @model_validator(mode="after")
    def enforce_valid_slide_aspect_ratio(self) -> SlideCanvasSpec:
        """Ensure slide canvas always conforms to standard widescreen/presentation aspect ratios (4:3..16:9)."""
        ratio = (self.width_px / self.height_px) if self.height_px > 0 else 0.0
        if ratio < 1.30 or ratio > 1.85:
            # Snap out-of-range portrait, square, or ultra-wide dimensions to canonical 16:9
            target_h = round(self.width_px * 9 / 16)
            self.height_px = max(360, min(2160, target_h))
        return self


class SlideChromeSpec(BaseModel):
    """Brand mark sizing, vertical header rhythm, and chrome visibility rules."""

    model_config = ConfigDict(extra="allow")

    logo_height: str = Field(default="38px", description="Top-left logo height on content slides")
    cover_logo_height: str = Field(default="52px", description="Logo height on cover slide")
    closing_logo_height: str = Field(default="55px", description="Logo height on closing slide")
    topbar_margin_bottom: str = Field(
        default="52px", description="Vertical spacing between logo bottom and eyebrow top"
    )
    eyebrow_margin_bottom: str = Field(
        default="17px", description="Vertical spacing between eyebrow and headline"
    )
    header_margin_bottom: str = Field(
        default="46px", description="Default spacing between header block and body content"
    )
    subheadline_margin_top: str = Field(
        default="14px", description="Vertical spacing between headline and editorial lead"
    )
    headline_max_width: str = Field(default="1296px")
    subheadline_max_width: str = Field(default="860px")
    show_topbar_divider: bool = Field(default=False)
    show_footer_bar: bool = Field(default=False)
    watermark_opacity: float = Field(default=0.065, ge=0.0, le=0.4)
    watermark_size: str = Field(default="420px")


class SlideSurfaceSpec(BaseModel):
    """Card radii, shadows, hairline borders, frosted glass, and ink tokens."""

    model_config = ConfigDict(extra="allow")

    card_radius: str = Field(default="18px")
    logo_tile_radius: str = Field(default="16px")
    frosted_card_radius: str = Field(default="22px")
    badge_radius: str = Field(default="11px")
    avatar_radius: str = Field(default="12px")
    card_shadow: str = Field(default="0 8px 26px rgba(37, 37, 37, 0.055)")
    logo_tile_shadow: str = Field(default="0 6px 20px rgba(37, 37, 37, 0.05)")
    card_border: str = Field(default="1px solid rgba(37, 37, 37, 0.04)")
    recessed_card_border: str = Field(default="1px solid rgba(37, 37, 37, 0.14)")
    recessed_card_background: str = Field(default="rgba(37, 37, 37, 0.015)")
    dark_hairline: str = Field(default="1px solid rgba(252, 250, 245, 0.16)")
    table_header_border: str = Field(default="1px solid rgba(37, 37, 37, 0.18)")
    table_row_border: str = Field(default="1px solid rgba(37, 37, 37, 0.11)")
    frosted_background: str = Field(default="rgba(252, 250, 245, 0.78)")
    frosted_blur: str = Field(default="18px")
    frosted_border: str = Field(default="1px solid rgba(255, 255, 255, 0.45)")
    body_ink: str = Field(default="#3D3D3D")
    eyebrow_ink: str = Field(default="#6E6E6E")
    dark_accent_ink: str = Field(default="#A9C6FF")
    bullet_size: str = Field(default="7px")
    pillar_badge_palette: list[str] = Field(
        default_factory=lambda: ["#004FE1", "#360D5F", "#AA0642"],
        description="Ordered icon-badge background hexes for three-column pillar cards",
    )


class SlideTypographySpec(BaseModel):
    """Exact slide-level typographic sizes, weights, line-heights, and tracking at canvas reference width."""

    model_config = ConfigDict(extra="allow")

    eyebrow_size: str = "19px"
    eyebrow_weight: int = 600
    eyebrow_tracking: str = "0.08em"
    headline_size: str = "54px"
    headline_weight: int = 500
    headline_line_height: str = "1.09"
    headline_tracking: str = "-0.025em"
    headline_serif_size: str = "48px"
    headline_serif_weight: int = 400
    headline_serif_line_height: str = "1.12"
    headline_dark_size: str = "60px"
    headline_proof_size: str = "48px"
    headline_proof_line_height: str = "1.14"
    headline_split_size: str = "66px"
    subheadline_size: str = "27px"
    subheadline_line_height: str = "1.30"
    split_subheadline_size: str = "30px"
    cover_eyebrow_size: str = "18px"
    cover_headline_size: str = "57px"
    cover_headline_weight: int = 500
    cover_headline_line_height: str = "1.05"
    cover_subheadline_size: str = "27px"
    cover_subheadline_line_height: str = "1.28"
    cover_meta_size: str = "18px"
    card_eyebrow_size: str = "18px"
    card_title_size: str = "28px"
    card_title_weight: int = 500
    card_motto_size: str = "21px"
    card_body_size: str = "20px"
    card_body_line_height: str = "1.46"
    card_meta_size: str = "16px"
    pillar_num_size: str = "21px"
    pillar_title_size: str = "30px"
    pillar_body_size: str = "19.5px"
    trust_label_size: str = "16px"
    trust_wordmark_size: str = "22px"
    stat_hero_size: str = "66px"
    stat_weight: int = 500
    stat_label_size: str = "19px"
    kpi_hero_size: str = "84px"
    kpi_secondary_size: str = "46px"
    kpi_sub_size: str = "17px"
    kv_key_size: str = "20px"
    kv_val_size: str = "16.5px"
    step_num_size: str = "46px"
    step_title_size: str = "26px"
    step_body_size: str = "18.5px"
    timeline_footnote_size: str = "19px"
    table_header_size: str = "18px"
    table_dimension_size: str = "23px"
    table_cell_size: str = "18.5px"
    bento_title_size: str = "26px"
    bento_motto_size: str = "20px"
    bento_body_size: str = "17.5px"
    footnote_title_size: str = "22px"
    footnote_body_size: str = "18px"
    closing_headline_size: str = "39px"
    closing_body_size: str = "19.5px"
    closing_link_size: str = "18px"


class SlideCoverLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    right_column_width: str = "443px"
    padding_top: str = "187px"
    padding_right: str = "55px"
    padding_bottom: str = "66px"
    padding_left: str = "0px"
    sub_max_width: str = "360px"
    bottom_gap: str = "24px"


class SlideSplitLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    columns_ratio: str = "0.96fr 1.04fr"
    column_gap: str = "64px"
    card_padding: str = "46px 48px"
    card_min_height: str = "520px"


class SlideDarkPillarsLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    header_margin_bottom: str = "42px"
    grid_gap: str = "34px"
    pillar_padding_top: str = "20px"
    num_margin_bottom: str = "14px"
    title_margin_bottom: str = "14px"
    trust_bar_gap: str = "76px"
    trust_items_gap: str = "28px"
    trust_padding_top: str = "24px"


class SlideSocialProofLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    logo_grid_columns: int = 4
    logo_grid_gap: str = "22px"
    logo_tile_height: str = "112px"
    logo_grid_margin_top: str = "42px"
    stats_row_gap: str = "72px"
    stats_padding_top: str = "44px"


class SlideThreeColumnLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    show_subheadline: bool = False
    header_margin_bottom: str = "56px"
    grid_gap: str = "26px"
    card_padding: str = "36px 34px"
    card_height: str = "312px"
    head_margin_bottom: str = "24px"
    badge_size: str = "42px"
    bullet_gap: str = "16px"
    footnote_margin_top: str = "24px"
    footnote_padding_top: str = "8px"
    footnote_border_top: str = "none"


class SlideContrastLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    show_subheadline: bool = False
    header_margin_bottom: str = "64px"
    grid_gap: str = "28px"
    card_padding: str = "36px 40px"
    card_height: str = "384px"
    eyebrow_margin_bottom: str = "20px"
    bullet_gap: str = "18px"


class SlideKpiSplitLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    header_margin_bottom: str = "58px"
    columns_ratio: str = "1.28fr 1fr"
    grid_gap: str = "36px"
    left_stack_gap: str = "22px"
    total_height: str = "390px"
    kpi_card_padding: str = "26px 36px"
    dark_card_padding: str = "34px 36px"
    kv_row_padding_y: str = "13px"


class SlideProcessTimelineLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    header_margin_bottom: str = "42px"
    grid_gap: str = "20px"
    card_padding: str = "30px 28px"
    card_height: str = "346px"
    step_num_margin_bottom: str = "16px"
    body_margin_top: str = "28px"
    footnote_margin_top: str = "24px"


class SlideComparisonTableLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    header_margin_bottom: str = "38px"
    column_widths: list[str] = Field(default_factory=lambda: ["22%", "36%", "42%"])
    header_padding_bottom: str = "14px"
    cell_padding_y: str = "16px"
    cell_padding_right: str = "24px"


class SlideBentoGridLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    header_margin_bottom: str = "52px"
    columns: int = 3
    rows: int = 2
    grid_gap: str = "22px"
    tile_height: str = "200px"
    card_padding: str = "24px 28px"


class SlideClosingCtaLayoutSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    overlay_padding_top: str = "197px"
    overlay_padding_x: str = "72px"
    overlay_padding_bottom: str = "66px"
    frosted_card_max_width: str = "584px"
    frosted_card_padding: str = "38px 44px"
    rule_margin: str = "22px 0 20px"
    line_margin_bottom: str = "10px"
    links_gap: str = "26px"
    links_margin_top: str = "20px"
    link_underline: bool = False


class SlideArchetypeLayoutsSpec(BaseModel):
    """Per-archetype spacing, card height, gap, and column geometry measured from reference slides."""

    model_config = ConfigDict(extra="allow")

    cover: SlideCoverLayoutSpec = Field(default_factory=SlideCoverLayoutSpec)
    split_feature: SlideSplitLayoutSpec = Field(default_factory=SlideSplitLayoutSpec)
    dark_pillars: SlideDarkPillarsLayoutSpec = Field(default_factory=SlideDarkPillarsLayoutSpec)
    social_proof_metrics: SlideSocialProofLayoutSpec = Field(
        default_factory=SlideSocialProofLayoutSpec
    )
    three_column_grid: SlideThreeColumnLayoutSpec = Field(
        default_factory=SlideThreeColumnLayoutSpec
    )
    contrast_split: SlideContrastLayoutSpec = Field(default_factory=SlideContrastLayoutSpec)
    kpi_feature_split: SlideKpiSplitLayoutSpec = Field(default_factory=SlideKpiSplitLayoutSpec)
    process_timeline: SlideProcessTimelineLayoutSpec = Field(
        default_factory=SlideProcessTimelineLayoutSpec
    )
    comparison_table: SlideComparisonTableLayoutSpec = Field(
        default_factory=SlideComparisonTableLayoutSpec
    )
    bento_grid: SlideBentoGridLayoutSpec = Field(default_factory=SlideBentoGridLayoutSpec)
    closing_cta: SlideClosingCtaLayoutSpec = Field(default_factory=SlideClosingCtaLayoutSpec)


class PresentationLayoutSpec(BaseModel):
    """Complete JSON-persisted 16:9 slide spacing, chrome, surface, typography, and archetype geometry.

    Ensures that when a brand uploads reference slides (e.g. `telli-candidate-guide.pdf`), every
    margin, padding, gap, card height, font size, radius, and shadow is stored in `master_brand.json`
    and compiled deterministically into `--slide-*` CSS custom properties.
    """

    model_config = ConfigDict(extra="allow")

    source_reference: str | None = Field(
        default=None,
        description="Filename or URL of the reference slide deck these geometry tokens were measured from",
    )
    measured_pages: int = Field(default=0, ge=0)
    provenance: Literal["measured", "declared", "confirmed", "derived", "defaulted"] = "defaulted"
    canvas: SlideCanvasSpec = Field(default_factory=SlideCanvasSpec)
    chrome: SlideChromeSpec = Field(default_factory=SlideChromeSpec)
    surface: SlideSurfaceSpec = Field(default_factory=SlideSurfaceSpec)
    typography: SlideTypographySpec = Field(default_factory=SlideTypographySpec)
    archetypes: SlideArchetypeLayoutsSpec = Field(default_factory=SlideArchetypeLayoutsSpec)

    def to_css_variables(self) -> dict[str, str]:
        """Compile all presentation layout & spacing tokens into `--slide-*` CSS custom properties."""
        cv = self.canvas
        ch = self.chrome
        sf = self.surface
        ty = self.typography
        ar = self.archetypes

        tbl_cols = list(ar.comparison_table.column_widths)
        while len(tbl_cols) < 3:
            tbl_cols.append(["22%", "36%", "42%"][len(tbl_cols)])

        css: dict[str, str] = {
            # Canvas & Safe-Area Padding
            "--slide-width": f"{cv.width_px}px",
            "--slide-height": f"{cv.height_px}px",
            "--slide-aspect-ratio": f"{cv.width_px} / {cv.height_px}",
            "--slide-pad-top": cv.padding_top,
            "--slide-pad-right": cv.padding_right,
            "--slide-pad-bottom": cv.padding_bottom,
            "--slide-pad-left": cv.padding_left,
            "--slide-padding": f"{cv.padding_top} {cv.padding_right} {cv.padding_bottom} {cv.padding_left}",
            # Chrome & Header Rhythm
            "--slide-logo-height": ch.logo_height,
            "--slide-cover-logo-height": ch.cover_logo_height,
            "--slide-closing-logo-height": ch.closing_logo_height,
            "--slide-topbar-mb": ch.topbar_margin_bottom,
            "--slide-eyebrow-mb": ch.eyebrow_margin_bottom,
            "--slide-header-mb": ch.header_margin_bottom,
            "--slide-subheadline-mt": ch.subheadline_margin_top,
            "--slide-headline-max-w": ch.headline_max_width,
            "--slide-subheadline-max-w": ch.subheadline_max_width,
            "--slide-watermark-opacity": str(ch.watermark_opacity),
            # Surface, Radii, Shadows, Borders & Inks
            "--slide-card-radius": sf.card_radius,
            "--slide-logo-tile-radius": sf.logo_tile_radius,
            "--slide-frosted-radius": sf.frosted_card_radius,
            "--slide-badge-radius": sf.badge_radius,
            "--slide-avatar-radius": sf.avatar_radius,
            "--slide-card-shadow": sf.card_shadow,
            "--slide-logo-tile-shadow": sf.logo_tile_shadow,
            "--slide-card-border": sf.card_border,
            "--slide-recessed-border": sf.recessed_card_border,
            "--slide-recessed-bg": sf.recessed_card_background,
            "--slide-dark-hairline": sf.dark_hairline,
            "--slide-table-header-border": sf.table_header_border,
            "--slide-table-row-border": sf.table_row_border,
            "--slide-frosted-bg": sf.frosted_background,
            "--slide-frosted-blur": sf.frosted_blur,
            "--slide-frosted-border": sf.frosted_border,
            "--slide-body-ink": sf.body_ink,
            "--slide-eyebrow-ink": sf.eyebrow_ink,
            "--slide-dark-accent-ink": sf.dark_accent_ink,
            "--slide-bullet-size": sf.bullet_size,
            # Typography Scale
            "--slide-eyebrow-size": ty.eyebrow_size,
            "--slide-eyebrow-weight": str(ty.eyebrow_weight),
            "--slide-eyebrow-tracking": ty.eyebrow_tracking,
            "--slide-headline-size": ty.headline_size,
            "--slide-headline-weight": str(ty.headline_weight),
            "--slide-headline-lh": ty.headline_line_height,
            "--slide-headline-tracking": ty.headline_tracking,
            "--slide-headline-serif-size": ty.headline_serif_size,
            "--slide-headline-serif-weight": str(ty.headline_serif_weight),
            "--slide-headline-serif-lh": ty.headline_serif_line_height,
            "--slide-headline-dark-size": ty.headline_dark_size,
            "--slide-headline-proof-size": ty.headline_proof_size,
            "--slide-headline-proof-lh": ty.headline_proof_line_height,
            "--slide-headline-split-size": ty.headline_split_size,
            "--slide-subheadline-size": ty.subheadline_size,
            "--slide-subheadline-lh": ty.subheadline_line_height,
            "--slide-split-subheadline-size": ty.split_subheadline_size,
            "--slide-cover-eyebrow-size": ty.cover_eyebrow_size,
            "--slide-cover-headline-size": ty.cover_headline_size,
            "--slide-cover-headline-weight": str(ty.cover_headline_weight),
            "--slide-cover-headline-lh": ty.cover_headline_line_height,
            "--slide-cover-sub-size": ty.cover_subheadline_size,
            "--slide-cover-sub-lh": ty.cover_subheadline_line_height,
            "--slide-cover-meta-size": ty.cover_meta_size,
            "--slide-card-eyebrow-size": ty.card_eyebrow_size,
            "--slide-card-title-size": ty.card_title_size,
            "--slide-card-title-weight": str(ty.card_title_weight),
            "--slide-card-motto-size": ty.card_motto_size,
            "--slide-card-body-size": ty.card_body_size,
            "--slide-card-body-lh": ty.card_body_line_height,
            "--slide-card-meta-size": ty.card_meta_size,
            "--slide-pillar-num-size": ty.pillar_num_size,
            "--slide-pillar-title-size": ty.pillar_title_size,
            "--slide-pillar-body-size": ty.pillar_body_size,
            "--slide-trust-label-size": ty.trust_label_size,
            "--slide-trust-wordmark-size": ty.trust_wordmark_size,
            "--slide-stat-hero-size": ty.stat_hero_size,
            "--slide-stat-weight": str(ty.stat_weight),
            "--slide-stat-label-size": ty.stat_label_size,
            "--slide-kpi-hero-size": ty.kpi_hero_size,
            "--slide-kpi-secondary-size": ty.kpi_secondary_size,
            "--slide-kpi-sub-size": ty.kpi_sub_size,
            "--slide-kv-key-size": ty.kv_key_size,
            "--slide-kv-val-size": ty.kv_val_size,
            "--slide-step-num-size": ty.step_num_size,
            "--slide-step-title-size": ty.step_title_size,
            "--slide-step-body-size": ty.step_body_size,
            "--slide-timeline-foot-size": ty.timeline_footnote_size,
            "--slide-table-header-size": ty.table_header_size,
            "--slide-table-dim-size": ty.table_dimension_size,
            "--slide-table-cell-size": ty.table_cell_size,
            "--slide-bento-title-size": ty.bento_title_size,
            "--slide-bento-motto-size": ty.bento_motto_size,
            "--slide-bento-body-size": ty.bento_body_size,
            "--slide-foot-title-size": ty.footnote_title_size,
            "--slide-foot-body-size": ty.footnote_body_size,
            "--slide-closing-headline-size": ty.closing_headline_size,
            "--slide-closing-body-size": ty.closing_body_size,
            "--slide-closing-link-size": ty.closing_link_size,
            # Archetype: Cover
            "--slide-cover-col-w": ar.cover.right_column_width,
            "--slide-cover-padding": f"{ar.cover.padding_top} {ar.cover.padding_right} {ar.cover.padding_bottom} {ar.cover.padding_left}",
            "--slide-cover-sub-max-w": ar.cover.sub_max_width,
            "--slide-cover-bottom-gap": ar.cover.bottom_gap,
            # Archetype: Split Feature
            "--slide-split-cols": ar.split_feature.columns_ratio,
            "--slide-split-gap": ar.split_feature.column_gap,
            "--slide-split-card-padding": ar.split_feature.card_padding,
            "--slide-split-card-min-h": ar.split_feature.card_min_height,
            # Archetype: Dark Pillars
            "--slide-dark-header-mb": ar.dark_pillars.header_margin_bottom,
            "--slide-dark-grid-gap": ar.dark_pillars.grid_gap,
            "--slide-dark-pillar-pt": ar.dark_pillars.pillar_padding_top,
            "--slide-dark-num-mb": ar.dark_pillars.num_margin_bottom,
            "--slide-dark-title-mb": ar.dark_pillars.title_margin_bottom,
            "--slide-trust-bar-gap": ar.dark_pillars.trust_bar_gap,
            "--slide-trust-items-gap": ar.dark_pillars.trust_items_gap,
            "--slide-trust-bar-pt": ar.dark_pillars.trust_padding_top,
            # Archetype: Social Proof
            "--slide-proof-cols": str(ar.social_proof_metrics.logo_grid_columns),
            "--slide-proof-grid-gap": ar.social_proof_metrics.logo_grid_gap,
            "--slide-proof-tile-h": ar.social_proof_metrics.logo_tile_height,
            "--slide-proof-grid-mt": ar.social_proof_metrics.logo_grid_margin_top,
            "--slide-proof-stats-gap": ar.social_proof_metrics.stats_row_gap,
            "--slide-proof-stats-pt": ar.social_proof_metrics.stats_padding_top,
            # Archetype: Three-Column Pillar Grid
            "--slide-3col-header-mb": ar.three_column_grid.header_margin_bottom,
            "--slide-3col-gap": ar.three_column_grid.grid_gap,
            "--slide-3col-card-padding": ar.three_column_grid.card_padding,
            "--slide-3col-card-h": ar.three_column_grid.card_height,
            "--slide-3col-head-mb": ar.three_column_grid.head_margin_bottom,
            "--slide-3col-badge-size": ar.three_column_grid.badge_size,
            "--slide-3col-bullet-gap": ar.three_column_grid.bullet_gap,
            "--slide-3col-foot-mt": ar.three_column_grid.footnote_margin_top,
            "--slide-3col-foot-pt": ar.three_column_grid.footnote_padding_top,
            "--slide-3col-foot-border": ar.three_column_grid.footnote_border_top,
            # Archetype: Two-Column Contrast
            "--slide-contrast-header-mb": ar.contrast_split.header_margin_bottom,
            "--slide-contrast-gap": ar.contrast_split.grid_gap,
            "--slide-contrast-card-padding": ar.contrast_split.card_padding,
            "--slide-contrast-card-h": ar.contrast_split.card_height,
            "--slide-contrast-eyebrow-mb": ar.contrast_split.eyebrow_margin_bottom,
            "--slide-contrast-bullet-gap": ar.contrast_split.bullet_gap,
            # Archetype: KPI Feature Split
            "--slide-kpi-header-mb": ar.kpi_feature_split.header_margin_bottom,
            "--slide-kpi-cols": ar.kpi_feature_split.columns_ratio,
            "--slide-kpi-gap": ar.kpi_feature_split.grid_gap,
            "--slide-kpi-stack-gap": ar.kpi_feature_split.left_stack_gap,
            "--slide-kpi-total-h": ar.kpi_feature_split.total_height,
            "--slide-kpi-card-padding": ar.kpi_feature_split.kpi_card_padding,
            "--slide-kpi-dark-padding": ar.kpi_feature_split.dark_card_padding,
            "--slide-kpi-kv-py": ar.kpi_feature_split.kv_row_padding_y,
            # Archetype: Process Timeline
            "--slide-timeline-header-mb": ar.process_timeline.header_margin_bottom,
            "--slide-timeline-gap": ar.process_timeline.grid_gap,
            "--slide-timeline-card-padding": ar.process_timeline.card_padding,
            "--slide-timeline-card-h": ar.process_timeline.card_height,
            "--slide-timeline-num-mb": ar.process_timeline.step_num_margin_bottom,
            "--slide-timeline-body-mt": ar.process_timeline.body_margin_top,
            "--slide-timeline-foot-mt": ar.process_timeline.footnote_margin_top,
            # Archetype: Comparison Table
            "--slide-table-header-mb": ar.comparison_table.header_margin_bottom,
            "--slide-table-col1-w": tbl_cols[0],
            "--slide-table-col2-w": tbl_cols[1],
            "--slide-table-col3-w": tbl_cols[2],
            "--slide-table-th-pb": ar.comparison_table.header_padding_bottom,
            "--slide-table-td-py": ar.comparison_table.cell_padding_y,
            "--slide-table-td-pr": ar.comparison_table.cell_padding_right,
            # Archetype: Bento Grid
            "--slide-bento-header-mb": ar.bento_grid.header_margin_bottom,
            "--slide-bento-cols": str(ar.bento_grid.columns),
            "--slide-bento-rows": str(ar.bento_grid.rows),
            "--slide-bento-gap": ar.bento_grid.grid_gap,
            "--slide-bento-tile-h": ar.bento_grid.tile_height,
            "--slide-bento-card-padding": ar.bento_grid.card_padding,
            # Archetype: Closing CTA
            "--slide-closing-padding": f"{ar.closing_cta.overlay_padding_top} {ar.closing_cta.overlay_padding_x} {ar.closing_cta.overlay_padding_bottom}",
            "--slide-closing-card-max-w": ar.closing_cta.frosted_card_max_width,
            "--slide-closing-card-padding": ar.closing_cta.frosted_card_padding,
            "--slide-closing-rule-margin": ar.closing_cta.rule_margin,
            "--slide-closing-line-mb": ar.closing_cta.line_margin_bottom,
            "--slide-closing-links-gap": ar.closing_cta.links_gap,
            "--slide-closing-links-mt": ar.closing_cta.links_margin_top,
            "--slide-closing-link-border": (
                "1px solid rgba(37, 37, 37, 0.35)" if ar.closing_cta.link_underline else "none"
            ),
        }
        return css


class SpatialAndSurfaceTokens(BaseModel):
    """Spacing scale, border radii, stroke weights, elevation, grids, presentation layout, breakpoints, and omitted styles."""

    model_config = ConfigDict(extra="allow")

    base_unit_px: int = 8
    spacing_scale: dict[str, str] = Field(default_factory=dict)
    radii: dict[str, str] = Field(default_factory=dict)
    borders: dict[str, str] = Field(default_factory=dict)
    elevation: dict[str, str] = Field(default_factory=dict)
    grid_web: dict[str, Any] = Field(default_factory=dict)
    grid_slide_16x9: dict[str, Any] = Field(default_factory=dict)
    presentation_layout: PresentationLayoutSpec | None = Field(
        default=None,
        description="Structured 16:9 slide spacing, chrome, surface, typography, and per-archetype geometry persisted in JSON",
    )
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
    """Uploaded PDF/specimen/webpage/social source measured during onboarding (with Sebastian's scope tags)."""

    model_config = ConfigDict(extra="allow")

    name: str
    kind: str = "pdf"
    url: str | None = None
    pages: int = 1
    labelled_as: str | None = None
    sha256: str = ""
    unit: str | None = None
    audience: str | None = None
    channel: str | None = None
    locale: str | None = None
    dated: str | None = None
    tool: str | None = None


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
    nothing_measured: str | None = None
    advisor: dict[str, Any] | None = Field(
        default=None,
        description="Sebastian's thin-brand advisor diagnosis, direction picks, and kept source constraints",
    )
    look_readings: list[dict[str, Any]] = Field(
        default_factory=list,
        description="Model-checked visual style & density readings across pages/covers",
    )
    social: list[dict[str, Any]] | None = Field(
        default=None,
        description="Social profile provenance and voice material extracted during onboarding",
    )
    completeness: BrandCompletenessReport | None = Field(
        default=None,
        description="6-pillar holistic brand readiness diagnostic report",
    )

    @field_validator("document_plan", "sources", "palette", "type_scale", "look_readings", mode="before")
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
    variants: dict[str, Any] | None = Field(
        default=None,
        description="Optional Sebastian contextual brand variants (`markedown.variants/v0.1`: overlays, precedence, scoped rules)",
    )
    onboarding: OnboardingExtension | None = Field(
        default=None,
        description="Optional onboarding provenance, sector taxonomy, document plan, and rejected tokens from Sebastian's onboarding app",
    )

    @field_validator("brand_id", mode="before")
    @classmethod
    def validate_brand_id_slug(cls, v: Any) -> str:
        from src.security import validate_safe_slug

        return validate_safe_slug(str(v or ""), field_name="brand_id")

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

    def get_effective_presentation_layout(self) -> PresentationLayoutSpec:
        """Resolve the effective 16:9 `PresentationLayoutSpec` from JSON tokens with backwards-compatible fallbacks.

        Resolution priority (highest wins):
        1. Explicit `visuals.spatial_and_surface.presentation_layout`
        2. Existing `visuals.spatial_and_surface` (`grid_slide_16x9`, `radii`, `borders`, `elevation`),
           `visuals.component_tokens`, `visuals.typography.type_styles`, and `visuals.layout_preferences`
        3. Sebastian v2 DTCG `tokens.component.slide` / `tokens.component.card` / `tokens.radius` if present
        4. Studio editorial defaults
        """
        sp = self.visuals.spatial_and_surface
        if sp and sp.presentation_layout is not None:
            layout = sp.presentation_layout.model_copy(deep=True)
            if not layout.canvas.canvas_color:
                layout.canvas.canvas_color = self._resolve_canvas_hex()
            if not layout.canvas.cover_background:
                layout.canvas.cover_background = self.visuals.colors.background
            if not layout.canvas.dark_background:
                layout.canvas.dark_background = self.visuals.colors.text_primary
            return layout

        layout = PresentationLayoutSpec(
            provenance="derived",
            canvas=SlideCanvasSpec(
                canvas_color=self._resolve_canvas_hex(),
                cover_background=self.visuals.colors.background,
                dark_background=self.visuals.colors.text_primary,
            ),
        )

        # Backfill from visuals.layout_preferences
        br = self.visuals.layout_preferences.border_radius
        if br:
            layout.surface.card_radius = br
        if self.visuals.colors.text_secondary:
            layout.surface.eyebrow_ink = self.visuals.colors.text_secondary

        # Backfill from Sebastian v2 `tokens.component.slide` / `tokens.component.card` if present
        extra = self.model_extra or {}
        v2_tokens = extra.get("tokens")
        if isinstance(v2_tokens, dict):
            comp = v2_tokens.get("component")
            if isinstance(comp, dict):
                v2_slide = comp.get("slide")
                if isinstance(v2_slide, dict):
                    px_val = (v2_slide.get("padding-x") or {}).get("$value")
                    py_val = (v2_slide.get("padding-y") or {}).get("$value")
                    if isinstance(px_val, dict) and "value" in px_val:
                        px_str = f"{px_val['value']}{px_val.get('unit', 'px')}"
                        layout.canvas.padding_left = px_str
                        layout.canvas.padding_right = px_str
                    if isinstance(py_val, dict) and "value" in py_val:
                        py_str = f"{py_val['value']}{py_val.get('unit', 'px')}"
                        layout.canvas.padding_top = py_str
                        layout.canvas.padding_bottom = py_str
                v2_card = comp.get("card")
                if isinstance(v2_card, dict):
                    pad_val = (v2_card.get("padding") or {}).get("$value")
                    if isinstance(pad_val, dict) and "value" in pad_val:
                        p_str = f"{pad_val['value']}{pad_val.get('unit', 'px')}"
                        layout.archetypes.three_column_grid.card_padding = p_str
                        layout.archetypes.bento_grid.card_padding = p_str

        # Backfill from visuals.spatial_and_surface legacy fields
        if sp:
            g16 = sp.grid_slide_16x9 or {}
            vp = str(g16.get("viewport", ""))
            if "x" in vp.lower():
                parts = vp.lower().split("x", 1)
                try:
                    layout.canvas.width_px = int(parts[0].strip())
                    layout.canvas.height_px = int(parts[1].strip())
                except ValueError:
                    pass
            pad = str(g16.get("padding", "")).strip()
            if pad:
                toks = pad.split()
                if len(toks) == 2:
                    layout.canvas.padding_top = toks[0]
                    layout.canvas.padding_bottom = toks[0]
                    layout.canvas.padding_left = toks[1]
                    layout.canvas.padding_right = toks[1]
                elif len(toks) == 3:
                    layout.canvas.padding_top = toks[0]
                    layout.canvas.padding_left = toks[1]
                    layout.canvas.padding_right = toks[1]
                    layout.canvas.padding_bottom = toks[2]
                elif len(toks) == 4:
                    layout.canvas.padding_top = toks[0]
                    layout.canvas.padding_right = toks[1]
                    layout.canvas.padding_bottom = toks[2]
                    layout.canvas.padding_left = toks[3]
            gutter = str(g16.get("gutter", "")).strip()
            if gutter:
                layout.archetypes.bento_grid.grid_gap = gutter
                layout.archetypes.process_timeline.grid_gap = gutter
            if sp.radii:
                if sp.radii.get("card"):
                    layout.surface.card_radius = sp.radii["card"]
                if sp.radii.get("tile"):
                    layout.surface.logo_tile_radius = sp.radii["tile"]
                if sp.radii.get("hero_card"):
                    layout.surface.frosted_card_radius = sp.radii["hero_card"]
                if sp.radii.get("badge"):
                    layout.surface.badge_radius = sp.radii["badge"]
            if sp.borders:
                if sp.borders.get("card_whisper"):
                    layout.surface.card_border = sp.borders["card_whisper"]
                if sp.borders.get("recessed_card"):
                    layout.surface.recessed_card_border = sp.borders["recessed_card"]
                if sp.borders.get("table_header_rule"):
                    layout.surface.table_header_border = sp.borders["table_header_rule"]
                if sp.borders.get("table_row_rule"):
                    layout.surface.table_row_border = sp.borders["table_row_rule"]
                if sp.borders.get("dark_hairline"):
                    layout.surface.dark_hairline = sp.borders["dark_hairline"]

        # Backfill from visuals.typography.type_styles
        ts = self.visuals.typography.type_styles or {}
        if "cover_display" in ts:
            layout.typography.cover_headline_size = ts["cover_display"].font_size
            layout.typography.cover_headline_weight = ts["cover_display"].font_weight
            layout.typography.cover_headline_line_height = str(ts["cover_display"].line_height)
        if "slide_headline_sans" in ts:
            layout.typography.headline_size = ts["slide_headline_sans"].font_size
            layout.typography.headline_weight = ts["slide_headline_sans"].font_weight
            layout.typography.headline_line_height = str(ts["slide_headline_sans"].line_height)
            layout.typography.headline_tracking = ts["slide_headline_sans"].letter_spacing
        if "slide_headline_serif" in ts:
            layout.typography.headline_serif_size = ts["slide_headline_serif"].font_size
            layout.typography.headline_serif_weight = ts["slide_headline_serif"].font_weight
            layout.typography.headline_serif_line_height = str(
                ts["slide_headline_serif"].line_height
            )
        if "editorial_lead" in ts:
            layout.typography.subheadline_size = ts["editorial_lead"].font_size
            layout.typography.subheadline_line_height = str(ts["editorial_lead"].line_height)
        if "eyebrow" in ts:
            layout.typography.eyebrow_size = ts["eyebrow"].font_size
            layout.typography.eyebrow_weight = ts["eyebrow"].font_weight
            layout.typography.eyebrow_tracking = ts["eyebrow"].letter_spacing
        if "kpi_hero" in ts:
            layout.typography.kpi_hero_size = ts["kpi_hero"].font_size
        if "body_slide" in ts:
            layout.typography.card_body_size = ts["body_slide"].font_size
            layout.typography.card_body_line_height = str(ts["body_slide"].line_height)

        # Backfill from visuals.component_tokens
        ct = self.visuals.component_tokens or {}
        if isinstance(ct.get("card_floating_white"), dict):
            if ct["card_floating_white"].get("padding"):
                layout.archetypes.three_column_grid.card_padding = str(
                    ct["card_floating_white"]["padding"]
                )
            if ct["card_floating_white"].get("border_radius"):
                layout.surface.card_radius = str(ct["card_floating_white"]["border_radius"])
        if isinstance(ct.get("card_recessed_contrast"), dict) and ct["card_recessed_contrast"].get(
            "padding"
        ):
            layout.archetypes.contrast_split.card_padding = str(
                ct["card_recessed_contrast"]["padding"]
            )
        if isinstance(ct.get("card_dark_anchor"), dict):
            if ct["card_dark_anchor"].get("padding"):
                layout.archetypes.kpi_feature_split.dark_card_padding = str(
                    ct["card_dark_anchor"]["padding"]
                )
            if ct["card_dark_anchor"].get("accent_text"):
                layout.surface.dark_accent_ink = str(ct["card_dark_anchor"]["accent_text"])
        if isinstance(ct.get("card_frosted_closing"), dict):
            fc = ct["card_frosted_closing"]
            if fc.get("padding"):
                layout.archetypes.closing_cta.frosted_card_padding = str(fc["padding"])
            if fc.get("background"):
                layout.surface.frosted_background = str(fc["background"])
            if fc.get("border_radius"):
                layout.surface.frosted_card_radius = str(fc["border_radius"])

        return layout

    def _resolve_canvas_hex(self) -> str:
        canvas_hex = self.visuals.colors.background
        if self.onboarding and self.onboarding.palette:
            for sw in self.onboarding.palette:
                if sw.token == "color.tan" or (sw.name or "").lower() == "tan":
                    return sw.value.upper() if sw.value.startswith("#") else sw.value
        extra = self.model_extra or {}
        if isinstance(extra.get("visuals"), dict):
            sc = (extra["visuals"].get("colors") or {}).get("surface_container")
            if isinstance(sc, str) and sc.startswith("#"):
                return sc.upper()
        return canvas_hex

    def to_css_variables(self) -> dict[str, str]:
        """Compile all visual & slide-layout tokens into a flat CSS custom property dictionary."""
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
        canvas_hex = self._resolve_canvas_hex()
        primary_tint = "#CFE1FF"
        if self.onboarding and self.onboarding.palette:
            for sw in self.onboarding.palette:
                slug = re.sub(r"[^a-z0-9]+", "-", (sw.name or sw.token).lower()).strip("-")
                val = sw.value.upper() if sw.value.startswith("#") else sw.value
                if slug and val not in avoid_list:
                    css_vars[f"--brand-palette-{slug}"] = val
                if sw.token == "color.light-blue" or (sw.name or "").lower() == "light blue":
                    primary_tint = val

        # Resolve and export ALL 16:9 presentation layout, spacing, surface & typography tokens
        pres_layout = self.get_effective_presentation_layout()
        css_vars["--brand-canvas"] = pres_layout.canvas.canvas_color or canvas_hex
        css_vars["--brand-ink-dark"] = (
            pres_layout.canvas.dark_background or self.visuals.colors.text_primary
        )
        css_vars["--brand-primary-tint"] = primary_tint
        slide_css = pres_layout.to_css_variables()
        # Enforce avoid color guard across any hex token in slide CSS vars
        avoid_upper = {c.upper() for c in avoid_list}
        for k, v in slide_css.items():
            if isinstance(v, str) and v.upper() in avoid_upper:
                v = self.visuals.colors.text_primary
            css_vars[k] = v
        return css_vars

    def resolve_context(
        self,
        *,
        unit: str | None = None,
        audience: str | None = None,
        channel: str | None = None,
        locale: str | None = None,
    ) -> BrandMaster:
        """Resolve Sebastian's `markedown.variants/v0.1` contextual overlays without mutating the master brand.

        Applies only `confirmed` or `declared` overlays matching the requested axes (`unit`, `channel`,
        `locale`, `audience`), honoring channel fallbacks (`office`/`system` -> `document`) and look precedence.
        """
        variants = self.variants if isinstance(self.variants, dict) else None
        if not variants:
            return self.model_copy(deep=True)
        overlays = variants.get("overlays")
        if not isinstance(overlays, list) or not overlays:
            return self.model_copy(deep=True)

        wanted: dict[str, str] = {}
        for axis, val in (("unit", unit), ("audience", audience), ("channel", channel), ("locale", locale)):
            if isinstance(val, str) and val.strip():
                wanted[axis] = val.strip().lower()
        if not wanted:
            return self.model_copy(deep=True)

        falls_back = (variants.get("falls_back") or {}).get("channel") or {"office": "document", "system": "document"}
        chains: dict[str, list[str]] = {}
        for axis, val in wanted.items():
            if axis == "channel":
                chain: list[str] = []
                cur: str | None = val
                while cur and cur not in chain and len(chain) < 5:
                    chain.append(cur)
                    nxt = falls_back.get(cur)
                    cur = nxt.lower() if isinstance(nxt, str) and nxt.strip() else None
                chains[axis] = chain
            else:
                chains[axis] = [val]

        precedence: list[str] = list(
            (variants.get("precedence") or {}).get("look") or ["unit", "channel", "locale", "audience"]
        )
        data = self.model_dump(mode="python")

        matched: list[tuple[tuple[int, int, int], dict[str, Any]]] = []
        for ov in overlays:
            if not isinstance(ov, dict):
                continue
            if ov.get("status") not in ("confirmed", "declared"):
                continue
            scope = ov.get("scope")
            if not isinstance(scope, dict) or not scope:
                continue
            ok = True
            ranks: list[int] = []
            depth_sum = 0
            for ax, sval in scope.items():
                if not isinstance(sval, str) or not sval.strip():
                    continue
                target = sval.strip().lower()
                if ax not in chains or target not in chains[ax]:
                    ok = False
                    break
                depth_sum += chains[ax].index(target)
                ranks.append(precedence.index(ax) if ax in precedence else 99)
            if ok and ranks:
                # Lower key wins: highest-priority axis (lowest index), shallower fallback, more specific scope
                matched.append(((min(ranks), depth_sum, -len(ranks)), ov))

        # Apply weakest first so strongest overlay wins per field
        matched.sort(key=lambda item: item[0], reverse=True)
        for _rank, ov in matched:
            set_map = ov.get("set")
            if not isinstance(set_map, dict):
                continue
            for dot_path, value in set_map.items():
                if not isinstance(dot_path, str) or "." not in dot_path:
                    continue
                keys = dot_path.split(".")
                node: Any = data
                for key in keys[:-1]:
                    if not isinstance(node, dict):
                        node = None
                        break
                    node = node.setdefault(key, {})
                if isinstance(node, dict):
                    node[keys[-1]] = value

        return BrandMaster.model_validate(data)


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
