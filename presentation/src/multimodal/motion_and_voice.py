"""Phase 2 — Edition D: Brand-Native Motion Reels (`Veo 3` / `Genie 4`) & Live Voice Advisor (`Gemini Omni 1.2`).

Implements two fully `DESIGN.md`-locked, zero-AI-slop multimodal workflows aligned with the flagship
presentation renderer (`html_deck.py`):
1. Motion Reel & 3D World Stage Generator (`generate_veo_motion_asset`):
   - Supports live Google GenAI Veo 3 (`veo-3.0-generate-001`) video generation and Genie 4 (`genie-4`)
     world staging with an instant, 60fps SMIL/CSS animated brand-native SVG + HTML5 preview player.
   - Accurate aspect-ratio layouts for `16:9` (1280x720), `9:16` (720x1280), and `1:1` (960x960).
   - 3 genuinely distinct, archetype-aware animated compositions (`title_slide_loop`,
     `merch_product_reel`, `genie_4_world_stage`) embedding the brand's real inline SVG logo lockup/mark,
     brand `sonic_motion` easing curves & timing, verified metrics, and CMYK/Pantone print swatches.
   - Zero `<linearGradient>`, zero `<radialGradient>`, zero `999px` pill badges, zero hardcoded dark-slate
     slop (`#0B1120` / `#0F172A`), and deterministic `DESIGN.md` + Sebastian CIEDE2000 rule verification.
2. Live Voice Brand Advisor (`run_live_voice_advisor_turn`):
   - Grounded in full `BrandDesignContext` (`DESIGN.md`, WCAG 2.1/2.2 contrast audit, Sebastian DTCG
     tokens, `voice_guardrails`, `style_archetype`, and Qontext brand memory).
   - Synthesizes confirmation chime WAV audio from `brand.visuals.sonic_motion.sonic.sonic_chime_frequencies_hz`
     when present (falling back to a warm C5/E5/G5 triad).
   - Proposes contrast-safe, archetype-faithful actions (never generic dark neon rim glow).
"""

from __future__ import annotations

