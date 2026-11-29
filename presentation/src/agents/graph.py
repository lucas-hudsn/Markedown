"""Main LangGraph Presentation Generator Workflow & CLI Entrypoint (Step 1.4).

Pipeline:
    LoadBrandContext
      -> BuildAndLintDesignMD (`DESIGN.md` Compiler, Spec Linter & WCAG Audit)
      -> NarrativePlanner (Gemini 4 Argon `gemini-4-argon`)
      -> SlideDesigner (Gemini 3.1 Flash `gemini-3.1-flash`)
      -> OptionalNanoBanana (Nano Banana 2 `gemini-3.1-flash-image`)
      -> BrandCritic (Gemini 3.1 Flash `gemini-3.1-flash` + `lint_artifact_against_design_md`)
      -> VisionAndDecision (Gemini 4 Neon Multimodal Vision + Market Appeal + Gemini 4 Carbon Decision Gate)
      -> [Conditional Routing:
            - TargetedSlideRepair (1–2 failing slides via `regenerate_single_slide`) -> VisualEditor
            - SlideDesigner (broader deck revision, max 2 retries)
            - RenderArtifacts (approved or budget exhausted)]
      -> RenderArtifacts
      -> SyncMemoryToQontext
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

from src.agents.gemini_client import DESIGNER_MODEL
from src.agents.nodes.brand_critic import brand_critic
from src.agents.nodes.context_loader import load_brand_context
from src.agents.nodes.market_appeal_critic import evaluate_market_appeal
from src.agents.nodes.planner import narrative_planner
from src.agents.nodes.slide_designer import regenerate_single_slide, slide_designer
from src.agents.nodes.visual_editor import visual_editor
from src.agents.state import PresentationState
from src.agents.tool_use_engine import (
    invoke_bind_slide_archetype_tool,
    invoke_load_design_skill_tool,
    invoke_resolve_sebastian_tokens_tool,
)
from src.context.brand_store import DEFAULT_BRAND_PATH
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import extract_brand_metrics
from src.design_tools.design_md import lint_artifact_against_design_md
from src.design_tools.kit_builder import build_brand_design_kit
from src.renderers.html_deck import save_rendered_artifacts


def build_brand_design_tools_node(state: PresentationState) -> dict[str, Any]:
    """Node 1b — Compile per-brand `DESIGN.md`, resolve Sebastian's DTCG tokens via tool calls, and build Design System Kit."""
    brand = state["brand"]
    output_dir = state.get("output_dir")
    kits_dir = f"{output_dir}/brand_kits" if output_dir else None
    kit_info = build_brand_design_kit(brand=brand, output_dir=kits_dir)

    _, skill_call = invoke_load_design_skill_tool(
        skill_id="sebastian-design-tokens",
        model="gemini-4-argon",
        node="build_brand_design_tools",
    )
    token_bundle, token_call = invoke_resolve_sebastian_tokens_tool(
        brand=brand,
        model="gemini-4-argon",
        node="build_brand_design_tools",
    )

    design_md_path = Path(kit_info["design_md_path"])
    design_md_text = design_md_path.read_text(encoding="utf-8") if design_md_path.exists() else ""
    design_md_lint = kit_info.get("design_md_lint", {})

    tool_calls = list(state.get("tool_calls", []))
    tool_calls.extend([skill_call.model_dump(mode="json"), token_call.model_dump(mode="json")])

    events = list(state.get("events", []))
    events.append(
        {
            "node": "build_brand_design_tools",
            "status": "completed",
            "design_kit": kit_info,
            "design_md_lint": design_md_lint,
            "sebastian_tokens_count": len(token_bundle.tokens),
            "tool_calls": [skill_call.tool_name, token_call.tool_name],
            "message": (
                f"Compiled & linted DESIGN.md + {len(token_bundle.tokens)} Sebastian DTCG tokens "
                f"(valid={design_md_lint.get('valid', True)}, WCAG score={kit_info['wcag_score']}/100) "
                f"at {kit_info['design_md_path']}."
            ),
        }
    )
    return {
        "design_kit": kit_info,
        "design_md": design_md_text,
        "design_md_lint": design_md_lint,
        "adaptive_theme_summary": kit_info.get("adaptive_theme_summary", {}),
        "sebastian_token_bundle": token_bundle.model_dump(mode="json"),
        "tool_calls": tool_calls,
        "events": events,
    }


