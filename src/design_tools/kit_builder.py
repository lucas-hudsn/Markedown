"""Per-Brand Design System & Component Workbench Generator (`src/design_tools/kit_builder.py`).

Builds a complete, portable set of design consistency artifacts for each brand (`outputs/brand_kits/<brand_id>/`):
1. `brand-tokens.css` — Production CSS custom properties + reusable semantic utility classes
2. `tailwind.brand.config.js` — Drop-in Tailwind CSS theme configuration for Ivan's frontend / web generators
3. `design-tokens.w3c.json` — W3C Design Tokens format (`$value`, `$type`) for cross-tool consistency
4. `wcag-audit.json` — WCAG 2.1 contrast & accessibility report across all semantic color pairs
5. `component-library.html` — Interactive Brand Design System & Consistency Workbench for browser inspection
"""

from __future__ import annotations

import html
import json
import os
from pathlib import Path
from typing import Any

from src.design_tools.consistency_tools import WCAGAuditReport, audit_color_accessibility
from src.models.brand import BrandMaster

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_KITS_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "brand_kits"


def generate_brand_css(brand: BrandMaster) -> str:
    """Generate a complete `brand-tokens.css` stylesheet with variables and semantic component classes."""
    css_vars = brand.to_css_variables()
    vars_lines = "\n  ".join(f"{k}: {v};" for k, v in css_vars.items())
    return f"""/* Markedown Auto-Generated Brand Design System — {brand.identity.name} ({brand.brand_id}) */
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
  color: #FFFFFF;
  font-family: var(--brand-font-body);
}}

.brand-surface-accent {{
  background: linear-gradient(135deg, var(--brand-primary) 0%, var(--brand-secondary) 100%);
  color: #FFFFFF;
  font-family: var(--brand-font-body);
}}

.brand-heading-h1 {{
  font-family: var(--brand-font-heading);
  font-size: var(--brand-scale-h1);
  font-weight: 800;
  line-height: 1.12;
}}

.brand-heading-h2 {{
  font-family: var(--brand-font-heading);
  font-size: var(--brand-scale-h2);
  font-weight: 700;
  line-height: 1.2;
}}

.brand-card {{
  background-color: var(--brand-surface);
  color: var(--brand-text-primary);
  border-radius: var(--brand-border-radius);
  border-top: 4px solid var(--brand-accent);
  padding: 24px;
}}

.brand-btn-primary {{
  background-color: var(--brand-accent);
  color: var(--brand-primary);
  border-radius: var(--brand-border-radius);
  font-family: var(--brand-font-heading);
  font-weight: 700;
  padding: 12px 24px;
  border: none;
  cursor: pointer;
}}

.brand-badge {{
  background-color: var(--brand-secondary);
  color: #FFFFFF;
  border-radius: 999px;
  font-family: var(--brand-font-mono);
  font-size: 0.78rem;
  font-weight: 700;
  padding: 4px 12px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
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
        body: ["{t.body_font}", "system-ui", "sans-serif"],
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


def generate_w3c_design_tokens(brand: BrandMaster) -> dict[str, Any]:
    """Export W3C Design Tokens Community Group (DTCG) format JSON for Figma & frontend sync."""
    c = brand.visuals.colors
    t = brand.visuals.typography
    return {
        "$schema": "https://tr.designtokens.org/format/",
        "brand": {
            "meta": {
                "brand_id": {"$value": brand.brand_id, "$type": "string"},
                "name": {"$value": brand.identity.name, "$type": "string"},
                "archetype": {
                    "$value": brand.visuals.layout_preferences.style_archetype,
                    "$type": "string",
                },
            },
            "color": {
                "primary": {"$value": c.primary, "$type": "color"},
                "secondary": {"$value": c.secondary, "$type": "color"},
                "accent": {"$value": c.accent, "$type": "color"},
                "background": {"$value": c.background, "$type": "color"},
                "surface": {"$value": c.surface, "$type": "color"},
                "text": {
                    "primary": {"$value": c.text_primary, "$type": "color"},
                    "secondary": {"$value": c.text_secondary, "$type": "color"},
                },
            },
            "typography": {
                "fontFamily": {
                    "heading": {"$value": t.heading_font, "$type": "fontFamily"},
                    "body": {"$value": t.body_font, "$type": "fontFamily"},
                    "mono": {"$value": t.mono_font, "$type": "fontFamily"},
                },
                "fontSize": {
                    "h1": {"$value": t.scale.h1, "$type": "dimension"},
                    "h2": {"$value": t.scale.h2, "$type": "dimension"},
                    "body": {"$value": t.scale.body, "$type": "dimension"},
                },
            },
            "layout": {
                "borderRadius": {
                    "$value": brand.visuals.layout_preferences.border_radius,
                    "$type": "dimension",
                },
                "density": {
                    "$value": brand.visuals.layout_preferences.density,
                    "$type": "string",
                },
            },
        },
    }


def generate_component_workbench_html(
    brand: BrandMaster,
    wcag_report: WCAGAuditReport,
) -> str:
    """Render an interactive HTML Design System & Consistency Workbench for the brand."""
    css_content = generate_brand_css(brand)
    c = brand.visuals.colors
    t = brand.visuals.typography

    swatches = [
        ("Primary", "--brand-primary", c.primary),
        ("Secondary", "--brand-secondary", c.secondary),
        ("Accent", "--brand-accent", c.accent),
        ("Background", "--brand-background", c.background),
        ("Surface", "--brand-surface", c.surface),
        ("Text Primary", "--brand-text-primary", c.text_primary),
        ("Text Secondary", "--brand-text-secondary", c.text_secondary),
    ]
    swatch_cards = "\n".join(
        f"""
        <div class="swatch-card">
            <div class="swatch-color" style="background: {hex_val};"></div>
            <div class="swatch-meta">
                <strong>{name}</strong>
                <code>{token}</code>
                <span class="hex-pill">{hex_val}</span>
            </div>
        </div>
        """.strip()
        for name, token, hex_val in swatches
    )

    contrast_rows = "\n".join(
        f"""
        <tr>
            <td>{html.escape(p.pair_name)}</td>
            <td>
                <span class="sample-chip" style="background:{p.background_hex};color:{p.foreground_hex};">
                    Aa {p.foreground_hex} on {p.background_hex}
                </span>
            </td>
            <td><strong>{p.contrast_ratio}:1</strong></td>
            <td><span class="rating-badge rating-{p.rating.lower()}">{p.rating}</span></td>
            <td>{f'<code>{p.suggested_foreground_hex}</code>' if p.suggested_foreground_hex else '✓ Optimal'}</td>
        </tr>
        """.strip()
        for p in wcag_report.pairs
    )

    pres_rules = "\n".join(
        f"<li>{html.escape(r)}</li>" for r in brand.learned_preferences.presentation_rules
    )
    vis_rules = "\n".join(
        f"<li>{html.escape(r)}</li>" for r in brand.learned_preferences.visual_edit_rules
    )

    onboarding_section = ""
    if brand.onboarding:
        ob = brand.onboarding
        sector_str = (
            f"{html.escape(ob.sector.sector)} → {html.escape(ob.sector.family)} → <strong>{html.escape(ob.sector.category)}</strong>"
            if ob.sector
            else "Unclassified"
        )
        avoid_colors_str = ", ".join(f"<code>{html.escape(c)}</code>" for c in ob.avoid.colors) or "None"
        avoid_fonts_str = ", ".join(f"<code>{html.escape(f)}</code>" for f in ob.avoid.fonts) or "None"
        status_badges = " ".join(
            f"<span class='rating-badge rating-{'aaa' if st == 'confirmed' else 'aa-large'}' style='margin:2px;'>{html.escape(k)}: {html.escape(st)}</span>"
            for k, st in ob.field_status.items()
            if st in {"confirmed", "measured", "flexible"}
        )
        onboarding_section = f"""
        <section class="panel">
            <h2>5. Onboarding Provenance & Guardrails (Sebastian's Intake Pipeline)</h2>
            <p class="sub">Measured from uploaded PDFs via MuPDF and confirmed by the brand owner (Rule Set v{ob.rule_set_version}).</p>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:16px;">
                <div>
                    <p><strong>Sector Taxonomy:</strong> {sector_str}</p>
                    <p style="margin-top:8px;"><strong>Summary:</strong> {html.escape(ob.summary or 'N/A')}</p>
                </div>
                <div>
                    <p><strong>Rejected Colors (Avoid):</strong> {avoid_colors_str}</p>
                    <p style="margin-top:8px;"><strong>Rejected Fonts (Avoid):</strong> {avoid_fonts_str}</p>
                </div>
            </div>
            <div>{status_badges}</div>
        </section>
        """

    heading_font = t.heading_font.replace(" ", "+")
    body_font = t.body_font.replace(" ", "+")
    mono_font = t.mono_font.replace(" ", "+")
    fonts_url = (
        f"https://fonts.googleapis.com/css2?family={heading_font}:wght@600;700;800"
        f"&family={body_font}:wght@400;500;600&family={mono_font}:wght@500;700&display=swap"
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>{html.escape(brand.identity.name)} — Brand Design System & Consistency Workbench</title>
    <link href="{fonts_url}" rel="stylesheet" />
    <style>
{css_content}
        * {{ box-sizing: border-box; margin: 0; padding: 0; }}
        body {{
            background: #0B1120;
            color: #F8FAFC;
            font-family: var(--brand-font-body);
            padding: 40px 24px 80px;
        }}
        .container {{
            max-width: 1200px;
            margin: 0 auto;
            display: flex;
            flex-direction: column;
            gap: 36px;
        }}
        .workbench-header {{
            background: linear-gradient(135deg, var(--brand-primary) 0%, #1E293B 100%);
            border: 1px solid rgba(255,255,255,0.12);
            border-radius: calc(var(--brand-border-radius) * 2);
            padding: 36px 44px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-wrap: wrap;
            gap: 20px;
        }}
        .panel {{
            background: #111827;
            border: 1px solid rgba(255,255,255,0.1);
            border-radius: calc(var(--brand-border-radius) * 1.5);
            padding: 32px;
        }}
        .panel h2 {{
            font-family: var(--brand-font-heading);
            font-size: 1.45rem;
            margin-bottom: 8px;
        }}
        .panel p.sub {{
            color: #94A3B8;
            font-size: 0.95rem;
            margin-bottom: 24px;
        }}
        .swatch-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(155px, 1fr));
            gap: 16px;
        }}
        .swatch-card {{
            background: #1E293B;
            border-radius: var(--brand-border-radius);
            overflow: hidden;
            border: 1px solid rgba(255,255,255,0.08);
        }}
        .swatch-color {{
            height: 84px;
            border-bottom: 1px solid rgba(255,255,255,0.08);
        }}
        .swatch-meta {{
            padding: 12px;
            display: flex;
            flex-direction: column;
            gap: 4px;
            font-size: 0.84rem;
        }}
        .swatch-meta code {{
            color: #94A3B8;
            font-family: var(--brand-font-mono);
            font-size: 0.75rem;
        }}
        .hex-pill {{
            font-family: var(--brand-font-mono);
            color: var(--brand-accent);
            font-weight: 700;
        }}
        table.audit-table {{
            width: 100%;
            border-collapse: collapse;
        }}
        table.audit-table th, table.audit-table td {{
            padding: 14px 16px;
            text-align: left;
            border-bottom: 1px solid rgba(255,255,255,0.08);
        }}
        .sample-chip {{
            display: inline-block;
            padding: 6px 14px;
            border-radius: 6px;
            font-weight: 700;
            font-size: 0.85rem;
            border: 1px solid rgba(255,255,255,0.15);
        }}
        .rating-badge {{
            display: inline-block;
            padding: 4px 10px;
            border-radius: 999px;
            font-family: var(--brand-font-mono);
            font-size: 0.78rem;
            font-weight: 700;
        }}
        .rating-aaa, .rating-aa {{ background: rgba(16, 185, 129, 0.2); color: #34D399; }}
        .rating-aa-large {{ background: rgba(245, 158, 11, 0.2); color: #FBBF24; }}
        .rating-fail {{ background: rgba(239, 68, 68, 0.2); color: #F87171; }}
        .component-preview-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
            gap: 24px;
        }}
        .surface-box {{
            padding: 28px;
            border-radius: var(--brand-border-radius);
            border: 1px solid rgba(255,255,255,0.12);
            display: flex;
            flex-direction: column;
            gap: 14px;
        }}
        .linter-box {{
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 24px;
        }}
        textarea {{
            width: 100%;
            min-height: 120px;
            background: #0F172A;
            color: #F8FAFC;
            border: 1px solid rgba(255,255,255,0.2);
            border-radius: var(--brand-border-radius);
            padding: 12px;
            font-family: var(--brand-font-body);
            font-size: 0.95rem;
        }}
    </style>
</head>
<body>
    <div class="container">
        <header class="workbench-header">
            <div>
                <span class="brand-badge">Brand Design System & Consistency Tools</span>
                <h1 class="brand-heading-h1" style="margin-top:12px;">{html.escape(brand.identity.name)} (`{html.escape(brand.brand_id)}`)</h1>
                <p style="color:#CBD5E1;margin-top:6px;">{html.escape(brand.identity.tagline)} · Style Archetype: <code>{html.escape(brand.visuals.layout_preferences.style_archetype)}</code></p>
            </div>
            <div style="text-align:right;">
                <div style="font-family:var(--brand-font-mono);font-size:2rem;font-weight:800;color:var(--brand-accent);">
                    WCAG Score: {wcag_report.accessibility_score}/100
                </div>
                <div style="font-size:0.85rem;color:#94A3B8;">Synced with master_brand.json & Qontext</div>
            </div>
        </header>

        <section class="panel">
            <h2>1. Canonical Brand Color Tokens (`brand-tokens.css`)</h2>
            <p class="sub">Deterministic CSS variables shared across slides, landing pages, merch, and Ivan's dashboard.</p>
            <div class="swatch-grid">
                {swatch_cards}
            </div>
        </section>

        <section class="panel">
            <h2>2. Automated WCAG 2.1 Contrast & Accessibility Matrix</h2>
            <p class="sub">Every semantic foreground/background pair is audited automatically; failing pairs receive hue-preserving hex suggestions.</p>
            <table class="audit-table">
                <thead>
                    <tr>
                        <th>Semantic Pair</th>
                        <th>Live Sample</th>
                        <th>Contrast Ratio</th>
                        <th>WCAG Rating</th>
                        <th>Auto-Remediation</th>
                    </tr>
                </thead>
                <tbody>
                    {contrast_rows}
                </tbody>
            </table>
        </section>

        <section class="panel">
            <h2>3. Cross-Artifact Component Workbench (Light / Dark / Accent Surfaces)</h2>
            <p class="sub">Reusable UI primitives styled exclusively via the brand's CSS custom properties.</p>
            <div class="component-preview-grid">
                <div class="surface-box brand-surface-dark">
                    <span class="brand-badge">Dark Surface (Title / Hero)</span>
                    <h3 class="brand-heading-h2" style="font-size:1.5rem;">{html.escape(brand.identity.name)} Autonomous Engine</h3>
                    <p>Built for {html.escape(brand.identity.target_audience)} with {', '.join(brand.identity.tone_of_voice)} tone.</p>
                    <div><button class="brand-btn-primary">Primary CTA Button</button></div>
                </div>
                <div class="surface-box brand-surface-light">
                    <span class="brand-badge">Light Surface (Content / Grid)</span>
                    <div class="brand-card">
                        <div style="font-family:var(--brand-font-mono);font-size:1.75rem;font-weight:800;color:var(--brand-accent);">10x</div>
                        <h4 style="font-family:var(--brand-font-heading);margin:6px 0;">Verifiable Brand Velocity</h4>
                        <p style="color:var(--brand-text-secondary);font-size:0.92rem;">Every artifact inherits live CSS tokens and Qontext guardrails.</p>
                    </div>
                </div>
                <div class="surface-box brand-surface-accent">
                    <span class="brand-badge" style="background:var(--brand-primary);">Accent Gradient Surface</span>
                    <h3 class="brand-heading-h2" style="font-size:1.5rem;">Typography Specimen</h3>
                    <p>Heading: <strong>{html.escape(t.heading_font)}</strong> ({html.escape(t.scale.h1)})</p>
                    <p>Body: <strong>{html.escape(t.body_font)}</strong> ({html.escape(t.scale.body)})</p>
                    <p style="font-family:var(--brand-font-mono);">Mono: {html.escape(t.mono_font)}</p>
                </div>
            </div>
        </section>

        <section class="panel">
            <h2>4. Interactive Brand Copy & Guardrail Linter</h2>
            <p class="sub">Test any headline or slide bullets against {html.escape(brand.identity.name)}'s Qontext rules in real time.</p>
            <div class="linter-box">
                <div>
                    <label style="display:block;margin-bottom:8px;font-weight:600;">Draft Headline & Bullets (one per line):</label>
                    <textarea id="draftInput" oninput="runLiveLinter()">Acme Corp: Autonomous Workflows at Enterprise Scale
- Automate routine operations 10x faster
- Keep every artifact 100% on-brand via Qontext
- Zero-ops governance for engineering leaders</textarea>
                </div>
                <div id="linterOutput" style="background:#1E293B;padding:20px;border-radius:var(--brand-border-radius);"></div>
            </div>
            <div style="margin-top:24px;display:grid;grid-template-columns:1fr 1fr;gap:20px;font-size:0.9rem;color:#CBD5E1;">
                <div>
                    <strong style="color:var(--brand-accent);">Presentation Rules:</strong>
                    <ul style="margin-top:8px;padding-left:20px;">{pres_rules}</ul>
                </div>
                <div>
                    <strong style="color:var(--brand-accent);">Nano Banana 2 Visual Rules:</strong>
                    <ul style="margin-top:8px;padding-left:20px;">{vis_rules}</ul>
                </div>
            </div>
        </section>
        {onboarding_section}
    </div>
    <script>
        function runLiveLinter() {{
            const raw = document.getElementById('draftInput').value.trim().split('\\n').filter(Boolean);
            const headline = raw[0] || '';
            const bullets = raw.slice(1);
            const issues = [];
            const headlineWords = headline.trim().split(/\\s+/).filter(Boolean).length;
            if (headlineWords > 12) {{
                issues.push('Headline is ' + headlineWords + ' words (recommended ≤ 12 words for concise tone).');
            }}
            if (bullets.length > 4) {{
                issues.push('Contains ' + bullets.length + ' bullets (brand rule caps bullets at max 4 per slide).');
            }}
            bullets.forEach((b, i) => {{
                const bw = b.replace(/^[-*•]\\s*/, '').split(/\\s+/).filter(Boolean).length;
                if (bw > 22) {{
                    issues.push('Bullet #' + (i + 1) + ' has ' + bw + ' words (recommended ≤ 22 words).');
                }}
            }});
            const box = document.getElementById('linterOutput');
            if (issues.length === 0) {{
                box.innerHTML = '<div style="color:#34D399;font-weight:700;font-size:1.1rem;">✓ 100% On-Brand</div>' +
                    '<p style="margin-top:8px;color:#CBD5E1;">Headline (' + headlineWords + ' words) and ' +
                    bullets.length + ' bullets pass all density and tone guardrails.</p>';
            }} else {{
                box.innerHTML = '<div style="color:#F87171;font-weight:700;font-size:1.1rem;">⚠ ' + issues.length + ' Brand Guardrail Violation(s)</div>' +
                    '<ul style="margin-top:10px;padding-left:20px;color:#FCA5A5;">' +
                    issues.map(x => '<li>' + x + '</li>').join('') + '</ul>';
            }}
        }}
        runLiveLinter();
    </script>
</body>
</html>
"""


def build_brand_design_kit(
    brand: BrandMaster,
    output_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Compile and save all per-brand design consistency tools & workbench files."""
    base_dir = Path(output_dir) if output_dir else DEFAULT_KITS_DIR
    if not base_dir.is_absolute():
        base_dir = PROJECT_ROOT / base_dir

    kit_dir = base_dir / brand.brand_id
    kit_dir.mkdir(parents=True, exist_ok=True)

    wcag_report = audit_color_accessibility(brand)
    css_text = generate_brand_css(brand)
    tailwind_js = generate_tailwind_config(brand)
    w3c_tokens = generate_w3c_design_tokens(brand)
    workbench_html = generate_component_workbench_html(brand, wcag_report)

    css_path = kit_dir / "brand-tokens.css"
    tailwind_path = kit_dir / "tailwind.brand.config.js"
    tokens_path = kit_dir / "design-tokens.w3c.json"
    wcag_path = kit_dir / "wcag-audit.json"
    workbench_path = kit_dir / "component-library.html"

    css_path.write_text(css_text, encoding="utf-8")
    tailwind_path.write_text(tailwind_js, encoding="utf-8")
    tokens_path.write_text(json.dumps(w3c_tokens, indent=2) + "\n", encoding="utf-8")
    wcag_path.write_text(
        json.dumps(wcag_report.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )
    workbench_path.write_text(workbench_html, encoding="utf-8")

    return {
        "brand_id": brand.brand_id,
        "kit_dir": str(kit_dir),
        "css_path": str(css_path),
        "tailwind_config_path": str(tailwind_path),
        "w3c_tokens_path": str(tokens_path),
        "wcag_audit_path": str(wcag_path),
        "workbench_html_path": str(workbench_path),
        "workbench_preview_url": f"/outputs/brand_kits/{brand.brand_id}/component-library.html",
        "wcag_score": wcag_report.accessibility_score,
        "wcag_passed": wcag_report.overall_passed,
        "wcag_recommendations": wcag_report.recommendations,
    }
