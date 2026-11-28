"""Cross-Track Brand Advice Agent (`src/agents/advisor/brand_advisor.py`).

Combines 100% factual deterministic design-system diagnostics (CIEDE2000 perceptual
color distance, OKLCH harmony, WCAG 2.2 contrast ratios, typographic scale math,
audience-posture alignment, cliché detection, and `DESIGN.md` spec linting) with
frontier Gemini strategic reasoning (`gemini-4-carbon` -> `gemini-4-neon`) and
rich deterministic offline fallback.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import (
    GEMINI_4_CARBON_TOOL_MODEL,
    GEMINI_4_NEON_TOOL_MODEL,
    generate_structured,
    is_gemini_configured,
)
from src.context.brand_store import _deep_merge, save_brand
from src.context.qontext_client import record_artifact_memory, sync_brand_to_qontext
from src.design_tools.brand_audit import (
    _resolve_safe_brand_write_target,
    _to_public_brand_path,
)
from src.design_tools.color_math import (
    delta_e_00,
    derive_oklch_companion_tokens,
    hex_to_oklch,
    oklch_to_hex,
)
from src.design_tools.consistency_tools import (
    audit_color_accessibility,
    contrast_ratio,
    suggest_accessible_hex,
)
from src.design_tools.design_md import (
    compile_design_md,
    diff_design_md,
    lint_design_md,
)
from src.models.brand import BrandMaster, BrandPatchRequest

AdvisorLens = Literal[
    "audience_fit",
    "color_consistency",
    "typography_hierarchy",
    "voice_differentiation",
    "cross_source_drift",
    "strategic_completeness",
]

ALL_ADVISOR_LENSES: tuple[AdvisorLens, ...] = (
    "audience_fit",
    "color_consistency",
    "typography_hierarchy",
    "voice_differentiation",
    "cross_source_drift",
    "strategic_completeness",
)

ContextStage = Literal["onboarding", "platform", "pre_generation"]
RuleScope = Literal[
    "presentation_rules",
    "visual_edit_rules",
    "document_rules",
    "copywriting_rules",
]

LENS_LABELS: dict[AdvisorLens, str] = {
    "audience_fit": "Target Audience & Persona Alignment",
    "color_consistency": "Color Harmony, Drift & WCAG 2.2 Accessibility",
    "typography_hierarchy": "Typography & Scale Coherence",
    "voice_differentiation": "Voice, Messaging & Cliché Detection",
    "cross_source_drift": "Cross-Source & Cross-Artifact Drift",
    "strategic_completeness": "Strategic v2 Signal Completeness",
}

LENS_WEIGHTS: dict[AdvisorLens, float] = {
    "audience_fit": 0.20,
    "color_consistency": 0.22,
    "typography_hierarchy": 0.16,
    "voice_differentiation": 0.16,
    "cross_source_drift": 0.14,
    "strategic_completeness": 0.12,
}

HYPE_CLICHES: tuple[str, ...] = (
    "world-class",
    "cutting-edge",
    "synergy",
    "game-changer",
    "revolutionary",
    "disruptive",
    "best-in-class",
    "seamless",
    "10x",
    "supercharge",
)

_INDUSTRIAL_DACH_KEYWORDS: tuple[str, ...] = (
    "maschinenbau",
    "industrial",
    "manufacturing",
    "machine shop",
    "machine builders",
    "cnc",
    "precision",
    "metrology",
    "aerospace",
    "automotive",
    "machinery",
    "engineering",
    "pharma",
    "medical device",
    "defense",
)

_CONSUMER_PLAYFUL_KEYWORDS: tuple[str, ...] = (
    "playful",
    "lifestyle",
    "consumer brand",
    "gen-z",
    "gen z",
    "fashion",
    "streetwear",
    "creative studio",
    "gaming",
    "food & beverage",
    "snack",
    "wellness",
    "cosmetics",
    "direct-to-consumer",
    "d2c",
)

_PLAYFUL_ARCHETYPES: frozenset[str] = frozenset(
    {
        "bold-modern",
        "bold-playful",
        "playful",
        "playful-consumer",
        "consumer-pop",
        "vibrant-startup",
        "brutalist-neon",
    }
)

_FORMAL_TONE_TAGS: frozenset[str] = frozenset(
    {
        "authoritative",
        "formal",
        "institutional",
        "executive",
        "engineering-led",
        "serious",
        "clinical",
        "understated",
    }
)

_CASUAL_TONE_TAGS: frozenset[str] = frozenset(
    {
        "casual",
        "playful",
        "conversational",
        "irreverent",
        "chatty",
        "quirky",
    }
)

_WARM_TONE_TAGS: frozenset[str] = frozenset(
    {
        "warm",
        "empathetic",
        "human-first",
        "friendly",
        "welcoming",
        "approachable",
    }
)

_CLINICAL_TONE_TAGS: frozenset[str] = frozenset(
    {
        "clinical",
        "detached",
        "austere",
        "cold",
    }
)

_TECHNICAL_TONE_TAGS: frozenset[str] = frozenset(
    {
        "technical",
        "engineering-led",
        "scientific",
        "spec-driven",
        "metrology-led",
    }
)

_BOLD_TONE_TAGS: frozenset[str] = frozenset(
    {
        "bold",
        "provocative",
        "challenger",
        "high-conviction",
    }
)

_SEVERITY_RANK: dict[str, int] = {"critical": 0, "opportunity": 1, "strength": 2}
_PROOF_METRIC_RE = re.compile(r"(?:\d+|%|±|≤|≥|µm|\bISO\b|\bDIN\b|\bEN\b|\bSOC\b|\bGDPR\b|€|\$)", re.IGNORECASE)
_HEX_RE = re.compile(r"^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
_LENGTH_RE = re.compile(r"^\s*([0-9]+(?:\.[0-9]+)?)\s*(px|pt|rem|em)?\s*$", re.IGNORECASE)


# ---------------------------------------------------------------------------
# Public Pydantic Contracts
# ---------------------------------------------------------------------------


class ProposedBrandPatch(BaseModel):
    """Executable 1-click brand improvement patch compatible with `BrandPatchRequest`."""

    field_patches: dict[str, Any] = Field(
        default_factory=dict,
        description="Partial BrandMaster update payload compatible with `BrandPatchRequest`",
    )
    rule_to_add: str | None = Field(
        default=None,
        description="Optional governance rule to append into `learned_preferences.<rule_scope>`",
    )
    rule_scope: RuleScope = Field(
        default="presentation_rules",
        description="Target rule list under `learned_preferences`",
    )
    preview_summary: str = Field(
        ...,
        description="Short human-readable preview of what applying this patch changes",
    )


class BrandAdviceRecommendation(BaseModel):
    """Evidence-backed strategic recommendation from the Brand Advice Agent."""

    id: str
    severity: Literal["critical", "opportunity", "strength"]
    lens: AdvisorLens
    title: str
    diagnosis: str
    audience_impact: str
    proposed_patch: ProposedBrandPatch | None = None
    source: Literal["deterministic", "gemini_strategic", "hybrid"] = "deterministic"


class LensScore(BaseModel):
    """0-100 alignment score and summary for one of the 6 diagnostic lenses."""

    lens: AdvisorLens
    label: str
    score: int = Field(ge=0, le=100)
    status: Literal["strong", "needs_attention", "critical"]
    summary: str


class BrandAdviceReport(BaseModel):
    """Complete strategic Brand Advice Report returned by `advise_brand`."""

    brand_id: str
    brand_name: str
    context_stage: ContextStage
    overall_alignment_score: int = Field(ge=0, le=100)
    executive_summary: str
    lens_scores: list[LensScore]
    recommendations: list[BrandAdviceRecommendation]
    design_md_score: int = Field(ge=0, le=100)
    model_used: str
    generated_at: str


class BrandAdvisorChatResponse(BaseModel):
    """Grounded conversational response from `chat_brand_advisor`."""

    reply: str
    cited_findings: list[str] = Field(default_factory=list)
    suggested_recommendations: list[BrandAdviceRecommendation] = Field(default_factory=list)
    model_used: str


class ApplyAdviceResult(BaseModel):
    """Result returned after applying a `ProposedBrandPatch` via `apply_advisor_recommendation`."""

    status: Literal["applied"] = "applied"
    brand_id: str
    brand_name: str
    recommendation_id: str | None = None
    applied_field_patches: dict[str, Any] = Field(default_factory=dict)
    rule_added: str | None = None
    rule_scope: RuleScope | None = None
    persisted: bool = False
    persisted_path: str | None = None
    design_md_score_before: int = Field(ge=0, le=100)
    design_md_score_after: int = Field(ge=0, le=100)
    design_md_valid_after: bool
    design_md_diff_summary: str
    design_md_diff: dict[str, Any] = Field(default_factory=dict)
    qontext_synced: bool = True
    qontext_receipt: dict[str, Any] | None = None
    updated_brand: dict[str, Any]


# ---------------------------------------------------------------------------
# Internal Gemini Structured Output Schemas (kept flat for strict JSON schema)
# ---------------------------------------------------------------------------


class _GeminiStrategicRecDraft(BaseModel):
    id: str
    severity: Literal["critical", "opportunity", "strength"] = "opportunity"
    lens: AdvisorLens = "audience_fit"
    title: str
    diagnosis: str
    audience_impact: str
    rule_to_add: str | None = None
    rule_scope: RuleScope = "presentation_rules"
    patch_preview: str | None = None


class _GeminiStrategicSynthesis(BaseModel):
    executive_summary: str
    strategic_recommendations: list[_GeminiStrategicRecDraft] = Field(default_factory=list)


class _GeminiChatSynthesis(BaseModel):
    reply: str
    cited_finding_ids: list[str] = Field(default_factory=list)
    suggested_recommendation_ids: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Deterministic Helper Math & Parsing
# ---------------------------------------------------------------------------


def _score_status(score: int) -> Literal["strong", "needs_attention", "critical"]:
    if score >= 80:
        return "strong"
    if score >= 55:
        return "needs_attention"
    return "critical"


def _normalize_hex(raw: str | None) -> str | None:
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not _HEX_RE.match(cleaned):
        return None
    cleaned = cleaned.lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    return f"#{cleaned.upper()}"


def _parse_length_to_px(raw: str | None) -> tuple[float | None, str]:
    """Parse CSS length (`px`, `pt`, `rem`, `em`) into `(value_in_px, original_unit)`."""
    if not raw or not isinstance(raw, str):
        return None, "px"
    match = _LENGTH_RE.match(raw)
    if not match:
        return None, "px"
    val = float(match.group(1))
    unit = (match.group(2) or "px").lower()
    if unit == "pt":
        return val * (96.0 / 72.0), "pt"
    if unit in {"rem", "em"}:
        return val * 16.0, unit
    return val, "px"


def _format_length_from_px(px_val: float, unit: str) -> str:
    """Convert pixel size back into the brand's preferred unit (`pt`, `rem`, `px`)."""
    if unit == "pt":
        return f"{round(px_val * (72.0 / 96.0), 1):g}pt"
    if unit in {"rem", "em"}:
        return f"{round(px_val / 16.0, 2):g}{unit}"
    return f"{round(px_val)}px"


def _derive_safe_non_avoid_hex(
    current_hex: str,
    avoid_colors: list[str],
    background_hex: str,
    *,
    min_contrast: float = 3.0,
) -> str:
    """Shift a drifted/avoided color in OKLCH space so ΔE00 >= 12 from all avoided colors."""
    base_ok = hex_to_oklch(current_hex)
    bg_ok = hex_to_oklch(background_hex)
    avoid_norm = [hx for hx in (_normalize_hex(c) for c in avoid_colors) if hx]

    # Try lightness shifts first (preserves brand hue family), then hue rotations
    l_offsets = (
        [-0.14, -0.22, -0.30, 0.14, 0.22]
        if bg_ok["L"] > 0.5
        else [0.16, 0.24, 0.32, -0.14]
    )
    h_offsets = [0.0, -18.0, 18.0, -35.0, 35.0, -55.0, 55.0]

    best_hex = current_hex.upper()
    best_min_de = -1.0
    for dh in h_offsets:
        for dl in l_offsets:
            cand_l = max(0.18, min(0.86, base_ok["L"] + dl))
            cand_c = max(0.06, min(0.24, base_ok["C"] * 0.92 if base_ok["C"] > 0.04 else 0.12))
            cand_h = (base_ok["h"] + dh) % 360.0
            cand = oklch_to_hex(cand_l, cand_c, cand_h)
            min_de = min((delta_e_00(cand, ac) for ac in avoid_norm), default=99.0)
            ratio = contrast_ratio(cand, background_hex)
            if min_de >= 12.0 and ratio >= min_contrast:
                return cand
            if min_de > best_min_de and ratio >= min_contrast:
                best_min_de = min_de
                best_hex = cand
    return best_hex


def _has_accent_rationing_rule(brand: BrandMaster) -> bool:
    """Return True if the brand explicitly documents accent rationing or dark-ink-on-accent rules."""
    accent_hex = brand.visuals.colors.accent.upper()
    rule_corpus: list[str] = []
    if brand.visuals.color_system:
        rule_corpus.extend(brand.visuals.color_system.color_rationing_rules)
        for sw in brand.visuals.color_system.swatches:
            if sw.role == "accent" or sw.hex.upper() == accent_hex:
                rule_corpus.extend(sw.forbidden_contexts)
                rule_corpus.extend(sw.allowed_contexts)
                if sw.usage_ratio_target:
                    rule_corpus.append(sw.usage_ratio_target)
    rule_corpus.extend(brand.learned_preferences.presentation_rules)
    rule_corpus.extend(brand.learned_preferences.document_rules)
    if brand.onboarding:
        extra = brand.onboarding.model_extra or {}
        for rc in extra.get("rule_candidates", []) or []:
            if isinstance(rc, dict) and rc.get("statement"):
                rule_corpus.append(str(rc["statement"]))

    joined = " ".join(rule_corpus).lower()
    if not joined:
        return False
    has_accent_ref = (
        accent_hex.lower() in joined
        or "accent" in joined
        or "amber" in joined
        or "yellow" in joined
    )
    has_rationing_term = any(
        term in joined
        for term in (
            "ration",
            "at most one",
            "strictly one",
            "sparingly",
            "small doses",
            "never use",
            "text color",
            "focal",
            "≤ 2%",
            "<= 2%",
        )
    )
    return has_accent_ref and has_rationing_term