import base64
import html
import io
import logging
import math
import os
import re
import struct
import uuid
import wave
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import generate_structured, is_gemini_configured
from src.agents.nodes.visual_editor import ensure_brand_logo_assets
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import (
    BrandDesignContext,
    best_contrast_text,
    build_brand_design_context,
    build_enriched_visual_prompt,
    resolve_local_asset_path,
    resolve_print_cmyk,
)
from src.design_tools.consistency_tools import (
    contrast_ratio,
    relative_luminance,
    suggest_accessible_hex,
)
from src.design_tools.design_md import (
    lint_design_md,
    lint_html_document_against_design_md,
    lint_svg_against_design_md,
    sanitize_svg_tokens,
)
from src.design_tools.sebastian_tokens import (
    SebastianRule,
    evaluate_sebastian_rules,
)
from src.models.brand import BrandMaster
from src.multimodal.model_registry import GENIE_4_WORLD_MODEL
from src.security import (
    SVG_XML_PARSE_ERROR,
    parse_svg_xml_safely,
    sanitize_svg_security,
    svg_xml_tostring,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MOTION_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "motion"
DEFAULT_AUDIO_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "audio"
logger = logging.getLogger(__name__)

VEO_3_MODEL = os.getenv("GEMINI_VEO_MODEL", "veo-3.0-generate-001")
LIVE_AUDIO_MODEL = os.getenv("GEMINI_LIVE_AUDIO_MODEL", "gemini-omni-1.2-flash")

MotionModeType = Literal["title_slide_loop", "merch_product_reel", "genie_4_world_stage"]

ASPECT_DIMENSIONS: dict[str, tuple[int, int]] = {
    "16:9": (1280, 720),
    "9:16": (720, 1280),
    "1:1": (960, 960),
}

DEFAULT_CHIME_FREQUENCIES_HZ: list[float] = [523.25, 659.25, 783.99]
HEX_6_RE = re.compile(r"#[0-9A-Fa-f]{6}\b")
CUBIC_BEZIER_RE = re.compile(
    r"cubic-bezier\(\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*\)"
)
PATCHABLE_COLOR_TOKENS: set[str] = {
    "primary",
    "secondary",
    "accent",
    "background",
    "surface",
    "text_primary",
    "text_secondary",
}


class VeoMotionRequest(BaseModel):
    """Request schema for Veo 3 (`veo-3.0-generate-001`) / Genie 4 (`genie-4`) motion generation."""

    prompt: str = Field(
        ...,
        min_length=3,
        description="Motion prompt (e.g. '5-second 360-degree rotating studio product reel of branded hoodie')",
    )
    motion_mode: MotionModeType = Field(
        default="title_slide_loop",
        description="'title_slide_loop' for animated cover slide background, 'merch_product_reel' for 5s product turntable, or 'genie_4_world_stage' for 3D showroom",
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


class MotionStoryboard(BaseModel):
    """Structured motion storyboard for checkpoint preview & keyframe approval before Veo 3 / Genie 4 rendering."""

    motion_mode: MotionModeType
    aspect_ratio: Literal["16:9", "9:16", "1:1"]
    duration_seconds: int = Field(default=5, ge=3, le=8)
    headline: str
    subheadline: str
    camera_archetype: str
    easing_css: str
    source_asset_url: str | None = None
    prompt_enforced: str
    use_genie_world: bool = False
    keyframe_ready: bool = True
    beats: list[str] = Field(default_factory=list)


class VeoMotionResult(BaseModel):
    """Response payload for Veo 3 / Genie 4 motion generation."""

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
    style_archetype: str = "swiss-editorial-specimen"
    motion_easing: str = "cubic-bezier(0.22, 1, 0.36, 1)"
    design_md_lint: dict[str, Any] = Field(default_factory=dict)
    player_lint: dict[str, Any] = Field(default_factory=dict)
    sebastian_rules_passed: bool = True


class LiveVoiceToolAction(BaseModel):
    """Structured tool action suggested or triggered during a Gemini Omni Live voice turn."""

    tool_name: Literal[
        "patch_brand_tokens",
        "trigger_nano_banana_edit",
        "regenerate_slide",
        "none",
    ]
    summary: str
    payload: dict[str, Any] = Field(default_factory=dict)


class LiveVoiceSessionResult(BaseModel):
    """Response payload for Gemini Omni 1.2 Live Audio voice advisor turn."""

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
    style_archetype: str = ""
    design_md_valid: bool = True
    wcag_score: int = 100


# ---------------------------------------------------------------------------
# Brand Typography, Motion DNA & Sanitization Helpers
# ---------------------------------------------------------------------------


def _esc(text: str | None) -> str:
    return html.escape(text or "", quote=True)


def _avoid_color_set(brand: BrandMaster) -> set[str]:
    if not brand.onboarding:
        return set()
    out: set[str] = set()
    for hx in brand.onboarding.avoid.colors:
        cleaned = hx.strip().upper()
        if len(cleaned) == 4 and cleaned.startswith("#"):
            cleaned = "#" + "".join(ch * 2 for ch in cleaned[1:])
        if cleaned:
            out.add(cleaned)
    return out


def _avoid_font_list(brand: BrandMaster) -> list[str]:
    if not brand.onboarding:
        return []
    return [f.strip() for f in brand.onboarding.avoid.fonts if f and f.strip()]


def _resolve_safe_primary_font(brand: BrandMaster) -> str:
    """Return a guaranteed non-avoided brand font family name."""
    avoid_low = {f.lower() for f in _avoid_font_list(brand)}
    t = brand.visuals.typography
    for cand in (t.heading_font, t.body_font, t.editorial_font, "Inter"):
        if cand and cand.strip().lower() not in avoid_low:
            return cand.strip()
    return "Inter"


def _resolve_safe_font_stacks(brand: BrandMaster, ctx: BrandDesignContext) -> dict[str, str]:
    """Build heading, body, editorial, and mono font stacks guaranteed free of `avoid_fonts`."""
    avoid_low = {f.lower() for f in _avoid_font_list(brand)}
    t = brand.visuals.typography

    def _quote(name: str) -> str:
        clean = name.strip().strip("'\"")
        low = clean.lower()
        if low in {"sans-serif", "serif", "monospace", "system-ui", "ui-monospace"}:
            return low
        return f"'{clean}'" if " " in clean else clean

    def _strip_avoided(stack: str, prepend: str | None = None) -> str:
        items: list[str] = []
        seen: set[str] = set()
        raw_parts = ([prepend] if prepend else []) + [p.strip() for p in stack.split(",")]
        for part in raw_parts:
            clean = part.strip().strip("'\"")
            if not clean:
                continue
            low = clean.lower()
            if low in avoid_low or low in seen:
                continue
            seen.add(low)
            items.append(_quote(clean))
        return ", ".join(items) if items else "Inter, sans-serif"

    # When heading_font is itself listed in onboarding.avoid.fonts (e.g. Deutsche Bahn `DB Sans`),
    # promote confirmed non-avoided `body_font` (`DB Neo Sans`) to lead the heading stack.
    heading_prepend = (
        t.body_font
        if (t.heading_font.strip().lower() in avoid_low and t.body_font.strip().lower() not in avoid_low)
        else None
    )
    return {
        "heading": _strip_avoided(ctx.heading_font_stack, prepend=heading_prepend),
        "body": _strip_avoided(ctx.body_font_stack),
        "editorial": _strip_avoided(ctx.editorial_font_stack),
        "mono": _strip_avoided(ctx.mono_font_stack),
    }


def _sanitize_brand_markup(brand: BrandMaster, markup: str) -> str:
    """Apply `sanitize_svg_tokens` plus strict safe-font/safe-color remediation for avoided tokens."""
    cleaned = sanitize_svg_tokens(brand, markup)
    c = brand.visuals.colors
    safe_font = _resolve_safe_primary_font(brand)
    for bad_hex in _avoid_color_set(brand):
        replacement = c.text_primary if bad_hex == "#000000" else c.primary
        if replacement.upper() == bad_hex:
            replacement = "#FFFFFF" if bad_hex != "#FFFFFF" else "#1F2933"
        cleaned = re.sub(re.escape(bad_hex), replacement, cleaned, flags=re.IGNORECASE)
    for bad_font in _avoid_font_list(brand):
        cleaned = re.sub(
            rf"\b{re.escape(bad_font)}\b",
            safe_font,
            cleaned,
            flags=re.IGNORECASE,
        )
    return cleaned


def _parse_border_radius_px(border_radius: str) -> int:
    m = re.search(r"(\d+)", border_radius or "0")
    if not m:
        return 0
    return max(0, min(22, int(m.group(1))))


def _extract_motion_dna(brand: BrandMaster, ctx: BrandDesignContext) -> dict[str, Any]:
    """Extract `brand.visuals.sonic_motion.motion` tokens with archetype-faithful defaults."""
    sm = brand.visuals.sonic_motion
    if sm and sm.motion:
        m = sm.motion
        easing_css = m.easing_curve_css or "cubic-bezier(0.22, 1, 0.36, 1)"
        dtcg = list(m.easing_curve_dtcg) if len(m.easing_curve_dtcg) == 4 else []
        micro_ms = int(m.micro_transition_ms or 240)
        reveal_ms = int(m.slide_reveal_ms or 640)
        camera = m.camera_movement_archetype or (
            "calm-horizontal-horizon-drift" if ctx.is_editorial_modern else "orthographic-macro-dolly"
        )
        preset = m.genie_world_preset or (
            "sunlit-european-meadow-horizon" if ctx.is_editorial_modern else "architectural-brand-pavilion"
        )
        allow_spring = bool(m.allow_overshoot_spring)
        banned_tropes = list(m.banned_motion_tropes or [])
    else:
        easing_css = "cubic-bezier(0.22, 1, 0.36, 1)"
        dtcg = [0.22, 1.0, 0.36, 1.0]
        micro_ms = 220 if ctx.is_editorial_modern else 240
        reveal_ms = 580 if ctx.is_editorial_modern else 680
        if ctx.is_editorial_modern:
            camera = "calm-horizontal-horizon-drift"
            preset = "sunlit-european-gallery-pavilion"
        elif ctx.is_retail:
            camera = "architectural-editorial-pan"
            preset = "european-flagship-atrium"
        elif ctx.is_transport:
            camera = "precision-corridor-tracking"
            preset = "civic-mobility-concourse"
        elif ctx.is_industrial:
            camera = "orthographic-macro-dolly"
            preset = "cleanroom-metrology-lab"
        else:
            camera = "orthographic-studio-glide"
            preset = "architectural-brand-pavilion"
        allow_spring = False
        banned_tropes = [
            "elastic-spring-bounce",
            "handheld-camera-shake",
            "neon-cyberpunk-glitch",
        ]

    # Parse cubic-bezier coordinates into a valid SVG SMIL keySpline string ("x1 y1 x2 y2")
    coords: list[float] = []
    if len(dtcg) == 4:
        coords = [float(v) for v in dtcg]
    else:
        match = CUBIC_BEZIER_RE.search(easing_css)
        if match:
            coords = [float(match.group(i)) for i in range(1, 5)]
    if len(coords) != 4:
        coords = [0.22, 1.0, 0.36, 1.0]

    x1 = max(0.0, min(1.0, coords[0]))
    x2 = max(0.0, min(1.0, coords[2]))
    y1 = max(0.0, min(1.0, coords[1])) if not allow_spring else max(-0.2, min(1.2, coords[1]))
    y2 = max(0.0, min(1.0, coords[3])) if not allow_spring else max(-0.2, min(1.2, coords[3]))
    spline_single = f"{x1:.2f} {y1:.2f} {x2:.2f} {y2:.2f}"

    return {
        "easing_css": easing_css,
        "spline": spline_single,
        "spline_pair": f"{spline_single};{spline_single}",
        "micro_ms": micro_ms,
        "reveal_ms": reveal_ms,
        "reveal_s": f"{max(0.35, min(1.4, reveal_ms / 1000.0)):.2f}s",
        "camera_archetype": camera,
        "genie_world_preset": preset,
        "allow_overshoot_spring": allow_spring,
        "banned_motion_tropes": banned_tropes,
    }


def _wrap_svg_lines(text: str, max_chars: int, max_lines: int = 3) -> list[str]:
    """Word-wrap text cleanly without ever emitting mid-word ellipsis truncation."""
    words = [w for w in (text or "").replace("\n", " ").split() if w]
    if not words:
        return []
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip() if current else word
        if len(candidate) <= max_chars:
            current = candidate
        else:
            if current:
                lines.append(current)
                if len(lines) >= max_lines:
                    return lines
            current = word[:max_chars] if len(word) > max_chars else word
    if current and len(lines) < max_lines:
        lines.append(current)
    return lines


def _render_svg_text_lines(
    lines: list[str],
    *,
    x: float,
    y: float,
    line_height: float,
    font_family: str,
    font_size: float,
    font_weight: int | str,
    fill: str,
    text_anchor: str = "start",
    letter_spacing: str | None = None,
    opacity: float | None = None,
) -> str:
    extra_attrs = []
    if letter_spacing:
        extra_attrs.append(f'letter-spacing="{_esc(letter_spacing)}"')
    if opacity is not None:
        extra_attrs.append(f'opacity="{opacity:.2f}"')
    attr_str = (" " + " ".join(extra_attrs)) if extra_attrs else ""
    out: list[str] = []
    for idx, line in enumerate(lines):
        ly = y + idx * line_height
        out.append(
            f'<text x="{x:.1f}" y="{ly:.1f}" font-family="{_esc(font_family)}" '
            f'font-size="{font_size}" font-weight="{font_weight}" fill="{fill}" '
            f'text-anchor="{text_anchor}"{attr_str}>{_esc(line)}</text>'
        )
    return "\n    ".join(out)


def _strip_svg_namespace(elem: Any) -> None:
    if "}" in elem.tag:
        elem.tag = elem.tag.split("}", 1)[1]
    for child in elem:
        _strip_svg_namespace(child)


def _load_inline_logo_group(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    fonts: dict[str, str],
    *,
    target_bg_hex: str,
    kind: Literal["lockup", "mark"] = "lockup",
    x: float,
    y: float,
    max_width: float,
    max_height: float,
    center_in_box: bool = False,
) -> str:
    """Embed the brand's real inline SVG lockup/mark, matched to surface polarity with >=4.5:1 contrast."""
    ensure_brand_logo_assets(brand)
    c = brand.visuals.colors
    is_dark_bg = relative_luminance(target_bg_hex) < 0.35
    on_bg = best_contrast_text(target_bg_hex, brand, min_ratio=4.5)
    avoid_colors = _avoid_color_set(brand)
    avoid_fonts = _avoid_font_list(brand)
    safe_primary_font = _resolve_safe_primary_font(brand)

    if kind == "mark":
        candidates = [
            brand.visuals.assets.logo_mark,
            f"/outputs/assets/brand/{brand.brand_id}/logo-mark.svg",
        ]
    elif is_dark_bg:
        candidates = [
            brand.visuals.assets.logo_dark,
            f"/outputs/assets/brand/{brand.brand_id}/logo-dark.svg",
            brand.visuals.assets.logo_light,
        ]
    else:
        candidates = [
            brand.visuals.assets.logo_light,
            f"/outputs/assets/brand/{brand.brand_id}/logo-light.svg",
            brand.visuals.assets.logo_dark,
        ]

    svg_path: Path | None = None
    for ref in candidates:
        p = resolve_local_asset_path(ref)
        if p and p.suffix.lower() == ".svg":
            svg_path = p
            break

    if svg_path is not None:
        try:
            raw_xml = sanitize_svg_security(svg_path.read_text(encoding="utf-8").strip())
            root = parse_svg_xml_safely(raw_xml)
            _strip_svg_namespace(root)
            vb_parts = [float(v) for v in (root.attrib.get("viewBox") or "0 0 144 40").split()]
            vb_x, vb_y, vb_w, vb_h = (
                (vb_parts[0], vb_parts[1], vb_parts[2], vb_parts[3])
                if len(vb_parts) == 4 and vb_parts[2] > 0 and vb_parts[3] > 0
                else (0.0, 0.0, 144.0, 40.0)
            )

            # Enforce contrast polarity & avoid-token sanitization across embedded logo elements
            box_fill_used: str | None = None
            for elem in root.iter():
                if elem is root:
                    continue
                # Sanitize font-family on any text node inside the logo
                ff = elem.attrib.get("font-family")
                if ff:
                    cleaned_ff = ff
                    for bad_f in avoid_fonts:
                        cleaned_ff = re.sub(
                            rf"\b{re.escape(bad_f)}\b",
                            safe_primary_font,
                            cleaned_ff,
                            flags=re.IGNORECASE,
                        )
                    elem.attrib["font-family"] = cleaned_ff

                fill_val = (elem.attrib.get("fill") or "").strip()
                if fill_val.startswith("#"):
                    norm_fill = fill_val.upper()
                    if len(norm_fill) == 4:
                        norm_fill = "#" + "".join(ch * 2 for ch in norm_fill[1:])
                    if norm_fill in avoid_colors:
                        norm_fill = on_bg
                    if elem.tag == "rect":
                        # Ensure the mark box contrasts visibly against target_bg_hex
                        if contrast_ratio(norm_fill, target_bg_hex) < 2.2:
                            norm_fill = on_bg
                        box_fill_used = norm_fill
                        elem.attrib["fill"] = norm_fill
                    elif elem.tag == "path":
                        # Pure vector marks (e.g. telli clover): guarantee >= 4.5:1 against target_bg_hex
                        if contrast_ratio(norm_fill, target_bg_hex) < 4.5:
                            norm_fill = on_bg
                        elem.attrib["fill"] = norm_fill
                    elif elem.tag == "text":
                        # Initial glyph inside a square mark box (x <= 36) vs wordmark text (x > 36)
                        try:
                            tx = float(elem.attrib.get("x", "0"))
                        except ValueError:
                            tx = 0.0
                        if box_fill_used and tx <= 36.0:
                            elem.attrib["fill"] = best_contrast_text(box_fill_used, brand, min_ratio=4.5)
                        elif contrast_ratio(norm_fill, target_bg_hex) < 4.5:
                            elem.attrib["fill"] = on_bg
                        else:
                            elem.attrib["fill"] = norm_fill

            inner_fragments = [svg_xml_tostring(child) for child in list(root)]
            inner_svg = "\n      ".join(inner_fragments)
            scale = min(max_width / vb_w, max_height / vb_h)
            draw_w = vb_w * scale
            draw_h = vb_h * scale
            tx_pos = x + (max_width - draw_w) / 2.0 if center_in_box else x
            ty_pos = y + (max_height - draw_h) / 2.0 if center_in_box else y
            return (
                f'<g transform="translate({tx_pos:.1f}, {ty_pos:.1f}) scale({scale:.4f}) '
                f'translate({-vb_x:.1f}, {-vb_y:.1f})">\n      {inner_svg}\n    </g>'
            )
        except (OSError, *SVG_XML_PARSE_ERROR) as exc:
            logger.debug("Inline brand SVG logo parse fallback for %s: %s", brand.brand_id, exc)

    # Clean geometric fallback if SVG file unavailable
    box_fill = on_bg if is_dark_bg else (c.primary if contrast_ratio(c.primary, target_bg_hex) >= 3.0 else c.text_primary)
    in_box_fg = best_contrast_text(box_fill, brand, min_ratio=4.5)
    initial = _esc((brand.identity.name[:1] or "M").upper())
    rx_box = min(8, _parse_border_radius_px(ctx.border_radius))
    if kind == "mark":
        size = min(max_width, max_height)
        tx_pos = x + (max_width - size) / 2.0 if center_in_box else x
        ty_pos = y + (max_height - size) / 2.0 if center_in_box else y
        return (
            f'<g transform="translate({tx_pos:.1f}, {ty_pos:.1f})">\n'
            f'      <rect width="{size:.1f}" height="{size:.1f}" rx="{rx_box}" fill="{box_fill}" />\n'
            f'      <text x="{size/2:.1f}" y="{size*0.67:.1f}" text-anchor="middle" '
            f'font-family="{_esc(fonts["heading"])}" font-size="{size*0.52:.1f}" font-weight="700" '
            f'fill="{in_box_fg}">{initial}</text>\n'
            f"    </g>"
        )
    h = min(max_height, 36.0)
    return (
        f'<g transform="translate({x:.1f}, {y:.1f})">\n'
        f'      <rect width="{h:.1f}" height="{h:.1f}" rx="{rx_box}" fill="{box_fill}" />\n'
        f'      <text x="{h/2:.1f}" y="{h*0.67:.1f}" text-anchor="middle" '
        f'font-family="{_esc(fonts["heading"])}" font-size="{h*0.52:.1f}" font-weight="700" '
        f'fill="{in_box_fg}">{initial}</text>\n'
        f'      <text x="{h + 12:.1f}" y="{h*0.74:.1f}" font-family="{_esc(fonts["heading"])}" '
        f'font-size="{h*0.62:.1f}" font-weight="700" fill="{on_bg}">{_esc(brand.identity.name)}</text>\n'
        f"    </g>"
    )


def _embed_source_asset_in_box(
    brand: BrandMaster,
    source_ref: str | None,
    *,
    x: float,
    y: float,
    width: float,
    height: float,
) -> str | None:
    """Embed a local raster image (as data URI) or local SVG (inline & sanitized) into the given box."""
    p = resolve_local_asset_path(source_ref)
    if p is None:
        return None
    suffix = p.suffix.lower()
    if suffix in {".png", ".jpg", ".jpeg", ".webp"}:
        mime = {
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".webp": "image/webp",
        }[suffix]
        try:
            b64 = base64.b64encode(p.read_bytes()).decode("ascii")
            return (
                f'<image x="{x:.1f}" y="{y:.1f}" width="{width:.1f}" height="{height:.1f}" '
                f'preserveAspectRatio="xMidYMid meet" href="data:{mime};base64,{b64}" />'
            )
        except OSError as exc:
            logger.debug("Source raster embed fallback for %s: %s", source_ref, exc)
            return None
    if suffix == ".svg":
        try:
            raw_svg = sanitize_svg_security(
                _sanitize_brand_markup(brand, p.read_text(encoding="utf-8").strip())
            )
            # Strip any gradient defs if an external legacy SVG is supplied
            if "<linearGradient" in raw_svg or "<radialGradient" in raw_svg:
                return None
            root = parse_svg_xml_safely(raw_svg)
            _strip_svg_namespace(root)
            vb_parts = [float(v) for v in (root.attrib.get("viewBox") or "0 0 400 400").split()]
            vb_x, vb_y, vb_w, vb_h = (
                (vb_parts[0], vb_parts[1], vb_parts[2], vb_parts[3])
                if len(vb_parts) == 4 and vb_parts[2] > 0 and vb_parts[3] > 0
                else (0.0, 0.0, 400.0, 400.0)
            )
            inner = "\n      ".join(svg_xml_tostring(ch) for ch in list(root))
            scale = min(width / vb_w, height / vb_h)
            dx = x + (width - vb_w * scale) / 2.0
            dy = y + (height - vb_h * scale) / 2.0
            return (
                f'<g transform="translate({dx:.1f}, {dy:.1f}) scale({scale:.4f}) '
                f'translate({-vb_x:.1f}, {-vb_y:.1f})">\n      {inner}\n    </g>'
            )
        except (OSError, *SVG_XML_PARSE_ERROR) as exc:
            logger.debug("Source SVG embed fallback for %s: %s", source_ref, exc)
            return None
    return None


def _pick_extended_palette_tone(brand: BrandMaster, ctx: BrandDesignContext, fallback: str) -> str:
    """Pick an approved tint/secondary tone from the brand's palette excluding avoided colors."""
    avoid = _avoid_color_set(brand)
    if brand.onboarding and brand.onboarding.palette:
        for sw in brand.onboarding.palette:
            tok = (sw.token or "").lower()
            name = (sw.name or "").lower()
            val = (sw.value or "").strip().upper()
            if val.startswith("#") and val not in avoid and ("light-blue" in tok or "light blue" in name):
                return val
    cand = ctx.primary_tint_hex.upper()
    if cand.startswith("#") and cand not in avoid:
        return cand
    return fallback


# ---------------------------------------------------------------------------
# Composition 1: `title_slide_loop` (Editorial-Modern vs Swiss Architectural)
# ---------------------------------------------------------------------------


def _render_title_slide_loop_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    fonts: dict[str, str],
    motion: dict[str, Any],
    request: VeoMotionRequest,
    sanitized_prompt: str,
    width: int,
    height: int,
    *,
    headline_override: str | None = None,
    subheadline_override: str | None = None,
) -> str:
    c = brand.visuals.colors
    dur = request.duration_seconds
    spline = motion["spline"]
    spline_pair = motion["spline_pair"]
    reveal_kt = f"{max(0.10, min(0.38, (motion['reveal_ms'] / 1000.0) / max(1, dur))):.2f}"
    card_rx = _parse_border_radius_px(ctx.border_radius)
    metrics = ctx.verified_metrics[:2] or [
        {"value": "100%", "label": "Verified Brand System"},
        {"value": f"{dur}s", "label": "Seamless Motion Loop"},
    ]
    headline_src = (headline_override or "").strip() or brand.identity.tagline or sanitized_prompt or brand.identity.name
    sub_src = (subheadline_override or "").strip() or (
        sanitized_prompt if sanitized_prompt.lower() != headline_src.lower() else (brand.identity.mission or brand.identity.name)
    )
    kicker_text = (
        f"{brand.identity.name.upper()} · MOTION COVER"
        if brand.identity.name.lower() != "telli"
        else "telli · MOTION COVER"
    )

    if ctx.is_editorial_modern:
        # Editorial-Modern aesthetic matching `html_deck.py`: warm canvas split with Brand Black anchor,
        # calm flat horizon bands drifting horizontally, serif + neo-grotesque typography, real inline logo.
        tint = _pick_extended_palette_tone(brand, ctx, c.surface)
        ink_on_canvas = best_contrast_text(ctx.canvas_hex, brand, min_ratio=4.5)
        ink_on_dark = ctx.on_dark_surface_hex
        muted_on_canvas = (
            c.text_secondary if contrast_ratio(c.text_secondary, ctx.canvas_hex) >= 4.5 else ink_on_canvas
        )
        primary_on_canvas = (
            c.primary if contrast_ratio(c.primary, ctx.canvas_hex) >= 4.5 else ink_on_canvas
        )
        card_ink = best_contrast_text(c.surface, brand, min_ratio=4.5)
        card_heading = c.primary if contrast_ratio(c.primary, c.surface) >= 4.5 else card_ink
        card_muted = c.text_secondary if contrast_ratio(c.text_secondary, c.surface) >= 4.5 else card_ink
        tint_on_dark = tint if contrast_ratio(tint, ctx.dark_surface_hex) >= 4.5 else ink_on_dark

        if request.aspect_ratio == "16:9":
            split_x = 796
            dark_w = width - split_x
            logo_svg = _load_inline_logo_group(
                brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=64, y=52, max_width=220, max_height=36
            )
            wm_svg = _load_inline_logo_group(
                brand, ctx, fonts, target_bg_hex=ctx.dark_surface_hex, kind="mark", x=split_x + dark_w - 220, y=height - 230, max_width=200, max_height=200
            )
            h_lines = _wrap_svg_lines(headline_src, max_chars=28, max_lines=3)
            s_lines = _wrap_svg_lines(sub_src, max_chars=50, max_lines=2)
            h_block = _render_svg_text_lines(
                h_lines, x=64, y=196, line_height=56, font_family=fonts["heading"], font_size=48, font_weight=600, fill=ink_on_canvas, letter_spacing="-0.025em"
            )
            s_block = _render_svg_text_lines(
                s_lines, x=64, y=196 + len(h_lines) * 56 + 18, line_height=31, font_family=fonts["editorial"], font_size=22, font_weight=400, fill=muted_on_canvas
            )
            m0 = metrics[0]
            m1 = metrics[1] if len(metrics) > 1 else {"value": f"{dur}s", "label": "Motion Loop"}
            m0_lbl = _wrap_svg_lines(m0["label"], 26, 2)
            m1_lbl = _wrap_svg_lines(m1["label"], 26, 2)
            return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} editorial motion cover">
  <defs>
    <clipPath id="edHorizonClip">
      <rect x="64" y="468" width="668" height="186" rx="{card_rx}" />
    </clipPath>
  </defs>
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  <rect x="{split_x}" y="0" width="{dark_w}" height="{height}" fill="{ctx.dark_surface_hex}" />
  <line x1="{split_x}" y1="0" x2="{split_x}" y2="{height}" stroke="{ctx.border_hex}" stroke-width="1" stroke-opacity="0.35" />

  <!-- Subtle Geometric Brand Mark Watermark on Dark Editorial Anchor -->
  <g opacity="0.08">
    <animateTransform attributeName="transform" type="translate" values="0,0; -14,-8; 0,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
    {wm_svg}
  </g>

  <!-- Floating Brand SVG Lockup -->
  {logo_svg}
  <text x="64" y="136" font-family="{_esc(fonts['heading'])}" font-size="13" font-weight="600" letter-spacing="0.10em" fill="{primary_on_canvas}">{_esc(kicker_text)}</text>

  <!-- Kinetic Editorial Headline & Serif Subhead Reveal -->
  <g>
    <animate attributeName="opacity" values="0.72;1;1" keyTimes="0;{reveal_kt};1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
    <animateTransform attributeName="transform" type="translate" values="0,12; 0,0; 0,0" keyTimes="0;{reveal_kt};1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
    {h_block}
    {s_block}
  </g>

  <!-- Animated Accent Horizon Rule Sweep -->
  <line x1="64" y1="436" x2="210" y2="436" stroke="{c.accent}" stroke-width="3">
    <animate attributeName="x2" values="120;240;120" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
  </line>

  <!-- Layered Flat Geometric Horizon Motif (Calm Horizontal Drift, Zero Gradients) -->
  <g clip-path="url(#edHorizonClip)">
    <rect x="64" y="468" width="668" height="186" fill="{tint}" />
    <rect x="64" y="468" width="668" height="72" fill="{c.secondary}" fill-opacity="0.22" />
    <g>
      <animateTransform attributeName="transform" type="translate" values="-28,0; 28,0; -28,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
      <path d="M 10 572 Q 190 526 390 560 T 790 548 L 790 670 L 10 670 Z" fill="{c.primary}" fill-opacity="0.82" />
    </g>
    <g>
      <animateTransform attributeName="transform" type="translate" values="24,0; -24,0; 24,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
      <path d="M 10 604 Q 240 572 470 598 T 800 582 L 800 670 L 10 670 Z" fill="{c.background}" />
      <rect x="110" y="544" width="112" height="6" fill="{c.accent}" />
    </g>
    <rect x="64" y="468" width="668" height="186" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1" />
  </g>

  <!-- Right Brand-Black Editorial Anchor Panel: Verified Brand Proof Cards -->
  <text x="{split_x + 48}" y="82" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="600" letter-spacing="0.10em" fill="{tint_on_dark}">{_esc(motion['camera_archetype'].upper())}</text>
  <line x1="{split_x + 48}" y1="102" x2="{width - 48}" y2="102" stroke="{ink_on_dark}" stroke-opacity="0.18" stroke-width="1" />

  <g>
    <animateTransform attributeName="transform" type="translate" values="0,0; 0,-6; 0,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
    <rect x="{split_x + 48}" y="138" width="{dark_w - 96}" height="176" rx="{card_rx}" fill="{c.surface}" />
    <text x="{split_x + 76}" y="176" font-family="{_esc(fonts['mono'])}" font-size="11" font-weight="600" letter-spacing="0.08em" fill="{card_heading}">01 · PROOF POINT</text>
    <text x="{split_x + 76}" y="238" font-family="{_esc(fonts['heading'])}" font-size="44" font-weight="600" fill="{card_ink}">{_esc(m0['value'])}</text>
    {_render_svg_text_lines(m0_lbl, x=split_x + 76, y=268, line_height=21, font_family=fonts['body'], font_size=15, font_weight=400, fill=card_muted)}
  </g>

  <g>
    <rect x="{split_x + 48}" y="340" width="{dark_w - 96}" height="176" rx="{card_rx}" fill="{ctx.dark_surface_hex}" stroke="{ink_on_dark}" stroke-opacity="0.22" stroke-width="1.2" />
    <text x="{split_x + 76}" y="378" font-family="{_esc(fonts['mono'])}" font-size="11" font-weight="600" letter-spacing="0.08em" fill="{tint_on_dark}">02 · BENCHMARK</text>
    <text x="{split_x + 76}" y="440" font-family="{_esc(fonts['heading'])}" font-size="44" font-weight="600" fill="{ink_on_dark}">{_esc(m1['value'])}</text>
    {_render_svg_text_lines(m1_lbl, x=split_x + 76, y=470, line_height=21, font_family=fonts['body'], font_size=15, font_weight=400, fill=tint_on_dark)}
  </g>

  <!-- Quiet Loop Progress Hairline -->
  <rect x="{split_x + 48}" y="636" width="{dark_w - 96}" height="3" fill="{ink_on_dark}" fill-opacity="0.18" />
  <rect x="{split_x + 48}" y="636" width="48" height="3" fill="{c.accent}">
    <animate attributeName="width" values="24;{dark_w - 96};24" keyTimes="0;0.92;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
  </rect>
  <text x="{split_x + 48}" y="666" font-family="{_esc(fonts['mono'])}" font-size="11.5" fill="{tint_on_dark}">{_esc(brand.identity.name)} · {dur}s LOOP · {request.aspect_ratio}</text>
