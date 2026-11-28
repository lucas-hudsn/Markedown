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
  };

  const CANONICAL_STAGES = [
    ["load_context", "1. Load brand & Qontext context"],
    ["plan_artifact", "2. Plan artifact spec & outline"],
    ["human_plan_gate", "3. Human plan checkpoint"],
    ["generate_draft", "4. Generate brand-locked draft"],
    ["deterministic_gate", "5. Deterministic DESIGN.md & CIEDE2000"],
    ["multimodal_and_appeal_gate", "6. Vision QA & Market Appeal"],
    ["gemini_decision_gate", "7. Gemini Decision Router"],
    ["human_review_gate", "8. Human review & Finalize"],
  ];

  const STAGE_ORDER = CANONICAL_STAGES.map(([key]) => key);

  const REVIEW_MODE_HELPERS = {
    autonomous:
      "Gemini Decision Router auto-repairs up to 2x & publishes high-confidence outputs; auto-escalates low confidence or blockers to you.",
    final_approval:
      "Runs all automated gates & targeted repairs, then pauses at the Final Approval drawer before publishing or syncing Qontext.",
    staged_checkpoints:
      "Pauses after Plan for editable outline/spec approval, then pauses again after Decision Gate for final human sign-off.",
  };

  const PIPELINE_META = {
    presentation: {
      tab: "presentation",
      label: "Slide Deck",
      category: "Decks",
      ruleCategory: "presentation",
      appealType: "presentation",
    },
    business_document: {
      tab: "document",
      label: "Business Document",
      category: "Documents",
      ruleCategory: "document",
      appealType: "document",
    },
    sales_collateral: {
      tab: "collateral",
      label: "Sales Collateral",
      category: "Collateral",
      ruleCategory: "copywriting",
      appealType: "collateral",
    },
    landing_page: {
      tab: "landing",
      label: "Landing Page",
      category: "Landing Pages",
      ruleCategory: "copywriting",
      appealType: "landing_page",
    },
    merch_pack: {
      tab: "merch",
      label: "Merch Lookbook",
      category: "Merch",
      ruleCategory: "visual",
      appealType: "merch",
    },
    brand_svg: {
      tab: "svg",
      label: "Neon SVG",
      category: "Visuals",
      ruleCategory: "visual",
      appealType: "visual",
    },
    visual_asset: {
      tab: "visual",
      label: "Nano Banana Edit",
      category: "Visuals",
      ruleCategory: "visual",
      appealType: "visual",
    },
    motion_reel: {
      tab: "motion",
      label: "Motion Reel",
      category: "Motion",
      ruleCategory: "visual",
      appealType: "visual",
    },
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

  const MERCH_BASE_TEMPLATE_TYPES = new Set(MERCH_ITEM_TYPES.map(([k]) => k));
  const LANDING_BASE_TEMPLATE_TYPES = new Set(["landing_hero", "slide_visual"]);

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

  const PENDING_STATUSES = new Set([
    "awaiting_plan_approval",
    "awaiting_final_approval",
    "escalated_to_human",
  ]);

  const READINESS_PILLARS = [
    ["core_identity", "Core Identity"],
    ["target_market_icp", "Target Market & ICP"],
    ["visual_accessibility", "Visual & WCAG"],
    ["typography_hierarchy", "Typography & Scale"],
    ["voice_messaging_proofs", "Voice & Proofs"],
    ["guardrails_constraints", "Guardrails & Avoids"],
  ];

  const ADVISOR_LENS_META = [
    ["audience_fit", "Audience Fit"],
    ["color_consistency", "Color & WCAG"],
    ["typography_hierarchy", "Typography"],
    ["voice_differentiation", "Voice & Proof"],
    ["cross_source_drift", "Cross-Source Drift"],
    ["strategic_completeness", "Strategic Depth"],
  ];

  const ADVISOR_LENS_SHORT = Object.fromEntries(ADVISOR_LENS_META);

  const REVIEW_MODE_LABELS = {
    autonomous: "Autonomous",
    final_approval: "Final Approval",
    staged_checkpoints: "Staged",
  };

  const state = {
    view: "hub",
    brands: [],
    activeBrand: null,
    status: null,
    artifacts: [],
    pendingRuns: [],
    pendingCount: 0,
    workflowRuns: [],
    runsActiveOnly: true,
    galleryCategory: "All",
    galleryActiveOnly: true,
    galleryDedupe: true,
    studioTab: "presentation",
    studioViewport: "fit",
    reviewMode: "autonomous",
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
    activeRun: null,
    studioBeforeAfter: "after",
    studioPreview: null,
    modalArtifact: null,
    modalRun: null,
    modalBeforeAfter: "after",
    designMdText: "",
    advisorReport: null,
    advisorLoading: false,
    advisorFilter: "all",
    advisorRecMap: new Map(),
    appliedAdvisorIds: new Set(),
    advisorChatHistory: [],
    advisorChatMessages: [],
    advisorOverrideBrand: null,
    advisorPersistedPath: null,
    hasAdvisorOverride: false,
    embedRefreshInFlight: false,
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
    if (!s || s.includes("..") || /[\r\n\0]/.test(s)) return "";
    if (
      s.startsWith("/outputs/") ||
      s.startsWith("/app/") ||
      s.startsWith("/base-templates/")
    ) {
      return s;
    }
    if (/^https?:\/\/(localhost|127\.0\.0\.1):(3100|3200|8000)(\/|$)/i.test(s)) {
      return s;
    }
    return "";
  }

  function isRasterUrl(url) {
    return /\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(String(url ?? ""));
  }

  function isSvgUrl(url) {
    return /\.svg(\?.*)?$/i.test(String(url ?? ""));
  }

  function safeHex(val, fallback = "#c67139") {
    const s = String(val ?? "").trim();
    return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s) ? s : fallback;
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
    return { docType: allowed.has("offer") ? "offer" : availableOptions?.[0] || "offer", mapped: true };
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    try {
      const d = new Date(iso);
      return d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return String(iso);
    }
  }

  function scoreColor(score) {
    const n = Number(score) || 0;
    if (n >= 90) return "var(--color-accent-2)";
    if (n >= 80) return "var(--color-neutral-600)";
    return "var(--color-accent)";
  }

  function statusTagClass(status) {
    const s = String(status || "").toLowerCase();
    if (s === "approved") return "tag-accent-2";
    if (s === "awaiting approval" || s === "awaiting_final_approval" || s === "awaiting_plan_approval") {
      return "tag-warn";
    }
    if (s === "escalated" || s === "escalated_to_human") return "tag-accent";
    if (s === "rejected" || s === "needs fixes" || s === "failed") return "tag-danger";
    return "tag-neutral";
  }

  function humanRunStatusLabel(status) {
    const map = {
      queued: "Queued",
      running: "Running",
      awaiting_plan_approval: "Plan Gate",
      awaiting_final_approval: "Awaiting Approval",
      escalated_to_human: "Escalated",
      approved: "Approved",
      rejected: "Rejected",
      failed: "Failed",
    };
    return map[status] || status || "In review";
  }

  function verdictTagClass(verdict) {
    switch (verdict) {
      case "APPROVE":
        return "tag-accent-2";
      case "AUTO_REVISE":
        return "tag-warn";
      case "ESCALATE_TO_HUMAN":
        return "tag-accent";
      case "REJECT":
        return "tag-danger";
      default:
        return "tag-neutral";
    }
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

  /* ---------- Text / Payload Extractors ---------- */

  function stripHtmlToText(htmlStr) {
    if (!htmlStr || typeof htmlStr !== "string") return "";
    const noStyle = htmlStr
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ");
    return noStyle.replace(/\s+/g, " ").trim().slice(0, 6000);
  }

  function flattenCopyList(items) {
    if (!Array.isArray(items)) return [];
    const out = [];
    for (const item of items) {
      if (typeof item === "string" && item.trim()) {
        out.push(item.trim());
      } else if (item && typeof item === "object") {
        const parts = [
          item.heading,
          item.title,
          item.label,
          item.headline,
          item.metric,
          item.value,
          item.description,
          item.body,
          item.copy,
          item.detail,
          item.advantage,
          item.our_edge,
          item.summary,
        ].filter((v) => typeof v === "string" && v.trim());
        if (parts.length) out.push(parts.join(" — "));
      }
    }
    return out;
  }

  function getRunPayload(run) {
    const fin = run?.final_payload && Object.keys(run.final_payload).length ? run.final_payload : null;
    const drf = run?.draft_payload && Object.keys(run.draft_payload).length ? run.draft_payload : null;
    return { ...(drf || {}), ...(fin || {}) };
  }

  function extractRunPreviewUrl(run) {
    if (!run) return "";
    const p = getRunPayload(run);
    const lb = p.lookbook || {};
    const doc = p.document || {};
    const svg = p.svg || {};
    const vis = p.visual || {};
    const motion = p.motion || {};
    const candidates = [
      run.preview_url,
      p.preview_url,
      p.html_preview_url,
      p.html_url,
      p.lookbook_html_url,
      lb.lookbook_html_url,
      lb.html_url,
      doc.html_url,
      doc.html_preview_url,
      p.svg_url,
      svg.svg_url,
      svg.asset_url,
      p.asset_url,
      vis.asset_url,
      motion.html_preview_url,
      motion.preview_url,
      motion.video_url,
      motion.svg_url,
      p.mockup_url,
    ];
    for (const c of candidates) {
      const safe = safeUrl(c);
      if (safe) return safe;
    }
    return "";
  }

  function extractRunBeforeUrl(run) {
    if (!run) return "";
    const p = getRunPayload(run);
    const candidates = [
      run.before_preview_url,
      p.before_preview_url,
      p.base_image_url,
      run.params?.base_image_url,
    ];
    for (const c of candidates) {
      const safe = safeUrl(c);
      if (safe) return safe;
    }
    return "";
  }

  function extractRunTitle(run) {
    if (!run) return "Generated Artifact";
    const p = getRunPayload(run);
    const plan = run.plan_payload || {};
    const meta = PIPELINE_META[run.pipeline_type] || { label: run.pipeline_type };
    return (
      p.deck?.title ||
      p.document?.title ||
      p.svg?.title ||
      p.title ||
      p.headline ||
      plan.title ||
      plan.headline ||
      plan.campaign_theme ||
      run.params?.campaign_theme ||
      run.params?.campaign_goal ||
      run.params?.focus ||
      run.params?.custom_focus ||
      `${run.brand_name || state.activeBrand?.name || "Brand"} ${meta.label}`
    );
  }

  function extractAppealPayloadFromRun(run) {
    if (!run) return null;
    const meta = PIPELINE_META[run.pipeline_type] || {};
    const p = getRunPayload(run);
    const plan = run.plan_payload || {};
    const brandPath = run.brand_path || state.activeBrand?.brand_path || null;
    const artifactId = p.deck_id || p.artifact_id || p.document?.doc_id || run.run_id || "artifact-draft";

    if (run.pipeline_type === "presentation") {
      const deck = p.deck || (Array.isArray(p.slides) ? p : null);
      if (deck && Array.isArray(deck.slides) && deck.slides.length) {
        return {
          brand_path: brandPath,
          artifact_type: "presentation",
          artifact_id: artifactId,
          deck,
          target_goal: run.params?.prompt || plan.title || "",
        };
      }
    }

    const headline =
      p.headline ||
      p.hero_headline ||
      p.title ||
      p.document?.title ||
      plan.headline ||
      plan.title ||
      "";
    const cta =
      p.cta ||
      p.primary_cta ||
      p.hero_cta ||
      p.cta_label ||
      p.cta_text ||
      plan.cta ||
      "";

    const sectionList = [
      ...flattenCopyList(p.sections),
      ...flattenCopyList(p.value_pillars),
      ...flattenCopyList(p.pillars),
      ...flattenCopyList(p.use_cases),
      ...flattenCopyList(p.proof_metrics),
      ...flattenCopyList(p.metrics),
      ...flattenCopyList(p.talking_points),
      ...flattenCopyList(p.battlecard_rows),
      ...flattenCopyList(p.highlights),
      ...flattenCopyList(p.bullets),
      ...flattenCopyList(p.document?.sections),
      ...flattenCopyList(plan.sections),
    ];

    const directTextParts = [
      p.raw_text,
      p.copy_text,
      p.body_copy,
      p.full_copy,
      p.executive_summary,
      p.summary,
      p.subtitle,
      p.subheadline,
      p.hero_subheadline,
      p.value_proposition,
      p.document?.summary,
      headline,
      cta ? `CTA: ${cta}` : "",
      ...sectionList,
    ].filter((s) => typeof s === "string" && s.trim());

    let rawText = directTextParts.join("\n").trim();
    if (rawText.length < 120) {
      const htmlBlob = p.html || p.html_content || p.rendered_html || p.document?.html || "";
      const extracted = stripHtmlToText(htmlBlob);
      if (extracted) {
        rawText = [rawText, extracted].filter(Boolean).join("\n").trim();
      }
    }
    if (!rawText) {
      rawText = [
        extractRunTitle(run),
        run.params?.focus,
        run.params?.campaign_goal,
        run.params?.prompt,
      ]
        .filter(Boolean)
        .join(" — ");
    }

    return {
      brand_path: brandPath,
      artifact_type: meta.appealType || "collateral",
      artifact_id: artifactId,
      headline: String(headline || extractRunTitle(run)),
      sections: sectionList.slice(0, 16),
      cta: String(cta || ""),
      raw_text: rawText.slice(0, 6000),
      target_goal: String(
        run.params?.campaign_goal || run.params?.focus || run.params?.prompt || "",
      ),
    };
  }

  function getPlanTitleKey(run) {
    const plan = run?.plan_payload || {};
    const pt = run?.pipeline_type;
    if (pt === "landing_page" || pt === "sales_collateral" || pt === "motion_reel") {
      return "headline" in plan ? "headline" : "title";
    }
    if (pt === "merch_pack") {
      return "campaign_theme" in plan ? "campaign_theme" : "title";
    }
    if (pt === "visual_asset") {
      return "prompt" in plan ? "prompt" : "title";
    }
    if (pt === "presentation" || pt === "business_document" || pt === "brand_svg") {
      return "title";
    }
    if ("headline" in plan) return "headline";
    if ("campaign_theme" in plan) return "campaign_theme";
    if ("prompt" in plan) return "prompt";
    return "title";
  }

  function getPlanTitleValue(run) {
    const plan = run?.plan_payload || {};
    const key = getPlanTitleKey(run);
    const primary = plan[key];
    if (typeof primary === "string" && primary.trim()) return primary;
    return (
      plan.title ||
      plan.headline ||
      plan.campaign_theme ||
      plan.prompt ||
      plan.goal ||
      extractRunTitle(run)
    );
  }

  function extractMerchAnimateAssetUrl(run) {
    if (!run) return "";
    const p = getRunPayload(run);
    const draft = run.draft_payload || {};
    const fin = run.final_payload || {};
    const heroCandidates = [
      p.hero_mockup_url,
      p.lookbook?.hero_mockup_url,
      fin.hero_mockup_url,
      draft.hero_mockup_url,
      draft.lookbook?.hero_mockup_url,
    ];
    const items = [
      ...(Array.isArray(p.lookbook?.items) ? p.lookbook.items : []),
      ...(Array.isArray(p.items) ? p.items : []),
      ...(Array.isArray(draft.lookbook?.items) ? draft.lookbook.items : []),
      ...(Array.isArray(draft.items) ? draft.items : []),
    ].filter((item) => item && typeof item === "object");

    // 1. Prioritize p.hero_mockup_url / draft.hero_mockup_url (non-SVG first)
    for (const c of heroCandidates) {
      const safe = safeUrl(c);
      if (safe && !isSvgUrl(safe)) return safe;
    }

    // 2. Any item's base_composite_preview_url (raster / non-SVG)
    for (const item of items) {
      const safe = safeUrl(item.base_composite_preview_url);
      if (safe && !isSvgUrl(safe)) return safe;
    }

    // 3. Any item's .png / .webp / .jpg raster asset URL
    for (const item of items) {
      const rasterCands = [
        item.asset_url,
        item.mockup_url,
        item.rendered_image_url,
        item.preview_image_url,
        item.image_url,
      ];
      for (const c of rasterCands) {
        const safe = safeUrl(c);
        if (safe && isRasterUrl(safe)) return safe;
      }
    }

    // 4. Top-level raster asset_url
    for (const c of [p.asset_url, draft.asset_url]) {
      const safe = safeUrl(c);
      if (safe && isRasterUrl(safe)) return safe;
    }

    // 5. Fallback to .svg asset_url / hero_mockup_url last
    for (const c of heroCandidates) {
      const safe = safeUrl(c);
      if (safe && isSvgUrl(safe)) return safe;
    }
    for (const item of items) {
      for (const c of [item.base_composite_preview_url, item.asset_url, item.svg_url]) {
        const safe = safeUrl(c);
        if (safe && isSvgUrl(safe)) return safe;
      }
    }
    for (const c of [p.asset_url, draft.asset_url]) {
      const safe = safeUrl(c);
      if (safe && isSvgUrl(safe)) return safe;
    }
    return "";
  }

  function extractTargetOptions(run) {
    const opts = [{ value: "", label: "All / Entire Artifact" }];
    const seen = new Set([""]);
    const addOpt = (val, label) => {
      const v = String(val || "").trim();
      if (!v || seen.has(v)) return;
      seen.add(v);
      opts.push({ value: v, label });
    };

    const p = getRunPayload(run);
    const plan = run?.plan_payload || {};

    if (run?.pipeline_type === "presentation") {
      const slides = p.deck?.slides || p.slides || plan.slides || [];
      if (Array.isArray(slides)) {
        slides.forEach((s, idx) => {
          const sid = s?.slide_id || `slide-${idx + 1}`;
          const h = s?.headline || s?.title || sid;
          addOpt(sid, `Slide ${idx + 1}: ${String(h).slice(0, 40)}`);
        });
      }
    } else if (run?.pipeline_type === "merch_pack") {
      const items = p.lookbook?.items || p.items || plan.items || plan.item_types || [];
      if (Array.isArray(items)) {
        items.forEach((item) => {
          if (typeof item === "string") {
            addOpt(item, `Merch: ${item.replace(/_/g, " ")}`);
          } else if (item && typeof item === "object") {
            const id = item.item_type || item.item_id || item.production_spec?.item_type || item.spec?.item_type;
            const lbl = item.title || item.production_spec?.product_name || item.item_type || id;
            addOpt(id, `Merch: ${lbl}`);
          }
        });
      }
    }

    const directives = run?.decision?.directives || [];
    if (Array.isArray(directives)) {
      directives.forEach((d) => {
        if (d?.target_id) {
          addOpt(d.target_id, `Flagged target: ${d.target_id}`);
        }
      });
    }

    return opts;
  }

  function getCompatibleBaseTemplates(pipelineType) {
    const all = Array.isArray(state.baseTemplates) ? state.baseTemplates : [];
    if (pipelineType === "merch_pack") {
      return all.filter((tpl) => MERCH_BASE_TEMPLATE_TYPES.has(tpl.item_type));
    }
    if (pipelineType === "landing_page") {
      return all.filter(
        (tpl) => LANDING_BASE_TEMPLATE_TYPES.has(tpl.item_type) || Boolean(tpl.is_custom),
      );
    }
    return all;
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

    if (viewName === "hub") {
      if (!state.advisorReport && state.activeBrand && !state.advisorLoading) {
        void loadAdvisorReport(false);
      }
    } else if (viewName === "onboarding") {
      ensureOnboardingFrame();
    } else if (viewName === "platform") {
      if (extra.platformRoute) state.platformRoute = extra.platformRoute;
      ensurePlatformFrame(Boolean(extra.platformRoute));
    } else if (viewName === "studio") {
      void Promise.all([loadPendingRuns(), loadWorkflowRuns()]);
      if (!state.baseTemplates.length) void loadBaseTemplates();
    } else if (viewName === "artifacts") {
      if (extra.category) {
        state.galleryCategory = extra.category;
        $$("#gallery-filters .seg-opt").forEach((b) =>
          b.setAttribute("aria-checked", String(b.dataset.cat === state.galleryCategory)),
        );
      }
      void Promise.all([loadPendingRuns(), loadArtifacts()]);
    } else if (viewName === "governance") {
      void loadGovernanceData();
      if (extra.focusAdvisor) {
        window.requestAnimationFrame(() => {
          $("#gov-advisor-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    }
  }

  function getAllowedEmbedOrigins() {
    const origins = new Set([
      "http://localhost:3100",
      "http://127.0.0.1:3100",
      "http://localhost:3200",
      "http://127.0.0.1:3200",
    ]);
    for (const raw of [state.status?.services?.onboarding?.url, state.status?.services?.platform?.url]) {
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
    $("#link-open-onboarding").href = baseUrl;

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

  function ensurePlatformFrame(forceNavigate = false) {
    const svc = state.status?.services?.platform;
    const baseUrl = svc?.url || "http://localhost:3200";
    const online = Boolean(svc?.online);
    const frame = $("#frame-platform");
    const cover = $("#offline-platform");
    const brandId = state.activeBrand?.brand_id || "";
    $("#link-open-platform").href = buildPlatformStandaloneUrl(baseUrl, state.platformRoute, brandId);

    $$("#platform-route-tabs .seg-opt").forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.dataset.platformPath === state.platformRoute));
    });

    if (!online) {
      cover.classList.remove("hidden");
      return;
    }
    cover.classList.add("hidden");
    if (!state.platformLoaded || forceNavigate) {
      frame.src = buildPlatformEmbedUrl(baseUrl, state.platformRoute, brandId);
      state.platformLoaded = true;
    }
  }

  /* ---------- Status & Brands ---------- */

  async function loadStatus() {
    try {
      const prevPending = state.status?.counts?.pending_approvals;
      state.status = await apiJson("/api/workspace/status");
      renderStatus();
      const nextPending = state.status?.counts?.pending_approvals;
      if (typeof nextPending === "number" && nextPending !== prevPending) {
        void loadPendingRuns();
      }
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

    if (typeof s.counts?.pending_approvals === "number" && !state.pendingRuns.length) {
      state.pendingCount = s.counts.pending_approvals;
      renderPendingUi();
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
        body: JSON.stringify({ brand_path: brandPath, compile_kit: true, sync_qontext: true }),
      });
      state.merchBaseOverrides = {};
      state.advisorReport = null;
      state.advisorOverrideBrand = null;
      state.advisorPersistedPath = null;
      state.hasAdvisorOverride = false;
      state.appliedAdvisorIds = new Set();
      state.advisorRecMap = new Map();
      state.advisorChatHistory = [];
      state.advisorChatMessages = [];
      resetAdvisorChatUi();

      await Promise.all([
        loadBrands(),
        loadArtifacts(),
        loadStatus(),
        loadPendingRuns(),
        loadWorkflowRuns(),
      ]);
      notifyPlatformBrandChange(state.activeBrand?.brand_id);
      await loadBaseTemplates();
      void loadAdvisorReport(false);
      if (state.view === "governance") await loadGovernanceData({ skipAdvisor: true });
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
    $("#hub-brand-tagline").textContent = b.tagline || b.mission || `Canonical brand workspace for ${b.name}`;
    $("#hub-brand-source").textContent = b.brand_path;
    $("#kpi-completeness").textContent = `${b.completeness_pct}%`;
    $("#kpi-completeness-sub").textContent = `${b.sources_count} sources · ${b.rules_count} rules · v${b.rule_set_version}`;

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

    $("#hub-brands-count").textContent = `${state.brands.length} brand${state.brands.length === 1 ? "" : "s"}`;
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

  /* ---------- 6-Pillar Brand Readiness Ribbon & Brand Advice Agent ---------- */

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
      const status = p?.status || (score >= 80 ? "strong" : score >= 60 ? "needs_refinement" : "critical_gap");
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

  function severityTagClass(severity) {
    if (severity === "critical") return "tag-danger";
    if (severity === "opportunity") return "tag-warn";
    if (severity === "strength") return "tag-accent-2";
    return "tag-neutral";
  }

  function lensStatusTagClass(status) {
    if (status === "strong") return "tag-accent-2";
    if (status === "needs_attention") return "tag-warn";
    if (status === "critical") return "tag-danger";
    return "tag-neutral";
  }

  function advisorBrandPayload() {
    const b = state.activeBrand;
    if (!b) return {};
    if (state.advisorOverrideBrand && state.advisorOverrideBrand.brand_id === b.brand_id) {
      return { brand: state.advisorOverrideBrand };
    }
    if (b.brand_path && !String(b.brand_path).startsWith("clickhouse:")) {
      return { brand_path: b.brand_path };
    }
    return { brand_id: b.brand_id };
  }

  function advisorApplyTargetPayload() {
    const b = state.activeBrand;
    if (!b) return { persist: true };
    if (state.hasAdvisorOverride && b.brand_id) {
      return { brand_id: b.brand_id, persist: true };
    }
    if (b.brand_path && !String(b.brand_path).startsWith("clickhouse:")) {
      return { brand_path: b.brand_path, persist: true };
    }
    return { brand_id: b.brand_id, persist: true };
  }

  async function loadAdvisorReport(useLlm = false) {
    if (!state.activeBrand) return;
    state.advisorLoading = true;

    const deepBtns = [$("#hub-advisor-deep-btn"), $("#gov-advisor-deep")].filter(Boolean);
    const refreshBtn = $("#gov-advisor-refresh");
    deepBtns.forEach((btn) => {
      btn.disabled = true;
      if (useLlm) btn.textContent = "Running Gemini Critique…";
    });
    if (refreshBtn) refreshBtn.disabled = true;

    const hubSummary = $("#hub-advisor-summary");
    const govSummary = $("#advisor-exec-summary");
    const waitMsg = useLlm
      ? "Running Gemini 4 strategic Brand Advice synthesis across all 6 lenses…"
      : "Running fast deterministic 6-lens brand alignment diagnostics…";
    if (hubSummary && !state.advisorReport) hubSummary.textContent = waitMsg;
    if (govSummary && !state.advisorReport) govSummary.textContent = waitMsg;

    try {
      const report = await apiJson("/api/advisor/advise", {
        method: "POST",
        body: JSON.stringify({
          ...advisorBrandPayload(),
          context_stage: "platform",
          use_llm: Boolean(useLlm),
        }),
      });
      state.advisorReport = report;
      for (const rec of report.recommendations || []) {
        if (rec?.id) state.advisorRecMap.set(rec.id, rec);
      }
      renderHubAdvisorStrip();
      renderGovAdvisorWorkbench();
      if (useLlm) {
        toast(
          `Deep Gemini Critique complete: ${report.overall_alignment_score}/100 (${report.model_used})`,
        );
      }
    } catch (err) {
      if (hubSummary) hubSummary.textContent = `Brand Advisor unavailable: ${err.message}`;
      if (govSummary) govSummary.textContent = `Brand Advisor unavailable: ${err.message}`;
      if (useLlm) toast(`Brand Advisor critique failed: ${err.message}`, "err");
    } finally {
      state.advisorLoading = false;
      deepBtns.forEach((btn) => {
        btn.disabled = false;
        btn.textContent = "Deep Gemini Critique";
      });
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }

  function renderHubAdvisorStrip() {
    const scoreTag = $("#hub-advisor-score-tag");
    const modelTag = $("#hub-advisor-model-tag");
    const summaryEl = $("#hub-advisor-summary");
    const insightsEl = $("#hub-advisor-insights");
    const report = state.advisorReport;
    if (!insightsEl) return;

    if (!report) {
      if (scoreTag) {
        scoreTag.textContent = "Analyzing…";
        scoreTag.className = "tag tag-neutral";
      }
      insightsEl.innerHTML = "";
      return;
    }

    const score = Number(report.overall_alignment_score ?? 0);
    if (scoreTag) {
      scoreTag.textContent = `Alignment ${score}/100`;
      scoreTag.className = `tag ${score >= 85 ? "tag-accent-2" : score >= 70 ? "tag-warn" : "tag-danger"}`;
    }
    if (modelTag) {
      modelTag.textContent = report.model_used || "deterministic-fast";
    }
    if (summaryEl) {
      summaryEl.textContent = report.executive_summary || "";
    }

    const allRecs = Array.isArray(report.recommendations) ? report.recommendations : [];
    const prioritized = [
      ...allRecs.filter((r) => r.severity === "critical"),
      ...allRecs.filter((r) => r.severity === "opportunity"),
      ...allRecs.filter((r) => r.severity === "strength"),
    ].slice(0, 3);

    if (!prioritized.length) {
      insightsEl.innerHTML = `<div class="muted small-copy">No brand advisor insights returned for this brand yet.</div>`;
      return;
    }

    insightsEl.innerHTML = prioritized
      .map((rec) => {
        const applied = state.appliedAdvisorIds.has(rec.id);
        const lensName = ADVISOR_LENS_SHORT[rec.lens] || rec.lens;
        const hasPatch = Boolean(rec.proposed_patch);
        return `
          <article class="advisor-insight-card sev-${esc(rec.severity)}">
            <div style="display:flex;flex-direction:column;gap:5px">
              <div class="advisor-card-tags">
                <span class="tag ${severityTagClass(rec.severity)}">${esc(rec.severity)}</span>
                <span class="tag tag-neutral">${esc(lensName)}</span>
              </div>
              <div class="advisor-card-title">${esc(rec.title)}</div>
              <div class="advisor-card-copy">${esc(rec.diagnosis)}</div>
            </div>
            <div class="advisor-card-footer">
              <span class="muted small-copy ellipsis" style="flex:1;min-width:120px" title="${esc(rec.proposed_patch?.preview_summary || rec.audience_impact || "")}">
                ${esc(rec.proposed_patch?.preview_summary || rec.audience_impact || "")}
              </span>
              ${
                hasPatch
                  ? `<button type="button" class="btn ${applied ? "btn-secondary" : "btn-dark"} btn-sm" data-advisor-apply-id="${esc(rec.id)}"${applied ? " disabled" : ""}>${applied ? "✓ Applied" : "Apply Fix"}</button>`
                  : `<span class="tag tag-neutral">Insight</span>`
              }
            </div>
          </article>`;
      })
      .join("");
  }

  function renderGovAdvisorWorkbench() {
    const report = state.advisorReport;
    const lensGrid = $("#advisor-lens-grid");
    const recList = $("#advisor-rec-list");
    if (!lensGrid || !recList) return;

    if (!report) {
      lensGrid.innerHTML = "";
      recList.innerHTML = `<div class="muted small-copy">Running 6-lens Creative Director diagnostics…</div>`;
      return;
    }

    const score = Number(report.overall_alignment_score ?? 0);
    const overallBadge = $("#advisor-overall-badge");
    if (overallBadge) {
      overallBadge.textContent = `Alignment ${score}/100`;
      overallBadge.className = `tag ${score >= 85 ? "tag-accent-2" : score >= 70 ? "tag-warn" : "tag-danger"}`;
    }
    const dmdBadge = $("#advisor-dmd-badge");
    if (dmdBadge) {
      dmdBadge.textContent = `DESIGN.md ${report.design_md_score ?? "—"}/100`;
      dmdBadge.className = `tag ${(report.design_md_score ?? 0) >= 85 ? "tag-accent-2" : "tag-warn"}`;
    }
    const modelBadge = $("#advisor-model-badge");
    if (modelBadge) {
      modelBadge.textContent = report.model_used || "deterministic-fast";
    }
    const execEl = $("#advisor-exec-summary");
    if (execEl) {
      execEl.textContent = report.executive_summary || "";
    }

    const lensById = new Map((report.lens_scores || []).map((ls) => [ls.lens, ls]));
    lensGrid.innerHTML = ADVISOR_LENS_META.map(([lensKey, shortLabel]) => {
      const ls = lensById.get(lensKey);
      const lScore = Math.min(100, Math.max(0, Number(ls?.score ?? 0)));
      const status = ls?.status || "needs_attention";
      const statusLabel = status.replace(/_/g, " ");
      return `
        <div class="advisor-lens-card" data-lens="${esc(lensKey)}">
          <div class="advisor-lens-head">
            <span class="advisor-lens-name">${esc(shortLabel)}</span>
            <span class="readiness-score">${esc(lScore)}/100</span>
          </div>
          <div class="readiness-bar"><div style="width:${lScore}%;background:${scoreColor(lScore)}"></div></div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
            <span class="tag ${lensStatusTagClass(status)}" style="font-size:10px;padding:1px 7px">${esc(statusLabel)}</span>
          </div>
          <div class="advisor-lens-summary" title="${esc(ls?.summary || "")}">${esc(ls?.summary || "No diagnostics available.")}</div>
        </div>`;
    }).join("");

    const allRecs = Array.isArray(report.recommendations) ? report.recommendations : [];
    const counts = {
      all: allRecs.length,
      critical: allRecs.filter((r) => r.severity === "critical").length,
      opportunity: allRecs.filter((r) => r.severity === "opportunity").length,
      strength: allRecs.filter((r) => r.severity === "strength").length,
    };
    const filterLabels = {
      all: `All (${counts.all})`,
      critical: `Critical (${counts.critical})`,
      opportunity: `Opportunity (${counts.opportunity})`,
      strength: `Strength (${counts.strength})`,
    };
    $$("#advisor-rec-filters .seg-opt").forEach((btn) => {
      const key = btn.dataset.advisorFilter || "all";
      if (filterLabels[key]) btn.textContent = filterLabels[key];
      btn.setAttribute("aria-checked", String(key === state.advisorFilter));
    });

    const filtered =
      state.advisorFilter === "all"
        ? allRecs
        : allRecs.filter((r) => r.severity === state.advisorFilter);

    if (!filtered.length) {
      recList.innerHTML = `<div class="muted small-copy">No ${esc(state.advisorFilter)} recommendations for this brand.</div>`;
      return;
    }

    recList.innerHTML = filtered
      .map((rec) => {
        const applied = state.appliedAdvisorIds.has(rec.id);
        const lensLabel = ADVISOR_LENS_SHORT[rec.lens] || rec.lens;
        const patch = rec.proposed_patch;
        return `
          <article class="advisor-rec-card sev-${esc(rec.severity)}">
            <div class="advisor-card-tags">
              <span class="tag ${severityTagClass(rec.severity)}">${esc(rec.severity)}</span>
              <span class="tag tag-neutral">${esc(lensLabel)}</span>
              <span class="tag tag-neutral mono" style="font-size:10px">${esc(rec.source || "deterministic")}</span>
            </div>
            <div class="advisor-card-title">${esc(rec.title)}</div>
            <div class="advisor-card-copy">${esc(rec.diagnosis)}</div>
            ${rec.audience_impact ? `<div class="advisor-impact-line"><b>Audience impact:</b> ${esc(rec.audience_impact)}</div>` : ""}
            ${
              patch
                ? `<div class="advisor-patch-box">
                    <div class="advisor-patch-text">
                      <div><b>Proposed patch:</b> ${esc(patch.preview_summary)}</div>
                      ${patch.rule_to_add ? `<div class="muted" style="margin-top:2px">Rule (${esc(patch.rule_scope || "presentation_rules")}): ${esc(patch.rule_to_add)}</div>` : ""}
                    </div>
                    <button type="button" class="btn ${applied ? "btn-secondary" : "btn-dark"} btn-sm" data-advisor-apply-id="${esc(rec.id)}"${applied ? " disabled" : ""}>${applied ? "✓ Applied" : "Apply Fix"}</button>
                  </div>`
                : ""
            }
          </article>`;
      })
      .join("");
  }

  async function applyAdvisorFix(recId, triggerBtn) {
    const rec = state.advisorRecMap.get(recId);
    if (!rec?.proposed_patch) return;

    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = "Applying…";
    }

    try {
      const res = await apiJson("/api/advisor/apply", {
        method: "POST",
        body: JSON.stringify({
          ...advisorApplyTargetPayload(),
          recommendation_id: rec.id,
          proposed_patch: rec.proposed_patch,
        }),
      });

      state.appliedAdvisorIds.add(rec.id);
      if (res.updated_brand && typeof res.updated_brand === "object") {
        state.advisorOverrideBrand = res.updated_brand;
      }
      if (res.persisted_path) {
        state.advisorPersistedPath = res.persisted_path;
        state.hasAdvisorOverride = true;
      }

      const deltaText =
        res.design_md_score_before !== undefined && res.design_md_score_after !== undefined
          ? `DESIGN.md ${res.design_md_score_before} → ${res.design_md_score_after}/100`
          : "DESIGN.md updated";
      const diffNote = res.design_md_diff_summary ? ` · ${res.design_md_diff_summary}` : "";
      toast(`Applied "${rec.title}" (${deltaText}${diffNote})`);

      await Promise.all([loadBrands(), refreshDesignMd(), loadAdvisorReport(false)]);
      if (state.view === "governance") {
        await loadGovernanceData({ skipAdvisor: true });
      }
      renderAdvisorChatMessages();
    } catch (err) {
      toast(`Could not apply advisor fix: ${err.message}`, "err");
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = "Apply Fix";
      }
    }
  }

  function resetAdvisorChatUi() {
    const box = $("#advisor-chat-messages");
    if (!box) return;
    box.innerHTML = `
      <div class="chat-bubble advisor">
        <div class="chat-meta"><b>Brand Advisor</b></div>
        <div class="chat-body">Ask about audience fit, WCAG contrast, typography hierarchy, voice differentiation, or cross-source drift — I’ll cite exact findings and propose 1-click patches.</div>
      </div>`;
  }

  function renderAdvisorChatMessages() {
    const box = $("#advisor-chat-messages");
    if (!box) return;
    if (!state.advisorChatMessages.length) {
      resetAdvisorChatUi();
      return;
    }

    box.innerHTML = state.advisorChatMessages
      .map((msg) => {
        if (msg.role === "user") {
          return `
            <div class="chat-bubble user">
              <div class="chat-body">${esc(msg.content)}</div>
            </div>`;
        }
        const citations = Array.isArray(msg.cited_findings) ? msg.cited_findings.slice(0, 3) : [];
        const suggested = Array.isArray(msg.suggested_recommendations)
          ? msg.suggested_recommendations.slice(0, 3)
          : [];
        const patchable = suggested.filter((r) => r?.id && r?.proposed_patch);
        return `
          <div class="chat-bubble advisor">
            <div class="chat-meta">
              <b>Brand Advisor</b>
              ${msg.model_used ? `<span class="tag tag-neutral mono" style="font-size:10px;padding:1px 6px">${esc(msg.model_used)}</span>` : ""}
            </div>
            <div class="chat-body">${esc(msg.content)}</div>
            ${
              citations.length
                ? `<div class="chat-citations"><b>Cited findings:</b>${citations
                    .map((c) => `<div>• ${esc(c)}</div>`)
                    .join("")}</div>`
                : ""
            }
            ${
              patchable.length
                ? `<div class="chat-fix-row">${patchable
                    .map((r) => {
                      const applied = state.appliedAdvisorIds.has(r.id);
                      return `<button type="button" class="btn ${applied ? "btn-secondary" : "btn-dark"} btn-sm" data-advisor-apply-id="${esc(r.id)}"${applied ? " disabled" : ""}>${applied ? "✓ Applied" : `Apply: ${esc(String(r.title || "").slice(0, 34))}`}</button>`;
                    })
                    .join("")}</div>`
                : ""
            }
          </div>`;
      })
      .join("");
    box.scrollTop = box.scrollHeight;
  }

  async function sendAdvisorChat(messageText) {
    const clean = String(messageText || "").trim();
    if (!clean || !state.activeBrand) return;

    const input = $("#advisor-chat-input");
    const submitBtn = $("#btn-advisor-chat");
    state.advisorChatMessages.push({ role: "user", content: clean });
    renderAdvisorChatMessages();

    if (input) {
      input.value = "";
      input.disabled = true;
    }
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Thinking…";
    }

    try {
      const res = await apiJson("/api/advisor/chat", {
        method: "POST",
        body: JSON.stringify({
          ...advisorBrandPayload(),
          message: clean,
          history: state.advisorChatHistory.slice(-8),
          use_llm: true,
        }),
      });

      const suggested = Array.isArray(res.suggested_recommendations)
        ? res.suggested_recommendations
        : [];
      for (const rec of suggested) {
        if (rec?.id) state.advisorRecMap.set(rec.id, rec);
      }

      const replyText = res.reply || "No advisor response returned.";
      state.advisorChatHistory.push(
        { role: "user", content: clean },
        { role: "assistant", content: replyText },
      );
      state.advisorChatMessages.push({
        role: "assistant",
        content: replyText,
        cited_findings: res.cited_findings || [],
        suggested_recommendations: suggested,
        model_used: res.model_used || "",
      });
      renderAdvisorChatMessages();
    } catch (err) {
      state.advisorChatMessages.push({
        role: "assistant",
        content: `Brand Advisor chat error: ${err.message}`,
      });
      renderAdvisorChatMessages();
      toast(`Advisor chat failed: ${err.message}`, "err");
    } finally {
      if (input) {
        input.disabled = false;
        input.focus();
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Ask";
      }
    }
  }

  /* ---------- Studio Preview Viewport & Durable Workflow Run History ---------- */

  function setStudioViewport(mode) {
    const allowed = new Set(["fit", "a4", "desktop", "mobile", "square"]);
    const next = allowed.has(mode) ? mode : "fit";
    state.studioViewport = next;
    const shell = $("#studio-frame-shell");
    if (shell) shell.dataset.viewport = next;
    $$("#studio-viewport-switcher .seg-opt").forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.dataset.viewport === next));
    });
  }

  async function loadWorkflowRuns() {
    try {
      const qs = new URLSearchParams();
      qs.set("limit", "30");
      if (state.runsActiveOnly && state.activeBrand?.brand_id) {
        qs.set("brand_id", state.activeBrand.brand_id);
      }
      const data = await apiJson(`/api/workflows/runs?${qs.toString()}`);
      state.workflowRuns = Array.isArray(data.runs) ? data.runs : [];
    } catch {
      state.workflowRuns = [];
    }
    renderWorkflowRunsTable();
  }

  function renderWorkflowRunsTable() {
    const tbody = $("#studio-runs-tbody");
    const countBadge = $("#studio-runs-count");
    if (!tbody) return;

    const runs = state.workflowRuns || [];
    if (countBadge) {
      countBadge.textContent = `${runs.length} run${runs.length === 1 ? "" : "s"}`;
    }

    if (!runs.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted">No durable workflow runs recorded${state.runsActiveOnly && state.activeBrand ? ` for ${esc(state.activeBrand.name)}` : ""} yet — launch any of the 8 pipelines above.</td></tr>`;
      return;
    }

    tbody.innerHTML = runs
      .map((run) => {
        const meta = PIPELINE_META[run.pipeline_type] || { label: run.pipeline_type };
        const title = extractRunTitle(run);
        const score = run.decision?.composite_score ?? run.validation?.deterministic_score ?? null;
        const isPending = PENDING_STATUSES.has(run.status);
        const isCurrent = state.activeRun?.run_id === run.run_id;
        const revCount = `${run.revision_count ?? 0}/${run.max_revisions ?? 2}`;
        const reviewLabel = REVIEW_MODE_LABELS[run.review_mode] || run.review_mode || "Autonomous";
        return `
          <tr class="${isCurrent ? "run-row-active" : ""}">
            <td style="max-width:300px">
              <div style="display:flex;align-items:center;gap:6px">
                <span class="tag tag-neutral">${esc(meta.label)}</span>
                <span class="ellipsis" style="font-weight:600" title="${esc(title)}">${esc(title)}</span>
              </div>
              <div class="muted mono" style="font-size:10.5px;margin-top:2px">${esc(run.run_id)} · ${esc(run.brand_id)}</div>
            </td>
            <td><span class="tag ${statusTagClass(run.status)}">${esc(humanRunStatusLabel(run.status))}</span></td>
            <td class="muted">${esc(reviewLabel)}</td>
            <td>
              ${
                score !== null && score !== undefined
                  ? `<div class="score"><div class="bar"><div style="width:${Math.min(100, Math.max(0, Number(score) || 0))}%;background:${scoreColor(score)}"></div></div>${esc(score)}</div>`
                  : `<span class="muted">—</span>`
              }
            </td>
            <td class="mono muted" style="font-size:12px">${esc(revCount)}</td>
            <td class="muted">${esc(fmtDate(run.updated_at || run.created_at))}</td>
            <td style="text-align:right;white-space:nowrap">
              <button type="button" class="btn ${isPending ? "btn-primary" : "btn-secondary"} btn-sm" data-open-run-id="${esc(run.run_id)}">${isPending ? "Resume HITL" : "Open"}</button>
            </td>
          </tr>`;
      })
      .join("");
  }

  async function handleEmbedBrandEvent(msgType) {
    if (state.embedRefreshInFlight) return;
    state.embedRefreshInFlight = true;
    try {
      state.advisorOverrideBrand = null;
      state.advisorPersistedPath = null;
      state.hasAdvisorOverride = false;
      state.appliedAdvisorIds = new Set();
      await Promise.all([
        loadBrands(),
        loadStatus(),
        loadArtifacts(),
        loadPendingRuns(),
        loadWorkflowRuns(),
      ]);
      await loadBaseTemplates();
      void loadAdvisorReport(false);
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

  /* ---------- Pending Human Approvals Inbox ---------- */

  async function loadPendingRuns() {
    try {
      const data = await apiJson("/api/workflows/runs?pending_only=true&limit=30");
      state.pendingRuns = Array.isArray(data.runs) ? data.runs : [];
      state.pendingCount =
        typeof data.pending_count === "number" ? data.pending_count : state.pendingRuns.length;
    } catch {
      state.pendingRuns = [];
      state.pendingCount = Number(state.status?.counts?.pending_approvals || 0);
    }
    renderPendingUi();
    if (state.galleryCategory === "Pending") {
      renderArtifactsTables();
    }
  }

  function renderPendingUi() {
    const count = Math.max(state.pendingRuns.length, Number(state.pendingCount || 0));

    const badge = $("#nav-pending-count");
    if (badge) {
      badge.textContent = String(count);
      badge.classList.toggle("hidden", count === 0);
    }

    const pendingFilterBtn = $('#gallery-filters .seg-opt[data-cat="Pending"]');
    if (pendingFilterBtn) {
      pendingFilterBtn.textContent = count > 0 ? `Pending Approvals (${count})` : "Pending Approvals";
    }

    const inboxTargets = [$("#studio-pending-inbox"), $("#gallery-pending-inbox")].filter(Boolean);
    if (!state.pendingRuns.length) {
      inboxTargets.forEach((el) => {
        el.classList.add("hidden");
        el.innerHTML = "";
      });
      return;
    }

    const chipsHtml = state.pendingRuns
      .slice(0, 10)
      .map((run) => {
        const meta = PIPELINE_META[run.pipeline_type] || { label: run.pipeline_type };
        const score = run.decision?.composite_score ?? run.validation?.deterministic_score;
        return `
          <button type="button" class="plain pending-run-chip" data-open-run-id="${esc(run.run_id)}" title="Click to open & resume review for ${esc(run.run_id)}">
            <span class="tag ${statusTagClass(run.status)}">${esc(humanRunStatusLabel(run.status))}</span>
            <span>${esc(meta.label)}</span>
            <span class="muted">· ${esc(run.brand_name || run.brand_id)}</span>
            ${score !== undefined && score !== null ? `<span class="mono" style="font-size:11px">${esc(score)}/100</span>` : ""}
          </button>`;
      })
      .join("");

    const barHtml = `
      <div class="pending-inbox-head">
        <span class="eyebrow" style="color: var(--color-accent-800)">Pending Human Reviews (${esc(state.pendingRuns.length)})</span>
        <span class="muted small-copy">Click any paused or escalated workflow run to inspect gates, toggle Before/After, or approve.</span>
      </div>
      <div class="pending-inbox-chips">${chipsHtml}</div>`;

    inboxTargets.forEach((el) => {
      el.innerHTML = barHtml;
      el.classList.remove("hidden");
    });
  }

  /* ---------- Artifacts & Motion Source Picker ---------- */

  async function loadArtifacts() {
    const params = new URLSearchParams();
    if (state.galleryActiveOnly && state.activeBrand) {
      params.set("brand_id", state.activeBrand.brand_id);
    }
    if (
      state.galleryCategory &&
      state.galleryCategory !== "All" &&
      state.galleryCategory !== "Pending"
    ) {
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
    $("#gallery-summary-line").textContent = `${data.count} real artifact${data.count === 1 ? "" : "s"} · avg. critic score ${data.avg_score || "—"}${state.pendingRuns.length ? ` · ${state.pendingRuns.length} pending human review` : ""}`;

    renderArtifactsTables();
    renderMotionSourcePicker();
  }

  function renderMotionSourcePicker() {
    const sel = $("#motion-source-picker");
    if (!sel) return;
    const prev = sel.value;

    const options = [];
    const seen = new Set();

    const addOption = (url, label) => {
      const safe = safeUrl(url);
      if (!safe || seen.has(safe)) return;
      seen.add(safe);
      options.push({ url: safe, label });
    };

    // Include approved merch mockup from active run if present
    if (state.activeRun?.pipeline_type === "merch_pack" && state.activeRun.status === "approved") {
      const mUrl = extractMerchAnimateAssetUrl(state.activeRun);
      if (mUrl) addOption(mUrl, `[Approved Merch] ${extractRunTitle(state.activeRun)}`);
    }

    // Include Merch & Visual artifacts from workspace catalog
    const eligible = state.artifacts.filter(
      (a) =>
        (a.category === "Merch" || a.category === "Visuals") &&
        (a.status === "Approved" || a.status === "In review" || !a.status),
    );
    for (const art of eligible) {
      addOption(art.preview_url, `[${art.category}] ${art.name}`);
    }

    const currentInputUrl = safeUrl($("#motion-source-url")?.value || "");
    if (currentInputUrl) {
      addOption(
        currentInputUrl,
        `[Selected Mockup] ${currentInputUrl.split("/").pop() || currentInputUrl}`,
      );
    }

    sel.innerHTML = [
      `<option value="">Pick an approved Merch / Visual asset…</option>`,
      ...options.map((o) => `<option value="${esc(o.url)}">${esc(o.label)}</option>`),
    ].join("");

    if (prev && seen.has(prev)) {
      sel.value = prev;
    } else if (currentInputUrl && seen.has(currentInputUrl)) {
      sel.value = currentInputUrl;
    }
  }

  function artifactRowHtml(art, includeUpdated) {
    const score = art.decision_score ?? art.score ?? 0;
    const statusCls = statusTagClass(art.status);
    const isPending =
      art.status === "Awaiting Approval" ||
      art.status === "Escalated" ||
      PENDING_STATUSES.has(art.status);
    const previewHref = safeUrl(art.preview_url);
    const scoreDetail =
      art.vision_score !== undefined && art.vision_score !== null
        ? `title="Score ${esc(score)} · Vision QA ${esc(art.vision_score)}"`
        : "";

    return `
      <tr>
        <td style="font-weight:600;max-width:300px" class="ellipsis" title="${esc(art.name)}">${esc(art.name)}</td>
        <td class="muted">${esc(art.type_label)}</td>
        <td><span class="tag tag-neutral">${esc(art.brand_id)}</span></td>
        <td ${scoreDetail}>
          <div class="score">
            <div class="bar"><div style="width:${Math.min(100, Math.max(0, Number(score) || 0))}%;background:${scoreColor(score)}"></div></div>
            ${esc(score)}
          </div>
        </td>
        ${includeUpdated ? `<td class="muted">${esc(fmtDate(art.updated_at))}</td>` : ""}
        <td><span class="tag ${statusCls}">${esc(art.status)}</span></td>
        <td style="text-align:right;white-space:nowrap">
          ${art.run_id && isPending ? `<button type="button" class="btn btn-primary btn-sm" data-open-run-id="${esc(art.run_id)}">Review</button>` : ""}
          ${art.id ? `<button type="button" class="btn btn-secondary btn-sm" data-preview-id="${esc(art.id)}">Preview</button>` : ""}
          ${previewHref ? `<a class="btn btn-ghost btn-sm" href="${esc(previewHref)}" target="_blank" rel="noreferrer">↗</a>` : ""}
        </td>
      </tr>`;
  }

  function pendingRunRowHtml(run) {
    const meta = PIPELINE_META[run.pipeline_type] || { label: run.pipeline_type };
    const score = run.decision?.composite_score ?? run.validation?.deterministic_score ?? 0;
    const title = extractRunTitle(run);
    const previewHref = extractRunPreviewUrl(run);
    return `
      <tr>
        <td style="font-weight:600;max-width:300px" class="ellipsis" title="${esc(title)}">${esc(title)}</td>
        <td class="muted">${esc(meta.label)}</td>
        <td><span class="tag tag-neutral">${esc(run.brand_id)}</span></td>
        <td>
          <div class="score">
            <div class="bar"><div style="width:${Math.min(100, Math.max(0, Number(score) || 0))}%;background:${scoreColor(score)}"></div></div>
            ${score ? esc(score) : "—"}
          </div>
        </td>
        <td class="muted">${esc(fmtDate(run.updated_at))}</td>
        <td><span class="tag ${statusTagClass(run.status)}">${esc(humanRunStatusLabel(run.status))}</span></td>
        <td style="text-align:right;white-space:nowrap">
          <button type="button" class="btn btn-primary btn-sm" data-open-run-id="${esc(run.run_id)}">Resume Review</button>
          ${previewHref ? `<a class="btn btn-ghost btn-sm" href="${esc(previewHref)}" target="_blank" rel="noreferrer">↗</a>` : ""}
        </td>
      </tr>`;
  }

  function renderArtifactsTables() {
    const hubBody = $("#hub-artifacts-tbody");
    const galBody = $("#gallery-tbody");

    if (!state.artifacts.length) {
      hubBody.innerHTML = `<tr><td colspan="6" class="muted">No generated artifacts for this brand yet — open <b>Creation Studio</b> to create one in seconds.</td></tr>`;
    } else {
      hubBody.innerHTML = state.artifacts.slice(0, 6).map((a) => artifactRowHtml(a, false)).join("");
    }

    if (state.galleryCategory === "Pending") {
      const filteredRuns = state.pendingRuns.filter(
        (r) => !state.galleryActiveOnly || !state.activeBrand || r.brand_id === state.activeBrand.brand_id,
      );
      const runIds = new Set(filteredRuns.map((r) => r.run_id));
      const pendingArtifacts = state.artifacts.filter(
        (a) =>
          (a.status === "Awaiting Approval" || a.status === "Escalated") &&
          (!a.run_id || !runIds.has(a.run_id)),
      );
      if (!filteredRuns.length && !pendingArtifacts.length) {
        galBody.innerHTML = `<tr><td colspan="7" class="muted">Zero pending approvals right now — switch Creation Studio to <b>Final Approval</b> or <b>Staged Checkpoints</b> to review before publishing.</td></tr>`;
        return;
      }
      galBody.innerHTML = [
        ...filteredRuns.map((r) => pendingRunRowHtml(r)),
        ...pendingArtifacts.map((a) => artifactRowHtml(a, true)),
      ].join("");
      return;
    }

    if (!state.artifacts.length) {
      galBody.innerHTML = `<tr><td colspan="7" class="muted">No artifacts match this filter. Uncheck “Active brand only” or generate a new artifact in Studio.</td></tr>`;
      return;
    }
    galBody.innerHTML = state.artifacts.map((a) => artifactRowHtml(a, true)).join("");
  }

  /* ---------- Unified 8-Stage Stepper, Decision Scorecard & HITL Drawer ---------- */

  function renderWorkflowStepper({
    pipelineType = "",
    runId = "",
    reviewMode = state.reviewMode,
    currentStage = "",
    completedStages = new Set(),
    status = "running",
    revisionCount = 0,
    message = "",
  }) {
    const wrapper = $("#workflow-stepper");
    const nodesEl = $("#workflow-stepper-nodes");
    const metaEl = $("#workflow-stepper-meta");
    const badgeEl = $("#workflow-stepper-badge");
    if (!wrapper || !nodesEl) return;

    wrapper.classList.remove("hidden");

    const pLabel = PIPELINE_META[pipelineType]?.label || pipelineType || "Workflow";
    if (metaEl) {
      metaEl.textContent = message || `${pLabel}${runId ? ` · ${runId}` : ""}`;
    }

    const isRepairActivelyRunning =
      currentStage === "targeted_repair" &&
      status === "running" &&
      !completedStages.has("targeted_repair");

    if (badgeEl) {
      if (isRepairActivelyRunning) {
        badgeEl.textContent = `Auto-repair pass #${revisionCount + 1}`;
        badgeEl.className = "tag tag-warn";
      } else if (revisionCount > 0 && status === "running") {
        badgeEl.textContent = `Auto-repair pass #${revisionCount}`;
        badgeEl.className = "tag tag-warn";
      } else if (status && status !== "running") {
        badgeEl.textContent =
          revisionCount > 0
            ? `${humanRunStatusLabel(status)} · Retries: ${revisionCount}`
            : humanRunStatusLabel(status);
        badgeEl.className = `tag ${statusTagClass(status)}`;
      } else {
        badgeEl.classList.add("hidden");
      }
    }

    const activeIdx = STAGE_ORDER.indexOf(
      currentStage === "finalize_and_learn" ? "human_review_gate" : currentStage,
    );

    nodesEl.innerHTML = CANONICAL_STAGES.map(([key, baseLabel], idx) => {
      let label = baseLabel;
      if (key === "human_review_gate") {
        if (currentStage === "finalize_and_learn" || status === "approved") {
          label = "8. Finalize & sync Qontext";
        } else if (status === "awaiting_final_approval" || status === "escalated_to_human") {
          label = "8. Human review checkpoint";
        }
      }

      let cls = "";
      let icon = "○";

      if (key === "human_plan_gate" && reviewMode !== "staged_checkpoints" && status !== "awaiting_plan_approval") {
        cls = "skipped";
        icon = "–";
      } else if (status === "failed" && (key === currentStage || (key === "human_review_gate" && currentStage === "finalize_and_learn"))) {
        cls = "failed";
        icon = "✕";
      } else if (
        (status === "awaiting_plan_approval" && key === "human_plan_gate") ||
        ((status === "awaiting_final_approval" || status === "escalated_to_human") &&
          key === "human_review_gate")
      ) {
        cls = "paused";
        icon = "⏸";
      } else if (isRepairActivelyRunning && key === "generate_draft") {
        cls = "running";
        icon = "●";
      } else if (
        completedStages.has(key) ||
        (key === "human_review_gate" && (completedStages.has("finalize_and_learn") || status === "approved")) ||
        (activeIdx > idx && status !== "failed")
      ) {
        cls = "done";
        icon = "✓";
      } else if (
        key === currentStage ||
        (key === "human_review_gate" && currentStage === "finalize_and_learn")
      ) {
        cls = "running";
        icon = "●";
      }

      return `<div class="step-node ${cls}"><span>${icon}</span><span>${esc(label)}</span></div>`;
    }).join("");
  }

  function renderStepperFromRun(run) {
    if (!run) return;
    const completed = new Set();
    for (const ev of run.events || []) {
      if (ev?.stage) completed.add(ev.stage);
    }
    const lastMsg =
      (run.events && run.events.length && run.events[run.events.length - 1].message) ||
      `${PIPELINE_META[run.pipeline_type]?.label || run.pipeline_type} · ${humanRunStatusLabel(run.status)}`;

    renderWorkflowStepper({
      pipelineType: run.pipeline_type,
      runId: run.run_id,
      reviewMode: run.review_mode,
      currentStage: run.current_stage,
      completedStages: completed,
      status: run.status,
      revisionCount: run.revision_count || 0,
      message: lastMsg,
    });
  }

  function renderDecisionScorecard(run, targetEl) {
    if (!targetEl) return;
    const val = run?.validation || null;
    const dec = run?.decision || null;
    if (!run || (!val && !dec)) {
      targetEl.classList.add("hidden");
      targetEl.innerHTML = "";
      return;
    }

    const verdict = dec?.verdict || (run.status === "approved" ? "APPROVE" : "PENDING");
    const confPct =
      dec && typeof dec.confidence === "number" ? `${Math.round(dec.confidence * 100)}% conf` : "";
    const compScore = dec?.composite_score ?? val?.deterministic_score ?? "—";
    const ciedeOk = val ? Boolean(val.sebastian_rules_passed && val.firewall_passed) : null;
    const designOk = val ? Boolean(val.design_md_passed) : null;
    const visionTxt =
      val && val.vision_score !== null && val.vision_score !== undefined
        ? `${val.vision_score}/100`
        : "N/A";
    const appealTxt =
      val && val.market_appeal_score !== null && val.market_appeal_score !== undefined
        ? `${val.market_appeal_score}/100`
        : "N/A";
    const retriesTxt = `${run.revision_count ?? 0}/${run.max_revisions ?? 2}`;

    const directivesHtml =
      Array.isArray(dec?.directives) && dec.directives.length
        ? `<div class="muted small-copy"><b>Repair directives:</b> ${dec.directives
            .slice(0, 3)
            .map((d) => `[${esc(d.target_id)}] ${esc(d.issue || d.fix_instruction)}`)
            .join(" · ")}</div>`
        : "";

    targetEl.innerHTML = `
      <div class="scorecard-top">
        <span class="eyebrow">Gemini Decision Gate</span>
        <span class="tag ${verdictTagClass(verdict)}">${esc(verdict)}</span>
        ${confPct ? `<span class="tag tag-neutral">${esc(confPct)}</span>` : ""}
        <span class="tag tag-neutral">Composite ${esc(compScore)}/100</span>
        ${dec?.decision_model ? `<span class="muted mono" style="font-size:11px;margin-left:auto">${esc(dec.decision_model)}</span>` : ""}
      </div>
      <div class="scorecard-pills">
        <span class="gate-pill ${designOk === null ? "" : designOk ? "pass" : "fail"}">DESIGN.md: ${designOk === null ? "—" : designOk ? "PASS" : "FAIL"}</span>
        <span class="gate-pill ${ciedeOk === null ? "" : ciedeOk ? "pass" : "fail"}">CIEDE2000: ${ciedeOk === null ? "—" : ciedeOk ? "PASS" : "FAIL"}</span>
        <span class="gate-pill ${val?.vision_passed === false ? "fail" : val?.vision_passed === true ? "pass" : ""}">Vision QA: ${esc(visionTxt)}</span>
        <span class="gate-pill ${val?.market_appeal_passed === false ? "fail" : val?.market_appeal_passed === true ? "pass" : ""}">Market Appeal: ${esc(appealTxt)}</span>
        <span class="gate-pill">Retries: ${esc(retriesTxt)}</span>
      </div>
      ${dec?.rationale ? `<div class="scorecard-rationale">${esc(dec.rationale)}</div>` : ""}
      ${dec?.escalation_reason ? `<div class="scorecard-escalation">Escalation reason: ${esc(dec.escalation_reason)}</div>` : ""}
      ${directivesHtml}`;

    targetEl.classList.remove("hidden");
  }

  function renderHitlDrawer(run, containerEl, context = "studio") {
    if (!containerEl) return;
    if (!run) {
      containerEl.classList.add("hidden");
      containerEl.innerHTML = "";
      return;
    }

    const pfx = context === "studio" ? "hitl" : "modal-hitl";
    const beforeAfterMode = context === "studio" ? state.studioBeforeAfter : state.modalBeforeAfter;
    containerEl.classList.remove("approved-state", "rejected-state");

    // 1. PLAN APPROVAL GATE
    if (run.status === "awaiting_plan_approval") {
      const plan = run.plan_payload || {};
      const planTitle = getPlanTitleValue(run);
      const summaryChips = [];
      if (Array.isArray(plan.slides)) summaryChips.push(`${plan.slides.length} slides planned`);
      if (Array.isArray(plan.items)) summaryChips.push(`${plan.items.length} merch items`);
      if (Array.isArray(plan.item_types)) summaryChips.push(`Items: ${plan.item_types.join(", ")}`);
      if (Array.isArray(plan.sections)) summaryChips.push(`${plan.sections.length} sections`);
      if (Array.isArray(plan.beats)) summaryChips.push(`${plan.beats.length} motion beats`);
      if (plan.base_template_id) summaryChips.push(`Base: ${plan.base_template_id}`);

      containerEl.innerHTML = `
        <div class="hitl-head">
          <div>
            <div class="hitl-title">Checkpoint 1 · Plan Approval Required</div>
            <div class="muted small-copy">Inspect or refine the structured plan below before generating the brand-locked draft.</div>
          </div>
          <span class="tag tag-warn">awaiting_plan_approval</span>
        </div>
        ${
          summaryChips.length
            ? `<div class="hitl-plan-summary">${summaryChips
                .map((c) => `<span class="tag tag-neutral">${esc(c)}</span>`)
                .join("")}</div>`
            : ""
        }
        <div class="field">
          <label for="${pfx}-plan-title">Plan title / focus</label>
          <input class="input" id="${pfx}-plan-title" value="${esc(planTitle)}" />
        </div>
        <div class="field">
          <label for="${pfx}-plan-json">Editable Plan Payload (JSON)</label>
          <textarea class="input hitl-plan-textarea" id="${pfx}-plan-json" rows="6">${esc(JSON.stringify(plan, null, 2))}</textarea>
        </div>
        <div class="field">
          <label for="${pfx}-feedback-input">Optional note for generator</label>
          <input class="input" id="${pfx}-feedback-input" placeholder="e.g. Emphasize ROI proof points and keep slide 2 visual-first…" />
        </div>
        <label class="toggle-line">
          <input type="checkbox" id="${pfx}-persist-rule" />
          <span>Save feedback as permanent brand rule (DESIGN.md + Qontext)</span>
        </label>
        <div class="hitl-actions">
          <button type="button" class="btn btn-accent-2 btn-sm" data-hitl-action="approve" data-hitl-ctx="${esc(context)}">Approve Plan &amp; Generate</button>
          <button type="button" class="btn btn-dark btn-sm" data-hitl-action="edit_plan" data-hitl-ctx="${esc(context)}">Apply Plan Edits</button>
          <button type="button" class="btn btn-danger-ghost btn-sm" data-hitl-action="reject" data-hitl-ctx="${esc(context)}">Cancel Run</button>
        </div>`;

      containerEl.classList.remove("hidden");
      return;
    }

    // 2. FINAL APPROVAL / ESCALATED HUMAN REVIEW GATE
    if (run.status === "awaiting_final_approval" || run.status === "escalated_to_human") {
      const isEscalated = run.status === "escalated_to_human";
      const beforeUrl = extractRunBeforeUrl(run);
      const targets = extractTargetOptions(run);
      const showSwapBase =
        run.pipeline_type === "merch_pack" ||
        run.pipeline_type === "visual_asset" ||
        run.pipeline_type === "landing_page" ||
        Boolean(beforeUrl);

      const compatibleTemplates = getCompatibleBaseTemplates(run.pipeline_type);
      const baseSwapOptions = [
        `<option value="">Keep current base template</option>`,
        ...compatibleTemplates.map((tpl) => {
          const typeLabel = String(tpl.item_type || "").replace(/_/g, " ");
          return `<option value="${esc(tpl.template_id)}">[${esc(typeLabel)}] ${esc(tpl.label)}${tpl.is_custom ? " [Custom]" : ""}</option>`;
        }),
      ].join("");

      const historyHtml =
        Array.isArray(run.human_feedback_history) && run.human_feedback_history.length
          ? `<div class="hitl-history"><b>Previous feedback (${run.human_feedback_history.length}):</b>${run.human_feedback_history
              .slice(-3)
              .map(
                (h) =>
                  `<div>• <b>${esc(h.action)}</b> (${esc(h.stage)}): ${esc(h.feedback || "No comment")}${h.persisted_rule ? ` — <i>Saved rule</i>` : ""}</div>`,
              )
              .join("")}</div>`
          : "";

      containerEl.innerHTML = `
        <div class="hitl-head">
          <div>
            <div class="hitl-title">${isEscalated ? "Escalated to Human Reviewer" : "Checkpoint 2 · Final Human Approval"}</div>
            <div class="muted small-copy">${
              isEscalated
                ? esc(run.decision?.escalation_reason || "Gemini Decision Router requested human sign-off or targeted edits.")
                : "Review the rendered output and scorecard, then approve to publish or request a targeted repair."
            }</div>
          </div>
          ${
            beforeUrl
              ? `<div class="seg seg-sm" role="radiogroup" aria-label="Before and after preview toggle" id="${pfx}-before-after-toggle">
                  <button type="button" class="plain seg-opt" data-ba-mode="after" data-ba-ctx="${esc(context)}" aria-checked="${beforeAfterMode !== "before"}">After (Brand Output)</button>
                  <button type="button" class="plain seg-opt" data-ba-mode="before" data-ba-ctx="${esc(context)}" aria-checked="${beforeAfterMode === "before"}">Before (Blank Base)</button>
                </div>`
              : `<span class="tag ${statusTagClass(run.status)}">${esc(humanRunStatusLabel(run.status))}</span>`
          }
        </div>
        <div class="hitl-controls-grid">
          <div class="field">
            <label for="${pfx}-target-select">Target element / scope</label>
            <select class="input" id="${pfx}-target-select">
              ${targets.map((t) => `<option value="${esc(t.value)}">${esc(t.label)}</option>`).join("")}
            </select>
          </div>
          ${
            showSwapBase
              ? `<div class="field">
                  <label for="${pfx}-swap-base">Swap Blank Base Image (optional)</label>
                  <select class="input" id="${pfx}-swap-base">${baseSwapOptions}</select>
                </div>`
              : ""
          }
        </div>
        <div class="field">
          <label for="${pfx}-feedback-input">Revision feedback or brand rule instruction</label>
          <textarea class="input" id="${pfx}-feedback-input" rows="2" placeholder="e.g. Increase logo contrast on dark garment, tighten headline copy, or switch accent trim…"></textarea>
        </div>
        <label class="toggle-line">
          <input type="checkbox" id="${pfx}-persist-rule" />
          <span>Save feedback as permanent brand rule (DESIGN.md + Qontext)</span>
        </label>
        <div class="hitl-actions">
          <button type="button" class="btn btn-accent-2 btn-sm" data-hitl-action="approve" data-hitl-ctx="${esc(context)}">Approve &amp; Publish</button>
          <button type="button" class="btn btn-dark btn-sm" data-hitl-action="revise" data-hitl-ctx="${esc(context)}">Request Targeted Revision</button>
          ${showSwapBase ? `<button type="button" class="btn btn-secondary btn-sm" data-hitl-action="swap_base_image" data-hitl-ctx="${esc(context)}">Swap Base &amp; Re-Edit</button>` : ""}
          <button type="button" class="btn btn-danger-ghost btn-sm" data-hitl-action="reject" data-hitl-ctx="${esc(context)}">Reject &amp; Learn</button>
        </div>
        ${historyHtml}`;

      containerEl.classList.remove("hidden");
      return;
    }

    // 3. APPROVED STATE (including 1-click Merch -> 5s Motion Reel CTA!)
    if (run.status === "approved") {
      containerEl.classList.add("approved-state");
      const beforeUrl = extractRunBeforeUrl(run);
      const isMerch = run.pipeline_type === "merch_pack";
      const merchAssetUrl = isMerch ? extractMerchAnimateAssetUrl(run) : "";

      containerEl.innerHTML = `
        <div class="hitl-head">
          <div>
            <div class="hitl-title">Approved &amp; Synced to Qontext</div>
            <div class="muted small-copy">Run <code>${esc(run.run_id)}</code> passed verification and has been published to the Artifacts Gallery.</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            ${
              beforeUrl
                ? `<div class="seg seg-sm" role="radiogroup" aria-label="Before and after preview toggle" id="${pfx}-before-after-toggle">
                    <button type="button" class="plain seg-opt" data-ba-mode="after" data-ba-ctx="${esc(context)}" aria-checked="${beforeAfterMode !== "before"}">After</button>
                    <button type="button" class="plain seg-opt" data-ba-mode="before" data-ba-ctx="${esc(context)}" aria-checked="${beforeAfterMode === "before"}">Before</button>
                  </div>`
                : ""
            }
            ${
              isMerch
                ? `<button type="button" class="btn btn-dark btn-sm" id="${context === "studio" ? "btn-animate-merch-reel" : "modal-btn-animate-merch-reel"}" data-animate-merch-url="${esc(merchAssetUrl)}">Animate as 5s Motion Reel →</button>`
                : ""
            }
          </div>
        </div>`;
      containerEl.classList.remove("hidden");
      return;
    }

    // 4. REJECTED / FAILED STATE
    if (run.status === "rejected" || run.status === "failed") {
      containerEl.classList.add("rejected-state");
      containerEl.innerHTML = `
        <div class="hitl-head">
          <div>
            <div class="hitl-title">${run.status === "rejected" ? "Run Rejected & Logged" : "Workflow Run Failed"}</div>
            <div class="muted small-copy">${esc(run.error || run.decision?.rationale || "Feedback recorded for future runs.")}</div>
          </div>
          <span class="tag tag-danger">${esc(humanRunStatusLabel(run.status))}</span>
        </div>`;
      containerEl.classList.remove("hidden");
      return;
    }

    containerEl.classList.add("hidden");
    containerEl.innerHTML = "";
  }

  function applyBeforeAfterToCanvas(context, mode) {
    const run = context === "studio" ? state.activeRun : state.modalRun;
    if (!run) return;
    if (context === "studio") {
      state.studioBeforeAfter = mode;
    } else {
      state.modalBeforeAfter = mode;
    }

    const pfx = context === "studio" ? "hitl" : "modal-hitl";
    $$(`#${pfx}-before-after-toggle .seg-opt`).forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.dataset.baMode === mode));
    });

    const targetUrl = mode === "before" ? extractRunBeforeUrl(run) : extractRunPreviewUrl(run);
    if (!targetUrl) return;

    const cacheUrl = `${targetUrl}${targetUrl.includes("?") ? "&" : "?"}t=${Date.now()}`;
    const raster = isRasterUrl(targetUrl);

    if (context === "studio") {
      const iframe = $("#studio-preview-iframe");
      const imgWrap = $("#studio-preview-img-wrap");
      const img = $("#studio-preview-img");
      $("#studio-preview-empty").classList.add("hidden");
      if (raster) {
        iframe.classList.add("hidden");
        imgWrap.classList.remove("hidden");
        img.src = cacheUrl;
      } else {
        imgWrap.classList.add("hidden");
        iframe.classList.remove("hidden");
        iframe.src = cacheUrl;
      }
      $("#studio-btn-newtab").href = targetUrl;
    } else {
      const iframe = $("#modal-iframe");
      const imgWrap = $("#modal-img-wrap");
      const img = $("#modal-img");
      if (raster) {
        iframe.classList.add("hidden");
        imgWrap.classList.remove("hidden");
        img.src = cacheUrl;
      } else {
        imgWrap.classList.add("hidden");
        iframe.classList.remove("hidden");
        iframe.src = cacheUrl;
      }
      $("#modal-open-tab").href = targetUrl;
    }
  }

  async function submitHitlResponse(action, context = "studio") {
    const run = context === "studio" ? state.activeRun : state.modalRun;
    if (!run) return;

    const pfx = context === "studio" ? "hitl" : "modal-hitl";
    const feedback = ($(`#${pfx}-feedback-input`)?.value || "").trim();
    const persistRule = Boolean($(`#${pfx}-persist-rule`)?.checked);
    const targetVal = ($(`#${pfx}-target-select`)?.value || "").trim();
    const targetIds = targetVal ? [targetVal] : [];

    let planEdits = null;
    if (run.status === "awaiting_plan_approval" && (action === "edit_plan" || action === "approve")) {
      const jsonInput = $(`#${pfx}-plan-json`);
      const titleInput = $(`#${pfx}-plan-title`);
      if (jsonInput && jsonInput.value.trim()) {
        try {
          const parsed = JSON.parse(jsonInput.value);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            planEdits = parsed;
          }
        } catch (err) {
          toast(`Invalid Plan JSON: ${err.message}`, "err");
          return;
        }
      }
      const titleKey = getPlanTitleKey(run);
      const origTitle = String(getPlanTitleValue(run) || "").trim();
      const newTitle = (titleInput?.value || "").trim();
      if (newTitle && newTitle !== origTitle) {
        const nextEdits = { ...(planEdits || {}) };
        nextEdits[titleKey] = newTitle;
        if (titleKey !== "title" && run.plan_payload && "title" in run.plan_payload) {
          nextEdits.title = newTitle;
        }
        planEdits = nextEdits;
      }
    }

    let baseTemplateId = null;
    let baseImageUrl = null;
    if (action === "swap_base_image") {
      const swapSel = $(`#${pfx}-swap-base`);
      const chosenId = (swapSel?.value || "").trim();
      if (!chosenId) {
        toast("Pick a blank base template from the dropdown before swapping.", "err");
        return;
      }
      const tpl = state.baseTemplates.find((t) => t.template_id === chosenId);
      baseTemplateId = chosenId;
      baseImageUrl = tpl?.image_url || null;
    }

    const meta = PIPELINE_META[run.pipeline_type] || {};
    const drawerEl = context === "studio" ? $("#studio-hitl-drawer") : $("#modal-hitl-drawer");
    const buttons = drawerEl ? Array.from(drawerEl.querySelectorAll("button[data-hitl-action]")) : [];
    buttons.forEach((b) => {
      b.disabled = true;
    });

    toast(`Submitting "${action.replace(/_/g, " ")}" for ${run.run_id}…`);
    try {
      const res = await apiJson(`/api/workflows/runs/${encodeURIComponent(run.run_id)}/respond`, {
        method: "POST",
        body: JSON.stringify({
          action,
          feedback,
          target_ids: targetIds,
          plan_edits: planEdits,
          base_template_id: baseTemplateId,
          base_image_url: baseImageUrl,
          persist_as_brand_rule: persistRule,
          rule_category: meta.ruleCategory || "presentation",
        }),
      });
      const updatedRun = res.run || res;
      if (updatedRun && updatedRun.run_id) {
        if (context === "studio" || state.activeRun?.run_id === updatedRun.run_id) {
          applyWorkflowRunToStudio(updatedRun);
        }
        if (context === "modal" || state.modalRun?.run_id === updatedRun.run_id) {
          state.modalRun = updatedRun;
          state.modalBeforeAfter = "after";
          applyWorkflowRunToModal(updatedRun);
        }
        toast(
          `${meta.label || updatedRun.pipeline_type}: ${humanRunStatusLabel(updatedRun.status)}${persistRule ? " · Rule saved to DESIGN.md & Qontext" : ""}`,
        );
      }
      await Promise.all([loadPendingRuns(), loadWorkflowRuns(), loadArtifacts(), loadStatus()]);
    } catch (err) {
      toast(`Human response failed: ${err.message}`, "err");
      buttons.forEach((b) => {
        b.disabled = false;
      });
    }
  }

  /* ---------- Preview Modal & Studio Canvas ---------- */

  function applyWorkflowRunToStudio(run) {
    if (!run) return;
    state.activeRun = run;
    state.studioBeforeAfter = "after";

    renderStepperFromRun(run);
    renderDecisionScorecard(run, $("#studio-decision-card"));
    renderHitlDrawer(run, $("#studio-hitl-drawer"), "studio");
    renderWorkflowRunsTable();

    const previewUrl = extractRunPreviewUrl(run);
    const meta = PIPELINE_META[run.pipeline_type] || { label: run.pipeline_type, category: "Visuals" };
    const payload = getRunPayload(run);
    const deck = payload.deck || (Array.isArray(payload.slides) ? payload : null);
    const score = run.decision?.composite_score ?? run.validation?.deterministic_score ?? null;
    const title = extractRunTitle(run);
    const statusLabel = humanRunStatusLabel(run.status);

    if (previewUrl) {
      setStudioPreview({
        name: title,
        meta: `${meta.label} · ${statusLabel} · ${run.run_id}`,
        score,
        preview_url: previewUrl,
        isRasterImage: isRasterUrl(previewUrl),
        deck_id: payload.deck_id || null,
        slides: deck?.slides || [],
        category: meta.category,
        brand_id: run.brand_id,
        run_id: run.run_id,
        appealPayload: extractAppealPayloadFromRun(run),
      });
    } else {
      // Plan checkpoint before draft exists yet
      state.studioPreview = {
        name: title,
        meta: `${meta.label} · ${statusLabel} · ${run.run_id}`,
        score,
        preview_url: "",
        category: meta.category,
        brand_id: run.brand_id,
        run_id: run.run_id,
      };
      $("#studio-preview-title").textContent = title;
      $("#studio-preview-meta").textContent = `${meta.label} · ${statusLabel} · Review plan below to generate draft`;
      $("#studio-preview-iframe").classList.add("hidden");
      $("#studio-preview-img-wrap").classList.add("hidden");
      $("#studio-preview-empty").classList.remove("hidden");
      $("#studio-preview-empty").innerHTML = `
        <div class="eyebrow">${esc(statusLabel)}</div>
        <h3>${esc(title)}</h3>
        <p class="muted">Inspect or edit the structured plan in the checkpoint drawer below, then click <b>Approve Plan &amp; Generate</b> to compile the live artifact.</p>`;
      $("#studio-btn-newtab").classList.add("hidden");
      $("#studio-btn-fullscreen").classList.add("hidden");
      $("#studio-btn-appeal").classList.add("hidden");
      $("#studio-slide-regen").classList.add("hidden");
    }
  }

  function applyWorkflowRunToModal(run) {
    if (!run) return;
    renderDecisionScorecard(run, $("#modal-decision-card"));
    renderHitlDrawer(run, $("#modal-hitl-drawer"), "modal");

    const score = run.decision?.composite_score ?? run.validation?.deterministic_score;
    if (score !== undefined && score !== null) {
      $("#modal-score").textContent = `Score ${score}`;
    }
    const url = extractRunPreviewUrl(run);
    if (url) {
      applyBeforeAfterToCanvas("modal", state.modalBeforeAfter);
    }
    if (state.modalArtifact) {
      state.modalArtifact.appealPayload = extractAppealPayloadFromRun(run);
    }
  }

  async function openWorkflowRunInStudio(runId) {
    if (!runId) return;
    try {
      const data = await apiJson(`/api/workflows/runs/${encodeURIComponent(runId)}`);
      const run = data.run || data;
      if (!run?.run_id) throw new Error("Run record unavailable.");
      const meta = PIPELINE_META[run.pipeline_type];
      navigate("studio");
      if (meta?.tab) switchStudioTab(meta.tab);
      applyWorkflowRunToStudio(run);
      toast(`Opened ${meta?.label || run.pipeline_type} (${humanRunStatusLabel(run.status)})`);
    } catch (err) {
      toast(`Could not load run ${runId}: ${err.message}`, "err");
    }
  }

  function openPreviewModal(artifact) {
    const url = safeUrl(artifact.preview_url);
    if (!url) return;
    state.modalArtifact = { ...artifact };
    state.modalRun = null;
    state.modalBeforeAfter = "after";

    $("#modal-title").textContent = artifact.name || "Artifact Preview";
    $("#modal-subtitle").textContent = `${artifact.type_label || artifact.category} · ${artifact.brand_id}`;
    $("#modal-score").textContent = `Score ${artifact.decision_score ?? artifact.score ?? "—"}`;
    $("#modal-open-tab").href = url;
    $("#modal-appeal-box").classList.add("hidden");
    $("#modal-decision-card").classList.add("hidden");
    $("#modal-hitl-drawer").classList.add("hidden");

    const iframe = $("#modal-iframe");
    const imgWrap = $("#modal-img-wrap");
    if (isRasterUrl(url)) {
      iframe.classList.add("hidden");
      iframe.src = "about:blank";
      imgWrap.classList.remove("hidden");
      $("#modal-img").src = `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;
    } else {
      imgWrap.classList.add("hidden");
      iframe.classList.remove("hidden");
      iframe.src = url;
    }

    const isDeck = artifact.category === "Decks" && artifact.deck_id;
    const regenBar = $("#modal-slide-regen");
    const appealBtn = $("#modal-btn-appeal");
    appealBtn.classList.toggle("hidden", artifact.category === "Brand Kits");

    if (isDeck && Array.isArray(artifact.slides) && artifact.slides.length) {
      regenBar.classList.remove("hidden");
      $("#modal-slide-select").innerHTML = artifact.slides
        .map(
          (s, idx) =>
            `<option value="${esc(s.slide_id)}">Slide ${idx + 1}: ${esc(s.headline || s.slide_id).slice(0, 42)}</option>`,
        )
        .join("");
    } else {
      regenBar.classList.add("hidden");
    }

    $("#preview-modal").classList.remove("hidden");

    // Enrich modal with workflow run details, scorecard, Before/After & HITL controls if run_id exists
    if (artifact.run_id) {
      if (state.activeRun?.run_id === artifact.run_id) {
        state.modalRun = state.activeRun;
        applyWorkflowRunToModal(state.activeRun);
      } else {
        apiJson(`/api/workflows/runs/${encodeURIComponent(artifact.run_id)}`)
          .then((data) => {
            const run = data.run || data;
            if (run?.run_id && state.modalArtifact?.run_id === run.run_id) {
              state.modalRun = run;
              applyWorkflowRunToModal(run);
            }
          })
          .catch(() => {
            // Non-blocking enrichment
          });
      }
    }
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
    newTab.href = url || "#";
    newTab.classList.toggle("hidden", !url);
    expandBtn.classList.toggle("hidden", !url);
    appealBtn.classList.toggle("hidden", !info.appealPayload);

    const iframe = $("#studio-preview-iframe");
    const imgWrap = $("#studio-preview-img-wrap");

    if (info.isRasterImage && url) {
      iframe.classList.add("hidden");
      imgWrap.classList.remove("hidden");
      $("#studio-preview-img").src = `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;
    } else if (url) {
      imgWrap.classList.add("hidden");
      iframe.classList.remove("hidden");
      iframe.src = `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;
    }

    const regenBar = $("#studio-slide-regen");
    if (info.deck_id && Array.isArray(info.slides) && info.slides.length) {
      regenBar.classList.remove("hidden");
      $("#studio-slide-select").innerHTML = info.slides
        .map(
          (s, idx) =>
            `<option value="${esc(s.slide_id)}">Slide ${idx + 1}: ${esc(s.headline || s.slide_id).slice(0, 40)}</option>`,
        )
        .join("");
    } else {
      regenBar.classList.add("hidden");
    }
  }

  /* ---------- Unified 8-Pipeline Workflow Runner (SSE + JSON) ---------- */

  async function runUnifiedWorkflow(pipelineType, params, formEl) {
    const btn = formEl?.querySelector('button[type="submit"]');
    const origText = btn ? btn.textContent : "";
    const meta = PIPELINE_META[pipelineType] || { label: pipelineType };

    if (btn) {
      btn.disabled = true;
      btn.textContent = `Running ${meta.label}…`;
    }

    const completed = new Set();
    let activeRunId = "";
    let latestStage = "load_context";
    let revisionCount = 0;

    $("#studio-decision-card").classList.add("hidden");
    $("#studio-hitl-drawer").classList.add("hidden");
    renderWorkflowStepper({
      pipelineType,
      reviewMode: state.reviewMode,
      currentStage: "load_context",
      completedStages: completed,
      status: "running",
      revisionCount: 0,
      message: `Starting ${meta.label} (${state.reviewMode.replace(/_/g, " ")})…`,
    });

    try {
      const res = await fetch("/api/workflows/runs?stream=true", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream, application/json",
        },
        body: JSON.stringify({
          pipeline_type: pipelineType,
          brand_path: state.activeBrand?.brand_path || null,
          review_mode: state.reviewMode,
          max_revisions: 2,
          params,
          stream: true,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || errData.error || `HTTP ${res.status}`);
      }

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      let finalRun = null;

      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let currentEvent = "message";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) {
              currentEvent = "message";
              continue;
            }
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              const rawJson = line.slice(5).trim();
              if (!rawJson) continue;
              let payload;
              try {
                payload = JSON.parse(rawJson);
              } catch {
                continue;
              }

              if (payload.run_id) activeRunId = payload.run_id;

              if (currentEvent === "error" || currentEvent === "run_failed") {
                throw new Error(payload.detail || payload.error || payload.message || "Workflow failed");
              }

              if (
                currentEvent === "stage" ||
                currentEvent === "stage_completed" ||
                currentEvent === "validation_completed" ||
                currentEvent === "decision_rendered" ||
                currentEvent === "repair_completed" ||
                currentEvent === "run_started"
              ) {
                const stg = payload.stage || latestStage;
                const stageCompleted =
                  payload.status === "completed" ||
                  currentEvent === "stage_completed" ||
                  currentEvent === "validation_completed" ||
                  currentEvent === "decision_rendered" ||
                  currentEvent === "repair_completed";
                if (stg && stg !== "queued") {
                  if (stageCompleted) {
                    completed.add(stg);
                  }
                  if (stg === "targeted_repair") {
                    if (stageCompleted) {
                      revisionCount = Number(payload.data?.revision_count || revisionCount + 1);
                      completed.delete("deterministic_gate");
                      completed.delete("multimodal_and_appeal_gate");
                      completed.delete("gemini_decision_gate");
                    } else {
                      completed.delete("targeted_repair");
                    }
                  }
                  latestStage = stg;
                }

                let nextStage = stg;
                if (stageCompleted) {
                  if (stg === "targeted_repair") {
                    nextStage = "deterministic_gate";
                  } else if (
                    stg === "gemini_decision_gate" &&
                    payload.data?.verdict === "AUTO_REVISE" &&
                    revisionCount < 2
                  ) {
                    completed.delete("targeted_repair");
                    nextStage = "targeted_repair";
                  } else {
                    const nextIdx = STAGE_ORDER.indexOf(stg);
                    if (nextIdx >= 0 && nextIdx + 1 < STAGE_ORDER.length) {
                      nextStage = STAGE_ORDER[nextIdx + 1];
                      if (
                        nextStage === "human_plan_gate" &&
                        state.reviewMode !== "staged_checkpoints"
                      ) {
                        nextStage = "generate_draft";
                      }
                    }
                  }
                }

                renderWorkflowStepper({
                  pipelineType,
                  runId: activeRunId,
                  reviewMode: state.reviewMode,
                  currentStage: nextStage || stg,
                  completedStages: completed,
                  status: payload.status === "failed" ? "failed" : "running",
                  revisionCount,
                  message: payload.message || `Stage: ${stg}`,
                });
              } else if (currentEvent === "awaiting_human" || currentEvent === "human_gate_paused") {
                if (payload.run) {
                  finalRun = payload.run;
                  applyWorkflowRunToStudio(finalRun);
                }
              } else if (currentEvent === "complete" || currentEvent === "run_approved") {
                if (payload.run) {
                  finalRun = payload.run;
                  applyWorkflowRunToStudio(finalRun);
                }
              }
            }
          }
        }
      } else {
        const json = await res.json();
        finalRun = json.run || json;
        if (finalRun?.run_id) {
          applyWorkflowRunToStudio(finalRun);
        }
      }

      if (!finalRun && activeRunId) {
        const fetched = await apiJson(`/api/workflows/runs/${encodeURIComponent(activeRunId)}`);
        finalRun = fetched.run || fetched;
        if (finalRun?.run_id) applyWorkflowRunToStudio(finalRun);
      }

      if (finalRun) {
        if (PENDING_STATUSES.has(finalRun.status)) {
          toast(`${meta.label} paused at ${humanRunStatusLabel(finalRun.status)} — review below.`);
        } else if (finalRun.status === "approved") {
          toast(`Approved ${meta.label}: "${extractRunTitle(finalRun)}"`);
        } else if (finalRun.status === "rejected" || finalRun.status === "failed") {
          toast(`${meta.label} ${finalRun.status}: ${finalRun.error || finalRun.decision?.rationale || ""}`, "err");
        }
      }

      await Promise.all([loadPendingRuns(), loadWorkflowRuns(), loadArtifacts(), loadStatus()]);
    } catch (err) {
      renderWorkflowStepper({
        pipelineType,
        runId: activeRunId,
        reviewMode: state.reviewMode,
        currentStage: latestStage,
        completedStages: completed,
        status: "failed",
        revisionCount,
        message: err.message,
      });
      toast(`${meta.label} failed: ${err.message}`, "err");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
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
        ? report.personas
            .map(
              (p) =>
                `${p.persona?.role_title || p.persona?.role || p.persona?.name || "Buyer"}: ${p.overall_persona_score}/100`,
            )
            .join(" · ")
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

  /* ---------- Governance, Audit, Firewall & Qontext ---------- */

  async function refreshDesignMd() {
    const bp = state.advisorPersistedPath || state.activeBrand?.brand_path;
    const usePath = Boolean(bp && !String(bp).startsWith("clickhouse:"));
    try {
      const dmd = await apiJson(
        `/api/brand/design-md${usePath ? `?brand_path=${encodeURIComponent(bp)}` : ""}`,
      );
      state.designMdText = dmd.design_md || "";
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

  async function loadGovernanceData(opts = {}) {
    const bid = state.activeBrand?.brand_id;

    await refreshDesignMd();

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

    const tasks = [runBrandAudit()];
    if (!opts.skipAdvisor) {
      if (state.advisorReport && state.advisorReport.brand_id === bid) {
        renderGovAdvisorWorkbench();
      } else {
        tasks.push(loadAdvisorReport(false));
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

      const advisorApplyBtn = ev.target.closest("[data-advisor-apply-id]");
      if (advisorApplyBtn) {
        void applyAdvisorFix(advisorApplyBtn.dataset.advisorApplyId, advisorApplyBtn);
        return;
      }

      const advisorPromptBtn = ev.target.closest("[data-advisor-prompt]");
      if (advisorPromptBtn) {
        const promptText = advisorPromptBtn.dataset.advisorPrompt || "";
        if (promptText) void sendAdvisorChat(promptText);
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

      const openRunBtn = ev.target.closest("[data-open-run-id]");
      if (openRunBtn) {
        void openWorkflowRunInStudio(openRunBtn.dataset.openRunId);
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

      const baBtn = ev.target.closest("[data-ba-mode]");
      if (baBtn) {
        applyBeforeAfterToCanvas(baBtn.dataset.baCtx || "studio", baBtn.dataset.baMode || "after");
        return;
      }

      const hitlBtn = ev.target.closest("[data-hitl-action]");
      if (hitlBtn) {
        void submitHitlResponse(hitlBtn.dataset.hitlAction, hitlBtn.dataset.hitlCtx || "studio");
        return;
      }

      const animateMerchBtn = ev.target.closest("[data-animate-merch-url]");
      if (animateMerchBtn) {
        const assetUrl = safeUrl(animateMerchBtn.dataset.animateMerchUrl || "");
        if (!assetUrl) {
          toast("No merch mockup image is available to animate yet — generate a merch mockup first.", "err");
          return;
        }
        $("#preview-modal").classList.add("hidden");
        navigate("studio");
        switchStudioTab("motion");
        $("#motion-mode").value = "merch_product_reel";
        $("#motion-duration").value = "5";
        $("#motion-source-url").value = assetUrl;
        const picker = $("#motion-source-picker");
        if (picker) {
          const existing = Array.from(picker.options).find((o) => o.value === assetUrl);
          if (existing) {
            picker.value = assetUrl;
          } else {
            const opt = document.createElement("option");
            opt.value = assetUrl;
            const runTitle =
              (state.modalRun?.pipeline_type === "merch_pack" && extractRunTitle(state.modalRun)) ||
              (state.activeRun?.pipeline_type === "merch_pack" && extractRunTitle(state.activeRun)) ||
              "Approved Merch Mockup";
            opt.textContent = `[Approved Merch] ${runTitle}`;
            picker.appendChild(opt);
            picker.value = assetUrl;
          }
        }
        const brandName = state.activeBrand?.name || "Brand";
        $("#motion-prompt").value =
          `5-second 360-degree studio product turntable reel showcasing ${brandName} approved merchandise with crisp studio lighting and brand-locked typography`;
        $("#form-motion").scrollIntoView({ behavior: "smooth", block: "nearest" });
        toast("Loaded approved merch asset into Motion Reel Studio (5s Turntable).");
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
      await Promise.all([
        loadStatus(),
        loadBrands(),
        loadArtifacts(),
        loadPendingRuns(),
        loadWorkflowRuns(),
        loadBaseTemplates(),
      ]);
      void loadAdvisorReport(false);
      toast("Workspace synced across all tracks.");
    });

    // Cross-track iframe postMessage bridge (:3100 Onboarding & :3200 Platform)
    window.addEventListener("message", (ev) => {
      if (!getAllowedEmbedOrigins().has(ev.origin)) return;
      const data = ev.data;
      if (!data || typeof data !== "object") return;
      const msgType = String(data.type || "");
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
            setView(target);
            if (target === "platform" && bid) {
              notifyPlatformBrandChange(bid);
            }
          })();
        }
      }
    });

    // Brand Advice Agent controls (Command Hub & Governance Workbench)
    $("#hub-advisor-deep-btn")?.addEventListener("click", () => void loadAdvisorReport(true));
    $("#gov-advisor-refresh")?.addEventListener("click", () => void loadAdvisorReport(false));
    $("#gov-advisor-deep")?.addEventListener("click", () => void loadAdvisorReport(true));
    $$("#advisor-rec-filters .seg-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.advisorFilter = btn.dataset.advisorFilter || "all";
        renderGovAdvisorWorkbench();
      });
    });
    $("#form-advisor-chat")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const input = $("#advisor-chat-input");
      if (!input) return;
      const msg = input.value.trim();
      if (!msg) return;
      void sendAdvisorChat(msg);
    });

    // Studio Viewport Switcher & Durable Run History controls
    $$("#studio-viewport-switcher .seg-opt").forEach((btn) => {
      btn.addEventListener("click", () => setStudioViewport(btn.dataset.viewport || "fit"));
    });
    $("#studio-runs-active-label")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
    });
    $("#studio-runs-active-only")?.addEventListener("change", (ev) => {
      state.runsActiveOnly = ev.target.checked;
      void loadWorkflowRuns();
    });
    $("#btn-refresh-runs")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      void loadWorkflowRuns();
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
        state.advisorOverrideBrand = null;
        state.advisorPersistedPath = null;
        state.hasAdvisorOverride = false;
        state.appliedAdvisorIds = new Set();
        await Promise.all([
          loadBrands(),
          loadArtifacts(),
          loadStatus(),
          loadPendingRuns(),
          loadWorkflowRuns(),
        ]);
        notifyPlatformBrandChange(state.activeBrand?.brand_id);
        await loadBaseTemplates();
        void loadAdvisorReport(false);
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

    // Review Mode segmented control
    $$("#studio-review-mode .seg-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.reviewMode || "autonomous";
        state.reviewMode = mode;
        $$("#studio-review-mode .seg-opt").forEach((b) =>
          b.setAttribute("aria-checked", String(b.dataset.reviewMode === mode)),
        );
        const helper = $("#studio-review-mode-helper");
        if (helper && REVIEW_MODE_HELPERS[mode]) {
          helper.textContent = REVIEW_MODE_HELPERS[mode];
        }
      });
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

    // Motion asset binder
    $("#motion-source-picker").addEventListener("change", (ev) => {
      if (ev.target.value) {
        $("#motion-source-url").value = ev.target.value;
      }
    });
    $("#btn-motion-use-latest").addEventListener("click", () => {
      const sel = $("#motion-source-picker");
      const firstRealOpt = sel && sel.options.length > 1 ? sel.options[1].value : "";
      if (firstRealOpt) {
        sel.value = firstRealOpt;
        $("#motion-source-url").value = firstRealOpt;
        toast("Bound latest approved Merch / Visual mockup.");
      } else {
        toast("No approved Merch or Visual assets found yet — generate one first.", "err");
      }
    });

    // All 8 Studio Forms -> Unified POST /api/workflows/runs?stream=true
    $("#form-presentation").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const prompt = $("#pres-prompt").value.trim();
      if (!prompt) return;
      void runUnifiedWorkflow(
        "presentation",
        {
          prompt,
          slide_count: Number($("#pres-slides").value || 6),
          enable_nano_banana: $("#pres-nanobanana").checked,
        },
        ev.currentTarget,
      );
    });

    $("#form-document").addEventListener("submit", (ev) => {
      ev.preventDefault();
      void runUnifiedWorkflow(
        "business_document",
        {
          doc_type: $("#doc-type").value,
          custom_focus: $("#doc-focus").value.trim() || null,
        },
        ev.currentTarget,
      );
    });

    $("#form-collateral").addEventListener("submit", (ev) => {
      ev.preventDefault();
      void runUnifiedWorkflow(
        "sales_collateral",
        {
          collateral_type: $("#coll-type").value,
          focus: $("#coll-focus").value.trim(),
          recipient_or_competitor: $("#coll-recipient").value.trim(),
        },
        ev.currentTarget,
      );
    });

    $("#form-landing").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const includeHero = $("#lp-hero-visual").checked;
      void runUnifiedWorkflow(
        "landing_page",
        {
          campaign_goal: $("#lp-goal").value.trim(),
          focus: $("#lp-focus").value.trim(),
          include_hero_visual: includeHero,
          base_template_id: includeHero ? "device-laptop-desk" : null,
        },
        ev.currentTarget,
      );
    });

    $("#form-merch").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const overrides = { ...state.merchBaseOverrides };
      const firstOverride = Object.values(overrides)[0] || null;
      const firstTpl = firstOverride
        ? state.baseTemplates.find((t) => t.template_id === firstOverride)
        : null;
      void runUnifiedWorkflow(
        "merch_pack",
        {
          campaign_theme: $("#merch-theme").value.trim(),
          item_types: Array.from(state.selectedMerchItems),
          base_template_overrides: overrides,
          base_template_id: firstOverride,
          base_image_url: firstTpl?.image_url || null,
          enable_nano_banana: $("#merch-nanobanana").checked,
        },
        ev.currentTarget,
      );
    });

    $("#form-svg").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const prompt = $("#svg-prompt").value.trim();
      if (!prompt) return;
      void runUnifiedWorkflow(
        "brand_svg",
        {
          prompt,
          category: $("#svg-category").value,
          surface_theme: $("#svg-theme").value,
        },
        ev.currentTarget,
      );
    });

    $("#form-visual").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const prompt = $("#vis-prompt").value.trim();
      if (!prompt) return;
      const tplId = ($("#vis-base-template").value || "").trim() || null;
      const tpl = tplId ? state.baseTemplates.find((t) => t.template_id === tplId) : null;
      void runUnifiedWorkflow(
        "visual_asset",
        {
          prompt,
          logo_mode: $("#vis-logo-mode").value,
          use_pro: $("#vis-pro").checked,
          base_template_id: tplId,
          base_image_url: tpl?.image_url || null,
        },
        ev.currentTarget,
      );
    });

    $("#form-motion").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const prompt = $("#motion-prompt").value.trim();
      if (!prompt) return;
      const motionMode = $("#motion-mode").value;
      const duration = Math.max(3, Math.min(8, Number($("#motion-duration").value || 5)));
      const srcUrl = safeUrl($("#motion-source-url").value.trim()) || null;
      void runUnifiedWorkflow(
        "motion_reel",
        {
          motion_mode: motionMode,
          aspect_ratio: $("#motion-aspect").value || "16:9",
          duration_seconds: duration,
          prompt,
          source_asset_url: srcUrl,
          use_genie_world: motionMode === "genie_4_world_stage",
        },
        ev.currentTarget,
      );
    });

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
      const payload =
        (state.activeRun ? extractAppealPayloadFromRun(state.activeRun) : null) ||
        state.studioPreview?.appealPayload;
      if (payload) {
        void runMarketAppealCritic(payload, $("#studio-appeal-box"));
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
        if (state.galleryCategory === "Pending") {
          void Promise.all([loadPendingRuns(), loadArtifacts()]);
        } else {
          void loadArtifacts();
        }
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
            artifact_id: state.studioPreview?.deck_id || state.activeRun?.run_id || "workspace-governance",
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
      $("#modal-img").src = "";
      state.modalRun = null;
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
      const richPayload =
        (state.modalRun ? extractAppealPayloadFromRun(state.modalRun) : null) ||
        art.appealPayload || {
          brand_path: state.activeBrand?.brand_path || null,
          artifact_type:
            art.category === "Decks"
              ? "presentation"
              : art.category === "Landing Pages"
                ? "landing_page"
                : "collateral",
          artifact_id: art.deck_id || art.run_id || art.id || "artifact-preview",
          headline: art.name || "",
          raw_text: art.summary || art.name || "",
        };
      void runMarketAppealCritic(richPayload, $("#modal-appeal-box"));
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
    await Promise.all([
      loadArtifacts(),
      loadPendingRuns(),
      loadWorkflowRuns(),
      loadBaseTemplates(),
      loadAdvisorReport(false),
    ]);
    // Periodic lightweight status check so booting :3100, :3200, or pending approvals updates automatically
    window.setInterval(() => void loadStatus(), 12000);
  }

  void init();
})();