def _brand_is_industrial_dach(brand: BrandMaster) -> bool:
    """Detect whether the brand serves an industrial, engineering, or DACH manufacturing B2B audience."""
    lp = brand.identity.locale_profile
    if lp.region_archetype == "dach_industrial_b2b":
        return True
    sector_text = ""
    if brand.onboarding and brand.onboarding.sector:
        sec = brand.onboarding.sector
        sector_text = f"{sec.sector} {sec.family} {sec.category}".lower()
    audience_text = " ".join(
        [
            brand.identity.target_audience,
            *(p.role_title + " " + p.company_profile for p in brand.identity.personas),
            sector_text,
        ]
    ).lower()
    if any(
        sw in sector_text
        for sw in ("software", "saas", "ai company", "consumer", "media", "retail", "hospitality")
    ):
        return False
    return any(kw in audience_text for kw in _INDUSTRIAL_DACH_KEYWORDS)


def _brand_is_consumer_playful(brand: BrandMaster) -> bool:
    """Detect whether the brand targets consumer, playful, or lifestyle end-buyers."""
    lp = brand.identity.locale_profile
    if lp.region_archetype == "global_velocity_b2c" or lp.persuasion_style == "aspirational_lifestyle_outcome":
        return True
    audience_blob = " ".join(
        [
            brand.identity.target_audience,
            " ".join(brand.identity.tone_of_voice),
            *(p.role_title + " " + p.company_profile for p in brand.identity.personas),
        ]
    ).lower()
    if "b2c enterprise" in audience_blob or "enterprise" in audience_blob:
        return False
    return any(kw in audience_blob for kw in _CONSUMER_PLAYFUL_KEYWORDS)


# ---------------------------------------------------------------------------
# 6 Deterministic Diagnostic Lens Analyzers
# ---------------------------------------------------------------------------


def _analyze_audience_fit(brand: BrandMaster) -> tuple[LensScore, list[BrandAdviceRecommendation]]:
    recs: list[BrandAdviceRecommendation] = []
    score = 100
    identity = brand.identity
    vp = identity.voice_profile
    lp = identity.locale_profile
    layout = brand.visuals.layout_preferences
    fs = brand.onboarding.field_status if brand.onboarding else {}

    # 1. Missing target_audience or empty personas
    aud = identity.target_audience.strip()
    if not aud or fs.get("identity.target_audience") == "not_found":
        score -= 22
        inferred_aud = "Decision-makers and technical buyers in the core target sector"
        if brand.onboarding and brand.onboarding.sector:
            sec = brand.onboarding.sector
            cat = sec.category or sec.family or sec.sector
            inferred_aud = f"{cat} buyers, operations leads, and technical evaluators"
        recs.append(
            BrandAdviceRecommendation(
                id="audience-missing-icp",
                severity="opportunity",
                lens="audience_fit",
                title="Define an explicit Target Audience (ICP)",
                diagnosis=(
                    "Target audience (`identity.target_audience`) is missing or unconfirmed "
                    "(`field_status: not_found`), forcing downstream decks and offers to rely on generic assumptions."
                ),
                audience_impact=(
                    "Without a named buyer group, slide headlines, proof points, and tone cannot calibrate "
                    "to how real buyers evaluate risk and ROI."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={"identity": {"target_audience": inferred_aud}},
                    preview_summary=f"Set `identity.target_audience` to '{inferred_aud}'.",
                ),
            )
        )

    if not identity.personas:
        score -= 14
        starter_role = (
            "Head of Strategic Procurement & Engineering"
            if _brand_is_industrial_dach(brand)
            else "VP Operations / Primary Economic Buyer"
        )
        recs.append(
            BrandAdviceRecommendation(
                id="audience-empty-personas",
                severity="opportunity",
                lens="audience_fit",
                title="Add structured buyer personas (`identity.personas`)",
                diagnosis=(
                    f"{identity.name} currently defines 0 structured buyer personas in `identity.personas[]`, "
                    "leaving pain points, evaluation metrics, and buying objections unmapped."
                ),
                audience_impact=(
                    "Populating 2–3 concrete personas enables presentations, battlecards, and DIN offers "
                    "to preempt real buyer objections rather than reciting internal feature lists."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={
                        "identity": {
                            "personas": [
                                {
                                    "persona_id": "primary-buyer",
                                    "role_title": starter_role,
                                    "company_profile": aud or "Core mid-market and enterprise accounts",
                                    "pain_points": [
                                        "High vendor switching risk and unverified delivery commitments"
                                    ],
                                    "evaluation_metrics": [
                                        "Verifiable quality proof",
                                        "Predictable time-to-value",
                                    ],
                                    "objections": [
                                        "Can this supplier prove repeatability and compliance before rollout?"
                                    ],
                                }
                            ]
                        }
                    },
                    preview_summary=f"Seed starter buyer persona '{starter_role}' in `identity.personas`.",
                ),
            )
        )

    # 2. Industrial / DACH / Enterprise vs. playful archetype, pill radius, or low formality
    radius_px, _ = _parse_length_to_px(layout.border_radius)
    archetype_low = layout.style_archetype.strip().lower()
    is_industrial_dach = _brand_is_industrial_dach(brand)
    is_consumer_playful = _brand_is_consumer_playful(brand)

    if is_industrial_dach:
        if archetype_low in _PLAYFUL_ARCHETYPES:
            score -= 22
            recs.append(
                BrandAdviceRecommendation(
                    id="audience-industrial-archetype-mismatch",
                    severity="critical",
                    lens="audience_fit",
                    title="Visual archetype clashes with industrial/DACH buyer expectations",
                    diagnosis=(
                        f"{identity.name} targets an industrial/DACH technical audience "
                        f"(`locale_profile.region_archetype='{lp.region_archetype}'`, audience='{aud[:90]}'), "
                        f"yet `layout_preferences.style_archetype` is set to '{layout.style_archetype}'."
                    ),
                    audience_impact=(
                        "Engineering and procurement buyers in DACH associate hyper-stylized startup templates "
                        "with consumer marketing fluff rather than drawing-true operational reliability."
                    ),
                    proposed_patch=ProposedBrandPatch(
                        field_patches={
                            "visuals": {
                                "layout_preferences": {
                                    "style_archetype": "swiss-editorial-specimen",
                                }
                            }
                        },
                        rule_to_add=(
                            "Use Swiss editorial specimen grids and disciplined technical hierarchy "
                            "instead of playful consumer layouts."
                        ),
                        rule_scope="presentation_rules",
                        preview_summary="Switch `style_archetype` to `'swiss-editorial-specimen'` and add layout rule.",
                    ),
                )
            )

        if radius_px is not None and radius_px >= 16.0:
            score -= 20
            recs.append(
                BrandAdviceRecommendation(
                    id="audience-industrial-pill-radius",
                    severity="critical",
                    lens="audience_fit",
                    title=f"Rounded {layout.border_radius} pill geometry undermines industrial credibility",
                    diagnosis=(
                        f"`visuals.layout_preferences.border_radius` is `{layout.border_radius}` (≥16px), "
                        f"which conflicts with {identity.name}'s industrial/DACH engineering positioning."
                    ),
                    audience_impact=(
                        "Oversized consumer pill corners soften perceived precision on technical datasheets, "
                        "DIN 5008 quotes, and executive decks."
                    ),
                    proposed_patch=ProposedBrandPatch(
                        field_patches={"visuals": {"layout_preferences": {"border_radius": "0px"}}},
                        rule_to_add="Enforce crisp 0px architectural corners across cards, tables, and technical callouts.",
                        rule_scope="presentation_rules",
                        preview_summary=f"Tighten `border_radius` from `{layout.border_radius}` to `0px`.",
                    ),
                )
            )

        if vp.formality <= 2:
            score -= 18
            recs.append(
                BrandAdviceRecommendation(
                    id="audience-industrial-low-formality",
                    severity="critical",
                    lens="audience_fit",
                    title=f"Voice formality ({vp.formality}/5) is too casual for DACH/industrial procurement",
                    diagnosis=(
                        f"`identity.voice_profile.formality` is `{vp.formality}/5` while targeting "
                        f"`{lp.region_archetype}` (`salutation_register='{lp.salutation_register}'`)."
                    ),
                    audience_impact=(
                        "Overly casual phrasing erodes trust with German/European technical buyers and procurement committees."
                    ),
                    proposed_patch=ProposedBrandPatch(
                        field_patches={"identity": {"voice_profile": {"formality": 4}}},
                        rule_to_add="Maintain formal, engineering-led register (formality 4/5) on proposals and executive decks.",
                        rule_scope="copywriting_rules",
                        preview_summary=f"Raise `voice_profile.formality` from `{vp.formality}` to `4`.",
                    ),
                )
            )

    # 3. Consumer / playful / creative audience paired with ultra-rigid 0px + formality >= 5
    if is_consumer_playful and (radius_px is not None and radius_px <= 1.0) and vp.formality >= 5:
        score -= 22
        recs.append(
            BrandAdviceRecommendation(
                id="audience-consumer-clinical-mismatch",
                severity="critical",
                lens="audience_fit",
                title="Rigid 0px clinical formality clashes with consumer/creative audience",
                diagnosis=(
                    f"{identity.name} targets a consumer/creative audience ('{aud[:90]}') "
                    f"but pairs `{layout.border_radius}` razor-sharp geometry with institutional formality `{vp.formality}/5`."
                ),
                audience_impact=(
                    "Consumer and lifestyle audiences read clinical 0px layouts and 5/5 institutional phrasing "
                    "as cold and unapproachable, hurting engagement and brand affinity."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={
                        "visuals": {
                            "layout_preferences": {
                                "border_radius": "12px",
                                "style_archetype": "editorial-modern",
                            }
                        },
                        "identity": {"voice_profile": {"formality": 2, "warmth": 4}},
                    },
                    preview_summary="Soften `border_radius` to `12px`, set `style_archetype='editorial-modern'`, and calibrate formality/warmth (2/4).",
                ),
            )
        )

    # 4. Voice slider vs. tone_of_voice tag contradictions
    tone_lower = {t.strip().lower() for t in identity.tone_of_voice if t.strip()}
    formal_hits = sorted(tone_lower & _FORMAL_TONE_TAGS)
    casual_hits = sorted(tone_lower & _CASUAL_TONE_TAGS)
    warm_hits = sorted(tone_lower & _WARM_TONE_TAGS)
    clinical_hits = sorted(tone_lower & _CLINICAL_TONE_TAGS)
    tech_hits = sorted(tone_lower & _TECHNICAL_TONE_TAGS)
    bold_hits = sorted(tone_lower & _BOLD_TONE_TAGS)

    if formal_hits and vp.formality <= 2:
        score -= 16
        recs.append(
            BrandAdviceRecommendation(
                id="audience-slider-formality-contradiction",
                severity="critical",
                lens="audience_fit",
                title="Voice formality slider contradicts declared tone tags",
                diagnosis=(
                    f"`tone_of_voice` includes {', '.join(repr(t) for t in formal_hits)}, "
                    f"but `voice_profile.formality` is `{vp.formality}/5` (conversational/casual)."
                ),
                audience_impact=(
                    "Copywriters and generation agents receive conflicting instructions, producing erratic register across slides."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={"identity": {"voice_profile": {"formality": 4}}},
                    preview_summary=f"Align `voice_profile.formality` from `{vp.formality}` to `4` to match {', '.join(formal_hits)}.",
                ),
            )
        )
    elif casual_hits and vp.formality >= 5:
        score -= 12
        recs.append(
            BrandAdviceRecommendation(
                id="audience-slider-casual-contradiction",
                severity="opportunity",
                lens="audience_fit",
                title="Institutional formality (5/5) contradicts casual tone tags",
                diagnosis=(
                    f"`tone_of_voice` includes {', '.join(repr(t) for t in casual_hits)}, "
                    f"yet `voice_profile.formality` is locked at `{vp.formality}/5`."
                ),
                audience_impact="Copy defaults to stiff institutional phrasing instead of the intended approachable voice.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"identity": {"voice_profile": {"formality": 2}}},
                    preview_summary="Lower `voice_profile.formality` from `5` to `2`.",
                ),
            )
        )

    if warm_hits and vp.warmth <= 2:
        score -= 16
        recs.append(
            BrandAdviceRecommendation(
                id="audience-slider-warmth-contradiction",
                severity="critical",
                lens="audience_fit",
                title="Low warmth slider contradicts declared warm/human-first tone",
                diagnosis=(
                    f"`tone_of_voice` declares {', '.join(repr(t) for t in warm_hits)}, "
                    f"but `voice_profile.warmth` is `{vp.warmth}/5` (clinical/objective)."
                ),
                audience_impact=(
                    "Brand messaging feels colder than intended on customer-facing touchpoints and outreach copy."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={"identity": {"voice_profile": {"warmth": 4}}},
                    preview_summary=f"Raise `voice_profile.warmth` from `{vp.warmth}` to `4`.",
                ),
            )
        )
    elif clinical_hits and vp.warmth >= 5:
        score -= 10
        recs.append(
            BrandAdviceRecommendation(
                id="audience-slider-clinical-contradiction",
                severity="opportunity",
                lens="audience_fit",
                title="High warmth (5/5) contradicts clinical tone tags",
                diagnosis=(
                    f"`tone_of_voice` specifies {', '.join(repr(t) for t in clinical_hits)} while `voice_profile.warmth` is `5/5`."
                ),
                audience_impact="Overly emotive copy dilutes analytical authority.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"identity": {"voice_profile": {"warmth": 2}}},
                    preview_summary="Lower `voice_profile.warmth` from `5` to `2`.",
                ),
            )
        )

    if tech_hits and vp.technicality <= 2:
        score -= 10
        recs.append(
            BrandAdviceRecommendation(
                id="audience-slider-technicality-contradiction",
                severity="opportunity",
                lens="audience_fit",
                title="Low technicality slider contradicts technical/engineering tone",
                diagnosis=(
                    f"`tone_of_voice` includes {', '.join(repr(t) for t in tech_hits)} while `voice_profile.technicality` is `{vp.technicality}/5`."
                ),
                audience_impact="Technical evaluators see high-level fluff instead of concrete specifications.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"identity": {"voice_profile": {"technicality": 4}}},
                    preview_summary=f"Raise `voice_profile.technicality` from `{vp.technicality}` to `4`.",
                ),
            )
        )

    if bold_hits and vp.boldness <= 2:
        score -= 10
        recs.append(
            BrandAdviceRecommendation(
                id="audience-slider-boldness-contradiction",
                severity="opportunity",
                lens="audience_fit",
                title="Conservative boldness slider contradicts bold/challenger tone",
                diagnosis=(
                    f"`tone_of_voice` includes {', '.join(repr(t) for t in bold_hits)} while `voice_profile.boldness` is `{vp.boldness}/5`."
                ),
                audience_impact="Positioning headlines read hedged rather than high-conviction.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"identity": {"voice_profile": {"boldness": 4}}},
                    preview_summary=f"Raise `voice_profile.boldness` from `{vp.boldness}` to `4`.",
                ),
            )
        )

    # 5. Color chroma/temperature sanity check for industrial DACH
    p_ok = hex_to_oklch(brand.visuals.colors.primary)
    if is_industrial_dach and p_ok["C"] > 0.25 and (290.0 <= p_ok["h"] <= 355.0):
        score -= 8
        recs.append(
            BrandAdviceRecommendation(
                id="audience-industrial-neon-chroma",
                severity="opportunity",
                lens="audience_fit",
                title="High-chroma magenta primary may feel off-sector for industrial DACH buyers",
                diagnosis=(
                    f"Primary color `{brand.visuals.colors.primary}` measures OKLCH(L={p_ok['L']}, C={p_ok['C']}, h={p_ok['h']}°), "
                    "which sits in a hyper-saturated consumer magenta hue range."
                ),
                audience_impact="Industrial buyers typically expect grounded blues, graphites, or disciplined signal accents.",
            )
        )

    score = max(0, min(100, score))
    if not any(r.severity == "critical" for r in recs) and score >= 80:
        persona_names = ", ".join(p.role_title for p in identity.personas[:2]) or "defined ICP"
        recs.append(
            BrandAdviceRecommendation(
                id="audience-fit-strength",
                severity="strength",
                lens="audience_fit",
                title="Visual posture and voice sliders align cleanly with target personas",
                diagnosis=(
                    f"Archetype `{layout.style_archetype}` (`border_radius: {layout.border_radius}`), "
                    f"locale `{lp.region_archetype}`, and voice sliders "
                    f"(formality={vp.formality}, technicality={vp.technicality}, boldness={vp.boldness}, warmth={vp.warmth}) "
                    f"are cohesive for {persona_names}."
                ),
                audience_impact=(
                    "Buyers experience consistent visual authority and persuasive register across decks, documents, and web touchpoints."
                ),
            )
        )

    crit_n = sum(1 for r in recs if r.severity == "critical")
    opp_n = sum(1 for r in recs if r.severity == "opportunity")
    summary = (
        f"Strong persona, archetype, and voice alignment ({score}/100)."
        if crit_n == 0 and opp_n == 0
        else f"{crit_n} critical misalignment(s) and {opp_n} opportunity item(s) across audience, geometry, and voice sliders."
    )
    return (
        LensScore(
            lens="audience_fit",
            label=LENS_LABELS["audience_fit"],
            score=score,
            status=_score_status(score),
            summary=summary,
        ),
        recs,
    )