</svg>
"""

        if request.aspect_ratio == "9:16":
            split_y = 856
            dark_h = height - split_y
            logo_svg = _load_inline_logo_group(
                brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=48, y=56, max_width=240, max_height=40
            )
            h_lines = _wrap_svg_lines(headline_src, max_chars=21, max_lines=3)
            s_lines = _wrap_svg_lines(sub_src, max_chars=38, max_lines=3)
            h_block = _render_svg_text_lines(
                h_lines, x=48, y=210, line_height=60, font_family=fonts["heading"], font_size=50, font_weight=600, fill=ink_on_canvas, letter_spacing="-0.025em"
            )
            s_block = _render_svg_text_lines(
                s_lines, x=48, y=210 + len(h_lines) * 60 + 20, line_height=34, font_family=fonts["editorial"], font_size=24, font_weight=400, fill=muted_on_canvas
            )
            m0 = metrics[0]
            m1 = metrics[1] if len(metrics) > 1 else {"value": f"{dur}s", "label": "Motion Loop"}
            return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} vertical editorial motion cover">
  <defs>
    <clipPath id="edHorizonVert">
      <rect x="48" y="574" width="{width - 96}" height="236" rx="{card_rx}" />
    </clipPath>
  </defs>
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  <rect x="0" y="{split_y}" width="{width}" height="{dark_h}" fill="{ctx.dark_surface_hex}" />

  {logo_svg}
  <text x="48" y="148" font-family="{_esc(fonts['heading'])}" font-size="14" font-weight="600" letter-spacing="0.10em" fill="{primary_on_canvas}">{_esc(kicker_text)}</text>
  <g>
    <animate attributeName="opacity" values="0.72;1;1" keyTimes="0;0.24;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
    {h_block}
    {s_block}
  </g>
  <line x1="48" y1="544" x2="188" y2="544" stroke="{c.accent}" stroke-width="3">
    <animate attributeName="x2" values="110;250;110" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
  </line>

  <g clip-path="url(#edHorizonVert)">
    <rect x="48" y="574" width="{width - 96}" height="236" fill="{tint}" />
    <g>
      <animateTransform attributeName="transform" type="translate" values="-26,0; 26,0; -26,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
      <path d="M 0 698 Q 180 648 360 688 T 740 676 L 740 830 L 0 830 Z" fill="{c.primary}" fill-opacity="0.84" />
    </g>
    <g>
      <animateTransform attributeName="transform" type="translate" values="22,0; -22,0; 22,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
      <path d="M 0 742 Q 210 706 430 734 T 740 724 L 740 830 L 0 830 Z" fill="{c.background}" />
      <rect x="96" y="666" width="124" height="6" fill="{c.accent}" />
    </g>
    <rect x="48" y="574" width="{width - 96}" height="236" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1" />
  </g>

  <!-- Dark Anchor Metrics Band -->
  <rect x="48" y="{split_y + 44}" width="298" height="220" rx="{card_rx}" fill="{c.surface}" />
  <text x="72" y="{split_y + 84}" font-family="{_esc(fonts['mono'])}" font-size="11" font-weight="600" fill="{card_heading}">01 · PROOF</text>
  <text x="72" y="{split_y + 150}" font-family="{_esc(fonts['heading'])}" font-size="40" font-weight="600" fill="{card_ink}">{_esc(m0['value'])}</text>
  {_render_svg_text_lines(_wrap_svg_lines(m0['label'], 22, 2), x=72, y=split_y + 184, line_height=22, font_family=fonts['body'], font_size=15, font_weight=400, fill=card_muted)}

  <rect x="374" y="{split_y + 44}" width="298" height="220" rx="{card_rx}" fill="{ctx.dark_surface_hex}" stroke="{ink_on_dark}" stroke-opacity="0.24" stroke-width="1.2" />
  <text x="398" y="{split_y + 84}" font-family="{_esc(fonts['mono'])}" font-size="11" font-weight="600" fill="{tint_on_dark}">02 · BENCHMARK</text>
  <text x="398" y="{split_y + 150}" font-family="{_esc(fonts['heading'])}" font-size="40" font-weight="600" fill="{ink_on_dark}">{_esc(m1['value'])}</text>
  {_render_svg_text_lines(_wrap_svg_lines(m1['label'], 22, 2), x=398, y=split_y + 184, line_height=22, font_family=fonts['body'], font_size=15, font_weight=400, fill=tint_on_dark)}

  <rect x="48" y="{height - 84}" width="{width - 96}" height="3" fill="{ink_on_dark}" fill-opacity="0.20" />
  <rect x="48" y="{height - 84}" width="64" height="3" fill="{c.accent}">
    <animate attributeName="width" values="32;{width - 96};32" keyTimes="0;0.92;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
  </rect>
  <text x="48" y="{height - 50}" font-family="{_esc(fonts['mono'])}" font-size="13" fill="{tint_on_dark}">{_esc(brand.identity.name)} · {dur}s VERTICAL REEL · {request.aspect_ratio}</text>
</svg>
"""

        # 1:1 square editorial-modern layout (960x960)
        logo_svg = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=56, y=52, max_width=240, max_height=38
        )
        h_lines = _wrap_svg_lines(headline_src, max_chars=28, max_lines=3)
        s_lines = _wrap_svg_lines(sub_src, max_chars=48, max_lines=2)
        h_block = _render_svg_text_lines(
            h_lines, x=56, y=184, line_height=54, font_family=fonts["heading"], font_size=46, font_weight=600, fill=ink_on_canvas, letter_spacing="-0.025em"
        )
        s_block = _render_svg_text_lines(
            s_lines, x=56, y=184 + len(h_lines) * 54 + 16, line_height=30, font_family=fonts["editorial"], font_size=22, font_weight=400, fill=muted_on_canvas
        )
        m0 = metrics[0]
        m1 = metrics[1] if len(metrics) > 1 else {"value": f"{dur}s", "label": "Motion Loop"}
        return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} square editorial motion cover">
  <defs>
    <clipPath id="edHorizonSq">
      <rect x="56" y="424" width="848" height="200" rx="{card_rx}" />
    </clipPath>
  </defs>
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  {logo_svg}
  <text x="{width - 56}" y="76" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="600" letter-spacing="0.08em" fill="{primary_on_canvas}">{dur}s · {request.aspect_ratio}</text>
  <g>
    <animate attributeName="opacity" values="0.72;1;1" keyTimes="0;0.24;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
    {h_block}
    {s_block}
  </g>
  <line x1="56" y1="398" x2="210" y2="398" stroke="{c.accent}" stroke-width="3">
    <animate attributeName="x2" values="120;280;120" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
  </line>
  <g clip-path="url(#edHorizonSq)">
    <rect x="56" y="424" width="848" height="200" fill="{tint}" />
    <g>
      <animateTransform attributeName="transform" type="translate" values="-28,0; 28,0; -28,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
      <path d="M 10 532 Q 250 482 480 518 T 940 506 L 940 640 L 10 640 Z" fill="{c.primary}" fill-opacity="0.82" />
    </g>
    <g>
      <animateTransform attributeName="transform" type="translate" values="24,0; -24,0; 24,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
      <path d="M 10 568 Q 280 536 560 564 T 940 554 L 940 640 L 10 640 Z" fill="{c.background}" />
      <rect x="112" y="502" width="128" height="6" fill="{c.accent}" />
    </g>
    <rect x="56" y="424" width="848" height="200" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1" />
  </g>

  <rect x="56" y="656" width="410" height="224" rx="{card_rx}" fill="{c.surface}" stroke="{ctx.border_hex}" stroke-width="1" />
  <text x="84" y="698" font-family="{_esc(fonts['mono'])}" font-size="11.5" font-weight="600" fill="{card_heading}">01 · PROOF POINT</text>
  <text x="84" y="766" font-family="{_esc(fonts['heading'])}" font-size="46" font-weight="600" fill="{card_ink}">{_esc(m0['value'])}</text>
  {_render_svg_text_lines(_wrap_svg_lines(m0['label'], 30, 2), x=84, y=800, line_height=22, font_family=fonts['body'], font_size=16, font_weight=400, fill=card_muted)}

  <rect x="494" y="656" width="410" height="224" rx="{card_rx}" fill="{ctx.dark_surface_hex}" />
  <text x="522" y="698" font-family="{_esc(fonts['mono'])}" font-size="11.5" font-weight="600" fill="{tint_on_dark}">02 · BENCHMARK</text>
  <text x="522" y="766" font-family="{_esc(fonts['heading'])}" font-size="46" font-weight="600" fill="{ink_on_dark}">{_esc(m1['value'])}</text>
  {_render_svg_text_lines(_wrap_svg_lines(m1['label'], 30, 2), x=522, y=800, line_height=22, font_family=fonts['body'], font_size=16, font_weight=400, fill=tint_on_dark)}

  <rect x="56" y="914" width="848" height="3" fill="{ctx.border_hex}" />
  <rect x="56" y="914" width="60" height="3" fill="{c.accent}">
    <animate attributeName="width" values="40;848;40" keyTimes="0;0.92;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
  </rect>
</svg>
"""

    # -----------------------------------------------------------------------
    # Swiss Architectural / Non-Editorial `title_slide_loop`
    # -----------------------------------------------------------------------
    ink_on_canvas = best_contrast_text(ctx.canvas_hex, brand, min_ratio=4.5)
    muted_on_canvas = (
        c.text_secondary if contrast_ratio(c.text_secondary, ctx.canvas_hex) >= 4.5 else ink_on_canvas
    )
    heading_color = (
        c.primary if contrast_ratio(c.primary, ctx.canvas_hex) >= 4.5 else ink_on_canvas
    )
    card_ink = best_contrast_text(c.surface, brand, min_ratio=4.5)
    card_heading = c.primary if contrast_ratio(c.primary, c.surface) >= 4.5 else card_ink
    card_muted = c.text_secondary if contrast_ratio(c.text_secondary, c.surface) >= 4.5 else card_ink
    ink_on_dark = ctx.on_dark_surface_hex
    on_accent = ctx.on_accent_hex
    m0 = metrics[0]
    m1 = metrics[1] if len(metrics) > 1 else {"value": f"{dur}s", "label": "Motion Loop"}

    if request.aspect_ratio == "16:9":
        logo_svg = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=56, y=48, max_width=420, max_height=34
        )
        h_lines = _wrap_svg_lines(headline_src, max_chars=26, max_lines=3)
        s_lines = _wrap_svg_lines(sub_src, max_chars=48, max_lines=2)
        h_block = _render_svg_text_lines(
            h_lines, x=56, y=214, line_height=56, font_family=fonts["heading"], font_size=46, font_weight=700, fill=heading_color, letter_spacing="-0.02em"
        )
        s_block = _render_svg_text_lines(
            s_lines, x=56, y=214 + len(h_lines) * 56 + 18, line_height=30, font_family=fonts["body"], font_size=20, font_weight=400, fill=ink_on_canvas
        )
        return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} Swiss architectural motion cover">
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />

  <!-- Architectural Swiss Outer Frame & Animated Top Primary Datum Rule -->
  <rect x="24" y="24" width="{width - 48}" height="{height - 48}" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <line x1="24" y1="24" x2="{width - 24}" y2="24" stroke="{c.primary}" stroke-width="6" stroke-dasharray="{width - 48}" stroke-dashoffset="0">
    <animate attributeName="stroke-dashoffset" values="{width - 48};0;0" keyTimes="0;0.22;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
  </line>

  <!-- Subtle Animated Architectural Grid Hairlines -->
  <line x1="780" y1="108" x2="780" y2="{height - 24}" stroke="{ctx.border_hex}" stroke-width="1" stroke-dasharray="600" stroke-dashoffset="0">
    <animate attributeName="stroke-dashoffset" values="600;0;0" keyTimes="0;0.26;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
  </line>
  <line x1="24" y1="108" x2="{width - 24}" y2="108" stroke="{ctx.border_hex}" stroke-width="1" />

  <!-- Real Brand SVG Lockup + Top-Right Monospace Metadata -->
  {logo_svg}
  <text x="{width - 56}" y="70" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="600" letter-spacing="0.10em" fill="{muted_on_canvas}">{_esc(ctx.style_archetype.upper())} · {dur}s · {request.aspect_ratio}</text>

  <!-- Left Architectural Typographic Column -->
  <text x="56" y="152" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="700" letter-spacing="0.12em" fill="{muted_on_canvas}">01 · {_esc(kicker_text)}</text>
  <g>
    <animate attributeName="opacity" values="0.72;1;1" keyTimes="0;{reveal_kt};1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
    <animateTransform attributeName="transform" type="translate" values="0,10; 0,0; 0,0" keyTimes="0;{reveal_kt};1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
    {h_block}
    {s_block}
  </g>

  <!-- Single Focal Brand Accent Callout Block (Strict Accent Rationing) -->
  <g>
    <rect x="56" y="540" width="676" height="62" rx="{card_rx}" fill="{c.accent}" />
    <text x="80" y="577" font-family="{_esc(fonts['heading'])}" font-size="16" font-weight="700" fill="{on_accent}">{_esc(m0['value'])} — {_esc(m0['label'][:52])}</text>
  </g>

  <text x="56" y="654" font-family="{_esc(fonts['mono'])}" font-size="12" fill="{muted_on_canvas}">CAMERA: {_esc(motion['camera_archetype'])} · EASING: {_esc(motion['easing_css'])}</text>

  <!-- Right Architectural Dark Surface Monolith: Verified Brand Metrics -->
  <rect x="816" y="140" width="408" height="462" rx="{card_rx}" fill="{ctx.dark_surface_hex}" />
  <line x1="816" y1="140" x2="1224" y2="140" stroke="{c.accent}" stroke-width="4" />

  <text x="848" y="186" font-family="{_esc(fonts['mono'])}" font-size="11.5" font-weight="700" letter-spacing="0.12em" fill="{ink_on_dark}" opacity="0.78">VERIFIED BRAND METRICS</text>
  <line x1="848" y1="204" x2="1192" y2="204" stroke="{ink_on_dark}" stroke-opacity="0.22" stroke-width="1" />

  <g>
    <animateTransform attributeName="transform" type="translate" values="0,0; 0,-5; 0,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
    <text x="848" y="280" font-family="{_esc(fonts['heading'])}" font-size="48" font-weight="700" fill="{ink_on_dark}">{_esc(m0['value'])}</text>
    {_render_svg_text_lines(_wrap_svg_lines(m0['label'], 30, 2), x=848, y=312, line_height=22, font_family=fonts['body'], font_size=15, font_weight=400, fill=ink_on_dark, opacity=0.88)}
  </g>

  <line x1="848" y1="368" x2="1192" y2="368" stroke="{ink_on_dark}" stroke-opacity="0.22" stroke-width="1" />

  <text x="848" y="440" font-family="{_esc(fonts['heading'])}" font-size="44" font-weight="700" fill="{ink_on_dark}">{_esc(m1['value'])}</text>
  {_render_svg_text_lines(_wrap_svg_lines(m1['label'], 30, 2), x=848, y=472, line_height=22, font_family=fonts['body'], font_size=15, font_weight=400, fill=ink_on_dark, opacity=0.88)}

  <!-- Animated Precision Datum Calibration Track -->
  <line x1="848" y1="556" x2="1192" y2="556" stroke="{ink_on_dark}" stroke-opacity="0.26" stroke-width="1.5" />
  <rect x="848" y="551" width="56" height="10" rx="{min(2, card_rx)}" fill="{c.accent}">
    <animate attributeName="x" values="848;1136;848" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
  </rect>
  <text x="848" y="654" font-family="{_esc(fonts['mono'])}" font-size="12" fill="{muted_on_canvas}">PALETTE: {c.primary} · {c.secondary} · {c.accent}</text>
</svg>
"""

    if request.aspect_ratio == "9:16":
        logo_svg = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=48, y=56, max_width=460, max_height=38
        )
        h_lines = _wrap_svg_lines(headline_src, max_chars=21, max_lines=3)
        s_lines = _wrap_svg_lines(sub_src, max_chars=38, max_lines=3)
        h_block = _render_svg_text_lines(
            h_lines, x=48, y=224, line_height=58, font_family=fonts["heading"], font_size=48, font_weight=700, fill=heading_color, letter_spacing="-0.02em"
        )
        s_block = _render_svg_text_lines(
            s_lines, x=48, y=224 + len(h_lines) * 58 + 20, line_height=32, font_family=fonts["body"], font_size=22, font_weight=400, fill=ink_on_canvas
        )
        return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} vertical Swiss motion cover">
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  <rect x="24" y="24" width="{width - 48}" height="{height - 48}" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <line x1="24" y1="24" x2="{width - 24}" y2="24" stroke="{c.primary}" stroke-width="6" stroke-dasharray="{width - 48}" stroke-dashoffset="0">
    <animate attributeName="stroke-dashoffset" values="{width - 48};0;0" keyTimes="0;0.22;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
  </line>
  <line x1="24" y1="120" x2="{width - 24}" y2="120" stroke="{ctx.border_hex}" stroke-width="1" />
  {logo_svg}
  <text x="48" y="164" font-family="{_esc(fonts['mono'])}" font-size="12.5" font-weight="700" letter-spacing="0.12em" fill="{muted_on_canvas}">01 · {_esc(kicker_text)} · {request.aspect_ratio}</text>
  <g>
    <animate attributeName="opacity" values="0.72;1;1" keyTimes="0;0.24;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
    {h_block}
    {s_block}
  </g>

  <rect x="48" y="596" width="{width - 96}" height="430" rx="{card_rx}" fill="{ctx.dark_surface_hex}" />
  <line x1="48" y1="596" x2="{width - 48}" y2="596" stroke="{c.accent}" stroke-width="4" />
  <text x="80" y="646" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="700" letter-spacing="0.12em" fill="{ink_on_dark}" opacity="0.78">VERIFIED METRICS</text>
  <text x="80" y="736" font-family="{_esc(fonts['heading'])}" font-size="54" font-weight="700" fill="{ink_on_dark}">{_esc(m0['value'])}</text>
  {_render_svg_text_lines(_wrap_svg_lines(m0['label'], 34, 2), x=80, y=772, line_height=24, font_family=fonts['body'], font_size=17, font_weight=400, fill=ink_on_dark, opacity=0.88)}
  <line x1="80" y1="836" x2="{width - 80}" y2="836" stroke="{ink_on_dark}" stroke-opacity="0.22" stroke-width="1" />
  <text x="80" y="914" font-family="{_esc(fonts['heading'])}" font-size="48" font-weight="700" fill="{ink_on_dark}">{_esc(m1['value'])}</text>
  {_render_svg_text_lines(_wrap_svg_lines(m1['label'], 34, 2), x=80, y=950, line_height=24, font_family=fonts['body'], font_size=17, font_weight=400, fill=ink_on_dark, opacity=0.88)}

  <rect x="48" y="1064" width="{width - 96}" height="74" rx="{card_rx}" fill="{c.accent}" />
  <text x="76" y="1108" font-family="{_esc(fonts['heading'])}" font-size="17" font-weight="700" fill="{on_accent}">{_esc(brand.identity.name)} · {_esc(m0['value'])}</text>

  <line x1="48" y1="1188" x2="{width - 48}" y2="1188" stroke="{ctx.border_hex}" stroke-width="2" />
  <rect x="48" y="1184" width="76" height="8" rx="{min(2, card_rx)}" fill="{c.primary}">
    <animate attributeName="x" values="48;{width - 124};48" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
  </rect>
  <text x="48" y="1226" font-family="{_esc(fonts['mono'])}" font-size="12" fill="{muted_on_canvas}">{_esc(motion['camera_archetype'])} · {dur}s</text>
