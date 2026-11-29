"""Deterministic Brand Knowledge Graph Compiler, Diagnostics & What-If Simulator (`src/design_tools/brand_graph.py`).

Projects a `BrandMaster` plus sibling design systems, ClickHouse/onboarding sources,
and generated artifacts into a 6-layer directed Brand Knowledge Graph:

1. `source`        — Crawled web pages, PDFs, social profiles, look readings & external surfaces
2. `unit_variant`  — Brand units (`parent`/`inherits`), variant overlays & observed scope drifts
3. `token`         — Semantic colors, palette swatches, typography roles, voice/pillars, avoid tokens
4. `rule`          — Scoped `learned_preferences` (4 scopes) & variant governance rules
5. `design_system` — Per-document design systems (`design-systems/*.json`, `document_plan`, ClickHouse)
6. `artifact`      — Generated decks, documents, visuals & audited assets

Computes 5 deterministic graph-native diagnostics:
- Cross-surface Cohesion Score (0–100)
- Fragile Hubs (high downstream fan-out + unconfirmed `field_status`)
- Orphans & Rogues (unused tokens/rules + unanchored colors/fonts with nearest CIEDE2000 `delta_e_00`)
- Conflicts & Accessibility Edges (WCAG failures, close palette pairs, `avoid` clashes, `look_readings` disagreements)
- What-If Patch Simulator (`simulate_brand_graph_patch`) for blast-radius & WCAG contrast-flip previews
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
from collections import defaultdict, deque
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.design_tools.color_math import delta_e_00, is_neutral
from src.design_tools.consistency_tools import (
    audit_color_accessibility,
    contrast_ratio,
    suggest_accessible_hex,
)
from src.models.brand import BrandMaster, BrandPatchRequest

logger = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = PROJECT_ROOT.parent

NodeLayer = Literal["source", "unit_variant", "token", "rule", "design_system", "artifact"]
NodeSeverity = Literal["healthy", "info", "warning", "critical"]
EdgeKind = Literal[
    "evidences",
    "drifts_from",
    "contradicts",
    "contrast_pair",
    "constrains",
    "forbids",
    "inherits_overrides",
    "governs",
]
GraphLens = Literal["all", "lineage", "conflicts", "blast_radius", "surface_map"]

LAYER_ORDER: tuple[NodeLayer, ...] = (
    "source",
    "unit_variant",
    "token",
    "rule",
    "design_system",
    "artifact",
)

UNCONFIRMED_STATUSES: frozenset[str] = frozenset(
    {
        "open_question",
        "question",
        "not_found",
        "picked_by_model",
        "ai_synthesized",
        "flexible",
        "derived",
        "inferred",
        "unknown",
    }
)

HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")


def _utc_now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _slug(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "-", (value or "").strip().lower()).strip("-")
    return cleaned[:48] or "item"


def _short_hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:10]


def _normalize_hex(raw: str | None) -> str | None:
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned.startswith("#"):
        return None
    body = cleaned[1:]
    if len(body) == 3 and re.fullmatch(r"[0-9a-fA-F]{3}", body):
        body = "".join(ch * 2 for ch in body)
    if not re.fullmatch(r"[0-9a-fA-F]{6}", body):
        return None
    return f"#{body.upper()}"


def _deep_merge(base: dict[str, Any], updates: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base)
    for key, value in updates.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge(merged[key], value)
        elif value is not None:
            merged[key] = value
    return merged


# ---------------------------------------------------------------------------
# Graph Schema Models
# ---------------------------------------------------------------------------


class BrandGraphNode(BaseModel):
    """Typed node in the 6-layer Brand Knowledge Graph."""

    id: str
    layer: NodeLayer
    kind: str = Field(description="Fine-grained entity type, e.g. color_token, font_token, web_source, rule")
    label: str
    value: str = ""
    status: str = "confirmed"
    severity: NodeSeverity = "healthy"
    field_path: str | None = None
    in_degree: int = 0
    out_degree: int = 0
    blast_radius: int = 0
    metadata: dict[str, Any] = Field(default_factory=dict)


class BrandGraphEdge(BaseModel):
    """Typed semantic edge connecting two Brand Graph nodes."""

    id: str
    source: str
    target: str
    kind: EdgeKind
    label: str = ""
    weight: float = 1.0
    severity: NodeSeverity = "healthy"
    metadata: dict[str, Any] = Field(default_factory=dict)


class FragileHubFinding(BaseModel):
    """Unconfirmed token or rule with high downstream dependency fan-out."""

    node_id: str
    label: str
    field_path: str | None = None
    status: str
    blast_radius: int
    affected_node_ids: list[str] = Field(default_factory=list)
    recommended_question: str


class OrphanOrRogueFinding(BaseModel):
    """Unused defined token/rule (`orphan`) or unanchored color/font (`rogue`)."""

    kind: Literal["orphan", "rogue"]
    node_id: str
    label: str
    value: str = ""
    nearest_token_id: str | None = None
    nearest_token_label: str | None = None
    delta_e_00: float | None = None
    reason: str


class GraphConflictFinding(BaseModel):
    """Concrete contradiction, WCAG failure, avoid violation, or palette collision."""

    conflict_id: str
    category: Literal[
        "wcag_contrast",
        "source_contradiction",
        "avoid_violation",
        "palette_collision",
        "surface_drift",
        "variant_drift",
    ]
    severity: Literal["warning", "critical"]
    summary: str
    node_ids: list[str] = Field(default_factory=list)
    edge_id: str | None = None
    metric_value: float | None = None
    suggested_fix: str | None = None


class BrandGraphDiagnostics(BaseModel):
    """5 deterministic graph-native brand assessments."""

    cohesion_score: int = Field(ge=0, le=100)
    total_nodes: int = 0
    total_edges: int = 0
    layer_counts: dict[str, int] = Field(default_factory=dict)
    edge_kind_counts: dict[str, int] = Field(default_factory=dict)
    top_hubs: list[dict[str, Any]] = Field(default_factory=list)
    fragile_hubs: list[FragileHubFinding] = Field(default_factory=list)
    orphans: list[OrphanOrRogueFinding] = Field(default_factory=list)
    rogues: list[OrphanOrRogueFinding] = Field(default_factory=list)
    conflicts: list[GraphConflictFinding] = Field(default_factory=list)
    open_question_count: int = 0


class BrandGraphSnapshot(BaseModel):
    """Complete compiled Brand Knowledge Graph snapshot + diagnostics."""

    brand_id: str
    brand_name: str
    generated_at: str = Field(default_factory=_utc_now_iso)
    lens: GraphLens = "all"
    graph_hash: str = ""
    nodes: list[BrandGraphNode] = Field(default_factory=list)
    edges: list[BrandGraphEdge] = Field(default_factory=list)
    diagnostics: BrandGraphDiagnostics


class ContrastFlipItem(BaseModel):
    """WCAG accessibility pairing that changed status during a What-If patch simulation."""

    pair_name: str
    foreground_token: str
    background_token: str
    before_ratio: float
    after_ratio: float
    before_rating: str
    after_rating: str
    direction: Literal["regressed", "improved", "unchanged_fail"]
    suggested_foreground_hex: str | None = None


class WhatIfPatchSimulation(BaseModel):
    """Non-mutating blast-radius and contrast-flip simulation for a candidate brand change."""

    brand_id: str
    changed_tokens: list[dict[str, Any]] = Field(default_factory=list)
    affected_node_ids: list[str] = Field(default_factory=list)
    affected_design_systems: list[str] = Field(default_factory=list)
    affected_artifacts: list[str] = Field(default_factory=list)
    affected_rules: list[str] = Field(default_factory=list)
    contrast_flips: list[ContrastFlipItem] = Field(default_factory=list)
    new_conflicts: list[GraphConflictFinding] = Field(default_factory=list)
    resolved_conflicts: list[GraphConflictFinding] = Field(default_factory=list)
    cohesion_before: int
    cohesion_after: int
    cohesion_delta: int
    risk_level: Literal["low", "medium", "high"]
    summary: str


class GraphNeighborhoodResponse(BaseModel):
    """Focused 1–2 hop ego-graph around a selected Brand Graph node."""

    brand_id: str
    center_node_id: str
    hops: int = 1
    nodes: list[BrandGraphNode] = Field(default_factory=list)
    edges: list[BrandGraphEdge] = Field(default_factory=list)
    upstream_ids: list[str] = Field(default_factory=list)
    downstream_ids: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Local & ClickHouse Context Loaders
# ---------------------------------------------------------------------------


def _discover_sibling_design_systems(
    brand: BrandMaster,
    brand_path: str | Path | None = None,
) -> list[dict[str, Any]]:
    """Load sibling Sebastian `design-systems/*.json` files beside `master_brand.json` when available."""
    candidate_dirs: list[Path] = []
    if brand_path:
        p = Path(brand_path)
        if p.is_file():
            candidate_dirs.append(p.parent / "design-systems")
        elif p.is_dir():
            candidate_dirs.append(p / "design-systems")

    safe_id = _slug(brand.brand_id)
    candidate_dirs.extend(
        [
            REPO_ROOT / "onboarding" / "local-examples" / safe_id / "output" / "design-systems",
            REPO_ROOT / "onboarding" / "data" / "examples" / "design-systems",
            REPO_ROOT / "data" / "design-systems",
        ]
    )

    loaded: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for ds_dir in candidate_dirs:
        if not ds_dir.is_dir():
            continue
        for file_path in sorted(ds_dir.glob("*.json")):
            if file_path.name == "index.json":
                continue
            try:
                raw = json.loads(file_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError, ValueError) as exc:
                logger.debug("Skipping unreadable design system file %s: %s", file_path, exc)
                continue
            if not isinstance(raw, dict):
                continue
            doc_obj = raw.get("document") if isinstance(raw.get("document"), dict) else {}
            doc_id = str(doc_obj.get("id") or file_path.stem).strip()
            if not doc_id or doc_id in seen_ids:
                continue
            seen_ids.add(doc_id)
            loaded.append(raw)
        if loaded:
            break
    return loaded


def _load_clickhouse_supplements(
    brand_id: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Optionally read `sources`, `design_systems`, and `artifacts` from ClickHouse (graceful empty fallback)."""
    try:
        from src.context.clickhouse_store import (
            list_artifacts_from_db,
            list_design_systems_from_db,
            list_sources_from_db,
        )
    except ImportError as exc:
        logger.debug("ClickHouse store unavailable: %s", exc)
        return ([], [], [])

    try:
        db_sources = list_sources_from_db(brand_id) or []
    except (OSError, RuntimeError, ValueError) as exc:
        logger.debug("ClickHouse sources read skipped: %s", exc)
        db_sources = []
    try:
        db_ds = list_design_systems_from_db(brand_id) or []
    except (OSError, RuntimeError, ValueError) as exc:
        logger.debug("ClickHouse design_systems read skipped: %s", exc)
        db_ds = []
    try:
        db_artifacts = list_artifacts_from_db(brand_id) or []
    except (OSError, RuntimeError, ValueError) as exc:
        logger.debug("ClickHouse artifacts read skipped: %s", exc)
        db_artifacts = []
    return (db_sources, db_ds, db_artifacts)


