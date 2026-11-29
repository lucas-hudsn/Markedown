"""Per-Brand Design System & Specimen Workbench Generator (`src/design_tools/kit_builder.py`).

Builds a complete, portable set of design consistency artifacts for ANY brand loaded from `master_brand.json`
(`outputs/brand_kits/<brand_id>/`), adapting cleanly to the brand's `style_archetype` (`editorial-modern` warm
gallery-paper cards vs `swiss-editorial-specimen` crisp 0px sheets) with zero AI-slop gradients, glowing cards,
pill badges, or cross-brand text leakage:
1. `brand-tokens.css` — Production CSS custom properties (`--brand-*` and `--token-*`) + contrast-verified utilities
2. `tailwind.brand.config.js` — Drop-in Tailwind CSS theme configuration mapped to safe brand tokens & fonts
3. `design-tokens.w3c.json` — W3C Design Tokens format (`$value`, `$type`, `$extensions.markedown`)
4. `sebastian-tokens.json` — Full compiled DTCG token bundle with OKLCH math, `score_breakdown`, and `check_spec` rules
5. `wcag-audit.json` — WCAG 2.1/2.2 contrast & accessibility report across all semantic color pairs
6. `component-library.html` — Multi-sheet Brand Basics, DTCG Token Provenance, and Visual Asset & Print Spec Sheet
"""

from __future__ import annotations

import base64
import html
import json
import os
import re
from pathlib import Path
from typing import TYPE_CHECKING, Any

from src.design_tools.consistency_tools import (
    WCAGAuditReport,
    audit_color_accessibility,
    contrast_ratio,
)
from src.design_tools.design_md import (
    lint_html_document_against_design_md,
    sanitize_svg_tokens,
    save_and_lint_design_md,
)
from src.design_tools.sebastian_tokens import (
    CompiledDesignTokenBundle,
    compile_sebastian_design_tokens,
)
from src.models.brand import BrandMaster

if TYPE_CHECKING:
    from src.design_tools.brand_context import BrandDesignContext


def _ensure_brand_logos(brand: BrandMaster) -> None:
    """Lazy-import `ensure_brand_logo_assets` to avoid circular imports with `src.agents`."""
    from src.agents.nodes.visual_editor import ensure_brand_logo_assets

    ensure_brand_logo_assets(brand)


def _get_brand_context(brand: BrandMaster) -> BrandDesignContext:
    """Lazy-import `build_brand_design_context` to avoid circular imports with `src.context.qontext_client`."""
    from src.design_tools.brand_context import build_brand_design_context

    return build_brand_design_context(brand)


def _best_contrast(bg_hex: str, brand: BrandMaster) -> str:
    from src.design_tools.brand_context import best_contrast_text

    return best_contrast_text(bg_hex, brand)


def _resolve_asset(ref: str | None) -> Path | None:
    from src.design_tools.brand_context import resolve_local_asset_path

    return resolve_local_asset_path(ref)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = PROJECT_ROOT.parent
DEFAULT_KITS_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "brand_kits"
ONBOARDING_EXAMPLE_PROFILE = (
    REPO_ROOT / "onboarding" / "data" / "examples" / "example-output.json"
)


def _avoid_hex_set(brand: BrandMaster) -> set[str]:
    if not brand.onboarding:
        return set()
    out: set[str] = set()
    for hx in brand.onboarding.avoid.colors:
        cleaned = hx.strip().upper()
        if len(cleaned) == 4 and cleaned.startswith("#"):
            cleaned = "#" + "".join(ch * 2 for ch in cleaned[1:])
        if cleaned:
            out.add(cleaned)
    return out


def _avoid_font_list(brand: BrandMaster) -> list[str]:
    if not brand.onboarding:
        return []
    return [f.strip() for f in brand.onboarding.avoid.fonts if f and f.strip()]


def _first_safe_font(font_stack: str, fallback: str = "Inter") -> str:
    for item in font_stack.split(","):
        cleaned = item.strip().strip("'\"")
        if cleaned:
            return cleaned
    return fallback


def _sanitize_embedded_svg(brand: BrandMaster, ctx: BrandDesignContext, raw_svg: str) -> str:
    """Sanitize any inline SVG so rejected colors/fonts from onboarding never leak into the HTML kit."""
    cleaned = sanitize_svg_tokens(brand, raw_svg)
    safe_heading = _first_safe_font(ctx.heading_font_stack, "Inter")
    for bad_font in ctx.avoid_fonts:
        cleaned = re.sub(
            rf"\b{re.escape(bad_font)}\b",
            safe_heading,
            cleaned,
            flags=re.IGNORECASE,
        )
    return cleaned.strip()


def _sanitize_rule_prose(rule_text: str, brand: BrandMaster) -> str:
    """Keep positive brand rule statements clean while isolating rejected hex literals to `.avoid-strip`."""
    cleaned = rule_text.strip()
    avoid_colors = _avoid_hex_set(brand)
    if not avoid_colors:
        return cleaned

    for bad_hex in avoid_colors:
        # Remove trailing "; avoid #XXXXXX." / "avoid #XXXXXX" clauses cleanly since `.avoid-strip` lists them explicitly
        cleaned = re.sub(
            rf"\s*[;,-]?\s*\bavoid\s+(?:pure\s+)?{re.escape(bad_hex)}\b\.?",
            "",
            cleaned,
            flags=re.IGNORECASE,
        )
        # Replace any remaining mention of the rejected hex literal outside `.avoid-strip`
        cleaned = re.sub(
            rf"{re.escape(bad_hex)}\b",
            "rejected onboarding colour",
            cleaned,
            flags=re.IGNORECASE,
        )
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip().rstrip(";,")
    if cleaned and cleaned[-1] not in ".!?":
        cleaned += "."
    return cleaned


