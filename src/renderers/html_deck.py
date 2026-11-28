"""Self-contained Swiss Editorial & Specimen HTML Presentation Renderer (`src/renderers/html_deck.py`).

Compiles any `SlideDeck` AST + `BrandMaster` (`master_brand.json` / `DESIGN.md` tokens) into:
1. A responsive, keyboard-navigable 16:9 presentation styled in an authentic, paper-first
   Swiss editorial & technical specimen aesthetic (modeled directly on Sebastian's
   `onboarding/data/examples/example-document.html` and `onboarding/src/app/globals.css`).
2. Strictly eliminates "AI slop" tropes across every brand loaded from JSON:
   - Zero neon/mesh gradients, zero glowing dark-mode SaaS cards, zero `999px` pill badges
   - Uses the brand's actual `var(--brand-background)` paper canvas, `var(--brand-primary)`
     headings, logo mark, and table headers, `var(--brand-text-primary)` body copy, and
     crisp `1px solid #D5DAE0` hairline dividers
   - Strictly rations `var(--brand-accent)` to **at most one** focal notice/action box per slide
     (honoring Mustermann's rule: "Amber marks one thing per page: a deadline, a warning or a price change").
"""

from __future__ import annotations

import base64
import html
import json
import os
from pathlib import Path

from src.models.brand import BrandMaster
from src.models.presentation import Slide, SlideDeck

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs")

SYSTEM_FONTS = {
    "helvetica",
    "helvetica neue",
    "arial",
    "georgia",
    "times new roman",
    "times",
    "courier new",
    "courier",
    "verdana",
    "tahoma",
    "trebuchet ms",
    "system-ui",
    "sans-serif",
    "serif",
    "monospace",
}


def _esc(text: str | None) -> str:
    return html.escape(text or "")


def _build_google_fonts_link(brand: BrandMaster) -> str:
    """Build a Google Fonts `<link>` tag only for non-system web fonts (prevents 400 errors for Helvetica Neue / Georgia)."""
    t = brand.visuals.typography
    families: list[str] = []
    for font_name, weights in (
        (t.heading_font, "wght@600;700"),
        (t.body_font, "wght@400;500;600"),
        (t.mono_font, "wght@400;600"),
    ):
        clean_name = font_name.strip()
        if clean_name and clean_name.lower() not in SYSTEM_FONTS:
            encoded = clean_name.replace(" ", "+")
            spec = f"family={encoded}:{weights}"
            if spec not in families:
                families.append(spec)
    if not families:
        return ""
    joined = "&".join(families)
    return (
        '    <link rel="preconnect" href="https://fonts.googleapis.com" />\n'
        '    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />\n'
        f'    <link href="https://fonts.googleapis.com/css2?{joined}&display=swap" rel="stylesheet" />'
    )


def _resolve_visual_markup(slide: Slide, brand: BrandMaster) -> str:
    """Resolve `slide.image_url` to an inline SVG or data URI on clean paper framing."""
    img_ref = (slide.image_url or "").strip()
    candidate_path: Path | None = None

    if img_ref:
        if img_ref.startswith("/outputs/"):
            candidate_path = DEFAULT_OUTPUT_DIR / img_ref[len("/outputs/") :]
        elif img_ref.startswith("outputs/"):
            candidate_path = PROJECT_ROOT / img_ref
        else:
            p = Path(img_ref)
            if p.is_absolute():
                candidate_path = p

    if candidate_path and candidate_path.exists():
        suffix = candidate_path.suffix.lower()
        if suffix == ".svg":
            svg_raw = candidate_path.read_text(encoding="utf-8").strip()
            return f"""
            <figure class="visual-frame">
                <div class="svg-canvas">{svg_raw}</div>
            </figure>
            """.strip()
        if suffix in {".png", ".jpg", ".jpeg", ".webp"}:
            mime = "image/png" if suffix == ".png" else "image/jpeg"
            b64 = base64.b64encode(candidate_path.read_bytes()).decode("ascii")
            return f"""
            <figure class="visual-frame">
                <img src="data:{mime};base64,{b64}" alt="{_esc(slide.headline)}" class="slide-image" />
            </figure>
            """.strip()

    if img_ref and not img_ref.startswith(("/Users/", "/home/", "/var/", "/tmp/")):
        return f"""
        <figure class="visual-frame">
            <img src="{_esc(img_ref)}" alt="{_esc(slide.headline)}" class="slide-image" />
        </figure>
        """.strip()

    prompt_preview = slide.visual_prompt or f"{brand.identity.name} technical specification"
    return f"""
    <figure class="visual-frame visual-placeholder">
        <div class="kicker-label">Technical Drawing / Visual Specification</div>
        <p class="visual-prompt-text">{_esc(prompt_preview)}</p>
    </figure>
    """.strip()