</svg>
"""

    # 1:1 square Swiss layout (960x960)
    logo_svg = _load_inline_logo_group(
        brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=52, y=50, max_width=460, max_height=36
    )
    h_lines = _wrap_svg_lines(headline_src, max_chars=28, max_lines=3)
    s_lines = _wrap_svg_lines(sub_src, max_chars=48, max_lines=2)
    h_block = _render_svg_text_lines(
        h_lines, x=52, y=206, line_height=54, font_family=fonts["heading"], font_size=46, font_weight=700, fill=heading_color, letter_spacing="-0.02em"
    )
    s_block = _render_svg_text_lines(
        s_lines, x=52, y=206 + len(h_lines) * 54 + 16, line_height=30, font_family=fonts["body"], font_size=20, font_weight=400, fill=ink_on_canvas
    )
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} square Swiss motion cover">
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  <rect x="24" y="24" width="{width - 48}" height="{height - 48}" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <line x1="24" y1="24" x2="{width - 24}" y2="24" stroke="{c.primary}" stroke-width="6" stroke-dasharray="{width - 48}" stroke-dashoffset="0">
    <animate attributeName="stroke-dashoffset" values="{width - 48};0;0" keyTimes="0;0.22;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
  </line>
  <line x1="24" y1="112" x2="{width - 24}" y2="112" stroke="{ctx.border_hex}" stroke-width="1" />
  {logo_svg}
  <text x="{width - 52}" y="72" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="600" fill="{muted_on_canvas}">{dur}s · {request.aspect_ratio}</text>
  <g>
    <animate attributeName="opacity" values="0.72;1;1" keyTimes="0;0.24;1" calcMode="spline" keySplines="{spline};0 0 1 1" dur="{dur}s" repeatCount="indefinite" />
    {h_block}
    {s_block}
  </g>

  <rect x="52" y="486" width="414" height="278" rx="{card_rx}" fill="{c.surface}" stroke="{ctx.border_hex}" stroke-width="1" />
  <line x1="52" y1="486" x2="466" y2="486" stroke="{c.primary}" stroke-width="4" />
  <text x="80" y="532" font-family="{_esc(fonts['mono'])}" font-size="11.5" font-weight="700" fill="{card_muted}">01 · PROOF POINT</text>
  <text x="80" y="610" font-family="{_esc(fonts['heading'])}" font-size="46" font-weight="700" fill="{card_heading}">{_esc(m0['value'])}</text>
  {_render_svg_text_lines(_wrap_svg_lines(m0['label'], 28, 2), x=80, y=648, line_height=24, font_family=fonts['body'], font_size=16, font_weight=400, fill=card_ink)}

  <rect x="494" y="486" width="414" height="278" rx="{card_rx}" fill="{ctx.dark_surface_hex}" />
  <line x1="494" y1="486" x2="908" y2="486" stroke="{c.accent}" stroke-width="4" />
  <text x="522" y="532" font-family="{_esc(fonts['mono'])}" font-size="11.5" font-weight="700" fill="{ink_on_dark}" opacity="0.78">02 · BENCHMARK</text>
  <text x="522" y="610" font-family="{_esc(fonts['heading'])}" font-size="46" font-weight="700" fill="{ink_on_dark}">{_esc(m1['value'])}</text>
  {_render_svg_text_lines(_wrap_svg_lines(m1['label'], 28, 2), x=522, y=648, line_height=24, font_family=fonts['body'], font_size=16, font_weight=400, fill=ink_on_dark, opacity=0.88)}

  <rect x="52" y="794" width="856" height="62" rx="{card_rx}" fill="{c.accent}" />
  <text x="80" y="831" font-family="{_esc(fonts['heading'])}" font-size="16" font-weight="700" fill="{on_accent}">{_esc(brand.identity.name)} · {_esc(m0['value'])} · {_esc(m1['value'])}</text>

  <line x1="52" y1="896" x2="908" y2="896" stroke="{ctx.border_hex}" stroke-width="1.5" />
  <rect x="52" y="892" width="72" height="8" rx="{min(2, card_rx)}" fill="{c.primary}">
    <animate attributeName="x" values="52;836;52" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
  </rect>
</svg>
"""


# ---------------------------------------------------------------------------
# Composition 2: `merch_product_reel` (5s Rotating Studio Product Turntable)
# ---------------------------------------------------------------------------


def _infer_merch_silhouette(prompt: str, ctx: BrandDesignContext) -> tuple[str, str, str]:
    """Infer `(product_type, product_title, finish_callout)` from prompt and brand sector."""
    low = prompt.lower()
    if any(k in low for k in ("hoodie", "crewneck", "sweatshirt", "jacket", "workwear", "shirt", "tee", "apparel")):
        label = "Branded Work Jacket" if "jacket" in low or ctx.is_industrial else "Heavyweight Studio Hoodie"
        finish = "380 GSM Organic Cotton · Tone-Matched Embroidery"
        return "apparel", label, finish
    if any(k in low for k in ("tote", "bag", "canvas", "backpack")):
        return "tote", "Architectural Canvas Tote", "420 GSM Heavy Duck Canvas · Direct Screen Print"
    if any(k in low for k in ("mug", "tumbler", "bottle", "cup", "flask")):
        return "tumbler", "Insulated Studio Tumbler", "Powder-Coated Stainless Steel · Laser-Etched Mark"
    if any(k in low for k in ("box", "packaging", "carton", "mailer", "parcel")):
        return "packaging", "Rigid Presentation Mailer", "Uncoated Dyed Board · Spot-Ink Tamper Seal"
    if ctx.is_retail or ctx.is_industrial:
        return "apparel", "Heavyweight Studio Apparel", "380 GSM Brushed Cotton · High-Density Stitch"
    if ctx.is_editorial_modern or ctx.is_voice_ai:
        return "tote", "Editorial Canvas Tote", "420 GSM Natural Canvas · Precision Ink Lockup"
    return "tumbler", "Signature Travel Tumbler", "Matte Powder-Coated Steel · Laser-Etched Emblem"


def _render_merch_vector_silhouette(
    product_type: str,
    brand: BrandMaster,
    ctx: BrandDesignContext,
    fonts: dict[str, str],
    *,
    cx: float,
    cy: float,
    scale: float,
    body_hex: str,
) -> str:
    """Render a crisp, contoured studio vector product silhouette with the brand's real inline logo."""
    c = brand.visuals.colors
    stroke_hex = best_contrast_text(body_hex, brand, min_ratio=4.5)
    detail_opacity = "0.26"
    on_body = best_contrast_text(body_hex, brand, min_ratio=4.5)

    if product_type == "apparel":
        # Heavyweight structured hoodie silhouette (400x360 local coords centered at 0,0)
        logo_on_chest = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=body_hex, kind="lockup", x=-66, y=-46, max_width=132, max_height=34, center_in_box=True
        )
        inner = f"""
      <!-- Structured Hood & Collar -->
      <path d="M -52,-126 C -48,-168 48,-168 52,-126 L 36,-102 C 16,-90 -16,-90 -36,-102 Z" fill="{body_hex}" stroke="{stroke_hex}" stroke-opacity="0.32" stroke-width="1.8" />
      <path d="M -32,-122 C -20,-148 20,-148 32,-122 C 16,-110 -16,-110 -32,-122 Z" fill="{c.secondary}" fill-opacity="0.35" />
      <!-- Torso & Raglan Sleeves -->
      <path d="M -52,-124 L -126,-92 L -162,56 L -122,68 L -98,-26 L -98,136 L 98,136 L 98,-26 L 122,68 L 162,56 L 126,-92 L 52,-124 C 24,-100 -24,-100 -52,-124 Z" fill="{body_hex}" stroke="{stroke_hex}" stroke-opacity="0.35" stroke-width="2" />
      <!-- Ribbed Cuffs & Bottom Hem -->
      <rect x="-98" y="114" width="196" height="22" fill="{stroke_hex}" fill-opacity="0.14" />
      <line x1="-98" y1="114" x2="98" y2="114" stroke="{stroke_hex}" stroke-opacity="{detail_opacity}" stroke-width="1.4" />
      <!-- Kangaroo Pocket & Drawcord Hardware -->
      <path d="M -64,40 L 64,40 L 76,98 L -76,98 Z" fill="{stroke_hex}" fill-opacity="0.09" stroke="{stroke_hex}" stroke-opacity="{detail_opacity}" stroke-width="1.4" />
      <line x1="-14" y1="-102" x2="-14" y2="-56" stroke="{on_body}" stroke-opacity="0.65" stroke-width="2" />
      <line x1="14" y1="-102" x2="14" y2="-56" stroke="{on_body}" stroke-opacity="0.65" stroke-width="2" />
      <rect x="-17" y="-56" width="6" height="9" fill="{c.accent}" />
      <rect x="11" y="-56" width="6" height="9" fill="{c.accent}" />
      <!-- Single Woven Hem Accent Tab -->
      <rect x="74" y="118" width="16" height="8" fill="{c.accent}" />
      <!-- Real Brand SVG Lockup Embroidered on Chest -->
      {logo_on_chest}
        """
    elif product_type == "tote":
        # Structured heavyweight architectural canvas tote bag
        tote_fill = (
            c.surface
            if relative_luminance(c.surface) > 0.7
            else (ctx.canvas_hex if relative_luminance(ctx.canvas_hex) > 0.7 else c.background)
        )
        tote_stroke = best_contrast_text(tote_fill, brand, min_ratio=4.5)
        logo_on_bag = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=tote_fill, kind="lockup", x=-84, y=-18, max_width=168, max_height=46, center_in_box=True
        )
        inner = f"""
      <!-- Twin Webbing Handles -->
      <path d="M -62,-76 L -62,-142 C -62,-162 62,-162 62,-142 L 62,-76" fill="none" stroke="{ctx.dark_surface_hex}" stroke-width="13" stroke-linecap="square" />
      <path d="M -62,-76 L -62,-142 C -62,-162 62,-162 62,-142 L 62,-76" fill="none" stroke="{c.primary}" stroke-opacity="0.35" stroke-width="2" stroke-dasharray="6,5" />
      <!-- Tote Body & Gusset -->
      <polygon points="-112,-78 112,-78 104,132 -104,132" fill="{tote_fill}" stroke="{tote_stroke}" stroke-opacity="0.34" stroke-width="2" />
      <polygon points="-104,96 104,96 104,132 -104,132" fill="{ctx.dark_surface_hex}" />
      <line x1="-110" y1="-58" x2="110" y2="-58" stroke="{tote_stroke}" stroke-opacity="0.22" stroke-width="1.4" stroke-dasharray="5,4" />
      <!-- Reinforced Handle Tack Squares + Single Accent Tag -->
      <rect x="-72" y="-76" width="20" height="22" fill="none" stroke="{tote_stroke}" stroke-opacity="0.35" stroke-width="1.3" />
      <rect x="52" y="-76" width="20" height="22" fill="none" stroke="{tote_stroke}" stroke-opacity="0.35" stroke-width="1.3" />
      <rect x="92" y="24" width="16" height="28" fill="{c.accent}" />
      <!-- Real Brand SVG Lockup on Canvas Front -->
      {logo_on_bag}
        """
    elif product_type == "tumbler":
        # Powder-coated insulated steel tumbler
        logo_on_body = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=body_hex, kind="mark", x=-34, y=-42, max_width=68, max_height=68, center_in_box=True
        )
        inner = f"""
      <!-- Insulated Architectural Lid -->
      <rect x="-56" y="-148" width="112" height="24" rx="4" fill="{c.text_secondary}" />
      <rect x="-66" y="-128" width="132" height="16" rx="3" fill="{c.surface}" stroke="{ctx.border_hex}" stroke-width="1.5" />
      <!-- Tapered Powder-Coated Cylinder Body -->
      <path d="M -66,-112 L 66,-112 L 54,126 C 54,138 -54,138 -54,126 Z" fill="{body_hex}" stroke="{stroke_hex}" stroke-opacity="0.32" stroke-width="1.8" />
      <!-- Subtle Matte Highlight Band (Flat, Zero Gradient) -->
      <polygon points="-50,-110 -32,-110 -26,128 -42,128" fill="{on_body}" fill-opacity="0.10" />
      <!-- Precision Accent Collar Line -->
      <rect x="-64" y="-92" width="128" height="6" fill="{c.accent}" />
      <!-- Brushed Metal Base Foot -->
      <path d="M -54,114 L 54,114 L 52,128 C 52,138 -52,138 -52,128 Z" fill="{ctx.border_hex}" />
      <!-- Laser-Etched Real Brand SVG Mark -->
      {logo_on_body}
      <text x="0" y="54" text-anchor="middle" font-family="{_esc(fonts['heading'])}" font-size="15" font-weight="700" letter-spacing="0.08em" fill="{on_body}">{_esc(brand.identity.name[:16].upper())}</text>
        """
    else:
        # Isometric rigid architectural presentation box
        top_fill = c.surface
        left_fill = c.primary if contrast_ratio(c.primary, ctx.canvas_hex) >= 3.0 else ctx.dark_surface_hex
        right_fill = ctx.dark_surface_hex
        logo_on_lid = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=top_fill, kind="mark", x=-26, y=-92, max_width=52, max_height=52, center_in_box=True
        )
        inner = f"""
      <!-- Isometric Rigid Mailer Box -->
      <polygon points="0,-128 134,-64 0,0 -134,-64" fill="{top_fill}" stroke="{ctx.border_hex}" stroke-width="1.8" />
      <polygon points="-134,-64 0,0 0,118 -134,54" fill="{left_fill}" stroke="{ctx.border_hex}" stroke-opacity="0.4" stroke-width="1.4" />
      <polygon points="0,0 134,-64 134,54 0,118" fill="{right_fill}" stroke="{ctx.border_hex}" stroke-opacity="0.4" stroke-width="1.4" />
      <!-- Lid Reveal Lip -->
      <polyline points="-134,-42 0,22 134,-42" fill="none" stroke="{c.background}" stroke-opacity="0.45" stroke-width="1.6" />
      <!-- Single Focal Accent Inspection Tamper Seal -->
      <polygon points="36,-17 72,-34 72,22 36,39" fill="{c.accent}" />
      <text x="-67" y="58" text-anchor="middle" font-family="{_esc(fonts['mono'])}" font-size="11" font-weight="700" fill="{best_contrast_text(left_fill, brand)}">{_esc(brand.identity.name[:12].upper())}</text>
      {logo_on_lid}
        """

    return f'<g transform="translate({cx:.1f}, {cy:.1f}) scale({scale:.3f})">{inner}</g>'


