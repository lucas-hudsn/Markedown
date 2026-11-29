"""Canonical Per-Brand `DESIGN.md` Compiler, Spec Linter, Artifact Linter & Diff Engine (Step 1.6).

Implements the Markedown `DESIGN.md` philosophy:
1. `compile_design_md(brand, onboarding_profile)` — Synthesizes a dual-layer `DESIGN.md`
   combining deterministic YAML frontmatter tokens with 6 structured Markdown sections
   capturing aesthetic philosophy, semantic color hierarchy, print-to-screen typography
   scaling, component anatomy, and explicit DO / DON'T guardrails.
2. `lint_design_md(design_md_text, brand)` — Validates YAML frontmatter schema, required
   Markdown sections, onboarding `avoid` token isolation, and WCAG 2.1 AA/AAA contrast.
3. `lint_artifact_against_design_md(brand, deck, html_content, design_md_text)` — Deterministic
   linter that audits `SlideDeck` ASTs and rendered HTML presentations against `DESIGN.md`
   guardrails (token drift, rejected onboarding colors/fonts, meta-prompt leakage, mid-word
   truncation, domain mismatch, broken local filesystem image paths, and density limits).
4. `diff_design_md(previous_md, current_md, previous_brand, current_brand)` — Tracks token-level
   changes, WCAG score deltas, and guardrail updates across brand syncs.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.design_tools.consistency_tools import (
    HEX_COLOR_RE,
    WCAGAuditReport,
    audit_color_accessibility,
    contrast_ratio,
)
from src.models.brand import BrandMaster
from src.models.presentation import ALL_SLIDE_LAYOUTS, SlideDeck

REQUIRED_DESIGN_MD_SECTIONS: tuple[str, ...] = (
    "## 1. Brand & Aesthetic Philosophy",
    "## 2. Color Hierarchy & Semantic Application",
    "## 3. Typography & Hierarchy",
    "## 4. Layout, Spacing & Elevation",
    "## 5. Component & Slide Archetype Rules",
    "## 6. Do's and Don'ts (Guardrails & Negative Constraints)",
)

META_INSTRUCTION_PHRASES: tuple[str, ...] = (
    "hook the audience with",
    "quantify the operational bottleneck",
    "introduce the flagship platform architecture",
    "highlight three concrete differentiators",
    "contrast our platform directly against",
    "reinforce credibility with mission impact",
    "drive immediate action with a clear next step",
)

TRUNCATION_ARTIFACT_RE = re.compile(r"\b[a-zA-Z]{1,3}\.\.\.$")


class DesignMdLintIssue(BaseModel):
    """Single validation issue found in `DESIGN.md` or a generated artifact."""

    code: str
    severity: Literal["error", "warning"] = "error"
    location: str = "DESIGN.md"
    message: str
    remediation: str = ""


class DesignMdLintReport(BaseModel):
    """Validation report produced by `lint_design_md`."""

    brand_id: str
    valid: bool
    score: int = Field(ge=0, le=100)
    wcag_score: int = Field(ge=0, le=100)
    frontmatter_present: bool
    sections_found: list[str]
    missing_sections: list[str]
    issues: list[DesignMdLintIssue] = Field(default_factory=list)
    designspecs_audit: dict[str, Any] | None = None


class ArtifactLintReport(BaseModel):
    """Validation report produced by `lint_artifact_against_design_md`."""

    brand_id: str
    deck_id: str | None = None
    passed: bool
    score: int = Field(ge=0, le=100)
    checked_slides: int = 0
    html_checked: bool = False
    issues: list[DesignMdLintIssue] = Field(default_factory=list)


class TokenChange(BaseModel):
    """Single token change between two `DESIGN.md` / `BrandMaster` versions."""

    path: str
    previous: Any
    current: Any


class DesignMdDiffReport(BaseModel):
    """Diff report produced by `diff_design_md` on `/api/brand/sync`."""

    brand_id: str
    has_changes: bool
    token_changes: list[TokenChange] = Field(default_factory=list)
    added_rules: list[str] = Field(default_factory=list)
    removed_rules: list[str] = Field(default_factory=list)
    wcag_score_before: int | None = None
    wcag_score_after: int
    wcag_delta: int = 0
    summary: str


def _pt_to_slide_scale(value: str, role: Literal["h1", "h2", "body"]) -> str:
    """Convert print `pt` measurements into presentation-ready CSS sizes for 1280x720 slides."""
    raw = value.strip().lower()
    if raw.endswith("pt"):
        try:
            pts = float(raw[:-2].strip())
            # Print A4 documents use 10.5pt body / 30pt H1; 16:9 presentation slides need ~1.8x-2.0x projection scaling
            if role == "h1":
                rem = round(max(2.5, min(3.6, (pts / 10.5) * 1.15)), 2)
                return f"{rem}rem"
            if role == "h2":
                rem = round(max(1.85, min(2.6, (pts / 10.5) * 1.05)), 2)
                return f"{rem}rem"
            rem = round(max(1.08, min(1.35, (pts / 10.5) * 1.12)), 2)
            return f"{rem}rem"
        except ValueError:
            pass
    return value


def _extract_frontmatter_json(design_md_text: str) -> dict[str, Any] | None:
    """Extract the YAML-compatible JSON/YAML frontmatter block between `---` markers."""
    text = design_md_text.lstrip()
    if not text.startswith("---"):
        return None
    parts = text.split("---", 2)
    if len(parts) < 3:
        return None
    raw_fm = parts[1].strip()
    if not raw_fm:
        return None

    # Frontmatter is emitted as valid YAML (and JSON-compatible subset or structured key-values)
    try:
        return json.loads(raw_fm)
    except Exception:
        pass

    # Lightweight YAML parser for standard key: value frontmatter
    parsed: dict[str, Any] = {}
    current_section: str | None = None
    for line in raw_fm.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if not line.startswith(" ") and ":" in stripped:
            k, v = stripped.split(":", 1)
            k = k.strip()
            v = v.strip()
            if not v:
                current_section = k
                parsed[k] = {}
            else:
                current_section = None
                try:
                    parsed[k] = json.loads(v)
                except Exception:
                    parsed[k] = v.strip("\"'")
        elif current_section and ":" in stripped:
            k, v = stripped.split(":", 1)
            k = k.strip()
            v = v.strip()
            if isinstance(parsed.get(current_section), dict):
                try:
                    parsed[current_section][k] = json.loads(v)
                except Exception:
                    parsed[current_section][k] = v.strip("\"'")
    return parsed if parsed else None


def build_design_md_frontmatter(brand: BrandMaster, wcag: WCAGAuditReport | None = None) -> dict[str, Any]:
    """Build the deterministic machine-readable frontmatter dictionary for `DESIGN.md`."""
    wcag_report = wcag or audit_color_accessibility(brand)
    c = brand.visuals.colors
    t = brand.visuals.typography
    layout = brand.visuals.layout_preferences
    assets = brand.visuals.assets
    ob = brand.onboarding
    cs = brand.visuals.color_system
    sp = brand.visuals.spatial_and_surface
    sm = brand.visuals.sonic_motion
    pl = brand.get_effective_presentation_layout()

    fm: dict[str, Any] = {
        "schema": "design.md/v1",
        "brand_id": brand.brand_id,
        "name": brand.identity.name,
        "brand_version": brand.meta.brand_version if brand.meta else "1.0.0",
        "source_url": brand.source_url,
        "updated_at": brand.updated_at,
        "archetype": layout.style_archetype,
        "density": layout.density,
        "colors": {
            "primary": c.primary,
            "secondary": c.secondary,
            "accent": c.accent,
            "background": c.background,
            "surface": c.surface,
            "text_primary": c.text_primary,
            "text_secondary": c.text_secondary,
            "border": cs.semantic_status.border_default if cs else "#D5DAE0",
        },
        "typography": {
            "heading_font": t.heading_font,
            "body_font": t.body_font,
            "mono_font": t.mono_font,
            "scale": {
                "h1": t.scale.h1,
                "h2": t.scale.h2,
                "body": t.scale.body,
                "slide_h1": _pt_to_slide_scale(t.scale.h1, "h1"),
                "slide_h2": _pt_to_slide_scale(t.scale.h2, "h2"),
                "slide_body": _pt_to_slide_scale(t.scale.body, "body"),
            },
        },
        "spacing": {
            "grid_unit": f"{sp.base_unit_px}px" if sp else "8px",
            "border_radius": pl.surface.card_radius,
            "slide_padding": f"{pl.canvas.padding_top} {pl.canvas.padding_right} {pl.canvas.padding_bottom} {pl.canvas.padding_left}",
            "card_padding": pl.archetypes.three_column_grid.card_padding,
            "max_bullets_per_slide": 4,
            "max_words_per_headline": 12,
            "max_words_per_bullet": 22,
        },
        "presentation_layout": {
            "source_reference": pl.source_reference,
            "provenance": pl.provenance,
            "canvas": f"{pl.canvas.width_px}x{pl.canvas.height_px}",
            "padding": f"{pl.canvas.padding_top} {pl.canvas.padding_right} {pl.canvas.padding_bottom} {pl.canvas.padding_left}",
            "logo_height": pl.chrome.logo_height,
            "topbar_margin_bottom": pl.chrome.topbar_margin_bottom,
            "eyebrow_size": pl.typography.eyebrow_size,
            "headline_size": pl.typography.headline_size,
            "card_radius": pl.surface.card_radius,
            "card_shadow": pl.surface.card_shadow,
        },
        "assets": {
            "logo_light": assets.logo_light,
            "logo_dark": assets.logo_dark,
            "logo_mark": assets.logo_mark,
            "logo_mono_black": assets.logo_mono_black,
            "favicon": assets.favicon,
            "hero_images": list(assets.hero_images),
            "background_images_count": len(assets.background_images),
        },
        "wcag": {
            "accessibility_score": wcag_report.accessibility_score,
            "overall_passed": wcag_report.overall_passed,
            "standard": brand.meta.accessibility_standard if brand.meta else "WCAG_2.1_AA",
        },
        "omitted_styles": (
            [item.get("style", "") for item in sp.omitted_styles if item.get("style")]
            if (sp and sp.omitted_styles)
            else []
        ),
        "provenance": {
            "sector": ob.sector.model_dump(mode="json") if (ob and ob.sector) else None,
            "field_status": dict(ob.field_status) if ob else {},
            "avoid": {
                "colors": list(ob.avoid.colors) if ob else [],
                "fonts": list(ob.avoid.fonts) if ob else [],
            },
            "rule_set_version": ob.rule_set_version if ob else 1,
        },
    }
    if sp and sp.print_din_5008:
        fm["print_standard"] = {
            "standard": sp.print_din_5008.standard,
            "page_mm": f"{sp.print_din_5008.page_width_mm}x{sp.print_din_5008.page_height_mm}",
            "margins_mm": f"T:{sp.print_din_5008.margin_top_header_zone_mm} R:{sp.print_din_5008.margin_right_mm} B:{sp.print_din_5008.margin_bottom_mm} L:{sp.print_din_5008.margin_left_mm}",
        }
    if sm:
        fm["motion"] = {
            "easing": sm.motion.easing_curve_css,
            "micro_ms": sm.motion.micro_transition_ms,
            "reveal_ms": sm.motion.slide_reveal_ms,
            "allow_overshoot_spring": sm.motion.allow_overshoot_spring,
        }
    return fm


def _dict_to_yaml_frontmatter(data: dict[str, Any], indent: int = 0) -> list[str]:
    """Serialize a nested dict into clean, human-readable YAML lines (100% valid YAML)."""
    lines: list[str] = []
    prefix = "  " * indent
    for key, val in data.items():
        if isinstance(val, dict):
            if not val:
                lines.append(f"{prefix}{key}: {{}}")
            else:
                lines.append(f"{prefix}{key}:")
                lines.extend(_dict_to_yaml_frontmatter(val, indent + 1))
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


def compile_design_md(
    brand: BrandMaster,
    onboarding_profile: dict[str, Any] | None = None,
) -> str:
    """Compile `BrandMaster` + optional onboarding profile into a canonical `DESIGN.md` specification."""
    wcag = audit_color_accessibility(brand)
    fm_data = build_design_md_frontmatter(brand, wcag=wcag)
    yaml_lines = _dict_to_yaml_frontmatter(fm_data)

    c = brand.visuals.colors
    t = brand.visuals.typography
    layout = brand.visuals.layout_preferences
    ob = brand.onboarding

    slide_h1 = fm_data["typography"]["scale"]["slide_h1"]
    slide_h2 = fm_data["typography"]["scale"]["slide_h2"]
    slide_body = fm_data["typography"]["scale"]["slide_body"]

    sector_line = "Enterprise & Commercial Organization"
    if ob and ob.sector:
        sector_line = (
            f"{ob.sector.sector} → {ob.sector.family} → **{ob.sector.category}** "
            f"(confidence: {int(round(ob.sector.confidence * 100))}%)"
        )

    status_map = ob.field_status if ob else {}
    avoid_colors = list(ob.avoid.colors) if ob else []
    avoid_fonts = list(ob.avoid.fonts) if ob else []

    # Synthesize good/bad exemplars from onboarding profile if available
    exemplar_lines: list[str] = []
    if onboarding_profile and isinstance(onboarding_profile.get("exemplars"), list):
        for ex in onboarding_profile["exemplars"]:
            polarity = str(ex.get("polarity", "")).upper()
            content = str(ex.get("content", "")).strip()
            why = str(ex.get("why", "")).strip()
            if content:
                badge = "DO (Confirmed Exemplar)" if polarity == "GOOD" else "DON'T (Rejected Exemplar)"
                exemplar_lines.append(f"- **{badge}:** `{content}` — {why}")

    do_rules: list[str] = [
        f"DO: Use `{c.primary}` (`--brand-primary`) for dark cover/divider slide backgrounds, primary headings, logo marks, and table headers.",
        f"DO: Reserve `{c.accent}` (`--brand-accent`) strictly for high-salience focal points (metric callouts, status badges, primary CTA buttons, or a single deadline/notice box per page).",
        f"DO: Set all headings in `{t.heading_font}` and all body copy in `{t.body_font}` using CSS custom properties (`var(--brand-font-heading)`, `var(--brand-font-body)`).",
        "DO: Keep slide copy scannable and executive-ready: maximum 4 bullet points per slide, ≤12 words per headline, and ≤22 words per bullet.",
        "DO: Alternate layout archetypes and surface themes (`dark`, `light`, `accent`) across consecutive slides so no two adjacent slides share the same layout.",
    ]
    dont_rules: list[str] = [
        f"DON'T: Never use `{c.accent}` as a full-bleed slide background or apply `{c.primary}` to long-form body paragraphs on light backgrounds.",
        "DON'T: Never hardcode off-brand hex literals in HTML/CSS artifacts; always bind colors to `var(--brand-*)` tokens.",
        "DON'T: Never leak prompt instructions, narrative goals, or truncated mid-word strings (`...`) into rendered slide headlines or subheadlines.",
        "DON'T: Never exceed 4 bullets on a single slide or repeat the same `layout_type` on consecutive slides.",
    ]
    for rule in (
        *brand.learned_preferences.presentation_rules,
        *brand.learned_preferences.document_rules,
        *brand.learned_preferences.visual_edit_rules,
        *brand.learned_preferences.copywriting_rules,
    ):
        clean_r = rule.strip()
        if not clean_r:
            continue
        lower_r = clean_r.lower()
        if lower_r.startswith(("never ", "do not ", "don't ", "avoid ", "eliminate ")):
            if not any(lower_r in existing.lower() for existing in dont_rules):
                dont_rules.append(f"DON'T: {clean_r}")
        elif not any(lower_r in existing.lower() for existing in do_rules):
            do_rules.append(f"DO: {clean_r}")

    if ob and ob.sector and "manufacturing" in ob.sector.sector.lower():
        eng_rule = (
            "DO: Write engineering measurements with explicit units and tolerances (e.g., `Ø 28.00 mm ± 0.01 mm`) "
            "and reference concrete materials (`42CrMo4`, `EN AW-6082`) and QA standards (`3D CMM first-article inspection`)."
        )
        if not any("42crmo4" in existing.lower() for existing in do_rules):
            do_rules.append(eng_rule)

    for bad_c in avoid_colors:
        dont_rules.append(
            f"DON'T: Never use rejected onboarding color `{bad_c}` anywhere in slides, tables, or visual prompts (use confirmed primary `{c.primary}` instead)."
        )
    for bad_f in avoid_fonts:
        dont_rules.append(
            f"DON'T: Never set headings or tables in rejected onboarding font `{bad_f}` (use confirmed `{t.heading_font}` instead)."
        )

    wcag_rows = "\n".join(
        f"| {p.pair_name} | `{p.foreground_hex}` on `{p.background_hex}` | **{p.contrast_ratio}:1** | `{p.rating}` | {f'Use `{p.suggested_foreground_hex}`' if p.suggested_foreground_hex else 'Optimal'} |"
        for p in wcag.pairs
    )

    do_block = "\n".join(f"- {r}" for r in do_rules)
    dont_block = "\n".join(f"- {r}" for r in dont_rules)
    exemplars_block = (
        "\n### Onboarding A/B Owner Decisions (Exemplars)\n" + "\n".join(exemplar_lines) + "\n"
        if exemplar_lines
        else ""
    )

    doc_plan_str = "Presentation deck, Offer / quote, Product datasheet"
    if ob and ob.document_plan:
        doc_plan_str = ", ".join(
            f"{d.label} ({'measured' if d.has_example else 'planned'})"
            for d in ob.document_plan[:11]
        )

    # Rich optional sections compiled dynamically whenever populated in master_brand.json
    cs = brand.visuals.color_system
    sp = brand.visuals.spatial_and_surface
    assets = brand.visuals.assets
    grammar = brand.visuals.grammar
    sm = brand.visuals.sonic_motion
    cp = brand.identity.company_profile
    legal = brand.identity.legal
    vp = brand.identity.voice_profile
    lp = brand.identity.locale_profile

    # 1. Company heritage, values, certifications & flagship offerings block
    company_extra_lines: list[str] = []
    if cp:
        if cp.legal_name or cp.founded_year or cp.headquarters:
            company_extra_lines.append(
                f"- **Legal Entity & Heritage:** {cp.legal_name or brand.identity.name}"
                + (f" · Founded **{cp.founded_year}**" if cp.founded_year else "")
                + (f" · HQ: {cp.headquarters}" if cp.headquarters else "")
            )
        if cp.brand_archetype:
            company_extra_lines.append(f"- **Brand Archetype:** {cp.brand_archetype}")
        if cp.certifications:
            company_extra_lines.append(
                f"- **Certifications & Standards:** {' · '.join(f'`{cert}`' for cert in cp.certifications)}"
            )
        if cp.brand_values:
            company_extra_lines.append("\n### Core Brand Principles")
            for val in cp.brand_values:
                company_extra_lines.append(f"- {val}")
        if cp.flagship_offerings:
            company_extra_lines.append("\n### Flagship Offerings & Verifiable Technical Specs")
            company_extra_lines.append(
                "| Offering | Drawing / SKU | Materials | Key Tolerance & Specs | Reference Price / Lead Time |"
            )
            company_extra_lines.append("| :--- | :--- | :--- | :--- | :--- |")
            for off in cp.flagship_offerings:
                mats = ", ".join(off.materials)
                specs = "; ".join(off.key_specs[:3])
                ref_pl = " · ".join(filter(None, [off.reference_unit_price, off.typical_lead_time]))
                company_extra_lines.append(
                    f"| **{off.name}** | `{off.drawing_or_sku}` | {mats} | {specs} | {ref_pl} |"
                )
    if ob and ob.advisor and isinstance(ob.advisor, dict):
        answers = ob.advisor.get("answers") or []
        if isinstance(answers, list) and answers:
            latest_pick = answers[-1] if isinstance(answers[-1], dict) else None
            if latest_pick and latest_pick.get("choice"):
                company_extra_lines.append(
                    f"- **Onboarding Direction Preference:** `{latest_pick.get('choice')}` (picked via `{latest_pick.get('via', 'click')}`; recorded preference alongside measured tokens)"
                )
    company_extra_block = ("\n" + "\n".join(company_extra_lines) + "\n") if company_extra_lines else ""

    # 2. Cross-medium print color codes (CMYK / Pantone / RAL / OKLCH), tonal scales, dark mode & rationing
    color_extra_lines: list[str] = []
    if cs:
        if cs.swatches:
            color_extra_lines.append("\n### Cross-Medium Swatch Matrix (Digital Hex · OKLCH · CMYK · Pantone · RAL)")
            color_extra_lines.append(
                "| Token | Name | Hex | OKLCH | CMYK (Print) | Pantone / RAL | Target Share |"
            )
            color_extra_lines.append("| :--- | :--- | :--- | :--- | :--- | :--- | :--- |")
            for sw in cs.swatches:
                spot = " / ".join(filter(None, [sw.pantone, sw.ral])) or "—"
                color_extra_lines.append(
                    f"| `{sw.token_path}` | **{sw.name}** | `{sw.hex}` | `{sw.oklch}` | `{sw.cmyk or '—'}` | {spot} | {sw.usage_ratio_target or '—'} |"
                )
        if cs.tonal_scales:
            color_extra_lines.append("\n### OKLCH-Calibrated Tonal Ramps (Primitive Layer)")
            for fam, scale_map in cs.tonal_scales.items():
                steps_str = " · ".join(f"`{k}:{v}`" for k, v in scale_map.items())
                color_extra_lines.append(f"- **{fam.capitalize()}:** {steps_str}")
        if cs.semantic_status:
            st = cs.semantic_status
            color_extra_lines.append(
                "\n### Functional Status & UI Border Tokens\n"
                f"- **Success / QA Pass:** `{st.success}` on `{st.success_surface}` · **Warning:** `{st.warning_text}` on `{st.warning_surface}` (`{st.warning}` badge)\n"
                f"- **Error / Defect:** `{st.error}` on `{st.error_surface}` · **Info:** `{st.info}` on `{st.info_surface}`\n"
                f"- **Borders & Focus:** Hairline `{st.border_default}`, Strong `{st.border_strong}`, Focus Ring `{st.focus_ring}`"
            )
        if cs.dark_mode_tokens:
            dm_str = " · ".join(f"`{k}: {v}`" for k, v in cs.dark_mode_tokens.items())
            color_extra_lines.append(f"\n### Industrial Dark Mode / HMI Surface Tokens\n- {dm_str}")
        if cs.data_visualization_palette:
            color_extra_lines.append(
                "\n### Data Visualization Series Order\n- "
                + " → ".join(f"`{hx}`" for hx in cs.data_visualization_palette)
            )
        if cs.color_rationing_rules:
            color_extra_lines.append("\n### Strict Color Rationing & Surface Proportions")
            for r in cs.color_rationing_rules:
                color_extra_lines.append(f"- {r}")
    color_extra_block = ("\n" + "\n".join(color_extra_lines) + "\n") if color_extra_lines else ""

    # 3. Composite typography styles & rules
    typo_extra_lines: list[str] = []
    if t.type_styles:
        typo_extra_lines.append("\n### Composite W3C DTCG Type Styles (Print · Slide · Technical)")
        typo_extra_lines.append(
            "| Style Token | Family | Size | Weight | Line Height | Tracking | Usage |"
        )
        typo_extra_lines.append("| :--- | :--- | :--- | :--- | :--- | :--- | :--- |")
        for style_id, ts in t.type_styles.items():
            typo_extra_lines.append(
                f"| `{style_id}` | `{ts.font_family}` | `{ts.font_size}` | `{ts.font_weight}` | `{ts.line_height}` | `{ts.letter_spacing}` | {ts.usage} |"
            )
    if t.typographic_rules:
        typo_extra_lines.append("\n### Micro-Typography & Alignment Rules")
        for tr in t.typographic_rules:
            typo_extra_lines.append(f"- {tr}")
    typo_extra_block = ("\n" + "\n".join(typo_extra_lines) + "\n") if typo_extra_lines else ""

    # 4. Spatial scale, JSON presentation layout geometry, DIN 5008 print geometry & omitted styles
    layout_extra_lines: list[str] = []
    pl = brand.get_effective_presentation_layout()
    if sp and sp.presentation_layout:
        layout_extra_lines.append(
            f"- **16:9 Slide Geometry (`{pl.provenance}`{f' from `{pl.source_reference}`' if pl.source_reference else ''}):** "
            f"`{pl.canvas.width_px}×{pl.canvas.height_px}px` · Safe-area padding `{pl.canvas.padding_top} {pl.canvas.padding_right} {pl.canvas.padding_bottom} {pl.canvas.padding_left}` · "
            f"Logo height `{pl.chrome.logo_height}` (cover `{pl.chrome.cover_logo_height}`, closing `{pl.chrome.closing_logo_height}`) · "
            f"Topbar gap `{pl.chrome.topbar_margin_bottom}` · Eyebrow `{pl.typography.eyebrow_size}` · Headline `{pl.typography.headline_size}`"
        )
        layout_extra_lines.append(
            f"- **Slide Card Proportions (JSON-bound `--slide-*`):** "
            f"3-col height `{pl.archetypes.three_column_grid.card_height}` (gap `{pl.archetypes.three_column_grid.grid_gap}`) · "
            f"Contrast height `{pl.archetypes.contrast_split.card_height}` · "
            f"KPI split `{pl.archetypes.kpi_feature_split.columns_ratio}` (`{pl.archetypes.kpi_feature_split.total_height}`) · "
            f"Timeline height `{pl.archetypes.process_timeline.card_height}` · "
            f"Bento tile `{pl.archetypes.bento_grid.tile_height}` (gap `{pl.archetypes.bento_grid.grid_gap}`) · "
            f"Cover col `{pl.archetypes.cover.right_column_width}` · Closing top `{pl.archetypes.closing_cta.overlay_padding_top}`"
        )
    if sp:
        if sp.spacing_scale:
            sp_str = " · ".join(f"`space-{k}: {v}`" for k, v in sp.spacing_scale.items())
            layout_extra_lines.append(f"- **Spacing Scale (`{sp.base_unit_px}px` base):** {sp_str}")
        if sp.borders:
            bd_str = " · ".join(f"`{k}: {v}`" for k, v in sp.borders.items())
            layout_extra_lines.append(f"- **Structural Borders & Rules:** {bd_str}")
        if sp.elevation:
            el_str = " · ".join(f"`{k}: {v}`" for k, v in sp.elevation.items())
            layout_extra_lines.append(f"- **Elevation System:** {el_str}")
        if sp.breakpoints:
            bp_str = " · ".join(f"`{k}: {v}`" for k, v in sp.breakpoints.items())
            layout_extra_lines.append(f"- **Responsive Breakpoints:** {bp_str}")
        if sp.print_din_5008:
            d = sp.print_din_5008
            layout_extra_lines.append(
                f"\n### Print & Business Stationery Geometry ({d.standard})\n"
                f"- **Sheet Dimensions:** `{d.page_width_mm} mm × {d.page_height_mm} mm` (ISO A4)\n"
                f"- **Margins:** Left `{d.margin_left_mm} mm` (punch-safe) · Right `{d.margin_right_mm} mm` · Top Header Zone `{d.margin_top_header_zone_mm} mm` · Bottom `{d.margin_bottom_mm} mm`\n"
                f"- **Address Window:** `x={d.address_field_mm.get('x', 20)} mm`, `y={d.address_field_mm.get('y', 45)} mm`, `{d.address_field_mm.get('width', 85)} × {d.address_field_mm.get('height', 45)} mm`\n"
                f"- **Info Block:** `x={d.info_block_mm.get('x', 125)} mm`, `y={d.info_block_mm.get('y', 50)} mm`, max-width `{d.info_block_mm.get('max_width', 75)} mm`\n"
                f"- **Fold & Punch Marks:** Fold marks at `{' mm / '.join(str(x) for x in d.fold_marks_from_top_mm)} mm` · Punch mark (*Lochmarke*) at `{d.punch_mark_from_top_mm} mm`"
            )
        if sp.omitted_styles:
            layout_extra_lines.append("\n### Explicitly Omitted Styles (Zero AI-Slop Policy)")
            for om in sp.omitted_styles:
                layout_extra_lines.append(f"- **Omitted `{om.get('style', '')}`:** {om.get('reason', '')}")
    layout_extra_block = ("\n" + "\n".join(layout_extra_lines) + "\n") if layout_extra_lines else ""

    # 5. Declarative Component Token Map
    comp_extra_lines: list[str] = []
    if brand.visuals.component_tokens:
        comp_extra_lines.append("\n### Declarative Component Token Bindings (`{path.to.token}`)")
        comp_extra_lines.append("```yaml")
        comp_extra_lines.extend(_dict_to_yaml_frontmatter({"components": brand.visuals.component_tokens}))
        comp_extra_lines.append("```")
    comp_extra_block = ("\n" + "\n".join(comp_extra_lines) + "\n") if comp_extra_lines else ""

    # 6. Additional sections 7..11 (Logos & Visual Assets, Visual Grammar, Voice/Personas/Messaging, Motion/Sonic/Channels, Legal & Agent Prompt Guide)
    extra_sections: list[str] = []

    # Section 7: Logos, Photography & Background Asset Library
    has_assets = any([
        assets.logo_light,
        assets.logo_dark,
        assets.logo_mark,
        assets.favicon,
        assets.hero_images,
        assets.background_images,
    ])
    if has_assets or assets.logo_guidelines:
        s7: list[str] = ["\n## 7. Logo System, Photography & Background Asset Library"]
        s7.append("\n### Official Logo Variants")
        s7.append("| Variant | Asset Path / URL | Target Surface |")
        s7.append("| :--- | :--- | :--- |")
        if assets.logo_light:
            s7.append(f"| **Primary Horizontal (Light)** | `{assets.logo_light}` | Light paper `#FFFFFF` & surface `#F4F6F9` |")
        if assets.logo_dark:
            s7.append(f"| **Inverted Horizontal (Dark)** | `{assets.logo_dark}` | Signal Blue `#0050D8`, Navy `#003A9B`, Graphite `#1F2933` |")
        if assets.logo_stacked_light:
            s7.append(f"| **Stacked Lockup** | `{assets.logo_stacked_light}` | Square covers, banners, trade-show displays |")
        if assets.logo_mark:
            s7.append(f"| **Geometric Mark (1:1)** | `{assets.logo_mark}` | Title blocks, email signature, laser etching, app icon |")
        if assets.logo_mono_black:
            s7.append(f"| **Monochrome Single-Ink** | `{assets.logo_mono_black}` | Shipping cartons, fax, 1-color print, engraving |")
        if assets.favicon:
            s7.append(f"| **Favicon** | `{assets.favicon}` | Browser tabs & bookmarks (`16px–32px`) |")

        if assets.logo_guidelines:
            lg = assets.logo_guidelines
            s7.append("\n### Logo Clearspace, Sizing & Misuse Guardrails")
            if lg.mark_description:
                s7.append(f"- **Mark Geometry:** {lg.mark_description}")
            s7.append(f"- **Clearspace Rule:** {lg.clearspace_rule}")
            s7.append(
                f"- **Minimum Print Size:** Mark `{lg.minimum_size_print_mm.get('mark_only', 8.0)} mm` · Full lockup `{lg.minimum_size_print_mm.get('full_lockup_width', 45.0)} mm`"
            )
            s7.append(
                f"- **Minimum Digital Size:** Mark `{lg.minimum_size_digital_px.get('mark_only', 24)} px` · Full lockup `{lg.minimum_size_digital_px.get('full_lockup_width', 160)} px`"
            )
            for mr in lg.misuse_rules:
                s7.append(f"- **DON'T (Logo Misuse):** {mr}")

        if assets.background_images:
            s7.append("\n### Curated Photography, Backgrounds & Technical Diagrams")
            s7.append("| Asset ID | Category | Surface | Asset Path | Recommended Contexts & Scrim Rule |")
            s7.append("| :--- | :--- | :--- | :--- | :--- |")
            for bg in assets.background_images:
                ctxs = ", ".join(bg.recommended_contexts[:3])
                scrim = f" · *Scrim:* {bg.overlay_scrim_rule}" if bg.overlay_scrim_rule else ""
                s7.append(
                    f"| `{bg.asset_id}` | `{bg.category}` | `{bg.dominant_surface}` | `{bg.url}` | {ctxs}{scrim} |"
                )
        extra_sections.append("\n".join(s7))

    # Section 8: Visual Grammar (Photography, Iconography, Diagramming)
    s8: list[str] = ["\n## 8. Visual Grammar (Photography, Iconography & Technical Diagrams)"]
    ph = grammar.photography
    ic = grammar.iconography
    dg = grammar.diagram
    s8.append(
        f"- **Photography Direction:** Lighting `{ph.lighting_style}` · Color Temp `{ph.color_temperature}` · Framing `{ph.subject_framing}` · Backdrop `{ph.background_treatment}`"
    )
    if ph.surface_materials:
        s8.append(f"- **Signature Materials:** {', '.join(ph.surface_materials)}")
    ph_extra = ph.model_dump()
    if ph_extra.get("do_subjects"):
        s8.append("- **Photography DO Subjects:** " + " · ".join(ph_extra["do_subjects"]))
    if ph_extra.get("dont_subjects"):
        s8.append("- **Photography DON'T Subjects:** " + " · ".join(ph_extra["dont_subjects"]))
    s8.append(
        f"- **Iconography Geometry:** `{ic.grid_size_px}px` grid · `{ic.stroke_weight_px}` stroke · `{ic.corner_join}` join · `{ic.line_cap}` cap · `{ic.fill_mode}`"
    )
    s8.append(
        f"- **Diagramming Grammar:** Archetype `{dg.archetype}` · Connectors `{dg.connector_style}` · Annotations `{dg.annotation_format}` · Grid Backdrop `{dg.show_grid_backdrop}`"
    )
    extra_sections.append("\n".join(s8))

    # Section 9: Personas, Messaging Pillars, Competitive Positioning & Voice Mechanics
    if (
        brand.identity.personas
        or brand.identity.messaging_pillars
        or brand.identity.competitor_positioning
        or vp.sample_rewrites
    ):
        s9: list[str] = ["\n## 9. Audience Personas, Messaging Pillars & Voice Calibration"]
        s9.append(
            f"- **Voice Sliders (1–5):** Formality `{vp.formality}/5` · Technicality `{vp.technicality}/5` · Boldness `{vp.boldness}/5` · Warmth `{vp.warmth}/5`"
        )
        s9.append(
            f"- **Locale & Persuasion:** `{lp.locale_code}` (`{lp.region_archetype}`) · Units `{lp.measurement_system}` · Salutation `{lp.salutation_register}` · Persuasion `{lp.persuasion_style}`"
        )
        if vp.preferred_vocabulary:
            s9.append("- **Preferred Vocabulary:** " + ", ".join(f"`{w}`" for w in vp.preferred_vocabulary))
        if vp.banned_phrases:
            s9.append("- **Banned Marketing Clichés:** " + ", ".join(f"`{w}`" for w in vp.banned_phrases))
        if vp.grammar_and_mechanics:
            s9.append("\n### Copywriting & Technical Unit Mechanics")
            for gm in vp.grammar_and_mechanics:
                s9.append(f"- {gm}")
        if brand.identity.personas:
            s9.append("\n### Target Buyer Personas (ICP)")
            for p in brand.identity.personas:
                s9.append(f"- **{p.role_title}** (*{p.company_profile}*)")
                if p.pain_points:
                    s9.append(f"  - *Pain Points:* {' · '.join(p.pain_points)}")
                if p.evaluation_metrics:
                    s9.append(f"  - *Evaluation Metrics:* {' · '.join(p.evaluation_metrics)}")
        if brand.identity.messaging_pillars:
            s9.append("\n### Core Messaging Pillars & Proof Points")
            s9.append("| Pillar | Headline KPI | Value Claim | Proof Points |")
            s9.append("| :--- | :--- | :--- | :--- |")
            for mp in brand.identity.messaging_pillars:
                s9.append(
                    f"| **{mp.title}** | `{mp.example_metric}` | {mp.value_claim} | {'; '.join(mp.proof_points[:2])} |"
                )
        if brand.identity.competitor_positioning:
            s9.append("\n### Competitive Positioning Matrix")
            s9.append("| Dimension | Status Quo / Competitor | Their Weakness | Our Advantage |")
            s9.append("| :--- | :--- | :--- | :--- |")
            for comp in brand.identity.competitor_positioning:
                s9.append(
                    f"| **{comp.comparison_dimension}** | {comp.competitor_or_status_quo} | {comp.their_weakness} | {comp.our_advantage} |"
                )
        if vp.sample_rewrites:
            s9.append("\n### Copywriting Calibration (Off-Brand vs. On-Brand Rewrites)")
            for rw in vp.sample_rewrites:
                s9.append(f"- **{rw.context or 'Copy Rewrite'}:**")
                s9.append(f"  - *DON'T:* \"{rw.off_brand}\"")
                s9.append(f"  - *DO:* \"{rw.on_brand}\" — {rw.rationale}")
        extra_sections.append("\n".join(s9))

    # Section 10: Motion, Sonic & Multi-Channel Execution Guidelines
    if sm or brand.visuals.channel_guidelines:
        s10: list[str] = ["\n## 10. Motion, Sonic DNA & Multi-Channel Execution"]
        if sm:
            s10.append(
                f"- **Motion Tokens:** Easing `{sm.motion.easing_curve_css}` · Micro `{sm.motion.micro_transition_ms}ms` · Reveal `{sm.motion.slide_reveal_ms}ms` · Overshoot Spring `{sm.motion.allow_overshoot_spring}` · Camera `{sm.motion.camera_movement_archetype}` · Genie Preset `{sm.motion.genie_world_preset}`"
            )
            if sm.motion.banned_motion_tropes:
                s10.append(
                    "- **Banned Motion Tropes:** " + ", ".join(f"`{m}`" for m in sm.motion.banned_motion_tropes)
                )
            s10.append(
                f"- **Sonic Tokens:** Persona `{sm.sonic.voice_persona}` · Pace `{sm.sonic.speaking_wpm} WPM` · Metric Pause `{sm.sonic.metric_callout_pause_ms}ms` · Chime Hz `{sm.sonic.sonic_chime_frequencies_hz}` · *Directive:* {sm.sonic.prosody_directive}"
            )
        if brand.visuals.channel_guidelines:
            s10.append("\n### Channel-Specific Adaptation Rules")
            for ch_name, ch_map in brand.visuals.channel_guidelines.items():
                summary_parts = [f"**{k.replace('_', ' ')}:** {v}" for k, v in ch_map.items()]
                s10.append(f"- **`{ch_name}`:** " + " · ".join(summary_parts))
        extra_sections.append("\n".join(s10))

    # Section 11: Legal Imprint (Impressum), Commercial Boilerplate & Agent Prompt Guide
    if legal or brand.learned_preferences.document_rules or brand.learned_preferences.copywriting_rules:
        s11: list[str] = ["\n## 11. Legal Imprint, Commercial Terms & Agent Prompt Guide"]
        if legal:
            s11.append(
                f"- **Mandatory Document Footer (Impressum):** `{cp.legal_name if cp and cp.legal_name else brand.identity.name}` · `{legal.street_address}` · `{legal.postal_code} {legal.city}` · `{legal.commercial_register}` · Managing Director: `{', '.join(legal.managing_directors)}` · VAT ID: `{legal.vat_id}`"
            )
            if legal.phone or legal.email_sales or legal.website_url:
                s11.append(
                    f"- **Official Contacts:** Tel. `{legal.phone}` · Sales `{legal.email_sales}` · Engineering `{legal.email_engineering}` · Web `{legal.website_url}`"
                )
            if legal.default_commercial_terms:
                ct = legal.default_commercial_terms
                s11.append(
                    f"- **Default Commercial Terms:** Incoterms `{ct.get('incoterms', '')}` · Payment `{ct.get('payment_terms', '')}` · Lead Time `{ct.get('standard_lead_time', '')}` · VAT `{ct.get('vat_rate_percent', 19)}%` · Validity `{ct.get('quote_validity_days', 30)} days`"
                )
        s11.append(
            "\n### Canonical AI Agent System Prompt Snippet\n"
            "```text\n"
            f"Generate all artifacts strictly following DESIGN.md for {brand.identity.name} ({brand.brand_id}).\n"
            f"Bind colors exclusively via CSS variables (--brand-primary: {c.primary}, --brand-accent: {c.accent}, --brand-text-primary: {c.text_primary}, --brand-background: {c.background}).\n"
            f"Use {t.heading_font} for headings/tables, {t.body_font} for body copy, and {t.mono_font} for tolerances and tabular figures.\n"
            f"NEVER emit rejected tokens ({', '.join(avoid_colors + avoid_fonts) or 'none'}), CSS gradients, or 999px pill badges.\n"
            f"Ration {c.accent} to at most ONE focal notice/callout per page and ground every technical claim in verified SI units.\n"
            "```"
        )
        extra_sections.append("\n".join(s11))

    if brand.variants and isinstance(brand.variants, dict):
        overlays = [
            ov for ov in (brand.variants.get("overlays") or [])
            if isinstance(ov, dict) and ov.get("status") in ("confirmed", "declared")
        ]
        scoped_rules = brand.variants.get("rules") or []
        if overlays or scoped_rules:
            s_var: list[str] = ["\n### Contextual Brand Variants (`markedown.variants/v0.1`)"]
            for ov in overlays:
                scope_str = ", ".join(f"{k}={v}" for k, v in (ov.get("scope") or {}).items() if v)
                changes = ", ".join(f"`{k}` → `{v}`" for k, v in (ov.get("set") or {}).items())
                if scope_str and changes:
                    s_var.append(f"- **Context ({scope_str}):** {changes}")
            for sr in scoped_rules:
                if isinstance(sr, dict) and sr.get("statement"):
                    s_var.append(f"- **Scoped Rule:** {sr['statement']}")
            extra_sections.append("\n".join(s_var))

    extra_sections_block = ("\n" + "\n".join(extra_sections)) if extra_sections else ""

    return f"""---
{chr(10).join(yaml_lines)}
---