def _render_bullets(items: list[str]) -> str:
    """Render clean Swiss editorial specification rows (`border-bottom: 1px solid #D5DAE0`) instead of neon bullet dots."""
    if not items:
        return ""
    lis = "\n".join(
        f'<li><span class="row-index">{idx:02d}</span><span class="row-copy">{_esc(item)}</span></li>'
        for idx, item in enumerate(items, start=1)
    )
    return f'<ul class="slide-bullets">\n{lis}\n</ul>'


def _render_cards(slide: Slide) -> str:
    """Render structured hairline-divided Swiss grid columns (`.brand-card`) without drop-shadows or Amber border clutter."""
    if not slide.cards:
        return _render_bullets(slide.body_blocks)
    cards_html: list[str] = []
    for card in slide.cards:
        metric_badge = (
            f'<div class="card-metric">{_esc(card.metric)}</div>' if card.metric else ""
        )
        cards_html.append(
            f"""
            <div class="brand-card">
                {metric_badge}
                <h3 class="card-title">{_esc(card.title)}</h3>
                <p class="card-body">{_esc(card.body)}</p>
            </div>
            """.strip()
        )
    summary_note = ""
    if slide.body_blocks:
        # Single clean summary line below the 3 columns
        joined_summary = " · ".join(_esc(b) for b in slide.body_blocks[:3])
        summary_note = f'<div class="grid-summary-line">{joined_summary}</div>'
    return (
        f'<div class="card-grid cols-{min(len(slide.cards), 3)}">'
        + "\n".join(cards_html)
        + "</div>"
        + summary_note
    )


