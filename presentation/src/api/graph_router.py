"""FastAPI Router for Brand Knowledge Graph, External Surface Drift Assessment & Local Graph Memory (`src/api/graph_router.py`).

Auto-mounted by `src/api/server.py` under `/api/brand/*` — automatically proxied by
Platform's SSRF-safe `/api/engine/[...path]/route.ts` (which allowlists `api/brand`):

Brand Graph endpoints:
1. `GET  /api/brand/graph`                       — Compile 6-layer Brand Graph + 5 diagnostics (lens-filterable)
2. `GET  /api/brand/graph/neighborhood/{node_id}` — Focused 1–2 hop upstream/downstream ego-graph
3. `POST /api/brand/graph/simulate-patch`        — What-If blast-radius & WCAG contrast-flip simulation
4. `POST /api/brand/graph/assess-surfaces`       — SSRF-safe external website multi-surface drift crawler

Local Qontext-Like Graph Memory endpoints (zero API key required):
5. `POST /api/brand/memory/ingest`               — Ingest brand graph or record explicit episode/rule
6. `POST /api/brand/memory/retrieve`             — Hybrid FTS5 BM25 + 1–2 hop Graph-RAG retrieval
7. `GET  /api/brand/memory/episodes`             — Chronological episodic memory timeline
8. `GET  /api/brand/memory/stats`                — SQLite WAL / FTS5 graph memory statistics
"""

from __future__ import annotations

import logging
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from src.context.brand_store import load_brand, load_brand_by_id
from src.context.local_graph_memory import LocalGraphMemory
from src.context.qontext_client import get_qontext_client
from src.design_tools.brand_graph import (
    GraphLens,
    build_brand_graph,
    extract_neighborhood,
    simulate_brand_graph_patch,
)
from src.design_tools.surface_assessor import assess_platform_surfaces
from src.models.brand import BrandMaster, BrandPatchRequest
from src.security import validate_safe_slug

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Brand Knowledge Graph & Local Graph Memory"])


def _memory_store() -> LocalGraphMemory:
    """Resolve the active `LocalGraphMemory` via `get_qontext_client()` so tests stay isolated."""
    return get_qontext_client().graph_memory


def _resolve_brand(brand_id: str | None = None, brand_path: str | None = None) -> BrandMaster:
    if brand_path:
        return load_brand(brand_path)
    if brand_id:
        safe_id = validate_safe_slug(brand_id, "brand_id")
        found = load_brand_by_id(safe_id)
        if found is None:
            raise HTTPException(status_code=404, detail=f"Brand '{safe_id}' not found.")
        return found
    return load_brand(None)


# ---------------------------------------------------------------------------
# Request Models
# ---------------------------------------------------------------------------


class SimulatePatchRequest(BaseModel):
    brand_id: str | None = None
    brand_path: str | None = None
    patch: BrandPatchRequest
    include_clickhouse: bool = False


class AssessSurfacesRequest(BaseModel):
    brand_id: str | None = None
    brand_path: str | None = None
    root_url: str | None = None
    urls: list[str] = Field(default_factory=list)
    discover_links: bool = True
    max_pages: int = Field(default=6, ge=1, le=10)
    use_active_brand_baseline: bool = True
    persist_to_memory: bool = True


class MemoryIngestRequest(BaseModel):
    brand_id: str | None = None
    brand_path: str | None = None
    episode_type: str | None = Field(
        default=None,
        description="Optional explicit episode type (e.g. 'feedback_rule', 'audit_note'). If omitted, syncs full Brand Graph.",
    )
    summary: str | None = None
    entity_ids: list[str] = Field(default_factory=list)
    new_rules: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class MemoryRetrieveRequest(BaseModel):
    brand_id: str | None = None
    brand_path: str | None = None
    query: str = Field(..., min_length=1, max_length=500)
    top_k: int = Field(default=6, ge=1, le=20)
    hops: int = Field(default=1, ge=1, le=2)


# ---------------------------------------------------------------------------
# Brand Graph Endpoints
# ---------------------------------------------------------------------------