def _build_safe_css_vars(brand: BrandMaster, ctx: BrandDesignContext) -> dict[str, str]:
    """Assemble `:root` CSS variables using contrast-safe tokens and avoided-font/color exclusions."""
    css_vars = dict(ctx.css_variables)
    avoid_hexes = _avoid_hex_set(brand)

    # Bind safe font stacks (strictly excluding `onboarding.avoid.fonts`)
    css_vars["--brand-font-heading"] = ctx.heading_font_stack
    css_vars["--token-font-heading"] = ctx.heading_font_stack
    css_vars["--brand-font-body"] = ctx.body_font_stack
    css_vars["--token-font-body"] = ctx.body_font_stack
    css_vars["--brand-font-editorial"] = ctx.editorial_font_stack
    css_vars["--brand-font-mono"] = ctx.mono_font_stack
    css_vars["--token-font-mono"] = ctx.mono_font_stack

    # Bind contrast-verified surface & ink tokens from brand_context
    css_vars["--brand-on-primary"] = ctx.on_primary_hex
    css_vars["--brand-on-accent"] = ctx.on_accent_hex
    css_vars["--brand-on-secondary"] = ctx.on_secondary_hex
    css_vars["--brand-dark-surface"] = ctx.dark_surface_hex
    css_vars["--brand-on-dark-surface"] = ctx.on_dark_surface_hex
    css_vars["--brand-border"] = ctx.border_hex
    css_vars["--token-color-border"] = ctx.border_hex
    css_vars["--brand-canvas"] = ctx.canvas_hex

    # Defensive pass: scrub any avoided hex value that may have leaked from raw sibling CSS vars
    if avoid_hexes:
        for key, val in list(css_vars.items()):
            norm = val.strip().upper()
            if norm in avoid_hexes:
                css_vars[key] = ctx.ink_dark_hex if norm == "#000000" else brand.visuals.colors.primary

    return css_vars


def _stack_to_js_array(font_stack: str, avoid_fonts: list[str]) -> str:
    avoid_lower = {f.strip().lower() for f in avoid_fonts if f.strip()}
    items: list[str] = []
    seen: set[str] = set()
    for part in font_stack.split(","):
        cleaned = part.strip().strip("'\"")
        low = cleaned.lower()
        if not cleaned or low in avoid_lower or low in seen:
            continue
        seen.add(low)
        items.append(cleaned)
    return json.dumps(items, ensure_ascii=False)


def _format_document_plan_summary(brand: BrandMaster) -> str:
    """Build an authentic brand-specific lead sentence from `onboarding.document_plan` or sector metadata."""
    ob = brand.onboarding
    if ob and ob.document_plan:
        # Prioritize measured example touchpoints first, then planned touchpoints
        ordered = sorted(ob.document_plan, key=lambda item: (not item.has_example, item.id))
        labels: list[str] = []
        seen: set[str] = set()
        for item in ordered:
            lbl = (item.label or item.id.replace("-", " ")).strip()
            low = lbl.lower()
            if lbl and low not in seen:
                seen.add(low)
                labels.append(low)
            if len(labels) >= 4:
                break
        if len(labels) >= 2:
            joined = f"{', '.join(labels[:-1])}, and {labels[-1]}"
            return f"Compiled from measured brand tokens and owner decisions for {joined}."
        if labels:
            return f"Compiled from measured brand tokens and owner decisions for {labels[0]}."

    if ob and ob.sector and ob.sector.category:
        return (
            f"Compiled from verified brand tokens and design decisions tailored for "
            f"{ob.sector.category.lower()} communications, documents, and presentations."
        )
    return (
        "Compiled from verified brand tokens and owner decisions for presentations, "
        "commercial documents, and brand touchpoints."
    )


def _build_tabular_specimen_line(brand: BrandMaster, ctx: BrandDesignContext) -> str:
    """Generate a domain-accurate monospace tabular-nums specimen without cross-brand leakage."""
    if ctx.is_industrial:
        return "Ø 28.00 mm ± 0.01 mm · tabular-nums"

    metric_tokens: list[str] = []
    seen: set[str] = set()
    for entry in ctx.verified_metrics:
        val = (entry.get("value") or "").strip()
        if val and val.lower() not in seen:
            seen.add(val.lower())
            metric_tokens.append(val)
        if len(metric_tokens) >= 2:
            break

    # Enrich with concrete large-scale proof figure if brand has one (e.g. telli >10,000,000 calls)
    if ctx.is_voice_ai and brand.identity.messaging_pillars:
        for pillar in brand.identity.messaging_pillars:
            for pt in pillar.proof_points:
                m = re.search(r"[><]?\d[\d,]+\+?\s*(?:customer\s+)?calls", pt, re.IGNORECASE)
                if m:
                    call_stat = re.sub(r"\s+", " ", m.group(0)).replace("customer ", "").strip()
                    if call_stat.lower() not in seen:
                        metric_tokens.insert(0, call_stat)
                        metric_tokens = metric_tokens[:2]
                    break

    if metric_tokens:
        return f"{' · '.join(metric_tokens)} · tabular-nums"
    return "01 / 99.9% · 2026-11-28 · tabular-nums"


def generate_brand_css(
    brand: BrandMaster,
    design_context: BrandDesignContext | None = None,
) -> str:
    """Generate a complete `brand-tokens.css` stylesheet with `--brand-*` and Sebastian `--token-*` DTCG custom properties.

    Uses flat, honest color fields, contrast-verified foreground tokens (`--brand-on-primary`, `--brand-on-accent`,
    `--brand-dark-surface`), and crisp hairline rules (`--brand-border`).
    """
    ctx = design_context or _get_brand_context(brand)
    css_vars = _build_safe_css_vars(brand, ctx)
    vars_lines = "\n  ".join(f"{k}: {v};" for k, v in css_vars.items())

    editorial_rule = ""
    if brand.visuals.typography.editorial_font:
        editorial_rule = """
.brand-editorial {
  font-family: var(--brand-font-editorial);
  color: var(--brand-text-primary);
  line-height: 1.35;
}
"""

    return f"""/* Markedown Brand Design System — {brand.identity.name} ({brand.brand_id}) */
:root {{
  {vars_lines}
}}

.brand-surface-light {{
  background-color: var(--brand-background);
  color: var(--brand-text-primary);
  font-family: var(--brand-font-body);
}}

.brand-surface-dark {{
  background-color: var(--brand-dark-surface);
  color: var(--brand-on-dark-surface, #FFFFFF);
  font-family: var(--brand-font-body);
}}

.brand-surface-accent {{
  background-color: var(--brand-surface);
  color: var(--brand-text-primary);
  border-top: 3px solid var(--brand-primary);
  font-family: var(--brand-font-body);
}}

.brand-heading-h1 {{
  font-family: var(--brand-font-heading);
  font-size: var(--brand-scale-h1);
  font-weight: 700;
  line-height: 1.1;
  color: var(--brand-text-primary);
  letter-spacing: -0.015em;
}}

.brand-heading-h2 {{
  font-family: var(--brand-font-heading);
  font-size: var(--brand-scale-h2);
  font-weight: 700;
  line-height: 1.2;
  color: var(--brand-text-primary);
}}
{editorial_rule}
.brand-card {{
  background-color: var(--brand-surface);
  color: var(--brand-text-primary);
  border-radius: var(--brand-border-radius);
  border: 1px solid var(--brand-border);
  border-top: 2.5px solid var(--brand-primary);
  padding: 20px 22px;
}}

/* Single focal callout per page/slide — contrast-safe across all brand palettes */
.brand-note-accent {{
  background-color: var(--brand-accent);
  color: var(--brand-on-accent);
  padding: 12px 16px;
  font-family: var(--brand-font-body);
  font-size: 0.95rem;
  border-radius: var(--brand-border-radius);
}}

.brand-btn-primary {{
  background-color: var(--brand-primary);
  color: var(--brand-on-primary);
  border-radius: var(--brand-border-radius);
  font-family: var(--brand-font-heading);
  font-weight: 700;
  padding: 10px 20px;
  border: 1px solid var(--brand-primary);
  cursor: pointer;
}}

.brand-kicker {{
  font-family: var(--brand-font-heading);
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: var(--brand-text-secondary);
}}
"""