def _analyze_color_consistency(brand: BrandMaster) -> tuple[LensScore, list[BrandAdviceRecommendation]]:
    recs: list[BrandAdviceRecommendation] = []
    score = 100
    c = brand.visuals.colors
    ob = brand.onboarding
    avoid_colors = [hx for hx in (_normalize_hex(x) for x in (ob.avoid.colors if ob else [])) if hx]
    wcag = audit_color_accessibility(brand)
    companions = derive_oklch_companion_tokens(
        primary_hex=c.primary,
        accent_hex=c.accent,
        text_hex=c.text_primary,
        background_hex=c.background,
        avoid_colors=avoid_colors,
    )

    # 1. Onboarding avoid color collision OR perceptual drift (ΔE00 < 8.0)
    slots: tuple[tuple[str, str], ...] = (
        ("primary", c.primary),
        ("secondary", c.secondary),
        ("accent", c.accent),
        ("background", c.background),
        ("surface", c.surface),
        ("text_primary", c.text_primary),
        ("text_secondary", c.text_secondary),
    )
    min_avoid_de: float | None = None
    for slot_name, slot_hex in slots:
        for bad_hex in avoid_colors:
            de = round(delta_e_00(slot_hex, bad_hex), 2)
            if min_avoid_de is None or de < min_avoid_de:
                min_avoid_de = de
            if slot_hex.upper() == bad_hex.upper() or de < 8.0:
                score -= 24
                min_c = 4.5 if slot_name in {"text_primary", "text_secondary"} else 3.0
                safe_hex = _derive_safe_non_avoid_hex(
                    slot_hex, avoid_colors, c.background, min_contrast=min_c
                )
                kind_str = "exact collision" if de == 0 else f"perceptual drift (ΔE00={de} < 8.0)"
                recs.append(
                    BrandAdviceRecommendation(
                        id=f"color-avoid-drift-{slot_name}",
                        severity="critical",
                        lens="color_consistency",
                        title=f"`{slot_name}` ({slot_hex}) violates rejected color `{bad_hex}`",
                        diagnosis=(
                            f"`visuals.colors.{slot_name}` (`{slot_hex}`) has an {kind_str} with "
                            f"onboarding-rejected token `{bad_hex}` in `onboarding.avoid.colors`."
                        ),
                        audience_impact=(
                            "Using a color visually indistinguishable from an explicitly rejected brand swatch "
                            "breaks visual governance and causes instant off-brand recognition."
                        ),
                        proposed_patch=ProposedBrandPatch(
                            field_patches={"visuals": {"colors": {slot_name: safe_hex}}},
                            rule_to_add=(
                                f"Use {safe_hex} for `{slot_name}` and maintain ≥10.0 ΔE00 separation from rejected color {bad_hex}."
                            ),
                            rule_scope="presentation_rules",
                            preview_summary=f"Replace `visuals.colors.{slot_name}` (`{slot_hex}`) with safe non-avoid token `{safe_hex}`.",
                        ),
                    )
                )
                break

    # 2. WCAG 2.2 Contrast Failures on semantic foreground/background pairs
    tp_bg = contrast_ratio(c.text_primary, c.background)
    if tp_bg < 4.5:
        score -= 28
        suggested = suggest_accessible_hex(c.text_primary, c.background, target_ratio=4.5)
        recs.append(
            BrandAdviceRecommendation(
                id="color-wcag-text-primary-bg",
                severity="critical",
                lens="color_consistency",
                title=f"Primary text fails WCAG 2.2 AA on canvas ({tp_bg}:1)",
                diagnosis=(
                    f"`text_primary` (`{c.text_primary}`) on `background` (`{c.background}`) measures "
                    f"`{tp_bg}:1` — far below the WCAG 2.2 AA 4.5:1 requirement for body copy."
                ),
                audience_impact=(
                    "Body prose, specifications, and tables become unreadable on projectors, laptops, and printouts."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={"visuals": {"colors": {"text_primary": suggested}}},
                    preview_summary=f"Adjust `visuals.colors.text_primary` from `{c.text_primary}` to `{suggested}` (≥4.5:1 AA).",
                ),
            )
        )

    tp_surf = contrast_ratio(c.text_primary, c.surface)
    if tp_surf < 4.5 and tp_bg >= 4.5:
        score -= 22
        suggested = suggest_accessible_hex(c.text_primary, c.surface, target_ratio=4.5)
        recs.append(
            BrandAdviceRecommendation(
                id="color-wcag-text-primary-surface",
                severity="critical",
                lens="color_consistency",
                title=f"Primary text fails WCAG 2.2 AA on card surface ({tp_surf}:1)",
                diagnosis=(
                    f"`text_primary` (`{c.text_primary}`) on `surface` (`{c.surface}`) measures "
                    f"`{tp_surf}:1` (< 4.5:1 WCAG AA)."
                ),
                audience_impact="Card content and callout panels lose legibility compared to the main page canvas.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"visuals": {"colors": {"text_primary": suggested}}},
                    preview_summary=f"Adjust `visuals.colors.text_primary` to `{suggested}` for ≥4.5:1 card legibility.",
                ),
            )
        )

    ts_bg = contrast_ratio(c.text_secondary, c.background)
    ts_surf = contrast_ratio(c.text_secondary, c.surface)
    if ts_bg < 4.5:
        sev: Literal["critical", "opportunity"] = "critical" if ts_bg < 3.0 else "opportunity"
        score -= 20 if sev == "critical" else 10
        suggested = suggest_accessible_hex(c.text_secondary, c.background, target_ratio=4.5)
        recs.append(
            BrandAdviceRecommendation(
                id="color-wcag-text-secondary-bg",
                severity=sev,
                lens="color_consistency",
                title=f"Secondary text fails WCAG 2.2 AA on canvas ({ts_bg}:1)",
                diagnosis=(
                    f"`text_secondary` (`{c.text_secondary}`) on `background` (`{c.background}`) achieves "
                    f"`{ts_bg}:1` (target ≥4.5:1 WCAG AA)."
                ),
                audience_impact=(
                    "Captions, legal footers, slide kickers, and table metadata wash out for buyers on lower-contrast screens."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={"visuals": {"colors": {"text_secondary": suggested}}},
                    preview_summary=f"Adjust `visuals.colors.text_secondary` from `{c.text_secondary}` to `{suggested}` (≥4.5:1 AA).",
                ),
            )
        )
    elif ts_surf < 4.5:
        sev_s: Literal["critical", "opportunity"] = "critical" if ts_surf < 3.0 else "opportunity"
        score -= 14 if sev_s == "critical" else 7
        suggested = suggest_accessible_hex(c.text_secondary, c.surface, target_ratio=4.5)
        recs.append(
            BrandAdviceRecommendation(
                id="color-wcag-text-secondary-surface",
                severity=sev_s,
                lens="color_consistency",
                title=f"Secondary text drops below WCAG AA on elevated surface ({ts_surf}:1)",
                diagnosis=(
                    f"`text_secondary` (`{c.text_secondary}`) passes on `background` (`{ts_bg}:1`) "
                    f"but drops to `{ts_surf}:1` on `surface` (`{c.surface}`, target ≥4.5:1)."
                ),
                audience_impact="Card eyebrows and secondary labels lose sharpness inside elevated cards.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"visuals": {"colors": {"text_secondary": suggested}}},
                    preview_summary=f"Tune `visuals.colors.text_secondary` to `{suggested}` so both canvas and surface pass WCAG AA.",
                ),
            )
        )

    prim_bg = contrast_ratio(c.primary, c.background)
    if prim_bg < 3.0:
        sev_p: Literal["critical", "opportunity"] = "critical" if prim_bg < 2.0 else "opportunity"
        score -= 16 if sev_p == "critical" else 8
        suggested = suggest_accessible_hex(c.primary, c.background, target_ratio=4.5)
        recs.append(
            BrandAdviceRecommendation(
                id="color-wcag-primary-bg",
                severity=sev_p,
                lens="color_consistency",
                title=f"Primary brand color lacks UI/heading contrast on canvas ({prim_bg}:1)",
                diagnosis=(
                    f"`primary` (`{c.primary}`) on `background` (`{c.background}`) measures `{prim_bg}:1` "
                    "(below WCAG 2.2 3.0:1 minimum for UI graphics and large display headings)."
                ),
                audience_impact=(
                    "Brand-colored headings, links, and diagram strokes fail to stand out against the default canvas."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={"visuals": {"colors": {"primary": suggested}}},
                    rule_to_add=(
                        f"Pair primary `{c.primary}` with high-contrast companion `{suggested}` on `{c.background}` surfaces."
                    ),
                    rule_scope="presentation_rules",
                    preview_summary=f"Adjust `primary` to `{suggested}` (≥4.5:1 on `{c.background}`) or enforce dark/light surface pairing.",
                ),
            )
        )

    # 3. Bright yellow/amber accent trap on light canvas WITHOUT a rationing rule
    bg_ok = hex_to_oklch(c.background)
    acc_ok = hex_to_oklch(c.accent)
    acc_bg = contrast_ratio(c.accent, c.background)
    is_light_bg = bg_ok["L"] >= 0.78
    is_yellow_amber = acc_ok["L"] >= 0.68 and 45.0 <= acc_ok["h"] <= 115.0
    if is_light_bg and acc_bg < 3.0 and (is_yellow_amber or acc_bg < 2.2):
        if not _has_accent_rationing_rule(brand):
            sev_acc: Literal["critical", "opportunity"] = "critical" if acc_bg < 2.0 else "opportunity"
            score -= 16 if sev_acc == "critical" else 9
            acc_suggested = suggest_accessible_hex(c.accent, c.background, target_ratio=4.5)
            recs.append(
                BrandAdviceRecommendation(
                    id="color-accent-yellow-trap",
                    severity=sev_acc,
                    lens="color_consistency",
                    title=f"Bright accent `{c.accent}` on light canvas lacks rationing guardrail ({acc_bg}:1)",
                    diagnosis=(
                        f"Accent `{c.accent}` (OKLCH L={acc_ok['L']}, h={acc_ok['h']}°) has only `{acc_bg}:1` "
                        f"contrast on `{c.background}` and has no documented rationing / never-text-on-white rule."
                    ),
                    audience_impact=(
                        "AI generators and slide authors frequently set bright yellow/amber directly as headline text "
                        "or icons on white, causing immediate WCAG legibility failure."
                    ),
                    proposed_patch=ProposedBrandPatch(
                        field_patches={},
                        rule_to_add=(
                            f"Never use accent {c.accent} as text on {c.background} ({acc_bg}:1); "
                            f"ration {c.accent} to strictly 1 focal callout/fill per slide paired with {c.text_primary} ink "
                            f"(or use {acc_suggested} when accent text on light is required)."
                        ),
                        rule_scope="presentation_rules",
                        preview_summary=(
                            f"Add explicit accent rationing & dark-ink-on-{c.accent} rule (accessible text fallback: `{acc_suggested}`)."
                        ),
                    ),
                )
            )

    # 4. Near-duplicate palette colors (primary vs secondary, primary vs accent)
    de_prim_sec = round(delta_e_00(c.primary, c.secondary), 2)
    if c.primary.upper() != c.secondary.upper() and de_prim_sec < 5.0:
        score -= 10
        recs.append(
            BrandAdviceRecommendation(
                id="color-near-duplicate-secondary",
                severity="opportunity",
                lens="color_consistency",
                title=f"`secondary` ({c.secondary}) is perceptually too close to `primary` (ΔE00={de_prim_sec})",
                diagnosis=(
                    f"`primary` (`{c.primary}`) and `secondary` (`{c.secondary}`) differ by only `ΔE00={de_prim_sec}` "
                    "(< 5.0), reading as an accidental color drift rather than an intentional tonal step."
                ),
                audience_impact="Buttons, hover states, and secondary chart series lack clear visual hierarchy.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"visuals": {"colors": {"secondary": companions["secondary"]}}},
                    preview_summary=f"Replace `secondary` (`{c.secondary}`) with OKLCH structural shade `{companions['secondary']}`.",
                ),
            )
        )

    de_prim_acc = round(delta_e_00(c.primary, c.accent), 2)
    if c.primary.upper() != c.accent.upper() and de_prim_acc < 5.0:
        score -= 8
        recs.append(
            BrandAdviceRecommendation(
                id="color-near-duplicate-accent",
                severity="opportunity",
                lens="color_consistency",
                title=f"`accent` ({c.accent}) lacks separation from `primary` (ΔE00={de_prim_acc})",
                diagnosis=(
                    f"`accent` (`{c.accent}`) sits within `ΔE00={de_prim_acc}` of `primary` (`{c.primary}`), "
                    "reducing CTA salience."
                ),
                audience_impact="Primary calls-to-action and KPI highlights blend into structural chrome.",
            )
        )

    # 5. Surface differentiation (`surface == background`)
    de_surf_bg = round(delta_e_00(c.surface, c.background), 2)
    if c.surface.upper() == c.background.upper() or de_surf_bg < 0.8:
        score -= 8
        recs.append(
            BrandAdviceRecommendation(
                id="color-missing-surface-differentiation",
                severity="opportunity",
                lens="color_consistency",
                title=f"`surface` ({c.surface}) has zero tonal lift from `background` ({c.background})",
                diagnosis=(
                    f"`visuals.colors.surface` (`{c.surface}`) is indistinguishable from `background` (`{c.background}`, "
                    f"ΔE00={de_surf_bg})."
                ),
                audience_impact="Cards, comparison tables, and callout boxes flatten into the canvas without crisp separation.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"visuals": {"colors": {"surface": companions["surface"]}}},
                    preview_summary=f"Set `visuals.colors.surface` to OKLCH-derived `{companions['surface']}`.",
                ),
            )
        )

    # 6. Missing dark-mode tokens (on light-canvas brands)
    has_dark_tokens = bool(
        (brand.visuals.color_system and brand.visuals.color_system.dark_mode_tokens)
        or (ob and isinstance((ob.model_extra or {}).get("dark"), dict) and (ob.model_extra or {}).get("dark"))
    )
    if is_light_bg and not has_dark_tokens:
        score -= 6
        dark_tokens = {
            "background": "#111827",
            "surface": "#1F2937",
            "text_primary": "#F9FAFB",
            "text_secondary": "#CBD5E1",
            "primary_on_dark": suggest_accessible_hex(c.primary, "#111827", target_ratio=4.5),
            "accent_on_dark": c.accent,
        }
        recs.append(
            BrandAdviceRecommendation(
                id="color-missing-dark-mode-tokens",
                severity="opportunity",
                lens="color_consistency",
                title="Add dark-mode surface tokens for cover slides and dark UI views",
                diagnosis=(
                    f"{brand.identity.name} defines a light canvas (`{c.background}`) without explicit "
                    "`visuals.color_system.dark_mode_tokens`."
                ),
                audience_impact=(
                    "Without explicit dark-surface tokens, dark hero slides and dashboard previews risk ad-hoc slate fallbacks."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={"visuals": {"color_system": {"dark_mode_tokens": dark_tokens}}},
                    preview_summary="Populate WCAG-checked `visuals.color_system.dark_mode_tokens`.",
                ),
            )
        )

    score = max(0, min(100, score))
    if not any(r.severity == "critical" for r in recs) and score >= 80:
        avoid_note = (
            f"; ≥{min_avoid_de} ΔE00 clear of avoided color(s)" if min_avoid_de is not None else ""
        )
        ration_note = (
            " with documented accent rationing" if _has_accent_rationing_rule(brand) else ""
        )
        recs.append(
            BrandAdviceRecommendation(
                id="color-consistency-strength",
                severity="strength",
                lens="color_consistency",
                title="High-contrast accessible palette with disciplined token separation",
                diagnosis=(
                    f"`text_primary` (`{c.text_primary}`) achieves `{tp_bg}:1` on `{c.background}` and "
                    f"`text_secondary` (`{c.text_secondary}`) achieves `{ts_bg}:1` (WCAG audit {wcag.accessibility_score}/100"
                    f"{avoid_note}{ration_note})."
                ),
                audience_impact=(
                    "Every slide, printed sheet, and web view maintains crisp legibility and unambiguous visual hierarchy."
                ),
            )
        )

    crit_n = sum(1 for r in recs if r.severity == "critical")
    opp_n = sum(1 for r in recs if r.severity == "opportunity")
    summary = (
        f"Clean WCAG contrast ({tp_bg}:1 primary text) and palette harmony ({score}/100)."
        if crit_n == 0 and opp_n == 0
        else f"{crit_n} critical color/contrast defect(s) and {opp_n} palette refinement opportunity(ies)."
    )
    return (
        LensScore(
            lens="color_consistency",
            label=LENS_LABELS["color_consistency"],
            score=score,
            status=_score_status(score),
            summary=summary,
        ),
        recs,
    )