def render_artifacts_node(state: PresentationState) -> dict[str, Any]:
    """Node 6 — Compile the approved `SlideDeck` into HTML/Reveal.js and JSON artifacts, then post-render lint & FigmaEval."""
    from src.design_tools.figma_eval import evaluate_artifact_figma_eval

    deck = state["deck"]
    brand = state["brand"]
    design_md_text = state.get("design_md", "")
    output_dir = state.get("output_dir")
    paths = save_rendered_artifacts(deck=deck, brand=brand, output_dir=output_dir)

    html_content = Path(paths["html_path"]).read_text(encoding="utf-8")
    post_render_lint = lint_artifact_against_design_md(
        brand=brand,
        deck=deck,
        html_content=html_content,
        design_md_text=design_md_text,
    )
    post_render_figma = evaluate_artifact_figma_eval(
        brand=brand,
        artifact_type="presentation",
        artifact_id=deck.deck_id,
        deck=deck,
        html_content=html_content,
        enable_live_vlm=False,
    )
    paths_with_lint: dict[str, Any] = {
        **paths,
        "design_md_path": state.get("design_kit", {}).get("design_md_path", ""),
        "artifact_lint_passed": post_render_lint.passed,
        "artifact_lint_score": post_render_lint.score,
        "figma_eval_score": post_render_figma.normalized_score_int,
        "figma_eval_g0_passed": post_render_figma.g0.passed,
    }

    events = list(state.get("events", []))
    events.append(
        {
            "node": "render_artifacts",
            "status": "completed",
            "artifacts": paths_with_lint,
            "artifact_lint": post_render_lint.model_dump(mode="json"),
            "figma_eval": post_render_figma.model_dump(mode="json"),
            "message": (
                f"Rendered HTML deck ({paths['html_path']}) and JSON payload ({paths['json_path']}); "
                f"DESIGN.md lint={post_render_lint.score}/100, FigmaEval={post_render_figma.raw_score}/53 "
                f"({post_render_figma.normalized_score_pct:.1f}%)."
            ),
        }
    )
    return {
        "rendered_artifacts": paths_with_lint,
        "artifact_lint": post_render_lint.model_dump(mode="json"),
        "figma_eval": post_render_figma.model_dump(mode="json"),
        "events": events,
    }


def sync_memory_to_qontext_node(state: PresentationState) -> dict[str, Any]:
    """Final Node — Save deck summary, DESIGN.md lint receipt & brand decisions back to Qontext memory."""
    brand = state["brand"]
    deck = state["deck"]
    critique = state.get("critique")
    artifact_lint = state.get("artifact_lint", {})
    decision_verdict = state.get("decision_verdict", {})
    score_str = f"{critique.score}/100" if critique else "N/A"
    lint_score_str = f"{artifact_lint.get('score', 100)}/100"
    verdict_str = str(decision_verdict.get("verdict", "APPROVE"))

    summary = (
        f"Generated {len(deck.slides)}-slide presentation '{deck.title}' "
        f"(deck_id={deck.deck_id}, critic_score={score_str}, design_md_lint={lint_score_str}, "
        f"decision={verdict_str}) for prompt: '{deck.user_prompt}'."
    )
    receipt = record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="presentation",
        summary=summary,
    )

    events = list(state.get("events", []))
    events.append(
        {
            "node": "sync_memory_to_qontext",
            "status": "completed",
            "receipt": receipt,
            "message": f"Synced presentation summary & DESIGN.md receipt to Qontext memory ({receipt['history_file']}).",
        }
    )
    return {
        "qontext_sync_receipt": receipt,
        "events": events,
    }


