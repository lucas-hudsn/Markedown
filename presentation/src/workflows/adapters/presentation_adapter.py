"""Presentation Pipeline Adapter (`src/workflows/adapters/presentation_adapter.py`).

Connects Markedown's flagship LangGraph presentation generator (`narrative_planner`,
`slide_designer`, `visual_editor`, `evaluate_deck_rules`, `lint_artifact_against_design_md`,
`critique_slide_visual_multimodal`, `evaluate_market_appeal`, `regenerate_single_slide`,
and `save_rendered_artifacts`) to the unified `PipelineAdapter` contract.
"""

from __future__ import annotations

import logging
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from src.agents.gemini_client import CRITIC_MODEL, DESIGNER_MODEL
from src.agents.nodes.brand_critic import evaluate_deck_rules
from src.agents.nodes.market_appeal_critic import evaluate_market_appeal
from src.agents.nodes.planner import _fallback_outline, narrative_planner
from src.agents.nodes.slide_designer import regenerate_single_slide, slide_designer
from src.agents.nodes.visual_editor import visual_editor
from src.agents.state import PresentationState
from src.agents.tool_use_engine import (
    invoke_bind_slide_archetype_tool,
    invoke_resolve_sebastian_tokens_tool,
    invoke_verify_sebastian_rules_tool,
)
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import BrandDesignContext, extract_brand_metrics
from src.design_tools.design_md import lint_artifact_against_design_md
from src.models.presentation import (
    ALL_SUPPORTED_SLIDE_LAYOUTS,
    PresentationOutline,
    SlideDeck,
    SlideLayoutType,
    SlideOutlineItem,
    ThemeVariant,
)
from src.multimodal.vision_critic import critique_slide_visual_multimodal
from src.renderers.html_deck import DEFAULT_OUTPUT_DIR, save_rendered_artifacts
from src.workflows.engine import PipelineAdapter
from src.workflows.schemas import (
    HumanFeedbackEntry,
    PipelineDecisionVerdict,
    PipelineType,
    TargetedRepairDirective,
    ValidationBundle,
)

logger = logging.getLogger(__name__)

_SLIDE_NUM_RE = re.compile(r"\bslide[-_\s#]*(\d+)\b", re.IGNORECASE)
_VALID_LAYOUTS = set(ALL_SUPPORTED_SLIDE_LAYOUTS)
_VALID_THEMES: set[str] = {"dark", "light", "accent"}


def _resolve_brand_path_param(params: dict[str, Any]) -> str | None:
    raw = params.get("_resolved_brand_path") or params.get("brand_path")
    cleaned = str(raw).strip() if raw else ""
    return cleaned or None


def _to_html_preview_url(html_path: str, deck_id: str) -> str:
    try:
        rel = Path(html_path).resolve().relative_to(DEFAULT_OUTPUT_DIR.resolve())
        return f"/outputs/{rel.as_posix()}"
    except (OSError, ValueError):
        return f"/outputs/{deck_id}/deck.html"


