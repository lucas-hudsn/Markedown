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

  const COL_W = 252;
  const COL_GAP = 92;
  const NODE_W = 228;
  const NODE_H = 66;
  const NODE_GAP_Y = 12;
  const HEADER_H = 54;
  const PAD_X = 24;
  const PAD_Y = 20;
  const ZOOM_MIN = 0.55;
  const ZOOM_MAX = 1.4;

  // Authored 16px stroke icons, one per layer (no glyph stand-ins).
  const LAYER_ICON = {
    source:
      '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c1.8 1.7 2.6 3.7 2.6 6S9.8 12.3 8 14M8 2C6.2 3.7 5.4 5.7 5.4 8S6.2 12.3 8 14"/>',
    unit_variant: '<path d="m8 2 6 3-6 3-6-3 6-3Z"/><path d="m2 8 6 3 6-3M2 11l6 3 6-3"/>',
    token: '<path d="M8 2.2c2.6 2.9 4 5 4 6.8a4 4 0 0 1-8 0c0-1.8 1.4-3.9 4-6.8Z"/>',
    rule: '<path d="M8 2 13 4v4c0 3-2.2 5.1-5 6-2.8-.9-5-3-5-6V4l5-2Z"/><path d="m5.8 8 1.6 1.6 3-3.2"/>',
    design_system: '<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>',
    artifact: '<path d="M4 2h5l3 3v9H4V2Z"/><path d="M9 2v3h3M6 9h4M6 11.5h3"/>',
  };
  const ICON_ARROW_DOWN = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2v8M2.8 6.8 6 10l3.2-3.2"/></svg>';

  function layerIcon(key) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true">${LAYER_ICON[key] || LAYER_ICON.token}</svg>`;
  }

  function isValidHex(val) {
    return typeof val === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(val.trim());
  }

  /** Font family names only — keeps the inline specimen style attribute injection-safe. */
  function safeFontFamily(val) {
    return String(val || "").replace(/[^A-Za-z0-9 \-]/g, "").trim().slice(0, 60);
  }

  const prefersReducedMotion = () =>
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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
      // UI-only state
      introPending: false,
      layoutKey: "",
      visible: null,
      fullscreen: false,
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
      return lineageOf(st.selectedId, visible);
    }

    /** Full upstream + downstream lineage of one node within the visible graph. */
    function lineageOf(rootId, visible) {
      const set = new Set([rootId]);
      const inc = new Map();
      const out = new Map();
      for (const e of visible.edges || []) {
        if (!out.has(e.source)) out.set(e.source, []);
        out.get(e.source).push(e.target);
        if (!inc.has(e.target)) inc.set(e.target, []);
        inc.get(e.target).push(e.source);
      }
      const walk = (map) => {
        const q = [...(map.get(rootId) || [])];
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
        return { color: "#ce2e4b", dashed: edge.kind === "drifts_from" || edge.kind === "contradicts" };
      }
      if (edge.severity === "warning" || edge.kind === "drifts_from" || edge.kind === "contradicts") {
        return { color: "#ad7c00", dashed: true };
      }
      if (edge.kind === "contrast_pair") return { color: "#007d53", dashed: false };
      if (edge.kind === "governs") return { color: "#266df0", dashed: false };
      return { color: "#8f99a8", dashed: false };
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

      const conflictsN = (d.conflicts || []).length;
      const fragileN = (d.fragile_hubs || []).length;
      const layerCounts = d.layer_counts || {};
      const layerTotal = LAYER_META.reduce((acc, l) => acc + Number(layerCounts[l.key] || 0), 0) || 1;
      const layerBar = LAYER_META.map((l) => {
        const n = Number(layerCounts[l.key] || 0);
        if (!n) return "";
        return `<i class="gd-layer-seg layer-${esc(l.key)}" style="flex:${n}" title="${esc(l.short)}: ${esc(n)}"></i>`;
      }).join("");
      const layerKey = LAYER_META.filter((l) => Number(layerCounts[l.key] || 0) > 0)
        .map(
          (l) =>
            `<span class="gd-layer-key"><i class="layer-${esc(l.key)}"></i>${esc(l.short)} <b class="tnum">${esc(layerCounts[l.key])}</b></span>`,
        )
        .join("");

      kpiWrap.innerHTML = `
        <div class="gd-cohesion">
          <div class="gd-score">
            <span class="gd-num tnum ${cohCls}">${esc(coh)}</span>
            <span class="gd-of">/100 cohesion</span>
          </div>
          <div class="gd-meter" role="img" aria-label="Cohesion ${esc(coh)} of 100">
            <i class="${cohCls}" style="--w:${Math.max(0, Math.min(100, coh))}%"></i>
            <span class="gd-tick" style="left:60%"></span>
            <span class="gd-tick" style="left:80%"></span>
          </div>
          <div class="gd-layers" title="${esc(layerTotal)} nodes by layer">${layerBar}</div>
          <div class="gd-layer-keys">${layerKey}</div>
        </div>
        <div class="gd-stats">
          <button type="button" class="gd-stat" data-graph-goto="conflicts">
            <span class="gd-stat-num tnum ${conflictsN ? "tone-bad" : "tone-ok"}">${esc(conflictsN)}</span>
            <span class="gd-stat-label">Active conflicts</span>
            <span class="gd-stat-sub">${critCount ? `${esc(critCount)} critical` : "None critical"}</span>
          </button>
          <button type="button" class="gd-stat" data-graph-goto="conflicts">
            <span class="gd-stat-num tnum ${fragileN ? "tone-warn" : "tone-ok"}">${esc(fragileN)}</span>
            <span class="gd-stat-label">Fragile hubs</span>
            <span class="gd-stat-sub">Unconfirmed, high fan-out</span>
          </button>
          <button type="button" class="gd-stat" data-graph-goto="conflicts">
            <span class="gd-stat-num tnum">${esc((d.rogues || []).length)}<span class="gd-stat-slash">/</span>${esc((d.orphans || []).length)}</span>
            <span class="gd-stat-label">Rogues / orphans</span>
            <span class="gd-stat-sub">Unmapped / unused tokens</span>
          </button>
          <button type="button" class="gd-stat" data-graph-goto="memory">
            <span class="gd-stat-num tnum">${esc(epCount)}</span>
            <span class="gd-stat-label">Memory episodes</span>
            <span class="gd-stat-sub">Local store, no API key</span>
          </button>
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

    function edgePath(from, to) {
      const sameCol = Math.abs(from.x - to.x) < 10;
      const x1 = from.x + NODE_W;
      const y1 = from.y + NODE_H / 2;
      const x2 = sameCol ? to.x + NODE_W : to.x;
      const y2 = to.y + NODE_H / 2;
      return sameCol
        ? `M ${x1} ${y1} C ${x1 + 44} ${y1}, ${x2 + 44} ${y2}, ${x2} ${y2}`
        : `M ${x1} ${y1} C ${x1 + (x2 - x1) * 0.5} ${y1}, ${x2 - (x2 - x1) * 0.5} ${y2}, ${x2} ${y2}`;
    }

    function nodeLead(n) {
      if (isValidHex(n.value)) {
        return `<span class="gn-lead gn-lead-swatch" style="--sw:${safeHex(n.value)}"></span>`;
      }
      const fam = /font/.test(String(n.kind || "")) ? safeFontFamily(n.value) : "";
      if (fam) {
        return `<span class="gn-lead gn-lead-type" style="font-family:'${fam}', var(--font-sans)">Aa</span>`;
      }
      return `<span class="gn-lead gn-lead-icon layer-${esc(n.layer)}">${layerIcon(n.layer)}</span>`;
    }

    function renderCanvas() {
      const host = $("#graph-canvas-viewport");
      const meta = $("#graph-canvas-meta");
      if (!host) return;
      if (!st.snapshot) {
        st.layoutKey = "";
        host.innerHTML = `<div class="graph-empty"><span class="graph-empty-pulse" aria-hidden="true"></span><strong>Compiling Brand Knowledge Graph…</strong></div>`;
        return;
      }

      const visible = getVisibleGraph();
      st.visible = visible;
      const nodes = visible.nodes || [];
      const edges = visible.edges || [];

      if (meta) {
        const selectedNode = (st.snapshot.nodes || []).find((n) => n.id === st.selectedId);
        meta.innerHTML = `<b class="tnum">${esc(nodes.length)}</b> nodes <span class="gc-sep"></span> <b class="tnum">${esc(edges.length)}</b> edges${
          selectedNode
            ? ` <span class="gc-sep"></span> Tracing <b class="gc-focus">${esc(selectedNode.label)}</b>`
            : ` <span class="gc-sep"></span> <span class="gc-hint">Click a node to trace its lineage</span>`
        }`;
      }
      $("#btn-graph-clear-focus")?.classList.toggle("hidden", !st.selectedId);

      if (nodes.length === 0) {
        st.layoutKey = "";
        host.innerHTML = `
          <div class="graph-empty">
            <strong>${st.lens === "conflicts" ? "No active conflicts" : "No nodes match this filter"}</strong>
            <div class="muted small-copy">${
              st.lens === "conflicts"
                ? "Every token, rule and surface in this graph agrees. Switch to Lineage to explore the full graph."
                : "Switch lenses or clear the search filter to see the full Brand Graph."
            }</div>
          </div>
        `;
        return;
      }

      // Selection/hover changes keep the same layout: update classes in place so transitions can play.
      const layoutKey = [
        st.snapshot.graph_hash || st.snapshot.generated_at || "",
        st.lens,
        st.search,
        st.zoom,
        nodes.length,
        edges.length,
      ].join("|");
      if (layoutKey === st.layoutKey && host.querySelector(".graph-stage-inner")) {
        applyHighlight();
        return;
      }
      st.layoutKey = layoutKey;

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
          pos.set(n.id, { x, y: PAD_Y + HEADER_H + rIdx * (NODE_H + NODE_GAP_Y), c: cIdx, r: rIdx });
        });
      });

      const width = PAD_X * 2 + cols.length * COL_W + Math.max(0, cols.length - 1) * COL_GAP;
      const height = Math.max(460, PAD_Y * 2 + HEADER_H + maxRows * (NODE_H + NODE_GAP_Y) + 20);

      const lanesHtml = cols
        .map((col, cIdx) => {
          const colX = PAD_X + cIdx * (COL_W + COL_GAP);
          return `
            <div class="graph-lane layer-${esc(col.key)}" style="left:${colX}px;top:${PAD_Y}px;width:${COL_W}px;height:${height - PAD_Y * 2}px;--c:${cIdx}">
              <div class="graph-lane-head">
                <span class="graph-lane-icon">${layerIcon(col.key)}</span>
                <span class="graph-lane-name">${esc(col.label)}</span>
                <span class="graph-lane-count tnum">${esc(countsByCol.get(col.key) || 0)}</span>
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
          const d = edgePath(from, to);
          const style = edgeStyle(e);
          const sev = e.severity === "critical" ? "critical" : e.severity === "warning" ? "warning" : "normal";
          return `<g class="ge${style.dashed ? " is-dashed" : ""}" data-s="${esc(e.source)}" data-t="${esc(e.target)}" data-sev="${sev}" style="--ec:${style.color};--c:${from.c}">
              <path class="ge-line" d="${d}"${style.dashed ? "" : ' pathLength="1"'} />
              <path class="ge-flow" d="${d}" />
            </g>`;
        })
        .join("");

      const nodesHtml = nodes
        .map((n) => {
          const p = pos.get(n.id);
          if (!p) return "";
          const isHexVal = isValidHex(n.value);
          const sevCls = `sev-${n.severity || "healthy"}`;
          const badge =
            n.blast_radius > 0
              ? `<span class="gn-badge ${sevCls}" title="${esc(n.blast_radius)} downstream dependents">${ICON_ARROW_DOWN}<span class="tnum">${esc(n.blast_radius)}</span></span>`
              : n.status
                ? `<span class="gn-status">${esc(String(n.status).replace(/_/g, " "))}</span>`
                : "";
          return `
            <button
              type="button"
              class="graph-node gn layer-${esc(n.layer)} ${sevCls}"
              data-graph-node="${esc(n.id)}"
              aria-pressed="false"
              aria-label="${esc(n.label)}${n.value ? `, ${esc(n.value)}` : ""}"
              style="left:${p.x}px;top:${p.y}px;width:${NODE_W}px;height:${NODE_H}px;--c:${p.c};--r:${Math.min(p.r, 14)}"
            >
              <span class="gn-port gn-port-in" aria-hidden="true"></span>
              <span class="gn-port gn-port-out" aria-hidden="true"></span>
              ${nodeLead(n)}
              <span class="gn-body">
                <span class="gn-label ellipsis">${esc(n.label)}</span>
                <span class="gn-val ellipsis${isHexVal ? " mono" : ""}">${esc(n.value || String(n.kind || "").replace(/_/g, " "))}</span>
              </span>
              ${badge}
            </button>
          `;
        })
        .join("");

      const intro = st.introPending && !prefersReducedMotion();
      st.introPending = false;

      host.innerHTML = `
        <div class="graph-stage-outer" style="width:${Math.round(width * st.zoom)}px;height:${Math.round(height * st.zoom)}px;">
          <div class="graph-stage-inner${intro ? " is-intro" : ""}" style="width:${width}px;height:${height}px;transform:scale(${st.zoom});">
            ${lanesHtml}
            <svg class="graph-svg" width="${width}" height="${height}" aria-hidden="true">${pathsHtml}</svg>
            ${nodesHtml}
          </div>
        </div>
      `;
      if (intro) {
        const stage = host.querySelector(".graph-stage-inner");
        window.setTimeout(() => stage?.classList.remove("is-intro"), 1800);
      }
      applyHighlight();
    }

    /** Toggle focus/lineage classes on the existing stage. `previewId` shows a hover lineage without selecting. */
    function applyHighlight(previewId = null) {
      const host = $("#graph-canvas-viewport");
      const stage = host?.querySelector(".graph-stage-inner");
      if (!stage || !st.visible) return;

      const selected = computeHighlightSet(st.visible);
      const preview = !selected && previewId ? lineageOf(previewId, st.visible) : null;
      const highlighted = selected || preview;
      const anchorId = st.selectedId || previewId;

      stage.classList.toggle("has-focus", Boolean(selected));
      stage.classList.toggle("has-preview", Boolean(preview));

      stage.querySelectorAll("[data-graph-node]").forEach((el) => {
        const id = el.dataset.graphNode;
        const inSet = Boolean(highlighted && highlighted.has(id));
        el.classList.toggle("is-selected", st.selectedId === id);
        el.classList.toggle("is-anchor", anchorId === id);
        el.classList.toggle("is-lineage", inSet);
        el.classList.toggle("is-dimmed", Boolean(highlighted && !inSet));
        el.setAttribute("aria-pressed", String(st.selectedId === id));
      });

      stage.querySelectorAll("g.ge").forEach((g) => {
        const s = g.dataset.s;
        const t = g.dataset.t;
        const isHigh = !highlighted || (highlighted.has(s) && highlighted.has(t));
        const isDirect = Boolean(anchorId) && (anchorId === s || anchorId === t);
        g.classList.toggle("is-dim", !isHigh);
        g.classList.toggle("is-lineage", Boolean(highlighted) && isHigh);
        g.classList.toggle("is-direct", isDirect && isHigh);
      });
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

        const layerMeta = LAYER_META.find((l) => l.key === sel.layer);
        const fam = /font/.test(String(sel.kind || "")) ? safeFontFamily(sel.value) : "";
        body.innerHTML = `
          ${
            isHexVal
              ? `<div class="gi-swatch" style="--sw:${safeHex(sel.value)}"><span class="mono">${esc(sel.value)}</span></div>`
              : fam
                ? `<div class="gi-specimen" style="font-family:'${fam}', var(--font-sans)">Aa Bb 123<span>${esc(sel.value)}</span></div>`
                : ""
          }
          <div class="graph-insp-head">
            <span class="gn-lead gn-lead-icon layer-${esc(sel.layer)}">${layerIcon(sel.layer)}</span>
            <div class="gi-titles">
              <div class="graph-insp-title">${esc(sel.label)}</div>
              <div class="gi-meta">${esc(layerMeta?.short || sel.layer)} · ${esc(String(sel.kind || "").replace(/_/g, " "))}</div>
            </div>
            <span class="graph-sev-pill sev-${esc(sel.severity || "healthy")}">${esc(String(sel.status || "").replace(/_/g, " "))}</span>
          </div>
          ${
            sel.value && !isHexVal && !fam
              ? `<div class="graph-insp-val">${esc(sel.value)}</div>`
              : ""
          }
          <div class="graph-mini-stats">
            <div><b class="tnum">${esc(sel.in_degree || 0)}</b><span>Inbound</span></div>
            <div><b class="tnum">${esc(sel.out_degree || 0)}</b><span>Outbound</span></div>
            <div><b class="tnum ${sel.blast_radius > 0 ? `tone-sev-${esc(sel.severity || "healthy")}` : ""}">${esc(sel.blast_radius || 0)}</b><span>Blast radius</span></div>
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
                        `<button type="button" class="graph-edge-jump" data-graph-jump="${esc(e.target)}"><b>${esc(nodeMap.get(e.target)?.label || e.target)}</b><span class="muted">${esc(e.kind.replace(/_/g, " "))}${e.label ? ` · ${esc(e.label)}` : ""}</span></button>`,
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
        st.introPending = true;
        st.layoutKey = "";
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

    function graphViewVisible() {
      const view = $("#view-graph");
      return Boolean(view && !view.classList.contains("hidden") && document.visibilityState === "visible");
    }

    /**
     * Quietly re-fetch the graph (no memory episode) and swap it in only when its hash changed —
     * this is how edits made from the Copilot chat tools show up here. Changed nodes pulse once.
     */
    async function refreshIfChanged() {
      if (!st.snapshot || st.loading || !graphViewVisible()) return;
      const active = getActiveBrand();
      const params = new URLSearchParams({ lens: "all", include_clickhouse: "true", persist: "false" });
      if (active?.brand_path) params.set("brand_path", active.brand_path);
      else if (active?.brand_id) params.set("brand_id", active.brand_id);
      let snap;
      try {
        snap = await apiJson(`/api/brand/graph?${params.toString()}`);
      } catch {
        return;
      }
      if (!snap || !snap.graph_hash || snap.graph_hash === st.snapshot.graph_hash) return;

      const before = new Map((st.snapshot.nodes || []).map((n) => [n.id, `${n.value}|${n.status}|${n.severity}`]));
      const changed = (snap.nodes || [])
        .filter((n) => before.get(n.id) !== `${n.value}|${n.status}|${n.severity}`)
        .map((n) => n.id);
      st.snapshot = snap;
      if (st.selectedId && !(snap.nodes || []).some((n) => n.id === st.selectedId)) st.selectedId = null;
      st.layoutKey = "";
      renderAll();
      if (changed.length && !prefersReducedMotion()) {
        const changedSet = new Set(changed);
        document.querySelectorAll("#graph-canvas-viewport [data-graph-node]").forEach((el) => {
          if (changedSet.has(el.dataset.graphNode)) el.classList.add("is-updated");
        });
      }
      toast(`Brand Graph updated · ${changed.length} node${changed.length === 1 ? "" : "s"} changed`);
    }

    function setZoom(next, anchor) {
      const host = $("#graph-canvas-viewport");
      const prev = st.zoom;
      st.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(next.toFixed(2))));
      if (st.zoom === prev) return;
      // Keep the point under the cursor (or the viewport centre) fixed while zooming.
      const ax = anchor ? anchor.x : host ? host.clientWidth / 2 : 0;
      const ay = anchor ? anchor.y : host ? host.clientHeight / 2 : 0;
      const sx = host ? (host.scrollLeft + ax) / prev : 0;
      const sy = host ? (host.scrollTop + ay) / prev : 0;
      renderLensControls();
      renderCanvas();
      if (host) {
        host.scrollLeft = sx * st.zoom - ax;
        host.scrollTop = sy * st.zoom - ay;
      }
    }

    function setFullscreen(on) {
      st.fullscreen = on;
      const card = document.querySelector(".graph-canvas-card");
      card?.classList.toggle("is-full", on);
      document.body.classList.toggle("graph-fullscreen-open", on);
      const btn = $("#btn-graph-fullscreen");
      if (btn) {
        btn.setAttribute("aria-pressed", String(on));
        btn.title = on ? "Exit full screen (Esc)" : "Full screen";
      }
    }

    function bindCanvasInteractions() {
      const host = $("#graph-canvas-viewport");
      if (!host) return;

      // Hover previews a node's lineage without committing a selection.
      let hoverId = null;
      host.addEventListener("pointerover", (ev) => {
        const el = ev.target.closest("[data-graph-node]");
        const id = el ? el.dataset.graphNode : null;
        if (id === hoverId) return;
        hoverId = id;
        if (!st.selectedId && !(st.lens === "blast_radius" && st.simResult)) applyHighlight(id);
      });
      host.addEventListener("pointerleave", () => {
        hoverId = null;
        applyHighlight();
      });

      // Drag empty canvas to pan.
      let drag = null;
      host.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0 || ev.target.closest("[data-graph-node]")) return;
        drag = { x: ev.clientX, y: ev.clientY, l: host.scrollLeft, t: host.scrollTop, moved: false, id: ev.pointerId };
      });
      host.addEventListener("pointermove", (ev) => {
        if (!drag) return;
        const dx = ev.clientX - drag.x;
        const dy = ev.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) > 4) {
          drag.moved = true;
          host.classList.add("is-panning");
          host.setPointerCapture?.(drag.id);
        }
        if (drag.moved) {
          host.scrollLeft = drag.l - dx;
          host.scrollTop = drag.t - dy;
        }
      });
      const endDrag = () => {
        if (!drag) return;
        host.classList.remove("is-panning");
        drag = null;
      };
      host.addEventListener("pointerup", endDrag);
      host.addEventListener("pointercancel", endDrag);

      // Pinch / ctrl+wheel zooms around the cursor.
      host.addEventListener(
        "wheel",
        (ev) => {
          if (!ev.ctrlKey && !ev.metaKey) return;
          ev.preventDefault();
          const rect = host.getBoundingClientRect();
          setZoom(st.zoom * Math.exp(-ev.deltaY * 0.0025), { x: ev.clientX - rect.left, y: ev.clientY - rect.top });
        },
        { passive: false },
      );

      host.addEventListener("animationend", (ev) => {
        if (ev.animationName === "gn-updated") ev.target.classList.remove("is-updated");
      });
    }

    function bindOnce() {
      if (st.bound) return;
      st.bound = true;

      bindCanvasInteractions();

      $("#graph-kpis")?.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-graph-goto]");
        if (!btn) return;
        if (btn.dataset.graphGoto === "memory") {
          st.inspectorTab = "memory";
          renderInspector();
          return;
        }
        st.lens = btn.dataset.graphGoto;
        st.selectedId = null;
        st.inspectorTab = "details";
        renderAll();
      });

      $("#btn-graph-fullscreen")?.addEventListener("click", () => setFullscreen(!st.fullscreen));
      document.addEventListener("keydown", (ev) => {
        if (ev.key !== "Escape" || !graphViewVisible()) return;
        if (st.fullscreen) setFullscreen(false);
        else if (st.selectedId) {
          st.selectedId = null;
          renderCanvas();
          renderInspector();
        }
      });

      window.addEventListener("focus", () => void refreshIfChanged());
      document.addEventListener("visibilitychange", () => void refreshIfChanged());
      window.setInterval(() => void refreshIfChanged(), 20000);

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

      $("#btn-graph-zoom-out")?.addEventListener("click", () => setZoom(st.zoom - 0.1));
      $("#btn-graph-zoom-reset")?.addEventListener("click", () => setZoom(0.92));
      $("#btn-graph-zoom-in")?.addEventListener("click", () => setZoom(st.zoom + 0.1));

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

    /**
     * Select one node as if it were clicked: by id, else by the best text match ("accent orange", "#ff480b").
     * Used when Copilot is asked to show something. Waits for a graph load in flight; switches to `lens` when it
     * is given and still shows the node, else to Lineage; clears the search filter; scrolls it into view and pulses it.
     */
    async function focusNode({ nodeId = "", query = "", lens = "" } = {}) {
      for (let i = 0; i < 100 && st.loading; i++) await new Promise((r) => setTimeout(r, 100));
      if (!st.snapshot) await loadGraph();
      const nodes = st.snapshot?.nodes || [];
      let node = nodeId ? nodes.find((n) => n.id === nodeId) : null;
      if (!node && query) {
        const q = String(query).trim().toLowerCase();
        const words = q.split(/[^a-z0-9#]+/).filter((w) => w.length > 1);
        const score = (n) => {
          const id = String(n.id).toLowerCase();
          const label = String(n.label || "").toLowerCase();
          const value = String(n.value || "").toLowerCase();
          if (id === q) return 1000;
          if (value && value === q) return 900;
          if (label === q) return 800;
          let s = label.includes(q) ? 300 - Math.min(label.length, 200) : 0;
          if (value.includes(q)) s += 200;
          for (const w of words) s += (label.includes(w) ? 40 : 0) + (value.includes(w) ? 25 : 0) + (id.includes(w) ? 20 : 0);
          return s;
        };
        node = nodes.map((n) => [n, score(n)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      }
      if (!node) {
        toast(`Couldn't find "${query || nodeId}" in the Brand Graph.`, "err");
        return null;
      }
      st.search = "";
      const searchInput = document.querySelector("#graph-search-input");
      if (searchInput) searchInput.value = "";
      if (lens && LENS_TABS.some((t) => t.key === lens)) st.lens = lens;
      if (!(getVisibleGraph().nodes || []).some((n) => n.id === node.id)) st.lens = "lineage";
      st.selectedId = node.id;
      st.inspectorTab = "details";
      renderAll();
      const el = document.querySelector(`#graph-canvas-viewport [data-graph-node="${CSS.escape(node.id)}"]`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
        el.classList.remove("gn-pulse");
        void el.offsetWidth; // restart the animation
        el.classList.add("gn-pulse");
        setTimeout(() => el.classList.remove("gn-pulse"), 2600);
      }
      return node;
    }

    return {
      loadGraph,
      focusNode,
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
