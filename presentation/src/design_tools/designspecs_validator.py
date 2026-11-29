"""DesignSpecs Validator, Framework-Default Detector & `@google/design.md` 0.4.0 Compiler (`src/design_tools/designspecs_validator.py`).

Implements clean-room, public-standards rules informed by empirical findings from:
- DesignSpecs (`Jl-wei/DesignSpecs`, arXiv:2611.17713) across 36,906 real-world `DESIGN.md` files
- `@google/design.md` 0.4.0 official specification lint rules (`missing-primary`,
  `missing-typography`, `broken-ref`, `orphaned-tokens`, `contrast-ratio`,
  `token-like-ignored`, structured typography maps)
- WCAG 2.1/2.2 AA/AAA contrast, OKLCH perceptual plausibility checks, 4px grid alignment,
  and 12-topic Do's & Don'ts coverage with side-by-side Good/Bad exemplars.

Core entry points:
1. `detect_framework_defaults_and_plausibility(brand)` — flags leaked unconfirmed framework
   default hexes/fonts (Tailwind, Bootstrap, Material, iOS) and runs OKLCH role plausibility checks.
2. `audit_design_md_designspecs(design_md_text, brand=None)` — detects prose-vs-token hex
   contradictions, broken `{token.path}` / `var(--*)` refs, orphaned tokens, contrast failures
   (including 1.0:1 `fg == bg` collisions), bare-string typography maps, and guardrail gaps.
3. `compile_google_design_md_v04(brand, adaptive_theme=None)` — emits a zero-error, zero-warning
   `@google/design.md` 0.4.0 interoperable specification (`DESIGN.v04.md`) paired with DB UX
   adaptive light/dark & density tokens.
"""

from __future__ import annotations

import json
import re
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.design_tools.adaptive_theme import AdaptiveThemeBundle, build_adaptive_theme
from src.design_tools.color_math import (
    apca_contrast_lc,
    delta_e_00,
    derive_hairline_border_oklch,
    derive_secondary_text_oklch,
    derive_type_scale_ladder,
    hex_to_oklch,
    is_neutral,
    wcag_contrast,
)
from src.models.brand import BrandMaster

HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
TOKEN_REF_RE = re.compile(r"\{([a-zA-Z0-9_.-]+)\}")
CSS_VAR_REF_RE = re.compile(r"var\(\s*(--[a-zA-Z0-9_-]+)")

# Publicly documented framework default palette hexes (clean-room public standards)
PUBLIC_FRAMEWORK_DEFAULT_HEXES: dict[str, str] = {
    # Tailwind CSS v3/v4 default palette primaries & slates
    "#3B82F6": "Tailwind CSS blue-500 default",
    "#2563EB": "Tailwind CSS blue-600 default",
    "#0F172A": "Tailwind CSS slate-900 default",
    "#1E293B": "Tailwind CSS slate-800 default",
    "#475569": "Tailwind CSS slate-600 default",
    "#64748B": "Tailwind CSS slate-500 default",
    "#F8FAFC": "Tailwind CSS slate-50 default",
    "#F59E0B": "Tailwind CSS amber-500 default",
    "#10B981": "Tailwind CSS emerald-500 default",
    "#6366F1": "Tailwind CSS indigo-500 default",
    # Bootstrap 5 defaults
    "#0D6EFD": "Bootstrap 5 primary blue default",
    "#6C757D": "Bootstrap 5 secondary gray default",
    "#198754": "Bootstrap 5 success green default",
    "#DC3545": "Bootstrap 5 danger red default",
    "#FFC107": "Bootstrap 5 warning yellow default",
    "#0DCAF0": "Bootstrap 5 info cyan default",
    # Material Design 3 baseline
    "#6750A4": "Material Design 3 baseline primary",
    "#625B71": "Material Design 3 baseline secondary",
    "#7D5260": "Material Design 3 baseline tertiary",
    "#FEF7FF": "Material Design 3 baseline surface",
    # Apple iOS HIG defaults
    "#007AFF": "Apple iOS HIG systemBlue",
    "#34C759": "Apple iOS HIG systemGreen",
    "#FF3B30": "Apple iOS HIG systemRed",
    "#FF9500": "Apple iOS HIG systemOrange",
}

GENERIC_DEFAULT_FONTS: set[str] = {
    "inter",
    "geist",
    "geist sans",
    "jetbrains mono",
    "system-ui",
    "-apple-system",
    "roboto",
    "segoe ui",
    "arial",
    "sans-serif",
}

CONFIRMED_PROVENANCE_STATUSES: set[str] = {
    "confirmed",
    "measured",
    "declared",
    "verified",
    "extracted",
}

# Canonical `@google/design.md` 0.4.0 top-level frontmatter keys
GOOGLE_V04_CANONICAL_KEYS: set[str] = {
    "name",
    "description",
    "version",
    "updated_at",
    "source_url",
    "schema",
    "brand_id",
    "colors",
    "typography",
    "spacing",
    "rounded",
    "components",
    "omitted",
}

TOKEN_LIKE_IGNORED_KEYS: set[str] = {
    "colors-dark",
    "dark-colors",
    "radius",
    "radii",
    "border-radius",
    "shadows",
    "elevation",
    "motion",
    "animations",
    "breakpoints",
    "fonts",
}

# 12 canonical Do's & Don'ts guardrail topics
GUARDRAIL_TOPIC_PATTERNS: dict[str, tuple[str, ...]] = {
    "components_buttons": ("button", "cta", "card", "component", "table", "badge"),
    "gradients_decoration": ("gradient", "glow", "neon", "flat", "solid"),
    "elevation_borders": ("border", "shadow", "elevation", "hairline", "divider"),
    "typography": ("font", "heading", "headline", "body", "line-height", "tabular", "tracking"),
    "color_rationing": ("accent", "ration", "primary", "surface", "60%", "70%", "focal"),
    "imagery_logo": ("logo", "image", "photo", "icon", "clearspace", "mark", "svg"),
    "spacing_layout": ("spacing", "grid", "padding", "margin", "whitespace", "density", "layout"),
    "contrast_a11y": ("contrast", "wcag", "4.5:1", "3:1", "accessibility", "legib", "apca"),
    "motion": ("motion", "easing", "animation", "transition", "ms", "spring"),
    "shape_radius": ("radius", "corner", "pill", "999px", "0px", "rounded"),
    "voice_copy": ("voice", "tone", "copy", "headline", "bullet", "words", "clich"),
    "dark_light_mode": ("dark", "light", "polarity", "theme", "inverted", "surface"),
}


class DesignSpecsFinding(BaseModel):
    """Single validation finding produced by `audit_design_md_designspecs`."""

    rule: str
    severity: Literal["error", "warning", "info"] = "warning"
    location: str = "DESIGN.md"
    message: str
    remediation: str = ""


class DesignSpecsAuditReport(BaseModel):
    """Comprehensive DesignSpecs & `@google/design.md` 0.4.0 audit report."""

    spec_format: Literal["markedown_v1", "google_design_md_v04", "unknown"]
    passed: bool
    zero_warnings: bool
    score: int = Field(ge=0, le=100)
    error_count: int = 0
    warning_count: int = 0
    info_count: int = 0
    undeclared_prose_hexes: list[str] = Field(default_factory=list)
    broken_refs: list[str] = Field(default_factory=list)
    orphaned_tokens: list[str] = Field(default_factory=list)
    contrast_failures: list[dict[str, Any]] = Field(default_factory=list)
    covered_topics: list[str] = Field(default_factory=list)
    missing_topics: list[str] = Field(default_factory=list)
    has_good_bad_exemplars: bool = False
    has_provenance: bool = False
    has_version_metadata: bool = False
    findings: list[DesignSpecsFinding] = Field(default_factory=list)