# DESIGN.md — {brand.identity.name} (`{brand.brand_id}`)

> **Executable Brand Design System for Markedown Agents & Interactive Canvas**
> **Schema:** `design.md/v1` · **Style Archetype:** `{layout.style_archetype}` · **Density:** `{layout.density}` · **WCAG Score:** `{wcag.accessibility_score}/100`

## 1. Brand & Aesthetic Philosophy

- **Creative North Star:** {brand.identity.name} communicates with **{', '.join(brand.identity.tone_of_voice)}** precision. Every presentation, offer, and technical document pairs high-contrast typographic hierarchy (`{t.heading_font}` + `{t.body_font}`) with disciplined color restraint (`{c.primary}` + `{c.accent}`).
- **Company Summary & Mission:** {brand.identity.mission or (ob.summary if ob else '') or f'{brand.identity.name} delivers verifiable quality and precision for its customers.'}
- **Value Proposition / Tagline:** {brand.identity.tagline or brand.identity.mission}
- **Sector & Category Taxonomy:** {sector_line}
- **Target Audience (ICP):** {brand.identity.target_audience}
- **Domain Keywords:** {', '.join(f'`{k}`' for k in brand.identity.keywords) if brand.identity.keywords else 'Precision, reliability, quality assurance'}
- **Planned Brand Touchpoints:** {doc_plan_str}
{company_extra_block}
## 2. Color Hierarchy & Semantic Application

