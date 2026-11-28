"""Per-Brand Design System & Specimen Workbench Generator (`src/design_tools/kit_builder.py`).

Builds a complete, portable set of design consistency artifacts for ANY brand loaded from `master_brand.json`
(`outputs/brand_kits/<brand_id>/`), styled in a restrained, print-authentic Swiss editorial aesthetic
(modeled directly on Sebastian's `onboarding/data/examples/example-document.html` and `onboarding/src/app/globals.css`
with zero dark-mode AI-slop gradients, glowing cards, or rounded pill clichés):
1. `brand-tokens.css` — Production CSS custom properties (`--brand-*` and `--token-*`) + clean specimen utility classes
2. `tailwind.brand.config.js` — Drop-in Tailwind CSS theme configuration mapped to the brand's exact tokens
3. `design-tokens.w3c.json` — W3C Design Tokens format (`$value`, `$type`, `$extensions.markedown`)
4. `sebastian-tokens.json` — Full compiled DTCG token bundle with OKLCH math, `score_breakdown`, and `check_spec` rules
5. `wcag-audit.json` — WCAG 2.1/2.2 contrast & accessibility report across all semantic color pairs
6. `component-library.html` — Paper-first Brand Basics & Specimen Sheet (matching `example-document.html`)
"""

from __future__ import annotations

import base64
import html
import json
import os
from pathlib import Path
from typing import Any

from src.design_tools.consistency_tools import (
    WCAGAuditReport,
    audit_color_accessibility,
)
from src.design_tools.design_md import save_and_lint_design_md
from src.design_tools.sebastian_tokens import (
    CompiledDesignTokenBundle,
    compile_sebastian_design_tokens,
)
from src.models.brand import BrandMaster

PROJECT_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = PROJECT_ROOT.parent
DEFAULT_KITS_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "brand_kits"
ONBOARDING_EXAMPLE_PROFILE = (
    REPO_ROOT / "onboarding" / "data" / "examples" / "example-output.json"
)


def generate_brand_css(brand: BrandMaster) -> str:
    """Generate a complete `brand-tokens.css` stylesheet with `--brand-*` and Sebastian `--token-*` DTCG custom properties.

    Uses flat, honest color fields, crisp hairline rules (`--brand-border`), and disciplined accent rationing
    (no neon gradients, no pill badges, no heavy drop shadows).
    """
    bundle = compile_sebastian_design_tokens(brand)
    vars_lines = "\n  ".join(f"{k}: {v};" for k, v in bundle.css_variables.items())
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
  background-color: var(--brand-primary);
  color: var(--brand-background);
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
  color: var(--brand-primary);
  letter-spacing: -0.015em;
}}

.brand-heading-h2 {{
  font-family: var(--brand-font-heading);
  font-size: var(--brand-scale-h2);
  font-weight: 700;
  line-height: 1.2;
  color: var(--brand-text-primary);
}}