# ---------------------------------------------------------------------------
# Graph Builder Core
# ---------------------------------------------------------------------------


def _nearest_canonical_color(
    hex_val: str,
    canonical_colors: dict[str, tuple[str, str]],
) -> tuple[str | None, str | None, float | None]:
    """Return `(token_node_id, token_label, delta_e_00)` for the closest canonical brand color."""
    norm = _normalize_hex(hex_val)
    if not norm or not canonical_colors:
        return (None, None, None)
    best_id: str | None = None
    best_label: str | None = None
    best_de: float | None = None
    for node_id, (label, target_hex) in canonical_colors.items():
        try:
            de = round(delta_e_00(norm, target_hex), 2)
        except ValueError as exc:
            logger.debug("Invalid color in nearest canonical check (%s vs %s): %s", norm, target_hex, exc)
            continue
        if best_de is None or de < best_de:
            best_de = de
            best_id = node_id
            best_label = label
    return (best_id, best_label, best_de)


def _compute_downstream_reach(
    nodes: list[BrandGraphNode],
    edges: list[BrandGraphEdge],
) -> dict[str, set[str]]:
    """Compute transitive downstream reach per node along directed governance/dependency edges."""
    downstream_kinds: set[EdgeKind] = {
        "evidences",
        "inherits_overrides",
        "constrains",
        "governs",
    }
    adj: dict[str, list[str]] = defaultdict(list)
    for edge in edges:
        if edge.kind in downstream_kinds:
            adj[edge.source].append(edge.target)

    reach: dict[str, set[str]] = {}
    for node in nodes:
        visited: set[str] = set()
        queue: deque[str] = deque(adj.get(node.id, []))
        while queue:
            cur = queue.popleft()
            if cur == node.id or cur in visited:
                continue
            visited.add(cur)
            for nxt in adj.get(cur, []):
                if nxt not in visited:
                    queue.append(nxt)
        reach[node.id] = visited
    return reach


