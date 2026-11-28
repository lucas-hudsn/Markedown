"""Self-contained HTML/Reveal.js & JSON Presentation Renderer (Step 1.3 & Node 6).

Compiles a `SlideDeck` AST + `BrandMaster` into:
1. A responsive, keyboard-navigable HTML5/Reveal.js presentation styled with CSS custom
   properties (`--brand-primary`, `--brand-font-heading`, etc.) so any token update from
   Ivan's dashboard immediately updates the deck's look and feel.
2. A canonical `deck.json` payload for Ivan's interactive React canvas.
"""

from __future__ import annotations

import html
import json
import os
from pathlib import Path

from src.models.brand import BrandMaster
from src.models.presentation import Slide, SlideDeck

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs")


def _esc(text: str | None) -> str:
    return html.escape(text or "")


def _render_bullets(items: list[str]) -> str:
    if not items:
        return ""
    lis = "\n".join(f"<li>{_esc(item)}</li>" for item in items)
    return f'<ul class="slide-bullets">\n{lis}\n</ul>'


def _render_cards(slide: Slide) -> str:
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
    return f'<div class="card-grid cols-{min(len(slide.cards), 3)}">' + "\n".join(cards_html) + "</div>"


def _render_visual_box(slide: Slide, brand: BrandMaster) -> str:
    if slide.image_url:
        return f"""
        <div class="visual-frame">
            <img src="{_esc(slide.image_url)}" alt="{_esc(slide.headline)}" class="slide-image" />
            <div class="visual-caption">Styled with Nano Banana 2 · {_esc(brand.identity.name)}</div>
        </div>
        """.strip()
    prompt_preview = slide.visual_prompt or f"{brand.identity.name} product showcase"
    return f"""
    <div class="visual-frame visual-placeholder">
        <div class="visual-badge">Nano Banana 2 Asset Slot</div>
        <p class="visual-prompt-text">{_esc(prompt_preview)}</p>
    </div>
    """.strip()


def _render_slide_inner(slide: Slide, brand: BrandMaster, index: int, total: int) -> str:
    layout = slide.layout_type
    headline = _esc(slide.headline)
    subheadline = (
        f'<p class="slide-subheadline">{_esc(slide.subheadline)}</p>'
        if slide.subheadline
        else ""
    )

    if layout == "hero_title":
        cta = (
            f'<div class="hero-cta"><span class="cta-pill">{_esc(slide.cta_label)}</span></div>'
            if slide.cta_label
            else ""
        )
        return f"""
        <div class="layout-hero-title">
            <div class="brand-pill">{_esc(brand.identity.name)} · {_esc(brand.identity.tagline)}</div>
            <h1 class="hero-headline">{headline}</h1>
            {subheadline}
            {_render_bullets(slide.body_blocks)}
            {cta}
        </div>
        """

    if layout == "problem_statement":
        return f"""
        <div class="layout-problem-statement">
            <div class="section-kicker">The Challenge</div>
            <h2 class="slide-headline">{headline}</h2>
            {subheadline}
            {_render_cards(slide)}
        </div>
        """

    if layout == "split_feature":
        return f"""
        <div class="layout-split-feature">
            <div class="split-left">
                <div class="section-kicker">Core Capability</div>
                <h2 class="slide-headline">{headline}</h2>
                {subheadline}
                {_render_bullets(slide.body_blocks)}
            </div>
            <div class="split-right">
                {_render_visual_box(slide, brand)}
            </div>
        </div>
        """

    if layout == "three_column_grid":
        return f"""
        <div class="layout-three-column-grid">
            <div class="section-kicker">Key Pillars</div>
            <h2 class="slide-headline">{headline}</h2>
            {subheadline}
            {_render_cards(slide)}
        </div>
        """

    if layout == "quote_spotlight":
        author = _esc(slide.quote_author or brand.identity.name)
        role = _esc(slide.quote_role or brand.identity.target_audience)
        return f"""
        <div class="layout-quote-spotlight">
            <div class="quote-mark">“</div>
            <blockquote class="quote-headline">{headline}</blockquote>
            {subheadline}
            <div class="quote-attribution">
                <strong>{author}</strong>
                <span>{role}</span>
            </div>
        </div>
        """

    if layout == "comparison_table":
        rows_html: list[str] = []
        for row in slide.comparison_rows:
            rows_html.append(
                f"""
                <tr>
                    <td class="col-dim">{_esc(row.dimension)}</td>
                    <td class="col-brand">✓ {_esc(row.brand_value)}</td>
                    <td class="col-status-quo">{_esc(row.status_quo_value)}</td>
                </tr>
                """.strip()
            )
        table_body = "\n".join(rows_html)
        return f"""
        <div class="layout-comparison-table">
            <div class="section-kicker">Why {_esc(brand.identity.name)}</div>
            <h2 class="slide-headline">{headline}</h2>
            {subheadline}
            <table class="brand-table">
                <thead>
                    <tr>
                        <th>Dimension</th>
                        <th class="col-brand-head">{_esc(brand.identity.name)}</th>
                        <th>Status Quo</th>
                    </tr>
                </thead>
                <tbody>
                    {table_body}
                </tbody>
            </table>
        </div>
        """

    # Default / `closing_cta`
    cta_label = _esc(slide.cta_label or "Get Started")
    cta_url = _esc(slide.cta_url or brand.source_url)
    return f"""
    <div class="layout-closing-cta">
        <div class="brand-pill">{_esc(brand.identity.name)}</div>
        <h1 class="hero-headline">{headline}</h1>
        {subheadline}
        {_render_bullets(slide.body_blocks)}
        <div class="cta-Action-row">
            <a href="{cta_url}" class="cta-button" target="_blank" rel="noopener">{cta_label}</a>
            <span class="cta-url">{cta_url}</span>
        </div>
    </div>
    """


