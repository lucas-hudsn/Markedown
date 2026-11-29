/* Markedown Interactive Brand Knowledge Graph, Surface Drift Crawler & Local Graph Memory Controller. */

(() => {
  "use strict";

  const LAYER_META = [
    { key: "source", short: "Sources", label: "Sources & Surfaces" },
    { key: "unit_variant", short: "Variants", label: "Units & Variants" },
    { key: "token", short: "Brand DNA", label: "Brand DNA Tokens" },
    { key: "rule", short: "Rules", label: "Rules & Guardrails" },
    { key: "design_system", short: "Systems", label: "Design Systems" },
    { key: "artifact", short: "Artifacts", label: "Artifacts" },
  ];

  const LENS_TABS = [
    { key: "lineage", label: "Lineage" },
    { key: "conflicts", label: "Conflicts & Drift" },
    { key: "blast_radius", label: "What-If Blast Radius" },
    { key: "surface_map", label: "Surface Map" },
  ];

  const COLOR_ROLES = [
    ["primary", "Primary"],
    ["secondary", "Secondary"],
    ["accent", "Accent"],
    ["background", "Background"],
    ["surface", "Surface"],
    ["text_primary", "Text Primary"],
    ["text_secondary", "Text Secondary"],
  ];

  const COL_W = 236;
  const COL_GAP = 52;
  const NODE_W = 212;
  const NODE_H = 64;
  const NODE_GAP_Y = 12;
  const HEADER_H = 42;
  const PAD_X = 20;
  const PAD_Y = 16;

  function isValidHex(val) {
    return typeof val === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(val.trim());
  }

  function createBrandGraphController({ getActiveBrand, utils }) {
    const { esc, safeHex, apiJson, toast } = utils;
    const $ = (sel) => document.querySelector(sel);

    const st = {
      snapshot: null,
      lens: "lineage",
      search: "",
      selectedId: null,
      zoom: 0.92,
      inspectorTab: "details",
      simRole: "primary",
      simHex: "#0050D8",
      simResult: null,
      surfaceReport: null,
      episodes: [],
      memResult: null,
      loading: false,
      bound: false,
    };

    function filterByLens(snap, lens) {
      if (!snap) return null;
      if (lens === "all" || lens === "lineage") return { ...snap, lens };

      if (lens === "conflicts") {
        const keepIds = new Set();
        for (const c of snap.diagnostics?.conflicts || []) {
          for (const nid of c.node_ids || []) keepIds.add(nid);
        }
        for (const fh of snap.diagnostics?.fragile_hubs || []) keepIds.add(fh.node_id);
        for (const rg of snap.diagnostics?.rogues || []) {
          keepIds.add(rg.node_id);
          if (rg.nearest_token_id) keepIds.add(rg.nearest_token_id);
        }
        const edges = (snap.edges || []).filter(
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
        const nodes = (snap.nodes || []).filter(
          (n) => keepIds.has(n.id) || n.severity === "warning" || n.severity === "critical",
        );
        return { ...snap, lens, nodes, edges };
      }

      if (lens === "blast_radius") {
        const keep = new Set(["token", "rule", "design_system", "artifact"]);
        const nodes = (snap.nodes || []).filter((n) => keep.has(n.layer));
        const ids = new Set(nodes.map((n) => n.id));
        const edges = (snap.edges || []).filter((e) => ids.has(e.source) && ids.has(e.target));
        return { ...snap, lens, nodes, edges };
      }

      const keep = new Set(["source", "unit_variant", "token"]);
      const nodes = (snap.nodes || []).filter((n) => keep.has(n.layer));
      const ids = new Set(nodes.map((n) => n.id));
      const edges = (snap.edges || []).filter((e) => ids.has(e.source) && ids.has(e.target));
      return { ...snap, lens, nodes, edges };
    }

    function getVisibleGraph() {
      const lensed = filterByLens(st.snapshot, st.lens);
      if (!lensed) return { nodes: [], edges: [] };
      const q = st.search.trim().toLowerCase();
      if (!q) return lensed;
      const matched = new Set(
        (lensed.nodes || [])
          .filter((n) => `${n.label} ${n.value} ${n.kind} ${n.status} ${n.id}`.toLowerCase().includes(q))
          .map((n) => n.id),
      );
      const edges = (lensed.edges || []).filter((e) => matched.has(e.source) || matched.has(e.target));
      for (const e of edges) {
        matched.add(e.source);
        matched.add(e.target);
      }
      const nodes = (lensed.nodes || []).filter((n) => matched.has(n.id));
      return { ...lensed, nodes, edges };
    }

    function computeHighlightSet(visible) {
      if (st.lens === "blast_radius" && st.simResult) {
        const set = new Set(st.simResult.affected_node_ids || []);
        for (const ch of st.simResult.changed_tokens || []) set.add(ch.node_id);
        return set;
      }
      if (!st.selectedId) return null;
      const set = new Set([st.selectedId]);
      const inc = new Map();
      const out = new Map();
      for (const e of visible.edges || []) {
        if (!out.has(e.source)) out.set(e.source, []);
        out.get(e.source).push(e.target);
        if (!inc.has(e.target)) inc.set(e.target, []);
        inc.get(e.target).push(e.source);
      }
      const walk = (map) => {
        const q = [...(map.get(st.selectedId) || [])];
        while (q.length > 0) {
          const cur = q.shift();
          if (set.has(cur)) continue;
          set.add(cur);
          for (const nxt of map.get(cur) || []) {
            if (!set.has(nxt)) q.push(nxt);
          }
        }
      };
      walk(inc);
      walk(out);
      return set;
    }

    function edgeStyle(edge) {
      if (edge.severity === "critical" || edge.kind === "forbids") {
        return { color: "#b3261e", dashed: edge.kind === "drifts_from" || edge.kind === "contradicts" };
      }
      if (edge.severity === "warning" || edge.kind === "drifts_from" || edge.kind === "contradicts") {
        return { color: "#c27803", dashed: true };
      }
      if (edge.kind === "contrast_pair") return { color: "#1e7b4f", dashed: false };
      if (edge.kind === "governs") return { color: "#ff4a1c", dashed: false };
      return { color: "#9c9484", dashed: false };
    }

    function renderKpis() {
      const kpiWrap = $("#graph-kpis");
      if (!kpiWrap || !st.snapshot) return;
      const d = st.snapshot.diagnostics || {};
      const mem = st.snapshot.memory || {};
      const critCount = (d.conflicts || []).filter((c) => c.severity === "critical").length;
      const coh = Number(d.cohesion_score ?? 0);
      const cohCls = coh >= 80 ? "tone-ok" : coh >= 60 ? "tone-warn" : "tone-bad";
      const epCount = mem.brand_stats?.episodes ?? st.episodes.length;

      const badge = $("#graph-memory-badge");
      if (badge) {
        badge.textContent = mem.fts5_enabled
          ? "Local Graph Memory · SQLite FTS5"
          : "Local Graph Memory · SQLite";
      }

      kpiWrap.innerHTML = `
        <div class="kpi">
          <div class="eyebrow">Cohesion score</div>
          <div class="kpi-value ${cohCls}">${esc(coh)}/100</div>
          <div class="kpi-delta">${esc(d.total_nodes || 0)} nodes · ${esc(d.total_edges || 0)} edges</div>
        </div>
        <div class="kpi">
          <div class="eyebrow">Active conflicts</div>
          <div class="kpi-value ${(d.conflicts || []).length ? "tone-bad" : "tone-ok"}">${esc((d.conflicts || []).length)}</div>
          <div class="kpi-delta">${esc(critCount)} critical</div>
        </div>
        <div class="kpi">
          <div class="eyebrow">Fragile hubs</div>
          <div class="kpi-value ${(d.fragile_hubs || []).length ? "tone-warn" : "tone-ok"}">${esc((d.fragile_hubs || []).length)}</div>
          <div class="kpi-delta">Unconfirmed high fan-out</div>
        </div>
        <div class="kpi">
          <div class="eyebrow">Rogues / Orphans</div>
          <div class="kpi-value">${esc((d.rogues || []).length)} / ${esc((d.orphans || []).length)}</div>
          <div class="kpi-delta">Unmapped / unused tokens</div>
        </div>
        <div class="kpi">
          <div class="eyebrow">Memory episodes</div>
          <div class="kpi-value">${esc(epCount)}</div>
          <div class="kpi-delta">Zero-API-key local store</div>
        </div>
      `;
    }

    function renderLensControls() {
      const bar = $("#graph-lens-bar");
      if (bar) {
        bar.innerHTML = LENS_TABS.map(
          (t) =>
            `<button type="button" class="graph-lens-btn" data-graph-lens="${esc(t.key)}" aria-pressed="${String(st.lens === t.key)}">${esc(t.label)}</button>`,
        ).join("");
      }
      $("#graph-whatif-bar")?.classList.toggle("hidden", st.lens !== "blast_radius");
      $("#graph-surface-bar")?.classList.toggle("hidden", st.lens !== "surface_map");

      const zoomLbl = $("#graph-zoom-label");
      if (zoomLbl) zoomLbl.textContent = `${Math.round(st.zoom * 100)}%`;
    }

    function renderWhatIfResult() {
      const box = $("#graph-whatif-result");
      if (!box) return;
      if (!st.simResult) {
        box.classList.add("hidden");
        box.innerHTML = "";
        return;
      }
      const r = st.simResult;
      box.classList.remove("hidden");
      const riskCls = r.risk_level === "high" ? "risk-high" : r.risk_level === "medium" ? "risk-med" : "risk-low";
      const flipsHtml = (r.contrast_flips || [])
        .map(
          (f) =>
            `<span class="graph-flip-chip"><b>${esc(f.pair_name)}:</b> ${esc(f.before_ratio)}:1 → ${esc(f.after_ratio)}:1 (${esc(f.direction)})${
              f.suggested_foreground_hex ? ` · Try <code>${esc(f.suggested_foreground_hex)}</code>` : ""
            }</span>`,
        )
        .join("");

      box.className = `graph-sim-banner ${riskCls}`;
      box.innerHTML = `
        <div class="graph-sim-head">
          <strong>${esc(r.summary)}</strong>
          <span class="tag ${r.risk_level === "high" ? "tag-accent" : "tag-accent-2"}">Risk: ${esc(r.risk_level.toUpperCase())}</span>
        </div>
        ${flipsHtml ? `<div class="graph-flip-row">${flipsHtml}</div>` : ""}
      `;
    }

    function renderSurfaceReport() {
      const box = $("#graph-surface-results");
      if (!box) return;
      if (!st.surfaceReport) {
        box.classList.add("hidden");
        box.innerHTML = "";
        return;
      }
      const rep = st.surfaceReport;
      box.classList.remove("hidden");
      box.innerHTML = (rep.surfaces || [])
        .map((s) => {
          const sevCls =
            s.cluster === "on_brand" ? "sev-ok" : s.cluster === "minor_drift" ? "sev-warn" : "sev-bad";
          const rogues = (s.rogue_colors || [])
            .slice(0, 4)
            .map(
              (rc) =>
                `<span class="graph-swatch-chip"><i style="background:${safeHex(rc.hex)}"></i>${esc(rc.hex)}</span>`,
            )
            .join("");
          return `
            <div class="graph-surface-card ${sevCls}">
              <div class="graph-surface-top">
                <span class="eyebrow">${esc(s.route_role)}</span>
                <span class="graph-sev-pill ${sevCls}">${esc(s.alignment_score)}% · ${esc(String(s.cluster || "").replace(/_/g, " "))}</span>
              </div>
              <div class="graph-surface-title ellipsis">${esc(s.title || s.url)}</div>
              <div class="mono muted ellipsis" style="font-size:11px">${esc(s.url)}</div>
              ${rogues ? `<div class="graph-swatch-row"><span class="muted" style="font-size:11px">Rogue:</span>${rogues}</div>` : ""}
              <div class="small-copy">${esc((s.findings || [])[0] || "")}</div>
            </div>
          `;
        })
        .join("");
    }

    function renderCanvas() {
      const host = $("#graph-canvas-viewport");
      const meta = $("#graph-canvas-meta");
      if (!host) return;
      if (!st.snapshot) {
        host.innerHTML = `<div class="graph-empty">Loading Brand Knowledge Graph…</div>`;
        return;
      }

      const visible = getVisibleGraph();
      const nodes = visible.nodes || [];
      const edges = visible.edges || [];

      if (meta) {
        const selectedNode = (st.snapshot.nodes || []).find((n) => n.id === st.selectedId);
        meta.innerHTML = `Showing <b>${esc(nodes.length)}</b> nodes · <b>${esc(edges.length)}</b> edges${
          selectedNode ? ` · Focused: <b>${esc(selectedNode.label)}</b>` : " · Click any node to trace lineage"
        }`;
      }
      $("#btn-graph-clear-focus")?.classList.toggle("hidden", !st.selectedId);

      if (nodes.length === 0) {
        host.innerHTML = `
          <div class="graph-empty">
            <strong>${st.lens === "conflicts" ? "Zero active conflicts detected" : "No nodes match this filter"}</strong>
            <div class="muted small-copy">Switch lenses or clear your search filter to inspect the full Brand Graph.</div>
          </div>
        `;
        return;
      }

      const activeCols = LAYER_META.filter((l) => nodes.some((n) => n.layer === l.key));
      const cols = activeCols.length > 0 ? activeCols : LAYER_META.slice(0, 4);
      const sevRank = (s) => (s === "critical" ? 3 : s === "warning" ? 2 : s === "info" ? 1 : 0);

      const pos = new Map();
      const countsByCol = new Map();
      let maxRows = 1;
      cols.forEach((col, cIdx) => {
        const list = nodes
          .filter((n) => n.layer === col.key)
          .sort(
            (a, b) =>
              sevRank(b.severity) - sevRank(a.severity) ||
              (b.blast_radius || 0) - (a.blast_radius || 0) ||
              String(a.label).localeCompare(String(b.label)),
          );
        countsByCol.set(col.key, list.length);
        if (list.length > maxRows) maxRows = list.length;
        const x = PAD_X + cIdx * (COL_W + COL_GAP) + (COL_W - NODE_W) / 2;
        list.forEach((n, rIdx) => {
          pos.set(n.id, { x, y: PAD_Y + HEADER_H + rIdx * (NODE_H + NODE_GAP_Y) });
        });
      });

      const width = PAD_X * 2 + cols.length * COL_W + Math.max(0, cols.length - 1) * COL_GAP;
      const height = Math.max(440, PAD_Y * 2 + HEADER_H + maxRows * (NODE_H + NODE_GAP_Y) + 20);
      const highlighted = computeHighlightSet(visible);

      const lanesHtml = cols
        .map((col, cIdx) => {
          const colX = PAD_X + cIdx * (COL_W + COL_GAP);
          return `
            <div class="graph-lane" style="left:${colX}px;top:${PAD_Y}px;width:${COL_W}px;height:${height - PAD_Y * 2}px;">
              <div class="graph-lane-head">
                <span>${esc(col.short)}</span>
                <span class="mono">${esc(countsByCol.get(col.key) || 0)}</span>
              </div>
            </div>
          `;
        })
        .join("");

      const pathsHtml = edges
        .map((e) => {
          const from = pos.get(e.source);
          const to = pos.get(e.target);
          if (!from || !to) return "";
          const sameCol = Math.abs(from.x - to.x) < 10;
          const x1 = from.x + NODE_W;
          const y1 = from.y + NODE_H / 2;
          const x2 = sameCol ? to.x + NODE_W : to.x;
          const y2 = to.y + NODE_H / 2;
          const d = sameCol
            ? `M ${x1} ${y1} C ${x1 + 38} ${y1}, ${x2 + 38} ${y2}, ${x2} ${y2}`
            : `M ${x1} ${y1} C ${x1 + (x2 - x1) * 0.45} ${y1}, ${x2 - (x2 - x1) * 0.45} ${y2}, ${x2} ${y2}`;
          const style = edgeStyle(e);
          const isHigh = !highlighted || (highlighted.has(e.source) && highlighted.has(e.target));
          const isDirect = st.selectedId === e.source || st.selectedId === e.target;
          const w = isDirect ? 2.4 : e.severity === "critical" ? 2 : 1.3;
          const op = isHigh ? (isDirect ? 0.95 : 0.62) : 0.1;
          return `<path d="${d}" fill="none" stroke="${style.color}" stroke-width="${w}" ${
            style.dashed ? 'stroke-dasharray="5 4"' : ""
          } opacity="${op}" />`;
        })
        .join("");

      const nodesHtml = nodes
        .map((n) => {
          const p = pos.get(n.id);
          if (!p) return "";
          const isSel = st.selectedId === n.id;
          const isDim = Boolean(highlighted && !highlighted.has(n.id));
          const isHexVal = isValidHex(n.value);
          const sevCls = `sev-${n.severity || "healthy"}`;
          const pillText = n.blast_radius > 0 ? `${n.blast_radius}↓` : n.status || "";
          return `
            <button
              type="button"
              class="graph-node ${sevCls}${isSel ? " is-selected" : ""}${isDim ? " is-dimmed" : ""}"
              data-graph-node="${esc(n.id)}"
              style="left:${p.x}px;top:${p.y}px;width:${NODE_W}px;height:${NODE_H}px;"
            >
              <div class="graph-node-top">
                ${isHexVal ? `<span class="graph-node-swatch" style="background:${safeHex(n.value)}"></span>` : ""}
                <span class="graph-node-label ellipsis">${esc(n.label)}</span>
              </div>
              <div class="graph-node-bot">
                <span class="graph-node-val ellipsis${isHexVal ? " mono" : ""}">${esc(n.value || n.kind)}</span>
                <span class="graph-sev-pill ${sevCls}">${esc(pillText)}</span>
              </div>
            </button>
          `;
        })
        .join("");

      host.innerHTML = `
        <div class="graph-stage-outer" style="width:${Math.round(width * st.zoom)}px;height:${Math.round(height * st.zoom)}px;">
          <div class="graph-stage-inner" style="width:${width}px;height:${height}px;transform:scale(${st.zoom});">
            ${lanesHtml}
            <svg class="graph-svg" width="${width}" height="${height}">${pathsHtml}</svg>
            ${nodesHtml}
          </div>
        </div>
      `;
    }

    function renderInspector() {
      const body = $("#graph-inspector-body");
      if (!body || !st.snapshot) return;

      document.querySelectorAll("[data-graph-itab]").forEach((btn) => {
        btn.setAttribute("aria-pressed", String(btn.dataset.graphItab === st.inspectorTab));
      });

      const nodeMap = new Map((st.snapshot.nodes || []).map((n) => [n.id, n]));
      if (st.inspectorTab === "memory") {
        const resHtml = st.memResult
          ? `
            <div class="graph-mem-hits">
              <div class="small-copy" style="color:var(--ok);font-weight:700">
                ${esc(st.memResult.retrieval_mode)} · ${esc((st.memResult.matched_nodes || []).length)} matched · ${esc((st.memResult.connecting_edges || []).length)} edges
              </div>
              ${(st.memResult.matched_nodes || [])
                .slice(0, 6)
                .map(
                  (n) =>
                    `<button type="button" class="graph-edge-jump" data-graph-jump="${esc(n.id)}"><b>${esc(n.label)}</b><span class="muted">${esc(n.value || n.layer)}</span></button>`,
                )
                .join("")}
            </div>
          `
          : "";

        const epHtml = (st.episodes || []).length
          ? st.episodes
              .slice(0, 12)
              .map(
                (ep) => `
                  <div class="graph-episode-item">
                    <div class="graph-episode-meta">
                      <b>${esc(ep.episode_type)}</b>
                      <span>${esc(String(ep.created_at || "").slice(0, 16).replace("T", " "))}</span>
                    </div>
                    <div>${esc(ep.summary)}</div>
                  </div>
                `,
              )
              .join("")
          : `<div class="muted small-copy">No episodes recorded yet for this brand.</div>`;

        body.innerHTML = `
          <div class="small-copy muted">Hybrid <b>SQLite FTS5 BM25 + 1-hop Graph-RAG</b> local memory (zero external API keys required).</div>
          <form class="graph-inline-form" id="form-graph-mem-query">
            <input class="input input-compact grow" id="graph-mem-query-input" placeholder="Query brand graph memory…" value="${esc(st.memResult?.query || "")}" />
            <button type="submit" class="btn btn-primary btn-sm">Query</button>
          </form>
          ${resHtml}
          <div class="eyebrow" style="margin-top:6px;">Record Memory Rule / Episode</div>
          <form class="graph-inline-form" id="form-graph-mem-add">
            <input class="input input-compact grow" id="graph-mem-note-input" placeholder="e.g. Never use light grey text on white slides" />
            <button type="submit" class="btn btn-secondary btn-sm">+ Save</button>
          </form>
          <div class="eyebrow" style="margin-top:6px;">Episodic Timeline (${esc(st.episodes.length)})</div>
          <div class="graph-episode-list">${epHtml}</div>
        `;
        return;
      }

      const sel = st.selectedId ? nodeMap.get(st.selectedId) : null;
      if (sel) {
        const inbound = (st.snapshot.edges || []).filter((e) => e.target === sel.id);
        const outbound = (st.snapshot.edges || []).filter((e) => e.source === sel.id);
        const isHexVal = isValidHex(sel.value);
        const isColorTok = sel.kind === "color_token" && sel.metadata?.semantic_slot;

        body.innerHTML = `
          <div class="graph-insp-head">
            <div>
              <div class="eyebrow">${esc(sel.layer)} · ${esc(String(sel.kind || "").replace(/_/g, " "))}</div>
              <div class="graph-insp-title">${esc(sel.label)}</div>
            </div>
            <span class="graph-sev-pill sev-${esc(sel.severity || "healthy")}">${esc(sel.status)}</span>
          </div>
          ${
            sel.value
              ? `<div class="graph-insp-val${isHexVal ? " mono" : ""}">
                  ${isHexVal ? `<span class="graph-node-swatch" style="background:${safeHex(sel.value)}"></span>` : ""}
                  <span>${esc(sel.value)}</span>
                 </div>`
              : ""
          }
          <div class="graph-mini-stats">
            <div><b>${esc(sel.in_degree || 0)}</b><span>Inbound</span></div>
            <div><b>${esc(sel.out_degree || 0)}</b><span>Outbound</span></div>
            <div><b>${esc(sel.blast_radius || 0)}</b><span>Blast</span></div>
          </div>
          ${
            isColorTok
              ? `<button type="button" class="btn btn-primary btn-sm" data-graph-sim-role="${esc(sel.metadata.semantic_slot)}" data-graph-sim-hex="${esc(sel.value)}">Simulate What-If Change</button>`
              : ""
          }
          <div class="eyebrow">Upstream Provenance (${esc(inbound.length)})</div>
          <div class="graph-jump-list">
            ${
              inbound.length
                ? inbound
                    .map(
                      (e) =>
                        `<button type="button" class="graph-edge-jump" data-graph-jump="${esc(e.source)}"><b>${esc(nodeMap.get(e.source)?.label || e.source)}</b><span class="muted">${esc(e.kind.replace(/_/g, " "))}${e.label ? ` · ${esc(e.label)}` : ""}</span></button>`,
                    )
                    .join("")
                : `<div class="muted small-copy">Root source / unlinked node</div>`
            }
          </div>
          <div class="eyebrow">Downstream Dependents (${esc(outbound.length)})</div>
          <div class="graph-jump-list">
            ${
              outbound.length
                ? outbound
                    .map(
                      (e) =>
                        `<button type="button" class="graph-edge-jump" data-graph-jump="${esc(e.target)}"><b>→ ${esc(nodeMap.get(e.target)?.label || e.target)}</b><span class="muted">${esc(e.kind.replace(/_/g, " "))}${e.label ? ` · ${esc(e.label)}` : ""}</span></button>`,
                    )
                    .join("")
                : `<div class="muted small-copy">Leaf node</div>`
            }
          </div>
        `;
        return;
      }

      const d = st.snapshot.diagnostics || {};
      const conflictsHtml = (d.conflicts || []).length
        ? d.conflicts
            .slice(0, 8)
            .map(
              (c) => `
                <button type="button" class="graph-diag-item sev-${esc(c.severity)}" data-graph-jump="${esc((c.node_ids || [])[0] || "")}">
                  <b>${esc(c.summary)}</b>
                  ${c.suggested_fix ? `<span class="muted">${esc(c.suggested_fix)}</span>` : ""}
                </button>
              `,
            )
            .join("")
        : `<div class="graph-ok-box">Zero graph conflicts or WCAG failures.</div>`;

      const fragileHtml = (d.fragile_hubs || []).length
        ? d.fragile_hubs
            .slice(0, 6)
            .map(
              (fh) => `
                <button type="button" class="graph-edge-jump" data-graph-jump="${esc(fh.node_id)}">
                  <b>${esc(fh.label)} (${esc(fh.blast_radius)} deps)</b>
                  <span class="muted">${esc(fh.recommended_question)}</span>
                </button>
              `,
            )
            .join("")
        : `<div class="muted small-copy">All high-fanout tokens are confirmed.</div>`;

      const hubsHtml = (d.top_hubs || [])
        .slice(0, 5)
        .map(
          (h) => `
            <button type="button" class="graph-hub-row" data-graph-jump="${esc(h.node_id)}">
              <span class="ellipsis">${esc(h.label)}</span>
              <span class="mono muted">${esc(h.blast_radius)}↓</span>
            </button>
          `,
        )
        .join("");

      body.innerHTML = `
        <div class="eyebrow">Conflicts &amp; WCAG Risks (${esc((d.conflicts || []).length)})</div>
        <div class="graph-jump-list">${conflictsHtml}</div>
        <div class="eyebrow">Fragile Unconfirmed Hubs (${esc((d.fragile_hubs || []).length)})</div>
        <div class="graph-jump-list">${fragileHtml}</div>
        <div class="eyebrow">Top Blast-Radius Hubs</div>
        <div class="graph-jump-list">${hubsHtml}</div>
      `;
    }

    function renderAll() {
      renderKpis();
      renderLensControls();
      renderWhatIfResult();
      renderSurfaceReport();
      renderCanvas();
      renderInspector();
    }

    async function loadGraph() {
      bindOnce();
      const active = getActiveBrand();
      const params = new URLSearchParams({ lens: "all", include_clickhouse: "true", persist: "true" });
      if (active?.brand_path) params.set("brand_path", active.brand_path);
      else if (active?.brand_id) params.set("brand_id", active.brand_id);

      st.loading = true;
      try {
        const [snap, epRes] = await Promise.all([
          apiJson(`/api/brand/graph?${params.toString()}`),
          apiJson(
            `/api/brand/memory/episodes?${
              active?.brand_path
                ? `brand_path=${encodeURIComponent(active.brand_path)}`
                : active?.brand_id
                  ? `brand_id=${encodeURIComponent(active.brand_id)}`
                  : ""
            }&limit=15`,
          ).catch(() => ({ episodes: [] })),
        ]);
        st.snapshot = snap;
        st.episodes = epRes.episodes || [];
        st.selectedId = null;
        st.simResult = null;

        // Sync default What-If color picker with active primary
        const primaryNode = (snap.nodes || []).find((n) => n.id === "token:color:primary");
        if (primaryNode && isValidHex(primaryNode.value)) {
          st.simRole = "primary";
          st.simHex = primaryNode.value;
          const hexInp = $("#graph-sim-hex");
          const colInp = $("#graph-sim-picker");
          if (hexInp) hexInp.value = st.simHex;
          if (colInp) colInp.value = st.simHex;
        }
        const urlInp = $("#graph-surface-url");
        if (urlInp && !urlInp.value && active?.source_url && active.source_url !== "https://example.com") {
          urlInp.value = active.source_url;
        }
        renderAll();
      } catch (err) {
        toast(`Could not load Brand Graph: ${err.message}`, "err");
      } finally {
        st.loading = false;
      }
    }

    async function runSimulation() {
      const active = getActiveBrand();
      const roleSel = $("#graph-sim-role");
      const hexInp = $("#graph-sim-hex");
      const role = roleSel ? roleSel.value : st.simRole;
      let hex = (hexInp ? hexInp.value : st.simHex).trim().toUpperCase();
      if (!hex.startsWith("#")) hex = `#${hex}`;
      if (!isValidHex(hex)) {
        toast("Enter a valid #RRGGBB hex color for What-If simulation.", "err");
        return;
      }
      st.simRole = role;
      st.simHex = hex;
      try {
        const res = await apiJson("/api/brand/graph/simulate-patch", {
          method: "POST",
          body: JSON.stringify({
            brand_path: active?.brand_path || null,
            brand_id: active?.brand_id || null,
            patch: { visuals: { colors: { [role]: hex } } },
          }),
        });
        st.simResult = res;
        st.selectedId = `token:color:${role}`;
        renderAll();
      } catch (err) {
        toast(`Simulation failed: ${err.message}`, "err");
      }
    }

    async function runSurfaceCrawl() {
      const active = getActiveBrand();
      const urlVal = ($("#graph-surface-url")?.value || "").trim();
      if (!urlVal) {
        toast("Enter a public website URL to assess.", "err");
        return;
      }
      const btn = $("#btn-graph-crawl");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Crawling…";
      }
      try {
        const res = await apiJson("/api/brand/graph/assess-surfaces", {
          method: "POST",
          timeoutMs: 30000,
          body: JSON.stringify({
            brand_path: active?.brand_path || null,
            brand_id: active?.brand_id || null,
            root_url: urlVal,
            discover_links: Boolean($("#graph-surface-discover")?.checked),
            max_pages: Number($("#graph-surface-max")?.value || 5),
            use_active_brand_baseline: Boolean($("#graph-surface-baseline")?.checked),
            persist_to_memory: true,
          }),
        });
        st.surfaceReport = res.report;
        st.snapshot = res.graph;
        const epRes = await apiJson(
          `/api/brand/memory/episodes?brand_id=${encodeURIComponent(res.report.brand_id)}&limit=15`,
        ).catch(() => ({ episodes: st.episodes }));
        st.episodes = epRes.episodes || st.episodes;
        toast(`Assessed ${res.report.surfaces_crawled} live surface(s) (${res.report.overall_cohesion_score}/100 cohesion).`);
        renderAll();
      } catch (err) {
        toast(`Surface assessment failed: ${err.message}`, "err");
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Assess Platform";
        }
      }
    }

    function bindOnce() {
      if (st.bound) return;
      st.bound = true;

      const roleSel = $("#graph-sim-role");
      if (roleSel && roleSel.options.length === 0) {
        roleSel.innerHTML = COLOR_ROLES.map(([k, lbl]) => `<option value="${esc(k)}">${esc(lbl)}</option>`).join("");
      }

      $("#btn-graph-refresh")?.addEventListener("click", () => void loadGraph());
      $("#btn-graph-clear-focus")?.addEventListener("click", () => {
        st.selectedId = null;
        renderAll();
      });

      $("#graph-lens-bar")?.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-graph-lens]");
        if (!btn) return;
        st.lens = btn.dataset.graphLens;
        renderAll();
      });

      $("#graph-search-input")?.addEventListener("input", (ev) => {
        st.search = ev.target.value || "";
        renderCanvas();
      });

      $("#btn-graph-zoom-out")?.addEventListener("click", () => {
        st.zoom = Math.max(0.55, Number((st.zoom - 0.1).toFixed(2)));
        renderLensControls();
        renderCanvas();
      });
      $("#btn-graph-zoom-reset")?.addEventListener("click", () => {
        st.zoom = 0.92;
        renderLensControls();
        renderCanvas();
      });
      $("#btn-graph-zoom-in")?.addEventListener("click", () => {
        st.zoom = Math.min(1.4, Number((st.zoom + 0.1).toFixed(2)));
        renderLensControls();
        renderCanvas();
      });

      $("#graph-sim-picker")?.addEventListener("input", (ev) => {
        const val = ev.target.value.toUpperCase();
        st.simHex = val;
        const hexInp = $("#graph-sim-hex");
        if (hexInp) hexInp.value = val;
      });
      $("#graph-sim-hex")?.addEventListener("input", (ev) => {
        const val = ev.target.value.trim().toUpperCase();
        st.simHex = val;
        const pick = $("#graph-sim-picker");
        if (pick && isValidHex(val)) pick.value = val;
      });
      $("#graph-sim-role")?.addEventListener("change", (ev) => {
        st.simRole = ev.target.value;
        const tok = (st.snapshot?.nodes || []).find((n) => n.id === `token:color:${st.simRole}`);
        if (tok && isValidHex(tok.value)) {
          st.simHex = tok.value;
          const hexInp = $("#graph-sim-hex");
          const pick = $("#graph-sim-picker");
          if (hexInp) hexInp.value = tok.value;
          if (pick) pick.value = tok.value;
        }
      });
      $("#btn-graph-simulate")?.addEventListener("click", () => void runSimulation());
      $("#btn-graph-crawl")?.addEventListener("click", () => void runSurfaceCrawl());

      $("#graph-canvas-viewport")?.addEventListener("click", (ev) => {
        const nodeBtn = ev.target.closest("[data-graph-node]");
        if (!nodeBtn) return;
        const nid = nodeBtn.dataset.graphNode;
        st.selectedId = st.selectedId === nid ? null : nid;
        st.inspectorTab = "details";
        renderCanvas();
        renderInspector();
      });

      document.querySelectorAll("[data-graph-itab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          st.inspectorTab = btn.dataset.graphItab;
          renderInspector();
        });
      });

      $("#graph-inspector-body")?.addEventListener("click", (ev) => {
        const jump = ev.target.closest("[data-graph-jump]");
        if (jump && jump.dataset.graphJump) {
          st.selectedId = jump.dataset.graphJump;
          st.inspectorTab = "details";
          renderCanvas();
          renderInspector();
          return;
        }
        const simBtn = ev.target.closest("[data-graph-sim-role]");
        if (simBtn) {
          st.simRole = simBtn.dataset.graphSimRole;
          st.simHex = simBtn.dataset.graphSimHex || st.simHex;
          st.lens = "blast_radius";
          const roleEl = $("#graph-sim-role");
          const hexEl = $("#graph-sim-hex");
          const pickEl = $("#graph-sim-picker");
          if (roleEl) roleEl.value = st.simRole;
          if (hexEl) hexEl.value = st.simHex;
          if (pickEl && isValidHex(st.simHex)) pickEl.value = st.simHex;
          renderAll();
        }
      });

      $("#graph-inspector-body")?.addEventListener("submit", async (ev) => {
        if (ev.target.id === "form-graph-mem-query") {
          ev.preventDefault();
          const q = ($("#graph-mem-query-input")?.value || "").trim();
          if (!q) return;
          const active = getActiveBrand();
          try {
            st.memResult = await apiJson("/api/brand/memory/retrieve", {
              method: "POST",
              body: JSON.stringify({
                brand_path: active?.brand_path || null,
                brand_id: active?.brand_id || null,
                query: q,
                top_k: 6,
                hops: 1,
              }),
            });
            renderInspector();
          } catch (err) {
            toast(`Memory retrieval failed: ${err.message}`, "err");
          }
        } else if (ev.target.id === "form-graph-mem-add") {
          ev.preventDefault();
          const text = ($("#graph-mem-note-input")?.value || "").trim();
          if (!text) return;
          const active = getActiveBrand();
          try {
            await apiJson("/api/brand/memory/ingest", {
              method: "POST",
              body: JSON.stringify({
                brand_path: active?.brand_path || null,
                brand_id: active?.brand_id || null,
                episode_type: "feedback_rule",
                summary: text,
                new_rules: [text],
                entity_ids: st.selectedId ? [st.selectedId] : [],
              }),
            });
            toast("Saved rule to Local Graph Memory (SQLite FTS5).");
            await loadGraph();
            st.inspectorTab = "memory";
            renderInspector();
          } catch (err) {
            toast(`Could not save episode: ${err.message}`, "err");
          }
        }
      });
    }

    return {
      loadGraph,
      resetSelection() {
        st.selectedId = null;
        renderCanvas();
        renderInspector();
      },
    };
  }

  window.MarkedownModules = window.MarkedownModules || {};
  window.MarkedownUI = window.MarkedownUI || {};
  window.MarkedownModules.createBrandGraphController = createBrandGraphController;
  window.MarkedownUI.createBrandGraphController = createBrandGraphController;
})();
