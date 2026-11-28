"""Node 2 — `narrative_planner` powered by Gemini 4 Argon (`gemini-4-argon`) (Step 1.4).

Plans the narrative arc and selects the optimal slide layout archetype and theme
variant for each slide based on the user prompt, `master_brand.json`, and Qontext memory.
"""

from __future__ import annotations

from typing import Any

from src.agents.gemini_client import PLANNER_MODEL, generate_structured
from src.agents.state import PresentationState
from src.models.brand import BrandMaster
from src.models.presentation import (
    ALL_SLIDE_LAYOUTS,
    PresentationOutline,
    SlideOutlineItem,
    ThemeVariant,
)


def _fallback_outline(
    brand: BrandMaster,
    user_prompt: str,
    slide_count: int = 7,
) -> PresentationOutline:
    """Deterministic brand-grounded outline used when running offline or in mock mode."""
    name = brand.identity.name
    tagline = brand.identity.tagline or "Autonomous Enterprise Workflows"
    audience = brand.identity.target_audience or "Enterprise leaders"
    keywords = brand.identity.keywords or ["automation", "velocity", "reliability"]

    templates: list[tuple[str, ThemeVariant, str, str, list[str], bool]] = [
        (
            "hero_title",
            "dark",
            "Hook the audience with the core value proposition and brand authority.",
            f"{name}: {tagline}",
            [
                f"Purpose-built for {audience}",
                f"Focused on: {user_prompt}",
                f"Core pillars: {', '.join(keywords[:3])}",
            ],
            True,
        ),
        (
            "problem_statement",
            "light",
            "Quantify the operational bottleneck of the status quo.",
            "Manual Operations Are Slowing Modern Teams Down",
            [
                "Fragmented toolchains create context switching overhead",
                "Repetitive operational toil delays critical launches",
                "Lack of verifiable guardrails increases compliance risk",
            ],
            False,
        ),
        (
            "split_feature",
            "dark",
            "Introduce the flagship platform architecture with a styled product visual.",
            f"Inside the {name} Autonomous Engine",
            [
                "Context-aware orchestration that adapts to team workflows",
                "Zero-ops deployment with deterministic policy guardrails",
                "Real-time telemetry across every automated execution",
            ],
            True,
        ),
        (
            "three_column_grid",
            "light",
            "Highlight three concrete differentiators and measurable outcomes.",
            "Three Pillars of Verifiable Velocity",
            [
                "Autonomous Execution: Ship workflows 10x faster",
                "Shared Context Memory: Every agent stays aligned",
                "Enterprise Governance: End-to-end auditability",
            ],
            False,
        ),
        (
            "comparison_table",
            "accent",
            "Contrast our platform directly against legacy manual workflows.",
            f"{name} vs. Legacy Status Quo",
            [
                "Deployment speed: Minutes vs. Months",
                "Brand & policy consistency: 100% automated vs. Manual reviews",
                "Maintenance overhead: Self-healing vs. Brittle scripts",
            ],
            False,
        ),
        (
            "quote_spotlight",
            "light",
            "Reinforce credibility with mission impact and customer proof.",
            f"“{brand.identity.mission or 'We empower teams to focus on high-leverage innovation.'}”",
            [
                f"Built for {audience}",
                "Proven across high-velocity production environments",
            ],
            False,
        ),
        (
            "closing_cta",
            "dark",
            "Drive immediate action with a clear next step.",
            f"Ready to Accelerate with {name}?",
            [
                "Launch your first autonomous workflow in under 15 minutes",
                f"Explore live documentation at {brand.source_url}",
            ],
            False,
        ),
    ]

    slides: list[SlideOutlineItem] = []
    count = max(3, min(slide_count, 10))
    for i in range(count):
        tpl = templates[i % len(templates)]
        layout_type = ALL_SLIDE_LAYOUTS[i % len(ALL_SLIDE_LAYOUTS)] if i >= len(templates) else tpl[0]  # type: ignore[assignment]
        slides.append(
            SlideOutlineItem(
                slide_id=f"slide-{i + 1}",
                slide_number=i + 1,
                layout_type=layout_type,  # type: ignore[arg-type]
                theme_variant=tpl[1],
                narrative_goal=tpl[2],
                headline_draft=tpl[3],
                key_points=tpl[4],
                needs_visual_generation=tpl[5],
            )
        )

    return PresentationOutline(
        title=f"{name} — {user_prompt.strip().capitalize()}",
        target_audience=audience,
        narrative_summary=(
            f"A {count}-slide {', '.join(brand.identity.tone_of_voice)} presentation for "
            f"{audience} demonstrating how {name} delivers {tagline.lower()}"
        ),
        slides=slides,
    )


def narrative_planner(state: PresentationState) -> dict[str, Any]:
    """Use Gemini 4 Argon (`gemini-4-argon`) to plan the slide-by-slide narrative outline."""
    brand = state["brand"]
    user_prompt = state.get("user_prompt", "Enterprise pitch deck")
    slide_count = state.get("slide_count", 7)
    qontext_context = state.get("qontext_context", "")

    system_prompt = (
        "You are the Lead Narrative Strategist powered by Gemini 4 Argon. "
        "Design a persuasive, high-converting presentation outline strictly tailored "
        "to the brand identity, learned presentation rules, and target audience. "
        "Always start with 'hero_title' on a 'dark' theme variant, ensure consecutive "
        "slides vary their layout_type and theme_variant, and end with 'closing_cta'."
    )
    human_prompt = (
        f"User Prompt: {user_prompt}\n"
        f"Target Slide Count: {slide_count}\n\n"
        f"Brand Identity: {brand.identity.model_dump_json(indent=2)}\n\n"
        f"Learned Presentation Rules: {brand.learned_preferences.presentation_rules}\n\n"
        f"Qontext Shared Memory:\n{qontext_context}"
    )

    outline = generate_structured(
        model_name=PLANNER_MODEL,
        system_prompt=system_prompt,
        user_prompt=human_prompt,
        schema=PresentationOutline,
        temperature=0.3,
    )
    if outline is None:
        outline = _fallback_outline(brand, user_prompt, slide_count)

    events = list(state.get("events", []))
    events.append(
        {
            "node": "narrative_planner",
            "model": PLANNER_MODEL,
            "status": "completed",
            "message": f"Planned {len(outline.slides)}-slide narrative arc ('{outline.title}') with {PLANNER_MODEL}.",
        }
    )

    return {
        "outline": outline,
        "events": events,
    }