def render_deck_to_html(deck: SlideDeck, brand: BrandMaster) -> str:
    """Compile a `SlideDeck` and `BrandMaster` into a self-contained HTML/Reveal.js presentation."""
    css_vars = brand.to_css_variables()
    deck.css_variables = css_vars
    css_vars_block = "\n        ".join(f"{k}: {v};" for k, v in css_vars.items())

    heading_font = brand.visuals.typography.heading_font.replace(" ", "+")
    body_font = brand.visuals.typography.body_font.replace(" ", "+")
    google_fonts_url = (
        f"https://fonts.googleapis.com/css2?family={heading_font}:wght@600;700;800"
        f"&family={body_font}:wght@400;500;600&display=swap"
    )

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
                        <span class="brand-watermark">{_esc(brand.identity.name)}</span>
                        <span class="slide-counter">{idx} / {total}</span>
                    </header>
                    <main class="slide-content">
                        {inner}
                    </main>
                    <footer class="slide-footer">
                        <span class="rationale-tag" title="{_esc(slide.brand_rationale)}">
                            On-Brand · {_esc(slide.layout_type)}
                        </span>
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
    <title>{_esc(deck.title)} — {_esc(brand.identity.name)}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="{google_fonts_url}" rel="stylesheet" />
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/dist/reveal.css" />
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
            background: #090D16;
            color: var(--brand-text-primary);
            overflow-x: hidden;
        }}
        .deck-toolbar {{
            position: fixed;
            bottom: 18px;
            right: 24px;
            z-index: 1000;
            display: flex;
            gap: 8px;
            background: rgba(15, 23, 42, 0.85);
            backdrop-filter: blur(8px);
            padding: 8px 14px;
            border-radius: 999px;
            border: 1px solid rgba(255, 255, 255, 0.14);
            color: #F8FAFC;
            font-size: 0.85rem;
            align-items: center;
        }}
        .deck-toolbar button {{
            background: var(--brand-secondary);
            color: #FFFFFF;
            border: none;
            padding: 6px 12px;
            border-radius: 999px;
            cursor: pointer;
            font-weight: 600;
        }}
        .slides-container {{
            display: flex;
            flex-direction: column;
            gap: 32px;
            padding: 32px;
            max-width: 1280px;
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
            border-radius: 0;
        }}
        body.presentation-mode .slide-section.active-slide {{
            display: flex;
        }}
        .slide-section {{
            min-height: 680px;
            border-radius: calc(var(--brand-border-radius) * 2);
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            padding: 48px 64px;
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
            position: relative;
            overflow: hidden;
            transition: all 0.25s ease;
        }}
        .slide-section.theme-light {{
            background: var(--brand-background);
            color: var(--brand-text-primary);
        }}
        .slide-section.theme-dark {{
            background: var(--brand-primary);
            color: #FFFFFF;
        }}
        .slide-section.theme-accent {{
            background: linear-gradient(135deg, var(--brand-primary) 0%, var(--brand-secondary) 100%);
            color: #FFFFFF;
        }}
        .slide-frame {{
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            height: 100%;
            min-height: 580px;
            width: 100%;
        }}
        .slide-topbar, .slide-footer {{
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 0.875rem;
            opacity: 0.78;
        }}
        .brand-watermark {{
            font-family: var(--brand-font-heading);
            font-weight: 700;
            letter-spacing: 0.04em;
            text-transform: uppercase;
        }}
        .slide-content {{
            margin: auto 0;
            padding: 28px 0;
        }}
        h1.hero-headline {{
            font-family: var(--brand-font-heading);
            font-size: var(--brand-scale-h1);
            line-height: 1.12;
            margin-bottom: 18px;
            font-weight: 800;
        }}
        h2.slide-headline {{
            font-family: var(--brand-font-heading);
            font-size: var(--brand-scale-h2);
            line-height: 1.18;
            margin-bottom: 14px;
            font-weight: 700;
        }}
        .slide-subheadline {{
            font-size: 1.25rem;
            opacity: 0.88;
            margin-bottom: 28px;
            max-width: 820px;
            line-height: 1.5;
        }}
        .section-kicker, .brand-pill {{
            display: inline-block;
            padding: 6px 14px;
            border-radius: 999px;
            background: var(--brand-accent);
            color: #0F172A;
            font-weight: 700;
            font-size: 0.82rem;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            margin-bottom: 16px;
        }}
        .slide-bullets {{
            list-style: none;
            display: grid;
            gap: 14px;
            margin-top: 16px;
            font-size: var(--brand-scale-body);
        }}
        .slide-bullets li {{
            padding-left: 26px;
            position: relative;
            line-height: 1.45;
        }}
        .slide-bullets li::before {{
            content: "▸";
            color: var(--brand-accent);
            font-weight: bold;
            position: absolute;
            left: 0;
        }}
        .card-grid {{
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 22px;
            margin-top: 24px;
        }}
        .brand-card {{
            background: var(--brand-surface);
            color: var(--brand-text-primary);
            padding: 26px;
            border-radius: var(--brand-border-radius);
            border-top: 4px solid var(--brand-accent);
            box-shadow: 0 10px 25px rgba(15, 23, 42, 0.08);
        }}
        .theme-dark .brand-card, .theme-accent .brand-card {{
            background: rgba(255, 255, 255, 0.08);
            color: #FFFFFF;
            border-top-color: var(--brand-accent);
        }}
        .card-metric {{
            font-family: var(--brand-font-mono);
            font-size: 2rem;
            font-weight: 800;
            color: var(--brand-accent);
            margin-bottom: 8px;
        }}
        .card-title {{
            font-family: var(--brand-font-heading);
            font-size: 1.2rem;
            margin-bottom: 8px;
        }}
        .card-body {{
            font-size: 0.98rem;
            line-height: 1.45;
            opacity: 0.9;
        }}
        .layout-split-feature {{
            display: grid;
            grid-template-columns: 1.15fr 0.85fr;
            gap: 40px;
            align-items: center;
        }}
        .visual-frame {{
            border-radius: var(--brand-border-radius);
            overflow: hidden;
            border: 2px solid var(--brand-accent);
            background: rgba(15, 23, 42, 0.9);
            color: #F8FAFC;
            padding: 20px;
            text-align: center;
            min-height: 280px;
            display: flex;
            flex-direction: column;
            justify-content: center;
            align-items: center;
        }}
        .slide-image {{
            max-width: 100%;
            max-height: 300px;
            border-radius: calc(var(--brand-border-radius) / 2);
            object-fit: cover;
        }}
        .visual-caption, .visual-badge {{
            margin-top: 12px;
            font-size: 0.8rem;
            color: var(--brand-accent);
            font-family: var(--brand-font-mono);
        }}
        .layout-quote-spotlight {{
            text-align: center;
            max-width: 900px;
            margin: 0 auto;
        }}
        .quote-mark {{
            font-size: 4.5rem;
            line-height: 1;
            color: var(--brand-accent);
            font-family: var(--brand-font-heading);
        }}
        .quote-headline {{
            font-family: var(--brand-font-heading);
            font-size: 2rem;
            line-height: 1.35;
            margin: 16px 0 24px;
        }}
        .quote-attribution {{
            display: flex;
            flex-direction: column;
            gap: 4px;
        }}
        .brand-table {{
            width: 100%;
            border-collapse: collapse;
            margin-top: 20px;
            border-radius: var(--brand-border-radius);
            overflow: hidden;
        }}
        .brand-table th, .brand-table td {{
            padding: 16px 20px;
            text-align: left;
            border-bottom: 1px solid rgba(148, 163, 184, 0.25);
        }}
        .brand-table th {{
            background: rgba(59, 130, 246, 0.12);
            font-family: var(--brand-font-heading);
        }}
        .col-brand {{
            font-weight: 700;
            color: var(--brand-secondary);
        }}
        .theme-dark .col-brand {{
            color: var(--brand-accent);
        }}
        .cta-Action-row {{
            margin-top: 28px;
            display: flex;
            align-items: center;
            gap: 20px;
        }}
        .cta-button, .cta-pill {{
            display: inline-block;
            background: var(--brand-accent);
            color: #0F172A;
            font-weight: 800;
            padding: 14px 28px;
            border-radius: var(--brand-border-radius);
            text-decoration: none;
        }}
        aside.notes {{
            display: none;
        }}
    </style>
