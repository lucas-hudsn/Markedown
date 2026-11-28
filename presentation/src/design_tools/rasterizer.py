"""SVG-to-PNG Rasterizer, Palette Reference Swatch Builder & Pillow Pixel Auditor (`src/design_tools/rasterizer.py`).

Solves two critical multimodal blind spots across Markedown's generation pipelines:
1. Brand logos and Neon SVG outputs are `.svg` files — `load_multimodal_asset_bytes()` previously
   returned `None` for `.svg`, so Nano Banana and Gemini Vision never received real logo pixels.
   This module rasterizes any local `.svg` cleanly into a cached high-resolution PNG using:
   - Optional native vector rasterizers (`cairosvg` / `resvg_py`) when installed
   - Pure-Python Pillow vector/Bezier/text rasterizer (100% offline, deterministic, cross-platform,
     safe via `defusedxml`) so brand logos and SVGs always render crisply without external daemons.
2. Live Nano Banana raster outputs previously skipped validation (`score: 100` hardcoded).
   `audit_raster_image_pixels()` performs real Pillow checks (decode integrity, resolution,
   non-blank entropy, dominant body color proximity via CIEDE2000, and `onboarding.avoid` collision
   detection) before handing pixels to `gemini-4-neon` Vision QA.
"""

from __future__ import annotations

import logging
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont
from pydantic import BaseModel, Field

from src.design_tools.color_math import delta_e_00
from src.models.brand import BrandMaster
from src.security import (
    SVG_XML_PARSE_ERROR,
    parse_svg_xml_safely,
    sanitize_svg_security,
)

logger = logging.getLogger(__name__)

_PATH_TOKEN_RE = re.compile(r"[MmLlHhVvCcQqZz]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?")
_TRANSFORM_TRANSLATE_RE = re.compile(r"translate\(\s*([-+]?\d*\.?\d+)(?:[\s,]+([-+]?\d*\.?\d+))?\s*\)")
_TRANSFORM_SCALE_RE = re.compile(r"scale\(\s*([-+]?\d*\.?\d+)(?:[\s,]+([-+]?\d*\.?\d+))?\s*\)")


class RasterPixelAudit(BaseModel):
    """Deterministic pixel-level inspection report for a raster PNG/JPEG/WEBP artifact."""

    image_path: str
    valid_image: bool = True
    width: int = 0
    height: int = 0
    min_dimension_ok: bool = True
    non_blank_ok: bool = True
    entropy: float = 0.0
    dominant_hexes: list[str] = Field(default_factory=list)
    sampled_body_hex: str | None = None
    body_delta_e_00: float | None = None
    avoid_color_hits: list[str] = Field(default_factory=list)
    passed: bool = True
    score: int = Field(default=100, ge=0, le=100)
    issues: list[str] = Field(default_factory=list)


def _parse_hex_rgba(value: str | None, opacity: float = 1.0) -> tuple[int, int, int, int] | None:
    if not value:
        return None
    cleaned = value.strip().lower()
    if cleaned in {"none", "transparent", ""}:
        return None
    if cleaned == "white":
        cleaned = "#ffffff"
    elif cleaned == "black":
        cleaned = "#000000"
    if not cleaned.startswith("#"):
        return None
    h = cleaned[1:]
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    if len(h) != 6:
        return None
    try:
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    except ValueError:
        return None
    a = max(0, min(255, round(opacity * 255)))
    return (r, g, b, a)


def _rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    return f"#{rgb[0]:02X}{rgb[1]:02X}{rgb[2]:02X}"


def _float_attr(el: Any, name: str, default: float = 0.0) -> float:
    raw = str(el.attrib.get(name, "")).strip()
    if not raw:
        return default
    raw = re.sub(r"(?:px|pt|rem|em|%)$", "", raw, flags=re.IGNORECASE).strip()
    try:
        return float(raw)
    except ValueError:
        return default


