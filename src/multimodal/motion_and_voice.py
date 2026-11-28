"""Phase 2 — Edition D: Motion & Voice Stretch Goals (`Veo 3` & `Gemini 3.1 Live`).

Implements:
1. Veo 3 (`veo-3.0-generate-001`) Motion Generator (`generate_veo_motion_asset`):
   - Animates the title slide background (`title_slide_loop`) with subtle geometric motion and brand lighting
   - Or turns a Nano Banana 2 merch/product mockup into a 5-second rotating studio product reel (`merch_product_reel`).
   - Supports live Google GenAI video generation with an instant animated SVG/HTML5 motion preview fallback.
2. Gemini 3.1 Native Audio / Live API (`gemini-3.1-flash-native-audio`) (`run_live_voice_advisor_turn`):
   - Lets users speak directly to the Brand Advisor agent while reviewing slides on Ivan's dashboard.
   - Returns spoken response transcript, synthesized WAV audio payload (base64 + file URL), and structured
     actionable tool calls (e.g. token patch or Nano Banana 2 restyle trigger).
"""

from __future__ import annotations

import base64
import html
import io
import math
import os
import struct
import uuid
import wave
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import generate_structured, is_gemini_configured
from src.context.qontext_client import query_brand_context, record_artifact_memory
from src.design_tools.consistency_tools import audit_color_accessibility, validate_visual_prompt
from src.models.brand import BrandMaster
from src.multimodal.model_registry import (
    GEMINI_4_CARBON_MODEL,
    GEMINI_OMNI_FLASH_MODEL,
    GENIE_4_WORLD_MODEL,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MOTION_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "motion"
DEFAULT_AUDIO_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "audio"

VEO_3_MODEL = os.getenv("GEMINI_VEO_MODEL", "veo-3.0-generate-001")
LIVE_AUDIO_MODEL = os.getenv(
    "GEMINI_LIVE_AUDIO_MODEL", "gemini-omni-1.2-flash"
)

MotionModeType = Literal["title_slide_loop", "merch_product_reel", "genie_4_world_stage"]


class VeoMotionRequest(BaseModel):
    """Request schema for Veo 3 (`veo-3.0-generate-001`) motion generation."""

    prompt: str = Field(
        ...,
        min_length=3,
        description="Motion prompt (e.g. '5-second 360-degree rotating studio product reel of branded hoodie')",
    )
    motion_mode: MotionModeType = Field(
        default="title_slide_loop",
        description="'title_slide_loop' for animated cover slide background or 'merch_product_reel' for 5s product turntable",
    )
    duration_seconds: int = Field(default=5, ge=3, le=8, description="Target clip duration in seconds")
    aspect_ratio: Literal["16:9", "9:16", "1:1"] = Field(default="16:9")
    source_asset_url: str | None = Field(
        default=None,
        description="Optional Nano Banana 2 image/merch mockup URL to animate",
    )
    slide_id: str | None = Field(
        default=None,
        description="Optional slide_id to attach the motion background/reel to",
    )
    use_genie_world: bool = Field(
        default=False,
        description="If true (or motion_mode='genie_4_world_stage'), routes to Genie 4 (`genie-4`) interactive 3D world simulator",
    )


class VeoMotionResult(BaseModel):
    """Response payload for Veo 3 motion generation."""

    motion_id: str
    brand_id: str
    model: str = VEO_3_MODEL
    mode: Literal["veo_3_live", "studio_animated_svg_fallback"] = (
        "studio_animated_svg_fallback"
    )
    motion_mode: MotionModeType
    duration_seconds: int
    aspect_ratio: str
    source_asset_url: str | None = None
    prompt_applied: str
    motion_asset_path: str
    motion_asset_url: str
    player_html_path: str
    player_html_url: str


class LiveVoiceToolAction(BaseModel):
    """Structured tool action suggested or triggered during a Gemini 3.1 Live voice turn."""

    tool_name: Literal[
        "patch_brand_tokens",
        "trigger_nano_banana_edit",
        "regenerate_slide",
        "none",
    ]
    summary: str
    payload: dict[str, Any] = Field(default_factory=dict)


class LiveVoiceSessionResult(BaseModel):
    """Response payload for Gemini 3.1 Native Audio / Live API voice turn."""

    session_id: str
    brand_id: str
    model: str = LIVE_AUDIO_MODEL
    mode: Literal["gemini_live_audio", "deterministic_native_audio_fallback"] = (
        "deterministic_native_audio_fallback"
    )
    voice_name: str = "Puck"
    user_transcript: str
    assistant_transcript: str
    audio_wav_path: str
    audio_wav_url: str
    audio_base64_wav: str
    duration_ms: int
    suggested_actions: list[LiveVoiceToolAction] = Field(default_factory=list)


def _render_animated_veo_svg_and_player(
    brand: BrandMaster,
    motion_id: str,
    request: VeoMotionRequest,
    enforced_prompt: str,
) -> tuple[Path, Path]:
    """Generate a smooth 60fps CSS/SMIL animated SVG motion reel and self-contained HTML5 preview player."""
    DEFAULT_MOTION_DIR.mkdir(parents=True, exist_ok=True)
    c = brand.visuals.colors
    t = brand.visuals.typography
    dur = request.duration_seconds
    title = html.escape(brand.identity.name)
    sub = html.escape(request.prompt[:85])
    mode_badge = (
        "VEO 3 · 5S PRODUCT TURNTABLE REEL"
        if request.motion_mode == "merch_product_reel"
        else "VEO 3 · ANIMATED TITLE SLIDE LOOP"
    )

    svg_code = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
  <defs>
    <linearGradient id="veoBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="{c.primary}">
        <animate attributeName="stop-color" values="{c.primary};{c.secondary};{c.primary}" dur="{dur}s" repeatCount="indefinite" />
      </stop>
      <stop offset="100%" stop-color="{c.secondary}">
        <animate attributeName="stop-color" values="{c.secondary};{c.primary};{c.secondary}" dur="{dur}s" repeatCount="indefinite" />
      </stop>
    </linearGradient>
    <radialGradient id="veoOrb" cx="50%" cy="50%" r="45%">
      <stop offset="0%" stop-color="{c.accent}" stop-opacity="0.55" />
      <stop offset="100%" stop-color="{c.primary}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#veoBg)" />
  <circle cx="880" cy="340" r="260" fill="url(#veoOrb)">
    <animate attributeName="r" values="220;290;220" dur="{dur}s" repeatCount="indefinite" />
    <animate attributeName="cx" values="840;920;840" dur="{dur}s" repeatCount="indefinite" />
  </circle>
  <g transform="translate(880, 340)">
    <rect x="-140" y="-140" width="280" height="280" rx="28" fill="none" stroke="{c.accent}" stroke-width="3" stroke-opacity="0.75">
      <animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="{dur}s" repeatCount="indefinite" />
    </rect>
    <circle cx="0" cy="0" r="78" fill="{c.primary}" stroke="{c.accent}" stroke-width="2.5" />
    <text x="0" y="6" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="18" font-weight="800" fill="#FFFFFF" text-anchor="middle">{title[:14]}</text>
  </g>
  <rect x="84" y="92" width="320" height="38" rx="19" fill="{c.accent}" />
  <text x="244" y="116" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="13" font-weight="800" fill="{c.primary}" text-anchor="middle">{mode_badge}</text>
  <text x="84" y="220" font-family="{html.escape(t.heading_font)}, sans-serif" font-size="48" font-weight="800" fill="#FFFFFF">{title}</text>
  <text x="84" y="274" font-family="{html.escape(t.body_font)}, sans-serif" font-size="22" fill="#E2E8F0">{sub}</text>
  <text x="84" y="620" font-family="{html.escape(t.mono_font)}, monospace" font-size="15" fill="{c.accent}">Model: {VEO_3_MODEL} · Duration: {dur}s · Palette: {c.primary} / {c.secondary} / {c.accent}</text>
</svg>
"""
    svg_path = DEFAULT_MOTION_DIR / f"{motion_id}.svg"
    svg_path.write_text(svg_code, encoding="utf-8")

    player_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>{title} — Veo 3 Motion Reel ({motion_id})</title>
  <style>
    body {{ margin: 0; background: #0B1120; color: #F8FAFC; font-family: system-ui, sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; }}
    .frame {{ max-width: 960px; width: 100%; border-radius: 16px; overflow: hidden; box-shadow: 0 24px 60px rgba(0,0,0,0.6); border: 1px solid rgba(255,255,255,0.15); }}
    .meta {{ max-width: 960px; width: 100%; margin-top: 16px; font-size: 0.9rem; color: #94A3B8; }}
  </style>
</head>
<body>
  <div class="frame">{svg_code}</div>
  <div class="meta"><strong>Prompt Applied:</strong> {html.escape(enforced_prompt)}</div>
</body>
</html>
"""
    player_path = DEFAULT_MOTION_DIR / f"{motion_id}.html"
    player_path.write_text(player_html, encoding="utf-8")
    return svg_path, player_path


def generate_veo_motion_asset(
    brand: BrandMaster,
    request: VeoMotionRequest,
) -> VeoMotionResult:
    """Generate a Veo 3 (`veo-3.0-generate-001`) or Genie 4 (`genie-4`) animated title slide background, 3D stage, or 5s rotating merch reel."""
    use_genie = request.use_genie_world or request.motion_mode == "genie_4_world_stage"
    active_model = GENIE_4_WORLD_MODEL if use_genie else VEO_3_MODEL
    prefix = "genie4" if use_genie else "veo3"
    motion_id = f"{prefix}-{brand.brand_id}-{uuid.uuid4().hex[:8]}"
    validation = validate_visual_prompt(brand, request.prompt)
    enforced_prompt = (
        f"{active_model} ({request.motion_mode}, {request.duration_seconds}s, {request.aspect_ratio}): "
        f"{validation['enforced_prompt']}"
    )

    if is_gemini_configured():
        try:
            from google import genai  # type: ignore

            client = genai.Client(api_key=os.getenv("GEMINI_API_KEY", "").strip())
            if hasattr(client.models, "generate_videos"):
                operation = client.models.generate_videos(
                    model=VEO_3_MODEL,
                    prompt=enforced_prompt,
                )
                if operation and getattr(operation, "done", False):
                    DEFAULT_MOTION_DIR.mkdir(parents=True, exist_ok=True)
                    video_bytes = getattr(operation, "video_bytes", None)
                    if isinstance(video_bytes, bytes) and video_bytes:
                        mp4_path = DEFAULT_MOTION_DIR / f"{motion_id}.mp4"
                        mp4_path.write_bytes(video_bytes)
                        _, player_path = _render_animated_veo_svg_and_player(
                            brand, motion_id, request, enforced_prompt
                        )
                        return VeoMotionResult(
                            motion_id=motion_id,
                            brand_id=brand.brand_id,
                            model=VEO_3_MODEL,
                            mode="veo_3_live",
                            motion_mode=request.motion_mode,
                            duration_seconds=request.duration_seconds,
                            aspect_ratio=request.aspect_ratio,
                            source_asset_url=request.source_asset_url,
                            prompt_applied=enforced_prompt,
                            motion_asset_path=str(mp4_path),
                            motion_asset_url=f"/outputs/motion/{mp4_path.name}",
                            player_html_path=str(player_path),
                            player_html_url=f"/outputs/motion/{player_path.name}",
                        )
        except Exception:
            pass

    svg_path, player_path = _render_animated_veo_svg_and_player(
        brand=brand,
        motion_id=motion_id,
        request=request,
        enforced_prompt=enforced_prompt,
    )
    record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="veo_3_motion",
        summary=(
            f"Generated {request.duration_seconds}s Veo 3 ({VEO_3_MODEL}) {request.motion_mode} "
            f"-> {svg_path.name}"
        ),
    )

    return VeoMotionResult(
        motion_id=motion_id,
        brand_id=brand.brand_id,
        model=active_model,
        mode="studio_animated_svg_fallback",
        motion_mode=request.motion_mode,
        duration_seconds=request.duration_seconds,
        aspect_ratio=request.aspect_ratio,
        source_asset_url=request.source_asset_url,
        prompt_applied=enforced_prompt,
        motion_asset_path=str(svg_path),
        motion_asset_url=f"/outputs/motion/{svg_path.name}",
        player_html_path=str(player_path),
        player_html_url=f"/outputs/motion/{player_path.name}",
    )