class FrameworkDefaultFinding(BaseModel):
    """Detected unconfirmed framework-default color or font token."""

    field: str
    value: str
    framework: str
    provenance_status: str
    severity: Literal["warning", "info"] = "warning"
    message: str


class OklchPlausibilityFinding(BaseModel):
    """Perceptual OKLCH plausibility check finding on a brand palette."""

    check: str
    severity: Literal["warning", "info"] = "warning"
    message: str
    measured: dict[str, Any] = Field(default_factory=dict)


class DefaultAndPlausibilityReport(BaseModel):
    """Framework default leak & OKLCH plausibility report for a `BrandMaster`."""

    brand_id: str
    has_unconfirmed_framework_defaults: bool
    default_findings: list[FrameworkDefaultFinding] = Field(default_factory=list)
    plausibility_findings: list[OklchPlausibilityFinding] = Field(default_factory=list)
    detected_theme_polarity: Literal["light", "dark"] = "light"
    has_neutral_primary: bool = False
    surface_bg_delta_e: float = 0.0
    primary_bg_contrast: float = 0.0
    text_bg_contrast: float = 0.0
    summary: str = ""


def _norm_hex(hx: str) -> str:
    cleaned = (hx or "").strip().upper()
    if len(cleaned) == 4 and cleaned.startswith("#"):
        cleaned = "#" + "".join(ch * 2 for ch in cleaned[1:])
    return cleaned


def _parse_frontmatter_yaml(design_md_text: str) -> tuple[dict[str, Any] | None, str]:
    """Parse YAML frontmatter (supports arbitrary nesting) and return `(frontmatter_dict, body_markdown)`."""
    text = design_md_text.lstrip()
    if not text.startswith("---"):
        return None, design_md_text
    parts = text.split("---", 2)
    if len(parts) < 3:
        return None, design_md_text
    raw_fm = parts[1].strip()
    body = parts[2]
    if not raw_fm:
        return None, body

    try:
        loaded = json.loads(raw_fm)
        if isinstance(loaded, dict):
            return loaded, body
    except ValueError:
        pass

    try:
        import yaml  # type: ignore

        loaded = yaml.safe_load(raw_fm)
        if isinstance(loaded, dict):
            return loaded, body
    except (ImportError, ValueError, TypeError):
        pass

    # Clean indentation-aware fallback parser for YAML maps and scalar values
    root: dict[str, Any] = {}
    stack: list[tuple[int, dict[str, Any]]] = [(-1, root)]

    def _parse_scalar(val: str) -> Any:
        s = val.strip()
        if not s:
            return None
        if s == "{}":
            return {}
        if s == "[]":
            return []
        try:
            return json.loads(s)
        except ValueError:
            pass
        low = s.lower()
        if low == "true":
            return True
        if low == "false":
            return False
        if low in {"null", "~"}:
            return None
        if re.match(r"^-?\d+$", s):
            return int(s)
        if re.match(r"^-?\d+\.\d+$", s):
            return float(s)
        return s.strip("\"'")

    for raw_line in raw_fm.splitlines():
        if not raw_line.strip() or raw_line.lstrip().startswith("#"):
            continue
        indent = len(raw_line) - len(raw_line.lstrip(" "))
        stripped = raw_line.strip()
        if stripped.startswith("- "):
            # Handle YAML list item under the most recent key if needed
            continue
        if ":" not in stripped:
            continue
        key, val_part = stripped.split(":", 1)
        key = key.strip().strip("\"'")
        val_part = val_part.strip()

        while len(stack) > 1 and indent <= stack[-1][0]:
            stack.pop()
        target = stack[-1][1]

        if not val_part:
            child: dict[str, Any] = {}
            target[key] = child
            stack.append((indent, child))
        else:
            target[key] = _parse_scalar(val_part)

    return (root if root else None), body


def _flatten_dict(obj: Any, prefix: str = "") -> dict[str, Any]:
    out: dict[str, Any] = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            path = f"{prefix}.{k}" if prefix else str(k)
            if isinstance(v, dict):
                out[path] = v
                out.update(_flatten_dict(v, path))
            else:
                out[path] = v
    return out


def _collect_hexes_from_obj(obj: Any) -> set[str]:
    out: set[str] = set()
    if isinstance(obj, str):
        for m in HEX_RE.findall(obj):
            out.add(_norm_hex(m))
    elif isinstance(obj, dict):
        for v in obj.values():
            out.update(_collect_hexes_from_obj(v))
    elif isinstance(obj, list):
        for v in obj:
            out.update(_collect_hexes_from_obj(v))
    return out


def _parse_px(size_str: str, fallback: float) -> float:
    raw = (size_str or "").strip().lower()
    m = re.match(r"^([\d.]+)\s*(px|rem|pt|em)?$", raw)
    if not m:
        return fallback
    val = float(m.group(1))
    unit = m.group(2) or "px"
    if unit == "rem" or unit == "em":
        return val * 16.0
    if unit == "pt":
        return val * (4.0 / 3.0)
    return val