.brand-card {{
  background-color: var(--brand-background);
  color: var(--brand-text-primary);
  border-radius: var(--brand-border-radius);
  border: 1px solid var(--token-color-border, #D5DAE0);
  border-top: 2.5px solid var(--brand-primary);
  padding: 20px 22px;
}}

/* Single focal callout per page/slide — matches Mustermann's '.note' rule */
.brand-note-accent {{
  background-color: var(--brand-accent);
  color: var(--brand-text-primary);
  padding: 12px 16px;
  font-family: var(--brand-font-body);
  font-size: 0.95rem;
  border-radius: var(--brand-border-radius);
}}

.brand-btn-primary {{
  background-color: var(--brand-primary);
  color: var(--brand-background);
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


def generate_tailwind_config(brand: BrandMaster) -> str:
    """Generate a drop-in `tailwind.brand.config.js` mapped to `BrandMaster` tokens."""
    c = brand.visuals.colors
    t = brand.visuals.typography
    r = brand.visuals.layout_preferences.border_radius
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
          textPrimary: "{c.text_primary}",
          textSecondary: "{c.text_secondary}",
        }},
      }},
      fontFamily: {{
        heading: ["{t.heading_font}", "system-ui", "sans-serif"],
        body: ["{t.body_font}", "Georgia", "serif"],
        mono: ["{t.mono_font}", "monospace"],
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
) -> str:
    """Render an authentic, paper-first Brand Basics & Specimen Sheet (`component-library.html`).

    Modeled directly on Sebastian's `onboarding/data/examples/example-document.html` and `onboarding/src/app/globals.css`:
    - Uses warm paper desk framing (`#F3F0E8`) around crisp `#FFFFFF` (`var(--brand-background)`) specimen sheets
    - Displays the brand's actual geometric square logo mark (`var(--brand-primary)`), flat bordered color chips,
      two-column typography specimen rows (`.type-row`), confirmed rules, CIEDE2000 ΔE00 audit, and a live
      specimen table with a single Amber (`.note`) callout.
    """
    bundle = token_bundle or compile_sebastian_design_tokens(brand)
    css_content = generate_brand_css(brand)
    c = brand.visuals.colors
    t = brand.visuals.typography
    ob = brand.onboarding

    # Build colour swatch cards matching `example-document.html` (.swatches > .swatch > .chip + .label + .hex)
    color_tokens = [
        tok for tok in bundle.tokens if tok.type == "color" and tok.status != "accident"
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

    # Rejected / avoid tokens notice
    avoid_colors = list(ob.avoid.colors) if ob else []
    avoid_fonts = list(ob.avoid.fonts) if ob else []
    accidents = bundle.accident_tokens_isolated
    avoid_row_html = ""
    if avoid_colors or avoid_fonts or accidents:
        parts: list[str] = []
        if avoid_colors:
            parts.append(f"Rejected colour(s): {', '.join(f'<code>{html.escape(x)}</code>' for x in avoid_colors)}")
        if avoid_fonts:
            parts.append(f"Rejected font(s): {', '.join(f'<code>{html.escape(x)}</code>' for x in avoid_fonts)}")
        if accidents:
            parts.append(f"Stray accident colour(s) ignored: {', '.join(f'<code>{html.escape(x)}</code>' for x in accidents)}")
        avoid_row_html = f'<div class="avoid-strip"><strong>Negative Constraints (Never Used):</strong> {" · ".join(parts)}</div>'

    # Rules list matching Page 1 of `example-document.html`
    all_rules = list(brand.learned_preferences.presentation_rules)
    if not all_rules:
        all_rules = [r.statement for r in bundle.rules]
    rules_li_html = "\n".join(f"<li>{html.escape(r)}</li>" for r in all_rules)

    # DTCG Token & Evidence table matching Sebastian's `ResultCard` in `onboarding/src/components/cards.tsx`
    token_rows_html = "\n".join(
        f"""
        <tr>
          <td class="tok-sample">
            {f'<span class="dot" style="background:{html.escape(tok.value)};"></span>' if tok.type == 'color' else f'<span class="aa" style="font-family:&quot;{html.escape(tok.value)}&quot;, sans-serif;">Aa</span>'}
          </td>
          <td><code>{html.escape(tok.path)}</code> {f'<span class="tok-name">{html.escape(tok.name)}</span>' if tok.name else ''}</td>
          <td class="tok-val">{html.escape(tok.value)}</td>
          <td><span class="status-pill status-{html.escape(tok.status)}">{html.escape(tok.status)}</span></td>
          <td class="tok-src">{'declared · ' if tok.declared else ''}{len(tok.evidence)} evidence · {int(round(tok.confidence * 100))}% conf.</td>
        </tr>
        """.strip()
        for tok in bundle.tokens
    )

    # WCAG Contrast rows
    contrast_rows = "\n".join(
        f"""
        <tr>
          <td>{html.escape(p.pair_name)}</td>
          <td>
            <span class="contrast-chip" style="background:{p.background_hex};color:{p.foreground_hex};">
              Aa {p.foreground_hex} on {p.background_hex}
            </span>
          </td>
          <td class="n"><strong>{p.contrast_ratio}:1</strong></td>
          <td><span class="status-pill status-{'confirmed' if p.rating in ('AAA', 'AA') else 'derived'}">{p.rating}</span></td>
          <td>{f'<code>{p.suggested_foreground_hex}</code>' if p.suggested_foreground_hex else 'Optimal'}</td>
        </tr>
        """.strip()
        for p in wcag_report.pairs
    )

    system_fonts = {
        "helvetica",
        "helvetica neue",
        "arial",
        "georgia",
        "times new roman",
        "courier new",
    }
    font_families = [
        f"family={f.replace(' ', '+')}:wght@400;600;700"
        for f in (t.heading_font, t.body_font, t.mono_font)
        if f.strip().lower() not in system_fonts
    ]
    fonts_link_tag = (
        f'<link href="https://fonts.googleapis.com/css2?{"&".join(font_families)}&display=swap" rel="stylesheet" />'
        if font_families
        else ""
    )

    subtitle = brand.identity.tagline or brand.identity.mission or "Brand design system and token specimen"
    sector_crumb = ""
    if ob and ob.sector and ob.sector.category:
        sector_crumb = f"{ob.sector.sector} › {ob.sector.family} › {ob.sector.category}"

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

    def _resolve_asset_file(ref: str | None) -> Path | None:
        if not ref:
            return None
        cleaned = ref.strip()
        if cleaned.startswith("/outputs/"):
            p = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / cleaned[len("/outputs/") :]
            return p if p.exists() else None
        if cleaned.startswith("outputs/"):
            p = PROJECT_ROOT / cleaned
            return p if p.exists() else None
        return None

    def _embed_asset_markup(ref: str | None, alt: str, css_class: str = "gallery-img") -> str:
        f = _resolve_asset_file(ref)
        if not f:
            return ""
        suf = f.suffix.lower()
        if suf == ".svg":
            return f'<div class="{css_class} svg-embed">{f.read_text(encoding="utf-8").strip()}</div>'
        if suf in {".png", ".jpg", ".jpeg", ".webp"}:
            mime = "image/png" if suf == ".png" else ("image/webp" if suf == ".webp" else "image/jpeg")
            b64 = base64.b64encode(f.read_bytes()).decode("ascii")
            return f'<img class="{css_class}" src="data:{mime};base64,{b64}" alt="{html.escape(alt)}" />'
        return ""

    # Sheet header logo lockup: embed real SVG logo if available, otherwise crisp square mark
    header_logo_svg = _resolve_asset_file(brand.visuals.assets.logo_light)
    if header_logo_svg and header_logo_svg.suffix.lower() == ".svg":
        sheet1_logo_html = f'<div class="logo logo-svg">{header_logo_svg.read_text(encoding="utf-8").strip()}</div>'
    else:
        sheet1_logo_html = f"""<div class="logo">
        <div class="mark"></div>
        <div class="name">
          {html.escape(brand.identity.name)}
          <small>{html.escape(subtitle)}{f' · {html.escape(sector_crumb)}' if sector_crumb else ''}</small>
        </div>
      </div>"""

    # Sheet 3: Logo System, Print Color Codes (CMYK/Pantone/RAL), and Brand Photography & Backgrounds Gallery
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
        markup = _embed_asset_markup(bg_item.url, bg_item.alt_text or bg_item.title, css_class="gallery-media")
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

    print_swatch_rows = ""
    if brand.visuals.color_system and brand.visuals.color_system.swatches:
        print_swatch_rows = "\n".join(
            f"""
            <tr>
              <td class="tok-sample"><span class="dot" style="background:{html.escape(sw.hex)};"></span></td>
              <td><strong>{html.escape(sw.name)}</strong> <code>{html.escape(sw.token_path)}</code></td>
              <td class="tok-val">{html.escape(sw.hex)}</td>
              <td class="tok-val">{html.escape(sw.cmyk or '—')}</td>
              <td>{html.escape(' / '.join(filter(None, [sw.pantone, sw.ral])) or '—')}</td>
              <td class="n">{html.escape(sw.usage_ratio_target or '—')}</td>
            </tr>
            """.strip()
            for sw in brand.visuals.color_system.swatches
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
              <thead><tr><th></th><th>Swatch &amp; Token</th><th>Hex</th><th>CMYK</th><th>Pantone / RAL</th><th class="n">Target Share</th></tr></thead>
              <tbody>{print_swatch_rows}</tbody>
            </table>"""
            if print_swatch_rows
            else ""
        )
        gallery_section = (
            f'<h2>Brand Photography, Background Imagery &amp; Technical Diagrams</h2><div class="gallery-grid">{"".join(gallery_cards)}</div>'
            if gallery_cards
            else ""
        )
        sheet3_html = f"""
    <!-- Sheet 3: Logo System, Cross-Medium Print Codes & Curated Visual Asset Library -->
    <section class="sheet">
      <div class="specimen-tag">Visual Assets · Logos, Print Codes &amp; Photography</div>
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
      background: #F3F0E8;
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
    /* Authentic A4-inspired Paper Sheet matching Mustermann's example-document.html */
    .sheet {{
      background: var(--brand-background);
      color: var(--brand-text-primary);
      padding: 56px 64px 48px;
      position: relative;
      border: 1px solid #D5DAE0;
      box-shadow: 0 12px 32px rgba(22, 23, 26, 0.08);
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
    .logo {{
      display: flex;
      align-items: center;
      gap: 14px;
    }}
    .logo.logo-svg svg {{
      height: 48px;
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
      border: 1px solid #D5DAE0;
      background: var(--brand-background);
    }}
    .logo-stage {{
      height: 112px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      border-bottom: 1px solid #D5DAE0;
    }}
    .logo-stage-light {{ background: var(--brand-background); }}
    .logo-stage-dark {{ background: var(--brand-primary); }}
    .logo-preview svg {{ max-height: 76px; max-width: 100%; width: auto; height: auto; display: block; }}
    .gallery-grid {{
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 18px;
      margin-top: 10px;
    }}
    .gallery-frame {{
      height: 210px;
      background: var(--brand-surface);
      border-bottom: 1px solid #D5DAE0;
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
      color: var(--brand-primary);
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
    .swatches {{
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
      gap: 16px;
      margin-top: 8px;
    }}
    .swatch .chip {{
      height: 84px;
      border: 1px solid #D5DAE0;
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
      background: #FBF9F3;
      border: 1px solid #E3DED2;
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
      border-bottom: 1px solid #D5DAE0;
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
    .type-row .body {{
      font-family: var(--brand-font-body);
      font-size: 11pt;
      color: var(--brand-text-primary);
    }}
    .type-row .mono {{
      font-family: var(--brand-font-mono);
      font-size: 10pt;
      color: var(--brand-text-primary);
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
      color: #FFFFFF;
      background: var(--brand-primary);
      padding: 8px 10px;
    }}
    table.spec-table td {{
      padding: 8px 10px;
      border-bottom: 1px solid #D5DAE0;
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
      color: var(--brand-text-primary);
      padding: 11px 15px;
      margin-top: 20px;
      font-size: 9.5pt;
    }}
    .tok-sample {{ width: 36px; }}
    .dot {{
      display: inline-block;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      border: 1px solid rgba(0, 0, 0, 0.15);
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
      background: #EFEBE0;
      color: var(--brand-text-primary);
    }}
    .status-confirmed {{ background: #E2F3EA; color: #1E7B4F; }}
    .contrast-chip {{
      display: inline-block;
      padding: 3px 10px;
      border: 1px solid #D5DAE0;
      font-family: var(--brand-font-mono);
      font-size: 8.5pt;
      font-weight: 600;
    }}
    footer.sheet-footer {{
      margin-top: 36px;
      padding-top: 10px;
      border-top: 1px solid #D5DAE0;
      font-size: 8pt;
      color: var(--brand-text-secondary);
      display: flex;
      justify-content: space-between;
    }}
  </style>
</head>
<body>
  <div class="desk">
    <!-- Sheet 1: Brand Basics (Matches Page 1 of Mustermann Specimen) -->
    <section class="sheet">
      <div class="specimen-tag">Brand Basics · Rule Set v{ob.rule_set_version if ob else 2}</div>
      {sheet1_logo_html}

      <h1>Brand basics</h1>
      <p class="lead">
        The canonical design system for {html.escape(brand.identity.name)} on paper and on screen.
        Compiled from measured PDF tokens and owner decisions for offers, datasheets, delivery notes, and presentation slides.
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
      </div>
      <div class="type-row">
        <div class="k">Body text</div>
        <div class="body">{html.escape(t.body_font)} Regular, {html.escape(t.scale.body)} on 1.5 line height</div>
      </div>
      <div class="type-row">
        <div class="k">Technical / Tabular</div>
        <div class="mono">{html.escape(t.mono_font)} · Ø 28.00 mm ± 0.01 mm · tabular-nums</div>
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

    <!-- Sheet 2: DTCG Tokens, Provenance & Live Commercial Specimen (Matches Page 2 of Specimen) -->
    <section class="sheet">
      <div class="specimen-tag">DTCG Token Provenance &amp; Applied Specimen</div>
      <div class="logo">
        <div class="mark"></div>
        <div class="name">
          {html.escape(brand.identity.name)}
          <small>Sebastian Onboarding DTCG Tokens (`markedown.onboarding/v0.1`) &amp; WCAG 2.2 Audit</small>
        </div>
      </div>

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

      <h2>Applied Specimen (Table Header in Primary `{html.escape(c.primary)}` + Single `{html.escape(c.accent)}` Note)</h2>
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

    kit_dir = base_dir / brand.brand_id
    kit_dir.mkdir(parents=True, exist_ok=True)

    if (
        onboarding_profile is None
        and brand.brand_id == "mustermann-prazisionstechnik"
        and ONBOARDING_EXAMPLE_PROFILE.exists()
    ):
        try:
            onboarding_profile = json.loads(
                ONBOARDING_EXAMPLE_PROFILE.read_text(encoding="utf-8")
            )
        except Exception:
            onboarding_profile = None

    design_md_path, _, design_md_lint, design_md_diff = save_and_lint_design_md(
        brand=brand,
        kit_dir=kit_dir,
        onboarding_profile=onboarding_profile,
    )

    wcag_report = audit_color_accessibility(brand)
    token_bundle = compile_sebastian_design_tokens(
        brand, onboarding_profile=onboarding_profile
    )
    css_text = generate_brand_css(brand)
    tailwind_js = generate_tailwind_config(brand)
    w3c_tokens = token_bundle.w3c_dtcg
    workbench_html = generate_component_workbench_html(
        brand, wcag_report, token_bundle=token_bundle
    )

    css_path = kit_dir / "brand-tokens.css"
    tailwind_path = kit_dir / "tailwind.brand.config.js"
    tokens_path = kit_dir / "design-tokens.w3c.json"
    sebastian_tokens_path = kit_dir / "sebastian-tokens.json"
    wcag_path = kit_dir / "wcag-audit.json"
    workbench_path = kit_dir / "component-library.html"

    css_path.write_text(css_text, encoding="utf-8")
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
        "design_md_lint": design_md_lint.model_dump(mode="json"),
        "design_md_diff": design_md_diff.model_dump(mode="json"),
        "css_path": str(css_path),
        "tailwind_config_path": str(tailwind_path),
        "w3c_tokens_path": str(tokens_path),
        "sebastian_tokens_path": str(sebastian_tokens_path),
        "sebastian_rule_evaluation": token_bundle.rule_evaluation.model_dump(mode="json"),
        "wcag_audit_path": str(wcag_path),
        "workbench_html_path": str(workbench_path),
        "workbench_preview_url": f"/outputs/brand_kits/{brand.brand_id}/component-library.html",
        "wcag_score": wcag_report.accessibility_score,
        "wcag_passed": wcag_report.overall_passed,
        "wcag_recommendations": wcag_report.recommendations,
    }