def _analyze_typography_hierarchy(brand: BrandMaster) -> tuple[LensScore, list[BrandAdviceRecommendation]]:
    recs: list[BrandAdviceRecommendation] = []
    score = 100
    t = brand.visuals.typography
    ob = brand.onboarding
    fs = ob.field_status if ob else {}
    avoid_fonts = [f.strip() for f in (ob.avoid.fonts if ob else []) if f.strip()]
    avoid_fonts_lower = {f.lower() for f in avoid_fonts}

    def _safe_replacement(role: str) -> str:
        candidates = (
            ["JetBrains Mono", "IBM Plex Mono", "SFMono-Regular"]
            if role == "mono_font"
            else ["Inter", "Helvetica Neue", "DM Sans", "IBM Plex Sans"]
        )
        for cand in candidates:
            if cand.lower() not in avoid_fonts_lower:
                return cand
        return "Inter"

    # 1. Avoided font active in heading_font / body_font / mono_font / editorial_font
    role_fonts: list[tuple[str, str]] = [
        ("heading_font", t.heading_font),
        ("body_font", t.body_font),
        ("mono_font", t.mono_font),
    ]
    if t.editorial_font:
        role_fonts.append(("editorial_font", t.editorial_font))

    for role, active_font in role_fonts:
        af_low = active_font.strip().lower()
        hit = next(
            (bf for bf in avoid_fonts if af_low == bf.lower() or re.search(rf"\b{re.escape(bf.lower())}\b", af_low)),
            None,
        )
        if hit:
            score -= 30
            replacement = _safe_replacement(role)
            recs.append(
                BrandAdviceRecommendation(
                    id=f"typo-avoid-font-{role}",
                    severity="critical",
                    lens="typography_hierarchy",
                    title=f"Rejected font '{active_font}' is active on `{role}`",
                    diagnosis=(
                        f"`visuals.typography.{role}` is set to `'{active_font}'`, which conflicts with "
                        f"`onboarding.avoid.fonts` (`'{hit}'`)."
                    ),
                    audience_impact=(
                        "Rendering artifacts in an explicitly rejected typeface immediately breaks brand identity "
                        "and violates `DESIGN.md` lint rules."
                    ),
                    proposed_patch=ProposedBrandPatch(
                        field_patches={"visuals": {"typography": {role: replacement}}},
                        rule_to_add=f"Set {role.replace('_', ' ')} in {replacement}; never use {hit}.",
                        rule_scope="presentation_rules",
                        preview_summary=f"Replace `visuals.typography.{role}` (`{active_font}`) with `{replacement}`.",
                    ),
                )
            )

    # 2. Avoided font leaking inside typography.font_stacks fallback stacks
    for stack_key, stack_meta in (t.font_stacks or {}).items():
        fb_raw = stack_meta.fallback_stack or ""
        families = [fam.strip() for fam in fb_raw.split(",") if fam.strip()]
        bad_fams = [
            fam
            for fam in families
            if fam.strip("'\"").lower() in avoid_fonts_lower
        ]
        if bad_fams:
            score -= 20
            cleaned_stack = ", ".join(fam for fam in families if fam not in bad_fams)
            recs.append(
                BrandAdviceRecommendation(
                    id=f"typo-avoid-fallback-{stack_key}",
                    severity="critical",
                    lens="typography_hierarchy",
                    title=f"Rejected font leaked into `{stack_key}` fallback stack",
                    diagnosis=(
                        f"`visuals.typography.font_stacks.{stack_key}.fallback_stack` contains rejected font(s) "
                        f"{', '.join(bad_fams)} inside `\"{fb_raw}\"`."
                    ),
                    audience_impact=(
                        "On systems where the primary font isn't locally installed, browsers silently degrade to a banned typeface."
                    ),
                    proposed_patch=ProposedBrandPatch(
                        field_patches={
                            "visuals": {
                                "typography": {
                                    "font_stacks": {
                                        stack_key: {"fallback_stack": cleaned_stack or "sans-serif"}
                                    }
                                }
                            }
                        },
                        preview_summary=f"Strip {', '.join(bad_fams)} from `{stack_key}` fallback stack.",
                    ),
                )
            )

    # 3. Heading-to-body size ratio (supports px / pt / rem)
    h1_px, h1_unit = _parse_length_to_px(t.scale.h1)
    h2_px, h2_unit = _parse_length_to_px(t.scale.h2)
    body_px, body_unit = _parse_length_to_px(t.scale.body)

    h1_ratio: float | None = None
    h2_ratio: float | None = None
    if h1_px and body_px and body_px > 0:
        h1_ratio = round(h1_px / body_px, 2)
        if h1_ratio < 1.5:
            sev_h1: Literal["critical", "opportunity"] = "critical" if h1_ratio < 1.25 else "opportunity"
            score -= 22 if sev_h1 == "critical" else 12
            target_unit = h1_unit or body_unit
            rec_h1 = _format_length_from_px(body_px * 2.5, target_unit)
            recs.append(
                BrandAdviceRecommendation(
                    id="typo-weak-h1-ratio",
                    severity=sev_h1,
                    lens="typography_hierarchy",
                    title=f"Weak H1-to-body scale ratio ({h1_ratio}x < 1.5x)",
                    diagnosis=(
                        f"`scale.h1` (`{t.scale.h1}`) vs `scale.body` (`{t.scale.body}`) yields a ratio of "
                        f"`{h1_ratio}x` (minimum recommended ≥1.5x for scannable hierarchy)."
                    ),
                    audience_impact=(
                        "Slides and documents lose instant visual anchor points, forcing readers to hunt for key takeaways."
                    ),
                    proposed_patch=ProposedBrandPatch(
                        field_patches={"visuals": {"typography": {"scale": {"h1": rec_h1}}}},
                        preview_summary=f"Increase `visuals.typography.scale.h1` from `{t.scale.h1}` to `{rec_h1}` (~2.5x body).",
                    ),
                )
            )

    if h2_px and body_px and body_px > 0:
        h2_ratio = round(h2_px / body_px, 2)
        if h2_ratio < 1.15:
            sev_h2: Literal["critical", "opportunity"] = "critical" if h2_ratio <= 1.0 else "opportunity"
            score -= 16 if sev_h2 == "critical" else 8
            target_unit = h2_unit or body_unit
            rec_h2 = _format_length_from_px(body_px * 1.65, target_unit)
            recs.append(
                BrandAdviceRecommendation(
                    id="typo-weak-h2-ratio",
                    severity=sev_h2,
                    lens="typography_hierarchy",
                    title=f"Weak H2-to-body scale ratio ({h2_ratio}x < 1.15x)",
                    diagnosis=(
                        f"`scale.h2` (`{t.scale.h2}`) vs `scale.body` (`{t.scale.body}`) measures `{h2_ratio}x` "
                        "(below the 1.15x minimum separation for section headers)."
                    ),
                    audience_impact="Section titles collapse visually into body copy on dense slides and spec sheets.",
                    proposed_patch=ProposedBrandPatch(
                        field_patches={"visuals": {"typography": {"scale": {"h2": rec_h2}}}},
                        preview_summary=f"Adjust `visuals.typography.scale.h2` from `{t.scale.h2}` to `{rec_h2}` (~1.65x body).",
                    ),
                )
            )

    if h1_px and h2_px and h1_px <= h2_px:
        score -= 15
        recs.append(
            BrandAdviceRecommendation(
                id="typo-inverted-h1-h2",
                severity="critical",
                lens="typography_hierarchy",
                title=f"Inverted heading scale: H1 ({t.scale.h1}) ≤ H2 ({t.scale.h2})",
                diagnosis=f"`scale.h1` (`{t.scale.h1}`) is not larger than `scale.h2` (`{t.scale.h2}`).",
                audience_impact="Primary titles appear subordinate to section subheadings.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={
                        "visuals": {
                            "typography": {
                                "scale": {"h1": _format_length_from_px(h2_px * 1.45, h1_unit)}
                            }
                        }
                    },
                    preview_summary="Restore clear H1 > H2 typographic hierarchy.",
                ),
            )
        )

    # 4. Missing mono_font, type_styles, or typographic_rules
    if not t.mono_font.strip() or fs.get("visuals.typography.mono_font") == "not_found":
        score -= 8
        safe_mono = _safe_replacement("mono_font")
        recs.append(
            BrandAdviceRecommendation(
                id="typo-missing-mono-font",
                severity="opportunity",
                lens="typography_hierarchy",
                title="Confirm dedicated monospace font for metrics, SKUs, and tables",
                diagnosis=(
                    "`visuals.typography.mono_font` was not measured in onboarding sources (`not_found`)."
                ),
                audience_impact=(
                    "Tabular metrics, pricing columns, and technical tolerances align far more cleanly with an explicit monospace token."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={"visuals": {"typography": {"mono_font": safe_mono}}},
                    preview_summary=f"Confirm `visuals.typography.mono_font` as `'{safe_mono}'`.",
                ),
            )
        )

    has_type_styles = bool(t.type_styles) or bool(ob and ob.type_scale)
    if not has_type_styles:
        score -= 8
        recs.append(
            BrandAdviceRecommendation(
                id="typo-missing-type-styles",
                severity="opportunity",
                lens="typography_hierarchy",
                title="Define composite DTCG `type_styles` for print and slide roles",
                diagnosis=(
                    "`visuals.typography.type_styles` is empty (no explicit line-height, weight, or tracking per role)."
                ),
                audience_impact=(
                    "Composite type styles keep slide headlines, kickers, and A4 table headers visually identical across every generator."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={
                        "visuals": {
                            "typography": {
                                "type_styles": {
                                    "h1_slide": {
                                        "font_family": t.heading_font,
                                        "font_size": "3.0rem",
                                        "font_weight": 700,
                                        "line_height": 1.1,
                                        "letter_spacing": "-0.02em",
                                        "usage": "16:9 cover & hero slide titles",
                                    },
                                    "body_slide": {
                                        "font_family": t.body_font,
                                        "font_size": "1.125rem",
                                        "font_weight": 400,
                                        "line_height": 1.5,
                                        "usage": "Running slide copy and bullet specs",
                                    },
                                }
                            }
                        }
                    },
                    preview_summary="Add baseline `h1_slide` and `body_slide` composite `type_styles`.",
                ),
            )
        )

    has_typo_rules = bool(t.typographic_rules) or bool(
        ob
        and any(
            isinstance(rc, dict) and rc.get("about") == "typography"
            for rc in ((ob.model_extra or {}).get("rule_candidates") or [])
        )
    )
    if not has_typo_rules:
        score -= 6
        default_rule = (
            "Left-align headings and prose; enable `font-variant-numeric: tabular-nums` on all metric and pricing tables."
        )
        recs.append(
            BrandAdviceRecommendation(
                id="typo-missing-rules",
                severity="opportunity",
                lens="typography_hierarchy",
                title="Codify micro-typography rules (`typographic_rules`)",
                diagnosis="`visuals.typography.typographic_rules` is empty.",
                audience_impact="Explicit alignment, tracking, and tabular-numeral rules prevent ragged tables and inconsistent casing.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"visuals": {"typography": {"typographic_rules": [default_rule]}}},
                    rule_to_add=default_rule,
                    rule_scope="document_rules",
                    preview_summary="Add baseline alignment & tabular-numeral `typographic_rules`.",
                ),
            )
        )

    score = max(0, min(100, score))
    if not any(r.severity == "critical" for r in recs) and score >= 80:
        ratio_str = f"H1/body {h1_ratio}x, H2/body {h2_ratio}x" if (h1_ratio and h2_ratio) else "verified scale"
        recs.append(
            BrandAdviceRecommendation(
                id="typo-hierarchy-strength",
                severity="strength",
                lens="typography_hierarchy",
                title="Clear typographic hierarchy with zero avoided-font conflicts",
                diagnosis=(
                    f"Pairs `{t.heading_font}` headings, `{t.body_font}` body, and `{t.mono_font}` technical mono "
                    f"({ratio_str}) with complete isolation from rejected fonts."
                ),
                audience_impact="Buyers scan headlines, proof metrics, and detailed prose effortlessly across slides and A4 documents.",
            )
        )

    crit_n = sum(1 for r in recs if r.severity == "critical")
    opp_n = sum(1 for r in recs if r.severity == "opportunity")
    summary = (
        f"Coherent `{t.heading_font}` / `{t.body_font}` hierarchy ({score}/100)."
        if crit_n == 0 and opp_n == 0
        else f"{crit_n} critical typography violation(s) and {opp_n} hierarchy refinement(s)."
    )
    return (
        LensScore(
            lens="typography_hierarchy",
            label=LENS_LABELS["typography_hierarchy"],
            score=score,
            status=_score_status(score),
            summary=summary,
        ),
        recs,
    )


