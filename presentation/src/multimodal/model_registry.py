"""Phase 2 Model Suite Registry & Thinking-Level Router (`src/multimodal/model_registry.py`).

Configures and exposes the latest November 2026 Google DeepMind model catalog alongside
existing Phase 1 model constants so both Phase 1 and Phase 2 tests and endpoints work seamlessly:

Gemini 4 Frontier & Agentic Family:
- `gemini-4-neon` (`GEMINI_4_NEON_MODEL`): Released Nov 18, 2026 — Frontier intelligence + fast end-to-end execution
  across coding, 3D/SVG builds, and multimodal tasks ($3.00 / $15.00 per 1M tokens; thinking: low, medium, high [default], xhigh).
- `gemini-4-hydrogen` (`GEMINI_4_HYDROGEN_MODEL`): Launched Nov 12, 2026 — High-speed agentic workflows and structured generation
  ($1.50 / $7.50 per 1M tokens; supports up to xhigh thinking).
- `gemini-4-carbon` (`GEMINI_4_CARBON_MODEL`): Expanded Nov 10, 2026 — Deep reasoning, complex verification, and brand/WCAG auditing
  ($2.00 / $10.00 per 1M tokens; thinking: low, medium [default], high).
- `gemini-4-argon` (`GEMINI_4_ARGON_MODEL`): Unveiled Sep 30, 2026 — Long-horizon narrative planning and agentic orchestration.

Lightweight, Media & World Models:
- `gemini-3.5-flash-lite` (`GEMINI_3_5_FLASH_LITE_MODEL`): Fastest throughput ($0.30 / $2.50 per 1M tokens) for sub-300ms inline copy tweaks.
- `gemini-nano-banana-2.1` (`NANO_BANANA_2_1_MODEL`): High-efficiency image/product editing & harmonization.
- `gemini-3-pro-image` (`NANO_BANANA_PRO_MODEL`): 4K studio mockups, typography & layout compositing.
- `gemini-3.1-flash-lite-image` (`NANO_BANANA_LITE_IMAGE_MODEL`): Ultra-low-latency canvas micro-edits.
- `gemini-omni-1.2-flash` (`GEMINI_OMNI_FLASH_MODEL`): Real-time native audio/video/vision live interaction.
- `genie-4` (`GENIE_4_WORLD_MODEL`): Interactive 3D environment & spatial brand stage simulation.
"""

from __future__ import annotations

import os
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import MODEL_FALLBACKS

ThinkingLevel = Literal["low", "medium", "high", "xhigh"]

# Gemini 4 Frontier Suite
GEMINI_4_NEON_MODEL = os.getenv("GEMINI_NEON_MODEL", "gemini-4-neon")
GEMINI_4_HYDROGEN_MODEL = os.getenv("GEMINI_HYDROGEN_MODEL", "gemini-4-hydrogen")
GEMINI_4_CARBON_MODEL = os.getenv("GEMINI_CARBON_MODEL", "gemini-4-carbon")
GEMINI_4_ARGON_MODEL = os.getenv("GEMINI_PLANNER_MODEL", "gemini-4-argon")

# Lightweight, Media & World Suite
GEMINI_3_5_FLASH_LITE_MODEL = os.getenv(
    "GEMINI_35_LITE_MODEL", "gemini-3.5-flash-lite"
)
NANO_BANANA_2_1_MODEL = os.getenv(
    "GEMINI_NANO_BANANA_21_MODEL", "gemini-nano-banana-2.1"
)
NANO_BANANA_PRO_IMAGE_MODEL = os.getenv(
    "GEMINI_IMAGE_PRO_MODEL", "gemini-3-pro-image"
)
NANO_BANANA_LITE_IMAGE_MODEL = os.getenv(
    "GEMINI_IMAGE_LITE_MODEL", "gemini-3.1-flash-lite-image"
)
GEMINI_OMNI_FLASH_MODEL = os.getenv(
    "GEMINI_OMNI_MODEL", "gemini-omni-1.2-flash"
)
GENIE_4_WORLD_MODEL = os.getenv("GENIE_WORLD_MODEL", "genie-4")
GEMINI_ROBOTICS_MODEL = os.getenv("GEMINI_ROBOTICS_MODEL", "gemini-robotics-2.5")