| Token | CSS Variable | Hex Value | Provenance | Semantic Role & Intent |
| :--- | :--- | :--- | :--- | :--- |
| **Primary** | `--brand-primary` | `{c.primary}` | `{status_map.get('visuals.colors.primary', 'confirmed')}` | Hero/cover dark surfaces, section headings, brand mark, and table headers. Never use for dense body text. |
| **Secondary** | `--brand-secondary` | `{c.secondary}` | `{status_map.get('visuals.colors.secondary', 'derived')}` | Structural borders, subtle surface gradients, and secondary data series. |
| **Accent** | `--brand-accent` | `{c.accent}` | `{status_map.get('visuals.colors.accent', 'measured')}` | High-salience focal points only: KPI metrics, primary CTA buttons, card top-borders, and single callout banners. |
| **Background** | `--brand-background` | `{c.background}` | `{status_map.get('visuals.colors.background', 'measured')}` | Default light slide/page canvas (`theme-light`). |
| **Surface** | `--brand-surface` | `{c.surface}` | `{status_map.get('visuals.colors.surface', 'derived')}` | Elevated cards, comparison table zebra rows, and callout containers on light slides. |
| **Text Primary** | `--brand-text-primary` | `{c.text_primary}` | `{status_map.get('visuals.colors.text_primary', 'measured')}` | Primary headings and body copy on light backgrounds (`{contrast_ratio(c.text_primary, c.background)}:1` contrast). |
| **Text Secondary** | `--brand-text-secondary` | `{c.text_secondary}` | `{status_map.get('visuals.colors.text_secondary', 'measured')}` | Subheadlines, captions, metadata, and table headers on light surfaces. |