def _analyze_voice_differentiation(brand: BrandMaster) -> tuple[LensScore, list[BrandAdviceRecommendation]]:
    recs: list[BrandAdviceRecommendation] = []
    score = 100
    identity = brand.identity
    vp = identity.voice_profile

    # 1. Scan brand-owned copy surfaces for generic marketing hype clichés
    cliche_vocab: list[str] = list(HYPE_CLICHES)
    for phrase in (*vp.banned_phrases, *identity.locale_profile.cultural_dont_phrases):
        p_clean = phrase.strip().lower()
        if p_clean and p_clean not in cliche_vocab:
            cliche_vocab.append(p_clean)

    surfaces: list[tuple[str, str]] = [
        ("identity.tagline", identity.tagline),
        ("identity.mission", identity.mission),
        ("identity.tone_of_voice", " ".join(identity.tone_of_voice)),
        ("identity.keywords", " ".join(identity.keywords)),
    ]
    for idx, pillar in enumerate(identity.messaging_pillars, start=1):
        surfaces.append(
            (
                f"identity.messaging_pillars[{idx}]",
                " ".join([pillar.title, pillar.value_claim, *pillar.proof_points]),
            )
        )
    if identity.company_profile:
        surfaces.append(("company_profile.boilerplate_short", identity.company_profile.boilerplate_short))
        surfaces.append(("company_profile.boilerplate_long", identity.company_profile.boilerplate_long))

    cliche_hits: list[tuple[str, str]] = []
    seen_hits: set[tuple[str, str]] = set()
    for field_label, text in surfaces:
        if not text:
            continue
        low = text.lower()
        for cliche in cliche_vocab:
            if re.search(rf"\b{re.escape(cliche)}\b", low):
                key = (field_label, cliche)
                if key not in seen_hits:
                    seen_hits.add(key)
                    cliche_hits.append(key)

    if cliche_hits:
        in_primary_copy = any(
            fld in {"identity.tagline", "identity.mission"} for fld, _ in cliche_hits
        )
        sev_cliche: Literal["critical", "opportunity"] = (
            "critical" if (in_primary_copy or len(cliche_hits) >= 2) else "opportunity"
        )
        score -= 28 if sev_cliche == "critical" else 14
        matched_terms = sorted({term for _, term in cliche_hits})
        cited = "; ".join(f"`{fld}` contains '{term}'" for fld, term in cliche_hits[:5])
        patch_fields: dict[str, Any] = {}
        if any(fld == "identity.tagline" for fld, _ in cliche_hits):
            # Produce a clean, concrete fallback tagline grounded in brand mission/sector
            cleaned_tagline = identity.tagline
            for term in matched_terms:
                cleaned_tagline = re.sub(rf"\b{re.escape(term)}\b", "", cleaned_tagline, flags=re.IGNORECASE)
            cleaned_tagline = re.sub(r"\s{2,}", " ", cleaned_tagline).strip(" ,.-–—!")
            if len(cleaned_tagline) < 12:
                cleaned_tagline = (
                    f"{identity.name}: verifiable outcomes for {identity.target_audience[:45] or 'modern buyers'}"
                )
            patch_fields = {"identity": {"tagline": cleaned_tagline}}
        recs.append(
            BrandAdviceRecommendation(
                id="voice-cliche-detected",
                severity=sev_cliche,
                lens="voice_differentiation",
                title=f"Generic marketing clichés dilute brand authority ({len(matched_terms)} detected)",
                diagnosis=f"Detected generic hype clichés in brand copy: {cited}.",
                audience_impact=(
                    "Informed buyers immediately discount empty superlatives like "
                    f"{', '.join(repr(t) for t in matched_terms[:3])}; concrete metrics and domain proof convert far higher."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches=patch_fields,
                    rule_to_add=(
                        f"Ban generic hype clichés ({', '.join(matched_terms[:6])}) across headlines, taglines, "
                        "and slides; replace with concrete proof metrics."
                    ),
                    rule_scope="copywriting_rules",
                    preview_summary=(
                        "De-hype tagline and add explicit cliché ban to `learned_preferences.copywriting_rules`."
                        if patch_fields
                        else "Add explicit cliché ban to `learned_preferences.copywriting_rules`."
                    ),
                ),
            )
        )

    # 2. Missing or thin tagline / mission
    if not identity.tagline.strip() or len(identity.tagline.strip()) < 10:
        score -= 14
        fallback_tag = (
            (brand.onboarding.summary or "").split(".")[0].strip()
            if brand.onboarding and brand.onboarding.summary
            else f"Precision solutions from {identity.name}"
        )
        recs.append(
            BrandAdviceRecommendation(
                id="voice-missing-tagline",
                severity="opportunity",
                lens="voice_differentiation",
                title="Craft a specific, proof-anchored brand tagline",
                diagnosis="`identity.tagline` is missing or too short (<10 characters) to anchor cover slides.",
                audience_impact="First-impression cover slides and landing headers lack a memorable positioning hook.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"identity": {"tagline": fallback_tag[:85]}},
                    preview_summary=f"Set `identity.tagline` to '{fallback_tag[:85]}'.",
                ),
            )
        )

    if not identity.mission.strip() or len(identity.mission.strip()) < 20:
        score -= 12
        recs.append(
            BrandAdviceRecommendation(
                id="voice-missing-mission",
                severity="opportunity",
                lens="voice_differentiation",
                title="Articulate a concrete brand mission statement",
                diagnosis="`identity.mission` is empty or under 20 characters.",
                audience_impact="Narrative planners lack a north-star purpose statement for executive summaries and investor decks.",
            )
        )

    # 3. Missing proof points / metrics in messaging_pillars
    if not identity.messaging_pillars:
        score -= 14
        recs.append(
            BrandAdviceRecommendation(
                id="voice-missing-messaging-pillars",
                severity="opportunity",
                lens="voice_differentiation",
                title="Define 3 quantified `messaging_pillars`",
                diagnosis="`identity.messaging_pillars` is empty, leaving value claims unstructured.",
                audience_impact="3-column capability slides and battlecards rely on verifiable pillars with headline KPIs.",
            )
        )
    else:
        unquantified = [
            p.title
            for p in identity.messaging_pillars
            if not p.proof_points
            or (
                not p.example_metric.strip()
                and not _PROOF_METRIC_RE.search(" ".join([p.value_claim, *p.proof_points]))
            )
        ]
        if unquantified:
            score -= 10
            recs.append(
                BrandAdviceRecommendation(
                    id="voice-unquantified-pillars",
                    severity="opportunity",
                    lens="voice_differentiation",
                    title=f"{len(unquantified)} messaging pillar(s) lack verifiable proof points or metrics",
                    diagnosis=(
                        "Messaging pillar(s) without concrete `proof_points` or `example_metric`: "
                        f"{', '.join(repr(t) for t in unquantified[:3])}."
                    ),
                    audience_impact="Unquantified claims feel interchangeable with competitors during procurement reviews.",
                    proposed_patch=ProposedBrandPatch(
                        field_patches={},
                        rule_to_add=(
                            "Pair every messaging pillar headline with at least one verified figure, SLA, or certification."
                        ),
                        rule_scope="copywriting_rules",
                        preview_summary="Add quantified-proof guardrail to `learned_preferences.copywriting_rules`.",
                    ),
                )
            )

    # 4. Missing banned_phrases or sample_rewrites
    if not vp.banned_phrases:
        score -= 8
        recs.append(
            BrandAdviceRecommendation(
                id="voice-missing-banned-phrases",
                severity="opportunity",
                lens="voice_differentiation",
                title="Populate `voice_profile.banned_phrases` guardrails",
                diagnosis="`identity.voice_profile.banned_phrases` is empty.",
                audience_impact="Automated copy linters and Compliance Firewall cannot block off-brand clichés.",
                proposed_patch=ProposedBrandPatch(
                    field_patches={"identity": {"voice_profile": {"banned_phrases": list(HYPE_CLICHES[:8])}}},
                    preview_summary="Populate baseline cliché list in `identity.voice_profile.banned_phrases`.",
                ),
            )
        )

    if not vp.sample_rewrites:
        score -= 7
        recs.append(
            BrandAdviceRecommendation(
                id="voice-missing-sample-rewrites",
                severity="opportunity",
                lens="voice_differentiation",
                title="Add before/after `sample_rewrites` to anchor AI copy voice",
                diagnosis="`identity.voice_profile.sample_rewrites` contains 0 off-brand → on-brand exemplars.",
                audience_impact=(
                    "Few-shot before/after rewrites dramatically sharpen Gemini headline and inline copy tone accuracy."
                ),
                proposed_patch=ProposedBrandPatch(
                    field_patches={},
                    rule_to_add=(
                        f"Favor concise, {', '.join(identity.tone_of_voice[:3])} sentences anchored in verifiable buyer outcomes."
                    ),
                    rule_scope="copywriting_rules",
                    preview_summary="Add voice-anchoring copywriting rule.",
                ),
            )
        )

    # 5. Thin competitor_positioning
    if not identity.competitor_positioning:
        score -= 9
        recs.append(
            BrandAdviceRecommendation(
                id="voice-missing-competitor-positioning",
                severity="opportunity",
                lens="voice_differentiation",
                title="Map competitive whitespace (`competitor_positioning`)",
                diagnosis="`identity.competitor_positioning` is empty (0 competitor/status-quo contrasts).",
                audience_impact="Comparison-table slides and sales battlecards cannot articulate crisp differentiation.",
            )
        )
    else:
        thin_comp = [
            cp.competitor_or_status_quo
            for cp in identity.competitor_positioning
            if not cp.their_weakness.strip() or not cp.our_advantage.strip()
        ]
        if thin_comp:
            score -= 6
            recs.append(
                BrandAdviceRecommendation(
                    id="voice-thin-competitor-rows",
                    severity="opportunity",
                    lens="voice_differentiation",
                    title="Complete weakness/advantage fields on competitor comparisons",
                    diagnosis=f"Incomplete competitor comparison row(s): {', '.join(thin_comp[:3])}.",
                    audience_impact="Incomplete rows yield lopsided comparison tables in pitch decks.",
                )
            )

    score = max(0, min(100, score))
    if not any(r.severity == "critical" for r in recs) and score >= 80:
        recs.append(
            BrandAdviceRecommendation(
                id="voice-differentiation-strength",
                severity="strength",
                lens="voice_differentiation",
                title="Cliché-free, proof-backed voice with concrete competitive differentiation",
                diagnosis=(
                    f"0 marketing hype clichés across tagline, mission, and pillars; "
                    f"{len(identity.messaging_pillars)} quantified pillar(s), "
                    f"{len(vp.sample_rewrites)} rewrite exemplar(s), and "
                    f"{len(identity.competitor_positioning)} competitive contrast(s)."
                ),
                audience_impact="Copy reads distinctly ownable and withstands skeptical executive and technical scrutiny.",
            )
        )

    crit_n = sum(1 for r in recs if r.severity == "critical")
    opp_n = sum(1 for r in recs if r.severity == "opportunity")
    summary = (
        f"Sharp, cliché-free positioning with verifiable proof ({score}/100)."
        if crit_n == 0 and opp_n == 0
        else f"{crit_n} critical voice issue(s) and {opp_n} messaging/differentiation opportunity(ies)."
    )
    return (
        LensScore(
            lens="voice_differentiation",
            label=LENS_LABELS["voice_differentiation"],
            score=score,
            status=_score_status(score),
            summary=summary,
        ),
        recs,
    )


