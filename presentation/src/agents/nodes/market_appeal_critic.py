"""Lean External Market Appeal Critic (`src/agents/nodes/market_appeal_critic.py`).

Complements internal `brand_critic` (which enforces `DESIGN.md`, tokens, and visual consistency)
by evaluating external buyer resonance and conversion clarity from 2–3 synthetic target-market
buyer personas grounded in `BrandDesignContext`.

Execution modes (always explicitly reported — never fakes LLM output):
- `gemini_live`: Calls Gemini (`GEMINI_4_CARBON_TOOL_MODEL` with automatic fallback chain) via
  `generate_structured` to synthesize real persona critiques and `DESIGN.md`-compliant rewrites.
- `deterministic_fallback`: Runs transparent heuristic scoring (headline clarity, metric proof
  density, banned-cliché check, CTA friction) when offline or during non-live pytest runs.
"""

from __future__ import annotations

import re
import uuid
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from src.agents.gemini_client import GEMINI_4_CARBON_TOOL_MODEL, generate_structured
from src.agents.state import PresentationState
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import (
    BrandDesignContext,
    build_brand_design_context,
)
from src.models.brand import BrandMaster
from src.models.presentation import SlideDeck

ArtifactType = Literal[
    "presentation",
    "collateral",
    "landing_page",
    "document",
    "merch",
    "visual",
    "svg",
    "motion",
]

METRIC_PROOF_RE = re.compile(
    r"(?:[><±+]\s*)?\d[\d.,]*(?:\s*(?:%|x|×|mm|ms|s|wks|weeks|hrs|hours|km/h|\+|M|K|€|\$|EUR|USD|ISO|DIN))",
    re.IGNORECASE,
)

LOW_FRICTION_CTA_RE = re.compile(
    r"\b(book|schedule|request|start|try|view|download|compare|explore|get|see|demo|quote|sample|audit|pilot)\b",
    re.IGNORECASE,
)

VAGUE_HYPE_RE = re.compile(
    r"\b(world-class|best-in-class|synergy|paradigm|revolutionary|disruptive|game-changer|next-gen|unlock the future)\b",
    re.IGNORECASE,
)


class BuyerPersonaProfile(BaseModel):
    """Target-market buyer persona evaluating the artifact."""

    model_config = ConfigDict(extra="allow")

    persona_id: str
    role_title: str
    organization_context: str
    primary_kpis: list[str] = Field(default_factory=list)
    key_skepticism: str


class AppealDimensionScores(BaseModel):
    """0–100 market resonance scores across 4 buyer-conversion dimensions."""

    hook_clarity_3s: int = Field(ge=0, le=100)
    value_prop_specificity: int = Field(ge=0, le=100)
    brand_and_buyer_trust: int = Field(ge=0, le=100)
    cta_friction: int = Field(ge=0, le=100)

    @property
    def weighted_score(self) -> int:
        return round(
            self.hook_clarity_3s * 0.25
            + self.value_prop_specificity * 0.30
            + self.brand_and_buyer_trust * 0.20
            + self.cta_friction * 0.25
        )


class PersonaAppealVerdict(BaseModel):
    """Evaluation from one synthetic buyer persona."""

    persona: BuyerPersonaProfile
    scores: AppealDimensionScores
    overall_persona_score: int = Field(ge=0, le=100)
    would_shortlist: bool
    first_3_second_reaction: str
    primary_objection: str | None = None
    strongest_element: str


class MarketAppealRewrite(BaseModel):
    """Actionable, DESIGN.md-compliant copy or structure fix resolving a buyer objection."""

    element_id: str
    persona_id: str
    severity: Literal["blocker", "improvement"] = "improvement"
    buyer_objection: str
    current_excerpt: str = ""
    suggested_rewrite: str


class MarketAppealLLMOutput(BaseModel):
    """Structured JSON schema returned by Gemini for live market-appeal evaluation."""

    personas: list[PersonaAppealVerdict] = Field(min_length=2, max_length=3)
    rewrites: list[MarketAppealRewrite] = Field(default_factory=list)
    executive_summary: str


