"""Phase 2: Optional Gemini Editions & Multimodal Enhancements (`src/multimodal/`).

Editions included:
- Edition A (`nano_banana.py`): Nano Banana 2 (`gemini-3.1-flash-image`) & Nano Banana Pro (`gemini-3-pro-image`)
  for Scraped Asset Harmonization, Creative Logo Application & Compositing, and Conversational Micro-Edits.
- Edition B (`vision_critic.py`): Multimodal Vision Critic (`gemini-3.1-flash` Vision) for rendered slide
  and canvas snapshot inspection (catching low contrast text over images, overflowing headlines, and awkward logo placement).
- Edition C (`inline_copy.py`): Ultra-Fast Inline Copy Tweaks (`gemini-3.1-flash-lite`) for sub-300ms hover actions
  ("Shorten", "More Formal", "Add Metric Callout", "Punchier", "Custom") grounded in Qontext & DESIGN.md rules.
- Edition D (`motion_and_voice.py`): Veo 3 (`veo-3.0-generate-001`) motion video reels & title slide background animation,
  plus Gemini 3.1 Native Audio / Live API (`gemini-3.1-flash-native-audio`) voice brand advisor turns.
"""

from __future__ import annotations

from src.multimodal.inline_copy import (
    INLINE_TWEAK_ACTIONS,
    InlineCopyTweakRequest,
    InlineCopyTweakResult,
    tweak_copy_inline,
)
from src.multimodal.model_registry import (
    GEMINI_3_5_FLASH_LITE_MODEL,
    GEMINI_4_ARGON_MODEL,
    GEMINI_4_CARBON_MODEL,
    GEMINI_4_HYDROGEN_MODEL,
    GEMINI_4_NEON_MODEL,
    GEMINI_OMNI_FLASH_MODEL,
    GEMINI_SUITE_CATALOG,
    GENIE_4_WORLD_MODEL,
    NANO_BANANA_2_1_MODEL,
    NANO_BANANA_LITE_IMAGE_MODEL,
    NANO_BANANA_PRO_IMAGE_MODEL,
    ThinkingLevel,
    get_phase2_model_catalog,
)
from src.multimodal.motion_and_voice import (
    LIVE_AUDIO_MODEL,
    VEO_3_MODEL,
    LiveVoiceSessionResult,
    VeoMotionRequest,
    VeoMotionResult,
    generate_veo_motion_asset,
    run_live_voice_advisor_turn,
)
from src.multimodal.nano_banana import (
    LOGO_MODES,
    HarmonizeScrapedAssetsResult,
    LogoCompositeResult,
    MicroEditVisualResult,
    composite_brand_logo,
    harmonize_scraped_assets,
    micro_edit_visual,
)
from src.multimodal.vision_critic import (
    VisionCritiqueIssue,
    VisionCritiqueReport,
    critique_slide_visual_multimodal,
)

__all__ = [
    "GEMINI_3_5_FLASH_LITE_MODEL",
    "GEMINI_4_ARGON_MODEL",
    "GEMINI_4_CARBON_MODEL",
    "GEMINI_4_HYDROGEN_MODEL",
    "GEMINI_4_NEON_MODEL",
    "GEMINI_OMNI_FLASH_MODEL",
    "GEMINI_SUITE_CATALOG",
    "GENIE_4_WORLD_MODEL",
    "HarmonizeScrapedAssetsResult",
    "INLINE_TWEAK_ACTIONS",
    "InlineCopyTweakRequest",
    "InlineCopyTweakResult",
    "LIVE_AUDIO_MODEL",
    "LOGO_MODES",
    "LiveVoiceSessionResult",
    "LogoCompositeResult",
    "MicroEditVisualResult",
    "NANO_BANANA_2_1_MODEL",
    "NANO_BANANA_LITE_IMAGE_MODEL",
    "NANO_BANANA_PRO_IMAGE_MODEL",
    "ThinkingLevel",
    "VEO_3_MODEL",
    "VeoMotionRequest",
    "VeoMotionResult",
    "VisionCritiqueIssue",
    "VisionCritiqueReport",
    "composite_brand_logo",
    "critique_slide_visual_multimodal",
    "generate_veo_motion_asset",
    "get_phase2_model_catalog",
    "harmonize_scraped_assets",
    "micro_edit_visual",
    "run_live_voice_advisor_turn",
    "tweak_copy_inline",
]