def vision_and_decision_node(state: PresentationState) -> dict[str, Any]:
    """Node 5b — Multimodal Vision Critic (`gemini-4-neon`) + Market Appeal + Gemini 4 Carbon Decision Gate."""
    from src.multimodal.vision_critic import critique_slide_visual_multimodal
    from src.workflows.decision_model import run_gemini_decision_gate
    from src.workflows.schemas import ValidationBundle

    brand = state["brand"]
    deck = state["deck"]
    critique = state.get("critique")
    artifact_lint = state.get("artifact_lint") or {}
    revision_count = state.get("revision_count", 0)
    max_revisions = state.get("max_revisions", 2)
    user_prompt = state.get("user_prompt", "")
    human_feedback_history = list(state.get("human_feedback_history") or [])

    # 1. Run Multimodal Vision Critic on hero & visual slides (capped to 4 slides for crisp latency)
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
            brand=brand,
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

    # 2. Run external Market Appeal Critic across synthetic target buyer personas
    appeal = evaluate_market_appeal(
        brand=brand,
        artifact_type="presentation",
        artifact_id=deck.deck_id or deck.title or "presentation-draft",
        deck=deck,
        target_goal=user_prompt,
        brand_path=state.get("brand_path"),
        record_memory=False,
    )
    market_appeal_dict = appeal.model_dump(mode="json")

    # 3. Combine deterministic, vision, and market-appeal evidence into ValidationBundle
    det_issues: list[dict[str, Any]] = []
    if critique and critique.violations:
        for v in critique.violations:
            det_issues.append(
                {
                    "target_id": v.slide_id,
                    "slide_id": v.slide_id,
                    "gate_source": v.category,
                    "severity": "blocking",
                    "issue": v.issue,
                    "fix_instruction": v.fix_instruction,
                }
            )

    lint_issues = list(artifact_lint.get("issues") or [])
    for item in lint_issues:
        if not isinstance(item, dict):
            continue
        sev = "blocking" if item.get("severity") == "error" else "warning"
        raw_loc = str(item.get("location") or "")
        slide_id = raw_loc[len("deck:") :].split(".")[0] if raw_loc.startswith("deck:") else "presentation"
        if sev == "blocking" and not any(
            d.get("slide_id") == slide_id and d.get("issue") == item.get("message")
            for d in det_issues
        ):
            det_issues.append(
                {
                    "target_id": slide_id,
                    "slide_id": slide_id,
                    "gate_source": str(item.get("code") or "design_md_lint"),
                    "severity": "blocking",
                    "issue": str(item.get("message") or "DESIGN.md lint violation"),
                    "fix_instruction": str(
                        item.get("remediation") or "Fix slide to satisfy DESIGN.md guardrails."
                    ),
                }
            )

    sebastian_passed = True
    for ev in reversed(state.get("events", [])):
        if ev.get("node") == "brand_critic" and "sebastian_rules_passed" in ev:
            sebastian_passed = bool(ev["sebastian_rules_passed"])
            break

    det_score = min(
        int(critique.score) if critique else 100,
        int(artifact_lint.get("score", 100)),
    )
    design_md_passed = bool(artifact_lint.get("passed", True)) and (
        bool(critique.passed) if critique else True
    )
    firewall_passed = not any(
        isinstance(i, dict) and i.get("code") == "CROSS_BRAND_LEAKAGE" for i in lint_issues
    )
    blocking_count = sum(1 for d in det_issues if d.get("severity") == "blocking") + sum(
        1 for vi in vision_issues if vi.get("severity") == "blocking"
    )
    warning_count = sum(
        1 for i in lint_issues if isinstance(i, dict) and i.get("severity") == "warning"
    ) + sum(1 for vi in vision_issues if vi.get("severity") == "warning")

    # 2b. Run FigmaEval 22-criterion rubric & defect-localized repair mapper
    from src.design_tools.figma_eval import evaluate_artifact_figma_eval

    first_snap = vision_reports[0].get("snapshot_path") if vision_reports else None
    figma_report = evaluate_artifact_figma_eval(
        brand=brand,
        artifact_type="presentation",
        artifact_id=deck.deck_id or deck.title or "presentation-draft",
        deck=deck,
        snapshot_path=first_snap,
    )
    figma_eval_dict = figma_report.model_dump(mode="json")

    bundle = ValidationBundle(
        deterministic_score=det_score,
        design_md_passed=design_md_passed,
        sebastian_rules_passed=sebastian_passed,
        firewall_passed=firewall_passed,
        vision_score=vision_score,
        vision_mode=vision_mode,
        vision_passed=vision_passed,
        vision_issues=vision_issues,
        market_appeal_score=appeal.overall_appeal_score,
        market_appeal_passed=appeal.passed,
        market_appeal_rewrites=[r.model_dump(mode="json") for r in appeal.rewrites],
        figma_eval_score=figma_report.normalized_score_int,
        figma_eval_raw_score=figma_report.raw_score,
        figma_eval_g0_passed=figma_report.g0.passed,
        figma_eval_passed=figma_report.passed,
        figma_eval_dimensions={d.dimension: d.percentage for d in figma_report.dimensions},
        figma_eval_criteria=[cr.model_dump(mode="json") for cr in figma_report.criteria],
        figma_eval_failure_modes=figma_report.failure_modes.active_modes,
        figma_eval_directives=[d.model_dump(mode="json") for d in figma_report.repair_directives],
        deterministic_issues=det_issues,
        blocking_count=blocking_count,
        warning_count=warning_count,
    )

    # 4. Run Tiered Gemini 4 Carbon Decision Gate
    verdict = run_gemini_decision_gate(
        brand=brand,
        pipeline_type="presentation",
        validation=bundle,
        revision_count=revision_count,
        max_revisions=max_revisions,
        artifact_summary=f"{len(deck.slides)}-slide presentation '{deck.title}'",
        human_feedback_history=human_feedback_history,
    )
    verdict_dict = verdict.model_dump(mode="json")

    # 5. Identify specific failing slides so 1-2 slide defects use targeted repair instead of full redesign
    valid_slide_ids = [s.slide_id for s in deck.slides]
    valid_slide_set = set(valid_slide_ids)
    targeted_set: set[str] = set()

    for directive in verdict.directives:
        if directive.target_id in valid_slide_set:
            targeted_set.add(directive.target_id)
    if critique and critique.violations:
        for v in critique.violations:
            if v.slide_id in valid_slide_set:
                targeted_set.add(v.slide_id)
    for rep in vision_reports:
        if not rep.get("passed", True) and rep.get("slide_id") in valid_slide_set:
            targeted_set.add(str(rep["slide_id"]))

    if verdict.verdict == "AUTO_REVISE" and not targeted_set and deck.slides:
        rewrite_targets = {r.element_id.lower() for r in appeal.rewrites}
        rewrite_targets.update(d.target_id.lower() for d in verdict.directives)
        if any(t in rewrite_targets for t in ("value_proposition", "headline", "headline_and_copy")):
            targeted_set.add(deck.slides[0].slide_id)
        if "primary_cta" in rewrite_targets and len(deck.slides) >= 2:
            targeted_set.add(deck.slides[-1].slide_id)

    targeted_slide_ids = [sid for sid in valid_slide_ids if sid in targeted_set]

    events = list(state.get("events", []))
    events.append(
        {
            "node": "vision_and_decision",
            "model": verdict.decision_model,
            "status": verdict.verdict.lower(),
            "vision_score": vision_score,
            "vision_slides_checked": len(vision_reports),
            "market_appeal_score": appeal.overall_appeal_score,
            "figma_eval_score": figma_report.normalized_score_int,
            "figma_eval_g0_passed": figma_report.g0.passed,
            "composite_score": verdict.composite_score,
            "verdict": verdict.verdict,
            "confidence": verdict.confidence,
            "targeted_slide_ids": targeted_slide_ids,
            "message": (
                f"Vision ({vision_score if vision_score is not None else 'N/A'}/100) + "
                f"Market Appeal ({appeal.overall_appeal_score}/100) + "
                f"FigmaEval ({figma_report.raw_score}/53 = {figma_report.normalized_score_pct:.1f}%) -> "
                f"Gemini 4 Carbon Decision Gate: {verdict.verdict} "
                f"(composite={verdict.composite_score}/100, confidence={verdict.confidence:.2f})."
            ),
        }
    )

    return {
        "vision_reports": vision_reports,
        "market_appeal": market_appeal_dict,
        "figma_eval": figma_eval_dict,
        "decision_verdict": verdict_dict,
        "targeted_slide_ids": targeted_slide_ids,
        "events": events,
    }