@router.get("/api/brand/graph")
def get_brand_graph_endpoint(
    brand_id: Annotated[str | None, Query()] = None,
    brand_path: Annotated[str | None, Query()] = None,
    lens: Annotated[GraphLens, Query()] = "all",
    include_clickhouse: Annotated[bool, Query()] = True,
    persist: Annotated[bool, Query()] = True,
) -> dict[str, Any]:
    """Compile the deterministic 6-layer Brand Knowledge Graph and 5 diagnostics."""
    brand = _resolve_brand(brand_id=brand_id, brand_path=brand_path)
    full_snapshot = build_brand_graph(
        brand,
        brand_path=brand_path,
        include_clickhouse=include_clickhouse,
        lens="all",
    )
    if persist:
        try:
            qontext = get_qontext_client()
            docs = qontext.build_markdown_documents(brand)
            _memory_store().ingest_brand_graph(
                brand,
                snapshot=full_snapshot,
                documents=docs,
                record_sync_episode=True,
            )
        except (OSError, ValueError, RuntimeError) as exc:
            logger.debug("Skipping local graph memory persist on read: %s", exc)

    snapshot = (
        full_snapshot
        if lens == "all"
        else build_brand_graph(
            brand,
            brand_path=brand_path,
            include_clickhouse=include_clickhouse,
            lens=lens,
        )
    )
    mem_stats = _memory_store().get_stats(brand.brand_id).model_dump(mode="json")
    payload = snapshot.model_dump(mode="json")
    payload["memory"] = mem_stats
    return payload


@router.get("/api/brand/graph/neighborhood/{node_id:path}")
def get_brand_graph_neighborhood_endpoint(
    node_id: str,
    brand_id: Annotated[str | None, Query()] = None,
    brand_path: Annotated[str | None, Query()] = None,
    hops: Annotated[int, Query(ge=1, le=2)] = 1,
    include_clickhouse: Annotated[bool, Query()] = True,
) -> dict[str, Any]:
    """Return a focused 1–2 hop upstream/downstream ego-graph centered on `node_id`."""
    brand = _resolve_brand(brand_id=brand_id, brand_path=brand_path)
    snapshot = build_brand_graph(
        brand,
        brand_path=brand_path,
        include_clickhouse=include_clickhouse,
        lens="all",
    )
    try:
        neighborhood = extract_neighborhood(snapshot, node_id=node_id, hops=hops)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return neighborhood.model_dump(mode="json")


@router.post("/api/brand/graph/simulate-patch")
def simulate_brand_graph_patch_endpoint(request: SimulatePatchRequest) -> dict[str, Any]:
    """Run a non-mutating What-If blast-radius & WCAG contrast-flip simulation."""
    brand = _resolve_brand(brand_id=request.brand_id, brand_path=request.brand_path)
    sim = simulate_brand_graph_patch(
        brand,
        request.patch,
        brand_path=request.brand_path,
        include_clickhouse=request.include_clickhouse,
    )
    return sim.model_dump(mode="json")


@router.post("/api/brand/graph/assess-surfaces")
def assess_external_surfaces_endpoint(request: AssessSurfacesRequest) -> dict[str, Any]:
    """Crawl public website surfaces, score cross-surface brand drift, and emit a Brand Graph."""
    brand: BrandMaster | None = None
    if request.use_active_brand_baseline and (request.brand_id or request.brand_path or not request.root_url):
        brand = _resolve_brand(brand_id=request.brand_id, brand_path=request.brand_path)
    elif request.use_active_brand_baseline:
        try:
            brand = _resolve_brand(brand_id=request.brand_id, brand_path=request.brand_path)
        except (HTTPException, FileNotFoundError, ValueError, OSError) as exc:
            logger.debug("Falling back to homepage baseline for surface crawl: %s", exc)
            brand = None

    report, graph_snapshot = assess_platform_surfaces(
        root_url=request.root_url,
        urls=request.urls or None,
        brand=brand,
        discover_links=request.discover_links,
        max_pages=request.max_pages,
    )

    memory_receipt: dict[str, Any] | None = None
    if request.persist_to_memory:
        try:
            memory_receipt = _memory_store().ingest_surface_assessment(
                brand_id=report.brand_id,
                snapshot=graph_snapshot,
                summary=(
                    f"Assessed {report.surfaces_crawled} live surface(s) from {report.root_url}: "
                    f"cohesion {report.overall_cohesion_score}/100 "
                    f"({report.on_brand_count} on-brand, {report.minor_drift_count} minor drift, "
                    f"{report.outlier_count} outlier)."
                ),
                metadata={
                    "root_url": report.root_url,
                    "baseline_mode": report.baseline_mode,
                    "overall_cohesion_score": report.overall_cohesion_score,
                },
            )
        except (OSError, ValueError, RuntimeError) as exc:
            logger.debug("Skipping surface assessment memory persist: %s", exc)
            memory_receipt = None

    return {
        "report": report.model_dump(mode="json"),
        "graph": graph_snapshot.model_dump(mode="json"),
        "memory_receipt": memory_receipt,
    }