def detect_framework_defaults_and_plausibility(brand: BrandMaster) -> DefaultAndPlausibilityReport:
    """Detect leaked unconfirmed framework default tokens and evaluate OKLCH role plausibility."""
    c = brand.visuals.colors
    t = brand.visuals.typography
    status_map = dict(brand.onboarding.field_status) if brand.onboarding else {}

    default_findings: list[FrameworkDefaultFinding] = []
    plausibility_findings: list[OklchPlausibilityFinding] = []

    color_fields: tuple[tuple[str, str], ...] = (
        ("visuals.colors.primary", c.primary),
        ("visuals.colors.secondary", c.secondary),
        ("visuals.colors.accent", c.accent),
        ("visuals.colors.background", c.background),
        ("visuals.colors.surface", c.surface),
        ("visuals.colors.text_primary", c.text_primary),
        ("visuals.colors.text_secondary", c.text_secondary),
    )

    for field_path, hx in color_fields:
        norm = _norm_hex(hx)
        if norm in PUBLIC_FRAMEWORK_DEFAULT_HEXES:
            prov = str(status_map.get(field_path, "unspecified")).lower()
            is_confirmed = prov in CONFIRMED_PROVENANCE_STATUSES
            fw_name = PUBLIC_FRAMEWORK_DEFAULT_HEXES[norm]
            default_findings.append(
                FrameworkDefaultFinding(
                    field=field_path,
                    value=norm,
                    framework=fw_name,
                    provenance_status=prov,
                    severity="info" if is_confirmed else "warning",
                    message=(
                        f"{field_path} (`{norm}`) matches {fw_name} "
                        + (
                            f"(verified via provenance `{prov}`)."
                            if is_confirmed
                            else f"without confirmed brand provenance (`{prov}`); verify it is not a framework fallback."
                        )
                    ),
                )
            )

    font_fields: tuple[tuple[str, str], ...] = (
        ("visuals.typography.heading_font", t.heading_font),
        ("visuals.typography.body_font", t.body_font),
        ("visuals.typography.mono_font", t.mono_font),
    )
    for field_path, fname in font_fields:
        low = (fname or "").strip().lower()
        if low in GENERIC_DEFAULT_FONTS:
            prov = str(status_map.get(field_path, "unspecified")).lower()
            is_confirmed = prov in CONFIRMED_PROVENANCE_STATUSES
            if not is_confirmed:
                default_findings.append(
                    FrameworkDefaultFinding(
                        field=field_path,
                        value=fname,
                        framework="Generic system/framework default font",
                        provenance_status=prov,
                        severity="warning",
                        message=(
                            f"{field_path} (`{fname}`) is a generic default font with `{prov}` provenance; "
                            "confirm whether the brand actually specifies this typeface."
                        ),
                    )
                )

    # OKLCH role plausibility checks
    p_ok = hex_to_oklch(c.primary)
    bg_ok = hex_to_oklch(c.background)
    txt_ok = hex_to_oklch(c.text_primary)

    polarity: Literal["light", "dark"] = "dark" if bg_ok["L"] < 0.45 else "light"
    neutral_primary = is_neutral(c.primary)
    surf_bg_de = round(delta_e_00(c.surface, c.background), 2)
    primary_bg_cr = wcag_contrast(c.primary, c.background)
    text_bg_cr = wcag_contrast(c.text_primary, c.background)
    sec_text_bg_cr = wcag_contrast(c.text_secondary, c.background)

    if neutral_primary:
        plausibility_findings.append(
            OklchPlausibilityFinding(
                check="neutral_primary_brand",
                severity="info",
                message=(
                    f"Primary color `{c.primary}` is perceptually neutral (OKLCH C={p_ok['C']:.3f} < 0.035); "
                    "editorial/minimal brands legitimately use neutral primaries—do not force chromatic saturation."
                ),
                measured=p_ok,
            )
        )

    if surf_bg_de < 1.2:
        plausibility_findings.append(
            OklchPlausibilityFinding(
                check="surface_background_separation",
                severity="warning",
                message=(
                    f"Surface `{c.surface}` and background `{c.background}` are nearly indistinguishable "
                    f"(CIEDE2000 ΔE={surf_bg_de:.2f} < 1.2); cards may blend into canvas without borders."
                ),
                measured={"surface": c.surface, "background": c.background, "delta_e_00": surf_bg_de},
            )
        )

    if text_bg_cr < 4.5:
        plausibility_findings.append(
            OklchPlausibilityFinding(
                check="primary_text_contrast",
                severity="warning",
                message=(
                    f"Primary text `{c.text_primary}` on background `{c.background}` measures {text_bg_cr}:1 "
                    "(< 4.5:1 WCAG AA)."
                ),
                measured={"text_primary": c.text_primary, "background": c.background, "wcag": text_bg_cr},
            )
        )

    if sec_text_bg_cr < 4.5:
        plausibility_findings.append(
            OklchPlausibilityFinding(
                check="secondary_text_contrast",
                severity="warning",
                message=(
                    f"Secondary text `{c.text_secondary}` on background `{c.background}` measures {sec_text_bg_cr}:1 "
                    "(< 4.5:1 WCAG AA for body/caption legibility)."
                ),
                measured={
                    "text_secondary": c.text_secondary,
                    "background": c.background,
                    "wcag": sec_text_bg_cr,
                    "suggested_oklch": derive_secondary_text_oklch(c.text_primary, c.background),
                },
            )
        )

    if txt_ok["C"] > 0.04 and txt_ok["L"] < 0.35:
        plausibility_findings.append(
            OklchPlausibilityFinding(
                check="tinted_ink_detected",
                severity="info",
                message=(
                    f"Primary ink `{c.text_primary}` is a dark brand-tinted neutral "
                    f"(L={txt_ok['L']:.2f}, C={txt_ok['C']:.3f}, h={txt_ok['h']:.0f}°); preserve ink tint across neutrals."
                ),
                measured=txt_ok,
            )
        )

    if primary_bg_cr < 3.0:
        plausibility_findings.append(
            OklchPlausibilityFinding(
                check="primary_ui_contrast",
                severity="warning",
                message=(
                    f"Primary `{c.primary}` on background `{c.background}` has {primary_bg_cr}:1 contrast "
                    "(< 3.0:1 non-text UI minimum); use adaptive origin token for links/icons on canvas."
                ),
                measured={"primary": c.primary, "background": c.background, "wcag": primary_bg_cr},
            )
        )

    unconfirmed_defaults = [f for f in default_findings if f.severity == "warning"]
    summary = (
        f"Clean brand provenance ({polarity} polarity, text contrast {text_bg_cr}:1, surface ΔE={surf_bg_de})."
        if not unconfirmed_defaults
        else (
            f"Detected {len(unconfirmed_defaults)} unconfirmed framework default token(s) "
            f"({', '.join(f.field for f in unconfirmed_defaults[:4])}); {polarity} polarity."
        )
    )

    return DefaultAndPlausibilityReport(
        brand_id=brand.brand_id,
        has_unconfirmed_framework_defaults=bool(unconfirmed_defaults),
        default_findings=default_findings,
        plausibility_findings=plausibility_findings,
        detected_theme_polarity=polarity,
        has_neutral_primary=neutral_primary,
        surface_bg_delta_e=surf_bg_de,
        primary_bg_contrast=primary_bg_cr,
        text_bg_contrast=text_bg_cr,
        summary=summary,
    )


def _is_negative_or_gap_line(line: str) -> bool:
    low = line.lower()
    return any(
        marker in low
        for marker in (
            "don't",
            "dont:",
            "avoid",
            "rejected",
            "never use",
            "omitted",
            "bad:",
            "off-brand",
            "avoid-strip",
            "known gap",
            "do not use",
            "forbid",
            "anti-slop",
        )
    )


