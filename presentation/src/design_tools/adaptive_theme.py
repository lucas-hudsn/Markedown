"""DB UX Theme Builder Adaptive Theme Engine (`src/design_tools/adaptive_theme.py`).

Implements the Deutsche Bahn UX Design System Theme Builder architecture
(https://design-system.deutschebahn.com/themebuilder/, Apache-2.0) deterministically
in Python for ANY brand loaded from `master_brand.json`:

1. **15-Step Perceptual Luminance Ramps (`0..14`)** in HSLuv (`L* = [4, 8, 14, 20, 26,
   32, 40, 50, 60, 70, 80, 90, 94, 96, 98]`, with neutral step 14 pinned to `100` = `#FFFFFF`)
   across 7 semantic families: `neutral`, `brand`, `accent`, `informational`, `successful`,
   `warning`, and `critical`.
2. **40+ Adaptive Speaking Color Tokens** for Light and Dark modes:
   - `bg-basic-level-{1,2,3}-{default,hovered,pressed}` (layered elevation surfaces)
   - `bg-basic-transparent-{full,semi}-{default,hovered,pressed}` (translucent interactive fills)
   - `on-bg-basic-emphasis-{100,90,80,70,60,50}-{default,hovered,pressed}` (tonal ink hierarchy)
   - `bg-inverted-contrast-{max,high,low}`, `on-bg-inverted`, `bg-vibrant`, `on-bg-vibrant`
   - Contrast-verified `origin-{default,hovered,pressed}` and `on-origin-default`
     (`>= 3.0:1` UI contrast, `>= 4.5:1` text contrast, WCAG 2.2 + APCA Lc diagnostics,
     and strict CIEDE2000 avoidance of `onboarding.avoid.colors`).
3. **3-Tonality Density System (`functional` | `regular` | `expressive`)**:
   Maps Markedown's `layout_preferences.density` (`compact` -> `functional`,
   `balanced` -> `regular`, `spacious` -> `expressive`) onto DB UX responsive/fixed
   spacing, sizing, border-radius, border-width, 3-layer elevation, and typography tokens.
4. **Multi-Format Token Exporters**:
   - Adaptive CSS stylesheet (`:root`, `[data-color-scheme="dark"]`,
     `@media (prefers-color-scheme: dark)`, `[data-density="functional"|"regular"|"expressive"]`)
   - Style Dictionary JSON (DB UX Theme Builder schema)
   - W3C DTCG 2025.10 compliant JSON (`{colorSpace, components, hex}` and `{value, unit}`)
"""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.design_tools.color_math import (
    apca_contrast_lc,
    delta_e_00,
    hex_to_hsluv,
    hex_to_oklch,
    hex_to_rgb,
    hsluv_to_hex,
    wcag_contrast,
)
from src.models.brand import BrandMaster

TonalityName = Literal["functional", "regular", "expressive"]

# Exact DB UX Theme Builder 15-step luminance progression (steps 0..14)
DB_LUMINANCE_STEPS: tuple[int, ...] = (
    4, 8, 14, 20, 26, 32, 40, 50, 60, 70, 80, 90, 94, 96, 98,
)

# Exact 40 DB UX Theme Builder adaptive speaking tokens (`speakingNamesDefaultMapping`)
SPEAKING_COLOR_MAPPINGS: tuple[dict[str, Any], ...] = (
    {"name": "bg-basic-level-1-default", "dark": 1, "light": 14},
    {"name": "bg-basic-level-1-hovered", "dark": 3, "light": 13},
    {"name": "bg-basic-level-1-pressed", "dark": 4, "light": 12},
    {"name": "bg-basic-level-2-default", "dark": 2, "light": 13},
    {"name": "bg-basic-level-2-hovered", "dark": 4, "light": 12},
    {"name": "bg-basic-level-2-pressed", "dark": 5, "light": 11},
    {"name": "bg-basic-level-3-default", "dark": 3, "light": 12},
    {"name": "bg-basic-level-3-hovered", "dark": 1, "light": 11},
    {"name": "bg-basic-level-3-pressed", "dark": 0, "light": 10},
    {
        "name": "bg-basic-transparent-full-default",
        "dark": 9,
        "light": 6,
        "transparency_dark": 100,
        "transparency_light": 100,
    },
    {
        "name": "bg-basic-transparent-full-hovered",
        "dark": 9,
        "light": 6,
        "transparency_dark": 76,
        "transparency_light": 76,
    },
    {
        "name": "bg-basic-transparent-full-pressed",
        "dark": 9,
        "light": 6,
        "transparency_dark": 68,
        "transparency_light": 68,
    },
    {
        "name": "bg-basic-transparent-semi-default",
        "dark": 9,
        "light": 6,
        "transparency_dark": 84,
        "transparency_light": 92,
    },
    {
        "name": "bg-basic-transparent-semi-hovered",
        "dark": 9,
        "light": 6,
        "transparency_dark": 76,
        "transparency_light": 76,
    },
    {
        "name": "bg-basic-transparent-semi-pressed",
        "dark": 9,
        "light": 6,
        "transparency_dark": 68,
        "transparency_light": 68,
    },
    {"name": "on-bg-basic-emphasis-100-default", "dark": 12, "light": 1},
    {"name": "on-bg-basic-emphasis-100-hovered", "dark": 9, "light": 5},
    {"name": "on-bg-basic-emphasis-100-pressed", "dark": 11, "light": 2},
    {"name": "on-bg-basic-emphasis-90-default", "dark": 10, "light": 4},
    {"name": "on-bg-basic-emphasis-90-hovered", "dark": 14, "light": 0},
    {"name": "on-bg-basic-emphasis-90-pressed", "dark": 11, "light": 3},
    {"name": "on-bg-basic-emphasis-80-default", "dark": 9, "light": 6},
    {"name": "on-bg-basic-emphasis-80-hovered", "dark": 12, "light": 3},
    {"name": "on-bg-basic-emphasis-80-pressed", "dark": 10, "light": 5},
    {"name": "on-bg-basic-emphasis-70-default", "dark": 8, "light": 7},
    {"name": "on-bg-basic-emphasis-70-hovered", "dark": 10, "light": 4},
    {"name": "on-bg-basic-emphasis-70-pressed", "dark": 9, "light": 6},
    {"name": "on-bg-basic-emphasis-60-default", "dark": 6, "light": 10},
    {"name": "on-bg-basic-emphasis-50-default", "dark": 3, "light": 12},
    {"name": "bg-inverted-contrast-max-default", "dark": 12, "light": 1},
    {"name": "bg-inverted-contrast-max-hovered", "dark": 9, "light": 5},
    {"name": "bg-inverted-contrast-max-pressed", "dark": 11, "light": 2},
    {"name": "bg-inverted-contrast-high-default", "dark": 9, "light": 6},
    {"name": "bg-inverted-contrast-high-hovered", "dark": 12, "light": 2},
    {"name": "bg-inverted-contrast-high-pressed", "dark": 10, "light": 5},
    {"name": "bg-inverted-contrast-low-default", "dark": 8, "light": 7},
    {"name": "bg-inverted-contrast-low-hovered", "dark": 12, "light": 3},
    {"name": "bg-inverted-contrast-low-pressed", "dark": 9, "light": 6},
    {"name": "on-bg-inverted-default", "dark": 3, "light": 14},
    {"name": "on-bg-inverted-hovered", "dark": 0, "light": 11},
    {"name": "on-bg-inverted-pressed", "dark": 2, "light": 13},
    {"name": "bg-vibrant-default", "dark": 9, "light": 9},
    {"name": "bg-vibrant-hovered", "dark": 12, "light": 12},
    {"name": "bg-vibrant-pressed", "dark": 10, "light": 10},
    {"name": "on-bg-vibrant-default", "dark": 1, "light": 1},
    {"name": "on-bg-vibrant-hovered", "dark": 4, "light": 4},
    {"name": "on-bg-vibrant-pressed", "dark": 2, "light": 2},
)

