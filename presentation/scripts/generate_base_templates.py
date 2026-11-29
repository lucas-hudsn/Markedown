"""Generate & Verify Markedown's 12 Curated Studio Blank Base Templates (`presentation/scripts/generate_base_templates.py`).

Produces crisp, photographic-studio-clean blank product & device PNGs plus
`presentation/assets/base_templates/manifest.json` with exact normalized `print_zone`
and `recolorable_region` coordinates.

Usage:
    .venv/bin/python presentation/scripts/generate_base_templates.py
    .venv/bin/python presentation/scripts/generate_base_templates.py --verify
    .venv/bin/python presentation/scripts/generate_base_templates.py --live
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import logging
import math
import os
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from PIL import Image, ImageChops, ImageDraw, ImageFilter

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.assets.base_catalog import (
    BUILTIN_BASE_TEMPLATES_DIR,
    BaseTemplateCatalog,
    BaseTemplateEntry,
    PrintZoneSpec,
)
from src.security import resolve_contained_path

logger = logging.getLogger(__name__)

LIGHT_CYCLORAMA = (244, 242, 238)  # #F4F2EE
DARK_CYCLORAMA = (236, 234, 229)  # #ECEAE5


# ---------------------------------------------------------------------------
# Reusable Studio Rendering Primitives (Pure Python + Pillow)
# ---------------------------------------------------------------------------


def _clamp(v: float) -> int:
    return max(0, min(255, round(v)))


def _shift_rgb(rgb: tuple[int, int, int], delta: int) -> tuple[int, int, int]:
    return (_clamp(rgb[0] + delta), _clamp(rgb[1] + delta), _clamp(rgb[2] + delta))


def _sample_cubic(
    p0: tuple[float, float],
    p1: tuple[float, float],
    p2: tuple[float, float],
    p3: tuple[float, float],
    steps: int = 24,
) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    for i in range(1, steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = (mt**3) * p0[0] + 3 * (mt**2) * t * p1[0] + 3 * mt * (t**2) * p2[0] + (t**3) * p3[0]
        y = (mt**3) * p0[1] + 3 * (mt**2) * t * p1[1] + 3 * mt * (t**2) * p2[1] + (t**3) * p3[1]
        pts.append((x, y))
    return pts


def _make_cyclorama(
    width: int,
    height: int,
    base_rgb: tuple[int, int, int],
    *,
    floor_y_ratio: float | None = None,
) -> Image.Image:
    """Create a soft neutral studio cyclorama sweep with ultra-subtle overhead lighting."""
    img = Image.new("RGB", (width, height), base_rgb)

    # Subtle vertical studio sweep falloff (<= 4 RGB units so backdrop detection stays crisp)
    strip = Image.new("RGB", (1, height))
    px = strip.load()
    for y in range(height):
        t = y / max(1, height - 1)
        lift = round(math.sin(math.pi * (1.0 - t * 0.85)) * 2.5 - t * 2.5)
        if floor_y_ratio is not None and t >= floor_y_ratio:
            ft = min(1.0, (t - floor_y_ratio) / max(0.01, 1.0 - floor_y_ratio))
            lift -= round(3.0 * (1.0 - ft * 0.4))
        px[0, y] = _shift_rgb(base_rgb, lift)
    bg = strip.resize((width, height), Image.Resampling.BILINEAR)
    img.paste(bg)

    if floor_y_ratio is not None:
        fy = int(height * floor_y_ratio)
        overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        od = ImageDraw.Draw(overlay, "RGBA")
        od.line([(0, fy), (width, fy)], fill=(0, 0, 0, 14), width=2)
        overlay = overlay.filter(ImageFilter.GaussianBlur(radius=3))
        img = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")
    return img.convert("RGBA")


def _add_soft_shadow(
    canvas: Image.Image,
    mask: Image.Image,
    *,
    offset: tuple[int, int] = (12, 24),
    blur: float = 26.0,
    opacity: float = 0.20,
) -> Image.Image:
    """Cast a photographic Gaussian-blurred contact/ambient shadow from a silhouette mask."""
    w, h = canvas.size
    shifted = Image.new("L", (w, h), 0)
    shifted.paste(mask, offset)
    blurred = shifted.filter(ImageFilter.GaussianBlur(radius=blur))
    shadow_alpha = blurred.point(lambda a: round(a * opacity))
    shadow_layer = Image.new("RGBA", (w, h), (22, 20, 18, 0))
    shadow_layer.putalpha(shadow_alpha)
    return Image.alpha_composite(canvas, shadow_layer)


def _add_ground_ellipse_shadow(
    canvas: Image.Image,
    bbox: tuple[int, int, int, int],
    *,
    blur: float = 18.0,
    opacity: float = 0.24,
) -> Image.Image:
    w, h = canvas.size
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer, "RGBA")
    draw.ellipse(list(bbox), fill=(20, 18, 16, round(255 * opacity)))
    layer = layer.filter(ImageFilter.GaussianBlur(radius=blur))
    return Image.alpha_composite(canvas, layer)


def _make_weave_texture(
    width: int,
    height: int,
    *,
    tile_size: int = 32,
    strength: int = 4,
    mode: Literal["cotton", "canvas", "linen", "matte"] = "cotton",
) -> Image.Image:
    """Build a deterministic tileable micro-grain/weave luminance offset image centered at 128."""
    tile = Image.new("L", (tile_size, tile_size), 128)
    px = tile.load()
    for y in range(tile_size):
        for x in range(tile_size):
            if mode == "canvas":
                v = ((x % 4 == 0) * 1.0 - (y % 4 == 2) * 0.9) + math.sin(x * 1.57 + y * 0.78) * 0.6
            elif mode == "linen":
                v = ((x % 3 == 0) * 0.9 - (y % 5 == 0) * 1.0) + math.sin((x + y) * 0.9) * 0.5
            elif mode == "matte":
                v = math.sin(x * 12.9898 + y * 78.233) * 0.85
            else:  # cotton knit
                v = math.sin(y * 1.57) * 0.7 + math.cos(x * 2.09) * 0.45
            px[x, y] = _clamp(128 + v * strength)

    out = Image.new("L", (width, height), 128)
    for y in range(0, height, tile_size):
        for x in range(0, width, tile_size):
            out.paste(tile, (x, y))
    return out


def _apply_volumetric_shading(
    body_rgba: Image.Image,
    mask: Image.Image,
    *,
    profile_fn: Callable[[float], float],
    vertical_fn: Callable[[float], float] | None = None,
    texture_mode: Literal["cotton", "canvas", "linen", "matte"] = "cotton",
    texture_strength: int = 3,
    region_bbox: tuple[int, int, int, int] | None = None,
) -> Image.Image:
    """Apply directional studio lighting + subtle surface grain strictly inside `mask`."""
    w, h = body_rgba.size
    x0, y0, x1, y1 = region_bbox or (mask.getbbox() or (0, 0, w, h))
    rw, rh = max(1, x1 - x0), max(1, y1 - y0)

    h_strip = Image.new("L", (w, 1), 128)
    hpx = h_strip.load()
    for x in range(w):
        u = max(0.0, min(1.0, (x - x0) / rw))
        hpx[x, 0] = _clamp(128.0 + profile_fn(u))
    h_light = h_strip.resize((w, h), Image.Resampling.BILINEAR)

    if vertical_fn is not None:
        v_strip = Image.new("L", (1, h), 128)
        vpx = v_strip.load()
        for y in range(h):
            v = max(0.0, min(1.0, (y - y0) / rh))
            vpx[0, y] = _clamp(128.0 + vertical_fn(v))
        v_light = v_strip.resize((w, h), Image.Resampling.BILINEAR)
        light_l = ImageChops.blend(h_light, v_light, 0.35)
    else:
        light_l = h_light

    if texture_strength > 0:
        tex = _make_weave_texture(w, h, strength=texture_strength, mode=texture_mode)
        light_l = ImageChops.blend(light_l, tex, 0.25)

    hi_l = light_l.point(lambda v: _clamp((v - 128) * 1.45) if v > 128 else 0)
    sh_l = light_l.point(lambda v: _clamp((128 - v) * 1.45) if v < 128 else 0)

    hi_masked = ImageChops.darker(hi_l, mask)
    sh_masked = ImageChops.darker(sh_l, mask)

    hi_layer = Image.new("RGBA", (w, h), (255, 253, 249, 0))
    hi_layer.putalpha(hi_masked)
    sh_layer = Image.new("RGBA", (w, h), (16, 15, 14, 0))
    sh_layer.putalpha(sh_masked)

    out = Image.alpha_composite(body_rgba, sh_layer)
    out = Image.alpha_composite(out, hi_layer)
    return out


def _draw_dashed_polyline(
    draw: ImageDraw.ImageDraw,
    pts: list[tuple[float, float]],
    *,
    fill: tuple[int, int, int, int],
    width: int = 2,
    dash: int = 7,
    gap: int = 5,
) -> None:
    """Draw realistic topstitch seam lines along a polyline."""
    if len(pts) < 2:
        return
    step = dash + gap
    carry = 0.0
    for i in range(len(pts) - 1):
        x0, y0 = pts[i]
        x1, y1 = pts[i + 1]
        seg_len = math.hypot(x1 - x0, y1 - y0)
        if seg_len < 0.5:
            continue
        dx = (x1 - x0) / seg_len
        dy = (y1 - y0) / seg_len
        dist = 0.0
        while dist < seg_len:
            phase = (carry + dist) % step
            if phase < dash:
                end_d = min(seg_len, dist + (dash - phase))
                draw.line(
                    [(x0 + dx * dist, y0 + dy * dist), (x0 + dx * end_d, y0 + dy * end_d)],
                    fill=fill,
                    width=width,
                )
                dist = end_d
            else:
                dist = min(seg_len, dist + (step - phase))
        carry = (carry + seg_len) % step


def _draw_garment_folds(
    canvas: Image.Image,
    mask: Image.Image,
    folds: list[tuple[list[tuple[float, float]], int, tuple[int, int, int, int], float]],
) -> Image.Image:
    """Paint soft Gaussian-blurred fabric drape highlights & shadows clipped to `mask`."""
    w, h = canvas.size
    acc = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for pts, stroke_w, rgba, blur_r in folds:
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        ImageDraw.Draw(layer, "RGBA").line(pts, fill=rgba, width=stroke_w, joint="curve")
        layer = layer.filter(ImageFilter.GaussianBlur(radius=blur_r))
        acc = Image.alpha_composite(acc, layer)
    clipped_a = ImageChops.darker(acc.getchannel("A"), mask)
    acc.putalpha(clipped_a)
    return Image.alpha_composite(canvas, acc)


def _composite_detail_layer(
    target: Image.Image,
    detail: Image.Image,
    clip_mask: Image.Image | None = None,
) -> Image.Image:
    """Safely alpha-composite a transparent RGBA detail overlay onto `target` without punching alpha holes."""
    if clip_mask is not None:
        detail = detail.copy()
        detail.putalpha(ImageChops.darker(detail.getchannel("A"), clip_mask))
    return Image.alpha_composite(target, detail)


# ---------------------------------------------------------------------------
# Individual Studio Blank Renderers (12 Curated Base Templates)
# ---------------------------------------------------------------------------


def _render_tshirt(variant: Literal["light", "dark"]) -> Image.Image:
    """Render a heavyweight boxy studio crewneck t-shirt (1024x1024) at 2x anti-aliased quality."""
    w, h = 1024, 1024
    is_dark = variant == "dark"
    bg_rgb = DARK_CYCLORAMA if is_dark else LIGHT_CYCLORAMA
    body_rgb = (47, 50, 56) if is_dark else (224, 221, 214)
    inner_neck_rgb = (31, 34, 39) if is_dark else (200, 196, 188)
    rib_rgb = (54, 57, 64) if is_dark else (216, 213, 206)
    stitch_col = (74, 78, 86, 130) if is_dark else (172, 168, 160, 135)

    canvas = _make_cyclorama(w, h, bg_rgb)

    pts: list[tuple[float, float]] = [(412, 138)]
    pts.extend(_sample_cubic((412, 138), (346, 152), (274, 174), (218, 216), 24))
    pts.extend(_sample_cubic((218, 216), (170, 260), (132, 330), (104, 418), 24))
    pts.extend(_sample_cubic((104, 418), (154, 444), (212, 462), (266, 474), 16))
    pts.extend(_sample_cubic((266, 474), (284, 434), (288, 404), (286, 432), 12))
    pts.extend(_sample_cubic((286, 432), (278, 565), (274, 725), (270, 882), 28))
    pts.extend(_sample_cubic((270, 882), (388, 902), (636, 902), (754, 882), 28))
    pts.extend(_sample_cubic((754, 882), (750, 725), (746, 565), (738, 432), 28))
    pts.extend(_sample_cubic((738, 432), (736, 404), (740, 434), (758, 474), 12))
    pts.extend(_sample_cubic((758, 474), (812, 462), (870, 444), (920, 418), 16))
    pts.extend(_sample_cubic((920, 418), (892, 330), (854, 260), (806, 216), 24))
    pts.extend(_sample_cubic((806, 216), (750, 174), (678, 152), (612, 138), 24))
    pts.extend(_sample_cubic((612, 138), (562, 154), (462, 154), (412, 138), 20))

    mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(mask_2x).polygon([(x * 2, y * 2) for x, y in pts], fill=255)
    mask = mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    canvas = _add_soft_shadow(canvas, mask, offset=(16, 26), blur=30.0, opacity=0.19 if is_dark else 0.14)
    canvas = _add_soft_shadow(canvas, mask, offset=(4, 9), blur=10.0, opacity=0.14 if is_dark else 0.10)

    body = Image.new("RGBA", (w, h), (*body_rgb, 255))
    body.putalpha(mask)
    body = _apply_volumetric_shading(
        body,
        mask,
        profile_fn=lambda u: math.sin(u * math.pi) * 16.0 - (u - 0.38) * 20.0,
        vertical_fn=lambda v: (0.42 - v) * 18.0,
        texture_mode="cotton",
        texture_strength=4,
    )

    sh_alpha = 52 if is_dark else 34
    hi_alpha = 34 if is_dark else 26
    body = _draw_garment_folds(
        body,
        mask,
        [
            ([(288, 424), (318, 515), (304, 650)], 22, (10, 10, 12, sh_alpha), 20.0),
            ([(736, 424), (706, 520), (722, 665)], 24, (10, 10, 12, sh_alpha + 10), 22.0),
            ([(422, 240), (404, 520), (398, 845)], 36, (255, 255, 252, hi_alpha), 28.0),
            ([(618, 255), (636, 540), (654, 855)], 28, (14, 14, 16, sh_alpha - 6), 24.0),
            ([(206, 255), (168, 345), (156, 412)], 20, (255, 255, 252, hi_alpha), 16.0),
            ([(818, 255), (854, 348), (866, 412)], 22, (12, 12, 14, sh_alpha), 18.0),
        ],
    )

    # Render collar, ribbing, neck tag & topstitching onto dedicated transparent overlay
    detail = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(detail, "RGBA")

    neck_back = [(412, 138)]
    neck_back.extend(_sample_cubic((412, 138), (462, 154), (562, 154), (612, 138), 20))
    neck_back.extend(_sample_cubic((612, 138), (590, 212), (434, 212), (412, 138), 24))
    draw.polygon(neck_back, fill=(*inner_neck_rgb, 255))

    draw.rounded_rectangle(
        [488, 158, 536, 178],
        radius=2,
        fill=(*_shift_rgb(inner_neck_rgb, 14 if is_dark else -12), 230),
    )

    collar_outer = [(392, 143)]
    collar_outer.extend(_sample_cubic((392, 143), (426, 236), (598, 236), (632, 143), 30))
    collar_inner = _sample_cubic((612, 138), (586, 206), (438, 206), (412, 138), 30)
    collar_poly = collar_outer + [(612, 138)] + collar_inner
    draw.polygon(collar_poly, fill=(*rib_rgb, 255), outline=(*_shift_rgb(rib_rgb, -16), 190))

    rib_tick_col = (*_shift_rgb(rib_rgb, -14), 125)
    for i in range(2, len(collar_outer) - 2, 2):
        ox, oy = collar_outer[i]
        ix, iy = collar_inner[len(collar_inner) - 1 - min(i, len(collar_inner) - 1)]
        draw.line([(ox, oy), (ix, iy)], fill=rib_tick_col, width=1)

    _draw_dashed_polyline(draw, collar_outer[1:], fill=stitch_col, width=2, dash=6, gap=4)
    left_hem = _sample_cubic((116, 396), (164, 420), (218, 438), (272, 450), 16)
    right_hem = _sample_cubic((752, 450), (806, 438), (860, 420), (908, 396), 16)
    bottom_seam = _sample_cubic((273, 858), (388, 878), (636, 878), (751, 858), 24)
    _draw_dashed_polyline(draw, left_hem, fill=stitch_col, width=2, dash=7, gap=5)
    _draw_dashed_polyline(draw, right_hem, fill=stitch_col, width=2, dash=7, gap=5)
    _draw_dashed_polyline(draw, bottom_seam, fill=stitch_col, width=2, dash=7, gap=5)

    body = _composite_detail_layer(body, detail, mask)
    return Image.alpha_composite(canvas, body).convert("RGB")


def _render_hoodie_dark() -> Image.Image:
    """Render a heavyweight charcoal studio pullover hoodie (1024x1024)."""
    w, h = 1024, 1024
    bg_rgb = DARK_CYCLORAMA
    body_rgb = (45, 48, 54)
    hood_inner_rgb = (24, 26, 30)
    rib_rgb = (38, 41, 47)
    stitch_col = (72, 76, 84, 120)

    canvas = _make_cyclorama(w, h, bg_rgb)

    pts: list[tuple[float, float]] = [(372, 184)]
    pts.extend(_sample_cubic((372, 184), (392, 92), (456, 68), (512, 68), 20))
    pts.extend(_sample_cubic((512, 68), (568, 68), (632, 92), (652, 184), 20))
    pts.extend(_sample_cubic((652, 184), (732, 198), (804, 224), (846, 276), 22))
    pts.extend(_sample_cubic((846, 276), (894, 418), (924, 610), (930, 816), 28))
    pts.extend(_sample_cubic((930, 816), (886, 834), (842, 834), (804, 818), 14))
    pts.extend(_sample_cubic((804, 818), (788, 650), (770, 502), (748, 408), 22))
    pts.extend(_sample_cubic((748, 408), (754, 578), (750, 745), (736, 908), 26))
    pts.extend(_sample_cubic((736, 908), (612, 922), (412, 922), (288, 908), 24))
    pts.extend(_sample_cubic((288, 908), (274, 745), (270, 578), (276, 408), 26))
    pts.extend(_sample_cubic((276, 408), (254, 502), (236, 650), (220, 818), 22))
    pts.extend(_sample_cubic((220, 818), (182, 834), (138, 834), (94, 816), 14))
    pts.extend(_sample_cubic((94, 816), (100, 610), (130, 418), (178, 276), 28))
    pts.extend(_sample_cubic((178, 276), (220, 224), (292, 198), (372, 184), 22))

    mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(mask_2x).polygon([(x * 2, y * 2) for x, y in pts], fill=255)
    mask = mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    canvas = _add_soft_shadow(canvas, mask, offset=(16, 28), blur=32.0, opacity=0.22)
    canvas = _add_soft_shadow(canvas, mask, offset=(4, 10), blur=10.0, opacity=0.16)

    body = Image.new("RGBA", (w, h), (*body_rgb, 255))
    body.putalpha(mask)
    body = _apply_volumetric_shading(
        body,
        mask,
        profile_fn=lambda u: math.sin(u * math.pi) * 18.0 - (u - 0.36) * 22.0,
        vertical_fn=lambda v: (0.45 - v) * 20.0,
        texture_mode="cotton",
        texture_strength=4,
    )

    body = _draw_garment_folds(
        body,
        mask,
        [
            ([(278, 405), (308, 520), (296, 680)], 24, (10, 10, 12, 62), 20.0),
            ([(746, 405), (716, 525), (728, 690)], 26, (10, 10, 12, 68), 22.0),
            ([(164, 340), (144, 560), (138, 760)], 26, (255, 255, 252, 34), 22.0),
            ([(862, 340), (882, 560), (888, 760)], 26, (10, 10, 12, 58), 22.0),
            ([(425, 270), (412, 540), (410, 810)], 40, (255, 255, 252, 32), 30.0),
            ([(610, 275), (625, 550), (636, 815)], 30, (10, 10, 12, 54), 26.0),
        ],
    )

    # All structural trims rendered onto a clean transparent overlay so alpha never punches through
    detail = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(detail, "RGBA")

    # Hood interior cavity & layered front crossover rim
    hood_cavity = [(402, 148)]
    hood_cavity.extend(_sample_cubic((402, 148), (446, 102), (578, 102), (622, 148), 20))
    hood_cavity.extend(_sample_cubic((622, 148), (602, 232), (558, 252), (512, 258), 18))
    hood_cavity.extend(_sample_cubic((512, 258), (466, 252), (422, 232), (402, 148), 18))
    draw.polygon(hood_cavity, fill=(*hood_inner_rgb, 255))

    hood_rim = [(384, 182)] + _sample_cubic((384, 182), (428, 266), (596, 266), (640, 182), 28)
    draw.line(hood_rim, fill=(*_shift_rgb(body_rgb, 14), 235), width=10, joint="curve")
    _draw_dashed_polyline(draw, hood_rim, fill=stitch_col, width=2, dash=6, gap=5)

    # Metal drawstring eyelets + braided cords with matte metallic aglets
    for ex, dx in ((472, -10), (552, 10)):
        draw.ellipse([ex - 6, 240, ex + 6, 252], fill=(22, 24, 28, 255), outline=(126, 130, 138, 230), width=2)
        cord = [(ex, 248)] + _sample_cubic((ex, 248), (ex + dx * 0.4, 310), (ex + dx * 0.9, 368), (ex + dx, 420), 16)
        draw.line([(x + 2, y + 2) for x, y in cord], fill=(10, 10, 12, 90), width=6)
        draw.line(cord, fill=(60, 64, 72, 255), width=5)
        ax, ay = cord[-1]
        draw.rounded_rectangle([ax - 3, ay - 2, ax + 3, ay + 16], radius=2, fill=(138, 142, 150, 255))

    # Tonal dark-on-dark ribbed waistband & cuffs
    draw.rectangle([280, 842, 744, 922], fill=(*rib_rgb, 235))
    for rx in range(290, 738, 9):
        draw.line([(rx, 844), (rx, 918)], fill=(24, 26, 30, 150), width=2)
        draw.line([(rx + 2, 844), (rx + 2, 918)], fill=(58, 61, 68, 70), width=1)
    draw.line([(286, 842), (738, 842)], fill=(20, 22, 26, 170), width=2)
    _draw_dashed_polyline(draw, [(286, 846), (738, 846)], fill=stitch_col, width=1, dash=6, gap=4)

    for cx0, cx1 in ((94, 220), (804, 930)):
        draw.rectangle([cx0, 756, cx1, 836], fill=(*rib_rgb, 235))
        for rx in range(cx0 + 8, cx1 - 6, 8):
            draw.line([(rx, 758), (rx, 832)], fill=(24, 26, 30, 150), width=2)
            draw.line([(rx + 2, 758), (rx + 2, 832)], fill=(58, 61, 68, 70), width=1)
        draw.line([(cx0, 756), (cx1, 756)], fill=(20, 22, 26, 160), width=2)

    # Classic front kangaroo pocket with subtle tonal depth & topstitching
    pocket = [(376, 616), (648, 616), (682, 748), (664, 830), (360, 830), (342, 748)]
    draw.polygon([(x, y + 5) for x, y in pocket], fill=(14, 15, 18, 95))
    draw.polygon(pocket, fill=(*_shift_rgb(body_rgb, 3), 255), outline=(*_shift_rgb(body_rgb, -14), 210))
    _draw_dashed_polyline(draw, pocket + [pocket[0]], fill=stitch_col, width=2, dash=7, gap=5)

    body = _composite_detail_layer(body, detail, mask)
    return Image.alpha_composite(canvas, body).convert("RGB")


def _render_tote_bag(variant: Literal["light", "dark"]) -> Image.Image:
    """Render a heavyweight cotton canvas tote bag with stitched handles & gusset shading (1024x1024)."""
    w, h = 1024, 1024
    is_dark = variant == "dark"
    bg_rgb = DARK_CYCLORAMA if is_dark else LIGHT_CYCLORAMA
    body_rgb = (49, 52, 58) if is_dark else (225, 220, 210)
    rear_handle_rgb = (36, 39, 44) if is_dark else (204, 198, 188)
    front_handle_rgb = (56, 59, 66) if is_dark else (231, 226, 217)
    stitch_col = (84, 88, 96, 135) if is_dark else (164, 157, 145, 155)

    canvas = _make_cyclorama(w, h, bg_rgb)

    def _handle_poly(cx: float, top_y: float, base_y: float, half_span: float, strap_w: float) -> list[tuple[float, float]]:
        outer = [(cx - half_span - strap_w * 0.5, base_y)]
        outer.extend(
            _sample_cubic(
                (cx - half_span - strap_w * 0.5, base_y),
                (cx - half_span * 1.06, top_y - 12),
                (cx + half_span * 1.06, top_y - 12),
                (cx + half_span + strap_w * 0.5, base_y),
                32,
            )
        )
        inner = [(cx + half_span - strap_w * 0.5, base_y)]
        inner.extend(
            _sample_cubic(
                (cx + half_span - strap_w * 0.5, base_y),
                (cx + half_span * 0.84, top_y + strap_w + 6),
                (cx - half_span * 0.84, top_y + strap_w + 6),
                (cx - half_span + strap_w * 0.5, base_y),
                32,
            )
        )
        return outer + inner

    rear_handle = _handle_poly(512, 126, 344, 134, 36)
    front_handle = _handle_poly(512, 104, 358, 144, 40)

    bag_pts: list[tuple[float, float]] = [(222, 336), (802, 336)]
    bag_pts.extend(_sample_cubic((802, 336), (806, 540), (796, 738), (780, 902), 26))
    bag_pts.extend(_sample_cubic((780, 902), (656, 920), (368, 920), (244, 902), 26))
    bag_pts.extend(_sample_cubic((244, 902), (228, 738), (218, 540), (222, 336), 26))

    full_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    md = ImageDraw.Draw(full_mask_2x)
    md.polygon([(x * 2, y * 2) for x, y in rear_handle], fill=255)
    md.polygon([(x * 2, y * 2) for x, y in front_handle], fill=255)
    md.polygon([(x * 2, y * 2) for x, y in bag_pts], fill=255)
    full_mask = full_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    bag_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(bag_mask_2x).polygon([(x * 2, y * 2) for x, y in bag_pts], fill=255)
    bag_mask = bag_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    canvas = _add_soft_shadow(canvas, full_mask, offset=(16, 26), blur=28.0, opacity=0.20 if is_dark else 0.14)
    canvas = _add_soft_shadow(canvas, full_mask, offset=(4, 9), blur=9.0, opacity=0.14 if is_dark else 0.10)

    handles_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    hd = ImageDraw.Draw(handles_layer, "RGBA")
    hd.polygon(rear_handle, fill=(*rear_handle_rgb, 255), outline=(*_shift_rgb(rear_handle_rgb, -14), 210))

    bag_layer = Image.new("RGBA", (w, h), (*body_rgb, 255))
    bag_layer.putalpha(bag_mask)
    bag_layer = _apply_volumetric_shading(
        bag_layer,
        bag_mask,
        profile_fn=lambda u: math.sin(u * math.pi) * 18.0 - (u - 0.38) * 20.0,
        vertical_fn=lambda v: (0.45 - v) * 16.0,
        texture_mode="canvas",
        texture_strength=5,
    )

    sh_a = 50 if is_dark else 32
    hi_a = 30 if is_dark else 24
    bag_layer = _draw_garment_folds(
        bag_layer,
        bag_mask,
        [
            ([(256, 845), (304, 892), (244, 902)], 24, (14, 14, 16, sh_a), 16.0),
            ([(768, 845), (720, 892), (780, 902)], 24, (14, 14, 16, sh_a + 8), 16.0),
            ([(420, 390), (410, 640), (414, 880)], 44, (255, 255, 252, hi_a), 30.0),
            ([(642, 400), (656, 650), (664, 885)], 30, (12, 12, 14, sh_a - 6), 24.0),
        ],
    )

    # Top reinforced hem fold-over band rendered on a separate transparent overlay
    hem_detail = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bd = ImageDraw.Draw(hem_detail, "RGBA")
    bd.rectangle([218, 336, 806, 388], fill=(*_shift_rgb(body_rgb, 8 if is_dark else 6), 115))
    bd.line([(222, 388), (802, 388)], fill=(*_shift_rgb(body_rgb, -16), 130), width=2)
    _draw_dashed_polyline(bd, [(224, 344), (800, 344)], fill=stitch_col, width=2, dash=7, gap=5)
    _draw_dashed_polyline(bd, [(224, 384), (800, 384)], fill=stitch_col, width=2, dash=7, gap=5)
    bag_layer = _composite_detail_layer(bag_layer, hem_detail, bag_mask)

    tote = Image.alpha_composite(handles_layer, bag_layer)

    front_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    fd = ImageDraw.Draw(front_layer, "RGBA")
    fd.polygon([(x + 3, y + 4) for x, y in front_handle], fill=(14, 14, 16, 48))
    fd.polygon(front_handle, fill=(*front_handle_rgb, 255), outline=(*_shift_rgb(front_handle_rgb, -18), 190))

    for ax in (368, 656):
        tab = [ax - 20, 336, ax + 20, 412]
        fd.rectangle([ax - 18, 340, ax + 23, 415], fill=(14, 14, 16, 48))
        fd.rounded_rectangle(tab, radius=2, fill=(*front_handle_rgb, 255), outline=(*_shift_rgb(front_handle_rgb, -16), 210))
        bx0, by0, bx1, by1 = ax - 14, 346, ax + 14, 404
        _draw_dashed_polyline(fd, [(bx0, by0), (bx1, by0), (bx1, by1), (bx0, by1), (bx0, by0)], fill=stitch_col, width=2, dash=5, gap=3)
        _draw_dashed_polyline(fd, [(bx0, by0), (bx1, by1)], fill=stitch_col, width=1, dash=4, gap=3)
        _draw_dashed_polyline(fd, [(bx1, by0), (bx0, by1)], fill=stitch_col, width=1, dash=4, gap=3)

    tote = Image.alpha_composite(tote, front_layer)
    tote.putalpha(ImageChops.darker(tote.getchannel("A"), full_mask))
    return Image.alpha_composite(canvas, tote).convert("RGB")


def _render_tumbler_dark() -> Image.Image:
    """Render an insulated matte charcoal stainless steel studio tumbler (1024x1024)."""
    w, h = 1024, 1024
    canvas = _make_cyclorama(w, h, DARK_CYCLORAMA, floor_y_ratio=0.84)

    canvas = _add_ground_ellipse_shadow(canvas, (382, 854, 710, 916), blur=26.0, opacity=0.20)
    canvas = _add_ground_ellipse_shadow(canvas, (384, 862, 640, 898), blur=9.0, opacity=0.34)

    body_pts: list[tuple[float, float]] = [(374, 214), (650, 214)]
    body_pts.extend(_sample_cubic((650, 214), (648, 480), (636, 700), (620, 858), 24))
    body_pts.extend(_sample_cubic((620, 858), (582, 882), (442, 882), (404, 858), 20))
    body_pts.extend(_sample_cubic((404, 858), (388, 700), (376, 480), (374, 214), 24))

    body_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(body_mask_2x).polygon([(x * 2, y * 2) for x, y in body_pts], fill=255)
    body_mask = body_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    body = Image.new("RGBA", (w, h), (44, 47, 53, 255))
    body.putalpha(body_mask)

    def _cyl_light(u: float) -> float:
        spec = math.exp(-((u - 0.27) ** 2) / 0.018) * 58.0
        soft = math.exp(-((u - 0.34) ** 2) / 0.09) * 16.0
        core_shadow = -math.exp(-((u - 0.78) ** 2) / 0.065) * 32.0
        rim = math.exp(-((u - 0.96) ** 2) / 0.005) * 26.0
        left_edge = -math.exp(-((u - 0.03) ** 2) / 0.004) * 18.0
        return spec + soft + core_shadow + rim + left_edge

    body = _apply_volumetric_shading(
        body,
        body_mask,
        profile_fn=_cyl_light,
        vertical_fn=lambda v: (0.40 - v) * 12.0,
        texture_mode="matte",
        texture_strength=3,
        region_bbox=(374, 214, 650, 880),
    )

    # Matte black sipping lid with smoothly tapered rounded crown
    lid_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ld = ImageDraw.Draw(lid_mask_2x)
    ld.rounded_rectangle([374 * 2, 138 * 2, 650 * 2, 216 * 2], radius=32, fill=255)
    ld.rectangle([374 * 2, 178 * 2, 650 * 2, 216 * 2], fill=255)
    lid_mask = lid_mask_2x.resize((w, h), Image.Resampling.LANCZOS)
    lid = Image.new("RGBA", (w, h), (30, 32, 36, 255))
    lid.putalpha(lid_mask)
    lid = _apply_volumetric_shading(
        lid,
        lid_mask,
        profile_fn=lambda u: _cyl_light(u) * 0.72,
        texture_mode="matte",
        texture_strength=2,
        region_bbox=(374, 138, 650, 216),
    )
    lid_detail = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    lid_d = ImageDraw.Draw(lid_detail, "RGBA")
    lid_d.ellipse([392, 141, 632, 159], fill=(38, 40, 46, 240), outline=(88, 92, 100, 140), width=2)
    lid_d.rounded_rectangle([476, 145, 548, 155], radius=4, fill=(18, 20, 24, 240))
    lid = _composite_detail_layer(lid, lid_detail, lid_mask)

    collar_mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(collar_mask).rectangle([374, 200, 650, 220], fill=255)
    collar = Image.new("RGBA", (w, h), (168, 172, 178, 255))
    collar.putalpha(collar_mask)
    collar = _apply_volumetric_shading(
        collar,
        collar_mask,
        profile_fn=lambda u: _cyl_light(u) * 1.15,
        texture_mode="matte",
        texture_strength=1,
        region_bbox=(374, 200, 650, 220),
    )
    steel_seam = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(steel_seam, "RGBA").line([(374, 220), (650, 220)], fill=(18, 20, 24, 180), width=2)

    out = Image.alpha_composite(canvas, lid)
    out = Image.alpha_composite(out, body)
    out = Image.alpha_composite(out, collar)
    out = Image.alpha_composite(out, steel_seam)
    return out.convert("RGB")


def _render_mug_light() -> Image.Image:
    """Render a sculptural matte stoneware studio ceramic mug (1024x1024)."""
    w, h = 1024, 1024
    canvas = _make_cyclorama(w, h, LIGHT_CYCLORAMA, floor_y_ratio=0.79)
    ceramic_rgb = (224, 220, 213)

    canvas = _add_ground_ellipse_shadow(canvas, (268, 768, 742, 846), blur=26.0, opacity=0.14)
    canvas = _add_ground_ellipse_shadow(canvas, (280, 774, 654, 824), blur=9.0, opacity=0.22)

    # Seamless sculptural C-shaped ceramic handle built from continuous outer + inner cubic Beziers
    handle_outer = [(616, 344)]
    handle_outer.extend(_sample_cubic((616, 344), (792, 336), (826, 424), (824, 514), 28))
    handle_outer.extend(_sample_cubic((824, 514), (822, 608), (788, 692), (616, 684), 28))
    handle_inner = [(616, 636)]
    handle_inner.extend(_sample_cubic((616, 636), (738, 642), (772, 584), (772, 514), 28))
    handle_inner.extend(_sample_cubic((772, 514), (772, 444), (738, 386), (616, 392), 28))
    handle_poly = handle_outer + handle_inner

    handle_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(handle_mask_2x).polygon([(x * 2, y * 2) for x, y in handle_poly], fill=255)
    handle_mask = handle_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    mug_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    md = ImageDraw.Draw(mug_mask_2x)
    md.rounded_rectangle([264 * 2, 260 * 2, 656 * 2, 804 * 2], radius=76, fill=255)
    md.rectangle([264 * 2, 260 * 2, 656 * 2, 360 * 2], fill=255)
    md.ellipse([264 * 2, 232 * 2, 656 * 2, 294 * 2], fill=255)
    mug_mask = mug_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    handle = Image.new("RGBA", (w, h), (*_shift_rgb(ceramic_rgb, -6), 255))
    handle.putalpha(handle_mask)
    handle = _apply_volumetric_shading(
        handle,
        handle_mask,
        profile_fn=lambda u: math.sin(u * math.pi) * 18.0 - (u - 0.45) * 26.0,
        vertical_fn=lambda v: (0.45 - v) * 24.0,
        texture_mode="matte",
        texture_strength=3,
        region_bbox=(616, 336, 826, 692),
    )

    mug = Image.new("RGBA", (w, h), (*ceramic_rgb, 255))
    mug.putalpha(mug_mask)

    def _ceramic_light(u: float) -> float:
        spec = math.exp(-((u - 0.28) ** 2) / 0.025) * 32.0
        shadow = -math.exp(-((u - 0.82) ** 2) / 0.065) * 30.0
        rim = math.exp(-((u - 0.96) ** 2) / 0.005) * 18.0
        left = -math.exp(-((u - 0.04) ** 2) / 0.006) * 16.0
        return spec + shadow + rim + left

    mug = _apply_volumetric_shading(
        mug,
        mug_mask,
        profile_fn=_ceramic_light,
        vertical_fn=lambda v: (0.40 - v) * 14.0,
        texture_mode="matte",
        texture_strength=3,
        region_bbox=(264, 236, 656, 804),
    )

    rim_detail = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    mdraw = ImageDraw.Draw(rim_detail, "RGBA")
    mdraw.ellipse(
        [278, 244, 642, 286],
        fill=(*_shift_rgb(ceramic_rgb, -24), 255),
        outline=(248, 246, 242, 220),
        width=4,
    )
    mdraw.arc([264, 236, 656, 292], start=10, end=170, fill=(252, 250, 246, 170), width=3)
    mug = _composite_detail_layer(mug, rim_detail, mug_mask)

    out = Image.alpha_composite(canvas, handle)
    out = Image.alpha_composite(out, mug)
    return out.convert("RGB")


def _render_notebook_dark() -> Image.Image:
    """Render a linen-bound dark hardcover studio notebook with spine groove & elastic band (1024x1024)."""
    w, h = 1024, 1024
    canvas = _make_cyclorama(w, h, DARK_CYCLORAMA)
    cover_rgb = (44, 47, 54)
    paper_rgb = (232, 226, 214)

    page_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(page_mask_2x).rounded_rectangle([246 * 2, 122 * 2, 792 * 2, 910 * 2], radius=32, fill=255)
    page_mask = page_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    canvas = _add_soft_shadow(canvas, page_mask, offset=(22, 30), blur=30.0, opacity=0.25)
    canvas = _add_soft_shadow(canvas, page_mask, offset=(6, 10), blur=10.0, opacity=0.22)

    pages = Image.new("RGBA", (w, h), (*paper_rgb, 255))
    pages.putalpha(page_mask)
    page_lines = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    pd = ImageDraw.Draw(page_lines, "RGBA")
    for py in range(132, 904, 4):
        pd.line([(776, py), (791, py)], fill=(195, 188, 175, 110), width=1)
    for px in range(256, 782, 5):
        pd.line([(px, 896), (px, 909)], fill=(195, 188, 175, 110), width=1)
    pages = _composite_detail_layer(pages, page_lines, page_mask)

    cover_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    cd = ImageDraw.Draw(cover_mask_2x)
    cd.rounded_rectangle([232 * 2, 112 * 2, 778 * 2, 898 * 2], radius=34, fill=255)
    cd.rectangle([232 * 2, 112 * 2, 290 * 2, 898 * 2], fill=255)
    cover_mask = cover_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    cover = Image.new("RGBA", (w, h), (*cover_rgb, 255))
    cover.putalpha(cover_mask)
    cover = _apply_volumetric_shading(
        cover,
        cover_mask,
        profile_fn=lambda u: (0.45 - u) * 18.0 + math.exp(-((u - 0.04) ** 2) / 0.002) * 20.0,
        vertical_fn=lambda v: (0.42 - v) * 14.0,
        texture_mode="linen",
        texture_strength=6,
        region_bbox=(232, 112, 778, 898),
    )

    # Render spine groove & woven matte elastic closure band onto transparent overlay
    cover_detail = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(cover_detail, "RGBA")
    groove_x = 282
    draw.line([(groove_x - 3, 112), (groove_x - 3, 898)], fill=(14, 16, 20, 175), width=5)
    draw.line([(groove_x + 2, 112), (groove_x + 2, 898)], fill=(86, 90, 98, 90), width=3)
    draw.line([(235, 112), (235, 898)], fill=(96, 100, 110, 80), width=3)

    ex0, ex1 = 706, 732
    draw.rectangle([ex0 - 5, 112, ex1 + 6, 898], fill=(10, 12, 16, 75))
    draw.rectangle([ex0, 112, ex1, 898], fill=(32, 34, 40, 255))
    draw.line([(ex0 + 2, 112), (ex0 + 2, 898)], fill=(78, 82, 90, 65), width=2)
    cover = _composite_detail_layer(cover, cover_detail, cover_mask)

    ribbon = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    rd = ImageDraw.Draw(ribbon, "RGBA")
    rd.polygon([(520, 898), (552, 898), (558, 954), (536, 938), (514, 954)], fill=(66, 70, 78, 240))

    out = Image.alpha_composite(canvas, ribbon)
    out = Image.alpha_composite(out, pages)
    out = Image.alpha_composite(out, cover)
    return out.convert("RGB")


def _render_packaging_mailer_light() -> Image.Image:
    """Render a crisp 3/4 architectural corrugated presentation mailer box (1024x1024)."""
    w, h = 1024, 1024
    canvas = _make_cyclorama(w, h, LIGHT_CYCLORAMA, floor_y_ratio=0.77)

    top_rgb = (228, 223, 215)
    front_rgb = (212, 206, 196)
    side_rgb = (194, 187, 177)
    crease_col = (146, 140, 130, 165)

    top_poly = [(174, 212), (796, 212), (848, 660), (138, 660)]
    front_poly = [(138, 660), (848, 660), (848, 808), (138, 808)]
    right_poly = [(796, 212), (854, 244), (886, 678), (848, 808), (848, 660)]

    full_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    fm = ImageDraw.Draw(full_mask_2x)
    for poly in (top_poly, front_poly, right_poly):
        fm.polygon([(x * 2, y * 2) for x, y in poly], fill=255)
    full_mask = full_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    canvas = _add_soft_shadow(canvas, full_mask, offset=(22, 28), blur=30.0, opacity=0.16)
    canvas = _add_soft_shadow(canvas, full_mask, offset=(6, 12), blur=10.0, opacity=0.15)

    box = Image.new("RGBA", (w, h), (0, 0, 0, 0))

    top_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(top_mask_2x).polygon([(x * 2, y * 2) for x, y in top_poly], fill=255)
    top_mask = top_mask_2x.resize((w, h), Image.Resampling.LANCZOS)
    top_layer = Image.new("RGBA", (w, h), (*top_rgb, 255))
    top_layer.putalpha(top_mask)
    top_layer = _apply_volumetric_shading(
        top_layer,
        top_mask,
        profile_fn=lambda u: (0.40 - u) * 16.0,
        vertical_fn=lambda v: (0.45 - v) * 14.0,
        texture_mode="matte",
        texture_strength=4,
        region_bbox=(138, 212, 848, 660),
    )

    front_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(front_mask_2x).polygon([(x * 2, y * 2) for x, y in front_poly], fill=255)
    front_mask = front_mask_2x.resize((w, h), Image.Resampling.LANCZOS)
    front_layer = Image.new("RGBA", (w, h), (*front_rgb, 255))
    front_layer.putalpha(front_mask)
    front_layer = _apply_volumetric_shading(
        front_layer,
        front_mask,
        profile_fn=lambda u: (0.38 - u) * 14.0,
        vertical_fn=lambda v: (0.30 - v) * 12.0,
        texture_mode="matte",
        texture_strength=4,
        region_bbox=(138, 660, 848, 808),
    )

    right_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(right_mask_2x).polygon([(x * 2, y * 2) for x, y in right_poly], fill=255)
    right_mask = right_mask_2x.resize((w, h), Image.Resampling.LANCZOS)
    right_layer = Image.new("RGBA", (w, h), (*side_rgb, 255))
    right_layer.putalpha(right_mask)

    box = Image.alpha_composite(box, right_layer)
    box = Image.alpha_composite(box, front_layer)
    box = Image.alpha_composite(box, top_layer)

    box_detail = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bd = ImageDraw.Draw(box_detail, "RGBA")
    bd.line([(140, 660), (846, 660)], fill=(250, 248, 244, 210), width=4)
    bd.line([(140, 664), (846, 664)], fill=crease_col, width=2)
    bd.line([(186, 664), (186, 806)], fill=crease_col, width=2)
    bd.line([(800, 664), (800, 806)], fill=crease_col, width=2)
    bd.line([(796, 212), (848, 660)], fill=(246, 244, 239, 175), width=3)
    bd.line([(848, 660), (848, 808)], fill=crease_col, width=2)
    bd.rounded_rectangle([244, 654, 304, 666], radius=4, fill=(138, 132, 122, 175))
    bd.rounded_rectangle([682, 654, 742, 666], radius=4, fill=(138, 132, 122, 175))
    bd.pieslice([464, 640, 522, 690], start=0, end=180, fill=(154, 148, 138, 185))

    box = _composite_detail_layer(box, box_detail, full_mask)
    return Image.alpha_composite(canvas, box).convert("RGB")


def _render_signage_backdrop_light() -> Image.Image:
    """Render an architectural exhibition tension-fabric backdrop on aluminum frame (1280x800)."""
    w, h = 1280, 800
    canvas = _make_cyclorama(w, h, LIGHT_CYCLORAMA, floor_y_ratio=0.84)
    fabric_rgb = (227, 224, 218)

    canvas = _add_ground_ellipse_shadow(canvas, (118, 684, 1162, 746), blur=22.0, opacity=0.14)
    canvas = _add_ground_ellipse_shadow(canvas, (176, 696, 336, 732), blur=7.0, opacity=0.22)
    canvas = _add_ground_ellipse_shadow(canvas, (944, 696, 1104, 732), blur=7.0, opacity=0.22)

    frame_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    fd = ImageDraw.Draw(frame_layer, "RGBA")
    for fx in (236, 1020):
        fd.rounded_rectangle([fx - 38, 682, fx + 62, 712], radius=8, fill=(166, 170, 176, 255), outline=(124, 128, 134, 220), width=2)
        fd.line([(fx - 30, 686), (fx + 54, 686)], fill=(224, 226, 230, 210), width=3)
        fd.rectangle([fx + 2, 646, fx + 22, 694], fill=(176, 180, 186, 255), outline=(128, 132, 138, 220), width=1)

    frame_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(frame_mask_2x).rounded_rectangle([120 * 2, 82 * 2, 1160 * 2, 668 * 2], radius=44, fill=255)
    frame_mask = frame_mask_2x.resize((w, h), Image.Resampling.LANCZOS)
    canvas = _add_soft_shadow(canvas, frame_mask, offset=(12, 20), blur=22.0, opacity=0.14)

    frame = Image.new("RGBA", (w, h), (180, 184, 190, 255))
    frame.putalpha(frame_mask)
    frame = _apply_volumetric_shading(
        frame,
        frame_mask,
        profile_fn=lambda u: math.sin(u * math.pi) * 18.0 - (u - 0.35) * 14.0,
        vertical_fn=lambda v: (0.4 - v) * 20.0,
        texture_mode="matte",
        texture_strength=1,
        region_bbox=(120, 82, 1160, 668),
    )

    panel_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(panel_mask_2x).rounded_rectangle([140 * 2, 102 * 2, 1140 * 2, 648 * 2], radius=24, fill=255)
    panel_mask = panel_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    panel = Image.new("RGBA", (w, h), (*fabric_rgb, 255))
    panel.putalpha(panel_mask)
    panel = _apply_volumetric_shading(
        panel,
        panel_mask,
        profile_fn=lambda u: math.sin(u * math.pi) * 14.0 - (u - 0.45) * 8.0,
        vertical_fn=lambda v: (0.35 - v) * 16.0,
        texture_mode="canvas",
        texture_strength=3,
        region_bbox=(140, 102, 1140, 648),
    )
    panel_trim = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(panel_trim, "RGBA").rounded_rectangle([140, 102, 1140, 648], radius=12, outline=(146, 148, 152, 175), width=3)
    panel = _composite_detail_layer(panel, panel_trim, panel_mask)

    out = Image.alpha_composite(canvas, frame_layer)
    out = Image.alpha_composite(out, frame)
    out = Image.alpha_composite(out, panel)
    return out.convert("RGB")


def _render_kit_lanyard_stickers() -> Image.Image:
    """Render an overhead studio flat-lay kit: lanyard strap + swivel clasp + credential pass + 3 matte die-cut stickers (1024x1024)."""
    w, h = 1024, 1024
    canvas = _make_cyclorama(w, h, LIGHT_CYCLORAMA)
    strap_rgb = (212, 208, 200)
    card_rgb = (226, 223, 217)
    sticker_rgb = (224, 220, 214)

    l_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    lm = ImageDraw.Draw(l_mask_2x)
    left_ribbon = [(216, 48)] + _sample_cubic((216, 48), (222, 180), (282, 260), (332, 332), 26)
    right_ribbon = [(452, 48)] + _sample_cubic((452, 48), (446, 180), (386, 260), (336, 332), 26)
    lm.line([(x * 2, y * 2) for x, y in left_ribbon], fill=255, width=62, joint="curve")
    lm.line([(x * 2, y * 2) for x, y in right_ribbon], fill=255, width=62, joint="curve")
    l_mask = l_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    canvas = _add_soft_shadow(canvas, l_mask, offset=(8, 14), blur=16.0, opacity=0.14)
    lanyard_body = Image.new("RGBA", (w, h), (*strap_rgb, 255))
    lanyard_body.putalpha(l_mask)
    lanyard_body = _apply_volumetric_shading(
        lanyard_body,
        l_mask,
        profile_fn=lambda u: (0.45 - u) * 18.0,
        texture_mode="canvas",
        texture_strength=5,
        region_bbox=(190, 48, 480, 350),
    )

    clasp = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    cd = ImageDraw.Draw(clasp, "RGBA")
    cd.rounded_rectangle([310, 316, 358, 354], radius=6, fill=(166, 170, 178, 255), outline=(118, 122, 130, 220), width=2)
    cd.ellipse([322, 348, 346, 378], fill=(184, 188, 194, 255), outline=(118, 122, 130, 220), width=3)
    cd.rounded_rectangle([326, 368, 342, 424], radius=7, fill=(176, 180, 188, 255), outline=(112, 116, 124, 220), width=2)

    badge_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(badge_mask_2x).rounded_rectangle([168 * 2, 398 * 2, 500 * 2, 878 * 2], radius=48, fill=255)
    badge_mask = badge_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    canvas = _add_soft_shadow(canvas, badge_mask, offset=(12, 18), blur=22.0, opacity=0.16)
    canvas = _add_soft_shadow(canvas, badge_mask, offset=(3, 6), blur=7.0, opacity=0.12)

    badge = Image.new("RGBA", (w, h), (*card_rgb, 255))
    badge.putalpha(badge_mask)
    badge = _apply_volumetric_shading(
        badge,
        badge_mask,
        profile_fn=lambda u: (0.42 - u) * 14.0,
        vertical_fn=lambda v: (0.38 - v) * 14.0,
        texture_mode="matte",
        texture_strength=3,
        region_bbox=(168, 398, 500, 878),
    )
    badge_detail = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bd = ImageDraw.Draw(badge_detail, "RGBA")
    bd.rounded_rectangle([296, 416, 372, 434], radius=9, fill=(*LIGHT_CYCLORAMA, 255), outline=(168, 164, 158, 200), width=2)
    bd.line([(212, 814), (456, 814)], fill=(176, 172, 165, 160), width=2)
    bd.rounded_rectangle([212, 830, 326, 842], radius=4, fill=(184, 180, 173, 150))
    badge = _composite_detail_layer(badge, badge_detail, badge_mask)

    stickers_out = Image.alpha_composite(canvas, lanyard_body)
    stickers_out = Image.alpha_composite(stickers_out, badge)
    stickers_out = Image.alpha_composite(stickers_out, clasp)

    def _paste_sticker(
        draw_fn: Callable[[ImageDraw.ImageDraw], None],
        inner_fn: Callable[[ImageDraw.ImageDraw], None],
        bbox: tuple[int, int, int, int],
    ) -> None:
        nonlocal stickers_out
        sm_2x = Image.new("L", (w * 2, h * 2), 0)
        draw_fn(ImageDraw.Draw(sm_2x))
        sm = sm_2x.resize((w, h), Image.Resampling.LANCZOS)
        stickers_out = _add_soft_shadow(stickers_out, sm, offset=(10, 14), blur=18.0, opacity=0.14)
        stickers_out = _add_soft_shadow(stickers_out, sm, offset=(2, 4), blur=5.0, opacity=0.10)

        outer = Image.new("RGBA", (w, h), (251, 250, 248, 255))
        outer.putalpha(sm)

        im_2x = Image.new("L", (w * 2, h * 2), 0)
        inner_fn(ImageDraw.Draw(im_2x))
        im_mask = im_2x.resize((w, h), Image.Resampling.LANCZOS)
        inner = Image.new("RGBA", (w, h), (*sticker_rgb, 255))
        inner.putalpha(im_mask)
        inner = _apply_volumetric_shading(
            inner,
            im_mask,
            profile_fn=lambda u: (0.42 - u) * 12.0,
            vertical_fn=lambda v: (0.40 - v) * 10.0,
            texture_mode="matte",
            texture_strength=2,
            region_bbox=bbox,
        )
        stickers_out = Image.alpha_composite(stickers_out, outer)
        stickers_out = Image.alpha_composite(stickers_out, inner)

    _paste_sticker(
        lambda d: d.ellipse([580 * 2, 168 * 2, 868 * 2, 456 * 2], fill=255),
        lambda d: d.ellipse([596 * 2, 184 * 2, 852 * 2, 440 * 2], fill=255),
        (596, 184, 852, 440),
    )
    _paste_sticker(
        lambda d: d.rounded_rectangle([600 * 2, 502 * 2, 860 * 2, 718 * 2], radius=64, fill=255),
        lambda d: d.rounded_rectangle([616 * 2, 518 * 2, 844 * 2, 702 * 2], radius=48, fill=255),
        (616, 518, 844, 702),
    )
    _paste_sticker(
        lambda d: d.rounded_rectangle([558 * 2, 764 * 2, 886 * 2, 878 * 2], radius=114, fill=255),
        lambda d: d.rounded_rectangle([572 * 2, 778 * 2, 872 * 2, 864 * 2], radius=86, fill=255),
        (572, 778, 872, 864),
    )

    return stickers_out.convert("RGB")


def _render_laptop_desk() -> Image.Image:
    """Render a sleek unibody aluminum laptop on a minimal architectural studio desk (1280x800)."""
    w, h = 1280, 800
    canvas = _make_cyclorama(w, h, LIGHT_CYCLORAMA, floor_y_ratio=0.79)

    desk = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dd = ImageDraw.Draw(desk, "RGBA")
    dd.rectangle([0, 632, w, h], fill=(235, 231, 224, 255))
    dd.line([(0, 632), (w, 632)], fill=(250, 248, 244, 235), width=3)
    dd.line([(0, 635), (w, 635)], fill=(208, 203, 194, 180), width=2)
    canvas = Image.alpha_composite(canvas, desk)

    canvas = _add_ground_ellipse_shadow(canvas, (106, 650, 1174, 718), blur=22.0, opacity=0.22)
    canvas = _add_ground_ellipse_shadow(canvas, (124, 662, 1156, 694), blur=7.0, opacity=0.34)

    lid_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(lid_mask_2x).rounded_rectangle([224 * 2, 88 * 2, 1056 * 2, 648 * 2], radius=52, fill=255)
    lid_mask = lid_mask_2x.resize((w, h), Image.Resampling.LANCZOS)
    canvas = _add_soft_shadow(canvas, lid_mask, offset=(0, 16), blur=24.0, opacity=0.14)

    lid_shell = Image.new("RGBA", (w, h), (192, 196, 202, 255))
    lid_shell.putalpha(lid_mask)
    lid_shell = _apply_volumetric_shading(
        lid_shell,
        lid_mask,
        profile_fn=lambda u: math.sin(u * math.pi) * 14.0 - (u - 0.35) * 12.0,
        texture_mode="matte",
        texture_strength=1,
        region_bbox=(224, 88, 1056, 648),
    )

    bezel_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(bezel_mask_2x).rounded_rectangle([232 * 2, 96 * 2, 1048 * 2, 644 * 2], radius=40, fill=255)
    bezel_mask = bezel_mask_2x.resize((w, h), Image.Resampling.LANCZOS)
    bezel = Image.new("RGBA", (w, h), (22, 24, 28, 255))
    bezel.putalpha(bezel_mask)

    bezel_cam = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(bezel_cam, "RGBA").ellipse([636, 105, 644, 113], fill=(48, 54, 62, 255), outline=(74, 80, 90, 180), width=1)
    bezel = _composite_detail_layer(bezel, bezel_cam, bezel_mask)

    sx0, sy0, sx1, sy1 = 252, 122, 1028, 608
    screen_mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(screen_mask).rectangle([sx0, sy0, sx1, sy1], fill=255)
    screen = Image.new("RGBA", (w, h), (224, 221, 215, 255))
    screen.putalpha(screen_mask)
    screen = _apply_volumetric_shading(
        screen,
        screen_mask,
        profile_fn=lambda u: (0.45 - u) * 12.0,
        vertical_fn=lambda v: (0.40 - v) * 12.0,
        texture_mode="matte",
        texture_strength=1,
        region_bbox=(sx0, sy0, sx1, sy1),
    )
    sheen = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(sheen, "RGBA").polygon([(740, sy0), (sx1, sy0), (sx1, sy1), (910, sy1)], fill=(255, 255, 255, 16))
    screen = _composite_detail_layer(screen, sheen, screen_mask)

    base_mask_2x = Image.new("L", (w * 2, h * 2), 0)
    bm = ImageDraw.Draw(base_mask_2x)
    bm.rounded_rectangle([126 * 2, 638 * 2, 1154 * 2, 678 * 2], radius=24, fill=255)
    bm.rectangle([126 * 2, 638 * 2, 1154 * 2, 656 * 2], fill=255)
    base_mask = base_mask_2x.resize((w, h), Image.Resampling.LANCZOS)

    base = Image.new("RGBA", (w, h), (196, 200, 206, 255))
    base.putalpha(base_mask)
    base = _apply_volumetric_shading(
        base,
        base_mask,
        profile_fn=lambda u: math.sin(u * math.pi) * 26.0 - abs(u - 0.5) * 22.0,
        vertical_fn=lambda v: (0.25 - v) * 34.0,
        texture_mode="matte",
        texture_strength=1,
        region_bbox=(126, 638, 1154, 678),
    )
    base_detail = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bsd = ImageDraw.Draw(base_detail, "RGBA")
    bsd.line([(128, 640), (1152, 640)], fill=(244, 246, 250, 225), width=2)
    bsd.rounded_rectangle([578, 638, 702, 653], radius=7, fill=(138, 142, 150, 240))
    base = _composite_detail_layer(base, base_detail, base_mask)

    feet = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ftd = ImageDraw.Draw(feet, "RGBA")
    ftd.rounded_rectangle([176, 675, 228, 682], radius=3, fill=(46, 48, 52, 235))
    ftd.rounded_rectangle([1052, 675, 1104, 682], radius=3, fill=(46, 48, 52, 235))

    out = Image.alpha_composite(canvas, lid_shell)
    out = Image.alpha_composite(out, bezel)
    out = Image.alpha_composite(out, screen)
    out = Image.alpha_composite(out, feet)
    out = Image.alpha_composite(out, base)
    return out.convert("RGB")


# ---------------------------------------------------------------------------
# Curated 12-Template Catalog Specification
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class _TemplateSpec:
    template_id: str
    item_type: str
    label: str
    variant_tone: Literal["light", "dark", "neutral"]
    rel_path: str
    width: int
    height: int
    print_zone: PrintZoneSpec
    recolorable_region: tuple[float, float, float, float]
    material_physics: str
    renderer: Callable[[], Image.Image]
    live_prompt: str


TEMPLATE_SPECS: tuple[_TemplateSpec, ...] = (
    _TemplateSpec(
        template_id="apparel-tshirt-light",
        item_type="apparel",
        label="Heavyweight Crewneck T-Shirt (Light Studio Blank)",
        variant_tone="light",
        rel_path="merch/apparel-tshirt-light.png",
        width=1024,
        height=1024,
        print_zone=PrintZoneSpec(x=0.33, y=0.28, w=0.34, h=0.24, physical_width_mm=120.0, placement_label="Centered upper chest"),
        recolorable_region=(0.09, 0.13, 0.82, 0.78),
        material_physics="Heavyweight 260gsm combed ring-spun matte cotton jersey with ribbed crewneck collar and natural studio folds",
        renderer=lambda: _render_tshirt("light"),
        live_prompt="Studio flat-lay photograph of a completely blank unbranded light off-white heavyweight boxy crewneck cotton t-shirt centered on a clean #F4F2EE seamless cyclorama studio background, soft overhead studio lighting, natural cotton drape folds, zero logos, zero text, zero graphics.",
    ),
    _TemplateSpec(
        template_id="apparel-tshirt-dark",
        item_type="apparel",
        label="Heavyweight Crewneck T-Shirt (Dark Studio Blank)",
        variant_tone="dark",
        rel_path="merch/apparel-tshirt-dark.png",
        width=1024,
        height=1024,
        print_zone=PrintZoneSpec(x=0.33, y=0.28, w=0.34, h=0.24, physical_width_mm=120.0, placement_label="Centered upper chest"),
        recolorable_region=(0.09, 0.13, 0.82, 0.78),
        material_physics="Heavyweight 260gsm matte charcoal cotton jersey with ribbed collar and soft diffused studio lighting",
        renderer=lambda: _render_tshirt("dark"),
        live_prompt="Studio flat-lay photograph of a completely blank unbranded matte charcoal dark heavyweight boxy crewneck cotton t-shirt centered on a clean #ECEAE5 seamless cyclorama studio background, soft diffused studio lighting, zero logos, zero text, zero graphics.",
    ),
    _TemplateSpec(
        template_id="apparel-hoodie-dark",
        item_type="apparel",
        label="Heavyweight Pullover Hoodie (Dark Studio Blank)",
        variant_tone="dark",
        rel_path="merch/apparel-hoodie-dark.png",
        width=1024,
        height=1024,
        print_zone=PrintZoneSpec(x=0.34, y=0.30, w=0.32, h=0.22, physical_width_mm=115.0, placement_label="Centered chest above kangaroo pocket"),
        recolorable_region=(0.08, 0.06, 0.84, 0.86),
        material_physics="Heavyweight 440gsm brushed loopback fleece pullover hoodie with ribbed cuffs, hem, and kangaroo pocket",
        renderer=_render_hoodie_dark,
        live_prompt="Studio flat-lay photograph of a completely blank unbranded matte dark charcoal heavyweight pullover fleece hoodie with hood, drawstrings, and kangaroo pocket centered on a clean #ECEAE5 seamless cyclorama studio background, soft diffused studio lighting, zero logos, zero text.",
    ),
    _TemplateSpec(
        template_id="tote-canvas-light",
        item_type="tote_bag",
        label="Heavyweight Canvas Tote Bag (Light Studio Blank)",
        variant_tone="light",
        rel_path="merch/tote-canvas-light.png",
        width=1024,
        height=1024,
        print_zone=PrintZoneSpec(x=0.29, y=0.45, w=0.42, h=0.28, physical_width_mm=165.0, placement_label="Centered front panel"),
        recolorable_region=(0.20, 0.10, 0.60, 0.82),
        material_physics="14oz unbleached heavyweight cotton duck canvas tote with reinforced X-stitched webbing handles",
        renderer=lambda: _render_tote_bag("light"),
        live_prompt="Studio product photograph of a completely blank unbranded natural off-white heavyweight cotton canvas tote bag standing flat front-facing on a clean #F4F2EE seamless cyclorama background, reinforced stitched cotton handles, soft studio shadows, zero logos, zero text.",
    ),
    _TemplateSpec(
        template_id="tote-canvas-dark",
        item_type="tote_bag",
        label="Heavyweight Canvas Tote Bag (Dark Studio Blank)",
        variant_tone="dark",
        rel_path="merch/tote-canvas-dark.png",
        width=1024,
        height=1024,
        print_zone=PrintZoneSpec(x=0.29, y=0.45, w=0.42, h=0.28, physical_width_mm=165.0, placement_label="Centered front panel"),
        recolorable_region=(0.20, 0.10, 0.60, 0.82),
        material_physics="14oz matte charcoal heavyweight cotton duck canvas tote with reinforced X-stitched webbing handles",
        renderer=lambda: _render_tote_bag("dark"),
        live_prompt="Studio product photograph of a completely blank unbranded matte dark charcoal heavyweight cotton canvas tote bag front-facing on a clean #ECEAE5 seamless cyclorama background, reinforced stitched handles, soft studio lighting, zero logos, zero text.",
    ),
    _TemplateSpec(
        template_id="drinkware-tumbler-dark",
        item_type="drinkware",
        label="Insulated Matte Steel Tumbler (Dark Studio Blank)",
        variant_tone="dark",
        rel_path="merch/drinkware-tumbler-dark.png",
        width=1024,
        height=1024,
        print_zone=PrintZoneSpec(x=0.38, y=0.38, w=0.24, h=0.24, physical_width_mm=58.0, placement_label="Centered cylindrical vertical face"),
        recolorable_region=(0.36, 0.215, 0.28, 0.65),
        material_physics="Powder-coated matte stainless steel insulated tumbler with cylindrical softbox specular highlight and matte black sipping lid",
        renderer=_render_tumbler_dark,
        live_prompt="Studio product photograph of a completely blank unbranded matte dark charcoal insulated stainless steel travel tumbler with black sipping lid standing centered on a clean #ECEAE5 seamless studio sweep, subtle vertical specular highlight, grounded soft shadow, zero logos, zero text.",
    ),
    _TemplateSpec(
        template_id="drinkware-mug-light",
        item_type="drinkware",
        label="Matte Stoneware Ceramic Mug (Light Studio Blank)",
        variant_tone="light",
        rel_path="merch/drinkware-mug-light.png",
        width=1024,
        height=1024,
        print_zone=PrintZoneSpec(x=0.30, y=0.39, w=0.30, h=0.26, physical_width_mm=72.0, placement_label="Centered ceramic cylinder face"),
        recolorable_region=(0.25, 0.23, 0.56, 0.57),
        material_physics="Satin-matte off-white stoneware ceramic studio mug with sculptural C-handle and soft cylindrical wrap lighting",
        renderer=_render_mug_light,
        live_prompt="Studio product photograph of a completely blank unbranded satin-matte off-white minimalist stoneware ceramic coffee mug with handle on right standing centered on a clean #F4F2EE seamless cyclorama sweep, soft grounded contact shadow, zero logos, zero text.",
    ),
    _TemplateSpec(
        template_id="notebook-linen-dark",
        item_type="notebook_stationery",
        label="Linen Hardcover Studio Notebook (Dark Blank)",
        variant_tone="dark",
        rel_path="merch/notebook-linen-dark.png",
        width=1024,
        height=1024,
        print_zone=PrintZoneSpec(x=0.31, y=0.28, w=0.36, h=0.24, physical_width_mm=88.0, placement_label="Upper center hardcover deboss zone"),
        recolorable_region=(0.22, 0.11, 0.54, 0.77),
        material_physics="Fine-weave matte linen hardcover bookcloth with debossed French-groove spine hinge, cream page edges, and vertical elastic band",
        renderer=_render_notebook_dark,
        live_prompt="Overhead studio photograph of a completely blank unbranded matte dark charcoal linen hardcover A5 notebook with debossed spine groove and vertical elastic band centered on a clean #ECEAE5 studio backdrop, soft cast shadow, zero logos, zero text.",
    ),
    _TemplateSpec(
        template_id="packaging-mailer-light",
        item_type="packaging_box",
        label="Architectural Corrugated Mailer Box (Light Blank)",
        variant_tone="light",
        rel_path="merch/packaging-mailer-light.png",
        width=1024,
        height=1024,
        print_zone=PrintZoneSpec(x=0.24, y=0.27, w=0.50, h=0.30, physical_width_mm=160.0, placement_label="Centered top lid presentation surface"),
        recolorable_region=(0.13, 0.20, 0.75, 0.60),
        material_physics="Matte-laminated E-flute corrugated architectural presentation mailer box with crisp fold creases and front thumb cutout",
        renderer=_render_packaging_mailer_light,
        live_prompt="Studio product photograph of a completely blank unbranded matte off-white corrugated presentation mailer box viewed from a slight front-elevated angle showing flat lid top and front tuck lip on a clean #F4F2EE studio sweep, soft studio shadow, zero logos, zero text.",
    ),
    _TemplateSpec(
        template_id="signage-backdrop-light",
        item_type="event_signage",
        label="Tension-Fabric Exhibition Backdrop (Light Blank)",
        variant_tone="light",
        rel_path="merch/signage-backdrop-light.png",
        width=1280,
        height=800,
        print_zone=PrintZoneSpec(x=0.22, y=0.22, w=0.56, h=0.40, physical_width_mm=1400.0, placement_label="Eye-level centered hero canvas"),
        recolorable_region=(0.11, 0.13, 0.78, 0.68),
        material_physics="Taut matte dye-sublimated exhibition tension fabric stretched inside a brushed anodized aluminum freestanding frame",
        renderer=_render_signage_backdrop_light,
        live_prompt="Architectural studio photograph of a completely blank unbranded freestanding trade-show tension-fabric backdrop wall in matte off-white inside a sleek brushed aluminum tubular frame on a clean #F4F2EE gallery studio floor, zero logos, zero text.",
    ),
    _TemplateSpec(
        template_id="kit-lanyard-stickers",
        item_type="sticker_lanyard",
        label="Event Lanyard, Credential Pass & Matte Stickers Kit",
        variant_tone="light",
        rel_path="merch/kit-lanyard-stickers.png",
        width=1024,
        height=1024,
        print_zone=PrintZoneSpec(x=0.19, y=0.49, w=0.28, h=0.24, physical_width_mm=72.0, placement_label="Credential badge front center"),
        recolorable_region=(0.16, 0.39, 0.34, 0.47),
        material_physics="Woven matte polyester lanyard with brushed silver swivel clasp, heavyweight uncoated credential pass, and matte vinyl die-cut stickers",
        renderer=_render_kit_lanyard_stickers,
        live_prompt="Overhead studio flat-lay photograph of a completely blank unbranded event swag kit: woven off-white lanyard with silver swivel clasp attached to a blank matte rounded conference badge next to 3 blank white-bordered die-cut matte stickers on a #F4F2EE cyclorama surface, zero logos, zero text.",
    ),
    _TemplateSpec(
        template_id="device-laptop-desk",
        item_type="landing_hero",
        label="Sleek Aluminum Laptop on Architectural Studio Desk",
        variant_tone="neutral",
        rel_path="devices/device-laptop-desk.png",
        width=1280,
        height=800,
        print_zone=PrintZoneSpec(x=0.26, y=0.22, w=0.48, h=0.40, physical_width_mm=240.0, placement_label="Centered laptop hero viewport"),
        recolorable_region=(0.198, 0.154, 0.604, 0.604),
        material_physics="CNC-machined anodized aluminum laptop with obsidian glass display bezel resting on a warm architectural stone desk shelf",
        renderer=_render_laptop_desk,
        live_prompt="Architectural front-facing studio product photograph of a sleek unibody silver-aluminum laptop open straight-on resting on a minimal pale travertine desk against a #F4F2EE studio wall, clean blank matte neutral light gray screen with zero UI, zero logos, zero text.",
    ),
)


def _compute_luminance_entropy(img: Image.Image) -> float:
    gray = img.convert("L")
    hist = gray.histogram()
    total = max(1, sum(hist))
    entropy = 0.0
    for count in hist:
        if count > 0:
            p = count / total
            entropy -= p * math.log2(p)
    return round(entropy, 3)


def _try_live_nano_banana_upgrade(spec: _TemplateSpec, out_path: Path) -> bool:
    """Optionally upgrade a blank template with Nano Banana Pro when `GEMINI_API_KEY` is configured."""
    from src.agents.gemini_client import (
        MODEL_FALLBACKS,
        NANO_BANANA_PRO_MODEL,
        is_gemini_configured,
    )

    if not is_gemini_configured():
        return False

    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore

        client = genai.Client(
            api_key=os.getenv("GEMINI_API_KEY", "").strip(),
            http_options=types.HttpOptions(timeout=60000),
        )
        candidates = MODEL_FALLBACKS.get(NANO_BANANA_PRO_MODEL, [NANO_BANANA_PRO_MODEL])
        for model_name in candidates:
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=spec.live_prompt,
                    config=types.GenerateContentConfig(response_modalities=["IMAGE"]),
                )
                parts = (
                    response.candidates[0].content.parts
                    if response and response.candidates
                    else []
                )
                for part in parts:
                    inline = getattr(part, "inline_data", None)
                    if not (inline and getattr(inline, "data", None)):
                        continue
                    raw = (
                        inline.data
                        if isinstance(inline.data, bytes)
                        else base64.b64decode(inline.data)
                    )
                    with Image.open(io.BytesIO(raw)) as gen_im:
                        rgb = gen_im.convert("RGB")
                        if min(rgb.size) < 512 or _compute_luminance_entropy(rgb) < 0.45:
                            continue
                        resized = rgb.resize((spec.width, spec.height), Image.Resampling.LANCZOS)
                        out_path.parent.mkdir(parents=True, exist_ok=True)
                        resized.save(out_path, format="PNG", optimize=True)
                        return True
            except Exception as exc:  # noqa: BLE001
                logger.debug("Live Nano Banana upgrade skipped for %s on %s: %s", spec.template_id, model_name, exc)
    except Exception as exc:  # noqa: BLE001
        logger.debug("Live Nano Banana client unavailable: %s", exc)
        return False
    return False


def generate_all_templates(*, use_live: bool = False) -> BaseTemplateCatalog:
    """Generate all 12 curated studio blank PNGs and write `manifest.json`."""
    BUILTIN_BASE_TEMPLATES_DIR.mkdir(parents=True, exist_ok=True)
    entries: list[BaseTemplateEntry] = []

    for spec in TEMPLATE_SPECS:
        out_path = resolve_contained_path(BUILTIN_BASE_TEMPLATES_DIR, spec.rel_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)

        source_label = "pillow_studio"
        if use_live and _try_live_nano_banana_upgrade(spec, out_path):
            source_label = "nano_banana_pro"
        else:
            img = spec.renderer()
            if img.size != (spec.width, spec.height):
                img = img.resize((spec.width, spec.height), Image.Resampling.LANCZOS)
            img.save(out_path, format="PNG", optimize=True)

        print(f"  [OK] {spec.template_id:<26} {spec.width}x{spec.height}  ({source_label}) -> {spec.rel_path}")
        entries.append(
            BaseTemplateEntry(
                template_id=spec.template_id,
                item_type=spec.item_type,
                label=spec.label,
                variant_tone=spec.variant_tone,
                image_path=spec.rel_path,
                image_url=f"/base-templates/{spec.rel_path}",
                width=spec.width,
                height=spec.height,
                print_zone=spec.print_zone,
                recolorable_region=spec.recolorable_region,
                material_physics=spec.material_physics,
                is_custom=False,
                brand_id=None,
            )
        )

    catalog = BaseTemplateCatalog(version="1.0", templates=entries)
    manifest_path = BUILTIN_BASE_TEMPLATES_DIR / "manifest.json"
    manifest_path.write_text(
        json.dumps(catalog.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote manifest ({len(entries)} templates) -> {manifest_path}")
    return catalog


def verify_templates() -> int:
    """Verify `manifest.json` and all 12 built-in studio PNGs (existence, >= 768px decode, non-blank entropy)."""
    manifest_path = BUILTIN_BASE_TEMPLATES_DIR / "manifest.json"
    if not manifest_path.is_file():
        print(f"[FAIL] Manifest missing: {manifest_path}", file=sys.stderr)
        return 1

    catalog = BaseTemplateCatalog.model_validate_json(manifest_path.read_text(encoding="utf-8"))
    expected_ids = {spec.template_id for spec in TEMPLATE_SPECS}
    found_ids = {entry.template_id for entry in catalog.templates}

    missing_ids = sorted(expected_ids - found_ids)
    if missing_ids:
        print(f"[FAIL] Manifest missing template IDs: {', '.join(missing_ids)}", file=sys.stderr)
        return 1

    errors: list[str] = []
    for entry in catalog.templates:
        try:
            img_path = resolve_contained_path(BUILTIN_BASE_TEMPLATES_DIR, entry.image_path)
        except ValueError as exc:
            errors.append(f"{entry.template_id}: unsafe image_path ({exc})")
            continue

        if not img_path.is_file():
            errors.append(f"{entry.template_id}: missing file {img_path}")
            continue

        try:
            with Image.open(img_path) as im:
                rgb = im.convert("RGB")
                w, h = rgb.size
                entropy = _compute_luminance_entropy(rgb)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{entry.template_id}: Pillow decode failed ({exc})")
            continue

        if w < 768 or h < 768:
            errors.append(f"{entry.template_id}: dimensions {w}x{h} below 768px floor")
        if (w, h) != (entry.width, entry.height):
            errors.append(f"{entry.template_id}: manifest declares {entry.width}x{entry.height}, PNG is {w}x{h}")
        if entropy < 0.45:
            errors.append(f"{entry.template_id}: low luminance entropy ({entropy:.3f} < 0.45)")
        else:
            print(f"  [PASS] {entry.template_id:<26} {w}x{h}  entropy={entropy:.3f}  {entry.image_url}")

    if errors:
        for err in errors:
            print(f"  [FAIL] {err}", file=sys.stderr)
        return 1

    print(f"Verified {len(catalog.templates)} curated studio base templates successfully.")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate or verify Markedown's 12 curated studio blank base templates.")
    parser.add_argument("--verify", action="store_true", help="Verify manifest.json and all 12 PNG files without regenerating.")
    parser.add_argument("--live", action="store_true", help="Attempt Nano Banana Pro live studio upgrade when GEMINI_API_KEY is configured.")
    args = parser.parse_args(argv)

    if args.verify:
        return verify_templates()

    generate_all_templates(use_live=args.live)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
