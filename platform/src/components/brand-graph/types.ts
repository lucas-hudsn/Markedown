// Type definitions for Markedown Brand Knowledge Graph, External Surface Drift Crawler,
// and Local SQLite FTS5 Graph Memory API responses (`/api/engine/api/brand/*`).

export type NodeLayer =
  | "source"
  | "unit_variant"
  | "token"
  | "rule"
  | "design_system"
  | "artifact";

export type NodeSeverity = "healthy" | "info" | "warning" | "critical";

export type EdgeKind =
  | "evidences"
  | "drifts_from"
  | "contradicts"
  | "contrast_pair"
  | "constrains"
  | "forbids"
  | "inherits_overrides"
  | "governs";

export type GraphLens = "lineage" | "conflicts" | "blast_radius" | "surface_map";

export type ApiGraphLens = "all" | GraphLens;

export interface BrandGraphNode {
  id: string;
  layer: NodeLayer;
  kind: string;
  label: string;
  value: string;
  status: string;
  severity: NodeSeverity;
  field_path: string | null;
  in_degree: number;
  out_degree: number;
  blast_radius: number;
  metadata: Record<string, unknown>;
}

export interface BrandGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  label: string;
  weight: number;
  severity: NodeSeverity;
  metadata: Record<string, unknown>;
}

export interface FragileHubFinding {
  node_id: string;
  label: string;
  field_path: string | null;
  status: string;
  blast_radius: number;
  affected_node_ids: string[];
  recommended_question: string;
}

export interface OrphanOrRogueFinding {
  kind: "orphan" | "rogue";
  node_id: string;
  label: string;
  value: string;
  nearest_token_id: string | null;
  nearest_token_label: string | null;
  delta_e_00: number | null;
  reason: string;
}

export type ConflictCategory =
  | "wcag_contrast"
  | "source_contradiction"
  | "avoid_violation"
  | "palette_collision"
  | "surface_drift"
  | "variant_drift";

export interface GraphConflictFinding {
  conflict_id: string;
  category: ConflictCategory;
  severity: "warning" | "critical";
  summary: string;
  node_ids: string[];
  edge_id: string | null;
  metric_value: number | null;
  suggested_fix: string | null;
}

export interface TopHubSummary {
  node_id: string;
  label: string;
  layer?: NodeLayer | string;
  kind?: string;
  status?: string;
  blast_radius: number;
}

export interface BrandGraphDiagnostics {
  cohesion_score: number;
  total_nodes: number;
  total_edges: number;
  layer_counts: Record<string, number>;
  edge_kind_counts: Record<string, number>;
  top_hubs: TopHubSummary[];
  fragile_hubs: FragileHubFinding[];
  orphans: OrphanOrRogueFinding[];
  rogues: OrphanOrRogueFinding[];
  conflicts: GraphConflictFinding[];
  open_question_count: number;
}

export interface MemoryBrandStats {
  brand_id?: string;
  nodes?: number;
  edges?: number;
  documents?: number;
  episodes?: number;
}

export interface MemoryStatsResponse {
  backend: string;
  db_path: string;
  fts5_enabled: boolean;
  wal_enabled: boolean;
  brand_count: number;
  total_nodes: number;
  total_edges: number;
  total_documents: number;
  total_episodes: number;
  brand_stats: MemoryBrandStats | null;
}

export interface BrandGraphSnapshot {
  brand_id: string;
  brand_name: string;
  generated_at: string;
  lens: ApiGraphLens;
  graph_hash: string;
  nodes: BrandGraphNode[];
  edges: BrandGraphEdge[];
  diagnostics: BrandGraphDiagnostics;
  memory?: MemoryStatsResponse;
}

export interface ChangedTokenItem {
  node_id: string;
  label: string;
  before: string | null;
  after: string;
}

export interface ContrastFlipItem {
  pair_name: string;
  foreground_token: string;
  background_token: string;
  before_ratio: number;
  after_ratio: number;
  before_rating: string;
  after_rating: string;
  direction: "regressed" | "improved" | "unchanged_fail";
  suggested_foreground_hex: string | null;
}

export interface WhatIfPatchSimulation {
  brand_id: string;
  changed_tokens: ChangedTokenItem[];
  affected_node_ids: string[];
  affected_design_systems: string[];
  affected_artifacts: string[];
  affected_rules: string[];
  contrast_flips: ContrastFlipItem[];
  new_conflicts: GraphConflictFinding[];
  resolved_conflicts: GraphConflictFinding[];
  cohesion_before: number;
  cohesion_after: number;
  cohesion_delta: number;
  risk_level: "low" | "medium" | "high";
  summary: string;
}

export type SurfaceRouteRole =
  | "homepage"
  | "pricing"
  | "docs"
  | "product"
  | "about"
  | "careers"
  | "blog"
  | "brand"
  | "legal"
  | "other";

export type SurfaceClusterLabel = "on_brand" | "minor_drift" | "off_brand_outlier";

export interface SurfaceRogueColor {
  hex: string;
  nearest_token_id?: string | null;
  nearest_token_label?: string | null;
  delta_e_00?: number | null;
  violates_avoid?: boolean;
}

export interface SurfaceDriftItem {
  url: string;
  route_role: SurfaceRouteRole;
  title: string;
  alignment_score: number;
  cluster: SurfaceClusterLabel;
  color_drift_avg_de00: number | null;
  font_match_ratio: number;
  voice_alignment_score: number;
  matched_colors: string[];
  rogue_colors: SurfaceRogueColor[];
  rogue_fonts: string[];
  cliche_hits: string[];
  findings: string[];
}

export interface SurfaceAssessmentReport {
  root_url: string;
  baseline_mode: "brand_master" | "homepage_inferred";
  brand_id: string;
  surfaces_crawled: number;
  overall_cohesion_score: number;
  on_brand_count: number;
  minor_drift_count: number;
  outlier_count: number;
  canonical_colors: string[];
  canonical_fonts: string[];
  surfaces: SurfaceDriftItem[];
  errors: Array<{ url?: string; error?: string }>;
}

export interface SurfaceAssessResponse {
  report: SurfaceAssessmentReport;
  graph: BrandGraphSnapshot;
  memory_receipt?: Record<string, unknown> | null;
}

export interface MemoryEpisode {
  episode_id: string;
  brand_id: string;
  episode_type: string;
  summary: string;
  entity_ids: string[];
  rules: string[];
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface MemoryDocumentHit {
  doc_name: string;
  score: number;
  excerpt: string;
  updated_at: string;
}

export interface MemoryRetrieveResponse {
  brand_id: string;
  query: string;
  retrieval_mode: string;
  matched_nodes: BrandGraphNode[];
  expanded_nodes: BrandGraphNode[];
  connecting_edges: BrandGraphEdge[];
  episodes: MemoryEpisode[];
  documents: MemoryDocumentHit[];
  context_markdown: string;
}

export interface MemoryEpisodesResponse {
  brand_id: string;
  count: number;
  episodes: MemoryEpisode[];
}

export interface MemoryIngestResponse {
  status: string;
  episode?: MemoryEpisode;
  stats?: MemoryStatsResponse;
}