# DB UX 3-Tonality Density Scales (rem values from default-theme/*.json)
_DB_SPACING_FIXED: dict[TonalityName, dict[str, str]] = {
    "functional": {
        "3xs": "0.125rem",
        "2xs": "0.25rem",
        "xs": "0.375rem",
        "sm": "0.5rem",
        "md": "0.75rem",
        "lg": "1rem",
        "xl": "1.5rem",
        "2xl": "2rem",
        "3xl": "3rem",
    },
    "regular": {
        "3xs": "0.125rem",
        "2xs": "0.25rem",
        "xs": "0.5rem",
        "sm": "0.75rem",
        "md": "1rem",
        "lg": "1.5rem",
        "xl": "2rem",
        "2xl": "3rem",
        "3xl": "5rem",
    },
    "expressive": {
        "3xs": "0.25rem",
        "2xs": "0.5rem",
        "xs": "0.75rem",
        "sm": "1rem",
        "md": "1.5rem",
        "lg": "2rem",
        "xl": "3rem",
        "2xl": "5rem",
        "3xl": "7.5rem",
    },
}

_DB_SPACING_RESPONSIVE: dict[TonalityName, dict[str, dict[str, str]]] = {
    "functional": {
        "desktop": {
            "3xs": "1rem", "2xs": "1.25rem", "xs": "1.75rem", "sm": "2.5rem",
            "md": "4rem", "lg": "6rem", "xl": "10rem", "2xl": "15rem", "3xl": "30rem",
        },
        "tablet": {
            "3xs": "1rem", "2xs": "1.25rem", "xs": "1.5rem", "sm": "2rem",
            "md": "3rem", "lg": "5rem", "xl": "7.5rem", "2xl": "10rem", "3xl": "15rem",
        },
        "mobile": {
            "3xs": "1rem", "2xs": "1.25rem", "xs": "1.25rem", "sm": "1.75rem",
            "md": "2.5rem", "lg": "4rem", "xl": "6rem", "2xl": "7.5rem", "3xl": "10rem",
        },
    },
    "regular": {
        "desktop": {
            "3xs": "1.25rem", "2xs": "1.5rem", "xs": "2rem", "sm": "3rem",
            "md": "5rem", "lg": "7.5rem", "xl": "15rem", "2xl": "30rem", "3xl": "40rem",
        },
        "tablet": {
            "3xs": "1rem", "2xs": "1.25rem", "xs": "1.75rem", "sm": "2.5rem",
            "md": "4rem", "lg": "6rem", "xl": "10rem", "2xl": "15rem", "3xl": "30rem",
        },
        "mobile": {
            "3xs": "1rem", "2xs": "1.25rem", "xs": "1.5rem", "sm": "2rem",
            "md": "3rem", "lg": "5rem", "xl": "7.5rem", "2xl": "10rem", "3xl": "15rem",
        },
    },
    "expressive": {
        "desktop": {
            "3xs": "1.75rem", "2xs": "2rem", "xs": "3rem", "sm": "5rem",
            "md": "7.5rem", "lg": "15rem", "xl": "30rem", "2xl": "40rem", "3xl": "50rem",
        },
        "tablet": {
            "3xs": "1.5rem", "2xs": "1.75rem", "xs": "2.5rem", "sm": "4rem",
            "md": "6rem", "lg": "10rem", "xl": "15rem", "2xl": "30rem", "3xl": "40rem",
        },
        "mobile": {
            "3xs": "1.25rem", "2xs": "1.5rem", "xs": "2rem", "sm": "3rem",
            "md": "5rem", "lg": "7.5rem", "xl": "10rem", "2xl": "15rem", "3xl": "30rem",
        },
    },
}

_DB_SIZING: dict[TonalityName, dict[str, str]] = {
    "functional": {
        "3xs": "0.375rem", "2xs": "0.625rem", "xs": "0.875rem", "sm": "1.25rem",
        "md": "2rem", "lg": "3rem", "xl": "5rem", "2xl": "7.5rem", "3xl": "10rem",
    },
    "regular": {
        "3xs": "0.5rem", "2xs": "0.75rem", "xs": "1rem", "sm": "1.5rem",
        "md": "2.5rem", "lg": "4rem", "xl": "6rem", "2xl": "10rem", "3xl": "15rem",
    },
    "expressive": {
        "3xs": "0.625rem", "2xs": "0.875rem", "xs": "1.25rem", "sm": "1.75rem",
        "md": "3rem", "lg": "5rem", "xl": "7.5rem", "2xl": "15rem", "3xl": "30rem",
    },
}

_DB_BORDER_WIDTH: dict[str, str] = {
    "3xs": "0.0625rem",
    "2xs": "0.125rem",
    "xs": "0.25rem",
    "sm": "0.375rem",
    "md": "0.5rem",
    "lg": "0.625rem",
    "xl": "0.75rem",
    "2xl": "0.875rem",
    "3xl": "1rem",
}

_DB_BORDER_RADIUS: dict[str, str] = {
    "3xs": "0.0625rem",
    "2xs": "0.125rem",
    "xs": "0.25rem",
    "sm": "0.5rem",
    "md": "0.75rem",
    "lg": "1rem",
    "xl": "1.5rem",
    "2xl": "1.75rem",
    "3xl": "2rem",
    "full": "500rem",
}

# DB UX 3-layer elevation shadows (`default-theme/elevation.json`)
_DB_ELEVATION_LAYERS: dict[str, list[dict[str, Any]]] = {
    "sm": [
        {"color": "#00000033", "x": 0, "y": 1, "blur": 1, "spread": -1},
        {"color": "#0000001f", "x": 0, "y": 2, "blur": 4, "spread": 1},
        {"color": "#00000024", "x": 0, "y": 1, "blur": 2, "spread": 0},
    ],
    "md": [
        {"color": "#00000033", "x": 0, "y": 2, "blur": 2, "spread": -1},
        {"color": "#0000001f", "x": 0, "y": 4, "blur": 8, "spread": 1},
        {"color": "#00000024", "x": 0, "y": 2, "blur": 4, "spread": 0},
    ],
    "lg": [
        {"color": "#00000033", "x": 0, "y": 4, "blur": 4, "spread": -3},
        {"color": "#0000001f", "x": 0, "y": 8, "blur": 16, "spread": 3},
        {"color": "#00000024", "x": 0, "y": 4, "blur": 8, "spread": 1},
    ],
}

