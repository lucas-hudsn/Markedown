"""UI contract tests for Markedown's modular Unified Studio shell, Gallery search/filters, and Compliance scorecard."""

from __future__ import annotations

from fastapi.testclient import TestClient
from src.api.server import app

client = TestClient(app)


def test_unified_hub_serves_modular_scripts_and_gallery_ux_elements() -> None:
    """Verify `index.html` loads all modular scripts before `app.js` and exposes Gallery/Studio hooks."""
    resp = client.get("/")
    assert resp.status_code == 200
    assert "text/html" in resp.headers.get("content-type", "")
    html = resp.text

    required_scripts = (
        '<script src="/app/modules/api_utils.js"></script>',
        '<script src="/app/modules/command_palette.js"></script>',
        '<script src="/app/modules/advisor_ui.js"></script>',
        '<script src="/app/modules/gallery_view.js"></script>',
        '<script src="/app/modules/studio_workflows.js"></script>',
        '<script src="/app/app.js"></script>',
    )
    positions = []
    for tag in required_scripts:
        idx = html.find(tag)
        assert idx != -1, f"Missing script tag {tag} in index.html"
        positions.append(idx)
    assert positions == sorted(positions), "Modular scripts must load in order before /app/app.js"

    for dom_hook in (
        'id="gallery-search"',
        'id="gallery-search-clear"',
        'id="gallery-filters"',
        'id="gallery-grid"',
        'id="gallery-empty-state"',
        'id="btn-gallery-reset-filters"',
        'id="gallery-tbody"',
        'data-cat="Presentations"',
        'data-cat="Documents"',
        'data-cat="SVGs"',
        'data-cat="Collateral"',
        'data-cat="Landing"',
        'data-cat="Merch"',
        'aria-pressed="true"',
        'id="studio-decision-card"',
        'id="workflow-stepper"',
        'id="studio-hitl-drawer"',
        'id="studio-run-history"',
    ):
        assert dom_hook in html, f"Missing expected DOM hook {dom_hook} in index.html"


def test_gallery_and_studio_modules_served_with_expected_exports_and_slim_app_js() -> None:
    """Verify extracted zero-build JS modules are served and `app.js` stays modular and lean."""
    gal_resp = client.get("/app/modules/gallery_view.js")
    assert gal_resp.status_code == 200
    gal_js = gal_resp.text
    assert "createGalleryController" in gal_js
    assert "window.MarkedownModules.createGalleryController" in gal_js
    assert "buildComplianceBadges" in gal_js
    assert "DESIGN.md" in gal_js
    assert "WCAG AA" in gal_js
    assert "ΔE00 OK" in gal_js
    assert "btn-gallery-reset-filters" in gal_js

    studio_resp = client.get("/app/modules/studio_workflows.js")
    assert studio_resp.status_code == 200
    studio_js = studio_resp.text
    assert "createWorkflowStudioController" in studio_js
    assert "window.MarkedownModules.createWorkflowStudioController" in studio_js
    assert "buildDeterministicAuditFindings" in studio_js
    assert "fetchDurableWorkflowRunWithRetry" in studio_js
    assert "renderDecisionScorecard" in studio_js
    assert "renderHitlDrawer" in studio_js
    assert "scorecard-findings" in studio_js

    app_resp = client.get("/app/app.js")
    assert app_resp.status_code == 200
    app_js = app_resp.text
    assert "createGalleryController" in app_js
    assert "createWorkflowStudioController" in app_js
    assert "markedown:select-brand" in app_js
    assert "commandPalette" in app_js
    assert len(app_js.splitlines()) < 1500, "app.js should remain modular after controller extraction"


def test_editorial_gallery_and_compliance_css_rules_present() -> None:
    """Verify `styles.css` defines Sebastian's Attio palette, Gallery toolbar, compliance pills, Graph UI, and <=980px rules."""
    css_resp = client.get("/app/styles.css")
    assert css_resp.status_code == 200
    css = css_resp.text

    for token in (
        ".gallery-toolbar",
        ".gallery-search-input",
        ".gallery-chip[aria-pressed=\"true\"]",
        ".gallery-grid",
        ".gallery-empty-state",
        ".compliance-pill.ok",
        ".compliance-pill.warn",
        ".compliance-pill.err",
        ".scorecard-findings",
        ".graph-viewport",
        "#ffffff",
        "#fafafb",
        "#fbfbfb",
        "#101112",
        "#266df0",
        "#0fc27b",
        "@media (max-width: 980px)",
    ):
        assert token in css, f"Missing expected CSS rule/token {token} in styles.css"


