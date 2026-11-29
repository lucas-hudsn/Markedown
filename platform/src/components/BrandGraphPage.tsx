"use client";

import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpLeft,
  CheckCircle2,
  Clock,
  Component,
  Crosshair,
  Database,
  FileText,
  Flame,
  GitBranch,
  GitFork,
  Globe,
  Layers,
  Palette,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkle,
  Tag,
  Type,
  WifiOff,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ColorRole, MasterBrand } from "@/lib/types";
import type {
  BrandGraphEdge,
  BrandGraphNode,
  BrandGraphSnapshot,
  GraphLens,
  MemoryEpisode,
  MemoryEpisodesResponse,
  MemoryRetrieveResponse,
  NodeLayer,
  NodeSeverity,
  SurfaceAssessmentReport,
  SurfaceAssessResponse,
  WhatIfPatchSimulation,
} from "./brand-graph/types";
import { Icon } from "./Icon";

interface Props {
  brand: MasterBrand;
  onAsk: (q: string) => void;
}

const LAYER_META: ReadonlyArray<{ key: NodeLayer; short: string; label: string; icon: LucideIcon }> = [
  { key: "source", short: "Sources", label: "Sources & Surfaces", icon: Globe },
  { key: "unit_variant", short: "Variants", label: "Units & Variants", icon: Component },
  { key: "token", short: "Brand DNA", label: "Brand DNA Tokens", icon: Palette },
  { key: "rule", short: "Rules", label: "Rules & Guardrails", icon: ShieldCheck },
  { key: "design_system", short: "Systems", label: "Design Systems", icon: Layers },
  { key: "artifact", short: "Artifacts", label: "Artifacts", icon: FileText },
];

const LENS_TABS: ReadonlyArray<{ key: GraphLens; label: string; icon: LucideIcon }> = [
  { key: "lineage", label: "Lineage", icon: GitBranch },
  { key: "conflicts", label: "Conflicts & Drift", icon: ShieldAlert },
  { key: "blast_radius", label: "What-If Blast Radius", icon: Zap },
  { key: "surface_map", label: "Surface Map", icon: Globe },
];

const COLOR_ROLES: ReadonlyArray<{ key: ColorRole; label: string }> = [
  { key: "primary", label: "Primary" },
  { key: "secondary", label: "Secondary" },
  { key: "accent", label: "Accent" },
  { key: "background", label: "Background" },
  { key: "surface", label: "Surface" },
  { key: "text_primary", label: "Text Primary" },
  { key: "text_secondary", label: "Text Secondary" },
];

const COL_W = 240;
const COL_GAP = 54;
const NODE_W = 216;
const NODE_H = 66;
const NODE_GAP_Y = 12;
const HEADER_H = 44;
const PAD_X = 20;
const PAD_Y = 16;

function isValidHex(val: string | null | undefined): val is string {
  return typeof val === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(val.trim());
}

function toFullHex(val: string): string {
  const clean = val.trim().toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(clean)) return clean;
  if (/^#[0-9A-F]{3}$/.test(clean)) {
    const [, r, g, b] = clean;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return "#266DF0";
}

function severityRank(sev: NodeSeverity | string | undefined): number {
  if (sev === "critical") return 3;
  if (sev === "warning") return 2;
  if (sev === "info") return 1;
  return 0;
}

function edgeStroke(edge: BrandGraphEdge): { color: string; dashed: boolean } {
  if (edge.severity === "critical" || edge.kind === "forbids") {
    return { color: "#ce2e4b", dashed: edge.kind === "drifts_from" || edge.kind === "contradicts" };
  }
  if (edge.severity === "warning" || edge.kind === "drifts_from" || edge.kind === "contradicts") {
    return { color: "#ad7c00", dashed: true };
  }
  if (edge.kind === "contrast_pair") return { color: "#007d53", dashed: false };
  if (edge.kind === "governs") return { color: "#266df0", dashed: false };
  return { color: "#8f99a8", dashed: false };
}

function nodeGlyph(node: BrandGraphNode): LucideIcon {
  const kind = (node.kind || "").toLowerCase();
  if (kind.includes("rogue") || kind.includes("conflict") || kind.includes("avoid")) return AlertTriangle;
  if (kind.includes("font") || kind.includes("type")) return Type;
  if (node.layer === "source" || kind.includes("surface") || kind.includes("web")) return Globe;
  if (node.layer === "rule") return ShieldCheck;
  if (node.layer === "design_system") return Layers;
  if (node.layer === "artifact") return FileText;
  if (node.layer === "unit_variant") return Tag;
  return Palette;
}

function severityTagClass(sev: NodeSeverity | string | undefined): string {
  if (sev === "critical") return "tag tag-red tag-sm";
  if (sev === "warning") return "tag tag-yellow tag-sm";
  if (sev === "info") return "tag tag-blue tag-sm";
  return "tag tag-green tag-sm";
}

function filterSnapshotByLens(snap: BrandGraphSnapshot, lens: GraphLens): { nodes: BrandGraphNode[]; edges: BrandGraphEdge[] } {
  if (lens === "lineage") {
    return { nodes: snap.nodes, edges: snap.edges };
  }

  if (lens === "conflicts") {
    const keepIds = new Set<string>();
    for (const c of snap.diagnostics.conflicts) {
      for (const nid of c.node_ids) keepIds.add(nid);
    }
    for (const fh of snap.diagnostics.fragile_hubs) keepIds.add(fh.node_id);
    for (const rg of snap.diagnostics.rogues) {
      keepIds.add(rg.node_id);
      if (rg.nearest_token_id) keepIds.add(rg.nearest_token_id);
    }
    const edges = snap.edges.filter(
      (e) =>
        e.severity === "warning" ||
        e.severity === "critical" ||
        e.kind === "contradicts" ||
        e.kind === "drifts_from" ||
        e.kind === "forbids" ||
        (keepIds.has(e.source) && keepIds.has(e.target)),
    );
    for (const e of edges) {
      keepIds.add(e.source);
      keepIds.add(e.target);
    }
    const nodes = snap.nodes.filter(
      (n) => keepIds.has(n.id) || n.severity === "warning" || n.severity === "critical",
    );
    return { nodes, edges };
  }

  if (lens === "blast_radius") {
    const keep = new Set<NodeLayer>(["token", "rule", "design_system", "artifact"]);
    const nodes = snap.nodes.filter((n) => keep.has(n.layer));
    const ids = new Set(nodes.map((n) => n.id));
    const edges = snap.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    return { nodes, edges };
  }

  // surface_map
  const keep = new Set<NodeLayer>(["source", "unit_variant", "token"]);
  const nodes = snap.nodes.filter((n) => keep.has(n.layer));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = snap.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  return { nodes, edges };
}

async function extractErrorText(res: Response): Promise<string> {
  const payload = (await res.json().catch(() => null)) as { detail?: unknown; error?: unknown } | null;
  if (typeof payload?.detail === "string" && payload.detail.trim()) return payload.detail;
  if (typeof payload?.error === "string" && payload.error.trim()) return payload.error;
  return `HTTP ${res.status} ${res.statusText || "Request failed"}`;
}

function formatEpisodeTime(iso: string | undefined): string {
  if (!iso) return "";
  return iso.slice(0, 16).replace("T", " ");
}

function initialSurfaceUrl(brand: MasterBrand): string {
  const raw = brand.source_url?.trim() || "";
  if (!raw || raw === "https://example.com" || raw === "http://example.com") return "";
  return raw;
}

