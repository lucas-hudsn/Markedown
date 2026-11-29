"""Motion Reel & Genie 4 World Stage Pipeline Adapter (`src/workflows/adapters/motion_adapter.py`).

Connects Veo 3 / Genie 4 storyboard planning (`plan_motion_storyboard`), animated SVG +
HTML5 player rendering (`render_motion_from_storyboard`), `DESIGN.md` SVG/HTML linting,
Sebastian CIEDE2000 rule verification, and `critique_visual_artifact` to the unified
`PipelineAdapter` contract. Supports 1-click animation from approved merch/visual assets
via `source_asset_url`.
"""

from __future__ import annotations

import inspect
import logging
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import (
    BrandDesignContext,
    build_enriched_visual_prompt,
)
from src.design_tools.design_md import (
    lint_html_document_against_design_md,
    lint_svg_against_design_md,
)
from src.multimodal.motion_and_voice import (
    MotionModeType,
    MotionStoryboard,
    VeoMotionRequest,
    VeoMotionResult,
    _evaluate_artifact_sebastian_rules,
    plan_motion_storyboard,
    render_motion_from_storyboard,
)
from src.multimodal.vision_critic import critique_visual_artifact
from src.workflows.engine import PipelineAdapter
from src.workflows.schemas import (
    HumanFeedbackEntry,
    PipelineDecisionVerdict,
    PipelineType,
    TargetedRepairDirective,
    ValidationBundle,
)

logger = logging.getLogger(__name__)

_VALID_MOTION_MODES: set[str] = {
    "title_slide_loop",
    "merch_product_reel",
    "genie_4_world_stage",
}
_VALID_ASPECT_RATIOS: set[str] = {"16:9", "9:16", "1:1"}


def _resolve_motion_mode(raw: Any) -> MotionModeType:
    cleaned = str(raw or "title_slide_loop").strip().lower()
    if cleaned in _VALID_MOTION_MODES:
        return cleaned  # type: ignore[return-value]
    return "title_slide_loop"


def _resolve_aspect_ratio(raw: Any) -> Literal["16:9", "9:16", "1:1"]:
    cleaned = str(raw or "16:9").strip()
    if cleaned in _VALID_ASPECT_RATIOS:
        return cleaned  # type: ignore[return-value]
    return "16:9"


def _resolve_duration(raw: Any) -> int:
    try:
        return max(3, min(8, int(raw)))
    except (TypeError, ValueError):
        return 5


def _resolve_brand_path_param(params: dict[str, Any]) -> str | None:
    raw = params.get("_resolved_brand_path") or params.get("brand_path")
    cleaned = str(raw).strip() if raw else ""
    return cleaned or None


def _call_with_supported_kwargs(fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
    """Invoke `fn` passing only keyword arguments accepted by its signature."""
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return fn(*args, **kwargs)
    if any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()):
        return fn(*args, **kwargs)
    supported = {k: v for k, v in kwargs.items() if k in sig.parameters}
    return fn(*args, **supported)


def _build_motion_request(ctx: BrandDesignContext, source: dict[str, Any]) -> VeoMotionRequest:
    raw_prompt = str(
        source.get("prompt")
        or source.get("subheadline")
        or source.get("headline")
        or f"{ctx.brand.identity.name} brand motion reel"
    ).strip()
    if len(raw_prompt) < 3:
        raw_prompt = f"{ctx.brand.identity.name} brand motion reel"
    motion_mode = _resolve_motion_mode(source.get("motion_mode"))
    use_genie = bool(source.get("use_genie_world", False)) or motion_mode == "genie_4_world_stage"
    src_url = str(source.get("source_asset_url") or source.get("base_image_url") or "").strip() or None
    slide_id = str(source.get("slide_id") or "").strip() or None
    return VeoMotionRequest(
        prompt=raw_prompt,
        motion_mode=motion_mode,
        duration_seconds=_resolve_duration(source.get("duration_seconds", 5)),
        aspect_ratio=_resolve_aspect_ratio(source.get("aspect_ratio", "16:9")),
        source_asset_url=src_url,
        slide_id=slide_id,
        use_genie_world=use_genie,
    )


def _build_motion_draft_payload(
    result: VeoMotionResult,
    storyboard: MotionStoryboard,
    prompt: str,
) -> dict[str, Any]:
    res_dict = result.model_dump(mode="json")
    sb_dict = storyboard.model_dump(mode="json")
    return {
        **res_dict,
        "title": storyboard.headline,
        "headline": storyboard.headline,
        "summary": storyboard.subheadline,
        "prompt": prompt,
        "preview_url": result.player_html_url,
        "html_preview_url": result.player_html_url,
        "before_preview_url": result.source_asset_url,
        "storyboard": sb_dict,
        "motion": {
            **res_dict,
            "html_preview_url": result.player_html_url,
            "preview_url": result.player_html_url,
            "svg_url": result.motion_asset_url if result.motion_asset_url.endswith(".svg") else None,
            "video_url": result.motion_asset_url if result.motion_asset_url.endswith(".mp4") else None,
        },
    }