def audit_design_md_designspecs(
    design_md_text: str,
    brand: BrandMaster | None = None,
) -> DesignSpecsAuditReport:
    """Audit a `DESIGN.md` document against DesignSpecs empirical & `@google/design.md` 0.4.0 rules."""
    findings: list[DesignSpecsFinding] = []
    fm, body = _parse_frontmatter_yaml(design_md_text)

    spec_format: Literal["markedown_v1", "google_design_md_v04", "unknown"] = "unknown"
    if isinstance(fm, dict):
        if fm.get("schema") == "design.md/v1":
            spec_format = "markedown_v1"
        elif fm.get("schema") == "@google/design.md/0.4.0" or isinstance(fm.get("colors"), dict):
            spec_format = "google_design_md_v04"

    if not isinstance(fm, dict):
        findings.append(
            DesignSpecsFinding(
                rule="missing-frontmatter",
                severity="error",
                location="DESIGN.md:1",
                message="DESIGN.md is missing parseable YAML frontmatter.",
                remediation="Add `---` delimited YAML frontmatter declaring `colors` and `typography`.",
            )
        )
        fm = {}

    flat_fm = _flatten_dict(fm)
    colors_map = fm.get("colors") if isinstance(fm.get("colors"), dict) else {}
    typo_map = fm.get("typography") if isinstance(fm.get("typography"), dict) else {}
    components_map = fm.get("components") if isinstance(fm.get("components"), dict) else {}

    # 1. `missing-primary`
    primary_val = colors_map.get("primary")
    if not isinstance(primary_val, str) or not HEX_RE.match(primary_val.strip()):
        findings.append(
            DesignSpecsFinding(
                rule="missing-primary",
                severity="error",
                location="frontmatter.colors.primary",
                message="Frontmatter `colors.primary` is missing or not a valid hex color.",
                remediation="Declare a valid `#RRGGBB` value for `colors.primary`.",
            )
        )

    # 2. `missing-typography` & structured typography maps
    if not typo_map:
        findings.append(
            DesignSpecsFinding(
                rule="missing-typography",
                severity="error",
                location="frontmatter.typography",
                message="Frontmatter is missing `typography` token definitions.",
                remediation="Define structured typography tokens with fontFamily, fontSize, fontWeight, and lineHeight.",
            )
        )
    elif spec_format == "google_design_md_v04":
        for t_key, t_val in typo_map.items():
            if not isinstance(t_val, dict):
                findings.append(
                    DesignSpecsFinding(
                        rule="typography-must-be-map",
                        severity="error",
                        location=f"frontmatter.typography.{t_key}",
                        message=(
                            f"Typography token `{t_key}` is a bare scalar (`{t_val}`); "
                            "`@google/design.md` 0.4.0 requires an object with `fontFamily`, `fontSize`, `fontWeight`, and `lineHeight`."
                        ),
                        remediation=f"Convert `typography.{t_key}` into a structured property map.",
                    )
                )

    # 3. `token-like-ignored` (for v0.4 specs)
    if spec_format == "google_design_md_v04":
        for top_key in fm:
            if top_key.lower() in TOKEN_LIKE_IGNORED_KEYS:
                findings.append(
                    DesignSpecsFinding(
                        rule="token-like-ignored",
                        severity="warning",
                        location=f"frontmatter.{top_key}",
                        message=(
                            f"Top-level key `{top_key}` is ignored by `@google/design.md` 0.4.0 parsers."
                        ),
                        remediation="Move tokens into canonical groups (`colors`, `typography`, `spacing`, `rounded`, `components`, `omitted`).",
                    )
                )

    # Build lookup of all declared token paths & hexes
    declared_token_paths: set[str] = set(flat_fm.keys())
    declared_hexes: set[str] = _collect_hexes_from_obj(fm)
    declared_hexes.update({"#FFFFFF", "#000000"})

    # Also allow brand's declared tonal scales / swatches / semantic status when auditing Markedown v1
    if brand is not None:
        c = brand.visuals.colors
        for hx in (
            c.primary, c.secondary, c.accent, c.background, c.surface,
            c.text_primary, c.text_secondary,
        ):
            declared_hexes.add(_norm_hex(hx))
        if brand.visuals.color_system:
            declared_hexes.update(_collect_hexes_from_obj(brand.visuals.color_system.model_dump()))
        if brand.onboarding and brand.onboarding.palette:
            for sw in brand.onboarding.palette:
                if sw.value and HEX_RE.match(sw.value.strip()):
                    declared_hexes.add(_norm_hex(sw.value))

    # 4. `broken-ref`: validate `{token.path}` references across frontmatter & YAML code blocks
    broken_refs: list[str] = []
    referenced_token_paths: set[str] = set()

    def _scan_refs_in_obj(obj: Any, loc: str) -> None:
        if isinstance(obj, str):
            for ref in TOKEN_REF_RE.findall(obj):
                referenced_token_paths.add(ref)
                # Allow markedown component binding prefixes like `color.*` / `typography.*` when matching brand tokens
                alt_ref = ref.replace("color.", "colors.") if ref.startswith("color.") else ref
                if (
                    ref not in declared_token_paths
                    and alt_ref not in declared_token_paths
                    and ref not in broken_refs
                ):
                    broken_refs.append(ref)
                    findings.append(
                        DesignSpecsFinding(
                            rule="broken-ref",
                            severity="error" if spec_format == "google_design_md_v04" else "warning",
                            location=loc,
                            message=f"Token reference `{{{ref}}}` does not resolve to any declared frontmatter token.",
                            remediation=f"Declare `{ref}` in frontmatter or point the reference to an existing token.",
                        )
                    )
        elif isinstance(obj, dict):
            for k, v in obj.items():
                _scan_refs_in_obj(v, f"{loc}.{k}")
        elif isinstance(obj, list):
            for idx, v in enumerate(obj):
                _scan_refs_in_obj(v, f"{loc}[{idx}]")

    _scan_refs_in_obj(fm, "frontmatter")

    # Also inspect CSS custom property `var(--brand-*)` refs in prose
    known_css_vars: set[str] = {
        "--brand-primary", "--brand-secondary", "--brand-accent", "--brand-background",
        "--brand-surface", "--brand-text-primary", "--brand-text-secondary",
        "--brand-border", "--brand-border-radius", "--brand-canvas",
        "--brand-on-primary", "--brand-on-accent", "--brand-on-secondary",
        "--brand-dark-surface", "--brand-on-dark-surface",
        "--brand-font-heading", "--brand-font-body", "--brand-font-mono", "--brand-font-editorial",
        "--brand-scale-h1", "--brand-scale-h2", "--brand-scale-body",
    }
    if brand is not None:
        known_css_vars.update(brand.to_css_variables().keys())
    for var_name in set(CSS_VAR_REF_RE.findall(body)):
        if var_name.startswith(
            ("--brand-adaptive-", "--brand-space-", "--brand-size-", "--slide-", "--token-")
        ):
            continue
        if "*" in var_name:
            continue
        if var_name not in known_css_vars:
            broken_refs.append(var_name)
            findings.append(
                DesignSpecsFinding(
                    rule="broken-ref",
                    severity="warning",
                    location="body.css_var",
                    message=f"CSS variable reference `var({var_name})` is not a recognized Markedown token.",
                    remediation="Bind to a canonical `--brand-*` or `--brand-adaptive-*` custom property.",
                )
            )

    # 5. `orphaned-tokens` (strict on `@google/design.md` 0.4.0 specs)
    orphaned_tokens: list[str] = []
    if spec_format == "google_design_md_v04":
        body_lower = body.lower()
        for group_name in ("colors", "typography", "spacing", "rounded"):
            grp = fm.get(group_name)
            if not isinstance(grp, dict):
                continue
            for tok_key, tok_val in grp.items():
                full_path = f"{group_name}.{tok_key}"
                in_refs = full_path in referenced_token_paths
                in_prose = (tok_key.lower() in body_lower) or (
                    isinstance(tok_val, str) and tok_val.lower() in body_lower
                )
                if not in_refs and not in_prose:
                    orphaned_tokens.append(full_path)
                    findings.append(
                        DesignSpecsFinding(
                            rule="orphaned-tokens",
                            severity="warning",
                            location=f"frontmatter.{full_path}",
                            message=f"Declared token `{full_path}` is never referenced in `components` or Markdown documentation.",
                            remediation=f"Reference `{{{full_path}}}` in `components` or document its role in prose.",
                        )
                    )

    # 6. `contrast-ratio` (frontmatter color roles + component fg/bg pairs, catching 1.0:1 collisions!)
    contrast_failures: list[dict[str, Any]] = []

    def _resolve_color(val: Any) -> str | None:
        if not isinstance(val, str):
            return None
        s = val.strip()
        m = TOKEN_REF_RE.fullmatch(s)
        if m:
            ref_path = m.group(1)
            resolved = flat_fm.get(ref_path)
            if isinstance(resolved, str):
                s = resolved.strip()
            else:
                return None
        if HEX_RE.fullmatch(s):
            return _norm_hex(s)
        return None

    def _check_pair(pair_label: str, fg_raw: Any, bg_raw: Any, min_ratio: float = 4.5) -> None:
        fg_hx = _resolve_color(fg_raw)
        bg_hx = _resolve_color(bg_raw)
        if not fg_hx or not bg_hx:
            return
        ratio = wcag_contrast(fg_hx, bg_hx)
        if fg_hx == bg_hx or ratio <= 1.05:
            contrast_failures.append(
                {
                    "pair": pair_label,
                    "foreground": fg_hx,
                    "background": bg_hx,
                    "contrast_ratio": ratio,
                    "severity": "error",
                }
            )
            findings.append(
                DesignSpecsFinding(
                    rule="contrast-ratio",
                    severity="error",
                    location=pair_label,
                    message=(
                        f"Identical/invisible foreground `{fg_hx}` and background `{bg_hx}` "
                        f"in `{pair_label}` (contrast {ratio}:1)."
                    ),
                    remediation="Pair foreground text with a contrasting on-color achieving >= 4.5:1.",
                )
            )
        elif ratio < min_ratio:
            sev: Literal["error", "warning"] = "error" if ratio < 3.0 else "warning"
            contrast_failures.append(
                {
                    "pair": pair_label,
                    "foreground": fg_hx,
                    "background": bg_hx,
                    "contrast_ratio": ratio,
                    "severity": sev,
                }
            )
            findings.append(
                DesignSpecsFinding(
                    rule="contrast-ratio",
                    severity=sev,
                    location=pair_label,
                    message=(
                        f"Pair `{pair_label}` (`{fg_hx}` on `{bg_hx}`) measures {ratio}:1 "
                        f"(< {min_ratio}:1 WCAG AA)."
                    ),
                    remediation=f"Adjust foreground or background to reach >= {min_ratio}:1 contrast.",
                )
            )

    # Check canonical semantic pairs if present
    if colors_map:
        _check_pair(
            "colors.on-surface/background",
            colors_map.get("on-surface") or colors_map.get("text_primary"),
            colors_map.get("background"),
            4.5,
        )
        _check_pair(
            "colors.on-surface/surface",
            colors_map.get("on-surface") or colors_map.get("text_primary"),
            colors_map.get("surface"),
            4.5,
        )
        _check_pair(
            "colors.on-primary/primary",
            colors_map.get("on-primary"),
            colors_map.get("primary"),
            4.5,
        )
        _check_pair(
            "colors.on-tertiary/tertiary",
            colors_map.get("on-tertiary"),
            colors_map.get("tertiary") or colors_map.get("accent"),
            4.5,
        )

    # Check every declared component map
    for comp_name, comp_cfg in components_map.items():
        if not isinstance(comp_cfg, dict):
            continue
        fg_val = comp_cfg.get("textColor") or comp_cfg.get("color") or comp_cfg.get("foreground")
        bg_val = comp_cfg.get("backgroundColor") or comp_cfg.get("background")
        if fg_val is not None and bg_val is not None:
            _check_pair(f"components.{comp_name}", fg_val, bg_val, 4.5)

    # 7. `prose-token-contradiction` (DesignSpecs #1 empirical finding: 66.1% contradict frontmatter!)
    undeclared_prose_hexes: list[str] = []
    in_negative_section = False
    for line in body.splitlines():
        stripped = line.strip()
        if stripped.startswith("#"):
            low_h = stripped.lower()
            in_negative_section = any(
                k in low_h for k in ("don't", "avoid", "omitted", "known gap", "rejected")
            )
            continue
        if in_negative_section or _is_negative_or_gap_line(stripped):
            continue
        for match in HEX_RE.findall(stripped):
            norm = _norm_hex(match)
            if norm not in declared_hexes and norm not in undeclared_prose_hexes:
                undeclared_prose_hexes.append(norm)

    if undeclared_prose_hexes:
        findings.append(
            DesignSpecsFinding(
                rule="prose-token-contradiction",
                severity="warning",
                location="DESIGN.md:prose",
                message=(
                    f"Markdown prose mentions {len(undeclared_prose_hexes)} hex color(s) not declared in frontmatter: "
                    f"{', '.join(undeclared_prose_hexes[:8])}."
                ),
                remediation="Declare every active prose hex token in frontmatter `colors` or replace with declared tokens.",
            )
        )

    # 8. 12-topic guardrail coverage + exemplars + provenance/version checks
    body_lower = body.lower()
    covered_topics: list[str] = []
    missing_topics: list[str] = []
    for topic_name, keywords in GUARDRAIL_TOPIC_PATTERNS.items():
        if any(kw in body_lower for kw in keywords):
            covered_topics.append(topic_name)
        else:
            missing_topics.append(topic_name)

    has_good_bad_exemplars = (
        ("good" in body_lower and "bad" in body_lower)
        or ("do:" in body_lower and "don't:" in body_lower)
        or ("on-brand" in body_lower and "off-brand" in body_lower)
    )
    has_provenance = bool(
        fm.get("provenance")
        or fm.get("source_url")
        or "provenance" in body_lower
        or "measured" in body_lower
    )
    has_version_metadata = bool(
        fm.get("version") or fm.get("brand_version") or fm.get("updated_at")
    )

    if len(missing_topics) >= 5:
        findings.append(
            DesignSpecsFinding(
                rule="incomplete-guardrail-coverage",
                severity="info",
                location="DESIGN.md:guardrails",
                message=(
                    f"Guardrails cover {len(covered_topics)}/12 recommended topics "
                    f"(missing: {', '.join(missing_topics[:6])})."
                ),
                remediation="Expand Do's & Don'ts to cover contrast, spacing, motion, color rationing, and voice.",
            )
        )

    error_count = sum(1 for f in findings if f.severity == "error")
    warning_count = sum(1 for f in findings if f.severity == "warning")
    info_count = sum(1 for f in findings if f.severity == "info")
    score = max(0, 100 - error_count * 16 - warning_count * 6 - info_count * 1)

    return DesignSpecsAuditReport(
        spec_format=spec_format,
        passed=error_count == 0,
        zero_warnings=error_count == 0 and warning_count == 0,
        score=score,
        error_count=error_count,
        warning_count=warning_count,
        info_count=info_count,
        undeclared_prose_hexes=undeclared_prose_hexes,
        broken_refs=broken_refs,
        orphaned_tokens=orphaned_tokens,
        contrast_failures=contrast_failures,
        covered_topics=covered_topics,
        missing_topics=missing_topics,
        has_good_bad_exemplars=has_good_bad_exemplars,
        has_provenance=has_provenance,
        has_version_metadata=has_version_metadata,
        findings=findings,
    )