export function BrandGraphPage({ brand, onAsk }: Props) {
  const [snapshot, setSnapshot] = useState<BrandGraphSnapshot | null>(null);
  const [episodes, setEpisodes] = useState<MemoryEpisode[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [lens, setLens] = useState<GraphLens>("lineage");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0.92);
  const [inspectorTab, setInspectorTab] = useState<"details" | "memory">("details");

  // What-If Simulator state
  const [simRole, setSimRole] = useState<ColorRole>("primary");
  const [simHex, setSimHex] = useState<string>(() =>
    isValidHex(brand.visuals.colors.primary) ? toFullHex(brand.visuals.colors.primary) : "#266DF0",
  );
  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<WhatIfPatchSimulation | null>(null);
  const simHexInputRef = useRef<HTMLInputElement | null>(null);

  // External Surface Crawler state
  const [surfaceUrl, setSurfaceUrl] = useState<string>(() => initialSurfaceUrl(brand));
  const [discoverLinks, setDiscoverLinks] = useState(true);
  const [useBaseline, setUseBaseline] = useState(true);
  const [maxPages, setMaxPages] = useState(5);
  const [crawling, setCrawling] = useState(false);
  const [crawlError, setCrawlError] = useState<string | null>(null);
  const [surfaceReport, setSurfaceReport] = useState<SurfaceAssessmentReport | null>(null);

  // Local Graph Memory state
  const [memQuery, setMemQuery] = useState("");
  const [memSearching, setMemSearching] = useState(false);
  const [memResult, setMemResult] = useState<MemoryRetrieveResponse | null>(null);
  const [memNote, setMemNote] = useState("");
  const [memSaving, setMemSaving] = useState(false);
  const [memFeedback, setMemFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const brandRef = useRef(brand);
  brandRef.current = brand;

  const loadGraphData = useCallback(async (signal?: AbortSignal) => {
    const activeBrand = brandRef.current;
    const brandId = encodeURIComponent(activeBrand.brand_id);
    setLoading(true);
    setLoadError(null);
    setSyncing(false);

    try {
      const graphUrl = `/api/engine/api/brand/graph?brand_id=${brandId}&lens=all&include_clickhouse=true&persist=true`;
      let graphRes = await fetch(graphUrl, { cache: "no-store", signal });

      if (graphRes.status === 404) {
        setSyncing(true);
        const syncRes = await fetch("/api/engine/api/brand/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(activeBrand),
          signal,
        });
        setSyncing(false);
        if (!syncRes.ok) {
          throw new Error(`Brand auto-sync failed (${await extractErrorText(syncRes)})`);
        }
        graphRes = await fetch(graphUrl, { cache: "no-store", signal });
      }

      if (!graphRes.ok) {
        throw new Error(await extractErrorText(graphRes));
      }

      const nextSnapshot = (await graphRes.json()) as BrandGraphSnapshot;

      const epRes = await fetch(`/api/engine/api/brand/memory/episodes?brand_id=${brandId}&limit=15`, {
        cache: "no-store",
        signal,
      }).catch(() => null);

      let nextEpisodes: MemoryEpisode[] = [];
      if (epRes && epRes.ok) {
        const epJson = (await epRes.json().catch(() => null)) as MemoryEpisodesResponse | null;
        if (epJson && Array.isArray(epJson.episodes)) nextEpisodes = epJson.episodes;
      }

      if (signal?.aborted) return;

      setSnapshot(nextSnapshot);
      setEpisodes(nextEpisodes);

      const primaryNode = nextSnapshot.nodes.find((n) => n.id === "token:color:primary");
      if (primaryNode && isValidHex(primaryNode.value)) {
        setSimRole("primary");
        setSimHex(toFullHex(primaryNode.value));
      } else if (isValidHex(activeBrand.visuals.colors.primary)) {
        setSimRole("primary");
        setSimHex(toFullHex(activeBrand.visuals.colors.primary));
      }
    } catch (err) {
      if (signal?.aborted) return;
      setLoadError(
        err instanceof Error
          ? err.message
          : "Could not reach the Agentic Engine at /api/engine.",
      );
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
        setSyncing(false);
      }
    }
  }, []);

  // Reset per-brand UI state and reload whenever brand changes or updates
  useEffect(() => {
    const controller = new AbortController();
    setSelectedId(null);
    setSimResult(null);
    setSimError(null);
    setSurfaceReport(null);
    setCrawlError(null);
    setMemResult(null);
    setMemFeedback(null);
    setSurfaceUrl(initialSurfaceUrl(brand));
    void loadGraphData(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brand.brand_id, brand.updated_at, brand.onboarding.rule_set_version, loadGraphData]);

  // Derived node lookup map from the full snapshot
  const nodeMap = useMemo(() => {
    const map = new Map<string, BrandGraphNode>();
    for (const n of snapshot?.nodes ?? []) map.set(n.id, n);
    return map;
  }, [snapshot]);

  // Visible graph after active lens + search filter
  const visibleGraph = useMemo(() => {
    if (!snapshot) return { nodes: [] as BrandGraphNode[], edges: [] as BrandGraphEdge[] };
    const lensed = filterSnapshotByLens(snapshot, lens);
    const q = search.trim().toLowerCase();
    if (!q) return lensed;

    const matched = new Set(
      lensed.nodes
        .filter((n) => `${n.label} ${n.value} ${n.kind} ${n.status} ${n.id}`.toLowerCase().includes(q))
        .map((n) => n.id),
    );
    const edges = lensed.edges.filter((e) => matched.has(e.source) || matched.has(e.target));
    for (const e of edges) {
      matched.add(e.source);
      matched.add(e.target);
    }
    const nodes = lensed.nodes.filter((n) => matched.has(n.id));
    return { nodes, edges };
  }, [snapshot, lens, search]);

  // Highlighted lineage / blast-radius node set
  const highlightSet = useMemo<Set<string> | null>(() => {
    if (lens === "blast_radius" && simResult) {
      const set = new Set<string>(simResult.affected_node_ids);
      for (const ch of simResult.changed_tokens) set.add(ch.node_id);
      return set;
    }
    if (!selectedId) return null;

    const set = new Set<string>([selectedId]);
    const inc = new Map<string, string[]>();
    const out = new Map<string, string[]>();
    for (const e of visibleGraph.edges) {
      const o = out.get(e.source);
      if (o) o.push(e.target);
      else out.set(e.source, [e.target]);
      const i = inc.get(e.target);
      if (i) i.push(e.source);
      else inc.set(e.target, [e.source]);
    }

    const walk = (adj: Map<string, string[]>) => {
      const queue = [...(adj.get(selectedId) ?? [])];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (set.has(cur)) continue;
        set.add(cur);
        for (const nxt of adj.get(cur) ?? []) {
          if (!set.has(nxt)) queue.push(nxt);
        }
      }
    };
    walk(inc);
    walk(out);
    return set;
  }, [lens, simResult, selectedId, visibleGraph.edges]);

  // Layered swimlane coordinates
  const layout = useMemo(() => {
    const nodes = visibleGraph.nodes;
    const activeCols = LAYER_META.filter((l) => nodes.some((n) => n.layer === l.key));
    const cols = activeCols.length > 0 ? activeCols : LAYER_META.slice(0, 4);

    const pos = new Map<string, { x: number; y: number }>();
    const counts = new Map<NodeLayer, number>();
    let maxRows = 1;

    cols.forEach((col, cIdx) => {
      const list = nodes
        .filter((n) => n.layer === col.key)
        .sort(
          (a, b) =>
            severityRank(b.severity) - severityRank(a.severity) ||
            (b.blast_radius || 0) - (a.blast_radius || 0) ||
            a.label.localeCompare(b.label),
        );
      counts.set(col.key, list.length);
      if (list.length > maxRows) maxRows = list.length;

      const x = PAD_X + cIdx * (COL_W + COL_GAP) + (COL_W - NODE_W) / 2;
      list.forEach((n, rIdx) => {
        pos.set(n.id, { x, y: PAD_Y + HEADER_H + rIdx * (NODE_H + NODE_GAP_Y) });
      });
    });

    const width = PAD_X * 2 + cols.length * COL_W + Math.max(0, cols.length - 1) * COL_GAP;
    const height = Math.max(440, PAD_Y * 2 + HEADER_H + maxRows * (NODE_H + NODE_GAP_Y) + 20);
    return { cols, pos, counts, width, height };
  }, [visibleGraph.nodes]);

  // Jump to any node from inspector / memory hits — auto-switching lens if hidden
  const jumpToNode = useCallback(
    (nodeId: string) => {
      if (!nodeId || !snapshot) return;
      const existsInVisible = visibleGraph.nodes.some((n) => n.id === nodeId);
      if (!existsInVisible) {
        setLens("lineage");
        if (search.trim()) setSearch("");
      }
      setSelectedId(nodeId);
      setInspectorTab("details");
    },
    [snapshot, visibleGraph.nodes, search],
  );

  // What-If simulation runner
  const runSimulation = useCallback(
    async (overrideRole?: ColorRole, overrideHex?: string) => {
      const role = overrideRole ?? simRole;
      let hex = (overrideHex ?? simHex).trim().toUpperCase();
      if (hex && !hex.startsWith("#")) hex = `#${hex}`;
      if (!isValidHex(hex)) {
        setSimError("Enter a valid #RRGGBB hex color for What-If simulation.");
        return;
      }
      const normalized = toFullHex(hex);
      setSimRole(role);
      setSimHex(normalized);
      setSimLoading(true);
      setSimError(null);

      try {
        const res = await fetch("/api/engine/api/brand/graph/simulate-patch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            brand_id: brand.brand_id,
            patch: { visuals: { colors: { [role]: normalized } } },
          }),
        });
        if (!res.ok) throw new Error(await extractErrorText(res));
        const data = (await res.json()) as WhatIfPatchSimulation;
        setSimResult(data);
        setSelectedId(`token:color:${role}`);
      } catch (err) {
        setSimError(err instanceof Error ? err.message : "What-If simulation failed.");
      } finally {
        setSimLoading(false);
      }
    },
    [brand.brand_id, simHex, simRole],
  );

  // External Surface Drift Crawler runner
  const runSurfaceCrawl = useCallback(async () => {
    const url = surfaceUrl.trim();
    if (!url) {
      setCrawlError("Enter a public website URL to assess.");
      return;
    }
    setCrawling(true);
    setCrawlError(null);

    try {
      const res = await fetch("/api/engine/api/brand/graph/assess-surfaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand_id: brand.brand_id,
          root_url: url,
          discover_links: discoverLinks,
          max_pages: maxPages,
          use_active_brand_baseline: useBaseline,
          persist_to_memory: true,
        }),
      });
      if (!res.ok) throw new Error(await extractErrorText(res));
      const data = (await res.json()) as SurfaceAssessResponse;
      setSurfaceReport(data.report);
      setSnapshot((prev) => ({
        ...data.graph,
        memory: data.graph.memory ?? prev?.memory,
      }));
      const epRes = await fetch(
        `/api/engine/api/brand/memory/episodes?brand_id=${encodeURIComponent(data.report.brand_id)}&limit=15`,
        { cache: "no-store" },
      ).catch(() => null);
      if (epRes && epRes.ok) {
        const epJson = (await epRes.json().catch(() => null)) as MemoryEpisodesResponse | null;
        if (epJson && Array.isArray(epJson.episodes)) setEpisodes(epJson.episodes);
      }
    } catch (err) {
      setCrawlError(err instanceof Error ? err.message : "Surface assessment failed.");
    } finally {
      setCrawling(false);
    }
  }, [brand.brand_id, discoverLinks, maxPages, surfaceUrl, useBaseline]);

  // Hybrid FTS5 + 1-hop Graph-RAG Memory retrieval
  const runMemoryQuery = useCallback(async () => {
    const q = memQuery.trim();
    if (!q) return;
    setMemSearching(true);
    setMemFeedback(null);
    try {
      const res = await fetch("/api/engine/api/brand/memory/retrieve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand_id: brand.brand_id,
          query: q,
          top_k: 6,
          hops: 1,
        }),
      });
      if (!res.ok) throw new Error(await extractErrorText(res));
      const data = (await res.json()) as MemoryRetrieveResponse;
      setMemResult(data);
    } catch (err) {
      setMemFeedback({
        tone: "err",
        text: err instanceof Error ? err.message : "Memory retrieval failed.",
      });
    } finally {
      setMemSearching(false);
    }
  }, [brand.brand_id, memQuery]);

  // Record explicit rule / episode to Local Graph Memory
  const runMemoryIngest = useCallback(async () => {
    const text = memNote.trim();
    if (!text) return;
    setMemSaving(true);
    setMemFeedback(null);
    try {
      const res = await fetch("/api/engine/api/brand/memory/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand_id: brand.brand_id,
          episode_type: "feedback_rule",
          summary: text,
          new_rules: [text],
          entity_ids: selectedId ? [selectedId] : [],
        }),
      });
      if (!res.ok) throw new Error(await extractErrorText(res));
      setMemNote("");
      setMemFeedback({ tone: "ok", text: "Saved rule to Local Graph Memory (SQLite FTS5)." });
      await loadGraphData();
    } catch (err) {
      setMemFeedback({
        tone: "err",
        text: err instanceof Error ? err.message : "Could not record memory episode.",
      });
    } finally {
      setMemSaving(false);
    }
  }, [brand.brand_id, loadGraphData, memNote, selectedId]);

  const diag = snapshot?.diagnostics;
  const memStats = snapshot?.memory;
  const conflictCount = diag?.conflicts.length ?? 0;
  const criticalConflictCount = diag?.conflicts.filter((c) => c.severity === "critical").length ?? 0;
  const fragileCount = diag?.fragile_hubs.length ?? 0;
  const rogueCount = diag?.rogues.length ?? 0;
  const orphanCount = diag?.orphans.length ?? 0;
  const cohesion = diag?.cohesion_score ?? 0;
  const episodeCount = memStats?.brand_stats?.episodes ?? episodes.length;
  const fts5Enabled = memStats?.fts5_enabled ?? true;

  const selectedNode = selectedId ? nodeMap.get(selectedId) ?? null : null;
  const selectedInbound = useMemo(
    () => (selectedNode && snapshot ? snapshot.edges.filter((e) => e.target === selectedNode.id) : []),
    [selectedNode, snapshot],
  );
  const selectedOutbound = useMemo(
    () => (selectedNode && snapshot ? snapshot.edges.filter((e) => e.source === selectedNode.id) : []),
    [selectedNode, snapshot],
  );

  const handleAskCopilot = () => {
    if (selectedNode) {
      onAsk(
        `Inspect "${selectedNode.label}" (${selectedNode.kind}${selectedNode.value ? `, value ${selectedNode.value}` : ""}, status: ${selectedNode.status}, blast radius: ${selectedNode.blast_radius}) in the ${brand.identity.name} Brand Graph. Explain its provenance, downstream impact, and recommend any fixes.`,
      );
      return;
    }
    onAsk(
      `Analyze the ${brand.identity.name} Brand Knowledge Graph (cohesion ${cohesion}/100, ${conflictCount} conflicts, ${fragileCount} fragile hubs, ${rogueCount} rogues / ${orphanCount} orphans) and prioritize the highest-impact fixes.`,
    );
  };

  const handleRoleChange = (nextRole: ColorRole) => {
    setSimRole(nextRole);
    setSimError(null);
    const tok = snapshot?.nodes.find((n) => n.id === `token:color:${nextRole}`);
    if (tok && isValidHex(tok.value)) {
      setSimHex(toFullHex(tok.value));
    } else if (isValidHex(brand.visuals.colors[nextRole])) {
      setSimHex(toFullHex(brand.visuals.colors[nextRole]!));
    }
  };

  const openWhatIfForToken = (role: ColorRole, hex: string) => {
    setSimRole(role);
    if (isValidHex(hex)) setSimHex(toFullHex(hex));
    setSimError(null);
    setLens("blast_radius");
    window.setTimeout(() => {
      simHexInputRef.current?.focus();
      simHexInputRef.current?.select();
    }, 30);
  };

  const cohesionTone = cohesion >= 80 ? "bgraph-tone-ok" : cohesion >= 60 ? "bgraph-tone-warn" : "bgraph-tone-bad";

  return (
    <div className="page bgraph-page" data-screen-label="Brand graph">
      {/* Header */}
      <section className="page-head">
        <div>
          <div className="bgraph-title-row">
            <h1>Brand graph</h1>
            <span className={fts5Enabled ? "tag tag-blue" : "tag tag-green"}>
              <Icon icon={Database} size={12} />
              <span>{fts5Enabled ? "Local Graph Memory · SQLite FTS5" : "Local Graph Memory · SQLite"}</span>
            </span>
          </div>
          <div className="page-sub">
            Token provenance, cross-surface drift, WCAG contrast edges, and What-If blast radius for{" "}
            {brand.identity.name}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-raised btn-sm"
          disabled={loading}
          onClick={() => void loadGraphData()}
        >
          <Icon icon={RefreshCw} size={14} className={loading ? "bgraph-spin" : undefined} />
          <span>{syncing ? "Syncing…" : loading ? "Refreshing…" : "Refresh"}</span>
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={handleAskCopilot}>
          <Icon icon={Sparkle} size={14} />
          <span>Ask Copilot</span>
        </button>
      </section>

      {/* Initial Loading Skeleton */}
      {loading && !snapshot && !loadError && (
        <div className="bgraph-skeleton-stack" aria-busy="true" aria-label="Loading Brand Graph">
          <div className="kpis bgraph-kpis">
            {Array.from({ length: 5 }).map((_, i) => (
              <div className="kpi" key={i}>
                <div className="bgraph-skel bgraph-skel-sm" />
                <div className="bgraph-skel bgraph-skel-lg" />
                <div className="bgraph-skel bgraph-skel-md" />
              </div>
            ))}
          </div>
          <div className="panel bgraph-loading-canvas">
            <Icon icon={RefreshCw} size={16} className="bgraph-spin" />
            <div>
              <div className="bgraph-empty-title">
                {syncing ? `Syncing ${brand.identity.name} to Agentic Engine…` : "Compiling Brand Knowledge Graph…"}
              </div>
              <div className="muted" style={{ fontSize: 13 }}>
                Resolving provenance sources, WCAG contrast pairs, design systems, and local SQLite FTS5 memory.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Offline / Error Banner */}
      {loadError && !snapshot && (
        <section className="panel bgraph-offline-banner" role="alert">
          <div className="bgraph-offline-ico" aria-hidden="true">
            <Icon icon={WifiOff} size={16} />
          </div>
          <div className="bgraph-offline-body">
            <div className="panel-title">Brand Graph engine is unavailable</div>
            <p className="muted" style={{ fontSize: 13, lineHeight: "18px" }}>
              Could not load the live graph for <b>{brand.identity.name}</b>. The Agentic Engine container may still be
              starting up or unreachable via <code className="inline-code">/api/engine</code>.
            </p>
            <div className="mono bgraph-offline-detail">{loadError}</div>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={loading}
            onClick={() => void loadGraphData()}
          >
            <Icon icon={RefreshCw} size={14} className={loading ? "bgraph-spin" : undefined} />
            <span>Retry connection</span>
          </button>
        </section>
      )}

      {/* Inline non-blocking error banner when refresh fails with stale snapshot visible */}
      {loadError && snapshot && (
        <div className="bgraph-inline-alert" role="alert">
          <Icon icon={AlertTriangle} size={14} />
          <span>Refresh failed ({loadError}). Showing last loaded snapshot.</span>
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => void loadGraphData()}>
            Retry
          </button>
        </div>
      )}

      {/* Main Graph Workspace */}
      {snapshot && diag && (
        <>
          {/* 5 Attio KPI Tiles */}
          <section className="kpis bgraph-kpis" aria-label="Brand graph metrics">
            <div className="kpi">
              <div className="eyebrow bgraph-kpi-eyebrow">
                <Icon icon={Activity} size={12} />
                <span>Cohesion score</span>
              </div>
              <div className={`kpi-value ${cohesionTone}`}>{cohesion}/100</div>
              <div className="kpi-delta">
                {diag.total_nodes} nodes · {diag.total_edges} edges
              </div>
            </div>

            <div className="kpi">
              <div className="eyebrow bgraph-kpi-eyebrow">
                <Icon icon={ShieldAlert} size={12} />
                <span>Active conflicts</span>
              </div>
              <div className={`kpi-value ${conflictCount > 0 ? "bgraph-tone-bad" : "bgraph-tone-ok"}`}>
                {conflictCount}
              </div>
              <div className="kpi-delta">{criticalConflictCount} critical</div>
            </div>

            <div className="kpi">
              <div className="eyebrow bgraph-kpi-eyebrow">
                <Icon icon={Flame} size={12} />
                <span>Fragile hubs</span>
              </div>
              <div className={`kpi-value ${fragileCount > 0 ? "bgraph-tone-warn" : "bgraph-tone-ok"}`}>
                {fragileCount}
              </div>
              <div className="kpi-delta">Unconfirmed high fan-out</div>
            </div>

            <div className="kpi">
              <div className="eyebrow bgraph-kpi-eyebrow">
                <Icon icon={GitFork} size={12} />
                <span>Rogues / Orphans</span>
              </div>
              <div className="kpi-value">
                {rogueCount} / {orphanCount}
              </div>
              <div className="kpi-delta">Unmapped / unused tokens</div>
            </div>

            <div className="kpi">
              <div className="eyebrow bgraph-kpi-eyebrow">
                <Icon icon={Database} size={12} />
                <span>Memory episodes</span>
              </div>
              <div className="kpi-value">{episodeCount}</div>
              <div className="kpi-delta">Zero-API-key local store</div>
            </div>
          </section>

          {/* Toolbar Row */}
          <section className="bgraph-toolbar" aria-label="Graph lens and canvas controls">
            <div className="seg bgraph-lens-seg" role="radiogroup" aria-label="Graph lens">
              {LENS_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="radio"
                  aria-checked={lens === tab.key}
                  className="plain seg-opt bgraph-seg-opt"
                  onClick={() => setLens(tab.key)}
                >
                  <Icon icon={tab.icon} size={14} />
                  <span>{tab.label}</span>
                  {tab.key === "conflicts" && <span className="seg-count">{conflictCount}</span>}
                </button>
              ))}
            </div>

            <div className="bgraph-search">
              <Icon icon={Search} size={14} className="bgraph-search-ico" />
              <input
                type="search"
                className="input bgraph-search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter nodes, hex, fonts…"
                aria-label="Filter graph nodes"
              />
              {search && (
                <button
                  type="button"
                  className="plain bgraph-search-clear"
                  aria-label="Clear filter"
                  onClick={() => setSearch("")}
                >
                  <Icon icon={X} size={12} />
                </button>
              )}
            </div>

            <div className="bgraph-zoom" role="group" aria-label="Canvas zoom">
              <button
                type="button"
                className="btn btn-raised btn-sm btn-icon"
                title="Zoom out"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))}
              >
                <Icon icon={ZoomOut} size={14} />
              </button>
              <button
                type="button"
                className="btn btn-raised btn-sm num bgraph-zoom-reset"
                title="Reset zoom to 92%"
                onClick={() => setZoom(0.92)}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="btn btn-raised btn-sm btn-icon"
                title="Zoom in"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
              >
                <Icon icon={ZoomIn} size={14} />
              </button>
            </div>
          </section>

          {/* Contextual Panel: What-If Token Simulator */}
          {lens === "blast_radius" && (
            <section className="panel bgraph-context-panel" aria-label="What-If Token Simulator">
              <div className="bgraph-context-head">
                <div className="bgraph-context-title">
                  <Icon icon={Zap} size={14} />
                  <span>What-If Token Simulator</span>
                </div>
                <span className="muted" style={{ fontSize: 12.5 }}>
                  Non-mutating preview of downstream blast radius, design-system impact, and WCAG contrast flips.
                </span>
              </div>

              <form
                className="bgraph-context-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void runSimulation();
                }}
              >
                <label className="bgraph-inline-field">
                  <span className="eyebrow">Color role</span>
                  <select
                    className="input bgraph-compact-input"
                    value={simRole}
                    onChange={(e) => handleRoleChange(e.target.value as ColorRole)}
                    aria-label="Color role to simulate"
                  >
                    {COLOR_ROLES.map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="bgraph-inline-field">
                  <span className="eyebrow">Candidate hex</span>
                  <div className="bgraph-color-control">
                    <input
                      type="color"
                      className="bgraph-color-picker"
                      aria-label="Pick candidate color"
                      value={isValidHex(simHex) ? toFullHex(simHex) : "#266DF0"}
                      onChange={(e) => setSimHex(e.target.value.toUpperCase())}
                    />
                    <input
                      ref={simHexInputRef}
                      type="text"
                      className="input mono bgraph-compact-input bgraph-hex-input"
                      value={simHex}
                      onChange={(e) => setSimHex(e.target.value.toUpperCase())}
                      placeholder="#266DF0"
                      maxLength={7}
                      aria-label="Candidate hex value"
                    />
                  </div>
                </label>

                <button type="submit" className="btn btn-primary btn-sm" disabled={simLoading}>
                  <Icon icon={Play} size={12} />
                  <span>{simLoading ? "Simulating…" : "Simulate impact"}</span>
                </button>

                {simResult && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setSimResult(null);
                      setSimError(null);
                    }}
                  >
                    <Icon icon={X} size={14} />
                    <span>Reset</span>
                  </button>
                )}
              </form>

              {simError && (
                <div className="bgraph-form-error" role="alert">
                  <Icon icon={AlertTriangle} size={14} />
                  <span>{simError}</span>
                </div>
              )}

              {simResult && (
                <div className={`bgraph-sim-banner bgraph-risk-${simResult.risk_level}`}>
                  <div className="bgraph-sim-top">
                    <strong className="bgraph-sim-summary">{simResult.summary}</strong>
                    <div className="bgraph-sim-badges">
                      <span className="tag tag-neutral tag-sm num">
                        Cohesion {simResult.cohesion_before} → {simResult.cohesion_after}
                      </span>
                      <span
                        className={
                          simResult.risk_level === "high"
                            ? "tag tag-red"
                            : simResult.risk_level === "medium"
                              ? "tag tag-yellow"
                              : "tag tag-green"
                        }
                      >
                        Risk: {simResult.risk_level.toUpperCase()}
                      </span>
                    </div>
                  </div>

                  {simResult.contrast_flips.length > 0 && (
                    <div className="bgraph-flip-row">
                      {simResult.contrast_flips.map((flip, idx) => (
                        <span
                          key={`${flip.pair_name}-${idx}`}
                          className={`bgraph-flip-chip bgraph-flip-${flip.direction}`}
                        >
                          <b>{flip.pair_name}:</b>{" "}
                          <span className="num">
                            {flip.before_ratio}:1 → {flip.after_ratio}:1
                          </span>{" "}
                          <span className="muted">({flip.direction.replace(/_/g, " ")})</span>
                          {flip.suggested_foreground_hex && (
                            <button
                              type="button"
                              className="plain bgraph-try-hex"
                              title={`Simulate suggested hex ${flip.suggested_foreground_hex}`}
                              onClick={() => {
                                if (isValidHex(flip.suggested_foreground_hex)) {
                                  void runSimulation(simRole, flip.suggested_foreground_hex);
                                }
                              }}
                            >
                              Try <code className="inline-code">{flip.suggested_foreground_hex}</code>
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Contextual Panel: External Surface Drift Crawler */}
          {lens === "surface_map" && (
            <section className="panel bgraph-context-panel" aria-label="External Surface Drift Crawler">
              <div className="bgraph-context-head">
                <div className="bgraph-context-title">
                  <Icon icon={Globe} size={14} />
                  <span>External Surface Drift Crawler</span>
                </div>
                <span className="muted" style={{ fontSize: 12.5 }}>
                  SSRF-hardened multi-page crawl comparing live website colors, fonts, and copy against your brand DNA.
                </span>
              </div>

              <form
                className="bgraph-context-form bgraph-surface-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void runSurfaceCrawl();
                }}
              >
                <input
                  type="url"
                  className="input bgraph-compact-input bgraph-url-input"
                  value={surfaceUrl}
                  onChange={(e) => setSurfaceUrl(e.target.value)}
                  placeholder="https://company.com"
                  aria-label="Website URL to assess"
                />

                <label className="bgraph-check">
                  <input
                    type="checkbox"
                    checked={discoverLinks}
                    onChange={(e) => setDiscoverLinks(e.target.checked)}
                  />
                  <span>Discover sub-pages</span>
                </label>

                <label className="bgraph-check">
                  <input
                    type="checkbox"
                    checked={useBaseline}
                    onChange={(e) => setUseBaseline(e.target.checked)}
                  />
                  <span>Compare vs active brand</span>
                </label>

                <label className="bgraph-inline-field bgraph-inline-row">
                  <span className="muted" style={{ fontSize: 12 }}>
                    Max pages
                  </span>
                  <select
                    className="input bgraph-compact-input"
                    style={{ width: 68 }}
                    value={maxPages}
                    onChange={(e) => setMaxPages(Number(e.target.value))}
                    aria-label="Maximum pages to crawl"
                  >
                    {[1, 3, 5, 8, 10].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>

                <button type="submit" className="btn btn-primary btn-sm" disabled={crawling}>
                  <Icon icon={ScanSearch} size={14} />
                  <span>{crawling ? "Crawling…" : "Assess surfaces"}</span>
                </button>
              </form>

              {crawlError && (
                <div className="bgraph-form-error" role="alert">
                  <Icon icon={AlertTriangle} size={14} />
                  <span>{crawlError}</span>
                </div>
              )}

              {surfaceReport && (
                <div className="bgraph-surface-wrap">
                  <div className="bgraph-surface-summary">
                    <span>
                      Assessed <b>{surfaceReport.surfaces_crawled}</b> live surface
                      {surfaceReport.surfaces_crawled === 1 ? "" : "s"} from{" "}
                      <span className="mono">{surfaceReport.root_url}</span>
                    </span>
                    <div className="bgraph-sim-badges">
                      <span className="tag tag-blue tag-sm num">
                        Cohesion {surfaceReport.overall_cohesion_score}/100
                      </span>
                      <span className="tag tag-green tag-sm num">{surfaceReport.on_brand_count} on-brand</span>
                      {surfaceReport.minor_drift_count > 0 && (
                        <span className="tag tag-yellow tag-sm num">
                          {surfaceReport.minor_drift_count} minor drift
                        </span>
                      )}
                      {surfaceReport.outlier_count > 0 && (
                        <span className="tag tag-red tag-sm num">{surfaceReport.outlier_count} outlier</span>
                      )}
                    </div>
                  </div>

                  <div className="bgraph-surface-grid">
                    {surfaceReport.surfaces.map((s) => {
                      const tagCls =
                        s.cluster === "on_brand"
                          ? "tag tag-green tag-sm"
                          : s.cluster === "minor_drift"
                            ? "tag tag-yellow tag-sm"
                            : "tag tag-red tag-sm";
                      return (
                        <article className="bgraph-surface-card" key={s.url} data-cluster={s.cluster}>
                          <div className="bgraph-surface-top">
                            <span className="eyebrow">{s.route_role}</span>
                            <span className={`${tagCls} num`}>
                              {s.alignment_score}% · {s.cluster.replace(/_/g, " ")}
                            </span>
                          </div>
                          <div className="bgraph-surface-title ellipsis" title={s.title || s.url}>
                            {s.title || s.url}
                          </div>
                          <div className="mono muted ellipsis" style={{ fontSize: 11.5 }} title={s.url}>
                            {s.url}
                          </div>
                          {s.rogue_colors.length > 0 && (
                            <div className="bgraph-swatch-row">
                              <span className="muted" style={{ fontSize: 11 }}>
                                Rogue:
                              </span>
                              {s.rogue_colors.slice(0, 4).map((rc, i) => (
                                <span className="bgraph-swatch-chip mono" key={`${rc.hex}-${i}`}>
                                  <i
                                    style={{
                                      background: isValidHex(rc.hex) ? toFullHex(rc.hex) : "var(--bg-muted)",
                                    }}
                                  />
                                  {rc.hex}
                                </span>
                              ))}
                            </div>
                          )}
                          {s.findings[0] && <p className="bgraph-surface-finding">{s.findings[0]}</p>}
                        </article>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Main Split: Interactive Canvas + Right 340px Inspector & Memory Drawer */}
          <section className="bgraph-split">
            {/* Left Canvas Card */}
            <div className="panel panel-flush bgraph-canvas-panel">
              <div className="bgraph-canvas-bar">
                <div className="bgraph-canvas-meta">
                  <span>
                    Showing <b className="num">{visibleGraph.nodes.length}</b> nodes ·{" "}
                    <b className="num">{visibleGraph.edges.length}</b> edges
                  </span>
                  {selectedNode ? (
                    <span className="bgraph-focus-pill">
                      <Icon icon={Crosshair} size={12} />
                      <span className="ellipsis">{selectedNode.label}</span>
                    </span>
                  ) : (
                    <span className="muted">Click any node to trace lineage</span>
                  )}
                </div>

                <div className="bgraph-canvas-bar-right">
                  <div className="bgraph-legend" aria-label="Edge color legend">
                    <span className="bgraph-legend-item">
                      <i className="bgraph-line bgraph-line-governs" />
                      Governs
                    </span>
                    <span className="bgraph-legend-item">
                      <i className="bgraph-line bgraph-line-contrast" />
                      Contrast
                    </span>
                    <span className="bgraph-legend-item">
                      <i className="bgraph-line bgraph-line-drift" />
                      Drift / Conflict
                    </span>
                  </div>

                  {selectedId && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => setSelectedId(null)}
                    >
                      <Icon icon={X} size={12} />
                      <span>Clear focus</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="bgraph-viewport">
                {visibleGraph.nodes.length === 0 ? (
                  <div className="bgraph-canvas-empty">
                    <div className="bgraph-empty-ico">
                      <Icon icon={lens === "conflicts" ? CheckCircle2 : Search} size={20} />
                    </div>
                    <div className="bgraph-empty-title">
                      {lens === "conflicts" ? "Zero active conflicts detected" : "No nodes match this filter"}
                    </div>
                    <div className="muted" style={{ fontSize: 13, maxWidth: 360 }}>
                      {lens === "conflicts"
                        ? "All checked contrast pairs, avoid guardrails, and source readings are clean."
                        : "Switch lenses or clear your search filter to inspect the full Brand Graph."}
                    </div>
                    {(search || lens !== "lineage") && (
                      <button
                        type="button"
                        className="btn btn-raised btn-sm"
                        onClick={() => {
                          setSearch("");
                          setLens("lineage");
                        }}
                      >
                        Show full lineage
                      </button>
                    )}
                  </div>
                ) : (
                  <div
                    className="bgraph-stage-outer"
                    style={{
                      width: Math.round(layout.width * zoom),
                      height: Math.round(layout.height * zoom),
                    }}
                  >
                    <div
                      className="bgraph-stage-inner"
                      style={{
                        width: layout.width,
                        height: layout.height,
                        transform: `scale(${zoom})`,
                      }}
                    >
                      {/* 6 Swimlanes */}
                      {layout.cols.map((col, cIdx) => {
                        const colX = PAD_X + cIdx * (COL_W + COL_GAP);
                        return (
                          <div
                            key={col.key}
                            className="bgraph-lane"
                            style={{
                              left: colX,
                              top: PAD_Y,
                              width: COL_W,
                              height: layout.height - PAD_Y * 2,
                            }}
                          >
                            <div className="bgraph-lane-head">
                              <span className="bgraph-lane-title">
                                <Icon icon={col.icon} size={14} />
                                <span>{col.short}</span>
                              </span>
                              <span className="bgraph-lane-count num">{layout.counts.get(col.key) ?? 0}</span>
                            </div>
                          </div>
                        );
                      })}

                      {/* Smooth Cubic Bezier SVG Edges */}
                      <svg className="bgraph-svg" width={layout.width} height={layout.height} aria-hidden="true">
                        {visibleGraph.edges.map((e) => {
                          const from = layout.pos.get(e.source);
                          const to = layout.pos.get(e.target);
                          if (!from || !to) return null;

                          const sameCol = Math.abs(from.x - to.x) < 10;
                          const x1 = from.x + NODE_W;
                          const y1 = from.y + NODE_H / 2;
                          const x2 = sameCol ? to.x + NODE_W : to.x;
                          const y2 = to.y + NODE_H / 2;
                          const d = sameCol
                            ? `M ${x1} ${y1} C ${x1 + 40} ${y1}, ${x2 + 40} ${y2}, ${x2} ${y2}`
                            : `M ${x1} ${y1} C ${x1 + (x2 - x1) * 0.45} ${y1}, ${x2 - (x2 - x1) * 0.45} ${y2}, ${x2} ${y2}`;

                          const stroke = edgeStroke(e);
                          const isHigh = !highlightSet || (highlightSet.has(e.source) && highlightSet.has(e.target));
                          const isDirect = selectedId === e.source || selectedId === e.target;
                          const strokeWidth = isDirect ? 2.4 : e.severity === "critical" ? 2 : 1.35;
                          const opacity = isHigh ? (isDirect ? 0.95 : 0.65) : 0.1;

                          return (
                            <path
                              key={e.id}
                              d={d}
                              fill="none"
                              stroke={stroke.color}
                              strokeWidth={strokeWidth}
                              strokeDasharray={stroke.dashed ? "5 4" : undefined}
                              strokeLinecap="round"
                              opacity={opacity}
                            />
                          );
                        })}
                      </svg>

                      {/* Interactive Node Cards */}
                      {visibleGraph.nodes.map((node) => {
                        const pos = layout.pos.get(node.id);
                        if (!pos) return null;

                        const isSelected = selectedId === node.id;
                        const isDimmed = Boolean(highlightSet && !highlightSet.has(node.id));
                        const hasHex = isValidHex(node.value);
                        const Glyph = nodeGlyph(node);
                        const pillText = node.blast_radius > 0 ? `${node.blast_radius}↓` : node.status || "";

                        return (
                          <button
                            key={node.id}
                            type="button"
                            className={`plain bgraph-node bgraph-sev-${node.severity || "healthy"}${
                              isSelected ? " is-selected" : ""
                            }${isDimmed ? " is-dimmed" : ""}`}
                            style={{ left: pos.x, top: pos.y, width: NODE_W, height: NODE_H }}
                            aria-pressed={isSelected}
                            onClick={() => {
                              setSelectedId((prev) => (prev === node.id ? null : node.id));
                              setInspectorTab("details");
                            }}
                          >
                            <div className="bgraph-node-top">
                              {hasHex ? (
                                <span
                                  className="bgraph-node-swatch"
                                  style={{ background: toFullHex(node.value) }}
                                  aria-hidden="true"
                                />
                              ) : (
                                <span className="bgraph-node-ico" aria-hidden="true">
                                  <Icon icon={Glyph} size={14} />
                                </span>
                              )}
                              <span className="bgraph-node-label ellipsis">{node.label}</span>
                            </div>
                            <div className="bgraph-node-bot">
                              <span className={`bgraph-node-val ellipsis${hasHex ? " mono" : ""}`}>
                                {node.value || node.kind.replace(/_/g, " ")}
                              </span>
                              {pillText && (
                                <span className={`bgraph-pill bgraph-pill-${node.severity || "healthy"} num`}>
                                  {pillText}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Inspector & Memory Drawer */}
            <aside className="panel panel-flush bgraph-inspector" aria-label="Node inspector and graph memory">
              <div className="bgraph-inspector-head">
                <div className="seg bgraph-inspector-seg" role="radiogroup" aria-label="Inspector view">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={inspectorTab === "details"}
                    className="plain seg-opt bgraph-seg-opt"
                    onClick={() => setInspectorTab("details")}
                  >
                    <Icon icon={Crosshair} size={14} />
                    <span>Inspect &amp; Findings</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={inspectorTab === "memory"}
                    className="plain seg-opt bgraph-seg-opt"
                    onClick={() => setInspectorTab("memory")}
                  >
                    <Icon icon={Database} size={14} />
                    <span>Graph Memory</span>
                  </button>
                </div>
              </div>

              <div className="bgraph-inspector-body">
                {inspectorTab === "details" ? (
                  selectedNode ? (
                    <div className="bgraph-insp-stack">
                      <div className="bgraph-insp-title-row">
                        <div style={{ minWidth: 0 }}>
                          <div className="eyebrow bgraph-eyebrow-icon">
                            <Icon icon={nodeGlyph(selectedNode)} size={12} />
                            <span>
                              {selectedNode.layer.replace(/_/g, " ")} · {selectedNode.kind.replace(/_/g, " ")}
                            </span>
                          </div>
                          <h3 className="bgraph-insp-title">{selectedNode.label}</h3>
                        </div>
                        <span className={severityTagClass(selectedNode.severity)}>{selectedNode.status}</span>
                      </div>

                      {selectedNode.value && (
                        <div className={`bgraph-insp-val${isValidHex(selectedNode.value) ? " mono" : ""}`}>
                          {isValidHex(selectedNode.value) && (
                            <span
                              className="bgraph-node-swatch"
                              style={{ background: toFullHex(selectedNode.value) }}
                              aria-hidden="true"
                            />
                          )}
                          <span className="ellipsis" title={selectedNode.value}>
                            {selectedNode.value}
                          </span>
                        </div>
                      )}

                      <div className="bgraph-mini-stats">
                        <div className="bgraph-mini-stat">
                          <b className="num">{selectedNode.in_degree}</b>
                          <span>Inbound</span>
                        </div>
                        <div className="bgraph-mini-stat">
                          <b className="num">{selectedNode.out_degree}</b>
                          <span>Outbound</span>
                        </div>
                        <div className="bgraph-mini-stat">
                          <b className="num">{selectedNode.blast_radius}</b>
                          <span>Blast</span>
                        </div>
                      </div>

                      <div className="bgraph-insp-actions">
                        {selectedNode.kind === "color_token" &&
                          typeof selectedNode.metadata?.semantic_slot === "string" && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() =>
                                openWhatIfForToken(
                                  selectedNode.metadata.semantic_slot as ColorRole,
                                  selectedNode.value,
                                )
                              }
                            >
                              <Icon icon={Zap} size={14} />
                              <span>Simulate What-If</span>
                            </button>
                          )}
                        <button type="button" className="btn btn-raised btn-sm" onClick={handleAskCopilot}>
                          <Icon icon={Sparkle} size={14} />
                          <span>Ask Copilot</span>
                        </button>
                      </div>

                      {/* Upstream Provenance */}
                      <div className="bgraph-insp-section">
                        <div className="eyebrow bgraph-eyebrow-icon">
                          <Icon icon={ArrowUpLeft} size={12} />
                          <span>Upstream Provenance ({selectedInbound.length})</span>
                        </div>
                        {selectedInbound.length > 0 ? (
                          <div className="bgraph-jump-list">
                            {selectedInbound.map((e) => (
                              <button
                                key={e.id}
                                type="button"
                                className="plain bgraph-jump-row"
                                onClick={() => jumpToNode(e.source)}
                              >
                                <b className="ellipsis">{nodeMap.get(e.source)?.label ?? e.source}</b>
                                <span className="muted ellipsis">
                                  {e.kind.replace(/_/g, " ")}
                                  {e.label ? ` · ${e.label}` : ""}
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="muted bgraph-small-note">Root source / unlinked node</div>
                        )}
                      </div>

                      {/* Downstream Dependents */}
                      <div className="bgraph-insp-section">
                        <div className="eyebrow bgraph-eyebrow-icon">
                          <Icon icon={ArrowDownRight} size={12} />
                          <span>Downstream Dependents ({selectedOutbound.length})</span>
                        </div>
                        {selectedOutbound.length > 0 ? (
                          <div className="bgraph-jump-list">
                            {selectedOutbound.map((e) => (
                              <button
                                key={e.id}
                                type="button"
                                className="plain bgraph-jump-row"
                                onClick={() => jumpToNode(e.target)}
                              >
                                <b className="ellipsis">{nodeMap.get(e.target)?.label ?? e.target}</b>
                                <span className="muted ellipsis">
                                  {e.kind.replace(/_/g, " ")}
                                  {e.label ? ` · ${e.label}` : ""}
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="muted bgraph-small-note">Leaf node</div>
                        )}
                      </div>
                    </div>
                  ) : (
                    /* Diagnostics Overview when no node is selected */
                    <div className="bgraph-insp-stack">
                      {/* Conflicts & WCAG Risks */}
                      <div className="bgraph-insp-section">
                        <div className="eyebrow bgraph-eyebrow-icon">
                          <Icon icon={ShieldAlert} size={12} />
                          <span>Conflicts &amp; WCAG Risks ({conflictCount})</span>
                        </div>
                        {diag.conflicts.length > 0 ? (
                          <div className="bgraph-jump-list">
                            {diag.conflicts.slice(0, 8).map((c) => (
                              <button
                                key={c.conflict_id}
                                type="button"
                                className={`plain bgraph-diag-card bgraph-diag-${c.severity}`}
                                onClick={() => c.node_ids[0] && jumpToNode(c.node_ids[0])}
                              >
                                <div className="bgraph-diag-top">
                                  <b>{c.summary}</b>
                                  <span className={c.severity === "critical" ? "tag tag-red tag-sm" : "tag tag-yellow tag-sm"}>
                                    {c.severity}
                                  </span>
                                </div>
                                {c.suggested_fix && <span className="muted">{c.suggested_fix}</span>}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="bgraph-ok-box">
                            <Icon icon={CheckCircle2} size={14} />
                            <span>Zero graph conflicts or WCAG failures.</span>
                          </div>
                        )}
                      </div>

                      {/* Fragile Unconfirmed Hubs */}
                      <div className="bgraph-insp-section">
                        <div className="eyebrow bgraph-eyebrow-icon">
                          <Icon icon={Flame} size={12} />
                          <span>Fragile Unconfirmed Hubs ({fragileCount})</span>
                        </div>
                        {diag.fragile_hubs.length > 0 ? (
                          <div className="bgraph-jump-list">
                            {diag.fragile_hubs.slice(0, 6).map((fh) => (
                              <button
                                key={fh.node_id}
                                type="button"
                                className="plain bgraph-jump-row"
                                onClick={() => jumpToNode(fh.node_id)}
                              >
                                <div className="bgraph-diag-top">
                                  <b className="ellipsis">{fh.label}</b>
                                  <span className="tag tag-yellow tag-sm num">{fh.blast_radius}↓</span>
                                </div>
                                <span className="muted">{fh.recommended_question}</span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="muted bgraph-small-note">All high-fanout tokens are confirmed.</div>
                        )}
                      </div>

                      {/* Rogues & Orphans */}
                      <div className="bgraph-insp-section">
                        <div className="eyebrow bgraph-eyebrow-icon">
                          <Icon icon={AlertTriangle} size={12} />
                          <span>
                            Rogues &amp; Orphans ({rogueCount} / {orphanCount})
                          </span>
                        </div>
                        {rogueCount + orphanCount > 0 ? (
                          <div className="bgraph-jump-list">
                            {[...diag.rogues.slice(0, 5), ...diag.orphans.slice(0, 5)].map((item) => (
                              <button
                                key={`${item.kind}-${item.node_id}`}
                                type="button"
                                className="plain bgraph-jump-row"
                                onClick={() => jumpToNode(item.node_id)}
                              >
                                <div className="bgraph-diag-top">
                                  <span className="bgraph-rogue-label">
                                    {isValidHex(item.value) && (
                                      <span
                                        className="dot"
                                        style={{ width: 10, height: 10, background: toFullHex(item.value) }}
                                      />
                                    )}
                                    <b className="ellipsis">{item.label}</b>
                                  </span>
                                  <span
                                    className={
                                      item.kind === "rogue" ? "tag tag-red tag-sm" : "tag tag-neutral tag-sm"
                                    }
                                  >
                                    {item.kind === "rogue" && item.delta_e_00 != null
                                      ? `ΔE ${item.delta_e_00}`
                                      : item.kind}
                                  </span>
                                </div>
                                <span className="muted">{item.reason}</span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="muted bgraph-small-note">Zero rogue tokens or unused orphans detected.</div>
                        )}
                      </div>

                      {/* Top Blast-Radius Hubs */}
                      <div className="bgraph-insp-section">
                        <div className="eyebrow bgraph-eyebrow-icon">
                          <Icon icon={Zap} size={12} />
                          <span>Top Blast-Radius Hubs</span>
                        </div>
                        {diag.top_hubs.length > 0 ? (
                          <div className="bgraph-jump-list">
                            {diag.top_hubs.slice(0, 5).map((hub) => (
                              <button
                                key={hub.node_id}
                                type="button"
                                className="plain bgraph-hub-row"
                                onClick={() => jumpToNode(hub.node_id)}
                              >
                                <span className="ellipsis">{hub.label}</span>
                                <span className="mono muted num">{hub.blast_radius}↓</span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="muted bgraph-small-note">No downstream dependencies mapped yet.</div>
                        )}
                      </div>
                    </div>
                  )
                ) : (
                  /* Graph Memory Tab */
                  <div className="bgraph-insp-stack">
                    <p className="muted bgraph-small-note">
                      Hybrid <b>SQLite FTS5 BM25 + 1-hop Graph-RAG</b> local memory (zero external API keys required).
                    </p>

                    {/* Hybrid Search Form */}
                    <form
                      className="bgraph-mem-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runMemoryQuery();
                      }}
                    >
                      <div className="bgraph-search" style={{ flex: 1 }}>
                        <Icon icon={Search} size={14} className="bgraph-search-ico" />
                        <input
                          type="search"
                          className="input bgraph-search-input"
                          value={memQuery}
                          onChange={(e) => setMemQuery(e.target.value)}
                          placeholder="Query brand graph memory…"
                          aria-label="Query local graph memory"
                        />
                      </div>
                      <button
                        type="submit"
                        className="btn btn-primary btn-sm"
                        disabled={memSearching || !memQuery.trim()}
                      >
                        {memSearching ? "…" : "Query"}
                      </button>
                    </form>

                    {/* Retrieval Result Hits */}
                    {memResult && (
                      <div className="bgraph-mem-hits">
                        <div className="bgraph-mem-hits-head">
                          <span className="tag tag-green tag-sm">{memResult.retrieval_mode}</span>
                          <span className="muted num" style={{ fontSize: 11.5 }}>
                            {memResult.matched_nodes.length} nodes · {memResult.connecting_edges.length} edges
                          </span>
                        </div>
                        {memResult.matched_nodes.length > 0 ? (
                          <div className="bgraph-jump-list">
                            {memResult.matched_nodes.slice(0, 6).map((n) => (
                              <button
                                key={n.id}
                                type="button"
                                className="plain bgraph-jump-row"
                                onClick={() => jumpToNode(n.id)}
                              >
                                <b className="ellipsis">{n.label}</b>
                                <span className={`muted ellipsis${isValidHex(n.value) ? " mono" : ""}`}>
                                  {n.value || n.layer}
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="muted bgraph-small-note">No matching graph nodes for “{memResult.query}”.</div>
                        )}
                      </div>
                    )}

                    {/* Add Memory Rule / Episode Form */}
                    <div className="bgraph-insp-section">
                      <div className="eyebrow bgraph-eyebrow-icon">
                        <Icon icon={Plus} size={12} />
                        <span>Record Memory Rule / Episode</span>
                      </div>
                      <form
                        className="bgraph-mem-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void runMemoryIngest();
                        }}
                      >
                        <input
                          type="text"
                          className="input bgraph-compact-input"
                          style={{ flex: 1 }}
                          value={memNote}
                          onChange={(e) => setMemNote(e.target.value)}
                          placeholder="e.g. Never use light grey text on white slides"
                          aria-label="New memory rule or episode"
                        />
                        <button
                          type="submit"
                          className="btn btn-raised btn-sm"
                          disabled={memSaving || !memNote.trim()}
                        >
                          <Icon icon={Plus} size={14} />
                          <span>{memSaving ? "Saving…" : "Save"}</span>
                        </button>
                      </form>
                      {memFeedback && (
                        <div
                          className={
                            memFeedback.tone === "ok" ? "bgraph-ok-box" : "bgraph-form-error"
                          }
                          role="status"
                        >
                          <Icon icon={memFeedback.tone === "ok" ? CheckCircle2 : AlertTriangle} size={14} />
                          <span>{memFeedback.text}</span>
                        </div>
                      )}
                    </div>

                    {/* Chronological Episodic Timeline */}
                    <div className="bgraph-insp-section">
                      <div className="eyebrow bgraph-eyebrow-icon">
                        <Icon icon={Clock} size={12} />
                        <span>Episodic Timeline ({episodes.length})</span>
                      </div>
                      {episodes.length > 0 ? (
                        <div className="bgraph-episode-list">
                          {episodes.slice(0, 15).map((ep) => (
                            <div className="bgraph-episode-item" key={ep.episode_id}>
                              <div className="bgraph-episode-meta">
                                <span className="tag tag-neutral tag-sm">{ep.episode_type.replace(/_/g, " ")}</span>
                                <span className="muted num" style={{ fontSize: 11 }}>
                                  {formatEpisodeTime(ep.created_at)}
                                </span>
                              </div>
                              <p className="bgraph-episode-summary">{ep.summary}</p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="muted bgraph-small-note">No episodes recorded yet for this brand.</div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </aside>
          </section>
        </>
      )}
    </div>
  );
}
