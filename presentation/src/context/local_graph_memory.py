"""Zero-API-Key Local Qontext-Like Knowledge Graph Memory Backend (`src/context/local_graph_memory.py`).

Replaces the need for an external Qontext API key with a fast, persistent, local
knowledge-graph memory store built strictly on Python stdlib `sqlite3` (WAL mode + FTS5 BM25):

1. **Typed Entity-Relationship Graph (`kg_nodes`, `kg_edges`)**:
   Stores the compiled 6-layer Brand Knowledge Graph (`source`, `unit_variant`, `token`,
   `rule`, `design_system`, `artifact`) plus crawled external surfaces and rogue tokens.
2. **Structured Document Mirror (`kg_documents`)**:
   Indexes `DESIGN.md`, `brand-identity.md`, `visual-tokens.md`, `voice-guidelines.md`,
   and `brand-graph.md` alongside human-readable files in `data/qontext_memory/<brand_id>/`.
3. **Temporal Episodic Memory (`kg_episodes`)**:
   Chronological log of brand syncs, generated artifacts, learned rules, user feedback,
   and external surface crawls — linked by entity IDs so agents can ask *"what changed?"*
   or *"when did we learn this rule?"*.
4. **Hybrid FTS5 BM25 + 1–2 Hop Graph-RAG Retrieval (`retrieve`)**:
   Matches seed nodes/documents/episodes via SQLite FTS5 BM25 (with automatic deterministic
   term-overlap fallback if SQLite was compiled without FTS5), then traverses `kg_edges`
   1–2 hops to surface connected provenance sources, WCAG contrast risks, conflicts, and
   downstream governed design systems.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import threading
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from src.design_tools.brand_graph import (
    BrandGraphEdge,
    BrandGraphNode,
    BrandGraphSnapshot,
    build_brand_graph,
    format_brand_graph_markdown,
)
from src.models.brand import BrandMaster
from src.security import resolve_contained_path, validate_safe_slug

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_QONTEXT_LOCAL_DIR = PROJECT_ROOT / os.getenv("QONTEXT_LOCAL_DIR", "data/qontext_memory")
DEFAULT_SQLITE_FILENAME = "brand_graph.sqlite"

_TOKEN_RE = re.compile(r"[a-zA-Z0-9_#-]{2,}")


def _utc_now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _sanitize_fts5_query(query: str) -> str:
    """Convert arbitrary user text into a safe FTS5 OR query (no syntax errors on punctuation)."""
    terms: list[str] = []
    seen: set[str] = set()
    for raw in _TOKEN_RE.findall(query or ""):
        cleaned = raw.strip().strip('"').strip("'").lstrip("#")
        low = cleaned.lower()
        if len(low) < 2 or low in {"the", "and", "for", "with", "that", "this", "from", "what", "our", "are"}:
            continue
        if low not in seen:
            seen.add(low)
            # Quote each token so hyphens or colons never trip FTS5 operators
            safe_tok = cleaned.replace('"', "")
            terms.append(f'"{safe_tok}"')
        if len(terms) >= 12:
            break
    return " OR ".join(terms)


# ---------------------------------------------------------------------------
# Public Pydantic Response Models
# ---------------------------------------------------------------------------


class MemoryEpisode(BaseModel):
    """Single chronological event stored in local episodic memory."""

    episode_id: str
    brand_id: str
    episode_type: str
    summary: str
    entity_ids: list[str] = Field(default_factory=list)
    rules: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: str


class MemoryDocumentHit(BaseModel):
    """Relevant markdown document excerpt returned by hybrid retrieval."""

    doc_name: str
    score: float
    excerpt: str
    updated_at: str


class MemoryRetrieveResponse(BaseModel):
    """Structured Hybrid Graph-RAG retrieval payload (local Qontext `/query` equivalent)."""

    brand_id: str
    query: str
    retrieval_mode: str
    matched_nodes: list[BrandGraphNode] = Field(default_factory=list)
    expanded_nodes: list[BrandGraphNode] = Field(default_factory=list)
    connecting_edges: list[BrandGraphEdge] = Field(default_factory=list)
    episodes: list[MemoryEpisode] = Field(default_factory=list)
    documents: list[MemoryDocumentHit] = Field(default_factory=list)
    context_markdown: str = ""


class MemoryStatsResponse(BaseModel):
    """Operational telemetry for the Local Qontext-Like Knowledge Graph Memory Store."""

    backend: str = "local_graph_memory"
    db_path: str
    fts5_enabled: bool
    wal_enabled: bool
    brand_count: int = 0
    total_nodes: int = 0
    total_edges: int = 0
    total_documents: int = 0
    total_episodes: int = 0
    brand_stats: dict[str, Any] | None = None


# ---------------------------------------------------------------------------
# SQLite Graph + FTS5 Local Memory Engine
# ---------------------------------------------------------------------------


class LocalGraphMemory:
    """Thread-safe local SQLite WAL + FTS5 Brand Knowledge Graph & Episodic Memory Store."""

    def __init__(self, base_dir: str | Path | None = None, db_path: str | Path | None = None) -> None:
        if db_path is not None:
            resolved_db = Path(db_path)
            resolved_base = resolved_db.parent
        else:
            raw_base = Path(base_dir) if base_dir else DEFAULT_QONTEXT_LOCAL_DIR
            resolved_base = raw_base if raw_base.is_absolute() else PROJECT_ROOT / raw_base
            resolved_db = resolved_base / DEFAULT_SQLITE_FILENAME

        self.base_dir = resolved_base
        self.db_path = resolved_db
        self._lock = threading.RLock()
        self._fts5_enabled = False
        self._wal_enabled = False
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=10.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._lock:
            conn = self._connect()
            try:
                mode_row = conn.execute("PRAGMA journal_mode=WAL;").fetchone()
                self._wal_enabled = bool(mode_row and str(mode_row[0]).lower() == "wal")
                conn.execute("PRAGMA synchronous=NORMAL;")
                conn.execute("PRAGMA foreign_keys=OFF;")

                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS kg_nodes (
                        brand_id      TEXT NOT NULL,
                        node_id       TEXT NOT NULL,
                        layer         TEXT NOT NULL,
                        kind          TEXT NOT NULL,
                        label         TEXT NOT NULL,
                        value         TEXT NOT NULL DEFAULT '',
                        status        TEXT NOT NULL DEFAULT 'confirmed',
                        severity      TEXT NOT NULL DEFAULT 'healthy',
                        field_path    TEXT,
                        in_degree     INTEGER NOT NULL DEFAULT 0,
                        out_degree    INTEGER NOT NULL DEFAULT 0,
                        blast_radius  INTEGER NOT NULL DEFAULT 0,
                        metadata_json TEXT NOT NULL DEFAULT '{}',
                        updated_at    TEXT NOT NULL,
                        PRIMARY KEY (brand_id, node_id)
                    );

                    CREATE INDEX IF NOT EXISTS idx_kg_nodes_brand_layer
                        ON kg_nodes (brand_id, layer);

                    CREATE TABLE IF NOT EXISTS kg_edges (
                        brand_id      TEXT NOT NULL,
                        edge_id       TEXT NOT NULL,
                        source_id     TEXT NOT NULL,
                        target_id     TEXT NOT NULL,
                        kind          TEXT NOT NULL,
                        label         TEXT NOT NULL DEFAULT '',
                        weight        REAL NOT NULL DEFAULT 1.0,
                        severity      TEXT NOT NULL DEFAULT 'healthy',
                        metadata_json TEXT NOT NULL DEFAULT '{}',
                        updated_at    TEXT NOT NULL,
                        PRIMARY KEY (brand_id, edge_id)
                    );

                    CREATE INDEX IF NOT EXISTS idx_kg_edges_source
                        ON kg_edges (brand_id, source_id);
                    CREATE INDEX IF NOT EXISTS idx_kg_edges_target
                        ON kg_edges (brand_id, target_id);

                    CREATE TABLE IF NOT EXISTS kg_documents (
                        brand_id    TEXT NOT NULL,
                        doc_name    TEXT NOT NULL,
                        content     TEXT NOT NULL,
                        sha256      TEXT NOT NULL,
                        updated_at  TEXT NOT NULL,
                        PRIMARY KEY (brand_id, doc_name)
                    );

                    CREATE TABLE IF NOT EXISTS kg_episodes (
                        episode_id      TEXT PRIMARY KEY,
                        brand_id        TEXT NOT NULL,
                        episode_type    TEXT NOT NULL,
                        summary         TEXT NOT NULL,
                        entity_ids_json TEXT NOT NULL DEFAULT '[]',
                        rules_json      TEXT NOT NULL DEFAULT '[]',
                        metadata_json   TEXT NOT NULL DEFAULT '{}',
                        dedupe_hash     TEXT NOT NULL DEFAULT '',
                        created_at      TEXT NOT NULL
                    );

                    CREATE INDEX IF NOT EXISTS idx_kg_episodes_brand_time
                        ON kg_episodes (brand_id, created_at DESC);
                    """
                )

                try:
                    conn.execute(
                        """
                        CREATE VIRTUAL TABLE IF NOT EXISTS kg_fts USING fts5(
                            brand_id UNINDEXED,
                            record_type UNINDEXED,
                            record_id UNINDEXED,
                            title,
                            body,
                            tokenize = 'unicode61'
                        );
                        """
                    )
                    self._fts5_enabled = True
                except sqlite3.OperationalError:
                    self._fts5_enabled = False

                conn.commit()
            finally:
                conn.close()

    @property
    def fts5_enabled(self) -> bool:
        return self._fts5_enabled

    @property
    def wal_enabled(self) -> bool:
        return self._wal_enabled

    def _row_to_node(self, row: sqlite3.Row) -> BrandGraphNode:
        try:
            meta = json.loads(row["metadata_json"] or "{}")
        except json.JSONDecodeError:
            meta = {}
        return BrandGraphNode(
            id=str(row["node_id"]),
            layer=row["layer"],
            kind=str(row["kind"]),
            label=str(row["label"]),
            value=str(row["value"] or ""),
            status=str(row["status"] or "confirmed"),
            severity=row["severity"] or "healthy",
            field_path=row["field_path"],
            in_degree=int(row["in_degree"] or 0),
            out_degree=int(row["out_degree"] or 0),
            blast_radius=int(row["blast_radius"] or 0),
            metadata=meta if isinstance(meta, dict) else {},
        )

    def _row_to_edge(self, row: sqlite3.Row) -> BrandGraphEdge:
        try:
            meta = json.loads(row["metadata_json"] or "{}")
        except json.JSONDecodeError:
            meta = {}
        return BrandGraphEdge(
            id=str(row["edge_id"]),
            source=str(row["source_id"]),
            target=str(row["target_id"]),
            kind=row["kind"],
            label=str(row["label"] or ""),
            weight=float(row["weight"] or 1.0),
            severity=row["severity"] or "healthy",
            metadata=meta if isinstance(meta, dict) else {},
        )

    def _row_to_episode(self, row: sqlite3.Row) -> MemoryEpisode:
        def _load_json(raw: Any, default: Any) -> Any:
            try:
                parsed = json.loads(raw or "")
                return parsed if type(parsed) is type(default) else default
            except (json.JSONDecodeError, TypeError, ValueError):
                return default

        return MemoryEpisode(
            episode_id=str(row["episode_id"]),
            brand_id=str(row["brand_id"]),
            episode_type=str(row["episode_type"]),
            summary=str(row["summary"]),
            entity_ids=_load_json(row["entity_ids_json"], []),
            rules=_load_json(row["rules_json"], []),
            metadata=_load_json(row["metadata_json"], {}),
            created_at=str(row["created_at"]),
        )

    def _rebuild_brand_fts(self, conn: sqlite3.Connection, brand_id: str) -> None:
        if not self._fts5_enabled:
            return
        conn.execute("DELETE FROM kg_fts WHERE brand_id = ?", (brand_id,))

        for row in conn.execute("SELECT * FROM kg_nodes WHERE brand_id = ?", (brand_id,)):
            body = " ".join(
                filter(
                    None,
                    [
                        str(row["layer"]),
                        str(row["kind"]),
                        str(row["value"]),
                        str(row["status"]),
                        str(row["severity"]),
                        str(row["field_path"] or ""),
                        str(row["metadata_json"] or ""),
                    ],
                )
            )
            conn.execute(
                "INSERT INTO kg_fts (brand_id, record_type, record_id, title, body) VALUES (?, 'node', ?, ?, ?)",
                (brand_id, row["node_id"], row["label"], body),
            )

        for row in conn.execute("SELECT * FROM kg_documents WHERE brand_id = ?", (brand_id,)):
            conn.execute(
                "INSERT INTO kg_fts (brand_id, record_type, record_id, title, body) VALUES (?, 'document', ?, ?, ?)",
                (brand_id, row["doc_name"], row["doc_name"], row["content"]),
            )

        for row in conn.execute("SELECT * FROM kg_episodes WHERE brand_id = ?", (brand_id,)):
            ep_body = " ".join(
                filter(None, [str(row["episode_type"]), str(row["summary"]), str(row["rules_json"])])
            )
            conn.execute(
                "INSERT INTO kg_fts (brand_id, record_type, record_id, title, body) VALUES (?, 'episode', ?, ?, ?)",
                (brand_id, row["episode_id"], f"[{row['episode_type']}] {row['summary'][:80]}", ep_body),
            )

    def ingest_brand_graph(
        self,
        brand: BrandMaster,
        *,
        snapshot: BrandGraphSnapshot | None = None,
        documents: dict[str, str] | None = None,
        record_sync_episode: bool = True,
    ) -> dict[str, Any]:
        """Atomically persist compiled Brand Graph nodes, edges, markdown docs, and sync episode."""
        safe_id = validate_safe_slug(brand.brand_id, "brand_id")
        snap = snapshot or build_brand_graph(brand, include_clickhouse=False)
        now = _utc_now_iso()

        docs_to_store: dict[str, str] = dict(documents or {})
        if "brand-graph.md" not in docs_to_store:
            docs_to_store["brand-graph.md"] = format_brand_graph_markdown(snap)

        with self._lock:
            conn = self._connect()
            try:
                # Replace active canonical topology for this brand while preserving previously
                # crawled external surfaces unless overwritten by the incoming snapshot.
                incoming_node_ids = {n.id for n in snap.nodes}
                conn.execute(
                    "DELETE FROM kg_nodes WHERE brand_id = ? AND kind != 'crawled_surface'",
                    (safe_id,),
                )
                for n in snap.nodes:
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO kg_nodes (
                            brand_id, node_id, layer, kind, label, value, status, severity,
                            field_path, in_degree, out_degree, blast_radius, metadata_json, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            safe_id,
                            n.id,
                            n.layer,
                            n.kind,
                            n.label,
                            n.value,
                            n.status,
                            n.severity,
                            n.field_path,
                            n.in_degree,
                            n.out_degree,
                            n.blast_radius,
                            json.dumps(n.metadata, ensure_ascii=False),
                            now,
                        ),
                    )

                conn.execute(
                    "DELETE FROM kg_edges WHERE brand_id = ? AND source_id NOT LIKE 'source:surface:%'",
                    (safe_id,),
                )
                for e in snap.edges:
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO kg_edges (
                            brand_id, edge_id, source_id, target_id, kind, label, weight,
                            severity, metadata_json, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            safe_id,
                            e.id,
                            e.source,
                            e.target,
                            e.kind,
                            e.label,
                            float(e.weight),
                            e.severity,
                            json.dumps(e.metadata, ensure_ascii=False),
                            now,
                        ),
                    )

                for doc_name, content in docs_to_store.items():
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO kg_documents (brand_id, doc_name, content, sha256, updated_at)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        (safe_id, doc_name, content, _sha256_text(content), now),
                    )

                episode_recorded = False
                if record_sync_episode:
                    dedupe_hash = f"sync:{safe_id}:{snap.graph_hash}"
                    last_row = conn.execute(
                        "SELECT dedupe_hash FROM kg_episodes WHERE brand_id = ? AND episode_type = 'brand_sync' "
                        "ORDER BY created_at DESC LIMIT 1",
                        (safe_id,),
                    ).fetchone()
                    if not last_row or str(last_row["dedupe_hash"]) != dedupe_hash:
                        ep_id = f"ep-{uuid.uuid4().hex[:12]}"
                        diag = snap.diagnostics
                        summary = (
                            f"Synced Brand Graph for {brand.identity.name}: "
                            f"{diag.total_nodes} nodes, {diag.total_edges} edges, "
                            f"cohesion {diag.cohesion_score}/100, {len(diag.conflicts)} conflict(s)."
                        )
                        top_ids = [str(h["node_id"]) for h in diag.top_hubs[:5]]
                        conn.execute(
                            """
                            INSERT INTO kg_episodes (
                                episode_id, brand_id, episode_type, summary,
                                entity_ids_json, rules_json, metadata_json, dedupe_hash, created_at
                            ) VALUES (?, ?, 'brand_sync', ?, ?, '[]', ?, ?, ?)
                            """,
                            (
                                ep_id,
                                safe_id,
                                summary,
                                json.dumps(top_ids),
                                json.dumps(
                                    {
                                        "graph_hash": snap.graph_hash,
                                        "cohesion_score": diag.cohesion_score,
                                        "conflicts": len(diag.conflicts),
                                        "fragile_hubs": len(diag.fragile_hubs),
                                    }
                                ),
                                dedupe_hash,
                                now,
                            ),
                        )
                        episode_recorded = True

                self._rebuild_brand_fts(conn, safe_id)
                conn.commit()
            finally:
                conn.close()

        return {
            "brand_id": safe_id,
            "nodes_ingested": len(incoming_node_ids),
            "edges_ingested": len(snap.edges),
            "documents_indexed": len(docs_to_store),
            "episode_recorded": episode_recorded,
            "graph_hash": snap.graph_hash,
            "cohesion_score": snap.diagnostics.cohesion_score,
        }

    def ingest_surface_assessment(
        self,
        brand_id: str,
        snapshot: BrandGraphSnapshot,
        summary: str,
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Persist crawled external surfaces + drift edges and append a `surface_audit` episode."""
        safe_id = validate_safe_slug(brand_id, "brand_id")
        now = _utc_now_iso()
        surface_nodes = [n for n in snapshot.nodes if n.kind in {"crawled_surface", "rogue_color", "rogue_font"}]
        surface_node_ids = [n.id for n in surface_nodes]

        with self._lock:
            conn = self._connect()
            try:
                for n in snapshot.nodes:
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO kg_nodes (
                            brand_id, node_id, layer, kind, label, value, status, severity,
                            field_path, in_degree, out_degree, blast_radius, metadata_json, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            safe_id,
                            n.id,
                            n.layer,
                            n.kind,
                            n.label,
                            n.value,
                            n.status,
                            n.severity,
                            n.field_path,
                            n.in_degree,
                            n.out_degree,
                            n.blast_radius,
                            json.dumps(n.metadata, ensure_ascii=False),
                            now,
                        ),
                    )
                for e in snapshot.edges:
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO kg_edges (
                            brand_id, edge_id, source_id, target_id, kind, label, weight,
                            severity, metadata_json, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            safe_id,
                            e.id,
                            e.source,
                            e.target,
                            e.kind,
                            e.label,
                            float(e.weight),
                            e.severity,
                            json.dumps(e.metadata, ensure_ascii=False),
                            now,
                        ),
                    )

                graph_md = format_brand_graph_markdown(snapshot)
                conn.execute(
                    """
                    INSERT OR REPLACE INTO kg_documents (brand_id, doc_name, content, sha256, updated_at)
                    VALUES (?, 'brand-graph.md', ?, ?, ?)
                    """,
                    (safe_id, graph_md, _sha256_text(graph_md), now),
                )

                ep_id = f"ep-{uuid.uuid4().hex[:12]}"
                conn.execute(
                    """
                    INSERT INTO kg_episodes (
                        episode_id, brand_id, episode_type, summary,
                        entity_ids_json, rules_json, metadata_json, dedupe_hash, created_at
                    ) VALUES (?, ?, 'surface_audit', ?, ?, '[]', ?, '', ?)
                    """,
                    (
                        ep_id,
                        safe_id,
                        summary,
                        json.dumps(surface_node_ids[:20]),
                        json.dumps(metadata or {}, ensure_ascii=False),
                        now,
                    ),
                )
                self._rebuild_brand_fts(conn, safe_id)
                conn.commit()
            finally:
                conn.close()

        return {
            "brand_id": safe_id,
            "episode_id": ep_id,
            "surface_nodes_saved": len(surface_nodes),
            "total_nodes": len(snapshot.nodes),
            "total_edges": len(snapshot.edges),
        }

    def record_episode(
        self,
        brand_id: str,
        episode_type: str,
        summary: str,
        *,
        entity_ids: list[str] | None = None,
        new_rules: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> MemoryEpisode:
        """Append a temporal episode (artifact run, rule edit, feedback) into local graph memory."""
        safe_id = validate_safe_slug(brand_id, "brand_id")
        now = _utc_now_iso()
        ep_id = f"ep-{uuid.uuid4().hex[:12]}"
        clean_rules = [r.strip() for r in (new_rules or []) if r and r.strip()]
        linked_entities = list(entity_ids or [])

        with self._lock:
            conn = self._connect()
            try:
                # Auto-link mentioned existing token/design_system nodes by value/label match
                if not linked_entities:
                    low_blob = f"{summary} {' '.join(clean_rules)}".lower()
                    for row in conn.execute(
                        "SELECT node_id, label, value FROM kg_nodes WHERE brand_id = ?",
                        (safe_id,),
                    ):
                        val = str(row["value"] or "").strip().lower()
                        if val and len(val) >= 4 and val in low_blob:
                            linked_entities.append(str(row["node_id"]))
                            if len(linked_entities) >= 8:
                                break

                # Persist learned rules as queryable rule nodes as well
                for idx, rule_text in enumerate(clean_rules):
                    r_hash = _sha256_text(rule_text)[:8]
                    r_node_id = f"rule:learned:{r_hash}-{idx}"
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO kg_nodes (
                            brand_id, node_id, layer, kind, label, value, status, severity,
                            field_path, in_degree, out_degree, blast_radius, metadata_json, updated_at
                        ) VALUES (?, ?, 'rule', 'learned_episode_rule', ?, ?, 'confirmed', 'healthy',
                                  'learned_preferences', 0, 0, 0, ?, ?)
                        """,
                        (
                            safe_id,
                            r_node_id,
                            f"[Learned] {rule_text[:72]}{'…' if len(rule_text) > 72 else ''}",
                            rule_text,
                            json.dumps({"episode_id": ep_id, "episode_type": episode_type}),
                            now,
                        ),
                    )
                    if r_node_id not in linked_entities:
                        linked_entities.append(r_node_id)

                conn.execute(
                    """
                    INSERT INTO kg_episodes (
                        episode_id, brand_id, episode_type, summary,
                        entity_ids_json, rules_json, metadata_json, dedupe_hash, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)
                    """,
                    (
                        ep_id,
                        safe_id,
                        episode_type.strip() or "activity",
                        summary.strip(),
                        json.dumps(linked_entities),
                        json.dumps(clean_rules),
                        json.dumps(metadata or {}, ensure_ascii=False),
                        now,
                    ),
                )
                self._rebuild_brand_fts(conn, safe_id)
                conn.commit()
            finally:
                conn.close()

        return MemoryEpisode(
            episode_id=ep_id,
            brand_id=safe_id,
            episode_type=episode_type.strip() or "activity",
            summary=summary.strip(),
            entity_ids=linked_entities,
            rules=clean_rules,
            metadata=metadata or {},
            created_at=now,
        )

    def has_brand_data(self, brand_id: str) -> bool:
        safe_id = validate_safe_slug(brand_id, "brand_id")
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT COUNT(*) AS c FROM kg_nodes WHERE brand_id = ?", (safe_id,)
                ).fetchone()
                doc_row = conn.execute(
                    "SELECT COUNT(*) AS c FROM kg_documents WHERE brand_id = ?", (safe_id,)
                ).fetchone()
                return bool((row and row["c"] > 0) or (doc_row and doc_row["c"] > 0))
            finally:
                conn.close()

    def retrieve(
        self,
        brand_id: str,
        query: str,
        *,
        top_k: int = 6,
        hops: int = 1,
    ) -> MemoryRetrieveResponse:
        """Hybrid FTS5 BM25 + 1–2 hop Graph-RAG retrieval (local Qontext `/query` equivalent)."""
        safe_id = validate_safe_slug(brand_id, "brand_id")
        safe_k = max(1, min(20, int(top_k)))
        safe_hops = max(1, min(2, int(hops)))
        fts_query = _sanitize_fts5_query(query)
        terms = [t.lower() for t in _TOKEN_RE.findall(query or "") if len(t) >= 2]

        matched_node_ids: list[str] = []
        matched_doc_scores: list[tuple[float, str]] = []
        matched_ep_ids: list[str] = []
        retrieval_mode = "sqlite_fts5_graph_rag" if self._fts5_enabled else "sqlite_term_graph_rag"

        with self._lock:
            conn = self._connect()
            try:
                if self._fts5_enabled and fts_query:
                    try:
                        rows = conn.execute(
                            """
                            SELECT record_type, record_id, bm25(kg_fts) AS rank
                            FROM kg_fts
                            WHERE brand_id = ? AND kg_fts MATCH ?
                            ORDER BY rank ASC
                            LIMIT ?
                            """,
                            (safe_id, fts_query, safe_k * 4),
                        ).fetchall()
                        for r in rows:
                            rtype = str(r["record_type"])
                            rid = str(r["record_id"])
                            score = round(max(0.1, 10.0 - abs(float(r["rank"] or 0.0))), 2)
                            if rtype == "node" and rid not in matched_node_ids and len(matched_node_ids) < safe_k:
                                matched_node_ids.append(rid)
                            elif rtype == "document":
                                matched_doc_scores.append((score, rid))
                            elif rtype == "episode" and rid not in matched_ep_ids and len(matched_ep_ids) < safe_k:
                                matched_ep_ids.append(rid)
                    except sqlite3.OperationalError:
                        retrieval_mode = "sqlite_term_graph_rag"

                # Deterministic fallback/supplement when query is broad or FTS5 returned sparse hits
                if len(matched_node_ids) < safe_k:
                    all_nodes = conn.execute(
                        "SELECT * FROM kg_nodes WHERE brand_id = ? ORDER BY blast_radius DESC, severity DESC",
                        (safe_id,),
                    ).fetchall()
                    scored: list[tuple[int, str]] = []
                    for r in all_nodes:
                        nid = str(r["node_id"])
                        if nid in matched_node_ids:
                            continue
                        blob = f"{r['label']} {r['value']} {r['kind']} {r['status']} {r['metadata_json']}".lower()
                        hits = sum(2 for t in terms if t in blob)
                        if hits > 0 or not terms:
                            priority = hits * 10 + int(r["blast_radius"] or 0) + (
                                5 if r["severity"] in {"warning", "critical"} else 0
                            )
                            scored.append((priority, nid))
                    scored.sort(key=lambda item: item[0], reverse=True)
                    for _, nid in scored[: safe_k - len(matched_node_ids)]:
                        matched_node_ids.append(nid)

                # 1–2 hop graph traversal from matched seed nodes
                expanded_ids: set[str] = set()
                frontier: set[str] = set(matched_node_ids)
                visited: set[str] = set(matched_node_ids)
                edge_rows_by_id: dict[str, sqlite3.Row] = {}

                for _ in range(safe_hops):
                    if not frontier:
                        break
                    placeholders = ",".join("?" for _ in frontier)
                    params = [safe_id, *frontier, *frontier]
                    e_rows = conn.execute(
                        f"""
                        SELECT * FROM kg_edges
                        WHERE brand_id = ?
                          AND (source_id IN ({placeholders}) OR target_id IN ({placeholders}))
                        LIMIT 120
                        """,
                        params,
                    ).fetchall()
                    next_frontier: set[str] = set()
                    for er in e_rows:
                        edge_rows_by_id[str(er["edge_id"])] = er
                        for candidate in (str(er["source_id"]), str(er["target_id"])):
                            if candidate not in visited:
                                visited.add(candidate)
                                expanded_ids.add(candidate)
                                next_frontier.add(candidate)
                    frontier = next_frontier

                def _fetch_nodes(id_list: list[str]) -> list[BrandGraphNode]:
                    if not id_list:
                        return []
                    ph = ",".join("?" for _ in id_list)
                    n_rows = conn.execute(
                        f"SELECT * FROM kg_nodes WHERE brand_id = ? AND node_id IN ({ph})",
                        [safe_id, *id_list],
                    ).fetchall()
                    by_id = {str(r["node_id"]): self._row_to_node(r) for r in n_rows}
                    return [by_id[nid] for nid in id_list if nid in by_id]

                matched_nodes = _fetch_nodes(matched_node_ids)
                expanded_nodes = _fetch_nodes(sorted(expanded_ids)[:24])
                connecting_edges = [self._row_to_edge(er) for er in list(edge_rows_by_id.values())[:48]]

                # Fetch matching episodes (plus latest episodes if few matched)
                ep_rows: list[sqlite3.Row] = []
                if matched_ep_ids:
                    ph = ",".join("?" for _ in matched_ep_ids)
                    ep_rows.extend(
                        conn.execute(
                            f"SELECT * FROM kg_episodes WHERE brand_id = ? AND episode_id IN ({ph}) ORDER BY created_at DESC",
                            [safe_id, *matched_ep_ids],
                        ).fetchall()
                    )
                if len(ep_rows) < 4:
                    seen_ep = {str(r["episode_id"]) for r in ep_rows}
                    recent = conn.execute(
                        "SELECT * FROM kg_episodes WHERE brand_id = ? ORDER BY created_at DESC LIMIT 6",
                        (safe_id,),
                    ).fetchall()
                    for rr in recent:
                        if str(rr["episode_id"]) not in seen_ep:
                            ep_rows.append(rr)
                            seen_ep.add(str(rr["episode_id"]))
                episodes = [self._row_to_episode(r) for r in ep_rows[:6]]

                # Fetch relevant markdown documents
                doc_hits: list[MemoryDocumentHit] = []
                doc_rows = conn.execute(
                    "SELECT * FROM kg_documents WHERE brand_id = ?",
                    (safe_id,),
                ).fetchall()
                fts_doc_map = {name: score for score, name in matched_doc_scores}
                doc_priority = {
                    "brand-graph.md": 5,
                    "DESIGN.md": 4,
                    "voice-guidelines.md": 3,
                    "visual-tokens.md": 2,
                    "brand-identity.md": 1,
                }
                ranked_docs: list[tuple[float, sqlite3.Row]] = []
                for dr in doc_rows:
                    dname = str(dr["doc_name"])
                    base_score = fts_doc_map.get(dname, 0.0)
                    low_content = str(dr["content"]).lower()
                    term_hits = sum(1.5 for t in terms if t in low_content)
                    score = round(base_score + term_hits + doc_priority.get(dname, 0) * 0.5, 2)
                    ranked_docs.append((score, dr))
                ranked_docs.sort(key=lambda item: item[0], reverse=True)
                for score, dr in ranked_docs[:4]:
                    content = str(dr["content"]).strip()
                    doc_hits.append(
                        MemoryDocumentHit(
                            doc_name=str(dr["doc_name"]),
                            score=score,
                            excerpt=content[:1800],
                            updated_at=str(dr["updated_at"]),
                        )
                    )
            finally:
                conn.close()

        # Build compact grounded Markdown context block for LangGraph / Copilot injection
        md_lines: list[str] = [
            f"<!-- Local Brand Graph Memory ({retrieval_mode} · brand={safe_id}) -->",
            f"## Retrieved Brand Knowledge for: `{query}`",
        ]
        if matched_nodes:
            md_lines.append("")
            md_lines.append("### Matched Brand Entities")
            for n in matched_nodes:
                md_lines.append(
                    f"- **{n.label}** (`{n.id}`, layer=`{n.layer}`, status=`{n.status}`, "
                    f"severity=`{n.severity}`, blast_radius={n.blast_radius}): `{n.value}`"
                )
        if connecting_edges:
            md_lines.append("")
            md_lines.append("### Connected Graph Relationships")
            for e in connecting_edges[:18]:
                md_lines.append(
                    f"- `{e.source}` --[{e.kind} · {e.severity}]--> `{e.target}`"
                    + (f": {e.label}" if e.label else "")
                )
        if episodes:
            md_lines.append("")
            md_lines.append("### Recent Episodic Memory")
            for ep in episodes[:5]:
                md_lines.append(f"- **{ep.created_at} [{ep.episode_type}]:** {ep.summary}")
                for rule in ep.rules[:3]:
                    md_lines.append(f"  - *Learned Rule:* {rule}")
        if doc_hits:
            md_lines.append("")
            for dh in doc_hits[:3]:
                md_lines.append(f"<!-- Document ({dh.doc_name}) -->\n{dh.excerpt}")

        return MemoryRetrieveResponse(
            brand_id=safe_id,
            query=query,
            retrieval_mode=retrieval_mode,
            matched_nodes=matched_nodes,
            expanded_nodes=expanded_nodes,
            connecting_edges=connecting_edges,
            episodes=episodes,
            documents=doc_hits,
            context_markdown="\n".join(md_lines).strip(),
        )

    def list_episodes(
        self,
        brand_id: str,
        *,
        entity_id: str | None = None,
        episode_type: str | None = None,
        limit: int = 30,
    ) -> list[MemoryEpisode]:
        """Return chronological episodes for `brand_id`, optionally filtered by entity or type."""
        safe_id = validate_safe_slug(brand_id, "brand_id")
        safe_limit = max(1, min(100, int(limit)))
        with self._lock:
            conn = self._connect()
            try:
                if episode_type:
                    rows = conn.execute(
                        "SELECT * FROM kg_episodes WHERE brand_id = ? AND episode_type = ? "
                        "ORDER BY created_at DESC LIMIT ?",
                        (safe_id, episode_type.strip(), safe_limit * 2),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT * FROM kg_episodes WHERE brand_id = ? ORDER BY created_at DESC LIMIT ?",
                        (safe_id, safe_limit * 2),
                    ).fetchall()
            finally:
                conn.close()

        episodes = [self._row_to_episode(r) for r in rows]
        if entity_id:
            episodes = [ep for ep in episodes if entity_id in ep.entity_ids]
        return episodes[:safe_limit]

    def get_stats(self, brand_id: str | None = None) -> MemoryStatsResponse:
        """Return overall and optional per-brand counts for the local graph memory database."""
        with self._lock:
            conn = self._connect()
            try:
                brands = int(conn.execute("SELECT COUNT(DISTINCT brand_id) FROM kg_nodes").fetchone()[0])
                nodes = int(conn.execute("SELECT COUNT(*) FROM kg_nodes").fetchone()[0])
                edges = int(conn.execute("SELECT COUNT(*) FROM kg_edges").fetchone()[0])
                docs = int(conn.execute("SELECT COUNT(*) FROM kg_documents").fetchone()[0])
                eps = int(conn.execute("SELECT COUNT(*) FROM kg_episodes").fetchone()[0])

                brand_stats: dict[str, Any] | None = None
                if brand_id:
                    safe_id = validate_safe_slug(brand_id, "brand_id")
                    brand_stats = {
                        "brand_id": safe_id,
                        "nodes": int(
                            conn.execute("SELECT COUNT(*) FROM kg_nodes WHERE brand_id = ?", (safe_id,)).fetchone()[0]
                        ),
                        "edges": int(
                            conn.execute("SELECT COUNT(*) FROM kg_edges WHERE brand_id = ?", (safe_id,)).fetchone()[0]
                        ),
                        "documents": int(
                            conn.execute("SELECT COUNT(*) FROM kg_documents WHERE brand_id = ?", (safe_id,)).fetchone()[0]
                        ),
                        "episodes": int(
                            conn.execute("SELECT COUNT(*) FROM kg_episodes WHERE brand_id = ?", (safe_id,)).fetchone()[0]
                        ),
                    }
            finally:
                conn.close()

        return MemoryStatsResponse(
            backend="local_graph_memory",
            db_path=str(self.db_path),
            fts5_enabled=self._fts5_enabled,
            wal_enabled=self._wal_enabled,
            brand_count=brands,
            total_nodes=nodes,
            total_edges=edges,
            total_documents=docs,
            total_episodes=eps,
            brand_stats=brand_stats,
        )

    def resolve_brand_markdown_dir(self, brand_id: str) -> Path:
        safe_id = validate_safe_slug(brand_id, "brand_id")
        target = resolve_contained_path(self.base_dir, safe_id)
        target.mkdir(parents=True, exist_ok=True)
        return target


_DEFAULT_MEMORY: LocalGraphMemory | None = None
_DEFAULT_LOCK = threading.Lock()


def get_local_graph_memory(base_dir: str | Path | None = None) -> LocalGraphMemory:
    """Return the singleton (or directory-scoped) `LocalGraphMemory` instance."""
    global _DEFAULT_MEMORY
    if base_dir is not None:
        return LocalGraphMemory(base_dir=base_dir)
    with _DEFAULT_LOCK:
        if _DEFAULT_MEMORY is None:
            _DEFAULT_MEMORY = LocalGraphMemory()
        return _DEFAULT_MEMORY


__all__ = [
    "DEFAULT_SQLITE_FILENAME",
    "LocalGraphMemory",
    "MemoryDocumentHit",
    "MemoryEpisode",
    "MemoryRetrieveResponse",
    "MemoryStatsResponse",
    "get_local_graph_memory",
]
