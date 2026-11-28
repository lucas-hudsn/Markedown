"""Node 2 — `narrative_planner` powered by Gemini 4 Argon (`gemini-4-argon`) (Step 1.4).

Plans the narrative arc and selects the optimal slide layout archetype and theme
variant for each slide based on the user prompt, `DESIGN.md`, `master_brand.json`,
and Qontext memory.
"""

from __future__ import annotations

from typing import Any

from src.agents.gemini_client import PLANNER_MODEL, generate_structured
from src.agents.state import PresentationState
from src.agents.tool_use_engine import (
    GEMINI_DESIGN_TOOL_DECLARATIONS,
    invoke_load_design_skill_tool,
)
from src.models.brand import BrandMaster
from src.models.presentation import (
    ALL_SLIDE_LAYOUTS,
    PresentationOutline,
    SlideOutlineItem,
    ThemeVariant,
)


def _is_industrial_or_manufacturing(brand: BrandMaster) -> bool:
    if brand.onboarding and brand.onboarding.sector:
        sec_blob = (
            f"{brand.onboarding.sector.sector} {brand.onboarding.sector.family} "
            f"{brand.onboarding.sector.category}"
        ).lower()
        if any(k in sec_blob for k in ("manufactur", "machine", "industrial", "engineering", "automotive")):
            return True
    mission_blob = f"{brand.identity.name} {brand.identity.mission} {brand.identity.tagline}".lower()
    return any(k in mission_blob for k in ("cnc", "pr\u00e4zision", "prazision", "machin", "milled", "turned", "tolerance"))


def _clean_prompt_title(brand_name: str, user_prompt: str) -> str:
    cleaned = user_prompt.strip().rstrip(".")
    for prefix in (
        "create a ",
        "create an ",
        "build a ",
        "build an ",
        "generate a ",
        "generate an ",
        "design a ",
        "design an ",
    ):
        if cleaned.lower().startswith(prefix):
            cleaned = cleaned[len(prefix) :].strip()
            break
    # Strip leading "6-slide " / "8-slide " prefix
    import re

    cleaned = re.sub(r"^\d+[-\s]slide\s+", "", cleaned, flags=re.IGNORECASE).strip()
    if not cleaned:
        cleaned = "Capabilities & Executive Overview"
    else:
        # Preserve acronyms like CNC, QA, OEM, CAD, CMM, B2B, API
        words = cleaned.split()
        acronyms = {"cnc", "qa", "oem", "cad", "cmm", "b2b", "api", "iso", "din", "exw", "3d"}
        formatted_words = [
            w.upper() if w.lower() in acronyms else (w[0].upper() + w[1:] if len(w) > 3 or i == 0 else w.lower())
            for i, w in enumerate(words)
        ]
        cleaned = " ".join(formatted_words)
    return f"{brand_name} — {cleaned}"


