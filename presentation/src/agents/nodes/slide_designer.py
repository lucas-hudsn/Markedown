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
from src.agents.nodes.planner import (
    _is_editorial_modern_brand,
    _is_voice_ai_brand,
    _load_sibling_presentation_design_system,
)
from src.agents.state import PresentationState
from src.agents.tool_use_engine import (
    GEMINI_DESIGN_TOOL_DECLARATIONS,
    invoke_bind_slide_archetype_tool,
    invoke_resolve_sebastian_tokens_tool,
)
from src.design_tools.brand_context import is_cnc_machining_brand
from src.design_tools.design_md import META_INSTRUCTION_PHRASES
from src.models.brand import BrandMaster
from src.models.presentation import (
    ALL_SLIDE_LAYOUTS,
    ALL_SUPPORTED_SLIDE_LAYOUTS,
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
        if is_cnc_machining_brand(brand):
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
    is_cnc = is_cnc_machining_brand(brand)
    voice_ai = _is_voice_ai_brand(brand)
    editorial = _is_editorial_modern_brand(brand)

    bullets = [pt.strip() for pt in item.key_points[:4] if pt.strip()]
    headline = item.headline_draft.strip()
    # Ensure headline is <= 12 words and never truncated mid-word
    if len(headline.split()) > 12:
        headline = " ".join(headline.split()[:10]).rstrip(",;:")
    if fix_instruction and ("punch" in fix_instruction.lower() or "short" in fix_instruction.lower()):
        headline = " ".join(headline.split()[:8]).rstrip(",;:")

    subheadline = _sanitize_subheadline(item.narrative_goal, brand, item.layout_type)

    eyebrow = ""
    headline_accent = ""
    headline_serif = False
    metadata_line = ""
    cards: list[SlideCard] = []
    comparison_rows: list[ComparisonRow] = []
    table_headers: list[str] = []
    footnote_columns: list[dict[str, str]] = []
    proof_logos: list[dict[str, str]] = []
    big_metrics: list[dict[str, str]] = []
    dark_panel_title = ""
    dark_panel_rows: list[dict[str, str]] = []
    trust_groups: list[dict[str, Any]] = []
    contrast_left_title = ""
    contrast_left_bullets: list[str] = []
    contrast_right_title = ""
    contrast_right_bullets: list[str] = []
    contact_lines: list[str] = []
    footer_note = ""
    visual_card_type: str | None = None
    quote_author: str | None = None
    quote_role: str | None = None
    cta_label: str | None = None
    cta_url: str | None = None
    visual_prompt: str | None = None
    image_url: str | None = None

    if item.layout_type == "hero_title":
        if is_cnc:
            eyebrow = "OVERVIEW & SPECIFICATIONS"
            cta_label = "Request Technical Quote (A-2026)"
            cta_url = brand.source_url if brand.source_url != "https://example.com" else "mailto:angebot@mustermann-praezision.de"
            visual_prompt = (
                f"Precision CNC CAD engineering blueprint and 3D CMM inspection view for {name} "
                f"showing a 42CrMo4 drive shaft (Ø 28.00 mm ± 0.01 mm) and EN AW-6082 bearing housing "
                f"in Signal Blue {colors.primary}, deep navy {colors.secondary}, and Amber {colors.accent} tolerance callouts."
            )
        elif voice_ai:
            eyebrow = "ENTERPRISE OVERVIEW"
            metadata_line = "BERLIN · PARIS  |  NOVEMBER 2026"
            cta_label = "Book a live agent call"
            cta_url = brand.source_url
            visual_prompt = (
                "Painterly European impressionist digital gouache landscape illustration of a calm figure in a crisp white linen shirt "
                "and dark tailored trousers walking through sunlit golden-orange meadow grass toward a small cypress grove on rolling hills, "
                "under a clear vivid cobalt-to-periwinkle blue sky transitioning to soft warm apricot mist on the far right horizon, "
                "studio editorial book cover aesthetic, zero text, zero logos, no watermarks"
            )
        else:
            eyebrow = "EXECUTIVE OVERVIEW"
            metadata_line = "NOVEMBER 2026"
            cta_label = f"Partner With {name}"
            cta_url = brand.source_url
            visual_prompt = (
                f"Editorial sunlit architectural landscape artwork for {name} harmonized with {colors.primary}, "
                f"{colors.secondary}, and warm {colors.accent} accents, soft light on right side, zero text"
            )
        if brand.visuals.assets.background_images:
            hero_bg = next(
                (bg.url for bg in brand.visuals.assets.background_images if bg.category == "hero_photo"),
                None,
            )
            if hero_bg:
                image_url = hero_bg
        if not image_url and brand.visuals.assets.hero_images:
            image_url = brand.visuals.assets.hero_images[0]

    elif item.layout_type == "dark_pillars":
        eyebrow = f"WHY {name.upper()}"
        if voice_ai:
            cards = [
                SlideCard(
                    metric="01",
                    title="A massive market",
                    body="Businesses still talk to their customers by phone at enormous scale. Every routine call is work AI can now resolve.",
                ),
                SlideCard(
                    metric="02",
                    title="A product at the frontier",
                    body="telli Duo pairs a real-time voice model with a thinking model, so agents speak and reason simultaneously.",
                ),
                SlideCard(
                    metric="03",
                    title="Actions, not scripts",
                    body="Agents book appointments, qualify inquiries, operate legacy browser tools, and write outcomes straight into your CRM.",
                ),
                SlideCard(
                    metric="04",
                    title="Built for Europe",
                    body="20+ natural languages, EU-hosted infrastructure, GDPR, SOC 2 Type II, and EU AI Act readiness from day one.",
                ),
            ]
            trust_groups = [
                {"label": "TEAM WITH EXPERIENCE FROM", "items": ["McKinsey & Company", "N26", "PolyAI", "Stanford"]},
                {"label": "BACKED BY", "items": ["Y Combinator", "Cherry Ventures", "redalpine"]},
            ]
        else:
            cards = [
                SlideCard(metric=f"{i:02d}", title=f"Pillar {i}", body=pt)
                for i, pt in enumerate(bullets[:4], start=1)
            ]

    elif item.layout_type == "social_proof_metrics":
        if voice_ai:
            headline = "The product is real."
            headline_accent = "Leading B2C companies already run on telli."
            proof_logos = [
                {"name": "sky"},
                {"name": "Telefónica"},
                {"name": "VIESSMANN"},
                {"name": "Enpal"},
                {"name": "wüstenrot"},
                {"name": "Vaillant"},
                {"name": "HORNBACH"},
                {"name": "Verivox"},
            ]
            big_metrics = [
                {"value": "150+", "label": "companies across Europe"},
                {"value": ">10,000,000", "label": "calls placed for our customers"},
            ]
        else:
            headline_accent = "Trusted by leading teams worldwide."
            big_metrics = [
                {"value": "100+", "label": "enterprise deployments"},
                {"value": "99.9%", "label": "verified consistency"},
            ]

    elif item.layout_type == "problem_statement":
        if is_cnc:
            eyebrow = "OPERATIONAL REQUIREMENTS"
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
        elif voice_ai or editorial:
            eyebrow = "WHERE TELLI FITS" if voice_ai else "WHY CHANGE NOW"
            contrast_left_title = "BUILT FOR TEAMS THAT" if voice_ai else f"WITH {name.upper()}"
            contrast_left_bullets = (
                [
                    "Run high-volume inbound service or outbound B2C qualification across phone, WhatsApp, and SMS",
                    "Want immediate callbacks in seconds and zero hold queues during peak hours",
                    "Measure outcomes — booked appointments, resolved tickets, and clean CRM logs — not minutes talked",
                    "Operate under strict European privacy standards (GDPR, SOC 2 Type II, EU hosting)",
                ]
                if voice_ai
                else bullets[:4]
            )
            contrast_right_title = "LEGACY APPROACHES"
            contrast_right_bullets = (
                [
                    "Force customers through rigid keypad IVR trees and long hold queues",
                    "Depend on static chatbots that forget context and cannot act inside operational systems",
                    "Require six-month custom IT integrations before a single call goes live",
                    "Treat customer contact as a sunk cost center rather than a conversion engine",
                ]
                if voice_ai
                else [
                    "Slow manual handoffs and inconsistent customer touchpoints",
                    "Fragmented tooling with zero audit trail or quality gates",
                    "Long agency cycles to update basic customer workflows",
                ]
            )
        else:
            eyebrow = "OPERATIONAL CHALLENGES"
            comps = list(brand.identity.competitor_positioning or [])
            if len(comps) >= 3:
                icon_cycle = ("alert", "clock", "shield")
                cards = [
                    SlideCard(
                        title=comp.comparison_dimension or f"Challenge {idx + 1}",
                        body=comp.their_weakness or bullets[idx] if idx < len(bullets) else comp.their_weakness,
                        metric=f"0{idx + 1}",
                        icon_hint=icon_cycle[idx % len(icon_cycle)],
                    )
                    for idx, comp in enumerate(comps[:3])
                ]
            else:
                cards = [
                    SlideCard(
                        title="Inconsistent Standards",
                        body="Disparate operational workflows introduce execution and quality drift across teams.",
                        metric="42%",
                        icon_hint="alert",
                    ),
                    SlideCard(
                        title="Slow Review Cycles",
                        body="Manual handoffs and unverified processes delay critical client deliverables.",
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
        if is_cnc:
            eyebrow = "TECHNICAL CAPABILITIES & TOLERANCES"
            visual_prompt = (
                f"Technical cross-section schematic of {name} CNC turned 42CrMo4 drive shaft "
                f"(Ø 28.00 mm ± 0.01 mm, drawing 7741-B) and anodised EN AW-6082 bearing housing "
                f"(drawing 7802-A) framed in {colors.primary} with {colors.accent} datum callouts."
            )
        elif voice_ai:
            is_duo_slide = "duo" in headline.lower() or "charlie" in headline.lower()
            if is_duo_slide:
                eyebrow = "CONVERSATION ARCHITECTURE"
                visual_card_type = "duo_assistant_ui"
            else:
                eyebrow = "WHAT IS TELLI"
                visual_card_type = "voice_workflow_ui"
        else:
            eyebrow = "THE PLATFORM"
            visual_prompt = (
                f"Structured editorial product showcase for {name} framed with {colors.primary} "
                f"and {colors.accent} accents on clean {colors.background} canvas, zero text"
            )
        if not visual_card_type and brand.visuals.assets.hero_images:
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
        if is_cnc:
            eyebrow = "QUALITY ASSURANCE & DELIVERY STANDARDS"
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
        elif voice_ai:
            eyebrow = "HOW IT WORKS"
            badge_palette = brand.get_effective_presentation_layout().surface.pillar_badge_palette
            b0 = badge_palette[0] if len(badge_palette) > 0 else colors.primary
            b1 = badge_palette[1] if len(badge_palette) > 1 else colors.secondary
            b2 = badge_palette[2] if len(badge_palette) > 2 else colors.accent
            cards = [
                SlideCard(
                    title="Pick up & call out",
                    icon_hint="brand_mark",
                    badge_color=b0,
                    bullets=[
                        "Inbound and outbound in one unified agent across phone, WhatsApp, and SMS",
                        "Callbacks in seconds with smart dialing retries when contacts actually answer",
                    ],
                ),
                SlideCard(
                    title="Act mid-call",
                    icon_hint="brand_mark",
                    badge_color=b1,
                    bullets=[
                        "Books appointments, qualifies inquiries, and resolves service tickets while speaking",
                        "Connects to 60+ CRM integrations or operates browser tools directly without an API",
                    ],
                ),
                SlideCard(
                    title="Learn & improve",
                    icon_hint="brand_mark",
                    badge_color=b2,
                    bullets=[
                        "Test every prompt change with simulated customers in Charlie before going live",
                        "Real-time outcome dashboards track conversions, sentiment, and resolution rate",
                    ],
                ),
            ]
            footnote_columns = [
                {
                    "title": "Always on",
                    "body": "24/7 availability across nights, weekends, and seasonal call spikes — zero hold queues.",
                },
                {
                    "title": "20+ languages",
                    "body": "Native fluency in German, French, English, Spanish, and more with branded caller ID.",
                },
                {
                    "title": "In your team’s hands",
                    "body": "Operations leads refine agents in plain language — live in weeks, no IT project required.",
                },
            ]
        else:
            eyebrow = "CORE CAPABILITIES"
            pillars = list(brand.identity.messaging_pillars or [])
            offerings = (
                list(brand.identity.company_profile.flagship_offerings or [])
                if brand.identity.company_profile
                else []
            )
            icon_cycle = ("check", "bolt", "shield")
            if len(pillars) >= 3:
                cards = [
                    SlideCard(
                        title=p.title,
                        body=p.value_claim or (p.proof_points[0] if p.proof_points else f"Verified capability of {name}."),
                        metric=p.example_metric or f"0{idx + 1}",
                        icon_hint=icon_cycle[idx % len(icon_cycle)],
                    )
                    for idx, p in enumerate(pillars[:3])
                ]
            elif len(offerings) >= 3:
                cards = [
                    SlideCard(
                        title=off.name,
                        body=(off.key_specs[0] if off.key_specs else off.qa_standard) or f"Core offering from {name}.",
                        metric=off.drawing_or_sku or f"0{idx + 1}",
                        icon_hint=icon_cycle[idx % len(icon_cycle)],
                    )
                    for idx, off in enumerate(offerings[:3])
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

    elif item.layout_type == "kpi_feature_split":
        eyebrow = "PROVEN IMPACT"
        if voice_ai:
            big_metrics = [
                {
                    "label": "REVENUE LIFT · ENPAL (ENERGY)",
                    "value": "+30%",
                    "sub": "More qualified appointments booked per week",
                },
                {
                    "label": "CUSTOMER ACCEPTANCE · OBI (RETAIL)",
                    "value": ">95%",
                    "sub": "Callers completing end-to-end interactions with AI",
                },
            ]
            dark_panel_title = "ENTERPRISE READY"
            dark_panel_rows = [
                {"label": "Start to go-live (Sky)", "value": "< 3 weeks"},
                {"label": "Call capacity (Engel & Völkers)", "value": "10× without new hires"},
                {"label": "Integrations & API", "value": "60+ CRM & Browser Use"},
                {"label": "Security & Privacy", "value": "GDPR · SOC 2 Type II"},
                {"label": "European Sovereignty", "value": "EU Hosting · EU AI Act"},
            ]
        else:
            big_metrics = [
                {"label": "VELOCITY GAIN", "value": "3.5×", "sub": "Faster time to production"},
                {"label": "BRAND CONSISTENCY", "value": "100%", "sub": "Zero visual drift"},
            ]
            dark_panel_title = f"ALSO AT {name.upper()}"
            dark_panel_rows = [
                {"label": "Governance", "value": "DESIGN.md verified"},
                {"label": "Security", "value": "Enterprise ready"},
            ]

    elif item.layout_type == "process_timeline":
        eyebrow = "IMPLEMENTATION"
        headline_serif = True
        if voice_ai:
            cards = [
                SlideCard(
                    metric="1",
                    title="Workflow scoping",
                    meta_tag="DAYS 1–3 · JOINT BRIEF",
                    body="Pick one high-volume inbound or outbound call flow, define target outcomes, and align KPIs.",
                ),
                SlideCard(
                    metric="2",
                    title="Agent & CRM setup",
                    meta_tag="WEEK 1 · INTEGRATIONS",
                    body="Configure voice, knowledge base, guardrails, and live calendar or CRM webhooks.",
                ),
                SlideCard(
                    metric="3",
                    title="Charlie simulations",
                    meta_tag="WEEK 2 · STRESS TESTING",
                    body="Run hundreds of simulated edge-case calls to verify turn-taking, tone, and booking accuracy.",
                ),
                SlideCard(
                    metric="4",
                    title="Live production",
                    meta_tag="WEEK 3 · SCALE",
                    body="Launch real customer traffic with live outcome dashboards and continuous self-serve refinement.",
                    dark_card=True,
                ),
            ]
            footer_note = "Most enterprise teams launch their first production workflow in under 3 weeks — with zero dedicated engineering headcount."
        else:
            cards = [
                SlideCard(metric=str(i), title=f"Step {i}", body=pt, dark_card=(i == len(bullets[:4])))
                for i, pt in enumerate(bullets[:4], start=1)
            ]

    elif item.layout_type == "comparison_table":
        if is_cnc:
            eyebrow = "SPECIFICATION & COMMERCIAL COMPARISON"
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
        elif voice_ai:
            eyebrow = "RAISING THE BAR"
            table_headers = ["CAPABILITY", "TELLI PLATFORM", "LEGACY IVR & VOICE BOTS"]
            comparison_rows = [
                ComparisonRow(
                    dimension="Conversation feel",
                    brand_value="telli Duo speaks and reasons in parallel — callers interrupt naturally anytime",
                    status_quo_value="Rigid turn-taking with multi-second thinking pauses and robotic scripts",
                ),
                ComparisonRow(
                    dimension="Mid-call execution",
                    brand_value="Reschedules appointments, updates CRMs, and runs Browser Use mid-call",
                    status_quo_value="Collects messages or dumps raw transcripts for manual agent rework",
                ),
                ComparisonRow(
                    dimension="Omnichannel reach",
                    brand_value="Phone, WhatsApp, and SMS unified with Branded Calling & Smart Dialing",
                    status_quo_value="Siloed dialers and disconnected chat widgets that forget caller history",
                ),
                ComparisonRow(
                    dimension="Iteration speed",
                    brand_value="Charlie edits, tests in simulations, and ships updates in minutes",
                    status_quo_value="Weeks of vendor tickets or external consultancy engineering",
                ),
                ComparisonRow(
                    dimension="European trust",
                    brand_value="EU hosting, GDPR, SOC 2 Type II, and EU AI Act readiness built in",
                    status_quo_value="US-only data pipelines requiring complex compliance workarounds",
                ),
            ]
        else:
            eyebrow = "BENCHMARK"
            comps = [
                c
                for c in (brand.identity.competitor_positioning or [])
                if c.our_advantage.strip() and c.their_weakness.strip()
            ]
            if comps:
                comparison_rows = [
                    ComparisonRow(
                        dimension=c.comparison_dimension or "Core Capability",
                        brand_value=c.our_advantage,
                        status_quo_value=c.their_weakness,
                    )
                    for c in comps[:4]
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

    elif item.layout_type == "bento_grid":
        eyebrow = "HOW WE WORK"
        if voice_ai:
            cards = [
                SlideCard(
                    title="Every second counts",
                    motto="Now over later",
                    body="We focus and subtract to move fast — for our callers and our enterprise partners.",
                ),
                SlideCard(
                    title="Anti-midwit",
                    motto="Simple over sophisticated",
                    body="Simple is hard. We build clean workflows that work reliably at millions of calls.",
                ),
                SlideCard(
                    title="Human warmth in AI",
                    icon_hint="photo",
                    image_url=next(
                        (
                            bg.url
                            for bg in brand.visuals.assets.background_images
                            if bg.category == "product_photo"
                        ),
                        None,
                    ),
                    body=(
                        "Warm editorial close-up golden hour portrait of a calm thoughtful European founder looking toward "
                        "the horizon light, cinematic shallow depth of field, rich warm amber and slate shadow tones, "
                        "no text, no watermarks"
                    ),
                ),
                SlideCard(
                    title="Ownership",
                    motto="Ownership over shared responsibility",
                    body="Every deployment has one empowered owner accountable for real conversion outcomes.",
                ),
                SlideCard(
                    title="Hell yes or no",
                    motto="Conviction over compromise",
                    body="One high-impact production workflow beats four half-built pilots.",
                ),
                SlideCard(
                    title="Never blocked",
                    motto="Agency over complacency",
                    body="What would your customer operations look like with 10× the capacity?",
                    dark_card=True,
                ),
            ]
        else:
            cards = [
                SlideCard(title=f"Principle {i}", motto=pt.split(":")[0], body=pt, dark_card=(i == 5))
                for i, pt in enumerate(bullets[:5], start=1)
            ]

    elif item.layout_type == "quote_spotlight":
        eyebrow = "OUR VISION" if voice_ai else "PRODUCTION REFERENCE"
        headline = headline.strip().strip("“”\"'")
        if is_cnc:
            quote_author = "Head of Strategic Procurement, Beispiel Antriebstechnik AG"
            quote_role = "Industrial Drive & Machine Building Partner (Order Lot: 250 Drive Assemblies)"
        elif voice_ai:
            quote_author = "Finn zur Mühlen, Philipp Baumanns & Seb Hapte-Selassie"
            quote_role = "Co-founders, telli"
        else:
            quote_author = f"Executive Sponsor, {name} Client Partner"
            quote_role = brand.identity.target_audience or "Enterprise Operations Leadership"

    elif item.layout_type == "closing_cta":
        if is_cnc:
            eyebrow = "COMMERCIAL TERMS & NEXT STEPS"
            cta_label = "Send Drawings for Offer (EXW Musterstadt)"
            cta_url = brand.source_url if brand.source_url != "https://example.com" else "https://example.com/terms"
        elif voice_ai:
            eyebrow = ""
            headline = "Questions? Let’s get back in touch."
            cta_label = "telli.com/principles"
            cta_url = brand.source_url
            contact_lines = [
                "Live demo: telli Duo on a real call in 60 seconds.",
                "Launch your first workflow in under three weeks.",
                "Offices: Berlin HQ · Paris · Marseille",
            ]
            visual_prompt = (
                "Painterly European impressionist gouache wide panoramic landscape of two people sitting calmly in conversation "
                "across a small white table on a sunlit golden-orange meadow hill overlooking a serene blue lake and distant hills, "
                "a cluster of soft pine trees on the left, vivid cobalt blue sky warming into soft coral-apricot sunset clouds on the horizon, "
                "clean open composition, zero text, zero logos, no watermarks"
            )
            closing_bg = next(
                (bg.url for bg in brand.visuals.assets.background_images if bg.category == "background_photo"),
                None,
            )
            if closing_bg:
                image_url = closing_bg
        else:
            eyebrow = "NEXT STEPS"
            cta_label = f"Get Started With {name}"
            cta_url = brand.source_url
            contact_lines = bullets[:3]

    return Slide(
        slide_id=item.slide_id,
        layout_type=item.layout_type,
        theme_variant=item.theme_variant,
        eyebrow=eyebrow,
        headline=headline,
        headline_accent=headline_accent,
        headline_serif=headline_serif,
        subheadline=subheadline,
        metadata_line=metadata_line,
        body_blocks=bullets,
        cards=cards,
        comparison_rows=comparison_rows,
        table_headers=table_headers,
        footnote_columns=footnote_columns,
        proof_logos=proof_logos,
        big_metrics=big_metrics,
        dark_panel_title=dark_panel_title,
        dark_panel_rows=dark_panel_rows,
        trust_groups=trust_groups,
        contrast_left_title=contrast_left_title,
        contrast_left_bullets=contrast_left_bullets,
        contrast_right_title=contrast_right_title,
        contrast_right_bullets=contrast_right_bullets,
        contact_lines=contact_lines,
        footer_note=footer_note,
        visual_card_type=visual_card_type,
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
            pool = (
                ALL_SUPPORTED_SLIDE_LAYOUTS
                if _is_editorial_modern_brand(brand)
                else ALL_SLIDE_LAYOUTS
            )
            for candidate in pool:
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
        # Ensure editorial hero_title & closing_cta always carry clean art direction prompts when no image is set
        if _is_editorial_modern_brand(brand):
            if slide.layout_type == "hero_title" and not slide.visual_prompt and not slide.image_url:
                slide.visual_prompt = (
                    f"Painterly European impressionist gouache landscape illustration for {brand.identity.name} "
                    "of a calm figure walking across a sunlit golden meadow under a clear cobalt blue sky "
                    "transitioning smoothly into warm cream mist on the right edge, editorial book aesthetic, zero text"
                )
            if slide.layout_type == "closing_cta" and not slide.visual_prompt and not slide.image_url:
                slide.visual_prompt = (
                    f"Painterly European impressionist gouache wide panoramic landscape for {brand.identity.name} "
                    "showing two people in calm conversation at a table on a golden sunlit hillside beside a serene blue lake "
                    "under a vivid cobalt sky warming to soft coral sunset clouds, zero text, zero logos"
                )
            if slide.layout_type == "closing_cta" and not slide.contact_lines:
                slide.contact_lines = slide.body_blocks[:3] or [
                    f"Explore how {brand.identity.name} works in practice.",
                    brand.source_url,
                ]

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

    sibling_ds = _load_sibling_presentation_design_system(state.get("brand_path"))
    editorial = _is_editorial_modern_brand(brand)
    editorial_instructions = (
        "\n6. EDITORIAL-MODERN STUDIO SLIDE DETAILS:\n"
        "   - Populate crisp uppercase `eyebrow` on content slides (e.g. 'WHAT IS TELLI', 'WHY TELLI', 'HOW IT WORKS', 'PROVEN IMPACT', 'IMPLEMENTATION', 'RAISING THE BAR', 'HOW WE WORK').\n"
        "   - On `hero_title`: include `metadata_line` (e.g. 'BERLIN · PARIS | NOVEMBER 2026') and a painterly zero-text `visual_prompt` (figure in golden sunlit meadow under cobalt sky).\n"
        "   - On `split_feature`: set `visual_card_type` to `'voice_workflow_ui'`, `'duo_assistant_ui'`, or leave null for editorial letter card (with `cta_label` as card heading + `quote_author` + `quote_role`).\n"
        "   - On `dark_pillars`: populate 4 numbered `cards` (`metric='01'..'04'`) and `trust_groups` (`[{label, items}]`).\n"
        "   - On `social_proof_metrics`: use two-tone `headline` + `headline_accent`, populate `proof_logos` (8 European B2C brands like sky, Telefónica, VIESSMANN, Enpal, wüstenrot, Vaillant, HORNBACH, Verivox) and `big_metrics` (e.g. `150+`, `>10,000,000`).\n"
        "   - On `three_column_grid`: populate 3 `cards` with `bullets` (2–3 crisp bullets each) and `footnote_columns` (3 concise `{title, body}` items).\n"
        "   - On `problem_statement`: populate `contrast_left_title`, `contrast_left_bullets` (4 items), `contrast_right_title`, and `contrast_right_bullets` (4 items) for the elevated-vs-recessed two-column contrast.\n"
        "   - On `kpi_feature_split`: populate 2 `big_metrics` (`{label, value, sub}`), `dark_panel_title`, and 5 `dark_panel_rows` (`{label, value}`).\n"
        "   - On `process_timeline`: set `headline_serif=true`, populate 4 `cards` (`metric='1'..'4'`, `meta_tag`, `dark_card=true` on step 4) and `footer_note`.\n"
        "   - On `comparison_table`: populate `table_headers` (3 uppercase labels) and 4–5 crisp `comparison_rows`.\n"
        "   - On `bento_grid`: populate 6 `cards` (4 white cards with `title`, `motto`, `body`; 1 photo card with `icon_hint='photo'` and painterly portrait prompt in `body`; 1 dark anchor card with `dark_card=true`).\n"
        "   - On `closing_cta`: populate `contact_lines` (3 clean lines), `cta_label`, `cta_url`, and a painterly zero-text horizon `visual_prompt`."
        if editorial
        else ""
    )
    system_prompt = (
        "You are the Lead Brand Slide Designer powered by Gemini 3.1 Flash / Gemini 4 Hydrogen. "
        "Populate a complete, executive-ready `SlideDeck` AST from the approved `PresentationOutline`, "
        "`DESIGN.md` specification, and `BrandMaster`. "
        "STRICT GUARDRAILS:\n"
        "1. Max 4 bullets (`body_blocks`) per slide, ≤22 words per bullet, and ≤12 words per `headline`.\n"
        "2. Slide 1 must use `theme_variant='dark'`. Never repeat the same `layout_type` on consecutive slides.\n"
        "3. `subheadline` must be customer-facing editorial copy — NEVER copy planner instructions like 'Hook the audience'.\n"
        "4. Populate all structured slots (`cards`, `comparison_rows`, `big_metrics`, etc.) cleanly with domain-real metrics.\n"
        "5. Never use any color or font listed in `onboarding.avoid` (never emit #000000 or Arial if avoided)."
        f"{editorial_instructions}"
    )
    sibling_block = (
        f"\n\nPer-Document Presentation Design System:\n{sibling_ds}" if sibling_ds else ""
    )
    human_prompt = (
        f"User Prompt: {user_prompt}\n"
        f"Approved Outline:\n{outline.model_dump_json(indent=2)}\n\n"
        f"BrandMaster:\n{brand.model_dump_json(indent=2)}\n\n"
        f"DESIGN.md Specification:\n{design_md_text[:4500]}"
        f"{sibling_block}\n\n"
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
