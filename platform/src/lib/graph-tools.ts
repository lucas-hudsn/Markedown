// Server-only: Brand Knowledge Graph context + Copilot tools.
//
// The graph itself is compiled by the Agentic Engine (`presentation`, GET /api/brand/graph) from the same
// brand record the platform saves, so "updating the graph" means one of two things:
//   1. changing the brand fields that graph nodes are derived from (value edits, confirming field status), or
//   2. writing episodes/rules into the engine's local graph memory.
// Every write goes through the existing brand mutation path (saveBrand + readiness + engine sync).

import { commitBrandMutation, executeBrandTool, fetchJsonWithTimeout, resolveEngineBaseUrl, type ToolContext } from "./brand-tools";
import type { GeminiFunctionDeclaration } from "./llm";
import type { MasterBrand } from "./types";

const GRAPH_TIMEOUT_MS = 6_000;
const DIGEST_TIMEOUT_MS = 3_500;
const COLOR_ROLES = ["primary", "secondary", "accent", "background", "surface", "text_primary", "text_secondary"] as const;

interface GraphNode {
  id: string;
  layer: string;
  kind: string;
  label: string;
  value?: string;
  status?: string;
  severity?: string;
  field_path?: string | null;
  in_degree?: number;
  out_degree?: number;
  blast_radius?: number;
}

interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
  label?: string;
  severity?: string;
}

interface GraphSnapshot {
  brand_id: string;
  graph_hash?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  diagnostics: {
    cohesion_score: number;
    total_nodes: number;
    total_edges: number;
    layer_counts?: Record<string, number>;
    top_hubs?: Array<{ node_id: string; label: string; blast_radius: number; status?: string }>;
    fragile_hubs?: Array<{ node_id: string; label: string; status: string; blast_radius: number; recommended_question: string }>;
    orphans?: Array<{ node_id: string; label: string; value?: string; reason: string }>;
    rogues?: Array<{ node_id: string; label: string; value?: string; nearest_token_label?: string | null; delta_e_00?: number | null; reason: string }>;
    conflicts?: Array<{ conflict_id: string; category: string; severity: string; summary: string; node_ids?: string[]; suggested_fix?: string | null }>;
  };
}