_DB_TYPOGRAPHY_DESKTOP: dict[TonalityName, dict[str, dict[str, Any]]] = {
    "functional": {
        "headline-xl": {"fontSize": "2rem", "lineHeight": 1.25, "fontWeight": 700},
        "headline-lg": {"fontSize": "1.75rem", "lineHeight": 1.14, "fontWeight": 700},
        "headline-md": {"fontSize": "1.5rem", "lineHeight": 1.17, "fontWeight": 700},
        "headline-sm": {"fontSize": "1.25rem", "lineHeight": 1.2, "fontWeight": 700},
        "body-lg": {"fontSize": "1rem", "lineHeight": 1.5, "fontWeight": 400},
        "body-md": {"fontSize": "0.875rem", "lineHeight": 1.43, "fontWeight": 400},
        "body-sm": {"fontSize": "0.75rem", "lineHeight": 1.33, "fontWeight": 400},
    },
    "regular": {
        "headline-xl": {"fontSize": "3rem", "lineHeight": 1.2, "fontWeight": 700},
        "headline-lg": {"fontSize": "2.5rem", "lineHeight": 1.2, "fontWeight": 700},
        "headline-md": {"fontSize": "2rem", "lineHeight": 1.25, "fontWeight": 700},
        "headline-sm": {"fontSize": "1.75rem", "lineHeight": 1.14, "fontWeight": 700},
        "body-lg": {"fontSize": "1.25rem", "lineHeight": 1.4, "fontWeight": 400},
        "body-md": {"fontSize": "1rem", "lineHeight": 1.5, "fontWeight": 400},
        "body-sm": {"fontSize": "0.875rem", "lineHeight": 1.43, "fontWeight": 400},
    },
    "expressive": {
        "headline-xl": {"fontSize": "4rem", "lineHeight": 1.2, "fontWeight": 700},
        "headline-lg": {"fontSize": "3rem", "lineHeight": 1.2, "fontWeight": 700},
        "headline-md": {"fontSize": "2.5rem", "lineHeight": 1.2, "fontWeight": 700},
        "headline-sm": {"fontSize": "2rem", "lineHeight": 1.25, "fontWeight": 700},
        "body-lg": {"fontSize": "1.5rem", "lineHeight": 1.33, "fontWeight": 400},
        "body-md": {"fontSize": "1.25rem", "lineHeight": 1.4, "fontWeight": 400},
        "body-sm": {"fontSize": "1rem", "lineHeight": 1.5, "fontWeight": 400},
    },
}

_SEMANTIC_DEFAULT_ORIGINS: dict[str, str] = {
    "informational": "#0077CC",
    "successful": "#1B7A46",
    "warning": "#C27803",
    "critical": "#C81E1E",
}


class LuminanceRampStep(BaseModel):
    """Single step (`0..14`) inside a DB UX 15-step perceptual luminance ramp."""

    index: int = Field(ge=0, le=14)
    luminance: float = Field(ge=0.0, le=100.0)
    hex: str
    hue: float
    saturation: float
    oklch: dict[str, float] = Field(default_factory=dict)
    contrast_on_white: float
    contrast_on_black: float


class OriginColorStates(BaseModel):
    """Contrast-verified interactive `origin` and `on-origin` tokens for Light & Dark modes."""

    origin: str
    light_default: str
    light_hovered: str
    light_pressed: str
    on_light_default: str
    light_accessible: bool
    light_contrast: float
    light_apca_lc: float
    dark_default: str
    dark_hovered: str
    dark_pressed: str
    on_dark_default: str
    dark_accessible: bool
    dark_contrast: float
    dark_apca_lc: float


class AdaptiveSpeakingToken(BaseModel):
    """Single adaptive speaking token resolving to Light and Dark values."""

    name: str
    family: str
    light_hex: str
    dark_hex: str
    light_step: int
    dark_step: int
    light_alpha: float = 1.0
    dark_alpha: float = 1.0
    light_css: str
    dark_css: str


class AdaptiveColorFamily(BaseModel):
    """Complete 15-step ramp + interactive origins + 40 speaking tokens for one semantic family."""

    name: str
    origin: str
    steps: list[LuminanceRampStep]
    origin_states: OriginColorStates
    speaking_tokens: dict[str, AdaptiveSpeakingToken] = Field(default_factory=dict)


class DensityTonalitySpec(BaseModel):
    """DB UX density tonality specification (`functional` | `regular` | `expressive`)."""

    tonality: TonalityName
    source_density: str
    spacing_fixed: dict[str, str] = Field(default_factory=dict)
    spacing_responsive_desktop: dict[str, str] = Field(default_factory=dict)
    spacing_responsive_tablet: dict[str, str] = Field(default_factory=dict)
    spacing_responsive_mobile: dict[str, str] = Field(default_factory=dict)
    sizing: dict[str, str] = Field(default_factory=dict)
    border_radius: dict[str, str] = Field(default_factory=dict)
    border_width: dict[str, str] = Field(default_factory=dict)
    elevation: dict[str, str] = Field(default_factory=dict)
    typography_desktop: dict[str, dict[str, Any]] = Field(default_factory=dict)


def _normalize_hex(hx: str) -> str:
    cleaned = (hx or "").strip().upper()
    if len(cleaned) == 4 and cleaned.startswith("#"):
        cleaned = "#" + "".join(ch * 2 for ch in cleaned[1:])
    if re.match(r"^#[0-9A-F]{6}$", cleaned):
        return cleaned
    return "#1F2933"


def _avoid_set(brand: BrandMaster) -> set[str]:
    out: set[str] = set()
    if brand.onboarding:
        out = {_normalize_hex(c) for c in brand.onboarding.avoid.colors if c}
    # Never emit hardcoded generic dark-slate fallbacks unless explicitly declared by the brand itself
    c = brand.visuals.colors
    brand_declared = {
        _normalize_hex(hx)
        for hx in (
            c.primary,
            c.secondary,
            c.accent,
            c.background,
            c.surface,
            c.text_primary,
            c.text_secondary,
        )
    }
    for slop_hex in ("#0B1120", "#0F172A"):
        if slop_hex not in brand_declared:
            out.add(slop_hex)
    return out


def _is_avoided(hex_val: str, banned: set[str], min_delta_e: float = 2.0) -> bool:
    norm = _normalize_hex(hex_val)
    if norm in banned:
        return True
    for bad in banned:
        try:
            if delta_e_00(norm, bad) <= min_delta_e:
                return True
        except ValueError:
            continue
    return False


def _format_alpha_css(hex_val: str, transparency_pct: int | None) -> tuple[float, str]:
    """Convert DB UX transparency percent (100 = fully transparent, 68 = 32% opaque) into CSS rgba()."""
    if transparency_pct is None:
        return 1.0, hex_val
    # In DB UX Theme Builder, transparencyLight=100 -> 0% alpha (transparent), 92 -> 8% alpha, 76 -> 24% alpha, 68 -> 32% alpha
    alpha = round(max(0.0, min(1.0, (100.0 - float(transparency_pct)) / 100.0)), 2)
    r, g, b = hex_to_rgb(hex_val)
    ri, gi, bi = round(r * 255), round(g * 255), round(b * 255)
    return alpha, f"rgba({ri}, {gi}, {bi}, {alpha:g})"


