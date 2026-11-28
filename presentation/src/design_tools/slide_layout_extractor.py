"""Deterministic Reference-Slide Layout & Spacing Extractor + Consistency Auditor.

When a user uploads an existing presentation deck (e.g., `telli-candidate-guide.pdf`), this module
measures exact slide geometry — canvas size, safe-area margins, logo height, vertical header rhythm,
eyebrow/headline/body font sizes, card dimensions, column ratios, grid gaps, corner radii, shadows,
and ink tones — and persists them into `master_brand.json` under:
  - `visuals.spatial_and_surface.presentation_layout`
  - `visuals.spatial_and_surface.grid_slide_16x9`
  - `visuals.spatial_and_surface.radii` / `borders` / `elevation`
  - `visuals.typography.type_styles`
  - `visuals.component_tokens`

Because every spacing and layout dimension is persisted in JSON and compiled to `--slide-*` CSS
custom properties, generated slides match the user's reference deck consistently without hardcoded
CSS drift.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import statistics
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from src.models.brand import (
    BrandMaster,
    PresentationLayoutSpec,
    SpatialAndSurfaceTokens,
    TypeStyleToken,
)

REFERENCE_WIDTH = 1440.0
REFERENCE_HEIGHT = 810.0

REQUIRED_SLIDE_LAYOUT_CSS_VARS: tuple[str, ...] = (
    "--slide-width",
    "--slide-height",
    "--slide-padding",
    "--slide-logo-height",
    "--slide-topbar-mb",
    "--slide-eyebrow-mb",
    "--slide-header-mb",
    "--slide-card-radius",
    "--slide-card-shadow",
    "--slide-eyebrow-size",
    "--slide-headline-size",
    "--slide-card-body-size",
    "--slide-cover-col-w",
    "--slide-3col-card-h",
    "--slide-contrast-card-h",
    "--slide-kpi-total-h",
    "--slide-timeline-card-h",
    "--slide-bento-tile-h",
    "--slide-closing-padding",
)


def _px(value: float, half_step: bool = False) -> str:
    if half_step:
        rounded = round(value * 2.0) / 2.0
        return f"{int(rounded)}px" if rounded.is_integer() else f"{rounded:.1f}px"
    return f"{round(value)}px"


def _median_or(values: list[float], default: float) -> float:
    cleaned = [float(v) for v in values if v is not None]
    if not cleaned:
        return default
    return float(statistics.median(cleaned))


def extract_presentation_layout_from_geometry(
    pages: list[dict[str, Any]],
    source_name: str = "reference-deck.pdf",
    card_boxes: dict[int, dict[str, Any]] | None = None,
    logo_metrics: dict[str, dict[str, float]] | None = None,
    canvas_colors: dict[str, str] | None = None,
) -> PresentationLayoutSpec:
    """Derive a complete `PresentationLayoutSpec` deterministically from measured slide geometry.

    Args:
        pages: List of page dicts `{page, media_w, media_h, lines: [{left, top, right, bottom,
            font_px_1440, font, color, text}]}` normalized to 1440x810 CSS px (or raw PDF coords
            auto-scaled using `media_w`/`media_h`).
        source_name: Human-readable reference filename for provenance tracking.
        card_boxes: Optional per-page measured card geometry `{page_num: {bg_hex, white_cards, dark_cards, radius_px}}`.
        logo_metrics: Optional measured logo bounding boxes (`content`, `cover`, `closing`).
        canvas_colors: Optional measured surface hex map (`canvas`, `cover`, `dark`, `body_ink`, `eyebrow_ink`, `dark_accent_ink`).
    """
    spec = PresentationLayoutSpec(
        source_reference=source_name,
        measured_pages=len(pages),
        provenance="measured" if pages else "defaulted",
    )
    if not pages:
        return spec

    card_boxes = card_boxes or {}
    logo_metrics = logo_metrics or {}
    canvas_colors = canvas_colors or {}

    # Canvas reference dimensions (preserve aspect ratio anchored at 1440px width)
    first_w = float(pages[0].get("media_w") or REFERENCE_WIDTH)
    first_h = float(pages[0].get("media_h") or REFERENCE_HEIGHT)
    aspect = (first_w / first_h) if first_h > 0 else (16.0 / 9.0)
    spec.canvas.width_px = int(REFERENCE_WIDTH)
    spec.canvas.height_px = round(REFERENCE_WIDTH / aspect)

    if canvas_colors.get("canvas"):
        spec.canvas.canvas_color = canvas_colors["canvas"].upper()
    if canvas_colors.get("cover"):
        spec.canvas.cover_background = canvas_colors["cover"].upper()
    if canvas_colors.get("dark"):
        spec.canvas.dark_background = canvas_colors["dark"].upper()
    if canvas_colors.get("body_ink"):
        spec.surface.body_ink = canvas_colors["body_ink"].upper()
    if canvas_colors.get("eyebrow_ink"):
        spec.surface.eyebrow_ink = canvas_colors["eyebrow_ink"].upper()
    if canvas_colors.get("dark_accent_ink"):
        spec.surface.dark_accent_ink = canvas_colors["dark_accent_ink"].upper()

    # Logo & top-padding measurements
    content_logo = logo_metrics.get("content")
    if content_logo:
        logo_top = float(content_logo.get("top", 60.0))
        logo_left = float(content_logo.get("left", 72.0))
        logo_h = float(content_logo.get("height", 38.0))
        spec.canvas.padding_top = _px(logo_top)
        spec.canvas.padding_left = _px(logo_left)
        spec.chrome.logo_height = _px(logo_h)

    cover_logo = logo_metrics.get("cover")
    if cover_logo and cover_logo.get("height"):
        spec.chrome.cover_logo_height = _px(float(cover_logo["height"]))

    closing_logo = logo_metrics.get("closing")
    if closing_logo and closing_logo.get("height"):
        spec.chrome.closing_logo_height = _px(float(closing_logo["height"]))

    # Collect per-role measurements across slides
    left_margins: list[float] = []
    right_margins: list[float] = []
    bottom_margins: list[float] = []
    eyebrow_tops: list[float] = []
    eyebrow_sizes: list[float] = []
    eyebrow_gaps: list[float] = []
    headline_sizes: list[float] = []
    body_ink_candidates: list[str] = []
    eyebrow_ink_candidates: list[str] = []
    dark_accent_candidates: list[str] = []

    def _norm_lines(page_obj: dict[str, Any]) -> list[dict[str, Any]]:
        mw = float(page_obj.get("media_w") or REFERENCE_WIDTH)
        mh = float(page_obj.get("media_h") or REFERENCE_HEIGHT)
        raw_lines = page_obj.get("lines") or []
        out: list[dict[str, Any]] = []
        # If font_px_1440 is already present, coordinates are already scaled to 1440x810
        for ln in raw_lines:
            if "font_px_1440" in ln:
                out.append(ln)
            else:
                sx = REFERENCE_WIDTH / mw if mw else 1.0
                sy = REFERENCE_HEIGHT / mh if mh else 1.0
                out.append(
                    {
                        **ln,
                        "left": float(ln.get("left", 0.0)) * sx,
                        "right": float(ln.get("right", 0.0)) * sx,
                        "top": float(ln.get("top", 0.0)) * sy,
                        "bottom": float(ln.get("bottom", 0.0)) * sy,
                        "font_px_1440": float(ln.get("font_size", 18.0)) * sy,
                    }
                )
        return out

    # Cover slide (page 1)
    p1_lines = _norm_lines(pages[0])
    if p1_lines:
        p1_lefts = [float(ln["left"]) for ln in p1_lines if float(ln["left"]) > 400]
        if p1_lefts:
            col_left = min(p1_lefts)
            col_width = REFERENCE_WIDTH - col_left
            spec.archetypes.cover.right_column_width = _px(col_width)
            spec.archetypes.cover.padding_left = "0px"
        p1_rights = [float(ln["right"]) for ln in p1_lines if float(ln["right"]) < REFERENCE_WIDTH]
        if p1_rights:
            spec.archetypes.cover.padding_right = _px(max(36.0, REFERENCE_WIDTH - max(p1_rights)))
        top_line = min(p1_lines, key=lambda x: float(x["top"]))
        spec.archetypes.cover.padding_top = _px(float(top_line["top"]))
        if top_line.get("text", "").isupper():
            spec.typography.cover_eyebrow_size = _px(float(top_line["font_px_1440"]), half_step=True)
        largest_p1 = max(p1_lines, key=lambda x: float(x["font_px_1440"]))
        spec.typography.cover_headline_size = _px(float(largest_p1["font_px_1440"]), half_step=True)
        mid_lines = [
            ln
            for ln in p1_lines
            if 22.0 <= float(ln["font_px_1440"]) <= 36.0
            and float(ln["top"]) > float(largest_p1["bottom"])
        ]
        if mid_lines:
            spec.typography.cover_subheadline_size = _px(
                float(mid_lines[0]["font_px_1440"]), half_step=True
            )
        meta_lines = [
            ln
            for ln in p1_lines
            if ln.get("text", "").isupper() and float(ln["top"]) > 550.0
        ]
        if meta_lines:
            spec.typography.cover_meta_size = _px(float(meta_lines[0]["font_px_1440"]), half_step=True)

    # Closing slide (last page when >= 3 pages and compact frosted card text on left half)
    if len(pages) >= 3:
        last_lines = _norm_lines(pages[-1])
        if last_lines and max(float(ln["right"]) for ln in last_lines) < 760:
            top_close = min(last_lines, key=lambda x: float(x["top"]))
            # Card padding top is ~42px above headline
            card_top = max(80.0, float(top_close["top"]) - 43.0)
            spec.archetypes.closing_cta.overlay_padding_top = _px(card_top)
            spec.typography.closing_headline_size = _px(
                float(top_close["font_px_1440"]), half_step=True
            )
            body_close = [
                float(ln["font_px_1440"])
                for ln in last_lines
                if 15.0 <= float(ln["font_px_1440"]) <= 24.0
            ]
            if body_close:
                spec.typography.closing_body_size = _px(
                    _median_or(body_close, 19.5), half_step=True
                )

    # Interior content slides (pages 2..N-1)
    for page_obj in pages[1:-1] if len(pages) > 2 else pages:
        pnum = int(page_obj.get("page", 0))
        lines = _norm_lines(page_obj)
        if not lines:
            continue

        # Left margin from text anchored on the left edge
        lefts = [float(ln["left"]) for ln in lines if 30.0 <= float(ln["left"]) <= 120.0]
        if lefts:
            left_margins.append(min(lefts))

        # Check card boxes + text bottom for exact right/bottom safe-area margins
        cb = card_boxes.get(pnum) or {}
        all_cards = list(cb.get("white_cards") or []) + list(cb.get("dark_cards") or [])
        if all_cards:
            max_r = max(float(c["right"]) for c in all_cards)
            if max_r < REFERENCE_WIDTH:
                right_margins.append(REFERENCE_WIDTH - max_r)
        text_bottom = max((float(ln["bottom"]) for ln in lines if float(ln["bottom"]) < REFERENCE_HEIGHT), default=0.0)
        card_bottom = max((float(c["bottom"]) for c in all_cards if float(c["bottom"]) < REFERENCE_HEIGHT), default=0.0)
        deepest_bottom = max(text_bottom, card_bottom)
        if 640.0 <= deepest_bottom < REFERENCE_HEIGHT:
            bottom_margins.append(REFERENCE_HEIGHT - deepest_bottom)

        # Eyebrow + Headline detection near top of slide
        top_zone = sorted(
            [ln for ln in lines if float(ln["left"]) <= 100.0 and 110.0 <= float(ln["top"]) <= 260.0],
            key=lambda x: float(x["top"]),
        )
        if top_zone:
            first = top_zone[0]
            txt = str(first.get("text", "")).strip()
            sz = float(first.get("font_px_1440", 0))
            if txt.isupper() and len(txt) <= 32 and 12.0 <= sz <= 24.0:
                eyebrow_tops.append(float(first["top"]))
                eyebrow_sizes.append(sz)
                col = str(first.get("color", "")).upper()
                if col and col not in {"#FFFFFF", "#FCFAF5"}:
                    eyebrow_ink_candidates.append(col)
                # Next line below eyebrow is the headline
                headlines_after = [
                    ln
                    for ln in top_zone[1:]
                    if float(ln["font_px_1440"]) >= 40.0 and float(ln["top"]) > float(first["top"])
                ]
                if headlines_after:
                    hl = headlines_after[0]
                    eyebrow_gaps.append(max(8.0, float(hl["top"]) - float(first["bottom"])))
                    hl_sz = float(hl["font_px_1440"])
                    if 44.0 <= hl_sz <= 62.0:
                        headline_sizes.append(hl_sz)

        # Collect body ink & dark accent ink samples
        bg_hex = str(cb.get("bg_hex", "")).upper()
        for ln in lines:
            col = str(ln.get("color", "")).upper()
            sz = float(ln.get("font_px_1440", 0))
            if bg_hex == "#252525" and col.startswith("#") and col not in {"#FFFFFF", "#FCFAF5", "#252525"}:
                dark_accent_candidates.append(col)
            elif bg_hex != "#252525" and 16.0 <= sz <= 22.0 and col in {"#3D3D3D", "#3D3B37", "#343330", "#444444"}:
                body_ink_candidates.append(col)

        # Per-archetype measured box extraction from card_boxes
        w_cards = list(cb.get("white_cards") or [])
        d_cards = list(cb.get("dark_cards") or [])

        # 8 white logo tiles (4x2) => social_proof_metrics
        if len(w_cards) == 8:
            row1 = sorted(w_cards[:4], key=lambda c: c["left"])
            row2 = sorted(w_cards[4:], key=lambda c: c["left"])
            tile_h = _median_or([float(c["height"]) for c in w_cards], 112.0)
            h_gap = _median_or(
                [float(row1[i + 1]["left"]) - float(row1[i]["right"]) for i in range(3)], 22.0
            )
            v_gap = float(row2[0]["top"]) - float(row1[0]["bottom"])
            spec.archetypes.social_proof_metrics.logo_tile_height = _px(tile_h)
            spec.archetypes.social_proof_metrics.logo_grid_gap = _px((h_gap + v_gap) / 2.0)
            # Proof headline & big stat sizes
            hl_lines = [ln for ln in lines if float(ln["top"]) < 260 and float(ln["font_px_1440"]) >= 36]
            if hl_lines:
                spec.typography.headline_proof_size = _px(float(hl_lines[0]["font_px_1440"]), half_step=True)
                grid_mt = float(row1[0]["top"]) - max(float(x["bottom"]) for x in hl_lines)
                if 16.0 <= grid_mt <= 90.0:
                    spec.archetypes.social_proof_metrics.logo_grid_margin_top = _px(grid_mt)
            stat_lines = [ln for ln in lines if float(ln["top"]) > 580 and float(ln["font_px_1440"]) >= 48]
            if stat_lines:
                spec.typography.stat_hero_size = _px(float(stat_lines[0]["font_px_1440"]), half_step=True)

        # 3 white cards in a single row => three_column_grid (prefer slide with footnote strip below cards)
        elif len(w_cards) == 3 and not d_cards:
            ordered = sorted(w_cards, key=lambda c: c["left"])
            card_bottom_y = max(float(c["bottom"]) for c in ordered)
            has_footnotes_below = any(float(ln["top"]) > card_bottom_y + 10.0 for ln in lines)
            if has_footnotes_below or spec.archetypes.three_column_grid.card_height == "312px":
                c_h = _median_or([float(c["height"]) for c in ordered], 308.0)
                c_gap = _median_or(
                    [float(ordered[i + 1]["left"]) - float(ordered[i]["right"]) for i in range(2)], 26.0
                )
                spec.archetypes.three_column_grid.card_height = _px(c_h)
                spec.archetypes.three_column_grid.grid_gap = _px(c_gap)
                card_top = min(float(c["top"]) for c in ordered)
                hl_below = [
                    float(ln["bottom"])
                    for ln in lines
                    if float(ln["top"]) < card_top and float(ln["font_px_1440"]) >= 40
                ]
                if hl_below:
                    hl_bot = max(hl_below)
                    sub_between = [
                        ln
                        for ln in lines
                        if hl_bot + 4.0 <= float(ln["top"]) < card_top - 12.0
                        and 20.0 <= float(ln["font_px_1440"]) <= 34.0
                    ]
                    spec.archetypes.three_column_grid.show_subheadline = bool(sub_between)
                    spec.archetypes.three_column_grid.header_margin_bottom = _px(
                        max(24.0, min(72.0, card_top - hl_bot))
                    )

        # 3 white + 1 dark in a row => process_timeline
        elif len(w_cards) == 3 and len(d_cards) == 1:
            ordered = sorted(w_cards + d_cards, key=lambda c: c["left"])
            c_h = _median_or([float(c["height"]) for c in ordered], 346.0)
            c_gap = _median_or(
                [float(ordered[i + 1]["left"]) - float(ordered[i]["right"]) for i in range(3)], 20.0
            )
            spec.archetypes.process_timeline.card_height = _px(c_h)
            spec.archetypes.process_timeline.grid_gap = _px(c_gap)
            card_top = min(float(c["top"]) for c in ordered)
            hl_lines = [ln for ln in lines if float(ln["top"]) < card_top and float(ln["font_px_1440"]) >= 40]
            if hl_lines:
                spec.typography.headline_serif_size = _px(float(hl_lines[0]["font_px_1440"]), half_step=True)
                spec.archetypes.process_timeline.header_margin_bottom = _px(
                    max(20.0, card_top - max(float(x["bottom"]) for x in hl_lines))
                )

        # 4 white + 1 dark in 2 rows => bento_grid
        elif len(w_cards) == 4 and len(d_cards) == 1:
            all_b = w_cards + d_cards
            tile_h = _median_or([float(c["height"]) for c in all_b], 200.0)
            spec.archetypes.bento_grid.tile_height = _px(tile_h)
            row1 = sorted([c for c in w_cards if float(c["top"]) < 450], key=lambda c: c["left"])
            row2 = sorted([c for c in w_cards if float(c["top"]) >= 450], key=lambda c: c["left"])
            if len(row1) >= 2 and row2:
                h_gap = float(row1[1]["left"]) - float(row1[0]["right"])
                v_gap = float(row2[0]["top"]) - float(row1[0]["bottom"])
                spec.archetypes.bento_grid.grid_gap = _px((h_gap + v_gap) / 2.0)

        # 1 wide left white card => contrast_split (problem_statement)
        elif len(w_cards) == 1 and not d_cards and float(w_cards[0]["left"]) < 200:
            wc = w_cards[0]
            spec.archetypes.contrast_split.card_height = _px(float(wc["height"]))
            hl_below = [
                float(ln["bottom"])
                for ln in lines
                if float(ln["top"]) < float(wc["top"]) and float(ln["font_px_1440"]) >= 40
            ]
            if hl_below:
                hl_bot = max(hl_below)
                sub_between = [
                    ln
                    for ln in lines
                    if hl_bot + 4.0 <= float(ln["top"]) < float(wc["top"]) - 12.0
                    and 20.0 <= float(ln["font_px_1440"]) <= 34.0
                ]
                spec.archetypes.contrast_split.show_subheadline = bool(sub_between)
            inner_gap = REFERENCE_WIDTH - 2 * float(wc["left"]) - 2 * float(wc["width"])
            if 12.0 <= inner_gap <= 64.0:
                spec.archetypes.contrast_split.grid_gap = _px(inner_gap)

        # 1 tall right white card => split_feature
        elif len(w_cards) == 1 and not d_cards and float(w_cards[0]["left"]) > 600:
            wc = w_cards[0]
            spec.archetypes.split_feature.card_min_height = _px(float(wc["height"]))
            left_hls = [ln for ln in lines if float(ln["left"]) < 150 and float(ln["font_px_1440"]) >= 50]
            if left_hls:
                spec.typography.headline_split_size = _px(float(left_hls[0]["font_px_1440"]), half_step=True)

        # 1 dark right card + large left KPI number => kpi_feature_split
        elif len(d_cards) == 1 and float(d_cards[0]["left"]) > 700 and len(w_cards) <= 2:
            kpi_hls = [
                float(ln["font_px_1440"])
                for ln in lines
                if float(ln["left"]) < 240 and float(ln["font_px_1440"]) >= 64
            ]
            if kpi_hls:
                dc = d_cards[0]
                spec.archetypes.kpi_feature_split.total_height = _px(float(dc["height"]))
                spec.typography.kpi_hero_size = _px(max(kpi_hls), half_step=True)
                hl_below = [
                    float(ln["bottom"])
                    for ln in lines
                    if float(ln["top"]) < float(dc["top"]) and float(ln["font_px_1440"]) >= 40
                ]
                if hl_below:
                    spec.archetypes.kpi_feature_split.header_margin_bottom = _px(
                        max(24.0, min(80.0, float(dc["top"]) - max(hl_below)))
                    )

        # Dark full-bleed slide => dark_pillars
        elif bg_hex == "#252525":
            hls = [float(ln["font_px_1440"]) for ln in lines if float(ln["top"]) < 260 and float(ln["font_px_1440"]) >= 48]
            if hls:
                spec.typography.headline_dark_size = _px(max(hls), half_step=True)

    # Aggregate global safe-area & vertical header rhythm
    if left_margins:
        l_pad = _median_or(left_margins, 72.0)
        spec.canvas.padding_left = _px(l_pad)
        if not right_margins:
            spec.canvas.padding_right = _px(l_pad)
    if right_margins:
        spec.canvas.padding_right = _px(_median_or(right_margins, 72.0))
    l_num = int(re.sub(r"[^0-9]", "", spec.canvas.padding_left) or 72)
    r_num = int(re.sub(r"[^0-9]", "", spec.canvas.padding_right) or 72)
    spec.chrome.headline_max_width = f"{spec.canvas.width_px - l_num - r_num}px"
    if bottom_margins:
        spec.canvas.padding_bottom = _px(max(48.0, min(84.0, _median_or(bottom_margins, 66.0))))

    if eyebrow_tops and content_logo:
        logo_bottom = float(content_logo.get("bottom", 98.0))
        eb_top = _median_or(eyebrow_tops, 150.0)
        spec.chrome.topbar_margin_bottom = _px(max(24.0, eb_top - logo_bottom))
    if eyebrow_sizes:
        spec.typography.eyebrow_size = _px(_median_or(eyebrow_sizes, 19.5), half_step=True)
    if eyebrow_gaps:
        spec.chrome.eyebrow_margin_bottom = _px(_median_or(eyebrow_gaps, 17.0))
    if headline_sizes:
        spec.typography.headline_size = _px(_median_or(headline_sizes, 54.0), half_step=True)

    if body_ink_candidates and not canvas_colors.get("body_ink"):
        spec.surface.body_ink = statistics.mode(body_ink_candidates)
    if eyebrow_ink_candidates and not canvas_colors.get("eyebrow_ink"):
        spec.surface.eyebrow_ink = statistics.mode(eyebrow_ink_candidates)
    if dark_accent_candidates and not canvas_colors.get("dark_accent_ink"):
        spec.surface.dark_accent_ink = statistics.mode(dark_accent_candidates)

    return spec


def _measure_pdf_with_macos_pdfkit(pdf_path: Path) -> tuple[list[dict[str, Any]], dict[int, dict[str, Any]], dict[str, dict[str, float]], dict[str, str]]:
    """Use macOS PDFKit + Pillow to measure text geometry, card boxes, logos, and surface hexes."""
    from PIL import Image

    resolved_pdf = pdf_path.resolve()
    if not resolved_pdf.is_file() or resolved_pdf.suffix.lower() != ".pdf":
        raise ValueError("Reference layout extractor requires an existing .pdf file.")

    swift_bin = shutil.which("swift")
    if not swift_bin:
        raise RuntimeError("Swift runtime not found on PATH for macOS PDFKit extraction.")

    with tempfile.TemporaryDirectory(prefix="markedown_layout_") as tmp:
        tmp_dir = Path(tmp)
        clang_cache = tmp_dir / "clang-cache"
        swift_cache = tmp_dir / "swift-cache"
        clang_cache.mkdir(parents=True, exist_ok=True)
        swift_cache.mkdir(parents=True, exist_ok=True)

        swift_src = tmp_dir / "measure.swift"
        # Pass file paths exclusively via CommandLine.arguments (never string interpolation)
        swift_src.write_text(
            """
