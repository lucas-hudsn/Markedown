"""Sales Collateral Pipeline Adapter (`src/workflows/adapters/collateral_adapter.py`).

Wraps Markedown's A4 Sales Collateral generator (`executive_one_pager`,
`competitor_battlecard`, `case_study`) from `omnichannel_artifacts.py` with editable
plan checkpoints, deterministic DESIGN.md + Firewall + Sebastian CIEDE2000 checks,
external Market Appeal Critic scoring, and surgical copy revision (`revise_sales_collateral_copy`).
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from src.agents.gemini_client import DESIGNER_MODEL, generate_structured
from src.agents.nodes.market_appeal_critic import evaluate_market_appeal
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import BrandDesignContext
from src.design_tools.design_md import lint_html_document_against_design_md
from src.generators.merch_studio import _verify_sebastian_rules_for_artifact
from src.generators.omnichannel_artifacts import (
    CollateralType,
    OmnichannelArtifactResponse,
    SalesCollateralCopy,
    _build_collateral_fallback,
    _verify_generated_artifact,
    render_sales_collateral_from_copy,
    revise_sales_collateral_copy,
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

_VALID_COLLATERAL_TYPES: set[str] = {
    "executive_one_pager",
    "competitor_battlecard",
    "case_study",
}


def _resolve_collateral_type(raw: Any) -> CollateralType:
    cleaned = str(raw or "executive_one_pager").strip().lower()
    if cleaned in _VALID_COLLATERAL_TYPES:
        return cleaned  # type: ignore[return-value]
    return "executive_one_pager"


def _resolve_brand_path_param(params: dict[str, Any]) -> str | None:
    raw = params.get("_resolved_brand_path") or params.get("brand_path")
    cleaned = str(raw).strip() if raw else ""
    return cleaned or None


def _build_collateral_draft_payload(
    resp: OmnichannelArtifactResponse,
    copy: SalesCollateralCopy,
) -> dict[str, Any]:
    resp_dict = resp.model_dump(mode="json")
    copy_dict = copy.model_dump(mode="json")
    return {
        **resp_dict,
        "preview_url": resp.html_url,
        "before_preview_url": None,
        "headline": copy.headline,
        "subheadline": copy.subheadline,
        "executive_summary": copy.executive_summary,
        "summary": copy.executive_summary,
        "cta": copy.cta_title,
        "cta_detail": copy.cta_detail,
        "sections": list(copy.key_points),
        "slot_copy": copy_dict,
    }


def _reconstruct_collateral_copy(
    ctx: BrandDesignContext,
    plan: dict[str, Any],
    params: dict[str, Any],
) -> SalesCollateralCopy:
    collateral_type = _resolve_collateral_type(
        plan.get("collateral_type") or params.get("collateral_type")
    )
    focus = str(plan.get("focus") or params.get("focus") or params.get("prompt") or "").strip()
    recipient = str(
        plan.get("recipient_or_competitor") or params.get("recipient_or_competitor") or ""
    ).strip()
    fallback = _build_collateral_fallback(ctx.brand, ctx, collateral_type, focus, recipient)

    raw_copy = plan.get("slot_copy")
    if isinstance(raw_copy, dict):
        try:
            copy = SalesCollateralCopy.model_validate(raw_copy)
        except Exception:  # noqa: BLE001
            copy = fallback
    else:
        copy = fallback

    # Honor top-level Plan Gate edits
    edited_title = str(plan.get("headline") or plan.get("title") or "").strip()
    if edited_title:
        copy.headline = edited_title
    if isinstance(plan.get("summary"), str) and plan["summary"].strip():
        copy.executive_summary = plan["summary"].strip()
    if isinstance(plan.get("cta"), str) and plan["cta"].strip():
        copy.cta_title = plan["cta"].strip()
    if isinstance(plan.get("sections"), list):
        clean_secs = [str(s).strip() for s in plan["sections"] if str(s).strip()][:5]
        if len(clean_secs) >= 3:
            copy.key_points = clean_secs

    plan_fb = str(
        plan.get("human_plan_feedback")
        or params.get("human_plan_feedback")
        or params.get("human_feedback")
        or ""
    ).strip()
    if plan_fb:
        copy = revise_sales_collateral_copy(
            ctx.brand,
            ctx,
            copy,
            [],
            human_feedback=plan_fb,
        )
    return copy


class SalesCollateralPipelineAdapter(PipelineAdapter):
    """Unified workflow adapter for Markedown's A4 Sales Collateral generator."""

    pipeline_type: PipelineType = "sales_collateral"
    default_rule_category: Literal["presentation", "visual", "document", "copywriting"] = (
        "copywriting"
    )

    def plan(self, ctx: BrandDesignContext, params: dict[str, Any]) -> dict[str, Any]:
        brand = ctx.brand
        collateral_type = _resolve_collateral_type(params.get("collateral_type"))
        focus = str(params.get("focus") or params.get("prompt") or "").strip()
        recipient = str(params.get("recipient_or_competitor") or "").strip()

        system_prompt = (
            "You are a senior B2B brand copywriter generating structured slot copy for an A4 sales collateral piece. "
            "Obey the brand's tone_of_voice, verified metrics, and banned_phrases strictly. "
            "Keep every headline <= 12 words and every bullet concise, concrete, and scannable."
        )
        user_prompt = (
            f"Brand: {brand.identity.name} ({brand.brand_id})\n"
            f"Collateral Type: {collateral_type}\n"
            f"Focus / Topic: {focus or 'Core value proposition'}\n"
            f"Recipient / Competitor / Customer: {recipient or 'Primary target market'}\n"
            f"Tagline: {brand.identity.tagline or ''}\n"
            f"Mission: {brand.identity.mission or ''}\n"
            f"Target Audience: {brand.identity.target_audience or ''}\n"
            f"Tone: {', '.join(ctx.voice_guardrails['tone_of_voice'])}\n"
            f"Banned Phrases: {', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}\n"
            f"Verified Metrics: {ctx.verified_metrics}\n"
            f"DESIGN.md excerpt:\n{ctx.design_md[:2000]}"
        )
        llm_copy = generate_structured(
            model_name=DESIGNER_MODEL,
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            schema=SalesCollateralCopy,
            temperature=0.25,
        )
        if isinstance(llm_copy, SalesCollateralCopy):
            copy = llm_copy
            gen_mode: Literal["gemini_live", "deterministic_fallback"] = "gemini_live"
            model_used = DESIGNER_MODEL
        else:
            copy = _build_collateral_fallback(brand, ctx, collateral_type, focus, recipient)
            gen_mode = "deterministic_fallback"
            model_used = "deterministic-brand-context"

        return {
            "title": copy.headline,
            "headline": copy.headline,
            "summary": copy.executive_summary,
            "collateral_type": collateral_type,
            "focus": focus,
            "recipient_or_competitor": recipient,
            "cta": copy.cta_title,
            "sections": list(copy.key_points),
            "slot_copy": copy.model_dump(mode="json"),
            "generation_mode": gen_mode,
            "model_used": model_used,
        }

    def generate(
        self,
        ctx: BrandDesignContext,
        plan: dict[str, Any],
        params: dict[str, Any],
    ) -> dict[str, Any]:
        collateral_type = _resolve_collateral_type(
            plan.get("collateral_type") or params.get("collateral_type")
        )
        copy = _reconstruct_collateral_copy(ctx, plan, params)
        gen_mode: Literal["gemini_live", "deterministic_fallback"] = (
            "gemini_live" if plan.get("generation_mode") == "gemini_live" else "deterministic_fallback"
        )
        model_used = str(plan.get("model_used") or "deterministic-brand-context")

        resp = render_sales_collateral_from_copy(
            ctx.brand,
            copy,
            collateral_type=collateral_type,
            ctx=ctx,
            generation_mode=gen_mode,
            model_used=model_used,
            brand_path=_resolve_brand_path_param(params),
            record_memory=False,
        )
        return _build_collateral_draft_payload(resp, copy)

    def deterministic_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        params: dict[str, Any],
    ) -> ValidationBundle:
        brand = ctx.brand
        copy = SalesCollateralCopy.model_validate(draft["slot_copy"])
        det_issues: list[dict[str, Any]] = []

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
                artifact_label=f"{draft.get('artifact_id', 'collateral')}.html",
            )
            design_md_passed = bool(lint_report.passed)
            lint_score = int(lint_report.score)
            sebastian_passed = _verify_sebastian_rules_for_artifact(brand, ctx, html_content)
            for item in lint_report.issues:
                det_issues.append(
                    {
                        "target_id": "sales_collateral",
                        "gate_source": item.code,
                        "severity": "blocking" if item.severity == "error" else "warning",
                        "issue": item.message,
                        "fix_instruction": item.remediation or "Resolve DESIGN.md compliance defect.",
                    }
                )
        else:
            lint_score = int(((draft.get("metadata") or {}).get("design_md_lint") or {}).get("score", 100))
            design_md_passed = bool(
                ((draft.get("metadata") or {}).get("design_md_lint") or {}).get("passed", True)
            )
            sebastian_passed = True

        fw = _verify_generated_artifact(
            brand,
            ctx,
            asset_name=f"{draft.get('artifact_id', 'collateral')}.html",
            asset_type="collateral",
            headlines=[copy.headline, copy.cta_title],
            body_copy=" ".join([copy.subheadline, copy.executive_summary, *copy.key_points]),
            brand_path=_resolve_brand_path_param(params),
        )
        firewall_passed = bool(fw.get("passed", True)) and not any(
            d.get("gate_source") == "CROSS_BRAND_LEAKAGE" for d in det_issues
        )
        fw_score = int(fw.get("compliance_score", 100))
        if not firewall_passed:
            det_issues.append(
                {
                    "target_id": "headline",
                    "gate_source": "brand_firewall",
                    "severity": "blocking",
                    "issue": (
                        f"Brand Compliance Firewall flagged {fw.get('blocking_count', 1)} violation(s) "
                        f"(score={fw_score}/100)."
                    ),
                    "fix_instruction": "Remove banned phrases, clichés, or off-brand claims from collateral copy.",
                }
            )

        if not sebastian_passed:
            det_issues.append(
                {
                    "target_id": "sales_collateral",
                    "gate_source": "sebastian_rules",
                    "severity": "blocking",
                    "issue": "Collateral HTML violated Sebastian CIEDE2000 color or font rules.",
                    "fix_instruction": "Bind all colors and font stacks strictly to confirmed DTCG tokens.",
                }
            )

        det_score = min(lint_score, fw_score)
        if not sebastian_passed:
            det_score = min(det_score, 72)

        blocking_count = sum(1 for d in det_issues if d.get("severity") == "blocking")
        warning_count = sum(1 for d in det_issues if d.get("severity") == "warning")

        return ValidationBundle(
            deterministic_score=max(0, min(100, det_score)),
            design_md_passed=design_md_passed,
            sebastian_rules_passed=sebastian_passed,
            firewall_passed=firewall_passed,
            commercial_math_passed=True,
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
        copy = SalesCollateralCopy.model_validate(draft["slot_copy"])
        row_sections = [
            f"{r.label}: {r.brand_position} ({r.status_quo_or_outcome})"
            for r in copy.comparison_or_proof_rows
        ]
        appeal = evaluate_market_appeal(
            brand=ctx.brand,
            artifact_type="collateral",
            artifact_id=str(draft.get("artifact_id") or "collateral-draft"),
            headline=copy.headline,
            sections=[copy.subheadline, copy.executive_summary, *copy.key_points, *row_sections],
            cta=f"{copy.cta_title} — {copy.cta_detail}",
            target_goal=str(params.get("focus") or copy.headline),
            brand_path=_resolve_brand_path_param(params),
            record_memory=False,
        )
        from src.design_tools.figma_eval import evaluate_artifact_figma_eval

        html_path_raw = draft.get("html_path")
        html_content = (
            Path(html_path_raw).read_text(encoding="utf-8")
            if isinstance(html_path_raw, str) and Path(html_path_raw).is_file()
            else None
        )
        figma_report = evaluate_artifact_figma_eval(
            brand=ctx.brand,
            artifact_type="sales_collateral",
            artifact_id=str(draft.get("artifact_id") or "collateral-draft"),
            html_content=html_content,
            enable_live_vlm=False,
        )
        return validation.model_copy(
            update={
                "market_appeal_score": appeal.overall_appeal_score,
                "market_appeal_passed": appeal.passed,
                "market_appeal_rewrites": [r.model_dump(mode="json") for r in appeal.rewrites],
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
        collateral_type = _resolve_collateral_type(
            draft.get("subtype") or plan.get("collateral_type") or params.get("collateral_type")
        )
        copy = SalesCollateralCopy.model_validate(draft["slot_copy"])
        dir_dicts = [
            {
                "field": d.target_id,
                "target": d.target_id,
                "gate_source": d.gate_source,
                "message": d.issue,
                "instruction": d.fix_instruction,
            }
            for d in directives
        ]
        revised_copy = revise_sales_collateral_copy(
            ctx.brand,
            ctx,
            copy,
            dir_dicts,
            human_feedback=human_feedback,
        )
        resp = render_sales_collateral_from_copy(
            ctx.brand,
            revised_copy,
            collateral_type=collateral_type,
            ctx=ctx,
            generation_mode=(
                "gemini_live" if draft.get("generation_mode") == "gemini_live" else "deterministic_fallback"
            ),
            model_used=str(draft.get("model_used") or "deterministic-brand-context"),
            brand_path=_resolve_brand_path_param(params),
            record_memory=False,
        )
        return _build_collateral_draft_payload(resp, revised_copy)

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
                artifact_type=f"collateral_{draft.get('subtype', 'executive_one_pager')}",
                summary=(
                    f"Published sales collateral '{draft.get('title', '')}' "
                    f"(score={score_str}, url={preview_url})."
                ),
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Qontext final memory sync skipped for sales_collateral: %s", exc)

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
        preview = draft.get("html_url") or draft.get("preview_url")
        return (str(preview) if isinstance(preview, str) and preview else None, None)