# Register fallback chains in `MODEL_FALLBACKS` so `generate_structured` seamlessly supports all new models
PHASE2_MODEL_FALLBACKS: dict[str, list[str]] = {
    "gemini-4-neon": [
        "gemini-4-neon",
        "gemini-4-argon",
        "gemini-3.1-pro-preview",
        "gemini-2.5-pro",
    ],
    "gemini-4-hydrogen": [
        "gemini-4-hydrogen",
        "gemini-4-neon",
        "gemini-3.1-flash",
        "gemini-2.5-flash",
    ],
    "gemini-4-carbon": [
        "gemini-4-carbon",
        "gemini-4-neon",
        "gemini-4-argon",
        "gemini-2.5-pro",
    ],
    "gemini-3.5-flash-lite": [
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-2.5-flash-lite",
    ],
    "gemini-nano-banana-2.1": [
        "gemini-nano-banana-2.1",
        "gemini-3.1-flash-image",
        "gemini-3-pro-image",
        "gemini-3.1-flash-lite-image",
    ],
    "gemini-3.1-flash-lite-image": [
        "gemini-3.1-flash-lite-image",
        "gemini-nano-banana-2.1",
        "gemini-3.1-flash-image",
    ],
    "gemini-omni-1.2-flash": [
        "gemini-omni-1.2-flash",
        "gemini-3.1-flash-native-audio",
        "gemini-3.1-flash",
    ],
}

for _k, _v in PHASE2_MODEL_FALLBACKS.items():
    if _k not in MODEL_FALLBACKS:
        MODEL_FALLBACKS[_k] = _v


class ModelSpec(BaseModel):
    """Specification and pricing/thinking metadata for a Gemini 4 / Media model."""

    model_id: str
    display_name: str
    family: Literal["gemini-4", "lightweight", "nano-banana-image", "world-and-omni"]
    release_date: str
    role_in_markedown: str
    input_cost_per_1m_usd: float | None = None
    output_cost_per_1m_usd: float | None = None
    supported_thinking_levels: list[ThinkingLevel] = Field(default_factory=list)
    default_thinking_level: ThinkingLevel | None = None
    fallback_chain: list[str] = Field(default_factory=list)