def targeted_slide_repair_node(state: PresentationState) -> dict[str, Any]:
    """Node 5c — Repair ONLY the 1–2 failing slides via `regenerate_single_slide` without discarding passing slides."""
    brand = state["brand"]
    deck = state["deck"]
    targeted_ids = list(state.get("targeted_slide_ids") or [])
    decision = state.get("decision_verdict") or {}
    critique = state.get("critique")
    market_appeal = state.get("market_appeal") or {}
    revision_count = state.get("revision_count", 0) + 1

    updated_deck = deck.model_copy(deep=True)
    updated_calls = list(state.get("tool_calls", []))
    token_bundle, tok_call = invoke_resolve_sebastian_tokens_tool(
        brand=brand,
        model=DESIGNER_MODEL,
        node="targeted_slide_repair",
    )
    updated_calls.append(tok_call.model_dump(mode="json"))

    directives = list(decision.get("directives") or [])
    appeal_rewrites = list(market_appeal.get("rewrites") or [])
    verified_metrics = extract_brand_metrics(brand)
    repaired_ids: list[str] = []

    for idx, slide in enumerate(updated_deck.slides):
        if slide.slide_id not in targeted_ids:
            continue

        clauses: list[str] = []
        for d in directives:
            if d.get("target_id") == slide.slide_id:
                clauses.append(f"[{d.get('gate_source', 'gate')}] {d.get('fix_instruction', '')}")
        if critique and critique.violations:
            for v in critique.violations:
                if v.slide_id == slide.slide_id:
                    clauses.append(f"[{v.category}] {v.fix_instruction}")

        needs_proof_enrichment = False
        needs_cta_enrichment = False
        if idx == 0:
            for rw in appeal_rewrites:
                if rw.get("element_id") in {"value_proposition", "headline", "headline_and_copy"}:
                    clauses.append(str(rw.get("suggested_rewrite") or rw.get("buyer_objection") or ""))
                    if rw.get("element_id") == "value_proposition":
                        needs_proof_enrichment = True
        if idx == len(updated_deck.slides) - 1:
            for rw in appeal_rewrites:
                if rw.get("element_id") == "primary_cta":
                    clauses.append(str(rw.get("suggested_rewrite") or "Use a concrete low-friction CTA."))
                    needs_cta_enrichment = True

        instruction = " ".join(c.strip() for c in clauses if c.strip()) or (
            f"Repair slide '{slide.slide_id}' to satisfy DESIGN.md, contrast, and buyer clarity rules."
        )
        repaired = regenerate_single_slide(
            brand=brand,
            slide=slide,
            instruction=instruction,
            theme_variant="dark" if idx == 0 else None,
        )

        # Enforce hard structural invariants on the repaired slide
        if idx == 0:
            repaired.theme_variant = "dark"
        if idx > 0 and repaired.layout_type == updated_deck.slides[idx - 1].layout_type:
            repaired.layout_type = slide.layout_type
        if idx + 1 < len(updated_deck.slides) and repaired.layout_type == updated_deck.slides[idx + 1].layout_type:
            repaired.layout_type = slide.layout_type

        if len(repaired.headline.split()) > 12:
            repaired.headline = " ".join(repaired.headline.split()[:10]).rstrip(",;:")
        repaired.body_blocks = [b.strip() for b in repaired.body_blocks[:4] if b.strip()]

        # Deterministically ensure verified proof metrics / low-friction CTA when flagged by market appeal
        if needs_proof_enrichment and verified_metrics:
            existing_blob = " ".join([repaired.headline, repaired.subheadline, *repaired.body_blocks]).lower()
            additions: list[str] = []
            for m in verified_metrics[:2]:
                val = str(m.get("value", "")).strip()
                lbl = str(m.get("label", "")).strip()
                if val and val.lower() not in existing_blob:
                    bullet = f"{val} — {lbl}".strip(" —")
                    bullet_words = bullet.split()
                    if len(bullet_words) > 18:
                        bullet = " ".join(bullet_words[:18]).rstrip(",;:")
                    additions.append(bullet)
            if additions:
                merged_bullets = [*additions, *repaired.body_blocks][:4]
                repaired.body_blocks = merged_bullets

        if needs_cta_enrichment:
            cta_now = (repaired.cta_label or "").strip()
            if not cta_now or not any(
                kw in cta_now.lower()
                for kw in ("book", "schedule", "request", "start", "try", "demo", "quote", "pilot", "explore")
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
            node="targeted_slide_repair",
            token_bundle=token_bundle,
        )
        repaired.skill_blueprint = f"slide-archetype-system:{repaired.layout_type}"
        repaired.token_bindings = bound_tokens
        updated_calls.append(bind_call.model_dump(mode="json"))

        updated_deck.slides[idx] = repaired
        repaired_ids.append(repaired.slide_id)

    updated_deck.tool_calls = updated_calls

    events = list(state.get("events", []))
    events.append(
        {
            "node": "targeted_slide_repair",
            "model": DESIGNER_MODEL,
            "status": "completed",
            "revision": revision_count,
            "repaired_slide_ids": repaired_ids,
            "message": (
                f"Targeted slide repair (revision #{revision_count}) regenerated "
                f"{len(repaired_ids)} slide(s): {', '.join(repaired_ids)} without touching passing slides."
            ),
        }
    )

    return {
        "deck": updated_deck,
        "tool_calls": updated_calls,
        "revision_count": revision_count,
        "targeted_slide_ids": [],
        "events": events,
    }