### WCAG 2.1 Accessibility & Contrast Audit

| Semantic Pairing | Foreground / Background | Contrast Ratio | WCAG Rating | Remediation |
| :--- | :--- | :--- | :--- | :--- |
{wcag_rows}
{color_extra_block}
## 3. Typography & Hierarchy

- **Heading Font (`--brand-font-heading`):** `{t.heading_font}` (`{status_map.get('visuals.typography.heading_font', 'confirmed')}`) — Bold (`700`–`800`), tight tracking (`-0.02em`), authoritative geometric structure.
- **Body Font (`--brand-font-body`):** `{t.body_font}` (`{status_map.get('visuals.typography.body_font', 'measured')}`) — Regular (`400`–`500`), comfortable reading line-height (`1.5`), high legibility in both print and screen layouts.
- **Monospace / Technical Font (`--brand-font-mono`):** `{t.mono_font}` — Used for tolerances (`± 0.01 mm`), part numbers, KPI metrics, and tabular figures (`font-variant-numeric: tabular-nums`).
- **Dual Print & Presentation Scale:**
  - **Headline 1 (`h1`):** Print measured `{t.scale.h1}` → 16:9 Slide Projection `{slide_h1}` (`--brand-scale-h1`)
  - **Headline 2 (`h2`):** Print/Base `{t.scale.h2}` → 16:9 Slide Projection `{slide_h2}` (`--brand-scale-h2`)
  - **Body Copy (`body`):** Print measured `{t.scale.body}` → 16:9 Slide Projection `{slide_body}` (`--brand-scale-body`)
{typo_extra_block}
## 4. Layout, Spacing & Elevation