def _normalize_outline_from_plan(
    ctx: BrandDesignContext,
    plan: dict[str, Any],
    params: dict[str, Any],
) -> PresentationOutline:
    """Reconstruct a valid `PresentationOutline`, honoring edits applied at `human_plan_gate`."""
    brand = ctx.brand
    prompt = str(plan.get("prompt") or params.get("prompt") or f"{brand.identity.name} pitch deck")
    raw_count = plan.get("slide_count", params.get("slide_count", 6))
    try:
        slide_count = max(3, min(13, int(raw_count)))
    except (TypeError, ValueError):
        slide_count = 6

    fallback = _fallback_outline(brand, prompt, slide_count=slide_count)
    raw_outline = plan.get("outline") if isinstance(plan.get("outline"), dict) else {}

    title = str(plan.get("title") or raw_outline.get("title") or fallback.title).strip() or fallback.title
    target_audience = str(
        plan.get("target_audience")
        or raw_outline.get("target_audience")
        or fallback.target_audience
    ).strip() or fallback.target_audience
    narrative_summary = str(
        plan.get("summary")
        or plan.get("narrative_summary")
        or raw_outline.get("narrative_summary")
        or fallback.narrative_summary
    ).strip() or fallback.narrative_summary

    raw_slides = plan.get("slides")
    if not isinstance(raw_slides, list) or not raw_slides:
        raw_slides = raw_outline.get("slides") if isinstance(raw_outline.get("slides"), list) else []

    parsed_slides: list[SlideOutlineItem] = []
    if isinstance(raw_slides, list) and raw_slides:
        for idx, item in enumerate(raw_slides, start=1):
            if not isinstance(item, dict):
                continue
            raw_layout = str(item.get("layout_type") or "").strip()
            layout: SlideLayoutType = (
                raw_layout  # type: ignore[assignment]
                if raw_layout in _VALID_LAYOUTS
                else (
                    "hero_title"
                    if idx == 1
                    else ("closing_cta" if idx == len(raw_slides) else "split_feature")
                )
            )
            raw_theme = str(item.get("theme_variant") or "").strip()
            theme: ThemeVariant = (
                raw_theme  # type: ignore[assignment]
                if raw_theme in _VALID_THEMES
                else ("dark" if idx == 1 or layout == "closing_cta" else "light")
            )
            slide_id = str(item.get("slide_id") or f"slide-{idx}").strip() or f"slide-{idx}"
            headline = str(
                item.get("headline_draft") or item.get("headline") or item.get("title") or f"{brand.identity.name} Slide {idx}"
            ).strip()
            goal = str(
                item.get("narrative_goal")
                or item.get("subheadline")
                or item.get("goal")
                or brand.identity.tagline
                or headline
            ).strip()
            raw_points = item.get("key_points") or item.get("body_blocks") or []
            key_points = [str(p).strip() for p in raw_points if str(p).strip()][:5] if isinstance(raw_points, list) else []
            parsed_slides.append(
                SlideOutlineItem(
                    slide_id=slide_id,
                    slide_number=idx,
                    layout_type=layout,
                    theme_variant=theme,
                    narrative_goal=goal,
                    headline_draft=headline,
                    key_points=key_points,
                    needs_visual_generation=bool(
                        item.get("needs_visual_generation", layout in {"hero_title", "split_feature"})
                    ),
                )
            )

    if len(parsed_slides) < 3:
        parsed_slides = list(fallback.slides)

    return PresentationOutline(
        title=title,
        target_audience=target_audience,
        narrative_summary=narrative_summary,
        slides=parsed_slides,
    )


def _build_draft_payload(
    deck: SlideDeck,
    paths: dict[str, str],
    *,
    enable_nano_banana: bool,
    repaired_slide_ids: list[str] | None = None,
) -> dict[str, Any]:
    html_preview_url = _to_html_preview_url(paths["html_path"], deck.deck_id)
    deck_dict = deck.model_dump(mode="json")
    payload: dict[str, Any] = {
        "deck_id": deck.deck_id,
        "brand_id": deck.brand_id,
        "title": deck.title,
        "summary": deck.narrative_summary,
        "slide_count": len(deck.slides),
        "html_path": paths["html_path"],
        "json_path": paths["json_path"],
        "html_preview_url": html_preview_url,
        "preview_url": html_preview_url,
        "slide_geometry": {
            "width_px": int(paths.get("slide_width_px") or 1440),
            "height_px": int(paths.get("slide_height_px") or 810),
            "aspect_ratio": str(paths.get("slide_aspect_ratio") or "16:9"),
            "uniform": True,
        },
        "slides": deck_dict["slides"],
        "deck": deck_dict,
        "rendered_artifacts": paths,
        "enable_nano_banana": enable_nano_banana,
    }
    if repaired_slide_ids:
        payload["repaired_slide_ids"] = list(repaired_slide_ids)
    return payload