def _analyze_cross_source_drift(
    brand: BrandMaster,
    recent_artifacts: list[dict[str, Any]] | None = None,
) -> tuple[LensScore, list[BrandAdviceRecommendation], int]:
    recs: list[BrandAdviceRecommendation] = []
    design_md = compile_design_md(brand)
    md_lint = lint_design_md(design_md, brand=brand)
    score = md_lint.score

    # 1. Surface DESIGN.md spec lint issues
    for idx, issue in enumerate(md_lint.issues, start=1):
        sev: Literal["critical", "opportunity"] = "critical" if issue.severity == "error" else "opportunity"
        recs.append(
            BrandAdviceRecommendation(
                id=f"drift-design-md-{issue.code.lower()}-{idx}",
                severity=sev,
                lens="cross_source_drift",
                title=f"DESIGN.md spec check `{issue.code}` failed",
                diagnosis=f"{issue.message} (location: `{issue.location}`).",
                audience_impact=(
                    f"Downstream slide, document, and visual agents inherit broken spec tokens. {issue.remediation}"
                ),
            )
        )

    ob = brand.onboarding
    if ob:
        extra = ob.model_extra or {}
        avoid_upper = {hx.upper() for hx in ob.avoid.colors}

        # 2. Onboarding open_questions
        if ob.open_questions > 0:
            sev_oq: Literal["critical", "opportunity"] = "critical" if ob.open_questions >= 3 else "opportunity"
            score -= min(24, ob.open_questions * 7)
            recs.append(
                BrandAdviceRecommendation(
                    id="drift-onboarding-open-questions",
                    severity=sev_oq,
                    lens="cross_source_drift",
                    title=f"{ob.open_questions} unresolved onboarding A/B conflict(s) remain",
                    diagnosis=(
                        f"Sebastian's onboarding pipeline recorded `{ob.open_questions}` unanswered decision(s) "
                        "where source documents disagreed on visual tokens."
                    ),
                    audience_impact=(
                        "Unresolved source conflicts allow legacy PDF or web artifacts to contradict new brand output."
                    ),
                )
            )

        # 3. Onboarding source_notes
        source_notes = extra.get("source_notes")
        if isinstance(source_notes, list) and source_notes:
            cleaned_notes = [str(n).strip() for n in source_notes if str(n).strip()]
            if cleaned_notes:
                score -= min(15, len(cleaned_notes) * 5)
                recs.append(
                    BrandAdviceRecommendation(
                        id="drift-onboarding-source-notes",
                        severity="opportunity",
                        lens="cross_source_drift",
                        title=f"{len(cleaned_notes)} cross-source onboarding note(s) flagged",
                        diagnosis=f"Onboarding source observations: {'; '.join(cleaned_notes[:3])}.",
                        audience_impact="Discrepancies between website and PDF specimens should be reconciled in the Brand Kit.",
                    )
                )

        # 4. Unconfirmed / open_question / picked_by_model fields in field_status
        fs = ob.field_status or {}
        open_q_fields = sorted(k for k, v in fs.items() if v == "open_question")
        model_picked_fields = sorted(k for k, v in fs.items() if v == "picked_by_model")

        if open_q_fields:
            score -= min(18, len(open_q_fields) * 8)
            recs.append(
                BrandAdviceRecommendation(
                    id="drift-field-status-open-question",
                    severity="opportunity",
                    lens="cross_source_drift",
                    title=f"{len(open_q_fields)} brand token(s) remain in `open_question` status",
                    diagnosis=(
                        f"`onboarding.field_status` flags unresolved token(s): {', '.join(f'`{f}`' for f in open_q_fields[:5])}."
                    ),
                    audience_impact="Confirming contested tokens prevents subtle surface/ink mismatches across templates.",
                )
            )

        if model_picked_fields:
            score -= min(12, len(model_picked_fields) * 4)
            recs.append(
                BrandAdviceRecommendation(
                    id="drift-field-status-model-picked",
                    severity="opportunity",
                    lens="cross_source_drift",
                    title=f"Verify {len(model_picked_fields)} model-selected asset/token(s)",
                    diagnosis=(
                        "Fields inferred automatically (`picked_by_model`): "
                        f"{', '.join(f'`{f}`' for f in model_picked_fields[:5])}."
                    ),
                    audience_impact="Human verification guarantees the exact primary logo lockup and tokens are locked for production.",
                )
            )

        # 5. CIEDE2000 drift between onboarding.palette and core visuals.colors
        role_map = {
            "color.primary": ("primary", brand.visuals.colors.primary),
            "color.secondary": ("secondary", brand.visuals.colors.secondary),
            "color.accent": ("accent", brand.visuals.colors.accent),
            "color.background": ("background", brand.visuals.colors.background),
            "color.surface": ("surface", brand.visuals.colors.surface),
            "color.text": ("text_primary", brand.visuals.colors.text_primary),
            "color.text_secondary": ("text_secondary", brand.visuals.colors.text_secondary),
        }
        for sw in ob.palette:
            tok = (sw.token or "").strip().lower()
            if tok not in role_map:
                continue
            sw_hex = _normalize_hex(sw.value)
            if not sw_hex or sw_hex in avoid_upper:
                continue
            slot_name, core_hex = role_map[tok]
            de = round(delta_e_00(sw_hex, core_hex), 2)
            if de > 3.0:
                sev_dr: Literal["critical", "opportunity"] = "critical" if de > 10.0 else "opportunity"
                score -= 16 if sev_dr == "critical" else 8
                recs.append(
                    BrandAdviceRecommendation(
                        id=f"drift-palette-{slot_name}",
                        severity=sev_dr,
                        lens="cross_source_drift",
                        title=f"CIEDE2000 drift between onboarding palette `{tok}` and active `{slot_name}` (ΔE00={de})",
                        diagnosis=(
                            f"Onboarding measured/declared `{tok}` as `{sw_hex}`, while active "
                            f"`visuals.colors.{slot_name}` is `{core_hex}` (`ΔE00={de}` > 3.0)."
                        ),
                        audience_impact=(
                            "Color drift between onboarding sources and generated artifacts erodes brand recognition across channels."
                        ),
                        proposed_patch=ProposedBrandPatch(
                            field_patches={"visuals": {"colors": {slot_name: sw_hex}}},
                            preview_summary=f"Reconcile `visuals.colors.{slot_name}` from `{core_hex}` to onboarding token `{sw_hex}`.",
                        ),
                    )
                )

    # 6. Recent generated artifacts audit (low critic scores or repeated findings)
    if recent_artifacts:
        low_artifacts: list[tuple[str, int]] = []
        finding_counts: dict[str, int] = {}
        finding_originals: dict[str, str] = {}

        for art in recent_artifacts:
            if not isinstance(art, dict):
                continue
            label = str(
                art.get("title") or art.get("artifact_id") or art.get("id") or art.get("artifact_type") or "artifact"
            )
            raw_score = (
                art.get("critic_score")
                if art.get("critic_score") is not None
                else art.get("brand_score")
                if art.get("brand_score") is not None
                else art.get("score")
            )
            if isinstance(raw_score, (int, float)) and raw_score < 80:
                low_artifacts.append((label, int(round(raw_score))))

            raw_findings = art.get("findings") or art.get("issues") or art.get("redlines") or []
            if isinstance(raw_findings, list):
                for item in raw_findings:
                    txt = (
                        str(item.get("message") or item.get("code") or item)
                        if isinstance(item, dict)
                        else str(item)
                    ).strip()
                    if not txt:
                        continue
                    norm_key = re.sub(r"\s+", " ", txt.lower())
                    finding_counts[norm_key] = finding_counts.get(norm_key, 0) + 1
                    finding_originals.setdefault(norm_key, txt)

        if low_artifacts:
            worst_label, worst_score = min(low_artifacts, key=lambda kv: kv[1])
            sev_art: Literal["critical", "opportunity"] = "critical" if worst_score < 65 else "opportunity"
            score -= 18 if sev_art == "critical" else 10
            cited_arts = ", ".join(f"`{lbl}` ({sc}/100)" for lbl, sc in low_artifacts[:4])
            recs.append(
                BrandAdviceRecommendation(
                    id="drift-recent-artifact-low-score",
                    severity=sev_art,
                    lens="cross_source_drift",
                    title=f"{len(low_artifacts)} recent artifact(s) scored below 80/100 brand fidelity",
                    diagnosis=(
                        f"Recent generated outputs below target threshold (80): {cited_arts} "
                        f"(lowest: `{worst_label}` at {worst_score}/100)."
                    ),
                    audience_impact=(
                        "Publishing sub-80 artifacts introduces visual or messaging inconsistency into live customer touchpoints."
                    ),
                )
            )

        repeated = [
            (finding_originals[k], cnt)
            for k, cnt in finding_counts.items()
            if cnt >= 2
        ]
        if repeated:
            top_finding, top_cnt = max(repeated, key=lambda kv: kv[1])
            sev_rep: Literal["critical", "opportunity"] = "critical" if top_cnt >= 3 else "opportunity"
            score -= 12 if sev_rep == "critical" else 8
            recs.append(
                BrandAdviceRecommendation(
                    id="drift-repeated-artifact-finding",
                    severity=sev_rep,
                    lens="cross_source_drift",
                    title=f"Recurring critic defect repeated across {top_cnt} artifacts",
                    diagnosis=(
                        f"Critic finding `\"{top_finding}\"` recurred across `{top_cnt}` recent artifacts, "
                        "indicating a missing persistent rule in `learned_preferences`."
                    ),
                    audience_impact="Codifying recurring fixes into `DESIGN.md` prevents the same defect from reappearing on future runs.",
                    proposed_patch=ProposedBrandPatch(
                        field_patches={},
                        rule_to_add=f"Prevent recurring artifact defect: {top_finding}",
                        rule_scope="presentation_rules",
                        preview_summary="Persist recurring critic fix into `learned_preferences.presentation_rules`.",
                    ),
                )
            )

    score = max(0, min(100, score))
    if not any(r.severity == "critical" for r in recs) and score >= 85:
        recs.append(
            BrandAdviceRecommendation(
                id="drift-spec-strength",
                severity="strength",
                lens="cross_source_drift",
                title=f"Zero cross-source drift and passing DESIGN.md spec ({md_lint.score}/100)",
                diagnosis=(
                    f"`DESIGN.md` compiled and passed all lint gates (`{md_lint.score}/100`) with "
                    "0 unresolved onboarding conflicts and zero palette drift."
                ),
                audience_impact="Onboarding, Platform Brand Kit, and Creation Studio share one verified source of truth.",
            )
        )

    crit_n = sum(1 for r in recs if r.severity == "critical")
    opp_n = sum(1 for r in recs if r.severity == "opportunity")
    summary = (
        f"Synchronized spec ({md_lint.score}/100 DESIGN.md lint, zero drift)."
        if crit_n == 0 and opp_n == 0
        else f"{crit_n} critical drift/spec issue(s) and {opp_n} reconciliation item(s) (DESIGN.md {md_lint.score}/100)."
    )
    return (
        LensScore(
            lens="cross_source_drift",
            label=LENS_LABELS["cross_source_drift"],
            score=score,
            status=_score_status(score),
            summary=summary,
        ),
        recs,
        md_lint.score,
    )