- **Spatial Grid:** {fm_data['spacing']['grid_unit']} base spatial unit (`{fm_data['spacing']['slide_padding']}` slide frame padding, `{pl.archetypes.three_column_grid.grid_gap}` card grid gap, `{fm_data['spacing']['card_padding']}` internal card padding).
- **Corner Radius (`--brand-border-radius`):** `{layout.border_radius}` for cards, tables, and visual frames.
- **Surface Themes:**
  - `dark`: Deep `{c.primary}` surface with crisp `#FFFFFF` typography and `{c.accent}` focal badges. Required on Slide 1 (`hero_title`) and closing/divider slides.
  - `light`: Clean `{c.background}` paper canvas with `{c.text_primary}` copy and `{c.surface}` elevated cards bordered by `{c.accent}` top accents.
  - `accent`: High-contrast executive highlight surface pairing `{c.primary}` with `{c.secondary}` structural depth and `#FFFFFF` copy.
{layout_extra_block}
## 5. Component & Slide Archetype Rules

All presentations must compose from the 7 deterministic Markedown slide archetypes (`{', '.join(ALL_SLIDE_LAYOUTS)}`):

1. **`hero_title`**: Dark primary surface (`{c.primary}`), concise sector badge, bold H1 headline (≤10 words), clear value-proposition subheadline, 3 key proof pillars, primary CTA pill (`{c.accent}`), and an on-brand hero technical/product illustration.
2. **`problem_statement`**: Light surface with 3 structured pain-point cards (`metric` in `{t.mono_font}`, `title` in `{t.heading_font}`, concise 1–2 sentence `body`) and optional summary context.
3. **`split_feature`**: Two-column asymmetric grid (`1.1fr 0.9fr`) pairing 3–4 technical capability bullets on the left with a styled product/blueprint visual frame on the right.
4. **`three_column_grid`**: 3-pillar capability or specification grid where each card highlights a verifiable metric (`± 0.01 mm`, `100%`, `6 wks`), a bold title, and concrete domain proof.
5. **`comparison_table`**: Structured table (`Dimension` | `{brand.identity.name}` | `Industry Standard / Status Quo`) with `{c.primary}` table headers and high-contrast checkmarks.
6. **`quote_spotlight`**: Executive statement, customer proof, or quality guarantee set in `{t.body_font}` with clear attribution and zero duplicate quotation marks.
7. **`closing_cta`**: Dark primary summary slide with concrete next steps, contact/terms metadata, and a high-contrast `{c.accent}` action button.
{comp_extra_block}
## 6. Do's and Don'ts (Guardrails & Negative Constraints)

### Explicit DO Rules
{do_block}