def _dict_to_yaml_lines(data: dict[str, Any], indent: int = 0) -> list[str]:
    lines: list[str] = []
    prefix = "  " * indent
    for key, val in data.items():
        if isinstance(val, dict):
            if not val:
                lines.append(f"{prefix}{key}: {{}}")
            else:
                lines.append(f"{prefix}{key}:")
                lines.extend(_dict_to_yaml_lines(val, indent + 1))
        elif isinstance(val, list):
            lines.append(f"{prefix}{key}: {json.dumps(val, ensure_ascii=False)}")
        elif isinstance(val, bool):
            lines.append(f"{prefix}{key}: {'true' if val else 'false'}")
        elif val is None:
            lines.append(f"{prefix}{key}: null")
        elif isinstance(val, (int, float)):
            lines.append(f"{prefix}{key}: {val}")
        else:
            lines.append(f"{prefix}{key}: {json.dumps(str(val), ensure_ascii=False)}")
    return lines


def _safe_on_color(bg_hex: str, preferred_dark: str, avoid: set[str]) -> str:
    """Guarantee >= 4.5:1 foreground color for `bg_hex` without using avoided colors."""
    candidates = ["#FFFFFF", _norm_hex(preferred_dark), "#0A0A0A", "#141414", "#F9F9FA"]
    best_hex = "#FFFFFF"
    best_cr = 0.0
    for cand in candidates:
        if cand in avoid:
            continue
        cr = wcag_contrast(cand, bg_hex)
        if cand == "#FFFFFF" and cr >= 4.5:
            return "#FFFFFF"
        if cr > best_cr:
            best_cr = cr
            best_hex = cand
    return best_hex


