"""Node 2 — `narrative_planner` powered by Gemini 4 Argon (`gemini-4-argon`) (Step 1.4).

Plans the narrative arc and selects the optimal slide layout archetype and theme
variant for each slide based on the user prompt, `DESIGN.md`, `master_brand.json`,
and Qontext memory.
"""

from __future__ import annotations

import logging
from typing import Any

from src.agents.gemini_client import PLANNER_MODEL, generate_structured
from src.agents.state import PresentationState
from src.agents.tool_use_engine import (
    GEMINI_DESIGN_TOOL_DECLARATIONS,
    invoke_load_design_skill_tool,
)
from src.design_tools.brand_context import is_cnc_machining_brand
from src.models.brand import BrandMaster
from src.models.presentation import (
    ALL_SUPPORTED_SLIDE_LAYOUTS,
    PresentationOutline,
    SlideOutlineItem,
    ThemeVariant,
)

logger = logging.getLogger(__name__)


def _is_editorial_modern_brand(brand: BrandMaster) -> bool:
    return (brand.visuals.layout_preferences.style_archetype or "").strip().lower() in {
        "editorial-modern",
        "bold-editorial",
        "editorial",
    }


def _is_voice_ai_brand(brand: BrandMaster) -> bool:
    blob = (
        f"{brand.brand_id} {brand.identity.name} {brand.identity.tagline} "
        f"{brand.identity.mission} {brand.onboarding.summary if brand.onboarding else ''}"
    ).lower()
    return any(k in blob for k in ("telli", "voice agent", "customer call", "conversational ai", "phone"))


def _load_sibling_presentation_design_system(brand_path: str | None) -> str:
    """Load Sebastian's per-document `design-systems/presentation.json` if sibling to `master_brand.json`."""
    if not brand_path:
        return ""
    from src.security import resolve_contained_path, resolve_safe_brand_path

    try:
        p = resolve_safe_brand_path(brand_path, allow_missing=True)
    except ValueError:
        return ""
    ds_dir = p.parent / "design-systems"
    for name in ("presentation.json", "pitch-deck.json"):
        try:
            candidate = resolve_contained_path(ds_dir, name)
        except ValueError:
            continue
        if candidate.exists():
            try:
                return candidate.read_text(encoding="utf-8")[:3200]
            except OSError as exc:
                logger.debug("Skipping unreadable presentation design system %s: %s", candidate, exc)
                continue
    return ""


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
        # Preserve domain acronyms like AI, B2C, CNC, QA, OEM, CAD, CMM, B2B, API, CRM, EU, GDPR
        words = cleaned.split()
        acronyms = {
            "ai", "b2c", "b2b", "saas", "crm", "ivr", "eu", "gdpr", "soc", "bdr",
            "cnc", "qa", "oem", "cad", "cmm", "api", "iso", "din", "exw", "3d",
        }
        brand_lower = brand_name.strip().lower()
        formatted_words = [
            brand_name if w.lower() == brand_lower
            else (w.upper() if w.lower() in acronyms else (w[0].upper() + w[1:] if len(w) > 3 or i == 0 else w.lower()))
            for i, w in enumerate(words)
        ]
        cleaned = " ".join(formatted_words)
    return f"{brand_name} — {cleaned}"


def _trim_words(text: str, max_words: int) -> str:
    """Trim copy cleanly on whole-word boundaries without mid-word ellipsis artifacts."""
    words = (text or "").strip().split()
    if len(words) <= max_words:
        return " ".join(words)
    return " ".join(words[:max_words]).rstrip(",;:-—–")