class MarketAppealCritique(BaseModel):
    """Complete external buyer-persuasion report produced by `evaluate_market_appeal`."""

    model_config = ConfigDict(extra="allow")

    critique_id: str
    brand_id: str
    brand_name: str
    artifact_type: ArtifactType
    artifact_id: str
    evaluation_mode: Literal["gemini_live", "deterministic_fallback"]
    model_used: str
    overall_appeal_score: int = Field(ge=0, le=100)
    passed: bool
    dimension_averages: AppealDimensionScores
    proof_mentions_found: int
    cta_friction_rating: Literal["low_friction", "moderate_friction", "high_friction"]
    personas: list[PersonaAppealVerdict]
    rewrites: list[MarketAppealRewrite] = Field(default_factory=list)
    executive_summary: str


def _derive_buyer_personas(brand: BrandMaster, ctx: BrandDesignContext) -> list[BuyerPersonaProfile]:
    """Build 2–3 brand-specific buyer personas from `BrandMaster.identity.personas` or sector profile."""
    if brand.identity.personas and len(brand.identity.personas) >= 2:
        out: list[BuyerPersonaProfile] = []
        for idx, p in enumerate(brand.identity.personas[:3], start=1):
            slug = re.sub(r"[^a-z0-9]+", "_", p.role_title.lower()).strip("_") or f"persona_{idx}"
            out.append(
                BuyerPersonaProfile(
                    persona_id=slug,
                    role_title=p.role_title,
                    organization_context=p.company_profile or (brand.identity.target_audience or "Target buyer org"),
                    primary_kpis=list(p.evaluation_metrics[:3]) or list(p.goals[:3]),
                    key_skepticism=(
                        p.pain_points[0]
                        if p.pain_points
                        else f"Unclear proof that {brand.identity.name} outperforms the status quo."
                    ),
                )
            )
        return out

    aud = brand.identity.target_audience or "Enterprise decision-makers"
    if ctx.is_voice_ai:
        return [
            BuyerPersonaProfile(
                persona_id="head_of_customer_ops",
                role_title="VP of Customer Operations",
                organization_context="High-volume B2C / enterprise service organization",
                primary_kpis=["First-call resolution rate", "Answer latency < 1s", "CSAT / NPS"],
                key_skepticism="Will voice AI sound robotic or break on edge-case customer calls?",
            ),
            BuyerPersonaProfile(
                persona_id="vp_revenue_growth",
                role_title="VP of Revenue & Growth",
                organization_context=aud,
                primary_kpis=["Qualified appointment conversion", "Cost per resolved call", "Time to deploy"],
                key_skepticism="How fast can this integrate into our CRM and prove measurable ROI?",
            ),
            BuyerPersonaProfile(
                persona_id="compliance_security_lead",
                role_title="IT Security & Compliance Lead",
                organization_context="Regulated European / enterprise buyer",
                primary_kpis=["GDPR & EU data residency", "Audit trail reliability", "SLA uptime"],
                key_skepticism="Are customer transcripts encrypted, compliant, and deterministic in handoff?",
            ),
        ]

    if ctx.is_industrial:
        return [
            BuyerPersonaProfile(
                persona_id="vp_mechanical_engineering",
                role_title="Head of Mechanical Engineering",
                organization_context="Industrial machine builder & OEM",
                primary_kpis=["Dimensional tolerance repeatability", "First-article CMM QA", "Material traceability"],
                key_skepticism="Can this supplier hold tight tolerances reliably across repeat series runs?",
            ),
            BuyerPersonaProfile(
                persona_id="strategic_procurement_lead",
                role_title="Strategic Procurement Manager",
                organization_context=aud,
                primary_kpis=["On-time delivery (OTIF)", "Transparent pricing & lead time", "ISO 9001 compliance"],
                key_skepticism="Are lead times and commercial terms concrete enough to qualify without supply risk?",
            ),
        ]

    if ctx.is_retail:
        return [
            BuyerPersonaProfile(
                persona_id="brand_partner_director",
                role_title="Commercial Brand Partner Director",
                organization_context="European fashion & lifestyle brand",
                primary_kpis=["Sell-through velocity", "Cross-market reach", "Brand presentation fidelity"],
                key_skepticism="Will our brand equity and margins be protected inside this platform?",
            ),
            BuyerPersonaProfile(
                persona_id="digital_shopper_lead",
                role_title="Consumer Experience & Merchandising Lead",
                organization_context=aud,
                primary_kpis=["Conversion rate", "Return rate reduction", "Visual clarity on mobile"],
                key_skepticism="Does the messaging feel authentic and immediately scannable, not generic?",
            ),
        ]

    if ctx.is_transport:
        return [
            BuyerPersonaProfile(
                persona_id="supply_chain_director",
                role_title="Director of European Logistics & Freight",
                organization_context="Manufacturing & industrial shipper",
                primary_kpis=["Corridor punctuality", "CO₂ reduction per tonne-km", "Intermodal reliability"],
                key_skepticism="Are transit schedules, capacity guarantees, and disruption handoffs transparent?",
            ),
            BuyerPersonaProfile(
                persona_id="enterprise_mobility_buyer",
                role_title="Corporate Mobility & Sustainability Lead",
                organization_context=aud,
                primary_kpis=["ESG Scope 3 reporting", "Network coverage", "Passenger/client experience"],
                key_skepticism="Is the value proposition backed by concrete route, reliability, and carbon data?",
            ),
        ]

    return [
        BuyerPersonaProfile(
            persona_id="executive_sponsor",
            role_title="Executive Sponsor / Business Owner",
            organization_context=aud,
            primary_kpis=["Clear ROI & payback", "Differentiated positioning", "Fast implementation"],
            key_skepticism="Why switch now instead of keeping our current approach?",
        ),
        BuyerPersonaProfile(
            persona_id="operational_champion",
            role_title="Operational Team Lead",
            organization_context=aud,
            primary_kpis=["Day-to-day usability", "Measurable reliability", "Low onboarding friction"],
            key_skepticism="Is this backed by real operational proof or just high-level marketing claims?",
        ),
    ]