def _format_elevation_css(layers: list[dict[str, Any]], *, flat_brand: bool = False) -> str:
    if flat_brand:
        return "none"
    parts = [
        f"{layer['x']}px {layer['y']}px {layer['blur']}px {layer['spread']}px {layer['color']}"
        for layer in layers
    ]
    return ", ".join(parts)


def map_density_to_tonality(density: str | None) -> TonalityName:
    """Map Markedown `layout_preferences.density` onto DB UX `functional` | `regular` | `expressive`."""
    raw = (density or "balanced").strip().lower()
    if raw in {"functional", "compact", "dense", "tight"}:
        return "functional"
    if raw in {"expressive", "spacious", "editorial", "airy", "generous"}:
        return "expressive"
    return "regular"


def generate_luminance_ramp(
    family_name: str,
    origin_hex: str,
    *,
    luminance_steps: tuple[int, ...] = DB_LUMINANCE_STEPS,
    avoid_colors: set[str] | None = None,
) -> list[LuminanceRampStep]:
    """Generate a 15-step perceptually uniform HSLuv luminance ramp matching DB UX `getHeissluftColors`."""
    banned = avoid_colors or set()
    origin_norm = _normalize_hex(origin_hex)
    hue, sat, _ = hex_to_hsluv(origin_norm)

    # Keep neutral family desaturated when seeded from near-black/white so ramps stay crisp
    if family_name == "neutral" and sat > 18.0:
        sat = min(sat, 14.0)

    steps: list[LuminanceRampStep] = []
    last_idx = len(luminance_steps) - 1
    for idx, base_lum in enumerate(luminance_steps):
        target_lum = 100.0 if (family_name == "neutral" and idx == last_idx) else float(base_lum)
        cand_hex = hsluv_to_hex(hue, sat, target_lum)

        # Nudge away from any onboarding-rejected color without breaking monotonicity
        if banned and _is_avoided(cand_hex, banned):
            low_bound = float(luminance_steps[idx - 1]) + 0.5 if idx > 0 else 1.0
            high_bound = (
                (100.0 if (family_name == "neutral" and idx + 1 == last_idx) else float(luminance_steps[idx + 1])) - 0.5
                if idx < last_idx
                else 99.5
            )
            for delta in (1.5, -1.5, 2.5, -2.5, 3.5, -3.5):
                try_lum = min(high_bound, max(low_bound, target_lum + delta))
                try_hex = hsluv_to_hex(hue, sat, try_lum)
                if not _is_avoided(try_hex, banned):
                    target_lum = try_lum
                    cand_hex = try_hex
                    break
            else:
                # Shift hue slightly if luminance corridor is tight
                for hue_shift in (10.0, -10.0, 20.0, -20.0):
                    try_hex = hsluv_to_hex((hue + hue_shift) % 360.0, sat, target_lum)
                    if not _is_avoided(try_hex, banned):
                        cand_hex = try_hex
                        break

        steps.append(
            LuminanceRampStep(
                index=idx,
                luminance=round(target_lum, 2),
                hex=cand_hex,
                hue=round(hue, 2),
                saturation=round(sat, 2),
                oklch=hex_to_oklch(cand_hex),
                contrast_on_white=wcag_contrast(cand_hex, "#FFFFFF"),
                contrast_on_black=wcag_contrast(cand_hex, "#000000"),
            )
        )
    return steps


def _has_accessible_on_color(bg_hex: str, brand_ink: str, banned: set[str]) -> bool:
    for cand in ("#FFFFFF", _normalize_hex(brand_ink), "#0A0A0A", "#141414"):
        if not _is_avoided(cand, banned) and wcag_contrast(cand, bg_hex) >= 4.5:
            return True
    return False


def _pick_accessible_origin(
    origin_hex: str,
    ramp: list[LuminanceRampStep],
    surface_hex: str,
    *,
    is_dark_surface: bool,
    brand_ink: str,
    banned: set[str],
    min_ui_contrast: float = 3.0,
) -> tuple[str, bool]:
    """Select an origin hex achieving >= 3:1 UI contrast on `surface_hex` AND supporting >= 4.5:1 on-origin text."""
    norm = _normalize_hex(origin_hex)
    if (
        not _is_avoided(norm, banned)
        and wcag_contrast(norm, surface_hex) >= min_ui_contrast
        and _has_accessible_on_color(norm, brand_ink, banned)
    ):
        return norm, True

    # Search ramp from closest perceptual luminance outward for a step clearing BOTH UI & text contrast
    _, _, origin_l = hex_to_hsluv(norm)
    ordered = sorted(
        ramp,
        key=lambda st: (abs(st.luminance - origin_l), -st.index if is_dark_surface else st.index),
    )
    for step in ordered:
        if _is_avoided(step.hex, banned):
            continue
        if (
            wcag_contrast(step.hex, surface_hex) >= min_ui_contrast
            and _has_accessible_on_color(step.hex, brand_ink, banned)
        ):
            return step.hex, True

    # Second pass: accept >= min_ui_contrast even if text contrast requires step nudging
    for step in ordered:
        if _is_avoided(step.hex, banned):
            continue
        if wcag_contrast(step.hex, surface_hex) >= min_ui_contrast:
            return step.hex, True

    # Fallback: highest contrast non-avoided step
    candidates = [st for st in ramp if not _is_avoided(st.hex, banned)]
    if candidates:
        best = max(candidates, key=lambda st: wcag_contrast(st.hex, surface_hex))
        return best.hex, wcag_contrast(best.hex, surface_hex) >= min_ui_contrast
    return norm, False


def _pick_on_origin_text(
    origin_default: str,
    ramp: list[LuminanceRampStep],
    brand_ink: str,
    banned: set[str],
) -> str:
    """Pick the cleanest >= 4.5:1 text color on `origin_default` without using avoided colors."""
    candidates: list[str] = [
        "#FFFFFF",
        ramp[-1].hex,
        ramp[0].hex,
        _normalize_hex(brand_ink),
        "#0A0A0A",
        "#141414",
        "#F9F9FA",
    ]
    valid: list[tuple[float, str]] = []
    seen: set[str] = set()
    for cand in candidates:
        c_norm = _normalize_hex(cand)
        if c_norm in seen or _is_avoided(c_norm, banned):
            continue
        seen.add(c_norm)
        valid.append((wcag_contrast(c_norm, origin_default), c_norm))

    valid.sort(key=lambda pair: pair[0], reverse=True)
    if valid and valid[0][0] >= 4.5:
        # Prefer pure #FFFFFF when it already clears >= 4.5:1 comfortably
        for ratio, hx in valid:
            if hx == "#FFFFFF" and ratio >= 4.5:
                return "#FFFFFF"
        return valid[0][1]
    return valid[0][1] if valid else "#FFFFFF"


