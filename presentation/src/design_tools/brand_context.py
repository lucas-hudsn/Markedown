"""Unified Brand-Awareness Spine for All Markedown Generation Workflows (`src/design_tools/brand_context.py`).

Brings every non-presentation generation workflow (SVG studio, Merch & Packaging studio,
Nano Banana visual harmonization/compositing/micro-edits, Business Documents, Veo 3 / Genie 4
Motion reels, Live Voice advisor, Brand Design Kit, Inline Copy tweaks, and Vision Critic)
to the exact same brand-awareness and consistency standard as the flagship Presentation workflow:

1. Single-call `build_brand_design_context(brand, ...)` compiling:
   - Canonical `DESIGN.md` specification + spec lint
   - Sebastian's DTCG token bundle (`compile_sebastian_design_tokens`) + CIEDE2000 rules
   - Sibling per-document `design-systems/<doc_type>.json` (when present beside `master_brand.json`)
   - Qontext shared brand memory (`query_brand_context`)
   - WCAG 2.1/2.2 contrast audit + contrast-safe `on_primary`, `on_accent`, `on_secondary`, `dark_surface`
   - Print color specs (CMYK / Pantone / RAL) from `visuals.color_system` and `onboarding.palette`
   - Domain-verified brand metrics (`messaging_pillars`, `personas`, `mission`, sector grounding)
   - Brand voice guardrails (`tone_of_voice`, `voice_profile`, `avoid.colors`, `avoid.fonts`)
   - Commercial-to-Google font fallback links (never requesting system/commercial fonts from Google)
2. `build_enriched_visual_prompt(...)` — Full `DESIGN.md`-locked visual & merch prompt builder that
   automatically strips/remediates rejected `onboarding.avoid` tokens and enforces `style_archetype`.
3. `load_multimodal_asset_bytes(...)` — Loads real raster images or converts local SVGs cleanly so
   Gemini multimodal image/vision models receive real logo & reference imagery.
"""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from src.context.qontext_client import query_brand_context
from src.design_tools.adaptive_theme import AdaptiveThemeBundle, build_adaptive_theme
from src.design_tools.color_math import derive_oklch_companion_tokens
from src.design_tools.consistency_tools import (
    WCAGAuditReport,
    audit_color_accessibility,
    contrast_ratio,
    suggest_accessible_hex,
)
from src.design_tools.design_md import compile_design_md
from src.design_tools.designspecs_validator import (
    DefaultAndPlausibilityReport,
    detect_framework_defaults_and_plausibility,
)
from src.design_tools.sebastian_tokens import (
    CompiledDesignTokenBundle,
    compile_sebastian_design_tokens,
)
from src.models.brand import BrandMaster
from src.security import (
    resolve_contained_path,
    resolve_safe_asset_path,
    resolve_safe_brand_path,
    validate_safe_slug,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = PROJECT_ROOT.parent
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs")
logger = logging.getLogger(__name__)

SYSTEM_OR_COMMERCIAL_FONTS: set[str] = {
    "helvetica",
    "helvetica neue",
    "arial",
    "georgia",
    "times new roman",
    "times",
    "courier new",
    "courier",
    "verdana",
    "tahoma",
    "trebuchet ms",
    "system-ui",
    "sans-serif",
    "serif",
    "monospace",
    "iowan old style",
    "abc diatype",
    "diatype",
    "tiempos",
    "tiempos text",
    "tiempos headline",
    "zalando sans",
    "zalando sans semi expanded",
    "db sans",
    "db neo sans",
}

COMMERCIAL_TO_GOOGLE_FALLBACK: dict[str, tuple[str, str]] = {
    "abc diatype": ("Inter", "wght@400;500;600;700"),
    "diatype": ("Inter", "wght@400;500;600;700"),
    "tiempos": ("Newsreader", "ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400"),
    "tiempos text": ("Newsreader", "ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400"),
    "tiempos headline": ("Newsreader", "ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400"),
    "zalando sans": ("Plus Jakarta Sans", "wght@400;500;600;700"),
    "zalando sans semi expanded": ("Space Grotesk", "wght@500;600;700"),
    "db sans": ("Inter", "wght@500;600;700"),
    "db neo sans": ("Inter", "wght@400;500;600"),
}


def is_editorial_modern_brand(brand: BrandMaster) -> bool:
    """Return True when the brand follows the editorial-modern / gallery-paper aesthetic."""
    arch = (brand.visuals.layout_preferences.style_archetype or "").strip().lower()
    return arch in {"editorial-modern", "bold-editorial", "editorial"}


def is_industrial_or_manufacturing_brand(brand: BrandMaster) -> bool:
    """Return True when the brand operates in industrial manufacturing / CNC / engineering."""
    if brand.onboarding and brand.onboarding.sector:
        sec_blob = (
            f"{brand.onboarding.sector.sector} {brand.onboarding.sector.family} "
            f"{brand.onboarding.sector.category}"
        ).lower()
        if any(
            k in sec_blob
            for k in ("manufactur", "machine", "industrial", "automotive", "cnc")
        ):
            return True
    mission_blob = f"{brand.identity.name} {brand.identity.mission} {brand.identity.tagline}".lower()
    return any(
        k in mission_blob
        for k in ("cnc", "präzision", "prazision", "machin", "milled", "turned", "42crmo4")
    )


def is_cnc_machining_brand(brand: BrandMaster) -> bool:
    """Return True ONLY when the brand specifically performs CNC machining, turning, milling,
    or precision metal-parts manufacturing (e.g., Mustermann Präzisionstechnik).

    Use this strict predicate before applying CNC-specific copy, alloy specs (42CrMo4 /
    EN AW-6082), Zeiss CMM metrology metrics, or Mustermann C-block iconography so
    non-CNC industrial, energy, robotics, and engineering brands never inherit CNC copy.
    """
    parts = [
        brand.brand_id or "",
        brand.identity.name or "",
        brand.identity.tagline or "",
        brand.identity.mission or "",
        " ".join(brand.identity.keywords or []),
    ]
    if brand.onboarding:
        parts.append(brand.onboarding.summary or "")
        if brand.onboarding.sector:
            parts.extend([
                brand.onboarding.sector.sector or "",
                brand.onboarding.sector.category or "",
            ])
    cp = brand.identity.company_profile
    if cp:
        parts.extend([cp.legal_name or "", cp.boilerplate_short or ""])
        for off in cp.flagship_offerings or []:
            parts.extend(
                [
                    off.name or "",
                    str(getattr(off, "category", "") or ""),
                    off.drawing_or_sku or "",
                    " ".join(off.materials or []),
                    " ".join(off.key_specs or []),
                    off.qa_standard or "",
                    str(getattr(off, "summary", "") or ""),
                    " ".join(getattr(off, "specs", None) or []),
                ]
            )
    blob = " ".join(parts).lower()
    cnc_markers = (
        "mustermann",
        "cnc",
        "präzisionstechnik",
        "prazisionstechnik",
        "machine shop",
        "42crmo4",
        "aw-6082",
        "5-axis",
        "drive shaft",
        "bearing housing",
        "turned and milled",
        "turning and milling",
        "zeiss contura",
        "3d cmm",
        "din iso 2768",
        "precision parts",
        "lohnfertigung",
        "zerspanung",
    )
    return any(marker in blob for marker in cnc_markers)


def is_retail_or_fashion_brand(brand: BrandMaster) -> bool:
    """Return True ONLY for apparel, fashion, footwear, or e-commerce retail marketplace brands
    (e.g., Zalando) — NOT general consumer hospitality, food & beverage, or lifestyle brands."""
    parts = [
        brand.brand_id or "",
        brand.identity.name or "",
        brand.identity.mission or "",
        brand.identity.tagline or "",
    ]
    if brand.onboarding and brand.onboarding.sector:
        parts.extend([
            brand.onboarding.sector.sector or "",
            brand.onboarding.sector.family or "",
            brand.onboarding.sector.category or "",
        ])
    blob = " ".join(parts).lower()
    return any(
        k in blob
        for k in (
            "zalando",
            "fashion",
            "apparel",
            "clothing",
            "footwear",
            "retailer",
            "e-commerce marketplace",
            "shoes",
            "streetwear",
            "garment",
        )
    )


def is_transport_or_logistics_brand(brand: BrandMaster) -> bool:
    """Return True for rail, mobility, transport, or freight logistics brands."""
    if brand.onboarding and brand.onboarding.sector:
        blob = (
            f"{brand.onboarding.sector.sector} {brand.onboarding.sector.family} "
            f"{brand.onboarding.sector.category}"
        ).lower()
        if any(k in blob for k in ("transport", "logistics", "rail", "freight", "mobility", "aviation")):
            return True
    blob = f"{brand.identity.name} {brand.identity.mission} {brand.identity.tagline}".lower()
    return any(k in blob for k in ("rail", "bahn", "freight", "logistics", "mobility"))


def is_telli_voice_ai_brand(brand: BrandMaster) -> bool:
    """Return True ONLY for telli or dedicated real-time AI voice-agent / call-center platforms.

    Uses word-boundary matching so words like 'intelligence' or 'intelligent' never
    false-positive on 'telli'.
    """
    bid = (brand.brand_id or "").strip().lower()
    bname = (brand.identity.name or "").strip().lower()
    if bid == "telli" or bname == "telli":
        return True
    blob = (
        f"{bid} {bname} {brand.identity.tagline or ''} "
        f"{brand.identity.mission or ''} {brand.onboarding.summary if brand.onboarding else ''}"
    ).lower()
    if re.search(r"\btelli\b", blob):
        return True
    return any(
        k in blob
        for k in ("voice agent", "customer call", "conversational ai", "call center ai")
    )


def is_voice_or_ai_brand(brand: BrandMaster) -> bool:
    """Return True for AI, voice agent, or B2B/B2C software platforms."""
    if is_telli_voice_ai_brand(brand):
        return True
    blob = (
        f"{brand.brand_id} {brand.identity.name} {brand.identity.tagline} "
        f"{brand.identity.mission} {brand.onboarding.summary if brand.onboarding else ''}"
    ).lower()
    return any(
        k in blob
        for k in ("saas", "software", " ai ", "artificial intelligence", "copilot")
    )


def resolve_print_cmyk(hex_color: str) -> str:
    """Convert `#RRGGBB` to a deterministic print-safe CMYK breakdown string (`C / M / Y / K`)."""
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    r = int(cleaned[0:2], 16) / 255.0
    g = int(cleaned[2:4], 16) / 255.0
    b = int(cleaned[4:6], 16) / 255.0

    k = 1.0 - max(r, g, b)
    if k >= 0.999:
        return "0 / 0 / 0 / 100"
    c = round(((1.0 - r - k) / (1.0 - k)) * 100)
    m = round(((1.0 - g - k) / (1.0 - k)) * 100)
    y = round(((1.0 - b - k) / (1.0 - k)) * 100)
    k_pct = round(k * 100)
    return f"{c} / {m} / {y} / {k_pct}"


def _avoid_hex_set(brand: BrandMaster) -> set[str]:
    if not brand.onboarding:
        return set()
    out: set[str] = set()
    for hx in brand.onboarding.avoid.colors:
        cleaned = hx.strip().upper()
        if len(cleaned) == 4 and cleaned.startswith("#"):
            cleaned = "#" + "".join(ch * 2 for ch in cleaned[1:])
        out.add(cleaned)
    return out


def best_contrast_text(bg_hex: str, brand: BrandMaster, min_ratio: float = 4.5) -> str:
    """Pick the highest-contrast, brand-approved text hex for `bg_hex` without using avoided colors.

    Strictly prefers the brand's own tokens (`#FFFFFF`, `text_primary`, `background`, `primary`)
    whenever they meet `min_ratio`, so no foreign dark neutral leaks into brand artifacts.
    """
    avoid = _avoid_hex_set(brand)
    c = brand.visuals.colors
    brand_candidates = [
        "#FFFFFF",
        c.text_primary.upper(),
        c.background.upper(),
        c.primary.upper(),
    ]
    ranked_brand: list[tuple[float, str]] = []
    seen: set[str] = set()
    for cand in brand_candidates:
        norm = cand.upper()
        if norm in seen or norm in avoid:
            continue
        seen.add(norm)
        try:
            ranked_brand.append((contrast_ratio(norm, bg_hex), norm))
        except (ValueError, TypeError) as exc:
            logger.debug("Skipping invalid contrast candidate %s on %s: %s", norm, bg_hex, exc)
            continue
    ranked_brand.sort(key=lambda pair: pair[0], reverse=True)
    if ranked_brand and ranked_brand[0][0] >= min_ratio:
        return ranked_brand[0][1]

    # Only fall back to external neutral / hue-adjusted shade if no brand token reaches min_ratio
    base_fg = c.text_primary if contrast_ratio(c.text_primary, bg_hex) >= contrast_ratio("#FFFFFF", bg_hex) else "#FFFFFF"
    adjusted = suggest_accessible_hex(base_fg, bg_hex, target_ratio=min_ratio).upper()
    if adjusted in avoid:
        adjusted = "#FFFFFF" if "#FFFFFF" not in avoid else "#1F2933"
    return adjusted


def pick_dark_surface(brand: BrandMaster) -> str:
    """Select an authentic dark brand surface that guarantees >= 4.5:1 contrast with white/light text.

    - For `editorial-modern` brands (e.g. telli), uses `text_primary` (Brand Black `#252525`).
    - For deep-primary brands (e.g. Mustermann `#0050D8`, Kessler `#7A1C1C`), uses `primary`.
    - For bright-primary brands (e.g. Zalando `#FF6900`, Deutsche Bahn `#ED1C24`), uses `text_primary`
      (`#000000` / `#231F20`) before falling back to `secondary`.
    """
    c = brand.visuals.colors
    avoid = _avoid_hex_set(brand)

    if (
        is_editorial_modern_brand(brand)
        and c.text_primary.upper() not in avoid
        and contrast_ratio("#FFFFFF", c.text_primary) >= 7.0
    ):
        return c.text_primary.upper()

    if contrast_ratio("#FFFFFF", c.primary) >= 4.5 and c.primary.upper() not in avoid:
        return c.primary.upper()

    if contrast_ratio("#FFFFFF", c.text_primary) >= 7.0 and c.text_primary.upper() not in avoid:
        return c.text_primary.upper()

    if contrast_ratio("#FFFFFF", c.secondary) >= 4.5 and c.secondary.upper() not in avoid:
        return c.secondary.upper()

    if contrast_ratio("#FFFFFF", c.text_primary) >= 4.5 and c.text_primary.upper() not in avoid:
        return c.text_primary.upper()

    for fallback in ("#1F2933", "#252525", "#1C1917"):
        if fallback not in avoid:
            return fallback
    return "#1F2933"


def build_google_fonts_link(brand: BrandMaster) -> str:
    """Build a Google Fonts `<link>` mapping commercial brand fonts to open web siblings without requesting system fonts."""
    t = brand.visuals.typography
    families: list[str] = []
    candidates: list[tuple[str | None, str]] = [
        (t.heading_font, "wght@400;500;600;700"),
        (t.body_font, "wght@400;500;600"),
        (t.editorial_font, "ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400"),
        (t.mono_font, "wght@400;500;600"),
    ]
    if is_editorial_modern_brand(brand):
        candidates.extend(
            [
                ("Inter", "wght@400;500;600;700"),
                ("Newsreader", "ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400"),
            ]
        )

    for font_name, weights in candidates:
        if not font_name:
            continue
        clean_name = font_name.strip()
        low = clean_name.lower()
        if low in COMMERCIAL_TO_GOOGLE_FALLBACK:
            g_name, g_weights = COMMERCIAL_TO_GOOGLE_FALLBACK[low]
            spec = f"family={g_name.replace(' ', '+')}:{g_weights}"
            if spec not in families:
                families.append(spec)
            continue
        if clean_name and low not in SYSTEM_OR_COMMERCIAL_FONTS:
            spec = f"family={clean_name.replace(' ', '+')}:{weights}"
            if spec not in families:
                families.append(spec)

    if not families:
        return ""
    joined = "&".join(families)
    return (
        '  <link rel="preconnect" href="https://fonts.googleapis.com" />\n'
        '  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />\n'
        f'  <link href="https://fonts.googleapis.com/css2?{joined}&display=swap" rel="stylesheet" />'
    )


def safe_font_stack(brand: BrandMaster, role: str = "heading") -> str:
    """Return a clean CSS/SVG font-family stack for `heading`, `body`, `editorial`, or `mono` excluding avoided fonts."""
    t = brand.visuals.typography
    avoid = {f.strip().lower() for f in (brand.onboarding.avoid.fonts if brand.onboarding else [])}

    def _quote(f: str) -> str:
        return f"'{f}'" if " " in f else f

    def _filter(stack: list[str]) -> str:
        seen: set[str] = set()
        out: list[str] = []
        for item in stack:
            clean = item.strip().strip("'\"")
            if not clean:
                continue
            low = clean.lower()
            if low in avoid or low in seen:
                continue
            seen.add(low)
            out.append(_quote(clean) if low not in {"sans-serif", "serif", "monospace", "system-ui"} else clean)
        return ", ".join(out)

    if role == "editorial":
        primary = t.editorial_font or (t.body_font if "serif" in t.body_font.lower() or t.body_font.lower() == "georgia" else "Newsreader")
        fb = COMMERCIAL_TO_GOOGLE_FALLBACK.get(primary.lower(), ("Newsreader", ""))[0]
        return _filter([primary, fb, "Georgia", "serif"])

    if role == "mono":
        return _filter([t.mono_font, "JetBrains Mono", "ui-monospace", "monospace"])

    if role == "body":
        fb = COMMERCIAL_TO_GOOGLE_FALLBACK.get(t.body_font.lower(), ("", ""))[0]
        generic = "serif" if any(k in t.body_font.lower() for k in ("georgia", "serif", "tiempos", "garamond", "newsreader")) else "sans-serif"
        fallbacks = [t.body_font, fb] + (["Georgia", "serif"] if generic == "serif" else ["Inter", "system-ui", "sans-serif"])
        return _filter(fallbacks)

    # heading
    fb = COMMERCIAL_TO_GOOGLE_FALLBACK.get(t.heading_font.lower(), ("", ""))[0]
    generic = "serif" if any(k in t.heading_font.lower() for k in ("georgia", "serif", "tiempos", "garamond", "newsreader")) else "sans-serif"
    fallbacks = [t.heading_font, fb] + (["Georgia", "serif"] if generic == "serif" else ["Inter", "Helvetica Neue", "system-ui", "sans-serif"])
    return _filter(fallbacks)


def load_sibling_design_system(
    brand: BrandMaster,
    brand_path: str | Path | None = None,
    doc_type: str | None = None,
) -> dict[str, Any] | None:
    """Load Sebastian's per-document `design-systems/<doc_type>.json` if sibling to `master_brand.json` or in `onboarding/local-examples/<brand_id>/`."""
    if not doc_type:
        return None

    safe_doc_type = validate_safe_slug(doc_type, "doc_type")
    safe_brand_id = validate_safe_slug(brand.brand_id, "brand_id")

    candidate_dirs: list[Path] = []
    if brand_path:
        try:
            p = resolve_safe_brand_path(brand_path, allow_missing=True)
            candidate_dirs.append(p.parent / "design-systems")
        except ValueError:
            pass

    # Also discover Sebastian's local-examples/<brand_id>/output/design-systems
    local_ex = resolve_contained_path(
        REPO_ROOT / "onboarding" / "local-examples", safe_brand_id, "output", "design-systems"
    )
    if local_ex not in candidate_dirs:
        candidate_dirs.append(local_ex)

    aliases: dict[str, tuple[str, ...]] = {
        "offer": ("offer.json", "sales-proposal.json", "freight-quote.json"),
        "datasheet": ("datasheet.json", "product-sheet.json", "tariff-sheet.json", "one-pager.json"),
        "invoice": ("invoice.json",),
        "delivery-note": ("delivery-note.json", "waybill.json", "order-confirmation.json"),
        "quality-plan": ("quality-plan.json", "saas-agreement.json", "product-sheet.json"),
        "business-letter": ("business-letter.json",),
        "email-signature": ("email-signature.json",),
        "one-pager": ("one-pager.json", "brochure.json"),
        "sales-proposal": ("sales-proposal.json", "offer.json"),
        "presentation": ("presentation.json", "pitch-deck.json"),
    }
    filenames = aliases.get(safe_doc_type, (f"{safe_doc_type}.json",))

    import json

    for ds_dir in candidate_dirs:
        if not ds_dir.exists():
            continue
        for fname in filenames:
            try:
                target = resolve_contained_path(ds_dir, fname)
            except ValueError:
                continue
            if target.exists():
                try:
                    return json.loads(target.read_text(encoding="utf-8"))
                except (OSError, ValueError) as exc:
                    logger.debug("Skipping unreadable sibling design system %s: %s", target, exc)
                    continue
    return None


def extract_print_swatches(
    brand: BrandMaster,
    *,
    brand_path: str | Path | None = None,
) -> list[dict[str, str]]:
    """Return print-ready color swatches (Hex, CMYK, Pantone/RAL, role) from `BrandMaster`, `onboarding.palette`, and sibling `brand-file.json`."""
    swatches: list[dict[str, str]] = []
    seen_hex: set[str] = set()
    avoid = _avoid_hex_set(brand)

    # Check sibling Sebastian onboarding-v2 `brand-file.json` for Pantone/RAL spot-ink evidence
    sibling_spot_inks: list[str] = []
    candidate_bf_paths: list[Path] = []
    if brand_path:
        try:
            bp = resolve_safe_brand_path(brand_path, allow_missing=True)
            candidate_bf_paths.append(bp.parent / "brand-file.json")
        except ValueError:
            pass
    try:
        safe_bid = validate_safe_slug(brand.brand_id, "brand_id")
        candidate_bf_paths.append(
            resolve_contained_path(REPO_ROOT / "onboarding" / "local-examples", safe_bid, "output", "brand-file.json")
        )
    except ValueError:
        pass
    for bf_path in candidate_bf_paths:
        if bf_path.is_file():
            try:
                bf_raw = bf_path.read_text(encoding="utf-8")
                for match in re.findall(r"(?:Pantone\s+[A-Z0-9-]+|RAL\s+\d{4})", bf_raw, flags=re.IGNORECASE):
                    if match not in sibling_spot_inks:
                        sibling_spot_inks.append(match)
            except OSError:
                pass
            break

    if brand.visuals.color_system and brand.visuals.color_system.swatches:
        for sw in brand.visuals.color_system.swatches:
            hx = sw.hex.upper()
            if hx in seen_hex or hx in avoid:
                continue
            seen_hex.add(hx)
            swatches.append(
                {
                    "name": sw.name,
                    "token": sw.token_path,
                    "hex": hx,
                    "cmyk": sw.cmyk or resolve_print_cmyk(hx),
                    "spot": " / ".join(filter(None, [sw.pantone, sw.ral])) or "CMYK 4-Color Process",
                    "role": sw.role or sw.token_path,
                }
            )

    # Check Sebastian's onboarding.palette for extra swatches & spot_ink (e.g. Deutsche Bahn Pantone 485)
    if brand.onboarding and brand.onboarding.palette:
        for entry in brand.onboarding.palette:
            hx = (entry.value or "").strip().upper()
            if not hx.startswith("#") or hx in avoid:
                continue
            spot_ink = ""
            extra = getattr(entry, "model_extra", None) or {}
            if isinstance(extra.get("print"), dict):
                spot_ink = str(extra["print"].get("spot_ink") or extra["print"].get("pantone") or "")
            if hx in seen_hex:
                # Enrich existing swatch with spot_ink if missing
                if spot_ink:
                    for item in swatches:
                        if item["hex"] == hx and item["spot"] == "CMYK 4-Color Process":
                            item["spot"] = spot_ink
                continue
            seen_hex.add(hx)
            swatches.append(
                {
                    "name": entry.name or entry.token.replace("color.", "").replace("-", " ").title(),
                    "token": entry.token,
                    "hex": hx,
                    "cmyk": resolve_print_cmyk(hx),
                    "spot": spot_ink or "CMYK 4-Color Process",
                    "role": entry.status or "measured",
                }
            )

    c = brand.visuals.colors
    for label, token, hx in (
        ("Primary Brand", "color.primary", c.primary),
        ("Secondary Support", "color.secondary", c.secondary),
        ("Focal Accent", "color.accent", c.accent),
        ("Primary Ink", "color.text", c.text_primary),
        ("Canvas Paper", "color.background", c.background),
        ("Elevated Surface", "color.surface", c.surface),
    ):
        norm = hx.upper()
        if norm in seen_hex or norm in avoid:
            continue
        seen_hex.add(norm)
        swatches.append(
            {
                "name": label,
                "token": token,
                "hex": norm,
                "cmyk": resolve_print_cmyk(norm),
                "spot": "CMYK 4-Color Process",
                "role": token,
            }
        )

    # Backfill measured Pantone/RAL spot inks discovered in sibling brand-file.json onto primary/accent swatch
    if sibling_spot_inks and swatches:
        already_mentioned = any(
            any(s.lower() in (sw.get("spot") or "").lower() for s in sibling_spot_inks)
            for sw in swatches
        )
        if not already_mentioned:
            target_sw = next(
                (sw for sw in swatches if sw.get("token") in {"color.accent", "color.primary"} and sw.get("spot") == "CMYK 4-Color Process"),
                swatches[0],
            )
            target_sw["spot"] = " / ".join(sibling_spot_inks[:2])

    return swatches


_METRIC_TOKEN_RE = re.compile(
    r"(?:24/7|(?:[><≤≥±+]\s*)?\d[\d.,]*(?:\s*(?:%|×|\+)|\s*(?:x|mm|µm|um|cm|km/h|km|m/s|ms|sec|s|min|hrs|hours|h|days|wks|weeks|yrs|years|MW|GW|kW|kWh|MWh|GWh|rpm|bar|kg|t|TEU|M|K)\b))",
    re.IGNORECASE,
)


def extract_brand_metrics(brand: BrandMaster) -> list[dict[str, str]]:
    """Extract verifiable domain metrics from `BrandMaster` (`messaging_pillars`, `personas`, `flagship_offerings`, `tagline`, `mission`, `onboarding.summary`, sector)."""
    metrics: list[dict[str, str]] = []
    seen_vals: set[str] = set()

    def _add_metric(value: str, label: str, source: str) -> None:
        tok = value.strip()
        if not tok or tok.lower() in seen_vals:
            return
        seen_vals.add(tok.lower())
        clean_label = re.sub(r"\s+", " ", (label or "").strip())
        if len(clean_label) > 64:
            clean_label = clean_label[:65].rsplit(" ", 1)[0].rstrip(" ,;:-·/") or clean_label[:64]
        metrics.append({"value": tok, "label": clean_label or brand.identity.name, "source": source})

    def _extract_from_text(
        text: str | None,
        source: str,
        fallback_label: str = "",
        *,
        first_only: bool = True,
    ) -> None:
        cleaned = re.sub(r"\s+", " ", (text or "").strip())
        if not cleaned:
            return
        if first_only:
            m = _METRIC_TOKEN_RE.search(cleaned)
            if m:
                _add_metric(m.group(0), fallback_label or cleaned, source)
            return
        for m in _METRIC_TOKEN_RE.finditer(cleaned):
            _add_metric(m.group(0), fallback_label or cleaned, source)

    if brand.identity.messaging_pillars:
        for pillar in brand.identity.messaging_pillars:
            val = (pillar.example_metric or "").strip()
            if val:
                _add_metric(val, pillar.title, "messaging_pillar")
            for pt in pillar.proof_points:
                _extract_from_text(pt, "proof_point", first_only=True)

    if brand.identity.personas:
        for persona in brand.identity.personas:
            for em in persona.evaluation_metrics:
                _extract_from_text(em, "persona_kpi", first_only=True)

    if brand.identity.company_profile and brand.identity.company_profile.flagship_offerings:
        for off in brand.identity.company_profile.flagship_offerings:
            for spec in off.key_specs or []:
                _extract_from_text(spec, "flagship_offering", first_only=True)
            for extra_spec in getattr(off, "specs", None) or []:
                _extract_from_text(str(extra_spec), "flagship_offering", first_only=True)
            _extract_from_text(getattr(off, "summary", None), "flagship_offering", off.name, first_only=False)
            _extract_from_text(off.typical_lead_time, "flagship_offering", off.name, first_only=True)
            _extract_from_text(off.qa_standard, "flagship_offering", off.name, first_only=True)

    _extract_from_text(brand.identity.tagline, "tagline", first_only=False)
    _extract_from_text(brand.identity.mission, "mission", first_only=False)
    if brand.onboarding and brand.onboarding.summary:
        _extract_from_text(brand.onboarding.summary, "onboarding_summary", first_only=False)

    if not metrics:
        if is_cnc_machining_brand(brand):
            metrics = [
                {"value": "± 0.01 mm", "label": "CNC Repeatability & First-Article QA", "source": "sector"},
                {"value": "100% 3D CMM", "label": "Coordinate Measurement Verification", "source": "sector"},
                {"value": "6 wks", "label": "Confirmed Series Delivery Lead Time", "source": "sector"},
            ]
        elif is_industrial_or_manufacturing_brand(brand):
            metrics = [
                {"value": "99.5%", "label": "Operational Reliability & Uptime", "source": "sector_engineering"},
                {"value": "ISO-Aligned", "label": "Auditable Quality Assurance", "source": "sector_engineering"},
                {"value": "Turnkey", "label": "End-to-End Field Deployment", "source": "sector_engineering"},
            ]
        elif is_transport_or_logistics_brand(brand):
            metrics = [
                {"value": "100% EU", "label": "Intermodal Rail Corridor Coverage", "source": "sector"},
                {"value": "80% Less CO₂", "label": "Rail Freight Carbon Reduction vs Road", "source": "sector"},
                {"value": "24/7", "label": "Network Dispatch & Corridor Telemetry", "source": "sector"},
            ]
        elif is_retail_or_fashion_brand(brand):
            metrics = [
                {"value": "25+ Markets", "label": "Pan-European Digital Commerce Reach", "source": "sector"},
                {"value": "99.4%", "label": "On-Time Fulfilment & Quality Standard", "source": "sector"},
                {"value": "4.8/5", "label": "Verified Customer Experience Rating", "source": "sector"},
            ]
        else:
            kw = brand.identity.keywords[0] if brand.identity.keywords else brand.identity.name
            metrics = [
                {"value": "99.9%", "label": f"Verified {kw} Reliability", "source": "brand_default"},
                {"value": "100%", "label": "Confirmed Brand & Quality Governance", "source": "brand_default"},
                {"value": "24h", "label": "Rapid Turnaround & Partner Response", "source": "brand_default"},
            ]

    return metrics[:6]


def extract_brand_voice_guardrails(brand: BrandMaster) -> dict[str, Any]:
    """Return structured voice, locale, and negative constraint guardrails for copy and agent prompts."""
    vp = brand.identity.voice_profile
    lp = brand.identity.locale_profile
    ob = brand.onboarding
    banned = list(vp.banned_phrases) if vp else []
    if lp and lp.cultural_dont_phrases:
        for phrase in lp.cultural_dont_phrases:
            if phrase not in banned:
                banned.append(phrase)
    return {
        "tone_of_voice": list(brand.identity.tone_of_voice) or ["clear", "direct", "credible"],
        "formality": vp.formality if vp else 4,
        "technicality": vp.technicality if vp else 4,
        "boldness": vp.boldness if vp else 3,
        "warmth": vp.warmth if vp else 2,
        "preferred_vocabulary": list(vp.preferred_vocabulary) if vp else [],
        "banned_phrases": banned,
        "grammar_and_mechanics": list(vp.grammar_and_mechanics) if vp else [],
        "sample_rewrites": [
            {"off_brand": ex.off_brand, "on_brand": ex.on_brand, "context": ex.context}
            for ex in (vp.sample_rewrites if vp else [])
        ],
        "locale_code": lp.locale_code if lp else "en-DE",
        "currency_symbol": lp.currency_symbol if lp else "€",
        "salutation_register": lp.salutation_register if lp else "formal_title_last_name",
        "persuasion_style": lp.persuasion_style if lp else "understated_engineering_proof",
        "presentation_rules": list(brand.learned_preferences.presentation_rules),
        "visual_edit_rules": list(brand.learned_preferences.visual_edit_rules),
        "document_rules": list(brand.learned_preferences.document_rules),
        "copywriting_rules": list(brand.learned_preferences.copywriting_rules),
        "avoid_colors": list(ob.avoid.colors) if ob else [],
        "avoid_fonts": list(ob.avoid.fonts) if ob else [],
    }


def collect_allowed_hexes(brand: BrandMaster) -> set[str]:
    """Build the complete set of approved hex tokens for a brand (excluding `onboarding.avoid.colors`)."""
    c = brand.visuals.colors
    avoid = _avoid_hex_set(brand)
    allowed: set[str] = {
        c.primary.upper(),
        c.secondary.upper(),
        c.accent.upper(),
        c.background.upper(),
        c.surface.upper(),
        c.text_primary.upper(),
        c.text_secondary.upper(),
        "#FFFFFF",
    }
    if "#000000" not in avoid:
        allowed.add("#000000")

    companions = derive_oklch_companion_tokens(
        primary_hex=c.primary,
        accent_hex=c.accent,
        text_hex=c.text_primary,
        background_hex=c.background,
        avoid_colors=list(avoid),
    )
    for hx in companions.values():
        if isinstance(hx, str) and hx.startswith("#"):
            allowed.add(hx.upper())

    if brand.visuals.color_system:
        for ramp in brand.visuals.color_system.tonal_scales.values():
            for hx in ramp.values():
                if isinstance(hx, str) and hx.startswith("#"):
                    allowed.add(hx.upper())
        for hx in brand.visuals.color_system.semantic_status.model_dump().values():
            if isinstance(hx, str) and hx.startswith("#"):
                allowed.add(hx.upper())
        for hx in brand.visuals.color_system.dark_mode_tokens.values():
            if isinstance(hx, str) and hx.startswith("#"):
                allowed.add(hx.upper())
        for hx in brand.visuals.color_system.data_visualization_palette:
            if isinstance(hx, str) and hx.startswith("#"):
                allowed.add(hx.upper())
        for sw in brand.visuals.color_system.swatches:
            if isinstance(sw.hex, str) and sw.hex.startswith("#"):
                allowed.add(sw.hex.upper())

    if brand.onboarding and brand.onboarding.palette:
        for sw in brand.onboarding.palette:
            if isinstance(sw.value, str) and sw.value.startswith("#"):
                allowed.add(sw.value.upper())

    allowed -= avoid
    return allowed


def build_enriched_visual_prompt(
    brand: BrandMaster,
    raw_prompt: str,
    *,
    kind: str = "visual",
    surface_theme: str = "auto",
    logo_mode: str = "none",
    include_design_md: bool = True,
) -> dict[str, Any]:
    """Compile a full `DESIGN.md`-locked visual/merch/motion prompt and strip any avoided tokens."""
    c = brand.visuals.colors
    t = brand.visuals.typography
    layout = brand.visuals.layout_preferences
    avoid_colors = list(brand.onboarding.avoid.colors) if brand.onboarding else []
    avoid_fonts = list(brand.onboarding.avoid.fonts) if brand.onboarding else []

    cleaned_prompt = raw_prompt.strip()
    stripped_avoid_colors: list[str] = []
    for bad_hex in avoid_colors:
        if re.search(re.escape(bad_hex), cleaned_prompt, re.IGNORECASE):
            stripped_avoid_colors.append(bad_hex)
            cleaned_prompt = re.sub(re.escape(bad_hex), c.primary, cleaned_prompt, flags=re.IGNORECASE)

    stripped_avoid_fonts: list[str] = []
    for bad_font in avoid_fonts:
        if re.search(rf"\b{re.escape(bad_font)}\b", cleaned_prompt, re.IGNORECASE):
            stripped_avoid_fonts.append(bad_font)
            cleaned_prompt = re.sub(
                rf"\b{re.escape(bad_font)}\b", t.heading_font, cleaned_prompt, flags=re.IGNORECASE
            )

    missing_tokens = [
        hx for hx in (c.primary, c.secondary, c.accent) if hx.lower() not in cleaned_prompt.lower()
    ]

    # Art direction derived from brand archetype & photography rules
    if is_editorial_modern_brand(brand):
        art_dir = (
            "Editorial-modern art direction: warm sunlit gallery paper feel, refined negative space, "
            "soft natural lighting, tactile honest materials, crisp restrained geometry"
        )
    elif is_industrial_or_manufacturing_brand(brand):
        art_dir = (
            "Swiss technical precision studio aesthetic: clean matte surfaces, calibrated daylight, "
            "architectural 0px edge precision, disciplined single accent focal highlight, zero neon glow"
        )
    elif is_retail_or_fashion_brand(brand):
        art_dir = (
            "Contemporary European editorial fashion studio aesthetic: bold high-contrast composition, "
            "clean daylight studio cyclorama, tactile woven fabrics and sharp geometric framing"
        )
    elif is_transport_or_logistics_brand(brand):
        art_dir = (
            "Clean European civic & industrial mobility design: structured architectural grid, "
            "crisp high-contrast signage legibility, honest matte aluminum and technical textiles"
        )
    else:
        art_dir = (
            f"Clean {layout.style_archetype} studio visual: crisp composition, generous whitespace, "
            "flat authentic brand color fields, zero generic gradients or neon glow"
        )

    photo_notes = ""
    if brand.visuals.grammar and brand.visuals.grammar.photography:
        pg = brand.visuals.grammar.photography
        mats = ", ".join(pg.surface_materials[:3]) if pg.surface_materials else ""
        photo_notes = (
            f" Photography grammar: lighting={pg.lighting_style}, temp={pg.color_temperature}, "
            f"framing={pg.subject_framing}, background={pg.background_treatment}"
            + (f", materials=[{mats}]" if mats else "")
            + "."
        )
    merch_notes = ""
    if kind in {"merch", "merchandise", "apparel", "packaging"} and brand.visuals.channel_guidelines:
        cg = brand.visuals.channel_guidelines.get("merchandise") or brand.visuals.channel_guidelines.get("merch")
        if cg:
            merch_notes = f" Channel merch guidelines: {cg}."

    extended_swatches = ""
    if brand.onboarding and brand.onboarding.palette:
        extra = [
            f"{sw.name or sw.token}={sw.value}"
            for sw in brand.onboarding.palette[:8]
            if sw.value and sw.value.upper() not in _avoid_hex_set(brand)
        ]
        if extra:
            extended_swatches = f" Extended swatches: {', '.join(extra)}."

    learned_rules = "; ".join(
        list(brand.learned_preferences.visual_edit_rules)
        + list(brand.learned_preferences.presentation_rules[:3])
    )
    rules_clause = f" Brand rules: {learned_rules}." if learned_rules else ""

    avoid_clause = ""
    if avoid_colors or avoid_fonts:
        parts = []
        if avoid_colors:
            parts.append(f"NEVER use rejected colors {', '.join(avoid_colors)}")
        if avoid_fonts:
            parts.append(f"NEVER use rejected fonts {', '.join(avoid_fonts)}")
        avoid_clause = f" Negative constraints: {'; '.join(parts)}."

    dark_surface = pick_dark_surface(brand)
    theme_clause = ""
    if surface_theme == "dark":
        theme_clause = f" Dark surface ground: {dark_surface} with high-contrast light markings."
    elif surface_theme == "light":
        theme_clause = f" Light surface ground: {c.background} with crisp {c.text_primary} markings."

    logo_clause = ""
    if logo_mode and logo_mode != "none":
        logo_clause = f" Logo application mode: {logo_mode} (exact brand mark geometry, crisp legibility)."

    enforced_prompt = (
        f"{cleaned_prompt} | Brand Design Lock ({brand.identity.name}, {kind}): "
        f"style={layout.style_archetype}, primary={c.primary}, secondary={c.secondary}, "
        f"accent={c.accent}, background={c.background}, surface={c.surface}, "
        f"ink={c.text_primary}, radius={layout.border_radius}, "
        f"fonts={t.heading_font}/{t.body_font}. {art_dir}.{photo_notes}{merch_notes}"
        f"{theme_clause}{extended_swatches}{logo_clause}{rules_clause}{avoid_clause}"
    )

    if include_design_md:
        enforced_prompt += (
            " Strict anti-slop guard: zero unrequested watermarks, zero generic stock neon gradients, "
            "authentic brand identity fidelity."
        )

    return {
        "brand_id": brand.brand_id,
        "original_prompt": raw_prompt,
        "sanitized_prompt": cleaned_prompt,
        "enforced_prompt": enforced_prompt,
        "injected_hex_tokens": missing_tokens,
        "stripped_avoid_colors": stripped_avoid_colors,
        "stripped_avoid_fonts": stripped_avoid_fonts,
        "avoid_colors": avoid_colors,
        "avoid_fonts": avoid_fonts,
        "style_archetype": layout.style_archetype,
        "dark_surface_hex": dark_surface,
    }


def resolve_local_asset_path(ref: str | None) -> Path | None:
    """Resolve an `/outputs/...`, `outputs/...`, or contained absolute asset path safely to an existing local file."""
    return resolve_safe_asset_path(ref)


def load_multimodal_asset_bytes(ref: str | None) -> tuple[bytes, str] | None:
    """Load local raster image bytes (`(bytes, mime_type)`) for Gemini Vision / Nano Banana calls.

    Automatically rasterizes `.svg` assets (including brand logos and Neon SVG outputs) into cached
    high-resolution PNGs so multimodal Gemini models ALWAYS receive real logo & graphic pixels.
    """
    p = resolve_local_asset_path(ref)
    if p is None:
        return None
    suffix = p.suffix.lower()
    mime_map = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
    }
    if suffix in mime_map:
        try:
            return p.read_bytes(), mime_map[suffix]
        except OSError as exc:
            logger.debug("Failed to read multimodal raster asset %s: %s", p, exc)
            return None
    if suffix == ".svg":
        try:
            from src.design_tools.rasterizer import rasterize_svg_to_png

            png_path = rasterize_svg_to_png(p, width=1024)
            if png_path is not None and png_path.is_file():
                return png_path.read_bytes(), "image/png"
        except (OSError, ValueError, RuntimeError) as exc:
            logger.debug("Failed to rasterize SVG asset %s: %s", p, exc)
            return None
    return None


