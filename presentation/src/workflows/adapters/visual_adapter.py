"""Visual Asset & Nano Banana Pipeline Adapter (`src/workflows/adapters/visual_adapter.py`).

Unifies Nano Banana 2.1 / Pro visual editing (`micro_edit_visual`, `composite_brand_logo`),
curated blank studio base templates (`resolve_base_template` + `swap_base_image`),
Pillow pixel auditing (`audit_raster_image_pixels`), `DESIGN.md` + Sebastian CIEDE2000 checks,
and 3-way multimodal base comparison QA (`run_multimodal_base_comparison_qa`) behind
the canonical `PipelineAdapter` interface.
"""

from __future__ import annotations

import inspect
import logging
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from src.assets.base_catalog import BaseTemplateEntry, resolve_base_template
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import (
    BrandDesignContext,
    best_contrast_text,
    build_enriched_visual_prompt,
    pick_dark_surface,
    resolve_local_asset_path,
)
from src.design_tools.design_md import lint_svg_against_design_md
from src.design_tools.rasterizer import audit_raster_image_pixels, rasterize_svg_to_png
from src.generators.merch_studio import _verify_sebastian_rules_for_artifact
from src.multimodal.nano_banana import (
    LOGO_MODES,
    LogoModeType,
    composite_brand_logo,
    micro_edit_visual,
)
from src.multimodal.vision_critic import critique_visual_artifact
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

_RASTER_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
_COMPOSITE_LOGO_MODES: set[str] = {
    "product_emboss",
    "apparel_stitch",
    "ui_header_badge",
    "subtle_watermark",
}


def _resolve_logo_mode(raw: Any) -> LogoModeType:
    cleaned = str(raw or "auto").strip().lower()
    if cleaned in LOGO_MODES:
        return cleaned  # type: ignore[return-value]
    return "auto"


def _resolve_surface_theme(
    raw: Any,
    prompt: str,
    template: BaseTemplateEntry | None,
) -> Literal["dark", "light"]:
    cleaned = str(raw or "auto").strip().lower()
    if cleaned in {"dark", "light"}:
        return cleaned  # type: ignore[return-value]
    if "dark" in prompt.lower():
        return "dark"
    if "light" in prompt.lower():
        return "light"
    if template is not None and template.variant_tone in {"dark", "light"}:
        return template.variant_tone  # type: ignore[return-value]
    return "light"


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


def _lookup_template(brand_id: str, template_id: str | None) -> BaseTemplateEntry | None:
    if not template_id or not template_id.strip():
        return None
    return resolve_base_template("", template_id=template_id.strip(), brand_id=brand_id)


def _execute_visual_generation(
    ctx: BrandDesignContext,
    *,
    prompt: str,
    operation: str,
    logo_mode: LogoModeType,
    surface_theme: Literal["dark", "light"],
    use_pro: bool,
    base_template_id: str | None,
    base_image_url: str | None,
    preserved_elements: list[str] | None,
    brand_path: str | None = None,
) -> dict[str, Any]:
    brand = ctx.brand
    tpl = _lookup_template(brand.brand_id, base_template_id)

    # When `base_image_url` merely mirrors the selected catalog template's own URL, pass `image_url=None`
    # so `edit_visual_asset` resolves the full catalog entry (`print_zone`, `recolorable_region`, `before_image_url`).
    effective_image_url = base_image_url
    if tpl is not None and base_image_url and base_image_url.strip() == tpl.image_url:
        effective_image_url = None

    use_composite = operation == "logo_composite" or (
        operation != "micro_edit" and logo_mode in _COMPOSITE_LOGO_MODES
    )
    if use_composite:
        result = _call_with_supported_kwargs(
            composite_brand_logo,
            brand=brand,
            prompt=prompt,
            logo_mode=logo_mode,
            surface_theme=surface_theme,
            image_url=effective_image_url,
            use_pro=use_pro,
            base_template_id=tpl.template_id if tpl is not None else base_template_id,
            brand_path=brand_path,
            record_memory=False,
        )
        op_used = "logo_composite"
    else:
        result = _call_with_supported_kwargs(
            micro_edit_visual,
            brand=brand,
            instruction=prompt,
            image_url=effective_image_url,
            preserved_elements=preserved_elements,
            logo_mode=logo_mode,
            use_pro=use_pro,
            save_as_visual_rule=False,
            base_template_id=tpl.template_id if tpl is not None else base_template_id,
            brand_path=brand_path,
            record_memory=False,
        )
        op_used = "micro_edit"

    res_dict = result.model_dump(mode="json")
    resolved_before = (
        res_dict.get("before_image_url")
        or (tpl.image_url if tpl is not None else None)
        or base_image_url
    )
    resolved_tid = res_dict.get("base_template_id") or (tpl.template_id if tpl is not None else base_template_id)
    title = f"{brand.identity.name} Visual Asset ({logo_mode.replace('_', ' ')})"

    return {
        **res_dict,
        "title": title,
        "summary": prompt[:240],
        "prompt": prompt,
        "operation": op_used,
        "surface_theme": surface_theme,
        "preview_url": result.asset_url,
        "before_image_url": resolved_before,
        "before_preview_url": resolved_before,
        "base_template_id": resolved_tid,
        "base_image_url": resolved_before,
        "visual": res_dict,
    }