def _analyze_strategic_completeness(brand: BrandMaster) -> tuple[LensScore, list[BrandAdviceRecommendation]]:
    """Identify the top 1-3 highest-leverage missing `markedown.brand/v2.0` signals."""
    missing_candidates: list[tuple[int, int, BrandAdviceRecommendation]] = []
    score = 100

    # Priority tuple: (priority_rank_lower_is_higher_leverage, score_penalty, recommendation)
    if not brand.identity.personas:
        score -= 16
        missing_candidates.append(
            (
                1,
                16,
                BrandAdviceRecommendation(
                    id="complete-missing-personas",
                    severity="opportunity",
                    lens="strategic_completeness",
                    title="Unlock buyer-calibrated decks by adding `identity.personas`",
                    diagnosis="`markedown.brand/v2.0` signal `identity.personas` is empty.",
                    audience_impact=(
                        "Adding 2–3 ICP personas unlocks tailored problem slides, buyer objection preemption, "
                        "and higher Market Appeal scores."
                    ),
                ),
            )
        )

    if not brand.identity.messaging_pillars:
        score -= 16
        missing_candidates.append(
            (
                2,
                16,
                BrandAdviceRecommendation(
                    id="complete-missing-pillars",
                    severity="opportunity",
                    lens="strategic_completeness",
                    title="Unlock evidence-backed slides via `identity.messaging_pillars`",
                    diagnosis="`markedown.brand/v2.0` signal `identity.messaging_pillars` is empty.",
                    audience_impact=(
                        "Structured value pillars with headline KPIs drive crisp 3-column capability grids and landing pages."
                    ),
                ),
            )
        )

    if brand.identity.legal is None:
        score -= 14
        missing_candidates.append(
            (
                3,
                14,
                BrandAdviceRecommendation(
                    id="complete-missing-legal",
                    severity="opportunity",
                    lens="strategic_completeness",
                    title="Add `identity.legal` imprint & commercial terms for print documents",
                    diagnosis="`identity.legal` (address, commercial register, VAT ID, commercial terms) is missing.",
                    audience_impact=(
                        "Unlocks compliant DIN 5008 commercial offers, invoices, business letters, and legal footers."
                    ),
                    proposed_patch=ProposedBrandPatch(
                        field_patches={},
                        rule_to_add="Include verified legal entity, address, register, and VAT ID on all commercial A4 documents.",
                        rule_scope="document_rules",
                        preview_summary="Add legal-imprint governance rule to `learned_preferences.document_rules`.",
                    ),
                ),
            )
        )

    if brand.visuals.assets.logo_guidelines is None:
        score -= 12
        has_any_logo = bool(brand.visuals.assets.logo_light or brand.visuals.assets.logo_dark)
        missing_candidates.append(
            (
                4,
                12,
                BrandAdviceRecommendation(
                    id="complete-missing-logo-guidelines",
                    severity="opportunity",
                    lens="strategic_completeness",
                    title="Define `visuals.assets.logo_guidelines` (clearspace & background polarity)",
                    diagnosis=(
                        "`visuals.assets.logo_guidelines` is not configured"
                        + (" and no primary logo URL is linked." if not has_any_logo else ".")
                    ),
                    audience_impact=(
                        "Explicit clearspace, minimum print/digital size, and misuse rules protect brand marks across "
                        "slides, PDFs, and Nano Banana product composites."
                    ),
                    proposed_patch=ProposedBrandPatch(
                        field_patches={
                            "visuals": {
                                "assets": {
                                    "logo_guidelines": {
                                        "clearspace_rule": "Maintain minimum clearspace equal to 1x mark height on all four sides.",
                                        "allowed_backgrounds_light_logo": [
                                            brand.visuals.colors.background,
                                            brand.visuals.colors.surface,
                                        ],
                                        "allowed_backgrounds_dark_logo": [
                                            brand.visuals.colors.primary,
                                            brand.visuals.colors.text_primary,
                                        ],
                                    }
                                }
                            }
                        },
                        preview_summary="Seed baseline `visuals.assets.logo_guidelines` clearspace and background polarity.",
                    ),
                ),
            )
        )

    if brand.visuals.color_system is None:
        score -= 12
        missing_candidates.append(
            (
                5,
                12,
                BrandAdviceRecommendation(
                    id="complete-missing-color-system",
                    severity="opportunity",
                    lens="strategic_completeness",
                    title="Enrich `visuals.color_system` (CMYK/Pantone, tonal ramps & rationing rules)",
                    diagnosis="`visuals.color_system` is missing (only core 7 sRGB hexes are defined).",
                    audience_impact=(
                        "Unlocking print CMYK/Pantone/RAL swatches, data-viz palettes, and rationing rules prevents "
                        "off-brand charts and print color shifts."
                    ),
                ),
            )
        )

    lp_rules = brand.learned_preferences
    if not lp_rules.document_rules or not lp_rules.copywriting_rules:
        score -= 10
        missing_buckets = []
        if not lp_rules.document_rules:
            missing_buckets.append("document_rules")
        if not lp_rules.copywriting_rules:
            missing_buckets.append("copywriting_rules")
        target_scope: RuleScope = (
            "document_rules" if not lp_rules.document_rules else "copywriting_rules"
        )
        missing_candidates.append(
            (
                6,
                10,
                BrandAdviceRecommendation(
                    id="complete-missing-channel-rules",
                    severity="opportunity",
                    lens="strategic_completeness",
                    title=f"Populate `{', '.join(missing_buckets)}` for multi-channel consistency",
                    diagnosis=(
                        f"`learned_preferences` is missing scoped rules for {', '.join(f'`{b}`' for b in missing_buckets)}."
                    ),
                    audience_impact=(
                        "Channel-scoped guardrails ensure A4 commercial documents and inline copy rewrites match slide quality."
                    ),
                    proposed_patch=ProposedBrandPatch(
                        field_patches={},
                        rule_to_add=(
                            "Maintain consistent margins, tabular pricing alignment, and verified brand typography across all A4 documents."
                            if target_scope == "document_rules"
                            else "Lead every headline with concrete buyer value and verifiable proof instead of generic adjectives."
                        ),
                        rule_scope=target_scope,
                        preview_summary=f"Add baseline governance rule to `learned_preferences.{target_scope}`.",
                    ),
                ),
            )
        )

    if brand.identity.company_profile is None:
        score -= 10
        missing_candidates.append(
            (
                7,
                10,
                BrandAdviceRecommendation(
                    id="complete-missing-company-profile",
                    severity="opportunity",
                    lens="strategic_completeness",
                    title="Add `identity.company_profile` (offerings, certifications & boilerplate)",
                    diagnosis="`identity.company_profile` is absent.",
                    audience_impact=(
                        "Structured flagship offerings and certifications keep technical specs accurate across pitch decks and datasheets."
                    ),
                ),
            )
        )

    if brand.visuals.spatial_and_surface is None:
        score -= 8
        missing_candidates.append(
            (
                8,
                8,
                BrandAdviceRecommendation(
                    id="complete-missing-spatial-tokens",
                    severity="opportunity",
                    lens="strategic_completeness",
                    title="Define `visuals.spatial_and_surface` grid and omitted styles",
                    diagnosis="`visuals.spatial_and_surface` is not populated.",
                    audience_impact=(
                        "Explicit spacing scales, 16:9 slide grids, and omitted styles eliminate decorative AI slop."
                    ),
                ),
            )
        )

    score = max(0, min(100, score))
    missing_candidates.sort(key=lambda item: item[0])
    # Surface top 1–3 highest-leverage missing signals cleanly
    recs: list[BrandAdviceRecommendation] = [item[2] for item in missing_candidates[:3]]

    if not missing_candidates:
        recs.append(
            BrandAdviceRecommendation(
                id="complete-v2-strength",
                severity="strength",
                lens="strategic_completeness",
                title="Complete `markedown.brand/v2.0` design system ready for omnichannel generation",
                diagnosis=(
                    "All 8 high-leverage v2 brand signals (personas, messaging pillars, legal imprint, "
                    "logo guidelines, extended color system, channel rules, company profile, and spatial tokens) are populated."
                ),
                audience_impact=(
                    "Presentations, DIN 5008 business documents, landing pages, and visual edits can render at production fidelity."
                ),
            )
        )

    summary = (
        f"Full `markedown.brand/v2.0` signal coverage ({score}/100)."
        if not missing_candidates
        else f"{len(missing_candidates)} v2 signal gap(s); highlighting top {len(recs)} highest-leverage upgrade(s) ({score}/100)."
    )
    return (
        LensScore(
            lens="strategic_completeness",
            label=LENS_LABELS["strategic_completeness"],
            score=score,
            status=_score_status(score),
            summary=summary,
        ),
        recs,
    )


# ---------------------------------------------------------------------------
# Deterministic Creative-Director Executive Summary + Frontier Gemini Layer
# ---------------------------------------------------------------------------


def _build_deterministic_executive_summary(
    brand: BrandMaster,
    overall_score: int,
    lens_scores: list[LensScore],
    recommendations: list[BrandAdviceRecommendation],
    context_stage: ContextStage,
) -> str:
    crits = [r for r in recommendations if r.severity == "critical"]
    opps = [r for r in recommendations if r.severity == "opportunity"]
    strengths = [r for r in recommendations if r.severity == "strength"]
    weakest = min(lens_scores, key=lambda ls: ls.score) if lens_scores else None
    strongest = max(lens_scores, key=lambda ls: ls.score) if lens_scores else None

    stage_prefix = {
        "onboarding": "Mid-onboarding review",
        "platform": "Brand studio audit",
        "pre_generation": "Pre-generation readiness check",
    }[context_stage]

    if not crits and overall_score >= 85:
        strong_detail = (
            f" led by {strongest.label} ({strongest.score}/100)" if strongest else ""
        )
        opp_tail = (
            f" Next high-leverage polish: {opps[0].title}."
            if opps
            else " All core brand governance gates are clear for production artifacts."
        )
        return (
            f"{stage_prefix}: {brand.identity.name} is production-calibrated at {overall_score}/100"
            f"{strong_detail} with {len(strengths)} verified strength(s) and 0 critical defects.{opp_tail}"
        )

    if crits:
        top_titles = "; ".join(r.title for r in crits[:2])
        weak_detail = f" Weakest lens: {weakest.label} ({weakest.score}/100)." if weakest else ""
        return (
            f"{stage_prefix}: {brand.identity.name} scores {overall_score}/100 with {len(crits)} critical "
            f"alignment defect(s) requiring immediate remediation ({top_titles}).{weak_detail}"
        )

    weak_detail = f" Focus first on {weakest.label} ({weakest.score}/100)" if weakest else ""
    top_opp = f" — specifically: {opps[0].title}." if opps else "."
    return (
        f"{stage_prefix}: {brand.identity.name} stands at {overall_score}/100 with 0 critical blockers "
        f"and {len(opps)} strategic upgrade(s).{weak_detail}{top_opp}"
    )


def _compact_brand_brief_for_llm(
    brand: BrandMaster,
    lens_scores: list[LensScore],
    recommendations: list[BrandAdviceRecommendation],
    context_stage: ContextStage,
) -> str:
    payload = {
        "context_stage": context_stage,
        "brand_id": brand.brand_id,
        "name": brand.identity.name,
        "tagline": brand.identity.tagline,
        "mission": brand.identity.mission,
        "target_audience": brand.identity.target_audience,
        "tone_of_voice": brand.identity.tone_of_voice,
        "voice_sliders": {
            "formality": brand.identity.voice_profile.formality,
            "technicality": brand.identity.voice_profile.technicality,
            "boldness": brand.identity.voice_profile.boldness,
            "warmth": brand.identity.voice_profile.warmth,
        },
        "locale": brand.identity.locale_profile.region_archetype,
        "personas": [p.role_title for p in brand.identity.personas[:4]],
        "pillars": [f"{p.title} ({p.example_metric})" for p in brand.identity.messaging_pillars[:4]],
        "colors": brand.visuals.colors.model_dump(mode="json"),
        "typography": {
            "heading_font": brand.visuals.typography.heading_font,
            "body_font": brand.visuals.typography.body_font,
            "mono_font": brand.visuals.typography.mono_font,
            "scale": brand.visuals.typography.scale.model_dump(mode="json"),
        },
        "layout": brand.visuals.layout_preferences.model_dump(mode="json"),
        "avoid": brand.onboarding.avoid.model_dump(mode="json") if brand.onboarding else {},
        "lens_scores": [ls.model_dump(mode="json") for ls in lens_scores],
        "deterministic_findings": [
            {
                "id": r.id,
                "severity": r.severity,
                "lens": r.lens,
                "title": r.title,
                "diagnosis": r.diagnosis,
            }
            for r in recommendations[:14]
        ],
    }
    return json.dumps(payload, ensure_ascii=False)


def _run_gemini_strategic_enrichment(
    brand: BrandMaster,
    lens_scores: list[LensScore],
    deterministic_recs: list[BrandAdviceRecommendation],
    context_stage: ContextStage,
    selected_lenses: tuple[AdvisorLens, ...],
) -> tuple[str | None, list[BrandAdviceRecommendation], str | None]:
    """Call `gemini-4-carbon` -> `gemini-4-neon` for creative-director synthesis grounded in deterministic facts."""
    if not is_gemini_configured():
        return None, [], None

    system_prompt = (
        "You are a senior Creative Director & Brand Strategist for Markedown. "
        "Synthesize an incisive, honest, evidence-backed executive summary (2-3 crisp sentences) "
        "and up to 3 high-level strategic recommendations covering positioning, audience resonance, "
        "or cross-channel visual harmony. Ground every claim strictly in the provided Brand JSON and "
        "deterministic findings. Never invent hex values, contrast numbers, or facts not present in the input. "
        "Do not duplicate existing finding IDs or titles."
    )
    user_prompt = _compact_brand_brief_for_llm(brand, lens_scores, deterministic_recs, context_stage)

    for model_name in (GEMINI_4_CARBON_TOOL_MODEL, GEMINI_4_NEON_TOOL_MODEL):
        try:
            synth = generate_structured(
                model_name=model_name,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                schema=_GeminiStrategicSynthesis,
                temperature=0.25,
            )
        except Exception:
            synth = None
        if synth is None:
            continue

        existing_ids = {r.id for r in deterministic_recs}
        existing_titles = {r.title.strip().lower() for r in deterministic_recs}
        merged_recs: list[BrandAdviceRecommendation] = []
        for idx, draft in enumerate(synth.strategic_recommendations[:3], start=1):
            if draft.lens not in selected_lenses:
                continue
            title_clean = draft.title.strip()
            if not title_clean or title_clean.lower() in existing_titles:
                continue
            cand_id = re.sub(r"[^a-zA-Z0-9._-]+", "-", draft.id.strip()).strip("-") or f"gemini-strategic-{idx}"
            if cand_id in existing_ids:
                cand_id = f"gemini-{cand_id}-{idx}"
            existing_ids.add(cand_id)
            existing_titles.add(title_clean.lower())

            proposed: ProposedBrandPatch | None = None
            if draft.rule_to_add and draft.rule_to_add.strip():
                proposed = ProposedBrandPatch(
                    field_patches={},
                    rule_to_add=draft.rule_to_add.strip(),
                    rule_scope=draft.rule_scope,
                    preview_summary=(draft.patch_preview or f"Add strategic rule to `{draft.rule_scope}`.").strip(),
                )

            merged_recs.append(
                BrandAdviceRecommendation(
                    id=cand_id,
                    severity=draft.severity,
                    lens=draft.lens,
                    title=title_clean,
                    diagnosis=draft.diagnosis.strip(),
                    audience_impact=draft.audience_impact.strip(),
                    proposed_patch=proposed,
                    source="gemini_strategic",
                )
            )

        summary_clean = synth.executive_summary.strip() or None
        return summary_clean, merged_recs, model_name

    return None, [], None