### Explicit DON'T Rules
{dont_block}
{exemplars_block}{extra_sections_block}"""


def lint_design_md(
    design_md_text: str,
    brand: BrandMaster | None = None,
) -> DesignMdLintReport:
    """Validate a `DESIGN.md` document for frontmatter completeness, required sections, avoid isolation, and WCAG contrast."""
    issues: list[DesignMdLintIssue] = []
    fm = _extract_frontmatter_json(design_md_text)
    frontmatter_present = fm is not None

    brand_id = (
        brand.brand_id
        if brand
        else (str(fm.get("brand_id", "unknown")) if isinstance(fm, dict) else "unknown")
    )

    if not frontmatter_present or not isinstance(fm, dict):
        issues.append(
            DesignMdLintIssue(
                code="MISSING_FRONTMATTER",
                severity="error",
                location="DESIGN.md:1",
                message="DESIGN.md is missing valid YAML frontmatter delimited by `---`.",
                remediation="Include `schema: design.md/v1`, `colors`, `typography`, and `provenance` in YAML frontmatter.",
            )
        )
    else:
        if fm.get("schema") != "design.md/v1":
            issues.append(
                DesignMdLintIssue(
                    code="INVALID_SCHEMA_VERSION",
                    severity="error",
                    location="DESIGN.md:frontmatter.schema",
                    message=f"Expected `schema: design.md/v1`, found `{fm.get('schema')}`.",
                    remediation="Set `schema: \"design.md/v1\"` in YAML frontmatter.",
                )
            )
        for req_key in ("brand_id", "name", "colors", "typography", "provenance"):
            if req_key not in fm:
                issues.append(
                    DesignMdLintIssue(
                        code="MISSING_FRONTMATTER_KEY",
                        severity="error",
                        location=f"DESIGN.md:frontmatter.{req_key}",
                        message=f"Frontmatter is missing required key `{req_key}`.",
                        remediation=f"Add `{req_key}` to DESIGN.md frontmatter.",
                    )
                )

    sections_found: list[str] = []
    missing_sections: list[str] = []
    for section_header in REQUIRED_DESIGN_MD_SECTIONS:
        if section_header in design_md_text:
            sections_found.append(section_header)
        else:
            missing_sections.append(section_header)
            issues.append(
                DesignMdLintIssue(
                    code="MISSING_SECTION",
                    severity="error",
                    location="DESIGN.md:body",
                    message=f"Missing canonical Markdown section `{section_header}`.",
                    remediation=f"Add `{section_header}` to the DESIGN.md body.",
                )
            )

    if "DO:" not in design_md_text or "DON'T:" not in design_md_text:
        issues.append(
            DesignMdLintIssue(
                code="MISSING_GUARDRAILS",
                severity="error",
                location="DESIGN.md:section-6",
                message="Section 6 must include explicit `DO:` and `DON'T:` guardrail statements.",
                remediation="Add explicit `DO:` and `DON'T:` bullet rules in Section 6.",
            )
        )

    wcag_score = 100
    if brand is not None:
        wcag = audit_color_accessibility(brand)
        wcag_score = wcag.accessibility_score
        if brand.onboarding:
            active_colors = {
                brand.visuals.colors.primary.upper(),
                brand.visuals.colors.secondary.upper(),
                brand.visuals.colors.accent.upper(),
                brand.visuals.colors.background.upper(),
                brand.visuals.colors.surface.upper(),
                brand.visuals.colors.text_primary.upper(),
                brand.visuals.colors.text_secondary.upper(),
            }
            for bad_c in brand.onboarding.avoid.colors:
                if bad_c.upper() in active_colors:
                    issues.append(
                        DesignMdLintIssue(
                            code="AVOID_COLOR_COLLISION",
                            severity="error",
                            location="DESIGN.md:colors",
                            message=f"Active brand color palette contains onboarding-rejected color `{bad_c}`.",
                            remediation=f"Replace `{bad_c}` with a distinct color outside `onboarding.avoid.colors`.",
                        )
                    )
            active_fonts = {
                brand.visuals.typography.heading_font.lower(),
                brand.visuals.typography.body_font.lower(),
            }
            for bad_f in brand.onboarding.avoid.fonts:
                if bad_f.lower() in active_fonts:
                    issues.append(
                        DesignMdLintIssue(
                            code="AVOID_FONT_COLLISION",
                            severity="error",
                            location="DESIGN.md:typography",
                            message=f"Active typography uses onboarding-rejected font `{bad_f}`.",
                            remediation=f"Replace `{bad_f}` with `{brand.visuals.typography.heading_font}`.",
                        )
                    )

        for pair in wcag.pairs:
            if pair.rating == "FAIL" and pair.pair_name in {
                "Body Text on Light Background",
                "White Text on Dark Primary Slide",
            }:
                issues.append(
                    DesignMdLintIssue(
                        code="WCAG_CRITICAL_CONTRAST",
                        severity="error",
                        location=f"DESIGN.md:wcag.{pair.pair_name}",
                        message=(
                            f"Critical surface pair '{pair.pair_name}' ({pair.foreground_hex} on {pair.background_hex}) "
                            f"fails WCAG 2.1 AA with {pair.contrast_ratio}:1."
                        ),
                        remediation=f"Use suggested accessible token `{pair.suggested_foreground_hex}`.",
                    )
                )

    error_count = sum(1 for i in issues if i.severity == "error")
    warning_count = sum(1 for i in issues if i.severity == "warning")
    score = max(0, 100 - error_count * 15 - warning_count * 5)

    from src.design_tools.designspecs_validator import audit_design_md_designspecs

    ds_audit = audit_design_md_designspecs(design_md_text, brand=brand)

    return DesignMdLintReport(
        brand_id=brand_id,
        valid=error_count == 0,
        score=score,
        wcag_score=wcag_score,
        frontmatter_present=frontmatter_present,
        sections_found=sections_found,
        missing_sections=missing_sections,
        issues=issues,
        designspecs_audit=ds_audit.model_dump(mode="json"),
    )


def lint_artifact_against_design_md(
    brand: BrandMaster,
    deck: SlideDeck | None = None,
    html_content: str | None = None,
    design_md_text: str | None = None,
) -> ArtifactLintReport:
    """Audit a generated `SlideDeck` AST and/or rendered HTML deck against `DESIGN.md` guardrails."""
    issues: list[DesignMdLintIssue] = []
    c = brand.visuals.colors
    allowed_hexes = {
        c.primary.upper(),
        c.secondary.upper(),
        c.accent.upper(),
        c.background.upper(),
        c.surface.upper(),
        c.text_primary.upper(),
        c.text_secondary.upper(),
        "#FFFFFF",
        "#000000",
    }
    if brand.visuals.color_system:
        for ramp in brand.visuals.color_system.tonal_scales.values():
            for hx in ramp.values():
                if isinstance(hx, str) and hx.startswith("#"):
                    allowed_hexes.add(hx.upper())
        for hx in brand.visuals.color_system.semantic_status.model_dump().values():
            if isinstance(hx, str) and hx.startswith("#"):
                allowed_hexes.add(hx.upper())
        for hx in brand.visuals.color_system.dark_mode_tokens.values():
            if isinstance(hx, str) and hx.startswith("#"):
                allowed_hexes.add(hx.upper())
    if brand.onboarding and brand.onboarding.palette:
        for sw in brand.onboarding.palette:
            if isinstance(sw.value, str) and sw.value.startswith("#"):
                allowed_hexes.add(sw.value.upper())
    avoid_colors = {x.upper() for x in (brand.onboarding.avoid.colors if brand.onboarding else [])}
    allowed_hexes -= avoid_colors
    avoid_fonts = [x for x in (brand.onboarding.avoid.fonts if brand.onboarding else [])]

    is_non_software_sector = bool(
        brand.onboarding
        and brand.onboarding.sector
        and "technology" not in brand.onboarding.sector.sector.lower()
    )

    checked_slides = 0
    if deck is not None:
        checked_slides = len(deck.slides)
        for idx, slide in enumerate(deck.slides):
            loc = f"deck:{slide.slide_id}"
            # 1. Cover slide dark surface rule
            if idx == 0 and slide.theme_variant != "dark":
                issues.append(
                    DesignMdLintIssue(
                        code="COVER_SLIDE_THEME",
                        severity="error",
                        location=loc,
                        message="Slide 1 must use `theme_variant='dark'` (`--brand-primary` surface) per DESIGN.md.",
                        remediation="Set `theme_variant='dark'` on the opening cover slide.",
                    )
                )

            # 2. Consecutive layout variety
            if idx > 0 and slide.layout_type == deck.slides[idx - 1].layout_type:
                issues.append(
                    DesignMdLintIssue(
                        code="CONSECUTIVE_LAYOUT_REPEAT",
                        severity="error",
                        location=loc,
                        message=(
                            f"Consecutive slides ({deck.slides[idx - 1].slide_id} and {slide.slide_id}) "
                            f"repeat layout archetype `{slide.layout_type}`."
                        ),
                        remediation="Switch to a complementary layout archetype so adjacent slides vary visually.",
                    )
                )

            # 3. Bullet density & word count limits
            if len(slide.body_blocks) > 4:
                issues.append(
                    DesignMdLintIssue(
                        code="BULLET_DENSITY_EXCEEDED",
                        severity="error",
                        location=loc,
                        message=f"Slide has {len(slide.body_blocks)} bullets (DESIGN.md max is 4).",
                        remediation="Condense `body_blocks` to at most 4 high-impact points.",
                    )
                )
            for b_idx, bullet in enumerate(slide.body_blocks, start=1):
                bw = len(bullet.split())
                if bw > 22:
                    issues.append(
                        DesignMdLintIssue(
                            code="BULLET_VERBOSE",
                            severity="warning",
                            location=f"{loc}.bullet[{b_idx}]",
                            message=f"Bullet #{b_idx} has {bw} words (DESIGN.md limit is ≤22 words).",
                            remediation="Tighten bullet phrasing to ≤22 words.",
                        )
                    )

            hw = len(slide.headline.split())
            if hw > 12:
                issues.append(
                    DesignMdLintIssue(
                        code="HEADLINE_VERBOSE",
                        severity="error",
                        location=f"{loc}.headline",
                        message=f"Headline has {hw} words ('{slide.headline[:50]}...'); DESIGN.md limit is ≤12 words.",
                        remediation="Shorten headline to ≤12 punchy words.",
                    )
                )

            # 4. Check for mid-word truncation (`for m...`) or duplicate company name prefix
            for field_name, text_val in (
                ("headline", slide.headline),
                ("subheadline", slide.subheadline),
                *[("bullet", b) for b in slide.body_blocks],
            ):
                if not text_val:
                    continue
                if TRUNCATION_ARTIFACT_RE.search(text_val.strip()):
                    issues.append(
                        DesignMdLintIssue(
                            code="TRUNCATED_COPY_ARTIFACT",
                            severity="error",
                            location=f"{loc}.{field_name}",
                            message=f"Detected mid-word ellipsis truncation in {field_name}: '{text_val}'.",
                            remediation="Write complete, self-contained sentences without character-sliced `...` truncation.",
                        )
                    )
                lower_val = text_val.lower()
                for phrase in META_INSTRUCTION_PHRASES:
                    if phrase in lower_val:
                        issues.append(
                            DesignMdLintIssue(
                                code="META_PROMPT_LEAKAGE",
                                severity="error",
                                location=f"{loc}.{field_name}",
                                message=f"Slide {field_name} contains raw planner meta-instruction: '{text_val}'.",
                                remediation="Replace meta-instructions with substantive customer-facing copy.",
                            )
                        )

            # 5. Check for SaaS/AI-agent template leakage on non-software brands
            visible_copy = " ".join(
                filter(
                    None,
                    [
                        slide.headline,
                        slide.subheadline,
                        *slide.body_blocks,
                        *[f"{c_item.title} {c_item.body}" for c_item in slide.cards],
                        *[
                            f"{r_item.dimension} {r_item.brand_value} {r_item.status_quo_value}"
                            for r_item in slide.comparison_rows
                        ],
                    ],
                )
            )
            if is_non_software_sector:
                for internal_term in ("qontext", "nano banana", "every sprint", "siloed tools force teams"):
                    if internal_term in visible_copy.lower():
                        issues.append(
                            DesignMdLintIssue(
                                code="OFF_SECTOR_TEMPLATE_DRIFT",
                                severity="error",
                                location=loc,
                                message=(
                                    f"Slide copy contains generic software/internal term '{internal_term}' "
                                    f"inappropriate for {brand.identity.name}'s sector."
                                ),
                                remediation=f"Ground all copy in {brand.identity.name}'s actual domain, products, and customer value.",
                            )
                        )

            # 6. Check for rejected onboarding `avoid` colors and fonts
            full_slide_blob = f"{visible_copy} {slide.visual_prompt or ''}"
            for bad_hex in avoid_colors:
                if bad_hex.lower() in full_slide_blob.lower():
                    issues.append(
                        DesignMdLintIssue(
                            code="REJECTED_ONBOARDING_COLOR",
                            severity="error",
                            location=loc,
                            message=f"Slide references onboarding-rejected color `{bad_hex}`.",
                            remediation=f"Replace `{bad_hex}` with confirmed brand token `{c.primary}`.",
                        )
                    )
            for bad_font in avoid_fonts:
                if (
                    re.search(rf"\b{re.escape(bad_font)}\b", full_slide_blob, re.IGNORECASE)
                    and f"avoid {bad_font.lower()}" not in full_slide_blob.lower()
                ):
                    issues.append(
                        DesignMdLintIssue(
                            code="REJECTED_ONBOARDING_FONT",
                            severity="error",
                            location=loc,
                            message=f"Slide references onboarding-rejected font `{bad_font}`.",
                            remediation=f"Use confirmed heading font `{brand.visuals.typography.heading_font}`.",
                        )
                    )

            # 7. Check for off-brand hardcoded hex codes in visual_prompt or copy
            for match in HEX_COLOR_RE.findall(full_slide_blob):
                norm_hex = match.upper()
                if len(norm_hex) == 4:
                    norm_hex = "#" + "".join(ch * 2 for ch in norm_hex[1:])
                if norm_hex not in allowed_hexes:
                    issues.append(
                        DesignMdLintIssue(
                            code="OFF_BRAND_HEX_TOKEN",
                            severity="warning",
                            location=loc,
                            message=f"Slide references off-brand hex literal `{norm_hex}` not in DESIGN.md palette.",
                            remediation=f"Restrict hex references to DESIGN.md tokens ({c.primary}, {c.secondary}, {c.accent}).",
                        )
                    )

    if html_content:
        # Verify CSS variables are bound
        for req_var in (
            "--brand-primary",
            "--brand-secondary",
            "--brand-accent",
            "--brand-background",
            "--brand-surface",
            "--brand-text-primary",
            "--brand-font-heading",
            "--brand-font-body",
        ):
            if req_var not in html_content:
                issues.append(
                    DesignMdLintIssue(
                        code="MISSING_CSS_VARIABLE",
                        severity="error",
                        location="deck.html:style",
                        message=f"Rendered HTML is missing required DESIGN.md CSS custom property `{req_var}`.",
                        remediation=f"Bind `{req_var}` in `:root` of `deck.html`.",
                    )
                )

        # Verify uniform canonical slide dimensions, stage wrapping, and overflow safety across ALL rendered decks
        is_rendered_deck_html = any(
            marker in html_content
            for marker in ("slide-section", "slides-container", "editorial-deck-body", "swiss-deck-body")
        )
        if is_rendered_deck_html:
            from src.design_tools.slide_layout_extractor import (
                audit_deck_layout_consistency,
                audit_slide_dimensions_and_uniformity,
            )

            size_audit = audit_slide_dimensions_and_uniformity(brand, html_content, deck=deck)
            for sz_iss in size_audit["issues"]:
                issues.append(
                    DesignMdLintIssue(
                        code=sz_iss["code"],
                        severity=sz_iss["severity"],  # type: ignore[arg-type]
                        location=sz_iss["location"],
                        message=sz_iss["message"],
                        remediation=sz_iss["remediation"],
                    )
                )

            # Verify editorial decks bind all JSON-driven `--slide-*` spacing & layout tokens consistently
            if "editorial-deck-body" in html_content:
                layout_audit = audit_deck_layout_consistency(brand, html_content)
                if not layout_audit["passed"]:
                    details: list[str] = []
                    if layout_audit["missing_root_vars"]:
                        details.append(f"missing: {', '.join(layout_audit['missing_root_vars'][:4])}")
                    if layout_audit["mismatched_values"]:
                        details.append(
                            "mismatched: "
                            + ", ".join(m["variable"] for m in layout_audit["mismatched_values"][:4])
                        )
                    if layout_audit["unbound_vars"]:
                        details.append(f"unbound: {', '.join(layout_audit['unbound_vars'][:4])}")
                    issues.append(
                        DesignMdLintIssue(
                            code="LAYOUT_TOKEN_DRIFT",
                            severity="error",
                            location="deck.html:style",
                            message=(
                                "Rendered editorial HTML drifted from JSON `presentation_layout` spacing tokens "
                                f"({'; '.join(details)})."
                            ),
                            remediation="Bind slide margins, gaps, heights, and typography to `var(--slide-*)` exported from `master_brand.json`.",
                        )
                    )

        # Verify no broken local filesystem paths in `<img src="/Users/..."`
        if re.search(r'<img[^>]+src=["\']/(?:Users|home|var|tmp)/', html_content):
            issues.append(
                DesignMdLintIssue(
                    code="BROKEN_FILESYSTEM_IMAGE_SRC",
                    severity="error",
                    location="deck.html:img",
                    message="Rendered HTML contains an absolute local filesystem path in `<img src=...>` which fails in browsers.",
                    remediation="Use embedded SVG/data URI or web-safe relative `/outputs/assets/...` URLs.",
                )
            )

        # Verify no rejected onboarding colors appear in HTML
        for bad_hex in avoid_colors:
            if bad_hex.lower() in html_content.lower():
                issues.append(
                    DesignMdLintIssue(
                        code="HTML_REJECTED_COLOR",
                        severity="error",
                        location="deck.html",
                        message=f"Rendered HTML contains rejected onboarding color `{bad_hex}`.",
                        remediation=f"Remove `{bad_hex}` and use `var(--brand-primary)` (`{c.primary}`).",
                    )
                )

        # Anti-AI-Slop Gate: forbid linear/radial CSS gradients and 999px pill badges in rendered slides/documents
        if "linear-gradient(" in html_content or "radial-gradient(" in html_content:
            issues.append(
                DesignMdLintIssue(
                    code="AI_SLOP_GRADIENT",
                    severity="error",
                    location="deck.html:style",
                    message="Rendered HTML uses CSS `linear-gradient` or `radial-gradient`, violating Swiss specimen flat-token rules.",
                    remediation="Replace gradients with flat semantic color fields (`var(--brand-background)`, `var(--brand-primary)`, `var(--brand-surface)`).",
                )
            )
        if re.search(r"border-radius\s*:\s*999\d*px", html_content):
            issues.append(
                DesignMdLintIssue(
                    code="AI_SLOP_PILL_BADGE",
                    severity="error",
                    location="deck.html:style",
                    message="Rendered HTML uses `border-radius: 999px` pill badges.",
                    remediation="Replace rounded pill badges with clean typographic kickers or `var(--brand-border-radius)` geometry.",
                )
            )

    error_count = sum(1 for i in issues if i.severity == "error")
    warning_count = sum(1 for i in issues if i.severity == "warning")
    score = max(0, 100 - error_count * 12 - warning_count * 4)

    return ArtifactLintReport(
        brand_id=brand.brand_id,
        deck_id=deck.deck_id if deck else None,
        passed=error_count == 0 and score >= 85,
        score=score,
        checked_slides=checked_slides,
        html_checked=bool(html_content),
        issues=issues,
    )


SLOP_DARK_HEXES: set[str] = {"#0B1120", "#0F172A"}
MUSTERMANN_LEAK_PATTERNS: tuple[str, ...] = (
    "42crmo4",
    "en aw-6082",
    "exw musterstadt",
    "beispiel antriebstechnik",
    "ms erika beispiel",
    "max mustermann",
    "cnc parts and assemblies since 1987",
    "dwg 7741-b",
)


def _is_brand_industrial(brand: BrandMaster) -> bool:
    if brand.onboarding and brand.onboarding.sector:
        blob = (
            f"{brand.onboarding.sector.sector} {brand.onboarding.sector.family} "
            f"{brand.onboarding.sector.category}"
        ).lower()
        if any(k in blob for k in ("manufactur", "machine", "industrial", "automotive", "cnc")):
            return True
    blob = f"{brand.identity.name} {brand.identity.mission} {brand.identity.tagline}".lower()
    return any(k in blob for k in ("cnc", "präzision", "prazision", "machin", "42crmo4"))


def sanitize_svg_tokens(brand: BrandMaster, svg_content: str) -> str:
    """Deterministically strip active SVG XSS content and replace onboarding-rejected colors or fonts."""
    from src.security import sanitize_svg_security

    cleaned = sanitize_svg_security(svg_content)
    c = brand.visuals.colors
    t = brand.visuals.typography
    if brand.onboarding:
        for bad_hex in brand.onboarding.avoid.colors:
            norm = bad_hex.strip().upper()
            if len(norm) == 4 and norm.startswith("#"):
                norm = "#" + "".join(ch * 2 for ch in norm[1:])
            replacement = c.text_primary if norm == "#000000" else c.primary
            cleaned = re.sub(re.escape(bad_hex), replacement, cleaned, flags=re.IGNORECASE)
            if norm != bad_hex.upper():
                cleaned = re.sub(re.escape(norm), replacement, cleaned, flags=re.IGNORECASE)
        for bad_font in brand.onboarding.avoid.fonts:
            cleaned = re.sub(
                rf"\b{re.escape(bad_font)}\b",
                t.heading_font,
                cleaned,
                flags=re.IGNORECASE,
            )
    return cleaned


def lint_svg_against_design_md(
    brand: BrandMaster,
    svg_content: str,
    *,
    artifact_label: str = "asset.svg",
    allow_gradients: bool = False,
) -> ArtifactLintReport:
    """Audit any generated SVG (logo, diagram, merch mockup, motion frame) against `DESIGN.md` & Sebastian rules."""
    from src.security import SVG_XML_PARSE_ERROR, parse_svg_xml_safely

    issues: list[DesignMdLintIssue] = []
    c = brand.visuals.colors
    avoid_colors = {x.strip().upper() for x in (brand.onboarding.avoid.colors if brand.onboarding else [])}
    avoid_fonts = [x.strip() for x in (brand.onboarding.avoid.fonts if brand.onboarding else [])]
    brand_palette_upper = {
        c.primary.upper(),
        c.secondary.upper(),
        c.accent.upper(),
        c.background.upper(),
        c.surface.upper(),
        c.text_primary.upper(),
        c.text_secondary.upper(),
    }

    # 1. XML well-formedness & viewBox presence (parsed safely with defusedxml)
    stripped = svg_content.strip()
    if not stripped.startswith("<svg"):
        issues.append(
            DesignMdLintIssue(
                code="INVALID_SVG_ROOT",
                severity="error",
                location=artifact_label,
                message="Generated SVG does not start with an `<svg>` root element.",
                remediation="Emit a valid standalone `<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"...\">` document.",
            )
        )
    else:
        try:
            root = parse_svg_xml_safely(stripped)
            if not root.attrib.get("viewBox"):
                issues.append(
                    DesignMdLintIssue(
                        code="MISSING_SVG_VIEWBOX",
                        severity="warning",
                        location=artifact_label,
                        message="SVG root element is missing a `viewBox` attribute for responsive scaling.",
                        remediation="Include explicit `viewBox=\"0 0 W H\"` on the `<svg>` element.",
                    )
                )
        except SVG_XML_PARSE_ERROR as exc:
            issues.append(
                DesignMdLintIssue(
                    code="MALFORMED_SVG_XML",
                    severity="error",
                    location=artifact_label,
                    message=f"Generated SVG failed safe XML parsing: {exc}",
                    remediation="Ensure all SVG tags and XML entities are properly escaped and closed without DTDs.",
                )
            )

    # 2. Rejected onboarding colors
    for bad_hex in avoid_colors:
        if re.search(rf"{re.escape(bad_hex)}\b", svg_content, re.IGNORECASE):
            issues.append(
                DesignMdLintIssue(
                    code="SVG_REJECTED_COLOR",
                    severity="error",
                    location=artifact_label,
                    message=f"SVG contains onboarding-rejected color `{bad_hex}`.",
                    remediation=f"Replace `{bad_hex}` with confirmed brand token `{c.primary}` or `{c.text_primary}`.",
                )
            )

    # 3. Rejected onboarding fonts
    for bad_font in avoid_fonts:
        if re.search(rf"\b{re.escape(bad_font)}\b", svg_content, re.IGNORECASE):
            issues.append(
                DesignMdLintIssue(
                    code="SVG_REJECTED_FONT",
                    severity="error",
                    location=artifact_label,
                    message=f"SVG references onboarding-rejected font `{bad_font}`.",
                    remediation=f"Use confirmed brand font `{brand.visuals.typography.heading_font}` or `{brand.visuals.typography.body_font}`.",
                )
            )

    # 4. Anti-AI-slop: forbidden gradients & hardcoded dark-slate slop hexes
    if not allow_gradients and (
        "<linearGradient" in svg_content
        or "<radialGradient" in svg_content
        or "linear-gradient(" in svg_content
        or "radial-gradient(" in svg_content
    ):
        issues.append(
            DesignMdLintIssue(
                code="AI_SLOP_GRADIENT",
                severity="error",
                location=artifact_label,
                message="SVG uses `<linearGradient>`/`<radialGradient>` violating flat-token brand discipline.",
                remediation="Use flat semantic brand color fields and layered geometric shapes instead of gradients.",
            )
        )

    for slop_hex in SLOP_DARK_HEXES:
        if slop_hex not in brand_palette_upper and re.search(rf"{re.escape(slop_hex)}\b", svg_content, re.IGNORECASE):
            issues.append(
                DesignMdLintIssue(
                    code="AI_SLOP_HARDCODED_SLATE",
                    severity="error",
                    location=artifact_label,
                    message=f"SVG uses hardcoded dark-slate fallback `{slop_hex}` not in `{brand.brand_id}` palette.",
                    remediation=f"Use brand tokens (`{c.primary}`, `{c.text_primary}`, `{c.background}`, `{c.surface}`).",
                )
            )

    # 5. Cross-brand Mustermann CNC leakage check on non-industrial brands
    if not _is_brand_industrial(brand):
        lower_svg = svg_content.lower()
        for leak in MUSTERMANN_LEAK_PATTERNS:
            if leak in lower_svg:
                issues.append(
                    DesignMdLintIssue(
                        code="CROSS_BRAND_LEAKAGE",
                        severity="error",
                        location=artifact_label,
                        message=f"SVG contains hardcoded Mustermann industrial text (`{leak}`) on non-industrial brand `{brand.identity.name}`.",
                        remediation="Ground all SVG copy and labels strictly in the active BrandMaster.",
                    )
                )
                break

    # 6. Debug / placeholder leakage check
    for debug_str in ("DTCG Token Lock:", "Verified Specimen Asset", "SYSTEM ARCHITECTURE SPECIMEN"):
        if debug_str in svg_content:
            issues.append(
                DesignMdLintIssue(
                    code="DEBUG_PLACEHOLDER_LEAKAGE",
                    severity="error",
                    location=artifact_label,
                    message=f"SVG exposes internal fallback/debug label `{debug_str}`.",
                    remediation="Render authentic customer-facing visual artwork and brand copy.",
                )
            )

    # 7. Broken local filesystem paths
    if re.search(r'(?:href|src)=["\']/(?:Users|home|var|tmp)/', svg_content):
        issues.append(
            DesignMdLintIssue(
                code="BROKEN_FILESYSTEM_IMAGE_SRC",
                severity="error",
                location=artifact_label,
                message="SVG embeds an absolute local filesystem path.",
                remediation="Use inline SVG markup, data URIs, or `/outputs/...` URLs.",
            )
        )

    error_count = sum(1 for i in issues if i.severity == "error")
    warning_count = sum(1 for i in issues if i.severity == "warning")
    score = max(0, 100 - error_count * 15 - warning_count * 5)

    return ArtifactLintReport(
        brand_id=brand.brand_id,
        deck_id=artifact_label,
        passed=error_count == 0 and score >= 85,
        score=score,
        checked_slides=0,
        html_checked=False,
        issues=issues,
    )


def lint_html_document_against_design_md(
    brand: BrandMaster,
    html_content: str,
    *,
    artifact_label: str = "document.html",
    require_css_vars: bool = True,
) -> ArtifactLintReport:
    """Audit any generated HTML artifact (business document, merch lookbook, motion player, design kit) against `DESIGN.md`."""
    issues: list[DesignMdLintIssue] = []
    c = brand.visuals.colors
    avoid_colors = {x.strip().upper() for x in (brand.onboarding.avoid.colors if brand.onboarding else [])}
    avoid_fonts = [x.strip() for x in (brand.onboarding.avoid.fonts if brand.onboarding else [])]
    brand_palette_upper = {
        c.primary.upper(),
        c.secondary.upper(),
        c.accent.upper(),
        c.background.upper(),
        c.surface.upper(),
        c.text_primary.upper(),
        c.text_secondary.upper(),
    }

    if require_css_vars:
        for req_var in (
            "--brand-primary",
            "--brand-accent",
            "--brand-background",
            "--brand-text-primary",
            "--brand-font-heading",
            "--brand-font-body",
        ):
            token_alt = req_var.replace("--brand-", "--token-color-").replace("--token-color-font-", "--token-font-")
            if req_var not in html_content and token_alt not in html_content:
                issues.append(
                    DesignMdLintIssue(
                        code="MISSING_CSS_VARIABLE",
                        severity="error",
                        location=f"{artifact_label}:style",
                        message=f"HTML artifact is missing required DESIGN.md CSS variable `{req_var}`.",
                        remediation=f"Bind `{req_var}` in `:root`.",
                    )
                )

    for bad_hex in avoid_colors:
        # Ignore explanatory "Avoid: #XXXX" lines inside Brand Kit / Lookbook negative-constraint documentation
        stripped_doc = re.sub(
            r'<div class="avoid-strip">.*?</div>',
            "",
            html_content,
            flags=re.IGNORECASE | re.DOTALL,
        )
        if re.search(rf"{re.escape(bad_hex)}\b", stripped_doc, re.IGNORECASE):
            issues.append(
                DesignMdLintIssue(
                    code="HTML_REJECTED_COLOR",
                    severity="error",
                    location=artifact_label,
                    message=f"Rendered HTML contains onboarding-rejected color `{bad_hex}`.",
                    remediation=f"Replace `{bad_hex}` with confirmed brand token `{c.primary}` or `{c.text_primary}`.",
                )
            )

    for bad_font in avoid_fonts:
        stripped_doc = re.sub(
            r'<div class="avoid-strip">.*?</div>',
            "",
            html_content,
            flags=re.IGNORECASE | re.DOTALL,
        )
        if (
            re.search(rf"font-family\s*:[^;\"']*\b{re.escape(bad_font)}\b", stripped_doc, re.IGNORECASE)
        ):
            issues.append(
                DesignMdLintIssue(
                    code="HTML_REJECTED_FONT",
                    severity="error",
                    location=artifact_label,
                    message=f"Rendered HTML CSS references onboarding-rejected font `{bad_font}`.",
                    remediation=f"Use confirmed brand font `{brand.visuals.typography.heading_font}`.",
                )
            )

    if "linear-gradient(" in html_content or "radial-gradient(" in html_content or "<linearGradient" in html_content or "<radialGradient" in html_content:
        issues.append(
            DesignMdLintIssue(
                code="AI_SLOP_GRADIENT",
                severity="error",
                location=f"{artifact_label}:style",
                message="Rendered HTML uses CSS/SVG gradients violating flat-token brand discipline.",
                remediation="Replace gradients with flat semantic color fields.",
            )
        )

    if re.search(r"border-radius\s*:\s*999\d*px", html_content):
        issues.append(
            DesignMdLintIssue(
                code="AI_SLOP_PILL_BADGE",
                severity="error",
                location=f"{artifact_label}:style",
                message="Rendered HTML uses `border-radius: 999px` pill badges.",
                remediation="Replace rounded pill badges with clean typographic kickers or `var(--brand-border-radius)`.",
            )
        )

    for slop_hex in SLOP_DARK_HEXES:
        if slop_hex not in brand_palette_upper and re.search(rf"{re.escape(slop_hex)}\b", html_content, re.IGNORECASE):
            issues.append(
                DesignMdLintIssue(
                    code="AI_SLOP_HARDCODED_SLATE",
                    severity="error",
                    location=artifact_label,
                    message=f"Rendered HTML uses hardcoded dark-slate fallback `{slop_hex}` outside brand palette.",
                    remediation=f"Bind surfaces strictly to `{brand.brand_id}` tokens.",
                )
            )

    if re.search(r'<img[^>]+src=["\']/(?:Users|home|var|tmp)/', html_content):
        issues.append(
            DesignMdLintIssue(
                code="BROKEN_FILESYSTEM_IMAGE_SRC",
                severity="error",
                location=f"{artifact_label}:img",
                message="Rendered HTML contains an absolute local filesystem path in `<img src=...>`.",
                remediation="Embed SVG/data URI or `/outputs/...` URL.",
            )
        )

    if not _is_brand_industrial(brand):
        lower_html = html_content.lower()
        for leak in MUSTERMANN_LEAK_PATTERNS:
            if leak in lower_html:
                issues.append(
                    DesignMdLintIssue(
                        code="CROSS_BRAND_LEAKAGE",
                        severity="error",
                        location=artifact_label,
                        message=f"Rendered HTML contains hardcoded Mustermann industrial text (`{leak}`) on non-industrial brand `{brand.identity.name}`.",
                        remediation="Ground all copy, metrics, and placeholders strictly in the active BrandMaster.",
                    )
                )
                break

    error_count = sum(1 for i in issues if i.severity == "error")
    warning_count = sum(1 for i in issues if i.severity == "warning")
    score = max(0, 100 - error_count * 12 - warning_count * 4)

    return ArtifactLintReport(
        brand_id=brand.brand_id,
        deck_id=artifact_label,
        passed=error_count == 0 and score >= 85,
        score=score,
        checked_slides=0,
        html_checked=True,
        issues=issues,
    )


def diff_design_md(
    previous_md: str | None,
    current_md: str,
    previous_brand: BrandMaster | None = None,
    current_brand: BrandMaster | None = None,
) -> DesignMdDiffReport:
    """Compare two versions of `DESIGN.md` / `BrandMaster` to track token & accessibility changes."""
    curr_fm = _extract_frontmatter_json(current_md) or {}
    prev_fm = _extract_frontmatter_json(previous_md) if previous_md else None

    brand_id = (
        current_brand.brand_id
        if current_brand
        else str(curr_fm.get("brand_id", "unknown"))
    )

    wcag_after = (
        audit_color_accessibility(current_brand).accessibility_score
        if current_brand
        else int((curr_fm.get("wcag") or {}).get("accessibility_score", 100))
    )
    wcag_before: int | None = None
    if previous_brand is not None:
        wcag_before = audit_color_accessibility(previous_brand).accessibility_score
    elif isinstance(prev_fm, dict) and isinstance(prev_fm.get("wcag"), dict):
        wcag_before = int(prev_fm["wcag"].get("accessibility_score", wcag_after))

    token_changes: list[TokenChange] = []
    if isinstance(prev_fm, dict):
        for section in ("colors", "typography", "spacing", "presentation_layout"):
            prev_sec = prev_fm.get(section) or {}
            curr_sec = curr_fm.get(section) or {}
            if isinstance(prev_sec, dict) and isinstance(curr_sec, dict):
                all_keys = sorted(set(prev_sec.keys()) | set(curr_sec.keys()))
                for k in all_keys:
                    p_val = prev_sec.get(k)
                    c_val = curr_sec.get(k)
                    if isinstance(p_val, dict) and isinstance(c_val, dict):
                        for sub_k in sorted(set(p_val.keys()) | set(c_val.keys())):
                            if p_val.get(sub_k) != c_val.get(sub_k):
                                token_changes.append(
                                    TokenChange(
                                        path=f"{section}.{k}.{sub_k}",
                                        previous=p_val.get(sub_k),
                                        current=c_val.get(sub_k),
                                    )
                                )
                    elif p_val != c_val:
                        token_changes.append(
                            TokenChange(
                                path=f"{section}.{k}",
                                previous=p_val,
                                current=c_val,
                            )
                        )

    prev_rules: set[str] = set()
    curr_rules: set[str] = set()
    if previous_md:
        prev_rules = {
            line.strip()
            for line in previous_md.splitlines()
            if line.strip().startswith(("- DO:", "- DON'T:"))
        }
    curr_rules = {
        line.strip()
        for line in current_md.splitlines()
        if line.strip().startswith(("- DO:", "- DON'T:"))
    }

    added_rules = sorted(curr_rules - prev_rules) if previous_md else []
    removed_rules = sorted(prev_rules - curr_rules) if previous_md else []
    wcag_delta = (wcag_after - wcag_before) if wcag_before is not None else 0
    has_changes = bool(token_changes or added_rules or removed_rules or previous_md is None)

    if previous_md is None:
        summary = f"Initialized DESIGN.md for '{brand_id}' (WCAG score: {wcag_after}/100)."
    elif not has_changes:
        summary = f"No token or guardrail changes detected in DESIGN.md for '{brand_id}' (WCAG score: {wcag_after}/100)."
    else:
        summary = (
            f"Updated DESIGN.md for '{brand_id}': {len(token_changes)} token change(s), "
            f"+{len(added_rules)}/-{len(removed_rules)} guardrail rule(s), "
            f"WCAG score {wcag_before} -> {wcag_after} ({wcag_delta:+d})."
        )

    return DesignMdDiffReport(
        brand_id=brand_id,
        has_changes=has_changes,
        token_changes=token_changes,
        added_rules=added_rules,
        removed_rules=removed_rules,
        wcag_score_before=wcag_before,
        wcag_score_after=wcag_after,
        wcag_delta=wcag_delta,
        summary=summary,
    )


def save_and_lint_design_md(
    brand: BrandMaster,
    kit_dir: Path,
    onboarding_profile: dict[str, Any] | None = None,
) -> tuple[Path, str, DesignMdLintReport, DesignMdDiffReport]:
    """Compile, diff against any existing `DESIGN.md`, lint, and write `DESIGN.md` to `kit_dir`."""
    kit_dir.mkdir(parents=True, exist_ok=True)
    design_md_path = kit_dir / "DESIGN.md"
    previous_md = (
        design_md_path.read_text(encoding="utf-8") if design_md_path.exists() else None
    )

    current_md = compile_design_md(brand, onboarding_profile=onboarding_profile)
    lint_report = lint_design_md(current_md, brand=brand)
    diff_report = diff_design_md(previous_md, current_md, current_brand=brand)

    design_md_path.write_text(current_md, encoding="utf-8")
    return design_md_path, current_md, lint_report, diff_report
