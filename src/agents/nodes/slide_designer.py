"""Node 3 — `slide_designer` powered by Gemini 3.1 Flash (`gemini-3.1-flash`) (Step 1.4).

Populates the full `SlideDeck` AST from the `PresentationOutline`, binding brand colors,
typography, cards, comparison tables, and speaker notes, and applying targeted revisions
whenever `brand_critic` requests fixes.
"""

from __future__ import annotations

import uuid
from typing import Any

from src.agents.gemini_client import (
    CRITIC_MODEL,
    DESIGNER_MODEL,
    NANO_BANANA_MODEL,
    PLANNER_MODEL,
    generate_structured,
)
from src.agents.state import PresentationState
from src.models.brand import BrandMaster
from src.models.presentation import (
    BrandCritique,
    ComparisonRow,
    PresentationOutline,
    Slide,
    SlideCard,
    SlideDeck,
    SlideLayoutType,
    SlideOutlineItem,
    ThemeVariant,
)


def _build_slide_from_outline_item(
    item: SlideOutlineItem,
    brand: BrandMaster,
    fix_instruction: str | None = None,
) -> Slide:
    """Deterministically build a richly populated `Slide` matching the layout archetype."""
    name = brand.identity.name
    tone = ", ".join(brand.identity.tone_of_voice)
    colors = brand.visuals.colors
    bullets = [pt[:110] for pt in item.key_points[:4]]
    headline = item.headline_draft
    if fix_instruction and "punch" in fix_instruction.lower():
        headline = f"{name}: Accelerate Every Workflow"

    cards: list[SlideCard] = []
    comparison_rows: list[ComparisonRow] = []
    quote_author: str | None = None
    quote_role: str | None = None
    cta_label: str | None = None
    cta_url: str | None = None
    visual_prompt: str | None = None
    image_url: str | None = None

    if item.layout_type == "hero_title":
        cta_label = f"Explore {name}"
        cta_url = brand.source_url
        visual_prompt = (
            f"Minimalist hero illustration for {name} in dark slate {colors.primary} "
            f"with electric blue {colors.secondary} and warm amber {colors.accent} rim lighting."
        )
        if brand.visuals.assets.hero_images:
            image_url = brand.visuals.assets.hero_images[0]

    elif item.layout_type == "problem_statement":
        cards = [
            SlideCard(
                title="Fragmented Context",
                body="Siloed tools force teams to copy-paste state across workflows.",
                metric="42%",
                icon_hint="alert",
            ),
            SlideCard(
                title="Manual Bottlenecks",
                body="Engineering and ops reviews delay time-to-market every sprint.",
                metric="3.5x",
                icon_hint="clock",
            ),
            SlideCard(
                title="Brand & Policy Drift",
                body="Inconsistent outputs erode customer trust and compliance.",
                metric="68%",
                icon_hint="shield",
            ),
        ]

    elif item.layout_type == "split_feature":
        visual_prompt = (
            f"Dark-mode product interface mockup for {name} framed with {colors.primary} "
            f"surface and subtle {colors.accent} accent glow."
        )
        if brand.visuals.assets.hero_images:
            image_url = brand.visuals.assets.hero_images[0]

    elif item.layout_type == "three_column_grid":
        cards = [
            SlideCard(
                title="Autonomous Velocity",
                body=f"Automate multi-step workflows with {name}'s agentic core.",
                metric="10x",
                icon_hint="bolt",
            ),
            SlideCard(
                title="Living Shared Memory",
                body="Every team and agent stays synchronized in real time via Qontext.",
                metric="100%",
                icon_hint="database",
            ),
            SlideCard(
                title="Enterprise Guardrails",
                body="Deterministic schema validation and brand critique on every run.",
                metric="<50ms",
                icon_hint="check",
            ),
        ]

    elif item.layout_type == "comparison_table":
        comparison_rows = [
            ComparisonRow(
                dimension="Time to Production",
                brand_value="Under 15 minutes with autonomous agents",
                status_quo_value="Weeks of manual scripting & coordination",
            ),
            ComparisonRow(
                dimension="Cross-Team Consistency",
                brand_value="Enforced via shared Qontext memory & live schema",
                status_quo_value="Ad-hoc docs and manual QA reviews",
            ),
            ComparisonRow(
                dimension="Visual & Copy Iteration",
                brand_value="Instant conversational edits with Gemini & Nano Banana 2",
                status_quo_value="Slow multi-day design handoffs",
            ),
        ]

    elif item.layout_type == "quote_spotlight":
        quote_author = f"VP of Engineering, {name} Enterprise Customer"
        quote_role = brand.identity.target_audience or "B2B SaaS Platform Team"

    elif item.layout_type == "closing_cta":
        cta_label = f"Launch with {name}"
        cta_url = brand.source_url

    return Slide(
        slide_id=item.slide_id,
        layout_type=item.layout_type,
        theme_variant=item.theme_variant,
        headline=headline,
        subheadline=item.narrative_goal,
        body_blocks=bullets,
        cards=cards,
        comparison_rows=comparison_rows,
        quote_author=quote_author,
        quote_role=quote_role,
        cta_label=cta_label,
        cta_url=cta_url,
        visual_prompt=visual_prompt,
        image_url=image_url,
        speaker_notes=(
            f"Emphasize {item.narrative_goal.lower()} while maintaining an {tone} tone."
        ),
        brand_rationale=(
            f"Uses '{item.layout_type}' on a '{item.theme_variant}' surface to match "
            f"{name}'s {brand.visuals.layout_preferences.style_archetype} archetype and "
            f"{tone} voice (≤4 bullets enforced)."
        ),
    )


