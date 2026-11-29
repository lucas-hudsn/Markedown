"""Business Document Pipeline Adapter (`src/workflows/adapters/document_adapter.py`).

Connects all 13 planned business document types (`document_templates.py`:
`build_default_document_slots`, `render_planned_document`, `repair_document_slots`,
and `verify_document_commercial_integrity`) to the unified `PipelineAdapter` workflow engine.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import BrandDesignContext
from src.design_tools.design_md import lint_html_document_against_design_md
from src.design_tools.sebastian_tokens import evaluate_sebastian_rules
from src.renderers.document_templates import (
    DOC_TYPE_LABELS,
    SUPPORTED_PLANNED_DOC_TYPES,
    PlannedDocType,
    PlannedDocumentSlotData,
    RenderedPlannedDocument,
    _collect_authoritative_sebastian_rules,
    _resolve_effective_fonts,
    build_default_document_slots,
    render_planned_document,
    repair_document_slots,
    verify_document_commercial_integrity,
)
from src.workflows.engine import PipelineAdapter
from src.workflows.schemas import (
    HumanFeedbackEntry,
    PipelineDecisionVerdict,
    PipelineType,
    TargetedRepairDirective,
    ValidationBundle,
)

logger = logging.getLogger(__name__)


def _resolve_doc_type(raw: Any) -> PlannedDocType:
    cleaned = str(raw or "offer").strip().lower()
    if cleaned in SUPPORTED_PLANNED_DOC_TYPES:
        return cleaned  # type: ignore[return-value]
    return "offer"


def _resolve_brand_path_param(params: dict[str, Any]) -> str | None:
    raw = params.get("_resolved_brand_path") or params.get("brand_path")
    cleaned = str(raw).strip() if raw else ""
    return cleaned or None


def _build_document_draft_payload(rendered: RenderedPlannedDocument) -> dict[str, Any]:
    doc_dict = rendered.model_dump(mode="json")
    return {
        **doc_dict,
        "summary": rendered.slot_data.lead_paragraph or rendered.title,
        "preview_url": rendered.html_url,
        "before_preview_url": None,
        "document": doc_dict,
    }


def _reconstruct_slots_from_plan(
    ctx: BrandDesignContext,
    plan: dict[str, Any],
    params: dict[str, Any],
) -> PlannedDocumentSlotData:
    doc_type = _resolve_doc_type(plan.get("doc_type") or params.get("doc_type"))
    custom_focus = str(plan.get("custom_focus") or params.get("custom_focus") or "").strip() or None
    fallback = build_default_document_slots(
        ctx.brand,
        doc_type,
        custom_focus,
        brand_path=_resolve_brand_path_param(params),
        brand_ctx=ctx,
    )

    raw_slots = plan.get("slot_data")
    if isinstance(raw_slots, dict):
        merged_slots = {**raw_slots, "doc_type": doc_type}
        try:
            slots = PlannedDocumentSlotData.model_validate(merged_slots)
        except Exception:  # noqa: BLE001
            slots = fallback
    else:
        slots = fallback

    # Respect top-level Plan Gate edits (`title`, `doc_number`, `recipient_org`, `summary`)
    if isinstance(plan.get("title"), str) and plan["title"].strip():
        slots.title = plan["title"].strip()
    if isinstance(plan.get("doc_number"), str) and plan["doc_number"].strip():
        slots.doc_number = plan["doc_number"].strip()
    if isinstance(plan.get("recipient_org"), str) and plan["recipient_org"].strip():
        slots.recipient_org = plan["recipient_org"].strip()

    plan_fb = str(
        plan.get("human_plan_feedback")
        or params.get("human_plan_feedback")
        or params.get("human_feedback")
        or ""
    ).strip()
    if plan_fb:
        slots = repair_document_slots(
            ctx.brand,
            ctx,
            slots,
            [],
            human_feedback=plan_fb,
        )
    return slots


class BusinessDocumentPipelineAdapter(PipelineAdapter):
    """Unified workflow adapter for Markedown's 13-type Business Document Engine."""

    pipeline_type: PipelineType = "business_document"
    default_rule_category: Literal["presentation", "visual", "document", "copywriting"] = (
        "document"
    )

    def plan(self, ctx: BrandDesignContext, params: dict[str, Any]) -> dict[str, Any]:
        doc_type = _resolve_doc_type(params.get("doc_type"))
        custom_focus = str(params.get("custom_focus") or params.get("prompt") or "").strip() or None
        slots = build_default_document_slots(
            ctx.brand,
            doc_type,
            custom_focus,
            brand_path=_resolve_brand_path_param(params),
            brand_ctx=ctx,
        )
        sections = (
            [f"{li.pos}: {li.description}" for li in slots.line_items]
            if slots.line_items
            else (list(slots.body_paragraphs[:4]) or [slots.lead_paragraph or slots.title])
        )
        return {
            "title": slots.title,
            "summary": slots.lead_paragraph or f"{DOC_TYPE_LABELS.get(doc_type, doc_type)} for {ctx.brand.identity.name}.",
            "doc_type": doc_type,
            "doc_label": DOC_TYPE_LABELS.get(doc_type, doc_type),
            "custom_focus": custom_focus or "",
            "doc_number": slots.doc_number,
            "recipient_org": slots.recipient_org,
            "sections": sections,
            "slot_data": slots.model_dump(mode="json"),
        }

    def generate(
        self,
        ctx: BrandDesignContext,
        plan: dict[str, Any],
        params: dict[str, Any],
    ) -> dict[str, Any]:
        slots = _reconstruct_slots_from_plan(ctx, plan, params)
        rendered = render_planned_document(
            brand=ctx.brand,
            doc_type=slots.doc_type,
            custom_focus=str(plan.get("custom_focus") or params.get("custom_focus") or "").strip() or None,
            slot_override=slots,
            output_dir=params.get("output_dir"),
            brand_path=_resolve_brand_path_param(params),
        )
        return _build_document_draft_payload(rendered)

    def deterministic_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        params: dict[str, Any],
    ) -> ValidationBundle:
        brand = ctx.brand
        slots = PlannedDocumentSlotData.model_validate(draft["slot_data"])
        det_issues: list[dict[str, Any]] = []

        # 1. Commercial arithmetic, required slots & placeholder integrity
        integrity = verify_document_commercial_integrity(brand, slots)
        commercial_passed = bool(integrity.get("passed", True))
        integrity_score = int(integrity.get("score", 100))
        for iss in integrity.get("issues") or []:
            det_issues.append(
                {
                    "target_id": str(iss.get("field") or slots.doc_type),
                    "field": str(iss.get("field") or ""),
                    "gate_source": str(iss.get("code") or "commercial_math"),
                    "severity": "blocking" if iss.get("severity", "error") == "error" else "warning",
                    "issue": str(iss.get("message") or "Commercial integrity failure."),
                    "fix_instruction": (
                        f"Fix field '{iss.get('field', 'line_items')}' so all commercial totals and required slots reconcile cleanly."
                    ),
                }
            )

        # 2. DESIGN.md HTML compliance lint
        html_path_raw = draft.get("html_path")
        html_content = (
            Path(html_path_raw).read_text(encoding="utf-8")
            if isinstance(html_path_raw, str) and Path(html_path_raw).is_file()
            else ""
        )
        if html_content:
            lint_report = lint_html_document_against_design_md(
                brand=brand,
                html_content=html_content,
                artifact_label=f"{slots.doc_type}.html",
            )
            design_md_passed = bool(lint_report.passed)
            lint_score = int(lint_report.score)
            for item in lint_report.issues:
                det_issues.append(
                    {
                        "target_id": slots.doc_type,
                        "gate_source": item.code,
                        "severity": "blocking" if item.severity == "error" else "warning",
                        "issue": item.message,
                        "fix_instruction": item.remediation or "Resolve DESIGN.md HTML compliance violation.",
                    }
                )
        else:
            existing_lint = draft.get("design_md_lint") or {}
            design_md_passed = bool(existing_lint.get("passed", True))
            lint_score = int(existing_lint.get("score", 100))

        # 3. Sebastian CIEDE2000 & font rule evaluation
        eff_heading, eff_body, _, _ = _resolve_effective_fonts(brand, ctx)
        active_rules = _collect_authoritative_sebastian_rules(ctx)
        rule_eval = evaluate_sebastian_rules(
            brand=brand,
            tokens_by_path=ctx.token_bundle.tokens_by_path,
            rules=active_rules,
            candidate_colors=[
                brand.visuals.colors.primary,
                brand.visuals.colors.accent,
                brand.visuals.colors.text_primary,
            ],
            candidate_fonts=[eff_heading, eff_body],
            accident_colors=ctx.token_bundle.accident_tokens_isolated,
        )
        sebastian_passed = bool(rule_eval.passed)
        if not sebastian_passed:
            for finding in rule_eval.findings:
                if not finding.passed:
                    det_issues.append(
                        {
                            "target_id": slots.doc_type,
                            "gate_source": f"sebastian:{finding.rule_id}",
                            "severity": "blocking" if finding.severity == "blocking" else "warning",
                            "issue": finding.message,
                            "fix_instruction": (
                                f"Align token `{finding.token}` to confirmed brand value `{finding.expected}`."
                            ),
                        }
                    )

        firewall_passed = not any(
            d.get("gate_source") in {"CROSS_BRAND_LEAKAGE", "PLACEHOLDER_TOKEN_FOUND"}
            for d in det_issues
        )
        det_score = min(lint_score, integrity_score)
        if not sebastian_passed:
            det_score = min(det_score, 72)

        blocking_count = sum(1 for d in det_issues if d.get("severity") == "blocking")
        warning_count = sum(1 for d in det_issues if d.get("severity") == "warning")

        return ValidationBundle(
            deterministic_score=max(0, min(100, det_score)),
            design_md_passed=design_md_passed,
            sebastian_rules_passed=sebastian_passed,
            firewall_passed=firewall_passed,
            commercial_math_passed=commercial_passed,
            pixel_audit_passed=True,
            deterministic_issues=det_issues,
            blocking_count=blocking_count,
            warning_count=warning_count,
        )

    def multimodal_and_appeal_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        validation: ValidationBundle,
        params: dict[str, Any],
    ) -> ValidationBundle:
        # Transactional business documents run FigmaEval structural/layout/contrast scoring
        # while staying governed by DIN 5008, DESIGN.md, and commercial arithmetic.
        from src.design_tools.figma_eval import evaluate_artifact_figma_eval

        html_path_raw = draft.get("html_path")
        html_content = (
            Path(html_path_raw).read_text(encoding="utf-8")
            if isinstance(html_path_raw, str) and Path(html_path_raw).is_file()
            else None
        )
        if not html_content:
            return validation
        figma_report = evaluate_artifact_figma_eval(
            brand=ctx.brand,
            artifact_type="business_document",
            artifact_id=str(draft.get("doc_type") or "business-document"),
            html_content=html_content,
            enable_live_vlm=False,
        )
        return validation.model_copy(
            update={
                "figma_eval_score": figma_report.normalized_score_int,
                "figma_eval_raw_score": figma_report.raw_score,
                "figma_eval_g0_passed": figma_report.g0.passed,
                "figma_eval_passed": figma_report.passed,
                "figma_eval_dimensions": {d.dimension: d.percentage for d in figma_report.dimensions},
                "figma_eval_criteria": [cr.model_dump(mode="json") for cr in figma_report.criteria],
                "figma_eval_failure_modes": figma_report.failure_modes.active_modes,
                "figma_eval_directives": [d.model_dump(mode="json") for d in figma_report.repair_directives],
            }
        )

    def targeted_repair(
        self,
        ctx: BrandDesignContext,
        plan: dict[str, Any],
        draft: dict[str, Any],
        directives: list[TargetedRepairDirective],
        human_feedback: str,
        params: dict[str, Any],
    ) -> dict[str, Any]:
        slots = PlannedDocumentSlotData.model_validate(draft["slot_data"])
        dir_dicts = [
            {
                "field": d.target_id,
                "target": d.target_id,
                "gate_source": d.gate_source,
                "issue": d.issue,
                "instruction": d.fix_instruction,
            }
            for d in directives
        ]
        repaired_slots = repair_document_slots(
            ctx.brand,
            ctx,
            slots,
            dir_dicts,
            human_feedback=human_feedback,
        )
        rendered = render_planned_document(
            brand=ctx.brand,
            doc_type=repaired_slots.doc_type,
            slot_override=repaired_slots,
            output_dir=params.get("output_dir"),
            brand_path=_resolve_brand_path_param(params),
        )
        return _build_document_draft_payload(rendered)

    def finalize(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        verdict: PipelineDecisionVerdict | None,
        human_history: list[HumanFeedbackEntry],
        params: dict[str, Any],
    ) -> dict[str, Any]:
        preview_url, before_preview_url = self.extract_preview_urls(draft)
        verdict_dict = verdict.model_dump(mode="json") if verdict is not None else None
        score_str = f"{verdict.composite_score}/100" if verdict is not None else "human-approved"

        qontext_receipt: dict[str, Any] = {}
        try:
            qontext_receipt = record_artifact_memory(
                brand_id=ctx.brand.brand_id,
                artifact_type=f"document:{draft.get('doc_type', 'offer')}",
                summary=(
                    f"Published business document '{draft.get('title', '')}' "
                    f"({draft.get('doc_type')}, score={score_str}, url={preview_url})."
                ),
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Qontext final memory sync skipped for business_document: %s", exc)

        return {
            **draft,
            "preview_url": preview_url,
            "before_preview_url": before_preview_url,
            "decision_verdict": verdict_dict,
            "human_feedback_count": len(human_history),
            "approved_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
            "status": "approved",
            "qontext_receipt": qontext_receipt,
        }

    def extract_preview_urls(self, draft: dict[str, Any]) -> tuple[str | None, str | None]:
        preview = (
            draft.get("html_url")
            or (draft.get("document") or {}).get("html_url")
            or draft.get("preview_url")
        )
        return (str(preview) if isinstance(preview, str) and preview else None, None)