def _render_slide_inner(slide: Slide, brand: BrandMaster, index: int, total: int) -> str:
    layout = slide.layout_type
    headline = _esc(slide.headline)
    subheadline = (
        f'<p class="slide-subheadline">{_esc(slide.subheadline)}</p>'
        if slide.subheadline
        else ""
    )

    if layout == "hero_title":
        # Single focal Amber (.note) box at the bottom of the cover slide if CTA is present
        cta_note = (
            f'<div class="note-callout"><strong>{_esc(slide.cta_label)}:</strong> {_esc(slide.subheadline or brand.identity.tagline)}</div>'
            if slide.cta_label
            else ""
        )
        if slide.image_url or slide.visual_prompt:
            return f"""
            <div class="layout-hero-split">
                <div class="hero-left">
                    <div class="kicker-label">01 · Overview &amp; Specifications</div>
                    <h1 class="hero-headline">{headline}</h1>
                    {subheadline}
                    {_render_bullets(slide.body_blocks)}
                    {cta_note}
                </div>
                <div class="hero-right">
                    {_resolve_visual_markup(slide, brand)}
                </div>
            </div>
            """
        return f"""
        <div class="layout-hero-title">
            <div class="kicker-label">01 · Overview &amp; Specifications</div>
            <h1 class="hero-headline">{headline}</h1>
            {subheadline}
            {_render_bullets(slide.body_blocks)}
            {cta_note}
        </div>
        """

    if layout == "problem_statement":
        return f"""
        <div class="layout-problem-statement">
            <div class="kicker-label">0{index} · Operational Requirements</div>
            <h2 class="slide-headline">{headline}</h2>
            {subheadline}
            {_render_cards(slide)}
        </div>
        """

    if layout == "split_feature":
        return f"""
        <div class="layout-split-feature">
            <div class="split-left">
                <div class="kicker-label">0{index} · Technical Capabilities &amp; Tolerances</div>
                <h2 class="slide-headline">{headline}</h2>
                {subheadline}
                {_render_bullets(slide.body_blocks)}
            </div>
            <div class="split-right">
                {_resolve_visual_markup(slide, brand)}
            </div>
        </div>
        """

    if layout == "three_column_grid":
        return f"""
        <div class="layout-three-column-grid">
            <div class="kicker-label">0{index} · Quality Assurance &amp; Delivery Standards</div>
            <h2 class="slide-headline">{headline}</h2>
            {subheadline}
            {_render_cards(slide)}
        </div>
        """

    if layout == "quote_spotlight":
        clean_quote = _esc(slide.headline.strip().strip("“”\"'"))
        author = _esc(slide.quote_author or brand.identity.name)
        role = _esc(slide.quote_role or brand.identity.target_audience)
        return f"""
        <div class="layout-quote-spotlight">
            <div class="kicker-label">0{index} · Production Reference</div>
            <blockquote class="quote-headline">“{clean_quote}”</blockquote>
            {subheadline}
            {_render_bullets(slide.body_blocks)}
            <div class="quote-attribution">
                <strong>{author}</strong>
                <span>{role}</span>
            </div>
        </div>
        """

    if layout == "comparison_table":
        rows_html: list[str] = []
        for row_idx, row in enumerate(slide.comparison_rows, start=1):
            rows_html.append(
                f"""
                <tr>
                    <td class="col-pos">{row_idx}</td>
                    <td class="col-dim">{_esc(row.dimension)}</td>
                    <td class="col-brand">{_esc(row.brand_value)}</td>
                    <td class="col-status-quo">{_esc(row.status_quo_value)}</td>
                </tr>
                """.strip()
            )
        table_body = "\n".join(rows_html)
        return f"""
        <div class="layout-comparison-table">
            <div class="kicker-label">0{index} · Specification &amp; Commercial Comparison</div>
            <h2 class="slide-headline">{headline}</h2>
            {subheadline}
            <table class="brand-table">
                <thead>
                    <tr>
                        <th style="width:44px;">Pos.</th>
                        <th>Specification / Dimension</th>
                        <th>{_esc(brand.identity.name)}</th>
                        <th>Conventional Standard</th>
                    </tr>
                </thead>
                <tbody>
                    {table_body}
                </tbody>
            </table>
        </div>
        """

    # Default / `closing_cta`
    cta_label = _esc(slide.cta_label or "Request Offer")
    cta_url = _esc(slide.cta_url or brand.source_url)
    return f"""
    <div class="layout-closing-cta">
        <div class="kicker-label">0{index} · Commercial Terms &amp; Next Steps</div>
        <h1 class="hero-headline">{headline}</h1>
        {subheadline}
        {_render_bullets(slide.body_blocks)}
        <div class="note-callout">
            <strong>{cta_label}:</strong> Delivery EXW · Payment within 30 days net ·
            <a href="{cta_url}" target="_blank" rel="noopener">{cta_url}</a>
        </div>
    </div>
    """


def _render_brand_logo_lockup(brand: BrandMaster, subtitle: str) -> str:
    """Render the brand's official SVG logo lockup if available on disk, falling back to the geometric mark."""
    logo_ref = (brand.visuals.assets.logo_light or "").strip()
    candidate: Path | None = None
    if logo_ref:
        if logo_ref.startswith("/outputs/"):
            candidate = DEFAULT_OUTPUT_DIR / logo_ref[len("/outputs/") :]
        elif logo_ref.startswith("outputs/"):
            candidate = PROJECT_ROOT / logo_ref
        else:
            p = Path(logo_ref)
            if p.is_absolute():
                candidate = p
    if candidate and candidate.exists() and candidate.suffix.lower() == ".svg":
        svg_raw = candidate.read_text(encoding="utf-8").strip()
        return f'<div class="logo logo-svg">{svg_raw}</div>'
    return f"""<div class="logo">
                            <div class="mark"></div>
                            <div class="name">
                                {_esc(brand.identity.name)}
                                <small>{_esc(subtitle)}</small>
                            </div>
                        </div>"""