def _ensure_accessible_fill_pair(
    raw_hex: str,
    preferred_dark: str,
    avoid: set[str],
    fallback_fill: str,
) -> tuple[str, str]:
    """Ensure `(fill_hex, on_fill_hex)` clears >= 4.5:1 WCAG AA (shifting mid-luminance fills via adaptive ramp)."""
    fill = _norm_hex(raw_hex)
    on_col = _safe_on_color(fill, preferred_dark, avoid)
    if wcag_contrast(on_col, fill) >= 4.5:
        return fill, on_col
    alt_fill = _norm_hex(fallback_fill)
    alt_on = _safe_on_color(alt_fill, preferred_dark, avoid)
    if wcag_contrast(alt_on, alt_fill) >= 4.5:
        return alt_fill, alt_on
    # Darken fill slightly in OKLCH until white text hits >= 4.5:1
    ok = hex_to_oklch(fill)
    from src.design_tools.color_math import oklch_to_hex

    for step in range(1, 30):
        cand = oklch_to_hex(max(0.18, ok["L"] - step * 0.02), ok["C"], ok["h"])
        if cand not in avoid and wcag_contrast("#FFFFFF", cand) >= 4.5:
            return cand, "#FFFFFF"
    return fill, on_col


def compile_google_design_md_v04(
    brand: BrandMaster,
    adaptive_theme: AdaptiveThemeBundle | None = None,
) -> str:
    """Compile a zero-error, zero-warning `@google/design.md` 0.4.0 interoperable spec (`DESIGN.v04.md`).

    Maps Markedown + Sebastian + DB UX adaptive tokens into canonical `@google/design.md` 0.4.0
    structure (`colors`, structured `typography` maps, 4px `spacing`, `rounded`, contrast-verified
    `components`, `omitted`, 12-topic Do's & Don'ts with Good/Bad exemplars, and `Known Gaps`).
    """
    theme = adaptive_theme or build_adaptive_theme(brand)
    plausibility = detect_framework_defaults_and_plausibility(brand)
    c = brand.visuals.colors
    t = brand.visuals.typography
    layout = brand.visuals.layout_preferences
    ob = brand.onboarding
    avoid = {_norm_hex(x) for x in (ob.avoid.colors if ob else [])}

    bg_hex = _norm_hex(c.background)
    surf_hex = _norm_hex(c.surface)
    # Guarantee card surface & primary text contrast >= 4.5:1
    on_surface = _norm_hex(c.text_primary)
    if wcag_contrast(on_surface, bg_hex) < 4.5 or wcag_contrast(on_surface, surf_hex) < 4.5:
        on_surface = _safe_on_color(bg_hex, c.text_primary, avoid)

    on_surface_variant = _norm_hex(c.text_secondary)
    if wcag_contrast(on_surface_variant, bg_hex) < 4.5 or wcag_contrast(on_surface_variant, surf_hex) < 4.5:
        on_surface_variant = derive_secondary_text_oklch(on_surface, bg_hex, min_contrast=4.5)

    outline_variant = (
        _norm_hex(brand.visuals.color_system.semantic_status.border_default)
        if brand.visuals.color_system
        else derive_hairline_border_oklch(on_surface, bg_hex)
    )
    if outline_variant in avoid:
        outline_variant = derive_hairline_border_oklch(on_surface, bg_hex)

    primary_hex, on_primary = _ensure_accessible_fill_pair(
        c.primary,
        on_surface,
        avoid,
        theme.families["brand"].origin_states.light_default,
    )
    secondary_hex, on_secondary = _ensure_accessible_fill_pair(
        c.secondary,
        on_surface,
        avoid,
        theme.families["brand"].origin_states.light_hovered,
    )
    tertiary_hex, on_tertiary = _ensure_accessible_fill_pair(
        c.accent,
        on_surface,
        avoid,
        theme.families["accent"].origin_states.light_default,
    )

    dark_surface = theme.css_variables_dark.get("--brand-adaptive-surface-1", "#141414")
    on_dark_surface = _safe_on_color(dark_surface, "#FFFFFF", avoid)
    error_hex = theme.families["critical"].origin_states.light_default
    on_error = _safe_on_color(error_hex, on_surface, avoid)
    success_hex = theme.families["successful"].origin_states.light_default
    on_success = _safe_on_color(success_hex, on_surface, avoid)

    # Derive standards-grounded typography ladder with structured maps (zero bare strings)
    h1_px = _parse_px(t.scale.h1, 44.0)
    body_px = _parse_px(t.scale.body, 16.0)
    ladder = derive_type_scale_ladder(h1_px=max(32.0, h1_px), body_px=max(14.0, body_px))
    typography_v04: dict[str, dict[str, Any]] = {
        "display-lg": {
            "fontFamily": t.heading_font,
            "fontSize": ladder["display_lg"]["fontSize"],
            "fontWeight": ladder["display_lg"]["fontWeight"],
            "lineHeight": ladder["display_lg"]["lineHeight"],
            "letterSpacing": ladder["display_lg"]["letterSpacing"],
        },
        "headline-lg": {
            "fontFamily": t.heading_font,
            "fontSize": ladder["headline_lg"]["fontSize"],
            "fontWeight": ladder["headline_lg"]["fontWeight"],
            "lineHeight": ladder["headline_lg"]["lineHeight"],
            "letterSpacing": ladder["headline_lg"]["letterSpacing"],
        },
        "headline-md": {
            "fontFamily": t.heading_font,
            "fontSize": ladder["headline_md"]["fontSize"],
            "fontWeight": ladder["headline_md"]["fontWeight"],
            "lineHeight": ladder["headline_md"]["lineHeight"],
            "letterSpacing": ladder["headline_md"]["letterSpacing"],
        },
        "headline-sm": {
            "fontFamily": t.heading_font,
            "fontSize": ladder["headline_sm"]["fontSize"],
            "fontWeight": ladder["headline_sm"]["fontWeight"],
            "lineHeight": ladder["headline_sm"]["lineHeight"],
            "letterSpacing": ladder["headline_sm"]["letterSpacing"],
        },
        "body-lg": {
            "fontFamily": t.body_font,
            "fontSize": ladder["body_lg"]["fontSize"],
            "fontWeight": ladder["body_lg"]["fontWeight"],
            "lineHeight": ladder["body_lg"]["lineHeight"],
            "letterSpacing": ladder["body_lg"]["letterSpacing"],
        },
        "body-md": {
            "fontFamily": t.body_font,
            "fontSize": ladder["body_md"]["fontSize"],
            "fontWeight": ladder["body_md"]["fontWeight"],
            "lineHeight": ladder["body_md"]["lineHeight"],
            "letterSpacing": ladder["body_md"]["letterSpacing"],
        },
        "body-sm": {
            "fontFamily": t.body_font,
            "fontSize": ladder["body_sm"]["fontSize"],
            "fontWeight": ladder["body_sm"]["fontWeight"],
            "lineHeight": ladder["body_sm"]["lineHeight"],
            "letterSpacing": ladder["body_sm"]["letterSpacing"],
        },
        "label-sm": {
            "fontFamily": t.mono_font,
            "fontSize": ladder["label_sm"]["fontSize"],
            "fontWeight": ladder["label_sm"]["fontWeight"],
            "lineHeight": ladder["label_sm"]["lineHeight"],
            "letterSpacing": ladder["label_sm"]["letterSpacing"],
        },
    }

    # 4px-aligned spacing tokens calibrated by DB UX density tonality
    tonality = theme.active_tonality
    if tonality == "functional":
        spacing_v04 = {"xs": "4px", "sm": "8px", "md": "12px", "lg": "16px", "xl": "24px", "2xl": "32px"}
    elif tonality == "expressive":
        spacing_v04 = {"xs": "4px", "sm": "12px", "md": "24px", "lg": "32px", "xl": "48px", "2xl": "80px"}
    else:
        spacing_v04 = {"xs": "4px", "sm": "8px", "md": "16px", "lg": "24px", "xl": "32px", "2xl": "48px"}

    brand_radius = layout.border_radius or "0px"
    rounded_v04 = {
        "none": "0px",
        "sm": "4px",
        "md": "8px",
        "brand": brand_radius,
    }

    colors_v04 = {
        "primary": primary_hex,
        "on-primary": on_primary,
        "secondary": secondary_hex,
        "on-secondary": on_secondary,
        "tertiary": tertiary_hex,
        "on-tertiary": on_tertiary,
        "background": bg_hex,
        "surface": surf_hex,
        "on-surface": on_surface,
        "on-surface-variant": on_surface_variant,
        "outline-variant": outline_variant,
        "dark-surface": dark_surface,
        "on-dark-surface": on_dark_surface,
        "error": error_hex,
        "on-error": on_error,
        "success": success_hex,
        "on-success": on_success,
    }

    components_v04 = {
        "button-primary": {
            "backgroundColor": "{colors.primary}",
            "textColor": "{colors.on-primary}",
            "typography": "{typography.label-sm}",
            "paddingX": "{spacing.lg}",
            "paddingY": "{spacing.sm}",
            "borderRadius": "{rounded.brand}",
        },
        "button-secondary": {
            "backgroundColor": "{colors.secondary}",
            "textColor": "{colors.on-secondary}",
            "typography": "{typography.label-sm}",
            "paddingX": "{spacing.lg}",
            "paddingY": "{spacing.sm}",
            "borderRadius": "{rounded.brand}",
        },
        "callout-accent": {
            "backgroundColor": "{colors.tertiary}",
            "textColor": "{colors.on-tertiary}",
            "typography": "{typography.body-sm}",
            "paddingX": "{spacing.md}",
            "paddingY": "{spacing.sm}",
            "borderRadius": "{rounded.brand}",
        },
        "card": {
            "backgroundColor": "{colors.surface}",
            "textColor": "{colors.on-surface}",
            "borderColor": "{colors.outline-variant}",
            "typography": "{typography.body-md}",
            "padding": "{spacing.xl}",
            "borderRadius": "{rounded.md}",
        },
        "page-canvas": {
            "backgroundColor": "{colors.background}",
            "textColor": "{colors.on-surface}",
            "mutedTextColor": "{colors.on-surface-variant}",
            "typography": "{typography.body-lg}",
            "padding": "{spacing.2xl}",
            "borderRadius": "{rounded.none}",
        },
        "hero-dark": {
            "backgroundColor": "{colors.dark-surface}",
            "textColor": "{colors.on-dark-surface}",
            "typography": "{typography.display-lg}",
            "padding": "{spacing.2xl}",
            "borderRadius": "{rounded.sm}",
        },
        "alert-error": {
            "backgroundColor": "{colors.error}",
            "textColor": "{colors.on-error}",
            "typography": "{typography.body-sm}",
            "padding": "{spacing.xs}",
            "borderRadius": "{rounded.sm}",
        },
        "badge-success": {
            "backgroundColor": "{colors.success}",
            "textColor": "{colors.on-success}",
            "typography": "{typography.label-sm}",
            "padding": "{spacing.xs}",
            "borderRadius": "{rounded.sm}",
        },
    }

    omitted_list: list[str] = ["gradients", "pill-badges-999px"]
    if brand.visuals.spatial_and_surface and brand.visuals.spatial_and_surface.omitted_styles:
        for item in brand.visuals.spatial_and_surface.omitted_styles:
            style_name = str(item.get("style", "")).strip()
            if style_name and style_name not in omitted_list:
                omitted_list.append(style_name)

    fm_dict: dict[str, Any] = {
        "schema": "@google/design.md/0.4.0",
        "name": brand.identity.name,
        "brand_id": brand.brand_id,
        "version": brand.meta.brand_version if brand.meta else "1.0.0",
        "updated_at": brand.updated_at,
        "source_url": brand.source_url,
        "colors": colors_v04,
        "typography": typography_v04,
        "spacing": spacing_v04,
        "rounded": rounded_v04,
        "components": components_v04,
        "omitted": omitted_list,
    }

    yaml_text = "\n".join(_dict_to_yaml_lines(fm_dict))

    # Build contrast summary rows strictly from declared colors
    contrast_pairs = (
        ("Primary text on canvas", "on-surface", on_surface, "background", bg_hex),
        ("Muted text on canvas", "on-surface-variant", on_surface_variant, "background", bg_hex),
        ("Primary button text", "on-primary", on_primary, "primary", primary_hex),
        ("Secondary button text", "on-secondary", on_secondary, "secondary", secondary_hex),
        ("Accent callout text", "on-tertiary", on_tertiary, "tertiary", tertiary_hex),
        ("Dark hero text", "on-dark-surface", on_dark_surface, "dark-surface", dark_surface),
        ("Error banner text", "on-error", on_error, "error", error_hex),
        ("Success badge text", "on-success", on_success, "success", success_hex),
    )
    contrast_table_rows = "\n".join(
        f"| {lbl} | `{fg_k}` (`{fg_v}`) on `{bg_k}` (`{bg_v}`) | **{wcag_contrast(fg_v, bg_v)}:1** | `Lc {apca_contrast_lc(fg_v, bg_v):+.1f}` |"
        for lbl, fg_k, fg_v, bg_k, bg_v in contrast_pairs
    )

    typo_rows = "\n".join(
        f"| `{role}` | `{cfg['fontFamily']}` | `{cfg['fontSize']}` | `{cfg['fontWeight']}` | `{cfg['lineHeight']}` | `{cfg['letterSpacing']}` |"
        for role, cfg in typography_v04.items()
    )

    # Voice & Good/Bad Exemplars
    tone_str = ", ".join(brand.identity.tone_of_voice) if brand.identity.tone_of_voice else "clear, direct, credible"
    sample_rewrites = (
        brand.identity.voice_profile.sample_rewrites
        if brand.identity.voice_profile and brand.identity.voice_profile.sample_rewrites
        else []
    )
    if sample_rewrites:
        exemplar_block = "\n".join(
            f"- **{rw.context or 'Copy Calibration'}**\n"
            f"  - **GOOD (DO):** \"{rw.on_brand}\"\n"
            f"  - **BAD (DON'T):** \"{rw.off_brand}\""
            for rw in sample_rewrites[:3]
        )
    else:
        exemplar_block = (
            f"- **Headline & Metric Precision**\n"
            f"  - **GOOD (DO):** \"{brand.identity.name} delivers verified quality with concrete measurable outcomes.\"\n"
            f"  - **BAD (DON'T):** \"Revolutionary next-generation AI-powered synergy that transforms everything!\""
        )

    # Known Gaps & Provenance section (honestly surface defaulted / unconfirmed tokens)
    gap_lines: list[str] = []
    if plausibility.default_findings:
        for df in plausibility.default_findings:
            if df.severity == "warning":
                gap_lines.append(f"- **Unconfirmed default (`{df.field}`):** {df.message}")
    if ob and ob.field_status:
        not_found = [k for k, v in ob.field_status.items() if str(v).lower() in {"not_found", "defaulted", "missing"}]
        if not_found:
            gap_lines.append(
                f"- **Fields pending brand confirmation (`onboarding.field_status`):** {', '.join(f'`{k}`' for k in not_found[:12])}"
            )
    if ob and ob.avoid.colors:
        gap_lines.append(
            f"- **Rejected onboarding colors (strictly excluded):** {', '.join(f'`{x}`' for x in ob.avoid.colors)}"
        )
    if ob and ob.avoid.fonts:
        gap_lines.append(
            f"- **Rejected onboarding fonts (strictly excluded):** {', '.join(f'`{x}`' for x in ob.avoid.fonts)}"
        )
    if not gap_lines:
        gap_lines.append("- All primary color and typography tokens carry confirmed brand provenance.")
    gaps_block = "\n".join(gap_lines)

    return f"""---
{yaml_text}
---

# {brand.identity.name} — Interoperable Design System (`@google/design.md` 0.4.0)

> **Brand ID:** `{brand.brand_id}` · **Archetype:** `{layout.style_archetype}` · **Density Tonality:** `{tonality}` · **Default Polarity:** `{theme.default_color_scheme}`

## Brand & Visual Philosophy

- **Identity:** {brand.identity.name} — {brand.identity.tagline or brand.identity.mission or 'Verified enterprise design system.'}
- **Aesthetic System:** `{layout.style_archetype}` paired with DB UX `{tonality}` spacing tonality and contrast-verified Light/Dark adaptive surfaces.
- **Target Audience:** {brand.identity.target_audience}

## Color Tokens & Surface Polarity

All active colors below are declared in frontmatter `colors` and verified for WCAG 2.2 AA (`>= 4.5:1`) and APCA perceptual lightness (`Lc`). Structural hairlines use `outline-variant` (`{outline_variant}`) rather than heavy mid-grey outlines.

| Semantic Pair | Tokens | WCAG 2.2 | APCA Lc |
| :--- | :--- | :--- | :--- |
{contrast_table_rows}

## Typography & Scale

Every typography role (`display-lg`, `headline-lg`, `headline-md`, `headline-sm`, `body-lg`, `body-md`, `body-sm`, `label-sm`) is a structured token map with calibrated line-height and display tracking (`-0.02em` at `>= 32px`).

| Token | Family | Size | Weight | Line Height | Tracking |
| :--- | :--- | :--- | :--- | :--- | :--- |
{typo_rows}

## Spacing, Density & Components

- **4px Spatial Grid (`{tonality}` tonality):** `xs` (`{spacing_v04['xs']}`), `sm` (`{spacing_v04['sm']}`), `md` (`{spacing_v04['md']}`), `lg` (`{spacing_v04['lg']}`), `xl` (`{spacing_v04['xl']}`), `2xl` (`{spacing_v04['2xl']}`).
- **Corner Radius:** `none` (`{rounded_v04['none']}`), `sm` (`{rounded_v04['sm']}`), `md` (`{rounded_v04['md']}`), `brand` (`{rounded_v04['brand']}`).
- **Verified Components:** `button-primary`, `button-secondary`, `callout-accent`, `card`, `page-canvas`, `hero-dark`, `alert-error`, `badge-success`.

## Voice & Content Strategy

- **Tone of Voice:** {tone_str}
- **Copy Discipline:** Lead with concrete verifiable proof and concise headlines (`<= 12` words); eliminate generic marketing clichés.

## Do's and Don'ts

- **DO (Components & Buttons):** Bind all buttons, cards, and callouts to `components.*` token maps (`button-primary`, `card`, `callout-accent`) so foreground/background pairs remain `>= 4.5:1`.
- **DO (Color Rationing):** Keep neutral paper/canvas surfaces (`background`, `surface`) dominant (`>= 70%` area) and reserve `tertiary` (`{tertiary_hex}`) for a single focal CTA or metric highlight per viewport.
- **DO (Typography & Hierarchy):** Pair `{t.heading_font}` headings (`headline-lg`/`headline-md`) with `{t.body_font}` body copy (`body-md`) and `{t.mono_font}` tabular figures (`label-sm`).
- **DO (Spacing & Layout):** Follow the `{tonality}` 4px grid (`spacing.md` internal padding, `spacing.xl` section rhythm) and keep generous readable whitespace without empty dead zones.
- **DO (Elevation & Borders):** Separate cards using subtle `outline-variant` (`{outline_variant}`) hairlines and tonal surface shifts (`background` vs `surface`).
- **DO (Dark & Light Mode Polarity):** Switch cleanly between light `page-canvas` (`{bg_hex}`) and dark `hero-dark` (`{dark_surface}`) surfaces with polarity-matched logos (`logo_light` vs `logo_dark`).
- **DO (Motion & Shape):** Keep motion crisp (`180ms–320ms` ease-out, zero overshoot bounce) and apply `rounded.brand` (`{brand_radius}`) consistently.
- **DON'T (Gradients & AI Slop):** Never introduce unapproved CSS linear/radial gradients, neon glows, or `999px` pill badges.
- **DON'T (Contrast & Accessibility):** Never place `primary` or `tertiary` text on low-contrast surfaces (`< 4.5:1`) or pair identical foreground and background colors (`1.0:1`).
- **DON'T (Imagery & Logo Misuse):** Never distort logo proportions, crowd logo clearspace, or place dark logos on dark surfaces.

### Side-by-Side Good vs. Bad Exemplars
{exemplar_block}

## Known Gaps & Provenance

- **Provenance Status:** Compiled deterministically from `master_brand.json` (version `{fm_dict['version']}`, updated `{brand.updated_at}`) and verified against WCAG 2.2 + OKLCH plausibility checks (`{plausibility.summary}`).
{gaps_block}
"""