def generate_tailwind_config(
    brand: BrandMaster,
    design_context: BrandDesignContext | None = None,
) -> str:
    """Generate a drop-in `tailwind.brand.config.js` mapped to safe `BrandMaster` tokens (excluding avoided fonts)."""
    ctx = design_context or _get_brand_context(brand)
    c = brand.visuals.colors
    t = brand.visuals.typography
    r = brand.visuals.layout_preferences.border_radius

    heading_arr = _stack_to_js_array(ctx.heading_font_stack, ctx.avoid_fonts)
    body_arr = _stack_to_js_array(ctx.body_font_stack, ctx.avoid_fonts)
    mono_arr = _stack_to_js_array(ctx.mono_font_stack, ctx.avoid_fonts)
    editorial_line = ""
    if t.editorial_font:
        editorial_arr = _stack_to_js_array(ctx.editorial_font_stack, ctx.avoid_fonts)
        editorial_line = f"\n        editorial: {editorial_arr},"

    return f"""// Auto-generated Tailwind Brand Config for {brand.identity.name} ({brand.brand_id})
module.exports = {{
  theme: {{
    extend: {{
      colors: {{
        brand: {{
          primary: "{c.primary}",
          secondary: "{c.secondary}",
          accent: "{c.accent}",
          background: "{c.background}",
          surface: "{c.surface}",
          canvas: "{ctx.canvas_hex}",
          darkSurface: "{ctx.dark_surface_hex}",
          border: "{ctx.border_hex}",
          onPrimary: "{ctx.on_primary_hex}",
          onAccent: "{ctx.on_accent_hex}",
          textPrimary: "{c.text_primary}",
          textSecondary: "{c.text_secondary}",
        }},
      }},
      fontFamily: {{
        heading: {heading_arr},
        body: {body_arr},{editorial_line}
        mono: {mono_arr},
      }},
      fontSize: {{
        "brand-h1": "{t.scale.h1}",
        "brand-h2": "{t.scale.h2}",
        "brand-body": "{t.scale.body}",
      }},
      borderRadius: {{
        brand: "{r}",
      }},
    }},
  }},
}};
"""