def _extract_artifact_signals(
    *,
    deck: SlideDeck | None = None,
    headline: str = "",
    sections: list[str] | None = None,
    cta: str = "",
    raw_text: str = "",
) -> dict[str, Any]:
    """Extract normalized headline, sections, CTA, and text body from a deck or arbitrary artifact payload."""
    headlines: list[str] = []
    body_chunks: list[str] = []
    ctas: list[str] = []

    if deck is not None:
        if deck.title:
            headlines.append(deck.title)
        for slide in deck.slides:
            if slide.headline:
                headlines.append(slide.headline)
            if slide.subheadline:
                body_chunks.append(slide.subheadline)
            body_chunks.extend(slide.body_blocks)
            if slide.cta_label:
                ctas.append(slide.cta_label)
            if slide.layout_type in {"closing_cta", "hero_title"} or slide.slide_id == deck.slides[-1].slide_id:
                ctas.extend([slide.headline, slide.subheadline or "", *slide.body_blocks[:2]])

    if headline.strip():
        headlines.insert(0, headline.strip())
    if sections:
        body_chunks.extend([s.strip() for s in sections if s and s.strip()])
    if cta.strip():
        ctas.insert(0, cta.strip())
    if raw_text.strip():
        # Strip HTML tags if HTML was supplied directly
        clean_raw = re.sub(r"<[^>]+>", " ", raw_text)
        clean_raw = re.sub(r"\s+", " ", clean_raw).strip()
        body_chunks.append(clean_raw)

    primary_headline = headlines[0] if headlines else ""
    primary_cta = next((c.strip() for c in ctas if c and c.strip()), "")
    combined_text = "\n".join([*headlines, *body_chunks, primary_cta]).strip()

    return {
        "primary_headline": primary_headline,
        "headlines": headlines[:12],
        "body_chunks": body_chunks[:24],
        "primary_cta": primary_cta,
        "combined_text": combined_text,
    }