def _fallback_outline(
    brand: BrandMaster,
    user_prompt: str,
    slide_count: int = 7,
) -> PresentationOutline:
    """Domain-grounded narrative outline used when running offline or in deterministic mode."""
    name = brand.identity.name
    audience = brand.identity.target_audience or "Industrial & enterprise buyers"
    is_cnc = is_cnc_machining_brand(brand)

    if is_cnc:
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
    elif _is_voice_ai_brand(brand):
        templates = [
            (
                "hero_title",
                "dark",
                brand.identity.mission
                or "Bring intelligence and intention to every customer interaction.",
                f"Every customer call, handled by {name}.",
                [
                    "AI voice agents for high-volume European B2C teams",
                    "Real-time conversation and live CRM execution in one system",
                    "Live within weeks with GDPR and SOC 2 compliance",
                ],
                True,
            ),
            (
                "split_feature",
                "light",
                "Customer conversations shouldn’t end in hold music or forgotten context.",
                "AI that doesn’t just talk. It acts.",
                [
                    f"{name} resolves phone, WhatsApp, and SMS conversations end to end and logs every outcome in your CRM.",
                    "Teams go live in under three weeks, turning routine customer contact into booked appointments and revenue.",
                ],
                False,
            ),
            (
                "dark_pillars",
                "dark",
                "Every 10 minutes, 18 million conversations happen between businesses and consumers.",
                f"Why enterprises run on {name}",
                [
                    "A massive operational bottleneck: Millions of routine customer calls still wait on hold.",
                    "A product at the frontier: telli Duo pairs real-time voice with deep reasoning simultaneously.",
                    "Actions, not scripts: Books appointments, qualifies leads, and updates CRMs mid-call.",
                    "Built for Europe: 20+ languages, EU hosting, GDPR, SOC 2 Type II, and EU AI Act readiness.",
                ],
                False,
            ),
            (
                "social_proof_metrics",
                "light",
                "Proven across energy, telecom, retail, insurance, and real estate.",
                "The product is real.",
                [
                    "150+ companies across Europe",
                    ">10,000,000 calls placed for our customers",
                    ">95% customer AI acceptance",
                ],
                False,
            ),
            (
                "three_column_grid",
                "light",
                "Inbound and outbound voice, WhatsApp, and SMS unified in one system.",
                f"How {name} transforms customer operations.",
                [
                    "Pick up instantly: Zero hold queues, callbacks in seconds, 24/7 across peak surges",
                    "Act mid-conversation: Qualify inquiries, reschedule visits, and update CRM records live",
                    "Improve continuously: Use Charlie to test prompt changes across simulations before release",
                ],
                False,
            ),
            (
                "split_feature",
                "light",
                "Dual-model latency and self-serve iteration without an engineering sprint.",
                "Inside telli Duo & Charlie.",
                [
                    "telli Duo pairs a low-latency conversational voice model with an asynchronous reasoning model so callers can interrupt naturally with zero thinking pauses.",
                    "Charlie lets operations teams describe changes in plain language, verify them across simulated calls, and ship safely.",
                ],
                False,
            ),
            (
                "problem_statement",
                "light",
                "Built for high-contact B2C operations that value conversion and speed.",
                "Built for teams who measure outcomes, not minutes.",
                [
                    "High-volume inbound & outbound scheduling, renewals, and qualification",
                    "Teams ready to connect CRM and booking workflows directly",
                    "Operations leaders targeting +30% more appointments without linear headcount",
                    "European enterprises requiring GDPR, SOC 2, and EU hosting from day one",
                ],
                False,
            ),
            (
                "kpi_feature_split",
                "light",
                "Verified results from leading European B2C deployments.",
                "The numbers, up front.",
                [
                    "+30% more appointments booked per week (Enpal)",
                    "< 3 weeks from kickoff to live production calls (Sky)",
                    "10× call capacity without adding headcount (Engel & Völkers)",
                ],
                False,
            ),
            (
                "process_timeline",
                "light",
                "From first workflow brief to live enterprise calls in under three weeks.",
                "Go live in weeks, not quarters.",
                [
                    "Scope the first high-impact workflow and success KPIs",
                    "Configure voice persona, guardrails, and CRM/calendar integrations",
                    "Run automated simulations across edge cases with Charlie",
                    "Launch live traffic with continuous outcome analytics",
                ],
                False,
            ),
            (
                "comparison_table",
                "light",
                "",
                f"What sets {name} apart at every step.",
                [
                    "Real-time turn-taking with natural interruptions vs. brittle IVR menus",
                    "Direct CRM writes and browser execution mid-call vs. disconnected transcripts",
                    "Self-serve updates with Charlie simulations vs. months-long agency change requests",
                ],
                False,
            ),
            (
                "bento_grid",
                "light",
                "The operating principles behind every agent we ship.",
                "Five principles we build by.",
                [
                    "Every second counts: Now over later",
                    "Anti-midwit: Simple over sophisticated",
                    "Ownership: Ownership over shared responsibility",
                    "Hell yes or no: Conviction over compromise",
                    "Never blocked: Agency over complacency",
                ],
                False,
            ),
            (
                "closing_cta",
                "dark",
                brand.onboarding.vision if (brand.onboarding and brand.onboarding.vision) else "A world where every interaction is worth having.",
                "Get back in touch.",
                [
                    "Call a live telli agent and hear telli Duo in action",
                    "Book a 20-minute workflow scoping session with our team",
                    "Berlin HQ · Paris · EU Hosting",
                ],
                True,
            ),
        ]
    else:
        tagline = (brand.identity.tagline or "").strip() or "Verified Engineering & Operations"
        mission = (brand.identity.mission or "").strip()
        keywords = [k.strip() for k in (brand.identity.keywords or []) if k.strip()] or [
            "precision",
            "consistency",
            "reliability",
        ]
        pillars = list(brand.identity.messaging_pillars or [])
        profile = brand.identity.company_profile
        offerings = list(profile.flagship_offerings or []) if profile else []
        comps = list(brand.identity.competitor_positioning or [])
        certs = list(profile.certifications or []) if profile else []

        hero_headline = _trim_words(f"{name}: {tagline}", 9)
        hero_sub = _trim_words(mission or f"Delivering {tagline} for {audience}", 16)
        hero_points: list[str] = []
        for p in pillars[:3]:
            metric_suffix = f" ({p.example_metric})" if p.example_metric else ""
            hero_points.append(_trim_words(f"{p.title}{metric_suffix}: {p.value_claim or (p.proof_points[0] if p.proof_points else tagline)}", 18))
        if not hero_points and offerings:
            for off in offerings[:3]:
                spec = off.key_specs[0] if off.key_specs else (off.qa_standard or tagline)
                hero_points.append(_trim_words(f"{off.name}: {spec}", 18))
        if len(hero_points) < 3:
            hero_points.extend(
                [
                    _trim_words(f"Purpose-built for {audience}", 16),
                    _trim_words(f"Core capabilities: {', '.join(keywords[:3])}", 16),
                    "Verified quality, governance, and measurable operational outcomes",
                ]
            )
            hero_points = hero_points[:3]

        problem_points = [
            _trim_words(c.their_weakness, 18) for c in comps[:3] if c.their_weakness.strip()
        ]
        if len(problem_points) < 3:
            problem_points = [
                f"Fragmented legacy workflows slow execution for {audience.lower()}",
                "Manual review cycles and missing telemetry increase operational risk",
                "Inconsistent field and delivery standards erode schedule predictability",
            ]

        feature_points: list[str] = []
        for off in offerings[:3]:
            spec_str = "; ".join(off.key_specs[:2]) if off.key_specs else (off.qa_standard or tagline)
            feature_points.append(_trim_words(f"{off.name}: {spec_str}", 18))
        if not feature_points:
            for p in pillars[:3]:
                claim = p.value_claim or (p.proof_points[0] if p.proof_points else "")
                feature_points.append(_trim_words(f"{p.title}: {claim}" if claim else p.title, 18))
        if len(feature_points) < 3:
            feature_points = [
                f"Integrated platform engineered specifically for {audience.lower()}",
                "Built-in verification gates that catch drift before handoff",
                "Transparent operational metrics across every deployment and deliverable",
            ]

        pillar_points: list[str] = []
        for p in pillars[:3]:
            metric_bit = f"{p.example_metric} — " if p.example_metric else ""
            detail = p.value_claim or (p.proof_points[0] if p.proof_points else p.title)
            pillar_points.append(_trim_words(f"{metric_bit}{p.title}: {detail}", 18))
        if len(pillar_points) < 3:
            pillar_points = [
                "Faster turnaround from initial scoping to operational deployment",
                f"100% adherence to {name}'s confirmed technical and quality standards",
                "Predictable schedules with transparent milestone verification",
            ]

        compare_points = [
            _trim_words(f"{c.comparison_dimension}: {c.our_advantage} vs. {c.their_weakness}", 20)
            for c in comps[:3]
            if c.our_advantage.strip() and c.their_weakness.strip()
        ]
        if len(compare_points) < 3:
            compare_points = [
                f"Execution speed: Standardized {name} delivery vs. Slow manual coordination",
                "Quality assurance: Verified before deployment vs. Ad-hoc spot checks",
                "Operational visibility: Transparent metrics vs. Opaque handoffs",
            ]

        quote_headline = _trim_words(
            mission or (pillars[0].value_claim if pillars and pillars[0].value_claim else f"{name} delivers dependable excellence on every engagement."),
            11,
        )
        closing_points = [
            "Schedule a technical scoping review with our specialist team",
            "Receive a tailored architecture proposal and deployment roadmap",
        ]
        if certs:
            closing_points.append(_trim_words(f"Certified compliance: {', '.join(certs[:2])}", 16))
        elif profile and profile.headquarters:
            closing_points.append(_trim_words(f"Headquarters: {profile.headquarters}", 16))

        templates = [
            (
                "hero_title",
                "dark",
                hero_sub,
                hero_headline,
                hero_points,
                True,
            ),
            (
                "problem_statement",
                "light",
                f"Key Operational Bottlenecks Facing {audience}",
                "Why Legacy Approaches Hold Modern Teams Back",
                problem_points,
                False,
            ),
            (
                "split_feature",
                "dark",
                _trim_words(f"How {name} Unifies Execution, Verification, and Delivery", 14),
                _trim_words(f"Inside the {name} Architecture", 8),
                feature_points,
                True,
            ),
            (
                "three_column_grid",
                "light",
                "Measurable Impact Across Performance, Reliability, and Governance",
                f"Three Pillars of {name} Value",
                pillar_points,
                False,
            ),
            (
                "comparison_table",
                "accent",
                f"Direct Benchmark: {name} Against Conventional Alternatives",
                _trim_words(f"{name} vs. Conventional Alternatives", 8),
                compare_points,
                False,
            ),
            (
                "quote_spotlight",
                "light",
                f"Trusted by {audience} for High-Stakes Operations",
                quote_headline,
                [
                    _trim_words(f"Tailored specifically for {audience}", 16),
                    "Consistent results backed by verifiable performance metrics",
                ],
                False,
            ),
            (
                "closing_cta",
                "dark",
                "Start Your Next Engagement With a Clear Scope and Timeline",
                _trim_words(f"Partner With {name} Today", 8),
                closing_points,
                False,
            ),
        ]

    slides: list[SlideOutlineItem] = []
    count = max(3, min(slide_count, 13))
    for i in range(count):
        tpl_idx = i if (i < count - 1 or count >= len(templates)) else len(templates) - 1
        tpl = templates[tpl_idx % len(templates)]
        layout_type = (
            ALL_SUPPORTED_SLIDE_LAYOUTS[i % len(ALL_SUPPORTED_SLIDE_LAYOUTS)]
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
    sibling_ds = _load_sibling_presentation_design_system(state.get("brand_path"))
    is_editorial = _is_editorial_modern_brand(brand)

    archetype_guidance = (
        "Available layout_type values for editorial-modern decks: "
        "'hero_title' (Slide 1 full-bleed feathered art cover), "
        "'split_feature' (asymmetric statement + floating white card / product UI), "
        "'dark_pillars' (full-bleed brand-black 4-column showcase with trust strip), "
        "'social_proof_metrics' (two-tone headline + 4x2 customer logo grid + giant KPIs), "
        "'three_column_grid' (3 white pillar cards with colored badges + hairline footnotes), "
        "'problem_statement' (2-column elevated white vs recessed contrast fit/comparison), "
        "'kpi_feature_split' (2 stacked big-number white cards + dark anchor spec card), "
        "'process_timeline' (serif headline + 4 progressive step cards with dark Step 4), "
        "'comparison_table' (clean minimal hairline evaluation matrix), "
        "'bento_grid' (3x2 principles bento with editorial photo tile + dark anchor tile), "
        "'quote_spotlight', and 'closing_cta' (last slide full-bleed horizon art + frosted glass card). "
        "Mix these generously so the deck feels like a studio-designed publication — include dark_pillars, "
        "social_proof_metrics, kpi_feature_split, process_timeline, comparison_table, and bento_grid when slide_count >= 8."
        if is_editorial
        else "Available layout_type values: 'hero_title', 'problem_statement', 'split_feature', "
        "'three_column_grid', 'comparison_table', 'quote_spotlight', 'closing_cta'."
    )

    system_prompt = (
        "You are the Lead Narrative Strategist powered by Gemini 4 Argon. "
        "Design a persuasive, domain-authentic presentation outline strictly tailored "
        "to the brand's `DESIGN.md` specification, per-document presentation design system, sector taxonomy, and target audience. "
        f"{archetype_guidance}\n"
        "CRITICAL RULES:\n"
        "1. Start Slide 1 with `layout_type='hero_title'` and `theme_variant='dark'`.\n"
        "2. Never repeat the same `layout_type` on consecutive slides.\n"
        "3. End the deck with `layout_type='closing_cta'` on `theme_variant='dark'`.\n"
        "4. Keep `headline_draft` crisp (≤10 words), sharp, and editorial — never repeat the company name twice.\n"
        "5. Write `narrative_goal` as a substantive, customer-facing editorial subtitle (NEVER write meta-instructions like 'Hook the audience' or 'Quantify the bottleneck').\n"
        "6. Ground all points in concrete facts, real product capabilities, customer proof, and verified metrics."
    )
    sibling_block = (
        f"\n\nPer-Document Presentation Design System (from Onboarding):\n{sibling_ds}"
        if sibling_ds
        else ""
    )
    human_prompt = (
        f"User Prompt: {user_prompt}\n"
        f"Target Slide Count: {slide_count}\n\n"
        f"BrandMaster:\n{brand.model_dump_json(indent=2)}\n\n"
        f"DESIGN.md Specification:\n{design_md_text[:4000]}"
        f"{sibling_block}\n\n"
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
