"""Node 5 — `brand_critic` powered by Gemini 3.1 Flash (`gemini-3.1-flash`) + `DESIGN.md` Artifact Linter (Step 1.4).

Audits the draft `SlideDeck` against `DESIGN.md`, `master_brand.json`, and Qontext rules:
1. Deterministic `DESIGN.md` Artifact Linter (`lint_artifact_against_design_md`):
   - Token drift & off-brand hex literals
   - Onboarding rejected `avoid.colors` and `avoid.fonts`
   - Meta-prompt leakage & mid-word ellipsis truncation (`...`)
   - Off-sector SaaS/internal template drift
   - Slide overcrowding (≤4 bullets/slide, ≤12 words/headline, ≤22 words/bullet)
   - Cover slide `dark` theme requirement & consecutive layout variety
2. Gemini 3.1 Flash (`gemini-3.1-flash`) semantic tone & narrative critique.

If `score < 85` or any error-severity `DESIGN.md` lint violations exist, routes back
to `slide_designer` with targeted slide-level fix instructions.
"""

from __future__ import annotations

from typing import Any

from src.agents.gemini_client import CRITIC_MODEL, generate_structured
from src.agents.state import PresentationState
from src.agents.tool_use_engine import invoke_verify_sebastian_rules_tool
from src.design_tools.consistency_tools import (
    audit_color_accessibility,
    lint_copy_consistency,
)
from src.design_tools.design_md import lint_artifact_against_design_md
from src.models.brand import BrandMaster
from src.models.presentation import BrandCritique, SlideDeck, SlideViolation


def _map_issue_code_to_category(code: str) -> str:
    if code in {
        "BULLET_DENSITY_EXCEEDED",
        "BULLET_VERBOSE",
        "HEADLINE_VERBOSE",
        "SLIDE_CONTENT_OVERFLOW_RISK",
    }:
        return "overcrowding"
    if code in {"CONSECUTIVE_LAYOUT_REPEAT"}:
        return "visual_variety"
    if code in {"META_PROMPT_LEAKAGE", "TRUNCATED_COPY_ARTIFACT", "OFF_SECTOR_TEMPLATE_DRIFT"}:
        return "tone_of_voice"
    return "brand_rules"