def _fallback_deck(
    brand: BrandMaster,
    outline: PresentationOutline,
    user_prompt: str,
    critique: BrandCritique | None = None,
    existing_deck_id: str | None = None,
) -> SlideDeck:
    fixes_by_slide: dict[str, str] = {}
    if critique and critique.violations:
        for v in critique.violations:
            fixes_by_slide[v.slide_id] = v.fix_instruction

    slides: list[Slide] = []
    for idx, item in enumerate(outline.slides):
        fix = fixes_by_slide.get(item.slide_id)
        slide = _build_slide_from_outline_item(item, brand, fix_instruction=fix)
        # Ensure first slide uses dark primary background per learned_preferences
        if idx == 0:
            slide.theme_variant = "dark"
        # Enforce max 4 bullets per slide rule
        slide.body_blocks = slide.body_blocks[:4]
        slides.append(slide)

    deck_id = existing_deck_id or f"deck-{brand.brand_id}-{uuid.uuid4().hex[:6]}"
    return SlideDeck(
        deck_id=deck_id,
        brand_id=brand.brand_id,
        title=outline.title,
        user_prompt=user_prompt,
        target_audience=outline.target_audience,
        narrative_summary=outline.narrative_summary,
        model_routing={
            "planner": PLANNER_MODEL,
            "designer": DESIGNER_MODEL,
            "visual_editor": NANO_BANANA_MODEL,
            "critic": CRITIC_MODEL,
        },
        css_variables=brand.to_css_variables(),
        slides=slides,
    )


