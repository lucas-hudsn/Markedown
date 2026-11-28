"""Automated tests for the Unified Markedown Workspace Shell & API (`src/api/workspace_router.py`)."""

from __future__ import annotations

from fastapi.testclient import TestClient

from src.api.server import app

client = TestClient(app)


def test_unified_app_shell_and_static_assets_served() -> None:
    root_resp = client.get("/")
    assert root_resp.status_code == 200
    assert "text/html" in root_resp.headers.get("content-type", "")
    assert "Markedown" in root_resp.text
    assert "/app/app.js" in root_resp.text
    assert "/app/styles.css" in root_resp.text

    css_resp = client.get("/app/styles.css")
    assert css_resp.status_code == 200
    assert "--color-accent" in css_resp.text

    js_resp = client.get("/app/app.js")
    assert js_resp.status_code == 200
    assert "/api/workspace/brands" in js_resp.text


def test_workspace_status_returns_all_three_tracks() -> None:
    resp = client.get("/api/workspace/status")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["services"]["engine"]["online"] is True
    assert "onboarding" in data["services"]
    assert "platform" in data["services"]
    assert data["counts"]["brands"] >= 1


def test_workspace_brands_discovers_onboarding_and_sample_brands() -> None:
    resp = client.get("/api/workspace/brands")
    assert resp.status_code == 200
    data = resp.json()
    assert data["count"] >= 1
    brand_ids = {b["brand_id"] for b in data["brands"]}
    # Should pick up Sebastian's onboarding specimens/examples when present
    assert "telli" in brand_ids or "mustermann-prazisionstechnik" in brand_ids
    assert any(b["active"] for b in data["brands"])

    first = data["brands"][0]
    assert first["brand_path"]
    assert isinstance(first["palette"], list) and len(first["palette"]) >= 1
    assert 0 <= first["completeness_pct"] <= 100


def test_workspace_select_brand_and_path_traversal_guard() -> None:
    bad_resp = client.post(
        "/api/workspace/select-brand",
        json={"brand_path": "../../../../etc/passwd"},
    )
    assert bad_resp.status_code == 400

    brands_resp = client.get("/api/workspace/brands")
    target = brands_resp.json()["brands"][0]

    sel_resp = client.post(
        "/api/workspace/select-brand",
        json={
            "brand_path": target["brand_path"],
            "compile_kit": True,
            "sync_qontext": True,
        },
    )
    assert sel_resp.status_code == 200
    sel_data = sel_resp.json()
    assert sel_data["status"] == "selected"
    assert sel_data["brand_id"] == target["brand_id"]
    assert sel_data["design_kit"]["workbench_preview_url"].startswith("/outputs/brand_kits/")


def test_workspace_artifacts_index_and_slug_validation() -> None:
    bad_resp = client.get("/api/workspace/artifacts", params={"brand_id": "../../escape"})
    assert bad_resp.status_code == 400

    resp = client.get("/api/workspace/artifacts", params={"dedupe": "true", "limit": 50})
    assert resp.status_code == 200
    data = resp.json()
    assert isinstance(data["artifacts"], list)
    for item in data["artifacts"]:
        assert item["preview_url"].startswith("/outputs/")
        assert 0 <= item["score"] <= 100


def test_workspace_qontext_endpoint_returns_brand_memory() -> None:
    resp = client.get("/api/workspace/qontext")
    assert resp.status_code == 200
    data = resp.json()
    assert data["brand_id"]
    assert isinstance(data["entries"], list)

    bad_resp = client.get("/api/workspace/qontext", params={"brand_id": "../secret"})
    assert bad_resp.status_code == 400