class VisualAssetPipelineAdapter(PipelineAdapter):
    """Unified workflow adapter for Nano Banana visual edits and brand logo compositing."""

    pipeline_type: PipelineType = "visual_asset"
    default_rule_category: Literal["presentation", "visual", "document", "copywriting"] = "visual"

    def plan(self, ctx: BrandDesignContext, params: dict[str, Any]) -> dict[str, Any]:
        brand = ctx.brand
        prompt = str(
            params.get("prompt")
            or params.get("instruction")
            or f"Studio brand showcase visual for {brand.identity.name}"
        ).strip()
        logo_mode = _resolve_logo_mode(params.get("logo_mode"))
        raw_tid = str(params.get("base_template_id") or "").strip() or None
        raw_img = str(params.get("base_image_url") or params.get("image_url") or "").strip() or None
        tpl = _lookup_template(brand.brand_id, raw_tid)

        surface_theme = _resolve_surface_theme(params.get("surface_theme"), prompt, tpl)
        raw_op = str(params.get("operation") or "auto").strip().lower()
        operation = (
            raw_op
            if raw_op in {"micro_edit", "logo_composite"}
            else ("logo_composite" if logo_mode in _COMPOSITE_LOGO_MODES else "micro_edit")
        )
        enriched = build_enriched_visual_prompt(
            brand,
            prompt,
            kind="visual",
            surface_theme=surface_theme,
            logo_mode=logo_mode,
        )
        preserved = (
            [str(el).strip() for el in params["preserved_elements"] if str(el).strip()]
            if isinstance(params.get("preserved_elements"), list)
            else [
                "core product geometry",
                "camera angle & studio lighting",
                "crisp brand logo legibility",
            ]
        )

        return {
            "title": f"{brand.identity.name} Visual Asset ({logo_mode.replace('_', ' ')})",
            "summary": enriched["sanitized_prompt"],
            "prompt": prompt,
            "enforced_prompt": enriched["enforced_prompt"],
            "operation": operation,
            "logo_mode": logo_mode,
            "surface_theme": surface_theme,
            "use_pro": bool(params.get("use_pro", False)),
            "base_template_id": tpl.template_id if tpl is not None else raw_tid,
            "base_image_url": tpl.image_url if tpl is not None else raw_img,
            "preserved_elements": preserved,
        }

    def generate(
        self,
        ctx: BrandDesignContext,
        plan: dict[str, Any],
        params: dict[str, Any],
    ) -> dict[str, Any]:
        base_prompt = str(
            plan.get("prompt")
            or plan.get("summary")
            or params.get("prompt")
            or f"Studio brand visual for {ctx.brand.identity.name}"
        ).strip()
        plan_fb = str(
            plan.get("human_plan_feedback")
            or params.get("human_plan_feedback")
            or params.get("human_feedback")
            or ""
        ).strip()
        prompt = f"{base_prompt}. {plan_fb}" if plan_fb else base_prompt

        logo_mode = _resolve_logo_mode(plan.get("logo_mode") or params.get("logo_mode"))
        base_tid = str(params.get("base_template_id") or plan.get("base_template_id") or "").strip() or None
        base_img = (
            str(
                params.get("base_image_url")
                or params.get("image_url")
                or plan.get("base_image_url")
                or ""
            ).strip()
            or None
        )
        tpl = _lookup_template(ctx.brand.brand_id, base_tid)
        surface_theme = _resolve_surface_theme(
            plan.get("surface_theme") or params.get("surface_theme"),
            prompt,
            tpl,
        )
        operation = str(plan.get("operation") or params.get("operation") or "auto").strip().lower()
        use_pro = bool(plan.get("use_pro", params.get("use_pro", False)))
        preserved = (
            [str(el).strip() for el in plan["preserved_elements"] if str(el).strip()]
            if isinstance(plan.get("preserved_elements"), list)
            else None
        )

        return _execute_visual_generation(
            ctx,
            prompt=prompt,
            operation=operation,
            logo_mode=logo_mode,
            surface_theme=surface_theme,
            use_pro=use_pro,
            base_template_id=base_tid,
            base_image_url=base_img,
            preserved_elements=preserved,
            brand_path=_resolve_brand_path_param(params),
        )

    def deterministic_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        params: dict[str, Any],
    ) -> ValidationBundle:
        brand = ctx.brand
        asset_path_str = str(draft.get("asset_path") or "")
        asset_path = Path(asset_path_str) if asset_path_str else None
        det_issues: list[dict[str, Any]] = []

        design_md_passed = True
        sebastian_passed = bool(draft.get("sebastian_rules_passed", True))
        det_score = 100
        pixel_audit_passed = True
        firewall_passed = True

        if asset_path is None or not asset_path.is_file():
            return ValidationBundle(
                deterministic_score=0,
                design_md_passed=False,
                sebastian_rules_passed=False,
                firewall_passed=True,
                commercial_math_passed=True,
                pixel_audit_passed=False,
                deterministic_issues=[
                    {
                        "target_id": "visual_asset",
                        "gate_source": "missing_asset",
                        "severity": "blocking",
                        "issue": "Generated visual asset file does not exist on disk.",
                        "fix_instruction": "Re-generate visual asset with Nano Banana Pro.",
                    }
                ],
                blocking_count=1,
                warning_count=0,
            )

        suffix = asset_path.suffix.lower()
        raster_target: Path | None = None
        if suffix == ".svg":
            svg_text = asset_path.read_text(encoding="utf-8")
            lint_report = lint_svg_against_design_md(brand, svg_text, artifact_label=asset_path.name)
            design_md_passed = bool(lint_report.passed)
            det_score = int(lint_report.score)
            for item in lint_report.issues:
                if item.code == "CROSS_BRAND_LEAKAGE":
                    firewall_passed = False
                det_issues.append(
                    {
                        "target_id": "visual_asset",
                        "gate_source": item.code,
                        "severity": "blocking" if item.severity == "error" else "warning",
                        "issue": item.message,
                        "fix_instruction": item.remediation or "Fix SVG visual compliance.",
                    }
                )
            sebastian_passed = _verify_sebastian_rules_for_artifact(brand, ctx, svg_text)
            if not sebastian_passed:
                det_score = min(det_score, 72)
                det_issues.append(
                    {
                        "target_id": "visual_asset",
                        "gate_source": "sebastian_rules",
                        "severity": "blocking",
                        "issue": "Visual SVG violated Sebastian CIEDE2000 color or font rules.",
                        "fix_instruction": "Re-render visual asset using confirmed DTCG brand tokens only.",
                    }
                )
            raster_target = rasterize_svg_to_png(asset_path, width=1024)
        elif suffix in _RASTER_EXTS:
            raster_target = asset_path
            existing_lint = draft.get("design_md_lint") or {}
            if existing_lint:
                design_md_passed = bool(existing_lint.get("passed", True))
                det_score = int(existing_lint.get("score", 100))

        if raster_target is not None and raster_target.is_file():
            tpl = _lookup_template(brand.brand_id, draft.get("base_template_id"))
            surface_theme = str(draft.get("surface_theme") or "light")
            target_body = (
                pick_dark_surface(brand) if surface_theme == "dark" else brand.visuals.colors.background
            )
            px = audit_raster_image_pixels(
                raster_target,
                target_body_hex=target_body,
                avoid_hexes=list(ctx.avoid_colors),
                sample_region=tpl.recolorable_region if tpl is not None else None,
            )
            if not px.passed or px.avoid_color_hits:
                pixel_audit_passed = False
                det_score = min(det_score, int(px.score))
                for px_iss in px.issues:
                    det_issues.append(
                        {
                            "target_id": "visual_asset",
                            "gate_source": "pixel_audit",
                            "severity": "blocking",
                            "issue": px_iss,
                            "fix_instruction": (
                                "Re-generate with Nano Banana Pro avoiding rejected brand colors "
                                "and preserving high-resolution studio contrast."
                            ),
                        }
                    )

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
        brand = ctx.brand
        asset_path_str = str(draft.get("asset_path") or "")
        if not asset_path_str or not Path(asset_path_str).is_file():
            return validation

        tpl = _lookup_template(brand.brand_id, draft.get("base_template_id"))
        base_path: Path | None = (
            Path(tpl.image_path)
            if tpl is not None and Path(tpl.image_path).is_file()
            else resolve_local_asset_path(draft.get("before_image_url"))
        )
        logo_path = resolve_local_asset_path(draft.get("logo_asset_used"))

        vision_issues: list[dict[str, Any]] = []
        if base_path is not None or Path(asset_path_str).suffix.lower() in _RASTER_EXTS:
            surface_theme = str(draft.get("surface_theme") or "light")
            target_body = (
                pick_dark_surface(brand) if surface_theme == "dark" else brand.visuals.colors.background
            )
            target_ink = best_contrast_text(target_body, brand, min_ratio=4.5)
            qa = run_multimodal_base_comparison_qa(
                brand=brand,
                output_image_path=asset_path_str,
                base_image_path=base_path,
                logo_image_path=logo_path if draft.get("logo_mode") != "none" else None,
                target_body_hex=target_body,
                target_ink_hex=target_ink,
                item_label=str(draft.get("title") or draft.get("asset_id") or "visual_asset"),
                finish_mode=str(draft.get("logo_mode") or "auto"),
                sample_region=tpl.recolorable_region if tpl is not None else None,
            )
            vision_score = int(qa.visual_score)
            vision_mode = qa.mode
            vision_passed = bool(qa.passed)
            vision_issues = [{**iss, "target_id": "visual_asset"} for iss in qa.issues]
        else:
            report = critique_visual_artifact(
                brand=brand,
                asset_path=asset_path_str,
                artifact_type="visual_asset",
                prompt=str(draft.get("prompt") or params.get("prompt") or ""),
            )
            vision_score = int(report.visual_score)
            vision_mode = report.mode
            vision_passed = bool(report.passed)
            vision_issues = [
                {
                    **iss.model_dump(mode="json"),
                    "target_id": "visual_asset",
                    "severity": "blocking" if iss.severity == "error" else "warning",
                    "fix_instruction": iss.remediation or "Refine visual asset per DESIGN.md.",
                }
                for iss in report.issues
            ]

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
        orig_prompt = str(
            draft.get("prompt") or plan.get("prompt") or params.get("prompt") or ctx.brand.identity.name
        ).strip()
        fix_clauses = [
            d.fix_instruction.strip()
            for d in directives
            if d.fix_instruction.strip() and d.gate_source != "human_swap_base_image"
        ]
        if human_feedback.strip():
            fix_clauses.append(human_feedback.strip())

        refined_prompt = (
            f"{orig_prompt} | Targeted refinement: {' '.join(dict.fromkeys(fix_clauses))}"
            if fix_clauses
            else orig_prompt
        )

        # Forward any swapped base template or base image URL seamlessly
        swapped_tid = (
            str(params.get("base_template_id") or draft.get("base_template_id") or "").strip()
            or None
        )
        swapped_img = (
            str(
                params.get("base_image_url")
                or draft.get("before_image_url")
                or draft.get("base_image_url")
                or ""
            ).strip()
            or None
        )
        tpl = _lookup_template(ctx.brand.brand_id, swapped_tid)
        # If template was explicitly swapped, prefer its canonical image URL over stale previous before_image_url
        if tpl is not None and params.get("base_template_id"):
            swapped_img = tpl.image_url

        logo_mode = _resolve_logo_mode(draft.get("logo_mode") or plan.get("logo_mode"))
        surface_theme = _resolve_surface_theme(
            "dark"
            if "dark" in (human_feedback or "").lower()
            else ("light" if "light" in (human_feedback or "").lower() else draft.get("surface_theme")),
            refined_prompt,
            tpl,
        )
        operation = str(draft.get("operation") or plan.get("operation") or "auto")
        preserved = (
            list(draft["preserved_elements"])
            if isinstance(draft.get("preserved_elements"), list)
            else (list(plan["preserved_elements"]) if isinstance(plan.get("preserved_elements"), list) else None)
        )

        return _execute_visual_generation(
            ctx,
            prompt=refined_prompt,
            operation=operation,
            logo_mode=logo_mode,
            surface_theme=surface_theme,
            use_pro=True,  # Always escalate to Nano Banana Pro on targeted repair!
            base_template_id=swapped_tid,
            base_image_url=swapped_img,
            preserved_elements=preserved,
            brand_path=_resolve_brand_path_param(params),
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
                artifact_type="visual_asset",
                summary=(
                    f"Published Nano Banana visual asset '{draft.get('title', '')}' "
                    f"(logo_mode={draft.get('logo_mode')}, score={score_str}, url={preview_url})."
                ),
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Qontext final memory sync skipped for visual_asset: %s", exc)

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
        preview = draft.get("asset_url") or draft.get("preview_url")
        before = (
            draft.get("before_image_url")
            or draft.get("before_preview_url")
            or draft.get("base_image_url")
        )
        return (
            str(preview) if isinstance(preview, str) and preview else None,
            str(before) if isinstance(before, str) and before else None,
        )
