"""Curated Blank Studio Base Template Catalog & Deterministic Preview Compositor (`src/assets/base_catalog.py`).

Manages:
1. Built-in studio blank base templates stored under `presentation/assets/base_templates/`
   with normalized `print_zone` and `recolorable_region` metadata in `manifest.json`.
2. Per-brand custom uploaded blank product templates stored securely under
   `presentation/outputs/base_templates/<brand_id>/` (EXIF-stripped, PNG re-encoded, <= 2048px).
3. Deterministic shading-preserving Pillow tinting + aspect-fit logo & accent compositing
   (`compose_base_template_preview`) for instant offline previews and structured Nano Banana inputs.
"""

from __future__ import annotations

import io
import json
import logging
import os
import re
import threading
import uuid
from pathlib import Path
from typing import Literal

from PIL import (
    Image,
    ImageChops,
    ImageDraw,
    ImageFilter,
    ImageFont,
    ImageOps,
    ImageStat,
)
from pydantic import BaseModel, Field

from src.design_tools.rasterizer import rasterize_svg_to_png
from src.security import (
    resolve_contained_path,
    validate_safe_slug,
    validate_uploaded_image_bytes,
)

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BUILTIN_BASE_TEMPLATES_DIR = PROJECT_ROOT / "assets" / "base_templates"
CUSTOM_BASE_TEMPLATES_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "base_templates"

ALLOWED_ITEM_TYPES: tuple[str, ...] = (
    "apparel",
    "tote_bag",
    "drinkware",
    "notebook_stationery",
    "packaging_box",
    "event_signage",
    "sticker_lanyard",
    "landing_hero",
    "slide_visual",
)

VariantTone = Literal["light", "dark", "neutral"]

_MAX_CUSTOM_DIMENSION = 2048
_NON_SLUG_RE = re.compile(r"[^A-Za-z0-9._-]+")
_MANIFEST_LOCK = threading.Lock()


class PrintZoneSpec(BaseModel):
    """Normalized printable/brandable area on a base template."""

    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)
    w: float = Field(ge=0.0, le=1.0)
    h: float = Field(ge=0.0, le=1.0)
    physical_width_mm: float = 110.0
    placement_label: str = "Centered front"


class BaseTemplateEntry(BaseModel):
    """Single blank studio product or device base template."""

    template_id: str
    item_type: str
    label: str
    variant_tone: VariantTone
    image_path: str
    image_url: str
    width: int = 1024
    height: int = 1024
    print_zone: PrintZoneSpec
    recolorable_region: tuple[float, float, float, float]
    material_physics: str
    is_custom: bool = False
    brand_id: str | None = None


class BaseTemplateCatalog(BaseModel):
    """Versioned manifest of studio blank base templates."""

    version: str = "1.0"
    templates: list[BaseTemplateEntry] = Field(default_factory=list)


_DEFAULT_PRINT_ZONES: dict[str, PrintZoneSpec] = {
    "apparel": PrintZoneSpec(
        x=0.33,
        y=0.28,
        w=0.34,
        h=0.24,
        physical_width_mm=120.0,
        placement_label="Centered upper chest",
    ),
    "tote_bag": PrintZoneSpec(
        x=0.29,
        y=0.45,
        w=0.42,
        h=0.28,
        physical_width_mm=165.0,
        placement_label="Centered front panel",
    ),
    "drinkware": PrintZoneSpec(
        x=0.37,
        y=0.38,
        w=0.26,
        h=0.26,
        physical_width_mm=62.0,
        placement_label="Centered vertical body",
    ),
    "notebook_stationery": PrintZoneSpec(
        x=0.32,
        y=0.30,
        w=0.36,
        h=0.24,
        physical_width_mm=85.0,
        placement_label="Upper center cover emboss",
    ),
    "packaging_box": PrintZoneSpec(
        x=0.28,
        y=0.27,
        w=0.44,
        h=0.30,
        physical_width_mm=150.0,
        placement_label="Centered lid top",
    ),
    "event_signage": PrintZoneSpec(
        x=0.22,
        y=0.22,
        w=0.56,
        h=0.40,
        physical_width_mm=1400.0,
        placement_label="Eye-level hero banner center",
    ),
    "sticker_lanyard": PrintZoneSpec(
        x=0.19,
        y=0.47,
        w=0.27,
        h=0.24,
        physical_width_mm=70.0,
        placement_label="Credential pass & sticker center",
    ),
    "landing_hero": PrintZoneSpec(
        x=0.28,
        y=0.23,
        w=0.44,
        h=0.35,
        physical_width_mm=240.0,
        placement_label="Laptop display hero canvas",
    ),
    "slide_visual": PrintZoneSpec(
        x=0.18,
        y=0.20,
        w=0.64,
        h=0.52,
        physical_width_mm=260.0,
        placement_label="Centered visual frame",
    ),
}