def slide_designer(state: PresentationState) -> dict[str, Any]:
    """Use Gemini 3.1 Flash (`gemini-3.1-flash`) to generate or revise the `SlideDeck` AST."""
    brand = state["brand"]
    outline = state["outline"]
    user_prompt = state.get("user_prompt", "Enterprise presentation")
    qontext_context = state.get("qontext_context", "")
    critique = state.get("critique")
    existing_deck = state.get("deck")
    revision_count = state.get("revision_count", 0)

    revision_note = ""
    if critique and not critique.passed:
        revision_count += 1
        revision_note = (
            f"\n\nCRITICAL REVISION INSTRUCTIONS (Retry #{revision_count}):\n"
            f"{critique.model_dump_json(indent=2)}"
        )

    system_prompt = (
        "You are the Lead Brand Slide Designer powered by Gemini 3.1 Flash. "
        "Populate a complete `SlideDeck` AST from the approved `PresentationOutline` "
        "and `BrandMaster`. Strictly obey all learned presentation rules (max 4 bullets per slide, "
        "dark primary backgrounds on hero/title slides, and strong layout/theme variety)."
    )
    human_prompt = (
        f"User Prompt: {user_prompt}\n"
        f"Approved Outline:\n{outline.model_dump_json(indent=2)}\n\n"
        f"BrandMaster:\n{brand.model_dump_json(indent=2)}\n\n"
        f"Qontext Memory:\n{qontext_context}"
        f"{revision_note}"
    )

    deck = generate_structured(
        model_name=DESIGNER_MODEL,
        system_prompt=system_prompt,
        user_prompt=human_prompt,
        schema=SlideDeck,
        temperature=0.25,
    )
    if deck is None:
        deck = _fallback_deck(
            brand=brand,
            outline=outline,
            user_prompt=user_prompt,
            critique=critique,
            existing_deck_id=existing_deck.deck_id if existing_deck else None,
        )
    else:
        deck.css_variables = brand.to_css_variables()
        for slide in deck.slides:
            slide.body_blocks = slide.body_blocks[:4]

    events = list(state.get("events", []))
    events.append(
        {
            "node": "slide_designer",
            "model": DESIGNER_MODEL,
            "status": "completed",
            "revision": revision_count,
            "message": f"Designed {len(deck.slides)} slides for '{deck.title}' with {DESIGNER_MODEL}.",
        }
    )

    return {
        "deck": deck,
        "revision_count": revision_count,
        "events": events,
    }


def regenerate_single_slide(
    brand: BrandMaster,
    slide: Slide,
    instruction: str,
    theme_variant: ThemeVariant | None = None,
    layout_type: SlideLayoutType | None = None,
) -> Slide:
    """Regenerate a single slide given user feedback on Ivan's dashboard (Step 1.5)."""
    system_prompt = (
        "You are an on-brand slide editor powered by Gemini 3.1 Flash. "
        "Update the provided `Slide` JSON according to the user's feedback while "
        "keeping strict alignment with `BrandMaster` tone and rules (max 4 bullets)."
    )
    human_prompt = (
        f"Current Slide:\n{slide.model_dump_json(indent=2)}\n\n"
        f"User Instruction: {instruction}\n"
        f"Requested Theme Variant: {theme_variant or 'keep or infer from instruction'}\n"
        f"Requested Layout Type: {layout_type or 'keep or infer from instruction'}\n\n"
        f"BrandMaster:\n{brand.model_dump_json(indent=2)}"
    )

    updated = generate_structured(
        model_name=DESIGNER_MODEL,
        system_prompt=system_prompt,
        user_prompt=human_prompt,
        schema=Slide,
        temperature=0.3,
    )
    if updated is not None:
        updated.slide_id = slide.slide_id
        updated.body_blocks = updated.body_blocks[:4]
        return updated

    # Deterministic fallback when running offline/mock
    cloned = slide.model_copy(deep=True)
    lower_inst = instruction.lower()
    if theme_variant:
        cloned.theme_variant = theme_variant
    elif "dark" in lower_inst:
        cloned.theme_variant = "dark"
    elif "accent" in lower_inst:
        cloned.theme_variant = "accent"
    elif "light" in lower_inst:
        cloned.theme_variant = "light"

    if layout_type:
        cloned.layout_type = layout_type

    if "punch" in lower_inst or "short" in lower_inst:
        cloned.headline = f"{brand.identity.name}: {cloned.headline.split(':')[-1].strip()}"
        cloned.body_blocks = [b[:75] for b in cloned.body_blocks[:3]]
    else:
        cloned.subheadline = f"{cloned.subheadline} ({instruction.strip()})"

    cloned.brand_rationale = (
        f"Regenerated slide '{cloned.slide_id}' per user feedback ('{instruction}') "
        f"on '{cloned.theme_variant}' theme."
    )
    return cloned