# ---------------------------------------------------------------------------
# Local Qontext-Like Graph Memory Endpoints (Zero API Key)
# ---------------------------------------------------------------------------


@router.post("/api/brand/memory/ingest")
def memory_ingest_endpoint(request: MemoryIngestRequest) -> dict[str, Any]:
    """Sync a full Brand Graph or append a custom temporal episode into Local Graph Memory."""
    brand = _resolve_brand(brand_id=request.brand_id, brand_path=request.brand_path)
    memory = _memory_store()

    if request.episode_type and request.summary:
        episode = memory.record_episode(
            brand_id=brand.brand_id,
            episode_type=request.episode_type,
            summary=request.summary,
            entity_ids=request.entity_ids,
            new_rules=request.new_rules,
            metadata=request.metadata,
        )
        return {
            "status": "episode_recorded",
            "episode": episode.model_dump(mode="json"),
            "stats": memory.get_stats(brand.brand_id).model_dump(mode="json"),
        }

    qontext_receipt = get_qontext_client().sync_brand_to_qontext(brand)
    return {
        "status": "synced",
        "receipt": qontext_receipt,
        "stats": memory.get_stats(brand.brand_id).model_dump(mode="json"),
    }


@router.post("/api/brand/memory/retrieve")
def memory_retrieve_endpoint(request: MemoryRetrieveRequest) -> dict[str, Any]:
    """Run Hybrid FTS5 BM25 + 1–2 hop Graph-RAG retrieval against Local Graph Memory."""
    brand = _resolve_brand(brand_id=request.brand_id, brand_path=request.brand_path)
    memory = _memory_store()
    if not memory.has_brand_data(brand.brand_id):
        get_qontext_client().sync_brand_to_qontext(brand)
    result = memory.retrieve(
        brand_id=brand.brand_id,
        query=request.query,
        top_k=request.top_k,
        hops=request.hops,
    )
    return result.model_dump(mode="json")


@router.get("/api/brand/memory/episodes")
def memory_episodes_endpoint(
    brand_id: Annotated[str | None, Query()] = None,
    brand_path: Annotated[str | None, Query()] = None,
    entity_id: Annotated[str | None, Query()] = None,
    episode_type: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> dict[str, Any]:
    """Return chronological episodic memory entries from Local Graph Memory."""
    brand = _resolve_brand(brand_id=brand_id, brand_path=brand_path)
    memory = _memory_store()
    if not memory.has_brand_data(brand.brand_id):
        get_qontext_client().sync_brand_to_qontext(brand)
    episodes = memory.list_episodes(
        brand_id=brand.brand_id,
        entity_id=entity_id,
        episode_type=episode_type,
        limit=limit,
    )
    return {
        "brand_id": brand.brand_id,
        "count": len(episodes),
        "episodes": [ep.model_dump(mode="json") for ep in episodes],
    }


@router.get("/api/brand/memory/stats")
def memory_stats_endpoint(
    brand_id: Annotated[str | None, Query()] = None,
) -> dict[str, Any]:
    """Return operational telemetry for the zero-API-key Local Graph Memory backend."""
    return _memory_store().get_stats(brand_id=brand_id).model_dump(mode="json")