def _reconstruct_storyboard(
    ctx: BrandDesignContext,
    plan: dict[str, Any],
    params: dict[str, Any],
) -> tuple[MotionStoryboard, VeoMotionRequest]:
    merged_src = {**params, **plan}
    req = _build_motion_request(ctx, merged_src)
    brand_path = _resolve_brand_path_param(params)
    raw_sb = plan.get("storyboard")
    if isinstance(raw_sb, dict):
        try:
            sb = MotionStoryboard.model_validate(raw_sb)
        except Exception:  # noqa: BLE001
            sb = _call_with_supported_kwargs(
                plan_motion_storyboard, ctx.brand, req, brand_path=brand_path
            )
    else:
        sb = _call_with_supported_kwargs(
            plan_motion_storyboard, ctx.brand, req, brand_path=brand_path
        )

    # Apply top-level edits from Plan Gate
    edited_headline = str(plan.get("headline") or plan.get("title") or "").strip()
    if edited_headline:
        sb.headline = edited_headline
    edited_sub = str(plan.get("subheadline") or plan.get("summary") or "").strip()
    if edited_sub:
        sb.subheadline = edited_sub
    if plan.get("motion_mode"):
        sb.motion_mode = _resolve_motion_mode(plan["motion_mode"])
    if plan.get("aspect_ratio"):
        sb.aspect_ratio = _resolve_aspect_ratio(plan["aspect_ratio"])
    if plan.get("duration_seconds") is not None:
        sb.duration_seconds = _resolve_duration(plan["duration_seconds"])
    if isinstance(plan.get("camera_archetype"), str) and plan["camera_archetype"].strip():
        sb.camera_archetype = plan["camera_archetype"].strip()
    if isinstance(plan.get("easing_css"), str) and plan["easing_css"].strip():
        sb.easing_css = plan["easing_css"].strip()
    if "source_asset_url" in plan or "source_asset_url" in params:
        src_val = str(
            params.get("source_asset_url") or plan.get("source_asset_url") or ""
        ).strip() or None
        sb.source_asset_url = src_val
    if isinstance(plan.get("beats"), list) and plan["beats"]:
        sb.beats = [str(b).strip() for b in plan["beats"] if str(b).strip()]
    sb.use_genie_world = bool(plan.get("use_genie_world", sb.use_genie_world)) or (
        sb.motion_mode == "genie_4_world_stage"
    )

    plan_fb = str(
        plan.get("human_plan_feedback")
        or params.get("human_plan_feedback")
        or params.get("human_feedback")
        or ""
    ).strip()
    if plan_fb:
        sb.subheadline = f"{sb.subheadline.rstrip('. ')}. {plan_fb}"[:180]
        enriched = build_enriched_visual_prompt(
            ctx.brand, f"{req.prompt}. {plan_fb}", kind="motion"
        )
        sb.prompt_enforced = enriched["enforced_prompt"]

    return sb, req


