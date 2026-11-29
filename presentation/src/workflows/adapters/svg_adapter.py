"""Brand SVG Studio Pipeline Adapter (`src/workflows/adapters/svg_adapter.py`).

Connects Markedown's Neon SVG Studio (`svg_studio.py`: `plan_branded_svg_scene`,
`refine_svg_scene_plan`, `render_branded_svg_from_plan`), `DESIGN.md` SVG linting,
Sebastian CIEDE2000 rule checking, Pillow pixel inspection on rasterized PNG previews,
and `critique_visual_artifact` to the unified `PipelineAdapter` engine.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import BrandDesignContext
from src.design_tools.design_md import lint_svg_against_design_md
from src.design_tools.rasterizer import audit_raster_image_pixels
from src.generators.svg_studio import (
    DEFAULT_SVG_PLANNER_MODEL,
    GeneratedSvgAsset,
    SvgCategory,
    SvgScenePlan,
    _evaluate_svg_sebastian_rules,
    plan_branded_svg_scene,
    refine_svg_scene_plan,
    render_branded_svg_from_plan,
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

_VALID_CATEGORIES: set[str] = {
    "auto",
    "editorial_illustration",
    "technical_blueprint",
    "system_architecture",
    "data_infographic",
    "social_card",
    "logo_lockup",
}
_CONCRETE_CATEGORIES: set[str] = _VALID_CATEGORIES - {"auto"}


def _resolve_svg_category(raw: Any) -> SvgCategory:
    cleaned = str(raw or "auto").strip().lower()
    if cleaned in _VALID_CATEGORIES:
        return cleaned  # type: ignore[return-value]
    return "auto"


def _resolve_surface_theme(raw: Any) -> Literal["auto", "light", "dark"]:
    cleaned = str(raw or "auto").strip().lower()
    if cleaned in {"light", "dark"}:
        return cleaned  # type: ignore[return-value]
    return "auto"


def _resolve_brand_path_param(params: dict[str, Any]) -> str | None:
    raw = params.get("_resolved_brand_path") or params.get("brand_path")
    cleaned = str(raw).strip() if raw else ""
    return cleaned or None


def _build_svg_draft_payload(asset: GeneratedSvgAsset, prompt: str) -> dict[str, Any]:
    asset_dict = asset.model_dump(mode="json")
    scene = asset.scene_plan or {}
    return {
        **asset_dict,
        "prompt": prompt,
        "summary": str(scene.get("subtitle") or asset.title),
        "preview_url": asset.svg_url,
        "before_preview_url": None,
        "svg": asset_dict,
    }


def _reconstruct_scene_plan(
    ctx: BrandDesignContext,
    plan: dict[str, Any],
    params: dict[str, Any],
) -> tuple[SvgScenePlan, str, str, str]:
    prompt = str(
        plan.get("prompt")
        or params.get("prompt")
        or f"{ctx.brand.identity.name} brand architectural illustration"
    ).strip()
    raw_scene = plan.get("scene_plan")
    model_used = str(plan.get("model_used") or DEFAULT_SVG_PLANNER_MODEL)
    mode = str(plan.get("mode") or "deterministic_studio_svg")

    if isinstance(raw_scene, dict):
        try:
            scene = SvgScenePlan.model_validate(raw_scene)
        except Exception:  # noqa: BLE001
            scene, model_used, mode = plan_branded_svg_scene(
                ctx.brand,
                prompt,
                category=_resolve_svg_category(plan.get("category") or params.get("category")),
                surface_theme=_resolve_surface_theme(
                    plan.get("surface_theme") or params.get("surface_theme")
                ),
                brand_path=_resolve_brand_path_param(params),
                ctx=ctx,
            )
    else:
        scene, model_used, mode = plan_branded_svg_scene(
            ctx.brand,
            prompt,
            category=_resolve_svg_category(plan.get("category") or params.get("category")),
            surface_theme=_resolve_surface_theme(
                plan.get("surface_theme") or params.get("surface_theme")
            ),
            brand_path=_resolve_brand_path_param(params),
            ctx=ctx,
        )

    # Apply top-level edits made in Plan Gate
    if isinstance(plan.get("title"), str) and plan["title"].strip():
        scene.title = plan["title"].strip()
    if isinstance(plan.get("summary"), str) and plan["summary"].strip():
        scene.subtitle = plan["summary"].strip()
    if isinstance(plan.get("kicker"), str) and plan["kicker"].strip():
        scene.kicker = plan["kicker"].strip()
    if isinstance(plan.get("accent_metric"), str) and plan["accent_metric"].strip():
        scene.accent_metric = plan["accent_metric"].strip()
    if isinstance(plan.get("callout_label"), str) and plan["callout_label"].strip():
        scene.callout_label = plan["callout_label"].strip()
    if isinstance(plan.get("visual_motif"), str) and plan["visual_motif"].strip():
        scene.visual_motif = plan["visual_motif"].strip()

    raw_cat = str(plan.get("category") or "").strip().lower()
    if raw_cat in _CONCRETE_CATEGORIES:
        scene.category = raw_cat  # type: ignore[assignment]
    raw_theme = str(plan.get("surface_theme") or "").strip().lower()
    if raw_theme in {"light", "dark"}:
        scene.surface_theme = raw_theme  # type: ignore[assignment]
    if isinstance(plan.get("nodes"), list) and len(plan["nodes"]) >= 3:
        clean_nodes = [
            {
                "label": str(n.get("label") or ""),
                "metric": str(n.get("metric") or ""),
                "detail": str(n.get("detail") or ""),
            }
            for n in plan["nodes"]
            if isinstance(n, dict)
        ]
        if len(clean_nodes) >= 3:
            scene.nodes = clean_nodes

    plan_fb = str(
        plan.get("human_plan_feedback")
        or params.get("human_plan_feedback")
        or params.get("human_feedback")
        or ""
    ).strip()
    if plan_fb:
        scene = refine_svg_scene_plan(ctx.brand, ctx, scene, [], human_feedback=plan_fb)

    return scene, prompt, model_used, mode


class BrandSvgPipelineAdapter(PipelineAdapter):
    """Unified workflow adapter for Markedown's Neon SVG Studio."""

    pipeline_type: PipelineType = "brand_svg"
    default_rule_category: Literal["presentation", "visual", "document", "copywriting"] = "visual"

    def plan(self, ctx: BrandDesignContext, params: dict[str, Any]) -> dict[str, Any]:
        prompt = str(
            params.get("prompt")
            or f"{ctx.brand.identity.name} brand editorial vector illustration"
        ).strip()
        category = _resolve_svg_category(params.get("category"))
        aspect_ratio = str(params.get("aspect_ratio") or "16:10").strip() or "16:10"
        surface_theme = _resolve_surface_theme(params.get("surface_theme"))

        scene_plan, model_used, mode = plan_branded_svg_scene(
            brand=ctx.brand,
            prompt=prompt,
            category=category,
            surface_theme=surface_theme,
            brand_path=_resolve_brand_path_param(params),
            ctx=ctx,
        )
        return {
            "title": scene_plan.title,
            "summary": scene_plan.subtitle,
            "prompt": prompt,
            "category": scene_plan.category,
            "aspect_ratio": aspect_ratio,
            "surface_theme": scene_plan.surface_theme,
            "kicker": scene_plan.kicker,
            "accent_metric": scene_plan.accent_metric,
            "callout_label": scene_plan.callout_label,
            "visual_motif": scene_plan.visual_motif,
            "nodes": list(scene_plan.nodes),
            "scene_plan": scene_plan.model_dump(mode="json"),
            "model_used": model_used,
            "mode": mode,
        }

    def generate(
        self,
        ctx: BrandDesignContext,
        plan: dict[str, Any],
        params: dict[str, Any],
    ) -> dict[str, Any]:
        scene, prompt, model_used, mode = _reconstruct_scene_plan(ctx, plan, params)
        aspect_ratio = str(plan.get("aspect_ratio") or params.get("aspect_ratio") or "16:10").strip()
        asset = render_branded_svg_from_plan(
            brand=ctx.brand,
            plan=scene,
            prompt=prompt,
            aspect_ratio=aspect_ratio,
            output_dir=params.get("output_dir"),
            model_used=model_used,
            mode=mode,
            brand_path=_resolve_brand_path_param(params),
            ctx=ctx,
            record_memory=False,
        )
        return _build_svg_draft_payload(asset, prompt)

    def deterministic_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        params: dict[str, Any],
    ) -> ValidationBundle:
        brand = ctx.brand
        svg_markup = str(draft.get("svg_markup") or "")
        if not svg_markup and isinstance(draft.get("svg_path"), str) and Path(draft["svg_path"]).is_file():
            svg_markup = Path(draft["svg_path"]).read_text(encoding="utf-8")

        det_issues: list[dict[str, Any]] = []
        lint_report = lint_svg_against_design_md(
            brand,
            svg_markup,
            artifact_label=f"{draft.get('asset_id', 'brand_svg')}.svg",
        )
        design_md_passed = bool(lint_report.passed)
        det_score = int(lint_report.score)
        for item in lint_report.issues:
            det_issues.append(
                {
                    "target_id": "brand_svg",
                    "gate_source": item.code,
                    "severity": "blocking" if item.severity == "error" else "warning",
                    "issue": item.message,
                    "fix_instruction": item.remediation or "Resolve SVG DESIGN.md violation.",
                }
            )

        seb_passed, seb_findings = _evaluate_svg_sebastian_rules(brand, ctx, svg_markup)
        if not seb_passed:
            det_score = min(det_score, 72)
            for finding in seb_findings:
                if not finding.get("passed", True):
                    det_issues.append(
                        {
                            "target_id": "brand_svg",
                            "gate_source": f"sebastian:{finding.get('rule_id', 'rule')}",
                            "severity": (
                                "blocking" if finding.get("severity") == "blocking" else "warning"
                            ),
                            "issue": str(finding.get("message") or "Sebastian rule failed on SVG."),
                            "fix_instruction": "Replace off-token hex or font inside SVG with confirmed DTCG tokens.",
                        }
                    )

        pixel_audit_passed = True
        raster_path_str = draft.get("raster_preview_path")
        if isinstance(raster_path_str, str) and Path(raster_path_str).is_file():
            px = audit_raster_image_pixels(
                Path(raster_path_str),
                avoid_hexes=list(ctx.avoid_colors),
            )
            if not px.passed or px.avoid_color_hits:
                pixel_audit_passed = False
                det_score = min(det_score, int(px.score))
                for px_iss in px.issues:
                    det_issues.append(
                        {
                            "target_id": "brand_svg",
                            "gate_source": "pixel_audit",
                            "severity": "blocking",
                            "issue": px_iss,
                            "fix_instruction": "Adjust SVG surface palette to eliminate avoided colors or blank output.",
                        }
                    )

        firewall_passed = not any(
            d.get("gate_source") == "CROSS_BRAND_LEAKAGE" for d in det_issues
        )
        blocking_count = sum(1 for d in det_issues if d.get("severity") == "blocking")
        warning_count = sum(1 for d in det_issues if d.get("severity") == "warning")

        return ValidationBundle(
            deterministic_score=max(0, min(100, det_score)),
            design_md_passed=design_md_passed,
            sebastian_rules_passed=seb_passed,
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
        svg_path = str(draft.get("svg_path") or "")
        if not svg_path or not Path(svg_path).is_file():
            return validation

        report = critique_visual_artifact(
            brand=ctx.brand,
            asset_path=svg_path,
            artifact_type=f"svg_{draft.get('category', 'visual')}",
            prompt=str(draft.get("prompt") or params.get("prompt") or draft.get("title") or ""),
        )
        vision_issues = [
            {
                **iss.model_dump(mode="json"),
                "target_id": "brand_svg",
                "severity": "blocking" if iss.severity == "error" else "warning",
                "fix_instruction": iss.remediation or "Fix visual defect in SVG scene.",
            }
            for iss in report.issues
        ]
        from src.design_tools.figma_eval import evaluate_artifact_figma_eval

        svg_markup = str(draft.get("svg_markup") or "")
        if not svg_markup:
            svg_markup = Path(svg_path).read_text(encoding="utf-8")
        figma_report = evaluate_artifact_figma_eval(
            brand=ctx.brand,
            artifact_type="brand_svg",
            artifact_id=str(draft.get("asset_id") or "brand_svg"),
            svg_content=svg_markup,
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
        raw_scene = draft.get("scene_plan") or plan.get("scene_plan")
        prompt = str(draft.get("prompt") or plan.get("prompt") or params.get("prompt") or "").strip()
        if isinstance(raw_scene, dict):
            scene = SvgScenePlan.model_validate(raw_scene)
        else:
            scene, _, _ = plan_branded_svg_scene(
                ctx.brand,
                prompt or ctx.brand.identity.name,
                brand_path=_resolve_brand_path_param(params),
                ctx=ctx,
            )

        dir_dicts = [
            {
                "field": d.target_id,
                "target": d.target_id,
                "gate_source": d.gate_source,
                "description": d.issue,
                "instruction": d.fix_instruction,
                "remediation": d.fix_instruction,
            }
            for d in directives
        ]
        refined_scene = refine_svg_scene_plan(
            brand=ctx.brand,
            ctx=ctx,
            plan=scene,
            directives=dir_dicts,
            human_feedback=human_feedback,
        )
        aspect_ratio = str(
            draft.get("aspect_ratio") or plan.get("aspect_ratio") or params.get("aspect_ratio") or "16:10"
        )
        asset = render_branded_svg_from_plan(
            brand=ctx.brand,
            plan=refined_scene,
            prompt=prompt,
            aspect_ratio=aspect_ratio,
            output_dir=params.get("output_dir"),
            model_used=str(draft.get("model_used") or DEFAULT_SVG_PLANNER_MODEL),
            mode=str(draft.get("mode") or "deterministic_studio_svg"),
            brand_path=_resolve_brand_path_param(params),
            ctx=ctx,
            record_memory=False,
        )
        return _build_svg_draft_payload(asset, prompt)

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
                artifact_type=f"svg_{draft.get('category', 'visual')}",
                summary=(
                    f"Published Brand SVG '{draft.get('title', '')}' "
                    f"(category={draft.get('category')}, score={score_str}, url={preview_url})."
                ),
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Qontext final memory sync skipped for brand_svg: %s", exc)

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
        preview = draft.get("svg_url") or draft.get("preview_url")
        before = draft.get("before_preview_url")
        return (
            str(preview) if isinstance(preview, str) and preview else None,
            str(before) if isinstance(before, str) and before else None,
        )