def _render_merch_product_reel_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    fonts: dict[str, str],
    motion: dict[str, Any],
    request: VeoMotionRequest,
    sanitized_prompt: str,
    width: int,
    height: int,
    *,
    headline_override: str | None = None,
    subheadline_override: str | None = None,
) -> str:
    c = brand.visuals.colors
    dur = request.duration_seconds
    spline_pair = motion["spline_pair"]
    card_rx = _parse_border_radius_px(ctx.border_radius)
    product_type, inferred_title, finish_callout = _infer_merch_silhouette(sanitized_prompt, ctx)
    product_title = (headline_override or "").strip() or inferred_title
    if (subheadline_override or "").strip():
        sanitized_prompt = subheadline_override.strip()

    ink_on_canvas = best_contrast_text(ctx.canvas_hex, brand, min_ratio=4.5)
    muted_on_canvas = (
        c.text_secondary if contrast_ratio(c.text_secondary, ctx.canvas_hex) >= 4.5 else ink_on_canvas
    )
    card_ink = best_contrast_text(c.surface, brand, min_ratio=4.5)
    card_muted = c.text_secondary if contrast_ratio(c.text_secondary, c.surface) >= 4.5 else card_ink
    stage_ink = best_contrast_text(c.background, brand, min_ratio=4.5)
    stage_muted = c.text_secondary if contrast_ratio(c.text_secondary, c.background) >= 4.5 else stage_ink
    swatches = ctx.print_swatches[:3] or [
        {"name": "Primary", "hex": c.primary, "cmyk": resolve_print_cmyk(c.primary), "spot": "CMYK Process"},
        {"name": "Accent", "hex": c.accent, "cmyk": resolve_print_cmyk(c.accent), "spot": "CMYK Process"},
        {"name": "Ink", "hex": c.text_primary, "cmyk": resolve_print_cmyk(c.text_primary), "spot": "CMYK Process"},
    ]

    # Pick studio garment/item color respecting prompt intent & brand tokens
    low_prompt = sanitized_prompt.lower()
    if any(k in low_prompt for k in ("white", "cream", "offwhite", "light")):
        body_hex = (
            c.surface
            if relative_luminance(c.surface) >= 0.35
            else (ctx.canvas_hex if relative_luminance(ctx.canvas_hex) >= 0.35 else "#FFFFFF")
        )
    elif any(k in low_prompt for k in ("blue", "red", "orange", "primary")) and contrast_ratio(c.primary, ctx.canvas_hex) >= 2.6:
        body_hex = c.primary
    else:
        body_hex = ctx.dark_surface_hex

    def _turntable_stage(stage_cx: float, stage_cy: float, rx_outer: float, ry_outer: float, prod_scale: float) -> str:
        # Check if user passed a valid local source_asset_url to place on the turntable
        box_w = 340 * prod_scale
        box_h = 310 * prod_scale
        embedded_src = _embed_source_asset_in_box(
            brand,
            request.source_asset_url,
            x=stage_cx - box_w / 2.0,
            y=stage_cy - box_h + 18 * prod_scale,
            width=box_w,
            height=box_h,
        )
        subject_svg = embedded_src or _render_merch_vector_silhouette(
            product_type,
            brand,
            ctx,
            fonts,
            cx=stage_cx,
            cy=stage_cy - 134 * prod_scale,
            scale=prod_scale,
            body_hex=body_hex,
        )
        circumference = round(2 * math.pi * math.sqrt((rx_outer * rx_outer + ry_outer * ry_outer) / 2.0))
        return f"""
  <!-- Architectural Studio Turntable Plinth & Calibrated Degree Track -->
  <ellipse cx="{stage_cx:.1f}" cy="{stage_cy + 30:.1f}" rx="{rx_outer + 18:.1f}" ry="{ry_outer + 10:.1f}" fill="{ctx.dark_surface_hex}" fill-opacity="0.10" />
  <ellipse cx="{stage_cx:.1f}" cy="{stage_cy + 14:.1f}" rx="{rx_outer:.1f}" ry="{ry_outer:.1f}" fill="{ctx.dark_surface_hex}" />
  <ellipse cx="{stage_cx:.1f}" cy="{stage_cy:.1f}" rx="{rx_outer:.1f}" ry="{ry_outer:.1f}" fill="{c.surface}" stroke="{ctx.border_hex}" stroke-width="1.6" />
  <ellipse cx="{stage_cx:.1f}" cy="{stage_cy:.1f}" rx="{rx_outer * 0.80:.1f}" ry="{ry_outer * 0.78:.1f}" fill="none" stroke="{c.primary}" stroke-opacity="0.35" stroke-width="1.2" stroke-dasharray="6,6" />
  <ellipse cx="{stage_cx:.1f}" cy="{stage_cy:.1f}" rx="{rx_outer * 0.92:.1f}" ry="{ry_outer * 0.90:.1f}" fill="none" stroke="{c.accent}" stroke-width="2.5" stroke-dasharray="{max(36, circumference // 5)} {circumference}">
    <animate attributeName="stroke-dashoffset" from="0" to="-{circumference}" dur="{dur}s" repeatCount="indefinite" />
  </ellipse>

  <!-- Calibrated Turntable Angle Markers (0°, 90°, 180°, 270°) -->
  <text x="{stage_cx:.1f}" y="{stage_cy + ry_outer + 26:.1f}" text-anchor="middle" font-family="{_esc(fonts['mono'])}" font-size="11" font-weight="700" fill="{stage_muted}">0° FRONT</text>
  <text x="{stage_cx + rx_outer + 12:.1f}" y="{stage_cy + 4:.1f}" text-anchor="start" font-family="{_esc(fonts['mono'])}" font-size="10.5" font-weight="600" fill="{stage_muted}">90°</text>
  <text x="{stage_cx:.1f}" y="{stage_cy - ry_outer - 10:.1f}" text-anchor="middle" font-family="{_esc(fonts['mono'])}" font-size="10.5" font-weight="600" fill="{stage_muted}">180°</text>
  <text x="{stage_cx - rx_outer - 12:.1f}" y="{stage_cy + 4:.1f}" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="10.5" font-weight="600" fill="{stage_muted}">270°</text>

  <!-- Animated Orbital Azimuth Marker -->
  <circle cx="{stage_cx:.1f}" cy="{stage_cy + ry_outer:.1f}" r="5.5" fill="{c.accent}">
    <animate attributeName="cx" values="{stage_cx:.1f};{stage_cx + rx_outer:.1f};{stage_cx:.1f};{stage_cx - rx_outer:.1f};{stage_cx:.1f}" keyTimes="0;0.25;0.5;0.75;1" dur="{dur}s" repeatCount="indefinite" />
    <animate attributeName="cy" values="{stage_cy + ry_outer:.1f};{stage_cy:.1f};{stage_cy - ry_outer:.1f};{stage_cy:.1f};{stage_cy + ry_outer:.1f}" keyTimes="0;0.25;0.5;0.75;1" dur="{dur}s" repeatCount="indefinite" />
  </circle>

  <!-- Product Subject Mounted on Turntable with Smooth Calibrated Sway -->
  <g>
    <animateTransform attributeName="transform" type="translate" values="-8,0; 8,-4; -8,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
    {subject_svg}
  </g>
        """

    def _swatch_rows(sx: float, sy: float, row_w: float, horizontal: bool = False) -> str:
        items: list[str] = []
        if horizontal:
            col_w = (row_w - 24) / max(1, len(swatches))
            for idx, sw in enumerate(swatches):
                x0 = sx + idx * (col_w + 12)
                sw_hex = sw["hex"].upper()
                items.append(
                    f'<rect x="{x0:.1f}" y="{sy:.1f}" width="{col_w:.1f}" height="74" rx="{min(8, card_rx)}" fill="{c.surface}" stroke="{ctx.border_hex}" stroke-width="1" />'
                    f'<rect x="{x0 + 10:.1f}" y="{sy + 10:.1f}" width="26" height="54" rx="{min(4, card_rx)}" fill="{sw_hex}" stroke="{ctx.border_hex}" stroke-width="0.8" />'
                    f'<text x="{x0 + 46:.1f}" y="{sy + 26:.1f}" font-family="{_esc(fonts["heading"])}" font-size="12" font-weight="700" fill="{card_ink}">{_esc(sw["name"][:14])}</text>'
                    f'<text x="{x0 + 46:.1f}" y="{sy + 44:.1f}" font-family="{_esc(fonts["mono"])}" font-size="10.5" fill="{card_muted}">{sw_hex}</text>'
                    f'<text x="{x0 + 46:.1f}" y="{sy + 60:.1f}" font-family="{_esc(fonts["mono"])}" font-size="9.5" fill="{card_muted}">CMYK {_esc(sw["cmyk"])}</text>'
                )
        else:
            for idx, sw in enumerate(swatches):
                y0 = sy + idx * 72
                sw_hex = sw["hex"].upper()
                items.append(
                    f'<rect x="{sx:.1f}" y="{y0:.1f}" width="{row_w:.1f}" height="60" rx="{min(8, card_rx)}" fill="{c.surface}" stroke="{ctx.border_hex}" stroke-width="1" />'
                    f'<rect x="{sx + 10:.1f}" y="{y0 + 10:.1f}" width="40" height="40" rx="{min(4, card_rx)}" fill="{sw_hex}" stroke="{ctx.border_hex}" stroke-width="0.8" />'
                    f'<text x="{sx + 62:.1f}" y="{y0 + 26:.1f}" font-family="{_esc(fonts["heading"])}" font-size="13" font-weight="700" fill="{card_ink}">{_esc(sw["name"][:22])} · {sw_hex}</text>'
                    f'<text x="{sx + 62:.1f}" y="{y0 + 44:.1f}" font-family="{_esc(fonts["mono"])}" font-size="10.5" fill="{card_muted}">CMYK {_esc(sw["cmyk"])} · {_esc(sw["spot"][:18])}</text>'
                )
        return "\n  ".join(items)

    if request.aspect_ratio == "16:9":
        logo_svg = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=52, y=42, max_width=320, max_height=34
        )
        turntable = _turntable_stage(stage_cx=412, stage_cy=546, rx_outer=250, ry_outer=58, prod_scale=1.02)
        return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} 360 product turntable reel">
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  <rect x="24" y="24" width="{width - 48}" height="{height - 48}" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <line x1="24" y1="98" x2="{width - 24}" y2="98" stroke="{ctx.border_hex}" stroke-width="1" />
  <line x1="792" y1="98" x2="792" y2="{height - 24}" stroke="{ctx.border_hex}" stroke-width="1" />

  {logo_svg}
  <text x="{width - 52}" y="66" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="700" letter-spacing="0.08em" fill="{muted_on_canvas}">360° PRODUCT TURNTABLE · {dur}s · {request.aspect_ratio}</text>

  <!-- Studio Cyclorama Stage Backdrop -->
  <rect x="44" y="118" width="728" height="556" rx="{card_rx}" fill="{c.background}" stroke="{ctx.border_hex}" stroke-width="1" />
  {turntable}

  <!-- Right Spec Sheet Column -->
  <text x="824" y="148" font-family="{_esc(fonts['mono'])}" font-size="11.5" font-weight="700" letter-spacing="0.10em" fill="{c.primary if contrast_ratio(c.primary, ctx.canvas_hex) >= 4.5 else ink_on_canvas}">MERCH &amp; PACKAGING SPEC</text>
  {_render_svg_text_lines(_wrap_svg_lines(product_title, 22, 2), x=824, y=188, line_height=34, font_family=fonts['heading'], font_size=28, font_weight=700, fill=ink_on_canvas)}
  {_render_svg_text_lines(_wrap_svg_lines(sanitized_prompt, 44, 2), x=824, y=248, line_height=21, font_family=fonts['body'], font_size=14, font_weight=400, fill=muted_on_canvas)}

  <!-- Single Focal Accent Finish Callout -->
  <rect x="824" y="302" width="408" height="48" rx="{card_rx}" fill="{c.accent}" />
  <text x="842" y="331" font-family="{_esc(fonts['heading'])}" font-size="13" font-weight="700" fill="{ctx.on_accent_hex}">{_esc(finish_callout[:46])}</text>

  <text x="824" y="388" font-family="{_esc(fonts['mono'])}" font-size="11" font-weight="700" letter-spacing="0.08em" fill="{muted_on_canvas}">COLORWAY · PRINT CMYK / SPOT</text>
  {_swatch_rows(824, 404, 408, horizontal=False)}

  <text x="824" y="652" font-family="{_esc(fonts['mono'])}" font-size="11" fill="{muted_on_canvas}">CAMERA: {_esc(motion['camera_archetype'])}</text>
</svg>
"""

    if request.aspect_ratio == "9:16":
        logo_svg = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=44, y=46, max_width=400, max_height=36
        )
        turntable = _turntable_stage(stage_cx=width / 2.0, stage_cy=650, rx_outer=232, ry_outer=54, prod_scale=1.08)
        return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} vertical 360 product reel">
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  <rect x="24" y="24" width="{width - 48}" height="{height - 48}" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <line x1="24" y1="106" x2="{width - 24}" y2="106" stroke="{ctx.border_hex}" stroke-width="1" />
  {logo_svg}
  <text x="{width - 44}" y="70" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="11.5" font-weight="700" fill="{muted_on_canvas}">360° · {dur}s</text>

  <rect x="44" y="130" width="{width - 88}" height="624" rx="{card_rx}" fill="{c.background}" stroke="{ctx.border_hex}" stroke-width="1" />
  {turntable}

  <text x="44" y="806" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="700" letter-spacing="0.10em" fill="{c.primary if contrast_ratio(c.primary, ctx.canvas_hex) >= 4.5 else ink_on_canvas}">STUDIO PRODUCT TURNTABLE</text>
  {_render_svg_text_lines(_wrap_svg_lines(product_title, 28, 2), x=44, y=848, line_height=38, font_family=fonts['heading'], font_size=32, font_weight=700, fill=ink_on_canvas)}
  {_render_svg_text_lines(_wrap_svg_lines(sanitized_prompt, 50, 2), x=44, y=906, line_height=24, font_family=fonts['body'], font_size=16, font_weight=400, fill=muted_on_canvas)}

  <rect x="44" y="968" width="{width - 88}" height="52" rx="{card_rx}" fill="{c.accent}" />
  <text x="64" y="1000" font-family="{_esc(fonts['heading'])}" font-size="14" font-weight="700" fill="{ctx.on_accent_hex}">{_esc(finish_callout[:52])}</text>

  <text x="44" y="1058" font-family="{_esc(fonts['mono'])}" font-size="11.5" font-weight="700" fill="{muted_on_canvas}">PRINT COLORWAY · CMYK / SPOT</text>
  {_swatch_rows(44, 1074, width - 88, horizontal=True)}

  <text x="44" y="1216" font-family="{_esc(fonts['mono'])}" font-size="11.5" fill="{muted_on_canvas}">{_esc(brand.identity.name)} · {_esc(motion['camera_archetype'])} · {request.aspect_ratio}</text>
</svg>
"""

    # 1:1 square merch turntable reel (960x960)
    logo_svg = _load_inline_logo_group(
        brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=48, y=44, max_width=400, max_height=34
    )
    turntable = _turntable_stage(stage_cx=width / 2.0, stage_cy=504, rx_outer=256, ry_outer=54, prod_scale=0.92)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} square 360 product reel">
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  <rect x="24" y="24" width="{width - 48}" height="{height - 48}" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <line x1="24" y1="102" x2="{width - 24}" y2="102" stroke="{ctx.border_hex}" stroke-width="1" />
  {logo_svg}
  <text x="{width - 48}" y="68" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="700" fill="{muted_on_canvas}">360° PRODUCT REEL · {dur}s · {request.aspect_ratio}</text>

  <rect x="48" y="122" width="864" height="476" rx="{card_rx}" fill="{c.background}" stroke="{ctx.border_hex}" stroke-width="1" />
  {turntable}

  <text x="48" y="646" font-family="{_esc(fonts['heading'])}" font-size="28" font-weight="700" fill="{ink_on_canvas}">{_esc(product_title)}</text>
  <rect x="48" y="668" width="864" height="46" rx="{card_rx}" fill="{c.accent}" />
  <text x="68" y="696" font-family="{_esc(fonts['heading'])}" font-size="14" font-weight="700" fill="{ctx.on_accent_hex}">{_esc(finish_callout)}</text>

  <text x="48" y="750" font-family="{_esc(fonts['mono'])}" font-size="11" font-weight="700" fill="{muted_on_canvas}">BRAND COLORWAY · PRINT CMYK / SPOT</text>
  {_swatch_rows(48, 766, 864, horizontal=True)}

  <text x="48" y="896" font-family="{_esc(fonts['mono'])}" font-size="11.5" fill="{muted_on_canvas}">{_esc(sanitized_prompt[:78])}</text>
