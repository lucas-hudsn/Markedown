"""Landing Page Pipeline Adapter (`src/workflows/adapters/landing_page_adapter.py`).

Unifies Markedown's responsive HTML5 Landing Page generator (`omnichannel_artifacts.py`)
with studio blank base-template hero compositing (`base_catalog.py`), `swap_base_image`
support, deterministic DESIGN.md + Firewall + Sebastian CIEDE2000 + pixel checks,
Market Appeal Critic + Multimodal QA, and surgical copy/visual repair.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from src.agents.gemini_client import DESIGNER_MODEL, generate_structured
from src.agents.nodes.market_appeal_critic import evaluate_market_appeal
from src.agents.nodes.visual_editor import ensure_brand_logo_assets
from src.assets.base_catalog import (
    BaseTemplateEntry,
    compose_base_template_preview,
    resolve_base_template,
)
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import BrandDesignContext, resolve_local_asset_path
from src.design_tools.design_md import lint_html_document_against_design_md
from src.design_tools.rasterizer import (
    audit_raster_image_pixels,
    ensure_brand_logo_pngs,
)
from src.generators.merch_studio import _verify_sebastian_rules_for_artifact
from src.generators.omnichannel_artifacts import (
    DEFAULT_OUTPUT_DIR,
    LandingPageCopy,
    OmnichannelArtifactResponse,
    _build_landing_fallback,
    _verify_generated_artifact,
    render_landing_page_from_copy,
    revise_landing_page_copy,
)
from src.security import resolve_contained_path, validate_safe_slug
from src.workflows.decision_model import run_multimodal_base_comparison_qa
from src.workflows.engine import PipelineAdapter
from src.workflows.schemas import (
    HumanFeedbackEntry,
    PipelineDecisionVerdict,
    PipelineType,
    TargetedRepairDirective,
    ValidationBundle,
)

logger = logging.getLogger(__name__)


def _resolve_brand_path_param(params: dict[str, Any]) -> str | None:
    raw = params.get("_resolved_brand_path") or params.get("brand_path")
    cleaned = str(raw).strip() if raw else ""
    return cleaned or None


def _compose_landing_hero_visual(
    ctx: BrandDesignContext,
    copy: LandingPageCopy,
    *,
    base_template_id: str | None,
    explicit_hero_url: str | None,
    enable_hero_visual: bool,
) -> tuple[str | None, str | None, str | None, BaseTemplateEntry | None]:
    """Composite a brand-tinted studio hero visual when a base template or hero visual is enabled.

    Returns `(hero_visual_url, hero_visual_path, before_preview_url, resolved_template)`.
    """
    brand = ctx.brand
    if explicit_hero_url and not base_template_id:
        local = resolve_local_asset_path(explicit_hero_url)
        return (
            explicit_hero_url,
            str(local) if local is not None else None,
            explicit_hero_url,
            None,
        )

    tpl: BaseTemplateEntry | None = None
    if base_template_id:
        # Exact catalog lookup first so unknown IDs do not silently revert to default laptop
        tpl = resolve_base_template(
            "",
            surface_theme="auto",
            template_id=base_template_id,
            brand_id=brand.brand_id,
        )
        if tpl is None and not explicit_hero_url:
            tpl = resolve_base_template(
                "landing_hero",
                surface_theme="neutral",
                template_id=base_template_id,
                brand_id=brand.brand_id,
            )
    elif enable_hero_visual:
        tpl = resolve_base_template(
            "landing_hero",
            surface_theme="neutral",
            template_id=None,
            brand_id=brand.brand_id,
        )

    if tpl is None or not Path(tpl.image_path).is_file():
        local_explicit = resolve_local_asset_path(explicit_hero_url) if explicit_hero_url else None
        return (
            explicit_hero_url,
            str(local_explicit) if local_explicit is not None else None,
            explicit_hero_url,
            tpl,
        )

    ensure_brand_logo_assets(brand)
    logo_pngs = ensure_brand_logo_pngs(brand)
    body_hex = ctx.dark_surface_hex if tpl.variant_tone == "dark" else brand.visuals.colors.primary
    ink_hex = ctx.on_dark_surface_hex if tpl.variant_tone == "dark" else ctx.on_primary_hex
    logo_path = logo_pngs.get("logo_dark") or logo_pngs.get("logo_light") or logo_pngs.get("logo_mark")

    safe_brand_id = validate_safe_slug(brand.brand_id, "brand_id")
    out_dir = resolve_contained_path(DEFAULT_OUTPUT_DIR, "landing_pages", safe_brand_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_name = f"hero-{tpl.template_id}-{uuid.uuid4().hex[:6]}.png"
    out_path = resolve_contained_path(out_dir, out_name)

    try:
        composed = compose_base_template_preview(
            tpl,
            body_hex=body_hex,
            ink_hex=ink_hex,
            accent_hex=brand.visuals.colors.accent,
            logo_png_path=logo_path,
            out_path=out_path,
            finish_mode="screen_print",
            tagline=copy.hero_headline[:40],
        )
        hero_url = f"/outputs/landing_pages/{safe_brand_id}/{composed.name}"
        return hero_url, str(composed), tpl.image_url, tpl
    except Exception as exc:  # noqa: BLE001
        logger.debug("Landing hero base composite fallback for %s: %s", tpl.template_id, exc)
        return tpl.image_url, tpl.image_path, tpl.image_url, tpl


def _build_landing_draft_payload(
    resp: OmnichannelArtifactResponse,
    copy: LandingPageCopy,
    *,
    hero_visual_url: str | None,
    hero_visual_path: str | None,
    before_preview_url: str | None,
    base_template_id: str | None,
    enable_hero_visual: bool,
) -> dict[str, Any]:
    resp_dict = resp.model_dump(mode="json")
    copy_dict = copy.model_dump(mode="json")
    return {
        **resp_dict,
        "preview_url": resp.html_url,
        "before_preview_url": before_preview_url,
        "base_template_id": base_template_id,
        "base_image_url": before_preview_url,
        "hero_visual_url": hero_visual_url,
        "hero_visual_path": hero_visual_path,
        "enable_hero_visual": enable_hero_visual,
        "headline": copy.hero_headline,
        "hero_headline": copy.hero_headline,
        "hero_subheadline": copy.hero_subheadline,
        "summary": copy.hero_subheadline,
        "primary_cta": copy.primary_cta,
        "cta": copy.primary_cta,
        "pillars": copy_dict["pillars"],
        "use_cases": list(copy.use_case_bullets),
        "slot_copy": copy_dict,
    }


def _reconstruct_landing_copy(
    ctx: BrandDesignContext,
    plan: dict[str, Any],
    params: dict[str, Any],
) -> LandingPageCopy:
    campaign_goal = str(plan.get("campaign_goal") or params.get("campaign_goal") or "").strip()
    focus = str(plan.get("focus") or params.get("focus") or params.get("prompt") or "").strip()
    fallback = _build_landing_fallback(ctx.brand, ctx, campaign_goal, focus)

    raw_copy = plan.get("slot_copy")
    if isinstance(raw_copy, dict):
        try:
            copy = LandingPageCopy.model_validate(raw_copy)
        except Exception:  # noqa: BLE001
            copy = fallback
    else:
        copy = fallback

    edited_hl = str(plan.get("headline") or plan.get("title") or "").strip()
    if edited_hl:
        copy.hero_headline = edited_hl
    if isinstance(plan.get("summary"), str) and plan["summary"].strip():
        copy.hero_subheadline = plan["summary"].strip()
    if isinstance(plan.get("cta"), str) and plan["cta"].strip():
        copy.primary_cta = plan["cta"].strip()

    plan_fb = str(
        plan.get("human_plan_feedback")
        or params.get("human_plan_feedback")
        or params.get("human_feedback")
        or ""
    ).strip()
    if plan_fb:
        copy = revise_landing_page_copy(
            ctx.brand,
            ctx,
            copy,
            [],
            human_feedback=plan_fb,
        )
    return copy


class LandingPagePipelineAdapter(PipelineAdapter):
    """Unified workflow adapter for Markedown's responsive HTML5 Landing Page generator."""

    pipeline_type: PipelineType = "landing_page"
    default_rule_category: Literal["presentation", "visual", "document", "copywriting"] = (
        "copywriting"
    )

    def plan(self, ctx: BrandDesignContext, params: dict[str, Any]) -> dict[str, Any]:
        brand = ctx.brand
        campaign_goal = str(params.get("campaign_goal") or "").strip()
        focus = str(params.get("focus") or params.get("prompt") or "").strip()
        enable_hero = bool(
            params.get("include_hero_visual", params.get("enable_hero_visual", False))
        )
        raw_tid = str(params.get("base_template_id") or "").strip() or None
        raw_img = str(params.get("hero_visual_url") or params.get("base_image_url") or "").strip() or None

        tpl = None
        if raw_tid:
            tpl = resolve_base_template("landing_hero", template_id=raw_tid, brand_id=brand.brand_id)
            if tpl is None:
                tpl = resolve_base_template("", template_id=raw_tid, brand_id=brand.brand_id)
        elif enable_hero:
            tpl = resolve_base_template("landing_hero", brand_id=brand.brand_id)

        system_prompt = (
            "You are a conversion-focused brand copywriter writing structured copy for a responsive landing page. "
            "Obey the brand's tone_of_voice, verified metrics, and banned_phrases strictly. "
            "Keep the hero_headline crisp (<= 11 words) and primary_cta specific and low-friction."
        )
        user_prompt = (
            f"Brand: {brand.identity.name} ({brand.brand_id})\n"
            f"Campaign Goal: {campaign_goal or 'Product overview & qualified demo capture'}\n"
            f"Focus: {focus or brand.identity.tagline or ''}\n"
            f"Mission: {brand.identity.mission or ''}\n"
            f"Target Audience: {brand.identity.target_audience or ''}\n"
            f"Tone: {', '.join(ctx.voice_guardrails['tone_of_voice'])}\n"
            f"Banned Phrases: {', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}\n"
            f"Verified Metrics: {ctx.verified_metrics}\n"
        )
        llm_copy = generate_structured(
            model_name=DESIGNER_MODEL,
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            schema=LandingPageCopy,
            temperature=0.25,
        )
        if isinstance(llm_copy, LandingPageCopy):
            copy = llm_copy
            gen_mode: Literal["gemini_live", "deterministic_fallback"] = "gemini_live"
            model_used = DESIGNER_MODEL
        else:
            copy = _build_landing_fallback(brand, ctx, campaign_goal, focus)
            gen_mode = "deterministic_fallback"
            model_used = "deterministic-brand-context"

        return {
            "title": copy.hero_headline,
            "headline": copy.hero_headline,
            "campaign_goal": campaign_goal,
            "focus": focus,
            "summary": copy.hero_subheadline,
            "cta": copy.primary_cta,
            "sections": [f"{p.title} ({p.metric})" for p in copy.pillars],
            "enable_hero_visual": bool(enable_hero or tpl is not None or raw_img),
            "base_template_id": tpl.template_id if tpl is not None else raw_tid,
            "base_image_url": tpl.image_url if tpl is not None else raw_img,
            "hero_visual_url": raw_img,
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
        copy = _reconstruct_landing_copy(ctx, plan, params)
        campaign_goal = str(plan.get("campaign_goal") or params.get("campaign_goal") or "").strip()
        enable_hero = bool(
            plan.get(
                "enable_hero_visual",
                params.get("include_hero_visual", params.get("enable_hero_visual", False)),
            )
        )
        base_tid = str(params.get("base_template_id") or plan.get("base_template_id") or "").strip() or None
        explicit_url = str(params.get("hero_visual_url") or plan.get("hero_visual_url") or "").strip() or None
        if not base_tid and params.get("base_image_url"):
            explicit_url = str(params["base_image_url"]).strip() or explicit_url

        hero_url, hero_path, before_url, resolved_tpl = _compose_landing_hero_visual(
            ctx,
            copy,
            base_template_id=base_tid,
            explicit_hero_url=explicit_url,
            enable_hero_visual=enable_hero,
        )
        resolved_tid = resolved_tpl.template_id if resolved_tpl is not None else base_tid
        has_hero = bool(enable_hero or hero_url or resolved_tid)

        gen_mode: Literal["gemini_live", "deterministic_fallback"] = (
            "gemini_live" if plan.get("generation_mode") == "gemini_live" else "deterministic_fallback"
        )
        model_used = str(plan.get("model_used") or "deterministic-brand-context")

        resp = render_landing_page_from_copy(
            ctx.brand,
            copy,
            campaign_goal=campaign_goal,
            ctx=ctx,
            generation_mode=gen_mode,
            model_used=model_used,
            enable_hero_visual=has_hero,
            base_template_id=resolved_tid,
            hero_visual_url=hero_url,
            brand_path=_resolve_brand_path_param(params),
            record_memory=False,
        )
        return _build_landing_draft_payload(
            resp,
            copy,
            hero_visual_url=hero_url,
            hero_visual_path=hero_path,
            before_preview_url=before_url,
            base_template_id=resolved_tid,
            enable_hero_visual=has_hero,
        )

    def deterministic_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        params: dict[str, Any],
    ) -> ValidationBundle:
        brand = ctx.brand
        copy = LandingPageCopy.model_validate(draft["slot_copy"])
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
                artifact_label=f"{draft.get('artifact_id', 'landing')}.html",
            )
            design_md_passed = bool(lint_report.passed)
            lint_score = int(lint_report.score)
            sebastian_passed = _verify_sebastian_rules_for_artifact(brand, ctx, html_content)
            for item in lint_report.issues:
                det_issues.append(
                    {
                        "target_id": "landing_page",
                        "gate_source": item.code,
                        "severity": "blocking" if item.severity == "error" else "warning",
                        "issue": item.message,
                        "fix_instruction": item.remediation or "Resolve DESIGN.md compliance defect.",
                    }
                )
        else:
            lint_score = 100
            design_md_passed = True
            sebastian_passed = True

        fw = _verify_generated_artifact(
            brand,
            ctx,
            asset_name=f"{draft.get('artifact_id', 'landing')}.html",
            asset_type="landing_page",
            headlines=[copy.hero_headline, copy.use_case_heading, copy.lead_form_title],
            body_copy=" ".join(
                [copy.hero_subheadline, *(p.description for p in copy.pillars), *copy.use_case_bullets]
            ),
            brand_path=_resolve_brand_path_param(params),
        )
        firewall_passed = bool(fw.get("passed", True)) and not any(
            d.get("gate_source") == "CROSS_BRAND_LEAKAGE" for d in det_issues
        )
        fw_score = int(fw.get("compliance_score", 100))
        if not firewall_passed:
            det_issues.append(
                {
                    "target_id": "hero_headline",
                    "gate_source": "brand_firewall",
                    "severity": "blocking",
                    "issue": (
                        f"Brand Compliance Firewall flagged {fw.get('blocking_count', 1)} violation(s) "
                        f"(score={fw_score}/100)."
                    ),
                    "fix_instruction": "Remove banned phrases, clichés, or off-brand copy from landing page.",
                }
            )

        pixel_audit_passed = True
        hero_path_str = draft.get("hero_visual_path")
        if isinstance(hero_path_str, str) and Path(hero_path_str).is_file():
            px = audit_raster_image_pixels(
                Path(hero_path_str),
                avoid_hexes=list(ctx.avoid_colors),
            )
            if not px.passed or px.avoid_color_hits:
                pixel_audit_passed = False
                lint_score = min(lint_score, int(px.score))
                for px_iss in px.issues:
                    det_issues.append(
                        {
                            "target_id": "hero_visual",
                            "gate_source": "pixel_audit",
                            "severity": "blocking",
                            "issue": px_iss,
                            "fix_instruction": "Re-composite landing hero visual avoiding rejected brand hues.",
                        }
                    )

        if not sebastian_passed:
            det_issues.append(
                {
                    "target_id": "landing_page",
                    "gate_source": "sebastian_rules",
                    "severity": "blocking",
                    "issue": "Landing page HTML violated Sebastian CIEDE2000 color or font rules.",
                    "fix_instruction": "Bind all CSS colors and font stacks strictly to confirmed DTCG tokens.",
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
            pixel_audit_passed=pixel_audit_passed,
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
        copy = LandingPageCopy.model_validate(draft["slot_copy"])
        appeal = evaluate_market_appeal(
            brand=ctx.brand,
            artifact_type="landing_page",
            artifact_id=str(draft.get("artifact_id") or "landing-draft"),
            headline=copy.hero_headline,
            sections=[
                copy.hero_subheadline,
                *(f"{p.title} ({p.metric}): {p.description}" for p in copy.pillars),
                copy.use_case_heading,
                *copy.use_case_bullets,
            ],
            cta=copy.primary_cta,
            target_goal=str(params.get("campaign_goal") or params.get("focus") or copy.hero_headline),
            brand_path=_resolve_brand_path_param(params),
            record_memory=False,
        )

        vision_score: int | None = validation.vision_score
        vision_mode: str | None = validation.vision_mode
        vision_passed: bool | None = validation.vision_passed
        vision_issues: list[dict[str, Any]] = list(validation.vision_issues)

        hero_path_str = draft.get("hero_visual_path")
        if isinstance(hero_path_str, str) and Path(hero_path_str).is_file():
            tpl = (
                resolve_base_template("", template_id=draft.get("base_template_id"), brand_id=ctx.brand.brand_id)
                if draft.get("base_template_id")
                else None
            )
            qa = run_multimodal_base_comparison_qa(
                brand=ctx.brand,
                output_image_path=Path(hero_path_str),
                base_image_path=Path(tpl.image_path) if tpl is not None and Path(tpl.image_path).is_file() else None,
                target_body_hex=ctx.brand.visuals.colors.primary,
                target_ink_hex=ctx.on_primary_hex,
                item_label=f"landing_hero:{tpl.template_id if tpl else 'custom'}",
                finish_mode="screen_print",
                sample_region=tpl.recolorable_region if tpl is not None else None,
            )
            vision_score = int(qa.visual_score)
            vision_mode = qa.mode
            vision_passed = bool(qa.passed)
            vision_issues = [{**iss, "target_id": "hero_visual"} for iss in qa.issues]

        from src.design_tools.figma_eval import evaluate_artifact_figma_eval

        html_path_raw = draft.get("html_path")
        html_content = (
            Path(html_path_raw).read_text(encoding="utf-8")
            if isinstance(html_path_raw, str) and Path(html_path_raw).is_file()
            else None
        )
        figma_report = evaluate_artifact_figma_eval(
            brand=ctx.brand,
            artifact_type="landing_page",
            artifact_id=str(draft.get("artifact_id") or "landing-draft"),
            html_content=html_content,
            enable_live_vlm=False,
        )

        det_blocking = sum(1 for d in validation.deterministic_issues if d.get("severity") == "blocking")
        det_warnings = sum(1 for d in validation.deterministic_issues if d.get("severity") == "warning")
        vis_blocking = sum(1 for vi in vision_issues if vi.get("severity") == "blocking")
        vis_warnings = sum(1 for vi in vision_issues if vi.get("severity") == "warning")

        return validation.model_copy(
            update={
                "vision_score": vision_score,
                "vision_mode": vision_mode,
                "vision_passed": vision_passed,
                "vision_issues": vision_issues,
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
                "blocking_count": det_blocking + vis_blocking,
                "warning_count": det_warnings + vis_warnings,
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
        copy = LandingPageCopy.model_validate(draft["slot_copy"])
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
        is_swap_only = bool(directives) and all(
            d.gate_source == "human_swap_base_image" for d in directives
        )
        revised_copy = (
            copy
            if (is_swap_only and not human_feedback.strip())
            else revise_landing_page_copy(
                ctx.brand,
                ctx,
                copy,
                dir_dicts,
                human_feedback=human_feedback,
            )
        )

        # Support `swap_base_image` seamlessly via updated `params` or `draft`
        base_tid = (
            str(params.get("base_template_id") or draft.get("base_template_id") or "").strip()
            or None
        )
        swapped_url = str(params.get("base_image_url") or "").strip() or None
        existing_hero = draft.get("hero_visual_url")
        enable_hero = bool(
            draft.get("enable_hero_visual")
            or base_tid
            or swapped_url
            or any(d.gate_source == "human_swap_base_image" for d in directives)
        )

        hero_url, hero_path, before_url, resolved_tpl = _compose_landing_hero_visual(
            ctx,
            revised_copy,
            base_template_id=base_tid,
            explicit_hero_url=swapped_url or (existing_hero if not base_tid else None),
            enable_hero_visual=enable_hero,
        )
        resolved_tid = resolved_tpl.template_id if resolved_tpl is not None else base_tid

        resp = render_landing_page_from_copy(
            ctx.brand,
            revised_copy,
            campaign_goal=str(plan.get("campaign_goal") or params.get("campaign_goal") or ""),
            ctx=ctx,
            generation_mode=(
                "gemini_live" if draft.get("generation_mode") == "gemini_live" else "deterministic_fallback"
            ),
            model_used=str(draft.get("model_used") or "deterministic-brand-context"),
            enable_hero_visual=enable_hero,
            base_template_id=resolved_tid,
            hero_visual_url=hero_url,
            brand_path=_resolve_brand_path_param(params),
            record_memory=False,
        )
        return _build_landing_draft_payload(
            resp,
            revised_copy,
            hero_visual_url=hero_url,
            hero_visual_path=hero_path,
            before_preview_url=before_url or swapped_url or draft.get("before_preview_url"),
            base_template_id=resolved_tid,
            enable_hero_visual=enable_hero,
        )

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
                artifact_type="landing_page",
                summary=(
                    f"Published landing page '{draft.get('hero_headline') or draft.get('title', '')}' "
                    f"(score={score_str}, url={preview_url})."
                ),
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Qontext final memory sync skipped for landing_page: %s", exc)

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
        before = draft.get("before_preview_url") or draft.get("base_image_url")
        return (
            str(preview) if isinstance(preview, str) and preview else None,
            str(before) if isinstance(before, str) and before else None,
        )