export const GRAPH_TOOL_DECLARATIONS: GeminiFunctionDeclaration[] = [
  {
    name: "show_in_graph",
    description:
      "Select and highlight one node in the Brand Graph the user is looking at (the Unified Studio opens its Brand Graph page and selects it, like a click). ALWAYS call this when the user asks to show, find, highlight, point to, locate or 'where is' a brand element (a colour, font, token, rule, source, design system or artifact): select it instead of only describing it. Then explain briefly what is selected, using the returned node.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: {
          type: "STRING",
          description: "What to select: a node id from the digest (e.g. 'token:color:accent'), a hex value ('#FF480B'), or words from its name ('accent orange', 'Arial rule', 'pitch deck').",
        },
        lens: {
          type: "STRING",
          enum: ["lineage", "conflicts", "blast_radius", "surface_map"],
          description: "Optional graph tab to show it in: lineage (default), conflicts (for problems), blast_radius (for what-if impact), surface_map.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_brand_graph",
    description:
      "Read the live Brand Knowledge Graph (6 layers: sources → variants → brand DNA tokens → rules → design systems → artifacts) compiled by the Agentic Engine. Without focus_node_id returns cohesion score, conflicts, fragile unconfirmed hubs, rogues/orphans and top blast-radius hubs, each with node ids. With focus_node_id returns that node plus its upstream provenance and downstream dependents.",
    parameters: {
      type: "OBJECT",
      properties: {
        focus_node_id: {
          type: "STRING",
          description: "Optional node id to trace, e.g. 'token:color:primary'. Use ids from the graph digest or a previous call.",
        },
        hops: { type: "INTEGER", description: "Neighborhood depth for focus_node_id: 1 (default) or 2." },
      },
    },
  },
  {
    name: "update_graph_node",
    description:
      "Change the value behind a Brand Graph node (e.g. set token:color:accent to #FF6A1A, or a font token to a new family). Only nodes with a field_path are editable. Saves the brand, then returns the graph's cohesion and conflict counts before and after so you can report the effect. Run simulate_graph_change first when the user asks what a color change would break.",
    parameters: {
      type: "OBJECT",
      properties: {
        node_id: { type: "STRING", description: "Graph node id, e.g. 'token:color:primary'." },
        value: { type: "STRING", description: "New value. Colors must be 6-digit hex like #004FE1." },
      },
      required: ["node_id", "value"],
    },
  },
  {
    name: "confirm_graph_nodes",
    description:
      "Mark one or more Brand Graph nodes as confirmed by the user (sets their field status to 'confirmed'). This resolves fragile unconfirmed hubs. Only call it after the user confirms the values are right.",
    parameters: {
      type: "OBJECT",
      properties: {
        node_ids: { type: "ARRAY", items: { type: "STRING" }, description: "Node ids to confirm." },
      },
      required: ["node_ids"],
    },
  },
  {
    name: "simulate_graph_change",
    description:
      "Non-mutating What-If: preview the blast radius of changing a brand color role to a new hex. Returns risk level, affected node count and WCAG contrast pairs that would flip pass/fail. Nothing is saved.",
    parameters: {
      type: "OBJECT",
      properties: {
        role: { type: "STRING", enum: [...COLOR_ROLES], description: "Semantic color role to change." },
        hex: { type: "STRING", description: "Candidate 6-digit hex, e.g. #0050D8." },
      },
      required: ["role", "hex"],
    },
  },
  {
    name: "add_graph_memory",
    description:
      "Record a rule, decision or audit note into the Brand Graph's local memory, optionally linked to graph nodes. Use when the user states a durable preference about the graph (e.g. 'never pair accent orange with the blue on body text').",
    parameters: {
      type: "OBJECT",
      properties: {
        note: { type: "STRING", description: "The rule or note, one sentence." },
        node_ids: { type: "ARRAY", items: { type: "STRING" }, description: "Optional related node ids." },
        kind: {
          type: "STRING",
          enum: ["feedback_rule", "decision", "audit_note"],
          description: "Episode type (default feedback_rule). feedback_rule also stores the note as a rule.",
        },
      },
      required: ["note"],
    },
  },
  {
    name: "query_graph_memory",
    description:
      "Search the Brand Graph memory (full-text + 1-2 hop graph retrieval) for nodes, rules and past episodes related to a question.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Natural-language query." },
        hops: { type: "INTEGER", description: "1 (default) or 2." },
      },
      required: ["query"],
    },
  },
];

const GRAPH_TOOL_NAMES = new Set(GRAPH_TOOL_DECLARATIONS.map((d) => d.name));

export function isGraphTool(name: string): boolean {
  return GRAPH_TOOL_NAMES.has(name);
}

async function fetchGraph(brandId: string, timeoutMs = GRAPH_TIMEOUT_MS): Promise<GraphSnapshot | { error: string }> {
  const params = new URLSearchParams({ brand_id: brandId, lens: "all", include_clickhouse: "true", persist: "false" });
  const res = await fetchJsonWithTimeout(`${resolveEngineBaseUrl()}/api/brand/graph?${params}`, { method: "GET" }, timeoutMs);
  if (!res.ok || !res.data) {
    return { error: res.offline ? "Agentic Engine (:8000) is offline, so the Brand Graph is unavailable." : res.error || "Could not load the Brand Graph." };
  }
  return res.data as unknown as GraphSnapshot;
}

function graphSummary(g: GraphSnapshot) {
  const d = g.diagnostics;
  return {
    cohesion_score: d.cohesion_score,
    nodes: d.total_nodes,
    edges: d.total_edges,
    conflicts: (d.conflicts ?? []).length,
    critical_conflicts: (d.conflicts ?? []).filter((c) => c.severity === "critical").length,
    fragile_hubs: (d.fragile_hubs ?? []).length,
  };
}