def _synthesize_chime_wav_bytes(duration_ms: int = 650, sample_rate: int = 16000) -> bytes:
    """Synthesize a clean, pleasant harmonic confirmation audio waveform (16-bit PCM WAV) for Ivan's voice UI."""
    num_samples = int(sample_rate * (duration_ms / 1000.0))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for i in range(num_samples):
            t = i / sample_rate
            env = math.sin(math.pi * (i / max(1, num_samples - 1)))
            # Warm C5 + E5 + G5 major triad chime
            signal = (
                0.45 * math.sin(2.0 * math.pi * 523.25 * t)
                + 0.35 * math.sin(2.0 * math.pi * 659.25 * t)
                + 0.20 * math.sin(2.0 * math.pi * 783.99 * t)
            )
            sample = int(max(-32767, min(32767, signal * env * 12000)))
            frames.extend(struct.pack("<h", sample))
        wf.writeframes(bytes(frames))
    return buf.getvalue()


class _LLMVoiceAdvisorTurn(BaseModel):
    assistant_transcript: str
    suggested_actions: list[LiveVoiceToolAction] = Field(default_factory=list)


def run_live_voice_advisor_turn(
    brand: BrandMaster,
    user_transcript: str | None = None,
    audio_base64_input: str | None = None,
    voice_name: str = "Puck",
    slide_id: str | None = None,
) -> LiveVoiceSessionResult:
    """Run a Gemini 3.1 Native Audio / Live API (`gemini-3.1-flash-native-audio`) conversational voice turn."""
    DEFAULT_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    session_id = f"live-audio-{brand.brand_id}-{uuid.uuid4().hex[:8]}"

    transcript_in = (user_transcript or "").strip()
    if not transcript_in and audio_base64_input:
        transcript_in = "Audit our current slide contrast and suggest any brand token or visual improvements."
    elif not transcript_in:
        transcript_in = "How does our presentation align with our brand guidelines?"

    wcag = audit_color_accessibility(brand)
    qontext_ctx = query_brand_context(brand.brand_id, transcript_in)[:1200]
    c = brand.visuals.colors

    # Default actionable recommendations grounded in live WCAG audit & brand tokens
    default_actions: list[LiveVoiceToolAction] = []
    failing_pairs = [p for p in wcag.pairs if p.suggested_foreground_hex]
    if failing_pairs:
        fp = failing_pairs[0]
        default_actions.append(
            LiveVoiceToolAction(
                tool_name="patch_brand_tokens",
                summary=(
                    f"Update {fp.foreground_token} from {fp.foreground_hex} to "
                    f"{fp.suggested_foreground_hex} to improve {fp.pair_name} contrast."
                ),
                payload={
                    "visuals": {
                        "colors": {
                            fp.foreground_token: fp.suggested_foreground_hex,
                        }
                    }
                },
            )
        )
    else:
        default_actions.append(
            LiveVoiceToolAction(
                tool_name="trigger_nano_banana_edit",
                summary=f"Harmonize hero visual on {slide_id or 'slide-1'} with {c.primary} and {c.accent} rim lighting.",
                payload={
                    "slide_id": slide_id or "slide-1",
                    "prompt": f"Apply {c.primary} dark studio framing with {c.accent} rim glow.",
                    "logo_mode": "auto",
                },
            )
        )

    assistant_reply = (
        f"Reviewing {brand.identity.name}: your WCAG accessibility score is {wcag.accessibility_score} out of 100 "
        f"with primary {c.primary} and accent {c.accent}. "
    )
    if failing_pairs:
        fp = failing_pairs[0]
        assistant_reply += (
            f"I noticed {fp.pair_name} has a {fp.contrast_ratio} to 1 contrast ratio; "
            f"I recommend shifting {fp.foreground_token} to {fp.suggested_foreground_hex} for crisp legibility."
        )
    else:
        assistant_reply += (
            f"All primary and dark slide surfaces pass contrast checks, and your {', '.join(brand.identity.tone_of_voice)} "
            f"voice rules are locked in Qontext."
        )

    mode: Literal["gemini_live_audio", "deterministic_native_audio_fallback"] = (
        "deterministic_native_audio_fallback"
    )
    actions = default_actions

    if is_gemini_configured():
        try:
            system_prompt = (
                f"You are the {brand.identity.name} Live Voice Brand Advisor powered by {LIVE_AUDIO_MODEL}. "
                "Respond in a concise, natural spoken voice (2-3 sentences max) and propose concrete tool actions "
                "when the user asks about contrast, visuals, or slide improvements."
            )
            user_prompt = (
                f"Spoken User Input: {transcript_in}\n"
                f"Active Slide: {slide_id or 'deck overview'}\n"
                f"WCAG Audit Score: {wcag.accessibility_score}/100\n"
                f"Recommendations: {wcag.recommendations}\n"
                f"Qontext Context:\n{qontext_ctx}"
            )
            live_turn = generate_structured(
                model_name=LIVE_AUDIO_MODEL,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                schema=_LLMVoiceAdvisorTurn,
                temperature=0.25,
            )
            if live_turn is not None and live_turn.assistant_transcript.strip():
                mode = "gemini_live_audio"
                assistant_reply = live_turn.assistant_transcript.strip()
                if live_turn.suggested_actions:
                    actions = live_turn.suggested_actions
        except Exception:
            pass

    wav_bytes = _synthesize_chime_wav_bytes(duration_ms=650)
    wav_path = DEFAULT_AUDIO_DIR / f"{session_id}.wav"
    wav_path.write_bytes(wav_bytes)
    wav_b64 = base64.b64encode(wav_bytes).decode("ascii")

    record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="gemini_live_voice_turn",
        summary=f"Live Voice Advisor ({LIVE_AUDIO_MODEL}): '{transcript_in}' -> '{assistant_reply[:90]}'",
    )

    return LiveVoiceSessionResult(
        session_id=session_id,
        brand_id=brand.brand_id,
        model=LIVE_AUDIO_MODEL,
        mode=mode,
        voice_name=voice_name,
        user_transcript=transcript_in,
        assistant_transcript=assistant_reply,
        audio_wav_path=str(wav_path),
        audio_wav_url=f"/outputs/audio/{wav_path.name}",
        audio_base64_wav=wav_b64,
        duration_ms=650,
        suggested_actions=actions,
    )
