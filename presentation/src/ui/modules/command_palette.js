/* Markedown Command Palette Module (⌘K / Ctrl+K) — fuzzy matching, grouped actions, keyboard nav & focus restoration. */

(() => {
  "use strict";

  const CMD_ICON_PATHS = {
    hub: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
    mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
    palette: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
    plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
    sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
    fileText: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    bookMarked: '<path d="M10 2v8l3-3 3 3V2"/><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>',
    network: '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
    zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
    shieldAlert: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
    shieldCheck: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    arrowUpRight: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  };

  function cmdIconSvg(name) {
    const inner = CMD_ICON_PATHS[name];
    if (!inner) return "";
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;
  }

  const CMD_NAV_DEFS = [
    {
      id: "nav-hub",
      label: "Command Hub",
      subtitle: "Overview, 6-pillar readiness ribbon, brand DNA & recent artifacts",
      iconKey: "hub",
      view: "hub",
      keywords: "home overview hub dashboard readiness",
    },
    {
      id: "nav-onboarding",
      label: "Onboard Brand",
      subtitle: "Voice-guided brand intake from web pages & PDFs (:3100)",
      iconKey: "mic",
      view: "onboarding",
      keywords: "track 1 onboard sebastian ingest website pdf extract voice",
    },
    {
      id: "nav-platform",
      label: "Brand Platform",
      subtitle: "Interactive brand kit editor, assets, memory & Copilot (:3200)",
      iconKey: "palette",
      view: "platform",
      keywords: "track 2 platform brand kit copilot dashboard",
    },
    {
      id: "nav-integrations",
      label: "Platform · Integrations",
      subtitle: "Connect Figma, Canva, Pitch, Google Slides, Notion & AI agents",
      iconKey: "plug",
      view: "platform",
      platformRoute: "/integrations",
      keywords: "integrations figma canva pitch slides notion claude mcp connectors",
    },
    {
      id: "nav-studio",
      label: "Creation Studio",
      subtitle: "8 unified LangGraph generation pipelines & HITL gates (:8000)",
      iconKey: "sparkles",
      view: "studio",
      keywords: "track 3 studio create generate pipeline",
    },
    {
      id: "nav-artifacts",
      label: "Artifacts Gallery",
      subtitle: "Browse live rendered outputs & pending human approvals",
      iconKey: "fileText",
      view: "artifacts",
      keywords: "gallery artifacts outputs approvals pending files",
    },
    {
      id: "nav-governance",
      label: "Governance & Memory",
      subtitle: "6-Lens Brand Advisor, 5-Pillar Audit, DESIGN.md & Qontext memory",
      iconKey: "bookMarked",
      view: "governance",
      keywords: "governance memory audit advisor firewall design.md qontext",
    },
    {
      id: "nav-graph",
      label: "Brand Graph",
      subtitle: "Knowledge graph explorer, token lineage, WCAG contrast edges & conflict diagnostics",
      iconKey: "network",
      view: "graph",
      keywords: "brand graph knowledge lineage provenance drift surface crawl what-if blast radius memory sqlite fts5 qontext",
    },
  ];

  const CMD_PIPELINE_DEFS = [
    {
      id: "pipe-presentation",
      label: "Slide Deck",
      subtitle: "LangGraph presentation deck with Nano Banana visuals & critic loop",
      tab: "presentation",
      focusSel: "#pres-prompt",
      keywords: "deck slides pitch presentation keynote reveal",
    },
    {
      id: "pipe-document",
      label: "Business Document",
      subtitle: "A4 commercial offer, invoice, datasheet, proposal & letterhead",
      tab: "document",
      focusSel: "#doc-focus",
      keywords: "document offer invoice proposal datasheet brochure letter pdf",
    },
    {
      id: "pipe-collateral",
      label: "Sales Collateral",
      subtitle: "Executive one-pager, competitor battlecard & customer case study",
      tab: "collateral",
      focusSel: "#coll-focus",
      keywords: "sales collateral battlecard one pager case study a4",
    },
    {
      id: "pipe-landing",
      label: "Landing Page",
      subtitle: "Responsive HTML5 campaign page with optional device hero visual",
      tab: "landing",
      focusSel: "#lp-goal",
      keywords: "landing page campaign web hero html5 conversion",
    },
    {
      id: "pipe-merch",
      label: "Merch Lookbook",
      subtitle: "Branded studio merch blanks with Hex, CMYK & Pantone specs",
      tab: "merch",
      focusSel: "#merch-theme",
      keywords: "merch lookbook apparel tote drinkware notebook packaging swag",
    },
    {
      id: "pipe-svg",
      label: "Neon SVG",
      subtitle: "Sanitized brand-locked vector diagram, illustration & logo lockup",
      tab: "svg",
      focusSel: "#svg-prompt",
      keywords: "neon svg vector diagram blueprint infographic illustration",
    },
    {
      id: "pipe-visual",
      label: "Nano Banana Edit",
      subtitle: "Visual styling, logo compositing & blank base-template editing",
      tab: "visual",
      focusSel: "#vis-prompt",
      keywords: "nano banana visual edit image photo composite logo",
    },
    {
      id: "pipe-motion",
      label: "Motion Reel",
      subtitle: "Veo 3 kinetic cover loops, 5s turntables & Genie 4 3D stages",
      tab: "motion",
      focusSel: "#motion-prompt",
      keywords: "motion reel veo genie 3d video turntable animation",
    },
  ];

  function fuzzyTokenScore(token, haystack, labelLower) {
    if (!token) return 1;
    const directIdx = labelLower.indexOf(token);
    if (directIdx === 0) return 140;
    if (directIdx > 0) {
      const prevCh = labelLower[directIdx - 1];
      const boundary = prevCh === " " || prevCh === "·" || prevCh === "-" || prevCh === "/";
      return boundary ? 120 - directIdx * 0.2 : 95 - directIdx * 0.2;
    }
    const hayIdx = haystack.indexOf(token);
    if (hayIdx >= 0) return 70 - Math.min(30, hayIdx * 0.15);

    // Ordered character subsequence match (fuzzy)
    let qi = 0;
    let consecutive = 0;
    let bonus = 0;
    for (let i = 0; i < haystack.length && qi < token.length; i += 1) {
      if (haystack[i] === token[qi]) {
        consecutive += 1;
        bonus += consecutive * 4;
        if (i === 0 || haystack[i - 1] === " " || haystack[i - 1] === "-") bonus += 6;
        qi += 1;
      } else {
        consecutive = 0;
      }
    }
    if (qi === token.length) {
      return 25 + Math.min(40, bonus);
    }
    return 0;
  }

  function fuzzyMatchScore(query, item) {
    const cleaned = String(query || "").trim().toLowerCase();
    if (!cleaned) return 1;
    const labelLower = String(item.label || "").toLowerCase();
    const haystack = `${labelLower} ${String(item.subtitle || "").toLowerCase()} ${String(item.group || "").toLowerCase()} ${String(item.keywords || "").toLowerCase()}`;
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    let total = 0;
    for (const tok of tokens) {
      const sc = fuzzyTokenScore(tok, haystack, labelLower);
      if (sc <= 0) return 0;
      total += sc;
    }
    return total;
  }

  function createCommandPalette(deps = {}) {
    const utils = deps.utils || window.MarkedownUI?.utils || {};
    const { esc, safeHex } = utils;
    const $ = (sel) => document.querySelector(sel);

    const paletteState = {
      open: false,
      query: "",
      filteredItems: [],
      activeIndex: 0,
      prevFocus: null,
    };

    function buildItems() {
      const items = [];
      const currentView = typeof deps.getView === "function" ? deps.getView() : "hub";
      const brands = typeof deps.getBrands === "function" ? deps.getBrands() || [] : [];
      const activeBrand = typeof deps.getActiveBrand === "function" ? deps.getActiveBrand() : null;
      const artifacts = typeof deps.getArtifacts === "function" ? deps.getArtifacts() || [] : [];

      // 1. Navigation Views
      for (const nav of CMD_NAV_DEFS) {
        const isCurrentNav = currentView === nav.view && !nav.platformRoute;
        items.push({
          id: nav.id,
          group: "Navigation Views",
          label: nav.label,
          subtitle: nav.subtitle,
          iconSvg: cmdIconSvg(nav.iconKey),
          badge: isCurrentNav ? "Current" : "",
          badgeCls: isCurrentNav ? "tag-accent-2" : "tag-neutral",
          keywords: nav.keywords,
          run: () => deps.navigate?.(nav.view, nav.platformRoute ? { platformRoute: nav.platformRoute } : undefined),
        });
      }

      // 2. Switch Active Brand
      const activeBrandId = activeBrand?.brand_id;
      for (const b of brands) {
        const isCurrent = b.brand_id === activeBrandId;
        items.push({
          id: `brand-${b.brand_id}`,
          group: "Switch Active Brand",
          label: b.name || b.brand_id,
          subtitle: `${b.source_label || "Brand"} · ${b.artifact_count ?? 0} artifacts${isCurrent ? " · Active" : ""}`,
          swatch: safeHex(b.colors?.primary),
          badge: `${b.completeness_pct ?? 0}%`,
          badgeCls: isCurrent ? "tag-accent-2" : "tag-neutral",
          keywords: `brand switch ${b.brand_id} ${b.source_label || ""} ${b.sector?.category || ""}`,
          run: () => {
            void deps.selectBrand?.(b.brand_path);
          },
        });
      }

      // 3. Brand Graph & Local Memory Commands
      items.push(
        {
          id: "graph-whatif-blast",
          group: "Brand Graph & Memory",
          label: "What-If Blast Radius",
          subtitle: "Simulate color token edits and preview downstream WCAG contrast flips",
          iconSvg: cmdIconSvg("zap"),
          badge: "Simulator",
          badgeCls: "tag-accent",
          keywords: "brand graph what-if blast radius simulator color token contrast wcag patch",
          run: () => {
            deps.navigate?.("graph", { graphLens: "blast_radius", focusSel: "#graph-sim-hex" });
          },
        },
        {
          id: "graph-surface-crawler",
          group: "Brand Graph & Memory",
          label: "Surface Drift Crawler",
          subtitle: "Crawl live website pages and detect rogue colors, font drift & cohesion gaps",
          iconSvg: cmdIconSvg("globe"),
          badge: "Crawler",
          badgeCls: "tag-accent-2",
          keywords: "brand graph surface drift crawler crawl website url rogue colors alignment",
          run: () => {
            deps.navigate?.("graph", { graphLens: "surface_map", focusSel: "#graph-surface-url" });
          },
        },
        {
          id: "graph-local-memory",
          group: "Brand Graph & Memory",
          label: "Local Graph Memory",
          subtitle: "Query hybrid SQLite FTS5 BM25 + 1-hop Graph-RAG memory and record episodic rules",
          iconSvg: cmdIconSvg("database"),
          badge: "SQLite FTS5",
          badgeCls: "tag-neutral",
          keywords: "brand graph local memory sqlite fts5 bm25 rag episodes rules qontext",
          run: () => {
            deps.navigate?.("graph", { graphTab: "memory", focusSel: "#graph-mem-query-input" });
          },
        },
        {
          id: "graph-conflicts-drift",
          group: "Brand Graph & Memory",
          label: "Graph Conflicts & Drift",
          subtitle: "Filter Brand Graph to active WCAG conflicts, fragile hubs & rogue tokens",
          iconSvg: cmdIconSvg("shieldAlert"),
          badge: "Diagnostics",
          badgeCls: "tag-neutral",
          keywords: "brand graph conflicts drift fragile hubs rogue tokens wcag diagnostics",
          run: () => {
            deps.navigate?.("graph", { graphLens: "conflicts" });
          },
        },
      );

      // 4. Launch Any of the 8 Pipelines
      for (const pipe of CMD_PIPELINE_DEFS) {
        items.push({
          id: pipe.id,
          group: "Launch Pipeline",
          label: pipe.label,
          subtitle: pipe.subtitle,
          iconSvg: cmdIconSvg("plus"),
          badge: "Studio",
          badgeCls: "tag-accent",
          keywords: `create generate launch pipeline ${pipe.keywords}`,
          run: () => {
            deps.navigate?.("studio");
            deps.switchStudioTab?.(pipe.tab);
            window.requestAnimationFrame(() => {
              const target = $(pipe.focusSel);
              if (target) {
                target.focus();
                if (typeof target.select === "function") target.select();
                target.scrollIntoView({ behavior: "smooth", block: "center" });
              }
            });
          },
        });
      }

      // 5. Quick Governance Actions
      items.push(
        {
          id: "gov-advisor-critique",
          group: "Quick Governance Actions",
          label: "Run Brand Advisor Critique",
          subtitle: "Launch Deep Gemini 6-lens brand alignment synthesis in Governance",
          iconSvg: cmdIconSvg("sparkles"),
          badge: "6-Lens",
          badgeCls: "tag-accent",
          keywords: "governance advisor critique gemini alignment lenses review",
          run: () => {
            deps.navigate?.("governance", { focusAdvisor: true });
            void deps.loadAdvisorReport?.(true);
          },
        },
        {
          id: "gov-five-pillar-audit",
          group: "Quick Governance Actions",
          label: "Run 5-Pillar Audit",
          subtitle: "Score completeness, WCAG contrast & DESIGN.md integrity with 1-click patches",
          iconSvg: cmdIconSvg("shieldCheck"),
          badge: "Audit",
          badgeCls: "tag-neutral",
          keywords: "governance 5 pillar audit wcag completeness design.md patches",
          run: () => {
            deps.navigate?.("governance");
            void deps.runBrandAudit?.();
            window.requestAnimationFrame(() => {
              $("#audit-hero")?.scrollIntoView({ behavior: "smooth", block: "center" });
            });
          },
        },
        {
          id: "gov-refresh-tracks",
          group: "Quick Governance Actions",
          label: "Refresh All Tracks",
          subtitle: "Sync brands, service health (:3100/:3200/:8000), artifacts & pending runs",
          iconSvg: cmdIconSvg("refresh"),
          badge: "Sync",
          badgeCls: "tag-neutral",
          keywords: "refresh reload sync all tracks status brands artifacts",
          run: () => {
            void deps.refreshAllTracks?.();
          },
        },
      );

      // 6. Recent Artifacts
      const recent = artifacts.slice(0, 12);
      for (const art of recent) {
        const score = art.decision_score ?? art.score;
        items.push({
          id: `art-${art.id || art.preview_url}`,
          group: "Recent Artifacts",
          label: art.name || "Generated Artifact",
          subtitle: `${art.type_label || art.category || "Artifact"} · ${art.brand_id || ""}${art.status ? ` · ${art.status}` : ""}`,
          iconSvg: cmdIconSvg("arrowUpRight"),
          badge: score !== undefined && score !== null ? `Score ${score}` : art.category || "",
          badgeCls: Number(score) >= 85 ? "tag-accent-2" : "tag-neutral",
          keywords: `artifact preview open recent ${art.type_label || ""} ${art.category || ""} ${art.brand_id || ""}`,
          run: () => deps.openPreviewModal?.(art),
        });
      }

      return items;
    }

    function updateActiveOption(scrollIntoView = true) {
      const listEl = $("#cmd-palette-list");
      const inputEl = $("#cmd-palette-input");
      if (!listEl) return;
      const opts = Array.from(listEl.querySelectorAll('[role="option"]'));
      if (!opts.length) {
        inputEl?.removeAttribute("aria-activedescendant");
        return;
      }
      const safeIdx = Math.max(0, Math.min(opts.length - 1, paletteState.activeIndex));
      paletteState.activeIndex = safeIdx;
      opts.forEach((opt, idx) => {
        const active = idx === safeIdx;
        opt.setAttribute("aria-selected", String(active));
        if (active) {
          inputEl?.setAttribute("aria-activedescendant", opt.id);
          if (scrollIntoView) {
            opt.scrollIntoView({ block: "nearest" });
          }
        }
      });
    }

    function renderList() {
      const listEl = $("#cmd-palette-list");
      const countEl = $("#cmd-palette-count");
      if (!listEl) return;

      const query = paletteState.query.trim();
      const allItems = buildItems();
      const scored = [];
      for (const item of allItems) {
        const sc = fuzzyMatchScore(query, item);
        if (sc > 0) scored.push({ item, score: sc });
      }

      // Group items cleanly; when searching, rank groups by their highest-scoring item
      const groupMap = new Map();
      for (const entry of scored) {
        const g = entry.item.group;
        if (!groupMap.has(g)) {
          groupMap.set(g, { name: g, bestScore: entry.score, entries: [] });
        }
        const grp = groupMap.get(g);
        grp.entries.push(entry);
        if (entry.score > grp.bestScore) grp.bestScore = entry.score;
      }

      const groups = Array.from(groupMap.values());
      if (query) {
        groups.sort((a, b) => b.bestScore - a.bestScore);
        for (const grp of groups) {
          grp.entries.sort((a, b) => b.score - a.score);
        }
      }

      const flatItems = [];
      let html = "";
      for (const grp of groups) {
        const slice =
          !query && grp.name === "Recent Artifacts" ? grp.entries.slice(0, 6) : grp.entries;
        if (!slice.length) continue;
        html += `<div class="cmd-group-label" role="presentation">${esc(grp.name)}</div>`;
        for (const { item } of slice) {
          const idx = flatItems.length;
          flatItems.push(item);
          const visualLead = item.swatch
            ? `<span class="cmd-item-swatch" style="background:${esc(item.swatch)}" aria-hidden="true"></span>`
            : `<span class="cmd-item-icon" aria-hidden="true">${item.iconSvg || esc(item.icon || "→")}</span>`;
          const badgeHtml = item.badge
            ? `<span class="tag ${esc(item.badgeCls || "tag-neutral")}">${esc(item.badge)}</span>`
            : "";
          html += `
            <button
              type="button"
              class="plain cmd-item"
              id="cmd-opt-${idx}"
              role="option"
              aria-selected="${idx === paletteState.activeIndex}"
              data-cmd-idx="${idx}"
            >
              ${visualLead}
              <div class="cmd-item-body">
                <div class="cmd-item-title ellipsis">${esc(item.label)}</div>
                ${item.subtitle ? `<div class="cmd-item-sub ellipsis">${esc(item.subtitle)}</div>` : ""}
              </div>
              <div class="cmd-item-end">${badgeHtml}</div>
            </button>`;
        }
      }

      paletteState.filteredItems = flatItems;
      if (paletteState.activeIndex >= flatItems.length) {
        paletteState.activeIndex = 0;
      }

      if (!flatItems.length) {
        listEl.innerHTML = `<div class="cmd-empty">No commands, brands, pipelines, or artifacts matched “${esc(query)}”.</div>`;
      } else {
        listEl.innerHTML = html;
      }

      if (countEl) {
        countEl.textContent = `${flatItems.length} result${flatItems.length === 1 ? "" : "s"}`;
      }
      updateActiveOption(false);
    }

    function open() {
      const modal = $("#cmd-palette-modal");
      const input = $("#cmd-palette-input");
      const trigger = $("#btn-cmd-palette");
      if (!modal || !input) return;

      paletteState.prevFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      paletteState.open = true;
      paletteState.query = "";
      paletteState.activeIndex = 0;
      input.value = "";
      modal.classList.remove("hidden");
      trigger?.setAttribute("aria-expanded", "true");
      renderList();
      window.requestAnimationFrame(() => {
        input.focus();
      });
    }

    function close(opts = {}) {
      const { restoreFocus = false } = opts;
      const modal = $("#cmd-palette-modal");
      const trigger = $("#btn-cmd-palette");
      if (!modal) return;
      paletteState.open = false;
      modal.classList.add("hidden");
      trigger?.setAttribute("aria-expanded", "false");
      if (
        restoreFocus &&
        paletteState.prevFocus &&
        typeof paletteState.prevFocus.focus === "function"
      ) {
        paletteState.prevFocus.focus();
      }
      paletteState.prevFocus = null;
    }

    function moveSelection(delta) {
      const count = paletteState.filteredItems.length;
      if (!count) return;
      paletteState.activeIndex = (paletteState.activeIndex + delta + count) % count;
      updateActiveOption(true);
    }

    function executeItem(index) {
      const item = paletteState.filteredItems[index];
      if (!item || typeof item.run !== "function") return;
      close({ restoreFocus: false });
      item.run();
    }

    function handleKeydown(ev) {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        if (paletteState.open) {
          close({ restoreFocus: true });
        } else {
          open();
        }
        return true;
      }

      if (!paletteState.open) return false;

      if (ev.key === "Escape") {
        ev.preventDefault();
        close({ restoreFocus: true });
        return true;
      }
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        moveSelection(1);
        return true;
      }
      if (ev.key === "ArrowUp") {
        ev.preventDefault();
        moveSelection(-1);
        return true;
      }
      if (ev.key === "Enter") {
        ev.preventDefault();
        executeItem(paletteState.activeIndex);
        return true;
      }
      return true;
    }

    function bindEvents() {
      $("#btn-cmd-palette")?.addEventListener("click", () => open());
      $("#cmd-palette-modal")?.addEventListener("click", (ev) => {
        if (ev.target === $("#cmd-palette-modal")) {
          close({ restoreFocus: true });
        }
      });
      $("#cmd-palette-input")?.addEventListener("input", (ev) => {
        paletteState.query = ev.target.value || "";
        paletteState.activeIndex = 0;
        renderList();
      });
      $("#cmd-palette-list")?.addEventListener("click", (ev) => {
        const opt = ev.target.closest("[data-cmd-idx]");
        if (!opt) return;
        executeItem(Number(opt.dataset.cmdIdx));
      });
    }

    return {
      fuzzyMatchScore,
      buildItems,
      renderList,
      open,
      close,
      isOpen: () => paletteState.open,
      moveSelection,
      executeItem,
      handleKeydown,
      bindEvents,
    };
  }

  window.MarkedownUI = window.MarkedownUI || {};
  window.MarkedownUI.fuzzyMatchScore = fuzzyMatchScore;
  window.MarkedownUI.createCommandPalette = createCommandPalette;
})();
