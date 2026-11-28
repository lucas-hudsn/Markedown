"""Security Regression Suite aligned with Aikido Security SAST / SCA / OWASP checks."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from src.api.server import app
from src.context.brand_store import load_brand
from src.context.qontext_client import QontextClient
from src.design_tools.design_md import lint_svg_against_design_md, sanitize_svg_tokens
from src.models.brand import BrandMaster
from src.models.presentation import Slide, SlideDeck
from src.renderers.html_deck import render_deck_to_html
from src.security import (
    get_cors_settings,
    parse_svg_xml_safely,
    resolve_safe_asset_path,
    resolve_safe_brand_path,
    sanitize_css_token,
    sanitize_svg_security,
    sanitize_url,
    validate_onboarding_base_url,
    validate_safe_slug,
    validate_session_id,
)

SRC_ROOT = Path(__file__).resolve().parents[1] / "src"
client = TestClient(app)


# ---------------------------------------------------------------------------
# 1. CORS & OWASP Security Headers
# ---------------------------------------------------------------------------


def test_cors_blocks_wildcard_with_credentials_and_restricts_origins(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("CORS_ALLOW_ORIGINS", raising=False)
    origins, creds = get_cors_settings()
    assert "*" not in origins
    assert creds is True
    assert "http://localhost:3200" in origins

    monkeypatch.setenv("CORS_ALLOW_ORIGINS", "*")
    wildcard_origins, wildcard_creds = get_cors_settings()
    assert wildcard_origins == ["*"]
    assert wildcard_creds is False

    # Verify live middleware allows known local dashboard origin and rejects unknown origin
    ok_resp = client.get("/api/health", headers={"Origin": "http://localhost:3200"})
    assert ok_resp.status_code == 200
    assert ok_resp.headers.get("access-control-allow-origin") == "http://localhost:3200"

    blocked_resp = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert blocked_resp.status_code == 200
    assert blocked_resp.headers.get("access-control-allow-origin") is None


def test_owasp_security_headers_present_on_api_responses() -> None:
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.headers.get("x-content-type-options") == "nosniff"
    assert resp.headers.get("x-frame-options") == "SAMEORIGIN"
    assert resp.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
    assert "camera=()" in (resp.headers.get("permissions-policy") or "")
    assert resp.headers.get("cross-origin-resource-policy") == "same-site"
    assert resp.headers.get("cache-control") == "no-store"


# ---------------------------------------------------------------------------
# 2. Path Traversal & Slug Containment (CWE-22)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_path",
    [
        "/etc/passwd",
        "../../../../etc/passwd",
        "../.env",
        ".env",
        "data/../.env",
        "/etc/hosts.json",
    ],
)
def test_brand_path_traversal_blocked_on_endpoints(bad_path: str) -> None:
    with pytest.raises(ValueError):
        resolve_safe_brand_path(bad_path)

    resp_lint = client.post("/api/brand/lint", json={"brand_path": bad_path})
    assert resp_lint.status_code == 400

    resp_dmd = client.get("/api/brand/design-md", params={"brand_path": bad_path})
    assert resp_dmd.status_code == 400

    resp_imp = client.post("/api/onboarding/import", json={"brand_path": bad_path})
    assert resp_imp.status_code == 400


def test_deck_id_brand_id_and_asset_path_traversal_blocked() -> None:
    with pytest.raises(ValueError):
        validate_safe_slug("../../escape", "deck_id")

    with pytest.raises(ValidationError):
        BrandMaster.model_validate(
            {
                "brand_id": "../../escape",
                "identity": {"name": "Bad Brand"},
            }
        )

    qc = QontextClient()
    with pytest.raises(ValueError):
        qc._brand_dir("../../escape")

    assert resolve_safe_asset_path("/outputs/../../etc/passwd") is None
    assert resolve_safe_asset_path("/etc/passwd") is None
    assert resolve_safe_asset_path("outputs/../../.env") is None

    regen_resp = client.post(
        "/api/generate/presentation/slide/slide-1/regenerate",
        json={"instruction": "Make darker", "deck_id": "../../etc"},
    )
    assert regen_resp.status_code == 400

    artifact_resp = client.post(
        "/api/critic/artifact",
        json={"asset_path": "/outputs/../../etc/passwd", "artifact_type": "svg"},
    )
    assert artifact_resp.status_code == 400


def test_missing_deck_error_does_not_leak_filesystem_paths() -> None:
    resp = client.post(
        "/api/generate/presentation/slide/slide-1/regenerate",
        json={"instruction": "Make punchier", "deck_id": "nonexistent-deck-xyz"},
    )
    assert resp.status_code == 404
    detail = resp.json().get("detail", "")
    assert "/Users/" not in detail
    assert "/home/" not in detail
    assert "deck.json" not in detail


# ---------------------------------------------------------------------------
# 3. SSRF & Query Injection Defense (CWE-918)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_url",
    [
        "http://169.254.169.254",
        "http://metadata.google.internal",
        "https://evil.example",
        "file:///etc/passwd",
        "http://user:pass@localhost:3100",
        "http://localhost:3100/extra/path",
        "http://localhost:9999",
    ],
)
def test_ssrf_blocked_on_onboarding_import(bad_url: str) -> None:
    with pytest.raises(ValueError):
        validate_onboarding_base_url(bad_url)

    resp = client.post(
        "/api/onboarding/import",
        json={"session_id": "abcd1234", "onboarding_url": bad_url},
    )
    assert resp.status_code == 400


def test_session_id_injection_blocked() -> None:
    for bad_sid in ["abc&admin=true", "../secret", "a b", "x"]:
        with pytest.raises(ValueError):
            validate_session_id(bad_sid)

    resp = client.post(
        "/api/onboarding/import",
        json={"session_id": "abc&admin=1", "onboarding_url": "http://localhost:3100"},
    )
    assert resp.status_code == 400


# ---------------------------------------------------------------------------
# 4. XML / XXE Elimination (CWE-611)
# ---------------------------------------------------------------------------


def test_svg_xml_parser_blocks_xxe_and_dtd_expansion() -> None:
    xxe_svg = (
        '<?xml version="1.0"?>'
        '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>'
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text>&xxe;</text></svg>'
    )
    with pytest.raises(ValueError):
        parse_svg_xml_safely(xxe_svg)

    brand = load_brand()
    lint_report = lint_svg_against_design_md(brand, xxe_svg, artifact_label="xxe.svg")
    assert lint_report.passed is False
    assert any(i.code in {"INVALID_SVG_ROOT", "MALFORMED_SVG_XML"} for i in lint_report.issues)


def test_no_stdlib_elementtree_imports_in_src() -> None:
    for py_file in SRC_ROOT.rglob("*.py"):
        text = py_file.read_text(encoding="utf-8")
        assert "xml.etree.ElementTree" not in text, f"Unsafe xml.etree.ElementTree found in {py_file}"


# ---------------------------------------------------------------------------
# 5. XSS, SVG Active Content & CSS Breakout Defense (CWE-79)
# ---------------------------------------------------------------------------


def test_svg_security_sanitizer_strips_scripts_handlers_and_js_uris() -> None:
    brand = load_brand()
    malicious_svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" onload="alert(1)">'
        "<script>alert('xss')</script>"
        "<foreignObject><body><img src=x onerror=alert(2)></body></foreignObject>"
        '<a xlink:href="javascript:alert(3)"><rect width="100" height="100" fill="#0050D8" onclick="evil()"/></a>'
        "</svg>"
    )
    cleaned = sanitize_svg_tokens(brand, sanitize_svg_security(malicious_svg))
    assert "<script" not in cleaned.lower()
    assert "foreignobject" not in cleaned.lower()
    assert "onload=" not in cleaned.lower()
    assert "onclick=" not in cleaned.lower()
    assert "javascript:" not in cleaned.lower()
    assert "<rect" in cleaned


def test_url_and_css_sanitizers_block_xss_vectors() -> None:
    assert sanitize_url("javascript:alert(1)") == ""
    assert sanitize_url("vbscript:msgbox(1)") == ""
    assert sanitize_url("data:text/html,<script>alert(1)</script>", allow_data_image=True) == ""
    assert sanitize_url("//evil.example/payload.png") == ""
    assert sanitize_url("https://example.com/ok") == "https://example.com/ok"
    assert sanitize_url("/outputs/assets/logo.svg") == "/outputs/assets/logo.svg"
    assert sanitize_url("data:image/png;base64,iVBORw0KGgo=", allow_data_image=True).startswith(
        "data:image/png;base64,"
    )

    css_safe = sanitize_css_token("12px; }</style><script>alert(1)</script>")
    assert "</style>" not in css_safe.lower()
    assert "<script" not in css_safe.lower()


def test_html_deck_escapes_urls_and_blocks_javascript_links() -> None:
    brand = load_brand()
    deck = SlideDeck(
        deck_id="security-xss-deck",
        brand_id=brand.brand_id,
        title="Security Check <script>alert(1)</script>",
        slides=[
            Slide(
                slide_id="slide-1",
                layout_type="hero_title",
                theme_variant="dark",
                headline="Clean Title",
                image_url='https://cdn.example.com/img.png" onerror="alert(1)',
            ),
            Slide(
                slide_id="slide-2",
                layout_type="closing_cta",
                theme_variant="dark",
                headline="Contact Us",
                cta_label="Visit",
                cta_url="javascript:alert(1)",
            ),
        ],
    )
    rendered = render_deck_to_html(deck, brand)
    assert "javascript:alert(1)" not in rendered
    assert 'onerror="alert(1)"' not in rendered
    assert "<script>alert(1)</script>" not in rendered


# ---------------------------------------------------------------------------
# 6. Secret-in-URL & Subprocess / Tempfile Static Guards
# ---------------------------------------------------------------------------


def test_gemini_client_uses_header_not_query_param_for_api_key() -> None:
    src = (SRC_ROOT / "agents" / "gemini_client.py").read_text(encoding="utf-8")
    assert "?key=" not in src
    assert "x-goog-api-key" in src


def test_slide_layout_extractor_avoids_hardcoded_tmp_and_swift_interpolation() -> None:
    src = (SRC_ROOT / "design_tools" / "slide_layout_extractor.py").read_text(encoding="utf-8")
    tmp_prefix = "/" + "tmp"
    assert f'"{tmp_prefix}"' not in src
    assert f"{tmp_prefix}/clang-cache" not in src
    assert f"{tmp_prefix}/swift-cache" not in src
    assert "CommandLine.arguments[1]" in src
    assert "shutil.which" in src