def _evaluate_deterministic_fallback(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    artifact_type: ArtifactType,
    artifact_id: str,
    signals: dict[str, Any],
    personas: list[BuyerPersonaProfile],
) -> MarketAppealCritique:
    """Honest, deterministic buyer-persuasion heuristic used when Gemini is unavailable or mocked."""
    primary_headline = signals["primary_headline"]
    primary_cta = signals["primary_cta"]
    combined = signals["combined_text"]

    proof_matches = METRIC_PROOF_RE.findall(combined)
    proof_count = len(proof_matches)

    banned_phrases: list[str] = list(ctx.voice_guardrails.get("banned_phrases", []))
    banned_hits = [
        p for p in banned_phrases if p.strip() and re.search(rf"\b{re.escape(p.strip().lower())}\b", combined.lower())
    ]
    hype_hits = VAGUE_HYPE_RE.findall(combined)

    # 1. Hook clarity (3-second scannability)
    hl_words = len(primary_headline.split()) if primary_headline else 0
    if not primary_headline:
        hook_score = 45
    elif 3 <= hl_words <= 12:
        hook_score = 88
    elif hl_words <= 18:
        hook_score = 76
    else:
        hook_score = 62
    if hype_hits:
        hook_score = max(40, hook_score - 14)

    # 2. Value prop specificity (quantified proof & domain keyword grounding)
    kw_hits = sum(1 for kw in brand.identity.keywords if kw.lower() in combined.lower())
    spec_score = min(96, 56 + min(proof_count, 5) * 7 + min(kw_hits, 3) * 3)
    if hype_hits:
        spec_score = max(45, spec_score - 12)

    # 3. Brand & buyer trust
    trust_score = 90 - len(banned_hits) * 15 - len(hype_hits) * 8
    if brand.identity.name.lower() in combined.lower():
        trust_score += 4
    trust_score = max(40, min(96, trust_score))

    # 4. CTA friction
    if primary_cta and LOW_FRICTION_CTA_RE.search(primary_cta):
        cta_score = 90
        cta_rating: Literal["low_friction", "moderate_friction", "high_friction"] = "low_friction"
    elif primary_cta:
        cta_score = 74
        cta_rating = "moderate_friction"
    else:
        cta_score = 54
        cta_rating = "high_friction"

    rewrites: list[MarketAppealRewrite] = []
    top_metric = ctx.verified_metrics[0] if ctx.verified_metrics else {"value": "100%", "label": "verified quality"}

    if proof_count < 2:
        rewrites.append(
            MarketAppealRewrite(
                element_id="value_proposition",
                persona_id=personas[0].persona_id,
                severity="blocker",
                buyer_objection=(
                    f"As {personas[0].role_title}, I see claims without concrete proof metrics "
                    f"({proof_count} quantified data point(s) found)."
                ),
                current_excerpt=primary_headline[:120],
                suggested_rewrite=(
                    f"Anchor the opening claim with {brand.identity.name}'s concrete proof point: "
                    f"'{top_metric['value']} — {top_metric['label']}'."
                ),
            )
        )
    if banned_hits or hype_hits:
        offending = ", ".join(sorted(set(banned_hits + hype_hits)))
        rewrites.append(
            MarketAppealRewrite(
                element_id="headline_and_copy",
                persona_id=personas[0].persona_id,
                severity="blocker",
                buyer_objection=f"Generic/banned phrasing ('{offending}') erodes credibility with skeptical buyers.",
                current_excerpt=offending,
                suggested_rewrite=(
                    f"Replace '{offending}' with direct {', '.join(ctx.voice_guardrails['tone_of_voice'][:2])} "
                    f"evidence grounded in {brand.identity.tagline or brand.identity.name}."
                ),
            )
        )
    if cta_rating != "low_friction":
        rewrites.append(
            MarketAppealRewrite(
                element_id="primary_cta",
                persona_id=personas[-1].persona_id,
                severity="improvement" if primary_cta else "blocker",
                buyer_objection="Next step is missing or vague; buyers need a concrete, low-commitment action.",
                current_excerpt=primary_cta or "(missing CTA)",
                suggested_rewrite=f"Request a tailored {brand.identity.name} specimen walkthrough or pilot scope.",
            )
        )
    if hl_words > 12 or not primary_headline:
        rewrites.append(
            MarketAppealRewrite(
                element_id="headline",
                persona_id=personas[0].persona_id,
                severity="improvement",
                buyer_objection="Headline exceeds the 3-second scannability window (>12 words) or is empty.",
                current_excerpt=primary_headline[:120],
                suggested_rewrite=f"{brand.identity.name}: {brand.identity.tagline or top_metric['label']}"[:90],
            )
        )

    verdicts: list[PersonaAppealVerdict] = []
    for idx, persona in enumerate(personas):
        # Slight role-appropriate weighting delta (e.g. second persona weights CTA/trust tighter)
        p_scores = AppealDimensionScores(
            hook_clarity_3s=max(35, min(98, hook_score + (2 if idx == 0 else -1))),
            value_prop_specificity=max(35, min(98, spec_score + (2 if idx == 0 else -2))),
            brand_and_buyer_trust=max(35, min(98, trust_score + (-2 if idx == 1 else 1))),
            cta_friction=max(35, min(98, cta_score + (-2 if idx == 1 else 1))),
        )
        p_overall = p_scores.weighted_score
        verdicts.append(
            PersonaAppealVerdict(
                persona=persona,
                scores=p_scores,
                overall_persona_score=p_overall,
                would_shortlist=p_overall >= 78 and not any(r.severity == "blocker" for r in rewrites),
                first_3_second_reaction=(
                    f"Headline '{primary_headline[:72]}' is scannable and backed by {proof_count} proof point(s)."
                    if primary_headline and proof_count >= 2
                    else f"Needs clearer upfront proof for {persona.role_title}: '{persona.key_skepticism}'"
                ),
                primary_objection=rewrites[0].buyer_objection if rewrites else None,
                strongest_element=(
                    f"Concrete proof density ({proof_count} quantified metrics)"
                    if proof_count >= 2
                    else f"Aligned with {brand.identity.name}'s visual & tone identity"
                ),
            )
        )

    dim_avg = AppealDimensionScores(
        hook_clarity_3s=round(sum(v.scores.hook_clarity_3s for v in verdicts) / len(verdicts)),
        value_prop_specificity=round(
            sum(v.scores.value_prop_specificity for v in verdicts) / len(verdicts)
        ),
        brand_and_buyer_trust=round(
            sum(v.scores.brand_and_buyer_trust for v in verdicts) / len(verdicts)
        ),
        cta_friction=round(sum(v.scores.cta_friction for v in verdicts) / len(verdicts)),
    )
    overall = dim_avg.weighted_score
    has_blocker = any(r.severity == "blocker" for r in rewrites)
    passed = overall >= 80 and not has_blocker

    return MarketAppealCritique(
        critique_id=f"appeal-{uuid.uuid4().hex[:8]}",
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        artifact_type=artifact_type,
        artifact_id=artifact_id,
        evaluation_mode="deterministic_fallback",
        model_used="deterministic-heuristic",
        overall_appeal_score=overall,
        passed=passed,
        dimension_averages=dim_avg,
        proof_mentions_found=proof_count,
        cta_friction_rating=cta_rating,
        personas=verdicts,
        rewrites=rewrites,
        executive_summary=(
            f"Deterministic Market Appeal check scored {artifact_type} `{artifact_id}` at {overall}/100 "
            f"across {len(verdicts)} buyer persona(s) ({proof_count} quantified metric(s), "
            f"{len(rewrites)} rewrite suggestion(s), CTA={cta_rating})."
        ),
    )