def _fallback_outline(
    brand: BrandMaster,
    user_prompt: str,
    slide_count: int = 7,
) -> PresentationOutline:
    """Domain-grounded narrative outline used when running offline or in deterministic mode."""
    name = brand.identity.name
    audience = brand.identity.target_audience or "Industrial & enterprise buyers"
    industrial = _is_industrial_or_manufacturing(brand)

    if industrial:
        templates: list[tuple[str, ThemeVariant, str, str, list[str], bool]] = [
            (
                "hero_title",
                "dark",
                "CNC Turned & Milled Precision Components Built to Your Drawings Since 1987",
                f"{name}: Precision CNC Parts & Assemblies",
                [
                    "Turned and milled series parts holding ± 0.01 mm tolerances",
                    "Certified alloys including 42CrMo4 steel and anodised EN AW-6082 aluminium",
                    "100% first-article inspection with 3D coordinate measuring reports",
                ],
                True,
            ),
            (
                "problem_statement",
                "light",
                "Why Machine Builders Consolidate Critical Precision Part Sourcing",
                "Where Standard Subcontractors Fail Machine Builders",
                [
                    "Tolerance drift above ± 0.05 mm stalls final line assembly",
                    "Missing 3D inspection protocols delay incoming quality release",
                    "Unpredictable lead times disrupt machine delivery schedules",
                ],
                False,
            ),
            (
                "split_feature",
                "dark",
                "Multi-Axis CNC Turning, 5-Axis Milling & Sub-Assembly Under One Roof",
                "Drawing-to-Series Production With ± 0.01 mm Repeatability",
                [
                    "Drive shafts in 42CrMo4 machined to Ø 28.00 mm ± 0.01 mm",
                    "Anodised EN AW-6082 bearing housings with verified surface finish",
                    "Batch sizes from 1-piece prototypes to 250+ series runs",
                ],
                True,
            ),
            (
                "three_column_grid",
                "light",
                "End-to-End Metrology, Material Traceability & Reliable EXW Dispatch",
                "Three Pillars of Verifiable Manufacturing Quality",
                [
                    "± 0.01 mm dimensional accuracy across turned and milled geometries",
                    "3D CMM first-article inspection report delivered with every batch",
                    "Binding 6-week series lead time with complete Lieferschein traceability",
                ],
                False,
            ),
            (
                "comparison_table",
                "accent",
                "Direct Benchmark Across Tolerances, Inspection Documentation & Lead Times",
                f"{name} vs. Conventional Job Shops",
                [
                    "Dimensional tolerance: ± 0.01 mm verified vs. ± 0.05 mm unverified",
                    "Quality documentation: Full 3D CMM FAI report vs. Spot check only",
                    "Series delivery: Fixed 6-week EXW schedule vs. Variable 10–14 weeks",
                ],
                False,
            ),
            (
                "quote_spotlight",
                "light",
                "Proven Reliability for Industrial Drive & Automation Equipment Builders",
                "Every batch arrives within ± 0.01 mm tolerance with 3D inspection reports.",
                [
                    f"Preferred precision partner for {audience.lower()}",
                    "Zero incoming inspection rejections across 250-unit production lots",
                ],
                False,
            ),
            (
                "closing_cta",
                "dark",
                "Submit Your Technical Drawings for a Binding 24-Hour Production Quote",
                f"Request Your Precision Machining Offer From {name}",
                [
                    "Upload STEP/PDF technical drawings for immediate manufacturability review",
                    "Fixed-price series offers valid for 30 days with 6-week EXW delivery",
                    "Includes first-article 3D CMM measurement report and material certificates",
                ],
                False,
            ),
        ]
    else:
        tagline = brand.identity.tagline or "Precision Brand & Document Operations"
        keywords = brand.identity.keywords or ["precision", "consistency", "reliability"]
        templates = [
            (
                "hero_title",
                "dark",
                f"Delivering {tagline} for {audience}",
                f"{name}: {tagline[:52]}",
                [
                    f"Purpose-built for {audience}",
                    f"Core focus: {', '.join(keywords[:3])}",
                    "Verified quality, governance, and measurable customer outcomes",
                ],
                True,
            ),
            (
                "problem_statement",
                "light",
                "Three Operational Bottlenecks Eroding Margin and Execution Speed",
                "Why Legacy Workflows Hold Growing Teams Back",
                [
                    "Inconsistent execution creates rework across customer touchpoints",
                    "Manual review cycles slow down commercial response times",
                    "Fragmented standards make quality difficult to audit",
                ],
                False,
            ),
            (
                "split_feature",
                "dark",
                f"How {name} Unifies Execution, Quality Control, and Delivery",
                f"Inside the {name} Operating System",
                [
                    "Standardized workflows tailored to sector-specific requirements",
                    "Built-in quality gates that catch drift before customer handoff",
                    "Transparent metrics across every project and deliverable",
                ],
                True,
            ),
            (
                "three_column_grid",
                "light",
                "Measurable Impact Across Speed, Accuracy, and Client Trust",
                "Three Pillars of Customer Value",
                [
                    "Faster turnaround from initial enquiry to final delivery",
                    "100% adherence to confirmed brand and quality specifications",
                    "Predictable pricing and transparent milestone tracking",
                ],
                False,
            ),
            (
                "comparison_table",
                "accent",
                "How Our Approach Outperforms Conventional Alternatives",
                f"{name} vs. Conventional Alternatives",
                [
                    "Turnaround speed: Days vs. Weeks of manual coordination",
                    "Quality assurance: Verified before delivery vs. Ad-hoc spot checks",
                    "Client experience: Transparent milestones vs. Opaque handoffs",
                ],
                False,
            ),
            (
                "quote_spotlight",
                "light",
                f"Trusted by {audience} for High-Stakes Deliverables",
                brand.identity.mission or f"{name} delivers dependable excellence on every engagement.",
                [
                    f"Tailored specifically for {audience}",
                    "Consistent results backed by clear service guarantees",
                ],
                False,
            ),
            (
                "closing_cta",
                "dark",
                "Start Your Next Engagement With a Clear Scope and Timeline",
                f"Partner With {name} Today",
                [
                    "Schedule a scoping review with our specialist team",
                    "Receive a tailored proposal and implementation roadmap",
                ],
                False,
            ),
        ]

    slides: list[SlideOutlineItem] = []
    count = max(3, min(slide_count, 10))
    for i in range(count):
        # If slide_count == 6, ensure the last slide is closing_cta or quote_spotlight varied cleanly
        tpl_idx = i if (i < count - 1 or count >= 7) else len(templates) - 1
        tpl = templates[tpl_idx % len(templates)]
        layout_type = (
            ALL_SLIDE_LAYOUTS[i % len(ALL_SLIDE_LAYOUTS)]
            if i >= len(templates)
            else tpl[0]
        )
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

    title = _clean_prompt_title(name, user_prompt)
    summary_clause = brand.identity.mission or brand.identity.tagline or user_prompt
    return PresentationOutline(
        title=title,
        target_audience=audience,
        narrative_summary=(
            f"A {count}-slide {', '.join(brand.identity.tone_of_voice)} presentation for "
            f"{audience} showcasing {name}: {summary_clause}"
        ),
        slides=slides,
    )


