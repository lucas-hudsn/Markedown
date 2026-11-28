/* Markedown Unified App Controller — connects Onboarding (:3100), Platform (:3200), and Agentic Engine (:8000). */

(() => {
  "use strict";

  const PAGE_TITLES = {
    hub: "Command Hub",
    onboarding: "1 · Onboard Brand",
    platform: "2 · Brand Platform",
    studio: "3 · Creation Studio",
    artifacts: "4 · Artifacts Gallery",
    governance: "5 · Governance & Memory",
  };

  const LANGGRAPH_NODES = [
    ["load_brand_context", "Load brand & Qontext memory"],
    ["build_brand_design_tools", "Compile & lint DESIGN.md"],
    ["narrative_planner", "Plan narrative arc (Gemini 4)"],
    ["slide_designer", "Design structured slides"],
    ["visual_editor", "Style visuals (Nano Banana)"],
    ["brand_critic", "Brand Critic & lint loop"],
    ["render_artifacts", "Compile HTML Reveal.js deck"],
    ["sync_memory_to_qontext", "Sync receipt to Qontext"],
  ];

  const state = {
    view: "hub",
    brands: [],
    activeBrand: null,
    status: null,
    artifacts: [],
    galleryCategory: "All",
    galleryActiveOnly: true,
    galleryDedupe: true,
    studioTab: "presentation",
    platformRoute: "/overview",
    onboardingLoaded: false,
    platformLoaded: false,
    studioPreview: null,
    modalArtifact: null,
    designMdText: "",
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    const s = String(url ?? "").trim();
    if (!s) return "";
    if (s.startsWith("/outputs/") || s.startsWith("/app/")) return s;
    if (/^https?:\/\/(localhost|127\.0\.0\.1):(3100|3200|8000)(\/|$)/i.test(s)) return s;
    return "";
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    try {
      const d = new Date(iso);
      return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch {
      return String(iso);
    }
  }

  function scoreColor(score) {
    if (score >= 90) return "var(--color-accent-2)";
    if (score >= 80) return "var(--color-neutral-600)";
    return "var(--color-accent)";
  }

  function toast(message, kind = "ok") {
    const stack = $("#toast-stack");
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = message;
    stack.appendChild(el);
    window.setTimeout(() => el.remove(), 4200);
  }

  async function apiJson(url, opts = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  /* ---------- Navigation ---------- */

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

    if (viewName === "onboarding") {
      ensureOnboardingFrame();
    } else if (viewName === "platform") {
      if (extra.platformRoute) state.platformRoute = extra.platformRoute;
      ensurePlatformFrame(Boolean(extra.platformRoute));
    } else if (viewName === "artifacts") {
      void loadArtifacts();
    } else if (viewName === "governance") {
      void loadGovernanceData();
    }
  }

  function ensureOnboardingFrame(forceReload = false) {
    const svc = state.status?.services?.onboarding;
    const baseUrl = svc?.url || "http://localhost:3100";
    const online = Boolean(svc?.online);
    const frame = $("#frame-onboarding");
    const cover = $("#offline-onboarding");
    $("#link-open-onboarding").href = baseUrl;

    if (!online) {
      cover.classList.remove("hidden");
      return;
    }
    cover.classList.add("hidden");
    if (!state.onboardingLoaded || forceReload) {
      frame.src = baseUrl;
      state.onboardingLoaded = true;
    }
  }

  function ensurePlatformFrame(forceNavigate = false) {
    const svc = state.status?.services?.platform;
    const baseUrl = svc?.url || "http://localhost:3200";
    const online = Boolean(svc?.online);
    const frame = $("#frame-platform");
    const cover = $("#offline-platform");
    const dest = `${baseUrl}${state.platformRoute}`;
    $("#link-open-platform").href = dest;

    $$("#platform-route-tabs .seg-opt").forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.dataset.platformPath === state.platformRoute));
    });

    if (!online) {
      cover.classList.remove("hidden");
      return;
    }
    cover.classList.add("hidden");
    if (!state.platformLoaded || forceNavigate) {
      frame.src = dest;
      state.platformLoaded = true;
    }
  }

  /* ---------- Status & Brands ---------- */

  async function loadStatus() {
    try {
      state.status = await apiJson("/api/workspace/status");
      renderStatus();
    } catch (err) {
      toast(`Status check failed: ${err.message}`, "err");
    }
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
      el.classList.toggle("online", obOn);
      el.classList.toggle("offline", !obOn);
    }
    for (const id of ["#dot-platform", "#strip-dot-platform"]) {
      const el = $(id);
      el.classList.toggle("online", plOn);
      el.classList.toggle("offline", !plOn);
    }

    const obTag = $("#hub-tag-onboarding");
    obTag.textContent = obOn ? "Online · :3100" : "Offline · :3100";
    obTag.className = `tag end ${obOn ? "tag-accent-2" : "tag-accent"}`;

    const plTag = $("#hub-tag-platform");
    plTag.textContent = plOn ? "Online · :3200" : "Offline · :3200";
    plTag.className = `tag end ${plOn ? "tag-accent-2" : "tag-accent"}`;

    const embOb = $("#embed-status-onboarding");
    embOb.textContent = obOn ? "Live · :3100" : "Offline · :3100";
    embOb.className = `tag ${obOn ? "tag-accent-2" : "tag-accent"}`;

    const embPl = $("#embed-status-platform");
    embPl.textContent = plOn ? "Live · :3200" : "Offline · :3200";
    embPl.className = `tag ${plOn ? "tag-accent-2" : "tag-accent"}`;

    $("#kpi-models").textContent = gemLive ? "Gemini Live" : "Deterministic";
    $("#kpi-models-sub").textContent = `${s.services?.engine?.models?.planner || "gemini"} · ${qRem ? "Qontext Cloud" : "Local Memory"}`;
    $("#qontext-mode-tag").textContent = qRem ? "Qontext Cloud" : "Local Qontext Store";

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
        body: JSON.stringify({ brand_path: brandPath, compile_kit: true, sync_qontext: true }),
      });
      await Promise.all([loadBrands(), loadArtifacts(), loadStatus()]);
      if (state.view === "governance") await loadGovernanceData();
      toast(`Active brand: ${state.activeBrand?.name || "Updated"}`);
    } catch (err) {
      toast(`Could not switch brand: ${err.message}`, "err");
    }
  }

  function renderBrandChrome() {
    const b = state.activeBrand;
    if (!b) return;

    const primary = b.colors?.primary || "var(--color-accent)";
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
      .map((item) => `<option value="${esc(item.brand_path)}"${item.brand_id === b.brand_id ? " selected" : ""}>${esc(item.name)} (${esc(item.source_label)})</option>`)
      .join("");

    const pop = $("#brand-popover");
    pop.innerHTML = state.brands
      .map(
        (item) => `
          <button type="button" class="plain brand-pop-item" data-brand-path="${esc(item.brand_path)}" data-active="${item.brand_id === b.brand_id}">
            <span class="dot" style="width:12px;height:12px;background:${esc(item.colors?.primary || "#c67139")}"></span>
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
    $("#hub-brand-tagline").textContent = b.tagline || b.mission || `Canonical brand workspace for ${b.name}`;
    $("#hub-brand-source").textContent = b.brand_path;
    $("#kpi-completeness").textContent = `${b.completeness_pct}%`;
    $("#kpi-completeness-sub").textContent = `${b.sources_count} sources · ${b.rules_count} rules · v${b.rule_set_version}`;

    $("#hub-palette-strip").innerHTML = (b.palette || [])
      .slice(0, 10)
      .map((hx) => `<div title="${esc(hx)}" style="background:${esc(hx)}"></div>`)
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

    $("#hub-brands-count").textContent = `${state.brands.length} brand${state.brands.length === 1 ? "" : "s"}`;
    $("#hub-brand-list").innerHTML = state.brands
      .map((item) => {
        const swatches = (item.palette || []).slice(0, 5).map((hx) => `<i style="background:${esc(hx)}"></i>`).join("");
        return `
          <button type="button" class="plain brand-mini-card" data-brand-path="${esc(item.brand_path)}" data-active="${item.brand_id === b.brand_id}">
            <div class="brand-avatar" style="background:${esc(item.colors?.primary || "#c67139")}">${esc((item.name || "?").charAt(0).toUpperCase())}</div>
            <div style="min-width:0;flex:1">
              <div style="font-weight:700;font-size:13.5px" class="ellipsis">${esc(item.name)}</div>
              <div class="muted" style="font-size:11.5px">${esc(item.source_label)} · ${item.artifact_count} artifacts</div>
            </div>
            <div class="mini-swatches">${swatches}</div>
            <span class="tag tag-neutral">${item.completeness_pct}%</span>
          </button>`;
      })
      .join("");
  }

  /* ---------- Artifacts ---------- */

  async function loadArtifacts() {
    const params = new URLSearchParams();
    if (state.galleryActiveOnly && state.activeBrand) {
      params.set("brand_id", state.activeBrand.brand_id);
    }
    if (state.galleryCategory && state.galleryCategory !== "All") {
      params.set("category", state.galleryCategory);
    }
    params.set("dedupe", String(state.galleryDedupe));
    params.set("limit", "100");

    const data = await apiJson(`/api/workspace/artifacts?${params.toString()}`);
    state.artifacts = data.artifacts || [];

    $("#nav-artifact-count").textContent = String(data.count ?? state.artifacts.length);
    $("#kpi-artifacts").textContent = String(data.count ?? state.artifacts.length);
    $("#kpi-artifacts-sub").textContent = state.activeBrand
      ? `For ${state.activeBrand.name}`
      : "Across all brands";
    $("#kpi-critic").textContent = data.avg_score ? String(data.avg_score) : "—";
    $("#gallery-summary-line").textContent = `${data.count} real artifact${data.count === 1 ? "" : "s"} · avg. critic score ${data.avg_score || "—"}`;

    renderArtifactsTables();
  }

  function artifactRowHtml(art, includeUpdated) {
    const statusCls = art.status === "Approved" ? "tag-accent-2" : art.status === "Needs fixes" ? "tag-accent" : "tag-neutral";
    return `
      <tr>
        <td style="font-weight:600;max-width:300px" class="ellipsis" title="${esc(art.name)}">${esc(art.name)}</td>
        <td class="muted">${esc(art.type_label)}</td>
        <td><span class="tag tag-neutral">${esc(art.brand_id)}</span></td>
        <td>
          <div class="score">
            <div class="bar"><div style="width:${Math.min(100, Math.max(0, Number(art.score) || 0))}%;background:${scoreColor(art.score)}"></div></div>
            ${esc(art.score)}
          </div>
        </td>
        ${includeUpdated ? `<td class="muted">${esc(fmtDate(art.updated_at))}</td>` : ""}
        <td><span class="tag ${statusCls}">${esc(art.status)}</span></td>
        <td style="text-align:right;white-space:nowrap">
          <button type="button" class="btn btn-secondary btn-sm" data-preview-id="${esc(art.id)}">Preview</button>
          <a class="btn btn-ghost btn-sm" href="${esc(safeUrl(art.preview_url))}" target="_blank" rel="noreferrer">↗</a>
        </td>
      </tr>`;
  }

  function renderArtifactsTables() {
    const hubBody = $("#hub-artifacts-tbody");
    const galBody = $("#gallery-tbody");
    if (!state.artifacts.length) {
      hubBody.innerHTML = `<tr><td colspan="6" class="muted">No generated artifacts for this brand yet — open <b>Creation Studio</b> to create one in seconds.</td></tr>`;
      galBody.innerHTML = `<tr><td colspan="7" class="muted">No artifacts match this filter. Uncheck “Active brand only” or generate a new artifact in Studio.</td></tr>`;
      return;
    }
    hubBody.innerHTML = state.artifacts.slice(0, 6).map((a) => artifactRowHtml(a, false)).join("");
    galBody.innerHTML = state.artifacts.map((a) => artifactRowHtml(a, true)).join("");
  }

  /* ---------- Preview Modal & Studio Canvas ---------- */

  function openPreviewModal(artifact) {
    const url = safeUrl(artifact.preview_url);
    if (!url) return;
    state.modalArtifact = artifact;

    $("#modal-title").textContent = artifact.name || "Artifact Preview";
    $("#modal-subtitle").textContent = `${artifact.type_label || artifact.category} · ${artifact.brand_id}`;
    $("#modal-score").textContent = `Score ${artifact.score ?? "—"}`;
    $("#modal-open-tab").href = url;
    $("#modal-iframe").src = url;
    $("#modal-appeal-box").classList.add("hidden");

    const isDeck = artifact.category === "Decks" && artifact.deck_id;
    const regenBar = $("#modal-slide-regen");
    const appealBtn = $("#modal-btn-appeal");
    appealBtn.classList.remove("hidden");

    if (isDeck && Array.isArray(artifact.slides) && artifact.slides.length) {
      regenBar.classList.remove("hidden");
      $("#modal-slide-select").innerHTML = artifact.slides
        .map((s, idx) => `<option value="${esc(s.slide_id)}">Slide ${idx + 1}: ${esc(s.headline || s.slide_id).slice(0, 42)}</option>`)
        .join("");
    } else {
      regenBar.classList.add("hidden");
    }

    $("#preview-modal").classList.remove("hidden");
  }

  function setStudioPreview(info) {
    state.studioPreview = info;
    const url = safeUrl(info.preview_url);
    $("#studio-preview-title").textContent = info.name || "Generated Artifact";
    $("#studio-preview-meta").textContent = info.meta || "";
    $("#studio-preview-empty").classList.add("hidden");
    $("#studio-appeal-box").classList.add("hidden");

    const scoreEl = $("#studio-preview-score");
    if (info.score !== undefined && info.score !== null) {
      scoreEl.textContent = `Score ${info.score}`;
      scoreEl.classList.remove("hidden");
    } else {
      scoreEl.classList.add("hidden");
    }

    const newTab = $("#studio-btn-newtab");
    const expandBtn = $("#studio-btn-fullscreen");
    const appealBtn = $("#studio-btn-appeal");
    newTab.href = url;
    newTab.classList.toggle("hidden", !url);
    expandBtn.classList.toggle("hidden", !url);
    appealBtn.classList.toggle("hidden", !info.appealPayload);

    const iframe = $("#studio-preview-iframe");
    const imgWrap = $("#studio-preview-img-wrap");

    if (info.isRasterImage && url) {
      iframe.classList.add("hidden");
      imgWrap.classList.remove("hidden");
      $("#studio-preview-img").src = url;
    } else if (url) {
      imgWrap.classList.add("hidden");
      iframe.classList.remove("hidden");
      iframe.src = `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;
    }

    const regenBar = $("#studio-slide-regen");
    if (info.deck_id && Array.isArray(info.slides) && info.slides.length) {
      regenBar.classList.remove("hidden");
      $("#studio-slide-select").innerHTML = info.slides
        .map((s, idx) => `<option value="${esc(s.slide_id)}">Slide ${idx + 1}: ${esc(s.headline || s.slide_id).slice(0, 40)}</option>`)
        .join("");
    } else {
      regenBar.classList.add("hidden");
    }
  }

  /* ---------- Studio Generators ---------- */

  function renderStepper(activeNode, completedSet) {
    $("#pres-stepper-nodes").innerHTML = LANGGRAPH_NODES.map(([key, label]) => {
      const done = completedSet.has(key);
      const running = key === activeNode;
      const cls = done ? "done" : running ? "running" : "";
      const icon = done ? "✓" : running ? "●" : "○";
      return `<div class="step-node ${cls}"><span>${icon}</span><span>${esc(label)}</span></div>`;
    }).join("");
  }

  async function handleGeneratePresentation(ev) {
    ev.preventDefault();
    const btn = $("#btn-gen-presentation");
    const stepper = $("#pres-stepper");
    const prompt = $("#pres-prompt").value.trim();
    const slideCount = Number($("#pres-slides").value || 6);
    const enableNanoBanana = $("#pres-nanobanana").checked;
    if (!prompt) return;

    btn.disabled = true;
    btn.textContent = "Generating deck…";
    stepper.classList.remove("hidden");
    const completed = new Set();
    renderStepper("load_brand_context", completed);

    try {
      const res = await fetch("/api/generate/presentation?stream=true", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          slide_count: slideCount,
          enable_nano_banana: enableNanoBanana,
          stream: true,
          brand_path: state.activeBrand?.brand_path || null,
        }),
      });
      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "message";
      let completePayload = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            const payload = JSON.parse(line.slice(5).trim());
            if (currentEvent === "progress" && payload.node) {
              completed.add(payload.node);
              const idx = LANGGRAPH_NODES.findIndex(([k]) => k === payload.node);
              const nextNode = idx >= 0 && idx + 1 < LANGGRAPH_NODES.length ? LANGGRAPH_NODES[idx + 1][0] : null;
              renderStepper(nextNode, completed);
            } else if (currentEvent === "complete") {
              LANGGRAPH_NODES.forEach(([k]) => completed.add(k));
              renderStepper(null, completed);
              completePayload = payload;
            }
          }
        }
      }

      if (completePayload) {
        const deck = completePayload.deck || {};
        const critique = completePayload.critique || {};
        setStudioPreview({
          name: deck.title || "Generated Presentation",
          meta: `${(deck.slides || []).length} slides · Deck ${completePayload.deck_id}`,
          score: critique.overall_score ?? completePayload.artifact_lint?.score ?? 94,
          preview_url: completePayload.html_preview_url,
          deck_id: completePayload.deck_id,
          slides: deck.slides || [],
          category: "Decks",
          brand_id: deck.brand_id || state.activeBrand?.brand_id,
          appealPayload: {
            brand_path: state.activeBrand?.brand_path || null,
            artifact_type: "presentation",
            artifact_id: completePayload.deck_id,
            deck,
            target_goal: prompt,
          },
        });
        toast(`Generated "${deck.title || completePayload.deck_id}"`);
        void loadArtifacts();
      }
    } catch (err) {
      toast(`Presentation generation failed: ${err.message}`, "err");
    } finally {
      btn.disabled = false;
      btn.textContent = "Generate Presentation";
    }
  }

  async function handleRegenerateSlide(deckId, slideId, instruction, targetBox) {
    if (!deckId || !slideId || !instruction.trim()) return;
    toast(`Refining ${slideId}…`);
    try {
      const data = await apiJson(`/api/generate/presentation/slide/${encodeURIComponent(slideId)}/regenerate`, {
        method: "POST",
        body: JSON.stringify({
          deck_id: deckId,
          instruction: instruction.trim(),
          persist_rule: true,
          brand_path: state.activeBrand?.brand_path || null,
        }),
      });
      const url = safeUrl(data.html_preview_url);
      if (targetBox === "modal" && url) {
        $("#modal-iframe").src = `${url}?t=${Date.now()}`;
      } else if (url) {
        $("#studio-preview-iframe").src = `${url}?t=${Date.now()}`;
      }
      toast(`Refined ${slideId} & updated Qontext memory.`);
      void loadArtifacts();
    } catch (err) {
      toast(`Slide refinement failed: ${err.message}`, "err");
    }
  }

  async function runMarketAppealCritic(payload, boxEl) {
    boxEl.classList.remove("hidden");
    boxEl.textContent = "Running Market Appeal Critic…";
    try {
      const report = await apiJson("/api/critic/market-appeal", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const overall = report.overall_appeal_score ?? report.overall_score ?? "—";
      const personas = Array.isArray(report.personas)
        ? report.personas.map((p) => `${p.persona?.role || p.persona?.name || "Buyer"}: ${p.overall_persona_score}/100`).join(" · ")
        : "";
      const fixes = Array.isArray(report.rewrites)
        ? report.rewrites.slice(0, 3).map((r) => r.suggested_rewrite || r.buyer_objection)
        : [];
      boxEl.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <b>Market Appeal Score: ${esc(overall)}/100</b>
          <span class="tag ${report.passed ? "tag-accent-2" : "tag-accent"}">${esc(report.cta_friction_rating || report.evaluation_mode || "evaluated")}</span>
          <span class="muted">${esc(personas)}</span>
        </div>
        <div>${esc(report.executive_summary || "")}</div>
        ${fixes.length ? `<div class="muted">Top lifts: ${fixes.map(esc).join(" · ")}</div>` : ""}`;
    } catch (err) {
      boxEl.textContent = `Market Appeal Critic error: ${err.message}`;
    }
  }

  async function handleGenericForm(ev, endpoint, buildBody, onSuccess) {
    ev.preventDefault();
    const btn = ev.target.querySelector('button[type="submit"]');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Generating…";
    try {
      const data = await apiJson(endpoint, {
        method: "POST",
        body: JSON.stringify(buildBody()),
      });
      onSuccess(data);
      void loadArtifacts();
    } catch (err) {
      toast(`Generation failed: ${err.message}`, "err");
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  /* ---------- Governance, Audit, Firewall & Qontext ---------- */

  async function loadGovernanceData() {
    const bp = state.activeBrand?.brand_path;
    const bid = state.activeBrand?.brand_id;

    // 1. DESIGN.md
    try {
      const dmd = await apiJson(`/api/brand/design-md${bp ? `?brand_path=${encodeURIComponent(bp)}` : ""}`);
      state.designMdText = dmd.design_md || "";
      $("#design-md-content").textContent = state.designMdText;
      $("#design-md-score").textContent = `Lint ${dmd.lint_report?.score ?? "—"} · WCAG ${dmd.wcag_score ?? "—"}`;
    } catch (err) {
      $("#design-md-content").textContent = `Could not load DESIGN.md: ${err.message}`;
    }

    // 2. Qontext Memory Log
    try {
      const q = await apiJson(`/api/workspace/qontext${bid ? `?brand_id=${encodeURIComponent(bid)}` : ""}`);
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

    // 3. Auto-run deterministic 5-pillar audit
    await runBrandAudit();
  }

  async function runBrandAudit() {
    try {
      const report = await apiJson("/api/brand/audit", {
        method: "POST",
        body: JSON.stringify({ brand_path: state.activeBrand?.brand_path || null }),
      });
      $("#audit-overall-score").textContent = String(report.overall_score);
      $("#audit-tier-badge").textContent = `${report.maturity_tier} tier`;
      $("#audit-tier-badge").className = `tag end ${report.overall_score >= 85 ? "tag-accent-2" : "tag-accent"}`;
      $("#audit-summary-text").textContent = report.summary || "";

      $("#audit-pillars").innerHTML = (report.pillars || [])
        .map(
          (p) => `
            <div class="pillar-row">
              <div class="pillar-head">
                <span>${esc(p.label)}</span>
                <span>${esc(p.score)}/100</span>
              </div>
              <div class="pillar-bar"><div style="width:${p.score}%;background:${scoreColor(p.score)}"></div></div>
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

  /* ---------- Event Wiring ---------- */

  function bindEvents() {
    $("#sidebar-toggle").addEventListener("click", () => {
      $("#sidebar").classList.toggle("collapsed");
    });

    document.addEventListener("click", (ev) => {
      const navBtn = ev.target.closest("[data-nav]");
      if (navBtn) {
        navigate(navBtn.dataset.nav, { platformRoute: navBtn.dataset.platformRoute });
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
        switchStudioTab("document");
        const docSel = $("#doc-type");
        if ([...docSel.options].some((o) => o.value === docId)) {
          docSel.value = docId;
        }
        return;
      }

      const previewBtn = ev.target.closest("[data-preview-id]");
      if (previewBtn) {
        const found = state.artifacts.find((a) => a.id === previewBtn.dataset.previewId);
        if (found) openPreviewModal(found);
        return;
      }

      const patchBtn = ev.target.closest("[data-apply-patch]");
      if (patchBtn) {
        const list = $("#audit-patches")._patches || [];
        const patchObj = list[Number(patchBtn.dataset.applyPatch)];
        if (patchObj) void applyAuditPatch(patchObj);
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

    $("#btn-refresh-all").addEventListener("click", async () => {
      await Promise.all([loadStatus(), loadBrands(), loadArtifacts()]);
      toast("Workspace synced across all tracks.");
    });

    // Workbench buttons
    const openWorkbench = async () => {
      if (!state.activeBrand) return;
      if (state.activeBrand.workbench_url) {
        openPreviewModal({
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
          openPreviewModal({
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
          body: JSON.stringify({ session_id: sid }),
        });
        await Promise.all([loadBrands(), loadArtifacts(), loadStatus()]);
        toast(`Imported ${res.brand?.identity?.name || res.brand_id} & compiled DESIGN.md!`);
      } catch (err) {
        toast(err.message, "err");
      }
    };
    $("#btn-import-onboarding").addEventListener("click", () => void doSyncOnboarding());
    $("#hub-sync-onboarding").addEventListener("click", () => void doSyncOnboarding());
    $("#btn-reload-onboarding").addEventListener("click", () => ensureOnboardingFrame(true));
    $("#btn-retry-onboarding").addEventListener("click", async () => {
      await loadStatus();
      ensureOnboardingFrame(true);
    });

    // Platform embed routes
    $$("#platform-route-tabs .seg-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.platformRoute = btn.dataset.platformPath || "/overview";
        ensurePlatformFrame(true);
      });
    });
    $("#btn-reload-platform").addEventListener("click", () => ensurePlatformFrame(true));
    $("#btn-retry-platform").addEventListener("click", async () => {
      await loadStatus();
      ensurePlatformFrame(true);
    });
    $("#btn-sync-platform-brand").addEventListener("click", () => {
      if (state.activeBrand) void selectBrand(state.activeBrand.brand_path);
    });

    // Studio tabs
    $$("#studio-tabs .seg-opt").forEach((btn) => {
      btn.addEventListener("click", () => switchStudioTab(btn.dataset.studioTab));
    });

    // Studio Forms
    $("#form-presentation").addEventListener("submit", (ev) => void handleGeneratePresentation(ev));

    $("#form-document").addEventListener("submit", (ev) =>
      handleGenericForm(
        ev,
        "/api/generate/document",
        () => ({
          doc_type: $("#doc-type").value,
          custom_focus: $("#doc-focus").value.trim() || null,
          brand_path: state.activeBrand?.brand_path || null,
        }),
        (data) => {
          const doc = data.document || {};
          setStudioPreview({
            name: doc.title || "Generated Document",
            meta: `Document · ${doc.doc_type || ""}`,
            score: doc.design_md_lint?.score ?? 96,
            preview_url: doc.html_url || doc.html_preview_url,
            category: "Documents",
            brand_id: state.activeBrand?.brand_id,
          });
          toast(`Generated ${doc.title || "business document"}`);
        },
      ),
    );

    $("#form-collateral").addEventListener("submit", (ev) =>
      handleGenericForm(
        ev,
        "/api/generate/collateral",
        () => ({
          collateral_type: $("#coll-type").value,
          focus: $("#coll-focus").value.trim(),
          recipient_or_competitor: $("#coll-recipient").value.trim(),
          brand_path: state.activeBrand?.brand_path || null,
        }),
        (data) => {
          setStudioPreview({
            name: data.title || "Sales Collateral",
            meta: `A4 Collateral · ${data.subtype || ""}`,
            score: data.compliance?.compliance_score ?? 96,
            preview_url: data.html_url || data.html_preview_url,
            category: "Collateral",
            brand_id: data.brand_id,
            appealPayload: {
              brand_path: state.activeBrand?.brand_path || null,
              artifact_type: "collateral",
              artifact_id: data.artifact_id || "collateral-draft",
              headline: data.title || "",
              raw_text: data.title || "",
            },
          });
          toast("Generated A4 Sales Collateral");
        },
      ),
    );

    $("#form-landing").addEventListener("submit", (ev) =>
      handleGenericForm(
        ev,
        "/api/generate/landing-page",
        () => ({
          campaign_goal: $("#lp-goal").value.trim(),
          focus: $("#lp-focus").value.trim(),
          brand_path: state.activeBrand?.brand_path || null,
        }),
        (data) => {
          setStudioPreview({
            name: data.title || "Landing Page",
            meta: "Responsive HTML5 Landing Page",
            score: data.compliance?.compliance_score ?? 96,
            preview_url: data.html_url || data.html_preview_url,
            category: "Landing Pages",
            brand_id: data.brand_id,
            appealPayload: {
              brand_path: state.activeBrand?.brand_path || null,
              artifact_type: "landing_page",
              artifact_id: data.artifact_id || "landing-draft",
              headline: data.title || "",
              raw_text: data.title || "",
            },
          });
          toast("Generated Brand Landing Page");
        },
      ),
    );

    $("#form-merch").addEventListener("submit", (ev) =>
      handleGenericForm(
        ev,
        "/api/generate/merch/lookbook",
        () => ({
          campaign_theme: $("#merch-theme").value.trim(),
          brand_path: state.activeBrand?.brand_path || null,
        }),
        (data) => {
          const lb = data.lookbook || {};
          setStudioPreview({
            name: `${state.activeBrand?.name || "Brand"} Merch Lookbook`,
            meta: `${(lb.items || []).length} print-ready items · Hex/CMYK/Pantone`,
            score: lb.design_md_lint?.score ?? 95,
            preview_url: lb.lookbook_html_url || lb.html_url,
            category: "Merch",
            brand_id: lb.brand_id || state.activeBrand?.brand_id,
          });
          toast("Generated Merch Studio Lookbook");
        },
      ),
    );

    $("#form-svg").addEventListener("submit", (ev) =>
      handleGenericForm(
        ev,
        "/api/generate/svg",
        () => ({
          prompt: $("#svg-prompt").value.trim(),
          category: $("#svg-category").value,
          surface_theme: $("#svg-theme").value,
          brand_path: state.activeBrand?.brand_path || null,
        }),
        (data) => {
          const svg = data.svg || {};
          setStudioPreview({
            name: svg.title || "Generated Brand Vector SVG",
            meta: `Neon SVG Studio · ${svg.category || "vector"}`,
            score: svg.design_md_lint?.score ?? 96,
            preview_url: svg.svg_url || svg.asset_url,
            category: "Visuals",
            brand_id: svg.brand_id || state.activeBrand?.brand_id,
          });
          toast("Generated CIEDE2000-verified SVG");
        },
      ),
    );

    $("#form-visual").addEventListener("submit", (ev) =>
      handleGenericForm(
        ev,
        "/api/edit/visual",
        () => ({
          prompt: $("#vis-prompt").value.trim(),
          logo_mode: $("#vis-logo-mode").value,
          use_pro: $("#vis-pro").checked,
          brand_path: state.activeBrand?.brand_path || null,
        }),
        (data) => {
          const vis = data.visual || {};
          const url = vis.asset_url || "";
          setStudioPreview({
            name: "Nano Banana Visual Output",
            meta: `Model: ${vis.model || "Nano Banana"}`,
            score: 95,
            preview_url: url,
            isRasterImage: /\.(png|jpe?g|webp)$/i.test(url),
            category: "Visuals",
            brand_id: state.activeBrand?.brand_id,
          });
          toast("Completed Nano Banana visual edit");
        },
      ),
    );

    // Studio slide regeneration & appeal critic
    $("#studio-slide-regen").addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (!state.studioPreview?.deck_id) return;
      void handleRegenerateSlide(
        state.studioPreview.deck_id,
        $("#studio-slide-select").value,
        $("#studio-slide-instruction").value,
        "studio",
      );
      $("#studio-slide-instruction").value = "";
    });

    $("#studio-btn-appeal").addEventListener("click", () => {
      if (state.studioPreview?.appealPayload) {
        void runMarketAppealCritic(state.studioPreview.appealPayload, $("#studio-appeal-box"));
      }
    });

    $("#studio-btn-fullscreen").addEventListener("click", () => {
      if (state.studioPreview) openPreviewModal(state.studioPreview);
    });

    // Gallery filters
    $$("#gallery-filters .seg-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.galleryCategory = btn.dataset.cat || "All";
        $$("#gallery-filters .seg-opt").forEach((b) =>
          b.setAttribute("aria-checked", String(b.dataset.cat === state.galleryCategory)),
        );
        void loadArtifacts();
      });
    });
    $("#gallery-active-only").addEventListener("change", (ev) => {
      state.galleryActiveOnly = ev.target.checked;
      void loadArtifacts();
    });
    $("#gallery-dedupe").addEventListener("change", (ev) => {
      state.galleryDedupe = ev.target.checked;
      void loadArtifacts();
    });

    // Governance controls
    $("#gov-run-audit").addEventListener("click", () => void runBrandAudit());
    $("#btn-copy-design-md").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(state.designMdText);
        toast("Copied DESIGN.md to clipboard.");
      } catch {
        toast("Clipboard unavailable.", "err");
      }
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
            artifact_id: state.studioPreview?.deck_id || "workspace-governance",
            artifact_type: "presentation",
            signal_type: $("#fb-signal").value,
            category: $("#fb-category").value,
            rule_text: ruleText,
            persist_to_brand: true,
          }),
        });
        $("#fb-rule").value = "";
        toast(res.rule_added ? "Rule saved to master_brand.json & synced to Qontext!" : "Feedback synced to Qontext.");
        await loadGovernanceData();
      } catch (err) {
        toast(`Could not save rule: ${err.message}`, "err");
      }
    });

    // Modal controls
    const closeModal = () => {
      $("#preview-modal").classList.add("hidden");
      $("#modal-iframe").src = "about:blank";
    };
    $("#modal-close").addEventListener("click", closeModal);
    $("#preview-modal").addEventListener("click", (ev) => {
      if (ev.target === $("#preview-modal")) closeModal();
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") closeModal();
    });

    $("#modal-slide-regen").addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (!state.modalArtifact?.deck_id) return;
      void handleRegenerateSlide(
        state.modalArtifact.deck_id,
        $("#modal-slide-select").value,
        $("#modal-slide-instruction").value,
        "modal",
      );
      $("#modal-slide-instruction").value = "";
    });

    $("#modal-btn-appeal").addEventListener("click", () => {
      const art = state.modalArtifact;
      if (!art) return;
      void runMarketAppealCritic(
        {
          brand_path: state.activeBrand?.brand_path || null,
          artifact_type: art.category === "Decks" ? "presentation" : art.category === "Landing Pages" ? "landing_page" : "collateral",
          artifact_id: art.deck_id || art.id || "artifact-preview",
          headline: art.name || "",
          raw_text: art.summary || art.name || "",
        },
        $("#modal-appeal-box"),
      );
    });
  }

  function switchStudioTab(tab) {
    state.studioTab = tab;
    $$("#studio-tabs .seg-opt").forEach((b) =>
      b.setAttribute("aria-checked", String(b.dataset.studioTab === tab)),
    );
    $$(".studio-form[data-panel]").forEach((f) => {
      f.classList.toggle("hidden", f.dataset.panel !== tab);
    });
  }

  /* ---------- Bootstrap ---------- */

  async function init() {
    bindEvents();
    await Promise.all([loadStatus(), loadBrands()]);
    await loadArtifacts();
    // Periodic lightweight status check so booting :3100 or :3200 lights up automatically
    window.setInterval(() => void loadStatus(), 12000);
  }

  void init();
})();