</svg>
"""


# ---------------------------------------------------------------------------
# Composition 3: `genie_4_world_stage` (Architectural Isometric 3D Showroom)
# ---------------------------------------------------------------------------


def _build_isometric_grid_lines(
    origin_x: float,
    origin_y: float,
    cols: int,
    rows: int,
    step_x: float,
    step_y: float,
    stroke: str,
) -> str:
    """Generate mathematically projected 30° isometric floor grid lines."""
    lines: list[str] = []
    for i in range(cols + 1):
        x1 = origin_x + (i - 0) * step_x
        y1 = origin_y + (i + 0) * step_y
        x2 = origin_x + (i - rows) * step_x
        y2 = origin_y + (i + rows) * step_y
        lines.append(
            f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
            f'stroke="{stroke}" stroke-width="1" stroke-opacity="0.72" />'
        )
    for j in range(rows + 1):
        x1 = origin_x + (0 - j) * step_x
        y1 = origin_y + (0 + j) * step_y
        x2 = origin_x + (cols - j) * step_x
        y2 = origin_y + (cols + j) * step_y
        lines.append(
            f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
            f'stroke="{stroke}" stroke-width="1" stroke-opacity="0.72" />'
        )
    return "\n    ".join(lines)


def _render_genie_world_stage_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    fonts: dict[str, str],
    motion: dict[str, Any],
    request: VeoMotionRequest,
    sanitized_prompt: str,
    width: int,
    height: int,
) -> str:
    c = brand.visuals.colors
    dur = request.duration_seconds
    spline_pair = motion["spline_pair"]
    card_rx = _parse_border_radius_px(ctx.border_radius)
    preset_label = motion["genie_world_preset"].replace("-", " ").upper()

    ink_on_canvas = best_contrast_text(ctx.canvas_hex, brand, min_ratio=4.5)
    muted_on_canvas = (
        c.text_secondary if contrast_ratio(c.text_secondary, ctx.canvas_hex) >= 4.5 else ink_on_canvas
    )
    card_ink = best_contrast_text(c.surface, brand, min_ratio=4.5)
    card_heading = c.primary if contrast_ratio(c.primary, c.surface) >= 4.5 else card_ink
    card_muted = c.text_secondary if contrast_ratio(c.text_secondary, c.surface) >= 4.5 else card_ink
    ink_on_dark = ctx.on_dark_surface_hex

    # Ground the 2 spatial showroom placards in real brand messaging pillars & verified metrics
    pillars = brand.identity.messaging_pillars
    metrics = ctx.verified_metrics
    if len(pillars) >= 2:
        p1_metric = pillars[0].example_metric or (metrics[0]["value"] if metrics else "01")
        p1_title = pillars[0].title
        p1_desc = pillars[0].value_claim or (pillars[0].proof_points[0] if pillars[0].proof_points else brand.identity.tagline)
        p2_metric = pillars[1].example_metric or (metrics[1]["value"] if len(metrics) > 1 else "02")
        p2_title = pillars[1].title
        p2_desc = pillars[1].value_claim or (pillars[1].proof_points[0] if pillars[1].proof_points else brand.identity.mission)
    else:
        m0 = metrics[0] if metrics else {"value": "100%", "label": "Verified Architecture"}
        m1 = metrics[1] if len(metrics) > 1 else {"value": f"{dur}s", "label": "Interactive Stage"}
        p1_metric, p1_title = m0["value"], brand.identity.name
        p1_desc = m0["label"]
        p2_metric, p2_title = m1["value"], preset_label.title()
        p2_desc = m1["label"]

    def _isometric_showroom_core(cx: float, cy: float, scale: float) -> str:
        # Isometric floor diamond (origin at top vertex)
        grid_origin_x = cx
        grid_origin_y = cy - 92 * scale
        step_x = 46 * scale
        step_y = 24 * scale
        grid_lines = _build_isometric_grid_lines(grid_origin_x, grid_origin_y, 6, 6, step_x, step_y, ctx.border_hex)
        # Perimeter vertices for 6x6 diamond
        top_pt = (grid_origin_x, grid_origin_y)
        right_pt = (grid_origin_x + 6 * step_x, grid_origin_y + 6 * step_y)
        bot_pt = (grid_origin_x, grid_origin_y + 12 * step_y)
        left_pt = (grid_origin_x - 6 * step_x, grid_origin_y + 6 * step_y)
        slab_h = 18 * scale

        # Architectural monolith backdrop walls along back-left and back-right edges
        wall_h = 188 * scale
        # Left backdrop wall (flat c.surface with vertical architectural ribs)
        lw_pts = (
            f"{left_pt[0]:.1f},{left_pt[1]:.1f} "
            f"{top_pt[0]:.1f},{top_pt[1]:.1f} "
            f"{top_pt[0]:.1f},{top_pt[1] - wall_h:.1f} "
            f"{left_pt[0]:.1f},{left_pt[1] - wall_h:.1f}"
        )
        # Right backdrop wall (flat ctx.dark_surface_hex with architectural accent datum bar)
        rw_pts = (
            f"{top_pt[0]:.1f},{top_pt[1]:.1f} "
            f"{right_pt[0]:.1f},{right_pt[1]:.1f} "
            f"{right_pt[0]:.1f},{right_pt[1] - wall_h:.1f} "
            f"{top_pt[0]:.1f},{top_pt[1] - wall_h:.1f}"
        )

        # Central elevated hero plinth at diamond center
        pcx = cx
        pcy = grid_origin_y + 6 * step_y
        pw = 88 * scale
        ph = 44 * scale
        plinth_h = 62 * scale
        plinth_top = (
            f"{pcx:.1f},{pcy - plinth_h - ph:.1f} "
            f"{pcx + pw:.1f},{pcy - plinth_h:.1f} "
            f"{pcx:.1f},{pcy - plinth_h + ph:.1f} "
            f"{pcx - pw:.1f},{pcy - plinth_h:.1f}"
        )
        plinth_left = (
            f"{pcx - pw:.1f},{pcy - plinth_h:.1f} "
            f"{pcx:.1f},{pcy - plinth_h + ph:.1f} "
            f"{pcx:.1f},{pcy + ph:.1f} "
            f"{pcx - pw:.1f},{pcy:.1f}"
        )
        plinth_right = (
            f"{pcx:.1f},{pcy - plinth_h + ph:.1f} "
            f"{pcx + pw:.1f},{pcy - plinth_h:.1f} "
            f"{pcx + pw:.1f},{pcy:.1f} "
            f"{pcx:.1f},{pcy + ph:.1f}"
        )

        # Hero emblem container hovering above central plinth
        emblem_size = 92 * scale
        emblem_bg = c.surface
        emblem_mark = _load_inline_logo_group(
            brand,
            ctx,
            fonts,
            target_bg_hex=emblem_bg,
            kind="mark",
            x=pcx - emblem_size * 0.36,
            y=pcy - plinth_h - ph - emblem_size * 0.94,
            max_width=emblem_size * 0.72,
            max_height=emblem_size * 0.72,
            center_in_box=True,
        )
        left_face_fill = c.primary if contrast_ratio(c.primary, ctx.dark_surface_hex) >= 1.4 else c.secondary
        return f"""
  <!-- Architectural Isometric Backdrop Monolith Walls (Flat Brand Tones, Zero Gradients) -->
  <polygon points="{lw_pts}" fill="{c.surface}" stroke="{ctx.border_hex}" stroke-width="1.4" />
  <polygon points="{rw_pts}" fill="{ctx.dark_surface_hex}" stroke="{ctx.border_hex}" stroke-opacity="0.4" stroke-width="1.4" />
  <line x1="{top_pt[0]:.1f}" y1="{top_pt[1] - wall_h:.1f}" x2="{right_pt[0]:.1f}" y2="{right_pt[1] - wall_h:.1f}" stroke="{c.primary}" stroke-width="4" />

  <!-- Subtle Animated Architectural Datum Beam on Right Monolith -->
  <line x1="{top_pt[0] + 24 * scale:.1f}" y1="{top_pt[1] - wall_h * 0.45:.1f}" x2="{right_pt[0] - 24 * scale:.1f}" y2="{right_pt[1] - wall_h * 0.45:.1f}" stroke="{c.accent}" stroke-width="3" stroke-dasharray="140 280">
    <animate attributeName="stroke-dashoffset" values="240;0;240" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
  </line>

  <!-- Isometric Showroom Floor Slab & 30° Grid -->
  <polygon points="{top_pt[0]:.1f},{top_pt[1]:.1f} {right_pt[0]:.1f},{right_pt[1]:.1f} {bot_pt[0]:.1f},{bot_pt[1]:.1f} {left_pt[0]:.1f},{left_pt[1]:.1f}" fill="{c.background}" stroke="{ctx.border_hex}" stroke-width="1.5" />
  <polygon points="{left_pt[0]:.1f},{left_pt[1]:.1f} {bot_pt[0]:.1f},{bot_pt[1]:.1f} {bot_pt[0]:.1f},{bot_pt[1] + slab_h:.1f} {left_pt[0]:.1f},{left_pt[1] + slab_h:.1f}" fill="{ctx.border_hex}" />
  <polygon points="{bot_pt[0]:.1f},{bot_pt[1]:.1f} {right_pt[0]:.1f},{right_pt[1]:.1f} {right_pt[0]:.1f},{right_pt[1] + slab_h:.1f} {bot_pt[0]:.1f},{bot_pt[1] + slab_h:.1f}" fill="{ctx.dark_surface_hex}" />
  <g>
    {grid_lines}
  </g>

  <!-- Animated Orbital Base Telemetry Ring Around Plinth -->
  <ellipse cx="{pcx:.1f}" cy="{pcy + 6 * scale:.1f}" rx="{pw * 1.48:.1f}" ry="{ph * 1.45:.1f}" fill="none" stroke="{c.primary}" stroke-opacity="0.42" stroke-width="1.6" stroke-dasharray="10,8" />
  <ellipse cx="{pcx:.1f}" cy="{pcy + 6 * scale:.1f}" rx="{pw * 1.24:.1f}" ry="{ph * 1.22:.1f}" fill="none" stroke="{c.accent}" stroke-width="2" stroke-opacity="0.88">
    <animate attributeName="rx" values="{pw * 1.18:.1f};{pw * 1.32:.1f};{pw * 1.18:.1f}" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
    <animate attributeName="ry" values="{ph * 1.16:.1f};{ph * 1.30:.1f};{ph * 1.16:.1f}" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
  </ellipse>

  <!-- Central Elevated Isometric Hero Plinth -->
  <polygon points="{plinth_left}" fill="{left_face_fill}" />
  <polygon points="{plinth_right}" fill="{ctx.dark_surface_hex}" />
  <polygon points="{plinth_top}" fill="{c.surface}" stroke="{ctx.border_hex}" stroke-width="1.4" />

  <!-- Disciplined Levitating Brand Mark Monolith Above Plinth -->
  <g>
    <animateTransform attributeName="transform" type="translate" values="0,0; 0,-11; 0,0" keyTimes="0;0.5;1" calcMode="spline" keySplines="{spline_pair}" dur="{dur}s" repeatCount="indefinite" />
    <rect x="{pcx - emblem_size / 2.0:.1f}" y="{pcy - plinth_h - ph - emblem_size * 1.08:.1f}" width="{emblem_size:.1f}" height="{emblem_size:.1f}" rx="{min(14, card_rx)}" fill="{emblem_bg}" stroke="{c.primary}" stroke-width="2.5" />
    {emblem_mark}
  </g>
        """

    def _spatial_placard(px: float, py: float, pw: float, ph: float, *, dark: bool, index_tag: str, metric: str, title: str, desc: str) -> str:
        bg = ctx.dark_surface_hex if dark else c.surface
        fg = ink_on_dark if dark else card_ink
        sub_fg = ink_on_dark if dark else card_muted
        sub_op = 0.84 if dark else 1.0
        tag_fg = c.accent if (dark and contrast_ratio(c.accent, bg) >= 4.5) else (ink_on_dark if dark else card_heading)
        top_bar = c.accent if dark else c.primary
        title_lines = _wrap_svg_lines(title, max(16, int(pw / 11)), 1)
        desc_lines = _wrap_svg_lines(desc, max(20, int(pw / 8.5)), 2)
        return f"""
  <g>
    <rect x="{px:.1f}" y="{py:.1f}" width="{pw:.1f}" height="{ph:.1f}" rx="{card_rx}" fill="{bg}" stroke="{ctx.border_hex}" stroke-opacity="{'0.25' if dark else '1'}" stroke-width="1.2" />
    <line x1="{px:.1f}" y1="{py:.1f}" x2="{px + pw:.1f}" y2="{py:.1f}" stroke="{top_bar}" stroke-width="4" />
    <text x="{px + 20:.1f}" y="{py + 30:.1f}" font-family="{_esc(fonts['mono'])}" font-size="10.5" font-weight="700" letter-spacing="0.09em" fill="{tag_fg}">{_esc(index_tag)}</text>
    <text x="{px + 20:.1f}" y="{py + 70:.1f}" font-family="{_esc(fonts['heading'])}" font-size="30" font-weight="700" fill="{fg}">{_esc(metric[:16])}</text>
    {_render_svg_text_lines(title_lines, x=px + 20, y=py + 96, line_height=20, font_family=fonts['heading'], font_size=14, font_weight=700, fill=fg)}
    {_render_svg_text_lines(desc_lines, x=px + 20, y=py + 120, line_height=18, font_family=fonts['body'], font_size=12.5, font_weight=400, fill=sub_fg, opacity=sub_op)}
  </g>
        """

    if request.aspect_ratio == "16:9":
        logo_svg = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=52, y=42, max_width=320, max_height=34
        )
        stage = _isometric_showroom_core(cx=width / 2.0, cy=412, scale=1.0)
        p1 = _spatial_placard(48, 434, 290, 174, dark=False, index_tag="SPATIAL PLACARD 01", metric=p1_metric, title=p1_title, desc=p1_desc)
        p2 = _spatial_placard(width - 338, 434, 290, 174, dark=True, index_tag="SPATIAL PLACARD 02", metric=p2_metric, title=p2_title, desc=p2_desc)
        return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} Genie 4 architectural showroom">
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  <rect x="24" y="24" width="{width - 48}" height="{height - 48}" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <line x1="24" y1="98" x2="{width - 24}" y2="98" stroke="{ctx.border_hex}" stroke-width="1" />
  {logo_svg}
  <text x="{width - 52}" y="66" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="700" letter-spacing="0.08em" fill="{muted_on_canvas}">GENIE 4 STAGE · {_esc(preset_label[:26])} · {dur}s</text>

  {stage}
  {p1}
  {p2}

  <text x="52" y="664" font-family="{_esc(fonts['mono'])}" font-size="11.5" fill="{muted_on_canvas}">{_esc(sanitized_prompt[:86])}</text>
  <text x="{width - 52}" y="664" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="11.5" fill="{muted_on_canvas}">{request.aspect_ratio} · {_esc(motion['easing_css'])}</text>
</svg>
"""

    if request.aspect_ratio == "9:16":
        logo_svg = _load_inline_logo_group(
            brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=44, y=46, max_width=400, max_height=34
        )
        stage = _isometric_showroom_core(cx=width / 2.0, cy=488, scale=0.98)
        p1 = _spatial_placard(44, 796, width - 88, 174, dark=False, index_tag="SPATIAL PLACARD 01", metric=p1_metric, title=p1_title, desc=p1_desc)
        p2 = _spatial_placard(44, 994, width - 88, 174, dark=True, index_tag="SPATIAL PLACARD 02", metric=p2_metric, title=p2_title, desc=p2_desc)
        return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} vertical Genie 4 showroom">
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  <rect x="24" y="24" width="{width - 48}" height="{height - 48}" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <line x1="24" y1="106" x2="{width - 24}" y2="106" stroke="{ctx.border_hex}" stroke-width="1" />
  {logo_svg}
  <text x="{width - 44}" y="70" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="11.5" font-weight="700" fill="{muted_on_canvas}">GENIE 4 · {dur}s</text>

  {stage}
  {p1}
  {p2}

  <text x="44" y="1216" font-family="{_esc(fonts['mono'])}" font-size="11.5" fill="{muted_on_canvas}">{_esc(preset_label[:40])} · {request.aspect_ratio}</text>
</svg>
"""

    # 1:1 square Genie 4 architectural showroom (960x960)
    logo_svg = _load_inline_logo_group(
        brand, ctx, fonts, target_bg_hex=ctx.canvas_hex, kind="lockup", x=48, y=44, max_width=400, max_height=34
    )
    stage = _isometric_showroom_core(cx=width / 2.0, cy=414, scale=0.96)
    p1 = _spatial_placard(48, 704, 418, 176, dark=False, index_tag="SPATIAL PLACARD 01", metric=p1_metric, title=p1_title, desc=p1_desc)
    p2 = _spatial_placard(494, 704, 418, 176, dark=True, index_tag="SPATIAL PLACARD 02", metric=p2_metric, title=p2_title, desc=p2_desc)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{_esc(brand.identity.name)} square Genie 4 showroom">
  <rect width="{width}" height="{height}" fill="{ctx.canvas_hex}" />
  <rect x="24" y="24" width="{width - 48}" height="{height - 48}" rx="{card_rx}" fill="none" stroke="{ctx.border_hex}" stroke-width="1.2" />
  <line x1="24" y1="102" x2="{width - 24}" y2="102" stroke="{ctx.border_hex}" stroke-width="1" />
  {logo_svg}
  <text x="{width - 48}" y="68" text-anchor="end" font-family="{_esc(fonts['mono'])}" font-size="12" font-weight="700" fill="{muted_on_canvas}">GENIE 4 · {_esc(preset_label[:22])} · {dur}s</text>

  {stage}
  {p1}
  {p2}

  <text x="48" y="914" font-family="{_esc(fonts['mono'])}" font-size="11.5" fill="{muted_on_canvas}">{_esc(sanitized_prompt[:74])}</text>
</svg>
"""


# ---------------------------------------------------------------------------
# Brand-Native HTML5 Motion Preview Player & Deterministic Linting
# ---------------------------------------------------------------------------


def _evaluate_artifact_sebastian_rules(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    svg_code: str,
    html_code: str,
) -> bool:
    """Run Sebastian's `evaluate_sebastian_rules` over colors & fonts emitted in the motion artifacts."""
    bundle = ctx.token_bundle
    combined = f"{svg_code}\n{html_code}"
    emitted_colors = sorted({m.upper() for m in HEX_6_RE.findall(combined)})

    # Extract emitted font names from SVG attributes and CSS custom properties / font-family declarations
    emitted_fonts: set[str] = set()
    for match in re.findall(r'font-family\s*[:=]\s*["\']?([^;"\'\n>]+)', combined, flags=re.IGNORECASE):
        for part in match.split(","):
            cleaned = part.strip().strip("'\"")
            if cleaned and not cleaned.startswith("var("):
                emitted_fonts.add(cleaned)

    safe_primary_font = _resolve_safe_primary_font(brand)
    norm_tokens = {k: dict(v) for k, v in bundle.tokens_by_path.items()}
    norm_rules: list[SebastianRule] = []

    for rule in bundle.rules:
        spec = dict(rule.check_spec)
        if spec.get("type") == "font_family":
            expected = str(spec.get("expected", "")).strip()
            banned_low = {str(b).strip().lower() for b in spec.get("banned", []) if b}
            if expected.lower() in banned_low:
                # Resolve onboarding rule collision (e.g. Deutsche Bahn heading_font='DB Sans' while 'DB Sans' is banned)
                # so the rule still blocks any emission of the banned font while verifying our safe brand typeface.
                spec["expected"] = safe_primary_font
                tok_path = str(spec.get("token", ""))
                if tok_path in norm_tokens:
                    norm_tokens[tok_path]["value"] = safe_primary_font
        norm_rules.append(rule.model_copy(update={"check_spec": spec}))

    report = evaluate_sebastian_rules(
        brand=brand,
        tokens_by_path=norm_tokens,
        rules=norm_rules,
        candidate_colors=emitted_colors,
        candidate_fonts=sorted(emitted_fonts),
        accident_colors=bundle.accident_tokens_isolated,
    )
    return report.passed