def _route_after_decision(state: PresentationState) -> str:
    """Route to `targeted_slide_repair` (1–2 failing slides), `slide_designer` (broad), or `render_artifacts`."""
    critique = state.get("critique")
    decision = state.get("decision_verdict") or {}
    targeted_slide_ids = list(state.get("targeted_slide_ids") or [])
    revision_count = state.get("revision_count", 0)
    max_revisions = state.get("max_revisions", 2)

    if revision_count >= max_revisions:
        return "render_artifacts"

    verdict_action = decision.get("verdict")
    needs_revise = (verdict_action == "AUTO_REVISE") or (critique is not None and not critique.passed)
    if not needs_revise:
        return "render_artifacts"

    if 1 <= len(targeted_slide_ids) <= 2:
        return "targeted_slide_repair"
    return "slide_designer"


def _route_after_critic(state: PresentationState) -> str:
    """Backward-compatible routing helper delegating to `_route_after_decision`."""
    return _route_after_decision(state)


class _FallbackDrawableGraph:
    """Implements LangGraph's `get_graph().draw_mermaid()` interface for offline environments."""

    def __init__(
        self,
        nodes: dict[str, Callable[[PresentationState], dict[str, Any]]],
        edges: dict[str, str],
        conditional_edges: dict[str, tuple[Callable[[PresentationState], str], dict[str, str]]],
        entry_point: str,
    ) -> None:
        self.nodes = nodes
        self.edges = edges
        self.conditional_edges = conditional_edges
        self.entry_point = entry_point

    def draw_mermaid(self) -> str:
        lines = [
            "---",
            "config:",
            "  flowchart:",
            "    curve: linear",
            "---",
            "graph TD;",
            "\t__start__([<p>__start__</p>]):::first",
        ]
        for node_name in self.nodes:
            lines.append(f"\t{node_name}({node_name})")
        lines.append("\t__end__([<p>__end__</p>]):::last")

        lines.append(f"\t__start__ --> {self.entry_point};")
        for src, dst in self.edges.items():
            target = "__end__" if dst == "__end__" else dst
            lines.append(f"\t{src} --> {target};")

        for src, (_, mapping) in self.conditional_edges.items():
            for route_label, dst in mapping.items():
                target = "__end__" if dst == "__end__" else dst
                if route_label == dst:
                    lines.append(f"\t{src} -.-> {target};")
                else:
                    lines.append(f"\t{src} -. &nbsp;{route_label}&nbsp; .-> {target};")

        lines.extend(
            [
                "\tclassDef default fill:#f2f0ff,line-height:1.2",
                "\tclassDef first fill-opacity:0",
                "\tclassDef last fill:#bfb6fc",
            ]
        )
        return "\n".join(lines) + "\n"