/** Compact, id-bearing text digest of the graph for the Copilot system prompt. Null when the engine is unreachable. */
export async function buildGraphDigest(brand: MasterBrand): Promise<string | null> {
  const g = await fetchGraph(brand.brand_id, DIGEST_TIMEOUT_MS);
  if ("error" in g) return null;
  const d = g.diagnostics;
  const lines = [
    `Brand Knowledge Graph: cohesion ${d.cohesion_score}/100 · ${d.total_nodes} nodes · ${d.total_edges} edges · layers ${Object.entries(d.layer_counts ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join(", ")}.`,
  ];
  const conflicts = d.conflicts ?? [];
  lines.push(
    conflicts.length
      ? `Conflicts: ${conflicts
          .slice(0, 8)
          .map((c) => `[${c.severity}] ${c.summary} (nodes: ${(c.node_ids ?? []).join(", ")})${c.suggested_fix ? ` fix: ${c.suggested_fix}` : ""}`)
          .join(" | ")}`
      : "Conflicts: none.",
  );
  const fragile = d.fragile_hubs ?? [];
  if (fragile.length) {
    lines.push(`Fragile unconfirmed hubs: ${fragile.slice(0, 6).map((f) => `${f.label} (${f.node_id}, ${f.status}, ${f.blast_radius} deps)`).join(" | ")}`);
  }
  const rogues = d.rogues ?? [];
  if (rogues.length) {
    lines.push(`Rogue values: ${rogues.slice(0, 5).map((r) => `${r.label} ${r.value ?? ""} (${r.node_id})`).join(" | ")}`);
  }
  const hubs = d.top_hubs ?? [];
  if (hubs.length) {
    lines.push(`Top hubs: ${hubs.slice(0, 5).map((h) => `${h.label} (${h.node_id}, ${h.blast_radius}↓)`).join(" | ")}`);
  }
  const tokens = g.nodes.filter((n) => n.layer === "token" && n.field_path).slice(0, 24);
  if (tokens.length) {
    lines.push(`Editable token nodes: ${tokens.map((n) => `${n.id}=${n.value ?? ""}`).join(", ")}`);
  }
  return lines.join("\n");
}

function findNode(g: GraphSnapshot, nodeId: string): GraphNode | undefined {
  return g.nodes.find((n) => n.id === nodeId);
}

