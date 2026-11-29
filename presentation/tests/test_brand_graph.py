"""Comprehensive automated tests for Brand Knowledge Graph, Surface Drift Assessor & Local Graph Memory."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from src.api.server import app
from src.context import qontext_client as qontext_mod
from src.context.brand_store import (
    ONBOARDING_EXAMPLE_BRAND_PATH,
    SAMPLE_MASTER_BRAND_PATH,
    TELLI_MASTER_BRAND_PATH,
    load_brand,
)
from src.context.local_graph_memory import LocalGraphMemory
from src.context.qontext_client import QontextClient
from src.design_tools.brand_graph import (
    build_brand_graph,
    extract_neighborhood,
    filter_graph_by_lens,
    format_brand_graph_markdown,
    simulate_brand_graph_patch,
)
from src.design_tools.surface_assessor import (
    assess_platform_surfaces,
    extract_surface_signature,
    validate_public_http_url,
)
from src.models.brand import BrandMaster, BrandPatchRequest

REPO_ROOT = Path(__file__).resolve().parents[2]
TELLI_ONBOARDING_BRAND = (
    REPO_ROOT / "onboarding" / "local-examples" / "telli" / "output" / "master_brand.json"
)


# ---------------------------------------------------------------------------
# 1. Brand Knowledge Graph Compiler & 5 Diagnostics
# ---------------------------------------------------------------------------


def test_build_brand_graph_against_real_fixtures() -> None:
    fixtures = [SAMPLE_MASTER_BRAND_PATH, ONBOARDING_EXAMPLE_BRAND_PATH]
    if TELLI_ONBOARDING_BRAND.is_file():
        fixtures.append(TELLI_ONBOARDING_BRAND)
    elif TELLI_MASTER_BRAND_PATH.is_file():
        fixtures.append(TELLI_MASTER_BRAND_PATH)

    for path in fixtures:
        brand = load_brand(path)
        snap = build_brand_graph(brand, brand_path=path, include_clickhouse=False)
        assert snap.brand_id == brand.brand_id
        assert snap.diagnostics.total_nodes == len(snap.nodes)
        assert snap.diagnostics.total_edges == len(snap.edges)
        assert 0 <= snap.diagnostics.cohesion_score <= 100
        assert snap.diagnostics.layer_counts["token"] >= 7
        assert snap.diagnostics.layer_counts["design_system"] >= 1
        assert snap.graph_hash

        # Verify brand-graph.md formatter produces grounded sections
        md = format_brand_graph_markdown(snap)
        assert f"# Brand Knowledge Graph: {brand.identity.name}" in md
        assert "## Top Blast-Radius Hubs" in md
        assert "## Fragile Unconfirmed Hubs" in md


def test_telli_fixture_surfaces_fragile_hubs_and_web_font_rogues() -> None:
    if not TELLI_ONBOARDING_BRAND.is_file():
        pytest.skip("telli onboarding fixture not present")

    brand = load_brand(TELLI_ONBOARDING_BRAND)
    snap = build_brand_graph(brand, brand_path=TELLI_ONBOARDING_BRAND, include_clickhouse=False)

    # telli has sibling design-systems/*.json, 8 sources, parked question on color.text, and extra web_fonts
    assert snap.diagnostics.layer_counts["source"] >= 8
    assert snap.diagnostics.layer_counts["design_system"] >= 8
    fragile_ids = {fh.node_id for fh in snap.diagnostics.fragile_hubs}
    assert "token:color:text_primary" in fragile_ids
    # Extra loaded web fonts (Inter Variable / Instrument Serif) flagged as rogues
    rogue_vals = {r.value for r in snap.diagnostics.rogues}
    assert "Inter Variable" in rogue_vals or "Instrument Serif" in rogue_vals

    # Lens projections work cleanly
    conflicts_view = filter_graph_by_lens(snap, "conflicts")
    assert conflicts_view.lens == "conflicts"
    assert len(conflicts_view.nodes) <= len(snap.nodes)

    blast_view = filter_graph_by_lens(snap, "blast_radius")
    assert all(n.layer in {"token", "rule", "design_system", "artifact"} for n in blast_view.nodes)

    surface_view = filter_graph_by_lens(snap, "surface_map")
    assert all(n.layer in {"source", "unit_variant", "token"} for n in surface_view.nodes)


def test_diagnostics_detect_contradictions_avoid_violations_and_variants() -> None:
    raw = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH).model_dump(mode="json")
    # Force an avoid violation (#0050D8 in avoid.colors), a look_reading disagreement, and an observed variant drift
    raw["onboarding"]["avoid"]["colors"] = ["#0050D8"]
    raw["onboarding"]["look_readings"] = [
        {
            "source": "offer-sample.pdf",
            "style": "dense-grid",
            "density_seen": "dense",
            "density_measured": "airy",
            "agreed": False,
        }
    ]
    raw["variants"] = {
        "schema": "markedown.variants/v0.1",
        "units": [
            {"id": "corp", "name": "Corporate", "parent": None, "inherits": "all"},
            {"id": "eu-sales", "name": "EU Sales", "parent": "corp", "inherits": "all"},
        ],
        "overlays": [
            {
                "scope": {"unit": "eu-sales", "channel": "slides"},
                "set": {"color.accent": "#FF8C00"},
                "status": "confirmed",
            }
        ],
        "observed": [
            {
                "scope": {"channel": "web"},
                "field": "color.primary",
                "value": "#E11D48",
            }
        ],
    }

    brand = BrandMaster.model_validate(raw)
    snap = build_brand_graph(
        brand,
        artifacts=[
            {
                "id": "deck-q4",
                "name": "Q4 Investor Pitch",
                "category": "Decks",
                "design_system_id": "presentation",
                "score": 92,
                "status": "Approved",
            }
        ],
        include_clickhouse=False,
    )
    categories = {c.category for c in snap.diagnostics.conflicts}
    assert "avoid_violation" in categories
    assert "source_contradiction" in categories
    assert "variant_drift" in categories
    assert snap.diagnostics.layer_counts["unit_variant"] >= 4
    assert snap.diagnostics.layer_counts["artifact"] == 1

    # Neighborhood traversal on primary token reaches upstream sources and downstream design systems/artifacts
    ego = extract_neighborhood(snap, "token:color:primary", hops=2)
    assert ego.center_node_id == "token:color:primary"
    assert len(ego.downstream_ids) >= 1
    assert any(nid.startswith("ds:") for nid in ego.downstream_ids)


def test_what_if_patch_simulator_detects_wcag_regression_without_mutation() -> None:
    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    original_primary = brand.visuals.colors.primary

    # Replace dark/strong primary (#0050D8) with very light pastel (#E5E7EB) -> white text on primary fails WCAG
    sim = simulate_brand_graph_patch(
        brand,
        BrandPatchRequest(visuals={"colors": {"primary": "#E5E7EB"}}),
        brand_path=ONBOARDING_EXAMPLE_BRAND_PATH,
        include_clickhouse=False,
    )
    assert brand.visuals.colors.primary == original_primary
    assert len(sim.changed_tokens) >= 1
    assert len(sim.affected_design_systems) >= 1
    regressed = [f for f in sim.contrast_flips if f.direction == "regressed"]
    assert len(regressed) >= 1
    assert sim.risk_level == "high"


# ---------------------------------------------------------------------------
# 2. Local Qontext-Like Knowledge Graph Memory Backend (Zero API Key)
# ---------------------------------------------------------------------------


def test_local_graph_memory_sqlite_fts5_and_graph_rag(tmp_path: Path) -> None:
    brand = load_brand(SAMPLE_MASTER_BRAND_PATH)
    memory = LocalGraphMemory(base_dir=tmp_path / "qontext_memory")

    snap = build_brand_graph(brand, include_clickhouse=False)
    ingest_receipt = memory.ingest_brand_graph(brand, snapshot=snap)
    assert ingest_receipt["nodes_ingested"] == len(snap.nodes)
    assert ingest_receipt["edges_ingested"] == len(snap.edges)
    assert ingest_receipt["episode_recorded"] is True

    # Re-ingesting identical graph deduplicates the brand_sync episode
    second_receipt = memory.ingest_brand_graph(brand, snapshot=snap)
    assert second_receipt["episode_recorded"] is False

    # Record an episodic learned rule
    ep = memory.record_episode(
        brand_id=brand.brand_id,
        episode_type="feedback_rule",
        summary="Executive deck review tightened primary accent rationing.",
        new_rules=["Never place Accent Amber text directly on white slide backgrounds."],
    )
    assert ep.episode_id.startswith("ep-")

    # Hybrid FTS5 + 1-hop Graph-RAG retrieval
    retrieved = memory.retrieve(brand.brand_id, "primary color contrast accent rule", top_k=5, hops=1)
    assert retrieved.brand_id == brand.brand_id
    assert retrieved.retrieval_mode in {"sqlite_fts5_graph_rag", "sqlite_term_graph_rag"}
    assert len(retrieved.matched_nodes) >= 1
    assert len(retrieved.connecting_edges) >= 1
    assert len(retrieved.episodes) >= 1
    assert "Retrieved Brand Knowledge" in retrieved.context_markdown

    episodes = memory.list_episodes(brand.brand_id, limit=10)
    assert len(episodes) >= 2
    stats = memory.get_stats(brand.brand_id)
    assert stats.backend == "local_graph_memory"
    assert stats.brand_stats is not None
    assert stats.brand_stats["nodes"] >= len(snap.nodes)


def test_qontext_client_uses_local_graph_memory_without_api_key(tmp_path: Path) -> None:
    brand = load_brand(SAMPLE_MASTER_BRAND_PATH)
    client = QontextClient(api_key="", local_dir=tmp_path / "qontext_memory")
    receipt = client.sync_brand_to_qontext(brand)

    assert receipt["mode"] == "local_fallback"
    assert receipt["local_backend"] == "local_graph_memory"
    assert receipt["local_graph_ready"] is True
    assert (tmp_path / "qontext_memory" / brand.brand_id / "brand-graph.md").is_file()
    assert (tmp_path / "qontext_memory" / "brand_graph.sqlite").is_file()

    # Record artifact memory writes both markdown log and SQLite episode
    art_receipt = client.record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="pitch_deck",
        summary="Generated Series A pitch deck with 96% score.",
        new_rules=["Keep cover slide headline under 7 words."],
    )
    assert art_receipt["episode_id"] is not None

    ctx = client.query_brand_context(brand.brand_id, "cover slide headline primary color")
    assert "Local Brand Graph Memory" in ctx
    assert "Keep cover slide headline under 7 words." in ctx


# ---------------------------------------------------------------------------
# 3. External Surface Crawler & Drift Assessor (SSRF + MockTransport)
# ---------------------------------------------------------------------------


def test_surface_url_ssrf_guardrails() -> None:
    blocked = [
        "http://localhost:8000/admin",
        "http://127.0.0.1/secret",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.5/internal",
        "http://192.168.1.10/",
        "http://172.16.0.2/",
        "http://service.internal/api",
        "file:///etc/passwd",
        "https://user:pass@example.com/",
    ]
    for bad_url in blocked:
        with pytest.raises(ValueError):
            validate_public_http_url(bad_url, resolve_dns=False)

    assert validate_public_http_url("example.com/pricing", resolve_dns=False) == "https://example.com/pricing"


def test_surface_signature_and_cross_surface_drift_clustering() -> None:
    home_html = """
    <html>
      <head>
        <title>Acme Precision | Industrial Motion</title>
        <meta name="description" content="Precision actuators for automated lines." />
        <meta name="theme-color" content="#0050D8" />
        <link rel="stylesheet" href="/assets/brand.css" />
      </head>
      <body>
        <h1>Precision Motion Built to Last</h1>
        <a class="btn" href="/pricing">View Pricing</a>
        <a href="/docs">Documentation</a>
        <a href="/careers">Careers</a>
        <p>Engineered for 99.9% uptime across automotive assembly lines.</p>
      </body>
    </html>
    """
    brand_css = """
    :root {
      --brand-primary: #0050D8;
      --brand-accent: #FFB000;
      --brand-bg: #FFFFFF;
    }
    body { font-family: 'Helvetica Neue', sans-serif; color: #1F2933; background: #FFFFFF; }
    """
    pricing_html = """
    <html>
      <head>
        <title>Pricing | Acme Precision</title>
        <style>
          body { font-family: 'Helvetica Neue', sans-serif; color: #1F2933; background: #FFFFFF; }
          .cta { background: #0050D8; color: #FFFFFF; }
        </style>
      </head>
      <body><h1>Transparent Enterprise Pricing</h1><p>Clear tiers for factory deployments.</p></body>
    </html>
    """
    rogue_careers_html = """
    <html>
      <head>
        <title>Careers | Join Us!</title>
        <style>
          body { font-family: 'Comic Sans MS', Arial, sans-serif; background: #FF00AA; color: #00FF88; }
          .banner { background: #8A2BE2; }
        </style>
      </head>
      <body>
        <h1>Join our world-class synergy team!</h1>
        <p>We are a revolutionary synergy best-in-class solution with disruptive innovation!!!!!!!</p>
      </body>
    </html>
    """

    sig = extract_surface_signature("https://acme-example.com/", home_html, stylesheets=[brand_css])
    assert sig.route_role == "homepage"
    assert "#0050D8" in sig.colors
    assert "Helvetica Neue" in sig.fonts
    assert "https://acme-example.com/pricing" in sig.discovered_links

    routes = {
        "https://acme-example.com/": (200, "text/html", home_html),
        "https://acme-example.com/assets/brand.css": (200, "text/css", brand_css),
        "https://acme-example.com/pricing": (200, "text/html", pricing_html),
        "https://acme-example.com/careers": (200, "text/html", rogue_careers_html),
        "https://acme-example.com/docs": (200, "text/html", pricing_html),
    }

    def handler(request: httpx.Request) -> httpx.Response:
        key = str(request.url)
        if key in routes:
            status, ctype, body = routes[key]
            return httpx.Response(status, headers={"content-type": ctype}, text=body)
        return httpx.Response(404, text="not found")

    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    report, graph = assess_platform_surfaces(
        root_url="https://acme-example.com/",
        brand=brand,
        discover_links=True,
        max_pages=4,
        transport=httpx.MockTransport(handler),
        resolve_dns=False,
    )

    assert report.surfaces_crawled == 4
    by_role = {s.route_role: s for s in report.surfaces}
    assert by_role["homepage"].cluster == "on_brand"
    assert by_role["careers"].cluster == "off_brand_outlier"
    assert by_role["careers"].alignment_score < by_role["homepage"].alignment_score
    assert len(by_role["careers"].rogue_colors) >= 1
    assert len(by_role["careers"].cliche_hits) >= 1

    # Merged graph contains crawled surfaces and drift conflicts
    assert any(n.kind == "crawled_surface" for n in graph.nodes)
    assert any(e.kind == "drifts_from" for e in graph.edges)
    assert any(c.category == "surface_drift" for c in graph.diagnostics.conflicts)


# ---------------------------------------------------------------------------
# 4. FastAPI Brand Graph & Local Memory Endpoints
# ---------------------------------------------------------------------------


def test_brand_graph_and_local_memory_api_endpoints(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    isolated_qontext = QontextClient(api_key="", local_dir=tmp_path / "qontext_memory")
    monkeypatch.setattr(qontext_mod, "_DEFAULT_CLIENT", isolated_qontext)
    client = TestClient(app)

    brand_path_str = str(ONBOARDING_EXAMPLE_BRAND_PATH)

    # 1. GET /api/brand/graph
    resp = client.get(
        "/api/brand/graph",
        params={"brand_path": brand_path_str, "include_clickhouse": "false"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["brand_id"] == "mustermann-prazisionstechnik"
    assert body["diagnostics"]["total_nodes"] == len(body["nodes"])
    assert body["memory"]["backend"] == "local_graph_memory"

    # 2. GET /api/brand/graph/neighborhood/{node_id}
    nb_resp = client.get(
        "/api/brand/graph/neighborhood/token:color:primary",
        params={"brand_path": brand_path_str, "hops": 1, "include_clickhouse": "false"},
    )
    assert nb_resp.status_code == 200
    assert nb_resp.json()["center_node_id"] == "token:color:primary"

    # 3. POST /api/brand/graph/simulate-patch
    sim_resp = client.post(
        "/api/brand/graph/simulate-patch",
        json={
            "brand_path": brand_path_str,
            "patch": {"visuals": {"colors": {"primary": "#F1F5F9"}}},
        },
    )
    assert sim_resp.status_code == 200
    sim_body = sim_resp.json()
    assert sim_body["risk_level"] == "high"
    assert len(sim_body["contrast_flips"]) >= 1

    # 4. POST /api/brand/memory/ingest (explicit episode)
    ing_resp = client.post(
        "/api/brand/memory/ingest",
        json={
            "brand_path": brand_path_str,
            "episode_type": "feedback_rule",
            "summary": "Board requested high-contrast steel blue headers.",
            "new_rules": ["Always use #0050D8 on light paper surfaces for executive headers."],
        },
    )
    assert ing_resp.status_code == 200
    assert ing_resp.json()["status"] == "episode_recorded"

    # 5. POST /api/brand/memory/retrieve
    ret_resp = client.post(
        "/api/brand/memory/retrieve",
        json={
            "brand_path": brand_path_str,
            "query": "executive headers Signal Blue contrast",
            "top_k": 5,
            "hops": 1,
        },
    )
    assert ret_resp.status_code == 200
    ret_body = ret_resp.json()
    assert len(ret_body["matched_nodes"]) >= 1
    assert "Retrieved Brand Knowledge" in ret_body["context_markdown"]

    # 6. GET /api/brand/memory/episodes & stats
    ep_resp = client.get("/api/brand/memory/episodes", params={"brand_path": brand_path_str})
    assert ep_resp.status_code == 200
    assert ep_resp.json()["count"] >= 2

    stats_resp = client.get(
        "/api/brand/memory/stats",
        params={"brand_id": "mustermann-prazisionstechnik"},
    )
    assert stats_resp.status_code == 200
    assert stats_resp.json()["backend"] == "local_graph_memory"
    assert stats_resp.json()["brand_stats"]["nodes"] >= 10

    # 7. SSRF blocked on assess-surfaces endpoint (returns clean 400 via ValueError handler)
    ssrf_resp = client.post(
        "/api/brand/graph/assess-surfaces",
        json={"root_url": "http://127.0.0.1:8000/api/health", "brand_path": brand_path_str},
    )
    assert ssrf_resp.status_code == 400


def test_unified_app_serves_brand_graph_explorer_and_local_memory_ui() -> None:
    """Verify the Unified Studio UI serves the Brand Graph explorer, What-If bar, surface crawler, and memory panel."""
    client = TestClient(app)
    html_resp = client.get("/")
    assert html_resp.status_code == 200
    html = html_resp.text
    for hook in (
        'data-nav="graph"',
        'id="view-graph"',
        'id="graph-memory-badge"',
        'id="graph-lens-bar"',
        'id="graph-whatif-bar"',
        'id="graph-surface-bar"',
        'id="graph-canvas-viewport"',
        'id="graph-inspector-body"',
        '<script src="/app/modules/brand_graph_ui.js"></script>',
    ):
        assert hook in html, f"Missing Brand Graph DOM hook: {hook}"

    js_resp = client.get("/app/modules/brand_graph_ui.js")
    assert js_resp.status_code == 200
    assert "createBrandGraphController" in js_resp.text
    assert "/api/brand/graph/simulate-patch" in js_resp.text
    assert "/api/brand/graph/assess-surfaces" in js_resp.text
    assert "/api/brand/memory/retrieve" in js_resp.text

    css_resp = client.get("/app/styles.css")
    assert css_resp.status_code == 200
    assert ".graph-split" in css_resp.text
    assert ".graph-node" in css_resp.text