def _compute_origin_hover_press(
    origin_default: str,
    ramp: list[LuminanceRampStep],
    banned: set[str],
) -> tuple[str, str]:
    """Compute hovered and pressed states stepping cleanly through the 15-step luminance ramp."""
    h, s, orig_l = hex_to_hsluv(origin_default)
    # Find nearest index in ramp
    nearest_idx = min(range(len(ramp)), key=lambda i: abs(ramp[i].luminance - orig_l))

    if orig_l >= 55.0:
        hover_idx = max(0, nearest_idx - 2)
        press_idx = max(0, nearest_idx - 1)
    elif orig_l <= 24.0:
        hover_idx = min(len(ramp) - 1, nearest_idx + 2)
        press_idx = min(len(ramp) - 1, nearest_idx + 1)
    else:
        hover_idx = max(0, nearest_idx - 2)
        press_idx = max(0, nearest_idx - 1)

    hovered = ramp[hover_idx].hex
    pressed = ramp[press_idx].hex
    if _is_avoided(hovered, banned):
        hovered = hsluv_to_hex(h, s, max(4.0, min(96.0, orig_l - 12.0)))
    if _is_avoided(pressed, banned):
        pressed = hsluv_to_hex(h, s, max(4.0, min(96.0, orig_l - 6.0)))
    return hovered, pressed


def _build_family(
    name: str,
    origin_hex: str,
    *,
    light_bg_hex: str,
    dark_bg_hex: str,
    brand_ink_hex: str,
    banned: set[str],
) -> AdaptiveColorFamily:
    steps = generate_luminance_ramp(name, origin_hex, avoid_colors=banned)
    light_default, light_ok = _pick_accessible_origin(
        origin_hex,
        steps,
        light_bg_hex,
        is_dark_surface=False,
        brand_ink=brand_ink_hex,
        banned=banned,
    )
    dark_default, dark_ok = _pick_accessible_origin(
        origin_hex,
        steps,
        dark_bg_hex,
        is_dark_surface=True,
        brand_ink=brand_ink_hex,
        banned=banned,
    )
    light_hov, light_prs = _compute_origin_hover_press(light_default, steps, banned)
    dark_hov, dark_prs = _compute_origin_hover_press(dark_default, steps, banned)
    on_light = _pick_on_origin_text(light_default, steps, brand_ink_hex, banned)
    on_dark = _pick_on_origin_text(dark_default, steps, brand_ink_hex, banned)

    light_text_ratio = wcag_contrast(on_light, light_default)
    dark_text_ratio = wcag_contrast(on_dark, dark_default)
    origin_states = OriginColorStates(
        origin=_normalize_hex(origin_hex),
        light_default=light_default,
        light_hovered=light_hov,
        light_pressed=light_prs,
        on_light_default=on_light,
        light_accessible=light_ok and light_text_ratio >= 4.5,
        light_contrast=light_text_ratio,
        light_apca_lc=apca_contrast_lc(on_light, light_default),
        dark_default=dark_default,
        dark_hovered=dark_hov,
        dark_pressed=dark_prs,
        on_dark_default=on_dark,
        dark_accessible=dark_ok and dark_text_ratio >= 4.5,
        dark_contrast=dark_text_ratio,
        dark_apca_lc=apca_contrast_lc(on_dark, dark_default),
    )

    speaking_tokens: dict[str, AdaptiveSpeakingToken] = {}
    for spec in SPEAKING_COLOR_MAPPINGS:
        tok_name = str(spec["name"])
        l_idx = int(spec["light"])
        d_idx = int(spec["dark"])
        l_hex = steps[l_idx].hex
        d_hex = steps[d_idx].hex
        l_alpha, l_css = _format_alpha_css(l_hex, spec.get("transparency_light"))
        d_alpha, d_css = _format_alpha_css(d_hex, spec.get("transparency_dark"))
        speaking_tokens[tok_name] = AdaptiveSpeakingToken(
            name=tok_name,
            family=name,
            light_hex=l_hex,
            dark_hex=d_hex,
            light_step=l_idx,
            dark_step=d_idx,
            light_alpha=l_alpha,
            dark_alpha=d_alpha,
            light_css=l_css,
            dark_css=d_css,
        )

    return AdaptiveColorFamily(
        name=name,
        origin=_normalize_hex(origin_hex),
        steps=steps,
        origin_states=origin_states,
        speaking_tokens=speaking_tokens,
    )


def _build_tonality_spec(
    tonality: TonalityName,
    source_density: str,
    *,
    flat_elevation: bool = False,
) -> DensityTonalitySpec:
    elevation = {
        lvl: _format_elevation_css(layers, flat_brand=flat_elevation)
        for lvl, layers in _DB_ELEVATION_LAYERS.items()
    }
    return DensityTonalitySpec(
        tonality=tonality,
        source_density=source_density,
        spacing_fixed=dict(_DB_SPACING_FIXED[tonality]),
        spacing_responsive_desktop=dict(_DB_SPACING_RESPONSIVE[tonality]["desktop"]),
        spacing_responsive_tablet=dict(_DB_SPACING_RESPONSIVE[tonality]["tablet"]),
        spacing_responsive_mobile=dict(_DB_SPACING_RESPONSIVE[tonality]["mobile"]),
        sizing=dict(_DB_SIZING[tonality]),
        border_radius=dict(_DB_BORDER_RADIUS),
        border_width=dict(_DB_BORDER_WIDTH),
        elevation=elevation,
        typography_desktop={
            k: dict(v) for k, v in _DB_TYPOGRAPHY_DESKTOP[tonality].items()
        },
    )


def _density_css_vars(spec: DensityTonalitySpec) -> dict[str, str]:
    out: dict[str, str] = {"--brand-density-tonality": spec.tonality}
    for k, v in spec.spacing_fixed.items():
        out[f"--brand-space-fixed-{k}"] = v
    for k, v in spec.spacing_responsive_desktop.items():
        out[f"--brand-space-responsive-{k}"] = v
    for k, v in spec.sizing.items():
        out[f"--brand-size-{k}"] = v
    for k, v in spec.border_radius.items():
        out[f"--brand-radius-{k}"] = v
    for k, v in spec.border_width.items():
        out[f"--brand-border-width-{k}"] = v
    for k, v in spec.elevation.items():
        out[f"--brand-elevation-{k}"] = v
    return out