def render_deck_to_html(deck: SlideDeck, brand: BrandMaster) -> str:
    """Compile a `SlideDeck` and `BrandMaster` into a paper-first Swiss editorial HTML5 presentation."""
    css_vars = brand.to_css_variables()
    deck.css_variables = css_vars
    css_vars_block = "\n        ".join(f"{k}: {v};" for k, v in css_vars.items())
    google_fonts_block = _build_google_fonts_link(brand)

    subtitle = (
        brand.identity.tagline
        or brand.identity.mission
        or (
            f"{brand.onboarding.sector.category} · {brand.onboarding.sector.family}"
            if (brand.onboarding and brand.onboarding.sector and brand.onboarding.sector.category)
            else "Brand & Technical Presentation"
        )
    )
    logo_lockup_html = _render_brand_logo_lockup(brand, subtitle)
    sections: list[str] = []
    total = len(deck.slides)
    for idx, slide in enumerate(deck.slides, start=1):
        inner = _render_slide_inner(slide, brand, idx, total)
        sections.append(
            f"""
            <section
                id="{_esc(slide.slide_id)}"
                class="slide-section theme-{_esc(slide.theme_variant)} archetype-{_esc(slide.layout_type)}"
                data-slide-id="{_esc(slide.slide_id)}"
                data-layout="{_esc(slide.layout_type)}"
                data-theme="{_esc(slide.theme_variant)}"
            >
                <div class="slide-frame">
                    <header class="slide-topbar">
                        {logo_lockup_html}
                        <div class="specimen-meta">
                            Slide {idx} of {total}
                        </div>
                    </header>
                    <main class="slide-content">
                        {inner}
                    </main>
                    <footer class="slide-footer">
                        <span>{_esc(brand.identity.name)} · {_esc(brand.identity.target_audience or 'Technical & Commercial Presentation')}</span>
                        <span class="slide-counter">{idx} / {total}</span>
                    </footer>
                </div>
                <aside class="notes">{_esc(slide.speaker_notes)}</aside>
            </section>
            """.strip()
        )

    slides_joined = "\n\n".join(sections)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>{_esc(deck.title)}</title>
{google_fonts_block}
    <style>
        :root {{
        {css_vars_block}
        }}
        * {{
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }}
        body {{
            font-family: var(--brand-font-body);
            background: #F3F0E8;
            color: var(--brand-text-primary);
            overflow-x: hidden;
            line-height: 1.5;
            -webkit-font-smoothing: antialiased;
        }}
        .deck-toolbar {{
            position: fixed;
            bottom: 20px;
            right: 24px;
            z-index: 1000;
            display: flex;
            gap: 8px;
            background: var(--brand-background);
            padding: 8px 14px;
            border: 1px solid #D5DAE0;
            color: var(--brand-text-primary);
            font-family: var(--brand-font-heading);
            font-size: 0.8rem;
            align-items: center;
            box-shadow: 0 8px 24px rgba(22, 23, 26, 0.12);
        }}
        .deck-toolbar button {{
            background: var(--brand-background);
            color: var(--brand-text-primary);
            border: 1px solid #D5DAE0;
            padding: 5px 12px;
            cursor: pointer;
            font-family: var(--brand-font-heading);
            font-weight: 700;
            font-size: 0.76rem;
        }}
        .deck-toolbar button.accent-btn {{
            background: var(--brand-primary);
            color: var(--brand-background);
            border-color: var(--brand-primary);
        }}
        .slides-container {{
            display: flex;
            flex-direction: column;
            gap: 32px;
            padding: 36px 24px 80px;
            max-width: 1220px;
            margin: 0 auto;
        }}
        body.presentation-mode .slides-container {{
            padding: 0;
            max-width: none;
            height: 100vh;
            gap: 0;
        }}
        body.presentation-mode .slide-section {{
            display: none;
            height: 100vh;
            border: none;
        }}
        body.presentation-mode .slide-section.active-slide {{
            display: flex;
        }}
        /* Authentic Paper-First Swiss Specimen Slide Sheet (matches Mustermann's example-document.html) */
        .slide-section {{
            min-height: 680px;
            background: var(--brand-background);
            color: var(--brand-text-primary);
            border: 1px solid #D5DAE0;
            border-radius: var(--brand-border-radius);
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            padding: 48px 64px 40px;
            box-shadow: 0 12px 32px rgba(22, 23, 26, 0.08);
            position: relative;
            overflow: hidden;
        }}
        .slide-section.theme-light {{
            background: var(--brand-background);
            color: var(--brand-text-primary);
        }}
        /* Cover / Closing slides use a crisp architectural top rule in --brand-primary on Paper */
        .slide-section.theme-dark {{
            background: var(--brand-background);
            color: var(--brand-text-primary);
            border-top: 6px solid var(--brand-primary);
        }}
        .slide-section.theme-accent {{
            background: var(--brand-background);
            color: var(--brand-text-primary);
            border-top: 4px solid var(--brand-secondary);
        }}
        .slide-frame {{
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            height: 100%;
            min-height: 580px;
            width: 100%;
            max-width: 1120px;
            margin: 0 auto;
        }}
        .slide-topbar {{
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            padding-bottom: 18px;
            border-bottom: 1px solid #D5DAE0;
        }}
        /* Exact logo lockup from onboarding/data/examples/example-document.html */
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
        .logo .mark {{
            width: 34px;
            height: 34px;
            background: var(--brand-primary);
            flex: none;
        }}
        .logo .name {{
            font-family: var(--brand-font-heading);
            font-weight: 700;
            font-size: 14.5pt;
            letter-spacing: -0.01em;
            color: var(--brand-text-primary);
            line-height: 1.15;
        }}
        .logo .name small {{
            display: block;
            font-family: var(--brand-font-body);
            font-weight: 400;
            font-size: 8.5pt;
            color: var(--brand-text-secondary);
            letter-spacing: 0.02em;
            margin-top: 2px;
        }}
        .specimen-meta {{
            font-family: var(--brand-font-heading);
            font-size: 7.5pt;
            letter-spacing: 0.12em;
            text-transform: uppercase;
            color: var(--brand-text-secondary);
            padding-top: 4px;
        }}
        .slide-content {{
            margin: auto 0;
            padding: 28px 0;
        }}
        .kicker-label {{
            font-family: var(--brand-font-heading);
            font-size: 8pt;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.12em;
            color: var(--brand-text-secondary);
            margin-bottom: 10px;
        }}
        /* Mustermann Rule #1: Signal Blue (--brand-primary) is for headings, the logo mark and table headers. Never use it for body text. */
        h1.hero-headline {{
            font-family: var(--brand-font-heading);
            font-size: var(--brand-slide-h1, 2.65rem);
            line-height: 1.1;
            letter-spacing: -0.015em;
            margin-bottom: 12px;
            font-weight: 700;
            color: var(--brand-primary);
        }}
        h2.slide-headline {{
            font-family: var(--brand-font-heading);
            font-size: var(--brand-slide-h2, 1.95rem);
            line-height: 1.15;
            letter-spacing: -0.01em;
            margin-bottom: 10px;
            font-weight: 700;
            color: var(--brand-primary);
        }}
        .slide-subheadline {{
            font-family: var(--brand-font-body);
            font-size: 1.12rem;
            color: var(--brand-text-primary);
            margin-bottom: 22px;
            max-width: 780px;
            line-height: 1.5;
        }}
        /* Clean Swiss specification rows instead of decorative bullets */
        .slide-bullets {{
            list-style: none;
            display: grid;
            border-top: 1px solid #D5DAE0;
            margin-top: 14px;
            font-size: var(--brand-slide-body, 1.05rem);
        }}
        .slide-bullets li {{
            display: grid;
            grid-template-columns: 36px 1fr;
            gap: 12px;
            align-items: baseline;
            padding: 10px 0;
            border-bottom: 1px solid #D5DAE0;
            line-height: 1.45;
            color: var(--brand-text-primary);
        }}
        .slide-bullets li .row-index {{
            font-family: var(--brand-font-mono);
            font-size: 0.82rem;
            color: var(--brand-text-secondary);
            font-variant-numeric: tabular-nums;
        }}
        .layout-hero-split, .layout-split-feature {{
            display: grid;
            grid-template-columns: 1.05fr 0.95fr;
            gap: 44px;
            align-items: center;
        }}
        .card-grid {{
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 24px;
            margin-top: 18px;
        }}
        .brand-card {{
            background: var(--brand-background);
            color: var(--brand-text-primary);
            padding: 20px 22px;
            border: 1px solid #D5DAE0;
            border-top: 2.5px solid var(--brand-primary);
            border-radius: var(--brand-border-radius);
        }}
        .card-metric {{
            font-family: var(--brand-font-heading);
            font-size: 1.65rem;
            font-weight: 700;
            color: var(--brand-primary);
            margin-bottom: 6px;
            font-variant-numeric: tabular-nums;
        }}
        .card-title {{
            font-family: var(--brand-font-heading);
            font-size: 1.05rem;
            font-weight: 700;
            margin-bottom: 6px;
            color: var(--brand-text-primary);
        }}
        .card-body {{
            font-family: var(--brand-font-body);
            font-size: 0.96rem;
            line-height: 1.5;
            color: var(--brand-text-primary);
        }}
        .grid-summary-line {{
            margin-top: 16px;
            padding-top: 10px;
            border-top: 1px solid #D5DAE0;
            font-size: 0.9rem;
            color: var(--brand-text-secondary);
        }}
        .visual-frame {{
            border-radius: var(--brand-border-radius);
            border: 1px solid #D5DAE0;
            background: var(--brand-background);
            color: var(--brand-text-primary);
            padding: 8px;
            display: flex;
            flex-direction: column;
            justify-content: center;
            align-items: center;
        }}
        .svg-canvas {{
            width: 100%;
        }}
        .svg-canvas svg {{
            width: 100%;
            height: auto;
            max-height: 360px;
            display: block;
        }}
        .slide-image {{
            max-width: 100%;
            max-height: 360px;
            object-fit: contain;
        }}
        .layout-quote-spotlight {{
            max-width: 880px;
            padding: 8px 0 8px 28px;
            border-left: 3px solid var(--brand-primary);
        }}
        .quote-headline {{
            font-family: var(--brand-font-body);
            font-size: 1.6rem;
            line-height: 1.42;
            margin: 8px 0 16px;
            color: var(--brand-text-primary);
        }}
        .quote-attribution {{
            display: flex;
            flex-direction: column;
            gap: 2px;
            margin-top: 16px;
            font-family: var(--brand-font-heading);
            font-size: 0.95rem;
            color: var(--brand-text-primary);
        }}
        .quote-attribution span {{
            font-family: var(--brand-font-body);
            color: var(--brand-text-secondary);
            font-size: 0.88rem;
        }}
        /* Exact table styling from Page 2 of Mustermann's example-document.html */
        .brand-table {{
            width: 100%;
            border-collapse: collapse;
            margin-top: 14px;
            background: var(--brand-background);
            color: var(--brand-text-primary);
            font-size: 0.96rem;
        }}
        .brand-table th {{
            background: var(--brand-primary);
            color: #FFFFFF;
            font-family: var(--brand-font-heading);
            font-weight: 700;
            text-align: left;
            padding: 10px 14px;
        }}
        .brand-table td {{
            padding: 11px 14px;
            text-align: left;
            border-bottom: 1px solid #D5DAE0;
            vertical-align: top;
        }}
        .col-pos {{
            font-family: var(--brand-font-mono);
            color: var(--brand-text-secondary);
            font-variant-numeric: tabular-nums;
        }}
        .col-dim {{
            font-family: var(--brand-font-heading);
            font-weight: 700;
            color: var(--brand-text-primary);
        }}
        .col-brand {{
            font-weight: 600;
            color: var(--brand-text-primary);
            background: var(--brand-surface);
        }}
        .col-status-quo {{
            color: var(--brand-text-secondary);
        }}
        /* Mustermann Rule #2: Amber (--brand-accent) marks one thing per page: a deadline, a warning or a price change */
        .note-callout {{
            background: var(--brand-accent);
            color: var(--brand-text-primary);
            padding: 12px 16px;
            margin-top: 22px;
            font-family: var(--brand-font-body);
            font-size: 0.96rem;
            border-radius: var(--brand-border-radius);
        }}
        .note-callout strong {{
            font-family: var(--brand-font-heading);
        }}
        .note-callout a {{
            color: var(--brand-text-primary);
            font-family: var(--brand-font-mono);
            text-decoration: underline;
        }}
        .slide-footer {{
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding-top: 12px;
            border-top: 1px solid #D5DAE0;
            font-size: 8pt;
            color: var(--brand-text-secondary);
        }}
        .slide-counter {{
            font-family: var(--brand-font-mono);
            font-variant-numeric: tabular-nums;
        }}
        aside.notes {{
            display: none;
        }}
        @media (max-width: 960px) {{
            .layout-hero-split, .layout-split-feature, .card-grid {{
                grid-template-columns: 1fr;
            }}
            .slide-section {{
                padding: 32px;
            }}
        }}
    </style>