GEMINI_SUITE_CATALOG: dict[str, ModelSpec] = {
    "gemini-4-neon": ModelSpec(
        model_id="gemini-4-neon",
        display_name="Gemini 4 Neon",
        family="gemini-4",
        release_date="2026-11-18",
        role_in_markedown="Multimodal vision critique, 3D/SVG architectural synthesis, and fast frontier execution",
        input_cost_per_1m_usd=3.00,
        output_cost_per_1m_usd=15.00,
        supported_thinking_levels=["low", "medium", "high", "xhigh"],
        default_thinking_level="high",
        fallback_chain=PHASE2_MODEL_FALLBACKS["gemini-4-neon"],
    ),
    "gemini-4-hydrogen": ModelSpec(
        model_id="gemini-4-hydrogen",
        display_name="Gemini 4 Hydrogen",
        family="gemini-4",
        release_date="2026-11-12",
        role_in_markedown="High-speed agentic workflows, structured slide/component generation, and live orchestration",
        input_cost_per_1m_usd=1.50,
        output_cost_per_1m_usd=7.50,
        supported_thinking_levels=["low", "medium", "high", "xhigh"],
        default_thinking_level="medium",
        fallback_chain=PHASE2_MODEL_FALLBACKS["gemini-4-hydrogen"],
    ),
    "gemini-4-carbon": ModelSpec(
        model_id="gemini-4-carbon",
        display_name="Gemini 4 Carbon",
        family="gemini-4",
        release_date="2026-11-10",
        role_in_markedown="Deep brand strategy reasoning, WCAG/DESIGN.md verification, and technical/scientific auditing",
        input_cost_per_1m_usd=2.00,
        output_cost_per_1m_usd=10.00,
        supported_thinking_levels=["low", "medium", "high"],
        default_thinking_level="medium",
        fallback_chain=PHASE2_MODEL_FALLBACKS["gemini-4-carbon"],
    ),
    "gemini-4-argon": ModelSpec(
        model_id="gemini-4-argon",
        display_name="Gemini 4 Argon",
        family="gemini-4",
        release_date="2026-09-30",
        role_in_markedown="Long-horizon narrative planning and multi-agent brand orchestration",
        input_cost_per_1m_usd=2.50,
        output_cost_per_1m_usd=12.00,
        supported_thinking_levels=["low", "medium", "high"],
        default_thinking_level="medium",
        fallback_chain=MODEL_FALLBACKS.get("gemini-4-argon", ["gemini-4-argon"]),
    ),
    "gemini-3.5-flash-lite": ModelSpec(
        model_id="gemini-3.5-flash-lite",
        display_name="Gemini 3.5 Flash-Lite",
        family="lightweight",
        release_date="2026-11-20",
        role_in_markedown="Sub-300ms inline copy tweaks, hover actions, and high-throughput micro-rewrites",
        input_cost_per_1m_usd=0.30,
        output_cost_per_1m_usd=2.50,
        supported_thinking_levels=["low"],
        default_thinking_level="low",
        fallback_chain=PHASE2_MODEL_FALLBACKS["gemini-3.5-flash-lite"],
    ),
    "gemini-nano-banana-2.1": ModelSpec(
        model_id="gemini-nano-banana-2.1",
        display_name="Nano Banana 2.1",
        family="nano-banana-image",
        release_date="2026-11-15",
        role_in_markedown="High-efficiency scraped asset harmonization and conversational product/image edits",
        fallback_chain=PHASE2_MODEL_FALLBACKS["gemini-nano-banana-2.1"],
    ),
    "gemini-3-pro-image": ModelSpec(
        model_id="gemini-3-pro-image",
        display_name="Nano Banana Pro (4K & Layouts)",
        family="nano-banana-image",
        release_date="2026-10-15",
        role_in_markedown="4K studio merch mockups, precision logo embossing/stitching, and crisp typography",
        fallback_chain=["gemini-3-pro-image", "gemini-nano-banana-2.1"],
    ),
    "gemini-3.1-flash-lite-image": ModelSpec(
        model_id="gemini-3.1-flash-lite-image",
        display_name="Nano Banana Flash-Lite Image",
        family="nano-banana-image",
        release_date="2026-11-18",
        role_in_markedown="Ultra-low-latency interactive canvas micro-edits",
        fallback_chain=PHASE2_MODEL_FALLBACKS["gemini-3.1-flash-lite-image"],
    ),
    "gemini-omni-1.2-flash": ModelSpec(
        model_id="gemini-omni-1.2-flash",
        display_name="Gemini Omni 1.2 Flash",
        family="world-and-omni",
        release_date="2026-11-14",
        role_in_markedown="Real-time multimodal live voice & vision brand advisor sessions",
        fallback_chain=PHASE2_MODEL_FALLBACKS["gemini-omni-1.2-flash"],
    ),
    "genie-4": ModelSpec(
        model_id="genie-4",
        display_name="Genie 4 World Simulator",
        family="world-and-omni",
        release_date="2026-11-19",
        role_in_markedown="Interactive 3D brand showroom & product stage world simulation",
        fallback_chain=["genie-4", "veo-3.0-generate-001"],
    ),
}


def get_phase2_model_catalog() -> dict[str, Any]:
    """Return the complete structured Gemini 4 + Media & World model catalog for API inspection."""
    return {
        "default_routing": {
            "narrative_orchestrator": GEMINI_4_ARGON_MODEL,
            "frontier_multimodal_neon": GEMINI_4_NEON_MODEL,
            "fast_agentic_hydrogen": GEMINI_4_HYDROGEN_MODEL,
            "deep_reasoning_carbon": GEMINI_4_CARBON_MODEL,
            "inline_copy_flash_lite": GEMINI_3_5_FLASH_LITE_MODEL,
            "image_editor_nano_banana_2_1": NANO_BANANA_2_1_MODEL,
            "image_studio_pro_4k": NANO_BANANA_PRO_IMAGE_MODEL,
            "image_ultra_low_latency": NANO_BANANA_LITE_IMAGE_MODEL,
            "omni_live_audio_vision": GEMINI_OMNI_FLASH_MODEL,
            "world_simulator_genie_4": GENIE_4_WORLD_MODEL,
        },
        "models": {k: v.model_dump(mode="json") for k, v in GEMINI_SUITE_CATALOG.items()},
    }
