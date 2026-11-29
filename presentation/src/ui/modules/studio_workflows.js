/* Markedown Creation Studio Workflow Controller — 8-pipeline stepper, SSE stream + disconnect
   recovery polling, deterministic audit findings scorecard (WCAG / CIEDE2000 / DESIGN.md),
   HITL plan & final review controls, Before/After visual diff slider, and durable run history. */

(() => {
  "use strict";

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

  const REVIEW_MODE_LABELS = {
    autonomous: "Autonomous",
    final_approval: "Final Approval",
    staged_checkpoints: "Staged",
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

  const PENDING_STATUSES = new Set([
    "awaiting_plan_approval",
    "awaiting_final_approval",
    "escalated_to_human",
  ]);

  const MERCH_BASE_TEMPLATE_TYPES = new Set([
    "apparel",
    "tote_bag",
    "drinkware",
    "notebook_stationery",
    "packaging_box",
    "event_signage",
    "sticker_lanyard",
  ]);
  const LANDING_BASE_TEMPLATE_TYPES = new Set(["landing_hero", "slide_visual"]);

  function isRasterUrl(url) {
    return /\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(String(url ?? ""));
  }

  function isSvgUrl(url) {
    return /\.svg(\?.*)?$/i.test(String(url ?? ""));
  }

  function isTerminalOrPausedRunStatus(status) {
    return (
      status === "approved" ||
      status === "completed" ||
      status === "rejected" ||
      status === "failed" ||
      PENDING_STATUSES.has(status)
    );
  }

  function statusTagClass(status) {
    const s = String(status || "").toLowerCase();
    if (s === "approved" || s === "completed") return "tag-accent-2";
    if (
      s === "awaiting approval" ||
      s === "awaiting_final_approval" ||
      s === "awaiting_plan_approval" ||
      s === "interrupted"
    ) {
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
      interrupted: "Connection Interrupted",
      awaiting_plan_approval: "Plan Gate",
      awaiting_final_approval: "Awaiting Approval",
      escalated_to_human: "Escalated",
      approved: "Approved",
      completed: "Completed",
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
    const fin =
      run?.final_payload && Object.keys(run.final_payload).length ? run.final_payload : null;
    const drf =
      run?.draft_payload && Object.keys(run.draft_payload).length ? run.draft_payload : null;
    return { ...(drf || {}), ...(fin || {}) };
  }

  function classifyFindingCategory(issueObj) {
    const raw = `${issueObj?.gate || ""} ${issueObj?.code || ""} ${issueObj?.rule || ""} ${issueObj?.message || ""} ${issueObj?.issue || ""}`.toLowerCase();
    if (/wcag|contrast|luminance|readab|legib/.test(raw)) return "WCAG";
    if (/ciede|delta.?e|de00|color|palette|avoid|hex|swatch|firewall/.test(raw)) return "ΔE00";
    if (/design\.?md|token|font|typography|scale|spacing/.test(raw)) return "DESIGN.md";
    if (/math|subtotal|vat|tax|total|invoice|price/.test(raw)) return "Math";
    if (/vision|pixel|overlap|clip|layout|overflow/.test(raw)) return "Vision";
    return "Audit";
  }

  function buildDeterministicAuditFindings(run) {
    const val = run?.validation || null;
    if (!val) return [];

    const pills = [];
    const detScore = Number.isFinite(Number(val.deterministic_score))
      ? Number(val.deterministic_score)
      : null;
    const detIssues = Array.isArray(val.deterministic_issues) ? val.deterministic_issues : [];
    const visIssues = Array.isArray(val.vision_issues) ? val.vision_issues : [];

    // 1. DESIGN.md deterministic verdict pill
    const dmdOk = val.design_md_passed !== false;
    pills.push({
      tone: !dmdOk ? "err" : detScore !== null && detScore < 85 ? "warn" : "ok",
      label: detScore !== null ? `DESIGN.md ${detScore}/100` : dmdOk ? "DESIGN.md PASS" : "DESIGN.md FAIL",
      title: dmdOk
        ? `DESIGN.md token & hierarchy lint passed (${detScore ?? 100}/100)`
        : "DESIGN.md deterministic lint flagged blocking violations",
    });

    // 2. WCAG contrast / readability pill
    const wcagIssues = detIssues.filter((i) => classifyFindingCategory(i) === "WCAG");
    const wcagBlocking =
      val.pixel_audit_passed === false ||
      wcagIssues.some((i) => String(i?.severity || "").toLowerCase() === "blocking" || String(i?.severity || "").toLowerCase() === "error");
    const wcagWarn = !wcagBlocking && wcagIssues.length > 0;
    pills.push({
      tone: wcagBlocking ? "err" : wcagWarn ? "warn" : "ok",
      label: wcagBlocking
        ? `WCAG Fail (${wcagIssues.length || 1})`
        : wcagWarn
          ? `WCAG ${wcagIssues.length} warn`
          : "WCAG AA Verified",
      title: wcagIssues.length
        ? wcagIssues.map((i) => i.message || i.issue || i.code).join(" · ")
        : "WCAG AA contrast and legibility checks passed",
    });

    // 3. CIEDE2000 ΔE00 palette lock pill
    const ciedeIssues = detIssues.filter((i) => classifyFindingCategory(i) === "ΔE00");
    const ciedeOk = val.sebastian_rules_passed !== false && val.firewall_passed !== false;
    pills.push({
      tone: !ciedeOk ? "err" : ciedeIssues.length ? "warn" : "ok",
      label: ciedeOk
        ? ciedeIssues.length
          ? `ΔE00 ${ciedeIssues.length} note`
          : "CIEDE2000 ΔE00 ≤ 2"
        : "ΔE00 Palette Drift",
      title: ciedeIssues.length
        ? ciedeIssues.map((i) => i.message || i.issue || i.code).join(" · ")
        : "Brand hex palette and avoid-list firewall passed",
    });

    // 4. Commercial math check for business documents
    if (run.pipeline_type === "business_document") {
      const mathOk = val.commercial_math_passed !== false;
      pills.push({
        tone: mathOk ? "ok" : "err",
        label: mathOk ? "Commercial Math OK" : "Math Mismatch",
        title: mathOk
          ? "Line items, subtotals, VAT, and totals reconciled"
          : "Commercial table math discrepancy flagged",
      });
    }

    // 5. Concrete individual findings (up to 3 concise finding pills) or clean summary
    const combinedIssues = [
      ...detIssues.map((i) => ({ ...i, _cat: classifyFindingCategory(i) })),
      ...visIssues.map((i) => ({ ...i, _cat: "Vision" })),
    ];

    if (!combinedIssues.length && Number(val.blocking_count || 0) === 0 && Number(val.warning_count || 0) === 0) {
      pills.push({
        tone: "ok",
        label: "0 blocking findings",
        title: "All deterministic WCAG, CIEDE2000, and DESIGN.md checks passed cleanly",
      });
    } else {
      for (const issue of combinedIssues.slice(0, 3)) {
        const msg = String(issue.message || issue.issue || issue.detail || issue.code || "").trim();
        if (!msg) continue;
        const sev = String(issue.severity || "").toLowerCase();
        const isErr = sev === "blocking" || sev === "error" || sev === "critical";
        const shortText = msg.length > 42 ? `${msg.slice(0, 39)}…` : msg;
        pills.push({
          tone: isErr ? "err" : "warn",
          label: `${issue._cat}: ${shortText}`,
          title: `[${issue._cat}${issue.target_id ? ` · ${issue.target_id}` : ""}] ${msg}`,
        });
      }
      if (combinedIssues.length > 3) {
        pills.push({
          tone: Number(val.blocking_count || 0) > 0 ? "err" : "warn",
          label: `+${combinedIssues.length - 3} more`,
          title: `${combinedIssues.length} total deterministic/vision findings`,
        });
      }
    }

    return pills;
  }

  function createWorkflowStudioController(ctx = {}) {
    const utils = ctx.utils || window.MarkedownUI?.utils || {};
    const { esc, safeUrl, apiJson, toast, sleep } = utils;
    const fmtDate = utils.fmtDate || utils.fmtTime || ((v) => String(v || "—"));
    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => Array.from(document.querySelectorAll(sel));

    const runsEndpoint = ctx.runsEndpoint || "/api/workflows/runs";
    const animateMerchButtonId = ctx.animateMerchButtonId || "btn-animate-merch-reel";

    const studioState = {
      studioTab: "presentation",
      studioViewport: "fit",
      reviewMode: "autonomous",
      pendingRuns: [],
      pendingCount: 0,
      workflowRuns: [],
      runsActiveOnly: true,
      activeRun: null,
      studioBeforeAfter: "after",
      studioPreview: null,
      studioComparePairs: [],
      studioCompareActive: false,
      studioCompareIndex: 0,
      studioComparePos: 50,
      interruptedRunCtx: null,
      modalArtifact: null,
      modalRun: null,
      modalBeforeAfter: "after",
    };

    const scoreColor =
      typeof ctx.scoreColor === "function"
        ? ctx.scoreColor
        : (score) => {
            const n = Number(score) || 0;
            if (n >= 90) return "var(--color-accent-2)";
            if (n >= 80) return "var(--color-neutral-600)";
            return "var(--color-accent)";
          };

    function getActiveBrand() {
      return typeof ctx.getActiveBrand === "function" ? ctx.getActiveBrand() : null;
    }

    function getBaseTemplates() {
      return typeof ctx.getBaseTemplates === "function" ? ctx.getBaseTemplates() || [] : [];
    }

    function getArtifacts() {
      return typeof ctx.getArtifacts === "function" ? ctx.getArtifacts() || [] : [];
    }

    function isImageUrl(url) {
      const safe = safeUrl(url);
      return Boolean(safe) && (isRasterUrl(safe) || isSvgUrl(safe));
    }

    function resolveBaseTemplateImageUrl(templateId) {
      const tid = String(templateId || "").trim();
      if (!tid) return "";
      const found = getBaseTemplates().find((t) => t.template_id === tid);
      return found ? safeUrl(found.image_url) : "";
    }

    function getCompatibleBaseTemplates(pipelineType) {
      const all = getBaseTemplates();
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

    /* ---------- Run Payload Extractors ---------- */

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
      const vis = p.visual || {};
      const plan = run.plan_payload || {};
      const params = run.params || {};
      const tplId =
        p.base_template_id ||
        vis.base_template_id ||
        plan.base_template_id ||
        params.base_template_id ||
        "";
      const candidates = [
        run.before_preview_url,
        p.before_preview_url,
        p.before_image_url,
        p.base_template_url,
        p.source_image_url,
        p.base_image_url,
        vis.before_image_url,
        vis.base_template_url,
        vis.source_image_url,
        vis.base_image_url,
        plan.before_image_url,
        plan.base_template_url,
        plan.base_image_url,
        params.before_image_url,
        params.base_template_url,
        params.source_image_url,
        params.base_image_url,
        resolveBaseTemplateImageUrl(tplId),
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
        `${run.brand_name || getActiveBrand()?.name || "Brand"} ${meta.label}`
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

      for (const c of heroCandidates) {
        const safe = safeUrl(c);
        if (safe && !isSvgUrl(safe)) return safe;
      }
      for (const item of items) {
        const safe = safeUrl(item.base_composite_preview_url);
        if (safe && !isSvgUrl(safe)) return safe;
      }
      for (const item of items) {
        for (const c of [
          item.asset_url,
          item.mockup_url,
          item.rendered_image_url,
          item.preview_image_url,
          item.image_url,
        ]) {
          const safe = safeUrl(c);
          if (safe && isRasterUrl(safe)) return safe;
        }
      }
      for (const c of [p.asset_url, draft.asset_url]) {
        const safe = safeUrl(c);
        if (safe && isRasterUrl(safe)) return safe;
      }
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

    function extractRunComparePairs(run) {
      if (!run) return [];
      const pt = run.pipeline_type;
      if (pt !== "visual_asset" && pt !== "merch_pack") {
        return [];
      }

      const p = getRunPayload(run);
      const pairs = [];
      const seen = new Set();
      const pushPair = (label, beforeRaw, afterRaw) => {
        const beforeUrl = safeUrl(beforeRaw);
        const afterUrl = safeUrl(afterRaw);
        if (!isImageUrl(beforeUrl) || !isImageUrl(afterUrl) || beforeUrl === afterUrl) {
          return;
        }
        const key = `${beforeUrl}|${afterUrl}`;
        if (seen.has(key)) return;
        seen.add(key);
        pairs.push({
          label: String(label || "Visual Diff").trim() || "Visual Diff",
          beforeUrl,
          afterUrl,
        });
      };

      if (pt === "merch_pack") {
        const draft = run.draft_payload || {};
        const items = [
          ...(Array.isArray(p.lookbook?.items) ? p.lookbook.items : []),
          ...(Array.isArray(p.items) ? p.items : []),
          ...(Array.isArray(draft.lookbook?.items) ? draft.lookbook.items : []),
          ...(Array.isArray(draft.items) ? draft.items : []),
        ].filter((item) => item && typeof item === "object");

        for (const item of items) {
          const beforeCand =
            item.base_template_url ||
            item.before_image_url ||
            item.source_image_url ||
            item.base_image_url ||
            resolveBaseTemplateImageUrl(item.base_template_id);
          const afterCand =
            item.base_composite_preview_url ||
            item.asset_url ||
            item.mockup_url ||
            item.rendered_image_url ||
            item.preview_image_url ||
            item.image_url;
          const itemLabel =
            item.production_spec?.product_name ||
            item.title ||
            String(item.item_type || "Merch Item").replace(/_/g, " ");
          pushPair(itemLabel, beforeCand, afterCand);
        }

        if (!pairs.length) {
          pushPair("Merch Mockup", extractRunBeforeUrl(run), extractMerchAnimateAssetUrl(run));
        }
        return pairs;
      }

      const vis = p.visual || {};
      const afterCand =
        extractRunPreviewUrl(run) || p.asset_url || vis.asset_url || p.mockup_url || "";
      let beforeCand = extractRunBeforeUrl(run);
      if (!beforeCand) {
        const selectedTplId = ($("#vis-base-template")?.value || "").trim();
        const runTplId = String(
          p.base_template_id ||
            vis.base_template_id ||
            run.plan_payload?.base_template_id ||
            run.params?.base_template_id ||
            "",
        ).trim();
        if (selectedTplId && runTplId && selectedTplId === runTplId) {
          beforeCand =
            resolveBaseTemplateImageUrl(selectedTplId) ||
            $("#vis-base-thumb img")?.getAttribute("src") ||
            "";
        }
      }
      pushPair(extractRunTitle(run), beforeCand, afterCand);
      return pairs;
    }

    function extractAppealPayloadFromRun(run) {
      if (!run) return null;
      const meta = PIPELINE_META[run.pipeline_type] || {};
      const p = getRunPayload(run);
      const plan = run.plan_payload || {};
      const brandPath = run.brand_path || getActiveBrand()?.brand_path || null;
      const artifactId =
        p.deck_id || p.artifact_id || p.document?.doc_id || run.run_id || "artifact-draft";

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
              const id =
                item.item_type ||
                item.item_id ||
                item.production_spec?.item_type ||
                item.spec?.item_type;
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

    /* ---------- Studio Viewport, Tabs & Motion Source Picker ---------- */

    function switchStudioTab(tab) {
      studioState.studioTab = tab;
      $$("#studio-tabs .seg-opt").forEach((b) =>
        b.setAttribute("aria-checked", String(b.dataset.studioTab === tab)),
      );
      $$(".studio-form[data-panel]").forEach((f) => {
        f.classList.toggle("hidden", f.dataset.panel !== tab);
      });
    }

    function setStudioViewport(mode) {
      const allowed = new Set(["fit", "a4", "desktop", "mobile", "square"]);
      const next = allowed.has(mode) ? mode : "fit";
      studioState.studioViewport = next;
      const shell = $("#studio-frame-shell");
      if (shell) shell.dataset.viewport = next;
      $$("#studio-viewport-switcher .seg-opt").forEach((btn) => {
        btn.setAttribute("aria-checked", String(btn.dataset.viewport === next));
      });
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

      if (
        studioState.activeRun?.pipeline_type === "merch_pack" &&
        studioState.activeRun.status === "approved"
      ) {
        const mUrl = extractMerchAnimateAssetUrl(studioState.activeRun);
        if (mUrl) addOption(mUrl, `[Approved Merch] ${extractRunTitle(studioState.activeRun)}`);
      }

      const eligible = getArtifacts().filter(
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

    /* ---------- Pending Human Approvals & Durable Workflow Run History ---------- */

    function renderPendingUi() {
      const count = Math.max(studioState.pendingRuns.length, Number(studioState.pendingCount || 0));

      const badge = $("#nav-pending-count");
      if (badge) {
        badge.textContent = String(count);
        badge.classList.toggle("hidden", count === 0);
      }

      const pendingFilterBtn = $('#gallery-filters [data-cat="Pending"]');
      if (pendingFilterBtn) {
        const countSpan = pendingFilterBtn.querySelector(".gallery-chip-count");
        if (countSpan) {
          countSpan.textContent = String(count);
        } else {
          pendingFilterBtn.textContent =
            count > 0 ? `Pending Approvals (${count})` : "Pending Approvals";
        }
      }

      const inboxTargets = [$("#studio-pending-inbox"), $("#gallery-pending-inbox")].filter(Boolean);
      if (!studioState.pendingRuns.length) {
        inboxTargets.forEach((el) => {
          el.classList.add("hidden");
          el.innerHTML = "";
        });
        return;
      }

      const chipsHtml = studioState.pendingRuns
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
          <span class="eyebrow" style="color: var(--color-accent-800)">Pending Human Reviews (${esc(studioState.pendingRuns.length)})</span>
          <span class="muted small-copy">Click any paused or escalated workflow run to inspect gates, toggle Before/After, or approve.</span>
        </div>
        <div class="pending-inbox-chips">${chipsHtml}</div>`;

      inboxTargets.forEach((el) => {
        el.innerHTML = barHtml;
        el.classList.remove("hidden");
      });
    }

    async function loadPendingRuns() {
      try {
        const data = await apiJson(`${runsEndpoint}?pending_only=true&limit=30`);
        studioState.pendingRuns = Array.isArray(data.runs) ? data.runs : [];
        studioState.pendingCount =
          typeof data.pending_count === "number"
            ? data.pending_count
            : studioState.pendingRuns.length;
      } catch {
        studioState.pendingRuns = [];
        const fallback = ctx.getStatusPendingCount?.() || 0;
        studioState.pendingCount = Number(fallback);
      }
      renderPendingUi();
      ctx.onPendingRunsUpdated?.(studioState.pendingRuns, studioState.pendingCount);
    }

    function setPendingCountFallback(count) {
      if (!studioState.pendingRuns.length) {
        studioState.pendingCount = Number(count || 0);
        renderPendingUi();
      }
    }

    async function loadWorkflowRuns() {
      try {
        const qs = new URLSearchParams();
        qs.set("limit", "30");
        const activeBrand = getActiveBrand();
        if (studioState.runsActiveOnly && activeBrand?.brand_id) {
          qs.set("brand_id", activeBrand.brand_id);
        }
        const data = await apiJson(`${runsEndpoint}?${qs.toString()}`);
        studioState.workflowRuns = Array.isArray(data.runs) ? data.runs : [];
      } catch {
        studioState.workflowRuns = [];
      }
      renderWorkflowRunsTable();
      ctx.onWorkflowRunsUpdated?.(studioState.workflowRuns);
    }

    function renderWorkflowRunsTable() {
      const tbody = $("#studio-runs-tbody");
      const countBadge = $("#studio-runs-count");
      if (!tbody) return;

      const runs = studioState.workflowRuns || [];
      if (countBadge) {
        countBadge.textContent = `${runs.length} run${runs.length === 1 ? "" : "s"}`;
      }

      if (!runs.length) {
        const activeBrand = getActiveBrand();
        tbody.innerHTML = `<tr><td colspan="7" class="muted">No durable workflow runs recorded${studioState.runsActiveOnly && activeBrand ? ` for ${esc(activeBrand.name)}` : ""} yet — launch any of the 8 pipelines above.</td></tr>`;
        return;
      }

      tbody.innerHTML = runs
        .map((run) => {
          const meta = PIPELINE_META[run.pipeline_type] || { label: run.pipeline_type };
          const title = extractRunTitle(run);
          const score = run.decision?.composite_score ?? run.validation?.deterministic_score ?? null;
          const isPending = PENDING_STATUSES.has(run.status);
          const isCurrent = studioState.activeRun?.run_id === run.run_id;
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

    /* ---------- Unified 8-Stage Stepper, Scorecard & HITL Drawer ---------- */

    function renderWorkflowStepper({
      pipelineType = "",
      runId = "",
      reviewMode = studioState.reviewMode,
      currentStage = "",
      completedStages = new Set(),
      status = "running",
      revisionCount = 0,
      message = "",
      interruptedRunId = "",
    }) {
      const wrapper = $("#workflow-stepper");
      const nodesEl = $("#workflow-stepper-nodes");
      const metaEl = $("#workflow-stepper-meta");
      const badgeEl = $("#workflow-stepper-badge");
      const recoveryEl = $("#workflow-stepper-recovery");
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
        if (status === "interrupted") {
          badgeEl.textContent = "Connection Interrupted";
          badgeEl.className = "tag tag-warn";
        } else if (isRepairActivelyRunning) {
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
          if (
            currentStage === "finalize_and_learn" ||
            status === "approved" ||
            status === "completed"
          ) {
            label = "8. Finalize & sync Qontext";
          } else if (status === "awaiting_final_approval" || status === "escalated_to_human") {
            label = "8. Human review checkpoint";
          }
        }

        let cls = "";
        let icon = "○";

        if (
          key === "human_plan_gate" &&
          reviewMode !== "staged_checkpoints" &&
          status !== "awaiting_plan_approval"
        ) {
          cls = "skipped";
          icon = "–";
        } else if (
          status === "failed" &&
          (key === currentStage ||
            (key === "human_review_gate" && currentStage === "finalize_and_learn"))
        ) {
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
          (key === "human_review_gate" &&
            (completedStages.has("finalize_and_learn") ||
              status === "approved" ||
              status === "completed")) ||
          (activeIdx > idx && status !== "failed" && status !== "interrupted")
        ) {
          cls = "done";
          icon = "✓";
        } else if (
          status === "interrupted" &&
          (key === currentStage ||
            (key === "human_review_gate" && currentStage === "finalize_and_learn"))
        ) {
          cls = "interrupted";
          icon = "⚠";
        } else if (
          key === currentStage ||
          (key === "human_review_gate" && currentStage === "finalize_and_learn")
        ) {
          cls = "running";
          icon = "●";
        }

        return `<div class="step-node ${cls}"><span>${icon}</span><span>${esc(label)}</span></div>`;
      }).join("");

      if (recoveryEl) {
        const targetRunId = interruptedRunId || runId;
        if (status === "interrupted" && targetRunId) {
          recoveryEl.innerHTML = `
            <button type="button" class="plain stepper-recovery-pill" data-reload-run-status="${esc(targetRunId)}">
              <span aria-hidden="true">⚠</span>
              <span>Connection Interrupted — Reload Run Status</span>
            </button>`;
          recoveryEl.classList.remove("hidden");
        } else {
          recoveryEl.classList.add("hidden");
          recoveryEl.innerHTML = "";
        }
      }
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

      const auditFindings = buildDeterministicAuditFindings(run);
      const findingsBarHtml = auditFindings.length
        ? `<div class="scorecard-findings" aria-label="Deterministic WCAG, CIEDE2000, and DESIGN.md audit findings">
            <span class="scorecard-findings-label">Deterministic Audit</span>
            <div class="scorecard-findings-pills">
              ${auditFindings
                .map(
                  (f) =>
                    `<span class="compliance-pill ${esc(f.tone)}" title="${esc(f.title || f.label)}">${esc(f.label)}</span>`,
                )
                .join("")}
            </div>
          </div>`
        : "";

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
        ${findingsBarHtml}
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
      const beforeAfterMode =
        context === "studio" ? studioState.studioBeforeAfter : studioState.modalBeforeAfter;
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

      // 3. APPROVED STATE (including 1-click Merch -> 5s Motion Reel CTA)
      if (run.status === "approved") {
        containerEl.classList.add("approved-state");
        const beforeUrl = extractRunBeforeUrl(run);
        const isMerch = run.pipeline_type === "merch_pack";
        const merchAssetUrl = isMerch ? extractMerchAnimateAssetUrl(run) : "";
        const merchBtnId =
          context === "studio" ? animateMerchButtonId : `modal-${animateMerchButtonId}`;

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
                  ? `<button type="button" class="btn btn-dark btn-sm" id="${esc(merchBtnId)}" data-animate-merch-url="${esc(merchAssetUrl)}">Animate as 5s Motion Reel →</button>`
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
      const run = context === "studio" ? studioState.activeRun : studioState.modalRun;
      if (!run) return;
      if (context === "studio") {
        studioState.studioBeforeAfter = mode;
      } else {
        studioState.modalBeforeAfter = mode;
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
        if (studioState.studioCompareActive) {
          studioState.studioCompareActive = false;
          const cmpBtn = $("#studio-btn-compare");
          if (cmpBtn) {
            cmpBtn.setAttribute("aria-pressed", "false");
            cmpBtn.classList.remove("btn-compare-active");
          }
          $("#studio-diff-wrap")?.classList.add("hidden");
        }
        const iframe = $("#studio-preview-iframe");
        const imgWrap = $("#studio-preview-img-wrap");
        const img = $("#studio-preview-img");
        $("#studio-preview-empty")?.classList.add("hidden");
        if (raster) {
          iframe?.classList.add("hidden");
          imgWrap?.classList.remove("hidden");
          if (img) img.src = cacheUrl;
        } else {
          imgWrap?.classList.add("hidden");
          iframe?.classList.remove("hidden");
          if (iframe) iframe.src = cacheUrl;
        }
        const newTab = $("#studio-btn-newtab");
        if (newTab) newTab.href = targetUrl;
      } else {
        const iframe = $("#modal-iframe");
        const imgWrap = $("#modal-img-wrap");
        const img = $("#modal-img");
        if (raster) {
          iframe?.classList.add("hidden");
          imgWrap?.classList.remove("hidden");
          if (img) img.src = cacheUrl;
        } else {
          imgWrap?.classList.add("hidden");
          iframe?.classList.remove("hidden");
          if (iframe) iframe.src = cacheUrl;
        }
        const openTab = $("#modal-open-tab");
        if (openTab) openTab.href = targetUrl;
      }
    }

    async function submitHitlResponse(action, context = "studio") {
      const run = context === "studio" ? studioState.activeRun : studioState.modalRun;
      if (!run) return;

      const pfx = context === "studio" ? "hitl" : "modal-hitl";
      const feedback = ($(`#${pfx}-feedback-input`)?.value || "").trim();
      const persistRule = Boolean($(`#${pfx}-persist-rule`)?.checked);
      const targetVal = ($(`#${pfx}-target-select`)?.value || "").trim();
      const targetIds = targetVal ? [targetVal] : [];

      let planEdits = null;
      if (
        run.status === "awaiting_plan_approval" &&
        (action === "edit_plan" || action === "approve")
      ) {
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
        const tpl = getBaseTemplates().find((t) => t.template_id === chosenId);
        baseTemplateId = chosenId;
        baseImageUrl = tpl?.image_url || null;
      }

      const meta = PIPELINE_META[run.pipeline_type] || {};
      const drawerEl = context === "studio" ? $("#studio-hitl-drawer") : $("#modal-hitl-drawer");
      const buttons = drawerEl
        ? Array.from(drawerEl.querySelectorAll("button[data-hitl-action]"))
        : [];
      buttons.forEach((b) => {
        b.disabled = true;
      });

      toast(`Submitting "${action.replace(/_/g, " ")}" for ${run.run_id}…`);
      try {
        const res = await apiJson(`${runsEndpoint}/${encodeURIComponent(run.run_id)}/respond`, {
          method: "POST",
          timeoutMs: 90000,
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
          if (context === "studio" || studioState.activeRun?.run_id === updatedRun.run_id) {
            applyWorkflowRunToStudio(updatedRun);
          }
          if (context === "modal" || studioState.modalRun?.run_id === updatedRun.run_id) {
            studioState.modalRun = updatedRun;
            studioState.modalBeforeAfter = "after";
            applyWorkflowRunToModal(updatedRun);
          }
          toast(
            `${meta.label || updatedRun.pipeline_type}: ${humanRunStatusLabel(updatedRun.status)}${persistRule ? " · Rule saved to DESIGN.md & Qontext" : ""}`,
          );
        }
        await Promise.all([
          loadPendingRuns(),
          loadWorkflowRuns(),
          ctx.loadArtifacts?.(),
          ctx.loadStatus?.(),
        ]);
      } catch (err) {
        toast(`Human response failed: ${err.message}`, "err");
        buttons.forEach((b) => {
          b.disabled = false;
        });
      }
    }

    /* ---------- Interactive Before / After Visual Diff Slider ---------- */

    function updateStudioDiffSliderPosition(rawPct) {
      const pct = Math.max(0, Math.min(100, Math.round(Number(rawPct) || 0)));
      studioState.studioComparePos = pct;
      const stage = $("#studio-diff-stage");
      if (stage) stage.style.setProperty("--diff-pos", `${pct}%`);
      const range = $("#studio-diff-range");
      if (range && Number(range.value) !== pct) range.value = String(pct);
      const pctEl = $("#studio-diff-pct");
      if (pctEl) pctEl.textContent = `${pct}%`;
    }

    function renderStudioComparePair(index = 0) {
      const pairs = studioState.studioComparePairs || [];
      if (!pairs.length) return;
      const safeIdx = Math.max(0, Math.min(pairs.length - 1, Number(index) || 0));
      studioState.studioCompareIndex = safeIdx;
      const pair = pairs[safeIdx];
      const bust = Date.now();
      const beforeImg = $("#studio-diff-before");
      const afterImg = $("#studio-diff-after");
      if (beforeImg) {
        beforeImg.src = `${pair.beforeUrl}${pair.beforeUrl.includes("?") ? "&" : "?"}t=${bust}`;
        beforeImg.alt = `Before (Base) — ${pair.label}`;
      }
      if (afterImg) {
        afterImg.src = `${pair.afterUrl}${pair.afterUrl.includes("?") ? "&" : "?"}t=${bust}`;
        afterImg.alt = `After (Branded) — ${pair.label}`;
      }
      const itemBar = $("#studio-diff-items");
      if (itemBar) {
        if (pairs.length > 1) {
          itemBar.innerHTML = pairs
            .map(
              (p, idx) =>
                `<button type="button" class="plain diff-item-pill" role="tab" aria-selected="${idx === safeIdx}" data-diff-pair-idx="${idx}">${esc(p.label)}</button>`,
            )
            .join("");
          itemBar.classList.remove("hidden");
        } else {
          itemBar.classList.add("hidden");
          itemBar.innerHTML = "";
        }
      }
      const captionEl = $("#studio-diff-caption");
      if (captionEl) {
        captionEl.textContent =
          pairs.length > 1
            ? `Comparing ${pair.label} — scrub handle to inspect logo placement & brand color fidelity.`
            : "Drag handle or use arrow keys to verify logo placement & brand color fidelity.";
      }
    }

    function syncStudioCompareAvailability(pairs) {
      studioState.studioComparePairs = Array.isArray(pairs) ? pairs : [];
      studioState.studioCompareActive = false;
      studioState.studioCompareIndex = 0;
      studioState.studioComparePos = 50;

      const btn = $("#studio-btn-compare");
      if (btn) {
        const hasPairs = studioState.studioComparePairs.length > 0;
        btn.classList.toggle("hidden", !hasPairs);
        btn.setAttribute("aria-pressed", "false");
        btn.classList.remove("btn-compare-active");
      }
      const wrap = $("#studio-diff-wrap");
      if (wrap) wrap.classList.add("hidden");
      updateStudioDiffSliderPosition(50);
    }

    function setStudioCompareActive(active) {
      const canCompare = studioState.studioComparePairs.length > 0;
      const next = Boolean(active && canCompare);
      studioState.studioCompareActive = next;

      const btn = $("#studio-btn-compare");
      if (btn) {
        btn.setAttribute("aria-pressed", String(next));
        btn.classList.toggle("btn-compare-active", next);
      }

      const diffWrap = $("#studio-diff-wrap");
      const iframe = $("#studio-preview-iframe");
      const imgWrap = $("#studio-preview-img-wrap");
      const emptyEl = $("#studio-preview-empty");

      if (next) {
        iframe?.classList.add("hidden");
        imgWrap?.classList.add("hidden");
        emptyEl?.classList.add("hidden");
        diffWrap?.classList.remove("hidden");
        renderStudioComparePair(studioState.studioCompareIndex);
        updateStudioDiffSliderPosition(studioState.studioComparePos);
      } else {
        diffWrap?.classList.add("hidden");
        if (studioState.activeRun && extractRunPreviewUrl(studioState.activeRun)) {
          applyBeforeAfterToCanvas("studio", studioState.studioBeforeAfter);
        } else if (studioState.studioPreview?.preview_url) {
          const previewUrl = safeUrl(studioState.studioPreview.preview_url);
          if (studioState.studioPreview.isRasterImage && previewUrl) {
            iframe?.classList.add("hidden");
            imgWrap?.classList.remove("hidden");
          } else if (previewUrl) {
            imgWrap?.classList.add("hidden");
            iframe?.classList.remove("hidden");
          }
        } else {
          emptyEl?.classList.remove("hidden");
        }
      }
    }

    /* ---------- Studio Canvas & Preview Modal ---------- */

    function setStudioPreview(info) {
      studioState.studioPreview = info;
      syncStudioCompareAvailability(info.comparePairs || []);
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
      const exportBtn = $("#studio-btn-export");
      const copyDmdBtn = $("#studio-btn-copy-design-md");
      newTab.href = url || "#";
      newTab.classList.toggle("hidden", !url);
      expandBtn.classList.toggle("hidden", !url);
      appealBtn.classList.toggle("hidden", !info.appealPayload);
      if (exportBtn) {
        exportBtn.classList.toggle("hidden", !url);
        if (url) {
          exportBtn.textContent = isSvgUrl(url)
            ? "Export SVG"
            : isRasterUrl(url)
              ? "Export Image"
              : "Export HTML";
        }
      }
      if (copyDmdBtn) {
        copyDmdBtn.classList.toggle("hidden", !url);
      }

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

    function applyWorkflowRunToStudio(run) {
      if (!run) return;
      studioState.activeRun = run;
      studioState.interruptedRunCtx = null;
      studioState.studioBeforeAfter = "after";

      renderStepperFromRun(run);
      renderDecisionScorecard(run, $("#studio-decision-card"));
      renderHitlDrawer(run, $("#studio-hitl-drawer"), "studio");
      renderWorkflowRunsTable();

      const previewUrl = extractRunPreviewUrl(run);
      const comparePairs = extractRunComparePairs(run);
      const meta = PIPELINE_META[run.pipeline_type] || {
        label: run.pipeline_type,
        category: "Visuals",
      };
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
          comparePairs,
          deck_id: payload.deck_id || null,
          slides: deck?.slides || [],
          category: meta.category,
          brand_id: run.brand_id,
          run_id: run.run_id,
          appealPayload: extractAppealPayloadFromRun(run),
        });
      } else {
        syncStudioCompareAvailability([]);
        studioState.studioPreview = {
          name: title,
          meta: `${meta.label} · ${statusLabel} · ${run.run_id}`,
          score,
          preview_url: "",
          category: meta.category,
          brand_id: run.brand_id,
          run_id: run.run_id,
        };
        $("#studio-preview-title").textContent = title;
        $("#studio-preview-meta").textContent =
          `${meta.label} · ${statusLabel} · Review plan below to generate draft`;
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
        $("#studio-btn-export")?.classList.add("hidden");
        $("#studio-btn-copy-design-md")?.classList.add("hidden");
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
        applyBeforeAfterToCanvas("modal", studioState.modalBeforeAfter);
      }
      if (studioState.modalArtifact) {
        studioState.modalArtifact.appealPayload = extractAppealPayloadFromRun(run);
      }
    }

    async function openWorkflowRunInStudio(runId) {
      if (!runId) return;
      try {
        const data = await apiJson(`${runsEndpoint}/${encodeURIComponent(runId)}`);
        const run = data.run || data;
        if (!run?.run_id) throw new Error("Run record unavailable.");
        const meta = PIPELINE_META[run.pipeline_type];
        ctx.navigate?.("studio");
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
      studioState.modalArtifact = { ...artifact };
      studioState.modalRun = null;
      studioState.modalBeforeAfter = "after";

      $("#modal-title").textContent = artifact.name || "Artifact Preview";
      $("#modal-subtitle").textContent =
        `${artifact.type_label || artifact.category} · ${artifact.brand_id}`;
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

      if (artifact.run_id) {
        if (studioState.activeRun?.run_id === artifact.run_id) {
          studioState.modalRun = studioState.activeRun;
          applyWorkflowRunToModal(studioState.activeRun);
        } else {
          apiJson(`${runsEndpoint}/${encodeURIComponent(artifact.run_id)}`)
            .then((data) => {
              const run = data.run || data;
              if (run?.run_id && studioState.modalArtifact?.run_id === run.run_id) {
                studioState.modalRun = run;
                applyWorkflowRunToModal(run);
              }
            })
            .catch(() => {
              // Non-blocking enrichment
            });
        }
      }
    }

    function closeModal() {
      const modal = $("#preview-modal");
      if (!modal) return;
      modal.classList.add("hidden");
      const iframe = $("#modal-iframe");
      if (iframe) iframe.src = "about:blank";
      const img = $("#modal-img");
      if (img) img.src = "";
      studioState.modalRun = null;
    }

    async function exportStudioPreview(triggerBtn = null) {
      const url = safeUrl(studioState.studioPreview?.preview_url);
      if (!url) {
        toast("No active artifact preview to export yet.", "err");
        return;
      }

      const origText = triggerBtn ? triggerBtn.textContent : "";
      if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.textContent = "Exporting…";
      }

      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? window.setTimeout(() => controller.abort(), 15000) : null;
      try {
        const res = await fetch(url, { signal: controller ? controller.signal : undefined });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const blob = await res.blob();
        const pathPart = url.split("?")[0];
        const extMatch = pathPart.match(/\.(html?|svg|png|jpe?g|webp|gif)$/i);
        const ext = extMatch ? extMatch[0].toLowerCase() : ".html";
        const rawBase =
          String(studioState.studioPreview?.name || getActiveBrand()?.brand_id || "markedown-artifact")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 60) || "markedown-artifact";
        const filename = `${rawBase}${ext}`;

        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = blobUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
        toast(`Exported ${filename}`);
      } catch (err) {
        const msg =
          err?.name === "AbortError"
            ? "Export timed out — check that the backend is reachable."
            : err?.message || "Export failed.";
        toast(`Could not export artifact: ${msg}`, "err");
      } finally {
        if (timer !== null) window.clearTimeout(timer);
        if (triggerBtn) {
          triggerBtn.disabled = false;
          triggerBtn.textContent = origText || "Export HTML";
        }
      }
    }

    /* ---------- Unified 8-Pipeline Workflow Runner (SSE + Resilient Recovery Polling) ---------- */

    async function fetchDurableWorkflowRunWithRetry(runId) {
      if (!runId) return null;
      const url = `${runsEndpoint}/${encodeURIComponent(runId)}`;
      let lastRun = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const fetched = await apiJson(url);
          const run = fetched?.run || fetched;
          if (run && run.run_id) {
            lastRun = run;
            if (isTerminalOrPausedRunStatus(run.status)) {
              return run;
            }
          }
        } catch {
          // Transient network error or uvicorn reload — retry once after 1.2s
        }
        if (attempt === 0) {
          await sleep(1200);
        }
      }
      return lastRun;
    }

    function showInterruptedStepperState(runCtx, durableRun = null) {
      const mergedCompleted = new Set(runCtx.completedStages || []);
      if (durableRun && Array.isArray(durableRun.events)) {
        for (const ev of durableRun.events) {
          if (ev?.stage) mergedCompleted.add(ev.stage);
        }
      }
      const effectiveRevisions = durableRun?.revision_count ?? runCtx.revisionCount ?? 0;
      const effectivePipeline = durableRun?.pipeline_type || runCtx.pipelineType || "";
      const effectiveReviewMode =
        durableRun?.review_mode || runCtx.reviewMode || studioState.reviewMode;
      let effectiveStage = durableRun?.current_stage || runCtx.currentStage || "plan_artifact";
      if (mergedCompleted.has(effectiveStage)) {
        const nextIdx = STAGE_ORDER.indexOf(effectiveStage);
        if (nextIdx >= 0 && nextIdx + 1 < STAGE_ORDER.length) {
          let candidate = STAGE_ORDER[nextIdx + 1];
          if (candidate === "human_plan_gate" && effectiveReviewMode !== "staged_checkpoints") {
            candidate = "generate_draft";
          }
          effectiveStage = candidate;
        }
      }

      studioState.interruptedRunCtx = {
        runId: runCtx.runId,
        pipelineType: effectivePipeline,
        reviewMode: effectiveReviewMode,
        completedStages: mergedCompleted,
        currentStage: effectiveStage,
        revisionCount: effectiveRevisions,
      };

      renderWorkflowStepper({
        pipelineType: effectivePipeline,
        runId: runCtx.runId,
        interruptedRunId: runCtx.runId,
        reviewMode: effectiveReviewMode,
        currentStage: effectiveStage,
        completedStages: mergedCompleted,
        status: "interrupted",
        revisionCount: effectiveRevisions,
        message: `Stream disconnected mid-flight (${runCtx.runId}) — click Reload Run Status to re-check durable state.`,
      });
    }

    async function reloadInterruptedRunStatus(runId, triggerBtn = null) {
      const targetId = String(runId || studioState.interruptedRunCtx?.runId || "").trim();
      if (!targetId) return;
      if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.innerHTML = `<span aria-hidden="true">↻</span><span>Checking Run Status…</span>`;
      }

      const baseCtx = studioState.interruptedRunCtx || {
        runId: targetId,
        pipelineType: studioState.activeRun?.pipeline_type || "",
        reviewMode: studioState.reviewMode,
        completedStages: new Set(),
        currentStage: "plan_artifact",
        revisionCount: 0,
      };

      try {
        const fetched = await apiJson(`${runsEndpoint}/${encodeURIComponent(targetId)}`);
        const run = fetched?.run || fetched;
        if (run && run.run_id && isTerminalOrPausedRunStatus(run.status)) {
          applyWorkflowRunToStudio(run);
          const meta = PIPELINE_META[run.pipeline_type] || { label: run.pipeline_type };
          if (PENDING_STATUSES.has(run.status)) {
            toast(`Recovered ${meta.label}: paused at ${humanRunStatusLabel(run.status)}.`);
          } else if (run.status === "approved" || run.status === "completed") {
            toast(`Recovered ${meta.label}: "${extractRunTitle(run)}"`);
          } else {
            toast(
              `Recovered ${meta.label}: ${humanRunStatusLabel(run.status)}${run.error ? ` — ${run.error}` : ""}`,
              "err",
            );
          }
          await Promise.all([
            loadPendingRuns(),
            loadWorkflowRuns(),
            ctx.loadArtifacts?.(),
            ctx.loadStatus?.(),
          ]);
          return;
        }
        showInterruptedStepperState(baseCtx, run || null);
        toast("Run is still interrupted or in-flight — try reloading again in a moment.", "err");
      } catch (err) {
        showInterruptedStepperState(baseCtx, null);
        toast(`Could not reach workflow store yet: ${err.message}`, "err");
      }
    }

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
      let receivedTerminalEvent = false;
      studioState.interruptedRunCtx = null;
      if (studioState.studioCompareActive) {
        setStudioCompareActive(false);
      }

      $("#studio-decision-card")?.classList.add("hidden");
      $("#studio-hitl-drawer")?.classList.add("hidden");
      renderWorkflowStepper({
        pipelineType,
        reviewMode: studioState.reviewMode,
        currentStage: "load_context",
        completedStages: completed,
        status: "running",
        revisionCount: 0,
        message: `Starting ${meta.label} (${studioState.reviewMode.replace(/_/g, " ")})…`,
      });

      try {
        const res = await fetch(`${runsEndpoint}?stream=true`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream, application/json",
          },
          body: JSON.stringify({
            pipeline_type: pipelineType,
            brand_path: getActiveBrand()?.brand_path || null,
            review_mode: studioState.reviewMode,
            max_revisions: 2,
            params,
            stream: true,
          }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          const httpErr = new Error(errData.detail || errData.error || `HTTP ${res.status}`);
          httpErr.isWorkflowFailure = true;
          throw httpErr;
        }

        const contentType = (res.headers.get("content-type") || "").toLowerCase();
        let finalRun = null;
        let streamDisconnected = false;
        let disconnectError = null;

        if (contentType.includes("text/event-stream") && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          let currentEvent = "message";

          const processSseLine = (rawLine) => {
            const line = rawLine.trim();
            if (!line) {
              currentEvent = "message";
              return;
            }
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
              return;
            }
            if (!line.startsWith("data:")) return;

            const rawJson = line.slice(5).trim();
            if (!rawJson) return;
            let payload;
            try {
              payload = JSON.parse(rawJson);
            } catch {
              return;
            }

            const discoveredRunId = payload.run_id || payload.data?.run_id || payload.run?.run_id;
            if (discoveredRunId) activeRunId = String(discoveredRunId);

            if (currentEvent === "error" || currentEvent === "run_failed") {
              receivedTerminalEvent = true;
              const wfErr = new Error(
                payload.detail || payload.error || payload.message || "Workflow failed",
              );
              wfErr.isWorkflowFailure = true;
              throw wfErr;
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

              if (payload.status === "failed" || payload.event_type === "run_failed") {
                receivedTerminalEvent = true;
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
                      studioState.reviewMode !== "staged_checkpoints"
                    ) {
                      nextStage = "generate_draft";
                    }
                  }
                }
              }

              renderWorkflowStepper({
                pipelineType,
                runId: activeRunId,
                reviewMode: studioState.reviewMode,
                currentStage: nextStage || stg,
                completedStages: completed,
                status: payload.status === "failed" ? "failed" : "running",
                revisionCount,
                message: payload.message || `Stage: ${stg}`,
              });
            } else if (
              currentEvent === "awaiting_human" ||
              currentEvent === "human_gate_paused" ||
              currentEvent === "awaiting_plan_approval" ||
              currentEvent === "awaiting_final_approval" ||
              currentEvent === "escalated_to_human"
            ) {
              receivedTerminalEvent = true;
              if (payload.run) {
                finalRun = payload.run;
                applyWorkflowRunToStudio(finalRun);
              }
            } else if (
              currentEvent === "complete" ||
              currentEvent === "completed" ||
              currentEvent === "run_approved"
            ) {
              receivedTerminalEvent = true;
              if (payload.run) {
                finalRun = payload.run;
                applyWorkflowRunToStudio(finalRun);
              }
            }
          };

          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) {
                buffer += decoder.decode();
                if (buffer.trim()) {
                  for (const trailingLine of buffer.split("\n")) {
                    processSseLine(trailingLine);
                  }
                }
                break;
              }
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split("\n");
              buffer = lines.pop() || "";
              for (const rawLine of lines) {
                processSseLine(rawLine);
              }
            }
          } catch (streamErr) {
            if (streamErr?.isWorkflowFailure) {
              throw streamErr;
            }
            streamDisconnected = true;
            disconnectError = streamErr;
          }
        } else {
          const json = await res.json();
          receivedTerminalEvent = true;
          finalRun = json.run || json;
          if (finalRun?.run_id) {
            applyWorkflowRunToStudio(finalRun);
          }
        }

        // Resilient SSE Stream Recovery: stream closed or dropped before a terminal event
        if (!finalRun && activeRunId && (!receivedTerminalEvent || streamDisconnected)) {
          renderWorkflowStepper({
            pipelineType,
            runId: activeRunId,
            reviewMode: studioState.reviewMode,
            currentStage: latestStage,
            completedStages: completed,
            status: "running",
            revisionCount,
            message: `Stream closed — checking durable status for ${activeRunId}…`,
          });

          const durableRun = await fetchDurableWorkflowRunWithRetry(activeRunId);
          if (durableRun && isTerminalOrPausedRunStatus(durableRun.status)) {
            finalRun = durableRun;
            applyWorkflowRunToStudio(finalRun);
          } else {
            showInterruptedStepperState(
              {
                runId: activeRunId,
                pipelineType,
                reviewMode: studioState.reviewMode,
                completedStages: completed,
                currentStage: latestStage,
                revisionCount,
              },
              durableRun,
            );
            toast(
              `${meta.label}: connection interrupted — click "Reload Run Status" to re-check.`,
              "err",
            );
            await Promise.all([loadPendingRuns(), loadWorkflowRuns(), ctx.loadStatus?.()]);
            return;
          }
        } else if (!finalRun && activeRunId) {
          const durableRun = await fetchDurableWorkflowRunWithRetry(activeRunId);
          if (durableRun?.run_id) {
            finalRun = durableRun;
            applyWorkflowRunToStudio(finalRun);
          }
        } else if (streamDisconnected && !activeRunId) {
          throw disconnectError || new Error("Workflow stream disconnected before run started.");
        }

        if (finalRun) {
          if (PENDING_STATUSES.has(finalRun.status)) {
            toast(`${meta.label} paused at ${humanRunStatusLabel(finalRun.status)} — review below.`);
          } else if (finalRun.status === "approved" || finalRun.status === "completed") {
            toast(`Approved ${meta.label}: "${extractRunTitle(finalRun)}"`);
          } else if (finalRun.status === "rejected" || finalRun.status === "failed") {
            toast(
              `${meta.label} ${finalRun.status}: ${finalRun.error || finalRun.decision?.rationale || ""}`,
              "err",
            );
          }
        }

        await Promise.all([
          loadPendingRuns(),
          loadWorkflowRuns(),
          ctx.loadArtifacts?.(),
          ctx.loadStatus?.(),
        ]);
      } catch (err) {
        if (!err?.isWorkflowFailure && activeRunId) {
          const durableRun = await fetchDurableWorkflowRunWithRetry(activeRunId);
          if (durableRun && isTerminalOrPausedRunStatus(durableRun.status)) {
            applyWorkflowRunToStudio(durableRun);
            toast(`Recovered ${meta.label}: ${humanRunStatusLabel(durableRun.status)}.`);
            await Promise.all([
              loadPendingRuns(),
              loadWorkflowRuns(),
              ctx.loadArtifacts?.(),
              ctx.loadStatus?.(),
            ]);
            return;
          }
          showInterruptedStepperState(
            {
              runId: activeRunId,
              pipelineType,
              reviewMode: studioState.reviewMode,
              completedStages: completed,
              currentStage: latestStage,
              revisionCount,
            },
            durableRun,
          );
          toast(
            `${meta.label}: connection interrupted — click "Reload Run Status" to re-check.`,
            "err",
          );
          return;
        }

        renderWorkflowStepper({
          pipelineType,
          runId: activeRunId,
          reviewMode: studioState.reviewMode,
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
        const data = await apiJson(
          `/api/generate/presentation/slide/${encodeURIComponent(slideId)}/regenerate`,
          {
            method: "POST",
            timeoutMs: 60000,
            body: JSON.stringify({
              deck_id: deckId,
              instruction: instruction.trim(),
              persist_rule: true,
              brand_path: getActiveBrand()?.brand_path || null,
            }),
          },
        );
        const url = safeUrl(data.html_preview_url);
        if (targetBox === "modal" && url) {
          $("#modal-iframe").src = `${url}?t=${Date.now()}`;
        } else if (url) {
          $("#studio-preview-iframe").src = `${url}?t=${Date.now()}`;
        }
        toast(`Refined ${slideId} & updated Qontext memory.`);
        void ctx.loadArtifacts?.();
      } catch (err) {
        toast(`Slide refinement failed: ${err.message}`, "err");
      }
    }

    async function runMarketAppealCritic(payload, boxEl) {
      if (!boxEl) return;
      boxEl.classList.remove("hidden");
      boxEl.textContent = "Running Market Appeal Critic…";
      try {
        const report = await apiJson("/api/critic/market-appeal", {
          method: "POST",
          timeoutMs: 60000,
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

    function bindEvents() {
      // Delegated clicks for workflow runs, HITL controls, diff pairs & Merch -> Motion CTA
      document.addEventListener("click", (ev) => {
        const openRunBtn = ev.target.closest("[data-open-run-id]");
        if (openRunBtn) {
          void openWorkflowRunInStudio(openRunBtn.dataset.openRunId);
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

        const reloadRunBtn = ev.target.closest("[data-reload-run-status]");
        if (reloadRunBtn) {
          void reloadInterruptedRunStatus(reloadRunBtn.dataset.reloadRunStatus, reloadRunBtn);
          return;
        }

        const diffPairBtn = ev.target.closest("[data-diff-pair-idx]");
        if (diffPairBtn) {
          renderStudioComparePair(Number(diffPairBtn.dataset.diffPairIdx || 0));
          return;
        }

        const animateMerchBtn = ev.target.closest("[data-animate-merch-url]");
        if (animateMerchBtn) {
          const assetUrl = safeUrl(animateMerchBtn.dataset.animateMerchUrl || "");
          if (!assetUrl) {
            toast(
              "No merch mockup image is available to animate yet — generate a merch mockup first.",
              "err",
            );
            return;
          }
          closeModal();
          ctx.navigate?.("studio");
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
                (studioState.modalRun?.pipeline_type === "merch_pack" &&
                  extractRunTitle(studioState.modalRun)) ||
                (studioState.activeRun?.pipeline_type === "merch_pack" &&
                  extractRunTitle(studioState.activeRun)) ||
                "Approved Merch Mockup";
              opt.textContent = `[Approved Merch] ${runTitle}`;
              picker.appendChild(opt);
              picker.value = assetUrl;
            }
          }
          const brandName = getActiveBrand()?.name || "Brand";
          $("#motion-prompt").value =
            `5-second 360-degree studio product turntable reel showcasing ${brandName} approved merchandise with crisp studio lighting and brand-locked typography`;
          $("#form-motion")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          toast("Loaded approved merch asset into Motion Reel Studio (5s Turntable).");
        }
      });

      // Interactive Before / After Visual Diff Comparison Slider
      $("#studio-btn-compare")?.addEventListener("click", () => {
        setStudioCompareActive(!studioState.studioCompareActive);
      });
      const diffRange = $("#studio-diff-range");
      const diffStage = $("#studio-diff-stage");
      const onDiffRangeChange = (ev) => {
        updateStudioDiffSliderPosition(Number(ev.target.value));
      };
      diffRange?.addEventListener("input", onDiffRangeChange);
      diffRange?.addEventListener("change", onDiffRangeChange);
      if (diffStage) {
        let draggingDiff = false;
        const syncFromClientX = (clientX) => {
          const rect = diffStage.getBoundingClientRect();
          if (!rect.width) return;
          const pct = ((clientX - rect.left) / rect.width) * 100;
          updateStudioDiffSliderPosition(pct);
        };
        diffStage.addEventListener("pointerdown", (ev) => {
          if (ev.button !== undefined && ev.button !== 0) return;
          ev.preventDefault();
          draggingDiff = true;
          if (typeof diffStage.setPointerCapture === "function") {
            try {
              diffStage.setPointerCapture(ev.pointerId);
            } catch {
              // Ignore synthetic capture errors
            }
          }
          syncFromClientX(ev.clientX);
          diffRange?.focus({ preventScroll: true });
        });
        diffStage.addEventListener("pointermove", (ev) => {
          if (!draggingDiff) return;
          syncFromClientX(ev.clientX);
        });
        const stopDiffDrag = () => {
          draggingDiff = false;
        };
        diffStage.addEventListener("pointerup", stopDiffDrag);
        diffStage.addEventListener("pointercancel", stopDiffDrag);
      }

      // Viewport switcher & Durable Run History controls
      $$("#studio-viewport-switcher .seg-opt").forEach((btn) => {
        btn.addEventListener("click", () => setStudioViewport(btn.dataset.viewport || "fit"));
      });
      $("#studio-runs-active-label")?.addEventListener("click", (ev) => {
        ev.stopPropagation();
      });
      $("#studio-runs-active-only")?.addEventListener("change", (ev) => {
        studioState.runsActiveOnly = ev.target.checked;
        void loadWorkflowRuns();
      });
      $("#btn-refresh-runs")?.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        void loadWorkflowRuns();
      });

      // Studio tabs & Review mode
      $$("#studio-tabs .seg-opt").forEach((btn) => {
        btn.addEventListener("click", () => switchStudioTab(btn.dataset.studioTab));
      });
      $$("#studio-review-mode .seg-opt").forEach((btn) => {
        btn.addEventListener("click", () => {
          const mode = btn.dataset.reviewMode || "autonomous";
          studioState.reviewMode = mode;
          $$("#studio-review-mode .seg-opt").forEach((b) =>
            b.setAttribute("aria-checked", String(b.dataset.reviewMode === mode)),
          );
          const helper = $("#studio-review-mode-helper");
          if (helper && REVIEW_MODE_HELPERS[mode]) {
            helper.textContent = REVIEW_MODE_HELPERS[mode];
          }
        });
      });

      // Motion asset binder
      $("#motion-source-picker")?.addEventListener("change", (ev) => {
        if (ev.target.value) {
          $("#motion-source-url").value = ev.target.value;
        }
      });
      $("#btn-motion-use-latest")?.addEventListener("click", () => {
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
      $("#form-presentation")?.addEventListener("submit", (ev) => {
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

      $("#form-document")?.addEventListener("submit", (ev) => {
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

      $("#form-collateral")?.addEventListener("submit", (ev) => {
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

      $("#form-landing")?.addEventListener("submit", (ev) => {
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

      $("#form-merch")?.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const overrides = { ...(ctx.getMerchBaseOverrides?.() || {}) };
        const firstOverride = Object.values(overrides)[0] || null;
        const firstTpl = firstOverride
          ? getBaseTemplates().find((t) => t.template_id === firstOverride)
          : null;
        const selectedItems = ctx.getSelectedMerchItems?.() || [];
        void runUnifiedWorkflow(
          "merch_pack",
          {
            campaign_theme: $("#merch-theme").value.trim(),
            item_types: Array.from(selectedItems),
            base_template_overrides: overrides,
            base_template_id: firstOverride,
            base_image_url: firstTpl?.image_url || null,
            enable_nano_banana: $("#merch-nanobanana").checked,
          },
          ev.currentTarget,
        );
      });

      $("#form-svg")?.addEventListener("submit", (ev) => {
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

      $("#form-visual")?.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const prompt = $("#vis-prompt").value.trim();
        if (!prompt) return;
        const tplId = ($("#vis-base-template").value || "").trim() || null;
        const tpl = tplId ? getBaseTemplates().find((t) => t.template_id === tplId) : null;
        const fallbackThumbUrl = tplId
          ? safeUrl($("#vis-base-thumb img")?.getAttribute("src") || "")
          : "";
        void runUnifiedWorkflow(
          "visual_asset",
          {
            prompt,
            logo_mode: $("#vis-logo-mode").value,
            use_pro: $("#vis-pro").checked,
            base_template_id: tplId,
            base_image_url: tpl?.image_url || fallbackThumbUrl || null,
          },
          ev.currentTarget,
        );
      });

      $("#form-motion")?.addEventListener("submit", (ev) => {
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

      // Studio preview actions
      $("#studio-slide-regen")?.addEventListener("submit", (ev) => {
        ev.preventDefault();
        if (!studioState.studioPreview?.deck_id) return;
        void handleRegenerateSlide(
          studioState.studioPreview.deck_id,
          $("#studio-slide-select").value,
          $("#studio-slide-instruction").value,
          "studio",
        );
        $("#studio-slide-instruction").value = "";
      });

      $("#studio-btn-appeal")?.addEventListener("click", () => {
        const payload =
          (studioState.activeRun ? extractAppealPayloadFromRun(studioState.activeRun) : null) ||
          studioState.studioPreview?.appealPayload;
        if (payload) {
          void runMarketAppealCritic(payload, $("#studio-appeal-box"));
        }
      });

      $("#studio-btn-export")?.addEventListener("click", (ev) => {
        void exportStudioPreview(ev.currentTarget);
      });

      $("#studio-btn-copy-design-md")?.addEventListener("click", (ev) => {
        void ctx.copyActiveDesignMd?.(ev.currentTarget);
      });

      $("#studio-btn-fullscreen")?.addEventListener("click", () => {
        if (studioState.studioPreview) openPreviewModal(studioState.studioPreview);
      });

      // Modal controls
      $("#modal-close")?.addEventListener("click", closeModal);
      $("#preview-modal")?.addEventListener("click", (ev) => {
        if (ev.target === $("#preview-modal")) closeModal();
      });

      $("#modal-slide-regen")?.addEventListener("submit", (ev) => {
        ev.preventDefault();
        if (!studioState.modalArtifact?.deck_id) return;
        void handleRegenerateSlide(
          studioState.modalArtifact.deck_id,
          $("#modal-slide-select").value,
          $("#modal-slide-instruction").value,
          "modal",
        );
        $("#modal-slide-instruction").value = "";
      });

      $("#modal-btn-appeal")?.addEventListener("click", () => {
        const art = studioState.modalArtifact;
        if (!art) return;
        const richPayload =
          (studioState.modalRun ? extractAppealPayloadFromRun(studioState.modalRun) : null) ||
          art.appealPayload || {
            brand_path: getActiveBrand()?.brand_path || null,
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

    return {
      bindEvents,
      switchStudioTab,
      setStudioViewport,
      loadPendingRuns,
      renderPendingUi,
      setPendingCountFallback,
      loadWorkflowRuns,
      renderWorkflowRunsTable,
      renderMotionSourcePicker,
      runUnifiedWorkflow,
      openWorkflowRunInStudio,
      openPreviewModal,
      closeModal,
      applyWorkflowRunToStudio,
      renderDecisionScorecard,
      renderWorkflowStepper,
      reloadInterruptedRunStatus,
      getPendingRuns: () => studioState.pendingRuns,
      getWorkflowRuns: () => studioState.workflowRuns,
      getActiveRun: () => studioState.activeRun,
      getActiveArtifactId: () =>
        studioState.studioPreview?.deck_id ||
        studioState.activeRun?.run_id ||
        "workspace-governance",
      getPipelineLabel: (pt) => PIPELINE_META[pt]?.label || String(pt || "Workflow"),
      extractRunTitle,
      extractRunPreviewUrl,
      statusTagClass,
      humanRunStatusLabel,
      buildDeterministicAuditFindings,
    };
  }

  window.MarkedownUI = window.MarkedownUI || {};
  window.MarkedownModules = window.MarkedownModules || {};
  window.MarkedownUI.createWorkflowStudioController = createWorkflowStudioController;
  window.MarkedownModules.createWorkflowStudioController = createWorkflowStudioController;
})();