</head>
<body>
    <div class="deck-toolbar">
        <span>{_esc(brand.identity.name)} ({total} slides)</span>
        <button onclick="prevSlide()">← Prev</button>
        <button onclick="nextSlide()">Next →</button>
        <button class="accent-btn" onclick="togglePresentationMode()">Fullscreen (F)</button>
    </div>
    <div class="slides-container" id="slidesContainer">
{slides_joined}
    </div>
    <script>
        let currentSlide = 0;
        const slides = Array.from(document.querySelectorAll('.slide-section'));

        function updateActiveSlide() {{
            slides.forEach((s, idx) => {{
                s.classList.toggle('active-slide', idx === currentSlide);
            }});
            if (!document.body.classList.contains('presentation-mode') && slides[currentSlide]) {{
                slides[currentSlide].scrollIntoView({{ behavior: 'smooth', block: 'center' }});
            }}
        }}

        function nextSlide() {{
            currentSlide = (currentSlide + 1) % slides.length;
            updateActiveSlide();
        }}

        function prevSlide() {{
            currentSlide = (currentSlide - 1 + slides.length) % slides.length;
            updateActiveSlide();
        }}

        function togglePresentationMode() {{
            document.body.classList.toggle('presentation-mode');
            updateActiveSlide();
        }}

        document.addEventListener('keydown', (e) => {{
            if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {{
                e.preventDefault();
                nextSlide();
            }} else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {{
                e.preventDefault();
                prevSlide();
            }} else if (e.key.toLowerCase() === 'f') {{
                togglePresentationMode();
            }}
        }});

        if (slides.length > 0) {{
            slides[0].classList.add('active-slide');
        }}
    </script>
