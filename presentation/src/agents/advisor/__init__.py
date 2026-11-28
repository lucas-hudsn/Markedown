"""Cross-Track Brand Advice Agent (`src/agents/advisor`).

Provides strategic creative-director brand evaluation, grounded conversational Q&A,
and executable 1-click patch application across Onboarding, Platform, and Pre-Generation.
"""

from src.agents.advisor.brand_advisor import (
    ALL_ADVISOR_LENSES,
    AdvisorLens,
    ApplyAdviceResult,
    BrandAdviceRecommendation,
    BrandAdviceReport,
    BrandAdvisorChatResponse,
    ContextStage,
    LensScore,
    ProposedBrandPatch,
    RuleScope,
    advise_brand,
    apply_advisor_recommendation,
    chat_brand_advisor,
)

__all__ = [
    "ALL_ADVISOR_LENSES",
    "AdvisorLens",
    "ApplyAdviceResult",
    "BrandAdviceRecommendation",
    "BrandAdviceReport",
    "BrandAdvisorChatResponse",
    "ContextStage",
    "LensScore",
    "ProposedBrandPatch",
    "RuleScope",
    "advise_brand",
    "apply_advisor_recommendation",
    "chat_brand_advisor",
]