def compute_graph_diagnostics(
    brand: BrandMaster,
    nodes: list[BrandGraphNode],
    edges: list[BrandGraphEdge],
) -> BrandGraphDiagnostics:
    """Compute degrees, blast radius, cohesion score, fragile hubs, orphans/rogues, and conflicts."""
    node_map: dict[str, BrandGraphNode] = {n.id: n for n in nodes}

    # Reset and calculate degrees
    in_deg: dict[str, int] = defaultdict(int)
    out_deg: dict[str, int] = defaultdict(int)
    for edge in edges:
        if edge.source in node_map and edge.target in node_map:
            out_deg[edge.source] += 1
            in_deg[edge.target] += 1

    reach = _compute_downstream_reach(nodes, edges)
    for node in nodes:
        node.in_degree = in_deg[node.id]
        node.out_degree = out_deg[node.id]
        node.blast_radius = len(reach.get(node.id, set()))

    # Layer & edge kind counts
    layer_counts = {layer: 0 for layer in LAYER_ORDER}
    for node in nodes:
        layer_counts[node.layer] = layer_counts.get(node.layer, 0) + 1

    edge_kind_counts: dict[str, int] = defaultdict(int)
    for edge in edges:
        edge_kind_counts[edge.kind] += 1

    # Collect explicit conflicts from edges + palette/avoid analysis
    conflicts: list[GraphConflictFinding] = []
    seen_conflict_keys: set[str] = set()

    def _add_conflict(finding: GraphConflictFinding) -> None:
        if finding.conflict_id not in seen_conflict_keys:
            seen_conflict_keys.add(finding.conflict_id)
            conflicts.append(finding)

    for edge in edges:
        if edge.kind == "contrast_pair" and edge.severity in {"warning", "critical"}:
            ratio = edge.metadata.get("contrast_ratio")
            suggested = edge.metadata.get("suggested_foreground_hex")
            pair_name = str(edge.metadata.get("pair_name") or edge.label or f"{edge.source} / {edge.target}")
            _add_conflict(
                GraphConflictFinding(
                    conflict_id=f"wcag:{edge.id}",
                    category="wcag_contrast",
                    severity="critical" if edge.severity == "critical" else "warning",
                    summary=f"WCAG contrast shortfall on '{pair_name}' ({ratio}:1)",
                    node_ids=[edge.source, edge.target],
                    edge_id=edge.id,
                    metric_value=float(ratio) if isinstance(ratio, (int, float)) else None,
                    suggested_fix=(
                        f"Adjust foreground toward {suggested} to satisfy WCAG contrast."
                        if suggested
                        else "Increase luminance separation between foreground and background tokens."
                    ),
                )
            )
        elif edge.kind == "contradicts":
            _add_conflict(
                GraphConflictFinding(
                    conflict_id=f"contradict:{edge.id}",
                    category="source_contradiction",
                    severity="critical" if edge.severity == "critical" else "warning",
                    summary=edge.label or f"Contradiction detected between {edge.source} and {edge.target}",
                    node_ids=[edge.source, edge.target],
                    edge_id=edge.id,
                    suggested_fix="Review conflicting source evidence and confirm the canonical brand rule.",
                )
            )
        elif edge.kind == "forbids" and edge.severity in {"warning", "critical"}:
            de_val = edge.metadata.get("delta_e_00")
            _add_conflict(
                GraphConflictFinding(
                    conflict_id=f"avoid:{edge.id}",
                    category="avoid_violation",
                    severity="critical",
                    summary=edge.label or f"Active token violates avoid list ({edge.source} -> {edge.target})",
                    node_ids=[edge.source, edge.target],
                    edge_id=edge.id,
                    metric_value=float(de_val) if isinstance(de_val, (int, float)) else None,
                    suggested_fix="Replace the conflicting token or update the brand avoid list.",
                )
            )
        elif edge.kind == "drifts_from" and edge.severity in {"warning", "critical"}:
            de_val = edge.metadata.get("delta_e_00")
            cat: Literal["surface_drift", "variant_drift"] = (
                "variant_drift" if edge.source.startswith("variant:") else "surface_drift"
            )
            _add_conflict(
                GraphConflictFinding(
                    conflict_id=f"drift:{edge.id}",
                    category=cat,
                    severity="critical" if edge.severity == "critical" else "warning",
                    summary=edge.label or f"Brand drift detected on {edge.source}",
                    node_ids=[edge.source, edge.target],
                    edge_id=edge.id,
                    metric_value=float(de_val) if isinstance(de_val, (int, float)) else None,
                    suggested_fix="Align the drifting surface/asset with canonical DESIGN.md tokens.",
                )
            )

    # Palette perceptual collisions (distinct semantic colors too close in CIEDE2000)
    semantic_color_nodes = [
        n for n in nodes if n.layer == "token" and n.kind == "color_token" and n.metadata.get("semantic_slot")
    ]
    collision_pairs = [
        ("primary", "secondary"),
        ("primary", "accent"),
        ("secondary", "accent"),
    ]
    slot_to_node = {str(n.metadata["semantic_slot"]): n for n in semantic_color_nodes}
    for slot_a, slot_b in collision_pairs:
        na, nb = slot_to_node.get(slot_a), slot_to_node.get(slot_b)
        if not na or not nb or not na.value or not nb.value:
            continue
        if na.status == "derived" or nb.status == "derived":
            continue
        if na.status == "not_found" or nb.status == "not_found":
            continue
        try:
            de = round(delta_e_00(na.value, nb.value), 2)
        except ValueError as exc:
            logger.debug("Invalid palette color pair (%s vs %s): %s", na.value, nb.value, exc)
            continue
        if 0.0 < de < 5.0:
            _add_conflict(
                GraphConflictFinding(
                    conflict_id=f"palette-collision:{slot_a}:{slot_b}",
                    category="palette_collision",
                    severity="warning",
                    summary=(
                        f"Semantic slots '{slot_a}' ({na.value}) and '{slot_b}' ({nb.value}) "
                        f"are nearly indistinguishable (ΔE00 = {de})."
                    ),
                    node_ids=[na.id, nb.id],
                    metric_value=de,
                    suggested_fix=f"Increase perceptual separation between {slot_a} and {slot_b} (target ΔE00 ≥ 8).",
                )
            )

    # Fragile Hubs: unconfirmed tokens/rules with downstream dependencies
    fragile_hubs: list[FragileHubFinding] = []
    for node in nodes:
        if node.layer not in {"token", "rule"}:
            continue
        if node.kind in {"avoid_color", "avoid_font", "rogue_color", "rogue_font"}:
            continue
        st = (node.status or "").strip().lower()
        is_unconfirmed = st in UNCONFIRMED_STATUSES or "question" in st
        if is_unconfirmed and (node.blast_radius > 0 or node.metadata.get("has_parked_question")):
            affected = sorted(reach.get(node.id, set()))
            fragile_hubs.append(
                FragileHubFinding(
                    node_id=node.id,
                    label=node.label,
                    field_path=node.field_path,
                    status=node.status,
                    blast_radius=node.blast_radius,
                    affected_node_ids=affected[:20],
                    recommended_question=(
                        f"Confirm '{node.label}' ({node.value or 'unset'}) — currently '{node.status}' "
                        f"with {node.blast_radius} downstream dependent node(s)."
                    ),
                )
            )
            if node.severity == "healthy":
                node.severity = "warning"

    fragile_hubs.sort(key=lambda f: (-f.blast_radius, f.label.lower()))

    # Orphans & Rogues
    orphans: list[OrphanOrRogueFinding] = []
    rogues: list[OrphanOrRogueFinding] = []
    canonical_colors = {
        n.id: (n.label, n.value)
        for n in nodes
        if n.layer == "token" and n.kind == "color_token" and _normalize_hex(n.value)
    }

    for node in nodes:
        if node.kind in {"rogue_color", "rogue_font"}:
            nearest_id = node.metadata.get("nearest_token_id")
            nearest_label = node.metadata.get("nearest_token_label")
            de_val = node.metadata.get("delta_e_00")
            if node.kind == "rogue_color" and nearest_id is None and _normalize_hex(node.value):
                nearest_id, nearest_label, de_val = _nearest_canonical_color(node.value, canonical_colors)
            rogues.append(
                OrphanOrRogueFinding(
                    kind="rogue",
                    node_id=node.id,
                    label=node.label,
                    value=node.value,
                    nearest_token_id=nearest_id,
                    nearest_token_label=nearest_label,
                    delta_e_00=float(de_val) if isinstance(de_val, (int, float)) else None,
                    reason=str(
                        node.metadata.get("reason")
                        or f"Observed {node.kind.replace('_', ' ')} '{node.value}' is not mapped to a canonical brand token."
                    ),
                )
            )
        elif node.layer in {"token", "rule"} and node.kind not in {"avoid_color", "avoid_font"}:
            # Count downstream governance/inheritance edges (ignoring purely symmetric contrast pairs)
            downstream_edges = [
                e
                for e in edges
                if e.source == node.id and e.kind in {"inherits_overrides", "constrains", "governs"}
            ]
            if not downstream_edges and node.kind not in {"messaging_pillar", "voice_trait"}:
                orphans.append(
                    OrphanOrRogueFinding(
                        kind="orphan",
                        node_id=node.id,
                        label=node.label,
                        value=node.value,
                        reason=f"Defined {node.kind.replace('_', ' ')} has no downstream design system, rule, or artifact links.",
                    )
                )

    # Top Blast-Radius Hubs
    hub_candidates = [
        n for n in nodes if n.layer in {"token", "rule", "design_system"} and n.blast_radius > 0
    ]
    hub_candidates.sort(key=lambda n: (-n.blast_radius, -(n.in_degree + n.out_degree), n.label.lower()))
    top_hubs = [
        {
            "node_id": n.id,
            "label": n.label,
            "layer": n.layer,
            "kind": n.kind,
            "value": n.value,
            "status": n.status,
            "blast_radius": n.blast_radius,
            "in_degree": n.in_degree,
            "out_degree": n.out_degree,
        }
        for n in hub_candidates[:8]
    ]

    # Cross-Surface Cohesion Score (0–100)
    agreeing_edges = sum(1 for e in edges if e.kind in {"evidences", "inherits_overrides", "governs"} and e.severity == "healthy")
    contrast_pass = sum(1 for e in edges if e.kind == "contrast_pair" and e.severity == "healthy")
    positive_signals = agreeing_edges + contrast_pass

    critical_conflicts = sum(1 for c in conflicts if c.severity == "critical")
    warning_conflicts = sum(1 for c in conflicts if c.severity == "warning")
    fragile_penalty = min(16, len(fragile_hubs) * 4)
    rogue_penalty = min(15, len(rogues) * 3)
    conflict_penalty = critical_conflicts * 10 + warning_conflicts * 5

    if positive_signals == 0 and conflict_penalty == 0:
        cohesion_score = 72
    else:
        base = 100
        # Reward stronger evidence density slightly when conflicts exist
        evidence_bonus = min(8, positive_signals // 6)
        cohesion_score = max(
            0,
            min(100, base - conflict_penalty - fragile_penalty - rogue_penalty + (evidence_bonus if conflict_penalty else 0)),
        )

    open_q_count = brand.onboarding.open_questions if brand.onboarding else 0
    if brand.onboarding:
        extra_ob = brand.onboarding.model_extra or {}
        parked = extra_ob.get("parked_questions") or []
        if isinstance(parked, list) and open_q_count == 0:
            open_q_count = len(parked)

    return BrandGraphDiagnostics(
        cohesion_score=cohesion_score,
        total_nodes=len(nodes),
        total_edges=len(edges),
        layer_counts=layer_counts,
        edge_kind_counts=dict(edge_kind_counts),
        top_hubs=top_hubs,
        fragile_hubs=fragile_hubs,
        orphans=orphans[:25],
        rogues=rogues[:25],
        conflicts=conflicts,
        open_question_count=open_q_count,
    )


def _compute_graph_hash(nodes: list[BrandGraphNode], edges: list[BrandGraphEdge]) -> str:
    canonical = {
        "nodes": sorted((n.id, n.layer, n.kind, n.value, n.status, n.severity) for n in nodes),
        "edges": sorted((e.id, e.source, e.target, e.kind, e.severity) for e in edges),
    }
    return hashlib.sha256(json.dumps(canonical, sort_keys=True).encode("utf-8")).hexdigest()[:16]


def build_brand_graph(
    brand: BrandMaster,
    *,
    brand_path: str | Path | None = None,
    design_systems: list[dict[str, Any]] | None = None,
    sources: list[dict[str, Any]] | None = None,
    artifacts: list[dict[str, Any]] | None = None,
    include_clickhouse: bool = True,
    lens: GraphLens = "all",
) -> BrandGraphSnapshot:
    """Compile a deterministic 6-layer Brand Knowledge Graph from `BrandMaster` and linked records."""
    nodes: dict[str, BrandGraphNode] = {}
    edges: dict[str, BrandGraphEdge] = {}

    def _add_node(node: BrandGraphNode) -> None:
        if node.id not in nodes:
            nodes[node.id] = node

    def _add_edge(edge: BrandGraphEdge) -> None:
        if edge.source == edge.target:
            return
        if edge.source in nodes and edge.target in nodes and edge.id not in edges:
            edges[edge.id] = edge

    ob = brand.onboarding
    field_status: dict[str, str] = dict(ob.field_status) if ob else {}
    ob_extra: dict[str, Any] = dict(ob.model_extra or {}) if ob else {}
    parked_questions = ob_extra.get("parked_questions") if isinstance(ob_extra.get("parked_questions"), list) else []
    parked_by_token: dict[str, dict[str, Any]] = {
        str(q.get("token", "")): q for q in parked_questions if isinstance(q, dict) and q.get("token")
    }

    # Optional ClickHouse records
    db_sources: list[dict[str, Any]] = []
    db_ds: list[dict[str, Any]] = []
    db_artifacts: list[dict[str, Any]] = []
    if include_clickhouse:
        db_sources, db_ds, db_artifacts = _load_clickhouse_supplements(brand.brand_id)

    all_design_systems: list[dict[str, Any]] = list(design_systems or [])
    if not all_design_systems:
        all_design_systems = _discover_sibling_design_systems(brand, brand_path)
    if db_ds:
        existing_ds_ids = {
            str((ds.get("document") or {}).get("id") or ds.get("doc_id") or "")
            for ds in all_design_systems
            if isinstance(ds, dict)
        }
        for ds in db_ds:
            doc_id = str((ds.get("document") or {}).get("id") or ds.get("doc_id") or "")
            if doc_id and doc_id not in existing_ds_ids:
                all_design_systems.append(ds)
                existing_ds_ids.add(doc_id)

    all_artifacts: list[dict[str, Any]] = list(artifacts if artifacts is not None else db_artifacts)

    # ------------------------------------------------------------------
    # Layer 3: Brand DNA Tokens (create first so sources/variants/systems can link cleanly)
    # ------------------------------------------------------------------
    colors = brand.visuals.colors
    palette_names: dict[str, str] = {}
    palette_statuses: dict[str, str] = {}
    if ob:
        for sw in ob.palette:
            norm_hex = _normalize_hex(sw.value)
            if norm_hex and sw.name:
                palette_names.setdefault(norm_hex, sw.name)
            if sw.token:
                palette_statuses[sw.token] = sw.status

    semantic_slots: list[tuple[str, str, str, str]] = [
        ("primary", "Primary Color", colors.primary, "color.primary"),
        ("secondary", "Secondary Color", colors.secondary, "color.secondary"),
        ("accent", "Accent Color", colors.accent, "color.accent"),
        ("background", "Background", colors.background, "color.background"),
        ("surface", "Surface", colors.surface, "color.surface"),
        ("text_primary", "Text Primary", colors.text_primary, "color.text"),
        ("text_secondary", "Text Secondary", colors.text_secondary, "color.text_secondary"),
    ]

    color_token_ids_by_slot: dict[str, str] = {}
    color_token_ids_by_hex: dict[str, str] = {}
    color_token_ids_by_dtcg: dict[str, str] = {}
    canonical_color_lookup: dict[str, tuple[str, str]] = {}

    for slot, default_label, hex_val, dtcg_path in semantic_slots:
        norm = _normalize_hex(hex_val) or "#0F172A"
        f_path = f"visuals.colors.{slot}"
        status = field_status.get(f_path) or palette_statuses.get(dtcg_path) or "confirmed"
        has_parked = dtcg_path in parked_by_token
        swatch_name = palette_names.get(norm)
        label = f"{default_label} ({swatch_name})" if swatch_name else default_label
        node_id = f"token:color:{slot}"
        severity: NodeSeverity = "warning" if (status in UNCONFIRMED_STATUSES or has_parked) else "healthy"

        _add_node(
            BrandGraphNode(
                id=node_id,
                layer="token",
                kind="color_token",
                label=label,
                value=norm,
                status=status,
                severity=severity,
                field_path=f_path,
                metadata={
                    "semantic_slot": slot,
                    "css_var": f"--brand-{slot.replace('_', '-')}",
                    "dtcg_path": dtcg_path,
                    "swatch_name": swatch_name,
                    "has_parked_question": has_parked,
                    "parked_question": parked_by_token.get(dtcg_path),
                },
            )
        )
        color_token_ids_by_slot[slot] = node_id
        color_token_ids_by_hex.setdefault(norm, node_id)
        color_token_ids_by_dtcg[dtcg_path] = node_id
        canonical_color_lookup[node_id] = (label, norm)

    # Extra declared palette swatches beyond the 7 semantic slots
    if ob:
        for sw in ob.palette:
            norm = _normalize_hex(sw.value)
            if not norm or sw.token in color_token_ids_by_dtcg:
                continue
            slug_tok = _slug(sw.token or sw.name or norm)
            node_id = f"token:palette:{slug_tok}"
            label = sw.name or sw.token or norm
            _add_node(
                BrandGraphNode(
                    id=node_id,
                    layer="token",
                    kind="palette_swatch",
                    label=label,
                    value=norm,
                    status=sw.status or "declared",
                    severity="warning" if (sw.status or "").lower() in UNCONFIRMED_STATUSES else "healthy",
                    metadata={"dtcg_path": sw.token, "swatch_name": sw.name},
                )
            )
            color_token_ids_by_hex.setdefault(norm, node_id)
            if sw.token:
                color_token_ids_by_dtcg[sw.token] = node_id
            canonical_color_lookup[node_id] = (label, norm)

    # Typography tokens
    typo = brand.visuals.typography
    font_slots: list[tuple[str, str, str | None, str]] = [
        ("heading_font", "Heading Font", typo.heading_font, typo.scale.h1),
        ("body_font", "Body Font", typo.body_font, typo.scale.body),
        ("mono_font", "Mono Font", typo.mono_font, ""),
    ]
    if typo.editorial_font:
        font_slots.append(("editorial_font", "Editorial Font", typo.editorial_font, ""))

    font_token_ids_by_slot: dict[str, str] = {}
    canonical_fonts_lower: dict[str, str] = {}
    for slot, label, font_name, size_hint in font_slots:
        if not font_name:
            continue
        f_path = f"visuals.typography.{slot}"
        status = field_status.get(f_path, "confirmed")
        node_id = f"token:font:{slot}"
        _add_node(
            BrandGraphNode(
                id=node_id,
                layer="token",
                kind="font_token",
                label=f"{label}: {font_name}",
                value=font_name,
                status=status,
                severity="warning" if status in UNCONFIRMED_STATUSES else "healthy",
                field_path=f_path,
                metadata={"slot": slot, "scale_hint": size_hint},
            )
        )
        font_token_ids_by_slot[slot] = node_id
        canonical_fonts_lower[font_name.strip().lower()] = node_id

    # Layout / style archetype token
    arch = brand.visuals.layout_preferences.style_archetype
    arch_status = field_status.get("visuals.layout_preferences", "confirmed")
    arch_node_id = "token:layout:archetype"
    _add_node(
        BrandGraphNode(
            id=arch_node_id,
            layer="token",
            kind="layout_token",
            label=f"Style Archetype: {arch}",
            value=f"{arch} · {brand.visuals.layout_preferences.density} · r={brand.visuals.layout_preferences.border_radius}",
            status=arch_status,
            severity="info" if arch_status in UNCONFIRMED_STATUSES else "healthy",
            field_path="visuals.layout_preferences.style_archetype",
            metadata={
                "style_archetype": arch,
                "density": brand.visuals.layout_preferences.density,
                "border_radius": brand.visuals.layout_preferences.border_radius,
            },
        )
    )

    # Voice & Messaging tokens
    voice_terms = list(brand.identity.tone_of_voice or [])
    voice_candidates = ob_extra.get("voice_candidates") if isinstance(ob_extra.get("voice_candidates"), list) else []
    voice_candidate_sources: dict[str, str] = {}
    for vc in voice_candidates:
        if isinstance(vc, dict):
            src_name = str(vc.get("source") or "")
            for w in vc.get("words") or []:
                w_clean = str(w).strip()
                if w_clean and w_clean not in voice_terms:
                    voice_terms.append(w_clean)
                if w_clean and src_name:
                    voice_candidate_sources[w_clean.lower()] = src_name

    voice_node_ids: list[str] = []
    for idx, trait in enumerate(voice_terms[:8]):
        nid = f"token:voice:{_slug(trait)}-{idx}"
        in_declared = trait in (brand.identity.tone_of_voice or [])
        _add_node(
            BrandGraphNode(
                id=nid,
                layer="token",
                kind="voice_trait",
                label=f"Voice: {trait}",
                value=trait,
                status="confirmed" if in_declared else "measured",
                severity="healthy",
                field_path="identity.tone_of_voice",
                metadata={"source_hint": voice_candidate_sources.get(trait.lower())},
            )
        )
        voice_node_ids.append(nid)

    for idx, pillar in enumerate((brand.identity.messaging_pillars or [])[:6]):
        nid = f"token:pillar:{_slug(pillar.title)}-{idx}"
        _add_node(
            BrandGraphNode(
                id=nid,
                layer="token",
                kind="messaging_pillar",
                label=pillar.title,
                value=pillar.value_claim[:120],
                status="confirmed",
                severity="healthy",
                field_path=f"identity.messaging_pillars.{idx}",
                metadata={"example_metric": pillar.example_metric},
            )
        )

    # Avoid tokens (forbidden colors and fonts) + immediate collision checks
    avoid_color_ids: list[str] = []
    avoid_font_ids: list[str] = []
    if ob and ob.avoid:
        for hex_avoid in ob.avoid.colors:
            norm = _normalize_hex(hex_avoid)
            if not norm:
                continue
            nid = f"token:avoid:color:{norm.lstrip('#').lower()}"
            _add_node(
                BrandGraphNode(
                    id=nid,
                    layer="token",
                    kind="avoid_color",
                    label=f"Avoid Color: {norm}",
                    value=norm,
                    status="confirmed",
                    severity="info",
                    field_path="onboarding.avoid.colors",
                )
            )
            avoid_color_ids.append(nid)
            for slot, tok_id in color_token_ids_by_slot.items():
                tok_hex = nodes[tok_id].value
                try:
                    de = round(delta_e_00(norm, tok_hex), 2)
                except ValueError as exc:
                    logger.debug("Invalid avoid color compare (%s vs %s): %s", norm, tok_hex, exc)
                    continue
                if de <= 2.5:
                    nodes[tok_id].severity = "critical"
                    _add_edge(
                        BrandGraphEdge(
                            id=f"forbids:{nid}:{tok_id}",
                            source=nid,
                            target=tok_id,
                            kind="forbids",
                            label=f"Active {slot} ({tok_hex}) matches avoided color {norm} (ΔE00={de})",
                            severity="critical",
                            metadata={"delta_e_00": de},
                        )
                    )

        for font_avoid in ob.avoid.fonts:
            clean_f = font_avoid.strip()
            if not clean_f:
                continue
            nid = f"token:avoid:font:{_slug(clean_f)}"
            _add_node(
                BrandGraphNode(
                    id=nid,
                    layer="token",
                    kind="avoid_font",
                    label=f"Avoid Font: {clean_f}",
                    value=clean_f,
                    status="confirmed",
                    severity="info",
                    field_path="onboarding.avoid.fonts",
                )
            )
            avoid_font_ids.append(nid)
            for slot, tok_id in font_token_ids_by_slot.items():
                if nodes[tok_id].value.strip().lower() == clean_f.lower():
                    nodes[tok_id].severity = "critical"
                    _add_edge(
                        BrandGraphEdge(
                            id=f"forbids:{nid}:{tok_id}",
                            source=nid,
                            target=tok_id,
                            kind="forbids",
                            label=f"Active {slot} uses forbidden font '{clean_f}'",
                            severity="critical",
                        )
                    )

    # Detect unanchored `web_fonts` from onboarding as shadow/rogue fonts
    web_fonts = ob_extra.get("web_fonts") if isinstance(ob_extra.get("web_fonts"), list) else []
    for wf in web_fonts:
        if not isinstance(wf, dict):
            continue
        fam = str(wf.get("family") or "").strip()
        if not fam or fam.lower() in canonical_fonts_lower:
            continue
        rogue_id = f"token:rogue:font:{_slug(fam)}"
        _add_node(
            BrandGraphNode(
                id=rogue_id,
                layer="token",
                kind="rogue_font",
                label=f"Unmapped Web Font: {fam}",
                value=fam,
                status="observed",
                severity="warning",
                metadata={
                    "weights": wf.get("weights") or [],
                    "reason": f"Web font '{fam}' was loaded on live pages but is not assigned to heading/body/mono typography.",
                },
            )
        )
        # Link to closest canonical font role (body_font) as drift
        target_font = font_token_ids_by_slot.get("body_font") or font_token_ids_by_slot.get("heading_font")
        if target_font:
            _add_edge(
                BrandGraphEdge(
                    id=f"drift:{rogue_id}:{target_font}",
                    source=rogue_id,
                    target=target_font,
                    kind="drifts_from",
                    label=f"Extra loaded web font '{fam}' vs canonical '{nodes[target_font].value}'",
                    severity="warning",
                )
            )

    # WCAG Contrast Pair Edges between semantic color tokens
    wcag_report = audit_color_accessibility(brand)
    for pair in wcag_report.pairs:
        fg_id = color_token_ids_by_slot.get(pair.foreground_token)
        bg_id = color_token_ids_by_slot.get(pair.background_token)
        if not fg_id or not bg_id:
            continue
        # Match threshold used in audit_color_accessibility
        min_req = 4.5 if pair.foreground_token in {"text_primary", "text_secondary", "primary"} else 3.0
        passes = pair.contrast_ratio >= min_req
        edge_sev: NodeSeverity = "healthy" if passes else ("critical" if pair.contrast_ratio < 3.0 else "warning")
        _add_edge(
            BrandGraphEdge(
                id=f"contrast:{pair.foreground_token}:{pair.background_token}",
                source=fg_id,
                target=bg_id,
                kind="contrast_pair",
                label=f"{pair.contrast_ratio}:1 ({pair.rating})",
                weight=pair.contrast_ratio,
                severity=edge_sev,
                metadata={
                    "pair_name": pair.pair_name,
                    "contrast_ratio": pair.contrast_ratio,
                    "wcag_rating": pair.rating,
                    "min_required": min_req,
                    "passed": passes,
                    "suggested_foreground_hex": pair.suggested_foreground_hex,
                },
            )
        )
        if not passes and nodes[fg_id].severity == "healthy":
            nodes[fg_id].severity = edge_sev

    # ------------------------------------------------------------------
    # Layer 1: Sources & Surfaces (onboarding.sources, social, look_readings, ClickHouse)
    # ------------------------------------------------------------------
    source_node_ids_by_name: dict[str, str] = {}
    combined_sources: list[dict[str, Any]] = []
    if ob and ob.sources:
        for s in ob.sources:
            combined_sources.append(s.model_dump(mode="json"))
    for s in sources or []:
        if isinstance(s, dict):
            combined_sources.append(s)
    for s in db_sources:
        if isinstance(s, dict):
            combined_sources.append(s)

    seen_source_keys: set[str] = set()
    for idx, src in enumerate(combined_sources):
        name = str(src.get("name") or src.get("url") or f"source-{idx}").strip()
        dedupe_key = name.lower()
        if not name or dedupe_key in seen_source_keys:
            continue
        seen_source_keys.add(dedupe_key)
        kind = str(src.get("kind") or "pdf").lower()
        labelled_as = str(src.get("labelled_as") or "")
        src_id = f"source:{kind}:{_slug(name)}-{_short_hash(name)[:6]}"
        _add_node(
            BrandGraphNode(
                id=src_id,
                layer="source",
                kind=f"{kind}_source",
                label=name,
                value=str(src.get("url") or labelled_as or f"{src.get('pages', 1)}p"),
                status="measured",
                severity="healthy",
                metadata={
                    "url": src.get("url"),
                    "pages": int(src.get("pages") or 1),
                    "labelled_as": labelled_as,
                    "channel": src.get("channel"),
                    "audience": src.get("audience"),
                    "unit": src.get("unit"),
                    "locale": src.get("locale"),
                    "dated": src.get("dated"),
                    "sha256": src.get("sha256"),
                },
            )
        )
        source_node_ids_by_name[name.lower()] = src_id

        # Link source -> evidenced tokens intelligently by source label/name/payload
        lower_name = name.lower()
        lower_label = labelled_as.lower()
        is_color_doc = "color" in lower_name or "colour" in lower_name or "brand" in lower_label or "website" in lower_label
        is_typo_doc = "typo" in lower_name or "font" in lower_name or "brand" in lower_label or "website" in lower_label
        is_story_doc = "story" in lower_name or "voice" in lower_name or "about" in lower_name

        if is_color_doc or kind == "pdf":
            for slot in ("primary", "accent", "background", "text_primary"):
                tid = color_token_ids_by_slot.get(slot)
                if tid and nodes[tid].status != "not_found":
                    _add_edge(
                        BrandGraphEdge(
                            id=f"ev:{src_id}:{tid}",
                            source=src_id,
                            target=tid,
                            kind="evidences",
                            label=f"evidences {slot}",
                            weight=float(max(1, int(src.get("pages") or 1))),
                        )
                    )
        if is_typo_doc or kind == "pdf":
            for slot in ("heading_font", "body_font"):
                tid = font_token_ids_by_slot.get(slot)
                if tid and nodes[tid].status != "not_found":
                    _add_edge(
                        BrandGraphEdge(
                            id=f"ev:{src_id}:{tid}",
                            source=src_id,
                            target=tid,
                            kind="evidences",
                            label=f"evidences {slot}",
                        )
                    )
        if is_story_doc:
            for vid in voice_node_ids:
                _add_edge(
                    BrandGraphEdge(
                        id=f"ev:{src_id}:{vid}",
                        source=src_id,
                        target=vid,
                        kind="evidences",
                        label="evidences tone",
                    )
                )

    # Link voice_candidates with explicit `source` hints
    for vid in voice_node_ids:
        src_hint = str(nodes[vid].metadata.get("source_hint") or "").lower()
        if src_hint and src_hint in source_node_ids_by_name:
            src_id = source_node_ids_by_name[src_hint]
            _add_edge(
                BrandGraphEdge(
                    id=f"ev:{src_id}:{vid}",
                    source=src_id,
                    target=vid,
                    kind="evidences",
                    label="quoted voice evidence",
                )
            )

    # Social sources (`onboarding.social`)
    if ob and ob.social:
        for idx, soc in enumerate(ob.social):
            if not isinstance(soc, dict):
                continue
            net = str(soc.get("network") or "social")
            handle = str(soc.get("handle") or f"profile-{idx}")
            sid = f"source:social:{_slug(net)}-{_slug(handle)}"
            _add_node(
                BrandGraphNode(
                    id=sid,
                    layer="source",
                    kind="social_source",
                    label=f"{net.title()}: @{handle.lstrip('@')}",
                    value=str(soc.get("url") or f"{soc.get('posts_read', 0)} posts"),
                    status="social_profile",
                    severity="healthy",
                    metadata={
                        "network": net,
                        "handle": handle,
                        "posts_read": soc.get("posts_read", 0),
                        "link_leads_to_website": soc.get("link_leads_to_website"),
                    },
                )
            )
            for vid in voice_node_ids[:3]:
                _add_edge(
                    BrandGraphEdge(
                        id=f"ev:{sid}:{vid}",
                        source=sid,
                        target=vid,
                        kind="evidences",
                        label="social voice signal",
                    )
                )

    # Ensure at least the canonical `source_url` exists as a root source node if sources list is empty
    if not any(n.layer == "source" for n in nodes.values()) and brand.source_url:
        root_src_id = f"source:web:{_slug(brand.source_url)}"
        _add_node(
            BrandGraphNode(
                id=root_src_id,
                layer="source",
                kind="web_source",
                label=brand.source_url,
                value="primary website",
                status="measured",
                metadata={"url": brand.source_url},
            )
        )
        for tid in list(color_token_ids_by_slot.values())[:4] + list(font_token_ids_by_slot.values())[:2]:
            _add_edge(
                BrandGraphEdge(
                    id=f"ev:{root_src_id}:{tid}",
                    source=root_src_id,
                    target=tid,
                    kind="evidences",
                    label="website extraction",
                )
            )

    # Look readings (`onboarding.look_readings`) — detect cross-source contradictions!
    if ob and ob.look_readings:
        for idx, reading in enumerate(ob.look_readings):
            if not isinstance(reading, dict):
                continue
            src_name = str(reading.get("source") or f"reading-{idx}")
            agreed = reading.get("agreed")
            src_id = source_node_ids_by_name.get(src_name.lower())
            if not src_id:
                src_id = f"source:reading:{_slug(src_name)}-{idx}"
                _add_node(
                    BrandGraphNode(
                        id=src_id,
                        layer="source",
                        kind="look_reading",
                        label=src_name,
                        value=str(reading.get("style") or reading.get("density_seen") or "look reading"),
                        status="measured",
                        severity="warning" if agreed is False else "healthy",
                        metadata=reading,
                    )
                )
            if agreed is False:
                nodes[src_id].severity = "warning"
                _add_edge(
                    BrandGraphEdge(
                        id=f"contradicts:look:{src_id}:{arch_node_id}",
                        source=src_id,
                        target=arch_node_id,
                        kind="contradicts",
                        label=(
                            f"Visual density/style disagreement on {src_name} "
                            f"(seen={reading.get('density_seen')} vs measured={reading.get('density_measured')})"
                        ),
                        severity="warning",
                        metadata=reading,
                    )
                )

    # ------------------------------------------------------------------
    # Layer 2: Brand Units & Variant Overlays (`brand.variants`)
    # ------------------------------------------------------------------
    variants = brand.variants if isinstance(brand.variants, dict) else {}
    unit_node_ids: dict[str, str] = {}
    for unit in variants.get("units") or []:
        if not isinstance(unit, dict) or not unit.get("id"):
            continue
        uid = str(unit["id"])
        nid = f"variant:unit:{_slug(uid)}"
        _add_node(
            BrandGraphNode(
                id=nid,
                layer="unit_variant",
                kind="brand_unit",
                label=str(unit.get("name") or uid),
                value=f"inherits: {unit.get('inherits', 'all')}",
                status="confirmed",
                metadata=unit,
            )
        )
        unit_node_ids[uid] = nid

    for unit in variants.get("units") or []:
        if not isinstance(unit, dict):
            continue
        uid = str(unit.get("id") or "")
        parent_id = unit.get("parent")
        if uid in unit_node_ids and parent_id and str(parent_id) in unit_node_ids:
            _add_edge(
                BrandGraphEdge(
                    id=f"inherits:unit:{unit_node_ids[str(parent_id)]}:{unit_node_ids[uid]}",
                    source=unit_node_ids[str(parent_id)],
                    target=unit_node_ids[uid],
                    kind="inherits_overrides",
                    label=f"inherits ({unit.get('inherits', 'all')})",
                )
            )

    for idx, overlay in enumerate(variants.get("overlays") or []):
        if not isinstance(overlay, dict):
            continue
        scope = overlay.get("scope") if isinstance(overlay.get("scope"), dict) else {}
        scope_label = ", ".join(f"{k}={v}" for k, v in scope.items() if v) or f"overlay-{idx + 1}"
        ov_id = f"variant:overlay:{_slug(scope_label)}-{idx}"
        ov_status = str(overlay.get("status") or "observed")
        _add_node(
            BrandGraphNode(
                id=ov_id,
                layer="unit_variant",
                kind="variant_overlay",
                label=f"Overlay ({scope_label})",
                value=", ".join(f"{k}={v}" for k, v in (overlay.get("set") or {}).items())[:100],
                status=ov_status,
                severity="warning" if ov_status == "observed" else "healthy",
                metadata=overlay,
            )
        )
        for src_ref in overlay.get("sources") or []:
            sid = source_node_ids_by_name.get(str(src_ref).lower())
            if sid:
                _add_edge(
                    BrandGraphEdge(
                        id=f"ev:{sid}:{ov_id}",
                        source=sid,
                        target=ov_id,
                        kind="evidences",
                        label="variant evidence",
                    )
                )
        for tok_key, tok_val in (overlay.get("set") or {}).items():
            target_id = (
                color_token_ids_by_dtcg.get(tok_key)
                or color_token_ids_by_slot.get(tok_key.split(".")[-1])
                or font_token_ids_by_slot.get(tok_key.split(".")[-1])
            )
            if target_id:
                _add_edge(
                    BrandGraphEdge(
                        id=f"override:{ov_id}:{target_id}",
                        source=ov_id,
                        target=target_id,
                        kind="inherits_overrides",
                        label=f"overrides -> {tok_val}",
                    )
                )

    for idx, obs in enumerate(variants.get("observed") or []):
        if not isinstance(obs, dict):
            continue
        field_name = str(obs.get("field") or "token")
        obs_val = str(obs.get("value") or "")
        scope = obs.get("scope") if isinstance(obs.get("scope"), dict) else {}
        scope_desc = ", ".join(f"{k}={v}" for k, v in scope.items() if v) or "observed"
        obs_id = f"variant:observed:{_slug(field_name)}-{idx}"
        _add_node(
            BrandGraphNode(
                id=obs_id,
                layer="unit_variant",
                kind="observed_drift",
                label=f"Observed {field_name} ({scope_desc})",
                value=obs_val,
                status="observed",
                severity="warning",
                metadata=obs,
            )
        )
        target_id = (
            color_token_ids_by_dtcg.get(field_name)
            or color_token_ids_by_slot.get(field_name.split(".")[-1])
            or font_token_ids_by_slot.get(field_name.split(".")[-1])
        )
        if target_id:
            de_meta: dict[str, Any] = {}
            norm_obs = _normalize_hex(obs_val)
            norm_target = _normalize_hex(nodes[target_id].value)
            if norm_obs and norm_target:
                de_meta["delta_e_00"] = round(delta_e_00(norm_obs, norm_target), 2)
            _add_edge(
                BrandGraphEdge(
                    id=f"drift:{obs_id}:{target_id}",
                    source=obs_id,
                    target=target_id,
                    kind="drifts_from",
                    label=f"Observed variant '{obs_val}' diverges from canonical '{nodes[target_id].value}'",
                    severity="warning",
                    metadata=de_meta,
                )
            )

    # ------------------------------------------------------------------
    # Layer 4: Rules & Guardrails (4 scopes in learned_preferences + variants.rules)
    # ------------------------------------------------------------------
    lp = brand.learned_preferences
    rule_scopes: list[tuple[str, str, list[str]]] = [
        ("presentation_rules", "Presentation", lp.presentation_rules),
        ("visual_edit_rules", "Visual Edit", lp.visual_edit_rules),
        ("document_rules", "Documents", lp.document_rules),
        ("copywriting_rules", "Copywriting", lp.copywriting_rules),
    ]
    rule_ids_by_scope: dict[str, list[str]] = defaultdict(list)

    for scope_key, scope_label, rules in rule_scopes:
        for idx, rule_text in enumerate(rules):
            clean = rule_text.strip()
            if not clean:
                continue
            rid = f"rule:{scope_key}:{idx}-{_short_hash(clean)[:6]}"
            _add_node(
                BrandGraphNode(
                    id=rid,
                    layer="rule",
                    kind=scope_key,
                    label=f"[{scope_label}] {clean[:72]}{'…' if len(clean) > 72 else ''}",
                    value=clean,
                    status="confirmed",
                    severity="healthy",
                    field_path=f"learned_preferences.{scope_key}.{idx}",
                    metadata={"scope": scope_key, "scope_label": scope_label, "full_text": clean},
                )
            )
            rule_ids_by_scope[scope_key].append(rid)

            # Link rules to referenced hex colors, fonts, avoid tokens, and voice traits
            low = clean.lower()
            for hex_hit in HEX_RE.findall(clean):
                norm_hit = _normalize_hex(hex_hit)
                if not norm_hit:
                    continue
                if norm_hit in color_token_ids_by_hex:
                    target_tok = color_token_ids_by_hex[norm_hit]
                    _add_edge(
                        BrandGraphEdge(
                            id=f"constrains:{rid}:{target_tok}",
                            source=rid,
                            target=target_tok,
                            kind="constrains",
                            label="governs color",
                        )
                    )
                elif f"token:avoid:color:{norm_hit.lstrip('#').lower()}" in nodes:
                    avoid_tok = f"token:avoid:color:{norm_hit.lstrip('#').lower()}"
                    _add_edge(
                        BrandGraphEdge(
                            id=f"constrains:{rid}:{avoid_tok}",
                            source=rid,
                            target=avoid_tok,
                            kind="constrains",
                            label="enforces avoid",
                        )
                    )

            for font_low, f_tok_id in canonical_fonts_lower.items():
                if font_low in low:
                    _add_edge(
                        BrandGraphEdge(
                            id=f"constrains:{rid}:{f_tok_id}",
                            source=rid,
                            target=f_tok_id,
                            kind="constrains",
                            label="governs font",
                        )
                    )
            for af_id in avoid_font_ids:
                if nodes[af_id].value.lower() in low:
                    _add_edge(
                        BrandGraphEdge(
                            id=f"constrains:{rid}:{af_id}",
                            source=rid,
                            target=af_id,
                            kind="constrains",
                            label="enforces font ban",
                        )
                    )
            if scope_key == "copywriting_rules":
                for vid in voice_node_ids[:3]:
                    _add_edge(
                        BrandGraphEdge(
                            id=f"constrains:{rid}:{vid}",
                            source=rid,
                            target=vid,
                            kind="constrains",
                            label="governs voice",
                        )
                    )

    # ------------------------------------------------------------------
    # Layer 5: Document Design Systems
    # ------------------------------------------------------------------
    ds_node_ids_by_doc_id: dict[str, str] = {}

    # Seed from actual design-systems/*.json specs first
    for ds in all_design_systems:
        doc_meta = ds.get("document") if isinstance(ds.get("document"), dict) else {}
        doc_id = str(doc_meta.get("id") or ds.get("doc_id") or "").strip()
        if not doc_id:
            continue
        label = str(doc_meta.get("label") or ds.get("label") or doc_id)
        arch_obj = doc_meta.get("archetype") if isinstance(doc_meta.get("archetype"), dict) else {}
        arch_label = str(arch_obj.get("label") or ds.get("archetype") or "Document")
        has_example = bool(doc_meta.get("has_example"))
        ds_nid = f"ds:{_slug(doc_id)}"
        _add_node(
            BrandGraphNode(
                id=ds_nid,
                layer="design_system",
                kind="document_design_system",
                label=label,
                value=f"{arch_label} · {doc_meta.get('medium', 'screen')}",
                status="confirmed" if has_example else "declared",
                severity="healthy",
                metadata={
                    "doc_id": doc_id,
                    "archetype": arch_label,
                    "medium": doc_meta.get("medium"),
                    "has_example": has_example,
                    "origin": doc_meta.get("origin"),
                },
            )
        )
        ds_node_ids_by_doc_id[doc_id] = ds_nid

        # Connect tokens referenced in this design system
        ds_colors = ds.get("colors") if isinstance(ds.get("colors"), dict) else {}
        linked_any_color = False
        for role_key, spec in ds_colors.items():
            if not isinstance(spec, dict):
                continue
            dtcg = str(spec.get("token") or "")
            slot_key = "text_primary" if role_key == "text" else role_key
            tok_id = color_token_ids_by_dtcg.get(dtcg) or color_token_ids_by_slot.get(slot_key)
            if tok_id:
                linked_any_color = True
                _add_edge(
                    BrandGraphEdge(
                        id=f"inherits:{tok_id}:{ds_nid}",
                        source=tok_id,
                        target=ds_nid,
                        kind="inherits_overrides",
                        label=f"role: {role_key}",
                    )
                )
        if not linked_any_color:
            for slot in ("primary", "accent", "background", "text_primary"):
                tid = color_token_ids_by_slot.get(slot)
                if tid:
                    _add_edge(
                        BrandGraphEdge(
                            id=f"inherits:{tid}:{ds_nid}",
                            source=tid,
                            target=ds_nid,
                            kind="inherits_overrides",
                            label=f"inherits {slot}",
                        )
                    )

        for slot in ("heading_font", "body_font"):
            fid = font_token_ids_by_slot.get(slot)
            if fid:
                _add_edge(
                    BrandGraphEdge(
                        id=f"inherits:{fid}:{ds_nid}",
                        source=fid,
                        target=ds_nid,
                        kind="inherits_overrides",
                        label=f"inherits {slot}",
                    )
                )
        _add_edge(
            BrandGraphEdge(
                id=f"inherits:{arch_node_id}:{ds_nid}",
                source=arch_node_id,
                target=ds_nid,
                kind="inherits_overrides",
                label="layout style",
            )
        )

    # Also include planned documents from `onboarding.document_plan` not yet materialized on disk
    if ob and ob.document_plan:
        for item in ob.document_plan:
            if item.id in ds_node_ids_by_doc_id:
                continue
            ds_nid = f"ds:{_slug(item.id)}"
            _add_node(
                BrandGraphNode(
                    id=ds_nid,
                    layer="design_system",
                    kind="planned_document_system",
                    label=item.label,
                    value="example measured" if item.has_example else "planned",
                    status="confirmed" if item.has_example else "declared",
                    severity="healthy",
                    metadata={"doc_id": item.id, "has_example": item.has_example},
                )
            )
            ds_node_ids_by_doc_id[item.id] = ds_nid
            for slot in ("primary", "accent", "background", "text_primary"):
                tid = color_token_ids_by_slot.get(slot)
                if tid and nodes[tid].status != "not_found":
                    _add_edge(
                        BrandGraphEdge(
                            id=f"inherits:{tid}:{ds_nid}",
                            source=tid,
                            target=ds_nid,
                            kind="inherits_overrides",
                            label=f"inherits {slot}",
                        )
                    )
            for slot in ("heading_font", "body_font"):
                fid = font_token_ids_by_slot.get(slot)
                if fid and nodes[fid].status != "not_found":
                    _add_edge(
                        BrandGraphEdge(
                            id=f"inherits:{fid}:{ds_nid}",
                            source=fid,
                            target=ds_nid,
                            kind="inherits_overrides",
                            label=f"inherits {slot}",
                        )
                    )

    # Ensure at least a default Presentation Deck system node exists so rules/artifacts have a hub
    if not ds_node_ids_by_doc_id:
        default_ds_id = "ds:presentation"
        _add_node(
            BrandGraphNode(
                id=default_ds_id,
                layer="design_system",
                kind="document_design_system",
                label="Presentation Deck",
                value="Slide deck · screen",
                status="declared",
                metadata={"doc_id": "presentation"},
            )
        )
        ds_node_ids_by_doc_id["presentation"] = default_ds_id
        for tid in list(color_token_ids_by_slot.values()) + list(font_token_ids_by_slot.values()):
            _add_edge(
                BrandGraphEdge(
                    id=f"inherits:{tid}:{default_ds_id}",
                    source=tid,
                    target=default_ds_id,
                    kind="inherits_overrides",
                    label="inherits token",
                )
            )

    # Link sources with matching `labelled_as` directly to their document design system
    for node in list(nodes.values()):
        if node.layer != "source":
            continue
        lbl = str(node.metadata.get("labelled_as") or "").strip().lower()
        if lbl and lbl in ds_node_ids_by_doc_id:
            target_ds = ds_node_ids_by_doc_id[lbl]
            _add_edge(
                BrandGraphEdge(
                    id=f"ev:{node.id}:{target_ds}",
                    source=node.id,
                    target=target_ds,
                    kind="evidences",
                    label=f"specimen for {lbl}",
                )
            )

    # Link scoped rules -> relevant document design systems
    for doc_id, ds_nid in ds_node_ids_by_doc_id.items():
        low_doc = doc_id.lower()
        is_slide = any(k in low_doc for k in ("deck", "presentation", "slide"))
        target_scopes = ["presentation_rules"] if is_slide else ["document_rules"]
        target_scopes.append("copywriting_rules")
        for sc in target_scopes:
            for rid in rule_ids_by_scope.get(sc, []):
                _add_edge(
                    BrandGraphEdge(
                        id=f"constrains:{rid}:{ds_nid}",
                        source=rid,
                        target=ds_nid,
                        kind="constrains",
                        label=f"{sc.replace('_rules', '')} rule",
                    )
                )

    # ------------------------------------------------------------------
    # Layer 6: Artifacts & Audited Assets
    # ------------------------------------------------------------------
    for idx, art in enumerate(all_artifacts[:24]):
        if not isinstance(art, dict):
            continue
        art_raw_id = str(art.get("id") or art.get("artifact_id") or f"artifact-{idx}")
        art_nid = f"artifact:{_slug(art_raw_id)}-{_short_hash(art_raw_id)[:5]}"
        art_name = str(art.get("name") or art_raw_id)
        score = int(art.get("score") or 90)
        art_status = str(art.get("status") or "Draft")
        art_sev: NodeSeverity = (
            "critical"
            if score < 70 or art_status.lower() == "needs fixes"
            else ("warning" if score < 85 else "healthy")
        )
        _add_node(
            BrandGraphNode(
                id=art_nid,
                layer="artifact",
                kind=str(art.get("category") or art.get("type") or "artifact").lower(),
                label=art_name,
                value=f"{score}% · {art_status}",
                status=art_status,
                severity=art_sev,
                metadata={
                    "artifact_id": art_raw_id,
                    "type": art.get("type"),
                    "category": art.get("category"),
                    "score": score,
                    "design_system_id": art.get("design_system_id") or art.get("designSystemId"),
                    "preview_url": art.get("previewUrl") or art.get("preview_url"),
                },
            )
        )
        ds_ref = str(art.get("design_system_id") or art.get("designSystemId") or "").strip()
        target_ds = ds_node_ids_by_doc_id.get(ds_ref)
        if not target_ds:
            cat_low = str(art.get("category") or art.get("type") or "").lower()
            if "deck" in cat_low or "presentation" in cat_low:
                target_ds = ds_node_ids_by_doc_id.get("pitch-deck") or ds_node_ids_by_doc_id.get("presentation")
            elif "offer" in cat_low or "document" in cat_low:
                target_ds = ds_node_ids_by_doc_id.get("offer") or ds_node_ids_by_doc_id.get("one-pager")
        if not target_ds and ds_node_ids_by_doc_id:
            target_ds = next(iter(ds_node_ids_by_doc_id.values()))
        if target_ds:
            _add_edge(
                BrandGraphEdge(
                    id=f"governs:{target_ds}:{art_nid}",
                    source=target_ds,
                    target=art_nid,
                    kind="governs",
                    label=f"score {score}%",
                    weight=score / 100.0,
                    severity=art_sev,
                    metadata={"score": score},
                )
            )
        # Visual artifacts also governed by visual_edit_rules
        if "visual" in str(art.get("category") or art.get("type") or "").lower():
            for rid in rule_ids_by_scope.get("visual_edit_rules", []):
                _add_edge(
                    BrandGraphEdge(
                        id=f"constrains:{rid}:{art_nid}",
                        source=rid,
                        target=art_nid,
                        kind="constrains",
                        label="visual rule",
                    )
                )

    node_list = list(nodes.values())
    edge_list = list(edges.values())
    diagnostics = compute_graph_diagnostics(brand, node_list, edge_list)
    snapshot = BrandGraphSnapshot(
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        lens="all",
        graph_hash=_compute_graph_hash(node_list, edge_list),
        nodes=node_list,
        edges=edge_list,
        diagnostics=diagnostics,
    )
    return filter_graph_by_lens(snapshot, lens) if lens != "all" else snapshot


def filter_graph_by_lens(snapshot: BrandGraphSnapshot, lens: GraphLens) -> BrandGraphSnapshot:
    """Return a lens-filtered projection of `snapshot` while preserving full diagnostics."""
    if lens in {"all", "lineage"}:
        return snapshot.model_copy(update={"lens": lens})

    if lens == "conflicts":
        conflict_node_ids: set[str] = set()
        for c in snapshot.diagnostics.conflicts:
            conflict_node_ids.update(c.node_ids)
        for fh in snapshot.diagnostics.fragile_hubs:
            conflict_node_ids.add(fh.node_id)
        for rg in snapshot.diagnostics.rogues:
            conflict_node_ids.add(rg.node_id)
            if rg.nearest_token_id:
                conflict_node_ids.add(rg.nearest_token_id)

        filtered_edges = [
            e
            for e in snapshot.edges
            if e.severity in {"warning", "critical"}
            or e.kind in {"contradicts", "drifts_from", "forbids"}
            or (e.source in conflict_node_ids and e.target in conflict_node_ids)
        ]
        for e in filtered_edges:
            conflict_node_ids.add(e.source)
            conflict_node_ids.add(e.target)
        filtered_nodes = [
            n for n in snapshot.nodes if n.id in conflict_node_ids or n.severity in {"warning", "critical"}
        ]
        return snapshot.model_copy(
            update={"lens": lens, "nodes": filtered_nodes, "edges": filtered_edges}
        )

    if lens == "blast_radius":
        keep_layers: set[NodeLayer] = {"token", "rule", "design_system", "artifact"}
        filtered_nodes = [n for n in snapshot.nodes if n.layer in keep_layers]
        kept_ids = {n.id for n in filtered_nodes}
        filtered_edges = [
            e
            for e in snapshot.edges
            if e.source in kept_ids
            and e.target in kept_ids
            and e.kind in {"inherits_overrides", "constrains", "governs", "contrast_pair", "forbids"}
        ]
        return snapshot.model_copy(
            update={"lens": lens, "nodes": filtered_nodes, "edges": filtered_edges}
        )

    if lens == "surface_map":
        keep_layers = {"source", "unit_variant", "token"}
        filtered_nodes = [n for n in snapshot.nodes if n.layer in keep_layers]
        kept_ids = {n.id for n in filtered_nodes}
        filtered_edges = [
            e
            for e in snapshot.edges
            if e.source in kept_ids
            and e.target in kept_ids
            and e.kind in {"evidences", "drifts_from", "contradicts", "inherits_overrides"}
        ]
        return snapshot.model_copy(
            update={"lens": lens, "nodes": filtered_nodes, "edges": filtered_edges}
        )

    return snapshot


def extract_neighborhood(
    snapshot: BrandGraphSnapshot,
    node_id: str,
    hops: int = 1,
) -> GraphNeighborhoodResponse:
    """Return the 1–2 hop upstream and downstream ego-graph centered on `node_id`."""
    safe_hops = max(1, min(2, int(hops)))
    node_map = {n.id: n for n in snapshot.nodes}
    if node_id not in node_map:
        raise KeyError(f"Node '{node_id}' not found in brand graph '{snapshot.brand_id}'.")

    incoming: dict[str, list[BrandGraphEdge]] = defaultdict(list)
    outgoing: dict[str, list[BrandGraphEdge]] = defaultdict(list)
    for edge in snapshot.edges:
        outgoing[edge.source].append(edge)
        incoming[edge.target].append(edge)

    visited: set[str] = {node_id}
    upstream: set[str] = set()
    downstream: set[str] = set()
    kept_edge_ids: set[str] = set()

    # Expand upstream
    frontier = {node_id}
    for _ in range(safe_hops):
        next_frontier: set[str] = set()
        for cur in frontier:
            for e in incoming.get(cur, []):
                kept_edge_ids.add(e.id)
                if e.source not in visited:
                    visited.add(e.source)
                    upstream.add(e.source)
                    next_frontier.add(e.source)
        frontier = next_frontier

    # Expand downstream
    frontier = {node_id}
    for _ in range(safe_hops):
        next_frontier = set()
        for cur in frontier:
            for e in outgoing.get(cur, []):
                kept_edge_ids.add(e.id)
                if e.target not in visited:
                    visited.add(e.target)
                    downstream.add(e.target)
                    next_frontier.add(e.target)
        frontier = next_frontier

    kept_edges = [
        e
        for e in snapshot.edges
        if e.id in kept_edge_ids or (e.source in visited and e.target in visited)
    ]
    kept_nodes = [node_map[nid] for nid in visited if nid in node_map]

    return GraphNeighborhoodResponse(
        brand_id=snapshot.brand_id,
        center_node_id=node_id,
        hops=safe_hops,
        nodes=kept_nodes,
        edges=kept_edges,
        upstream_ids=sorted(upstream),
        downstream_ids=sorted(downstream),
    )


def merge_external_surfaces_into_graph(
    base_snapshot: BrandGraphSnapshot,
    brand: BrandMaster,
    extra_nodes: list[BrandGraphNode],
    extra_edges: list[BrandGraphEdge],
) -> BrandGraphSnapshot:
    """Merge crawled external surface nodes & drift edges into `base_snapshot` and recompute diagnostics."""
    nodes_by_id = {n.id: n.model_copy(deep=True) for n in base_snapshot.nodes}
    edges_by_id = {e.id: e.model_copy(deep=True) for e in base_snapshot.edges}

    for n in extra_nodes:
        nodes_by_id[n.id] = n
    for e in extra_edges:
        if e.source in nodes_by_id and e.target in nodes_by_id and e.source != e.target:
            edges_by_id[e.id] = e

    node_list = list(nodes_by_id.values())
    edge_list = list(edges_by_id.values())
    diagnostics = compute_graph_diagnostics(brand, node_list, edge_list)
    return BrandGraphSnapshot(
        brand_id=base_snapshot.brand_id,
        brand_name=base_snapshot.brand_name,
        lens=base_snapshot.lens,
        graph_hash=_compute_graph_hash(node_list, edge_list),
        nodes=node_list,
        edges=edge_list,
        diagnostics=diagnostics,
    )


# ---------------------------------------------------------------------------
# What-If Blast-Radius & WCAG Contrast Flip Simulator
# ---------------------------------------------------------------------------


def _apply_patch_in_memory(
    brand: BrandMaster,
    patch: BrandPatchRequest | dict[str, Any],
) -> BrandMaster:
    """Apply a `BrandPatchRequest` to an in-memory copy of `BrandMaster` without touching disk/DB."""
    current_dict = brand.model_dump(mode="json")
    patch_model = (
        patch if isinstance(patch, BrandPatchRequest) else BrandPatchRequest.model_validate(patch)
    )
    patch_dict = patch_model.model_dump(
        exclude_none=True,
        exclude={"append_presentation_rules", "append_visual_edit_rules"},
    )
    merged = _deep_merge(current_dict, patch_dict)
    if patch_model.append_presentation_rules:
        rules = merged.setdefault("learned_preferences", {}).setdefault("presentation_rules", [])
        for r in patch_model.append_presentation_rules:
            if r not in rules:
                rules.append(r)
    if patch_model.append_visual_edit_rules:
        rules = merged.setdefault("learned_preferences", {}).setdefault("visual_edit_rules", [])
        for r in patch_model.append_visual_edit_rules:
            if r not in rules:
                rules.append(r)
    return BrandMaster.model_validate(merged)


def simulate_brand_graph_patch(
    brand: BrandMaster,
    patch: BrandPatchRequest | dict[str, Any],
    *,
    brand_path: str | Path | None = None,
    include_clickhouse: bool = False,
) -> WhatIfPatchSimulation:
    """Simulate a brand token/rule patch and compute blast radius, contrast flips, and risk tier."""
    before_graph = build_brand_graph(
        brand,
        brand_path=brand_path,
        include_clickhouse=include_clickhouse,
    )
    patched_brand = _apply_patch_in_memory(brand, patch)
    after_graph = build_brand_graph(
        patched_brand,
        brand_path=brand_path,
        include_clickhouse=include_clickhouse,
    )

    before_nodes = {n.id: n for n in before_graph.nodes}
    after_nodes = {n.id: n for n in after_graph.nodes}

    changed_tokens: list[dict[str, Any]] = []
    changed_ids: set[str] = set()

    for nid, after_n in after_nodes.items():
        before_n = before_nodes.get(nid)
        if before_n is None:
            changed_ids.add(nid)
            changed_tokens.append(
                {"node_id": nid, "label": after_n.label, "before": None, "after": after_n.value}
            )
        elif before_n.value != after_n.value:
            changed_ids.add(nid)
            changed_tokens.append(
                {
                    "node_id": nid,
                    "label": after_n.label,
                    "before": before_n.value,
                    "after": after_n.value,
                }
            )

    # Compute union of transitive downstream reach from all changed nodes
    reach = _compute_downstream_reach(after_graph.nodes, after_graph.edges)
    affected_ids: set[str] = set()
    for cid in changed_ids:
        affected_ids.update(reach.get(cid, set()))
        # Also include rules constraining the changed token
        for e in after_graph.edges:
            if e.target == cid and e.kind == "constrains":
                affected_ids.add(e.source)

    affected_ds = sorted(
        after_nodes[nid].label
        for nid in affected_ids
        if nid in after_nodes and after_nodes[nid].layer == "design_system"
    )
    affected_artifacts = sorted(
        after_nodes[nid].label
        for nid in affected_ids
        if nid in after_nodes and after_nodes[nid].layer == "artifact"
    )
    affected_rules = sorted(
        after_nodes[nid].label
        for nid in affected_ids
        if nid in after_nodes and after_nodes[nid].layer == "rule"
    )

    # Compare WCAG contrast audits before vs after
    before_wcag = {p.pair_name: p for p in audit_color_accessibility(brand).pairs}
    after_wcag = {p.pair_name: p for p in audit_color_accessibility(patched_brand).pairs}
    contrast_flips: list[ContrastFlipItem] = []

    for pair_name, after_p in after_wcag.items():
        before_p = before_wcag.get(pair_name)
        if not before_p:
            continue
        min_req = 4.5 if after_p.foreground_token in {"text_primary", "text_secondary", "primary"} else 3.0
        before_pass = before_p.contrast_ratio >= min_req
        after_pass = after_p.contrast_ratio >= min_req

        if before_pass and not after_pass:
            contrast_flips.append(
                ContrastFlipItem(
                    pair_name=pair_name,
                    foreground_token=after_p.foreground_token,
                    background_token=after_p.background_token,
                    before_ratio=before_p.contrast_ratio,
                    after_ratio=after_p.contrast_ratio,
                    before_rating=before_p.rating,
                    after_rating=after_p.rating,
                    direction="regressed",
                    suggested_foreground_hex=after_p.suggested_foreground_hex
                    or suggest_accessible_hex(after_p.foreground_hex, after_p.background_hex, target_ratio=min_req),
                )
            )
        elif not before_pass and after_pass:
            contrast_flips.append(
                ContrastFlipItem(
                    pair_name=pair_name,
                    foreground_token=after_p.foreground_token,
                    background_token=after_p.background_token,
                    before_ratio=before_p.contrast_ratio,
                    after_ratio=after_p.contrast_ratio,
                    before_rating=before_p.rating,
                    after_rating=after_p.rating,
                    direction="improved",
                )
            )
        elif not before_pass and not after_pass and abs(before_p.contrast_ratio - after_p.contrast_ratio) >= 0.1:
            contrast_flips.append(
                ContrastFlipItem(
                    pair_name=pair_name,
                    foreground_token=after_p.foreground_token,
                    background_token=after_p.background_token,
                    before_ratio=before_p.contrast_ratio,
                    after_ratio=after_p.contrast_ratio,
                    before_rating=before_p.rating,
                    after_rating=after_p.rating,
                    direction="unchanged_fail",
                    suggested_foreground_hex=after_p.suggested_foreground_hex,
                )
            )

    before_conflict_ids = {c.conflict_id for c in before_graph.diagnostics.conflicts}
    after_conflict_ids = {c.conflict_id for c in after_graph.diagnostics.conflicts}
    new_conflicts = [
        c for c in after_graph.diagnostics.conflicts if c.conflict_id not in before_conflict_ids
    ]
    resolved_conflicts = [
        c for c in before_graph.diagnostics.conflicts if c.conflict_id not in after_conflict_ids
    ]

    cohesion_before = before_graph.diagnostics.cohesion_score
    cohesion_after = after_graph.diagnostics.cohesion_score
    cohesion_delta = cohesion_after - cohesion_before

    regressed_flips = [f for f in contrast_flips if f.direction == "regressed"]
    has_critical_new = any(c.severity == "critical" for c in new_conflicts)
    if regressed_flips or has_critical_new or cohesion_delta <= -10:
        risk_level: Literal["low", "medium", "high"] = "high"
    elif new_conflicts or len(affected_ds) >= 3 or len(affected_artifacts) >= 2:
        risk_level = "medium"
    else:
        risk_level = "low"

    summary = (
        f"Simulated {len(changed_tokens)} token change(s): impacts {len(affected_ds)} design system(s), "
        f"{len(affected_artifacts)} artifact(s), {len(regressed_flips)} WCAG regression(s), "
        f"and {len(new_conflicts)} new conflict(s) (risk: {risk_level}, cohesion {cohesion_before} -> {cohesion_after})."
    )

    return WhatIfPatchSimulation(
        brand_id=brand.brand_id,
        changed_tokens=changed_tokens,
        affected_node_ids=sorted(affected_ids),
        affected_design_systems=affected_ds,
        affected_artifacts=affected_artifacts,
        affected_rules=affected_rules,
        contrast_flips=contrast_flips,
        new_conflicts=new_conflicts,
        resolved_conflicts=resolved_conflicts,
        cohesion_before=cohesion_before,
        cohesion_after=cohesion_after,
        cohesion_delta=cohesion_delta,
        risk_level=risk_level,
        summary=summary,
    )


# ---------------------------------------------------------------------------
# Markdown Formatter for Local Qontext-Like Memory & Copilot Grounding
# ---------------------------------------------------------------------------


def format_brand_graph_markdown(snapshot: BrandGraphSnapshot) -> str:
    """Render a compact, high-signal `brand-graph.md` summary for Qontext & LangGraph agents."""
    diag = snapshot.diagnostics
    lines: list[str] = [
        f"# Brand Knowledge Graph: {snapshot.brand_name}",
        "",
        f"- **Brand ID:** `{snapshot.brand_id}`",
        f"- **Cohesion Score:** `{diag.cohesion_score}/100`",
        f"- **Topology:** {diag.total_nodes} nodes · {diag.total_edges} typed edges",
        "- **Layer Breakdown:** "
        + ", ".join(f"{layer}={diag.layer_counts.get(layer, 0)}" for layer in LAYER_ORDER),
        "",
        "## Top Blast-Radius Hubs",
    ]
    if diag.top_hubs:
        for hub in diag.top_hubs[:6]:
            lines.append(
                f"- **{hub['label']}** (`{hub['node_id']}`, status=`{hub['status']}`): "
                f"{hub['blast_radius']} downstream dependents"
            )
    else:
        lines.append("- No downstream hub dependencies mapped yet.")

    lines.extend(["", "## Fragile Unconfirmed Hubs (Highest Priority to Confirm)"])
    if diag.fragile_hubs:
        for fh in diag.fragile_hubs[:6]:
            lines.append(
                f"- **{fh.label}** (`{fh.status}`, blast radius={fh.blast_radius}): {fh.recommended_question}"
            )
    else:
        lines.append("- None — all high-fanout tokens are confirmed.")

    lines.extend(["", "## Active Conflicts, Drift & WCAG Risks"])
    if diag.conflicts:
        for cf in diag.conflicts[:10]:
            lines.append(f"- **[{cf.severity.upper()} · {cf.category}]** {cf.summary}")
            if cf.suggested_fix:
                lines.append(f"  - *Fix:* {cf.suggested_fix}")
    else:
        lines.append("- Zero active graph conflicts or WCAG accessibility failures.")

    lines.extend(["", "## Orphans & Rogue Tokens"])
    if diag.rogues:
        for rg in diag.rogues[:6]:
            de_str = f" (nearest `{rg.nearest_token_label}`, ΔE00={rg.delta_e_00})" if rg.delta_e_00 is not None else ""
            lines.append(f"- **Rogue:** {rg.label} (`{rg.value}`){de_str} — {rg.reason}")
    if diag.orphans:
        for orp in diag.orphans[:6]:
            lines.append(f"- **Orphan:** {orp.label} (`{orp.value}`) — {orp.reason}")
    if not diag.rogues and not diag.orphans:
        lines.append("- All tokens and rules are cleanly connected.")

    lines.append("")
    return "\n".join(lines)


__all__ = [
    "LAYER_ORDER",
    "BrandGraphDiagnostics",
    "BrandGraphEdge",
    "BrandGraphNode",
    "BrandGraphSnapshot",
    "ContrastFlipItem",
    "EdgeKind",
    "FragileHubFinding",
    "GraphConflictFinding",
    "GraphLens",
    "GraphNeighborhoodResponse",
    "NodeLayer",
    "NodeSeverity",
    "OrphanOrRogueFinding",
    "WhatIfPatchSimulation",
    "build_brand_graph",
    "compute_graph_diagnostics",
    "contrast_ratio",
    "extract_neighborhood",
    "filter_graph_by_lens",
    "format_brand_graph_markdown",
    "is_neutral",
    "merge_external_surfaces_into_graph",
    "simulate_brand_graph_patch",
]