def evaluate_deck_rules(
    deck: SlideDeck,
    brand: BrandMaster,
    design_md_text: str | None = None,
) -> BrandCritique:
    """Deterministic `DESIGN.md` + rule critic that always enforces `master_brand.json` & `DESIGN.md` constraints."""
    violations: list[SlideViolation] = []
    wcag = audit_color_accessibility(brand)
    copy_lint = lint_copy_consistency(
        brand=brand,
        headlines=[s.headline for s in deck.slides],
        bullet_groups=[s.body_blocks for s in deck.slides],
    )
    artifact_lint = lint_artifact_against_design_md(
        brand=brand,
        deck=deck,
        design_md_text=design_md_text,
    )

    for issue in artifact_lint.issues:
        if issue.severity != "error":
            continue
        slide_id = "slide-1"
        if issue.location.startswith("deck:"):
            raw_loc = issue.location[len("deck:") :]
            slide_id = raw_loc.split(".")[0]
        cat = _map_issue_code_to_category(issue.code)
        violations.append(
            SlideViolation(
                slide_id=slide_id,
                category=cat,  # type: ignore[arg-type]
                issue=issue.message,
                fix_instruction=issue.remediation or "Fix slide to comply with DESIGN.md guardrails.",
            )
        )

    deduction = len(violations) * 12
    score = max(40, min(98, artifact_lint.score) - (deduction // 3 if violations else 0))
    if not violations:
        score = max(92, artifact_lint.score)
    passed = score >= 85 and len(violations) == 0

    return BrandCritique(
        score=score,
        passed=passed,
        tone_feedback=(
            f"Copy aligns with {brand.identity.name}'s "
            f"{', '.join(brand.identity.tone_of_voice)} tone and DESIGN.md philosophy "
            f"(Artifact Lint Score: {artifact_lint.score}/100, "
            f"Copy Consistency Score: {copy_lint['copy_consistency_score']}/100, "
            f"WCAG Accessibility Score: {wcag.accessibility_score}/100)."
        ),
        density_feedback=(
            "All slides respect the DESIGN.md ≤4 bullet and ≤12 word headline density caps."
            if not any(v.category == "overcrowding" for v in violations)
            else "Some slides exceed DESIGN.md headline or bullet density limits."
        ),
        variety_feedback=(
            "Strong archetype and surface theme progression across the deck."
            if not any(v.category == "visual_variety" for v in violations)
            else "Consecutive slides repeat layout archetypes."
        ),
        violations=violations,
    )


def brand_critic(state: PresentationState) -> dict[str, Any]:
    """Audit the `SlideDeck` using deterministic `DESIGN.md` artifact linting + Gemini 3.1 Flash (`gemini-3.1-flash`)."""
    brand = state["brand"]
    deck = state["deck"]
    design_md_text = state.get("design_md", "")

    deterministic_critique = evaluate_deck_rules(deck, brand, design_md_text=design_md_text)
    artifact_lint = lint_artifact_against_design_md(
        brand=brand,
        deck=deck,
        design_md_text=design_md_text,
    )
    sebastian_rule_payload, rule_tool_call = invoke_verify_sebastian_rules_tool(
        brand=brand,
        deck=deck,
        model=CRITIC_MODEL,
        node="brand_critic",
    )

    system_prompt = (
        "You are the Brand Consistency Critic powered by Gemini 3.1 Flash. "
        "Audit the `SlideDeck` against `DESIGN.md` and `BrandMaster` tone_of_voice, "
        "visual variety, and learned_preferences. Score from 0 to 100 (pass threshold: 85)."
    )
    human_prompt = (
        f"BrandMaster:\n{brand.model_dump_json(indent=2)}\n\n"
        f"DESIGN.md Specification:\n{design_md_text[:3500]}\n\n"
        f"Deterministic DESIGN.md Lint Report:\n{artifact_lint.model_dump_json(indent=2)}\n\n"
        f"Draft SlideDeck:\n{deck.model_dump_json(indent=2)}"
    )

    llm_critique = generate_structured(
        model_name=CRITIC_MODEL,
        system_prompt=system_prompt,
        user_prompt=human_prompt,
        schema=BrandCritique,
        temperature=0.1,
    )

    if llm_critique is None:
        critique = deterministic_critique
    else:
        # Always merge deterministic DESIGN.md violations so hard guardrail errors are never ignored
        merged_violations = list(deterministic_critique.violations)
        existing_keys = {(v.slide_id, v.issue) for v in merged_violations}
        for v in llm_critique.violations:
            if (v.slide_id, v.issue) not in existing_keys:
                merged_violations.append(v)
        final_score = min(llm_critique.score, deterministic_critique.score)
        final_passed = final_score >= 85 and len(merged_violations) == 0
        critique = BrandCritique(
            score=final_score,
            passed=final_passed,
            tone_feedback=llm_critique.tone_feedback or deterministic_critique.tone_feedback,
            density_feedback=llm_critique.density_feedback or deterministic_critique.density_feedback,
            variety_feedback=llm_critique.variety_feedback or deterministic_critique.variety_feedback,
            violations=merged_violations,
        )

    tool_calls = list(state.get("tool_calls", []))
    tool_calls.append(rule_tool_call.model_dump(mode="json"))
    deck.tool_calls = tool_calls

    events = list(state.get("events", []))
    events.append(
        {
            "node": "brand_critic",
            "model": CRITIC_MODEL,
            "status": "approved" if critique.passed else "needs_revision",
            "score": critique.score,
            "artifact_lint_score": artifact_lint.score,
            "sebastian_rules_passed": sebastian_rule_payload["rule_evaluation"]["passed"],
            "violations_count": len(critique.violations),
            "message": (
                f"Brand Critic + DESIGN.md Linter + Sebastian CIEDE2000 Rule Engine scored deck {critique.score}/100 "
                f"({'PASSED' if critique.passed else 'REVISE'})."
            ),
        }
    )

    return {
        "deck": deck,
        "critique": critique,
        "artifact_lint": artifact_lint.model_dump(mode="json"),
        "tool_calls": tool_calls,
        "events": events,
    }