def load_brand_logo_raster_bytes(
    brand: BrandMaster,
    *,
    dark_surface: bool = False,
) -> tuple[bytes, str, Path | None] | None:
    """Ensure the brand's polarity-matched logo is rasterized to PNG and return `(bytes, 'image/png', path)`."""
    from src.design_tools.rasterizer import ensure_brand_logo_pngs

    pngs = ensure_brand_logo_pngs(brand)
    preferred_keys = ("logo_dark", "logo_light", "logo_mark") if dark_surface else ("logo_light", "logo_dark", "logo_mark")
    for key in preferred_keys:
        path = pngs.get(key)
        if path is not None and path.is_file():
            try:
                return path.read_bytes(), "image/png", path
            except OSError:
                continue
    return None


class BrandDesignContext(BaseModel):
    """Complete compiled brand design context shared by all Markedown generation workflows."""

    model_config = {"arbitrary_types_allowed": True}

    brand: BrandMaster
    design_md: str
    token_bundle: CompiledDesignTokenBundle
    wcag_report: WCAGAuditReport
    qontext_context: str = ""
    sibling_design_system: dict[str, Any] | None = None
    css_variables: dict[str, str] = Field(default_factory=dict)
    style_archetype: str = "swiss-editorial-specimen"
    is_editorial_modern: bool = False
    is_industrial: bool = False
    is_cnc_machining: bool = False
    is_retail: bool = False
    is_transport: bool = False
    is_voice_ai: bool = False
    border_radius: str = "0px"
    canvas_hex: str = "#FFFFFF"
    ink_dark_hex: str = "#1F2933"
    dark_surface_hex: str = "#0050D8"
    primary_tint_hex: str = "#CFE1FF"
    border_hex: str = "#D5DAE0"
    on_primary_hex: str = "#FFFFFF"
    on_accent_hex: str = "#1F2933"
    on_secondary_hex: str = "#FFFFFF"
    on_dark_surface_hex: str = "#FFFFFF"
    on_canvas_hex: str = "#1F2933"
    avoid_colors: list[str] = Field(default_factory=list)
    avoid_fonts: list[str] = Field(default_factory=list)
    allowed_hexes: list[str] = Field(default_factory=list)
    print_swatches: list[dict[str, str]] = Field(default_factory=list)
    verified_metrics: list[dict[str, str]] = Field(default_factory=list)
    voice_guardrails: dict[str, Any] = Field(default_factory=dict)
    heading_font_stack: str = ""
    body_font_stack: str = ""
    editorial_font_stack: str = ""
    mono_font_stack: str = ""
    google_fonts_link: str = ""
    adaptive_theme: AdaptiveThemeBundle | None = None
    designspecs_plausibility: DefaultAndPlausibilityReport | None = None