def _parse_hex_rgb(hex_color: str, fallback: tuple[int, int, int] = (37, 37, 37)) -> tuple[int, int, int]:
    cleaned = (hex_color or "").strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    if len(cleaned) != 6:
        return fallback
    try:
        return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))
    except ValueError:
        return fallback


def _clamp_u8(val: float) -> int:
    return max(0, min(255, round(val)))


def _load_font(size_px: int, *, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    size = max(11, int(size_px))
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


def _resolve_manifest_image_path(base_dir: Path, raw_image_path: str) -> Path | None:
    """Resolve an entry's `image_path` safely within `base_dir` (supports relative & contained absolute)."""
    cleaned = (raw_image_path or "").strip()
    if not cleaned:
        return None
    candidate = Path(cleaned)
    base_resolved = base_dir.resolve()
    try:
        if candidate.is_absolute():
            resolved = candidate.resolve()
            if resolved.is_relative_to(base_resolved):
                return resolved
            return None
        return resolve_contained_path(base_resolved, cleaned)
    except ValueError:
        return None


def _load_manifest_entries(
    manifest_path: Path,
    base_dir: Path,
    *,
    is_custom: bool,
    brand_id: str | None = None,
) -> list[BaseTemplateEntry]:
    if not manifest_path.is_file():
        return []
    try:
        catalog = BaseTemplateCatalog.model_validate_json(manifest_path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        logger.warning("Failed to parse base template manifest %s: %s", manifest_path, exc)
        return []

    resolved_entries: list[BaseTemplateEntry] = []
    for entry in catalog.templates:
        resolved_img = _resolve_manifest_image_path(base_dir, entry.image_path)
        if resolved_img is None:
            continue
        updates: dict[str, object] = {
            "image_path": str(resolved_img),
            "is_custom": is_custom,
        }
        if is_custom and brand_id:
            updates["brand_id"] = brand_id
        resolved_entries.append(entry.model_copy(update=updates))
    return resolved_entries


def list_base_templates(
    item_type: str | None = None,
    brand_id: str | None = None,
) -> list[BaseTemplateEntry]:
    """List built-in studio base templates plus optional brand-specific custom uploads."""
    templates: list[BaseTemplateEntry] = []

    if brand_id and brand_id.strip():
        safe_brand_id = validate_safe_slug(brand_id, "brand_id")
        brand_dir = resolve_contained_path(CUSTOM_BASE_TEMPLATES_DIR, safe_brand_id)
        custom_manifest = resolve_contained_path(brand_dir, "manifest.json")
        templates.extend(
            _load_manifest_entries(
                custom_manifest,
                brand_dir,
                is_custom=True,
                brand_id=safe_brand_id,
            )
        )

    builtin_manifest = BUILTIN_BASE_TEMPLATES_DIR / "manifest.json"
    templates.extend(
        _load_manifest_entries(
            builtin_manifest,
            BUILTIN_BASE_TEMPLATES_DIR,
            is_custom=False,
            brand_id=None,
        )
    )

    cleaned_type = (item_type or "").strip()
    if cleaned_type and cleaned_type.lower() != "all":
        templates = [tpl for tpl in templates if tpl.item_type == cleaned_type]

    return templates


def resolve_base_template(
    item_type: str,
    surface_theme: str = "auto",
    template_id: str | None = None,
    brand_id: str | None = None,
) -> BaseTemplateEntry | None:
    """Resolve the best blank base template: exact `template_id` -> `item_type` + tone -> any `item_type`."""
    all_templates = list_base_templates(item_type=None, brand_id=brand_id)
    if not all_templates:
        return None

    cleaned_tid = (template_id or "").strip()
    if cleaned_tid:
        for tpl in all_templates:
            if tpl.template_id == cleaned_tid:
                return tpl

    cleaned_type = (item_type or "").strip()
    candidates = [tpl for tpl in all_templates if tpl.item_type == cleaned_type]
    if not candidates:
        return None

    tone = (surface_theme or "auto").strip().lower()
    if tone in {"light", "dark", "neutral"}:
        for tpl in candidates:
            if tpl.variant_tone == tone:
                return tpl
        for tpl in candidates:
            if tpl.variant_tone == "neutral":
                return tpl

    return candidates[0]


def _sample_corner_backdrop_rgb(rgb: Image.Image) -> tuple[int, int, int]:
    """Estimate the cyclorama studio backdrop color from the four image corners."""
    w, h = rgb.size
    patch = max(4, min(20, w // 32, h // 32))
    boxes = (
        (0, 0, patch, patch),
        (w - patch, 0, w, patch),
        (0, h - patch, patch, h),
        (w - patch, h - patch, w, h),
    )
    rs: list[float] = []
    gs: list[float] = []
    bs: list[float] = []
    for box in boxes:
        stat = ImageStat.Stat(rgb.crop(box))
        rs.append(stat.median[0])
        gs.append(stat.median[1])
        bs.append(stat.median[2])
    rs.sort()
    gs.sort()
    bs.sort()
    mid = len(rs) // 2
    return (round(rs[mid]), round(gs[mid]), round(bs[mid]))


def _estimate_recolorable_region(im: Image.Image) -> tuple[float, float, float, float]:
    """Infer a tight normalized `(x, y, w, h)` product body bounding box for uploaded custom templates."""
    w, h = im.size
    if w <= 0 or h <= 0:
        return (0.15, 0.12, 0.70, 0.76)

    if im.mode == "RGBA":
        alpha = im.getchannel("A")
        corner_a = min(
            alpha.getpixel((0, 0)),
            alpha.getpixel((w - 1, 0)),
            alpha.getpixel((0, h - 1)),
            alpha.getpixel((w - 1, h - 1)),
        )
        if corner_a < 128:
            bbox = alpha.point(lambda a: 255 if a > 32 else 0).getbbox()
            if bbox:
                x0, y0, x1, y1 = bbox
                return (
                    round(x0 / w, 4),
                    round(y0 / h, 4),
                    round(max(0.1, (x1 - x0) / w), 4),
                    round(max(0.1, (y1 - y0) / h), 4),
                )

    rgb = im.convert("RGB")
    bg_rgb = _sample_corner_backdrop_rgb(rgb)
    bg_img = Image.new("RGB", (w, h), bg_rgb)
    diff = ImageChops.difference(rgb, bg_img)
    dr, dg, db = diff.split()
    max_diff = ImageChops.lighter(ImageChops.lighter(dr, dg), db)
    mask = max_diff.point(lambda v: 255 if v >= 16 else 0)
    bbox = mask.getbbox()
    if not bbox:
        return (0.15, 0.12, 0.70, 0.76)

    x0, y0, x1, y1 = bbox
    bw = (x1 - x0) / w
    bh = (y1 - y0) / h
    if bw < 0.12 or bh < 0.12 or (bw > 0.96 and bh > 0.96):
        return (0.15, 0.12, 0.70, 0.76)
    return (
        round(x0 / w, 4),
        round(y0 / h, 4),
        round(bw, 4),
        round(bh, 4),
    )


def save_custom_base_template(
    brand_id: str,
    item_type: str,
    label: str,
    image_bytes: bytes,
    filename: str,
    variant_tone: VariantTone = "neutral",
    print_zone: PrintZoneSpec | None = None,
    material_physics: str = "Studio-lit blank product photograph",
) -> BaseTemplateEntry:
    """Validate, sanitize, PNG-reencode, and persist a brand-uploaded custom blank template."""
    safe_brand_id = validate_safe_slug(brand_id, "brand_id")
    safe_item_type = validate_safe_slug(item_type, "item_type")
    if safe_item_type not in ALLOWED_ITEM_TYPES:
        raise ValueError(
            f"Unsupported item_type '{safe_item_type}'. Allowed: {', '.join(sorted(ALLOWED_ITEM_TYPES))}."
        )
    validate_uploaded_image_bytes(image_bytes)

    try:
        with Image.open(io.BytesIO(image_bytes)) as raw_im:
            raw_im.load()
            transposed = ImageOps.exif_transpose(raw_im)
            mode = "RGBA" if "A" in transposed.getbands() else "RGB"
            converted = transposed.convert(mode)
            if max(converted.size) > _MAX_CUSTOM_DIMENSION:
                converted.thumbnail((_MAX_CUSTOM_DIMENSION, _MAX_CUSTOM_DIMENSION), Image.Resampling.LANCZOS)
            # Rebuild fresh pixel buffer so all EXIF/ICC/text metadata chunks are stripped
            clean = Image.frombytes(mode, converted.size, converted.tobytes())
    except Exception as exc:
        raise ValueError(f"Failed to decode uploaded image: {exc}") from exc

    width, height = clean.size
    if width < 16 or height < 16:
        raise ValueError("Uploaded image dimensions must be at least 16x16 pixels.")

    raw_stem = Path(filename or label or safe_item_type).stem
    stem_slug = _NON_SLUG_RE.sub("-", raw_stem.lower()).strip(".-_")[:42] or "upload"
    raw_template_id = f"custom-{safe_item_type}-{stem_slug}-{uuid.uuid4().hex[:6]}"
    template_id = validate_safe_slug(raw_template_id, "template_id")

    out_path = resolve_contained_path(CUSTOM_BASE_TEMPLATES_DIR, safe_brand_id, f"{template_id}.png")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    clean.save(out_path, format="PNG", optimize=True)

    resolved_print_zone = print_zone or _DEFAULT_PRINT_ZONES.get(
        safe_item_type,
        PrintZoneSpec(x=0.25, y=0.28, w=0.50, h=0.34, physical_width_mm=120.0, placement_label="Centered front"),
    )
    recolorable_region = _estimate_recolorable_region(clean)
    clean_label = (label or raw_stem or template_id).strip()[:120]

    manifest_entry = BaseTemplateEntry(
        template_id=template_id,
        item_type=safe_item_type,
        label=clean_label,
        variant_tone=variant_tone,
        image_path=f"{template_id}.png",
        image_url=f"/outputs/base_templates/{safe_brand_id}/{template_id}.png",
        width=width,
        height=height,
        print_zone=resolved_print_zone,
        recolorable_region=recolorable_region,
        material_physics=(material_physics or "Studio-lit blank product photograph").strip(),
        is_custom=True,
        brand_id=safe_brand_id,
    )

    brand_dir = resolve_contained_path(CUSTOM_BASE_TEMPLATES_DIR, safe_brand_id)
    manifest_path = resolve_contained_path(brand_dir, "manifest.json")
    with _MANIFEST_LOCK:
        existing: list[BaseTemplateEntry] = []
        if manifest_path.is_file():
            try:
                loaded = BaseTemplateCatalog.model_validate_json(manifest_path.read_text(encoding="utf-8"))
                existing = [t for t in loaded.templates if t.template_id != template_id]
            except Exception as exc:  # noqa: BLE001
                logger.warning("Resetting unreadable custom manifest %s: %s", manifest_path, exc)

        updated_catalog = BaseTemplateCatalog(version="1.0", templates=[manifest_entry, *existing])
        tmp_manifest = resolve_contained_path(brand_dir, f".manifest-{uuid.uuid4().hex[:8]}.tmp")
        tmp_manifest.write_text(
            json.dumps(updated_catalog.model_dump(mode="json"), indent=2) + "\n",
            encoding="utf-8",
        )
        os.replace(tmp_manifest, manifest_path)

    return manifest_entry.model_copy(update={"image_path": str(out_path)})


def _build_recolor_mask(
    base_rgba: Image.Image,
    template: BaseTemplateEntry,
) -> Image.Image:
    """Detect non-backdrop product pixels inside `template.recolorable_region` as a smooth `L` mask."""
    w, h = base_rgba.size
    rx, ry, rw, rh = template.recolorable_region
    x0 = max(0, min(w - 1, round(w * rx)))
    y0 = max(0, min(h - 1, round(h * ry)))
    x1 = max(x0 + 1, min(w, round(w * (rx + rw))))
    y1 = max(y0 + 1, min(h, round(h * (ry + rh))))

    region_mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(region_mask).rectangle([x0, y0, x1, y1], fill=255)

    # If the source template has an explicit transparent background, use alpha directly.
    alpha = base_rgba.getchannel("A")
    corner_alpha = min(
        alpha.getpixel((0, 0)),
        alpha.getpixel((w - 1, 0)),
        alpha.getpixel((0, h - 1)),
        alpha.getpixel((w - 1, h - 1)),
    )
    if corner_alpha < 128:
        return ImageChops.darker(alpha, region_mask)

    rgb = base_rgba.convert("RGB")
    bg_rgb = _sample_corner_backdrop_rgb(rgb)
    bg_img = Image.new("RGB", (w, h), bg_rgb)
    diff = ImageChops.difference(rgb, bg_img)
    dr, dg, db = diff.split()
    max_diff = ImageChops.lighter(ImageChops.lighter(dr, dg), db)

    # Sample the interior core of `recolorable_region` to adapt backdrop/shadow separation cleanly.
    cx0 = x0 + int((x1 - x0) * 0.25)
    cy0 = y0 + int((y1 - y0) * 0.25)
    cx1 = max(cx0 + 1, x1 - int((x1 - x0) * 0.25))
    cy1 = max(cy0 + 1, y1 - int((y1 - y0) * 0.25))
    core_diff_med = ImageStat.Stat(max_diff.crop((cx0, cy0, cx1, cy1))).median[0]

    if template.variant_tone == "dark" or core_diff_med >= 65:
        # Exclude soft studio drop shadows (typically diff ~10..28) around dark products
        low_t, high_t = 32.0, 50.0
    elif core_diff_med >= 22:
        low_t, high_t = 11.0, 20.0
    else:
        low_t, high_t = 7.0, 15.0

    span = max(1.0, high_t - low_t)
    lut = [
        0 if v <= low_t else (255 if v >= high_t else round(((v - low_t) / span) * 255.0))
        for v in range(256)
    ]
    fg_mask = max_diff.point(lut)
    fg_mask = ImageChops.darker(fg_mask, region_mask)

    # Gently smooth edges for anti-aliased transitions
    fg_mask = fg_mask.filter(ImageFilter.GaussianBlur(radius=0.8))
    return ImageChops.darker(fg_mask, region_mask)


def _recolor_product_body(
    base_rgba: Image.Image,
    fg_mask: Image.Image,
    body_hex: str,
) -> Image.Image:
    """Smoothly re-tint masked product pixels toward `body_hex` while preserving studio shading."""
    rgb = base_rgba.convert("RGB")
    gray = rgb.convert("L")
    bin_mask = fg_mask.point(lambda v: 255 if v >= 128 else 0)

    stat = ImageStat.Stat(gray, mask=bin_mask)
    if not stat.count or stat.count[0] == 0:
        return base_rgba.copy()

    l_mean = float(stat.mean[0])
    shadow_scale = max(32.0, l_mean * 0.45)
    highlight_scale = max(32.0, (255.0 - l_mean) * 0.45)

    tr, tg, tb = _parse_hex_rgb(body_hex, fallback=(37, 37, 37))

    def _build_channel_lut(target_val: int) -> list[int]:
        lut: list[int] = []
        for lum in range(256):
            if lum < l_mean:
                s = max(-1.25, (lum - l_mean) / shadow_scale)
                # Preserve fold shadows cleanly on both bright creams and deep charcoals
                val = target_val * (1.0 + 0.42 * s) + 18.0 * s
            else:
                s = min(1.25, (lum - l_mean) / highlight_scale)
                # Preserve studio softbox highlights & specular sheen without washing out hue
                val = target_val + (255.0 - target_val) * (0.30 * s) + 12.0 * s
            lut.append(_clamp_u8(val))
        return lut

    tinted_rgb = Image.merge(
        "RGB",
        (
            gray.point(_build_channel_lut(tr)),
            gray.point(_build_channel_lut(tg)),
            gray.point(_build_channel_lut(tb)),
        ),
    )

    out_rgb = Image.composite(tinted_rgb, rgb, fg_mask)
    out_rgba = out_rgb.convert("RGBA")
    out_rgba.putalpha(base_rgba.getchannel("A"))
    return out_rgba


def _draw_accent_trim(
    canvas: Image.Image,
    template: BaseTemplateEntry,
    *,
    accent_hex: str,
    ink_hex: str,
) -> None:
    """Add a restrained, authentic `accent_hex` woven hem tag or trim line appropriate to the article."""
    w, h = canvas.size
    rx, ry, rw, rh = template.recolorable_region
    x0, y0 = round(w * rx), round(h * ry)
    x1, y1 = round(w * (rx + rw)), round(h * (ry + rh))
    bw, bh = max(1, x1 - x0), max(1, y1 - y0)

    ar, ag, ab = _parse_hex_rgb(accent_hex, fallback=(205, 80, 50))
    ir, ig, ib = _parse_hex_rgb(ink_hex, fallback=(255, 255, 255))

    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay, "RGBA")
    item = template.item_type

    if item == "apparel":
        # Subtle woven hem label stitched at lower-right garment hem
        tag_w = max(24, int(w * 0.036))
        tag_h = max(14, int(h * 0.017))
        tx = x0 + int(bw * 0.68)
        ty = y1 - tag_h - max(10, int(bh * 0.045))
        draw.rounded_rectangle(
            [tx, ty, tx + tag_w, ty + tag_h],
            radius=2,
            fill=(ar, ag, ab, 240),
            outline=(ir, ig, ib, 75),
            width=1,
        )
        draw.line(
            [tx + 5, ty + tag_h // 2, tx + tag_w - 5, ty + tag_h // 2],
            fill=(ir, ig, ib, 175),
            width=2,
        )
    elif item == "tote_bag":
        # Subtle woven side-seam brand tab peeking from right gusset edge
        tab_w = max(14, int(w * 0.018))
        tab_h = max(32, int(h * 0.038))
        tx = min(w - tab_w - 4, x1 - 4)
        ty = y0 + int(bh * 0.68)
        draw.rounded_rectangle(
            [tx, ty, tx + tab_w, ty + tab_h],
            radius=3,
            fill=(ar, ag, ab, 240),
            outline=(ir, ig, ib, 60),
            width=1,
        )
    elif item == "notebook_stationery":
        # Tactile elastic closure band running vertically along right cover third
        band_w = max(12, int(bw * 0.045))
        bx = x1 - int(bw * 0.14)
        draw.rectangle([bx - 3, y0 + 2, bx + band_w + 4, y1 - 2], fill=(0, 0, 0, 38))
        draw.rectangle([bx, y0 + 2, bx + band_w, y1 - 2], fill=(ar, ag, ab, 232))
    elif item == "drinkware":
        # Minimal architectural silicone/enamel accent collar band near base
        band_h = max(6, int(bh * 0.022))
        by = y1 - int(bh * 0.09)
        inset = max(6, int(bw * 0.08))
        draw.rounded_rectangle(
            [x0 + inset, by, x1 - inset, by + band_h],
            radius=max(2, band_h // 2),
            fill=(ar, ag, ab, 225),
        )
    elif item == "packaging_box":
        # Subtle tamper-evident accent seal strip at bottom-center of lid edge
        seal_w = max(44, int(bw * 0.14))
        seal_h = max(12, int(bh * 0.024))
        sx = x0 + (bw - seal_w) // 2
        sy = y1 - int(bh * 0.19)
        draw.rounded_rectangle([sx, sy, sx + seal_w, sy + seal_h], radius=3, fill=(ar, ag, ab, 235))
    elif item == "event_signage":
        # Architectural accent bar across bottom edge of tension fabric backdrop
        bar_h = max(8, int(bh * 0.026))
        draw.rectangle([x0 + 6, y1 - bar_h - 6, x1 - 6, y1 - 6], fill=(ar, ag, ab, 235))
    elif item == "sticker_lanyard":
        # Accent header bar on top of the credential badge
        pz = template.print_zone
        bx0 = round(w * (pz.x - 0.02))
        bx1 = round(w * (pz.x + pz.w + 0.02))
        by0 = round(h * (pz.y - 0.06))
        bar_h = max(6, int(h * 0.011))
        draw.rounded_rectangle([bx0, by0, bx1, by0 + bar_h], radius=3, fill=(ar, ag, ab, 235))
    elif item == "landing_hero":
        # Crisp UI accent rule at bottom of the laptop hero canvas
        pz = template.print_zone
        bar_w = max(48, int(w * pz.w * 0.24))
        bar_h = max(5, int(h * 0.008))
        cx = round(w * (pz.x + pz.w * 0.5))
        by = round(h * (pz.y + pz.h + 0.03))
        draw.rounded_rectangle(
            [cx - bar_w // 2, by, cx + bar_w // 2, by + bar_h],
            radius=bar_h // 2,
            fill=(ar, ag, ab, 240),
        )

    canvas.alpha_composite(overlay)


def _load_logo_rgba(logo_png_path: Path | None) -> Image.Image | None:
    """Load a raster logo PNG (or auto-rasterize an SVG logo) and trim empty transparent margins."""
    if logo_png_path is None:
        return None
    resolved = Path(logo_png_path)
    if not resolved.is_file():
        return None
    if resolved.suffix.lower() == ".svg":
        rasterized = rasterize_svg_to_png(resolved, width=1024)
        if rasterized is None:
            return None
        resolved = rasterized
    try:
        with Image.open(resolved) as raw_logo:
            logo = raw_logo.convert("RGBA")
            bbox = logo.getbbox()
            if bbox:
                logo = logo.crop(bbox)
            if logo.width < 4 or logo.height < 4:
                return None
            return logo
    except Exception as exc:  # noqa: BLE001
        logger.debug("Could not load logo image %s: %s", resolved, exc)
        return None


def _apply_finish_and_composite_logo(
    canvas: Image.Image,
    logo: Image.Image,
    *,
    dest_xy: tuple[int, int],
    finish_mode: str,
) -> None:
    """Composite a resized RGBA logo onto `canvas` with realistic finish-mode surface integration."""
    mode_low = (finish_mode or "screen_print").strip().lower()
    lx, ly = dest_xy
    alpha = logo.getchannel("A")

    if mode_low in {"embroidery", "apparel_stitch", "woven_patch"}:
        # Subtle stitched relief drop-shadow under crisp thread logo
        shadow = Image.new("RGBA", logo.size, (0, 0, 0, 0))
        shadow.putalpha(alpha.point(lambda a: int(a * 0.34)))
        canvas.alpha_composite(shadow, dest=(lx + 1, ly + 2))
        canvas.alpha_composite(logo, dest=(lx, ly))
        return

    if mode_low in {"deboss", "product_emboss", "blind_deboss"}:
        # Recessed bevel highlight + top-left inner shadow
        hi = Image.new("RGBA", logo.size, (255, 255, 255, 0))
        hi.putalpha(alpha.point(lambda a: int(a * 0.22)))
        sh = Image.new("RGBA", logo.size, (0, 0, 0, 0))
        sh.putalpha(alpha.point(lambda a: int(a * 0.32)))
        canvas.alpha_composite(sh, dest=(lx - 1, ly - 1))
        canvas.alpha_composite(hi, dest=(lx + 1, ly + 1))
        soft_logo = logo.copy()
        soft_logo.putalpha(alpha.point(lambda a: int(a * 0.86)))
        canvas.alpha_composite(soft_logo, dest=(lx, ly))
        return

    if mode_low in {"laser_etch", "etch"}:
        etched = logo.copy()
        etched.putalpha(alpha.point(lambda a: int(a * 0.88)))
        canvas.alpha_composite(etched, dest=(lx, ly))
        return

    # Default screen_print / uv_print: slight integration opacity so substrate grain & folds read naturally
    printed = logo.copy()
    printed.putalpha(alpha.point(lambda a: int(a * 0.94)))
    canvas.alpha_composite(printed, dest=(lx, ly))


def compose_base_template_preview(
    template: BaseTemplateEntry,
    *,
    body_hex: str,
    ink_hex: str,
    accent_hex: str,
    logo_png_path: Path | None,
    out_path: Path,
    finish_mode: str = "screen_print",
    tagline: str = "",
) -> Path:
    """Re-tint a blank studio base template toward `body_hex` and composite brand logo, accent trim & tagline."""
    src_path = Path(template.image_path)
    if not src_path.is_file():
        raise FileNotFoundError(f"Base template image not found: {src_path}")

    with Image.open(src_path) as im:
        base_rgba = im.convert("RGBA")

    fg_mask = _build_recolor_mask(base_rgba, template)
    canvas = _recolor_product_body(base_rgba, fg_mask, body_hex=body_hex)
    _draw_accent_trim(canvas, template, accent_hex=accent_hex, ink_hex=ink_hex)

    w, h = canvas.size
    pz = template.print_zone
    pz_x = round(w * pz.x)
    pz_y = round(h * pz.y)
    pz_w = max(24, round(w * pz.w))
    pz_h = max(24, round(h * pz.h))

    clean_tagline = (tagline or "").strip()
    logo = _load_logo_rgba(logo_png_path)

    if logo is not None:
        max_w = max(16, int(pz_w * 0.86))
        max_h = max(16, int(pz_h * (0.62 if clean_tagline else 0.78)))
        scale = min(max_w / logo.width, max_h / logo.height)
        new_w = max(8, round(logo.width * scale))
        new_h = max(8, round(logo.height * scale))
        resized_logo = logo.resize((new_w, new_h), Image.Resampling.LANCZOS)

        lx = pz_x + (pz_w - new_w) // 2
        if clean_tagline:
            ly = pz_y + int((pz_h * 0.72 - new_h) // 2)
        else:
            ly = pz_y + (pz_h - new_h) // 2
        _apply_finish_and_composite_logo(
            canvas,
            resized_logo,
            dest_xy=(lx, ly),
            finish_mode=finish_mode,
        )

    if clean_tagline:
        text_overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        draw = ImageDraw.Draw(text_overlay, "RGBA")
        ir, ig, ib = _parse_hex_rgb(ink_hex, fallback=(37, 37, 37))
        display_text = clean_tagline[:56]
        font_size = max(12, min(28, int(pz_h * 0.11)))
        font = _load_font(font_size, bold=False)
        bbox = draw.textbbox((0, 0), display_text, font=font)
        tw = bbox[2] - bbox[0]
        while tw > pz_w * 0.92 and font_size > 11:
            font_size -= 1
            font = _load_font(font_size, bold=False)
            bbox = draw.textbbox((0, 0), display_text, font=font)
            tw = bbox[2] - bbox[0]
        tx = pz_x + pz_w // 2
        ty = pz_y + int(pz_h * (0.82 if logo is not None else 0.50))
        draw.text((tx, ty), display_text, fill=(ir, ig, ib, 225), font=font, anchor="mm")
        canvas.alpha_composite(text_overlay)

    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(out_path, format="PNG", optimize=True)
    return out_path
