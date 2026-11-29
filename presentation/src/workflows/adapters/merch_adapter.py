"""Merch & Packaging Pack Pipeline Adapter (`src/workflows/adapters/merch_adapter.py`).

Unifies `merch_studio.py` (`recommend_merch_lineup`, `generate_merch_lookbook`,
`refine_single_merch_item`), `base_catalog.py` (`resolve_base_template`),
Pillow pixel auditing (`audit_raster_image_pixels`), and 3-way multimodal base-comparison QA
(`run_multimodal_base_comparison_qa`) behind the canonical `PipelineAdapter` interface.
"""

from __future__ import annotations

import inspect
import logging
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from src.assets.base_catalog import (
    BaseTemplateEntry,
    list_base_templates,
    resolve_base_template,
)
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import BrandDesignContext, resolve_local_asset_path
from src.design_tools.design_md import (
    lint_html_document_against_design_md,
    lint_svg_against_design_md,
)
from src.design_tools.rasterizer import audit_raster_image_pixels
from src.generators.merch_studio import (
    ALL_MERCH_ITEM_TYPES,
    MerchItemType,
    MerchLookbookResult,
    _verify_sebastian_rules_for_artifact,
    generate_merch_lookbook,
    recommend_merch_lineup,
    refine_single_merch_item,
)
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

_ITEM_KEYWORD_MAP: tuple[tuple[tuple[str, ...], MerchItemType], ...] = (
    (("hoodie", "shirt", "t-shirt", "crewneck", "jacket", "apparel", "sweatshirt"), "apparel"),
    (("tote", "canvas bag", "bag", "carryall"), "tote_bag"),
    (("tumbler", "mug", "cup", "bottle", "drinkware", "flask"), "drinkware"),
    (("notebook", "journal", "stationery", "folio", "diary"), "notebook_stationery"),
    (("box", "mailer", "packaging", "carton"), "packaging_box"),
    (("signage", "backdrop", "booth", "banner", "display", "totem"), "event_signage"),
    (("sticker", "lanyard", "badge", "pass", "decal"), "sticker_lanyard"),
)

_RASTER_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
_VALID_MERCH_ITEM_TYPE_SET: frozenset[str] = frozenset(ALL_MERCH_ITEM_TYPES)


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


def _validate_merch_base_template(
    template_id: str | None,
    *,
    brand_id: str,
) -> tuple[BaseTemplateEntry | None, str | None, BaseTemplateEntry | None]:
    """Validate that `template_id` resolves to a merch item silhouette (never `landing_hero`/`slide_visual`).

    Returns `(valid_template, compatibility_note, rejected_template)`.
    """
    cleaned = (template_id or "").strip()
    if not cleaned:
        return None, None, None
    tpl = resolve_base_template("", template_id=cleaned, brand_id=brand_id)
    if tpl is None:
        return None, None, None
    if tpl.item_type not in _VALID_MERCH_ITEM_TYPE_SET:
        note = (
            f"Ignored incompatible base template '{tpl.template_id}' "
            f"(item_type='{tpl.item_type}' is not a valid merch item type; "
            f"allowed: {', '.join(ALL_MERCH_ITEM_TYPES)}). "
            "Fell back to a compatible merch base template."
        )
        logger.warning(note)
        return None, note, tpl
    return tpl, None, None


def _check_incompatible_base_image_url(
    image_url: str | None,
    *,
    brand_id: str,
) -> str | None:
    """Return a compatibility note if `image_url` maps to a non-merch catalog template."""
    cleaned = (image_url or "").strip()
    if not cleaned:
        return None
    for entry in list_base_templates(brand_id=brand_id):
        if entry.image_url == cleaned and entry.item_type not in _VALID_MERCH_ITEM_TYPE_SET:
            note = (
                f"Ignored incompatible base image '{cleaned}' "
                f"(belongs to non-merch template '{entry.template_id}' of item_type='{entry.item_type}'). "
                "Fell back to a compatible merch base template."
            )
            logger.warning(note)
            return note
    return None