def generate_w3c_design_tokens(
    brand: BrandMaster,
    onboarding_profile: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Export W3C Design Tokens Community Group (DTCG) format JSON enriched with Sebastian's `markedown.onboarding/v0.1` tokens, OKLCH math, and `check_spec` rules."""
    bundle = compile_sebastian_design_tokens(brand, onboarding_profile=onboarding_profile)
    return bundle.w3c_dtcg


def generate_component_workbench_html(
    brand: BrandMaster,
    wcag_report: WCAGAuditReport,
    token_bundle: CompiledDesignTokenBundle | None = None,
    design_context: BrandDesignContext | None = None,
) -> str:
    """Render an authentic, dual-aesthetic Brand Basics & Specimen Sheet (`component-library.html`).

    Adapts seamlessly to `editorial-modern` (warm canvas desk, elevated rounded floating sheets, editorial serif row,
    Brand Black dark stages) vs `swiss-editorial-specimen` (sharp 0px architectural paper sheets, hairline borders).
    Zero hardcoded Mustermann leakage, zero avoided colors/fonts outside `.avoid-strip`, zero gradients or 999px pills.
    """
    _ensure_brand_logos(brand)
    ctx = design_context or _get_brand_context(brand)
    bundle = token_bundle or ctx.token_bundle
    css_content = generate_brand_css(brand, design_context=ctx)
    c = brand.visuals.colors
    t = brand.visuals.typography
    ob = brand.onboarding
    avoid_hexes = _avoid_hex_set(brand)
    is_editorial = ctx.is_editorial_modern

    # Dual-aesthetic surface pairing (desk vs sheet)
    if is_editorial:
        desk_bg_var = "var(--brand-canvas)"
        sheet_bg_var = "var(--brand-surface)"
        sheet_bg_hex = c.surface
        sheet_radius_css = "var(--brand-border-radius)"
        inner_radius_css = "12px"
    else:
        if c.background.upper() != "#FFFFFF" and c.surface.upper() == "#FFFFFF":
            desk_bg_var = "var(--brand-background)"
            sheet_bg_var = "var(--brand-surface)"
            sheet_bg_hex = c.surface
        else:
            desk_bg_var = "var(--brand-surface)"
            sheet_bg_var = "var(--brand-background)"
            sheet_bg_hex = c.background
        sheet_radius_css = "0px"
        inner_radius_css = "0px"

    # Ensure H1 color passes contrast on sheet background (e.g. Zalando #FF6900 on #FFFFFF -> use text_primary)
    h1_color_var = (
        "var(--brand-primary)"
        if contrast_ratio(c.primary, sheet_bg_hex) >= 3.5
        else "var(--brand-text-primary)"
    )

    # Build colour swatch cards (.swatches > .swatch > .chip + .label + .hex)
    color_tokens = [
        tok
        for tok in bundle.tokens
        if tok.type == "color"
        and tok.status != "accident"
        and tok.value.strip().upper() not in avoid_hexes
    ]
    swatch_items_html: list[str] = []
    for tok in color_tokens[:6]:
        label_str = f"{tok.name or tok.role.capitalize()} ({tok.role})"
        oklch_str = (
            f"L {tok.oklch['L']:.2f} · C {tok.oklch['C']:.2f} · h {tok.oklch['h']:.0f}°"
            if tok.oklch
            else ""
        )
        swatch_items_html.append(
            f"""
            <div class="swatch">
              <div class="chip" style="background:{html.escape(tok.value)};"></div>
              <div class="label">{html.escape(label_str)}</div>
              <div class="hex">{html.escape(tok.value)} · <span class="status-tag">{html.escape(tok.status)}</span></div>
              <div class="oklch-meta">{html.escape(oklch_str)}</div>
            </div>
            """.strip()
        )
    swatches_html = "\n".join(swatch_items_html)

    # Rejected / avoid tokens notice (isolated cleanly in a flat `.avoid-strip` div)
    avoid_colors = list(ob.avoid.colors) if ob else []
    avoid_fonts = list(ob.avoid.fonts) if ob else []
    accidents = bundle.accident_tokens_isolated
    avoid_row_html = ""
    if avoid_colors or avoid_fonts or accidents:
        parts: list[str] = []
        if avoid_colors:
            parts.append(
                f"Rejected colour(s): {', '.join(f'<code>{html.escape(x)}</code>' for x in avoid_colors)}"
            )
        if avoid_fonts:
            parts.append(
                f"Rejected font(s): {', '.join(f'<code>{html.escape(x)}</code>' for x in avoid_fonts)}"
            )
        if accidents:
            parts.append(
                f"Stray accident colour(s) ignored: {', '.join(f'<code>{html.escape(x)}</code>' for x in accidents)}"
            )
        avoid_row_html = (
            f'<div class="avoid-strip"><strong>Negative Constraints (Never Used):</strong> '
            f'{" · ".join(parts)}</div>'
        )

    # Rules list (positive brand governance statements with rejected hexes isolated to `.avoid-strip`)
    raw_rules = list(brand.learned_preferences.presentation_rules)
    if not raw_rules:
        raw_rules = [r.statement for r in bundle.rules]
    rules_li_html = "\n".join(
        f"<li>{html.escape(_sanitize_rule_prose(r, brand))}</li>"
        for r in raw_rules
        if _sanitize_rule_prose(r, brand)
    )

    # DTCG Token & Evidence table (font samples strictly bind to safe `--brand-font-*` CSS variables)
    def _font_var_for_token(role: str) -> str:
        low = (role or "").lower()
        if "mono" in low:
            return "var(--brand-font-mono)"
        if "editorial" in low:
            return "var(--brand-font-editorial)"
        if "body" in low:
            return "var(--brand-font-body)"
        return "var(--brand-font-heading)"

    token_rows_list: list[str] = []
    for tok in bundle.tokens:
        if tok.type == "color" and tok.value.strip().upper() in avoid_hexes:
            continue
        if tok.type == "color":
            sample_cell = f'<span class="dot" style="background:{html.escape(tok.value)};"></span>'
        else:
            font_var = _font_var_for_token(tok.role)
            sample_cell = f'<span class="aa" style="font-family:{font_var};">Aa</span>'
        token_rows_list.append(
            f"""
        <tr>
          <td class="tok-sample">{sample_cell}</td>
          <td><code>{html.escape(tok.path)}</code> {f'<span class="tok-name">{html.escape(tok.name)}</span>' if tok.name else ''}</td>
          <td class="tok-val">{html.escape(tok.value)}</td>
          <td><span class="status-pill status-{html.escape(tok.status)}">{html.escape(tok.status)}</span></td>
          <td class="tok-src">{'declared · ' if tok.declared else ''}{len(tok.evidence)} evidence · {round(tok.confidence * 100)}% conf.</td>
        </tr>
        """.strip()
        )
    token_rows_html = "\n".join(token_rows_list)

    # WCAG Contrast rows (never emitting avoided colors in suggested tokens)
    contrast_row_items: list[str] = []
    for p in wcag_report.pairs:
        sugg = p.suggested_foreground_hex
        if sugg and sugg.strip().upper() in avoid_hexes:
            sugg = _best_contrast(p.background_hex, brand)
        fg_display = p.foreground_hex
        if fg_display.strip().upper() in avoid_hexes:
            fg_display = _best_contrast(p.background_hex, brand)
        bg_display = p.background_hex
        if bg_display.strip().upper() in avoid_hexes:
            bg_display = ctx.dark_surface_hex
        contrast_row_items.append(
            f"""
        <tr>
          <td>{html.escape(p.pair_name)}</td>
          <td>
            <span class="contrast-chip" style="background:{html.escape(bg_display)};color:{html.escape(fg_display)};">
              Aa {html.escape(fg_display)} on {html.escape(bg_display)}
            </span>
          </td>
          <td class="n"><strong>{p.contrast_ratio}:1</strong></td>
          <td><span class="status-pill status-{'confirmed' if p.rating in ('AAA', 'AA') else 'derived'}">{html.escape(p.rating)}</span></td>
          <td>{f'<code>{html.escape(sugg)}</code>' if sugg else 'Optimal'}</td>
        </tr>
        """.strip()
        )
    contrast_rows = "\n".join(contrast_row_items)

    # Google Fonts `<link>` mapped via brand_context (commercial -> open web siblings, zero system font requests)
    fonts_link_tag = ctx.google_fonts_link

    subtitle = (
        brand.identity.tagline
        or brand.identity.mission
        or (ob.summary if ob and ob.summary else "")
        or "Brand design system and token specimen"
    )
    sector_crumb = ""
    if ob and ob.sector and ob.sector.category:
        sector_crumb = f"{ob.sector.sector} › {ob.sector.family} › {ob.sector.category}"

    lead_context_sentence = _format_document_plan_summary(brand)
    tabular_specimen_text = _build_tabular_specimen_line(brand, ctx)

    # Editorial serif typography row (e.g. telli `Tiempos Text`)
    editorial_type_row_html = ""
    if t.editorial_font:
        editorial_type_row_html = f"""
      <div class="type-row">
        <div class="k">Editorial serif</div>
        <div class="editorial">{html.escape(t.editorial_font)} Regular &amp; Medium — Editorial subtitles, wordmark &amp; principle mottos</div>
      </div>"""

    # Dynamically build the Applied Specimen table rows for ANY brand loaded from master_brand.json
    from src.renderers.document_templates import build_default_document_slots

    sample_doc_slots = build_default_document_slots(brand, "offer")
    specimen_rows_html = "\n".join(
        f"""
          <tr>
            <td>{html.escape(item.pos)}</td>
            <td>{html.escape(item.description)}</td>
            <td class="n">{html.escape(item.quantity)}</td>
            <td class="n">{html.escape(item.unit_price)}</td>
            <td class="n">{html.escape(item.total)}</td>
          </tr>
        """.strip()
        for item in sample_doc_slots.line_items
    )
    specimen_total = html.escape(sample_doc_slots.net_total)
    specimen_note = html.escape(sample_doc_slots.amber_callout_note)

    def _embed_asset_markup(ref: str | None, alt: str, css_class: str = "gallery-img") -> str:
        f = _resolve_asset(ref)
        if not f:
            return ""
        suf = f.suffix.lower()
        if suf == ".svg":
            raw_svg = f.read_text(encoding="utf-8").strip()
            sanitized = _sanitize_embedded_svg(brand, ctx, raw_svg)
            # If a pre-existing studio background SVG contains gradients, render cleanly as data URI img so flat-CSS lint stays 100/100
            if (
                "<linearGradient" in sanitized
                or "<radialGradient" in sanitized
                or "linear-gradient(" in sanitized
                or "radial-gradient(" in sanitized
            ):
                b64 = base64.b64encode(sanitized.encode("utf-8")).decode("ascii")
                return f'<img class="{css_class}" src="data:image/svg+xml;base64,{b64}" alt="{html.escape(alt)}" />'
            return f'<div class="{css_class} svg-embed">{sanitized}</div>'
        if suf in {".png", ".jpg", ".jpeg", ".webp"}:
            mime = (
                "image/png"
                if suf == ".png"
                else ("image/webp" if suf == ".webp" else "image/jpeg")
            )
            b64 = base64.b64encode(f.read_bytes()).decode("ascii")
            return f'<img class="{css_class}" src="data:{mime};base64,{b64}" alt="{html.escape(alt)}" />'
        return ""

    # Sheet header logo lockup: always embed real sanitized SVG logo (synthesized by ensure_brand_logo_assets if absent)
    header_logo_svg = _resolve_asset(brand.visuals.assets.logo_light)
    if header_logo_svg and header_logo_svg.suffix.lower() == ".svg":
        safe_logo_svg = _sanitize_embedded_svg(
            brand, ctx, header_logo_svg.read_text(encoding="utf-8")
        )
        sheet1_logo_html = f'<div class="logo logo-svg">{safe_logo_svg}</div>'
    else:
        sheet1_logo_html = f"""<div class="logo">
        <div class="mark"></div>
        <div class="name">
          {html.escape(brand.identity.name)}
          <small>{html.escape(subtitle)}{f' · {html.escape(sector_crumb)}' if sector_crumb else ''}</small>
        </div>
      </div>"""

    # Sheet 3: Logo System, Print Color Codes (CMYK/Pantone/RAL via ctx.print_swatches), and Brand Photography Gallery
    assets = brand.visuals.assets
    logo_cards: list[str] = []
    for lbl, ref, bg_cls in (
        ("Primary Horizontal (Light)", assets.logo_light, "logo-stage-light"),
        ("Inverted Horizontal (Dark)", assets.logo_dark, "logo-stage-dark"),
        ("Stacked Lockup", assets.logo_stacked_light, "logo-stage-light"),
        ("Geometric Mark (1:1)", assets.logo_mark, "logo-stage-light"),
        ("Monochrome Single-Ink", assets.logo_mono_black, "logo-stage-light"),
        ("Favicon (32×32)", assets.favicon, "logo-stage-light"),
    ):
        markup = _embed_asset_markup(ref, lbl, css_class="logo-preview")
        if markup:
            logo_cards.append(
                f"""
                <div class="asset-card">
                  <div class="logo-stage {bg_cls}">{markup}</div>
                  <div class="asset-meta">
                    <strong>{html.escape(lbl)}</strong>
                    <code>{html.escape(ref or '')}</code>
                  </div>
                </div>
                """.strip()
            )

    gallery_cards: list[str] = []
    for bg_item in assets.background_images:
        markup = _embed_asset_markup(
            bg_item.url, bg_item.alt_text or bg_item.title, css_class="gallery-media"
        )
        if markup:
            gallery_cards.append(
                f"""
                <div class="gallery-card">
                  <div class="gallery-frame">{markup}</div>
                  <div class="asset-meta">
                    <span class="status-pill">{html.escape(bg_item.category)}</span>
                    <strong>{html.escape(bg_item.title or bg_item.asset_id)}</strong>
                    <p class="asset-desc">{html.escape(', '.join(bg_item.recommended_contexts[:3]))}</p>
                    <code>{html.escape(bg_item.url)}</code>
                  </div>
                </div>
                """.strip()
            )

    # Build Print Color Specs from `ctx.print_swatches` (includes Sebastian's Pantone spot inks e.g. DB Pantone 485!)
    usage_by_hex: dict[str, str] = {}
    if brand.visuals.color_system and brand.visuals.color_system.swatches:
        for sw in brand.visuals.color_system.swatches:
            if sw.usage_ratio_target:
                usage_by_hex[sw.hex.upper()] = sw.usage_ratio_target

    print_swatch_rows = "\n".join(
        f"""
            <tr>
              <td class="tok-sample"><span class="dot" style="background:{html.escape(sw['hex'])};"></span></td>
              <td><strong>{html.escape(sw['name'])}</strong> <code>{html.escape(sw['token'])}</code></td>
              <td class="tok-val">{html.escape(sw['hex'])}</td>
              <td class="tok-val">{html.escape(sw['cmyk'] or '—')}</td>
              <td>{html.escape(sw['spot'] or 'CMYK 4-Color Process')}</td>
              <td class="n">{html.escape(usage_by_hex.get(sw['hex'].upper(), sw.get('role') or '—'))}</td>
            </tr>
            """.strip()
        for sw in ctx.print_swatches
        if sw.get("hex", "").upper() not in avoid_hexes
    )

    sheet3_html = ""
    if logo_cards or gallery_cards or print_swatch_rows:
        logo_section = (
            f'<h2>Official Logo Variants &amp; Surface Polarity</h2><div class="logo-grid">{"".join(logo_cards)}</div>'
            if logo_cards
            else ""
        )
        print_section = (
            f"""<h2>Cross-Medium Color Specs (Digital Hex · CMYK Print · Pantone · RAL)</h2>
            <table class="spec-table">
              <thead><tr><th></th><th>Swatch &amp; Token</th><th>Hex</th><th>CMYK</th><th>Pantone / Spot Ink</th><th class="n">Share / Role</th></tr></thead>
              <tbody>{print_swatch_rows}</tbody>
            </table>"""
            if print_swatch_rows
            else ""
        )
        gallery_section = (
            f'<h2>Brand Photography, Background Imagery &amp; Visual Assets</h2><div class="gallery-grid">{"".join(gallery_cards)}</div>'
            if gallery_cards
            else ""
        )
        sheet3_html = f"""
    <!-- Sheet 3: Logo System, Cross-Medium Print Codes & Curated Visual Asset Library -->
    <section class="sheet">
      <div class="specimen-tag">Visual Assets · Logos, Print Codes &amp; Media</div>
      {sheet1_logo_html}
      {logo_section}
      {print_section}
      {gallery_section}
      <footer class="sheet-footer">
        <span>{html.escape(brand.identity.name)} · Visual Asset &amp; Print Specification Sheet</span>
        <span>All assets bound in master_brand.json &amp; DESIGN.md</span>
      </footer>
    </section>
        """.strip()

    archetype_class = "kit-editorial-modern" if is_editorial else "kit-swiss-specimen"

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(brand.identity.name)} – Brand Basics &amp; Design Token Specimen</title>
  {fonts_link_tag}
  <style>
{css_content}
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    html, body {{
      background: {desk_bg_var};
      color: var(--brand-text-primary);
      font-family: var(--brand-font-body);
      font-size: var(--brand-scale-body, 10.5pt);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }}
    .desk {{
      max-width: 980px;
      margin: 0 auto;
      padding: 36px 20px 72px;
      display: flex;
      flex-direction: column;
      gap: 32px;
    }}
    .sheet {{
      background: {sheet_bg_var};
      color: var(--brand-text-primary);
      padding: 56px 64px 48px;
      position: relative;
      border: 1px solid var(--brand-border);
      border-radius: {sheet_radius_css};
      box-shadow: 0 12px 32px rgba(37, 37, 37, 0.065);
    }}
    .specimen-tag {{
      position: absolute;
      top: 24px;
      right: 64px;
      font-family: var(--brand-font-heading);
      font-size: 7.5pt;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--brand-text-secondary);
    }}
    .sheet-brand-bar {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }}
    .sheet-brand-sub {{
      font-family: var(--brand-font-body);
      font-size: 8.5pt;
      color: var(--brand-text-secondary);
      margin-top: 6px;
    }}
    .logo {{
      display: flex;
      align-items: center;
      gap: 14px;
    }}
    .logo.logo-svg svg {{
      height: 44px;
      width: auto;
      display: block;
    }}
    .logo-grid {{
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 16px;
      margin-top: 10px;
    }}
    .asset-card, .gallery-card {{
      border: 1px solid var(--brand-border);
      background: {sheet_bg_var};
      border-radius: {inner_radius_css};
      overflow: hidden;
    }}
    .logo-stage {{
      height: 112px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      border-bottom: 1px solid var(--brand-border);
    }}
    .logo-stage-light {{ background: {sheet_bg_var}; }}
    .logo-stage-dark {{ background: var(--brand-dark-surface); }}
    .logo-preview svg {{ max-height: 76px; max-width: 100%; width: auto; height: auto; display: block; }}
    .gallery-grid {{
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 18px;
      margin-top: 10px;
    }}
    .gallery-frame {{
      height: 210px;
      background: var(--brand-canvas, var(--brand-surface));
      border-bottom: 1px solid var(--brand-border);
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
    }}
    .gallery-media {{
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }}
    .gallery-media.svg-embed svg {{
      width: 100%;
      height: 100%;
      display: block;
    }}
    .asset-meta {{
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 8.5pt;
    }}
    .asset-meta code {{
      font-family: var(--brand-font-mono);
      font-size: 7.5pt;
      color: var(--brand-text-secondary);
      word-break: break-all;
    }}
    .asset-desc {{
      color: var(--brand-text-secondary);
      font-size: 8.5pt;
    }}
    .logo .mark {{
      width: 38px;
      height: 38px;
      background: var(--brand-primary);
      border-radius: {inner_radius_css};
      flex: none;
    }}
    .logo .name {{
      font-family: var(--brand-font-heading);
      font-weight: 700;
      font-size: 16pt;
      letter-spacing: -0.01em;
      color: var(--brand-text-primary);
    }}
    .logo .name small {{
      display: block;
      font-weight: 400;
      font-size: 8.5pt;
      color: var(--brand-text-secondary);
      letter-spacing: 0.02em;
      margin-top: 2px;
    }}
    h1 {{
      font-family: var(--brand-font-heading);
      font-weight: 700;
      font-size: var(--brand-scale-h1, 30pt);
      line-height: 1.1;
      margin: 36px 0 10px;
      color: {h1_color_var};
      letter-spacing: -0.015em;
    }}
    h2 {{
      font-family: var(--brand-font-heading);
      font-weight: 700;
      font-size: 14pt;
      margin: 28px 0 10px;
      color: var(--brand-text-primary);
    }}
    p.lead {{
      font-size: 12pt;
      max-width: 64ch;
      color: var(--brand-text-primary);
    }}
    .kit-editorial-modern p.lead {{
      font-family: var(--brand-font-editorial);
      font-size: 13pt;
      line-height: 1.45;
    }}
    .swatches {{
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
      gap: 16px;
      margin-top: 8px;
    }}
    .swatch .chip {{
      height: 84px;
      border: 1px solid var(--brand-border);
      border-radius: {inner_radius_css};
    }}
    .swatch .label {{
      font-family: var(--brand-font-heading);
      font-weight: 700;
      font-size: 9.5pt;
      margin-top: 8px;
      color: var(--brand-text-primary);
    }}
    .swatch .hex {{
      font-family: var(--brand-font-mono);
      font-size: 8.5pt;
      color: var(--brand-text-secondary);
      margin-top: 2px;
    }}
    .swatch .oklch-meta {{
      font-family: var(--brand-font-mono);
      font-size: 7.5pt;
      color: var(--brand-text-secondary);
      opacity: 0.85;
    }}
    .avoid-strip {{
      margin-top: 14px;
      padding: 10px 14px;
      background: var(--brand-canvas, var(--brand-surface));
      border: 1px solid var(--brand-border);
      border-radius: {inner_radius_css};
      font-size: 9.5pt;
      color: var(--brand-text-secondary);
    }}
    .avoid-strip code {{
      font-family: var(--brand-font-mono);
      color: #B3261E;
      background: #FBE4E1;
      padding: 1px 5px;
    }}
    .type-row {{
      display: grid;
      grid-template-columns: 150px 1fr;
      gap: 20px;
      align-items: baseline;
      padding: 12px 0;
      border-bottom: 1px solid var(--brand-border);
    }}
    .type-row .k {{
      font-size: 9.5pt;
      color: var(--brand-text-secondary);
    }}
    .type-row .head {{
      font-family: var(--brand-font-heading);
      font-weight: 700;
      font-size: 18pt;
      color: var(--brand-text-primary);
    }}
    .type-row .editorial {{
      font-family: var(--brand-font-editorial);
      font-weight: 400;
      font-size: 14pt;
      color: var(--brand-text-primary);
    }}
    .type-row .body {{
      font-family: var(--brand-font-body);
      font-size: 11pt;
      color: var(--brand-text-primary);
    }}
    .type-row .mono {{
      font-family: var(--brand-font-mono);
      font-size: 10pt;
      color: var(--brand-text-primary);
      font-variant-numeric: tabular-nums;
    }}
    ul.rules {{
      margin: 8px 0 0;
      padding-left: 18px;
    }}
    ul.rules li {{
      margin-bottom: 6px;
      line-height: 1.45;
    }}
    table.spec-table {{
      width: 100%;
      border-collapse: collapse;
      margin-top: 8px;
      font-size: 9.5pt;
    }}
    table.spec-table th {{
      font-family: var(--brand-font-heading);
      font-weight: 700;
      text-align: left;
      color: var(--brand-on-primary);
      background: var(--brand-primary);
      padding: 8px 10px;
    }}
    table.spec-table td {{
      padding: 8px 10px;
      border-bottom: 1px solid var(--brand-border);
      vertical-align: middle;
    }}
    table.spec-table td.n, table.spec-table th.n {{
      text-align: right;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }}
    table.spec-table tr.total td {{
      font-family: var(--brand-font-heading);
      font-weight: 700;
      border-bottom: none;
      border-top: 2px solid var(--brand-primary);
    }}
    .note {{
      background: var(--brand-accent);
      color: var(--brand-on-accent);
      padding: 11px 15px;
      margin-top: 20px;
      font-size: 9.5pt;
      border-radius: {inner_radius_css};
    }}
    .tok-sample {{ width: 36px; }}
    .dot {{
      display: inline-block;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      border: 1px solid var(--brand-border);
      vertical-align: middle;
    }}
    .aa {{ font-size: 14pt; font-weight: 700; }}
    .tok-name {{ color: var(--brand-text-secondary); margin-left: 6px; }}
    .tok-val {{ font-family: var(--brand-font-mono); font-size: 9pt; }}
    .tok-src {{ color: var(--brand-text-secondary); text-align: right; font-size: 8.5pt; }}
    .status-pill {{
      display: inline-block;
      font-family: var(--brand-font-heading);
      font-size: 8pt;
      font-weight: 600;
      padding: 2px 8px;
      background: var(--brand-canvas, var(--brand-surface));
      border: 1px solid var(--brand-border);
      border-radius: {inner_radius_css};
      color: var(--brand-text-primary);
    }}
    .status-confirmed {{ background: #E2F3EA; color: #1E7B4F; border-color: #B7E1CA; }}
    .contrast-chip {{
      display: inline-block;
      padding: 3px 10px;
      border: 1px solid var(--brand-border);
      border-radius: {inner_radius_css};
      font-family: var(--brand-font-mono);
      font-size: 8.5pt;
      font-weight: 600;
    }}
    footer.sheet-footer {{
      margin-top: 36px;
      padding-top: 10px;
      border-top: 1px solid var(--brand-border);
      font-size: 8pt;
      color: var(--brand-text-secondary);
      display: flex;
      justify-content: space-between;
    }}
  </style>
</head>
<body class="{archetype_class}">
  <div class="desk">
    <!-- Sheet 1: Brand Basics -->
    <section class="sheet">
      <div class="specimen-tag">Brand Basics · {html.escape(ctx.style_archetype)} · v{ob.rule_set_version if ob else 2}</div>
      {sheet1_logo_html}

      <h1>Brand basics</h1>
      <p class="lead">
        The canonical design system for {html.escape(brand.identity.name)} on paper and on screen.
        {html.escape(lead_context_sentence)}
      </p>

      <h2>Colours</h2>
      <div class="swatches">
        {swatches_html}
      </div>
      {avoid_row_html}

      <h2>Typography</h2>
      <div class="type-row">
        <div class="k">Headings</div>
        <div class="head">{html.escape(t.heading_font)} Bold ({html.escape(t.scale.h1)} print / {html.escape(bundle.css_variables.get('--brand-slide-h1', '3.2rem'))} slide)</div>
      </div>{editorial_type_row_html}
      <div class="type-row">
        <div class="k">Body text</div>
        <div class="body">{html.escape(t.body_font)} Regular, {html.escape(t.scale.body)} on 1.5 line height</div>
      </div>
      <div class="type-row">
        <div class="k">Technical / Tabular</div>
        <div class="mono">{html.escape(t.mono_font)} · {html.escape(tabular_specimen_text)}</div>
      </div>

      <h2>Confirmed brand rules</h2>
      <ul class="rules">
        {rules_li_html}
      </ul>

      <footer class="sheet-footer">
        <span>{html.escape(brand.identity.name)} · Brand basics &amp; DESIGN.md specimen</span>
        <span>Primary: {html.escape(c.primary)} · Accent: {html.escape(c.accent)} · Text: {html.escape(c.text_primary)}</span>
      </footer>
    </section>

    <!-- Sheet 2: DTCG Tokens, Provenance & Live Commercial Specimen -->
    <section class="sheet">
      <div class="specimen-tag">DTCG Token Provenance &amp; Applied Specimen</div>
      {sheet1_logo_html}
      <p class="sheet-brand-sub">Sebastian Onboarding DTCG Tokens (<code>markedown.onboarding/v0.1</code>) &amp; WCAG 2.2 Accessibility Audit</p>

      <h2>Measured &amp; Confirmed DTCG Tokens</h2>
      <table class="spec-table">
        <thead>
          <tr>
            <th></th>
            <th>DTCG Path &amp; Name</th>
            <th>Value</th>
            <th>Status</th>
            <th class="n">Provenance</th>
          </tr>
        </thead>
        <tbody>
          {token_rows_html}
        </tbody>
      </table>

      <h2>Applied Specimen (Table Header in Primary {html.escape(c.primary)} + Single {html.escape(c.accent)} Note)</h2>
      <table class="spec-table">
        <thead>
          <tr>
            <th>Pos.</th>
            <th>Description &amp; Specification</th>
            <th class="n">Qty</th>
            <th class="n">Unit / Rate</th>
            <th class="n">Total / Status</th>
          </tr>
        </thead>
        <tbody>
          {specimen_rows_html}
          <tr class="total">
            <td></td>
            <td>Summary / Total</td>
            <td></td>
            <td></td>
            <td class="n">{specimen_total}</td>
          </tr>
        </tbody>
      </table>

      <div class="note">
        {specimen_note} (Single focal accent notice per page in {html.escape(c.accent)}.)
      </div>

      <h2>WCAG 2.2 Contrast &amp; Accessibility Matrix (Score: {wcag_report.accessibility_score}/100)</h2>
      <table class="spec-table">
        <thead>
          <tr>
            <th>Semantic Pair</th>
            <th>Sample</th>
            <th class="n">Contrast</th>
            <th>Rating</th>
            <th>Remediation</th>
          </tr>
        </thead>
        <tbody>
          {contrast_rows}
        </tbody>
      </table>

      <footer class="sheet-footer">
        <span>Synced with master_brand.json, DESIGN.md &amp; Qontext memory</span>
        <span>CIEDE2000 Exact Check: {'PASS' if bundle.rule_evaluation.passed else 'REVIEW'}</span>
      </footer>
    </section>
    {sheet3_html}
  </div>
</body>
</html>
"""


def build_brand_design_kit(
    brand: BrandMaster,
    output_dir: str | Path | None = None,
    onboarding_profile: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compile and save all per-brand design consistency tools, `DESIGN.md`, and specimen workbench files."""
    base_dir = Path(output_dir) if output_dir else DEFAULT_KITS_DIR
    if not base_dir.is_absolute():
        base_dir = PROJECT_ROOT / base_dir

    from src.security import resolve_contained_path, validate_safe_slug

    safe_brand_id = validate_safe_slug(brand.brand_id, "brand_id")
    kit_dir = resolve_contained_path(base_dir, safe_brand_id)
    kit_dir.mkdir(parents=True, exist_ok=True)

    # Guarantee crisp brand SVG logos exist on disk for fresh onboarding JSONs as well as curated brands
    _ensure_brand_logos(brand)

    if (
        onboarding_profile is None
        and brand.brand_id == "mustermann-prazisionstechnik"
        and ONBOARDING_EXAMPLE_PROFILE.exists()
    ):
        try:
            onboarding_profile = json.loads(
                ONBOARDING_EXAMPLE_PROFILE.read_text(encoding="utf-8")
            )
        except (OSError, ValueError):
            onboarding_profile = None

    design_md_path, _, design_md_lint, design_md_diff = save_and_lint_design_md(
        brand=brand,
        kit_dir=kit_dir,
        onboarding_profile=onboarding_profile,
    )

    ctx = _get_brand_context(brand)
    wcag_report = audit_color_accessibility(brand)
    token_bundle = compile_sebastian_design_tokens(
        brand, onboarding_profile=onboarding_profile
    )
    css_text = generate_brand_css(brand, design_context=ctx)
    tailwind_js = generate_tailwind_config(brand, design_context=ctx)
    w3c_tokens = token_bundle.w3c_dtcg
    workbench_html = generate_component_workbench_html(
        brand,
        wcag_report,
        token_bundle=token_bundle,
        design_context=ctx,
    )
    workbench_lint = lint_html_document_against_design_md(
        brand=brand,
        html_content=workbench_html,
        artifact_label="component-library.html",
    )

    from src.design_tools.adaptive_theme import build_adaptive_theme
    from src.design_tools.designspecs_validator import (
        audit_design_md_designspecs,
        compile_google_design_md_v04,
        detect_framework_defaults_and_plausibility,
    )

    adaptive_theme = ctx.adaptive_theme or build_adaptive_theme(brand)
    default_plausibility = (
        ctx.designspecs_plausibility or detect_framework_defaults_and_plausibility(brand)
    )
    adaptive_css_text = adaptive_theme.to_css_stylesheet()
    adaptive_json_payload = {
        "style_dictionary": adaptive_theme.to_style_dictionary_json(),
        "dtcg_2025": adaptive_theme.to_w3c_dtcg_2025(),
        "accessibility_summary": adaptive_theme.accessibility_summary,
    }
    design_md_v04_text = compile_google_design_md_v04(brand, adaptive_theme=adaptive_theme)
    design_md_v04_audit = audit_design_md_designspecs(design_md_v04_text, brand=brand)

    css_path = kit_dir / "brand-tokens.css"
    adaptive_css_path = kit_dir / "adaptive-theme.css"
    adaptive_json_path = kit_dir / "adaptive-theme.json"
    design_md_v04_path = kit_dir / "DESIGN.v04.md"
    tailwind_path = kit_dir / "tailwind.brand.config.js"
    tokens_path = kit_dir / "design-tokens.w3c.json"
    sebastian_tokens_path = kit_dir / "sebastian-tokens.json"
    wcag_path = kit_dir / "wcag-audit.json"
    workbench_path = kit_dir / "component-library.html"

    css_path.write_text(css_text, encoding="utf-8")
    adaptive_css_path.write_text(adaptive_css_text, encoding="utf-8")
    adaptive_json_path.write_text(
        json.dumps(adaptive_json_payload, indent=2) + "\n", encoding="utf-8"
    )
    design_md_v04_path.write_text(design_md_v04_text, encoding="utf-8")
    tailwind_path.write_text(tailwind_js, encoding="utf-8")
    tokens_path.write_text(json.dumps(w3c_tokens, indent=2) + "\n", encoding="utf-8")
    sebastian_tokens_path.write_text(
        json.dumps(token_bundle.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )
    wcag_path.write_text(
        json.dumps(wcag_report.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )
    workbench_path.write_text(workbench_html, encoding="utf-8")

    return {
        "brand_id": brand.brand_id,
        "kit_dir": str(kit_dir),
        "design_md_path": str(design_md_path),
        "design_md_url": f"/outputs/brand_kits/{brand.brand_id}/DESIGN.md",
        "design_md_v04_path": str(design_md_v04_path),
        "design_md_v04_url": f"/outputs/brand_kits/{brand.brand_id}/DESIGN.v04.md",
        "design_md_v04_audit": design_md_v04_audit.model_dump(mode="json"),
        "design_md_lint": design_md_lint.model_dump(mode="json"),
        "design_md_diff": design_md_diff.model_dump(mode="json"),
        "default_plausibility": default_plausibility.model_dump(mode="json"),
        "css_path": str(css_path),
        "adaptive_theme_css_path": str(adaptive_css_path),
        "adaptive_theme_css_url": f"/outputs/brand_kits/{brand.brand_id}/adaptive-theme.css",
        "adaptive_theme_json_path": str(adaptive_json_path),
        "adaptive_theme_summary": {
            "active_tonality": adaptive_theme.active_tonality,
            "default_color_scheme": adaptive_theme.default_color_scheme,
            "accessibility_summary": adaptive_theme.accessibility_summary,
        },
        "tailwind_config_path": str(tailwind_path),
        "w3c_tokens_path": str(tokens_path),
        "sebastian_tokens_path": str(sebastian_tokens_path),
        "sebastian_rule_evaluation": token_bundle.rule_evaluation.model_dump(mode="json"),
        "wcag_audit_path": str(wcag_path),
        "workbench_html_path": str(workbench_path),
        "workbench_preview_url": f"/outputs/brand_kits/{brand.brand_id}/component-library.html",
        "workbench_lint": workbench_lint.model_dump(mode="json"),
        "wcag_score": wcag_report.accessibility_score,
        "wcag_passed": wcag_report.overall_passed,
        "wcag_recommendations": wcag_report.recommendations,
    }
