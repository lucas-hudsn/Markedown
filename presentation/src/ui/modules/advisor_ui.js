/* Markedown 6-Lens Brand Advisor Controller — Hub Alignment Strip, Governance Workbench, 1-Click Patching & Chat. */

(() => {
  "use strict";

  const ADVISOR_LENS_META = [
    ["audience_fit", "Audience Fit"],
    ["color_consistency", "Color & WCAG"],
    ["typography_hierarchy", "Typography"],
    ["voice_differentiation", "Voice & Proof"],
    ["cross_source_drift", "Cross-Source Drift"],
    ["strategic_completeness", "Strategic Depth"],
  ];

  const ADVISOR_LENS_SHORT = Object.fromEntries(ADVISOR_LENS_META);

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

  function createAdvisorController(deps = {}) {
    const utils = deps.utils || window.MarkedownUI?.utils || {};
    const { esc, apiJson, toast } = utils;
    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => Array.from(document.querySelectorAll(sel));

    const advisorState = {
      report: null,
      loading: false,
      filter: "all",
      recMap: new Map(),
      appliedIds: new Set(),
      chatHistory: [],
      chatMessages: [],
      overrideBrand: null,
      persistedPath: null,
      hasOverride: false,
    };

    function getActiveBrand() {
      return typeof deps.getActiveBrand === "function" ? deps.getActiveBrand() : null;
    }

    function getScoreColor(score) {
      if (typeof deps.scoreColor === "function") return deps.scoreColor(score);
      const n = Number(score) || 0;
      if (n >= 90) return "var(--color-accent-2)";
      if (n >= 80) return "var(--color-neutral-600)";
      return "var(--color-accent)";
    }

    function advisorBrandPayload() {
      const b = getActiveBrand();
      if (!b) return {};
      if (advisorState.overrideBrand && advisorState.overrideBrand.brand_id === b.brand_id) {
        return { brand: advisorState.overrideBrand };
      }
      if (b.brand_path && !String(b.brand_path).startsWith("clickhouse:")) {
        return { brand_path: b.brand_path };
      }
      return { brand_id: b.brand_id };
    }

    function advisorApplyTargetPayload() {
      const b = getActiveBrand();
      if (!b) return { persist: true };
      if (advisorState.hasOverride && b.brand_id) {
        return { brand_id: b.brand_id, persist: true };
      }
      if (b.brand_path && !String(b.brand_path).startsWith("clickhouse:")) {
        return { brand_path: b.brand_path, persist: true };
      }
      return { brand_id: b.brand_id, persist: true };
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

    function clearOverrides() {
      advisorState.overrideBrand = null;
      advisorState.persistedPath = null;
      advisorState.hasOverride = false;
      advisorState.appliedIds = new Set();
    }

    function resetForBrandChange(opts = {}) {
      advisorState.report = null;
      clearOverrides();
      advisorState.recMap = new Map();
      if (opts.resetChat) {
        advisorState.chatHistory = [];
        advisorState.chatMessages = [];
        resetAdvisorChatUi();
      }
    }

    async function loadAdvisorReport(useLlm = false) {
      if (!getActiveBrand()) return;
      advisorState.loading = true;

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
      if (hubSummary && !advisorState.report) hubSummary.textContent = waitMsg;
      if (govSummary && !advisorState.report) govSummary.textContent = waitMsg;

      try {
        const report = await apiJson("/api/advisor/advise", {
          method: "POST",
          timeoutMs: useLlm ? 60000 : 15000,
          body: JSON.stringify({
            ...advisorBrandPayload(),
            context_stage: "platform",
            use_llm: Boolean(useLlm),
          }),
        });
        advisorState.report = report;
        for (const rec of report.recommendations || []) {
          if (rec?.id) advisorState.recMap.set(rec.id, rec);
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
        advisorState.loading = false;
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
      const report = advisorState.report;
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
          const applied = advisorState.appliedIds.has(rec.id);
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
      const report = advisorState.report;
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
            <div class="readiness-bar"><div style="width:${lScore}%;background:${getScoreColor(lScore)}"></div></div>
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
        btn.setAttribute("aria-checked", String(key === advisorState.filter));
      });

      const filtered =
        advisorState.filter === "all"
          ? allRecs
          : allRecs.filter((r) => r.severity === advisorState.filter);

      if (!filtered.length) {
        recList.innerHTML = `<div class="muted small-copy">No ${esc(advisorState.filter)} recommendations for this brand.</div>`;
        return;
      }

      recList.innerHTML = filtered
        .map((rec) => {
          const applied = advisorState.appliedIds.has(rec.id);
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

    async function applyAdvisorRecommendation(recId, triggerBtn) {
      const rec = advisorState.recMap.get(recId);
      if (!rec?.proposed_patch) return;

      if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.textContent = "Applying…";
      }

      try {
        const res = await apiJson("/api/advisor/apply", {
          method: "POST",
          timeoutMs: 30000,
          body: JSON.stringify({
            ...advisorApplyTargetPayload(),
            recommendation_id: rec.id,
            proposed_patch: rec.proposed_patch,
          }),
        });

        advisorState.appliedIds.add(rec.id);
        if (res.updated_brand && typeof res.updated_brand === "object") {
          advisorState.overrideBrand = res.updated_brand;
        }
        if (res.persisted_path) {
          advisorState.persistedPath = res.persisted_path;
          advisorState.hasOverride = true;
        }

        const deltaText =
          res.design_md_score_before !== undefined && res.design_md_score_after !== undefined
            ? `DESIGN.md ${res.design_md_score_before} → ${res.design_md_score_after}/100`
            : "DESIGN.md updated";
        const diffNote = res.design_md_diff_summary ? ` · ${res.design_md_diff_summary}` : "";
        toast(`Applied "${rec.title}" (${deltaText}${diffNote})`);

        await Promise.all([
          deps.loadBrands?.(),
          deps.refreshDesignMd?.(),
          loadAdvisorReport(false),
        ]);
        if (deps.getCurrentView?.() === "governance") {
          await deps.loadGovernanceData?.({ skipAdvisor: true });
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

    function renderAdvisorChatMessages() {
      const box = $("#advisor-chat-messages");
      if (!box) return;
      if (!advisorState.chatMessages.length) {
        resetAdvisorChatUi();
        return;
      }

      box.innerHTML = advisorState.chatMessages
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
                        const applied = advisorState.appliedIds.has(r.id);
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

    async function submitAdvisorChat(messageText) {
      const clean = String(messageText || "").trim();
      if (!clean || !getActiveBrand()) return;

      const input = $("#advisor-chat-input");
      const submitBtn = $("#btn-advisor-chat");
      advisorState.chatMessages.push({ role: "user", content: clean });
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
          timeoutMs: 60000,
          body: JSON.stringify({
            ...advisorBrandPayload(),
            message: clean,
            history: advisorState.chatHistory.slice(-8),
            use_llm: true,
          }),
        });

        const suggested = Array.isArray(res.suggested_recommendations)
          ? res.suggested_recommendations
          : [];
        for (const rec of suggested) {
          if (rec?.id) advisorState.recMap.set(rec.id, rec);
        }

        const replyText = res.reply || "No advisor response returned.";
        advisorState.chatHistory.push(
          { role: "user", content: clean },
          { role: "assistant", content: replyText },
        );
        advisorState.chatMessages.push({
          role: "assistant",
          content: replyText,
          cited_findings: res.cited_findings || [],
          suggested_recommendations: suggested,
          model_used: res.model_used || "",
        });
        renderAdvisorChatMessages();
      } catch (err) {
        advisorState.chatMessages.push({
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

    function bindEvents() {
      $("#hub-advisor-deep-btn")?.addEventListener("click", () => void loadAdvisorReport(true));
      $("#gov-advisor-refresh")?.addEventListener("click", () => void loadAdvisorReport(false));
      $("#gov-advisor-deep")?.addEventListener("click", () => void loadAdvisorReport(true));

      $$("#advisor-rec-filters .seg-opt").forEach((btn) => {
        btn.addEventListener("click", () => {
          advisorState.filter = btn.dataset.advisorFilter || "all";
          renderGovAdvisorWorkbench();
        });
      });

      $("#form-advisor-chat")?.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const input = $("#advisor-chat-input");
        if (!input) return;
        const msg = input.value.trim();
        if (!msg) return;
        void submitAdvisorChat(msg);
      });

      const handleAdvisorClick = (ev) => {
        const applyBtn = ev.target.closest("[data-advisor-apply-id]");
        if (applyBtn) {
          void applyAdvisorRecommendation(applyBtn.dataset.advisorApplyId, applyBtn);
          return;
        }
        const promptBtn = ev.target.closest("[data-advisor-prompt]");
        if (promptBtn) {
          const promptText = promptBtn.dataset.advisorPrompt || "";
          if (promptText) void submitAdvisorChat(promptText);
        }
      };

      $("#hub-advisor-strip")?.addEventListener("click", handleAdvisorClick);
      $("#gov-advisor-panel")?.addEventListener("click", handleAdvisorClick);
    }

    return {
      loadAdvisorReport,
      renderHubAdvisorStrip,
      renderGovAdvisorWorkbench,
      applyAdvisorRecommendation,
      submitAdvisorChat,
      renderAdvisorChatMessages,
      resetAdvisorChatUi,
      resetForBrandChange,
      clearOverrides,
      bindEvents,
      getReport: () => advisorState.report,
      isLoading: () => advisorState.loading,
      getPersistedPath: () => advisorState.persistedPath,
    };
  }

  window.MarkedownUI = window.MarkedownUI || {};
  window.MarkedownUI.createAdvisorController = createAdvisorController;
})();