# ---------------------------------------------------------------------------
# Public Entrypoints
# ---------------------------------------------------------------------------


def advise_brand(
    brand: BrandMaster,
    *,
    context_stage: ContextStage = "platform",
    focus_lenses: list[str] | None = None,
    recent_artifacts: list[dict[str, Any]] | None = None,
    use_llm: bool = True,
) -> BrandAdviceReport:
    """Run the 6-lens Brand Advice Agent with optional Gemini 4 strategic synthesis."""
    if focus_lenses:
        selected: tuple[AdvisorLens, ...] = tuple(
            lens for lens in ALL_ADVISOR_LENSES if lens in set(focus_lenses)
        ) or ALL_ADVISOR_LENSES
    else:
        selected = ALL_ADVISOR_LENSES

    lens_scores: list[LensScore] = []
    recommendations: list[BrandAdviceRecommendation] = []
    design_md_score: int | None = None

    if "audience_fit" in selected:
        ls, recs = _analyze_audience_fit(brand)
        lens_scores.append(ls)
        recommendations.extend(recs)

    if "color_consistency" in selected:
        ls, recs = _analyze_color_consistency(brand)
        lens_scores.append(ls)
        recommendations.extend(recs)

    if "typography_hierarchy" in selected:
        ls, recs = _analyze_typography_hierarchy(brand)
        lens_scores.append(ls)
        recommendations.extend(recs)

    if "voice_differentiation" in selected:
        ls, recs = _analyze_voice_differentiation(brand)
        lens_scores.append(ls)
        recommendations.extend(recs)

    if "cross_source_drift" in selected:
        ls, recs, design_md_score = _analyze_cross_source_drift(brand, recent_artifacts=recent_artifacts)
        lens_scores.append(ls)
        recommendations.extend(recs)

    if "strategic_completeness" in selected:
        ls, recs = _analyze_strategic_completeness(brand)
        lens_scores.append(ls)
        recommendations.extend(recs)

    if design_md_score is None:
        design_md_score = lint_design_md(compile_design_md(brand), brand=brand).score

    total_weight = sum(LENS_WEIGHTS[ls.lens] for ls in lens_scores) or 1.0
    overall_score = round(sum(ls.score * (LENS_WEIGHTS[ls.lens] / total_weight) for ls in lens_scores))
    overall_score = max(0, min(100, overall_score))

    # Sort deterministic recommendations by severity then lens order
    lens_order = {lens: i for i, lens in enumerate(ALL_ADVISOR_LENSES)}
    recommendations.sort(key=lambda r: (_SEVERITY_RANK[r.severity], lens_order[r.lens], r.id))

    executive_summary = _build_deterministic_executive_summary(
        brand=brand,
        overall_score=overall_score,
        lens_scores=lens_scores,
        recommendations=recommendations,
        context_stage=context_stage,
    )
    model_used = "deterministic-offline"

    if use_llm:
        llm_summary, llm_recs, used_model = _run_gemini_strategic_enrichment(
            brand=brand,
            lens_scores=lens_scores,
            deterministic_recs=recommendations,
            context_stage=context_stage,
            selected_lenses=selected,
        )
        if used_model:
            model_used = used_model
            if llm_summary:
                executive_summary = llm_summary
            if llm_recs:
                recommendations.extend(llm_recs)
                recommendations.sort(key=lambda r: (_SEVERITY_RANK[r.severity], lens_order[r.lens], r.id))

    return BrandAdviceReport(
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        context_stage=context_stage,
        overall_alignment_score=overall_score,
        executive_summary=executive_summary,
        lens_scores=lens_scores,
        recommendations=recommendations,
        design_md_score=design_md_score,
        model_used=model_used,
        generated_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )


_CHAT_LENS_KEYWORDS: dict[AdvisorLens, tuple[str, ...]] = {
    "audience_fit": (
        "audience", "persona", "icp", "buyer", "dach", "industrial", "enterprise", "consumer",
        "archetype", "radius", "border", "formality", "warmth", "slider",
    ),
    "color_consistency": (
        "color", "colour", "palette", "contrast", "wcag", "hex", "accent", "amber", "yellow",
        "primary", "secondary", "surface", "dark mode", "delta", "avoid",
    ),
    "typography_hierarchy": (
        "font", "type", "typography", "heading", "body", "mono", "scale", "size", "ratio",
        "h1", "h2", "arial", "serif", "sans",
    ),
    "voice_differentiation": (
        "voice", "tone", "copy", "tagline", "mission", "cliche", "cliché", "hype", "pillar",
        "messaging", "competitor", "rewrite", "banned", "positioning",
    ),
    "cross_source_drift": (
        "drift", "onboarding", "design.md", "lint", "source", "question", "artifact", "critic", "sync",
    ),
    "strategic_completeness": (
        "missing", "complete", "v2", "legal", "imprint", "logo", "guideline", "readiness", "next",
    ),
}


def chat_brand_advisor(
    brand: BrandMaster,
    message: str,
    *,
    history: list[dict[str, str]] | None = None,
    recent_artifacts: list[dict[str, Any]] | None = None,
    use_llm: bool = True,
) -> BrandAdvisorChatResponse:
    """Answer brand-strategy questions grounded strictly in deterministic diagnostics & `BrandMaster`."""
    report = advise_brand(
        brand,
        context_stage="platform",
        recent_artifacts=recent_artifacts,
        use_llm=False,
    )
    msg_low = message.lower()
    matched_lenses: list[AdvisorLens] = [
        lens
        for lens, keywords in _CHAT_LENS_KEYWORDS.items()
        if any(kw in msg_low for kw in keywords)
    ]

    if matched_lenses:
        relevant_recs = [r for r in report.recommendations if r.lens in matched_lenses]
    else:
        relevant_recs = list(report.recommendations)

    # Prefer actionable criticals and opportunities, fallback to strengths
    prioritized = sorted(
        relevant_recs,
        key=lambda r: (
            _SEVERITY_RANK[r.severity],
            0 if r.proposed_patch is not None else 1,
            r.id,
        ),
    )
    top_recs = prioritized[:3] if prioritized else report.recommendations[:3]
    rec_by_id = {r.id: r for r in report.recommendations}

    if use_llm and is_gemini_configured():
        system_prompt = (
            "You are Markedown's Brand Advice Agent — a concise, analytical Creative Director. "
            "Answer the user's question directly, citing exact hex codes, contrast ratios, font names, "
            "or finding IDs from the provided diagnostic report. Never fabricate brand data. "
            "Populate `cited_finding_ids` and `suggested_recommendation_ids` strictly with valid IDs from the report."
        )
        history_block = [
            {"role": str(turn.get("role", "user")), "content": str(turn.get("content", ""))[:400]}
            for turn in (history or [])[-6:]
            if isinstance(turn, dict)
        ]
        user_payload = {
            "question": message,
            "history": history_block,
            "report_summary": report.executive_summary,
            "overall_alignment_score": report.overall_alignment_score,
            "design_md_score": report.design_md_score,
            "lens_scores": [ls.model_dump(mode="json") for ls in report.lens_scores],
            "recommendations": [
                {
                    "id": r.id,
                    "severity": r.severity,
                    "lens": r.lens,
                    "title": r.title,
                    "diagnosis": r.diagnosis,
                    "has_patch": r.proposed_patch is not None,
                }
                for r in report.recommendations
            ],
        }
        for model_name in (GEMINI_4_CARBON_TOOL_MODEL, GEMINI_4_NEON_TOOL_MODEL):
            try:
                synth = generate_structured(
                    model_name=model_name,
                    system_prompt=system_prompt,
                    user_prompt=json.dumps(user_payload, ensure_ascii=False),
                    schema=_GeminiChatSynthesis,
                    temperature=0.25,
                )
            except Exception:
                synth = None
            if synth and synth.reply.strip():
                cited = [
                    f"[{rec_by_id[rid].id}] {rec_by_id[rid].title}"
                    for rid in synth.cited_finding_ids
                    if rid in rec_by_id
                ]
                suggested = [
                    rec_by_id[rid]
                    for rid in synth.suggested_recommendation_ids
                    if rid in rec_by_id
                ][:3]
                if not cited:
                    cited = [f"[{r.id}] {r.title}" for r in top_recs]
                if not suggested:
                    suggested = top_recs
                return BrandAdvisorChatResponse(
                    reply=synth.reply.strip(),
                    cited_findings=cited,
                    suggested_recommendations=suggested,
                    model_used=model_name,
                )

    # Sharp deterministic grounded fallback
    lens_by_id = {ls.lens: ls for ls in report.lens_scores}
    lines: list[str] = []
    if matched_lenses:
        lens_bits = ", ".join(
            f"{lens_by_id[ln].label} ({lens_by_id[ln].score}/100)"
            for ln in matched_lenses
            if ln in lens_by_id
        )
        lines.append(
            f"For **{brand.identity.name}** (overall alignment `{report.overall_alignment_score}/100`, "
            f"`DESIGN.md` `{report.design_md_score}/100`), here is what stands out in {lens_bits}:"
        )
    else:
        lines.append(report.executive_summary)

    for rec in top_recs:
        tag = rec.severity.upper()
        patch_hint = f" Suggested patch: {rec.proposed_patch.preview_summary}" if rec.proposed_patch else ""
        lines.append(f"- **[{tag}] {rec.title}:** {rec.diagnosis}{patch_hint}")

    cited_findings = [f"[{r.id}] {r.title}: {r.diagnosis}" for r in top_recs]
    return BrandAdvisorChatResponse(
        reply="\n".join(lines),
        cited_findings=cited_findings,
        suggested_recommendations=top_recs,
        model_used="deterministic-offline",
    )


def apply_advisor_recommendation(
    brand: BrandMaster,
    patch: ProposedBrandPatch,
    *,
    brand_path: Path | str | None = None,
    save: bool = True,
    recommendation_id: str | None = None,
) -> ApplyAdviceResult:
    """Apply a `ProposedBrandPatch`, recompile & diff `DESIGN.md`, sync Qontext, and optionally persist."""
    before_md = compile_design_md(brand)
    before_lint = lint_design_md(before_md, brand=brand)

    merged = brand.model_dump(mode="json")
    applied_fields: dict[str, Any] = {}

    if patch.field_patches:
        patch_model = BrandPatchRequest.model_validate(patch.field_patches)
        patch_dict = patch_model.model_dump(
            exclude_none=True,
            exclude={"append_presentation_rules", "append_visual_edit_rules"},
        )
        merged = _deep_merge(merged, patch_dict)
        applied_fields = patch_dict

        if patch_model.append_presentation_rules:
            pres_rules = merged.setdefault("learned_preferences", {}).setdefault("presentation_rules", [])
            for rule in patch_model.append_presentation_rules:
                if rule and rule not in pres_rules:
                    pres_rules.append(rule)
        if patch_model.append_visual_edit_rules:
            vis_rules = merged.setdefault("learned_preferences", {}).setdefault("visual_edit_rules", [])
            for rule in patch_model.append_visual_edit_rules:
                if rule and rule not in vis_rules:
                    vis_rules.append(rule)

    added_rule: str | None = None
    added_scope: RuleScope | None = None
    if patch.rule_to_add and patch.rule_to_add.strip():
        rule_text = patch.rule_to_add.strip()
        bucket = merged.setdefault("learned_preferences", {}).setdefault(patch.rule_scope, [])
        if rule_text not in bucket:
            bucket.append(rule_text)
        added_rule = rule_text
        added_scope = patch.rule_scope

    updated = BrandMaster.model_validate(merged)

    persisted = False
    persisted_path: str | None = None
    if save and brand_path is not None:
        write_target, _ = _resolve_safe_brand_write_target(updated, brand_path)
        saved_file = save_brand(updated, path=write_target)
        persisted = True
        persisted_path = _to_public_brand_path(saved_file)

    after_md = compile_design_md(updated)
    after_lint = lint_design_md(after_md, brand=updated)
    md_diff = diff_design_md(before_md, after_md, previous_brand=brand, current_brand=updated)

    qontext_receipt = sync_brand_to_qontext(updated)
    record_artifact_memory(
        brand_id=updated.brand_id,
        artifact_type="brand_advisor_patch",
        summary=(
            f"Applied advisor recommendation '{recommendation_id or 'custom'}': {patch.preview_summary} "
            f"(DESIGN.md {before_lint.score} -> {after_lint.score}/100)."
        ),
        new_rules=[added_rule] if added_rule else None,
    )

    return ApplyAdviceResult(
        status="applied",
        brand_id=updated.brand_id,
        brand_name=updated.identity.name,
        recommendation_id=recommendation_id,
        applied_field_patches=applied_fields,
        rule_added=added_rule,
        rule_scope=added_scope,
        persisted=persisted,
        persisted_path=persisted_path,
        design_md_score_before=before_lint.score,
        design_md_score_after=after_lint.score,
        design_md_valid_after=after_lint.valid,
        design_md_diff_summary=md_diff.summary,
        design_md_diff=md_diff.model_dump(mode="json"),
        qontext_synced=True,
        qontext_receipt=qontext_receipt,
        updated_brand=updated.model_dump(mode="json"),
    )