def test_sebastian_onboarding_v4_variants_advisor_and_design_md_integration() -> None:
    """Verify BrandMaster resolves Sebastian's contextual variants and compiles advisor & variants into DESIGN.md."""
    from src.design_tools.design_md import compile_design_md, lint_design_md
    from src.models.brand import BrandMaster

    payload = {
        "brand_id": "sebastian-variant-co",
        "source_url": "https://sebastian-variant.example.com",
        "identity": {
            "name": "Variant Precision",
            "tagline": "Editorial clarity across every channel",
            "mission": "Deliver measurable precision across print and digital documents.",
            "target_audience": "Technical leaders",
            "tone_of_voice": ["Precise", "Direct"],
            "keywords": ["Precision", "Editorial"],
        },
        "visuals": {
            "colors": {
                "primary": "#16171A",
                "secondary": "#3C3F45",
                "accent": "#FF4A1C",
                "background": "#F3F0E8",
                "surface": "#FFFEFB",
                "text_primary": "#16171A",
                "text_secondary": "#575A61",
            },
            "typography": {
                "heading_font": "Georgia",
                "body_font": "Inter",
                "mono_font": "JetBrains Mono",
                "scale": {"h1": "32px", "h2": "22px", "body": "15px"},
            },
            "layout_preferences": {
                "border_radius": "10px",
                "style_archetype": "clean",
                "density": "airy",
            },
        },
        "variants": {
            "schema": "markedown.variants/v0.1",
            "channels": ["system", "document"],
            "falls_back": {"channel": {"office": "document", "system": "document"}},
            "precedence": {"look": ["unit", "channel", "locale", "audience"], "voice": ["audience", "locale", "unit", "channel"]},
            "overlays": [
                {
                    "scope": {"channel": "system"},
                    "set": {"visuals.colors.primary": "#004FE1"},
                    "replaces": {"visuals.colors.primary": "#16171A"},
                    "status": "confirmed",
                    "sources": ["ui-guide.pdf"],
                },
                {
                    "scope": {"channel": "document"},
                    "set": {"visuals.colors.primary": "#999999"},
                    "status": "observed",
                },
            ],
            "rules": [
                {"statement": "Use #004FE1 for primary in system.", "scope": {"channel": ["system"]}, "token": "color.primary"},
            ],
        },
        "onboarding": {
            "summary": "Editorial clarity across every channel.",
            "rule_set_version": 2,
            "advisor": {
                "why_offered": {"level": "thin", "signs": ["Only one source was read."], "found": ["front page"], "missing": ["brand guide"]},
                "answers": [{"pair": "direction", "shown": ["editorial", "bold", "quiet"], "choice": "editorial", "key": "A", "via": "click", "at": "2026-11-29T07:00:00Z"}],
            },
            "look_readings": [
                {"source": "home.html", "style": "clean", "density_seen": "airy", "density_measured": "airy", "text_share": 0.2, "agreed": True},
            ],
            "sources": [
                {"name": "ui-guide.pdf", "kind": "pdf", "pages": 4, "sha256": "abc123", "channel": "system", "locale": "de"},
            ],
        },
    }

    brand = BrandMaster.model_validate(payload)
    assert brand.visuals.colors.primary == "#16171A"
    assert brand.onboarding is not None
    assert brand.onboarding.sources[0].channel == "system"
    assert brand.onboarding.advisor is not None

    # Confirmed overlay applies for channel="system"; master remains immutable; observed overlay never applies
    resolved_sys = brand.resolve_context(channel="system")
    assert resolved_sys.visuals.colors.primary == "#004FE1"
    assert brand.visuals.colors.primary == "#16171A"

    resolved_doc = brand.resolve_context(channel="document")
    assert resolved_doc.visuals.colors.primary == "#16171A"

    md = compile_design_md(brand)
    assert "Onboarding Direction Preference:" in md
    assert "`editorial`" in md
    assert "Contextual Brand Variants" in md
    assert "#004FE1" in md
    lint = lint_design_md(md, brand)
    assert lint.valid, f"DESIGN.md lint failed: {lint.issues}"