</head>
<body class="presentation-mode">
    <div class="deck-toolbar">
        <button id="prevBtn" onclick="stepSlide(-1)">← Prev</button>
        <span id="toolbarIndicator">1 / {total}</span>
        <button id="nextBtn" onclick="stepSlide(1)">Next →</button>
        <button onclick="toggleOverview()">Grid / Scroll View</button>
    </div>
    <div class="slides-container" id="slidesContainer">
{slides_joined}
    </div>
    <script>
        let currentSlide = 0;
        const slides = Array.from(document.querySelectorAll('.slide-section'));
        const indicator = document.getElementById('toolbarIndicator');

        function updateActiveSlide() {{
            slides.forEach((s, idx) => {{
                s.classList.toggle('active-slide', idx === currentSlide);
            }});
            if (indicator) {{
                indicator.textContent = (currentSlide + 1) + ' / ' + slides.length;
            }}
        }}

        function stepSlide(delta) {{
            currentSlide = Math.max(0, Math.min(slides.length - 1, currentSlide + delta));
            updateActiveSlide();
        }}

        function toggleOverview() {{
            document.body.classList.toggle('presentation-mode');
        }}

        window.addEventListener('keydown', (e) => {{
            if (e.key === 'ArrowRight' || e.key === ' ') stepSlide(1);
            if (e.key === 'ArrowLeft') stepSlide(-1);
            if (e.key === 'Escape') toggleOverview();
        }});

        updateActiveSlide();
    </script>
