"""Node 3 — `slide_designer` powered by Gemini 3.1 Flash (`gemini-3.1-flash`) (Step 1.4).

Populates the full `SlideDeck` AST from the `PresentationOutline` and `DESIGN.md`,
binding brand colors, typography, cards, comparison tables, and speaker notes, and
applying targeted revisions whenever `brand_critic` or `lint_artifact_against_design_md`
requests fixes.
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
from src.agents.nodes.planner import _is_industrial_or_manufacturing
from src.agents.state import PresentationState
from src.agents.tool_use_engine import (
    GEMINI_DESIGN_TOOL_DECLARATIONS,
    invoke_bind_slide_archetype_tool,
    invoke_resolve_sebastian_tokens_tool,
)
from src.design_tools.design_md import META_INSTRUCTION_PHRASES
from src.models.brand import BrandMaster
from src.models.presentation import (
    ALL_SLIDE_LAYOUTS,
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


def _sanitize_subheadline(raw_sub: str, brand: BrandMaster, layout_type: str) -> str:
    """Ensure planner meta-instructions never leak into rendered slide subheadlines."""
    cleaned = (raw_sub or "").strip()
    lower = cleaned.lower()
    if any(phrase in lower for phrase in META_INSTRUCTION_PHRASES) or not cleaned:
        if _is_industrial_or_manufacturing(brand):
            defaults = {
                "hero_title": "CNC Turned & Milled Precision Components Built to Your Drawings Since 1987",
                "problem_statement": "Why Machine Builders Consolidate Critical Precision Part Sourcing",
                "split_feature": "Multi-Axis CNC Turning, 5-Axis Milling & Sub-Assembly Under One Roof",
                "three_column_grid": "End-to-End Metrology, Material Traceability & Reliable EXW Dispatch",
                "comparison_table": "Direct Benchmark Across Tolerances, Inspection Documentation & Lead Times",
                "quote_spotlight": "Proven Reliability for Industrial Drive & Automation Equipment Builders",
                "closing_cta": "Submit Your Technical Drawings for a Binding 24-Hour Production Quote",
            }
        else:
            defaults = {
                "hero_title": brand.identity.tagline or f"Precision Execution for {brand.identity.target_audience}",
                "problem_statement": "Key Operational Challenges Facing Modern Organizations",
                "split_feature": f"Core Capabilities of {brand.identity.name}",
                "three_column_grid": "Measurable Outcomes Across Quality, Speed & Governance",
                "comparison_table": f"How {brand.identity.name} Compares Against Industry Standards",
                "quote_spotlight": f"Verified Impact for {brand.identity.target_audience}",
                "closing_cta": f"Next Steps to Partner With {brand.identity.name}",
            }
        return defaults.get(layout_type, brand.identity.tagline or "")
    return cleaned


def _build_slide_from_outline_item(
    item: SlideOutlineItem,
    brand: BrandMaster,
    fix_instruction: str | None = None,
) -> Slide:
    """Deterministically build a richly populated, domain-grounded `Slide` matching `DESIGN.md`."""
    name = brand.identity.name
    tone = ", ".join(brand.identity.tone_of_voice)
    colors = brand.visuals.colors
    industrial = _is_industrial_or_manufacturing(brand)

    bullets = [pt.strip() for pt in item.key_points[:4] if pt.strip()]
    headline = item.headline_draft.strip()
    # Ensure headline is <= 12 words and never truncated mid-word
    if len(headline.split()) > 12:
        headline = " ".join(headline.split()[:10]).rstrip(",;:")
    if fix_instruction and ("punch" in fix_instruction.lower() or "short" in fix_instruction.lower()):
        headline = " ".join(headline.split()[:8]).rstrip(",;:")

    subheadline = _sanitize_subheadline(item.narrative_goal, brand, item.layout_type)

    cards: list[SlideCard] = []
    comparison_rows: list[ComparisonRow] = []
    quote_author: str | None = None
    quote_role: str | None = None
    cta_label: str | None = None
    cta_url: str | None = None
    visual_prompt: str | None = None
    image_url: str | None = None

    if item.layout_type == "hero_title":
        if industrial:
            cta_label = "Request Technical Quote (A-2026)"
            cta_url = brand.source_url if brand.source_url != "https://example.com" else "mailto:angebot@mustermann-praezision.de"
            visual_prompt = (
                f"Precision CNC CAD engineering blueprint and 3D CMM inspection view for {name} "
                f"showing a 42CrMo4 drive shaft (Ø 28.00 mm ± 0.01 mm) and EN AW-6082 bearing housing "
                f"in Signal Blue {colors.primary}, deep navy {colors.secondary}, and Amber {colors.accent} tolerance callouts."
            )
        else:
            cta_label = f"Partner With {name}"
            cta_url = brand.source_url
            visual_prompt = (
                f"Executive architectural showcase for {name} in primary {colors.primary}, "
                f"secondary {colors.secondary}, and accent {colors.accent} highlights."
            )
        if brand.visuals.assets.hero_images:
            image_url = brand.visuals.assets.hero_images[0]

    elif item.layout_type == "problem_statement":
        if industrial:
            cards = [
                SlideCard(
                    title="Tolerance Drift in Assembly",
                    body="Unverified shaft and housing fits exceeding ± 0.05 mm force costly manual rework on the assembly line.",
                    metric=">0.05 mm",
                    icon_hint="precision",
                ),
                SlideCard(
                    title="Missing Metrology Proof",
                    body="Parts shipped without 3D CMM first-article inspection reports bottleneck incoming quality assurance.",
                    metric="0 FAI",
                    icon_hint="shield",
                ),
                SlideCard(
                    title="Unreliable Lead Times",
                    body="Fragmented turning, milling, and anodising subcontractors delay machine build schedules by weeks.",
                    metric="10–14 wks",
                    icon_hint="clock",
                ),
            ]
        else:
            cards = [
                SlideCard(
                    title="Inconsistent Standards",
                    body="Disparate document and operational workflows introduce brand and quality drift across teams.",
                    metric="42%",
                    icon_hint="alert",
                ),
                SlideCard(
                    title="Slow Review Cycles",
                    body="Manual handoffs and unverified templates delay critical client deliverables.",
                    metric="3.5x",
                    icon_hint="clock",
                ),
                SlideCard(
                    title="Compliance Exposure",
                    body="Lack of deterministic guardrails increases audit and quality assurance overhead.",
                    metric="68%",
                    icon_hint="shield",
                ),
            ]

    elif item.layout_type == "split_feature":
        if industrial:
            visual_prompt = (
                f"Technical cross-section schematic of {name} CNC turned 42CrMo4 drive shaft "
                f"(Ø 28.00 mm ± 0.01 mm, drawing 7741-B) and anodised EN AW-6082 bearing housing "
                f"(drawing 7802-A) framed in {colors.primary} with {colors.accent} datum callouts."
            )
        else:
            visual_prompt = (
                f"Structured system architecture diagram for {name} framed with {colors.primary} "
                f"surface, {colors.secondary} grid lines, and {colors.accent} focal indicators."
            )
        if brand.visuals.assets.hero_images:
            # Prefer a secondary metrology/CAD asset on split_feature when multiple curated images exist
            bg_cad = next(
                (bg.url for bg in brand.visuals.assets.background_images if bg.category == "technical_diagram"),
                None,
            )
            if bg_cad:
                image_url = bg_cad
            elif len(brand.visuals.assets.hero_images) > 1:
                image_url = brand.visuals.assets.hero_images[1]
            else:
                image_url = brand.visuals.assets.hero_images[0]

    elif item.layout_type == "three_column_grid":
        if industrial:
            cards = [
                SlideCard(
                    title="Micron-Level CNC Precision",
                    body="Turned and 5-axis milled components holding ± 0.01 mm repeatability across 250-unit production lots.",
                    metric="± 0.01 mm",
                    icon_hint="target",
                ),
                SlideCard(
                    title="3D CMM First-Article QA",
                    body="Every order ships with a calibrated 3D coordinate measuring report and EN 10204 3.1 material certificates.",
                    metric="100% 3D",
                    icon_hint="check",
                ),
                SlideCard(
                    title="Predictable EXW Delivery",
                    body="Fixed 6-week series lead time EXW Musterstadt including surface treatment, anodising, and sub-assembly.",
                    metric="6 Weeks",
                    icon_hint="truck",
                ),
            ]
        else:
            cards = [
                SlideCard(
                    title="Verified Quality Control",
                    body=f"Every deliverable is validated against {name}'s confirmed design and operational standards.",
                    metric="100%",
                    icon_hint="check",
                ),
                SlideCard(
                    title="Rapid Turnaround",
                    body="Streamlined execution from initial specification to approved client handoff.",
                    metric="3x Faster",
                    icon_hint="bolt",
                ),
                SlideCard(
                    title="Audit-Ready Provenance",
                    body="Complete traceability across tokens, specifications, and customer approvals.",
                    metric="Zero Drift",
                    icon_hint="shield",
                ),
            ]

    elif item.layout_type == "comparison_table":
        if industrial:
            comparison_rows = [
                ComparisonRow(
                    dimension="Machining Tolerance & Fit",
                    brand_value="± 0.01 mm verified on turned & milled fits (e.g. Ø 28.00 mm ± 0.01 mm)",
                    status_quo_value="± 0.05 mm standard shop tolerance requiring manual fitting",
                ),
                ComparisonRow(
                    dimension="Quality Assurance & Inspection",
                    brand_value="Full 3D CMM First-Article Inspection (FAI) report included",
                    status_quo_value="Manual caliper spot-checks without documented 3D protocol",
                ),
                ComparisonRow(
                    dimension="Alloys & Surface Finishing",
                    brand_value="Turnkey 42CrMo4 heat-treated steel & EN AW-6082 anodised assemblies",
                    status_quo_value="Single-operation machining with external finishing delays",
                ),
                ComparisonRow(
                    dimension="Lead Time & Commercial Terms",
                    brand_value="Binding 6-week delivery EXW Musterstadt · 30 days net",
                    status_quo_value="Unpredictable 10–14 week lead times with hidden surcharges",
                ),
            ]
        else:
            comparison_rows = [
                ComparisonRow(
                    dimension="Turnaround Time",
                    brand_value=f"Rapid, standardized delivery with {name}",
                    status_quo_value="Weeks of fragmented manual coordination",
                ),
                ComparisonRow(
                    dimension="Quality & Brand Consistency",
                    brand_value="100% verified against DESIGN.md & confirmed tokens",
                    status_quo_value="Ad-hoc templates prone to visual and policy drift",
                ),
                ComparisonRow(
                    dimension="Traceability & Governance",
                    brand_value="End-to-end provenance and measurable SLA guarantees",
                    status_quo_value="Opaque handoffs with manual QA bottlenecks",
                ),
            ]

    elif item.layout_type == "quote_spotlight":
        headline = headline.strip().strip("“”\"'")
        if industrial:
            quote_author = "Head of Strategic Procurement, Beispiel Antriebstechnik AG"
            quote_role = "Industrial Drive & Machine Building Partner (Order Lot: 250 Drive Assemblies)"
        else:
            quote_author = f"Executive Sponsor, {name} Client Partner"
            quote_role = brand.identity.target_audience or "Enterprise Operations Leadership"

    elif item.layout_type == "closing_cta":
        if industrial:
            cta_label = "Send Drawings for Offer (EXW Musterstadt)"
            cta_url = brand.source_url if brand.source_url != "https://example.com" else "https://example.com/terms"
        else:
            cta_label = f"Get Started With {name}"
            cta_url = brand.source_url

    return Slide(
        slide_id=item.slide_id,
        layout_type=item.layout_type,
        theme_variant=item.theme_variant,
        headline=headline,
        subheadline=subheadline,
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
            f"Present '{headline}' ({subheadline}) in {name}'s {tone} voice, emphasizing concrete proof points."
        ),
        brand_rationale=(
            f"DESIGN.md compliant `{item.layout_type}` on `{item.theme_variant}` surface using "
            f"primary `{colors.primary}`, accent `{colors.accent}`, and `{brand.visuals.typography.heading_font}` headings."
        ),
    )


def _post_process_deck(
    deck: SlideDeck,
    brand: BrandMaster,
    prior_tool_calls: list[dict[str, Any]] | None = None,
) -> tuple[SlideDeck, list[dict[str, Any]]]:
    """Enforce deterministic `DESIGN.md` structural invariants and bind Sebastian's DTCG tokens via tool calls."""
    token_bundle, tok_call = invoke_resolve_sebastian_tokens_tool(
        brand=brand,
        model=DESIGNER_MODEL,
        node="slide_designer",
    )
    deck.css_variables = brand.to_css_variables()
    deck.sebastian_tokens_summary = dict(tok_call.tokens_bound)
    all_calls: list[dict[str, Any]] = list(prior_tool_calls or [])
    all_calls.append(tok_call.model_dump(mode="json"))

    for idx, slide in enumerate(deck.slides):
        if idx == 0:
            slide.theme_variant = "dark"
        # Ensure consecutive slides never repeat layout_type
        if idx > 0 and slide.layout_type == deck.slides[idx - 1].layout_type:
            for candidate in ALL_SLIDE_LAYOUTS:
                if candidate != deck.slides[idx - 1].layout_type:
                    slide.layout_type = candidate
                    break
        slide.body_blocks = [b.strip() for b in slide.body_blocks[:4] if b.strip()]
        if len(slide.headline.split()) > 12:
            slide.headline = " ".join(slide.headline.split()[:10]).rstrip(",;:")
        slide.subheadline = _sanitize_subheadline(slide.subheadline, brand, slide.layout_type)
        if slide.layout_type == "quote_spotlight":
            slide.headline = slide.headline.strip().strip("“”\"'")
        # Strip any accidental onboarding rejected colors/fonts from visual_prompt
        if brand.onboarding and slide.visual_prompt:
            for bad_c in brand.onboarding.avoid.colors:
                slide.visual_prompt = slide.visual_prompt.replace(bad_c, brand.visuals.colors.primary)
                slide.visual_prompt = slide.visual_prompt.replace(bad_c.lower(), brand.visuals.colors.primary)

        bound_tokens, bind_call = invoke_bind_slide_archetype_tool(
            brand=brand,
            slide=slide,
            slide_number=idx + 1,
            model=DESIGNER_MODEL,
            node="slide_designer",
            token_bundle=token_bundle,
        )
        slide.skill_blueprint = f"slide-archetype-system:{slide.layout_type}"
        slide.token_bindings = bound_tokens
        all_calls.append(bind_call.model_dump(mode="json"))

    deck.tool_calls = all_calls
    return deck, all_calls