class AdaptiveThemeBundle(BaseModel):
    """Complete DB UX Theme Builder compiled adaptive theme bundle for a Markedown brand."""

    brand_id: str
    brand_name: str
    active_tonality: TonalityName
    default_color_scheme: Literal["light", "dark"] = "light"
    avoid_colors: list[str] = Field(default_factory=list)
    luminance_steps: list[int] = Field(default_factory=lambda: list(DB_LUMINANCE_STEPS))
    families: dict[str, AdaptiveColorFamily] = Field(default_factory=dict)
    density: DensityTonalitySpec
    all_tonalities: dict[str, DensityTonalitySpec] = Field(default_factory=dict)
    css_variables_light: dict[str, str] = Field(default_factory=dict)
    css_variables_dark: dict[str, str] = Field(default_factory=dict)
    density_css_variables: dict[str, str] = Field(default_factory=dict)
    accessibility_summary: dict[str, Any] = Field(default_factory=dict)

    def get_css_variables(self, scheme: Literal["light", "dark"] | None = None) -> dict[str, str]:
        """Return merged adaptive color + active density CSS custom properties for `scheme`."""
        eff = scheme or self.default_color_scheme
        merged = dict(self.density_css_variables)
        merged.update(self.css_variables_dark if eff == "dark" else self.css_variables_light)
        return merged

    def collect_ramp_hexes(self) -> set[str]:
        """Return all ramp and speaking hexes across families (excluding avoided colors)."""
        banned = {_normalize_hex(c) for c in self.avoid_colors}
        hexes: set[str] = set()
        for fam in self.families.values():
            for step in fam.steps:
                if step.hex not in banned:
                    hexes.add(step.hex)
            st = fam.origin_states
            for hx in (
                st.light_default, st.light_hovered, st.light_pressed, st.on_light_default,
                st.dark_default, st.dark_hovered, st.dark_pressed, st.on_dark_default,
            ):
                if hx not in banned:
                    hexes.add(hx)
        return hexes

    def to_css_stylesheet(self) -> str:
        """Emit a production Light/Dark + 3-tonality density CSS stylesheet (`adaptive-theme.css`)."""
        light_lines = "\n  ".join(f"{k}: {v};" for k, v in self.css_variables_light.items())
        dark_lines = "\n  ".join(f"{k}: {v};" for k, v in self.css_variables_dark.items())
        active_density_lines = "\n  ".join(
            f"{k}: {v};" for k, v in self.density_css_variables.items()
        )

        tonality_blocks: list[str] = []
        for t_name in ("functional", "regular", "expressive"):
            spec = self.all_tonalities.get(t_name)
            if not spec:
                continue
            tvars = _density_css_vars(spec)
            t_lines = "\n  ".join(f"{k}: {v};" for k, v in tvars.items())
            tonality_blocks.append(f'[data-density="{t_name}"] {{\n  {t_lines}\n}}')

        default_lines = dark_lines if self.default_color_scheme == "dark" else light_lines
        return (
            f"/* Markedown DB UX Adaptive Theme — {self.brand_name} ({self.brand_id}) */\n"
            f"/* Default scheme: {self.default_color_scheme} | Active density tonality: {self.active_tonality} */\n"
            f":root {{\n"
            f"  color-scheme: light dark;\n"
            f"  {active_density_lines}\n"
            f"  {default_lines}\n"
            f"}}\n\n"
            f'[data-color-scheme="light"] {{\n  {light_lines}\n}}\n\n'
            f'[data-color-scheme="dark"] {{\n  {dark_lines}\n}}\n\n'
            f"@media (prefers-color-scheme: dark) {{\n"
            f"  :root:not([data-color-scheme=\"light\"]) {{\n"
            f"    {dark_lines.replace(chr(10) + '  ', chr(10) + '    ')}\n"
            f"  }}\n"
            f"}}\n\n"
            + "\n\n".join(tonality_blocks)
            + "\n"
        )

    def to_style_dictionary_json(self) -> dict[str, Any]:
        """Export DB UX Theme Builder Style Dictionary token structure."""
        palette: dict[str, Any] = {}
        semantic: dict[str, Any] = {}
        for fam_name, fam in self.families.items():
            fam_pal: dict[str, Any] = {
                str(step.index): {"value": step.hex, "type": "color"}
                for step in fam.steps
            }
            st = fam.origin_states
            fam_pal["origin"] = {
                "base": {"value": st.origin, "type": "color"},
                "light": {
                    "default": {"value": st.light_default, "type": "color"},
                    "hovered": {"value": st.light_hovered, "type": "color"},
                    "pressed": {"value": st.light_pressed, "type": "color"},
                },
                "dark": {
                    "default": {"value": st.dark_default, "type": "color"},
                    "hovered": {"value": st.dark_hovered, "type": "color"},
                    "pressed": {"value": st.dark_pressed, "type": "color"},
                },
            }
            fam_pal["on"] = {
                "origin": {
                    "light": {"default": {"value": st.on_light_default, "type": "color"}},
                    "dark": {"default": {"value": st.on_dark_default, "type": "color"}},
                }
            }
            palette[fam_name] = fam_pal

            fam_sem: dict[str, Any] = {
                "origin": {
                    "default": {
                        "type": "semantic-color",
                        "value": {"light": st.light_default, "dark": st.dark_default},
                    },
                    "hovered": {
                        "type": "semantic-color",
                        "value": {"light": st.light_hovered, "dark": st.dark_hovered},
                    },
                    "pressed": {
                        "type": "semantic-color",
                        "value": {"light": st.light_pressed, "dark": st.dark_pressed},
                    },
                },
                "on-origin": {
                    "default": {
                        "type": "semantic-color",
                        "value": {"light": st.on_light_default, "dark": st.on_dark_default},
                    }
                },
            }
            for tok_name, tok in fam.speaking_tokens.items():
                fam_sem[tok_name] = {
                    "type": "semantic-color",
                    "value": {
                        "light": tok.light_css,
                        "dark": tok.dark_css,
                        "lightStep": tok.light_step,
                        "darkStep": tok.dark_step,
                    },
                }
            semantic[fam_name] = fam_sem

        return {
            "meta": {
                "schema": "db-ux-adaptive-theme/v1",
                "brand_id": self.brand_id,
                "active_tonality": self.active_tonality,
                "default_color_scheme": self.default_color_scheme,
            },
            "color": {"palette": palette, "semantic": semantic},
            "spacing": {
                "fixed": {
                    t: {k: {"value": v, "type": "dimension"} for k, v in spec.spacing_fixed.items()}
                    for t, spec in self.all_tonalities.items()
                },
                "responsive": {
                    t: {
                        "desktop": {
                            k: {"value": v, "type": "dimension"}
                            for k, v in spec.spacing_responsive_desktop.items()
                        },
                        "tablet": {
                            k: {"value": v, "type": "dimension"}
                            for k, v in spec.spacing_responsive_tablet.items()
                        },
                        "mobile": {
                            k: {"value": v, "type": "dimension"}
                            for k, v in spec.spacing_responsive_mobile.items()
                        },
                    }
                    for t, spec in self.all_tonalities.items()
                },
            },
            "sizing": {
                t: {k: {"value": v, "type": "dimension"} for k, v in spec.sizing.items()}
                for t, spec in self.all_tonalities.items()
            },
            "border": {
                "radius": {
                    k: {"value": v, "type": "dimension"}
                    for k, v in self.density.border_radius.items()
                },
                "width": {
                    k: {"value": v, "type": "dimension"}
                    for k, v in self.density.border_width.items()
                },
            },
            "elevation": {
                k: {"value": v, "type": "shadow"} for k, v in self.density.elevation.items()
            },
            "typography": {
                t: spec.typography_desktop for t, spec in self.all_tonalities.items()
            },
        }

    def to_w3c_dtcg_2025(self) -> dict[str, Any]:
        """Export W3C Design Tokens Format 2025.10 (`{colorSpace, components, hex}` & `{value, unit}`)."""
        def _dtcg_color(hx: str, extra_ext: dict[str, Any] | None = None) -> dict[str, Any]:
            r, g, b = hex_to_rgb(hx)
            token: dict[str, Any] = {
                "$type": "color",
                "$value": {
                    "colorSpace": "srgb",
                    "components": [round(r, 4), round(g, 4), round(b, 4)],
                    "hex": _normalize_hex(hx),
                },
            }
            if extra_ext:
                token["$extensions"] = {"app.markedown": extra_ext}
            return token

        def _dtcg_dim(rem_str: str) -> dict[str, Any]:
            num = float(rem_str.replace("rem", "").replace("px", "").strip())
            unit = "px" if rem_str.strip().endswith("px") else "rem"
            return {"$type": "dimension", "$value": {"value": num, "unit": unit}}

        color_tree: dict[str, Any] = {}
        for fam_name, fam in self.families.items():
            fam_obj: dict[str, Any] = {
                "ramp": {
                    str(st.index): _dtcg_color(
                        st.hex,
                        {"luminance": st.luminance, "oklch": st.oklch},
                    )
                    for st in fam.steps
                },
                "origin": {
                    "light": _dtcg_color(
                        fam.origin_states.light_default,
                        {
                            "on_color": fam.origin_states.on_light_default,
                            "wcag_contrast": fam.origin_states.light_contrast,
                            "apca_lc": fam.origin_states.light_apca_lc,
                        },
                    ),
                    "dark": _dtcg_color(
                        fam.origin_states.dark_default,
                        {
                            "on_color": fam.origin_states.on_dark_default,
                            "wcag_contrast": fam.origin_states.dark_contrast,
                            "apca_lc": fam.origin_states.dark_apca_lc,
                        },
                    ),
                },
                "speaking": {
                    tok_name: {
                        "light": _dtcg_color(
                            tok.light_hex,
                            {"step": tok.light_step, "alpha": tok.light_alpha, "css": tok.light_css},
                        ),
                        "dark": _dtcg_color(
                            tok.dark_hex,
                            {"step": tok.dark_step, "alpha": tok.dark_alpha, "css": tok.dark_css},
                        ),
                    }
                    for tok_name, tok in fam.speaking_tokens.items()
                },
            }
            color_tree[fam_name] = fam_obj

        return {
            "$schema": "https://www.designtokens.org/schemas/2025.10/format.json",
            "$extensions": {
                "app.markedown": {
                    "brand_id": self.brand_id,
                    "engine": "db-ux-adaptive-theme/v1",
                    "active_tonality": self.active_tonality,
                    "default_color_scheme": self.default_color_scheme,
                }
            },
            "color": color_tree,
            "spacing": {
                "fixed": {k: _dtcg_dim(v) for k, v in self.density.spacing_fixed.items()},
                "responsive": {
                    k: _dtcg_dim(v)
                    for k, v in self.density.spacing_responsive_desktop.items()
                },
            },
            "sizing": {k: _dtcg_dim(v) for k, v in self.density.sizing.items()},
            "border": {
                "radius": {k: _dtcg_dim(v) for k, v in self.density.border_radius.items()},
                "width": {k: _dtcg_dim(v) for k, v in self.density.border_width.items()},
            },
        }


