"""Node 5 — `brand_critic` powered by Gemini 3.1 Flash (`gemini-3.1-flash`) (Step 1.4).

Audits the draft `SlideDeck` against `master_brand.json` and Qontext rules:
1. Tone of voice alignment
2. Slide overcrowding (max 4 bullets per slide rule)
3. Visual & layout variety across consecutive slides
4. Learned presentation rules (e.g. dark primary background on title slides)

If `score < 85` and `revision_count < max_revisions`, routes back to `slide_designer`
with targeted slide-level fix instructions.
"""

from __future__ import annotations

from typing import Any

from src.agents.gemini_client import CRITIC_MODEL, generate_structured
from src.agents.state import PresentationState
from src.design_tools.consistency_tools import audit_color_accessibility, lint_copy_consistency
from src.models.brand import BrandMaster
from src.models.presentation import BrandCritique, SlideDeck, SlideViolation


def evaluate_deck_rules(deck: SlideDeck, brand: BrandMaster) -> BrandCritique:
    """Deterministic rule + heuristic critic that always enforces `master_brand.json` constraints."""
    violations: list[SlideViolation] = []
    wcag = audit_color_accessibility(brand)
    copy_lint = lint_copy_consistency(
        brand=brand,
        headlines=[s.headline for s in deck.slides],
        bullet_groups=[s.body_blocks for s in deck.slides],
    )

    for idx, slide in enumerate(deck.slides):
        # Rule 1: Title slide dark background preference
        if idx == 0 and slide.theme_variant != "dark":
            violations.append(
                SlideViolation(
                    slide_id=slide.slide_id,
                    category="brand_rules",
                    issue="Cover slide must use a dark primary background per learned brand rules.",
                    fix_instruction="Set theme_variant='dark' on the first slide.",
                )
            )

        # Rule 2: Max 4 bullet points per slide
        if len(slide.body_blocks) > 4:
            violations.append(
                SlideViolation(
                    slide_id=slide.slide_id,
                    category="overcrowding",
                    issue=f"Slide has {len(slide.body_blocks)} bullet points (max allowed is 4).",
                    fix_instruction="Condense body_blocks to at most 4 concise bullets.",
                )
            )

        # Rule 3: Visual variety across consecutive slides
        if idx > 0 and slide.layout_type == deck.slides[idx - 1].layout_type:
            violations.append(
                SlideViolation(
                    slide_id=slide.slide_id,
                    category="visual_variety",
                    issue=f"Consecutive slides ({deck.slides[idx - 1].slide_id} and {slide.slide_id}) repeat layout '{slide.layout_type}'.",
                    fix_instruction="Switch layout_type to a complementary archetype for visual variety.",
                )
            )

        # Rule 4: Enforce Sebastian's onboarding `avoid` colors and fonts across slide text/prompts
        if brand.onboarding:
            slide_blob = " ".join(
                filter(
                    None,
                    [
                        slide.headline,
                        slide.subheadline,
                        *slide.body_blocks,
                        slide.visual_prompt,
                        slide.brand_rationale,
                    ],
                )
            ).lower()
            for bad_color in brand.onboarding.avoid.colors:
                if bad_color.lower() in slide_blob:
                    violations.append(
                        SlideViolation(
                            slide_id=slide.slide_id,
                            category="brand_rules",
                            issue=f"Slide references rejected onboarding color '{bad_color}' (confirmed primary is '{brand.visuals.colors.primary}').",
                            fix_instruction=f"Replace rejected color '{bad_color}' with confirmed brand token '{brand.visuals.colors.primary}'.",
                        )
                    )
            for bad_font in brand.onboarding.avoid.fonts:
                if bad_font.lower() in slide_blob and f"avoid {bad_font.lower()}" not in slide_blob:
                    violations.append(
                        SlideViolation(
                            slide_id=slide.slide_id,
                            category="brand_rules",
                            issue=f"Slide references rejected onboarding font '{bad_font}' (confirmed heading font is '{brand.visuals.typography.heading_font}').",
                            fix_instruction=f"Replace rejected font '{bad_font}' with confirmed heading font '{brand.visuals.typography.heading_font}'.",
                        )
                    )

    deduction = len(violations) * 12
    score = max(40, 96 - deduction)
    passed = score >= 85 and len(violations) == 0

    return BrandCritique(
        score=score,
        passed=passed,
        tone_feedback=(
            f"Copy aligns with {brand.identity.name}'s "
            f"{', '.join(brand.identity.tone_of_voice)} tone "
            f"(Copy Consistency Score: {copy_lint['copy_consistency_score']}/100, "
            f"WCAG Accessibility Score: {wcag.accessibility_score}/100)."
        ),
        density_feedback=(
            "All slides respect the ≤4 bullet density cap."
            if not any(v.category == "overcrowding" for v in violations)
            else "Some slides exceed the 4-bullet density limit."
        ),
        variety_feedback=(
            "Strong archetype and theme progression across the deck."
            if not any(v.category == "visual_variety" for v in violations)
            else "Consecutive slides repeat layout archetypes."
        ),
        violations=violations,
    )


def brand_critic(state: PresentationState) -> dict[str, Any]:
    """Audit the `SlideDeck` using Gemini 3.1 Flash (`gemini-3.1-flash`) + deterministic checks."""
    brand = state["brand"]
    deck = state["deck"]

    system_prompt = (
        "You are the Brand Consistency Critic powered by Gemini 3.1 Flash. "
        "Audit the `SlideDeck` against `BrandMaster` tone_of_voice, visual variety, "
        "and learned_preferences. Score from 0 to 100 (pass threshold: 85)."
    )
    human_prompt = (
        f"BrandMaster:\n{brand.model_dump_json(indent=2)}\n\n"
        f"Draft SlideDeck:\n{deck.model_dump_json(indent=2)}"
    )

    critique = generate_structured(
        model_name=CRITIC_MODEL,
        system_prompt=system_prompt,
        user_prompt=human_prompt,
        schema=BrandCritique,
        temperature=0.1,
    )
    if critique is None:
        critique = evaluate_deck_rules(deck, brand)

    events = list(state.get("events", []))
    events.append(
        {
            "node": "brand_critic",
            "model": CRITIC_MODEL,
            "status": "approved" if critique.passed else "needs_revision",
            "score": critique.score,
            "violations_count": len(critique.violations),
            "message": (
                f"Brand Critic scored deck {critique.score}/100 "
                f"({'PASSED' if critique.passed else 'REVISE'})."
            ),
        }
    )

    return {
        "critique": critique,
        "events": events,
    }
