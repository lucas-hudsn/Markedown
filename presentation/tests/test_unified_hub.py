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
    """Verify `styles.css` defines Gallery toolbar, compliance pills, focus-visible, and <=980px rules."""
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
        "#7a8a5e",
        "#c67139",
        "@media (max-width: 980px)",
    ):
        assert token in css, f"Missing expected CSS rule/token {token} in styles.css"