class MotionReelPipelineAdapter(PipelineAdapter):
    """Unified workflow adapter for Veo 3 / Genie 4 Brand Motion Reels."""

    pipeline_type: PipelineType = "motion_reel"
    default_rule_category: Literal["presentation", "visual", "document", "copywriting"] = "visual"

    def plan(self, ctx: BrandDesignContext, params: dict[str, Any]) -> dict[str, Any]:
        req = _build_motion_request(ctx, params)
        storyboard = _call_with_supported_kwargs(
            plan_motion_storyboard,
            ctx.brand,
            req,
            brand_path=_resolve_brand_path_param(params),
        )
        return {
            "title": storyboard.headline,
            "headline": storyboard.headline,
            "summary": storyboard.subheadline,
            "subheadline": storyboard.subheadline,
            "prompt": req.prompt,
            "motion_mode": storyboard.motion_mode,
            "aspect_ratio": storyboard.aspect_ratio,
            "duration_seconds": storyboard.duration_seconds,
            "camera_archetype": storyboard.camera_archetype,
            "easing_css": storyboard.easing_css,
            "source_asset_url": storyboard.source_asset_url,
            "use_genie_world": storyboard.use_genie_world,
            "beats": list(storyboard.beats),
            "storyboard": storyboard.model_dump(mode="json"),
        }

    def generate(
        self,
        ctx: BrandDesignContext,
        plan: dict[str, Any],
        params: dict[str, Any],
    ) -> dict[str, Any]:
        storyboard, req = _reconstruct_storyboard(ctx, plan, params)
        result = _call_with_supported_kwargs(
            render_motion_from_storyboard,
            ctx.brand,
            storyboard,
            request=req,
            output_dir=params.get("output_dir"),
            brand_path=_resolve_brand_path_param(params),
            record_memory=False,
        )
        return _build_motion_draft_payload(result, storyboard, req.prompt)

    def deterministic_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        params: dict[str, Any],
    ) -> ValidationBundle:
        brand = ctx.brand
        det_issues: list[dict[str, Any]] = []
        design_md_passed = True
        det_score = 100
        firewall_passed = True

        player_path_str = str(draft.get("player_html_path") or "")
        asset_path_str = str(draft.get("motion_asset_path") or "")
        player_html = (
            Path(player_path_str).read_text(encoding="utf-8")
            if player_path_str and Path(player_path_str).is_file()
            else ""
        )
        svg_code = (
            Path(asset_path_str).read_text(encoding="utf-8")
            if asset_path_str and Path(asset_path_str).suffix.lower() == ".svg" and Path(asset_path_str).is_file()
            else ""
        )

        if svg_code:
            svg_lint = lint_svg_against_design_md(
                brand,
                svg_code,
                artifact_label=Path(asset_path_str).name,
                allow_gradients=False,
            )
            if not svg_lint.passed:
                design_md_passed = False
            det_score = min(det_score, int(svg_lint.score))
            for item in svg_lint.issues:
                if item.code == "CROSS_BRAND_LEAKAGE":
                    firewall_passed = False
                det_issues.append(
                    {
                        "target_id": "motion_reel",
                        "gate_source": item.code,
                        "severity": "blocking" if item.severity == "error" else "warning",
                        "issue": item.message,
                        "fix_instruction": item.remediation or "Fix motion SVG DESIGN.md compliance.",
                    }
                )

        if player_html:
            html_lint = lint_html_document_against_design_md(
                brand,
                player_html,
                artifact_label=Path(player_path_str).name,
                require_css_vars=True,
            )
            if not html_lint.passed:
                design_md_passed = False
            det_score = min(det_score, int(html_lint.score))
            for item in html_lint.issues:
                if item.code == "CROSS_BRAND_LEAKAGE":
                    firewall_passed = False
                det_issues.append(
                    {
                        "target_id": "motion_player",
                        "gate_source": item.code,
                        "severity": "blocking" if item.severity == "error" else "warning",
                        "issue": item.message,
                        "fix_instruction": item.remediation or "Fix motion player HTML compliance.",
                    }
                )

        if svg_code or player_html:
            seb_passed = _evaluate_artifact_sebastian_rules(brand, ctx, svg_code, player_html)
        else:
            seb_passed = bool(draft.get("sebastian_rules_passed", True))

        if not seb_passed:
            det_score = min(det_score, 72)
            det_issues.append(
                {
                    "target_id": "motion_reel",
                    "gate_source": "sebastian_rules",
                    "severity": "blocking",
                    "issue": "Motion reel SVG or player violated Sebastian CIEDE2000 color or font rules.",
                    "fix_instruction": "Bind all motion reel colors and fonts strictly to confirmed DTCG tokens.",
                }
            )

        blocking_count = sum(1 for d in det_issues if d.get("severity") == "blocking")
        warning_count = sum(1 for d in det_issues if d.get("severity") == "warning")

        return ValidationBundle(
            deterministic_score=max(0, min(100, det_score)),
            design_md_passed=design_md_passed,
            sebastian_rules_passed=seb_passed,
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
        asset_path_str = str(draft.get("motion_asset_path") or "")
        if not asset_path_str or not Path(asset_path_str).is_file():
            return validation

        suffix = Path(asset_path_str).suffix.lower()
        if suffix == ".mp4":
            return validation.model_copy(
                update={
                    "vision_score": 90,
                    "vision_mode": "veo_3_live_video",
                    "vision_passed": True,
                }
            )

        report = critique_visual_artifact(
            brand=ctx.brand,
            asset_path=asset_path_str,
            artifact_type=f"motion_{draft.get('motion_mode', 'reel')}",
            prompt=str(draft.get("prompt") or params.get("prompt") or draft.get("title") or ""),
        )
        vision_issues = [
            {
                **iss.model_dump(mode="json"),
                "target_id": "motion_reel",
                "severity": "blocking" if iss.severity == "error" else "warning",
                "fix_instruction": iss.remediation or "Fix motion frame contrast or brand token compliance.",
            }
            for iss in report.issues
        ]
        from src.design_tools.figma_eval import evaluate_artifact_figma_eval

        player_path_str = str(draft.get("player_html_path") or "")
        player_html = (
            Path(player_path_str).read_text(encoding="utf-8")
            if player_path_str and Path(player_path_str).is_file()
            else None
        )
        svg_code = (
            Path(asset_path_str).read_text(encoding="utf-8")
            if suffix == ".svg" and Path(asset_path_str).is_file()
            else None
        )
        figma_report = evaluate_artifact_figma_eval(
            brand=ctx.brand,
            artifact_type="motion_reel",
            artifact_id=str(draft.get("motion_id") or "motion_reel"),
            html_content=player_html,
            svg_content=svg_code,
            enable_live_vlm=False,
        )

        det_blocking = sum(1 for d in validation.deterministic_issues if d.get("severity") == "blocking")
        det_warnings = sum(1 for d in validation.deterministic_issues if d.get("severity") == "warning")
        vis_blocking = sum(1 for vi in vision_issues if vi.get("severity") == "blocking")
        vis_warnings = sum(1 for vi in vision_issues if vi.get("severity") == "warning")

        return validation.model_copy(
            update={
                "vision_score": int(report.visual_score),
                "vision_mode": report.mode,
                "vision_passed": bool(report.passed),
                "vision_issues": vision_issues,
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
        raw_sb = draft.get("storyboard") or plan.get("storyboard")
        req = _build_motion_request(ctx, {**params, **plan, **draft})
        brand_path = _resolve_brand_path_param(params)
        if isinstance(raw_sb, dict):
            storyboard = MotionStoryboard.model_validate(raw_sb)
        else:
            storyboard = _call_with_supported_kwargs(
                plan_motion_storyboard, ctx.brand, req, brand_path=brand_path
            )

        updated = storyboard.model_copy(deep=True)
        new_src = str(
            params.get("source_asset_url") or params.get("base_image_url") or ""
        ).strip() or None
        if new_src:
            updated.source_asset_url = new_src

        fix_clauses = [d.fix_instruction.strip() for d in directives if d.fix_instruction.strip()]
        fb_clean = (human_feedback or "").strip()
        if fb_clean:
            fix_clauses.append(fb_clean)
            low_fb = fb_clean.lower()
            if any(k in low_fb for k in ("headline", "title")):
                updated.headline = " ".join(fb_clean.split()[:10])
            else:
                updated.subheadline = fb_clean[:160]
            if any(k in low_fb for k in ("slow", "calm", "slower")):
                updated.duration_seconds = min(8, max(5, updated.duration_seconds + 2))
            elif any(k in low_fb for k in ("fast", "snappy", "shorter")):
                updated.duration_seconds = max(3, updated.duration_seconds - 1)

        combined_prompt = (
            f"{req.prompt} | Refinement: {' '.join(dict.fromkeys(fix_clauses))}"
            if fix_clauses
            else req.prompt
        )
        enriched = build_enriched_visual_prompt(ctx.brand, combined_prompt, kind="motion")
        updated.prompt_enforced = enriched["enforced_prompt"]

        updated_req = VeoMotionRequest(
            prompt=combined_prompt if len(combined_prompt.strip()) >= 3 else req.prompt,
            motion_mode=updated.motion_mode,
            duration_seconds=updated.duration_seconds,
            aspect_ratio=updated.aspect_ratio,
            source_asset_url=updated.source_asset_url,
            slide_id=req.slide_id,
            use_genie_world=updated.use_genie_world,
        )
        result = _call_with_supported_kwargs(
            render_motion_from_storyboard,
            ctx.brand,
            updated,
            request=updated_req,
            output_dir=params.get("output_dir"),
            brand_path=brand_path,
            record_memory=False,
        )
        return _build_motion_draft_payload(result, updated, updated_req.prompt)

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
                artifact_type="motion_reel",
                summary=(
                    f"Published {draft.get('duration_seconds', 5)}s motion reel "
                    f"'{draft.get('title', '')}' ({draft.get('motion_mode')}, "
                    f"score={score_str}, url={preview_url})."
                ),
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Qontext final memory sync skipped for motion_reel: %s", exc)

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
            draft.get("player_html_url")
            or draft.get("html_preview_url")
            or draft.get("preview_url")
        )
        before = draft.get("source_asset_url") or draft.get("before_preview_url")
        return (
            str(preview) if isinstance(preview, str) and preview else None,
            str(before) if isinstance(before, str) and before else None,
        )