</body>
</html>
"""


def save_rendered_artifacts(
    deck: SlideDeck,
    brand: BrandMaster,
    output_dir: str | Path | None = None,
) -> dict[str, str]:
    """Write both `deck.json` and `deck.html` to `outputs/<deck_id>/`."""
    base_dir = Path(output_dir) if output_dir else DEFAULT_OUTPUT_DIR
    if not base_dir.is_absolute():
        base_dir = PROJECT_ROOT / base_dir

    deck_dir = base_dir / deck.deck_id
    deck_dir.mkdir(parents=True, exist_ok=True)

    html_content = render_deck_to_html(deck, brand)
    html_path = deck_dir / "deck.html"
    json_path = deck_dir / "deck.json"

    html_path.write_text(html_content, encoding="utf-8")
    json_path.write_text(
        json.dumps(deck.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )

    # Also write latest pointers at top-level outputs/ for quick dashboard discovery
    latest_html = base_dir / "latest_deck.html"
    latest_json = base_dir / "latest_deck.json"
    latest_html.write_text(html_content, encoding="utf-8")
    latest_json.write_text(
        json.dumps(deck.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )

    return {
        "deck_id": deck.deck_id,
        "html_path": str(html_path),
        "json_path": str(json_path),
        "latest_html_path": str(latest_html),
        "latest_json_path": str(latest_json),
    }