def _load_font(size_px: int, *, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    size = max(10, size_px)
    candidates = (
        [
            "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        ]
        if bold
        else [
            "/System/Library/Fonts/Helvetica.ttc",
            "/System/Library/Fonts/Supplemental/Arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    )
    for path_str in candidates:
        if Path(path_str).is_file():
            try:
                return ImageFont.truetype(path_str, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def _sample_cubic(
    p0: tuple[float, float],
    p1: tuple[float, float],
    p2: tuple[float, float],
    p3: tuple[float, float],
    steps: int = 12,
) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    for i in range(1, steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = (mt**3) * p0[0] + 3 * (mt**2) * t * p1[0] + 3 * mt * (t**2) * p2[0] + (t**3) * p3[0]
        y = (mt**3) * p0[1] + 3 * (mt**2) * t * p1[1] + 3 * mt * (t**2) * p2[1] + (t**3) * p3[1]
        pts.append((x, y))
    return pts


def _sample_quadratic(
    p0: tuple[float, float],
    p1: tuple[float, float],
    p2: tuple[float, float],
    steps: int = 10,
) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    for i in range(1, steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = (mt**2) * p0[0] + 2 * mt * t * p1[0] + (t**2) * p2[0]
        y = (mt**2) * p0[1] + 2 * mt * t * p1[1] + (t**2) * p2[1]
        pts.append((x, y))
    return pts


def _parse_svg_path_subpaths(d_str: str) -> list[list[tuple[float, float]]]:
    """Parse common SVG path commands (`M/L/H/V/C/Q/Z`, absolute & relative) into sampled point loops."""
    tokens = _PATH_TOKEN_RE.findall(d_str or "")
    if not tokens:
        return []

    subpaths: list[list[tuple[float, float]]] = []
    current: list[tuple[float, float]] = []
    cx, cy = 0.0, 0.0
    sx, sy = 0.0, 0.0
    idx = 0
    cmd = ""

    def _is_cmd(tok: str) -> bool:
        return len(tok) == 1 and tok.isalpha()

    def _next_num() -> float:
        nonlocal idx
        val = float(tokens[idx])
        idx += 1
        return val

    while idx < len(tokens):
        if _is_cmd(tokens[idx]):
            cmd = tokens[idx]
            idx += 1
        elif not cmd:
            idx += 1
            continue

        try:
            if cmd in {"M", "m"}:
                if current:
                    subpaths.append(current)
                    current = []
                nx, ny = _next_num(), _next_num()
                if cmd == "m":
                    nx += cx
                    ny += cy
                cx, cy = nx, ny
                sx, sy = cx, cy
                current.append((cx, cy))
                cmd = "L" if cmd == "M" else "l"
            elif cmd in {"L", "l"}:
                nx, ny = _next_num(), _next_num()
                if cmd == "l":
                    nx += cx
                    ny += cy
                cx, cy = nx, ny
                current.append((cx, cy))
            elif cmd in {"H", "h"}:
                nx = _next_num()
                cx = cx + nx if cmd == "h" else nx
                current.append((cx, cy))
            elif cmd in {"V", "v"}:
                ny = _next_num()
                cy = cy + ny if cmd == "v" else ny
                current.append((cx, cy))
            elif cmd in {"C", "c"}:
                x1, y1, x2, y2, x3, y3 = (_next_num() for _ in range(6))
                if cmd == "c":
                    x1 += cx
                    y1 += cy
                    x2 += cx
                    y2 += cy
                    x3 += cx
                    y3 += cy
                current.extend(_sample_cubic((cx, cy), (x1, y1), (x2, y2), (x3, y3)))
                cx, cy = x3, y3
            elif cmd in {"Q", "q"}:
                x1, y1, x2, y2 = (_next_num() for _ in range(4))
                if cmd == "q":
                    x1 += cx
                    y1 += cy
                    x2 += cx
                    y2 += cy
                current.extend(_sample_quadratic((cx, cy), (x1, y1), (x2, y2)))
                cx, cy = x2, y2
            elif cmd in {"Z", "z"}:
                if current:
                    current.append((sx, sy))
                    subpaths.append(current)
                    current = []
                cx, cy = sx, sy
                cmd = ""
            else:
                # Skip unsupported command gracefully
                cmd = ""
        except (IndexError, ValueError):
            break

    if current:
        subpaths.append(current)
    return subpaths


def _combine_transform(
    tx: float,
    ty: float,
    sx: float,
    sy: float,
    transform_str: str,
) -> tuple[float, float, float, float]:
    if not transform_str:
        return tx, ty, sx, sy
    for m in _TRANSFORM_TRANSLATE_RE.finditer(transform_str):
        dx = float(m.group(1))
        dy = float(m.group(2)) if m.group(2) is not None else 0.0
        tx += dx * sx
        ty += dy * sy
    for m in _TRANSFORM_SCALE_RE.finditer(transform_str):
        fsx = float(m.group(1))
        fsy = float(m.group(2)) if m.group(2) is not None else fsx
        sx *= fsx
        sy *= fsy
    return tx, ty, sx, sy


def _rasterize_svg_with_pillow(
    svg_text: str,
    out_png_path: Path,
    *,
    width: int = 1024,
) -> Path:
    """Pure-Python Pillow rasterizer for clean vector brand logos and Neon SVG studio illustrations."""
    cleaned = sanitize_svg_security(svg_text)
    root = parse_svg_xml_safely(cleaned)

    vb = root.attrib.get("viewBox", "")
    vb_parts = [float(p) for p in re.split(r"[\s,]+", vb.strip()) if p]
    if len(vb_parts) == 4 and vb_parts[2] > 0 and vb_parts[3] > 0:
        vx, vy, vw, vh = vb_parts
    else:
        vx, vy = 0.0, 0.0
        vw = _float_attr(root, "width", 800.0) or 800.0
        vh = _float_attr(root, "height", 500.0) or 500.0

    target_w = max(64, min(2048, int(width)))
    scale_base = target_w / max(vw, 1.0)
    target_h = max(64, min(2048, round(vh * scale_base)))

    img = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img, "RGBA")

    def _pt(x: float, y: float, tx: float, ty: float, sx: float, sy: float) -> tuple[float, float]:
        return ((x * sx + tx - vx) * scale_base, (y * sy + ty - vy) * scale_base)

    def _walk(node: Any, tx: float, ty: float, sx: float, sy: float, inherited_opacity: float) -> None:
        tag = node.tag.split("}")[-1] if isinstance(node.tag, str) else ""
        if tag in {"defs", "clipPath", "style", "title", "desc", "metadata"}:
            return

        ntx, nty, nsx, nsy = _combine_transform(tx, ty, sx, sy, node.attrib.get("transform", ""))
        node_op = inherited_opacity * _float_attr(node, "opacity", 1.0)

        # Nested <svg x="..." y="..." width="..." height="..." viewBox="...">
        if tag == "svg" and node is not root:
            nx = _float_attr(node, "x", 0.0)
            ny = _float_attr(node, "y", 0.0)
            nw = _float_attr(node, "width", vw)
            nh = _float_attr(node, "height", vh)
            sub_vb = [float(p) for p in re.split(r"[\s,]+", node.attrib.get("viewBox", "").strip()) if p]
            if len(sub_vb) == 4 and sub_vb[2] > 0 and sub_vb[3] > 0:
                sub_s = min(nw / sub_vb[2], nh / sub_vb[3])
                ntx += (nx - sub_vb[0] * sub_s) * nsx
                nty += (ny - sub_vb[1] * sub_s) * nsy
                nsx *= sub_s
                nsy *= sub_s
            else:
                ntx += nx * nsx
                nty += ny * nsy

        fill_op = node_op * _float_attr(node, "fill-opacity", 1.0)
        stroke_op = node_op * _float_attr(node, "stroke-opacity", 1.0)
        fill_col = _parse_hex_rgba(node.attrib.get("fill"), fill_op)
        stroke_col = _parse_hex_rgba(node.attrib.get("stroke"), stroke_op)
        stroke_w = max(1, round(_float_attr(node, "stroke-width", 1.0) * nsx * scale_base))

        if tag == "rect":
            x = _float_attr(node, "x", 0.0)
            y = _float_attr(node, "y", 0.0)
            w = _float_attr(node, "width", 0.0)
            h = _float_attr(node, "height", 0.0)
            rx = _float_attr(node, "rx", 0.0) * nsx * scale_base
            x0, y0 = _pt(x, y, ntx, nty, nsx, nsy)
            x1, y1 = _pt(x + w, y + h, ntx, nty, nsx, nsy)
            if x1 > x0 and y1 > y0:
                if rx > 0.5:
                    draw.rounded_rectangle(
                        [x0, y0, x1, y1],
                        radius=min(rx, (x1 - x0) / 2.0, (y1 - y0) / 2.0),
                        fill=fill_col,
                        outline=stroke_col,
                        width=stroke_w if stroke_col else 0,
                    )
                else:
                    draw.rectangle(
                        [x0, y0, x1, y1],
                        fill=fill_col,
                        outline=stroke_col,
                        width=stroke_w if stroke_col else 0,
                    )
        elif tag == "circle":
            cx = _float_attr(node, "cx", 0.0)
            cy = _float_attr(node, "cy", 0.0)
            r = _float_attr(node, "r", 0.0)
            x0, y0 = _pt(cx - r, cy - r, ntx, nty, nsx, nsy)
            x1, y1 = _pt(cx + r, cy + r, ntx, nty, nsx, nsy)
            if x1 > x0 and y1 > y0:
                draw.ellipse([x0, y0, x1, y1], fill=fill_col, outline=stroke_col, width=stroke_w if stroke_col else 0)
        elif tag == "ellipse":
            cx = _float_attr(node, "cx", 0.0)
            cy = _float_attr(node, "cy", 0.0)
            rx = _float_attr(node, "rx", 0.0)
            ry = _float_attr(node, "ry", 0.0)
            x0, y0 = _pt(cx - rx, cy - ry, ntx, nty, nsx, nsy)
            x1, y1 = _pt(cx + rx, cy + ry, ntx, nty, nsx, nsy)
            if x1 > x0 and y1 > y0:
                draw.ellipse([x0, y0, x1, y1], fill=fill_col, outline=stroke_col, width=stroke_w if stroke_col else 0)
        elif tag == "line":
            x1, y1 = _pt(_float_attr(node, "x1", 0.0), _float_attr(node, "y1", 0.0), ntx, nty, nsx, nsy)
            x2, y2 = _pt(_float_attr(node, "x2", 0.0), _float_attr(node, "y2", 0.0), ntx, nty, nsx, nsy)
            if stroke_col:
                draw.line([x1, y1, x2, y2], fill=stroke_col, width=stroke_w)
        elif tag in {"polygon", "polyline"}:
            nums = [float(n) for n in re.findall(r"[-+]?(?:\d*\.\d+|\d+)", node.attrib.get("points", ""))]
            pts = [_pt(nums[i], nums[i + 1], ntx, nty, nsx, nsy) for i in range(0, len(nums) - 1, 2)]
            if len(pts) >= 2:
                if tag == "polygon" and fill_col and len(pts) >= 3:
                    draw.polygon(pts, fill=fill_col, outline=stroke_col)
                elif stroke_col:
                    draw.line(pts + ([pts[0]] if tag == "polygon" else []), fill=stroke_col, width=stroke_w)
        elif tag == "path":
            subpaths = _parse_svg_path_subpaths(node.attrib.get("d", ""))
            for sp in subpaths:
                pts = [_pt(px, py, ntx, nty, nsx, nsy) for px, py in sp]
                if len(pts) >= 3 and fill_col:
                    draw.polygon(pts, fill=fill_col, outline=stroke_col)
                elif len(pts) >= 2 and stroke_col:
                    draw.line(pts, fill=stroke_col, width=stroke_w)
        elif tag == "text":
            base_x = _float_attr(node, "x", 0.0)
            base_y = _float_attr(node, "y", 0.0)
            fsize = _float_attr(node, "font-size", 16.0) * nsy * scale_base
            fw_str = str(node.attrib.get("font-weight", "400")).lower()
            is_bold = fw_str in {"bold", "600", "700", "800", "900"}
            font = _load_font(round(fsize), bold=is_bold)
            anchor_attr = str(node.attrib.get("text-anchor", "start")).lower()
            pil_anchor = {"middle": "ms", "end": "rs"}.get(anchor_attr, "ls")
            tcol = fill_col or (37, 37, 37, 255)

            tspans = [ch for ch in list(node) if isinstance(ch.tag, str) and ch.tag.split("}")[-1] == "tspan"]
            if tspans:
                cur_y = base_y
                for ts in tspans:
                    txt = (ts.text or "").strip()
                    tx_pos = _float_attr(ts, "x", base_x)
                    dy = _float_attr(ts, "dy", 0.0)
                    cur_y += dy
                    if txt:
                        px, py = _pt(tx_pos, cur_y, ntx, nty, nsx, nsy)
                        draw.text((px, py), txt, fill=tcol, font=font, anchor=pil_anchor)
            else:
                txt = "".join(node.itertext()).strip()
                if txt:
                    px, py = _pt(base_x, base_y, ntx, nty, nsx, nsy)
                    draw.text((px, py), txt, fill=tcol, font=font, anchor=pil_anchor)

        for child in list(node):
            _walk(child, ntx, nty, nsx, nsy, node_op)

    _walk(root, 0.0, 0.0, 1.0, 1.0, 1.0)
    out_png_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_png_path, format="PNG", optimize=True)
    return out_png_path


def rasterize_svg_to_png(
    svg_path: Path,
    out_png_path: Path | None = None,
    *,
    width: int = 1024,
) -> Path | None:
    """Rasterize a local `.svg` file into a cached PNG for Nano Banana & Gemini Vision multimodal calls."""
    if not svg_path.is_file() or svg_path.suffix.lower() != ".svg":
        return None
    target = out_png_path or svg_path.with_suffix(".png")
    try:
        if target.is_file() and target.stat().st_mtime >= svg_path.stat().st_mtime and target.stat().st_size > 64:
            return target
    except OSError:
        pass

    svg_text = svg_path.read_text(encoding="utf-8")

    # Backend 1: Optional cairosvg if available
    try:
        import cairosvg  # type: ignore

        target.parent.mkdir(parents=True, exist_ok=True)
        cairosvg.svg2png(
            bytestring=sanitize_svg_security(svg_text).encode("utf-8"),
            write_to=str(target),
            output_width=width,
        )
        if target.is_file() and target.stat().st_size > 64:
            return target
    except (ImportError, OSError, ValueError, RuntimeError, *SVG_XML_PARSE_ERROR) as exc:
        logger.debug("Optional cairosvg rasterization unavailable for %s: %s", svg_path, exc)

    # Backend 2: Pure-Python Pillow vector/Bezier/text rasterizer (deterministic, zero shell commands)
    try:
        return _rasterize_svg_with_pillow(svg_text, target, width=width)
    except (OSError, ValueError, *SVG_XML_PARSE_ERROR) as exc:
        logger.debug("SVG rasterization failed for %s: %s", svg_path, exc)
        return None


def ensure_brand_logo_pngs(brand: BrandMaster) -> dict[str, Path]:
    """Ensure crisp transparent PNG siblings exist for the brand's light, dark, and mark SVG logos."""
    from src.agents.nodes.visual_editor import ensure_brand_logo_assets
    from src.security import resolve_safe_asset_path

    ensure_brand_logo_assets(brand)
    out: dict[str, Path] = {}
    for slot in ("logo_light", "logo_dark", "logo_mark"):
        ref = getattr(brand.visuals.assets, slot, None)
        local = resolve_safe_asset_path(ref)
        if local is None:
            continue
        if local.suffix.lower() == ".png":
            out[slot] = local
        elif local.suffix.lower() == ".svg":
            png_path = rasterize_svg_to_png(local, width=1024)
            if png_path is not None:
                out[slot] = png_path
    return out


def build_palette_swatch_strip_png(
    brand: BrandMaster,
    *,
    body_hex: str,
    ink_hex: str,
    accent_hex: str,
    out_path: Path,
) -> Path:
    """Render a compact horizontal color-reference strip PNG for Nano Banana / Vision QA."""
    w, h = 768, 128
    img = Image.new("RGB", (w, h), (252, 250, 245))
    draw = ImageDraw.Draw(img)
    font = _load_font(15, bold=True)
    small = _load_font(12, bold=False)

    swatches = [
        ("BODY", body_hex),
        ("INK / LOGO", ink_hex),
        ("ACCENT", accent_hex),
        ("PRIMARY", brand.visuals.colors.primary),
    ]
    col_w = w // len(swatches)
    for idx, (label, hx) in enumerate(swatches):
        x0 = idx * col_w + 10
        x1 = (idx + 1) * col_w - 10
        rgba = _parse_hex_rgba(hx) or (37, 37, 37, 255)
        draw.rectangle([x0, 14, x1, 78], fill=rgba[:3], outline=(210, 210, 210), width=1)
        draw.text((x0 + 4, 84), label, fill=(40, 40, 40), font=small)
        draw.text((x0 + 4, 102), hx.upper(), fill=(15, 15, 15), font=font)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="PNG", optimize=True)
    return out_path


def audit_raster_image_pixels(
    image_path: Path,
    *,
    target_body_hex: str | None = None,
    avoid_hexes: list[str] | None = None,
    sample_region: tuple[float, float, float, float] | None = None,
    min_dim: int = 256,
) -> RasterPixelAudit:
    """Inspect a generated raster image with Pillow for integrity, entropy, color fidelity & avoid collisions."""
    if not image_path.is_file():
        return RasterPixelAudit(
            image_path=str(image_path),
            valid_image=False,
            passed=False,
            score=0,
            issues=["Raster image file does not exist on disk."],
        )

    try:
        with Image.open(image_path) as im:
            rgb = im.convert("RGB")
            w, h = rgb.size
            gray = rgb.convert("L")
            hist = gray.histogram()
            total_px = max(1, sum(hist))
            entropy = 0.0
            for count in hist:
                if count > 0:
                    p = count / total_px
                    entropy -= p * math.log2(p)
            entropy = round(entropy, 3)

            # Crop sample region (default center 50% where product silhouette sits)
            rx, ry, rw, rh = sample_region or (0.25, 0.25, 0.50, 0.50)
            crop = rgb.crop(
                (
                    max(0, int(w * rx)),
                    max(0, int(h * ry)),
                    min(w, int(w * (rx + rw))),
                    min(h, int(h * (ry + rh))),
                )
            )
            small = crop.resize((48, 48), Image.Resampling.BILINEAR)
            pixel_iter = getattr(small, "get_flattened_data", small.getdata)()
            quantized = [
                ((r // 16) * 16 + 8, (g // 16) * 16 + 8, (b // 16) * 16 + 8)
                for (r, g, b) in pixel_iter
            ]
            top_bins = Counter(quantized).most_common(5)
            dominant_hexes = [_rgb_to_hex(bin_rgb) for bin_rgb, _ in top_bins]
            sampled_body = dominant_hexes[0] if dominant_hexes else None
    except Exception as exc:  # noqa: BLE001
        return RasterPixelAudit(
            image_path=str(image_path),
            valid_image=False,
            passed=False,
            score=0,
            issues=[f"Failed to decode raster image: {exc}"],
        )

    issues: list[str] = []
    min_ok = w >= min_dim and h >= min_dim
    if not min_ok:
        issues.append(f"Image resolution {w}x{h} is below minimum {min_dim}px studio quality floor.")

    non_blank_ok = entropy >= 0.45
    if not non_blank_ok:
        issues.append(f"Image appears flat/blank (luminance entropy={entropy:.2f}).")

    body_de: float | None = None
    if target_body_hex and dominant_hexes:
        try:
            body_de = round(min(delta_e_00(hx, target_body_hex) for hx in dominant_hexes[:3]), 2)
        except (ValueError, TypeError) as exc:
            logger.debug("Body delta_e_00 comparison skipped for %s: %s", target_body_hex, exc)
            body_de = None

    avoid_hits: list[str] = []
    for bad in avoid_hexes or []:
        norm_bad = bad.strip().upper()
        if not norm_bad.startswith("#") or len(norm_bad) not in {4, 7}:
            continue
        if len(norm_bad) == 4:
            norm_bad = "#" + "".join(ch * 2 for ch in norm_bad[1:])
        for dom in dominant_hexes[:2]:
            try:
                # Only flag if target itself isn't close to the avoided color (e.g., dark neutral)
                if delta_e_00(dom, norm_bad) <= 4.5 and (
                    not target_body_hex or delta_e_00(target_body_hex, norm_bad) > 6.0
                ):
                    avoid_hits.append(f"{dom} ≈ avoided {norm_bad}")
            except (ValueError, TypeError) as exc:
                logger.debug("Avoid-color delta_e_00 check skipped for %s vs %s: %s", dom, norm_bad, exc)
                continue
    if avoid_hits:
        issues.append(f"Dominant raster pixels collide with onboarding.avoid colors: {', '.join(avoid_hits)}.")

    score = max(0, 100 - len(issues) * 20)
    passed = min_ok and non_blank_ok and len(avoid_hits) == 0
    return RasterPixelAudit(
        image_path=str(image_path),
        valid_image=True,
        width=w,
        height=h,
        min_dimension_ok=min_ok,
        non_blank_ok=non_blank_ok,
        entropy=entropy,
        dominant_hexes=dominant_hexes,
        sampled_body_hex=sampled_body,
        body_delta_e_00=body_de,
        avoid_color_hits=avoid_hits,
        passed=passed,
        score=score,
        issues=issues,
    )