class _CompiledFallbackGraph:
    """Lightweight LangGraph-compatible compiled state machine for offline environments."""

    def __init__(
        self,
        nodes: dict[str, Callable[[PresentationState], dict[str, Any]]],
        edges: dict[str, str],
        conditional_edges: dict[str, tuple[Callable[[PresentationState], str], dict[str, str]]],
        entry_point: str,
    ) -> None:
        self.nodes = nodes
        self.edges = edges
        self.conditional_edges = conditional_edges
        self.entry_point = entry_point

    def get_graph(self, xray: bool = False) -> _FallbackDrawableGraph:
        return _FallbackDrawableGraph(
            nodes=self.nodes,
            edges=self.edges,
            conditional_edges=self.conditional_edges,
            entry_point=self.entry_point,
        )

    def stream(self, initial_state: PresentationState) -> Iterator[dict[str, PresentationState]]:
        state: PresentationState = dict(initial_state)  # type: ignore[assignment]
        current: str | None = self.entry_point

        while current and current != "__end__":
            node_fn = self.nodes[current]
            updates = node_fn(state)
            state.update(updates)  # type: ignore[typeddict-item]
            yield {current: dict(state)}  # type: ignore[misc]

            if current in self.conditional_edges:
                router_fn, mapping = self.conditional_edges[current]
                route_key = router_fn(state)
                current = mapping.get(route_key, route_key)
            else:
                current = self.edges.get(current, "__end__")

    def invoke(self, initial_state: PresentationState) -> PresentationState:
        final_state: PresentationState = dict(initial_state)  # type: ignore[assignment]
        for step_output in self.stream(initial_state):
            for node_state in step_output.values():
                final_state = node_state
        return final_state