def build_adaptive_theme(
    brand: BrandMaster,
    *,
    density_override: str | None = None,
) -> AdaptiveThemeBundle:
    """Compile a full DB UX adaptive theme bundle (15-step ramps, 40 speaking tokens, 3 density tonalities)."""
    c = brand.visuals.colors
    banned = _avoid_set(brand)
    bg_ok = hex_to_oklch(c.background)
    default_scheme: Literal["light", "dark"] = "dark" if bg_ok["L"] < 0.45 else "light"

    # Seed neutral family from brand ink/muted neutral (preserving subtle brand temperature)
    neutral_seed = c.text_secondary if not _is_avoided(c.text_secondary, banned) else c.text_primary
    if _is_avoided(neutral_seed, banned):
        neutral_seed = "#646973"

    # Build neutral ramp first so surface contrasts are anchored to actual neutral steps 14 / 1
    neutral_steps = generate_luminance_ramp("neutral", neutral_seed, avoid_colors=banned)
    light_bg_anchor = neutral_steps[14].hex
    dark_bg_anchor = neutral_steps[1].hex

    # Pull semantic origins from brand.visuals.color_system.semantic_status when present
    sem_status = brand.visuals.color_system.semantic_status if brand.visuals.color_system else None
    family_seeds: dict[str, str] = {
        "neutral": neutral_seed,
        "brand": c.primary,
        "accent": c.accent,
        "informational": (sem_status.info if sem_status and sem_status.info else _SEMANTIC_DEFAULT_ORIGINS["informational"]),
        "successful": (sem_status.success if sem_status and sem_status.success else _SEMANTIC_DEFAULT_ORIGINS["successful"]),
        "warning": (sem_status.warning if sem_status and sem_status.warning else _SEMANTIC_DEFAULT_ORIGINS["warning"]),
        "critical": (sem_status.error if sem_status and sem_status.error else _SEMANTIC_DEFAULT_ORIGINS["critical"]),
    }

    families: dict[str, AdaptiveColorFamily] = {}
    for fam_name, seed_hex in family_seeds.items():
        families[fam_name] = _build_family(
            fam_name,
            seed_hex,
            light_bg_hex=light_bg_anchor,
            dark_bg_hex=dark_bg_anchor,
            brand_ink_hex=c.text_primary,
            banned=banned,
        )

    # Determine density tonality from layout_preferences.density (or override)
    raw_density = density_override or brand.visuals.layout_preferences.density or "balanced"
    active_tonality = map_density_to_tonality(raw_density)

    # Respect Swiss specimen brands that explicitly omit drop shadows
    omitted_blob = " ".join(
        str(item.get("style", ""))
        for item in (
            brand.visuals.spatial_and_surface.omitted_styles
            if brand.visuals.spatial_and_surface
            else []
        )
    ).lower()
    flat_elevation = "shadow" in omitted_blob

    all_tonalities: dict[str, DensityTonalitySpec] = {
        t: _build_tonality_spec(t, raw_density, flat_elevation=flat_elevation)
        for t in ("functional", "regular", "expressive")
    }
    active_density_spec = all_tonalities[active_tonality]
    density_css = _density_css_vars(active_density_spec)

    # Compile concise CSS custom properties (`--brand-adaptive-*`) for both Light and Dark modes
    css_light: dict[str, str] = {}
    css_dark: dict[str, str] = {}

    # Top-level neutral surface & emphasis hierarchy shortcuts (directly used by renderers & UI)
    neutral_fam = families["neutral"]
    brand_fam = families["brand"]
    accent_fam = families["accent"]

    key_neutral_speaking = (
        "bg-basic-level-1-default",
        "bg-basic-level-1-hovered",
        "bg-basic-level-1-pressed",
        "bg-basic-level-2-default",
        "bg-basic-level-2-hovered",
        "bg-basic-level-2-pressed",
        "bg-basic-level-3-default",
        "bg-basic-level-3-hovered",
        "bg-basic-level-3-pressed",
        "bg-basic-transparent-semi-default",
        "bg-basic-transparent-semi-hovered",
        "bg-basic-transparent-semi-pressed",
        "on-bg-basic-emphasis-100-default",
        "on-bg-basic-emphasis-90-default",
        "on-bg-basic-emphasis-80-default",
        "on-bg-basic-emphasis-70-default",
        "on-bg-basic-emphasis-60-default",
        "on-bg-basic-emphasis-50-default",
        "bg-inverted-contrast-max-default",
        "on-bg-inverted-default",
    )
    for tok_name in key_neutral_speaking:
        tok = neutral_fam.speaking_tokens[tok_name]
        css_light[f"--brand-adaptive-{tok_name}"] = tok.light_css
        css_dark[f"--brand-adaptive-{tok_name}"] = tok.dark_css

    # Family origins & vibrant highlights across all 7 families
    for fam_name, fam in families.items():
        st = fam.origin_states
        css_light[f"--brand-adaptive-{fam_name}-origin-default"] = st.light_default
        css_light[f"--brand-adaptive-{fam_name}-origin-hovered"] = st.light_hovered
        css_light[f"--brand-adaptive-{fam_name}-origin-pressed"] = st.light_pressed
        css_light[f"--brand-adaptive-{fam_name}-on-origin-default"] = st.on_light_default

        css_dark[f"--brand-adaptive-{fam_name}-origin-default"] = st.dark_default
        css_dark[f"--brand-adaptive-{fam_name}-origin-hovered"] = st.dark_hovered
        css_dark[f"--brand-adaptive-{fam_name}-origin-pressed"] = st.dark_pressed
        css_dark[f"--brand-adaptive-{fam_name}-on-origin-default"] = st.on_dark_default

        # Also expose bg-basic-level-1 and on-bg-basic-emphasis-100 per family
        for short_key in (
            "bg-basic-level-1-default",
            "bg-basic-level-2-default",
            "on-bg-basic-emphasis-100-default",
            "on-bg-basic-emphasis-80-default",
        ):
            tok = fam.speaking_tokens[short_key]
            css_light[f"--brand-adaptive-{fam_name}-{short_key}"] = tok.light_css
            css_dark[f"--brand-adaptive-{fam_name}-{short_key}"] = tok.dark_css

    # Convenience surface aliases for brand & accent adaptive dark-mode compatibility
    css_light["--brand-adaptive-surface-1"] = neutral_fam.speaking_tokens["bg-basic-level-1-default"].light_hex
    css_light["--brand-adaptive-surface-2"] = neutral_fam.speaking_tokens["bg-basic-level-2-default"].light_hex
    css_light["--brand-adaptive-surface-3"] = neutral_fam.speaking_tokens["bg-basic-level-3-default"].light_hex
    css_light["--brand-adaptive-ink-100"] = neutral_fam.speaking_tokens["on-bg-basic-emphasis-100-default"].light_hex
    css_light["--brand-adaptive-ink-80"] = neutral_fam.speaking_tokens["on-bg-basic-emphasis-80-default"].light_hex
    css_light["--brand-adaptive-ink-60"] = neutral_fam.speaking_tokens["on-bg-basic-emphasis-60-default"].light_hex
    css_light["--brand-adaptive-primary"] = brand_fam.origin_states.light_default
    css_light["--brand-adaptive-on-primary"] = brand_fam.origin_states.on_light_default
    css_light["--brand-adaptive-accent"] = accent_fam.origin_states.light_default
    css_light["--brand-adaptive-on-accent"] = accent_fam.origin_states.on_light_default

    css_dark["--brand-adaptive-surface-1"] = neutral_fam.speaking_tokens["bg-basic-level-1-default"].dark_hex
    css_dark["--brand-adaptive-surface-2"] = neutral_fam.speaking_tokens["bg-basic-level-2-default"].dark_hex
    css_dark["--brand-adaptive-surface-3"] = neutral_fam.speaking_tokens["bg-basic-level-3-default"].dark_hex
    css_dark["--brand-adaptive-ink-100"] = neutral_fam.speaking_tokens["on-bg-basic-emphasis-100-default"].dark_hex
    css_dark["--brand-adaptive-ink-80"] = neutral_fam.speaking_tokens["on-bg-basic-emphasis-80-default"].dark_hex
    css_dark["--brand-adaptive-ink-60"] = neutral_fam.speaking_tokens["on-bg-basic-emphasis-60-default"].dark_hex
    css_dark["--brand-adaptive-primary"] = brand_fam.origin_states.dark_default
    css_dark["--brand-adaptive-on-primary"] = brand_fam.origin_states.on_dark_default
    css_dark["--brand-adaptive-accent"] = accent_fam.origin_states.dark_default
    css_dark["--brand-adaptive-on-accent"] = accent_fam.origin_states.on_dark_default

    # Compute accessibility summary across Light and Dark schemes
    light_ink_contrast = wcag_contrast(
        css_light["--brand-adaptive-ink-100"], css_light["--brand-adaptive-surface-1"]
    )
    dark_ink_contrast = wcag_contrast(
        css_dark["--brand-adaptive-ink-100"], css_dark["--brand-adaptive-surface-1"]
    )
    light_muted_contrast = wcag_contrast(
        css_light["--brand-adaptive-ink-80"], css_light["--brand-adaptive-surface-1"]
    )
    dark_muted_contrast = wcag_contrast(
        css_dark["--brand-adaptive-ink-80"], css_dark["--brand-adaptive-surface-1"]
    )
    all_origins_accessible = all(
        fam.origin_states.light_accessible and fam.origin_states.dark_accessible
        for fam in families.values()
    )

    accessibility_summary: dict[str, Any] = {
        "all_origins_accessible": all_origins_accessible,
        "light_mode": {
            "ink_100_on_surface_1_wcag": light_ink_contrast,
            "ink_100_on_surface_1_apca": apca_contrast_lc(
                css_light["--brand-adaptive-ink-100"], css_light["--brand-adaptive-surface-1"]
            ),
            "ink_80_on_surface_1_wcag": light_muted_contrast,
            "brand_origin_wcag": brand_fam.origin_states.light_contrast,
            "accent_origin_wcag": accent_fam.origin_states.light_contrast,
        },
        "dark_mode": {
            "ink_100_on_surface_1_wcag": dark_ink_contrast,
            "ink_100_on_surface_1_apca": apca_contrast_lc(
                css_dark["--brand-adaptive-ink-100"], css_dark["--brand-adaptive-surface-1"]
            ),
            "ink_80_on_surface_1_wcag": dark_muted_contrast,
            "brand_origin_wcag": brand_fam.origin_states.dark_contrast,
            "accent_origin_wcag": accent_fam.origin_states.dark_contrast,
        },
        "families_count": len(families),
        "steps_per_family": len(DB_LUMINANCE_STEPS),
        "speaking_tokens_per_family": len(SPEAKING_COLOR_MAPPINGS),
    }

    return AdaptiveThemeBundle(
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        active_tonality=active_tonality,
        default_color_scheme=default_scheme,
        avoid_colors=sorted(banned),
        luminance_steps=list(DB_LUMINANCE_STEPS),
        families=families,
        density=active_density_spec,
        all_tonalities=all_tonalities,
        css_variables_light=css_light,
        css_variables_dark=css_dark,
        density_css_variables=density_css,
        accessibility_summary=accessibility_summary,
    )