/** The nodes that best match a free-text request ("accent orange", "#ff480b", "the Arial rule"), best first. */
export function matchGraphNodes(nodes: GraphNode[], query: string): GraphNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/[^a-z0-9#]+/).filter((w) => w.length > 1 && !["the", "our", "my", "me", "show", "find", "node", "graph", "where", "is", "of", "in"].includes(w));
  const score = (n: GraphNode) => {
    const id = n.id.toLowerCase();
    const label = (n.label ?? "").toLowerCase();
    const value = (n.value ?? "").toLowerCase();
    const path = (n.field_path ?? "").toLowerCase();
    if (id === q) return 1000;
    if (value && value === q) return 900;
    if (label === q) return 800;
    let s = 0;
    if (label.includes(q)) s += 300 - Math.min(label.length, 200);
    if (value && value.includes(q)) s += 200;
    if (id.includes(q) || (path && path.includes(q))) s += 150;
    for (const w of words) {
      if (label.includes(w)) s += 40;
      if (value.includes(w)) s += 25;
      if (id.includes(w) || path.includes(w)) s += 20;
      if ((n.kind ?? "").toLowerCase().includes(w) || (n.layer ?? "").toLowerCase().includes(w)) s += 10;
    }
    return s;
  };
  return nodes
    .map((n) => ({ n, s: score(n) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (b.n.blast_radius ?? 0) - (a.n.blast_radius ?? 0))
    .map((x) => x.n);
}

export async function executeGraphTool(
  name: string,
  rawArgs: Record<string, unknown> | undefined,
  ctx: ToolContext,
): Promise<Record<string, unknown>> {
  const args = rawArgs ?? {};
  const brandId = ctx.brand.brand_id;
  ctx.refs.add("Brand Graph");

  switch (name) {
    case "show_in_graph": {
      const query = String(args.query ?? "").trim();
      if (!query) return { error: "Say what to select, e.g. 'accent colour' or 'token:color:accent'." };
      const lens = ["lineage", "conflicts", "blast_radius", "surface_map"].includes(String(args.lens)) ? String(args.lens) : undefined;
      const g = await fetchGraph(brandId);
      if ("error" in g) {
        // The studio still tries to find it in the graph it has loaded.
        ctx.actions.push({ type: "graph_focus", query, lens });
        return { status: "requested", note: g.error };
      }
      const [best, ...rest] = matchGraphNodes(g.nodes, query);
      if (!best) return { status: "not_found", query, hint: "No node matches. Call get_brand_graph to list node ids." };
      ctx.actions.push({ type: "graph_focus", nodeId: best.id, query, lens });
      return {
        status: "selected",
        node: { id: best.id, label: best.label, value: best.value, layer: best.layer, status: best.status, severity: best.severity, blast_radius: best.blast_radius },
        other_matches: rest.slice(0, 3).map((n) => ({ id: n.id, label: n.label })),
      };
    }

    case "get_brand_graph": {
      const g = await fetchGraph(brandId);
      if ("error" in g) return g;
      const focus = typeof args.focus_node_id === "string" ? args.focus_node_id.trim() : "";
      if (!focus) {
        const d = g.diagnostics;
        return {
          summary: graphSummary(g),
          conflicts: (d.conflicts ?? []).slice(0, 10),
          fragile_hubs: (d.fragile_hubs ?? []).slice(0, 8),
          rogues: (d.rogues ?? []).slice(0, 8),
          orphans: (d.orphans ?? []).slice(0, 8),
          top_hubs: (d.top_hubs ?? []).slice(0, 8),
        };
      }
      const node = findNode(g, focus);
      if (!node) return { error: `No graph node "${focus}". Call get_brand_graph without focus_node_id to list ids.` };
      const hops = args.hops === 2 ? 2 : 1;
      const labelOf = (id: string) => findNode(g, id)?.label ?? id;
      const upstream = new Set<string>([focus]);
      const downstream = new Set<string>([focus]);
      for (let h = 0; h < hops; h++) {
        for (const e of g.edges) {
          if (upstream.has(e.target)) upstream.add(e.source);
          if (downstream.has(e.source)) downstream.add(e.target);
        }
      }
      upstream.delete(focus);
      downstream.delete(focus);
      return {
        node,
        upstream: [...upstream].slice(0, 30).map((id) => ({ id, label: labelOf(id) })),
        downstream: [...downstream].slice(0, 40).map((id) => ({ id, label: labelOf(id) })),
        editable: Boolean(node.field_path),
      };
    }

    case "update_graph_node": {
      const nodeId = String(args.node_id ?? "").trim();
      const value = typeof args.value === "string" ? args.value.trim() : "";
      if (!nodeId || !value) return { error: "node_id and value are required." };
      const before = await fetchGraph(brandId);
      if ("error" in before) return before;
      const node = findNode(before, nodeId);
      if (!node) return { error: `No graph node "${nodeId}".` };
      if (!node.field_path || /\.\d+$/.test(node.field_path)) {
        return {
          error: `Node "${node.label}" has no single editable field. Use manage_brand_rule, update_brand_field or the Brand Builder tools instead.`,
        };
      }
      const saved = await executeBrandTool("update_brand_field", { path: node.field_path, value }, ctx);
      if ("error" in saved) return saved;
      const after = await fetchGraph(brandId);
      return {
        ...saved,
        node_id: nodeId,
        graph_before: graphSummary(before),
        graph_after: "error" in after ? null : graphSummary(after),
      };
    }

    case "confirm_graph_nodes": {
      const ids = Array.isArray(args.node_ids) ? args.node_ids.map((x) => String(x).trim()).filter(Boolean) : [];
      if (ids.length === 0) return { error: "node_ids is required." };
      const before = await fetchGraph(brandId);
      if ("error" in before) return before;
      const paths: string[] = [];
      const skipped: string[] = [];
      for (const id of ids) {
        const p = findNode(before, id)?.field_path;
        if (p) paths.push(p);
        else skipped.push(id);
      }
      if (paths.length === 0) return { error: `None of these nodes map to a brand field: ${skipped.join(", ")}.` };
      await commitBrandMutation(
        ctx,
        (draft) => {
          for (const p of paths) draft.onboarding.field_status[p] = "confirmed";
        },
        { summary: `confirmed ${paths.length} brand graph node${paths.length === 1 ? "" : "s"}`, count: paths.length },
      );
      const after = await fetchGraph(brandId);
      return {
        status: "confirmed",
        confirmed_fields: paths,
        skipped,
        graph_before: graphSummary(before),
        graph_after: "error" in after ? null : graphSummary(after),
      };
    }

    case "simulate_graph_change": {
      const role = String(args.role ?? "");
      let hex = String(args.hex ?? "").trim().toUpperCase();
      if (!hex.startsWith("#")) hex = `#${hex}`;
      if (!(COLOR_ROLES as readonly string[]).includes(role)) return { error: `role must be one of ${COLOR_ROLES.join(", ")}.` };
      if (!/^#[0-9A-F]{6}$/.test(hex)) return { error: `Invalid hex "${hex}".` };
      const res = await fetchJsonWithTimeout(
        `${resolveEngineBaseUrl()}/api/brand/graph/simulate-patch`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brand_id: brandId, patch: { visuals: { colors: { [role]: hex } } } }),
        },
        GRAPH_TIMEOUT_MS,
      );
      if (!res.ok || !res.data) return { error: res.error || "Simulation failed." };
      const r = res.data;
      return {
        role,
        hex,
        summary: r.summary,
        risk_level: r.risk_level,
        affected_nodes: Array.isArray(r.affected_node_ids) ? r.affected_node_ids.length : 0,
        contrast_flips: r.contrast_flips,
        saved: false,
      };
    }

    case "add_graph_memory": {
      const note = typeof args.note === "string" ? args.note.trim() : "";
      if (!note) return { error: "note is required." };
      const kind = ["feedback_rule", "decision", "audit_note"].includes(String(args.kind)) ? String(args.kind) : "feedback_rule";
      const nodeIds = Array.isArray(args.node_ids) ? args.node_ids.map(String).filter(Boolean) : [];
      const res = await fetchJsonWithTimeout(
        `${resolveEngineBaseUrl()}/api/brand/memory/ingest`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            brand_id: brandId,
            episode_type: kind,
            summary: note,
            entity_ids: nodeIds,
            new_rules: kind === "feedback_rule" ? [note] : [],
            metadata: { actor: "Copilot" },
          }),
        },
        GRAPH_TIMEOUT_MS,
      );
      if (!res.ok || !res.data) return { error: res.error || "Could not save to graph memory." };
      return { status: "recorded", kind, note, linked_nodes: nodeIds };
    }

    case "query_graph_memory": {
      const query = typeof args.query === "string" ? args.query.trim() : "";
      if (!query) return { error: "query is required." };
      const res = await fetchJsonWithTimeout(
        `${resolveEngineBaseUrl()}/api/brand/memory/retrieve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brand_id: brandId, query: query.slice(0, 500), top_k: 6, hops: args.hops === 2 ? 2 : 1 }),
        },
        GRAPH_TIMEOUT_MS,
      );
      if (!res.ok || !res.data) return { error: res.error || "Graph memory search failed." };
      return res.data;
    }

    default:
      return { error: `Unknown graph tool "${name}".` };
  }
}