import Foundation
import PDFKit
import AppKit

guard CommandLine.arguments.count >= 3 else { exit(2) }
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let doc = PDFDocument(url: url) else { exit(1) }
let outDir = CommandLine.arguments[2]
var report: [[String: Any]] = []
for i in 0..<doc.pageCount {
    guard let page = doc.page(at: i) else { continue }
    let b = page.bounds(for: .mediaBox)
    let sx = 1440.0 / b.width
    let sy = 810.0 / b.height
    let img = NSImage(size: NSSize(width: 1440, height: 810))
    img.lockFocus()
    if let ctx = NSGraphicsContext.current?.cgContext {
        ctx.setFillColor(NSColor.white.cgColor)
        ctx.fill(CGRect(x: 0, y: 0, width: 1440, height: 810))
        ctx.saveGState()
        ctx.scaleBy(x: sx, y: sy)
        page.draw(with: .mediaBox, to: ctx)
        ctx.restoreGState()
    }
    img.unlockFocus()
    if let tiff = img.tiffRepresentation,
       let rep = NSBitmapImageRep(data: tiff),
       let png = rep.representation(using: .png, properties: [:]) {
        try? png.write(to: URL(fileURLWithPath: "\\(outDir)/p_\\(i+1).png"))
    }
    var lines: [[String: Any]] = []
    if let full = page.string, !full.isEmpty {
        let ns = full as NSString
        var idx = 0
        while idx < ns.length {
            let lr = ns.lineRange(for: NSRange(location: idx, length: 0))
            let raw = ns.substring(with: lr).trimmingCharacters(in: .whitespacesAndNewlines)
            if !raw.isEmpty, let sel = page.selection(for: lr) {
                let r = sel.bounds(for: page)
                var fname = ""
                var fsize = 0.0
                var chex = ""
                if let attr = sel.attributedString, attr.length > 0 {
                    let a = attr.attributes(at: 0, effectiveRange: nil)
                    if let f = a[.font] as? NSFont {
                        fname = f.fontName
                        fsize = Double(f.pointSize) * sy
                    }
                    if let c = a[.foregroundColor] as? NSColor, let rgb = c.usingColorSpace(.sRGB) {
                        chex = String(format: "#%02X%02X%02X", Int(round(rgb.redComponent*255)), Int(round(rgb.greenComponent*255)), Int(round(rgb.blueComponent*255)))
                    }
                }
                lines.append([
                    "text": String(raw.prefix(100)),
                    "left": round(r.origin.x * sx * 10) / 10,
                    "right": round((r.origin.x + r.size.width) * sx * 10) / 10,
                    "top": round((b.height - (r.origin.y + r.size.height)) * sy * 10) / 10,
                    "bottom": round((b.height - r.origin.y) * sy * 10) / 10,
                    "font": fname,
                    "font_px_1440": round(fsize * 10) / 10,
                    "color": chex
                ])
            }
            idx = lr.location + lr.length
            if lr.length == 0 { break }
        }
    }
    report.append(["page": i + 1, "media_w": b.width, "media_h": b.height, "lines": lines])
}
let data = try! JSONSerialization.data(withJSONObject: report)
try! data.write(to: URL(fileURLWithPath: "\\(outDir)/geometry.json"))
""".strip(),
            encoding="utf-8",
        )
        env = dict(os.environ)
        env["TMPDIR"] = str(tmp_dir)
        env["CLANG_MODULE_CACHE_PATH"] = str(clang_cache)
        subprocess.run(  # noqa: S603
            [
                swift_bin,
                "-module-cache-path",
                str(swift_cache),
                str(swift_src),
                str(resolved_pdf),
                str(tmp_dir),
            ],
            check=True,
            capture_output=True,
            text=True,
            env=env,
            timeout=60,
        )

        pages: list[dict[str, Any]] = json.loads((tmp_dir / "geometry.json").read_text(encoding="utf-8"))
        card_boxes: dict[int, dict[str, Any]] = {}
        logo_metrics: dict[str, dict[str, float]] = {}
        canvas_colors: dict[str, str] = {}

        def _find_boxes(im: Image.Image, target_rgb: tuple[int, int, int], tol: int = 4) -> list[dict[str, float]]:
            w, h = im.size
            scale = w / REFERENCE_WIDTH
            step = max(2, round(4 * scale))
            sw, sh = w // step, h // step
            px = im.load()
            tr, tg, tb = target_rgb
            grid = [
                [
                    abs(px[x * step, y * step][0] - tr) <= tol
                    and abs(px[x * step, y * step][1] - tg) <= tol
                    and abs(px[x * step, y * step][2] - tb) <= tol
                    for x in range(sw)
                ]
                for y in range(sh)
            ]
            visited = [[False] * sw for _ in range(sh)]
            boxes: list[dict[str, float]] = []
            for y in range(sh):
                for x in range(sw):
                    if grid[y][x] and not visited[y][x]:
                        q = [(y, x)]
                        visited[y][x] = True
                        miny = maxy = y
                        minx = maxx = x
                        while q:
                            cy, cx = q.pop()
                            miny = min(miny, cy)
                            maxy = max(maxy, cy)
                            minx = min(minx, cx)
                            maxx = max(maxx, cx)
                            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                                if 0 <= ny < sh and 0 <= nx < sw and grid[ny][nx] and not visited[ny][nx]:
                                    visited[ny][nx] = True
                                    q.append((ny, nx))
                        bw = ((maxx - minx + 1) * step) / scale
                        bh = ((maxy - miny + 1) * step) / scale
                        if 100.0 <= bw <= 1360.0 and 70.0 <= bh <= 720.0:
                            boxes.append(
                                {
                                    "left": round((minx * step) / scale, 1),
                                    "top": round((miny * step) / scale, 1),
                                    "right": round(((maxx + 1) * step) / scale, 1),
                                    "bottom": round(((maxy + 1) * step) / scale, 1),
                                    "width": round(bw, 1),
                                    "height": round(bh, 1),
                                }
                            )
            boxes.sort(key=lambda b: (int(b["top"] // 30), b["left"]))
            return boxes

        for p_obj in pages:
            pnum = int(p_obj["page"])
            png_path = tmp_dir / f"p_{pnum}.png"
            if not png_path.exists():
                continue
            im = Image.open(png_path).convert("RGB")
            w, _ = im.size
            scale = w / REFERENCE_WIDTH
            bg = im.getpixel((10, 10))
            bg_hex = f"#{bg[0]:02X}{bg[1]:02X}{bg[2]:02X}"
            if pnum > 1 and pnum < len(pages) and bg != (37, 37, 37) and "canvas" not in canvas_colors:
                canvas_colors["canvas"] = bg_hex
            if bg == (37, 37, 37) and "dark" not in canvas_colors:
                canvas_colors["dark"] = bg_hex

            w_cards = _find_boxes(im, (255, 255, 255), tol=3) if bg != (255, 255, 255) else []
            d_cards = _find_boxes(im, (37, 37, 37), tol=6) if bg != (37, 37, 37) else []
            card_boxes[pnum] = {"bg_hex": bg_hex, "white_cards": w_cards, "dark_cards": d_cards}

            # Measure top-left logo on content slide 2
            if pnum == 2 and "content" not in logo_metrics:
                px = im.load()
                xs, ys = [], []
                for yy in range(int(40 * scale), int(120 * scale)):
                    for xx in range(int(50 * scale), int(260 * scale)):
                        r, g, b = px[xx, yy]
                        if max(abs(r - bg[0]), abs(g - bg[1]), abs(b - bg[2])) > 35:
                            xs.append(xx)
                            ys.append(yy)
                if xs:
                    logo_metrics["content"] = {
                        "left": round(min(xs) / scale, 1),
                        "top": round(min(ys) / scale, 1),
                        "right": round(max(xs) / scale, 1),
                        "bottom": round(max(ys) / scale, 1),
                        "height": round((max(ys) - min(ys)) / scale, 1),
                    }

        return pages, card_boxes, logo_metrics, canvas_colors


def extract_presentation_layout_from_pdf(pdf_path: str | Path) -> PresentationLayoutSpec:
    """Extract a complete `PresentationLayoutSpec` directly from a user-uploaded PDF slide deck."""
    path = Path(pdf_path)
    if not path.exists():
        raise FileNotFoundError(f"Reference slide PDF not found: {path}")
    pages, card_boxes, logo_metrics, canvas_colors = _measure_pdf_with_macos_pdfkit(path)
    return extract_presentation_layout_from_geometry(
        pages=pages,
        source_name=path.name,
        card_boxes=card_boxes,
        logo_metrics=logo_metrics,
        canvas_colors=canvas_colors,
    )


def _snap_hex_to_brand_palette(raw_hex: str | None, brand: BrandMaster, max_delta_e: float = 2.5) -> str | None:
    """Snap a slightly color-profile-shifted PDF pixel hex to the nearest declared brand swatch."""
    if not raw_hex or not raw_hex.startswith("#"):
        return raw_hex
    from src.design_tools.color_math import delta_e_00

    candidates: list[str] = [
        brand.visuals.colors.primary,
        brand.visuals.colors.secondary,
        brand.visuals.colors.accent,
        brand.visuals.colors.background,
        brand.visuals.colors.surface,
        brand.visuals.colors.text_primary,
        brand.visuals.colors.text_secondary,
    ]
    if brand.onboarding and brand.onboarding.palette:
        candidates.extend(sw.value for sw in brand.onboarding.palette if sw.value.startswith("#"))

    best_hex = raw_hex.upper()
    best_de = max_delta_e
    for cand in candidates:
        try:
            de = delta_e_00(raw_hex, cand)
            if de < best_de:
                best_de = de
                best_hex = cand.upper()
        except ValueError:
            pass
    return best_hex


def apply_presentation_layout_to_brand(
    brand: BrandMaster,
    layout: PresentationLayoutSpec,
) -> BrandMaster:
    """Persist `layout` onto `BrandMaster` and synchronize sibling spatial, typography & component tokens."""
    updated = brand.model_copy(deep=True)
    if updated.visuals.spatial_and_surface is None:
        updated.visuals.spatial_and_surface = SpatialAndSurfaceTokens()
    sp = updated.visuals.spatial_and_surface
    snapped_layout = layout.model_copy(deep=True)
    snapped_layout.canvas.canvas_color = _snap_hex_to_brand_palette(
        snapped_layout.canvas.canvas_color, updated
    ) or updated._resolve_canvas_hex()
    snapped_layout.canvas.cover_background = (
        _snap_hex_to_brand_palette(snapped_layout.canvas.cover_background, updated)
        or updated.visuals.colors.background
    )
    snapped_layout.canvas.dark_background = (
        _snap_hex_to_brand_palette(snapped_layout.canvas.dark_background, updated)
        or updated.visuals.colors.text_primary
    )
    sp.presentation_layout = snapped_layout
    layout = snapped_layout

    # Synchronize grid_slide_16x9, radii, borders, elevation
    cv = layout.canvas
    sf = layout.surface
    ty = layout.typography
    ar = layout.archetypes

    sp.grid_slide_16x9 = {
        **(sp.grid_slide_16x9 or {}),
        "viewport": f"{cv.width_px}x{cv.height_px}",
        "padding": f"{cv.padding_top} {cv.padding_right} {cv.padding_bottom} {cv.padding_left}",
        "content_max_width": f"{cv.width_px - int(re.sub(r'[^0-9]', '', cv.padding_left) or 72) - int(re.sub(r'[^0-9]', '', cv.padding_right) or 72)}px",
        "gutter": ar.bento_grid.grid_gap,
        "max_bullets_per_slide": int((sp.grid_slide_16x9 or {}).get("max_bullets_per_slide", 4)),
        "max_words_per_headline": int((sp.grid_slide_16x9 or {}).get("max_words_per_headline", 12)),
        "max_words_per_bullet": int((sp.grid_slide_16x9 or {}).get("max_words_per_bullet", 22)),
    }
    sp.radii = {
        **(sp.radii or {}),
        "badge": sf.badge_radius,
        "tile": sf.logo_tile_radius,
        "card": sf.card_radius,
        "hero_card": sf.frosted_card_radius,
    }
    sp.borders = {
        **(sp.borders or {}),
        "card_whisper": sf.card_border,
        "recessed_card": sf.recessed_card_border,
        "table_header_rule": sf.table_header_border,
        "table_row_rule": sf.table_row_border,
        "dark_hairline": sf.dark_hairline,
    }
    sp.elevation = {
        **(sp.elevation or {}),
        "card_soft": sf.card_shadow,
        "logo_tile_soft": sf.logo_tile_shadow,
        "frosted_glass": f"background: {sf.frosted_background}; backdrop-filter: blur({sf.frosted_blur})",
    }
    updated.visuals.layout_preferences.border_radius = sf.card_radius

    # Synchronize typography.type_styles so DESIGN.md & JSON stay 100% consistent
    heading_font = updated.visuals.typography.heading_font
    body_font = updated.visuals.typography.body_font
    editorial_font = updated.visuals.typography.editorial_font or heading_font
    existing_ts = dict(updated.visuals.typography.type_styles or {})
    existing_ts["cover_display"] = TypeStyleToken(
        font_family=heading_font,
        font_size=ty.cover_headline_size,
        font_weight=ty.cover_headline_weight,
        line_height=float(ty.cover_headline_line_height),
        letter_spacing=ty.headline_tracking,
        usage="Slide 1 cover display title",
    )
    existing_ts["slide_headline_sans"] = TypeStyleToken(
        font_family=heading_font,
        font_size=ty.headline_size,
        font_weight=ty.headline_weight,
        line_height=float(ty.headline_line_height),
        letter_spacing=ty.headline_tracking,
        usage="Primary slide headlines on light canvas",
    )
    existing_ts["slide_headline_serif"] = TypeStyleToken(
        font_family=editorial_font,
        font_size=ty.headline_serif_size,
        font_weight=ty.headline_serif_weight,
        line_height=float(ty.headline_serif_line_height),
        letter_spacing="-0.015em",
        usage="Editorial process-timeline and serif display headlines",
    )
    existing_ts["editorial_lead"] = TypeStyleToken(
        font_family=editorial_font,
        font_size=ty.subheadline_size,
        font_weight=400,
        line_height=float(ty.subheadline_line_height),
        letter_spacing="-0.01em",
        usage="Literary serif lead subtitles beneath sans display headlines",
    )
    existing_ts["eyebrow"] = TypeStyleToken(
        font_family=heading_font,
        font_size=ty.eyebrow_size,
        font_weight=ty.eyebrow_weight,
        line_height=1.25,
        letter_spacing=ty.eyebrow_tracking,
        text_transform="uppercase",
        font_variant_numeric="tabular-nums",
        usage="Section eyebrows anchored consistently below top-left logo",
    )
    existing_ts["kpi_hero"] = TypeStyleToken(
        font_family=heading_font,
        font_size=ty.kpi_hero_size,
        font_weight=500,
        line_height=1.05,
        letter_spacing="-0.03em",
        font_variant_numeric="tabular-nums",
        usage="Primary KPI hero figures",
    )
    existing_ts["body_slide"] = TypeStyleToken(
        font_family=body_font,
        font_size=ty.card_body_size,
        font_weight=400,
        line_height=float(ty.card_body_line_height),
        letter_spacing="0em",
        usage="Card bullets, editorial table cells, and narrative body copy",
    )
    updated.visuals.typography.type_styles = existing_ts

    # Synchronize component_tokens
    ct = dict(updated.visuals.component_tokens or {})
    ct["slide_canvas_light"] = {
        "background": "{color.tan}" if (cv.canvas_color == "#F1EFE9") else (cv.canvas_color or "{color.background}"),
        "text": "{color.text}",
        "padding": f"{cv.padding_top} {cv.padding_right} {cv.padding_bottom} {cv.padding_left}",
    }
    ct["slide_canvas_dark"] = {
        "background": "{color.text}",
        "text": "{color.surface}",
        "watermark_opacity": layout.chrome.watermark_opacity,
    }
    ct["card_floating_white"] = {
        "background": "{color.surface}",
        "border": sf.card_border,
        "box_shadow": sf.card_shadow,
        "border_radius": sf.card_radius,
        "padding": ar.three_column_grid.card_padding,
    }
    ct["card_recessed_contrast"] = {
        "background": sf.recessed_card_background,
        "border": sf.recessed_card_border,
        "border_radius": sf.card_radius,
        "padding": ar.contrast_split.card_padding,
    }
    ct["card_dark_anchor"] = {
        "background": "{color.text}",
        "text": "{color.surface}",
        "accent_text": sf.dark_accent_ink,
        "border_radius": sf.card_radius,
        "padding": ar.kpi_feature_split.dark_card_padding,
    }
    ct["card_frosted_closing"] = {
        "background": sf.frosted_background,
        "backdrop_filter": f"blur({sf.frosted_blur})",
        "border_radius": sf.frosted_card_radius,
        "padding": ar.closing_cta.frosted_card_padding,
    }
    updated.visuals.component_tokens = ct
    return updated


def audit_deck_layout_consistency(brand: BrandMaster, html_content: str) -> dict[str, Any]:
    """Verify rendered HTML binds every required JSON-driven `--slide-*` layout & spacing variable."""
    expected_vars = brand.to_css_variables()
    missing_root_vars: list[str] = []
    mismatched_values: list[dict[str, str]] = []
    unbound_vars: list[str] = []

    for var_name in REQUIRED_SLIDE_LAYOUT_CSS_VARS:
        expected_val = expected_vars.get(var_name)
        if expected_val is None:
            continue
        decl_pattern = re.compile(rf"{re.escape(var_name)}\s*:\s*([^;]+);")
        match = decl_pattern.search(html_content)
        if not match:
            missing_root_vars.append(var_name)
        else:
            actual_val = match.group(1).strip()
            if actual_val != expected_val:
                mismatched_values.append(
                    {"variable": var_name, "expected": expected_val, "actual": actual_val}
                )
        if f"var({var_name}" not in html_content:
            unbound_vars.append(var_name)

    passed = not missing_root_vars and not mismatched_values and not unbound_vars
    return {
        "passed": passed,
        "checked_vars": len(REQUIRED_SLIDE_LAYOUT_CSS_VARS),
        "missing_root_vars": missing_root_vars,
        "mismatched_values": mismatched_values,
        "unbound_vars": unbound_vars,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Extract 16:9 slide spacing & layout geometry from a reference PDF into master_brand.json"
    )
    parser.add_argument("--pdf", required=True, help="Path to user-uploaded reference slides PDF")
    parser.add_argument("--brand", required=True, help="Path to master_brand.json to update")
    parser.add_argument("--write", action="store_true", help="Persist updated master_brand.json to disk")
    args = parser.parse_args()

    layout = extract_presentation_layout_from_pdf(args.pdf)
    brand_path = Path(args.brand)
    brand = BrandMaster.model_validate_json(brand_path.read_text(encoding="utf-8"))
    updated = apply_presentation_layout_to_brand(brand, layout)
    if args.write:
        brand_path.write_text(json.dumps(updated.model_dump(mode="json"), indent=2) + "\n", encoding="utf-8")
        print(f"Updated {brand_path} with measured presentation_layout from {args.pdf}")
    else:
        print(json.dumps(layout.model_dump(mode="json"), indent=2))


if __name__ == "__main__":
    main()