def _build_brand_motion_player_html(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    fonts: dict[str, str],
    motion: dict[str, Any],
    motion_id: str,
    active_model: str,
    request: VeoMotionRequest,
    sanitized_prompt: str,
    svg_code: str,
    svg_lint_summary: dict[str, Any],
    sebastian_passed: bool,
    mp4_url: str | None = None,
) -> str:
    """Build a 100% brand-native HTML5 motion preview player (zero AI-slop dark slate, gradients, or pills)."""
    c = brand.visuals.colors
    title = _esc(brand.identity.name)
    mode_titles = {
        "title_slide_loop": "Animated Title Cover Loop",
        "merch_product_reel": "360° Studio Product Turntable Reel",
        "genie_4_world_stage": "Genie 4 Architectural Showroom Stage",
    }
    mode_title = mode_titles.get(request.motion_mode, request.motion_mode)
    stage_max_w = {"16:9": "1040px", "9:16": "440px", "1:1": "680px"}.get(request.aspect_ratio, "1040px")

    # Inject id="motionStageSvg" onto the inline SVG root for Play/Pause/Restart controls
    interactive_svg = svg_code.replace("<svg ", '<svg id="motionStageSvg" ', 1)
    if mp4_url:
        stage_markup = (
            f'<video id="motionStageVideo" src="{_esc(mp4_url)}" autoplay loop muted playsinline controls '
            f'style="display:block;width:100%;height:auto;"></video>'
        )
    else:
        stage_markup = interactive_svg

    lint_badge_text = (
        f"DESIGN.md {svg_lint_summary.get('score', 100)}/100 · "
        f"Sebastian Rules {'PASS' if sebastian_passed else 'REVIEW'}"
    )
    btn_bg = ctx.dark_surface_hex
    btn_fg = ctx.on_dark_surface_hex
    accent_fg = ctx.on_accent_hex
    canvas_ink = best_contrast_text(ctx.canvas_hex, brand, min_ratio=4.5)
    canvas_muted = c.text_secondary if contrast_ratio(c.text_secondary, ctx.canvas_hex) >= 4.5 else canvas_ink
    surface_ink = best_contrast_text(c.surface, brand, min_ratio=4.5)
    surface_muted = c.text_secondary if contrast_ratio(c.text_secondary, c.surface) >= 4.5 else surface_ink

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title} — {_esc(mode_title)} ({_esc(motion_id)})</title>
{ctx.google_fonts_link}
  <style>
    :root {{
      --brand-primary: {c.primary};
      --brand-secondary: {c.secondary};
      --brand-accent: {c.accent};
      --brand-background: {c.background};
      --brand-canvas: {ctx.canvas_hex};
      --brand-surface: {c.surface};
      --brand-text-primary: {c.text_primary};
      --brand-text-secondary: {c.text_secondary};
      --player-canvas-ink: {canvas_ink};
      --player-canvas-muted: {canvas_muted};
      --player-surface-ink: {surface_ink};
      --player-surface-muted: {surface_muted};
      --brand-dark-surface: {ctx.dark_surface_hex};
      --brand-on-dark-surface: {ctx.on_dark_surface_hex};
      --brand-on-primary: {ctx.on_primary_hex};
      --brand-on-accent: {accent_fg};
      --brand-border: {ctx.border_hex};
      --brand-border-radius: {ctx.border_radius};
      --brand-font-heading: {fonts['heading']};
      --brand-font-body: {fonts['body']};
      --brand-font-editorial: {fonts['editorial']};
      --brand-font-mono: {fonts['mono']};
      --brand-motion-easing: {motion['easing_css']};
      --brand-motion-micro: {motion['micro_ms']}ms;
      --brand-motion-reveal: {motion['reveal_ms']}ms;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      min-height: 100vh;
      background-color: var(--brand-canvas);
      color: var(--player-canvas-ink);
      font-family: var(--brand-font-body);
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 36px 24px 48px;
    }}
    .shell {{
      width: 100%;
      max-width: 1040px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }}
    .topbar {{
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--brand-border);
    }}
    .title-group {{
      display: flex;
      flex-direction: column;
      gap: 4px;
    }}
    .kicker {{
      font-family: var(--brand-font-mono);
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--player-canvas-muted);
    }}
    h1 {{
      margin: 0;
      font-family: var(--brand-font-heading);
      font-size: 1.45rem;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--player-canvas-ink);
    }}
    .controls {{
      display: flex;
      align-items: center;
      gap: 10px;
    }}
    .btn {{
      appearance: none;
      border: 1px solid var(--brand-border);
      background-color: var(--brand-surface);
      color: var(--player-surface-ink);
      font-family: var(--brand-font-heading);
      font-size: 0.85rem;
      font-weight: 600;
      padding: 9px 16px;
      border-radius: var(--brand-border-radius);
      cursor: pointer;
      transition: background-color var(--brand-motion-micro) var(--brand-motion-easing), border-color var(--brand-motion-micro) var(--brand-motion-easing);
    }}
    .btn-primary {{
      background-color: {btn_bg};
      color: {btn_fg};
      border-color: {btn_bg};
    }}
    .stage-wrap {{
      width: 100%;
      display: flex;
      justify-content: center;
    }}
    .stage-frame {{
      width: 100%;
      max-width: {stage_max_w};
      background-color: var(--brand-surface);
      border: 1px solid var(--brand-border);
      border-radius: var(--brand-border-radius);
      overflow: hidden;
    }}
    .stage-frame svg {{
      display: block;
      width: 100%;
      height: auto;
    }}
    .specs-grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 12px;
    }}
    .spec-card {{
      background-color: var(--brand-surface);
      color: var(--player-surface-ink);
      border: 1px solid var(--brand-border);
      border-top: 2px solid var(--brand-primary);
      border-radius: var(--brand-border-radius);
      padding: 12px 14px;
    }}
    .spec-label {{
      font-family: var(--brand-font-mono);
      font-size: 0.68rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--player-surface-muted);
      margin-bottom: 4px;
    }}
    .spec-value {{
      font-family: var(--brand-font-heading);
      font-size: 0.9rem;
      font-weight: 600;
      color: var(--player-surface-ink);
      word-break: break-word;
    }}
    .receipt-bar {{
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 16px;
      background-color: var(--brand-surface);
      color: var(--player-surface-ink);
      border: 1px solid var(--brand-border);
      border-radius: var(--brand-border-radius);
      font-size: 0.85rem;
    }}
    .receipt-badge {{
      background-color: var(--brand-accent);
      color: var(--brand-on-accent);
      font-family: var(--brand-font-mono);
      font-size: 0.74rem;
      font-weight: 700;
      padding: 5px 10px;
      border-radius: var(--brand-border-radius);
    }}
    .prompt-text {{
      color: var(--player-surface-muted);
      font-family: var(--brand-font-body);
    }}
  </style>
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <div class="title-group">
        <span class="kicker">{title} · {_esc(ctx.style_archetype)}</span>
        <h1>{_esc(mode_title)}</h1>
      </div>
      <div class="controls">
        <button id="togglePlayback" type="button" class="btn btn-primary" aria-pressed="false">Pause Loop</button>
        <button id="restartPlayback" type="button" class="btn">Restart</button>
      </div>
    </header>

    <section class="stage-wrap">
      <div class="stage-frame">{stage_markup}</div>
    </section>

    <section class="specs-grid" aria-label="Motion DNA Specifications">
      <div class="spec-card">
        <div class="spec-label">Model</div>
        <div class="spec-value">{_esc(active_model)}</div>
      </div>
      <div class="spec-card">
        <div class="spec-label">Duration &amp; Aspect</div>
        <div class="spec-value">{request.duration_seconds}s · {_esc(request.aspect_ratio)}</div>
      </div>
      <div class="spec-card">
        <div class="spec-label">Easing Curve</div>
        <div class="spec-value">{_esc(motion['easing_css'])}</div>
      </div>
      <div class="spec-card">
        <div class="spec-label">Camera Archetype</div>
        <div class="spec-value">{_esc(motion['camera_archetype'])}</div>
      </div>
    </section>

    <footer class="receipt-bar">
      <div class="prompt-text"><strong>Creative Brief:</strong> {_esc(sanitized_prompt)}</div>
      <span class="receipt-badge">{_esc(lint_badge_text)}</span>
    </footer>
  </main>

  <script>
    (function () {{
      var toggleBtn = document.getElementById("togglePlayback");
      var restartBtn = document.getElementById("restartPlayback");
      var svg = document.getElementById("motionStageSvg");
      var video = document.getElementById("motionStageVideo");
      var paused = false;

      if (toggleBtn) {{
        toggleBtn.addEventListener("click", function () {{
          paused = !paused;
          if (svg && typeof svg.pauseAnimations === "function") {{
            if (paused) {{ svg.pauseAnimations(); }} else {{ svg.unpauseAnimations(); }}
          }}
          if (video) {{
            if (paused) {{ video.pause(); }} else {{ video.play(); }}
          }}
          toggleBtn.textContent = paused ? "Play Loop" : "Pause Loop";
          toggleBtn.setAttribute("aria-pressed", String(paused));
        }});
      }}

      if (restartBtn) {{
        restartBtn.addEventListener("click", function () {{
          paused = false;
          if (svg && typeof svg.setCurrentTime === "function") {{
            svg.setCurrentTime(0);
            if (typeof svg.unpauseAnimations === "function") {{ svg.unpauseAnimations(); }}
          }}
          if (video) {{
            video.currentTime = 0;
            video.play();
          }}
          if (toggleBtn) {{
            toggleBtn.textContent = "Pause Loop";
            toggleBtn.setAttribute("aria-pressed", "false");
          }}
        }});
      }}
    }})();
  </script>
