"""Tiered Gemini Decision Router & Multimodal Base-Comparison QA (`src/workflows/decision_model.py`).

Implements two core multimodal & reasoning decision gates shared across all Markedown pipelines:
1. `run_multimodal_base_comparison_qa(...)`:
   - ALWAYS runs deterministic Pillow pixel inspection (`audit_raster_image_pixels`) first.
   - When Gemini is configured, sends up to 3 `types.Part.from_bytes` images (base template,
     official brand logo, generated mockup) to `gemini-4-neon` for structured visual fidelity QA.
   - Enforces a non-overridable pixel guardrail so live LLM output can NEVER override hard
     `pixel_audit` failures (missing/corrupt image, blank/flat output, or `avoid_color_hits`).
   - Falls back honestly to `mode="deterministic_pixel_inspector"` grounded strictly in real
     pixel audit measurements and WCAG contrast ratios when offline.

2. `run_gemini_decision_gate(...)`:
   - Routes `ValidationBundle` evidence through `gemini-4-carbon` via `generate_structured` when
     live, with an honest `deterministic_decision_fallback` when offline.
   - Enforces non-overridable deterministic guardrails: hard blocking defects can NEVER be
     `APPROVE` (forced to `AUTO_REVISE` while `revision_count < max_revisions`, else
     `ESCALATE_TO_HUMAN`), and low-confidence verdicts below `escalation_confidence_threshold`
     automatically escalate to human review when `auto_escalate_on_uncertainty=True`.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, Literal

from PIL import Image
from pydantic import BaseModel, Field

from src.agents.gemini_client import (
    MODEL_FALLBACKS,
    generate_structured,
    is_gemini_configured,
)
from src.design_tools.brand_context import (
    best_contrast_text,
    load_multimodal_asset_bytes,
)
from src.design_tools.consistency_tools import contrast_ratio
from src.design_tools.rasterizer import (
    RasterPixelAudit,
    audit_raster_image_pixels,
    rasterize_svg_to_png,
)
from src.models.brand import BrandMaster
from src.multimodal.model_registry import (
    GEMINI_4_CARBON_MODEL,
    GEMINI_4_NEON_MODEL,
)
from src.security import resolve_safe_asset_path
from src.workflows.schemas import (
    DecisionAction,
    HumanFeedbackEntry,
    PipelineDecisionVerdict,
    PipelineType,
    TargetedRepairDirective,
    ValidationBundle,
)

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Strict concrete-typed schemas for Gemini Structured Output (no open dicts)
# ---------------------------------------------------------------------------


class _MerchVisionIssueLLM(BaseModel):
    category: str
    severity: Literal["blocking", "warning"] = "blocking"
    region: str = "print_zone"
    description: str
    fix_instruction: str


class _MerchVisionLLMOutput(BaseModel):
    passed: bool
    visual_score: int = Field(ge=0, le=100)
    base_fidelity_score: int = Field(ge=0, le=100)
    logo_fidelity_score: int = Field(ge=0, le=100)
    color_fidelity_score: int = Field(ge=0, le=100)
    material_realism_score: int = Field(ge=0, le=100)
    summary: str
    issues: list[_MerchVisionIssueLLM] = Field(default_factory=list)
    retry_prompt_addon: str = ""


class _DecisionDirectiveLLM(BaseModel):
    target_id: str
    gate_source: str
    severity: Literal["blocking", "warning"] = "blocking"
    issue: str
    fix_instruction: str
    suggested_model_tier: Literal["standard", "pro"] = "standard"


class _DecisionLLMOutput(BaseModel):
    verdict: DecisionAction
    confidence: float = Field(ge=0.0, le=1.0)
    composite_score: int = Field(ge=0, le=100)
    rationale: str
    escalation_reason: str | None = None
    directives: list[_DecisionDirectiveLLM] = Field(default_factory=list)
    learned_rule_suggestions: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# 1. Multimodal Base-vs-Output Merch Comparison QA (`gemini-4-neon`)
# ---------------------------------------------------------------------------


class MerchVisionComparisonResult(BaseModel):
    """Structured multimodal QA report comparing generated merch output against base template & logo."""

    passed: bool
    visual_score: int = Field(ge=0, le=100)
    model: str
    mode: Literal["gemini_multimodal_live", "deterministic_pixel_inspector"]
    base_fidelity_score: int = Field(ge=0, le=100)
    logo_fidelity_score: int = Field(ge=0, le=100)
    color_fidelity_score: int = Field(ge=0, le=100)
    material_realism_score: int = Field(ge=0, le=100)
    summary: str
    issues: list[dict[str, Any]] = Field(default_factory=list)
    retry_prompt_addon: str = ""
    pixel_audit: dict[str, Any] = Field(default_factory=dict)


def _clamp_score(value: float) -> int:
    return max(0, min(100, round(value)))


def _safe_aspect_ratio(path: Path | None) -> float | None:
    if path is None or not path.is_file():
        return None
    try:
        with Image.open(path) as img:
            w, h = img.size
            if w > 0 and h > 0:
                return w / h
    except (OSError, ValueError):
        return None
    return None


def _run_live_merch_vision_comparison(
    *,
    active_model: str,
    prompt_text: str,
    base_bytes: tuple[bytes, str] | None,
    logo_bytes: tuple[bytes, str] | None,
    output_bytes: tuple[bytes, str] | None,
) -> _MerchVisionLLMOutput | None:
    """Call `google.genai` multimodal Vision with up to 3 image parts (base, logo, generated output)."""
    if not is_gemini_configured() or output_bytes is None:
        return None

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    candidates = MODEL_FALLBACKS.get(active_model, [active_model])

    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore

        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=60000),
        )
        contents: list[Any] = [prompt_text]
        if base_bytes is not None:
            contents.append("IMAGE 1 — BASE PRODUCT TEMPLATE (reference silhouette, angle, lighting):")
            contents.append(types.Part.from_bytes(data=base_bytes[0], mime_type=base_bytes[1]))
        if logo_bytes is not None:
            contents.append("IMAGE 2 — OFFICIAL BRAND LOGO (exact geometry, spelling, proportions):")
            contents.append(types.Part.from_bytes(data=logo_bytes[0], mime_type=logo_bytes[1]))
        contents.append("IMAGE 3 — GENERATED MERCH OUTPUT MOCKUP (artifact under inspection):")
        contents.append(types.Part.from_bytes(data=output_bytes[0], mime_type=output_bytes[1]))

        for candidate in candidates:
            try:
                response = client.models.generate_content(
                    model=candidate,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        response_schema=_MerchVisionLLMOutput,
                        temperature=0.1,
                    ),
                )
                if response and response.text:
                    return _MerchVisionLLMOutput.model_validate_json(response.text)
            except Exception as exc:  # noqa: BLE001
                logger.debug("Live merch comparison vision call failed for %s: %s", candidate, exc)
                continue
    except Exception as exc:  # noqa: BLE001
        logger.debug("google.genai multimodal merch QA unavailable: %s", exc)

    return None


def run_multimodal_base_comparison_qa(
    brand: BrandMaster,
    output_image_path: str | Path,
    *,
    base_image_path: str | Path | None = None,
    logo_image_path: str | Path | None = None,
    target_body_hex: str | None = None,
    target_ink_hex: str | None = None,
    item_label: str = "merch_item",
    finish_mode: str = "screen_print",
    sample_region: tuple[float, float, float, float] | None = None,
    model_override: str | None = None,
) -> MerchVisionComparisonResult:
    """Compare a generated merch mockup against its base product photo and brand logo.

    Always executes `audit_raster_image_pixels(...)` first and enforces hard pixel-level
    failures regardless of whether live Gemini Vision runs.
    """
    active_model = model_override or GEMINI_4_NEON_MODEL
    avoid_colors = list(brand.onboarding.avoid.colors) if brand.onboarding else []

    resolved_output = resolve_safe_asset_path(str(output_image_path))
    raster_target: Path | None = resolved_output
    if resolved_output is not None and resolved_output.suffix.lower() == ".svg":
        raster_target = rasterize_svg_to_png(resolved_output, width=1024)

    if raster_target is None or not raster_target.is_file():
        pixel_audit = RasterPixelAudit(
            image_path=str(output_image_path),
            valid_image=False,
            min_dimension_ok=False,
            non_blank_ok=False,
            passed=False,
            score=0,
            issues=[
                "Output raster image file does not exist or is outside allowed asset directories."
            ],
        )
    else:
        pixel_audit = audit_raster_image_pixels(
            raster_target,
            target_body_hex=target_body_hex,
            avoid_hexes=avoid_colors,
            sample_region=sample_region,
        )

    pixel_audit_dict = pixel_audit.model_dump(mode="json")
    resolved_base = resolve_safe_asset_path(str(base_image_path)) if base_image_path else None
    resolved_logo = resolve_safe_asset_path(str(logo_image_path)) if logo_image_path else None

    # Build deterministic inspection issues & sub-scores grounded strictly in real measurements
    det_issues: list[dict[str, Any]] = []
    retry_clauses: list[str] = []

    if not pixel_audit.valid_image:
        det_issues.append(
            {
                "category": "invalid_or_missing_image",
                "severity": "blocking",
                "region": "full_canvas",
                "description": (
                    pixel_audit.issues[0]
                    if pixel_audit.issues
                    else f"Output image for '{item_label}' is missing or corrupted."
                ),
                "fix_instruction": (
                    f"Re-generate '{item_label}' as a valid high-resolution PNG (>= 512px) "
                    f"using {finish_mode} finish."
                ),
            }
        )
        return MerchVisionComparisonResult(
            passed=False,
            visual_score=0,
            model=active_model,
            mode="deterministic_pixel_inspector",
            base_fidelity_score=0,
            logo_fidelity_score=0,
            color_fidelity_score=0,
            material_realism_score=0,
            summary=(
                f"Merch QA FAILED for '{item_label}' (0/100): output image is missing, "
                "unreadable, or outside allowed asset directories."
            ),
            issues=det_issues,
            retry_prompt_addon=(
                f"Render a valid high-resolution studio PNG for {item_label} "
                f"preserving the base silhouette and brand color {target_body_hex or brand.visuals.colors.primary}."
            ),
            pixel_audit=pixel_audit_dict,
        )

    # Valid raster image: compute grounded deterministic sub-scores
    base_score = 90
    logo_score = 88 if resolved_logo is not None else 82
    color_score = 92
    material_score = 88

    if not pixel_audit.min_dimension_ok:
        base_score -= 35
        logo_score -= 35
        material_score -= 35
        det_issues.append(
            {
                "category": "low_resolution",
                "severity": "blocking",
                "region": "full_canvas",
                "description": (
                    f"Rendered output resolution ({pixel_audit.width}x{pixel_audit.height}) "
                    "falls below studio quality floor."
                ),
                "fix_instruction": "Render at >= 1024px resolution using Nano Banana Pro studio tier.",
            }
        )
        retry_clauses.append("Output crisp 1024px+ studio-resolution photography.")

    if not pixel_audit.non_blank_ok:
        base_score = min(base_score, 20)
        logo_score = min(logo_score, 20)
        material_score = min(material_score, 20)
        color_score = min(color_score, 30)
        det_issues.append(
            {
                "category": "flat_or_blank_render",
                "severity": "blocking",
                "region": "full_canvas",
                "description": (
                    f"Output appears blank or flat (luminance entropy={pixel_audit.entropy:.2f})."
                ),
                "fix_instruction": (
                    "Composite the real product silhouette with visible studio lighting, texture, "
                    "and crisp brand logo placement."
                ),
            }
        )
        retry_clauses.append(
            "Preserve full 3D studio shading, fabric/surface texture, and crisp visible logo."
        )
    elif pixel_audit.entropy < 1.5:
        material_score = min(material_score, 68)
        det_issues.append(
            {
                "category": "low_surface_realism",
                "severity": "warning",
                "region": "product_surface",
                "description": (
                    f"Low luminance variance (entropy={pixel_audit.entropy:.2f}) indicates flat "
                    f"rendering lacking natural {finish_mode} texture."
                ),
                "fix_instruction": (
                    f"Enhance realistic {finish_mode} material highlights, shadows, and surface grain."
                ),
            }
        )
        retry_clauses.append(f"Enhance tactile {finish_mode} surface shading and fabric micro-texture.")
    elif pixel_audit.entropy >= 3.5:
        material_score = min(94, material_score + 4)

    if pixel_audit.avoid_color_hits:
        color_score = min(color_score, 32)
        hits_str = ", ".join(pixel_audit.avoid_color_hits)
        det_issues.append(
            {
                "category": "avoid_color_collision",
                "severity": "blocking",
                "region": "product_body",
                "description": f"Dominant pixels collide with onboarding.avoid colors: {hits_str}.",
                "fix_instruction": (
                    f"Eliminate rejected hues ({hits_str}) and match target body hex "
                    f"{target_body_hex or brand.visuals.colors.primary}."
                ),
            }
        )
        retry_clauses.append(
            f"Strictly avoid rejected colors ({hits_str}); lock body hue to "
            f"{target_body_hex or brand.visuals.colors.primary}."
        )

    if target_body_hex and pixel_audit.body_delta_e_00 is not None:
        de = pixel_audit.body_delta_e_00
        if de <= 8.0:
            color_score = min(color_score, 96)
        elif de <= 18.0:
            color_score = min(color_score, 88)
        elif de <= 32.0:
            color_score = min(color_score, 74)
            det_issues.append(
                {
                    "category": "body_color_drift",
                    "severity": "warning",
                    "region": "product_body",
                    "description": (
                        f"Sampled body color {pixel_audit.sampled_body_hex} deviates from target "
                        f"{target_body_hex} (CIEDE2000 ΔE={de:.1f})."
                    ),
                    "fix_instruction": (
                        f"Shift product body pigment closer to confirmed brand hex {target_body_hex}."
                    ),
                }
            )
            retry_clauses.append(f"Calibrate garment/product body color accurately to {target_body_hex}.")
        else:
            color_score = min(color_score, max(35, round(92 - de)))
            det_issues.append(
                {
                    "category": "body_color_mismatch",
                    "severity": "warning",
                    "region": "product_body",
                    "description": (
                        f"Sampled product body color {pixel_audit.sampled_body_hex} diverges strongly "
                        f"from target {target_body_hex} (CIEDE2000 ΔE={de:.1f})."
                    ),
                    "fix_instruction": (
                        f"Re-dye product body surface to match {target_body_hex} under neutral daylight."
                    ),
                }
            )
            retry_clauses.append(
                f"Match exact body color {target_body_hex} (current sampled {pixel_audit.sampled_body_hex})."
            )

    # Check logo ink vs body surface contrast when both hexes are known
    if target_body_hex and target_ink_hex:
        try:
            cr = contrast_ratio(target_ink_hex, target_body_hex)
        except (ValueError, TypeError):
            cr = 4.5
        if cr < 3.0:
            logo_score = min(logo_score, 42)
            safe_ink = best_contrast_text(target_body_hex, brand, min_ratio=4.5)
            det_issues.append(
                {
                    "category": "low_logo_contrast",
                    "severity": "blocking",
                    "region": "logo_print_zone",
                    "description": (
                        f"Target logo ink {target_ink_hex} on body {target_body_hex} yields only "
                        f"{cr:.2f}:1 contrast (< 3.0:1 visibility minimum)."
                    ),
                    "fix_instruction": f"Switch logo ink polarity to contrast-safe {safe_ink}.",
                }
            )
            retry_clauses.append(f"Render logo in high-contrast {safe_ink} ink on {target_body_hex}.")
        elif cr < 4.5:
            logo_score = min(logo_score, 74)
            safe_ink = best_contrast_text(target_body_hex, brand, min_ratio=4.5)
            det_issues.append(
                {
                    "category": "moderate_logo_contrast",
                    "severity": "warning",
                    "region": "logo_print_zone",
                    "description": (
                        f"Logo ink {target_ink_hex} on body {target_body_hex} has {cr:.2f}:1 contrast "
                        "(below 4.5:1 AA target)."
                    ),
                    "fix_instruction": f"Consider switching logo ink to {safe_ink} for crisp readability.",
                }
            )

    # Check aspect-ratio consistency against base template when provided
    if resolved_base is not None:
        base_ar = _safe_aspect_ratio(resolved_base)
        out_ar = _safe_aspect_ratio(raster_target)
        if base_ar and out_ar:
            rel_diff = abs(out_ar - base_ar) / max(base_ar, 0.01)
            if rel_diff > 0.25:
                base_score = min(base_score, 58)
                det_issues.append(
                    {
                        "category": "aspect_ratio_drift",
                        "severity": "warning",
                        "region": "silhouette",
                        "description": (
                            f"Output aspect ratio ({out_ar:.2f}) deviates from base template ({base_ar:.2f})."
                        ),
                        "fix_instruction": (
                            "Preserve the exact base template framing, camera angle, and aspect ratio."
                        ),
                    }
                )
                retry_clauses.append("Keep exact camera framing and aspect ratio of the base product photo.")

    base_score = _clamp_score(base_score)
    logo_score = _clamp_score(logo_score)
    color_score = _clamp_score(color_score)
    material_score = _clamp_score(material_score)

    det_visual_score = _clamp_score(
        base_score * 0.25 + logo_score * 0.30 + color_score * 0.25 + material_score * 0.20
    )
    hard_pixel_failed = (not pixel_audit.passed) or bool(pixel_audit.avoid_color_hits)
    det_blocking_count = sum(1 for item in det_issues if item.get("severity") == "blocking")
    if hard_pixel_failed:
        det_visual_score = min(det_visual_score, pixel_audit.score, 62)
    det_passed = (not hard_pixel_failed) and det_blocking_count == 0 and det_visual_score >= 75

    # Optional live multimodal comparison on Gemini 4 Neon (up to 3 images)
    if is_gemini_configured():
        base_bytes = load_multimodal_asset_bytes(str(resolved_base)) if resolved_base else None
        logo_bytes = load_multimodal_asset_bytes(str(resolved_logo)) if resolved_logo else None
        output_bytes = load_multimodal_asset_bytes(str(raster_target))

        prompt_text = (
            f"You are the Markedown Multimodal Merch & Packaging QA Inspector powered by {active_model}.\n"
            f"Brand: {brand.identity.name} ({brand.brand_id}) | Item: {item_label} | Finish: {finish_mode}\n"
            f"Target Body Hex: {target_body_hex or brand.visuals.colors.primary}\n"
            f"Target Logo Ink Hex: {target_ink_hex or brand.visuals.colors.text_primary}\n"
            f"Forbidden onboarding.avoid Colors: {', '.join(avoid_colors) or 'None'}\n"
            f"Measured Pillow Pixel Audit: {json.dumps(pixel_audit_dict)}\n\n"
            "Inspect IMAGE 3 (Generated Output) against IMAGE 1 (Base Template, if attached) and IMAGE 2 "
            "(Official Brand Logo, if attached). Score 0-100 on:\n"
            "1. base_fidelity_score: exact silhouette, camera angle, pose, and studio lighting preservation.\n"
            "2. logo_fidelity_score: exact logo spelling, letterforms, mark geometry, zero hallucinated text.\n"
            "3. color_fidelity_score: accurate match to target body/ink hex and zero avoided colors.\n"
            "4. material_realism_score: natural fabric/ceramic/surface draping and authentic finish "
            f"({finish_mode}) with proper print-zone alignment and zero floating stickers or artifacts.\n"
            "Return strict JSON matching the schema with concrete issues and a concise retry_prompt_addon "
            "if any defect is detected."
        )

        live_out = _run_live_merch_vision_comparison(
            active_model=active_model,
            prompt_text=prompt_text,
            base_bytes=base_bytes,
            logo_bytes=logo_bytes,
            output_bytes=output_bytes,
        )
        if live_out is not None:
            merged_issues = [item.model_dump(mode="json") for item in live_out.issues]
            existing_cats = {str(item.get("category", "")).lower() for item in merged_issues}
            for det_issue in det_issues:
                if (
                    det_issue.get("severity") == "blocking"
                    or str(det_issue.get("category", "")).lower() not in existing_cats
                ):
                    merged_issues.append(det_issue)

            live_visual_score = live_out.visual_score
            live_color_score = live_out.color_fidelity_score
            live_passed = live_out.passed
            live_retry = live_out.retry_prompt_addon.strip()
            live_summary = live_out.summary.strip()

            # NON-OVERRIDABLE PIXEL GUARDRAIL: LLM cannot waive hard pixel_audit failures
            if hard_pixel_failed or det_blocking_count > 0:
                live_passed = False
                live_visual_score = min(live_visual_score, pixel_audit.score, 62)
                if pixel_audit.avoid_color_hits:
                    live_color_score = min(live_color_score, 35)
                if retry_clauses:
                    addon_extra = " ".join(retry_clauses)
                    live_retry = f"{live_retry} {addon_extra}".strip() if live_retry else addon_extra
                live_summary = (
                    f"{live_summary} [Pixel guardrail blocked approval: "
                    f"{'; '.join(pixel_audit.issues) or 'deterministic pixel/contrast defect'}]"
                )

            return MerchVisionComparisonResult(
                passed=live_passed,
                visual_score=_clamp_score(live_visual_score),
                model=active_model,
                mode="gemini_multimodal_live",
                base_fidelity_score=_clamp_score(live_out.base_fidelity_score),
                logo_fidelity_score=_clamp_score(live_out.logo_fidelity_score),
                color_fidelity_score=_clamp_score(live_color_score),
                material_realism_score=_clamp_score(live_out.material_realism_score),
                summary=live_summary,
                issues=merged_issues,
                retry_prompt_addon=live_retry,
                pixel_audit=pixel_audit_dict,
            )

    # Honest offline fallback grounded in real Pillow pixel & contrast measurements
    summary = (
        f"Deterministic pixel QA PASSED for '{item_label}' ({det_visual_score}/100, "
        f"{pixel_audit.width}x{pixel_audit.height}, entropy={pixel_audit.entropy:.2f})."
        if det_passed
        else f"Deterministic pixel QA FAILED for '{item_label}' ({det_visual_score}/100, "
        f"{len(det_issues)} issue(s), entropy={pixel_audit.entropy:.2f})."
    )
    return MerchVisionComparisonResult(
        passed=det_passed,
        visual_score=det_visual_score,
        model=active_model,
        mode="deterministic_pixel_inspector",
        base_fidelity_score=base_score,
        logo_fidelity_score=logo_score,
        color_fidelity_score=color_score,
        material_realism_score=material_score,
        summary=summary,
        issues=det_issues,
        retry_prompt_addon=" ".join(retry_clauses),
        pixel_audit=pixel_audit_dict,
    )


# ---------------------------------------------------------------------------
# 2. Tiered Gemini Decision Gate (`gemini-4-carbon` + Non-Overridable Guardrails)
# ---------------------------------------------------------------------------


def _normalize_severity(raw: Any) -> Literal["blocking", "warning"]:
    low = str(raw or "").strip().lower()
    if low in {"blocking", "error", "critical", "blocker", "high"}:
        return "blocking"
    return "warning"


def _synthesize_directives_from_validation(
    *,
    pipeline_type: PipelineType,
    validation: ValidationBundle,
    revision_count: int,
) -> list[TargetedRepairDirective]:
    """Convert deterministic, vision, and market-appeal findings into scoped repair directives."""
    directives: list[TargetedRepairDirective] = []
    seen_keys: set[tuple[str, str, str]] = set()
    visual_pipelines = {"merch_pack", "visual_asset", "brand_svg", "motion_reel"}
    default_tier: Literal["standard", "pro"] = (
        "pro" if revision_count >= 1 or pipeline_type in visual_pipelines else "standard"
    )

    def _add(directive: TargetedRepairDirective) -> None:
        key = (
            directive.target_id.strip().lower(),
            directive.gate_source.strip().lower(),
            directive.issue.strip().lower()[:120],
        )
        if key not in seen_keys:
            seen_keys.add(key)
            directives.append(directive)

    for item in validation.deterministic_issues:
        if not isinstance(item, dict):
            continue
        target_id = str(
            item.get("target_id")
            or item.get("slide_id")
            or item.get("element_id")
            or item.get("item_id")
            or item.get("region")
            or pipeline_type
        )
        gate_source = str(item.get("gate_source") or item.get("code") or "deterministic_gate")
        sev = _normalize_severity(item.get("severity") or "blocking")
        issue_text = str(item.get("issue") or item.get("message") or item.get("description") or "").strip()
        fix_text = str(
            item.get("fix_instruction")
            or item.get("remediation")
            or item.get("fix")
            or f"Resolve deterministic {gate_source} violation strictly per DESIGN.md."
        ).strip()
        if issue_text:
            _add(
                TargetedRepairDirective(
                    target_id=target_id,
                    gate_source=gate_source,
                    severity=sev,
                    issue=issue_text,
                    fix_instruction=fix_text,
                    suggested_model_tier=default_tier,
                )
            )

    for item in validation.vision_issues:
        if not isinstance(item, dict):
            continue
        target_id = str(
            item.get("target_id")
            or item.get("item_id")
            or item.get("slide_id")
            or item.get("region")
            or pipeline_type
        )
        sev = _normalize_severity(item.get("severity") or "blocking")
        issue_text = str(
            item.get("description") or item.get("issue") or item.get("message") or ""
        ).strip()
        fix_text = str(
            item.get("fix_instruction")
            or item.get("remediation")
            or item.get("fix")
            or "Correct visual contrast, logo fidelity, and brand color accuracy."
        ).strip()
        if issue_text:
            _add(
                TargetedRepairDirective(
                    target_id=target_id,
                    gate_source="vision_critic",
                    severity=sev,
                    issue=issue_text,
                    fix_instruction=fix_text,
                    suggested_model_tier="pro" if pipeline_type in visual_pipelines or revision_count >= 1 else "standard",
                )
            )

    for item in validation.market_appeal_rewrites:
        if not isinstance(item, dict):
            continue
        raw_sev = str(item.get("severity") or "improvement").lower()
        is_blocker = raw_sev in {"blocker", "blocking", "error"}
        if not is_blocker and validation.market_appeal_passed is not False:
            continue
        target_id = str(item.get("element_id") or item.get("target_id") or pipeline_type)
        issue_text = str(
            item.get("buyer_objection") or item.get("issue") or "Buyer clarity/proof gap detected."
        ).strip()
        fix_text = str(
            item.get("suggested_rewrite")
            or item.get("fix_instruction")
            or "Sharpen headline specificity, add verified proof metrics, and clarify CTA."
        ).strip()
        _add(
            TargetedRepairDirective(
                target_id=target_id,
                gate_source="market_appeal_critic",
                severity="blocking" if is_blocker else "warning",
                issue=issue_text,
                fix_instruction=fix_text,
                suggested_model_tier="standard",
            )
        )

    for item in validation.figma_eval_directives:
        if not isinstance(item, dict):
            continue
        target_id = str(item.get("target_id") or pipeline_type)
        gate_source = str(item.get("gate_source") or "figma_eval")
        sev = _normalize_severity(item.get("severity") or "warning")
        issue_text = str(item.get("issue") or "").strip()
        fix_text = str(item.get("fix_instruction") or "").strip()
        tier_raw = str(item.get("suggested_model_tier") or "").strip().lower()
        tier: Literal["standard", "pro"] = "pro" if tier_raw == "pro" else default_tier
        if issue_text and fix_text:
            _add(
                TargetedRepairDirective(
                    target_id=target_id,
                    gate_source=gate_source,
                    severity=sev,
                    issue=issue_text,
                    fix_instruction=fix_text,
                    suggested_model_tier=tier,
                )
            )

    # Guarantee explicit blocking directives for any failed hard boolean gate
    gate_fallbacks: list[tuple[bool, str, str, str]] = [
        (
            not validation.design_md_passed,
            "design_md_lint",
            "Artifact failed DESIGN.md compliance checks.",
            "Replace off-brand tokens, banned fonts, or forbidden gradients strictly per DESIGN.md.",
        ),
        (
            not validation.sebastian_rules_passed,
            "sebastian_rules",
            "Artifact violated Sebastian CIEDE2000 color or typography rules.",
            "Replace banned or near-banned tokens with confirmed DTCG brand tokens.",
        ),
        (
            not validation.firewall_passed,
            "brand_firewall",
            "Artifact triggered cross-brand or legal/imprint firewall violations.",
            "Remove foreign brand references, placeholders, or unverified legal claims.",
        ),
        (
            not validation.commercial_math_passed,
            "commercial_math",
            "Commercial document totals, VAT, or line-item arithmetic failed verification.",
            "Recalculate subtotal, VAT, and grand total deterministically so every line balances.",
        ),
        (
            not validation.pixel_audit_passed,
            "pixel_audit",
            "Generated raster failed Pillow pixel integrity, entropy, or avoid-color inspection.",
            "Re-render a crisp high-resolution raster strictly avoiding onboarding.avoid colors.",
        ),
        (
            validation.vision_passed is False,
            "vision_critic",
            "Multimodal vision critique flagged visual quality or brand-fidelity defects.",
            "Repair contrast, logo fidelity, framing, and brand color adherence flagged by Vision QA.",
        ),
        (
            validation.figma_eval_g0_passed is False,
            "figma_eval:G0",
            "Artifact failed FigmaEval prerequisite gate G0 (blank, malformed, broken media, or severe collapse).",
            "Restore valid viewable structure, fix broken media/contrast collapse, and preserve native editable containment.",
        ),
    ]
    existing_sources = {d.gate_source for d in directives if d.severity == "blocking"}
    for failed, source, issue, fix in gate_fallbacks:
        if failed and source not in existing_sources:
            _add(
                TargetedRepairDirective(
                    target_id=pipeline_type,
                    gate_source=source,
                    severity="blocking",
                    issue=issue,
                    fix_instruction=fix,
                    suggested_model_tier="pro" if source in {"pixel_audit", "vision_critic"} else default_tier,
                )
            )

    return directives


def _compute_composite_score(validation: ValidationBundle) -> int:
    """Compute weighted 0-100 composite score across available validation signals."""
    if validation.figma_eval_g0_passed is False:
        return 0

    weighted_sum = validation.deterministic_score * 0.50
    weight_total = 0.50

    if validation.vision_score is not None:
        weighted_sum += validation.vision_score * 0.30
        weight_total += 0.30
    if validation.market_appeal_score is not None:
        weighted_sum += validation.market_appeal_score * 0.20
        weight_total += 0.20
    if validation.figma_eval_score is not None:
        weighted_sum += validation.figma_eval_score * 0.20
        weight_total += 0.20

    score = round(weighted_sum / max(weight_total, 0.01))

    if (
        not validation.firewall_passed
        or not validation.commercial_math_passed
        or not validation.pixel_audit_passed
    ):
        score = min(score, 62)
    if (
        not validation.design_md_passed
        or not validation.sebastian_rules_passed
        or (validation.vision_passed is False)
    ):
        score = min(score, 72)

    score -= min(30, max(0, validation.blocking_count) * 10)
    return _clamp_score(score)


def _suggest_learned_rules(
    brand: BrandMaster,
    pipeline_type: PipelineType,
    validation: ValidationBundle,
) -> list[str]:
    suggestions: list[str] = []
    if not validation.sebastian_rules_passed:
        suggestions.append(
            f"Lock {pipeline_type} palette strictly to confirmed DTCG tokens for {brand.identity.name}."
        )
    if not validation.pixel_audit_passed and brand.onboarding and brand.onboarding.avoid.colors:
        suggestions.append(
            f"Avoid {', '.join(brand.onboarding.avoid.colors[:3])} across {pipeline_type} raster renders."
        )
    if validation.market_appeal_passed is False:
        suggestions.append(
            f"Lead {pipeline_type} headlines with concrete verified metrics and low-friction CTAs."
        )
    if validation.figma_eval_failure_modes:
        modes_str = ", ".join(validation.figma_eval_failure_modes[:3])
        suggestions.append(
            f"Prevent recurring FigmaEval layout defects ({modes_str}) in {pipeline_type} outputs for {brand.identity.name}."
        )
    return suggestions


def run_gemini_decision_gate(
    brand: BrandMaster,
    *,
    pipeline_type: PipelineType,
    validation: ValidationBundle,
    revision_count: int = 0,
    max_revisions: int = 2,
    escalation_confidence_threshold: float = 0.78,
    artifact_summary: str = "",
    human_feedback_history: list[HumanFeedbackEntry] | list[dict[str, Any]] | None = None,
    auto_escalate_on_uncertainty: bool = True,
    model_override: str | None = None,
) -> PipelineDecisionVerdict:
    """Evaluate `ValidationBundle` using Gemini 4 Carbon (with honest offline fallback) and hard guardrails."""
    active_model = model_override or GEMINI_4_CARBON_MODEL
    has_hard_blockers = validation.has_hard_blockers
    det_directives = _synthesize_directives_from_validation(
        pipeline_type=pipeline_type,
        validation=validation,
        revision_count=revision_count,
    )
    det_composite = _compute_composite_score(validation)
    rule_suggestions = _suggest_learned_rules(brand, pipeline_type, validation)

    feedback_items: list[dict[str, Any]] = []
    for entry in human_feedback_history or []:
        if isinstance(entry, HumanFeedbackEntry):
            feedback_items.append(entry.model_dump(mode="json"))
        elif isinstance(entry, dict):
            feedback_items.append(entry)

    # 1. Try live Gemini 4 Carbon structured decision routing
    live_decision: _DecisionLLMOutput | None = None
    if is_gemini_configured():
        system_prompt = (
            f"You are the Markedown Tiered Quality Decision Router powered by {active_model}. "
            f"Evaluate validation evidence for a '{pipeline_type}' artifact built for {brand.identity.name} "
            "and decide whether to APPROVE, AUTO_REVISE, ESCALATE_TO_HUMAN, or REJECT.\n"
            "Strict policy:\n"
            "- NEVER return APPROVE if any hard deterministic, firewall, math, pixel, or vision gate failed.\n"
            "- Prefer AUTO_REVISE with targeted, scoped directives when revision_count < max_revisions.\n"
            "- Return ESCALATE_TO_HUMAN with a clear escalation_reason when revisions are exhausted, "
            "when subjective brand judgment is required, or when confidence is below the threshold.\n"
            "- Return REJECT only for unrecoverable cross-brand/safety violations."
        )
        user_prompt = (
            f"Brand: {brand.identity.name} ({brand.brand_id})\n"
            f"Pipeline: {pipeline_type}\n"
            f"Revision Budget: {revision_count}/{max_revisions}\n"
            f"Escalation Confidence Threshold: {escalation_confidence_threshold:.2f}\n"
            f"Artifact Summary: {artifact_summary or 'N/A'}\n"
            f"Validation Bundle: {validation.model_dump_json()}\n"
            f"Synthesized Deterministic Directives: "
            f"{json.dumps([d.model_dump(mode='json') for d in det_directives])}\n"
            f"Human Feedback History: {json.dumps(feedback_items[-5:])}"
        )
        live_decision = generate_structured(
            model_name=active_model,
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            schema=_DecisionLLMOutput,
            temperature=0.1,
        )

    if live_decision is not None:
        verdict: DecisionAction = live_decision.verdict
        confidence = float(max(0.0, min(1.0, live_decision.confidence)))
        composite_score = _clamp_score(live_decision.composite_score)
        rationale = live_decision.rationale.strip()
        escalation_reason = (live_decision.escalation_reason or "").strip() or None
        merged_directives = [
            TargetedRepairDirective(
                target_id=d.target_id,
                gate_source=d.gate_source,
                severity=d.severity,
                issue=d.issue,
                fix_instruction=d.fix_instruction,
                suggested_model_tier=d.suggested_model_tier,
            )
            for d in live_decision.directives
        ]
        existing_sig = {
            (d.target_id.lower(), d.gate_source.lower(), d.issue.lower()[:80])
            for d in merged_directives
        }
        for det_dir in det_directives:
            sig = (det_dir.target_id.lower(), det_dir.gate_source.lower(), det_dir.issue.lower()[:80])
            if det_dir.severity == "blocking" and sig not in existing_sig:
                merged_directives.append(det_dir)
                existing_sig.add(sig)

        merged_rules = list(
            dict.fromkeys([*live_decision.learned_rule_suggestions, *rule_suggestions])
        )

        # NON-OVERRIDABLE GUARDRAIL 1: Hard blockers can NEVER be APPROVE
        if has_hard_blockers:
            composite_score = min(composite_score, det_composite)
            if verdict == "APPROVE":
                if revision_count < max_revisions:
                    verdict = "AUTO_REVISE"
                    rationale = (
                        f"{rationale} [Guardrail override: hard deterministic/vision blockers "
                        f"prevent APPROVE; routing to targeted AUTO_REVISE ({revision_count + 1}/{max_revisions}).]"
                    )
                else:
                    verdict = "ESCALATE_TO_HUMAN"
                    escalation_reason = (
                        "Non-overridable quality guardrail blocked approval: unresolved deterministic, "
                        f"pixel, or vision blockers remain after {revision_count}/{max_revisions} revisions."
                    )
                    rationale = f"{rationale} [{escalation_reason}]"

        # NON-OVERRIDABLE GUARDRAIL 2: Cannot AUTO_REVISE once revision budget is exhausted
        if verdict == "AUTO_REVISE" and revision_count >= max_revisions:
            verdict = "ESCALATE_TO_HUMAN"
            escalation_reason = (
                escalation_reason
                or f"Revision budget exhausted ({revision_count}/{max_revisions}) with unresolved quality issues."
            )

        # NON-OVERRIDABLE GUARDRAIL 3: Auto-escalate on low confidence
        if (
            auto_escalate_on_uncertainty
            and confidence < escalation_confidence_threshold
            and verdict not in {"ESCALATE_TO_HUMAN", "REJECT"}
        ):
            # If hard blockers exist and retries remain, only escalate if LLM was already uncertain;
            # prompt requires low confidence (< threshold) to force ESCALATE_TO_HUMAN with explicit reason.
            verdict = "ESCALATE_TO_HUMAN"
            escalation_reason = (
                escalation_reason
                or (
                    f"Decision model confidence ({confidence:.2f}) fell below escalation threshold "
                    f"({escalation_confidence_threshold:.2f})."
                )
            )
            rationale = f"{rationale} [Auto-escalated due to low confidence: {escalation_reason}]"

        return PipelineDecisionVerdict(
            verdict=verdict,
            confidence=round(confidence, 3),
            composite_score=composite_score,
            decision_model=active_model,
            evaluation_mode="gemini_live",
            rationale=rationale,
            escalation_reason=escalation_reason,
            directives=merged_directives,
            learned_rule_suggestions=merged_rules,
        )

    # 2. Honest deterministic decision fallback (offline / non-live test runs)
    market_appeal_failed = (
        validation.market_appeal_passed is False
        or (validation.market_appeal_score is not None and validation.market_appeal_score < 70)
    )
    escalation_reason = None

    if has_hard_blockers:
        if revision_count < max_revisions:
            verdict = "AUTO_REVISE"
            confidence = 0.88
            rationale = (
                f"Deterministic gate detected {max(1, validation.blocking_count)} blocking defect(s) "
                f"(composite {det_composite}/100); dispatching targeted repair pass "
                f"{revision_count + 1}/{max_revisions}."
            )
        else:
            verdict = "ESCALATE_TO_HUMAN"
            confidence = 0.64
            escalation_reason = (
                f"Hard validation blockers remain after exhausting {revision_count}/{max_revisions} "
                "automated repair passes."
            )
            rationale = (
                f"Composite score {det_composite}/100 with unresolved hard blockers; "
                "escalating to human review."
            )
    elif market_appeal_failed:
        if revision_count < max_revisions:
            verdict = "AUTO_REVISE"
            confidence = 0.82
            rationale = (
                f"Market appeal critic scored {validation.market_appeal_score}/100 below target; "
                f"running targeted copy/conversion refinement ({revision_count + 1}/{max_revisions})."
            )
        else:
            verdict = "ESCALATE_TO_HUMAN"
            confidence = 0.70
            escalation_reason = (
                f"Market appeal ({validation.market_appeal_score}/100) remained below threshold "
                f"after {revision_count}/{max_revisions} automated revisions."
            )
            rationale = (
                f"Deterministic gates passed, but buyer appeal remains below target ({det_composite}/100); "
                "escalating for human copy review."
            )
    else:
        confidence = min(
            0.96,
            max(0.55, round((det_composite / 100.0) - validation.warning_count * 0.04, 3)),
        )
        if auto_escalate_on_uncertainty and confidence < escalation_confidence_threshold:
            verdict = "ESCALATE_TO_HUMAN"
            escalation_reason = (
                f"Deterministic confidence ({confidence:.2f}) is below escalation threshold "
                f"({escalation_confidence_threshold:.2f}) due to score {det_composite}/100 "
                f"and {validation.warning_count} warning(s)."
            )
            rationale = (
                f"No hard blockers found, but confidence {confidence:.2f} requires human sign-off."
            )
        elif det_composite >= 80:
            verdict = "APPROVE"
            rationale = (
                f"All deterministic, vision, and market-appeal gates passed cleanly "
                f"(composite {det_composite}/100, confidence {confidence:.2f})."
            )
        elif revision_count < max_revisions:
            verdict = "AUTO_REVISE"
            rationale = (
                f"Composite quality score ({det_composite}/100) is below 80/100 release floor; "
                f"triggering refinement pass {revision_count + 1}/{max_revisions}."
            )
        else:
            verdict = "ESCALATE_TO_HUMAN"
            escalation_reason = (
                f"Composite quality score ({det_composite}/100) remains below 80/100 after "
                f"{revision_count}/{max_revisions} revisions."
            )
            rationale = (
                f"Escalating run with composite score {det_composite}/100 for human approval."
            )

    return PipelineDecisionVerdict(
        verdict=verdict,
        confidence=round(confidence, 3),
        composite_score=det_composite,
        decision_model=active_model,
        evaluation_mode="deterministic_decision_fallback",
        rationale=rationale,
        escalation_reason=escalation_reason,
        directives=det_directives,
        learned_rule_suggestions=rule_suggestions,
    )
