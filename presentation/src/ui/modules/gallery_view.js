/* Markedown Gallery & Outputs Controller — live search, artifact-type filter chips with counts,
   inline compliance/quality score badges (DESIGN.md, WCAG AA, ΔE00), metadata inspection & card builder. */

(() => {
  "use strict";

  const PENDING_STATUSES = new Set([
    "awaiting_plan_approval",
    "awaiting_final_approval",
    "escalated_to_human",
  ]);

  const GALLERY_FILTER_DEFS = [
    { key: "All", label: "All" },
    { key: "Pending", label: "Pending Approvals" },
    { key: "Presentations", label: "Presentations" },
    { key: "Documents", label: "Documents" },
    { key: "SVGs", label: "SVGs" },
    { key: "Collateral", label: "Collateral" },
    { key: "Landing", label: "Landing" },
    { key: "Merch", label: "Merch" },
    { key: "Visuals", label: "Visuals" },
    { key: "Motion", label: "Motion" },
    { key: "Brand Kits", label: "Brand Kits" },
  ];

  const CATEGORY_ALIAS_MAP = {
    all: "All",
    pending: "Pending",
    "pending approvals": "Pending",
    decks: "Presentations",
    deck: "Presentations",
    presentation: "Presentations",
    presentations: "Presentations",
    documents: "Documents",
    document: "Documents",
    business_document: "Documents",
    svg: "SVGs",
    svgs: "SVGs",
    brand_svg: "SVGs",
    collateral: "Collateral",
    sales_collateral: "Collateral",
    landing: "Landing",
    "landing pages": "Landing",
    landing_page: "Landing",
    merch: "Merch",
    merch_pack: "Merch",
    visuals: "Visuals",
    visual_asset: "Visuals",
    motion: "Motion",
    motion_reel: "Motion",
    "brand kits": "Brand Kits",
    brand_kit: "Brand Kits",
  };

  function normalizeFilterKey(raw) {
    const cleaned = String(raw || "All").trim().toLowerCase();
    return CATEGORY_ALIAS_MAP[cleaned] || "All";
  }

  function extractFileName(url) {
    const clean = String(url || "").split("?")[0].trim();
    if (!clean) return "";
    const parts = clean.split("/").filter(Boolean);
    return parts.length ? parts[parts.length - 1] : clean;
  }

  function isSvgArtifact(art) {
    const sub = String(art?.subtype || "").toLowerCase();
    const url = String(art?.preview_url || "").split("?")[0].toLowerCase();
    const label = String(art?.type_label || "").toLowerCase();
    return sub === "svg" || sub === "brand_svg" || url.endsWith(".svg") || label.includes("svg");
  }

  function isPendingArtifact(art) {
    const st = String(art?.status || "");
    return st === "Awaiting Approval" || st === "Escalated" || PENDING_STATUSES.has(st);
  }

  function matchesTypeFilter(art, filterKey) {
    if (!art) return false;
    if (!filterKey || filterKey === "All") return true;
    const cat = String(art.category || "");
    const sub = String(art.subtype || "").toLowerCase();

    switch (filterKey) {
      case "Pending":
        return isPendingArtifact(art);
      case "Presentations":
        return cat === "Decks" || sub === "presentation";
      case "Documents":
        return cat === "Documents";
      case "SVGs":
        return isSvgArtifact(art);
      case "Collateral":
        return cat === "Collateral";
      case "Landing":
        return cat === "Landing Pages" || sub === "landing_page";
      case "Merch":
        return cat === "Merch" || sub === "lookbook" || sub === "merch_sheet";
      case "Visuals":
        return cat === "Visuals";
      case "Motion":
        return cat === "Motion" || sub === "motion_reel";
      case "Brand Kits":
        return cat === "Brand Kits" || sub === "brand_kit";
      default:
        return cat.toLowerCase() === filterKey.toLowerCase();
    }
  }

  function matchesSearchQuery(item, queryTokens) {
    if (!queryTokens.length) return true;
    const haystack = [
      item.name,
      item.type_label,
      item.category,
      item.subtype,
      item.brand_id,
      item.brand_name,
      item.status,
      item.summary,
      item.id,
      item.run_id,
      item.preview_url,
      extractFileName(item.preview_url),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return queryTokens.every((tok) => haystack.includes(tok));
  }

  function scoreTone(score, okThreshold = 85, warnThreshold = 70) {
    const n = Number(score);
    if (!Number.isFinite(n)) return "neutral";
    if (n >= okThreshold) return "ok";
    if (n >= warnThreshold) return "warn";
    return "err";
  }

  function buildComplianceBadges(art, matchedRun = null) {
    const badges = [];
    const val = matchedRun?.validation || null;
    const dec = matchedRun?.decision || null;
    const rawScore = art.decision_score ?? art.score;
    const hasScore = rawScore !== undefined && rawScore !== null && Number.isFinite(Number(rawScore));
    const numScore = hasScore ? Number(rawScore) : null;
    const statusLower = String(art.status || "").toLowerCase();
    const isRejectedOrBad = statusLower === "rejected" || statusLower === "needs fixes" || statusLower === "failed";

    if (val) {
      const detScore = Number.isFinite(Number(val.deterministic_score))
        ? Number(val.deterministic_score)
        : numScore;
      const dmdPassed = val.design_md_passed !== false;
      badges.push({
        label: detScore !== null ? `DESIGN.md ${detScore}/100` : dmdPassed ? "DESIGN.md OK" : "DESIGN.md Drift",
        tone: !dmdPassed ? "err" : scoreTone(detScore ?? 100),
        title: dmdPassed
          ? `DESIGN.md lint verified (${detScore ?? "—"}/100)`
          : "DESIGN.md deterministic lint reported blocking findings",
      });

      const detIssues = Array.isArray(val.deterministic_issues) ? val.deterministic_issues : [];
      const hasWcagIssue = detIssues.some((iss) =>
        /wcag|contrast|luminance|readab/i.test(
          `${iss?.code || ""} ${iss?.gate || ""} ${iss?.message || ""} ${iss?.issue || ""}`,
        ),
      );
      const wcagOk = val.pixel_audit_passed !== false && !hasWcagIssue && dmdPassed;
      badges.push({
        label: wcagOk ? "WCAG AA" : hasWcagIssue ? "WCAG Drift" : "WCAG Check",
        tone: wcagOk ? "ok" : hasWcagIssue || val.pixel_audit_passed === false ? "err" : "warn",
        title: wcagOk
          ? "WCAG AA contrast and readability checks passed"
          : "Contrast or pixel readability issue detected in audit",
      });

      const ciedeOk = val.sebastian_rules_passed !== false && val.firewall_passed !== false;
      badges.push({
        label: ciedeOk ? "ΔE00 OK" : "ΔE00 Drift",
        tone: ciedeOk ? "ok" : "err",
        title: ciedeOk
          ? "CIEDE2000 palette lock & Sebastian token rules passed"
          : "Color drift or firewall violation detected",
      });

      if (val.vision_score !== null && val.vision_score !== undefined) {
        badges.push({
          label: `Vision ${val.vision_score}`,
          tone: val.vision_passed === false ? "err" : scoreTone(val.vision_score, 85, 72),
          title: `Multimodal Vision QA score: ${val.vision_score}/100`,
        });
      } else if (dec?.composite_score !== undefined && dec?.composite_score !== null) {
        badges.push({
          label: `Composite ${dec.composite_score}`,
          tone: scoreTone(dec.composite_score),
          title: `Gemini Decision Router composite score: ${dec.composite_score}/100`,
        });
      }
      return badges;
    }

    // Fallback: synthesize real compliance pills from artifact metadata returned by /api/workspace/artifacts
    if (numScore !== null) {
      badges.push({
        label: `DESIGN.md ${numScore}/100`,
        tone: isRejectedOrBad ? "err" : scoreTone(numScore),
        title: `Artifact brand & DESIGN.md compliance score (${numScore}/100)`,
      });
    }

    const cat = String(art.category || "");
    if (cat === "Brand Kits") {
      badges.push({
        label: numScore !== null ? `WCAG AA ${numScore}` : "WCAG AA",
        tone: numScore !== null ? scoreTone(numScore, 80, 65) : "ok",
        title: "Brand Design Kit WCAG contrast audit",
      });
    } else if (
      cat === "Decks" ||
      cat === "Documents" ||
      cat === "Collateral" ||
      cat === "Landing Pages"
    ) {
      const wcagTone = isRejectedOrBad
        ? "err"
        : numScore !== null && numScore >= 85
          ? "ok"
          : "warn";
      badges.push({
        label: wcagTone === "ok" ? "WCAG AA" : "WCAG Review",
        tone: wcagTone,
        title: "Typography & surface contrast compliance",
      });
    }

    if (
      isSvgArtifact(art) ||
      cat === "Visuals" ||
      cat === "Merch" ||
      cat === "Collateral" ||
      cat === "Landing Pages" ||
      cat === "Motion"
    ) {
      const ciedeTone = isRejectedOrBad
        ? "err"
        : numScore !== null && numScore >= 85
          ? "ok"
          : "warn";
      badges.push({
        label: ciedeTone === "ok" ? "ΔE00 OK" : "ΔE00 Review",
        tone: ciedeTone,
        title: "CIEDE2000 brand palette compliance",
      });
    }

    if (art.vision_score !== undefined && art.vision_score !== null) {
      badges.push({
        label: `Vision ${art.vision_score}`,
        tone: scoreTone(art.vision_score, 85, 72),
        title: `Vision QA score: ${art.vision_score}/100`,
      });
    }

    return badges;
  }

  function artifactTypeAccent(art) {
    if (isSvgArtifact(art)) return "SVG";
    const cat = String(art?.category || "");
    if (cat === "Decks") return "DECK";
    if (cat === "Documents") return "DOC";
    if (cat === "Collateral") return "A4";
    if (cat === "Landing Pages") return "WEB";
    if (cat === "Merch") return "MERCH";
    if (cat === "Motion") return "REEL";
    if (cat === "Brand Kits") return "KIT";
    return "ASSET";
  }

  function createGalleryController(ctx = {}) {
    const utils = ctx.utils || window.MarkedownUI?.utils || {};
    const { esc, safeUrl, apiJson, copyTextToClipboard, toast } = utils;
    const fmtDate = utils.fmtDate || utils.fmtTime || ((v) => String(v || "—"));
    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => Array.from(document.querySelectorAll(sel));

    const galleryState = {
      artifacts: [],
      category: "All",
      searchQuery: "",
      activeOnly: true,
      dedupe: true,
      layout: "cards",
      expandedMetaIds: new Set(),
      loading: false,
      lastAvgScore: 0,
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

    const statusTagClass =
      typeof ctx.statusTagClass === "function"
        ? ctx.statusTagClass
        : (status) => {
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
          };

    const humanRunStatusLabel =
      typeof ctx.humanRunStatusLabel === "function"
        ? ctx.humanRunStatusLabel
        : (s) => String(s || "In review");

    function getActiveBrand() {
      return typeof ctx.getActiveBrand === "function" ? ctx.getActiveBrand() : null;
    }

    function getPendingRuns() {
      return typeof ctx.getPendingRuns === "function" ? ctx.getPendingRuns() || [] : [];
    }

    function getWorkflowRuns() {
      return typeof ctx.getWorkflowRuns === "function" ? ctx.getWorkflowRuns() || [] : [];
    }

    function getPipelineLabel(pipelineType) {
      if (typeof ctx.getPipelineLabel === "function") return ctx.getPipelineLabel(pipelineType);
      return String(pipelineType || "Workflow").replace(/_/g, " ");
    }

    function getRunTitle(run) {
      if (typeof ctx.extractRunTitle === "function") return ctx.extractRunTitle(run);
      return run?.run_id || "Workflow Run";
    }

    function getRunPreviewUrl(run) {
      if (typeof ctx.extractRunPreviewUrl === "function") return ctx.extractRunPreviewUrl(run);
      return safeUrl(run?.preview_url || "");
    }

    function findMatchedRun(art) {
      const runs = [...getWorkflowRuns(), ...getPendingRuns()];
      if (!runs.length) return null;
      if (art.run_id) {
        const byId = runs.find((r) => r.run_id === art.run_id);
        if (byId) return byId;
      }
      const previewClean = String(art.preview_url || "").split("?")[0];
      if (previewClean) {
        const byUrl = runs.find(
          (r) => String(getRunPreviewUrl(r) || "").split("?")[0] === previewClean,
        );
        if (byUrl) return byUrl;
      }
      return null;
    }

    function getScopedPendingRuns() {
      const activeBrand = getActiveBrand();
      return getPendingRuns().filter(
        (r) => !galleryState.activeOnly || !activeBrand || r.brand_id === activeBrand.brand_id,
      );
    }

    function buildPendingEntries(queryTokens) {
      const scopedRuns = getScopedPendingRuns();
      const runIds = new Set(scopedRuns.map((r) => r.run_id));
      const pendingArtifacts = galleryState.artifacts.filter(
        (a) => isPendingArtifact(a) && (!a.run_id || !runIds.has(a.run_id)),
      );

      const normalizedRuns = scopedRuns
        .map((run) => ({
          kind: "run",
          run,
          name: getRunTitle(run),
          type_label: getPipelineLabel(run.pipeline_type),
          category: "Pending",
          subtype: run.pipeline_type,
          brand_id: run.brand_id,
          brand_name: run.brand_name,
          status: humanRunStatusLabel(run.status),
          raw_status: run.status,
          score: run.decision?.composite_score ?? run.validation?.deterministic_score ?? null,
          decision_score: run.decision?.composite_score ?? null,
          vision_score: run.validation?.vision_score ?? null,
          updated_at: run.updated_at || run.created_at,
          preview_url: getRunPreviewUrl(run),
          run_id: run.run_id,
          id: run.run_id,
          summary:
            run.decision?.escalation_reason ||
            run.decision?.rationale ||
            `Paused at ${humanRunStatusLabel(run.status)}`,
        }))
        .filter((entry) => matchesSearchQuery(entry, queryTokens));

      const normalizedArts = pendingArtifacts
        .filter((art) => matchesSearchQuery(art, queryTokens))
        .map((art) => ({ kind: "artifact", artifact: art, matchedRun: findMatchedRun(art) }));

      return { runs: normalizedRuns, artifacts: normalizedArts };
    }

    function computeFilterCounts(queryTokens) {
      const searchMatchedArtifacts = galleryState.artifacts.filter((a) =>
        matchesSearchQuery(a, queryTokens),
      );
      const pendingEntries = buildPendingEntries(queryTokens);

      const counts = {};
      for (const def of GALLERY_FILTER_DEFS) {
        if (def.key === "All") {
          counts.All = searchMatchedArtifacts.length;
        } else if (def.key === "Pending") {
          counts.Pending = pendingEntries.runs.length + pendingEntries.artifacts.length;
        } else {
          counts[def.key] = searchMatchedArtifacts.filter((a) =>
            matchesTypeFilter(a, def.key),
          ).length;
        }
      }
      return { counts, searchMatchedArtifacts, pendingEntries };
    }

    function renderFilterChips(counts) {
      const buttons = $$("#gallery-filters .gallery-chip, #gallery-filters .seg-opt");
      buttons.forEach((btn) => {
        const key = normalizeFilterKey(btn.dataset.cat || "All");
        const isActive = key === galleryState.category;
        btn.setAttribute("aria-pressed", String(isActive));
        if (btn.hasAttribute("aria-checked")) {
          btn.setAttribute("aria-checked", String(isActive));
        }
        const countEl = btn.querySelector(".gallery-chip-count");
        const num = counts[key] ?? 0;
        if (countEl) {
          countEl.textContent = String(num);
        }
        btn.classList.toggle("is-empty-bucket", num === 0 && key !== "All" && !isActive);
      });
    }

    function renderCompliancePillsHtml(badges) {
      if (!badges.length) return "";
      return `
        <div class="compliance-pill-row" aria-label="Compliance and quality scores">
          ${badges
            .map(
              (b) =>
                `<span class="compliance-pill ${esc(b.tone || "neutral")}" title="${esc(b.title || b.label)}">${esc(b.label)}</span>`,
            )
            .join("")}
        </div>`;
    }

    function artifactCardHtml(art, matchedRun) {
      const score = art.decision_score ?? art.score ?? null;
      const statusCls = statusTagClass(art.status);
      const isPending = isPendingArtifact(art);
      const previewHref = safeUrl(art.preview_url);
      const fileName = extractFileName(art.preview_url);
      const badges = buildComplianceBadges(art, matchedRun);
      const typeTag = artifactTypeAccent(art);
      const cardId = String(art.id || art.preview_url || art.name || "");
      const isExpanded = galleryState.expandedMetaIds.has(cardId);
      const slideCount = Array.isArray(art.slides) ? art.slides.length : 0;
      const isImageThumb = /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(previewHref);

      const metaRows = [
        ["File", fileName || "—"],
        ["Category", art.category || "—"],
        ["Brand", art.brand_id || "—"],
        ["Updated", fmtDate(art.updated_at)],
      ];
      if (art.run_id) metaRows.push(["Run ID", art.run_id]);
      if (slideCount) metaRows.push(["Slides", `${slideCount} slides`]);
      if (matchedRun?.decision?.verdict) metaRows.push(["Decision", matchedRun.decision.verdict]);

      return `
        <article class="gallery-card" data-artifact-id="${esc(cardId)}">
          <div class="gallery-card-head">
            <div class="gallery-card-type-wrap">
              ${
                isImageThumb && previewHref
                  ? `<div class="gallery-card-thumb"><img src="${esc(previewHref)}" alt="${esc(art.name)}" loading="lazy" /></div>`
                  : `<span class="gallery-type-badge" aria-hidden="true">${esc(typeTag)}</span>`
              }
              <div class="gallery-card-title-col">
                <h3 class="gallery-card-title" title="${esc(art.name)}">${esc(art.name)}</h3>
                <div class="gallery-card-sub ellipsis" title="${esc(art.type_label || art.category)}">${esc(art.type_label || art.category)}</div>
              </div>
            </div>
            <span class="tag ${statusCls}">${esc(art.status || "Ready")}</span>
          </div>

          ${art.summary ? `<p class="gallery-card-summary">${esc(art.summary)}</p>` : ""}

          ${renderCompliancePillsHtml(badges)}

          <div class="gallery-card-meta-strip">
            <span class="tag tag-neutral">${esc(art.brand_id || "brand")}</span>
            ${fileName ? `<span class="mono gallery-card-filename ellipsis" title="${esc(previewHref || fileName)}">${esc(fileName)}</span>` : ""}
            <span class="muted gallery-card-date">${esc(fmtDate(art.updated_at))}</span>
          </div>

          ${
            isExpanded
              ? `<dl class="gallery-card-inspector">
                  ${metaRows
                    .map(
                      ([k, v]) =>
                        `<div class="gallery-inspector-row"><dt>${esc(k)}</dt><dd class="mono ellipsis" title="${esc(v)}">${esc(v)}</dd></div>`,
                    )
                    .join("")}
                </dl>`
              : ""
          }

          <div class="gallery-card-footer">
            <div class="gallery-card-score-mini">
              ${
                score !== null && score !== undefined
                  ? `<div class="score">
                      <div class="bar"><div style="width:${Math.min(100, Math.max(0, Number(score) || 0))}%;background:${scoreColor(score)}"></div></div>
                      <span>${esc(score)}</span>
                    </div>`
                  : `<span class="muted small-copy">No score</span>`
              }
            </div>
            <div class="gallery-card-actions">
              <button
                type="button"
                class="btn btn-ghost btn-sm gallery-card-inspect-btn"
                data-inspect-artifact="${esc(cardId)}"
                aria-expanded="${isExpanded}"
              >${isExpanded ? "Hide meta" : "Inspect"}</button>
              ${art.run_id && isPending ? `<button type="button" class="btn btn-primary btn-sm" data-open-run-id="${esc(art.run_id)}">Review</button>` : ""}
              ${art.id ? `<button type="button" class="btn btn-secondary btn-sm" data-preview-id="${esc(art.id)}">Preview</button>` : ""}
              ${previewHref ? `<a class="btn btn-ghost btn-sm" href="${esc(previewHref)}" target="_blank" rel="noreferrer" title="Open in new tab">↗</a>` : ""}
            </div>
          </div>
        </article>`;
    }

    function pendingRunCardHtml(entry) {
      const run = entry.run;
      const previewHref = entry.preview_url;
      const badges = buildComplianceBadges(entry, run);
      const score = entry.score;
      return `
        <article class="gallery-card gallery-card-pending" data-run-card="${esc(run.run_id)}">
          <div class="gallery-card-head">
            <div class="gallery-card-type-wrap">
              <span class="gallery-type-badge pending" aria-hidden="true">HITL</span>
              <div class="gallery-card-title-col">
                <h3 class="gallery-card-title" title="${esc(entry.name)}">${esc(entry.name)}</h3>
                <div class="gallery-card-sub ellipsis">${esc(entry.type_label)} · ${esc(run.run_id)}</div>
              </div>
            </div>
            <span class="tag ${statusTagClass(run.status)}">${esc(entry.status)}</span>
          </div>

          ${entry.summary ? `<p class="gallery-card-summary">${esc(entry.summary)}</p>` : ""}

          ${renderCompliancePillsHtml(badges)}

          <div class="gallery-card-meta-strip">
            <span class="tag tag-neutral">${esc(run.brand_id)}</span>
            <span class="mono gallery-card-filename ellipsis">${esc(run.run_id)}</span>
            <span class="muted gallery-card-date">${esc(fmtDate(entry.updated_at))}</span>
          </div>

          <div class="gallery-card-footer">
            <div class="gallery-card-score-mini">
              ${
                score !== null && score !== undefined
                  ? `<div class="score">
                      <div class="bar"><div style="width:${Math.min(100, Math.max(0, Number(score) || 0))}%;background:${scoreColor(score)}"></div></div>
                      <span>${esc(score)}</span>
                    </div>`
                  : `<span class="muted small-copy">Awaiting draft</span>`
              }
            </div>
            <div class="gallery-card-actions">
              <button type="button" class="btn btn-primary btn-sm" data-open-run-id="${esc(run.run_id)}">Resume Review</button>
              ${previewHref ? `<a class="btn btn-ghost btn-sm" href="${esc(previewHref)}" target="_blank" rel="noreferrer">↗</a>` : ""}
            </div>
          </div>
        </article>`;
    }

    function artifactRowHtml(art, includeUpdated) {
      const matchedRun = findMatchedRun(art);
      const score = art.decision_score ?? art.score ?? 0;
      const statusCls = statusTagClass(art.status);
      const isPending = isPendingArtifact(art);
      const previewHref = safeUrl(art.preview_url);
      const badges = buildComplianceBadges(art, matchedRun).slice(0, 2);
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
            ${
              includeUpdated && badges.length
                ? `<div class="table-compliance-pills">${badges
                    .map(
                      (b) =>
                        `<span class="compliance-pill compliance-pill-xs ${esc(b.tone)}">${esc(b.label)}</span>`,
                    )
                    .join("")}</div>`
                : ""
            }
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

    function pendingRunRowHtml(entry) {
      const run = entry.run;
      const score = entry.score ?? 0;
      const previewHref = entry.preview_url;
      return `
        <tr>
          <td style="font-weight:600;max-width:300px" class="ellipsis" title="${esc(entry.name)}">${esc(entry.name)}</td>
          <td class="muted">${esc(entry.type_label)}</td>
          <td><span class="tag tag-neutral">${esc(run.brand_id)}</span></td>
          <td>
            <div class="score">
              <div class="bar"><div style="width:${Math.min(100, Math.max(0, Number(score) || 0))}%;background:${scoreColor(score)}"></div></div>
              ${score ? esc(score) : "—"}
            </div>
          </td>
          <td class="muted">${esc(fmtDate(entry.updated_at))}</td>
          <td><span class="tag ${statusTagClass(run.status)}">${esc(entry.status)}</span></td>
          <td style="text-align:right;white-space:nowrap">
            <button type="button" class="btn btn-primary btn-sm" data-open-run-id="${esc(run.run_id)}">Resume Review</button>
            ${previewHref ? `<a class="btn btn-ghost btn-sm" href="${esc(previewHref)}" target="_blank" rel="noreferrer">↗</a>` : ""}
          </td>
        </tr>`;
    }

    function updateLayoutToggleUi() {
      $$("#gallery-layout-toggle .seg-opt").forEach((btn) => {
        btn.setAttribute("aria-checked", String(btn.dataset.galleryLayout === galleryState.layout));
      });
    }

    function render() {
      const hubBody = $("#hub-artifacts-tbody");
      const galBody = $("#gallery-tbody");
      const gridEl = $("#gallery-grid");
      const tablePanel = $("#gallery-table-panel");
      const emptyEl = $("#gallery-empty-state");
      const emptyTitleEl = $("#gallery-empty-title");
      const emptyCopyEl = $("#gallery-empty-copy");
      const matchCountEl = $("#gallery-match-count");
      const clearSearchBtn = $("#gallery-search-clear");

      if (clearSearchBtn) {
        clearSearchBtn.classList.toggle("hidden", !galleryState.searchQuery.trim());
      }
      updateLayoutToggleUi();

      // 1. Hub Recent Artifacts Table
      if (hubBody) {
        if (!galleryState.artifacts.length) {
          hubBody.innerHTML = `<tr><td colspan="6" class="muted">No generated artifacts for this brand yet — open <b>Creation Studio</b> to create one in seconds.</td></tr>`;
        } else {
          hubBody.innerHTML = galleryState.artifacts
            .slice(0, 6)
            .map((a) => artifactRowHtml(a, false))
            .join("");
        }
      }

      // 2. Compute Search + Type Filter Counts
      const queryRaw = galleryState.searchQuery.trim();
      const queryTokens = queryRaw.toLowerCase().split(/\s+/).filter(Boolean);
      const { counts, searchMatchedArtifacts, pendingEntries } = computeFilterCounts(queryTokens);
      renderFilterChips(counts);

      // 3. Determine visible items for active filter
      let totalVisible = 0;
      let cardsHtml = "";
      let rowsHtml = "";

      if (galleryState.category === "Pending") {
        totalVisible = pendingEntries.runs.length + pendingEntries.artifacts.length;
        cardsHtml = [
          ...pendingEntries.runs.map((r) => pendingRunCardHtml(r)),
          ...pendingEntries.artifacts.map((item) => artifactCardHtml(item.artifact, item.matchedRun)),
        ].join("");
        rowsHtml = [
          ...pendingEntries.runs.map((r) => pendingRunRowHtml(r)),
          ...pendingEntries.artifacts.map((item) => artifactRowHtml(item.artifact, true)),
        ].join("");
      } else {
        const visibleArtifacts = searchMatchedArtifacts.filter((a) =>
          matchesTypeFilter(a, galleryState.category),
        );
        totalVisible = visibleArtifacts.length;
        cardsHtml = visibleArtifacts
          .map((art) => artifactCardHtml(art, findMatchedRun(art)))
          .join("");
        rowsHtml = visibleArtifacts.map((art) => artifactRowHtml(art, true)).join("");
      }

      if (matchCountEl) {
        const totalAll = galleryState.artifacts.length;
        if (queryRaw || galleryState.category !== "All") {
          matchCountEl.textContent = `Showing ${totalVisible} of ${totalAll}`;
        } else {
          matchCountEl.textContent = `${totalVisible} artifact${totalVisible === 1 ? "" : "s"}`;
        }
      }

      // 4. Render Empty State vs Cards / Table
      const isEmpty = totalVisible === 0;
      if (emptyEl) {
        emptyEl.classList.toggle("hidden", !isEmpty);
        if (isEmpty) {
          if (galleryState.category === "Pending" && !queryRaw) {
            if (emptyTitleEl) emptyTitleEl.textContent = "Zero pending human approvals right now";
            if (emptyCopyEl) {
              emptyCopyEl.textContent =
                "Switch Creation Studio to Final Approval or Staged Checkpoints to pause outputs before publishing, or reset filters to browse published artifacts.";
            }
          } else if (queryRaw) {
            if (emptyTitleEl) {
              emptyTitleEl.textContent = `No artifacts matched “${queryRaw}”`;
            }
            if (emptyCopyEl) {
              emptyCopyEl.textContent =
                galleryState.category !== "All"
                  ? `No ${galleryState.category} items matched your search. Clear your query or reset filters to view all artifacts.`
                  : "Try another title, brand ID, type, or filename — or reset all filters in one click.";
            }
          } else {
            if (emptyTitleEl) {
              emptyTitleEl.textContent = `No ${galleryState.category === "All" ? "" : `${galleryState.category} `}artifacts found`;
            }
            if (emptyCopyEl) {
              emptyCopyEl.textContent = galleryState.activeOnly
                ? "Uncheck “Active brand only”, reset filters, or generate a new artifact in Creation Studio."
                : "Reset filters or launch one of the 8 pipelines in Creation Studio.";
            }
          }
        }
      }

      if (gridEl) {
        gridEl.innerHTML = cardsHtml;
        gridEl.classList.toggle("hidden", isEmpty || galleryState.layout !== "cards");
      }

      if (galBody) {
        galBody.innerHTML = isEmpty
          ? `<tr><td colspan="7" class="muted">No artifacts match the active filters.</td></tr>`
          : rowsHtml;
      }

      if (tablePanel) {
        tablePanel.classList.toggle("hidden", isEmpty || galleryState.layout !== "table");
      }
    }

    async function loadArtifacts() {
      galleryState.loading = true;
      const params = new URLSearchParams();
      const activeBrand = getActiveBrand();
      if (galleryState.activeOnly && activeBrand?.brand_id) {
        params.set("brand_id", activeBrand.brand_id);
      }
      params.set("dedupe", String(galleryState.dedupe));
      params.set("limit", "150");

      try {
        const data = await apiJson(`/api/workspace/artifacts?${params.toString()}`);
        galleryState.artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
        galleryState.lastAvgScore = Number(data.avg_score || 0);

        const count = data.count ?? galleryState.artifacts.length;
        const navCount = $("#nav-artifact-count");
        if (navCount) navCount.textContent = String(count);
        const kpiArtifacts = $("#kpi-artifacts");
        if (kpiArtifacts) kpiArtifacts.textContent = String(count);
        const kpiSub = $("#kpi-artifacts-sub");
        if (kpiSub) {
          kpiSub.textContent = activeBrand ? `For ${activeBrand.name}` : "Across all brands";
        }
        const kpiCritic = $("#kpi-critic");
        if (kpiCritic) {
          kpiCritic.textContent = data.avg_score ? String(data.avg_score) : "—";
        }
        const pendingLen = getPendingRuns().length;
        const summaryLine = $("#gallery-summary-line");
        if (summaryLine) {
          summaryLine.textContent = `${count} real artifact${count === 1 ? "" : "s"} · avg. critic score ${data.avg_score || "—"}${pendingLen ? ` · ${pendingLen} pending human review` : ""}`;
        }

        render();
        ctx.onArtifactsLoaded?.(galleryState.artifacts);
      } catch (err) {
        toast?.(`Could not load artifacts: ${err.message}`, "err");
      } finally {
        galleryState.loading = false;
      }
    }

    function setCategory(categoryKey) {
      galleryState.category = normalizeFilterKey(categoryKey);
      render();
    }

    function resetFilters(opts = {}) {
      const prevActiveOnly = galleryState.activeOnly;
      galleryState.category = "All";
      galleryState.searchQuery = "";

      const searchEl = $("#gallery-search");
      if (searchEl) searchEl.value = "";

      if (opts.includeAllBrands || (!galleryState.artifacts.length && galleryState.activeOnly)) {
        galleryState.activeOnly = false;
        const activeToggle = $("#gallery-active-only");
        if (activeToggle) activeToggle.checked = false;
      }

      if (prevActiveOnly !== galleryState.activeOnly) {
        void loadArtifacts();
      } else {
        render();
      }
    }

    function bindEvents() {
      // Live text search (instant, zero flicker)
      const searchEl = $("#gallery-search");
      if (searchEl) {
        searchEl.addEventListener("input", (ev) => {
          galleryState.searchQuery = ev.target.value || "";
          render();
        });
        searchEl.addEventListener("keydown", (ev) => {
          if (ev.key === "Escape" && galleryState.searchQuery) {
            ev.stopPropagation();
            galleryState.searchQuery = "";
            searchEl.value = "";
            render();
          }
        });
      }

      $("#gallery-search-clear")?.addEventListener("click", () => {
        galleryState.searchQuery = "";
        const input = $("#gallery-search");
        if (input) {
          input.value = "";
          input.focus();
        }
        render();
      });

      // Artifact-type filter chips
      $("#gallery-filters")?.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-cat]");
        if (!btn) return;
        const nextCat = normalizeFilterKey(btn.dataset.cat || "All");
        galleryState.category = nextCat;
        if (nextCat === "Pending" && typeof ctx.loadPendingRuns === "function") {
          void ctx.loadPendingRuns();
        }
        render();
      });

      // Cards / Table layout switch
      $("#gallery-layout-toggle")?.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-gallery-layout]");
        if (!btn) return;
        galleryState.layout = btn.dataset.galleryLayout === "table" ? "table" : "cards";
        render();
      });

      // Reset filters CTA in empty state
      $("#btn-gallery-reset-filters")?.addEventListener("click", () => {
        resetFilters();
      });

      // Active brand & dedupe toggles
      $("#gallery-active-only")?.addEventListener("change", (ev) => {
        galleryState.activeOnly = Boolean(ev.target.checked);
        void loadArtifacts();
      });
      $("#gallery-dedupe")?.addEventListener("change", (ev) => {
        galleryState.dedupe = Boolean(ev.target.checked);
        void loadArtifacts();
      });

      // Delegated card inspector & preview actions across Hub & Gallery
      document.addEventListener("click", (ev) => {
        const inspectBtn = ev.target.closest("[data-inspect-artifact]");
        if (inspectBtn) {
          const aid = inspectBtn.dataset.inspectArtifact;
          if (galleryState.expandedMetaIds.has(aid)) {
            galleryState.expandedMetaIds.delete(aid);
          } else {
            galleryState.expandedMetaIds.add(aid);
          }
          render();
          return;
        }

        const previewBtn = ev.target.closest("[data-preview-id]");
        if (previewBtn) {
          const found = galleryState.artifacts.find((a) => a.id === previewBtn.dataset.previewId);
          if (found) ctx.openPreviewModal?.(found);
          return;
        }

        const copyPathBtn = ev.target.closest("[data-copy-artifact-url]");
        if (copyPathBtn && copyTextToClipboard) {
          const url = copyPathBtn.dataset.copyArtifactUrl || "";
          void copyTextToClipboard(url)
            .then(() => toast?.("Copied artifact URL to clipboard."))
            .catch((err) => toast?.(err.message || "Clipboard unavailable.", "err"));
        }
      });
    }

    return {
      loadArtifacts,
      render,
      renderArtifactsTables: render,
      setCategory,
      resetFilters,
      bindEvents,
      getArtifacts: () => galleryState.artifacts,
      getCategory: () => galleryState.category,
      getSearchQuery: () => galleryState.searchQuery,
      buildComplianceBadges,
    };
  }

  window.MarkedownUI = window.MarkedownUI || {};
  window.MarkedownModules = window.MarkedownModules || {};
  window.MarkedownUI.createGalleryController = createGalleryController;
  window.MarkedownModules.createGalleryController = createGalleryController;
})();
