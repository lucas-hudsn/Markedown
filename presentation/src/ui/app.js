/* Markedown Unified App Controller — connects Onboarding (:3100), Platform (:3200), and Unified Agentic Workflows (:8000). */

(() => {
  "use strict";

  const PAGE_TITLES = {
    hub: "Command Hub",
    onboarding: "1 · Onboard Brand",
    platform: "2 · Brand Platform",
    studio: "3 · Creation Studio",
    artifacts: "4 · Artifacts Gallery",
    governance: "5 · Governance & Memory",
    graph: "6 · Brand Graph",
  };

  const MERCH_ITEM_TYPES = [
    ["apparel", "Apparel"],
    ["tote_bag", "Canvas Tote"],
    ["drinkware", "Drinkware"],
    ["notebook_stationery", "Linen Notebook"],
    ["packaging_box", "Mailer Box"],
    ["event_signage", "Event Signage"],
    ["sticker_lanyard", "Lanyard & Stickers"],
  ];

  const QUICK_DOC_FALLBACK_MAP = {
    "saas-agreement": "quality-plan",
    agreement: "quality-plan",
    contract: "quality-plan",
    "service-agreement": "quality-plan",
    waybill: "delivery-note",
    "packing-list": "delivery-note",
    "bill-of-lading": "delivery-note",
    "tariff-sheet": "datasheet",
    "rate-card": "datasheet",
    "technical-drawing": "datasheet",
    "spec-sheet": "product-sheet",
    "order-confirmation": "order-form",
    "purchase-order": "order-form",
    quote: "offer",
    "product-catalogue": "brochure",
    catalogue: "brochure",
    catalog: "brochure",
    "company-profile": "brochure",
    letter: "business-letter",
    proposal: "sales-proposal",
    report: "one-pager",
    "case-study": "one-pager",
    "pitch-deck": "one-pager",
    presentation: "one-pager",
  };

  const READINESS_PILLARS = [
    ["core_identity", "Core Identity"],
    ["target_market_icp", "Target Market & ICP"],
    ["visual_accessibility", "Visual & WCAG"],
    ["typography_hierarchy", "Typography & Scale"],
    ["voice_messaging_proofs", "Voice & Proofs"],
    ["guardrails_constraints", "Guardrails & Avoids"],
  ];

  const ui = window.MarkedownUI || {};
  const modules = window.MarkedownModules || ui;
  const utils = ui.utils || {};
  const {
    esc,
    safeUrl,
    safeHex,
    apiJson,
    toast,
    fmtTime,
    copyTextToClipboard,
  } = utils;
  const fmtDate = utils.fmtDate || fmtTime;

  const STATUS_POLL_INTERVAL_MS = 12000;
  let statusRefreshPromise = null;
  let statusPollTimer = null;

  const state = {
    view: "hub",
    brands: [],
    activeBrand: null,
    status: null,
    statusRefreshInFlight: false,
    platformRoute: "/overview",
    onboardingLoaded: false,
    platformLoaded: false,
    baseTemplates: [],
    selectedMerchItems: new Set([
      "apparel",
      "tote_bag",
      "drinkware",
      "notebook_stationery",
      "packaging_box",
    ]),
    merchBaseOverrides: {},
    designMdText: "",
    designMdBrandPath: "",
    embedRefreshInFlight: false,
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function scoreColor(score) {
    const n = Number(score) || 0;
    if (n >= 90) return "var(--color-accent-2)";
    if (n >= 80) return "var(--color-neutral-600)";
    return "var(--color-accent)";
  }

  function resolveQuickDocType(docId, availableOptions) {
    const allowed = new Set(availableOptions || []);
    const norm = String(docId || "")
      .trim()
      .toLowerCase()
      .replace(/[_\s]+/g, "-");
    if (allowed.has(norm)) return { docType: norm, mapped: false };
    const direct = QUICK_DOC_FALLBACK_MAP[norm];
    if (direct && allowed.has(direct)) return { docType: direct, mapped: true };

    const heuristicRules = [
      [/invoice|receipt|billing/, "invoice"],
      [/freight|shipping|cargo|logistics/, "freight-quote"],
      [/waybill|delivery|packing|lieferschein|dispatch/, "delivery-note"],
      [/agreement|contract|quality|compliance|terms|sla|policy/, "quality-plan"],
      [/order|confirmation|purchase/, "order-form"],
      [/tariff|datasheet|spec|technical|drawing/, "datasheet"],
      [/product/, "product-sheet"],
      [/proposal/, "sales-proposal"],
      [/brochure|catalogue|catalog|overview|profile/, "brochure"],
      [/letter|correspondence|memo/, "business-letter"],
      [/signature|email/, "email-signature"],
      [/one-pager|brief|summary|case-study|report|deck|presentation/, "one-pager"],
    ];
    for (const [pattern, candidate] of heuristicRules) {
      if (pattern.test(norm) && allowed.has(candidate)) {
        return { docType: candidate, mapped: true };
      }
    }
    return {
      docType: allowed.has("offer") ? "offer" : availableOptions?.[0] || "offer",
      mapped: true,
    };
  }

  /* ---------- Modular Controllers ---------- */

  const advisor = ui.createAdvisorController({
    getActiveBrand: () => state.activeBrand,
    getCurrentView: () => state.view,
    scoreColor,
    loadBrands,
    refreshDesignMd,
    loadGovernanceData,
    utils,
  });
  const brandGraph = modules.createBrandGraphController({ getActiveBrand: () => state.activeBrand, utils });

  const studio = modules.createWorkflowStudioController({
    runsEndpoint: "/api/workflows/runs",
    animateMerchButtonId: "btn-animate-merch-reel",
    getActiveBrand: () => state.activeBrand,
    getBaseTemplates: () => state.baseTemplates,
    getArtifacts: () => gallery.getArtifacts(),
    getSelectedMerchItems: () => state.selectedMerchItems,
    getMerchBaseOverrides: () => state.merchBaseOverrides,
    getStatusPendingCount: () => state.status?.counts?.pending_approvals || 0,
    scoreColor,
    navigate,
    loadArtifacts: () => gallery.loadArtifacts(),
    loadStatus,
    copyActiveDesignMd,
    onPendingRunsUpdated: () => {
      gallery.render();
    },
    onWorkflowRunsUpdated: () => {
      gallery.render();
    },
    utils,
  });

  const gallery = modules.createGalleryController({
    getActiveBrand: () => state.activeBrand,
    getPendingRuns: () => studio.getPendingRuns(),
    getWorkflowRuns: () => studio.getWorkflowRuns(),
    getPipelineLabel: (pt) => studio.getPipelineLabel(pt),
    extractRunTitle: (run) => studio.extractRunTitle(run),
    extractRunPreviewUrl: (run) => studio.extractRunPreviewUrl(run),
    statusTagClass: studio.statusTagClass,
    humanRunStatusLabel: studio.humanRunStatusLabel,
    scoreColor,
    loadPendingRuns: () => studio.loadPendingRuns(),
    openPreviewModal: (art) => studio.openPreviewModal(art),
    onArtifactsLoaded: () => {
      studio.renderMotionSourcePicker();
    },
    utils,
  });

  const commandPalette = ui.createCommandPalette({
    getView: () => state.view,
    getBrands: () => state.brands,
    getActiveBrand: () => state.activeBrand,
    getArtifacts: () => gallery.getArtifacts(),
    navigate,
    selectBrand,
    switchStudioTab: (tab) => studio.switchStudioTab(tab),
    loadAdvisorReport: (useLlm) => advisor.loadAdvisorReport(useLlm),
    runBrandAudit,
    refreshAllTracks,
    openPreviewModal: (art) => studio.openPreviewModal(art),
    utils,
  });

  /* ---------- Navigation ---------- */

  state.copilotOpen = true; // open on every page load; the top-bar toggle hides it until the next load

  function navigate(viewName, extra = {}) {
    if (!PAGE_TITLES[viewName]) viewName = "hub";
    state.view = viewName;

    $$(".view").forEach((el) => el.classList.add("hidden"));
    const target = $(`#view-${viewName}`);
    if (target) target.classList.remove("hidden");

    $$(".nav-item").forEach((btn) => {
      btn.dataset.active = String(btn.dataset.nav === viewName);
    });
    $("#crumb-page").textContent = PAGE_TITLES[viewName];

    if (viewName === "hub") {
      if (!advisor.getReport() && state.activeBrand && !advisor.isLoading()) {
        void advisor.loadAdvisorReport(false);
      }
    } else if (viewName === "onboarding") {
      ensureOnboardingFrame();
    } else if (viewName === "platform") {
      if (extra.platformRoute) {
        navigatePlatformFrameRoute(extra.platformRoute);
      } else {
        ensurePlatformFrame(false);
      }
    } else if (viewName === "studio") {
      void Promise.all([studio.loadPendingRuns(), studio.loadWorkflowRuns()]);
      if (!state.baseTemplates.length) void loadBaseTemplates();
    } else if (viewName === "artifacts") {
      if (extra.category) {
        gallery.setCategory(extra.category);
      }
      void Promise.all([studio.loadPendingRuns(), studio.loadWorkflowRuns(), gallery.loadArtifacts()]);
    } else if (viewName === "governance") {
      void loadGovernanceData();
      if (extra.focusAdvisor) {
        window.requestAnimationFrame(() => {
          $("#gov-advisor-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    } else if (viewName === "graph") {
      void brandGraph.loadGraph();
    }
    renderCopilot();
  }

  /* ---------- Copilot: the platform's chat beside every page ---------- */

  const COPILOT_ROUTES = {
    Overview: "/overview",
    "Brand kit": "/brand-kit",
    "Design systems": "/design-systems",
    Artifacts: "/artifacts",
    Assets: "/assets",
    Memory: "/memory",
    Integrations: "/integrations",
    Brands: "/brands",
  };

  function copilotUrl() {
    const base = String(state.status?.services?.platform?.url || "http://localhost:3200").replace(/\/+$/, "");
    const brandId = state.activeBrand?.brand_id || "";
    return `${base}/copilot?embed=1${brandId ? `&brand=${encodeURIComponent(brandId)}` : ""}`;
  }

  function renderCopilot() {
    const panel = $("#hub-copilot");
    const toggle = $("#btn-copilot-toggle");
    const frame = $("#frame-copilot");
    if (!panel || !toggle || !frame) return;
    // On the Brand Platform page the embedded platform has its own Copilot and toggle.
    const onPlatform = state.view === "platform";
    const online = Boolean(state.status?.services?.platform?.online);
    toggle.classList.toggle("hidden", onPlatform);
    toggle.setAttribute("aria-pressed", String(state.copilotOpen));
    const show = state.copilotOpen && !onPlatform && online;
    panel.classList.toggle("hidden", !show);
    if (show && !frame.getAttribute("src")) frame.src = copilotUrl();
  }

  /* ---------- Cross-Track Embeds & PostMessage Bridge ---------- */

  function getAllowedEmbedOrigins() {
    const origins = new Set([
      "http://localhost:3100",
      "http://127.0.0.1:3100",
      "http://localhost:3200",
      "http://127.0.0.1:3200",
    ]);
    for (const raw of [
      state.status?.services?.onboarding?.url,
      state.status?.services?.platform?.url,
    ]) {
      if (!raw) continue;
      try {
        origins.add(new URL(raw).origin);
      } catch {
        // Ignore invalid URL
      }
    }
    return origins;
  }

  function getPlatformOrigin() {
    const rawUrl = state.status?.services?.platform?.url || "http://localhost:3200";
    try {
      return new URL(rawUrl).origin;
    } catch {
      return "http://localhost:3200";
    }
  }

  function buildOnboardingEmbedUrl(baseUrl) {
    const clean = String(baseUrl || "http://localhost:3100").replace(/\/+$/, "");
    const sep = clean.includes("?") ? "&" : "?";
    return `${clean}${sep}embed=1`;
  }

  function buildPlatformEmbedUrl(baseUrl, route, brandId) {
    const cleanBase = String(baseUrl || "http://localhost:3200").replace(/\/+$/, "");
    const cleanRoute = route || "/overview";
    const [pathPart, existingQuery] = cleanRoute.split("?", 2);
    const qs = new URLSearchParams(existingQuery || "");
    qs.set("embed", "1");
    if (brandId) {
      qs.set("brand", brandId);
    }
    return `${cleanBase}${pathPart}?${qs.toString()}`;
  }

  function buildPlatformStandaloneUrl(baseUrl, route, brandId) {
    const cleanBase = String(baseUrl || "http://localhost:3200").replace(/\/+$/, "");
    const cleanRoute = route || "/overview";
    if (!brandId) return `${cleanBase}${cleanRoute}`;
    const [pathPart, existingQuery] = cleanRoute.split("?", 2);
    const qs = new URLSearchParams(existingQuery || "");
    qs.set("brand", brandId);
    return `${cleanBase}${pathPart}?${qs.toString()}`;
  }

  function notifyPlatformBrandChange(brandId) {
    if (!brandId) return;
    const copilotFrame = $("#frame-copilot");
    if (copilotFrame?.getAttribute("src") && copilotFrame.contentWindow) {
      try {
        copilotFrame.contentWindow.postMessage({ type: "markedown:select-brand", brandId }, getPlatformOrigin());
      } catch {
        // the chat frame is still loading
      }
    }
    const baseUrl = state.status?.services?.platform?.url || "http://localhost:3200";
    const openLink = $("#link-open-platform");
    if (openLink) {
      openLink.href = buildPlatformStandaloneUrl(baseUrl, state.platformRoute, brandId);
    }
    const frame = $("#frame-platform");
    if (frame && state.platformLoaded && frame.contentWindow) {
      try {
        frame.contentWindow.postMessage(
          { type: "markedown:select-brand", brandId },
          getPlatformOrigin(),
        );
      } catch {
        // Ignore cross-origin postMessage failure if iframe is not ready yet
      }
    }
  }

  function ensureOnboardingFrame(forceReload = false) {
    const svc = state.status?.services?.onboarding;
    const baseUrl = svc?.url || "http://localhost:3100";
    const online = Boolean(svc?.online);
    const frame = $("#frame-onboarding");
    const cover = $("#offline-onboarding");
    const openObLink = $("#link-open-onboarding");
    if (openObLink) openObLink.href = baseUrl;

    if (!online) {
      cover.classList.remove("hidden");
      return;
    }
    cover.classList.add("hidden");
    if (!state.onboardingLoaded || forceReload) {
      frame.src = buildOnboardingEmbedUrl(baseUrl);
      state.onboardingLoaded = true;
    }
  }

  function ensurePlatformFrame(forceReload = false) {
    const svc = state.status?.services?.platform;
    const baseUrl = svc?.url || "http://localhost:3200";
    const online = Boolean(svc?.online);
    const frame = $("#frame-platform");
    const cover = $("#offline-platform");
    const brandId = state.activeBrand?.brand_id || "";
    const openPlLink = $("#link-open-platform");
    if (openPlLink) openPlLink.href = buildPlatformStandaloneUrl(baseUrl, state.platformRoute, brandId);

    $$("#platform-route-tabs .seg-opt").forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.dataset.platformPath === state.platformRoute));
    });

    if (!online) {
      cover.classList.remove("hidden");
      return;
    }
    cover.classList.add("hidden");
    if (!state.platformLoaded || forceReload) {
      frame.src = buildPlatformEmbedUrl(baseUrl, state.platformRoute, brandId);
      state.platformLoaded = true;
    }
  }

  function navigatePlatformFrameRoute(routePath) {
    state.platformRoute = routePath || "/overview";
    const svc = state.status?.services?.platform;
    const baseUrl = svc?.url || "http://localhost:3200";
    const brandId = state.activeBrand?.brand_id || "";
    const openPlLink = $("#link-open-platform");
    if (openPlLink) openPlLink.href = buildPlatformStandaloneUrl(baseUrl, state.platformRoute, brandId);
    $$("#platform-route-tabs .seg-opt").forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.dataset.platformPath === state.platformRoute));
    });
    const frame = $("#frame-platform");
    if (state.platformLoaded && frame && frame.contentWindow) {
      try {
        frame.contentWindow.postMessage(
          { type: "markedown:navigate", route: state.platformRoute },
          getPlatformOrigin(),
        );
        return;
      } catch {
        // Fall through to ensurePlatformFrame reload if cross-origin frame isn't ready
      }
    }
    ensurePlatformFrame(true);
  }

  /* ---------- Status, Visibility-Aware Polling & Brands ---------- */

  function stopStatusPolling() {
    if (statusPollTimer !== null) {
      window.clearInterval(statusPollTimer);
      statusPollTimer = null;
    }
  }

  function startStatusPolling() {
    if (document.hidden || statusPollTimer !== null) return;
    statusPollTimer = window.setInterval(() => {
      if (document.hidden) {
        stopStatusPolling();
        return;
      }
      void loadStatus({ silent: true });
    }, STATUS_POLL_INTERVAL_MS);
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      stopStatusPolling();
      return;
    }
    void loadStatus({ silent: true, refreshPendingOnResume: true });
    startStatusPolling();
  }

  async function loadStatus(opts = {}) {
    const { silent = false, refreshPendingOnResume = false } = opts;
    if (state.statusRefreshInFlight && statusRefreshPromise) {
      return statusRefreshPromise;
    }
    state.statusRefreshInFlight = true;
    statusRefreshPromise = (async () => {
      try {
        const prevPending = state.status?.counts?.pending_approvals;
        state.status = await apiJson("/api/workspace/status");
        renderStatus();
        renderCopilot();
        const nextPending = state.status?.counts?.pending_approvals;
        const pendingChanged = typeof nextPending === "number" && nextPending !== prevPending;
        if (
          pendingChanged ||
          (refreshPendingOnResume &&
            (state.view === "studio" || state.view === "artifacts" || Number(nextPending) > 0))
        ) {
          void studio.loadPendingRuns();
        }
      } catch (err) {
        if (!silent) {
          toast(`Status check failed: ${err.message}`, "err");
        }
      } finally {
        state.statusRefreshInFlight = false;
        statusRefreshPromise = null;
      }
    })();
    return statusRefreshPromise;
  }

  function renderStatus() {
    const s = state.status;
    if (!s) return;
    const obOn = Boolean(s.services?.onboarding?.online);
    const plOn = Boolean(s.services?.platform?.online);
    const gemLive = Boolean(s.services?.engine?.gemini_live_configured);
    const qRem = Boolean(s.services?.engine?.qontext_remote_configured);

    for (const id of ["#dot-onboarding", "#strip-dot-onboarding"]) {
      const el = $(id);
      if (el) {
        el.classList.toggle("online", obOn);
        el.classList.toggle("offline", !obOn);
      }
    }
    for (const id of ["#dot-platform", "#strip-dot-platform"]) {
      const el = $(id);
      if (el) {
        el.classList.toggle("online", plOn);
        el.classList.toggle("offline", !plOn);
      }
    }

    const ch = s.clickhouse || s.services?.clickhouse || null;
    const chOnline = Boolean(ch && (ch.reachable === true || ch.mode === "online"));
    const chDot = $("#strip-dot-clickhouse");
    if (chDot) {
      chDot.classList.toggle("online", chOnline);
      chDot.classList.toggle("fallback", !chOnline);
      chDot.classList.remove("offline");
    }
    const chBadge = $("#strip-badge-clickhouse");
    if (chBadge) {
      chBadge.textContent = chOnline ? "Online" : "Local Fallback";
      chBadge.className = `svc-mode-pill ${chOnline ? "online" : "fallback"}`;
    }
    const chPort = $("#strip-port-clickhouse");
    if (chPort) {
      let portLabel = ":8123";
      if (ch?.url) {
        try {
          const parsedCh = new URL(ch.url);
          if (parsedCh.port) portLabel = `:${parsedCh.port}`;
        } catch {
          portLabel = ":8123";
        }
      }
      chPort.textContent = portLabel;
    }
    const chRow = $("#strip-row-clickhouse");
    if (chRow) {
      chRow.title = chOnline
        ? `ClickHouse DB Online (${ch?.url || "http://localhost:8123"} · ${ch?.database || "markedown"})`
        : "ClickHouse unreachable — running in Local Fallback mode";
    }

    const obTag = $("#hub-tag-onboarding");
    if (obTag) {
      obTag.textContent = obOn ? "Online · :3100" : "Offline · :3100";
      obTag.className = `tag end ${obOn ? "tag-accent-2" : "tag-accent"}`;
    }

    const plTag = $("#hub-tag-platform");
    if (plTag) {
      plTag.textContent = plOn ? "Online · :3200" : "Offline · :3200";
      plTag.className = `tag end ${plOn ? "tag-accent-2" : "tag-accent"}`;
    }

    const embOb = $("#embed-status-onboarding");
    if (embOb) {
      embOb.textContent = obOn ? "Live · :3100" : "Offline · :3100";
      embOb.className = `tag ${obOn ? "tag-accent-2" : "tag-accent"}`;
    }

    const embPl = $("#embed-status-platform");
    if (embPl) {
      embPl.textContent = plOn ? "Live · :3200" : "Offline · :3200";
      embPl.className = `tag ${plOn ? "tag-accent-2" : "tag-accent"}`;
    }

    const kpiModels = $("#kpi-models");
    if (kpiModels) kpiModels.textContent = gemLive ? "Gemini Live" : "Deterministic";
    const kpiModelsSub = $("#kpi-models-sub");
    if (kpiModelsSub) {
      kpiModelsSub.textContent =
        `${s.services?.engine?.models?.planner || "gemini"} · ${qRem ? "Qontext Cloud" : "Local Memory"}`;
    }
    const qMode = $("#qontext-mode-tag");
    if (qMode) qMode.textContent = qRem ? "Qontext Cloud" : "Local Graph Memory";

    if (typeof s.counts?.pending_approvals === "number") {
      studio.setPendingCountFallback(s.counts.pending_approvals);
    }

    if (state.view === "onboarding") ensureOnboardingFrame(false);
    if (state.view === "platform") ensurePlatformFrame(false);
  }

  async function loadBrands() {
    const data = await apiJson("/api/workspace/brands");
    state.brands = data.brands || [];
    state.activeBrand = state.brands.find((b) => b.active) || state.brands[0] || null;
    renderBrandChrome();
    renderHubBrand();
  }

  async function selectBrand(brandPath) {
    if (!brandPath) return;
    try {
      toast("Switching active brand & syncing DESIGN.md…");
      await apiJson("/api/workspace/select-brand", {
        method: "POST",
        timeoutMs: 45000,
        body: JSON.stringify({ brand_path: brandPath, compile_kit: true, sync_qontext: true }),
      });
      state.merchBaseOverrides = {};
      state.designMdText = "";
      state.designMdBrandPath = "";
      advisor.resetForBrandChange({ resetChat: true });

      await Promise.all([
        loadBrands(),
        gallery.loadArtifacts(),
        loadStatus(),
        studio.loadPendingRuns(),
        studio.loadWorkflowRuns(),
      ]);
      notifyPlatformBrandChange(state.activeBrand?.brand_id);
      await loadBaseTemplates();
      void advisor.loadAdvisorReport(false);
      if (state.view === "governance") await loadGovernanceData({ skipAdvisor: true });
      if (state.view === "graph") void brandGraph.loadGraph();
      toast(`Active brand: ${state.activeBrand?.name || "Updated"}`);
    } catch (err) {
      toast(`Could not switch brand: ${err.message}`, "err");
    }
  }

  function renderBrandChrome() {
    const b = state.activeBrand;
    if (!b) return;

    const primary = b.colors?.primary ? safeHex(b.colors.primary) : "var(--color-accent)";
    $("#crumb-brand").textContent = b.name;
    $("#topbar-brand-dot").style.background = primary;
    $("#studio-brand-label").textContent = b.name;

    const avatar = $("#sidebar-brand-avatar");
    avatar.style.background = primary;
    avatar.textContent = (b.name || "M").charAt(0).toUpperCase();
    $("#sidebar-brand-name").textContent = b.name;
    $("#sidebar-brand-sub").textContent = `${b.source_label} · ${b.completeness_pct}%`;

    const sel = $("#topbar-brand-select");
    sel.innerHTML = state.brands
      .map(
        (item) =>
          `<option value="${esc(item.brand_path)}"${item.brand_id === b.brand_id ? " selected" : ""}>${esc(item.name)} (${esc(item.source_label)})</option>`,
      )
      .join("");

    const pop = $("#brand-popover");
    pop.innerHTML = state.brands
      .map(
        (item) => `
          <button type="button" class="plain brand-pop-item" data-brand-path="${esc(item.brand_path)}" data-active="${item.brand_id === b.brand_id}">
            <span class="dot" style="width:12px;height:12px;background:${safeHex(item.colors?.primary)}"></span>
            <div style="min-width:0;flex:1">
              <div style="font-weight:700;font-size:13px" class="ellipsis">${esc(item.name)}</div>
              <div class="muted" style="font-size:11px">${esc(item.source_label)} · ${item.artifact_count} artifacts</div>
            </div>
            <span class="tag tag-neutral">${item.completeness_pct}%</span>
          </button>`,
      )
      .join("");
  }

  function renderHubBrand() {
    const b = state.activeBrand;
    if (!b) return;

    $("#hub-brand-name").textContent = b.name;
    $("#hub-brand-tagline").textContent =
      b.tagline || b.mission || `Canonical brand workspace for ${b.name}`;
    $("#hub-brand-source").textContent = b.brand_path;
    $("#kpi-completeness").textContent = `${b.completeness_pct}%`;
    $("#kpi-completeness-sub").textContent =
      `${b.sources_count} sources · ${b.rules_count} rules · v${b.rule_set_version}`;

    $("#hub-palette-strip").innerHTML = (b.palette || [])
      .slice(0, 10)
      .map((hx) => `<div title="${esc(hx)}" style="background:${safeHex(hx)}"></div>`)
      .join("");

    const dnaCells = [
      ["Primary", b.colors?.primary || "—"],
      ["Accent", b.colors?.accent || "—"],
      ["Heading Font", b.typography?.heading_font || "—"],
      ["Body Font", b.typography?.body_font || "—"],
      ["Sector", b.sector?.category || "General"],
      ["Avoid List", `${b.avoid_count} banned tokens`],
    ];
    $("#hub-dna-grid").innerHTML = dnaCells
      .map(
        ([lbl, val]) =>
          `<div class="dna-cell"><span class="label">${esc(lbl)}</span><span class="val ellipsis">${esc(val)}</span></div>`,
      )
      .join("");

    const plan = b.document_plan || [];
    $("#hub-docplan-chips").innerHTML = plan.length
      ? plan
          .slice(0, 8)
          .map(
            (d) =>
              `<button type="button" class="btn btn-secondary btn-sm" data-quick-doc="${esc(d.id)}">${esc(d.label)}</button>`,
          )
          .join("")
      : `<span class="muted small-copy">No document plan entries yet.</span>`;

    $("#hub-brands-count").textContent =
      `${state.brands.length} brand${state.brands.length === 1 ? "" : "s"}`;
    $("#hub-brand-list").innerHTML = state.brands
      .map((item) => {
        const swatches = (item.palette || [])
          .slice(0, 5)
          .map((hx) => `<i style="background:${safeHex(hx)}"></i>`)
          .join("");
        return `
          <button type="button" class="plain brand-mini-card" data-brand-path="${esc(item.brand_path)}" data-active="${item.brand_id === b.brand_id}">
            <div class="brand-avatar" style="background:${safeHex(item.colors?.primary)}">${esc((item.name || "?").charAt(0).toUpperCase())}</div>
            <div style="min-width:0;flex:1">
              <div style="font-weight:700;font-size:13.5px" class="ellipsis">${esc(item.name)}</div>
              <div class="muted" style="font-size:11.5px">${esc(item.source_label)} · ${item.artifact_count} artifacts</div>
            </div>
            <div class="mini-swatches">${swatches}</div>
            <span class="tag tag-neutral">${item.completeness_pct}%</span>
          </button>`;
      })
      .join("");

    renderHubReadinessRibbon(b);
  }

  function renderHubReadinessRibbon(brand) {
    const grid = $("#hub-readiness-pillars");
    const badge = $("#hub-readiness-badge");
    const sub = $("#hub-readiness-sub");
    if (!grid || !brand) return;

    const comp = brand.completeness;
    const pillarsList = Array.isArray(comp?.pillars) ? comp.pillars : [];

    if (!pillarsList.length) {
      const pct = Math.min(100, Math.max(0, Number(brand.completeness_pct) || 0));
      if (badge) {
        badge.textContent = `${pct}% overall`;
        badge.className = `tag end ${pct >= 80 ? "tag-accent-2" : "tag-warn"}`;
      }
      if (sub) {
        sub.textContent =
          "6-pillar v2 breakdown is not populated on this brand file yet — run Brand Advisor or refine signals in Platform Brand Builder.";
      }
      grid.innerHTML = `
        <div class="readiness-fallback" style="grid-column: 1 / -1;">
          <div style="flex:1;min-width:220px">
            <div class="readiness-card-head">
              <span>Overall Brand Completeness</span>
              <span class="readiness-score">${esc(pct)}%</span>
            </div>
            <div class="readiness-bar" style="margin-top:6px"><div style="width:${pct}%;background:${scoreColor(pct)}"></div></div>
          </div>
          <span class="muted small-copy">${esc(brand.sources_count || 0)} sources · ${esc(brand.rules_count || 0)} rules · ${esc(brand.avoid_count || 0)} avoids</span>
        </div>`;
      return;
    }

    const byId = new Map(pillarsList.map((p) => [p.pillar_id, p]));
    const overall = Number(comp.overall_score ?? brand.completeness_pct ?? 0);
    const marketReady = Boolean(comp.market_ready);

    if (badge) {
      badge.textContent = marketReady ? `Market Ready · ${overall}%` : `Needs Signals · ${overall}%`;
      badge.className = `tag end ${marketReady ? "tag-accent-2" : overall >= 65 ? "tag-warn" : "tag-danger"}`;
    }
    if (sub) {
      const gaps = Array.isArray(comp.blocking_gaps) ? comp.blocking_gaps.filter(Boolean) : [];
      sub.textContent = gaps.length
        ? `Blocking gaps: ${gaps.slice(0, 2).join(" · ")}`
        : "All 6 readiness pillars are active for brand-locked generation across Studio and Platform.";
    }

    grid.innerHTML = READINESS_PILLARS.map(([pillarId, fallbackLabel]) => {
      const p = byId.get(pillarId);
      const score = Math.min(100, Math.max(0, Number(p?.score ?? 0)));
      const label = p?.label || fallbackLabel;
      const status =
        p?.status || (score >= 80 ? "strong" : score >= 60 ? "needs_refinement" : "critical_gap");
      const barCol =
        status === "strong"
          ? "var(--color-accent-2)"
          : status === "needs_refinement"
            ? "#d98a2b"
            : "var(--color-accent)";
      const missing = Array.isArray(p?.missing_signals) ? p.missing_signals.filter(Boolean) : [];
      const metaText = missing.length
        ? `Missing: ${missing.slice(0, 2).join(", ")}`
        : status === "strong"
          ? "Verified & ready"
          : "Refinement suggested";
      return `
        <div class="readiness-card" data-pillar-id="${esc(pillarId)}">
          <div class="readiness-card-head">
            <span class="ellipsis" title="${esc(label)}">${esc(fallbackLabel)}</span>
            <span class="readiness-score">${esc(score)}%</span>
          </div>
          <div class="readiness-bar"><div style="width:${score}%;background:${barCol}"></div></div>
          <div class="readiness-meta ellipsis" title="${esc(metaText)}">${esc(metaText)}</div>
        </div>`;
    }).join("");
  }

  async function handleEmbedBrandEvent(msgType) {
    if (state.embedRefreshInFlight) return;
    state.embedRefreshInFlight = true;
    try {
      state.designMdText = "";
      state.designMdBrandPath = "";
      advisor.clearOverrides();
      await Promise.all([
        loadBrands(),
        loadStatus(),
        gallery.loadArtifacts(),
        studio.loadPendingRuns(),
        studio.loadWorkflowRuns(),
      ]);
      await loadBaseTemplates();
      void advisor.loadAdvisorReport(false);
      if (state.view === "governance") {
        await loadGovernanceData({ skipAdvisor: true });
      }
      toast(
        msgType === "markedown:onboarding-updated"
          ? "Onboarding updated — refreshed brands & active brand DNA."
          : "Brand Platform updated — refreshed active brand DNA.",
      );
    } catch {
      // Non-blocking background refresh
    } finally {
      state.embedRefreshInFlight = false;
    }
  }

  /* ---------- Curated Base Templates & Custom Uploader ---------- */

  async function loadBaseTemplates() {
    try {
      const qs = new URLSearchParams();
      if (state.activeBrand?.brand_id) {
        qs.set("brand_id", state.activeBrand.brand_id);
      }
      const data = await apiJson(`/api/assets/base-templates?${qs.toString()}`);
      state.baseTemplates = Array.isArray(data.templates) ? data.templates : [];
    } catch {
      state.baseTemplates = [];
    }
    renderMerchBasePicker();
    renderVisualBaseSelector();
  }

  function renderMerchItemToggles() {
    const container = $("#merch-item-toggles");
    if (!container) return;
    container.innerHTML = MERCH_ITEM_TYPES.map(([typeKey, label]) => {
      const selected = state.selectedMerchItems.has(typeKey);
      return `<button type="button" class="plain merch-item-chip" data-merch-item="${esc(typeKey)}" data-selected="${selected}">${selected ? "✓ " : ""}${esc(label)}</button>`;
    }).join("");
  }

  function renderMerchBasePicker() {
    renderMerchItemToggles();
    const grid = $("#merch-base-picker");
    const summaryEl = $("#merch-override-summary");
    if (!grid) return;

    const merchTypesSet = new Set(MERCH_ITEM_TYPES.map(([k]) => k));
    const merchTemplates = state.baseTemplates.filter(
      (t) => merchTypesSet.has(t.item_type) || t.is_custom,
    );

    const overrideCount = Object.keys(state.merchBaseOverrides).length;
    if (summaryEl) {
      summaryEl.textContent = overrideCount
        ? `${overrideCount} base override${overrideCount === 1 ? "" : "s"} active`
        : "Auto-matched by brand tone";
    }

    if (!merchTemplates.length) {
      grid.innerHTML = `<div class="muted small-copy">No blank studio templates loaded yet. Upload a custom blank product photo below or click Refresh.</div>`;
      return;
    }

    grid.innerHTML = merchTemplates
      .map((tpl) => {
        const selected = state.merchBaseOverrides[tpl.item_type] === tpl.template_id;
        const imgSrc = safeUrl(tpl.image_url);
        const badgeText = tpl.is_custom ? "Custom" : tpl.variant_tone || "studio";
        return `
          <button type="button" class="plain base-tpl-card" data-base-tpl-id="${esc(tpl.template_id)}" data-base-item-type="${esc(tpl.item_type)}" data-selected="${selected}" title="${esc(tpl.material_physics || tpl.label)}">
            <div class="base-tpl-img-box">
              ${imgSrc ? `<img src="${esc(imgSrc)}" alt="${esc(tpl.label)}" loading="lazy" />` : `<span class="muted small-copy">Blank</span>`}
              <span class="base-tpl-badge ${tpl.is_custom ? "custom" : ""}">${esc(badgeText)}</span>
            </div>
            <div class="base-tpl-label">${esc(tpl.label)}</div>
            <div class="base-tpl-sub">${esc(String(tpl.item_type || "").replace(/_/g, " "))}</div>
          </button>`;
      })
      .join("");
  }

  function renderVisualBaseSelector() {
    const sel = $("#vis-base-template");
    if (!sel) return;
    const prev = sel.value;
    const optionsHtml = [
      `<option value="">None (generate fresh studio scene)</option>`,
      ...state.baseTemplates.map((tpl) => {
        const typeLabel = String(tpl.item_type || "").replace(/_/g, " ");
        const customTag = tpl.is_custom ? " [Custom]" : "";
        return `<option value="${esc(tpl.template_id)}">[${esc(typeLabel)}] ${esc(tpl.label)}${customTag}</option>`;
      }),
    ].join("");
    sel.innerHTML = optionsHtml;
    if (prev && state.baseTemplates.some((t) => t.template_id === prev)) {
      sel.value = prev;
    }
    updateVisualBaseThumb();
  }

  function updateVisualBaseThumb() {
    const sel = $("#vis-base-template");
    const box = $("#vis-base-thumb");
    if (!sel || !box) return;
    const tpl = state.baseTemplates.find((t) => t.template_id === sel.value);
    if (!tpl) {
      box.classList.add("hidden");
      box.innerHTML = "";
      return;
    }
    const imgSrc = safeUrl(tpl.image_url);
    box.classList.remove("hidden");
    box.innerHTML = `
      ${imgSrc ? `<img src="${esc(imgSrc)}" alt="${esc(tpl.label)}" />` : ""}
      <div style="min-width:0;flex:1">
        <div style="font-weight:700;font-size:12px" class="ellipsis">${esc(tpl.label)}</div>
        <div class="muted ellipsis" style="font-size:11px">${esc(tpl.material_physics || tpl.item_type)}</div>
      </div>`;
  }

  async function handleUploadBaseTemplate() {
    const fileInput = $("#merch-upload-file");
    const itemTypeSel = $("#merch-upload-item-type");
    const toneSel = $("#merch-upload-tone");
    const labelInput = $("#merch-upload-label");
    const btn = $("#btn-merch-upload");

    const file = fileInput?.files?.[0];
    if (!file) {
      toast("Select a PNG, JPEG, or WebP blank product photo first.", "err");
      return;
    }

    const brandId = state.activeBrand?.brand_id || "default-brand";
    const itemType = itemTypeSel?.value || "apparel";
    const tone = toneSel?.value || "neutral";
    const label = (labelInput?.value || "").trim() || file.name.replace(/\.[^.]+$/, "");

    const formData = new FormData();
    formData.append("file", file);
    formData.append("brand_id", brandId);
    formData.append("item_type", itemType);
    formData.append("label", label);
    formData.append("variant_tone", tone);

    btn.disabled = true;
    btn.textContent = "Uploading…";
    try {
      const res = await fetch("/api/assets/base-templates/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || data.error || `HTTP ${res.status}`);
      }
      const tpl = data.template;
      await loadBaseTemplates();
      if (tpl?.template_id) {
        if (MERCH_ITEM_TYPES.some(([k]) => k === tpl.item_type)) {
          state.selectedMerchItems.add(tpl.item_type);
          state.merchBaseOverrides[tpl.item_type] = tpl.template_id;
          renderMerchBasePicker();
        }
        const visSel = $("#vis-base-template");
        if (visSel && (tpl.item_type === "landing_hero" || tpl.item_type === "slide_visual")) {
          visSel.value = tpl.template_id;
          updateVisualBaseThumb();
        }
      }
      fileInput.value = "";
      labelInput.value = "";
      toast(`Uploaded custom blank template "${tpl?.label || label}"!`);
    } catch (err) {
      toast(`Upload failed: ${err.message}`, "err");
    } finally {
      btn.disabled = false;
      btn.textContent = "Upload Blank Photo";
    }
  }

  /* ---------- Governance, Audit, DESIGN.md, Firewall & Qontext ---------- */

  async function refreshDesignMd() {
    const bp = advisor.getPersistedPath() || state.activeBrand?.brand_path || "";
    const usePath = Boolean(bp && !String(bp).startsWith("clickhouse:"));
    try {
      const dmd = await apiJson(
        `/api/brand/design-md${usePath ? `?brand_path=${encodeURIComponent(bp)}` : ""}`,
      );
      state.designMdText = dmd.design_md || "";
      state.designMdBrandPath = bp;
      const contentEl = $("#design-md-content");
      if (contentEl) contentEl.textContent = state.designMdText;
      const scoreEl = $("#design-md-score");
      if (scoreEl) {
        scoreEl.textContent = `Lint ${dmd.lint_report?.score ?? "—"} · WCAG ${dmd.wcag_score ?? "—"}`;
      }
    } catch (err) {
      const contentEl = $("#design-md-content");
      if (contentEl) contentEl.textContent = `Could not load DESIGN.md: ${err.message}`;
    }
  }

  async function copyActiveDesignMd(triggerBtn = null) {
    const expectedPath = advisor.getPersistedPath() || state.activeBrand?.brand_path || "";
    const origText = triggerBtn ? triggerBtn.textContent : "";
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      if (!state.designMdText || state.designMdBrandPath !== expectedPath) {
        await refreshDesignMd();
      }
      if (!state.designMdText) {
        throw new Error("Compiled DESIGN.md is not available for this brand yet.");
      }
      await copyTextToClipboard(state.designMdText);
      toast(`Copied ${state.activeBrand?.name || "active brand"} DESIGN.md to clipboard.`);
    } catch (err) {
      toast(err?.message || "Clipboard unavailable.", "err");
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        if (origText) triggerBtn.textContent = origText;
      }
    }
  }

  async function loadGovernanceData(opts = {}) {
    const bid = state.activeBrand?.brand_id;

    await refreshDesignMd();

    try {
      const q = await apiJson(
        `/api/workspace/qontext${bid ? `?brand_id=${encodeURIComponent(bid)}` : ""}`,
      );
      const log = $("#qontext-log");
      if (!q.entries?.length) {
        log.innerHTML = `<div class="muted small-copy">No recorded Qontext memory entries yet for this brand.</div>`;
      } else {
        log.innerHTML = q.entries
          .slice(0, 6)
          .map(
            (e) => `
              <div class="qontext-entry">
                <div style="display:flex;justify-content:space-between;gap:8px">
                  <b>${esc(e.type)}</b>
                  <span class="muted">${esc(fmtDate(e.updated_at))}</span>
                </div>
                <div class="muted">${esc(e.summary)}</div>
              </div>`,
          )
          .join("");
      }
    } catch {
      // Ignore memory log errors
    }

    const tasks = [runBrandAudit()];
    if (!opts.skipAdvisor) {
      if (advisor.getReport() && advisor.getReport().brand_id === bid) {
        advisor.renderGovAdvisorWorkbench();
      } else {
        tasks.push(advisor.loadAdvisorReport(false));
      }
    }
    await Promise.all(tasks);
  }

  async function runBrandAudit() {
    try {
      const report = await apiJson("/api/brand/audit", {
        method: "POST",
        body: JSON.stringify({ brand_path: state.activeBrand?.brand_path || null }),
      });
      $("#audit-overall-score").textContent = String(report.overall_score);
      $("#audit-tier-badge").textContent = `${report.maturity_tier} tier`;
      $("#audit-tier-badge").className =
        `tag end ${report.overall_score >= 85 ? "tag-accent-2" : "tag-accent"}`;
      $("#audit-summary-text").textContent = report.summary || "";

      $("#audit-pillars").innerHTML = (report.pillars || [])
        .map(
          (p) => `
            <div class="pillar-row">
              <div class="pillar-head">
                <span>${esc(p.label)}</span>
                <span>${esc(p.score)}/100</span>
              </div>
              <div class="pillar-bar"><div style="width:${Math.min(100, Math.max(0, Number(p.score) || 0))}%;background:${scoreColor(p.score)}"></div></div>
              <div class="muted" style="font-size:11.5px">${esc((p.findings || [])[0] || "")}</div>
            </div>`,
        )
        .join("");

      const patches = report.proposed_patches || [];
      $("#audit-patches").innerHTML = patches.length
        ? `<div class="eyebrow" style="margin-top:4px">1-Click Patch Proposals</div>` +
          patches
            .map(
              (pt, idx) => `
                <div class="patch-card">
                  <div style="flex:1;min-width:0">
                    <div style="font-weight:700;font-size:12.5px">${esc(pt.label)}</div>
                    <div class="muted" style="font-size:11.5px">${esc(pt.rationale)}</div>
                  </div>
                  <button type="button" class="btn btn-dark btn-sm" data-apply-patch="${idx}">Apply Patch</button>
                </div>`,
            )
            .join("")
        : `<div class="muted small-copy">No blocking patches needed — brand file passes deterministic audit checks.</div>`;

      $("#audit-patches")._patches = patches;
    } catch (err) {
      toast(`Brand audit failed: ${err.message}`, "err");
    }
  }

  async function applyAuditPatch(patchObj) {
    try {
      const res = await apiJson("/api/brand/audit/apply-patch", {
        method: "POST",
        timeoutMs: 30000,
        body: JSON.stringify({
          brand_path: state.activeBrand?.brand_path || null,
          brand_patch: patchObj.brand_patch,
          patch_id: patchObj.patch_id,
          sync_qontext: true,
        }),
      });
      toast(`Applied "${patchObj.label}" — new score ${res.post_audit?.overall_score}/100`);
      await Promise.all([loadBrands(), loadGovernanceData()]);
    } catch (err) {
      toast(`Patch failed: ${err.message}`, "err");
    }
  }

  /* ---------- Cross-Track Workspace Sync ---------- */

  async function refreshAllTracks() {
    await Promise.all([
      loadStatus(),
      loadBrands(),
      gallery.loadArtifacts(),
      studio.loadPendingRuns(),
      studio.loadWorkflowRuns(),
      loadBaseTemplates(),
    ]);
    void advisor.loadAdvisorReport(false);
    toast("Workspace synced across all tracks.");
  }

  /* ---------- Event Wiring ---------- */

  function bindEvents() {
    advisor.bindEvents();
    gallery.bindEvents();
    studio.bindEvents();
    commandPalette.bindEvents();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    $("#sidebar-toggle").addEventListener("click", () => {
      $("#sidebar").classList.toggle("collapsed");
    });

    $("#nav-pending-count").addEventListener("click", (ev) => {
      ev.stopPropagation();
      navigate("artifacts", { category: "Pending" });
    });

    document.addEventListener("click", (ev) => {
      const navBtn = ev.target.closest("[data-nav]");
      if (navBtn) {
        navigate(navBtn.dataset.nav, {
          platformRoute: navBtn.dataset.platformRoute,
          focusAdvisor: navBtn.dataset.focusAdvisor === "true",
        });
        return;
      }

      const brandBtn = ev.target.closest("[data-brand-path]");
      if (brandBtn) {
        $("#brand-popover").classList.add("hidden");
        void selectBrand(brandBtn.dataset.brandPath);
        return;
      }

      const quickDoc = ev.target.closest("[data-quick-doc]");
      if (quickDoc) {
        const docId = quickDoc.dataset.quickDoc;
        navigate("studio");
        studio.switchStudioTab("document");
        const docSel = $("#doc-type");
        const available = [...docSel.options].map((o) => o.value);
        const { docType, mapped } = resolveQuickDocType(docId, available);
        if (available.includes(docType)) {
          docSel.value = docType;
          const chipLabel = (quickDoc.textContent || "").trim();
          if (mapped && chipLabel) {
            const focusInput = $("#doc-focus");
            if (focusInput && !focusInput.value.trim()) {
              focusInput.value = chipLabel;
            }
            const optLabel = docSel.options[docSel.selectedIndex]?.textContent || docType;
            toast(`Mapped "${chipLabel}" to ${optLabel}.`);
          }
        }
        return;
      }

      const patchBtn = ev.target.closest("[data-apply-patch]");
      if (patchBtn) {
        const list = $("#audit-patches")._patches || [];
        const patchObj = list[Number(patchBtn.dataset.applyPatch)];
        if (patchObj) void applyAuditPatch(patchObj);
        return;
      }

      const merchChip = ev.target.closest("[data-merch-item]");
      if (merchChip) {
        const itemKey = merchChip.dataset.merchItem;
        if (state.selectedMerchItems.has(itemKey)) {
          if (state.selectedMerchItems.size > 1) {
            state.selectedMerchItems.delete(itemKey);
            delete state.merchBaseOverrides[itemKey];
          } else {
            toast("Keep at least one merch item type selected.", "err");
          }
        } else {
          state.selectedMerchItems.add(itemKey);
        }
        renderMerchBasePicker();
        return;
      }

      const baseTplCard = ev.target.closest("[data-base-tpl-id]");
      if (baseTplCard) {
        const tid = baseTplCard.dataset.baseTplId;
        const itemType = baseTplCard.dataset.baseItemType;
        if (state.merchBaseOverrides[itemType] === tid) {
          delete state.merchBaseOverrides[itemType];
        } else {
          state.merchBaseOverrides[itemType] = tid;
          if (MERCH_ITEM_TYPES.some(([k]) => k === itemType)) {
            state.selectedMerchItems.add(itemType);
          }
        }
        renderMerchBasePicker();
        return;
      }

      if (!ev.target.closest(".brand-switcher-wrap")) {
        $("#brand-popover").classList.add("hidden");
      }
    });

    $("#brand-chip-btn").addEventListener("click", () => {
      $("#brand-popover").classList.toggle("hidden");
    });

    $("#topbar-brand-select").addEventListener("change", (ev) => {
      void selectBrand(ev.target.value);
    });

    $("#btn-refresh-all").addEventListener("click", () => {
      void refreshAllTracks();
    });

    $("#btn-copilot-toggle")?.addEventListener("click", () => {
      state.copilotOpen = !state.copilotOpen;
      renderCopilot();
    });

    // Cross-track iframe postMessage bridge (:3100 Onboarding & :3200 Platform)
    window.addEventListener("message", (ev) => {
      if (!getAllowedEmbedOrigins().has(ev.origin)) return;
      const data = ev.data;
      if (!data || typeof data !== "object") return;
      const msgType = String(data.type || "");
      if (msgType === "markedown:graph-focus") {
        // Copilot was asked to show something: open the Brand Graph and select it there.
        navigate("graph");
        void brandGraph.focusNode({
          nodeId: typeof data.nodeId === "string" ? data.nodeId : "",
          query: typeof data.query === "string" ? data.query : "",
          lens: typeof data.lens === "string" ? data.lens : "",
        });
        return;
      }
      if (msgType === "markedown:copilot-close") {
        state.copilotOpen = false;
        renderCopilot();
        return;
      }
      if (msgType === "markedown:open-platform") {
        navigate("platform", { platformRoute: COPILOT_ROUTES[String(data.page || "")] || "/overview" });
        return;
      }
      if (msgType === "markedown:onboarding-updated" || msgType === "markedown:brand-updated") {
        void handleEmbedBrandEvent(msgType, data);
      } else if (msgType === "markedown:navigate") {
        const target = String(data.target || "").trim();
        const bid = typeof data.brandId === "string" ? data.brandId.trim() : "";
        if (target === "platform" || target === "studio" || target === "hub" || target === "governance") {
          void (async () => {
            await loadBrands();
            if (bid) {
              const hit = state.brands.find((b) => b.brand_id === bid);
              if (hit && hit.brand_path) {
                await selectBrand(hit.brand_path);
              }
            }
            navigate(target);
            if (target === "platform" && bid) {
              notifyPlatformBrandChange(bid);
            }
          })();
        }
      }
    });

    // Workbench buttons
    const openWorkbench = async () => {
      if (!state.activeBrand) return;
      if (state.activeBrand.workbench_url) {
        studio.openPreviewModal({
          name: `${state.activeBrand.name} Brand Design Kit`,
          type_label: "DESIGN.md + Interactive Component Workbench",
          brand_id: state.activeBrand.brand_id,
          score: 96,
          preview_url: state.activeBrand.workbench_url,
          category: "Brand Kits",
        });
      } else {
        await selectBrand(state.activeBrand.brand_path);
        if (state.activeBrand?.workbench_url) {
          studio.openPreviewModal({
            name: `${state.activeBrand.name} Brand Design Kit`,
            type_label: "DESIGN.md + Interactive Component Workbench",
            brand_id: state.activeBrand.brand_id,
            score: 96,
            preview_url: state.activeBrand.workbench_url,
            category: "Brand Kits",
          });
        }
      }
    };
    $("#hub-open-workbench").addEventListener("click", () => void openWorkbench());
    $("#gov-open-workbench").addEventListener("click", () => void openWorkbench());

    // Onboarding sync
    const doSyncOnboarding = async () => {
      const sid = ($("#onboarding-session-input")?.value || "").trim() || null;
      try {
        toast("Syncing brand from Onboarding → Engine…");
        const res = await apiJson("/api/workspace/sync-from-onboarding", {
          method: "POST",
          timeoutMs: 45000,
          body: JSON.stringify({ session_id: sid }),
        });
        state.designMdText = "";
        state.designMdBrandPath = "";
        advisor.clearOverrides();
        await Promise.all([
          loadBrands(),
          gallery.loadArtifacts(),
          loadStatus(),
          studio.loadPendingRuns(),
          studio.loadWorkflowRuns(),
        ]);
        notifyPlatformBrandChange(state.activeBrand?.brand_id);
        await loadBaseTemplates();
        void advisor.loadAdvisorReport(false);
        toast(`Imported ${res.brand?.identity?.name || res.brand_id} & compiled DESIGN.md!`);
      } catch (err) {
        toast(err.message, "err");
      }
    };
    $("#btn-import-onboarding")?.addEventListener("click", () => void doSyncOnboarding());
    $("#hub-sync-onboarding")?.addEventListener("click", () => void doSyncOnboarding());
    $("#btn-reload-onboarding")?.addEventListener("click", () => ensureOnboardingFrame(true));
    $("#btn-retry-onboarding")?.addEventListener("click", async () => {
      await loadStatus();
      ensureOnboardingFrame(true);
    });

    // Platform embed routes
    $$("#platform-route-tabs .seg-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        navigatePlatformFrameRoute(btn.dataset.platformPath || "/overview");
      });
    });
    $("#btn-reload-platform")?.addEventListener("click", () => ensurePlatformFrame(true));
    $("#btn-retry-platform")?.addEventListener("click", async () => {
      await loadStatus();
      ensurePlatformFrame(true);
    });
    $("#btn-sync-platform-brand")?.addEventListener("click", () => {
      if (state.activeBrand) void selectBrand(state.activeBrand.brand_path);
    });

    // Base template upload & visual template preview
    $("#btn-merch-upload").addEventListener("click", () => void handleUploadBaseTemplate());
    $("#merch-upload-label").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void handleUploadBaseTemplate();
      }
    });
    $("#vis-base-template").addEventListener("change", () => updateVisualBaseThumb());

    // Governance controls
    $("#gov-run-audit").addEventListener("click", () => void runBrandAudit());
    $("#btn-copy-design-md").addEventListener("click", (ev) => {
      void copyActiveDesignMd(ev.currentTarget);
    });

    $("#form-firewall").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const colors = $("#fw-colors").value.split(",").map((s) => s.trim()).filter(Boolean);
      const fonts = $("#fw-fonts").value.split(",").map((s) => s.trim()).filter(Boolean);
      const copy = $("#fw-copy").value.trim();
      const box = $("#firewall-result");
      box.classList.remove("hidden");
      box.textContent = "Inspecting against 4-Gate Brand Compliance Firewall…";
      try {
        const r = await apiJson("/api/brand/firewall-audit", {
          method: "POST",
          body: JSON.stringify({
            brand_path: state.activeBrand?.brand_path || null,
            submitted_colors: colors,
            submitted_fonts: fonts,
            submitted_headlines: copy ? [copy] : [],
            submitted_body_copy: copy,
          }),
        });
        const badgeCls = r.passed ? "tag-accent-2" : "tag-accent";
        const redlinesHtml = (r.redlines || [])
          .map(
            (item) =>
              `<div class="redline-item"><b>[${esc(item.gate)}]</b> ${esc(item.instruction)}</div>`,
          )
          .join("");
        box.innerHTML = `
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <b>Score: ${esc(r.compliance_score)}/100</b>
            <span class="tag ${badgeCls}">${esc(r.certificate?.status || (r.passed ? "PASSED" : "BLOCKED"))}</span>
            <span class="mono muted" style="font-size:11px">${esc(r.certificate?.certificate_id || "")}</span>
          </div>
          ${redlinesHtml || `<div class="muted">Zero brand violations detected across all 4 gates.</div>`}`;
      } catch (err) {
        box.textContent = `Firewall error: ${err.message}`;
      }
    });

    $("#form-feedback").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const ruleText = $("#fb-rule").value.trim();
      if (!ruleText) return;
      try {
        const res = await apiJson("/api/brand/feedback-signal", {
          method: "POST",
          body: JSON.stringify({
            brand_path: state.activeBrand?.brand_path || null,
            artifact_id: studio.getActiveArtifactId(),
            artifact_type: "presentation",
            signal_type: $("#fb-signal").value,
            category: $("#fb-category").value,
            rule_text: ruleText,
            persist_to_brand: true,
          }),
        });
        $("#fb-rule").value = "";
        toast(
          res.rule_added
            ? "Rule saved to master_brand.json & synced to Qontext!"
            : "Feedback synced to Qontext.",
        );
        await loadGovernanceData();
      } catch (err) {
        toast(`Could not save rule: ${err.message}`, "err");
      }
    });

    // Global keyboard shortcuts (⌘K Command Palette & Escape modal close)
    document.addEventListener("keydown", (ev) => {
      if (commandPalette.handleKeydown(ev)) return;
      if (ev.key === "Escape") studio.closeModal();
    });
  }

  /* ---------- Bootstrap ---------- */

  async function init() {
    bindEvents();
    await Promise.all([loadStatus(), loadBrands()]);
    await Promise.all([
      gallery.loadArtifacts(),
      studio.loadPendingRuns(),
      studio.loadWorkflowRuns(),
      loadBaseTemplates(),
      advisor.loadAdvisorReport(false),
    ]);
    startStatusPolling();
  }

  void init();
})();