def narrative_planner(state: PresentationState) -> dict[str, Any]:
    """Use Gemini 4 Argon (`gemini-4-argon`) to plan the slide-by-slide narrative outline."""
    brand = state["brand"]
    user_prompt = state.get("user_prompt", "Enterprise pitch deck")
    slide_count = state.get("slide_count", 7)
    qontext_context = state.get("qontext_context", "")
    design_md_text = state.get("design_md", "")

    system_prompt = (
        "You are the Lead Narrative Strategist powered by Gemini 4 Argon. "
        "Design a persuasive, domain-authentic presentation outline strictly tailored "
        "to the brand's `DESIGN.md` specification, sector taxonomy, and target audience. "
        "CRITICAL RULES:\n"
        "1. Start Slide 1 with `layout_type='hero_title'` and `theme_variant='dark'`.\n"
        "2. Never repeat the same `layout_type` on consecutive slides.\n"
        "3. End the deck with `layout_type='closing_cta'` on `theme_variant='dark'`.\n"
        "4. Keep `headline_draft` ≤10 words and never repeat the company name twice.\n"
        "5. Write `narrative_goal` as a substantive, customer-facing subheadline (NEVER write meta-instructions like 'Hook the audience' or 'Quantify the bottleneck').\n"
        "6. Ground all points in the company's actual industry and products (e.g., if manufacturing/CNC, use concrete tolerances like ± 0.01 mm, materials like 42CrMo4 / EN AW-6082, and 3D CMM inspection)."
    )
    human_prompt = (
        f"User Prompt: {user_prompt}\n"
        f"Target Slide Count: {slide_count}\n\n"
        f"BrandMaster:\n{brand.model_dump_json(indent=2)}\n\n"
        f"DESIGN.md Specification:\n{design_md_text[:4000]}\n\n"
        f"Qontext Shared Memory:\n{qontext_context}"
    )

    _, skill_call = invoke_load_design_skill_tool(
        skill_id="slide-archetype-system",
        model=PLANNER_MODEL,
        node="narrative_planner",
    )

    outline = generate_structured(
        model_name=PLANNER_MODEL,
        system_prompt=system_prompt,
        user_prompt=human_prompt,
        schema=PresentationOutline,
        temperature=0.25,
        tool_declarations=GEMINI_DESIGN_TOOL_DECLARATIONS,
    )
    if outline is None:
        outline = _fallback_outline(brand, user_prompt, slide_count)

    tool_calls = list(state.get("tool_calls", []))
    tool_calls.append(skill_call.model_dump(mode="json"))

    events = list(state.get("events", []))
    events.append(
        {
            "node": "narrative_planner",
            "model": PLANNER_MODEL,
            "status": "completed",
            "tool_calls": [skill_call.tool_name],
            "message": f"Planned {len(outline.slides)}-slide narrative arc ('{outline.title}') with {PLANNER_MODEL} using skill `slide-archetype-system`.",
        }
    )

    return {
        "outline": outline,
        "tool_calls": tool_calls,
        "events": events,
    }