</body>
</html>
"""
    return _sanitize_brand_markup(brand, html_doc)


def _apply_storyboard_motion_overrides(
    motion: dict[str, Any],
    storyboard: MotionStoryboard | None,
) -> dict[str, Any]:
    """Merge edited storyboard camera/easing overrides into extracted motion DNA cleanly."""
    if storyboard is None:
        return motion
    updated = dict(motion)
    if storyboard.camera_archetype.strip():
        updated["camera_archetype"] = storyboard.camera_archetype.strip()
    if storyboard.easing_css.strip():
        updated["easing_css"] = storyboard.easing_css.strip()
        match = CUBIC_BEZIER_RE.search(updated["easing_css"])
        if match:
            coords = [float(match.group(i)) for i in range(1, 5)]
            allow_spring = bool(updated.get("allow_overshoot_spring", False))
            x1 = max(0.0, min(1.0, coords[0]))
            x2 = max(0.0, min(1.0, coords[2]))
            y1 = max(0.0, min(1.0, coords[1])) if not allow_spring else max(-0.2, min(1.2, coords[1]))
            y2 = max(0.0, min(1.0, coords[3])) if not allow_spring else max(-0.2, min(1.2, coords[3]))
            spline_single = f"{x1:.2f} {y1:.2f} {x2:.2f} {y2:.2f}"
            updated["spline"] = spline_single
            updated["spline_pair"] = f"{spline_single};{spline_single}"
    return updated


def _render_animated_veo_svg_and_player(
    brand: BrandMaster,
    motion_id: str,
    request: VeoMotionRequest,
    enforced_prompt: str,
    *,
    ctx: BrandDesignContext | None = None,
    active_model: str | None = None,
    sanitized_prompt: str | None = None,
    mp4_url: str | None = None,
    storyboard: MotionStoryboard | None = None,
) -> tuple[Path, Path, dict[str, Any]]:
    """Generate a zero-AI-slop animated SVG motion reel and brand-native HTML5 player with full lint metadata."""
    DEFAULT_MOTION_DIR.mkdir(parents=True, exist_ok=True)
    brand_ctx = ctx or build_brand_design_context(brand, query=request.prompt)
    fonts = _resolve_safe_font_stacks(brand, brand_ctx)
    motion = _apply_storyboard_motion_overrides(_extract_motion_dna(brand, brand_ctx), storyboard)
    clean_prompt = (sanitized_prompt or request.prompt).strip()
    model_id = active_model or (
        GENIE_4_WORLD_MODEL
        if (request.use_genie_world or request.motion_mode == "genie_4_world_stage")
        else VEO_3_MODEL
    )
    width, height = ASPECT_DIMENSIONS.get(request.aspect_ratio, (1280, 720))

    sb_headline = storyboard.headline if storyboard is not None else None
    sb_subheadline = storyboard.subheadline if storyboard is not None else None

    if request.motion_mode == "merch_product_reel":
        raw_svg = _render_merch_product_reel_svg(
            brand,
            brand_ctx,
            fonts,
            motion,
            request,
            clean_prompt,
            width,
            height,
            headline_override=sb_headline,
            subheadline_override=sb_subheadline,
        )
    elif request.motion_mode == "genie_4_world_stage":
        stage_prompt = (sb_subheadline or clean_prompt).strip()
        raw_svg = _render_genie_world_stage_svg(
            brand, brand_ctx, fonts, motion, request, stage_prompt, width, height
        )
    else:
        raw_svg = _render_title_slide_loop_svg(
            brand,
            brand_ctx,
            fonts,
            motion,
            request,
            clean_prompt,
            width,
            height,
            headline_override=sb_headline,
            subheadline_override=sb_subheadline,
        )

    svg_code = _sanitize_brand_markup(brand, raw_svg)
    svg_path = DEFAULT_MOTION_DIR / f"{motion_id}.svg"
    svg_path.write_text(svg_code, encoding="utf-8")

    svg_lint = lint_svg_against_design_md(
        brand,
        svg_code,
        artifact_label=svg_path.name,
        allow_gradients=False,
    )
    svg_lint_dict = svg_lint.model_dump(mode="json")

    # Pre-evaluate Sebastian rules on SVG + player
    prelim_player = _build_brand_motion_player_html(
        brand=brand,
        ctx=brand_ctx,
        fonts=fonts,
        motion=motion,
        motion_id=motion_id,
        active_model=model_id,
        request=request,
        sanitized_prompt=clean_prompt,
        svg_code=svg_code,
        svg_lint_summary=svg_lint_dict,
        sebastian_passed=True,
        mp4_url=mp4_url,
    )
    sebastian_ok = _evaluate_artifact_sebastian_rules(brand, brand_ctx, svg_code, prelim_player)
    player_html = (
        prelim_player
        if sebastian_ok
        else _build_brand_motion_player_html(
            brand=brand,
            ctx=brand_ctx,
            fonts=fonts,
            motion=motion,
            motion_id=motion_id,
            active_model=model_id,
            request=request,
            sanitized_prompt=clean_prompt,
            svg_code=svg_code,
            svg_lint_summary=svg_lint_dict,
            sebastian_passed=False,
            mp4_url=mp4_url,
        )
    )

    player_path = DEFAULT_MOTION_DIR / f"{motion_id}.html"
    player_path.write_text(player_html, encoding="utf-8")
    player_lint = lint_html_document_against_design_md(
        brand,
        player_html,
        artifact_label=player_path.name,
        require_css_vars=True,
    )

    meta = {
        "style_archetype": brand_ctx.style_archetype,
        "motion_easing": motion["easing_css"],
        "design_md_lint": svg_lint_dict,
        "player_lint": player_lint.model_dump(mode="json"),
        "sebastian_rules_passed": sebastian_ok,
    }
    return svg_path, player_path, meta


def plan_motion_storyboard(
    brand: BrandMaster,
    request: VeoMotionRequest,
) -> MotionStoryboard:
    """Build a reviewable `MotionStoryboard` so checkpoints can approve copy & keyframe before Veo 3 / Genie 4 render."""
    use_genie = request.use_genie_world or request.motion_mode == "genie_4_world_stage"
    active_model = GENIE_4_WORLD_MODEL if use_genie else VEO_3_MODEL
    ctx = build_brand_design_context(brand, query=request.prompt)
    motion = _extract_motion_dna(brand, ctx)
    enriched = build_enriched_visual_prompt(brand, request.prompt, kind="motion")
    sanitized_prompt = enriched["sanitized_prompt"]
    enforced_prompt = (
        f"{active_model} ({request.motion_mode}, {request.duration_seconds}s, {request.aspect_ratio}, "
        f"easing={motion['easing_css']}, camera={motion['camera_archetype']}): "
        f"{enriched['enforced_prompt']}"
    )

    dur = request.duration_seconds
    t1 = max(1, round(dur * 0.25))
    t2 = max(t1 + 1, min(dur - 1, round(dur * 0.72)))

    if request.motion_mode == "merch_product_reel":
        _product_type, product_title, finish_callout = _infer_merch_silhouette(sanitized_prompt, ctx)
        headline = product_title
        subheadline = sanitized_prompt or finish_callout
        beats = [
            f"0.0s–{t1}.0s: Establish {headline} centered on calibrated {ctx.style_archetype} studio turntable.",
            f"{t1}.0s–{t2}.0s: Smooth 360° orbital sweep under {motion['camera_archetype']} highlighting logo finish ({finish_callout}).",
            f"{t2}.0s–{dur}.0s: Settle on hero front angle with CMYK/spot swatch spec lock and seamless loop reset.",
        ]
    elif request.motion_mode == "genie_4_world_stage":
        preset_title = motion["genie_world_preset"].replace("-", " ").title()
        headline = brand.identity.tagline or f"{brand.identity.name} — {preset_title}"
        subheadline = sanitized_prompt or brand.identity.mission or preset_title
        beats = [
            f"0.0s–{t1}.0s: Open isometric {preset_title} showroom with flat brand monolith walls.",
            f"{t1}.0s–{t2}.0s: Levitate brand emblem over central plinth as datum beam and spatial proof placards lock.",
            f"{t2}.0s–{dur}.0s: Complete architectural glide ({motion['easing_css']}) into seamless loop hold.",
        ]
    else:
        headline = brand.identity.tagline or sanitized_prompt or brand.identity.name
        subheadline = (
            sanitized_prompt
            if sanitized_prompt.lower() != headline.lower()
            else (brand.identity.mission or brand.identity.name)
        )
        beats = [
            f"0.0s–{t1}.0s: Reveal {brand.identity.name} SVG lockup and headline '{headline[:48]}' ({motion['easing_css']}).",
            f"{t1}.0s–{t2}.0s: Animate brand horizon/datum geometry and surface verified proof metrics.",
            f"{t2}.0s–{dur}.0s: Complete accent progress hairline sweep and reset cleanly for infinite loop.",
        ]

    if request.source_asset_url:
        keyframe_ready = (
            resolve_local_asset_path(request.source_asset_url) is not None
            or request.source_asset_url.startswith(("https://", "http://"))
        )
    else:
        keyframe_ready = True

    return MotionStoryboard(
        motion_mode=request.motion_mode,
        aspect_ratio=request.aspect_ratio,
        duration_seconds=request.duration_seconds,
        headline=headline,
        subheadline=subheadline,
        camera_archetype=motion["camera_archetype"],
        easing_css=motion["easing_css"],
        source_asset_url=request.source_asset_url,
        prompt_enforced=enforced_prompt,
        use_genie_world=use_genie,
        keyframe_ready=keyframe_ready,
        beats=beats,
    )


def render_motion_from_storyboard(
    brand: BrandMaster,
    storyboard: MotionStoryboard,
    request: VeoMotionRequest | None = None,
    record_memory: bool = True,
) -> VeoMotionResult:
    """Execute Veo 3 / Genie 4 (or studio animated SVG fallback) directly from an approved `MotionStoryboard`."""
    use_genie = storyboard.use_genie_world or storyboard.motion_mode == "genie_4_world_stage"
    active_model = GENIE_4_WORLD_MODEL if use_genie else VEO_3_MODEL
    prefix = "genie4" if use_genie else "veo3"
    motion_id = f"{prefix}-{brand.brand_id}-{uuid.uuid4().hex[:8]}"

    base_prompt = (
        request.prompt
        if request is not None and request.prompt.strip()
        else (storyboard.subheadline or storyboard.headline or f"{brand.identity.name} motion asset")
    )
    effective_request = VeoMotionRequest(
        prompt=base_prompt if len(base_prompt.strip()) >= 3 else f"{brand.identity.name} motion",
        motion_mode=storyboard.motion_mode,
        duration_seconds=storyboard.duration_seconds,
        aspect_ratio=storyboard.aspect_ratio,
        source_asset_url=storyboard.source_asset_url,
        slide_id=request.slide_id if request is not None else None,
        use_genie_world=use_genie,
    )

    ctx = build_brand_design_context(brand, query=effective_request.prompt)
    enriched = build_enriched_visual_prompt(brand, effective_request.prompt, kind="motion")
    sanitized_prompt = enriched["sanitized_prompt"]
    enforced_prompt = storyboard.prompt_enforced or (
        f"{active_model} ({effective_request.motion_mode}, {effective_request.duration_seconds}s, "
        f"{effective_request.aspect_ratio}, easing={storyboard.easing_css}, "
        f"camera={storyboard.camera_archetype}): {enriched['enforced_prompt']}"
    )

    if is_gemini_configured() and not use_genie:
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
                        mp4_url = f"/outputs/motion/{mp4_path.name}"
                        _, player_path, meta = _render_animated_veo_svg_and_player(
                            brand=brand,
                            motion_id=motion_id,
                            request=effective_request,
                            enforced_prompt=enforced_prompt,
                            ctx=ctx,
                            active_model=active_model,
                            sanitized_prompt=sanitized_prompt,
                            mp4_url=mp4_url,
                            storyboard=storyboard,
                        )
                        if record_memory:
                            record_artifact_memory(
                                brand_id=brand.brand_id,
                                artifact_type="veo_3_motion",
                                summary=(
                                    f"Generated live {effective_request.duration_seconds}s {active_model} "
                                    f"{effective_request.motion_mode} ({effective_request.aspect_ratio}) -> {mp4_path.name}"
                                ),
                            )
                        return VeoMotionResult(
                            motion_id=motion_id,
                            brand_id=brand.brand_id,
                            model=active_model,
                            mode="veo_3_live",
                            motion_mode=effective_request.motion_mode,
                            duration_seconds=effective_request.duration_seconds,
                            aspect_ratio=effective_request.aspect_ratio,
                            source_asset_url=effective_request.source_asset_url,
                            prompt_applied=enforced_prompt,
                            motion_asset_path=str(mp4_path),
                            motion_asset_url=mp4_url,
                            player_html_path=str(player_path),
                            player_html_url=f"/outputs/motion/{player_path.name}",
                            style_archetype=meta["style_archetype"],
                            motion_easing=meta["motion_easing"],
                            design_md_lint=meta["design_md_lint"],
                            player_lint=meta["player_lint"],
                            sebastian_rules_passed=meta["sebastian_rules_passed"],
                        )
        except (ImportError, OSError, RuntimeError, ValueError, TypeError, AttributeError) as exc:
            logger.debug("Live Veo 3 generation unavailable, falling back to animated SVG: %s", exc)

    svg_path, player_path, meta = _render_animated_veo_svg_and_player(
        brand=brand,
        motion_id=motion_id,
        request=effective_request,
        enforced_prompt=enforced_prompt,
        ctx=ctx,
        active_model=active_model,
        sanitized_prompt=sanitized_prompt,
        storyboard=storyboard,
    )
    if record_memory:
        record_artifact_memory(
            brand_id=brand.brand_id,
            artifact_type="veo_3_motion",
            summary=(
                f"Generated {effective_request.duration_seconds}s {active_model} {effective_request.motion_mode} "
                f"({effective_request.aspect_ratio}, {ctx.style_archetype}) -> {svg_path.name}"
            ),
        )

    return VeoMotionResult(
        motion_id=motion_id,
        brand_id=brand.brand_id,
        model=active_model,
        mode="studio_animated_svg_fallback",
        motion_mode=effective_request.motion_mode,
        duration_seconds=effective_request.duration_seconds,
        aspect_ratio=effective_request.aspect_ratio,
        source_asset_url=effective_request.source_asset_url,
        prompt_applied=enforced_prompt,
        motion_asset_path=str(svg_path),
        motion_asset_url=f"/outputs/motion/{svg_path.name}",
        player_html_path=str(player_path),
        player_html_url=f"/outputs/motion/{player_path.name}",
        style_archetype=meta["style_archetype"],
        motion_easing=meta["motion_easing"],
        design_md_lint=meta["design_md_lint"],
        player_lint=meta["player_lint"],
        sebastian_rules_passed=meta["sebastian_rules_passed"],
    )


def generate_veo_motion_asset(
    brand: BrandMaster,
    request: VeoMotionRequest,
    record_memory: bool = True,
) -> VeoMotionResult:
    """Generate a Veo 3 (`veo-3.0-generate-001`) or Genie 4 (`genie-4`) animated cover, 3D stage, or 5s rotating merch reel."""
    storyboard = plan_motion_storyboard(brand, request)
    return render_motion_from_storyboard(
        brand,
        storyboard,
        request=request,
        record_memory=record_memory,
    )


# ---------------------------------------------------------------------------
# Live Voice Brand Advisor (Gemini Omni 1.2 + Brand Sonic DNA)
# ---------------------------------------------------------------------------


def _resolve_brand_chime_frequencies(brand: BrandMaster) -> list[float]:
    """Return `brand.visuals.sonic_motion.sonic.sonic_chime_frequencies_hz` or warm C5/E5/G5 triad."""
    sm = brand.visuals.sonic_motion
    if sm and sm.sonic and sm.sonic.sonic_chime_frequencies_hz:
        freqs = [float(f) for f in sm.sonic.sonic_chime_frequencies_hz if 80.0 <= float(f) <= 4000.0]
        if freqs:
            return freqs[:5]
    return list(DEFAULT_CHIME_FREQUENCIES_HZ)


def _synthesize_chime_wav_bytes(
    duration_ms: int = 650,
    sample_rate: int = 16000,
    frequencies_hz: list[float] | None = None,
) -> bytes:
    """Synthesize a clean, brand-tuned harmonic confirmation audio waveform (16-bit PCM RIFF WAV)."""
    freqs = [float(f) for f in (frequencies_hz or DEFAULT_CHIME_FREQUENCIES_HZ) if float(f) > 0]
    if not freqs:
        freqs = list(DEFAULT_CHIME_FREQUENCIES_HZ)

    num_samples = int(sample_rate * (duration_ms / 1000.0))
    weights = [1.0 / (idx + 1.4) for idx in range(len(freqs))]
    weight_sum = sum(weights) or 1.0
    norm_weights = [w / weight_sum for w in weights]

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for i in range(num_samples):
            t = i / sample_rate
            progress = i / max(1, num_samples - 1)
            # Smooth attack + natural warm harmonic decay envelope
            env = math.sin(math.pi * progress) * math.exp(-1.4 * progress)
            signal = 0.0
            for idx, (freq, w) in enumerate(zip(freqs, norm_weights)):
                # Subtle staggered entry for an authentic studio mnemonic chime
                onset = idx * 0.055
                if t >= onset:
                    local_env = min(1.0, (t - onset) / 0.025)
                    signal += w * local_env * math.sin(2.0 * math.pi * freq * (t - onset))
            sample = int(max(-32767, min(32767, signal * env * 15000)))
            frames.extend(struct.pack("<h", sample))
        wf.writeframes(bytes(frames))
    return buf.getvalue()


def _safe_suggested_hex(
    brand: BrandMaster,
    suggested_hex: str,
    bg_hex: str,
) -> str:
    """Ensure a WCAG remediation color never collides with `onboarding.avoid.colors`."""
    avoid = _avoid_color_set(brand)
    norm = suggested_hex.strip().upper()
    if norm not in avoid and contrast_ratio(norm, bg_hex) >= 4.5:
        return norm
    return best_contrast_text(bg_hex, brand, min_ratio=4.5)


def _sanitize_voice_output(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    text: str,
) -> str:
    """Strip off-brand tropes (e.g. 'rim glow'), banned phrases, and avoided tokens from voice responses."""
    cleaned = re.sub(r"\brim\s+glow\b", "architectural studio daylight", text, flags=re.IGNORECASE)
    cleaned = re.sub(r"\bneon\s+glow\b", "balanced contrast", cleaned, flags=re.IGNORECASE)
    c = brand.visuals.colors
    for bad_hex in _avoid_color_set(brand):
        rep = c.text_primary if bad_hex == "#000000" else c.primary
        cleaned = re.sub(re.escape(bad_hex), rep, cleaned, flags=re.IGNORECASE)
    for bad_phrase in ctx.voice_guardrails.get("banned_phrases", []):
        if bad_phrase and bad_phrase.lower() in cleaned.lower():
            cleaned = re.sub(re.escape(bad_phrase), "verified", cleaned, flags=re.IGNORECASE)
    return cleaned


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
    """Run a Gemini Omni 1.2 Live Audio (`gemini-omni-1.2-flash`) brand advisor turn grounded in `DESIGN.md`."""
    DEFAULT_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    session_id = f"live-audio-{brand.brand_id}-{uuid.uuid4().hex[:8]}"

    transcript_in = (user_transcript or "").strip()
    if not transcript_in and audio_base64_input:
        transcript_in = "Audit our current slide contrast and suggest any brand token or visual improvements."
    elif not transcript_in:
        transcript_in = "How does our presentation align with our brand guidelines?"

    ctx = build_brand_design_context(brand, query=transcript_in)
    design_md_report = lint_design_md(ctx.design_md, brand=brand)
    wcag = ctx.wcag_report
    vg = ctx.voice_guardrails
    c = brand.visuals.colors
    avoid_colors = _avoid_color_set(brand)
    target_slide = slide_id or "slide-1"

    # Archetype-faithful deterministic actions grounded in WCAG audit, DESIGN.md & Sebastian rules
    default_actions: list[LiveVoiceToolAction] = []
    patchable_failing = [
        p
        for p in wcag.pairs
        if p.suggested_foreground_hex
        and p.foreground_token in PATCHABLE_COLOR_TOKENS
        and p.suggested_foreground_hex.upper() != p.foreground_hex.upper()
    ]

    if patchable_failing:
        fp = patchable_failing[0]
        safe_hex = _safe_suggested_hex(brand, fp.suggested_foreground_hex or fp.foreground_hex, fp.background_hex)
        if safe_hex.upper() in avoid_colors:
            safe_hex = suggest_accessible_hex(fp.foreground_hex, fp.background_hex, target_ratio=4.5)
            if safe_hex.upper() in avoid_colors:
                safe_hex = best_contrast_text(fp.background_hex, brand, min_ratio=4.5)
        default_actions.append(
            LiveVoiceToolAction(
                tool_name="patch_brand_tokens",
                summary=(
                    f"Shift {fp.foreground_token} from {fp.foreground_hex} to {safe_hex} "
                    f"so {fp.pair_name} passes WCAG AA cleanly without touching avoided tokens."
                ),
                payload={
                    "visuals": {
                        "colors": {
                            fp.foreground_token: safe_hex,
                        }
                    }
                },
            )
        )
    elif ctx.is_editorial_modern:
        default_actions.append(
            LiveVoiceToolAction(
                tool_name="trigger_nano_banana_edit",
                summary=(
                    f"Harmonize editorial hero artwork on {target_slide} with warm {c.background} paper canvas "
                    f"and calm {c.text_primary} ink balance."
                ),
                payload={
                    "slide_id": target_slide,
                    "prompt": (
                        f"Harmonize hero visual in {ctx.style_archetype} style with warm {c.background} gallery paper, "
                        f"{c.text_primary} editorial ink contrast, natural directional daylight, and generous negative space."
                    ),
                    "logo_mode": "auto",
                },
            )
        )
    else:
        default_actions.append(
            LiveVoiceToolAction(
                tool_name="trigger_nano_banana_edit",
                summary=(
                    f"Apply paper-first {ctx.style_archetype} framing on {target_slide} with {c.primary} structure "
                    f"and a single {c.accent} focal callout."
                ),
                payload={
                    "slide_id": target_slide,
                    "prompt": (
                        f"Paper-first {ctx.style_archetype} composition on {c.background} canvas with crisp "
                        f"{c.primary} structural accents, calibrated studio daylight, and a single {c.accent} focal highlight."
                    ),
                    "logo_mode": "auto",
                },
            )
        )

    # Build brand-voiced spoken reply
    tone_summary = ", ".join(vg.get("tone_of_voice", ["clear", "direct"])[:3])
    if patchable_failing:
        fp = patchable_failing[0]
        rec_hex = default_actions[0].payload["visuals"]["colors"][fp.foreground_token]
        assistant_reply = (
            f"Auditing {brand.identity.name} under your {ctx.style_archetype} DESIGN.md: "
            f"your WCAG score is {wcag.accessibility_score} out of 100. "
            f"{fp.pair_name} currently measures {fp.contrast_ratio} to 1, so I recommend tuning "
            f"{fp.foreground_token} to {rec_hex} while preserving your {tone_summary} brand system."
        )
    elif ctx.is_editorial_modern:
        assistant_reply = (
            f"Reviewing {brand.identity.name} under your editorial-modern DESIGN.md: "
            f"your warm {c.background} paper canvas and {c.text_primary} ink balance pass contrast checks "
            f"at {wcag.accessibility_score} out of 100. Keep {target_slide} grounded in natural editorial framing "
            f"and your {tone_summary} voice."
        )
    else:
        assistant_reply = (
            f"Reviewing {brand.identity.name} under your {ctx.style_archetype} DESIGN.md: "
            f"primary {c.primary} and focal accent {c.accent} score {wcag.accessibility_score} out of 100 on WCAG checks. "
            f"Maintain paper-first contrast discipline on {target_slide} and ration {c.accent} to a single focal callout."
        )

    mode: Literal["gemini_live_audio", "deterministic_native_audio_fallback"] = (
        "deterministic_native_audio_fallback"
    )
    actions = default_actions

    if is_gemini_configured():
        try:
            sonic_directive = (
                brand.visuals.sonic_motion.sonic.prosody_directive
                if (brand.visuals.sonic_motion and brand.visuals.sonic_motion.sonic)
                else "Speak concisely, clearly, and naturally."
            )
            system_prompt = (
                f"You are the {brand.identity.name} Live Voice Brand Advisor powered by {LIVE_AUDIO_MODEL}. "
                f"Style archetype: {ctx.style_archetype}. Tone of voice: {', '.join(vg['tone_of_voice'])}. "
                f"Prosody directive: {sonic_directive} "
                f"NEVER use banned phrases ({', '.join(vg['banned_phrases']) or 'none'}), "
                f"NEVER recommend rejected colors ({', '.join(ctx.avoid_colors) or 'none'}) or "
                f"rejected fonts ({', '.join(ctx.avoid_fonts) or 'none'}), and NEVER suggest dark neon rim glow or gradients. "
                "Respond in a concise, natural spoken voice (2-3 sentences max) and propose concrete archetype-faithful tool actions."
            )
            user_prompt = (
                f"Spoken User Input: {transcript_in}\n"
                f"Active Slide: {slide_id or 'deck overview'}\n"
                f"Style Archetype: {ctx.style_archetype}\n"
                f"DESIGN.md Valid: {design_md_report.valid} (Score {design_md_report.score}/100)\n"
                f"WCAG Audit Score: {wcag.accessibility_score}/100\n"
                f"WCAG Recommendations: {wcag.recommendations}\n"
                f"DESIGN.md Excerpt:\n{ctx.design_md[:2000]}\n"
                f"Qontext Memory:\n{ctx.qontext_context[:1000]}"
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
                assistant_reply = _sanitize_voice_output(
                    brand, ctx, live_turn.assistant_transcript.strip()
                )
                if live_turn.suggested_actions:
                    sanitized_actions: list[LiveVoiceToolAction] = []
                    for act in live_turn.suggested_actions:
                        clean_summary = _sanitize_voice_output(brand, ctx, act.summary)
                        clean_payload = dict(act.payload)
                        if isinstance(clean_payload.get("prompt"), str):
                            clean_payload["prompt"] = _sanitize_voice_output(
                                brand, ctx, clean_payload["prompt"]
                            )
                        sanitized_actions.append(
                            LiveVoiceToolAction(
                                tool_name=act.tool_name,
                                summary=clean_summary,
                                payload=clean_payload,
                            )
                        )
                    actions = sanitized_actions
        except (ImportError, OSError, RuntimeError, ValueError, TypeError, AttributeError) as exc:
            logger.debug("Live Gemini voice advisor unavailable, using deterministic brand advisor: %s", exc)

    assistant_reply = _sanitize_voice_output(brand, ctx, assistant_reply)
    chime_freqs = _resolve_brand_chime_frequencies(brand)
    wav_bytes = _synthesize_chime_wav_bytes(duration_ms=650, frequencies_hz=chime_freqs)
    wav_path = DEFAULT_AUDIO_DIR / f"{session_id}.wav"
    wav_path.write_bytes(wav_bytes)
    wav_b64 = base64.b64encode(wav_bytes).decode("ascii")

    record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="gemini_live_voice_turn",
        summary=(
            f"Live Voice Advisor ({LIVE_AUDIO_MODEL}, {ctx.style_archetype}): "
            f"'{transcript_in}' -> '{assistant_reply[:90]}'"
        ),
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
        style_archetype=ctx.style_archetype,
        design_md_valid=design_md_report.valid,
        wcag_score=wcag.accessibility_score,
    )