</body>
</html>
"""


def save_rendered_artifacts(
    deck: SlideDeck,
    brand: BrandMaster,
    output_dir: str | Path | None = None,
) -> dict[str, str]:
    """Render and write both `deck.html` and `deck.json` to `outputs/<deck_id>/` and `outputs/latest_deck.*`."""
    base_dir = Path(output_dir) if output_dir else DEFAULT_OUTPUT_DIR
    if not base_dir.is_absolute():
        base_dir = PROJECT_ROOT / base_dir

    deck_dir = base_dir / deck.deck_id
    deck_dir.mkdir(parents=True, exist_ok=True)

    html_content = render_deck_to_html(deck, brand)
    json_content = json.dumps(deck.model_dump(mode="json"), indent=2)

    html_path = deck_dir / "deck.html"
    json_path = deck_dir / "deck.json"
    html_path.write_text(html_content, encoding="utf-8")
    json_path.write_text(json_content + "\n", encoding="utf-8")

    latest_html = base_dir / "latest_deck.html"
    latest_json = base_dir / "latest_deck.json"
    latest_html.write_text(html_content, encoding="utf-8")
    latest_json.write_text(json_content + "\n", encoding="utf-8")

    return {
        "deck_id": deck.deck_id,
        "html_path": str(html_path),
        "json_path": str(json_path),
        "latest_html_path": str(latest_html),
        "latest_json_path": str(latest_json),
    }