def evaluate_market_appeal(
    brand: BrandMaster,
    *,
    artifact_type: ArtifactType = "presentation",
    artifact_id: str = "artifact-draft",
    deck: SlideDeck | None = None,
    headline: str = "",
    sections: list[str] | None = None,
    cta: str = "",
    raw_text: str = "",
    target_goal: str = "",
    brand_path: str | Path | None = None,
    record_memory: bool = False,
) -> MarketAppealCritique:
    """Evaluate external target-buyer persuasion using Gemini (with honest deterministic fallback)."""
    ctx = build_brand_design_context(brand, brand_path=brand_path)
    personas = _derive_buyer_personas(brand, ctx)
    signals = _extract_artifact_signals(
        deck=deck,
        headline=headline,
        sections=sections,
        cta=cta,
        raw_text=raw_text,
    )

    fallback = _evaluate_deterministic_fallback(
        brand=brand,
        ctx=ctx,
        artifact_type=artifact_type,
        artifact_id=artifact_id,
        signals=signals,
        personas=personas,
    )

    system_prompt = (
        "You are an external B2B/B2C Target Market & Buyer-Persuasion Critic for Markedown. "
        "Evaluate the artifact strictly from the perspective of skeptical, time-poor real buyers "
        "in this brand's market. Never flatter generic marketing copy. "
        "Every rewrite MUST strictly obey the brand's tone_of_voice, verified metrics, and banned_phrases."
    )
    user_prompt = (
        f"Brand: {brand.identity.name} ({brand.brand_id})\n"
        f"Tagline: {brand.identity.tagline or ''}\n"
        f"Mission: {brand.identity.mission or ''}\n"
        f"Target Audience: {brand.identity.target_audience or ''}\n"
        f"Tone of Voice: {', '.join(ctx.voice_guardrails['tone_of_voice'])}\n"
        f"Banned Phrases (NEVER use in rewrites): {', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}\n"
        f"Verified Brand Metrics: {ctx.verified_metrics}\n"
        f"Artifact Type: {artifact_type} | Goal: {target_goal or 'Convert target buyers'}\n\n"
        f"Candidate Buyer Personas to Roleplay (2-3 personas):\n"
        f"{[p.model_dump(mode='json') for p in personas]}\n\n"
        f"Artifact Content to Critique:\n"
        f"- Primary Headline: {signals['primary_headline']}\n"
        f"- Primary CTA: {signals['primary_cta']}\n"
        f"- Full Copy Excerpt:\n{signals['combined_text'][:4000]}\n\n"
        "Return structured JSON with 2-3 PersonaAppealVerdict entries, concrete MarketAppealRewrite items "
        "where objections exist, and a crisp 2-sentence executive_summary."
    )

    llm_out = generate_structured(
        model_name=GEMINI_4_CARBON_TOOL_MODEL,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=MarketAppealLLMOutput,
        temperature=0.2,
    )

    if llm_out is None:
        result = fallback
    else:
        verdicts = llm_out.personas
        dim_avg = AppealDimensionScores(
            hook_clarity_3s=round(sum(v.scores.hook_clarity_3s for v in verdicts) / len(verdicts)),
            value_prop_specificity=round(
                sum(v.scores.value_prop_specificity for v in verdicts) / len(verdicts)
            ),
            brand_and_buyer_trust=round(
                sum(v.scores.brand_and_buyer_trust for v in verdicts) / len(verdicts)
            ),
            cta_friction=round(sum(v.scores.cta_friction for v in verdicts) / len(verdicts)),
        )
        overall = dim_avg.weighted_score
        has_blocker = any(r.severity == "blocker" for r in llm_out.rewrites)
        cta_rating: Literal["low_friction", "moderate_friction", "high_friction"] = (
            "low_friction"
            if dim_avg.cta_friction >= 82
            else "moderate_friction"
            if dim_avg.cta_friction >= 65
            else "high_friction"
        )
        result = MarketAppealCritique(
            critique_id=f"appeal-{uuid.uuid4().hex[:8]}",
            brand_id=brand.brand_id,
            brand_name=brand.identity.name,
            artifact_type=artifact_type,
            artifact_id=artifact_id,
            evaluation_mode="gemini_live",
            model_used=GEMINI_4_CARBON_TOOL_MODEL,
            overall_appeal_score=overall,
            passed=overall >= 80 and not has_blocker,
            dimension_averages=dim_avg,
            proof_mentions_found=fallback.proof_mentions_found,
            cta_friction_rating=cta_rating,
            personas=verdicts,
            rewrites=llm_out.rewrites,
            executive_summary=llm_out.executive_summary,
        )

    if record_memory:
        record_artifact_memory(
            brand_id=brand.brand_id,
            artifact_type="market_appeal_critique",
            summary=(
                f"Market Appeal Critic ({result.evaluation_mode}) scored {artifact_type} `{artifact_id}` "
                f"{result.overall_appeal_score}/100 ({'PASSED' if result.passed else 'NEEDS_REWRITE'})."
            ),
        )

    return result


def market_appeal_critic(state: PresentationState) -> dict[str, Any]:
    """Optional LangGraph node running `evaluate_market_appeal` on `state['deck']`."""
    brand = state["brand"]
    deck = state["deck"]
    prompt = state.get("user_prompt", "")

    critique = evaluate_market_appeal(
        brand=brand,
        artifact_type="presentation",
        artifact_id=deck.title or deck.deck_id or "presentation-draft",
        deck=deck,
        target_goal=prompt,
        record_memory=False,
    )

    events = list(state.get("events", []))
    events.append(
        {
            "node": "market_appeal_critic",
            "model": critique.model_used,
            "evaluation_mode": critique.evaluation_mode,
            "status": "approved" if critique.passed else "needs_improvement",
            "score": critique.overall_appeal_score,
            "rewrites_count": len(critique.rewrites),
            "message": (
                f"Market Appeal Critic ({critique.evaluation_mode}) scored deck "
                f"{critique.overall_appeal_score}/100 across {len(critique.personas)} buyer personas."
            ),
        }
    )

    return {
        "market_appeal": critique.model_dump(mode="json"),
        "events": events,
    }