def _normalize_item_types(raw_types: Any) -> list[MerchItemType] | None:
    if not isinstance(raw_types, list):
        return None
    out: list[MerchItemType] = []
    for raw in raw_types:
        cleaned = str(raw or "").strip()
        if cleaned == "matte_notebook":
            cleaned = "notebook_stationery"
        if cleaned in ALL_MERCH_ITEM_TYPES and cleaned not in out:
            out.append(cleaned)  # type: ignore[arg-type]
    return out or None


def _first_item_urls(items: list[dict[str, Any]]) -> tuple[str | None, str | None]:
    """Return `(before_template_url, hero_mockup_url)` extracted from lookbook items."""
    before_url: str | None = None
    hero_url: str | None = None
    for item in items:
        if not isinstance(item, dict):
            continue
        if before_url is None:
            cand_before = item.get("base_template_url")
            if isinstance(cand_before, str) and cand_before:
                before_url = cand_before
        if hero_url is None:
            for key in ("base_composite_preview_url", "asset_url"):
                cand = item.get(key)
                if isinstance(cand, str) and cand:
                    hero_url = cand
                    break
        if before_url and hero_url:
            break
    return before_url, hero_url


def _build_merch_draft_payload(
    lookbook: MerchLookbookResult,
    *,
    preferred_before_url: str | None = None,
    repaired_targets: list[str] | None = None,
    enable_nano_banana: bool = True,
    use_pro: bool = True,
    compatibility_notes: list[str] | None = None,
) -> dict[str, Any]:
    lb_dict = lookbook.model_dump(mode="json")
    items = lb_dict.get("items") or []
    first_before, hero_mockup = _first_item_urls(items)
    before_url = first_before or preferred_before_url
    payload: dict[str, Any] = {
        **lb_dict,
        "title": lookbook.campaign_theme,
        "summary": (
            f"{len(lookbook.items)}-piece {lookbook.style_archetype} merch lookbook "
            f"({lookbook.campaign_theme})."
        ),
        "preview_url": lookbook.lookbook_html_url,
        "before_preview_url": before_url,
        "hero_mockup_url": hero_mockup,
        "lookbook": lb_dict,
        "enable_nano_banana": enable_nano_banana,
        "use_pro": use_pro,
    }
    if repaired_targets:
        payload["repaired_targets"] = list(repaired_targets)
    if compatibility_notes:
        payload["compatibility_notes"] = list(compatibility_notes)
        payload["base_template_warnings"] = list(compatibility_notes)
    return payload