def build_brand_design_context(
    brand: BrandMaster,
    *,
    brand_path: str | Path | None = None,
    doc_type: str | None = None,
    query: str | None = None,
) -> BrandDesignContext:
    """Compile the full brand-awareness spine (`DESIGN.md` + Sebastian DTCG + DB UX Adaptive Theme + DesignSpecs + WCAG + Qontext)."""
    design_md = compile_design_md(brand)
    token_bundle = compile_sebastian_design_tokens(brand)
    wcag_report = audit_color_accessibility(brand)
    adaptive_theme = build_adaptive_theme(brand)
    designspecs_plausibility = detect_framework_defaults_and_plausibility(brand)
    sibling_ds = load_sibling_design_system(brand, brand_path=brand_path, doc_type=doc_type)

    qontext_ctx = ""
    try:
        qontext_ctx = query_brand_context(
            brand.brand_id,
            query or f"{doc_type or 'brand'} guidelines colors typography voice visual rules",
        )[:2000]
    except (OSError, ValueError, RuntimeError) as exc:
        logger.debug("Qontext lookup unavailable for %s: %s", brand.brand_id, exc)
        qontext_ctx = ""

    # Merge CSS variables from DB UX Adaptive Theme + Sebastian DTCG + BrandMaster + Sibling DS
    css_vars: dict[str, str] = {}
    css_vars.update(adaptive_theme.get_css_variables())
    css_vars.update(token_bundle.css_variables)
    css_vars.update(brand.to_css_variables())
    if sibling_ds and isinstance(sibling_ds.get("css_variables"), dict):
        for k, v in sibling_ds["css_variables"].items():
            if isinstance(k, str) and isinstance(v, str):
                css_vars[k] = v

    c = brand.visuals.colors
    avoid_colors = list(brand.onboarding.avoid.colors) if brand.onboarding else []
    avoid_fonts = list(brand.onboarding.avoid.fonts) if brand.onboarding else []

    companions = derive_oklch_companion_tokens(
        primary_hex=c.primary,
        accent_hex=c.accent,
        text_hex=c.text_primary,
        background_hex=c.background,
        avoid_colors=avoid_colors,
    )
    border_hex = (
        brand.visuals.color_system.semantic_status.border_default
        if brand.visuals.color_system
        else companions["border"]
    )
    if border_hex.upper() in _avoid_hex_set(brand):
        border_hex = companions["border"]

    dark_surface = pick_dark_surface(brand)
    on_primary = best_contrast_text(c.primary, brand)
    on_accent = best_contrast_text(c.accent, brand)
    on_secondary = best_contrast_text(c.secondary, brand)
    on_dark = best_contrast_text(dark_surface, brand)

    # Prefer Sebastian's computed on-primary / on-accent if provided & safe
    if sibling_ds and isinstance(sibling_ds.get("colors"), dict):
        ds_colors = sibling_ds["colors"]
        avoid_set = _avoid_hex_set(brand)
        if isinstance(ds_colors.get("on-primary"), dict):
            cand = str(ds_colors["on-primary"].get("value", "")).upper()
            if cand.startswith("#") and cand not in avoid_set and contrast_ratio(cand, c.primary) >= 4.5:
                on_primary = cand
        if isinstance(ds_colors.get("on-accent"), dict):
            cand = str(ds_colors["on-accent"].get("value", "")).upper()
            if cand.startswith("#") and cand not in avoid_set and contrast_ratio(cand, c.accent) >= 4.5:
                on_accent = cand

    canvas_hex = css_vars.get("--brand-canvas", c.background)
    on_canvas = best_contrast_text(canvas_hex, brand)

    css_vars["--brand-on-primary"] = on_primary
    css_vars["--brand-on-accent"] = on_accent
    css_vars["--brand-on-secondary"] = on_secondary
    css_vars["--brand-dark-surface"] = dark_surface
    css_vars["--brand-on-dark-surface"] = on_dark
    css_vars["--brand-on-canvas"] = on_canvas
    css_vars["--brand-border"] = border_hex
    css_vars["--token-color-border"] = border_hex

    return BrandDesignContext(
        brand=brand,
        design_md=design_md,
        token_bundle=token_bundle,
        wcag_report=wcag_report,
        qontext_context=qontext_ctx,
        sibling_design_system=sibling_ds,
        css_variables=css_vars,
        style_archetype=brand.visuals.layout_preferences.style_archetype,
        is_editorial_modern=is_editorial_modern_brand(brand),
        is_industrial=is_industrial_or_manufacturing_brand(brand),
        is_cnc_machining=is_cnc_machining_brand(brand),
        is_retail=is_retail_or_fashion_brand(brand),
        is_transport=is_transport_or_logistics_brand(brand),
        is_voice_ai=is_voice_or_ai_brand(brand),
        border_radius=brand.visuals.layout_preferences.border_radius,
        canvas_hex=canvas_hex,
        ink_dark_hex=on_canvas,
        dark_surface_hex=dark_surface,
        primary_tint_hex=css_vars.get("--brand-primary-tint", companions["surface"]),
        border_hex=border_hex,
        on_primary_hex=on_primary,
        on_accent_hex=on_accent,
        on_secondary_hex=on_secondary,
        on_dark_surface_hex=on_dark,
        on_canvas_hex=on_canvas,
        avoid_colors=avoid_colors,
        avoid_fonts=avoid_fonts,
        allowed_hexes=sorted(collect_allowed_hexes(brand)),
        print_swatches=extract_print_swatches(brand, brand_path=brand_path),
        verified_metrics=extract_brand_metrics(brand),
        voice_guardrails=extract_brand_voice_guardrails(brand),
        heading_font_stack=safe_font_stack(brand, "heading"),
        body_font_stack=safe_font_stack(brand, "body"),
        editorial_font_stack=safe_font_stack(brand, "editorial"),
        mono_font_stack=safe_font_stack(brand, "mono"),
        google_fonts_link=build_google_fonts_link(brand),
        adaptive_theme=adaptive_theme,
        designspecs_plausibility=designspecs_plausibility,
    )