class PresentationPipelineAdapter(PipelineAdapter):
    """Unified workflow adapter for Markedown's flagship presentation generator."""

    pipeline_type: PipelineType = "presentation"
    default_rule_category: Literal["presentation", "visual", "document", "copywriting"] = (
        "presentation"
    )

    def plan(self, ctx: BrandDesignContext, params: dict[str, Any]) -> dict[str, Any]:
        prompt = str(
            params.get("prompt")
            or f"Executive capabilities & product overview pitch deck for {ctx.brand.identity.name}"
        ).strip()
        try:
            slide_count = max(3, min(13, int(params.get("slide_count", 6))))
        except (TypeError, ValueError):
            slide_count = 6
        enable_nb = bool(params.get("enable_nano_banana", True))

        planner_state: PresentationState = {
            "brand": ctx.brand,
            "brand_path": _resolve_brand_path_param(params) or "",
            "user_prompt": prompt,
            "slide_count": slide_count,
            "qontext_context": ctx.qontext_context,
            "design_md": ctx.design_md,
            "tool_calls": [],
            "events": [],
        }
        planned = narrative_planner(planner_state)
        outline: PresentationOutline = planned["outline"]
        outline_dict = outline.model_dump(mode="json")
        return {
            "title": outline.title,
            "summary": outline.narrative_summary,
            "target_audience": outline.target_audience,
            "slide_count": len(outline.slides),
            "enable_nano_banana": enable_nb,
            "prompt": prompt,
            "slides": outline_dict["slides"],
            "outline": outline_dict,
        }

    def generate(
        self,
        ctx: BrandDesignContext,
        plan: dict[str, Any],
        params: dict[str, Any],
    ) -> dict[str, Any]:
        outline = _normalize_outline_from_plan(ctx, plan, params)
        base_prompt = str(plan.get("prompt") or params.get("prompt") or outline.title).strip()
        plan_fb = str(
            plan.get("human_plan_feedback")
            or params.get("human_plan_feedback")
            or params.get("human_feedback")
            or ""
        ).strip()
        effective_prompt = (
            f"{base_prompt}. Reviewer plan note: {plan_fb}" if plan_fb else base_prompt
        )
        enable_nb = bool(plan.get("enable_nano_banana", params.get("enable_nano_banana", True)))

        design_state: PresentationState = {
            "brand": ctx.brand,
            "brand_path": _resolve_brand_path_param(params) or "",
            "user_prompt": effective_prompt,
            "slide_count": len(outline.slides),
            "enable_nano_banana": enable_nb,
            "qontext_context": ctx.qontext_context,
            "design_md": ctx.design_md,
            "outline": outline,
            "revision_count": 0,
            "tool_calls": [],
            "events": [],
        }
        designed = slide_designer(design_state)
        deck: SlideDeck = designed["deck"]
        # Honor edited title explicitly if set at Plan Gate
        if plan.get("title") and str(plan["title"]).strip():
            deck.title = str(plan["title"]).strip()

        visual_state: PresentationState = {
            **design_state,
            "deck": deck,
            "tool_calls": designed.get("tool_calls", []),
            "events": designed.get("events", []),
        }
        visualized = visual_editor(visual_state)
        deck = visualized["deck"]

        paths = save_rendered_artifacts(
            deck=deck,
            brand=ctx.brand,
            output_dir=params.get("output_dir"),
        )
        return _build_draft_payload(deck, paths, enable_nano_banana=enable_nb)

    def deterministic_validate(
        self,
        ctx: BrandDesignContext,
        draft: dict[str, Any],
        params: dict[str, Any],
    ) -> ValidationBundle:
        deck = SlideDeck.model_validate(draft["deck"])
        html_path_raw = draft.get("html_path")
        html_content = (
            Path(html_path_raw).read_text(encoding="utf-8")
            if isinstance(html_path_raw, str) and Path(html_path_raw).is_file()
            else None
        )

        critique = evaluate_deck_rules(deck, ctx.brand, design_md_text=ctx.design_md)
        artifact_lint = lint_artifact_against_design_md(
            brand=ctx.brand,
            deck=deck,
            html_content=html_content,
            design_md_text=ctx.design_md,
        )
        seb_payload, _ = invoke_verify_sebastian_rules_tool(
            brand=ctx.brand,
            deck=deck,
            model=CRITIC_MODEL,
            node="deterministic_gate",
        )
        sebastian_passed = bool((seb_payload.get("rule_evaluation") or {}).get("passed", True))

        det_issues: list[dict[str, Any]] = []
        for violation in critique.violations:
            det_issues.append(
                {
                    "target_id": violation.slide_id,
                    "slide_id": violation.slide_id,
                    "gate_source": violation.category,
                    "severity": "blocking",
                    "issue": violation.issue,
                    "fix_instruction": violation.fix_instruction,
                }
            )

        for lint_item in artifact_lint.issues:
            sev = "blocking" if lint_item.severity == "error" else "warning"
            raw_loc = str(lint_item.location or "")
            slide_id = (
                raw_loc[len("deck:") :].split(".")[0]
                if raw_loc.startswith("deck:")
                else "presentation"
            )
            if not any(
                d.get("slide_id") == slide_id and d.get("issue") == lint_item.message
                for d in det_issues
            ):
                det_issues.append(
                    {
                        "target_id": slide_id,
                        "slide_id": slide_id,
                        "gate_source": lint_item.code,
                        "severity": sev,
                        "issue": lint_item.message,
                        "fix_instruction": (
                            lint_item.remediation
                            or "Fix slide to comply with DESIGN.md guardrails."
                        ),
                    }
                )

        if not sebastian_passed:
            for finding in (seb_payload.get("rule_evaluation") or {}).get("findings") or []:
                if not finding.get("passed", True):
                    det_issues.append(
                        {
                            "target_id": "presentation",
                            "gate_source": f"sebastian:{finding.get('rule_id', 'rule')}",
                            "severity": "blocking",
                            "issue": str(
                                finding.get("message")
                                or "Sebastian CIEDE2000/font rule violation detected."
                            ),
                            "fix_instruction": (
                                "Replace banned or off-token colors/fonts with confirmed DTCG tokens."
                            ),
                        }
                    )

        firewall_passed = not any(i.code == "CROSS_BRAND_LEAKAGE" for i in artifact_lint.issues)
        design_md_passed = bool(artifact_lint.passed and critique.passed)
        det_score = min(int(critique.score), int(artifact_lint.score))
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
        deck = SlideDeck.model_validate(draft["deck"])
        visual_slides = [
            slide
            for slide in deck.slides
            if slide.layout_type in {"hero_title", "split_feature", "closing_cta"}
            or bool(slide.image_url)
            or bool(slide.visual_prompt)
        ][:4]
        if not visual_slides and deck.slides:
            visual_slides = [deck.slides[0]]

        vision_reports: list[dict[str, Any]] = []
        vision_issues: list[dict[str, Any]] = []
        for slide in visual_slides:
            report = critique_slide_visual_multimodal(
                brand=ctx.brand,
                slide=slide,
                image_path_or_url=slide.image_url,
            )
            rep_dict = report.model_dump(mode="json")
            vision_reports.append(rep_dict)
            for iss in rep_dict.get("issues", []):
                vision_issues.append(
                    {
                        **iss,
                        "slide_id": slide.slide_id,
                        "target_id": slide.slide_id,
                        "severity": "blocking" if iss.get("severity") == "error" else "warning",
                        "fix_instruction": iss.get("remediation") or "Fix visual defect on slide.",
                    }
                )

        vision_score: int | None = (
            round(sum(int(r.get("visual_score", 100)) for r in vision_reports) / len(vision_reports))
            if vision_reports
            else None
        )
        vision_passed: bool | None = (
            all(bool(r.get("passed", True)) for r in vision_reports) if vision_reports else None
        )
        vision_mode: str | None = str(vision_reports[0].get("mode")) if vision_reports else None

        appeal = evaluate_market_appeal(
            brand=ctx.brand,
            artifact_type="presentation",
            artifact_id=deck.deck_id or deck.title or "presentation-draft",
            deck=deck,
            target_goal=str(params.get("prompt") or deck.user_prompt),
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
            artifact_type="presentation",
            artifact_id=deck.deck_id or deck.title or "presentation-draft",
            deck=deck,
            html_content=html_content,
            snapshot_path=vision_reports[0].get("snapshot_path") if vision_reports else None,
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
        brand = ctx.brand
        deck = SlideDeck.model_validate(draft["deck"])
        updated_deck = deck.model_copy(deep=True)
        valid_ids = [s.slide_id for s in updated_deck.slides]
        valid_set = set(valid_ids)

        targeted_set: set[str] = set()
        for d in directives:
            tid = (d.target_id or "").strip()
            if tid in valid_set:
                targeted_set.add(tid)
            elif tid.lower() in {"value_proposition", "headline", "headline_and_copy"} and valid_ids:
                targeted_set.add(valid_ids[0])
            elif tid.lower() == "primary_cta" and len(valid_ids) >= 2:
                targeted_set.add(valid_ids[-1])

        if human_feedback:
            for match in _SLIDE_NUM_RE.finditer(human_feedback):
                cand = f"slide-{match.group(1)}"
                if cand in valid_set:
                    targeted_set.add(cand)

        if not targeted_set and valid_ids:
            # Default surgical repair scope: opening hero slide (and closing CTA if CTA/closing mentioned)
            targeted_set.add(valid_ids[0])
            if (
                len(valid_ids) >= 2
                and any(
                    k in human_feedback.lower()
                    for k in ("cta", "closing", "next step", "last slide")
                )
            ):
                targeted_set.add(valid_ids[-1])

        targeted_ids = [sid for sid in valid_ids if sid in targeted_set]
        token_bundle, tok_call = invoke_resolve_sebastian_tokens_tool(
            brand=brand,
            model=DESIGNER_MODEL,
            node="targeted_repair",
        )
        updated_calls = list(updated_deck.tool_calls or [])
        updated_calls.append(tok_call.model_dump(mode="json"))
        verified_metrics = extract_brand_metrics(brand)
        repaired_ids: list[str] = []

        for idx, slide in enumerate(updated_deck.slides):
            if slide.slide_id not in targeted_ids:
                continue

            clauses: list[str] = []
            needs_proof = False
            needs_cta = False
            for d in directives:
                if d.target_id in {slide.slide_id, "presentation", "value_proposition", "headline", "headline_and_copy", "primary_cta"}:
                    clauses.append(f"[{d.gate_source}] {d.fix_instruction}")
                    if d.target_id.lower() == "value_proposition" or "metric" in d.fix_instruction.lower():
                        needs_proof = True
                    if d.target_id.lower() == "primary_cta" or "cta" in d.fix_instruction.lower():
                        needs_cta = True
            if human_feedback.strip():
                clauses.append(f"[human_review] {human_feedback.strip()}")

            instruction = " ".join(c.strip() for c in clauses if c.strip()) or (
                f"Repair slide '{slide.slide_id}' to satisfy DESIGN.md, contrast, and clarity rules."
            )
            repaired = regenerate_single_slide(
                brand=brand,
                slide=slide,
                instruction=instruction,
                theme_variant="dark" if idx == 0 else None,
            )

            # Enforce hard DESIGN.md invariants
            if idx == 0:
                repaired.theme_variant = "dark"
            if idx > 0 and repaired.layout_type == updated_deck.slides[idx - 1].layout_type:
                repaired.layout_type = slide.layout_type
            if (
                idx + 1 < len(updated_deck.slides)
                and repaired.layout_type == updated_deck.slides[idx + 1].layout_type
            ):
                repaired.layout_type = slide.layout_type

            if len(repaired.headline.split()) > 12:
                repaired.headline = " ".join(repaired.headline.split()[:10]).rstrip(",;:")
            if len(repaired.headline) > 68:
                # Strip redundant leading "Brand Name: " prefix first if present
                brand_prefix = f"{brand.identity.name}:"
                trimmed = repaired.headline.strip()
                if trimmed.lower().startswith(brand_prefix.lower()):
                    trimmed = trimmed[len(brand_prefix) :].strip()
                if len(trimmed) > 68:
                    words = trimmed.split()
                    acc: list[str] = []
                    for w in words:
                        candidate = " ".join([*acc, w])
                        if len(candidate) > 64 and acc:
                            break
                        acc.append(w)
                    trimmed = " ".join(acc).rstrip(",;:-–—")
                repaired.headline = trimmed or repaired.headline[:64].rstrip(",;:-–—")
            repaired.body_blocks = [b.strip() for b in repaired.body_blocks[:4] if b.strip()]

            if needs_proof and verified_metrics and idx == 0:
                blob = " ".join([repaired.headline, repaired.subheadline, *repaired.body_blocks]).lower()
                additions: list[str] = []
                for m in verified_metrics[:2]:
                    val = str(m.get("value", "")).strip()
                    lbl = str(m.get("label", "")).strip()
                    if val and val.lower() not in blob:
                        bullet = f"{val} — {lbl}".strip(" —")
                        additions.append(" ".join(bullet.split()[:18]).rstrip(",;:"))
                if additions:
                    repaired.body_blocks = [*additions, *repaired.body_blocks][:4]

            if needs_cta and idx == len(updated_deck.slides) - 1:
                cta_now = (repaired.cta_label or "").strip()
                if not cta_now or not any(
                    kw in cta_now.lower()
                    for kw in ("book", "schedule", "request", "start", "try", "demo", "quote", "pilot")
                ):
                    repaired.cta_label = f"Request a {brand.identity.name} Overview"

            if brand.onboarding and repaired.visual_prompt:
                for bad_c in brand.onboarding.avoid.colors:
                    repaired.visual_prompt = repaired.visual_prompt.replace(bad_c, brand.visuals.colors.primary)
                    repaired.visual_prompt = repaired.visual_prompt.replace(
                        bad_c.lower(), brand.visuals.colors.primary
                    )

            bound_tokens, bind_call = invoke_bind_slide_archetype_tool(
                brand=brand,
                slide=repaired,
                slide_number=idx + 1,
                model=DESIGNER_MODEL,
                node="targeted_repair",
                token_bundle=token_bundle,
            )
            repaired.skill_blueprint = f"slide-archetype-system:{repaired.layout_type}"
            repaired.token_bindings = bound_tokens
            updated_calls.append(bind_call.model_dump(mode="json"))

            updated_deck.slides[idx] = repaired
            repaired_ids.append(repaired.slide_id)

        updated_deck.tool_calls = updated_calls
        paths = save_rendered_artifacts(
            deck=updated_deck,
            brand=brand,
            output_dir=params.get("output_dir"),
        )
        enable_nb = bool(
            draft.get("enable_nano_banana", plan.get("enable_nano_banana", params.get("enable_nano_banana", True)))
        )
        return _build_draft_payload(
            updated_deck,
            paths,
            enable_nano_banana=enable_nb,
            repaired_slide_ids=repaired_ids,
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
                artifact_type="presentation",
                summary=(
                    f"Published {draft.get('slide_count', 0)}-slide presentation '{draft.get('title', '')}' "
                    f"(deck_id={draft.get('deck_id')}, score={score_str}, url={preview_url})."
                ),
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Qontext final memory sync skipped for presentation: %s", exc)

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
        preview = draft.get("html_preview_url") or draft.get("preview_url") or draft.get("html_url")
        before = draft.get("before_preview_url")
        return (
            str(preview) if isinstance(preview, str) and preview else None,
            str(before) if isinstance(before, str) and before else None,
        )