class MerchPackPipelineAdapter(PipelineAdapter):
    """Unified workflow adapter for Markedown's Merch & Packaging Lookbook Studio."""

    pipeline_type: PipelineType = "merch_pack"
    default_rule_category: Literal["presentation", "visual", "document", "copywriting"] = "visual"

    def plan(self, ctx: BrandDesignContext, params: dict[str, Any]) -> dict[str, Any]:
        brand = ctx.brand
        campaign_theme = str(
            params.get("campaign_theme")
            or params.get("prompt")
            or f"{brand.identity.name} Official Merchandise & Packaging Collection"
        ).strip()
        requested_types = _normalize_item_types(params.get("item_types"))
        compatibility_notes: list[str] = []
        raw_overrides: dict[str, str] = {}
        if isinstance(params.get("base_template_overrides"), dict):
            for raw_key, raw_tid in params["base_template_overrides"].items():
                key = str(raw_key or "").strip()
                tid = str(raw_tid or "").strip()
                if not key or not tid:
                    continue
                if key not in _VALID_MERCH_ITEM_TYPE_SET:
                    note = (
                        f"Ignored base_template_overrides entry '{key}'='{tid}': "
                        f"'{key}' is not a valid merch item type."
                    )
                    logger.warning(note)
                    compatibility_notes.append(note)
                    continue
                valid_tpl, note, _ = _validate_merch_base_template(tid, brand_id=brand.brand_id)
                if note:
                    compatibility_notes.append(note)
                    continue
                raw_overrides[key] = valid_tpl.template_id if valid_tpl is not None else tid

        single_tid = str(params.get("base_template_id") or "").strip() or None
        valid_single_tid: str | None = None
        if single_tid:
            valid_tpl, note, _ = _validate_merch_base_template(single_tid, brand_id=brand.brand_id)
            if note:
                compatibility_notes.append(note)
            elif valid_tpl is not None:
                valid_single_tid = valid_tpl.template_id
                if valid_tpl.item_type not in raw_overrides:
                    raw_overrides[valid_tpl.item_type] = valid_tpl.template_id
            else:
                valid_single_tid = single_tid

        curated = recommend_merch_lineup(brand)
        planned_items: list[dict[str, Any]] = []
        if requested_types:
            for itype in requested_types:
                preset = next((row for row in curated if row["item_type"] == itype), None)
                entry = dict(preset) if preset else {
                    "item_type": itype,
                    "product_name": f"{brand.identity.name} {itype.replace('_', ' ').title()}",
                    "material_spec": "Studio production grade substrate",
                    "finish_mode": "auto",
                    "surface_theme": "auto",
                    "logo_placement": "Centered primary print zone",
                    "logo_width_mm": 90.0,
                    "copy": brand.identity.tagline or brand.identity.name,
                    "care_note": "Calibrated to DESIGN.md print & textile specifications.",
                }
                tpl = resolve_base_template(
                    itype,
                    surface_theme=str(entry.get("surface_theme") or "auto"),
                    template_id=raw_overrides.get(itype),
                    brand_id=brand.brand_id,
                )
                if tpl is not None:
                    entry["base_template_id"] = tpl.template_id
                    entry["base_template_url"] = tpl.image_url
                planned_items.append(entry)
        else:
            for preset in curated:
                entry = dict(preset)
                itype = str(entry["item_type"])
                tpl = resolve_base_template(
                    itype,
                    surface_theme=str(entry.get("surface_theme") or "auto"),
                    template_id=raw_overrides.get(itype),
                    brand_id=brand.brand_id,
                )
                if tpl is not None:
                    entry["base_template_id"] = tpl.template_id
                    entry["base_template_url"] = tpl.image_url
                planned_items.append(entry)

        raw_img = str(params.get("base_image_url") or "").strip() or None
        if raw_img:
            img_note = _check_incompatible_base_image_url(raw_img, brand_id=brand.brand_id)
            if img_note:
                compatibility_notes.append(img_note)
                raw_img = None

        first_tpl_id = next(
            (it.get("base_template_id") for it in planned_items if it.get("base_template_id")),
            valid_single_tid,
        )
        first_tpl_url = next(
            (it.get("base_template_url") for it in planned_items if it.get("base_template_url")),
            raw_img,
        )
        enable_nano_banana = bool(params.get("enable_nano_banana", True))
        use_pro = bool(params.get("use_pro", True))

        plan_payload: dict[str, Any] = {
            "title": campaign_theme,
            "campaign_theme": campaign_theme,
            "summary": (
                f"{len(planned_items)}-piece {ctx.style_archetype} merchandise & packaging "
                f"lineup for {brand.identity.name}."
            ),
            "item_types": [str(it["item_type"]) for it in planned_items],
            "items": planned_items,
            "base_template_overrides": raw_overrides,
            "base_template_id": first_tpl_id,
            "base_image_url": first_tpl_url,
            "enable_nano_banana": enable_nano_banana,
            "use_pro": use_pro,
        }
        if compatibility_notes:
            plan_payload["compatibility_notes"] = compatibility_notes
        return plan_payload

    def generate(
        self,
        ctx: BrandDesignContext,
        plan: dict[str, Any],
        params: dict[str, Any],
    ) -> dict[str, Any]:
        brand = ctx.brand
        campaign_theme = str(
            plan.get("campaign_theme")
            or plan.get("title")
            or params.get("campaign_theme")
            or f"{brand.identity.name} Official Merchandise & Packaging Collection"
        ).strip()

        compatibility_notes: list[str] = list(plan.get("compatibility_notes") or [])
        raw_overrides: dict[str, str] = {}
        merged_override_sources: list[dict[str, Any]] = []
        if isinstance(params.get("base_template_overrides"), dict):
            merged_override_sources.append(params["base_template_overrides"])
        if isinstance(plan.get("base_template_overrides"), dict):
            merged_override_sources.append(plan["base_template_overrides"])
        for src_map in merged_override_sources:
            for raw_k, raw_v in src_map.items():
                key = str(raw_k or "").strip()
                val = str(raw_v or "").strip()
                if not key or not val:
                    continue
                if key not in _VALID_MERCH_ITEM_TYPE_SET:
                    note = (
                        f"Ignored base_template_overrides entry '{key}'='{val}': "
                        f"'{key}' is not a valid merch item type."
                    )
                    logger.warning(note)
                    if note not in compatibility_notes:
                        compatibility_notes.append(note)
                    continue
                valid_tpl, note, _ = _validate_merch_base_template(val, brand_id=brand.brand_id)
                if note:
                    if note not in compatibility_notes:
                        compatibility_notes.append(note)
                    continue
                raw_overrides[key] = valid_tpl.template_id if valid_tpl is not None else val

        rejected_img_urls: set[str] = set()
        swapped_tid = str(params.get("base_template_id") or plan.get("base_template_id") or "").strip()
        if swapped_tid:
            swapped_tpl, note, rejected_tpl = _validate_merch_base_template(
                swapped_tid, brand_id=brand.brand_id
            )
            if note:
                if note not in compatibility_notes:
                    compatibility_notes.append(note)
                if rejected_tpl is not None:
                    rejected_img_urls.add(rejected_tpl.image_url)
            elif swapped_tpl is not None:
                raw_overrides[swapped_tpl.item_type] = swapped_tpl.template_id

        plan_fb = str(
            plan.get("human_plan_feedback")
            or params.get("human_plan_feedback")
            or params.get("human_feedback")
            or ""
        ).strip()
        swapped_img_url = str(params.get("base_image_url") or plan.get("base_image_url") or "").strip() or None
        if swapped_img_url:
            if swapped_img_url in rejected_img_urls:
                swapped_img_url = None
            else:
                img_note = _check_incompatible_base_image_url(
                    swapped_img_url, brand_id=brand.brand_id
                )
                if img_note:
                    if img_note not in compatibility_notes:
                        compatibility_notes.append(img_note)
                    swapped_img_url = None

        lineup_override: list[dict[str, Any]] | None = None
        if isinstance(plan.get("items"), list) and plan["items"]:
            lineup_override = []
            for raw_item in plan["items"]:
                if not isinstance(raw_item, dict):
                    continue
                item_copy = dict(raw_item)
                itype = str(item_copy.get("item_type") or "").strip()
                if itype in raw_overrides:
                    item_copy["base_template_id"] = raw_overrides[itype]
                elif item_copy.get("base_template_id"):
                    valid_it_tpl, it_note, _ = _validate_merch_base_template(
                        str(item_copy["base_template_id"]), brand_id=brand.brand_id
                    )
                    if it_note:
                        if it_note not in compatibility_notes:
                            compatibility_notes.append(it_note)
                        item_copy.pop("base_template_id", None)
                        item_copy.pop("base_template_url", None)
                    elif valid_it_tpl is not None:
                        item_copy["base_template_id"] = valid_it_tpl.template_id
                if plan_fb:
                    existing_prompt = str(item_copy.get("custom_prompt") or "").strip()
                    item_copy["custom_prompt"] = (
                        f"{existing_prompt} {plan_fb}".strip() if existing_prompt else plan_fb
                    )
                lineup_override.append(item_copy)

        item_types = _normalize_item_types(plan.get("item_types") or params.get("item_types"))
        enable_nano_banana = bool(
            plan.get("enable_nano_banana", params.get("enable_nano_banana", True))
        )
        use_pro = bool(plan.get("use_pro", params.get("use_pro", True)))
        brand_path = _resolve_brand_path_param(params)

        lookbook = _call_with_supported_kwargs(
            generate_merch_lookbook,
            brand=brand,
            campaign_theme=campaign_theme,
            item_types=item_types,
            use_pro=use_pro,
            enable_nano_banana=enable_nano_banana,
            output_dir=params.get("output_dir"),
            brand_path=brand_path,
            base_template_overrides=raw_overrides or None,
            lineup_override=lineup_override,
            record_memory=False,
        )
        return _build_merch_draft_payload(
            lookbook,
            preferred_before_url=swapped_img_url,
            enable_nano_banana=enable_nano_banana,
            use_pro=use_pro,
            compatibility_notes=compatibility_notes or None,
        )

    def deterministic_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        params: dict[str, Any],
    ) -> ValidationBundle:
        brand = ctx.brand
        det_issues: list[dict[str, Any]] = []

        html_path_raw = draft.get("lookbook_html_path")
        html_content = (
            Path(html_path_raw).read_text(encoding="utf-8")
            if isinstance(html_path_raw, str) and Path(html_path_raw).is_file()
            else ""
        )

        if html_content:
            html_lint = lint_html_document_against_design_md(
                brand=brand,
                html_content=html_content,
                artifact_label=f"{brand.brand_id}-merch-lookbook.html",
            )
            design_md_passed = bool(html_lint.passed)
            det_score = int(html_lint.score)
            sebastian_passed = _verify_sebastian_rules_for_artifact(brand, ctx, html_content)
            for item in html_lint.issues:
                det_issues.append(
                    {
                        "target_id": "merch_pack",
                        "gate_source": item.code,
                        "severity": "blocking" if item.severity == "error" else "warning",
                        "issue": item.message,
                        "fix_instruction": item.remediation or "Fix lookbook HTML to satisfy DESIGN.md.",
                    }
                )
        else:
            existing_lint = draft.get("design_md_lint") or {}
            design_md_passed = bool(existing_lint.get("passed", True))
            det_score = int(existing_lint.get("score", 100))
            sebastian_passed = bool(draft.get("sebastian_rules_passed", True))

        pixel_audit_passed = True
        firewall_passed = not any(
            d.get("gate_source") == "CROSS_BRAND_LEAKAGE" for d in det_issues
        )

        items = draft.get("items") or []
        for item in items:
            if not isinstance(item, dict):
                continue
            item_type = str(item.get("item_type") or item.get("item_id") or "merch_pack")
            spec = item.get("production_spec") or {}

            # 1. Verify item SVG against DESIGN.md & Sebastian rules
            svg_markup = item.get("svg_markup")
            if isinstance(svg_markup, str) and svg_markup.strip():
                svg_lint = lint_svg_against_design_md(
                    brand, svg_markup, artifact_label=f"{item.get('item_id', item_type)}.svg"
                )
                if not svg_lint.passed:
                    design_md_passed = False
                    det_score = min(det_score, int(svg_lint.score))
                for iss in svg_lint.issues:
                    if iss.code == "CROSS_BRAND_LEAKAGE":
                        firewall_passed = False
                    det_issues.append(
                        {
                            "target_id": item_type,
                            "item_id": item.get("item_id"),
                            "gate_source": iss.code,
                            "severity": "blocking" if iss.severity == "error" else "warning",
                            "issue": iss.message,
                            "fix_instruction": iss.remediation or f"Fix {item_type} SVG compliance.",
                        }
                    )
                if not _verify_sebastian_rules_for_artifact(brand, ctx, svg_markup):
                    sebastian_passed = False
                    det_issues.append(
                        {
                            "target_id": item_type,
                            "item_id": item.get("item_id"),
                            "gate_source": "sebastian_rules",
                            "severity": "blocking",
                            "issue": f"Merch item '{item_type}' violated Sebastian CIEDE2000/font rules.",
                            "fix_instruction": f"Regenerate '{item_type}' using confirmed brand DTCG tokens only.",
                        }
                    )

            # 2. Verify WCAG surface contrast
            if spec.get("wcag_contrast_passed") is False:
                design_md_passed = False
                det_issues.append(
                    {
                        "target_id": item_type,
                        "item_id": item.get("item_id"),
                        "gate_source": "wcag_contrast",
                        "severity": "blocking",
                        "issue": (
                            f"Merch item '{item_type}' ink/body contrast "
                            f"({spec.get('surface_contrast_ratio')}:1) is below 4.5:1."
                        ),
                        "fix_instruction": f"Switch '{item_type}' colorway or ink polarity to pass WCAG AA.",
                    }
                )

            # 3. Deterministic Pillow pixel inspection on raster output or base composite preview
            asset_path_str = str(item.get("asset_path") or "")
            comp_path_str = str(item.get("base_composite_preview_path") or "")
            raster_target: Path | None = None
            if asset_path_str and Path(asset_path_str).suffix.lower() in _RASTER_EXTS and Path(asset_path_str).is_file():
                raster_target = Path(asset_path_str)
            elif comp_path_str and Path(comp_path_str).is_file():
                raster_target = Path(comp_path_str)

            if raster_target is not None:
                tpl = (
                    resolve_base_template(
                        item_type,
                        template_id=item.get("base_template_id"),
                        brand_id=brand.brand_id,
                    )
                    if item.get("base_template_id")
                    else None
                )
                px = audit_raster_image_pixels(
                    raster_target,
                    target_body_hex=spec.get("fabric_or_body_hex"),
                    avoid_hexes=list(ctx.avoid_colors),
                    sample_region=tpl.recolorable_region if tpl is not None else None,
                )
                if not px.passed or px.avoid_color_hits:
                    pixel_audit_passed = False
                    det_score = min(det_score, int(px.score))
                    for px_issue in px.issues:
                        det_issues.append(
                            {
                                "target_id": item_type,
                                "item_id": item.get("item_id"),
                                "gate_source": "pixel_audit",
                                "severity": "blocking",
                                "issue": f"[{item_type}] {px_issue}",
                                "fix_instruction": (
                                    f"Refine '{item_type}' with Nano Banana Pro avoiding rejected hues "
                                    f"and matching {spec.get('fabric_or_body_hex', brand.visuals.colors.primary)}."
                                ),
                            }
                        )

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
        brand = ctx.brand
        items = draft.get("items") or []
        qa_scores: list[int] = []
        qa_passed_flags: list[bool] = []
        vision_mode: str | None = None
        vision_issues: list[dict[str, Any]] = []

        for item in items:
            if not isinstance(item, dict):
                continue
            item_type = str(item.get("item_type") or "merch_item")
            spec = item.get("production_spec") or {}
            asset_path_str = str(item.get("asset_path") or "")
            comp_path_str = str(item.get("base_composite_preview_path") or "")

            qa_target: str | Path | None = None
            if asset_path_str and Path(asset_path_str).suffix.lower() in _RASTER_EXTS and Path(asset_path_str).is_file():
                qa_target = Path(asset_path_str)
            elif comp_path_str and Path(comp_path_str).is_file():
                qa_target = Path(comp_path_str)
            elif asset_path_str and Path(asset_path_str).is_file():
                qa_target = Path(asset_path_str)

            if qa_target is None:
                continue

            tpl = (
                resolve_base_template(
                    item_type,
                    template_id=item.get("base_template_id"),
                    brand_id=brand.brand_id,
                )
                if item.get("base_template_id")
                else None
            )
            base_path = (
                Path(tpl.image_path)
                if tpl is not None and Path(tpl.image_path).is_file()
                else resolve_local_asset_path(item.get("base_template_url"))
            )
            logo_path = (
                Path(item["logo_raster_path"])
                if isinstance(item.get("logo_raster_path"), str)
                and Path(item["logo_raster_path"]).is_file()
                else None
            )

            qa_res = run_multimodal_base_comparison_qa(
                brand=brand,
                output_image_path=qa_target,
                base_image_path=base_path,
                logo_image_path=logo_path,
                target_body_hex=spec.get("fabric_or_body_hex"),
                target_ink_hex=spec.get("ink_or_thread_hex"),
                item_label=str(item.get("title") or item_type),
                finish_mode=str(spec.get("finish_mode") or "screen_print"),
                sample_region=tpl.recolorable_region if tpl is not None else None,
            )
            qa_scores.append(int(qa_res.visual_score))
            qa_passed_flags.append(bool(qa_res.passed))
            if vision_mode is None:
                vision_mode = qa_res.mode

            for iss in qa_res.issues:
                vision_issues.append(
                    {
                        **iss,
                        "target_id": item_type,
                        "item_id": item.get("item_id"),
                    }
                )

        vision_score = round(sum(qa_scores) / len(qa_scores)) if qa_scores else None
        vision_passed = all(qa_passed_flags) if qa_passed_flags else None

        figma_updates: dict[str, Any] = {}
        html_path_raw = draft.get("lookbook_html_path")
        if isinstance(html_path_raw, str) and Path(html_path_raw).is_file():
            from src.design_tools.figma_eval import evaluate_artifact_figma_eval

            figma_report = evaluate_artifact_figma_eval(
                brand=brand,
                artifact_type="merch_pack",
                artifact_id=f"{brand.brand_id}-merch-lookbook",
                html_content=Path(html_path_raw).read_text(encoding="utf-8"),
                enable_live_vlm=False,
            )
            figma_updates = {
                "figma_eval_score": figma_report.normalized_score_int,
                "figma_eval_raw_score": figma_report.raw_score,
                "figma_eval_g0_passed": figma_report.g0.passed,
                "figma_eval_passed": figma_report.passed,
                "figma_eval_dimensions": {d.dimension: d.percentage for d in figma_report.dimensions},
                "figma_eval_criteria": [cr.model_dump(mode="json") for cr in figma_report.criteria],
                "figma_eval_failure_modes": figma_report.failure_modes.active_modes,
                "figma_eval_directives": [d.model_dump(mode="json") for d in figma_report.repair_directives],
            }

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
                **figma_updates,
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
        brand = ctx.brand
        lookbook_json_path = draft.get("lookbook_json_path")
        items = draft.get("items") or []
        if not isinstance(lookbook_json_path, str) or not Path(lookbook_json_path).is_file() or not items:
            return self.generate(ctx, plan, params)

        available_types = [str(it.get("item_type") or "") for it in items if isinstance(it, dict)]
        available_ids = {
            str(it.get("item_id") or "").lower(): str(it.get("item_type") or "")
            for it in items
            if isinstance(it, dict)
        }

        swapped_tid = str(params.get("base_template_id") or "").strip() or None
        swapped_img_url = str(params.get("base_image_url") or "").strip() or None
        compatibility_notes: list[str] = []
        swapped_tpl: BaseTemplateEntry | None = None
        if swapped_tid:
            valid_tpl, compat_note, rejected_tpl = _validate_merch_base_template(
                swapped_tid, brand_id=brand.brand_id
            )
            if compat_note:
                compatibility_notes.append(compat_note)
                swapped_tid = None
                if rejected_tpl is not None and swapped_img_url == rejected_tpl.image_url:
                    swapped_img_url = None
            else:
                swapped_tpl = valid_tpl

        if swapped_img_url:
            img_note = _check_incompatible_base_image_url(
                swapped_img_url, brand_id=brand.brand_id
            )
            if img_note:
                if img_note not in compatibility_notes:
                    compatibility_notes.append(img_note)
                swapped_img_url = None

        # Identify ONLY the specific merch items targeted by directives, swap_base_image, or human feedback
        targets: list[str] = []
        for d in directives:
            tid_low = (d.target_id or "").strip().lower()
            if tid_low in available_ids:
                resolved_type = available_ids[tid_low]
                if resolved_type not in targets:
                    targets.append(resolved_type)
            elif tid_low in available_types and tid_low not in targets:
                targets.append(tid_low)

        if not targets and swapped_tpl is not None and swapped_tpl.item_type in available_types:
            targets.append(swapped_tpl.item_type)

        if not targets and human_feedback.strip():
            fb_low = human_feedback.lower()
            for keywords, mtype in _ITEM_KEYWORD_MAP:
                if (
                    mtype in available_types
                    and mtype not in targets
                    and any(kw in fb_low for kw in keywords)
                ):
                    targets.append(mtype)

        if not targets:
            # Pick lowest-scoring item (or first item) to keep repair strictly surgical
            scored_items = [
                (int((it.get("vision_qa") or {}).get("visual_score", 100)), str(it.get("item_type")))
                for it in items
                if isinstance(it, dict) and it.get("item_type")
            ]
            if scored_items:
                scored_items.sort(key=lambda pair: pair[0])
                targets.append(scored_items[0][1])

        # Infer optional colorway switch from human feedback
        colorway: str | None = None
        fb_low = (human_feedback or "").lower()
        if any(k in fb_low for k in ("dark colorway", "dark fabric", "dark surface", "switch to dark")):
            colorway = "dark"
        elif any(k in fb_low for k in ("light colorway", "light fabric", "light surface", "switch to light")):
            colorway = "light"

        enable_nano_banana = bool(
            params.get(
                "enable_nano_banana",
                draft.get("enable_nano_banana", plan.get("enable_nano_banana", True)),
            )
        )
        use_pro = bool(
            params.get(
                "use_pro",
                draft.get("use_pro", plan.get("use_pro", True)),
            )
        )
        brand_path = _resolve_brand_path_param(params)

        updated_lookbook: MerchLookbookResult | None = None
        for target_type in targets:
            item_clauses = [
                d.fix_instruction
                for d in directives
                if (d.target_id or "").strip().lower() in {target_type.lower(), "merch_pack"}
                and d.fix_instruction.strip()
                and not (compatibility_notes and d.gate_source == "human_swap_base_image")
            ]
            if compatibility_notes:
                item_clauses.extend(compatibility_notes)
            if human_feedback.strip():
                item_clauses.append(human_feedback.strip())
            instruction = " ".join(dict.fromkeys(item_clauses)) or (
                f"Refine {target_type} for higher contrast, crisp logo fidelity, and brand color accuracy."
            )

            apply_tid: str | None = None
            apply_img: str | None = None
            if swapped_tid and (
                swapped_tpl is None
                or swapped_tpl.item_type == target_type
                or len(targets) == 1
            ):
                apply_tid = swapped_tid
            if swapped_img_url and (apply_tid is None):
                apply_img = swapped_img_url

            updated_lookbook = _call_with_supported_kwargs(
                refine_single_merch_item,
                brand=brand,
                lookbook_json_path=lookbook_json_path,
                item_type_or_id=target_type,
                instruction=instruction,
                base_template_id=apply_tid,
                base_image_url=apply_img,
                colorway=colorway,
                use_pro=use_pro,
                enable_nano_banana=enable_nano_banana,
                brand_path=brand_path,
                record_memory=False,
            )

        if updated_lookbook is None:
            return draft

        preferred_before = (
            swapped_tpl.image_url
            if swapped_tpl is not None
            else (swapped_img_url or draft.get("before_preview_url"))
        )
        return _build_merch_draft_payload(
            updated_lookbook,
            preferred_before_url=preferred_before,
            repaired_targets=targets,
            enable_nano_banana=enable_nano_banana,
            use_pro=use_pro,
            compatibility_notes=compatibility_notes or None,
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
        items = draft.get("items") or []

        qontext_receipt: dict[str, Any] = {}
        try:
            qontext_receipt = record_artifact_memory(
                brand_id=ctx.brand.brand_id,
                artifact_type="merch_pack",
                summary=(
                    f"Published {len(items)}-piece Merch Lookbook '{draft.get('campaign_theme', '')}' "
                    f"(lookbook_id={draft.get('lookbook_id')}, score={score_str}, url={preview_url})."
                ),
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Qontext final memory sync skipped for merch_pack: %s", exc)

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
            draft.get("lookbook_html_url")
            or (draft.get("lookbook") or {}).get("lookbook_html_url")
            or draft.get("preview_url")
        )
        items = draft.get("items") or (draft.get("lookbook") or {}).get("items") or []
        first_before, _ = _first_item_urls(items) if isinstance(items, list) else (None, None)
        before = first_before or draft.get("before_preview_url") or draft.get("base_image_url")
        return (
            str(preview) if isinstance(preview, str) and preview else None,
            str(before) if isinstance(before, str) and before else None,
        )