def _fallback_deck(
    brand: BrandMaster,
    outline: PresentationOutline,
    user_prompt: str,
    critique: BrandCritique | None = None,
    existing_deck_id: str | None = None,
    prior_tool_calls: list[dict[str, Any]] | None = None,
) -> tuple[SlideDeck, list[dict[str, Any]]]:
    fixes_by_slide: dict[str, str] = {}
    if critique and critique.violations:
        for v in critique.violations:
            fixes_by_slide[v.slide_id] = v.fix_instruction

    slides: list[Slide] = []
    for item in outline.slides:
        fix = fixes_by_slide.get(item.slide_id)
        slide = _build_slide_from_outline_item(item, brand, fix_instruction=fix)
        slides.append(slide)

    deck_id = existing_deck_id or f"deck-{brand.brand_id}-{uuid.uuid4().hex[:6]}"
    deck = SlideDeck(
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
    return _post_process_deck(deck, brand, prior_tool_calls=prior_tool_calls)


def slide_designer(state: PresentationState) -> dict[str, Any]:
    """Use Gemini 3.1 Flash (`gemini-3.1-flash`) to generate or revise the `SlideDeck` AST."""
    brand = state["brand"]
    outline = state["outline"]
    user_prompt = state.get("user_prompt", "Enterprise presentation")
    qontext_context = state.get("qontext_context", "")
    design_md_text = state.get("design_md", "")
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
        "Populate a complete, executive-ready `SlideDeck` AST from the approved `PresentationOutline`, "
        "`DESIGN.md` specification, and `BrandMaster`. "
        "STRICT GUARDRAILS:\n"
        "1. Max 4 bullets (`body_blocks`) per slide, ≤22 words per bullet, and ≤12 words per `headline`.\n"
        "2. Slide 1 must use `theme_variant='dark'`. Never repeat the same `layout_type` on consecutive slides.\n"
        "3. `subheadline` must be customer-facing copy — NEVER copy planner instructions like 'Hook the audience'.\n"
        "4. Populate `cards` (3 cards with concrete metrics) for `problem_statement` and `three_column_grid`, "
        "and `comparison_rows` (3–4 rows) for `comparison_table`.\n"
        "5. Never use any color or font listed in `onboarding.avoid`."
    )
    human_prompt = (
        f"User Prompt: {user_prompt}\n"
        f"Approved Outline:\n{outline.model_dump_json(indent=2)}\n\n"
        f"BrandMaster:\n{brand.model_dump_json(indent=2)}\n\n"
        f"DESIGN.md Specification:\n{design_md_text[:4500]}\n\n"
        f"Qontext Memory:\n{qontext_context}"
        f"{revision_note}"
    )

    prior_calls = list(state.get("tool_calls", []))
    deck = generate_structured(
        model_name=DESIGNER_MODEL,
        system_prompt=system_prompt,
        user_prompt=human_prompt,
        schema=SlideDeck,
        temperature=0.2,
        tool_declarations=GEMINI_DESIGN_TOOL_DECLARATIONS,
    )
    if deck is None:
        deck, updated_calls = _fallback_deck(
            brand=brand,
            outline=outline,
            user_prompt=user_prompt,
            critique=critique,
            existing_deck_id=existing_deck.deck_id if existing_deck else None,
            prior_tool_calls=prior_calls,
        )
    else:
        deck, updated_calls = _post_process_deck(deck, brand, prior_tool_calls=prior_calls)

    events = list(state.get("events", []))
    events.append(
        {
            "node": "slide_designer",
            "model": DESIGNER_MODEL,
            "status": "completed",
            "revision": revision_count,
            "tool_calls_count": len(updated_calls),
            "message": f"Designed {len(deck.slides)} tokenized slides for '{deck.title}' via skill slot tools ({DESIGNER_MODEL}).",
        }
    )

    return {
        "deck": deck,
        "tool_calls": updated_calls,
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
        "keeping strict alignment with `DESIGN.md` and `BrandMaster` rules (max 4 bullets, ≤12 word headline)."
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
        temperature=0.25,
    )
    if updated is not None:
        updated.slide_id = slide.slide_id
        updated.body_blocks = updated.body_blocks[:4]
        if len(updated.headline.split()) > 12:
            updated.headline = " ".join(updated.headline.split()[:10]).rstrip(",;:")
        if theme_variant:
            updated.theme_variant = theme_variant
        if layout_type:
            updated.layout_type = layout_type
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
        short_tail = cloned.headline.split(":")[-1].strip()
        cloned.headline = " ".join(f"{brand.identity.name}: {short_tail}".split()[:9])
        cloned.body_blocks = [b[:80] for b in cloned.body_blocks[:3]]
    else:
        cloned.subheadline = _sanitize_subheadline(cloned.subheadline, brand, cloned.layout_type)

    cloned.brand_rationale = (
        f"Regenerated slide '{cloned.slide_id}' per user feedback ('{instruction}') "
        f"on '{cloned.theme_variant}' theme."
    )
    return cloned