def build_presentation_graph() -> Any:
    """Build and compile the LangGraph `StateGraph` for the Presentation Generator."""
    try:
        from langgraph.graph import END, START, StateGraph  # type: ignore

        workflow = StateGraph(PresentationState)
        workflow.add_node("load_brand_context", load_brand_context)
        workflow.add_node("build_brand_design_tools", build_brand_design_tools_node)
        workflow.add_node("narrative_planner", narrative_planner)
        workflow.add_node("slide_designer", slide_designer)
        workflow.add_node("visual_editor", visual_editor)
        workflow.add_node("brand_critic", brand_critic)
        workflow.add_node("vision_and_decision", vision_and_decision_node)
        workflow.add_node("targeted_slide_repair", targeted_slide_repair_node)
        workflow.add_node("render_artifacts", render_artifacts_node)
        workflow.add_node("sync_memory_to_qontext", sync_memory_to_qontext_node)

        workflow.add_edge(START, "load_brand_context")
        workflow.add_edge("load_brand_context", "build_brand_design_tools")
        workflow.add_edge("build_brand_design_tools", "narrative_planner")
        workflow.add_edge("narrative_planner", "slide_designer")
        workflow.add_edge("slide_designer", "visual_editor")
        workflow.add_edge("visual_editor", "brand_critic")
        workflow.add_edge("brand_critic", "vision_and_decision")
        workflow.add_conditional_edges(
            "vision_and_decision",
            _route_after_decision,
            {
                "targeted_slide_repair": "targeted_slide_repair",
                "slide_designer": "slide_designer",
                "render_artifacts": "render_artifacts",
            },
        )
        workflow.add_edge("targeted_slide_repair", "visual_editor")
        workflow.add_edge("render_artifacts", "sync_memory_to_qontext")
        workflow.add_edge("sync_memory_to_qontext", END)
        return workflow.compile()
    except ImportError:
        nodes = {
            "load_brand_context": load_brand_context,
            "build_brand_design_tools": build_brand_design_tools_node,
            "narrative_planner": narrative_planner,
            "slide_designer": slide_designer,
            "visual_editor": visual_editor,
            "brand_critic": brand_critic,
            "vision_and_decision": vision_and_decision_node,
            "targeted_slide_repair": targeted_slide_repair_node,
            "render_artifacts": render_artifacts_node,
            "sync_memory_to_qontext": sync_memory_to_qontext_node,
        }
        edges = {
            "load_brand_context": "build_brand_design_tools",
            "build_brand_design_tools": "narrative_planner",
            "narrative_planner": "slide_designer",
            "slide_designer": "visual_editor",
            "visual_editor": "brand_critic",
            "brand_critic": "vision_and_decision",
            "targeted_slide_repair": "visual_editor",
            "render_artifacts": "sync_memory_to_qontext",
            "sync_memory_to_qontext": "__end__",
        }
        conditional_edges = {
            "vision_and_decision": (
                _route_after_decision,
                {
                    "targeted_slide_repair": "targeted_slide_repair",
                    "slide_designer": "slide_designer",
                    "render_artifacts": "render_artifacts",
                },
            )
        }
        return _CompiledFallbackGraph(
            nodes=nodes,
            edges=edges,
            conditional_edges=conditional_edges,
            entry_point="load_brand_context",
        )


def run_presentation_workflow(
    prompt: str,
    brand_path: str | None = None,
    slide_count: int = 7,
    enable_nano_banana: bool = True,
    output_dir: str | None = None,
    review_mode: str = "autonomous",
) -> PresentationState:
    """Execute the full Phase 1+2 presentation workflow and return the final state."""
    graph = build_presentation_graph()
    initial_state: PresentationState = {
        "brand_path": brand_path or str(DEFAULT_BRAND_PATH),
        "user_prompt": prompt,
        "slide_count": slide_count,
        "enable_nano_banana": enable_nano_banana,
        "revision_count": 0,
        "max_revisions": 2,
        "review_mode": review_mode,
        "human_feedback_history": [],
        "targeted_slide_ids": [],
        "events": [],
    }
    if output_dir:
        initial_state["output_dir"] = output_dir
    return graph.invoke(initial_state)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run the Markedown LangGraph + Gemini Presentation Generator"
    )
    parser.add_argument(
        "--brand",
        type=str,
        default=str(DEFAULT_BRAND_PATH),
        help="Path to master_brand.json",
    )
    parser.add_argument(
        "--prompt",
        type=str,
        default="Precision CNC capabilities & quality assurance pitch deck for machine builders",
        help="Presentation topic or goal",
    )
    parser.add_argument(
        "--slides",
        type=int,
        default=7,
        help="Target number of slides (default: 7)",
    )
    parser.add_argument(
        "--no-nano-banana",
        action="store_true",
        help="Skip optional Nano Banana 2 visual generation pass",
    )
    parser.add_argument(
        "--draw-mermaid",
        action="store_true",
        help="Output the compiled LangGraph Mermaid DAG via graph.get_graph().draw_mermaid() and exit",
    )
    args = parser.parse_args()

    if args.draw_mermaid:
        graph = build_presentation_graph()
        mermaid_str = graph.get_graph().draw_mermaid()
        root = Path(__file__).resolve().parents[2]
        mmd_path = root / "outputs" / "langgraph_dag.mmd"
        mmd_path.parent.mkdir(parents=True, exist_ok=True)
        mmd_path.write_text(mermaid_str, encoding="utf-8")
        print(mermaid_str)
        return

    final_state = run_presentation_workflow(
        prompt=args.prompt,
        brand_path=args.brand,
        slide_count=args.slides,
        enable_nano_banana=not args.no_nano_banana,
    )
    deck = final_state["deck"]
    critique = final_state["critique"]
    artifacts = final_state["rendered_artifacts"]

    print(
        json.dumps(
            {
                "deck_id": deck.deck_id,
                "title": deck.title,
                "slide_count": len(deck.slides),
                "critic_score": critique.score,
                "critic_passed": critique.passed,
                "design_md_lint": final_state.get("design_md_lint"),
                "artifact_lint": final_state.get("artifact_lint"),
                "model_routing": deck.model_routing,
                "artifacts": artifacts,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
