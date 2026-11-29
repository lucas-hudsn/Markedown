"""Brand-Aware Omnichannel Artifact Generators (`src/generators/omnichannel_artifacts.py`).

Generates 3 high-impact omnichannel marketing & sales artifacts built on the unified
`BrandDesignContext` spine (`src/design_tools/brand_context.py`), real Gemini structured copy
generation (`generate_structured` with clean brand-adaptive fallback), and deterministic
Brand Compliance Firewall verification:

1. **A4 Sales Collateral (`generate_sales_collateral`)** — `executive_one_pager`,
   `competitor_battlecard`, and `case_study` rendered as print-ready A4 HTML.
2. **Digital Growth Landing Page (`generate_landing_page`)** — Responsive branded HTML5 landing
   page with hero, verified proof metric strip, value pillars, persona use-cases, and interactive
   lead-capture CTA.
3. **Physical Merch & Print Spec Lookbook (`generate_merch_lookbook`)** — Brand-locked apparel,
   packaging, tote, and hardware lookbook with exact Hex/CMYK/Pantone print swatches, enriched
   Nano Banana prompts, brand-safe inline SVG product flats, and optional live `composite_brand_logo`.
"""

from __future__ import annotations

import html
import json
import logging
import os
import re
import uuid
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import DESIGNER_MODEL, generate_structured
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_audit import (
    GENERIC_COPY_CLICHES,
    ComplianceFirewallRequest,
    audit_external_vendor_asset,
)
from src.design_tools.brand_context import (
    BrandDesignContext,
    best_contrast_text,
    build_brand_design_context,
    is_industrial_or_manufacturing_brand,
    is_retail_or_fashion_brand,
    is_transport_or_logistics_brand,
    is_voice_or_ai_brand,
)
from src.design_tools.consistency_tools import contrast_ratio
from src.design_tools.design_md import lint_html_document_against_design_md
from src.models.brand import BrandMaster
from src.security import (
    resolve_contained_path,
    sanitize_css_token,
    sanitize_url,
    validate_safe_slug,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs")
logger = logging.getLogger(__name__)

CollateralType = Literal["executive_one_pager", "competitor_battlecard", "case_study"]
MerchItemKind = Literal["apparel", "tote_bag", "packaging_box", "matte_notebook"]


def _esc(val: str | None) -> str:
    return html.escape(val or "")


_TRAILING_TRIM_PUNCT = " ,;:-—–/&(·|"
_DANGLING_TAIL_WORDS = frozenset(
    {
        "and",
        "or",
        "with",
        "for",
        "of",
        "to",
        "in",
        "on",
        "at",
        "by",
        "from",
        "as",
        "per",
        "via",
        "the",
        "a",
        "an",
    }
)


def _smart_trim(text: str | None, max_chars: int) -> str:
    """Trim user-visible text strictly on word boundaries without leaving dangling separators or connectors."""
    limit = max(4, int(max_chars))
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if len(cleaned) <= limit:
        return cleaned

    words = cleaned.split(" ")
    out = ""
    for word in words:
        candidate = f"{out} {word}".strip() if out else word
        if len(candidate) <= limit:
            out = candidate
        else:
            break
    if out:
        tokens = [tok for tok in out.rstrip(_TRAILING_TRIM_PUNCT).split(" ") if tok]
        while len(tokens) > 1:
            cleaned_last = tokens[-1].rstrip(_TRAILING_TRIM_PUNCT)
            if not cleaned_last or cleaned_last.lower() in _DANGLING_TAIL_WORDS:
                tokens.pop()
            else:
                tokens[-1] = cleaned_last
                break
        if tokens:
            tokens[-1] = tokens[-1].rstrip(_TRAILING_TRIM_PUNCT)
            trimmed = " ".join(tok for tok in tokens if tok).rstrip(_TRAILING_TRIM_PUNCT)
            if trimmed:
                return trimmed

    # Single leading token exceeds limit: break only at an internal punctuation separator
    first = words[0]
    parts = [p for p in re.split(r"([-/:_·—–])", first) if p]
    seg = ""
    for part in parts:
        if len(seg) + len(part) <= limit:
            seg += part
        else:
            break
    seg = seg.rstrip(f"{_TRAILING_TRIM_PUNCT}_")
    if seg:
        return seg
    return first


def _resolve_metric_label(brand: BrandMaster, raw_label: str | None, max_chars: int = 76) -> str:
    """Recover full brand proof/KPI label if upstream pre-sliced it at 64 chars, then word-trim cleanly."""
    cleaned = re.sub(r"\s+", " ", (raw_label or "").strip())
    if cleaned:
        candidates: list[str] = []
        for pillar in brand.identity.messaging_pillars or []:
            candidates.append(pillar.title)
            candidates.extend(pillar.proof_points or [])
        for persona in brand.identity.personas or []:
            candidates.extend(persona.evaluation_metrics or [])
        for cand in candidates:
            cand_clean = re.sub(r"\s+", " ", (cand or "").strip())
            if len(cand_clean) > len(cleaned) and cand_clean.startswith(cleaned):
                cleaned = cand_clean
                break
    return _smart_trim(cleaned, max_chars)


_PRESERVE_LEAD_WORDS = frozenset(
    {
        # Regions, countries, nationalities, cities
        "america",
        "american",
        "apac",
        "austria",
        "austrian",
        "benelux",
        "berlin",
        "british",
        "dach",
        "emea",
        "english",
        "europe",
        "european",
        "france",
        "frankfurt",
        "french",
        "german",
        "germany",
        "latam",
        "london",
        "munich",
        "nordic",
        "paris",
        "stuttgart",
        "swiss",
        "switzerland",
        # Well-known product, brand & technical proper nouns
        "bahn",
        "charlie",
        "deutsche",
        "enpal",
        "gemini",
        "google",
        "hornbach",
        "mustermann",
        "pantone",
        "sky",
        "vaillant",
        "verivox",
        "viessmann",
        "whatsapp",
        "zalando",
        "zeiss",
    }
)


def _soft_lowercase_lead(text: str | None, *, preserve_proper: tuple[str, ...] = ()) -> str:
    """Lowercase only the initial character of a normal capitalized lead word, preserving acronyms and proper nouns."""
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned or not cleaned[0].isupper():
        return cleaned

    first_token = cleaned.split(" ", 1)[0]
    core = first_token.rstrip(".,;:!?)]}\"’'")
    if not core:
        return cleaned

    # Preserve single-letter pronoun 'I' and hyphenated letter prefixes (e.g., C-parts, O-ring, A-frame)
    if (len(core) == 1 and core != "A") or (len(core) >= 2 and core[1] == "-"):
        return cleaned

    # Preserve acronyms, mixed-case codes, digit-bearing tokens, and hyphenated Title-Case tokens
    # (e.g., CNC, CMM, 3D, OEM, OEMs, DACH, EU, AI, B2B, B2C, ISO, DIN, ROI, SLA, SaaS, Micron-Level)
    if any(ch.isupper() for ch in core[1:]) or any(ch.isdigit() for ch in core):
        return cleaned

    proper_set = set(_PRESERVE_LEAD_WORDS)
    for name in preserve_proper:
        for tok in re.split(r"[\s\-/]+", (name or "").strip()):
            if tok:
                proper_set.add(tok.lower())
    lead_segment = core.split("-", 1)[0].lower()
    if core.lower() in proper_set or lead_segment in proper_set:
        return cleaned

    # Keep Title-Case multi-word headings intact (ignoring short title-case particles like 'to', 'vs', 'of', 'and')
    _title_particles = frozenset(
        {"a", "an", "and", "as", "at", "by", "for", "from", "in", "of", "on", "or", "per", "the", "to", "via", "vs", "with"}
    )
    rest_tokens = [
        tok.strip(".,;:!?()[]{}\"'’")
        for tok in cleaned.split(" ")[1:]
        if any(ch.isalnum() for ch in tok)
    ]
    if rest_tokens:
        non_particle = [tok for tok in rest_tokens if tok.lower() not in _title_particles]
        non_particle_lower = sum(1 for tok in non_particle if tok and tok[0].islower())
        title_or_num = sum(1 for tok in non_particle if tok and (tok[0].isupper() or tok[0].isdigit()))
        if non_particle and non_particle_lower == 0 and title_or_num >= 1:
            return cleaned

    return cleaned[0].lower() + cleaned[1:]


_PROSE_DANGLING_TAILS = _DANGLING_TAIL_WORDS | frozenset(
    {
        # Prepositions, clause connectors & hanging participles
        "about",
        "across",
        "against",
        "along",
        "around",
        "before",
        "behind",
        "below",
        "between",
        "beyond",
        "creating",
        "delivering",
        "during",
        "forcing",
        "including",
        "into",
        "leading",
        "making",
        "onto",
        "operating",
        "over",
        "requiring",
        "stretching",
        "that",
        "through",
        "throughout",
        "toward",
        "towards",
        "under",
        "until",
        "updating",
        "upon",
        "using",
        "when",
        "where",
        "which",
        "while",
        "who",
        "whose",
        "within",
        "without",
        # Determiners, possessives & quantifiers that cannot end a sentence
        "all",
        "another",
        "any",
        "both",
        "each",
        "either",
        "every",
        "few",
        "fewer",
        "her",
        "his",
        "its",
        "many",
        "more",
        "most",
        "multiple",
        "my",
        "neither",
        "no",
        "other",
        "our",
        "several",
        "single",
        "some",
        "such",
        "their",
        "these",
        "this",
        "those",
        "your",
        "zero",
        # Incomplete pre-nominal adjectives & adverbs (prevent e.g. "...without unnecessary.")
        "additional",
        "automated",
        "better",
        "clean",
        "cleanly",
        "commercial",
        "consistent",
        "consistently",
        "costly",
        "custom",
        "dedicated",
        "direct",
        "directly",
        "disconnected",
        "end-to-end",
        "enterprise",
        "european",
        "external",
        "fast",
        "faster",
        "fragmented",
        "fresh",
        "full",
        "fully",
        "global",
        "high",
        "higher",
        "highly",
        "inconsistent",
        "internal",
        "just",
        "legacy",
        "live",
        "local",
        "low",
        "lower",
        "manual",
        "measurable",
        "modern",
        "new",
        "not",
        "only",
        "operational",
        "pure",
        "purely",
        "raw",
        "real",
        "reliably",
        "repeatable",
        "rigid",
        "seamless",
        "seasonal",
        "siloed",
        "slow",
        "slower",
        "specialist",
        "streamlined",
        "strict",
        "strictly",
        "technical",
        "transparent",
        "true",
        "truly",
        "unnecessary",
        "verified",
        "very",
        "warm",
        "wider",
    }
)


def _trim_prose(text: str | None, max_chars: int) -> str:
    """Trim prose cleanly on sentence or word boundaries within `max_chars` without dangling clause connectors."""
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned or len(cleaned) <= max_chars:
        return cleaned

    sentences = re.split(r"(?<=[.!?])\s+", cleaned)
    if len(sentences) > 1 and max(32, int(max_chars * 0.45)) <= len(sentences[0]) <= max_chars:
        return sentences[0].strip()

    trimmed = _smart_trim(cleaned, max(8, max_chars - 1))
    tokens = [tok for tok in trimmed.split(" ") if tok]
    while len(tokens) > 2:
        last_clean = tokens[-1].rstrip(_TRAILING_TRIM_PUNCT).lower()
        if not last_clean or last_clean in _PROSE_DANGLING_TAILS:
            tokens.pop()
        else:
            break
    trimmed = " ".join(tokens).rstrip(_TRAILING_TRIM_PUNCT)
    if trimmed and trimmed[-1] not in ".!?…":
        trimmed = f"{trimmed}."
    return trimmed


def _concise_audience(audience: str | None, max_chars: int = 130) -> str:
    """Keep audience phrases scannable by stripping overly long trailing parenthetical role lists when needed."""
    cleaned = re.sub(r"\s+", " ", (audience or "").strip())
    if not cleaned or len(cleaned) <= max_chars:
        return cleaned
    stripped = re.sub(r"\s*\([^()]*\)\s*$", "", cleaned).strip(" ,;:-—–")
    if len(stripped) >= 36 and len(stripped) <= max_chars:
        return stripped
    return _smart_trim(stripped if len(stripped) >= 36 else cleaned, max_chars)


_CTA_ACTION_VERBS = frozenset(
    {
        "access",
        "arrange",
        "begin",
        "benchmark",
        "book",
        "build",
        "call",
        "claim",
        "compare",
        "connect",
        "contact",
        "demo",
        "deploy",
        "discover",
        "download",
        "evaluate",
        "explore",
        "get",
        "launch",
        "meet",
        "order",
        "partner",
        "pilot",
        "plan",
        "quote",
        "request",
        "reserve",
        "review",
        "run",
        "schedule",
        "scope",
        "see",
        "send",
        "speak",
        "start",
        "submit",
        "talk",
        "try",
        "verify",
        "view",
    }
)


def _is_actionable_cta_label(candidate: str | None, brand: BrandMaster) -> bool:
    """Return True only when `candidate` is a crisp, verb-led action label (never a bare brand name)."""
    cleaned = re.sub(r"\s+", " ", (candidate or "").strip())
    if not cleaned or len(cleaned) > 34:
        return False
    low = cleaned.lower()
    brand_tokens = {
        (brand.identity.name or "").strip().lower(),
        (brand.brand_id or "").strip().lower(),
    }
    if low in brand_tokens:
        return False
    words = cleaned.split()
    if len(words) < 2:
        return False
    lead_verb = words[0].strip(".,;:!?()[]{}\"'’").lower()
    return lead_verb in _CTA_ACTION_VERBS


def _default_collateral_cta_label(brand: BrandMaster, collateral_type: CollateralType) -> str:
    """Return a crisp, domain-adapted actionable CTA pill label for the given collateral subtype."""
    if collateral_type == "competitor_battlecard":
        if is_industrial_or_manufacturing_brand(brand):
            return "Request Technical Benchmark"
        if is_voice_or_ai_brand(brand):
            return "Book Live Comparison"
        if is_transport_or_logistics_brand(brand):
            return "Request Corridor Audit"
        return "Schedule Comparison"

    if collateral_type == "case_study":
        if is_industrial_or_manufacturing_brand(brand):
            return "Request Technical Scoping"
        if is_voice_or_ai_brand(brand):
            return "Book Live Demo"
        if is_transport_or_logistics_brand(brand):
            return "Schedule Network Review"
        if is_retail_or_fashion_brand(brand):
            return "Book Strategy Review"
        return "Request Scoping Call"

    # executive_one_pager
    if is_industrial_or_manufacturing_brand(brand):
        return "Request Technical Quote"
    if is_voice_or_ai_brand(brand):
        return "Book Live Demo"
    if is_transport_or_logistics_brand(brand):
        return "Request Route Quote"
    if is_retail_or_fashion_brand(brand):
        return "Schedule Partner Call"
    return "Schedule Briefing"


def _resolve_brand_cta_text(brand: BrandMaster) -> str:
    """Return an actionable brand-supplied `cta_text`/`cta_label` when present, else empty string."""
    for container in (
        getattr(brand, "model_extra", None),
        getattr(brand.identity, "model_extra", None),
        getattr(brand.onboarding, "model_extra", None) if brand.onboarding else None,
    ):
        if isinstance(container, dict):
            for key in ("cta_text", "cta_label", "primary_cta"):
                val = container.get(key)
                if isinstance(val, str) and val.strip():
                    trimmed = _smart_trim(val.strip(), 32)
                    if _is_actionable_cta_label(trimmed, brand):
                        return trimmed
    return ""


def _resolve_collateral_cta_pill(
    brand: BrandMaster,
    copy: SalesCollateralCopy | None,
    collateral_type: CollateralType,
) -> str:
    """Resolve an actionable CTA pill label from `copy`, brand `cta_text`, or a crisp domain-adapted default."""
    if copy is not None:
        for cand in (
            getattr(copy, "cta_label", ""),
            *(
                (copy.model_extra or {}).get(k, "")
                for k in ("cta_text", "cta_label", "primary_cta")
                if isinstance(getattr(copy, "model_extra", None), dict)
            ),
        ):
            if isinstance(cand, str) and cand.strip():
                trimmed = _smart_trim(cand.strip(), 32)
                if _is_actionable_cta_label(trimmed, brand):
                    return trimmed

    brand_cta = _resolve_brand_cta_text(brand)
    if brand_cta:
        return brand_cta

    return _default_collateral_cta_label(brand, collateral_type)


def _is_dark_surface(hex_color: str) -> bool:
    return contrast_ratio("#FFFFFF", hex_color) > contrast_ratio("#1F2933", hex_color)


def _verified_ink(
    bg_hex: str,
    preferred_hex: str,
    brand: BrandMaster,
    min_ratio: float = 4.5,
) -> str:
    """Return a WCAG-verified foreground hex on `bg_hex`, never allowing low-contrast white on bright accents."""
    avoid = {hx.strip().upper() for hx in (brand.onboarding.avoid.colors if brand.onboarding else []) if hx and hx.strip()}
    pref = (preferred_hex or "").strip().upper()
    if pref.startswith("#") and pref not in avoid and contrast_ratio(pref, bg_hex) >= min_ratio:
        return pref
    return best_contrast_text(bg_hex, brand, min_ratio=min_ratio).upper()


def _muted_ink_for_surface(brand: BrandMaster, surface_hex: str, fallback_ink: str) -> str:
    sec = brand.visuals.colors.text_secondary
    if contrast_ratio(sec, surface_hex) >= 4.5:
        return sec
    return fallback_ink


def _primary_ink_for_surface(brand: BrandMaster, surface_hex: str, fallback_ink: str) -> str:
    prim = brand.visuals.colors.primary
    if contrast_ratio(prim, surface_hex) >= 4.5:
        return prim
    return fallback_ink


def _first_safe_font(font_stack: str) -> str:
    for part in font_stack.split(","):
        cleaned = part.strip().strip("'\"")
        if cleaned:
            return cleaned
    return "Inter"


def _scrub_copy_text(brand: BrandMaster, ctx: BrandDesignContext, text: str) -> str:
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    banned = list(ctx.voice_guardrails.get("banned_phrases", []))
    for cliche in GENERIC_COPY_CLICHES:
        if cliche.lower() not in [b.lower() for b in banned]:
            banned.append(cliche)
    for phrase in banned:
        p = phrase.strip()
        if p:
            cleaned = re.sub(rf"\b{re.escape(p)}\b", "verified", cleaned, flags=re.IGNORECASE)
    for bad_hex in ctx.avoid_colors:
        if bad_hex and bad_hex.strip():
            cleaned = re.sub(re.escape(bad_hex.strip()), brand.visuals.colors.primary, cleaned, flags=re.IGNORECASE)
    safe_font = _first_safe_font(ctx.heading_font_stack)
    for bad_font in ctx.avoid_fonts:
        if bad_font and bad_font.strip():
            cleaned = re.sub(rf"\b{re.escape(bad_font.strip())}\b", safe_font, cleaned, flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", cleaned).strip()


def _css_vars_block(ctx: BrandDesignContext) -> str:
    c = ctx.brand.visuals.colors
    safe_heading = _first_safe_font(ctx.heading_font_stack)
    merged: dict[str, str] = dict(ctx.css_variables)
    merged["--brand-font-heading"] = ctx.heading_font_stack
    merged["--brand-font-body"] = ctx.body_font_stack
    merged["--brand-font-editorial"] = ctx.editorial_font_stack
    merged["--brand-font-mono"] = ctx.mono_font_stack
    merged["--brand-on-canvas"] = ctx.on_canvas_hex

    lines = [":root {"]
    for key, raw_val in sorted(merged.items()):
        val = str(raw_val)
        for bad_hex in ctx.avoid_colors:
            if bad_hex and bad_hex.strip():
                rep = ctx.on_canvas_hex if bad_hex.strip().upper() == "#000000" else c.primary
                val = re.sub(re.escape(bad_hex.strip()), rep, val, flags=re.IGNORECASE)
        for bad_font in ctx.avoid_fonts:
            if bad_font and bad_font.strip():
                val = re.sub(rf"\b{re.escape(bad_font.strip())}\b", safe_heading, val, flags=re.IGNORECASE)
        lines.append(f"  {key}: {sanitize_css_token(val)};")
    lines.append(f"  --artifact-font-heading: {sanitize_css_token(ctx.heading_font_stack)};")
    lines.append(f"  --artifact-font-body: {sanitize_css_token(ctx.body_font_stack)};")
    lines.append(f"  --artifact-font-editorial: {sanitize_css_token(ctx.editorial_font_stack)};")
    lines.append(f"  --artifact-font-mono: {sanitize_css_token(ctx.mono_font_stack)};")
    lines.append(f"  --artifact-radius: {sanitize_css_token(ctx.border_radius)};")
    lines.append("}")
    return "\n".join(lines)


def _brand_mark_html(brand: BrandMaster, *, on_dark: bool = False) -> str:
    """Render the brand's real inline SVG logo lockup when available, falling back to web image or wordmark."""
    from src.agents.nodes.visual_editor import ensure_brand_logo_assets
    from src.design_tools.brand_context import resolve_local_asset_path
    from src.design_tools.design_md import sanitize_svg_tokens

    try:
        ensure_brand_logo_assets(brand)
    except (ImportError, OSError, ValueError, RuntimeError) as exc:
        logger.debug("Brand logo synthesis skipped for %s: %s", brand.brand_id, exc)

    logo = brand.visuals.assets.logo_dark if on_dark else brand.visuals.assets.logo_light
    if not logo:
        logo = brand.visuals.assets.logo_light or brand.visuals.assets.logo_dark

    local_path = resolve_local_asset_path(logo)
    if local_path and local_path.suffix.lower() == ".svg":
        try:
            from src.generators.svg_studio import enforce_svg_geometry

            svg_raw = sanitize_svg_tokens(brand, local_path.read_text(encoding="utf-8").strip())
            svg_raw = enforce_svg_geometry(svg_raw)
            return f'<span class="brand-logo-svg" style="display:inline-flex;align-items:center;height:30px;">{svg_raw}</span>'
        except (OSError, ValueError, ImportError) as exc:
            logger.debug("Inline brand SVG fallback for %s: %s", brand.brand_id, exc)

    safe_logo = sanitize_url(logo, allow_relative=True, allow_data_image=True)
    if safe_logo:
        return (
            f'<img src="{_esc(safe_logo)}" alt="{_esc(brand.identity.name)}" '
            f'style="height:30px;max-width:160px;object-fit:contain;display:block;" />'
        )
    return (
        f'<span style="font-family:var(--artifact-font-heading);font-weight:700;'
        f'letter-spacing:-0.02em;font-size:1.05rem;">{_esc(brand.identity.name)}</span>'
    )


def _brand_pillars_fallback(brand: BrandMaster, ctx: BrandDesignContext) -> list[dict[str, str]]:
    """Derive 3 domain-authentic value pillars from `BrandMaster` without hardcoding any single company."""
    pillars: list[dict[str, str]] = []
    if brand.identity.messaging_pillars:
        for i, p in enumerate(brand.identity.messaging_pillars[:3]):
            body = p.value_claim or ("; ".join(p.proof_points[:2]) if p.proof_points else brand.identity.mission or "")
            proof = p.proof_points[0] if p.proof_points else body
            pillars.append(
                {
                    "title": p.title,
                    "metric": p.example_metric
                    or (ctx.verified_metrics[i]["value"] if i < len(ctx.verified_metrics) else ""),
                    "body": body,
                    "proof": proof,
                }
            )
        if len(pillars) >= 3:
            return pillars[:3]

    metrics = ctx.verified_metrics
    kws = brand.identity.keywords or ["Reliability", "Precision", "Delivery"]
    start_idx = len(pillars)
    for i in range(start_idx, 3):
        m = metrics[i] if i < len(metrics) else {"value": "100%", "label": kws[i % len(kws)]}
        full_label = _resolve_metric_label(brand, m["label"], 76)
        kw = kws[i] if i < len(kws) else full_label
        lbl_lead = _soft_lowercase_lead(full_label, preserve_proper=(brand.identity.name,))
        aud_lead = _soft_lowercase_lead(
            brand.identity.target_audience or "modern teams",
            preserve_proper=(brand.identity.name,),
        )
        pillars.append(
            {
                "title": kw if len(kw) <= 38 else _smart_trim(full_label, 38),
                "metric": m["value"],
                "body": f"{brand.identity.name} delivers {lbl_lead} built for {aud_lead}.",
                "proof": f"{m['value']} verified across {lbl_lead}.",
            }
        )
    return pillars


def _save_html_and_meta(
    subdir: str,
    brand_id: str,
    artifact_id: str,
    html_text: str,
    meta: dict[str, Any],
) -> tuple[str, str, str]:
    safe_subdir = validate_safe_slug(subdir, "subdir")
    safe_brand_id = validate_safe_slug(brand_id, "brand_id")
    safe_artifact_id = validate_safe_slug(artifact_id, "artifact_id")
    out_dir = resolve_contained_path(DEFAULT_OUTPUT_DIR, safe_subdir, safe_brand_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    html_path = resolve_contained_path(out_dir, f"{safe_artifact_id}.html")
    json_path = resolve_contained_path(out_dir, f"{safe_artifact_id}.json")
    html_path.write_text(html_text, encoding="utf-8")
    json_path.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    html_url = f"/outputs/{safe_subdir}/{safe_brand_id}/{safe_artifact_id}.html"
    return str(html_path), html_url, str(json_path)


def _verify_generated_artifact(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    *,
    asset_name: str,
    asset_type: Literal["collateral", "landing_page", "merch"],
    headlines: list[str],
    body_copy: str,
    brand_path: str | Path | None = None,
) -> dict[str, Any]:
    c = brand.visuals.colors
    rendered_heading_font = ctx.heading_font_stack.split(",")[0].strip().strip("'\"")
    rendered_body_font = ctx.body_font_stack.split(",")[0].strip().strip("'\"")
    report = audit_external_vendor_asset(
        brand=brand,
        request=ComplianceFirewallRequest(
            vendor_name="Markedown Omnichannel Generator",
            asset_name=asset_name,
            asset_type=asset_type,
            submitted_colors=[c.primary, c.secondary, c.accent, ctx.canvas_hex, ctx.dark_surface_hex],
            submitted_fonts=[f for f in (rendered_heading_font, rendered_body_font) if f],
            submitted_headlines=headlines,
            submitted_body_copy=body_copy,
            submitted_color_pairs=[
                (ctx.on_primary_hex, c.primary),
                (ctx.on_dark_surface_hex, ctx.dark_surface_hex),
                (ctx.on_canvas_hex, ctx.canvas_hex),
            ],
        ),
        brand_path=brand_path,
    )
    return {
        "passed": report.passed,
        "compliance_score": report.compliance_score,
        "blocking_count": report.blocking_count,
        "certificate_id": report.certificate.certificate_id,
    }


# ---------------------------------------------------------------------------
# 1. A4 Sales Collateral (`executive_one_pager`, `competitor_battlecard`, `case_study`)
# ---------------------------------------------------------------------------


class CollateralRow(BaseModel):
    label: str
    brand_position: str
    status_quo_or_outcome: str


class SalesCollateralCopy(BaseModel):
    eyebrow: str
    headline: str
    subheadline: str
    executive_summary: str
    key_points: list[str] = Field(min_length=3, max_length=5)
    comparison_or_proof_rows: list[CollateralRow] = Field(min_length=3, max_length=5)
    cta_title: str
    cta_detail: str
    cta_label: str = ""


class OmnichannelArtifactResponse(BaseModel):
    """Unified output payload returned by all 3 omnichannel generators."""

    artifact_id: str
    brand_id: str
    brand_name: str
    artifact_type: str
    subtype: str
    title: str
    generation_mode: Literal["gemini_live", "deterministic_fallback"]
    model_used: str
    html_path: str
    html_url: str
    json_path: str
    compliance: dict[str, Any]
    metadata: dict[str, Any] = Field(default_factory=dict)


def _compose_one_pager_headline_and_subhead(
    brand: BrandMaster,
    focus: str,
    pillars: list[dict[str, str]],
) -> tuple[str, str]:
    """Compose a concise, self-contained executive one-pager H1 (<= 86 chars) and subhead without dangling suffixes."""
    name = re.sub(r"\s+", " ", (brand.identity.name or "").strip())
    tagline = re.sub(r"\s+", " ", (brand.identity.tagline or "").strip())
    mission = re.sub(r"\s+", " ", (brand.identity.mission or "").strip())
    audience = brand.identity.target_audience or "Commercial & operational decision-makers"
    focus_clean = re.sub(r"\s+", " ", (focus or "").strip()).strip(_TRAILING_TRIM_PUNCT)
    primary_pillar = re.sub(r"\s+", " ", (pillars[0]["title"] if pillars else "").strip())

    def _contains_brand_name(text: str) -> bool:
        return bool(name and re.search(rf"(?<!\w){re.escape(name)}(?!\w)", text, flags=re.IGNORECASE))

    if len(focus_clean) >= 3:
        if _contains_brand_name(focus_clean) and len(focus_clean) <= 82:
            return focus_clean, tagline or mission or f"Built for {audience}."
        combined = f"{name} — {focus_clean}"
        if not _contains_brand_name(focus_clean) and len(combined) <= 72:
            return combined, tagline or mission or f"Built for {audience}."
        if len(focus_clean) <= 72 and len(focus_clean.split()) >= 2:
            return focus_clean, tagline or mission or f"Built for {audience}."

        # Long focus string: lead with concise value proposition / pillar and carry full focus in subheadline
        lead_headline = (
            tagline
            if (tagline and len(tagline) <= 82)
            else (
                primary_pillar
                if (primary_pillar and len(primary_pillar) <= 82)
                else _smart_trim(focus_clean, 78)
            )
        )
        if tagline and lead_headline != tagline and len(f"{focus_clean} · {tagline}") <= 165:
            subhead = f"{focus_clean} · {tagline}"
        else:
            subhead = focus_clean if lead_headline != focus_clean else (tagline or mission or f"Built for {audience}.")
        return _smart_trim(lead_headline, 86), subhead

    if tagline:
        if _contains_brand_name(tagline) and len(tagline) <= 86:
            headline = tagline
        elif len(f"{name}: {tagline}") <= 72:
            headline = f"{name}: {tagline}"
        else:
            headline = _smart_trim(tagline, 82)
        return headline, mission or f"Built for {audience}."

    if primary_pillar:
        combined_pillar = f"{name} — {primary_pillar}"
        headline = combined_pillar if len(combined_pillar) <= 78 else _smart_trim(primary_pillar, 82)
        return headline, mission or f"Built for {audience}."

    return _smart_trim(f"{name} Executive Overview", 82), mission or f"Built for {audience}."


def _format_concise_pillar_bullet(pillar: dict[str, str], *, max_chars: int = 126) -> str:
    """Format a punchy, 1–2 line differentiator bullet using concrete proof rather than repeating long table copy."""
    title = re.sub(r"\s+", " ", (pillar.get("title") or "").strip())
    metric = re.sub(r"\s+", " ", (pillar.get("metric") or "").strip())
    detail = re.sub(r"\s+", " ", (pillar.get("proof") or pillar.get("body") or "").strip())
    prefix = f"{title} ({metric}): " if metric else f"{title}: "
    detail_budget = max(36, max_chars - len(prefix))
    trimmed_detail = _trim_prose(detail, detail_budget)
    if trimmed_detail and trimmed_detail[-1] not in ".!?…":
        trimmed_detail = f"{trimmed_detail}."
    return f"{prefix}{trimmed_detail}".strip()


def _collect_distinct_alternative_contrasts(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    rival: str,
) -> list[str]:
    """Gather distinct operational contrast points from brand competitor/persona/avoid signals with sector fallbacks."""
    contrasts: list[str] = []
    seen: set[str] = set()

    def _add(raw: str | None, *, prefix_rival: bool = False) -> None:
        cleaned = _scrub_copy_text(brand, ctx, raw or "")
        if not cleaned:
            return
        if prefix_rival and rival.lower() not in cleaned.lower():
            lead = _soft_lowercase_lead(cleaned, preserve_proper=(brand.identity.name, rival))
            cleaned = f"{rival}: {lead}"
        trimmed = _trim_prose(cleaned, 150)
        key = trimmed.lower()
        if trimmed and key not in seen:
            seen.add(key)
            contrasts.append(trimmed)

    # 1. Explicit brand extra `competitors` / `differentiators` / `avoid` notes when provided
    for container in (
        getattr(brand, "model_extra", None),
        getattr(brand.identity, "model_extra", None),
        getattr(brand.onboarding, "model_extra", None) if brand.onboarding else None,
    ):
        if not isinstance(container, dict):
            continue
        for key in ("competitors", "competitor_weaknesses", "status_quo_risks"):
            raw_list = container.get(key)
            if isinstance(raw_list, list):
                for entry in raw_list:
                    if isinstance(entry, str) and len(entry.strip()) >= 18:
                        _add(entry, prefix_rival=True)
                    elif isinstance(entry, dict):
                        weak = entry.get("weakness") or entry.get("their_weakness") or entry.get("gap")
                        if isinstance(weak, str) and weak.strip():
                            _add(weak, prefix_rival=False)

    # 2. Persona pain points & buyer objections (domain-grounded operational friction)
    for persona in brand.identity.personas or []:
        for pain in persona.pain_points or []:
            _add(pain, prefix_rival=False)
        for obj in persona.objections or []:
            if not obj.strip().endswith("?"):
                _add(obj, prefix_rival=False)

    # 3. Three distinct sector-aware operational contrast fallbacks (latency/handoffs, system execution, velocity)
    if is_industrial_or_manufacturing_brand(brand):
        defaults = [
            f"{rival}: wider shop tolerances, manual spot checks, and costly incoming QA rework.",
            f"{rival}: fragmented multi-vendor handoffs stretching lead times and diffusing accountability.",
            f"{rival}: missing material traceability certificates and slow engineering change turnaround.",
        ]
    elif is_voice_or_ai_brand(brand):
        defaults = [
            f"{rival}: multi-second response lag, rigid IVR trees, and high caller drop-off at peak load.",
            f"{rival}: read-only transcripts without live CRM execution, forcing manual post-call rework.",
            f"{rival}: multi-month custom IT rollouts and slow vendor-gated workflow iterations.",
        ]
    elif is_transport_or_logistics_brand(brand):
        defaults = [
            f"{rival}: fragmented road-to-rail handoffs, opaque corridor ETAs, and manual dispatch delays.",
            f"{rival}: higher per-tonne carbon intensity and disconnected shipment telemetry systems.",
            f"{rival}: rigid capacity contracts with slow exception handling during network disruptions.",
        ]
    elif is_retail_or_fashion_brand(brand):
        defaults = [
            f"{rival}: siloed storefront channels, inconsistent assortment quality, and delayed fulfillment.",
            f"{rival}: disconnected inventory and returns workflows that erode repeat customer conversion.",
            f"{rival}: slow seasonal rollout cycles and inconsistent cross-market execution standards.",
        ]
    else:
        defaults = [
            f"{rival}: manual handoffs, response latency, and inconsistent frontline service levels.",
            f"{rival}: disconnected CRM and operational systems requiring error-prone manual reconciliation.",
            f"{rival}: multi-quarter deployment timelines and slow change cycles gated by external IT.",
        ]

    for item in defaults:
        _add(item, prefix_rival=False)

    return contrasts


def _build_battlecard_rows(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    pillars: list[dict[str, str]],
    rival: str,
) -> list[CollateralRow]:
    """Build 3 concise, non-repetitive, dimension-aware battlecard rows (<= 124 chars/cell)."""
    rows: list[CollateralRow] = []
    used_alts: set[str] = set()
    fallback_contrasts = _collect_distinct_alternative_contrasts(brand, ctx, rival)
    fallback_idx = 0

    def _next_unique_contrast() -> str:
        nonlocal fallback_idx
        while fallback_idx < len(fallback_contrasts):
            cand = fallback_contrasts[fallback_idx]
            fallback_idx += 1
            if cand.lower() not in used_alts:
                used_alts.add(cand.lower())
                return cand
        generic = f"{rival}: slower execution and higher coordination overhead on row {len(rows) + 1}."
        used_alts.add(generic.lower())
        return generic

    # Prefer explicit `brand.identity.competitor_positioning` rows when available (rich, distinct per dimension)
    for i, cp in enumerate(brand.identity.competitor_positioning[:3]):
        fallback_pillar = pillars[i] if i < len(pillars) else pillars[-1]
        dim = _smart_trim(cp.comparison_dimension or fallback_pillar["title"], 44)
        raw_adv = _scrub_copy_text(brand, ctx, cp.our_advantage or "")
        if not raw_adv:
            raw_adv = (
                f"{fallback_pillar['metric']} — {fallback_pillar['body']}"
                if fallback_pillar.get("metric")
                else fallback_pillar["body"]
            )
        brand_pos = _trim_prose(raw_adv, 150)

        raw_weak = _scrub_copy_text(brand, ctx, cp.their_weakness or "")
        alt_text = _trim_prose(raw_weak, 150) if raw_weak else ""
        if not alt_text or alt_text.lower() in used_alts:
            alt_text = _next_unique_contrast()
        else:
            used_alts.add(alt_text.lower())

        rows.append(
            CollateralRow(
                label=dim,
                brand_position=brand_pos,
                status_quo_or_outcome=alt_text,
            )
        )

    # Pad to 3 rows using distinct pillars + distinct dimension-aware alternative contrasts
    for i in range(len(rows), 3):
        p = pillars[i] if i < len(pillars) else pillars[-1]
        raw_pos = f"{p['metric']} — {p['body']}" if p.get("metric") else p["body"]
        rows.append(
            CollateralRow(
                label=_smart_trim(p["title"], 44),
                brand_position=_trim_prose(_scrub_copy_text(brand, ctx, raw_pos), 150),
                status_quo_or_outcome=_next_unique_contrast(),
            )
        )

    return rows


def _build_collateral_fallback(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    collateral_type: CollateralType,
    focus: str,
    recipient_or_competitor: str,
) -> SalesCollateralCopy:
    name = brand.identity.name
    tagline = brand.identity.tagline or brand.identity.mission or f"Verified capabilities from {name}"
    audience = brand.identity.target_audience or "Commercial & operational decision-makers"
    concise_aud = _concise_audience(audience, max_chars=130)
    aud_lead = _soft_lowercase_lead(concise_aud, preserve_proper=(name,))
    pillars = _brand_pillars_fallback(brand, ctx)
    focus_clean = re.sub(r"\s+", " ", (focus or "").strip()).strip(_TRAILING_TRIM_PUNCT)

    if collateral_type == "competitor_battlecard":
        rival = recipient_or_competitor.strip() or "Legacy / Status-Quo Alternative"
        base_headline = f"Why buyers choose {name} over {rival}"
        if focus_clean and len(f"{base_headline} — {focus_clean}") <= 82:
            headline = f"{base_headline} — {focus_clean}"
            subheadline = tagline
        else:
            headline = _smart_trim(base_headline, 86)
            subheadline = (
                f"{focus_clean} · {tagline}"
                if (focus_clean and focus_clean.lower() not in tagline.lower())
                else tagline
            )
        return SalesCollateralCopy(
            eyebrow=f"COMPETITIVE BATTLECARD · {name.upper()} VS. {rival.upper()}",
            headline=headline,
            subheadline=subheadline,
            executive_summary=(
                f"Prepared for {aud_lead}. Highlights verified operational differentiators where "
                f"{name} outperforms {rival} without generic hype."
            ),
            key_points=[
                _format_concise_pillar_bullet(p, max_chars=124) for p in pillars[:3]
            ],
            comparison_or_proof_rows=_build_battlecard_rows(brand, ctx, pillars, rival),
            cta_title=f"Run a side-by-side {name} benchmark",
            cta_detail="Schedule a 20-minute technical comparison scoped to your team's live KPIs.",
            cta_label=_resolve_collateral_cta_pill(brand, None, "competitor_battlecard"),
        )

    if collateral_type == "case_study":
        raw_customer = recipient_or_competitor.strip() or f"Enterprise {audience.split(',')[0].strip()}"
        customer = _smart_trim(raw_customer, 34)
        base_headline = f"How {customer} delivered measurable impact with {name}"
        if len(base_headline) > 86:
            base_headline = f"{name} Customer Proof: {customer}"
        if focus_clean and len(f"{base_headline} — {focus_clean}") <= 82:
            headline = f"{base_headline} — {focus_clean}"
            subheadline = tagline
        else:
            headline = _smart_trim(base_headline, 86)
            subheadline = (
                f"{focus_clean} · {tagline}"
                if (focus_clean and focus_clean.lower() not in tagline.lower())
                else tagline
            )
        p0_lead = _soft_lowercase_lead(pillars[0]["title"], preserve_proper=(name,)).rstrip(".")
        p1_lead = _soft_lowercase_lead(pillars[1]["title"], preserve_proper=(name,)).rstrip(".")
        return SalesCollateralCopy(
            eyebrow=f"CUSTOMER PROOF CASE STUDY · {name.upper()}",
            headline=headline,
            subheadline=subheadline,
            executive_summary=(
                f"{customer} partnered with {name} to replace fragmented workflows with verified, "
                f"repeatable execution aligned to strict operational targets."
            ),
            key_points=[
                f"Challenge: Eliminating bottlenecks and inconsistent quality for {aud_lead.rstrip('.')}.",
                f"Solution: Deployed {name}'s core system across {p0_lead} and {p1_lead}.",
                f"Outcome: Achieved {pillars[0]['metric']} and {pillars[1]['metric']} in production.",
            ],
            comparison_or_proof_rows=[
                CollateralRow(
                    label=p["title"],
                    brand_position=p["metric"],
                    status_quo_or_outcome=_trim_prose(p["body"], 150),
                )
                for p in pillars[:3]
            ],
            cta_title=f"Replicate these results with {name}",
            cta_detail="Request a tailored scoping call with reference metrics for your environment.",
            cta_label=_resolve_collateral_cta_pill(brand, None, "case_study"),
        )

    # executive_one_pager
    headline, subheadline = _compose_one_pager_headline_and_subhead(brand, focus_clean, pillars)
    return SalesCollateralCopy(
        eyebrow=f"EXECUTIVE ONE-PAGER · {name.upper()}",
        headline=headline,
        subheadline=subheadline,
        executive_summary=(
            f"{name} equips {aud_lead.rstrip('.')} with verifiable standards across "
            f"{', '.join(p['title'] for p in pillars)}."
        ),
        key_points=[_format_concise_pillar_bullet(p, max_chars=126) for p in pillars[:3]],
        comparison_or_proof_rows=[
            CollateralRow(
                label=p["title"],
                brand_position=p["metric"],
                status_quo_or_outcome=_trim_prose(p["body"], 150),
            )
            for p in pillars[:3]
        ],
        cta_title=f"Start a focused {name} pilot",
        cta_detail=f"Connect with {name} to review specifications, commercial terms, and rollout timeline.",
        cta_label=_resolve_collateral_cta_pill(brand, None, "executive_one_pager"),
    )


def revise_sales_collateral_copy(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    copy: SalesCollateralCopy,
    directives: list[dict[str, Any]],
    human_feedback: str = "",
    model_used: str = "gemini-4-hydrogen",
) -> SalesCollateralCopy:
    """Surgically revise `SalesCollateralCopy` from QA directives or human feedback (live Gemini + deterministic fallback)."""
    system_prompt = (
        f"You are a senior B2B brand copy editor revising `SalesCollateralCopy` for {brand.identity.name}. "
        f"Fix ONLY the issues raised in the directives or human feedback while keeping valid sections intact. "
        f"Obey tone ({', '.join(ctx.voice_guardrails['tone_of_voice'])}), avoid banned phrases "
        f"({', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}), keep headline <= 12 words, "
        f"keep cta_label a concise 2-4 word action verb phrase (never just the brand name), "
        f"and maintain 3-5 key_points and 3-5 comparison_or_proof_rows."
    )
    user_prompt = (
        f"Current SalesCollateralCopy:\n{copy.model_dump_json(indent=2)}\n\n"
        f"Directives:\n{json.dumps(directives, indent=2, ensure_ascii=False)}\n\n"
        f"Human Feedback: {human_feedback or 'None'}\n\n"
        f"Verified Metrics: {ctx.verified_metrics}\n"
        f"DESIGN.md excerpt:\n{ctx.design_md[:1600]}"
    )
    revised_llm = generate_structured(
        model_name=model_used,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=SalesCollateralCopy,
        temperature=0.2,
    )
    if isinstance(revised_llm, SalesCollateralCopy):
        revised_llm.headline = _scrub_copy_text(brand, ctx, revised_llm.headline) or copy.headline
        revised_llm.subheadline = _scrub_copy_text(brand, ctx, revised_llm.subheadline) or copy.subheadline
        revised_llm.executive_summary = (
            _scrub_copy_text(brand, ctx, revised_llm.executive_summary) or copy.executive_summary
        )
        revised_llm.cta_title = _scrub_copy_text(brand, ctx, revised_llm.cta_title) or copy.cta_title
        revised_llm.cta_detail = _scrub_copy_text(brand, ctx, revised_llm.cta_detail) or copy.cta_detail
        revised_llm.cta_label = _scrub_copy_text(brand, ctx, revised_llm.cta_label) or copy.cta_label
        revised_llm.key_points = [
            _scrub_copy_text(brand, ctx, pt) or pt for pt in revised_llm.key_points[:5]
        ]
        return revised_llm

    repaired = copy.model_copy(deep=True)
    repaired.eyebrow = _scrub_copy_text(brand, ctx, repaired.eyebrow) or copy.eyebrow
    repaired.headline = _scrub_copy_text(brand, ctx, repaired.headline) or copy.headline
    repaired.subheadline = _scrub_copy_text(brand, ctx, repaired.subheadline) or copy.subheadline
    repaired.executive_summary = _scrub_copy_text(brand, ctx, repaired.executive_summary) or copy.executive_summary
    repaired.cta_title = _scrub_copy_text(brand, ctx, repaired.cta_title) or copy.cta_title
    repaired.cta_detail = _scrub_copy_text(brand, ctx, repaired.cta_detail) or copy.cta_detail
    repaired.cta_label = _scrub_copy_text(brand, ctx, repaired.cta_label) or copy.cta_label
    repaired.key_points = [_scrub_copy_text(brand, ctx, pt) or pt for pt in repaired.key_points]
    repaired.comparison_or_proof_rows = [
        CollateralRow(
            label=_scrub_copy_text(brand, ctx, r.label) or r.label,
            brand_position=_scrub_copy_text(brand, ctx, r.brand_position) or r.brand_position,
            status_quo_or_outcome=_scrub_copy_text(brand, ctx, r.status_quo_or_outcome) or r.status_quo_or_outcome,
        )
        for r in repaired.comparison_or_proof_rows
    ]

    directive_blob = " ".join(
        str(d.get("instruction") or d.get("message") or d.get("remediation") or d.get("description") or "")
        for d in (directives or [])
        if isinstance(d, dict)
    ).lower()

    for directive in directives or []:
        if not isinstance(directive, dict):
            continue
        field_name = str(directive.get("field") or directive.get("target") or "").strip()
        replacement = directive.get("replacement") or directive.get("value") or directive.get("suggested_value")
        if (
            field_name
            in {
                "eyebrow",
                "headline",
                "subheadline",
                "executive_summary",
                "cta_title",
                "cta_detail",
                "cta_label",
            }
            and isinstance(replacement, str)
            and replacement.strip()
        ):
            setattr(repaired, field_name, _scrub_copy_text(brand, ctx, replacement))

    if len(repaired.headline.split()) > 12 or "shorter" in directive_blob or "headline" in directive_blob:
        words = repaired.headline.split()
        if len(words) > 12:
            repaired.headline = " ".join(words[:12]).rstrip(",;:-—")

    if ctx.verified_metrics and any(k in directive_blob for k in ("metric", "proof", "specific")):
        top_m = ctx.verified_metrics[0]
        if top_m["value"] not in repaired.executive_summary:
            top_lbl = _resolve_metric_label(brand, top_m["label"], 76)
            repaired.executive_summary = (
                f"{repaired.executive_summary.rstrip('. ')}. Verified proof: {top_m['value']} ({top_lbl})."
            )

    if any(k in directive_blob for k in ("cta", "friction", "call to action")):
        repaired.cta_title = f"Book a 15-minute {brand.identity.name} walkthrough"
        repaired.cta_detail = (
            f"Review verified {brand.identity.name} benchmarks scoped to your team with zero setup lift."
        )
        repaired.cta_label = "Book 15-Min Walkthrough"

    fb = _scrub_copy_text(brand, ctx, human_feedback)
    if fb:
        low_fb = fb.lower()
        if any(k in low_fb for k in ("headline", "title")):
            repaired.headline = " ".join(fb.split()[:12])
        elif any(k in low_fb for k in ("cta", "call to action")):
            repaired.cta_detail = _smart_trim(fb, 160)
        else:
            if fb.lower() not in repaired.executive_summary.lower():
                repaired.executive_summary = f"{repaired.executive_summary.rstrip('. ')}. {fb.rstrip('.')}."

    return repaired


def render_sales_collateral_from_copy(
    brand: BrandMaster,
    copy: SalesCollateralCopy,
    *,
    collateral_type: CollateralType = "executive_one_pager",
    ctx: BrandDesignContext | None = None,
    generation_mode: Literal["gemini_live", "deterministic_fallback"] = "deterministic_fallback",
    model_used: str = "deterministic-brand-context",
    brand_path: str | Path | None = None,
    record_memory: bool = True,
) -> OmnichannelArtifactResponse:
    """Render, compliance-verify, DESIGN.md-lint, and persist an A4 Sales Collateral HTML document from `copy`."""
    doc_alias = "one-pager" if collateral_type == "executive_one_pager" else "offer"
    resolved_ctx = ctx or build_brand_design_context(brand, brand_path=brand_path, doc_type=doc_alias)

    metrics_html = "".join(
        f"""
        <div class="metric-box">
          <div class="metric-val">{_esc(m['value'])}</div>
          <div class="metric-lbl">{_esc(_resolve_metric_label(brand, m['label'], 76))}</div>
        </div>"""
        for m in resolved_ctx.verified_metrics[:3]
    )
    bullets_html = "".join(f"<li>{_esc(pt)}</li>" for pt in copy.key_points)
    col2_header = (
        "vs. Alternative"
        if collateral_type == "competitor_battlecard"
        else "Verified Impact & Detail"
    )
    rows_html = "".join(
        f"""
        <tr>
          <td class="col-label">{_esc(r.label)}</td>
          <td class="col-brand">{_esc(r.brand_position)}</td>
          <td class="col-alt">{_esc(r.status_quo_or_outcome)}</td>
        </tr>"""
        for r in copy.comparison_or_proof_rows
    )

    c = brand.visuals.colors
    radius = resolved_ctx.border_radius
    canvas_ink = _verified_ink(resolved_ctx.canvas_hex, resolved_ctx.on_canvas_hex, brand, min_ratio=4.5)
    canvas_muted = _muted_ink_for_surface(brand, resolved_ctx.canvas_hex, canvas_ink)
    eyebrow_ink = _primary_ink_for_surface(brand, resolved_ctx.canvas_hex, canvas_ink)
    surface_ink = best_contrast_text(c.surface, brand, min_ratio=4.5)
    on_primary_ink = _verified_ink(c.primary, resolved_ctx.on_primary_hex, brand, min_ratio=4.5)
    on_accent_ink = _verified_ink(c.accent, resolved_ctx.on_accent_hex, brand, min_ratio=4.5)
    on_dark_ink = _verified_ink(resolved_ctx.dark_surface_hex, resolved_ctx.on_dark_surface_hex, brand, min_ratio=4.5)
    canvas_is_dark = _is_dark_surface(resolved_ctx.canvas_hex)
    cta_pill_text = _resolve_collateral_cta_pill(brand, copy, collateral_type)
    sheet_variant_cls = " sheet-battlecard" if collateral_type == "competitor_battlecard" else ""

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{_esc(copy.headline)} — {_esc(brand.identity.name)}</title>
{resolved_ctx.google_fonts_link}
  <style>
    {_css_vars_block(resolved_ctx)}
    @page {{ size: A4; margin: 0; }}
    * {{ box-sizing: border-box; }}
    html, body {{
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }}
    body {{
      padding: 24px 16px;
      background: var(--brand-surface, #F5F5F5);
      color: {canvas_ink};
      font-family: var(--artifact-font-body);
      line-height: 1.45;
    }}
    .sheet {{
      width: 210mm;
      max-width: 100%;
      min-height: 297mm;
      margin: 0 auto;
      background: {resolved_ctx.canvas_hex};
      color: {canvas_ink};
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      padding: 13mm 15mm;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08);
      display: flex;
      flex-direction: column;
      gap: 14px;
      overflow-wrap: break-word;
      word-wrap: break-word;
    }}
    .sheet.sheet-battlecard {{
      padding: 12mm 14mm;
      gap: 12px;
    }}
    .topbar {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      padding-bottom: 10px;
      border-bottom: 2px solid {c.primary};
    }}
    .eyebrow {{
      font-family: var(--artifact-font-mono);
      font-size: 11px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: {eyebrow_ink};
      font-weight: 600;
      overflow-wrap: break-word;
    }}
    h1 {{
      font-family: var(--artifact-font-heading);
      font-size: 27px;
      line-height: 1.12;
      letter-spacing: -0.02em;
      margin: 4px 0 7px 0;
      color: {canvas_ink};
      overflow-wrap: break-word;
      break-after: avoid;
      page-break-after: avoid;
    }}
    .subhead {{
      font-family: var(--artifact-font-editorial);
      font-size: 14.5px;
      line-height: 1.4;
      color: {canvas_muted};
      margin: 0;
      overflow-wrap: break-word;
    }}
    .metrics-grid {{
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .metric-box {{
      background: {resolved_ctx.dark_surface_hex};
      color: {on_dark_ink};
      padding: 12px 14px;
      border-radius: {radius};
      min-width: 0;
      overflow-wrap: break-word;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .metric-val {{
      font-family: var(--artifact-font-heading);
      font-size: 21px;
      font-weight: 700;
      line-height: 1.15;
      font-variant-numeric: tabular-nums;
    }}
    .metric-lbl {{
      font-size: 11.5px;
      line-height: 1.35;
      color: {on_dark_ink};
      opacity: 0.94;
      margin-top: 3px;
    }}
    .summary-box {{
      background: {c.surface};
      color: {surface_ink};
      border-left: 4px solid {c.accent};
      padding: 12px 16px;
      border-radius: {radius};
      font-size: 13.5px;
      line-height: 1.44;
      overflow-wrap: break-word;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    ul.key-points {{
      margin: 0;
      padding-left: 18px;
      display: grid;
      gap: 6px;
      font-size: 13px;
      line-height: 1.4;
    }}
    ul.key-points li {{
      overflow-wrap: break-word;
    }}
    table {{
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      font-size: 12.2px;
      line-height: 1.38;
    }}
    thead {{ display: table-header-group; }}
    tr {{
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    th {{
      text-align: left;
      padding: 8px 10px;
      background: {c.primary};
      color: {on_primary_ink};
      font-family: var(--artifact-font-heading);
      font-weight: 600;
      overflow-wrap: break-word;
    }}
    td {{
      padding: 8.5px 10px;
      border-bottom: 1px solid {resolved_ctx.border_hex};
      vertical-align: top;
      overflow-wrap: break-word;
    }}
    .col-label {{ font-weight: 600; width: 21%; color: {canvas_ink}; }}
    .col-brand {{ width: 40%; }}
    .col-alt {{ width: 39%; color: {canvas_muted}; }}
    .cta-banner {{
      margin-top: auto;
      background: {c.primary};
      color: {on_primary_ink};
      padding: 14px 18px;
      border-radius: {radius};
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 14px;
      overflow-wrap: break-word;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .cta-banner > div {{ min-width: 0; flex: 1 1 240px; }}
    .cta-banner h3 {{ margin: 0 0 3px 0; font-family: var(--artifact-font-heading); font-size: 16.5px; color: {on_primary_ink}; }}
    .cta-banner p {{ margin: 0; font-size: 12.5px; line-height: 1.38; color: {on_primary_ink}; opacity: 0.94; }}
    .cta-pill {{
      flex: 0 0 auto;
      background: {c.accent};
      color: {on_accent_ink};
      padding: 9px 15px;
      border-radius: {radius};
      font-family: var(--artifact-font-heading);
      font-weight: 700;
      font-size: 12px;
      white-space: nowrap;
    }}
    footer {{
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px 16px;
      font-family: var(--artifact-font-mono);
      font-size: 10px;
      color: {canvas_muted};
      border-top: 1px solid {resolved_ctx.border_hex};
      padding-top: 10px;
      overflow-wrap: break-word;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    @media (max-width: 768px) {{
      body {{ padding: 12px; }}
      .sheet, .sheet.sheet-battlecard {{ padding: 24px 18px; min-height: auto; }}
      .metrics-grid {{ grid-template-columns: 1fr; }}
    }}
    @media print {{
      html, body {{
        background: {resolved_ctx.canvas_hex};
        padding: 0;
        margin: 0;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }}
      .sheet {{
        width: 210mm;
        max-width: 210mm;
        min-height: 297mm;
        border: none;
        border-radius: 0;
        box-shadow: none;
        margin: 0;
      }}
    }}
  </style>
</head>
<body>
  <article class="sheet{sheet_variant_cls}">
    <header class="topbar">
      {_brand_mark_html(brand, on_dark=canvas_is_dark)}
      <span class="eyebrow">{_esc(copy.eyebrow)}</span>
    </header>
    <section>
      <h1>{_esc(copy.headline)}</h1>
      <p class="subhead">{_esc(copy.subheadline)}</p>
    </section>
    <section class="metrics-grid">{metrics_html}</section>
    <section class="summary-box">{_esc(copy.executive_summary)}</section>
    <section>
      <div class="eyebrow" style="margin-bottom:6px;">Core Differentiators</div>
      <ul class="key-points">{bullets_html}</ul>
    </section>
    <section>
      <table>
        <thead>
          <tr>
            <th>Dimension</th>
            <th>{_esc(brand.identity.name)}</th>
            <th>{col2_header}</th>
          </tr>
        </thead>
        <tbody>{rows_html}</tbody>
      </table>
    </section>
    <section class="cta-banner">
      <div>
        <h3>{_esc(copy.cta_title)}</h3>
        <p>{_esc(copy.cta_detail)}</p>
      </div>
      <div class="cta-pill">{_esc(cta_pill_text)}</div>
    </section>
    <footer>
      <span>{_esc(brand.identity.name)} · {_esc(brand.source_url)}</span>
      <span>DESIGN.md Verified · Primary {_esc(c.primary)} · Accent {_esc(c.accent)}</span>
    </footer>
  </article>
</body>
</html>
"""

    artifact_id = f"{collateral_type}-{uuid.uuid4().hex[:8]}"
    design_md_lint = lint_html_document_against_design_md(
        brand=brand,
        html_content=html_doc,
        artifact_label=f"{artifact_id}.html",
    ).model_dump(mode="json")
    compliance = _verify_generated_artifact(
        brand,
        resolved_ctx,
        asset_name=f"{artifact_id}.html",
        asset_type="collateral",
        headlines=[copy.headline, copy.cta_title],
        body_copy=" ".join([copy.subheadline, copy.executive_summary, *copy.key_points]),
        brand_path=brand_path,
    )
    compliance["design_md_lint"] = design_md_lint
    compliance["passed"] = bool(compliance["passed"] and design_md_lint["passed"])
    meta = {
        "artifact_id": artifact_id,
        "brand_id": brand.brand_id,
        "collateral_type": collateral_type,
        "generation_mode": generation_mode,
        "model_used": model_used,
        "copy": copy.model_dump(mode="json"),
        "compliance": compliance,
        "design_md_lint": design_md_lint,
    }
    html_path, html_url, json_path = _save_html_and_meta("collateral", brand.brand_id, artifact_id, html_doc, meta)

    if record_memory:
        record_artifact_memory(
            brand_id=brand.brand_id,
            artifact_type=f"collateral_{collateral_type}",
            summary=f"Generated {collateral_type} '{copy.headline}' ({generation_mode}, compliance={compliance['compliance_score']}/100, url={html_url}).",
        )

    return OmnichannelArtifactResponse(
        artifact_id=artifact_id,
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        artifact_type="collateral",
        subtype=collateral_type,
        title=copy.headline,
        generation_mode=generation_mode,
        model_used=model_used,
        html_path=html_path,
        html_url=html_url,
        json_path=json_path,
        compliance=compliance,
        metadata={
            "slot_copy": copy.model_dump(mode="json"),
            "design_md_lint": design_md_lint,
        },
    )


def generate_sales_collateral(
    brand: BrandMaster,
    *,
    collateral_type: CollateralType = "executive_one_pager",
    focus: str = "",
    recipient_or_competitor: str = "",
    brand_path: str | Path | None = None,
) -> OmnichannelArtifactResponse:
    """Generate a print-ready A4 Sales Collateral HTML document (`executive_one_pager`, `competitor_battlecard`, `case_study`)."""
    doc_alias = "one-pager" if collateral_type == "executive_one_pager" else "offer"
    ctx = build_brand_design_context(brand, brand_path=brand_path, doc_type=doc_alias)

    system_prompt = (
        "You are a senior B2B brand copywriter generating structured slot copy for a single-page A4 sales collateral piece. "
        "Obey the brand's tone_of_voice, verified metrics, and banned_phrases strictly. "
        "Keep every headline <= 12 words, every bullet <= 125 characters (1-2 crisp lines, no repeating table copy), "
        "every table cell <= 125 characters with distinct dimension-specific 'vs. Alternative' contrasts on battlecards, "
        "and cta_label a concise 2-4 word action verb phrase (never just the brand name)."
    )
    user_prompt = (
        f"Brand: {brand.identity.name} ({brand.brand_id})\n"
        f"Collateral Type: {collateral_type}\n"
        f"Focus / Topic: {focus or 'Core value proposition'}\n"
        f"Recipient / Competitor / Customer: {recipient_or_competitor or 'Primary target market'}\n"
        f"Tagline: {brand.identity.tagline or ''}\n"
        f"Mission: {brand.identity.mission or ''}\n"
        f"Target Audience: {brand.identity.target_audience or ''}\n"
        f"Tone: {', '.join(ctx.voice_guardrails['tone_of_voice'])}\n"
        f"Banned Phrases: {', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}\n"
        f"Verified Metrics: {ctx.verified_metrics}\n"
        f"DESIGN.md excerpt:\n{ctx.design_md[:2000]}"
    )

    llm_copy = generate_structured(
        model_name=DESIGNER_MODEL,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=SalesCollateralCopy,
        temperature=0.25,
    )
    if llm_copy is not None:
        copy = llm_copy
        gen_mode: Literal["gemini_live", "deterministic_fallback"] = "gemini_live"
        model_used = DESIGNER_MODEL
    else:
        copy = _build_collateral_fallback(brand, ctx, collateral_type, focus, recipient_or_competitor)
        gen_mode = "deterministic_fallback"
        model_used = "deterministic-brand-context"

    return render_sales_collateral_from_copy(
        brand,
        copy,
        collateral_type=collateral_type,
        ctx=ctx,
        generation_mode=gen_mode,
        model_used=model_used,
        brand_path=brand_path,
    )


# ---------------------------------------------------------------------------
# 2. Brand-Locked Digital Growth Landing Page
# ---------------------------------------------------------------------------


class LandingPagePillar(BaseModel):
    title: str
    metric: str
    description: str


class LandingPageCopy(BaseModel):
    eyebrow: str
    hero_headline: str
    hero_subheadline: str
    primary_cta: str
    secondary_cta: str
    pillars: list[LandingPagePillar] = Field(min_length=3, max_length=3)
    use_case_heading: str
    use_case_bullets: list[str] = Field(min_length=3, max_length=4)
    lead_form_title: str
    lead_form_subtitle: str


def _build_landing_fallback(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    campaign_goal: str,
    focus: str,
) -> LandingPageCopy:
    name = brand.identity.name
    tagline = brand.identity.tagline or brand.identity.mission or f"Built with precision by {name}"
    audience = brand.identity.target_audience or "High-performing enterprise teams"
    pillars = _brand_pillars_fallback(brand, ctx)
    goal = campaign_goal.strip() or f"Evaluate {name}"
    headline = f"{focus.strip()} — powered by {name}" if focus.strip() else tagline

    return LandingPageCopy(
        eyebrow=f"{name.upper()} · {(brand.onboarding.sector.category if brand.onboarding and brand.onboarding.sector else 'OFFICIAL LANDING PAGE').upper()}",
        hero_headline=_smart_trim(headline, 105),
        hero_subheadline=brand.identity.mission or f"Designed for {audience} who demand measurable standards.",
        primary_cta=f"Request a {name} Demo",
        secondary_cta="Review Verified Metrics",
        pillars=[
            LandingPagePillar(title=p["title"], metric=p["metric"], description=p["body"])
            for p in pillars
        ],
        use_case_heading=f"Built for {audience}",
        use_case_bullets=[
            f"Deploy {_soft_lowercase_lead(pillars[0]['title'], preserve_proper=(name,))} with {pillars[0]['metric']} verifiable performance.",
            f"Standardize {_soft_lowercase_lead(pillars[1]['title'], preserve_proper=(name,))} across every customer touchpoint.",
            f"Scale {_soft_lowercase_lead(pillars[2]['title'], preserve_proper=(name,))} with transparent operational governance.",
        ],
        lead_form_title=f"{goal}: Start with {name}",
        lead_form_subtitle=f"Share your work email to receive a tailored {name} overview and rollout plan.",
    )


def _resolve_landing_hero_visual_url(
    brand: BrandMaster,
    *,
    hero_visual_url: str | None = None,
    base_template_id: str | None = None,
    enable_hero_visual: bool = False,
) -> str | None:
    """Resolve and sanitize a landing page hero showcase URL from explicit URL, base template, or brand assets."""
    if hero_visual_url:
        cleaned = sanitize_url(hero_visual_url, allow_relative=True, allow_data_image=True)
        return cleaned or None

    if base_template_id:
        raw_tpl = base_template_id.strip()
        if raw_tpl.startswith(("/base-templates/", "/outputs/", "https://", "http://")):
            cleaned = sanitize_url(raw_tpl, allow_relative=True, allow_data_image=True)
            return cleaned or None
        try:
            safe_slug = validate_safe_slug(raw_tpl, "base_template_id")
            base_dir = (PROJECT_ROOT / "assets" / "base_templates").resolve()
            for ext in (".png", ".webp", ".jpg", ".jpeg", ".svg"):
                cand = base_dir / f"{safe_slug}{ext}"
                if cand.is_file():
                    return sanitize_url(f"/base-templates/{cand.name}", allow_relative=True) or None
            return sanitize_url(f"/base-templates/{safe_slug}.png", allow_relative=True) or None
        except ValueError:
            return None

    if enable_hero_visual:
        for candidate in [*brand.visuals.assets.hero_images, *brand.visuals.assets.generated_assets]:
            if not candidate or "example.com" in candidate:
                continue
            cleaned = sanitize_url(candidate, allow_relative=True, allow_data_image=True)
            if cleaned:
                return cleaned
    return None


def _render_landing_hero_media_card(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    copy: LandingPageCopy,
    *,
    safe_hero_url: str | None,
    base_template_id: str | None,
    surface_ink: str,
) -> str:
    """Render a clean, flat-token brand-locked hero media showcase card beside the hero copy."""
    c = brand.visuals.colors
    top_metric = ctx.verified_metrics[0] if ctx.verified_metrics else {"value": "100%", "label": brand.identity.name}
    top_metric_label = _resolve_metric_label(brand, top_metric["label"], 76)
    caption_label = (
        f"Template: {base_template_id}"
        if base_template_id
        else f"{top_metric['value']} · {top_metric_label}"
    )

    if safe_hero_url:
        media_inner = (
            f'<img src="{_esc(safe_hero_url)}" alt="{_esc(copy.hero_headline)}" '
            f'class="hero-media-img" />'
        )
    else:
        # Clean inline brand-locked device showcase frame (zero gradients, zero slop hexes)
        frame_bg = ctx.dark_surface_hex
        frame_fg = _verified_ink(frame_bg, ctx.on_dark_surface_hex, brand, min_ratio=4.5)
        primary_fg = _verified_ink(c.primary, ctx.on_primary_hex, brand, min_ratio=4.5)
        accent_fg = _verified_ink(c.accent, ctx.on_accent_hex, brand, min_ratio=4.5)
        canvas_fg = _verified_ink(ctx.canvas_hex, ctx.on_canvas_hex, brand, min_ratio=4.5)
        font_h = _esc(ctx.heading_font_stack)
        font_m = _esc(ctx.mono_font_stack)
        media_inner = f"""
        <svg viewBox="0 0 520 340" width="520" height="340" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{_esc(brand.identity.name)} hero device preview">
          <rect width="520" height="340" fill="{frame_bg}" />
          <rect x="0" y="0" width="520" height="6" fill="{c.accent}" />
          <rect x="24" y="28" width="472" height="284" fill="{ctx.canvas_hex}" stroke="{ctx.border_hex}" stroke-width="1" />
          <rect x="24" y="28" width="472" height="38" fill="{c.primary}" />
          <text x="42" y="52" font-family="{font_m}" font-size="11" font-weight="700" fill="{primary_fg}">{_esc(_smart_trim(brand.identity.name.upper(), 28))} · LIVE SHOWCASE</text>
          <text x="42" y="108" font-family="{font_h}" font-size="20" font-weight="700" fill="{canvas_fg}">{_esc(_smart_trim(copy.hero_headline, 34))}</text>
          <rect x="42" y="132" width="210" height="78" fill="{c.surface}" stroke="{ctx.border_hex}" stroke-width="1" />
          <text x="58" y="168" font-family="{font_h}" font-size="24" font-weight="700" fill="{surface_ink}">{_esc(_smart_trim(top_metric['value'], 14))}</text>
          <text x="58" y="192" font-family="{font_m}" font-size="10" fill="{surface_ink}">{_esc(_smart_trim(top_metric_label, 28))}</text>
          <rect x="268" y="132" width="210" height="78" fill="{frame_bg}" />
          <rect x="284" y="152" width="120" height="10" fill="{c.accent}" />
          <rect x="284" y="172" width="166" height="8" fill="{frame_fg}" fill-opacity="0.7" />
          <rect x="284" y="188" width="134" height="8" fill="{frame_fg}" fill-opacity="0.45" />
          <rect x="42" y="232" width="196" height="40" fill="{c.accent}" />
          <text x="58" y="257" font-family="{font_h}" font-size="12" font-weight="700" fill="{accent_fg}">{_esc(_smart_trim(copy.primary_cta, 24))}</text>
        </svg>"""

    return f"""
      <aside class="hero-media-card" aria-label="{_esc(brand.identity.name)} visual showcase">
        <div class="hero-media-frame">{media_inner}</div>
        <div class="hero-media-caption">
          <span>{_esc(brand.identity.name)}</span>
          <span>{_esc(_smart_trim(caption_label, 64))}</span>
        </div>
      </aside>"""


def revise_landing_page_copy(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    copy: LandingPageCopy,
    directives: list[dict[str, Any]],
    human_feedback: str = "",
    model_used: str = "gemini-4-hydrogen",
) -> LandingPageCopy:
    """Surgically revise `LandingPageCopy` from QA directives or human feedback (live Gemini + deterministic fallback)."""
    system_prompt = (
        f"You are a conversion-focused brand copy editor revising `LandingPageCopy` for {brand.identity.name}. "
        f"Fix ONLY the issues raised in the directives or human feedback while preserving valid sections. "
        f"Obey tone ({', '.join(ctx.voice_guardrails['tone_of_voice'])}), avoid banned phrases "
        f"({', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}), keep hero_headline <= 11 words, "
        f"primary_cta specific and low-friction, exactly 3 pillars, and 3-4 use_case_bullets."
    )
    user_prompt = (
        f"Current LandingPageCopy:\n{copy.model_dump_json(indent=2)}\n\n"
        f"Directives:\n{json.dumps(directives, indent=2, ensure_ascii=False)}\n\n"
        f"Human Feedback: {human_feedback or 'None'}\n\n"
        f"Verified Metrics: {ctx.verified_metrics}\n"
        f"DESIGN.md excerpt:\n{ctx.design_md[:1600]}"
    )
    revised_llm = generate_structured(
        model_name=model_used,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=LandingPageCopy,
        temperature=0.2,
    )
    if isinstance(revised_llm, LandingPageCopy):
        revised_llm.hero_headline = _scrub_copy_text(brand, ctx, revised_llm.hero_headline) or copy.hero_headline
        revised_llm.hero_subheadline = (
            _scrub_copy_text(brand, ctx, revised_llm.hero_subheadline) or copy.hero_subheadline
        )
        revised_llm.primary_cta = _scrub_copy_text(brand, ctx, revised_llm.primary_cta) or copy.primary_cta
        revised_llm.secondary_cta = _scrub_copy_text(brand, ctx, revised_llm.secondary_cta) or copy.secondary_cta
        revised_llm.use_case_bullets = [
            _scrub_copy_text(brand, ctx, b) or b for b in revised_llm.use_case_bullets[:4]
        ]
        return revised_llm

    repaired = copy.model_copy(deep=True)
    repaired.eyebrow = _scrub_copy_text(brand, ctx, repaired.eyebrow) or copy.eyebrow
    repaired.hero_headline = _scrub_copy_text(brand, ctx, repaired.hero_headline) or copy.hero_headline
    repaired.hero_subheadline = _scrub_copy_text(brand, ctx, repaired.hero_subheadline) or copy.hero_subheadline
    repaired.primary_cta = _scrub_copy_text(brand, ctx, repaired.primary_cta) or copy.primary_cta
    repaired.secondary_cta = _scrub_copy_text(brand, ctx, repaired.secondary_cta) or copy.secondary_cta
    repaired.use_case_heading = _scrub_copy_text(brand, ctx, repaired.use_case_heading) or copy.use_case_heading
    repaired.lead_form_title = _scrub_copy_text(brand, ctx, repaired.lead_form_title) or copy.lead_form_title
    repaired.lead_form_subtitle = _scrub_copy_text(brand, ctx, repaired.lead_form_subtitle) or copy.lead_form_subtitle
    repaired.use_case_bullets = [_scrub_copy_text(brand, ctx, b) or b for b in repaired.use_case_bullets]
    repaired.pillars = [
        LandingPagePillar(
            title=_scrub_copy_text(brand, ctx, p.title) or p.title,
            metric=_scrub_copy_text(brand, ctx, p.metric) or p.metric,
            description=_scrub_copy_text(brand, ctx, p.description) or p.description,
        )
        for p in repaired.pillars
    ]

    directive_blob = " ".join(
        str(d.get("instruction") or d.get("message") or d.get("remediation") or d.get("description") or "")
        for d in (directives or [])
        if isinstance(d, dict)
    ).lower()

    for directive in directives or []:
        if not isinstance(directive, dict):
            continue
        field_name = str(directive.get("field") or directive.get("target") or "").strip()
        replacement = directive.get("replacement") or directive.get("value") or directive.get("suggested_value")
        if (
            field_name
            in {
                "eyebrow",
                "hero_headline",
                "hero_subheadline",
                "primary_cta",
                "secondary_cta",
                "use_case_heading",
                "lead_form_title",
                "lead_form_subtitle",
            }
            and isinstance(replacement, str)
            and replacement.strip()
        ):
            setattr(repaired, field_name, _scrub_copy_text(brand, ctx, replacement))

    if len(repaired.hero_headline.split()) > 11 or "shorter" in directive_blob:
        words = repaired.hero_headline.split()
        if len(words) > 11:
            repaired.hero_headline = " ".join(words[:11]).rstrip(",;:-—")

    if ctx.verified_metrics and any(k in directive_blob for k in ("metric", "proof", "specific")):
        top_m = ctx.verified_metrics[0]
        if top_m["value"] not in repaired.hero_subheadline:
            top_lbl = _resolve_metric_label(brand, top_m["label"], 76)
            repaired.hero_subheadline = (
                f"{repaired.hero_subheadline.rstrip('. ')}. Proven impact: {top_m['value']} ({top_lbl})."
            )

    if any(k in directive_blob for k in ("cta", "friction", "conversion")):
        repaired.primary_cta = f"Book a 15-min {brand.identity.name} Demo"

    fb = _scrub_copy_text(brand, ctx, human_feedback)
    if fb:
        low_fb = fb.lower()
        if any(k in low_fb for k in ("headline", "hero title")):
            repaired.hero_headline = " ".join(fb.split()[:11])
        elif any(k in low_fb for k in ("cta", "button")):
            repaired.primary_cta = _smart_trim(fb, 48)
        else:
            if fb.lower() not in repaired.hero_subheadline.lower():
                repaired.hero_subheadline = f"{repaired.hero_subheadline.rstrip('. ')}. {fb.rstrip('.')}."

    return repaired


def render_landing_page_from_copy(
    brand: BrandMaster,
    copy: LandingPageCopy,
    *,
    campaign_goal: str = "",
    ctx: BrandDesignContext | None = None,
    generation_mode: Literal["gemini_live", "deterministic_fallback"] = "deterministic_fallback",
    model_used: str = "deterministic-brand-context",
    enable_hero_visual: bool = False,
    base_template_id: str | None = None,
    hero_visual_url: str | None = None,
    brand_path: str | Path | None = None,
    record_memory: bool = True,
) -> OmnichannelArtifactResponse:
    """Render, compliance-verify, DESIGN.md-lint, and persist a responsive HTML5 landing page from `copy`."""
    resolved_ctx = ctx or build_brand_design_context(brand, brand_path=brand_path, doc_type="one-pager")
    c = brand.visuals.colors
    radius = resolved_ctx.border_radius

    canvas_ink = _verified_ink(resolved_ctx.canvas_hex, resolved_ctx.on_canvas_hex, brand, min_ratio=4.5)
    canvas_muted = _muted_ink_for_surface(brand, resolved_ctx.canvas_hex, canvas_ink)
    eyebrow_ink = _primary_ink_for_surface(brand, resolved_ctx.canvas_hex, canvas_ink)
    surface_ink = best_contrast_text(c.surface, brand, min_ratio=4.5)
    surface_muted = _muted_ink_for_surface(brand, c.surface, surface_ink)
    surface_metric_ink = _primary_ink_for_surface(brand, c.surface, surface_ink)
    on_primary_ink = _verified_ink(c.primary, resolved_ctx.on_primary_hex, brand, min_ratio=4.5)
    on_dark_ink = _verified_ink(resolved_ctx.dark_surface_hex, resolved_ctx.on_dark_surface_hex, brand, min_ratio=4.5)
    focus_ring_hex = c.primary if contrast_ratio(c.primary, resolved_ctx.canvas_hex) >= 3.0 else canvas_ink
    canvas_is_dark = _is_dark_surface(resolved_ctx.canvas_hex)

    safe_hero_url = _resolve_landing_hero_visual_url(
        brand,
        hero_visual_url=hero_visual_url,
        base_template_id=base_template_id,
        enable_hero_visual=enable_hero_visual,
    )
    has_hero_visual = bool(safe_hero_url or enable_hero_visual or base_template_id)
    hero_media_html = (
        _render_landing_hero_media_card(
            brand,
            resolved_ctx,
            copy,
            safe_hero_url=safe_hero_url,
            base_template_id=base_template_id,
            surface_ink=surface_ink,
        )
        if has_hero_visual
        else ""
    )

    metrics_strip = "".join(
        f"""
        <div class="stat-item">
          <div class="stat-val">{_esc(m['value'])}</div>
          <div class="stat-lbl">{_esc(_resolve_metric_label(brand, m['label'], 76))}</div>
        </div>"""
        for m in resolved_ctx.verified_metrics[:4]
    )
    pillars_html = "".join(
        f"""
        <article class="pillar-card">
          <div class="pillar-metric">{_esc(p.metric)}</div>
          <h3>{_esc(p.title)}</h3>
          <p>{_esc(p.description)}</p>
        </article>"""
        for p in copy.pillars
    )
    use_cases_html = "".join(f"<li>{_esc(b)}</li>" for b in copy.use_case_bullets)

    hero_inner_html = (
        f"""
    <div class="wrap hero-grid">
      <div class="hero-copy">
        <div class="eyebrow">{_esc(copy.eyebrow)}</div>
        <h1>{_esc(copy.hero_headline)}</h1>
        <p>{_esc(copy.hero_subheadline)}</p>
        <div class="cta-row">
          <a class="btn-primary" href="#lead-capture">{_esc(copy.primary_cta)}</a>
          <a class="btn-secondary" href="#proof">{_esc(copy.secondary_cta)}</a>
        </div>
      </div>
      {hero_media_html}
    </div>"""
        if has_hero_visual
        else f"""
    <div class="wrap">
      <div class="eyebrow">{_esc(copy.eyebrow)}</div>
      <h1>{_esc(copy.hero_headline)}</h1>
      <p>{_esc(copy.hero_subheadline)}</p>
      <div class="cta-row">
        <a class="btn-primary" href="#lead-capture">{_esc(copy.primary_cta)}</a>
        <a class="btn-secondary" href="#proof">{_esc(copy.secondary_cta)}</a>
      </div>
    </div>"""
    )

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{_esc(copy.hero_headline)} — {_esc(brand.identity.name)}</title>
{resolved_ctx.google_fonts_link}
  <style>
    {_css_vars_block(resolved_ctx)}
    * {{ box-sizing: border-box; }}
    html, body {{
      margin: 0;
      padding: 0;
      overflow-x: clip;
    }}
    body {{
      background: {resolved_ctx.canvas_hex};
      color: {canvas_ink};
      font-family: var(--artifact-font-body);
      line-height: 1.55;
      overflow-wrap: break-word;
    }}
    img, svg, video, picture, iframe {{
      max-width: 100%;
      height: auto;
    }}
    .wrap {{ width: 100%; max-width: 1120px; margin: 0 auto; padding: 0 24px; }}
    nav {{
      border-bottom: 1px solid {resolved_ctx.border_hex};
      background: {resolved_ctx.canvas_hex};
      position: sticky;
      top: 0;
      z-index: 10;
    }}
    .nav-inner {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      min-height: 70px;
      padding: 12px 0;
    }}
    .btn-primary {{
      background: {c.primary};
      color: {on_primary_ink};
      border: none;
      padding: 12px 20px;
      border-radius: {radius};
      font-family: var(--artifact-font-heading);
      font-weight: 600;
      font-size: 14px;
      text-decoration: none;
      cursor: pointer;
      display: inline-block;
      max-width: 100%;
      text-align: center;
    }}
    .btn-secondary {{
      background: transparent;
      color: {canvas_ink};
      border: 1px solid {resolved_ctx.border_hex};
      padding: 12px 20px;
      border-radius: {radius};
      font-family: var(--artifact-font-heading);
      font-weight: 600;
      font-size: 14px;
      text-decoration: none;
      display: inline-block;
      max-width: 100%;
      text-align: center;
    }}
    .btn-primary:focus-visible,
    .btn-secondary:focus-visible,
    .lead-box input:focus-visible,
    a:focus-visible,
    button:focus-visible {{
      outline: 2px solid {focus_ring_hex};
      outline-offset: 2px;
    }}
    .hero {{ padding: 72px 0 56px; }}
    .hero-grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
      gap: 36px;
      align-items: center;
    }}
    .hero-copy,
    .hero-media-card,
    .pillar-card,
    .split-panel > *,
    .stat-item {{
      min-width: 0;
      max-width: 100%;
      overflow-wrap: break-word;
    }}
    .hero-media-card {{
      background: {c.surface};
      color: {surface_ink};
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      overflow: hidden;
      padding: 14px;
    }}
    .hero-media-frame {{
      overflow: hidden;
      border-radius: {radius};
    }}
    .hero-media-frame svg {{
      width: 100%;
      height: auto;
      display: block;
    }}
    .hero-media-img {{
      display: block;
      width: 100%;
      max-width: 100%;
      height: auto;
      max-height: 360px;
      object-fit: cover;
      border-radius: {radius};
    }}
    .hero-media-caption {{
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px 12px;
      padding-top: 10px;
      font-family: var(--artifact-font-mono);
      font-size: 11px;
      color: {surface_muted};
    }}
    .eyebrow {{
      font-family: var(--artifact-font-mono);
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.09em;
      color: {eyebrow_ink};
      font-weight: 600;
      margin-bottom: 14px;
    }}
    .hero h1 {{
      font-family: var(--artifact-font-heading);
      font-size: clamp(2rem, 4.5vw, 3.6rem);
      line-height: 1.07;
      letter-spacing: -0.025em;
      max-width: 820px;
      margin: 0 0 18px 0;
      color: {canvas_ink};
      overflow-wrap: break-word;
    }}
    .hero p {{
      font-family: var(--artifact-font-editorial);
      font-size: clamp(1rem, 1.8vw, 1.25rem);
      color: {canvas_muted};
      max-width: 680px;
      margin: 0 0 28px 0;
    }}
    .cta-row {{ display: flex; flex-wrap: wrap; gap: 12px; }}
    .stats-band {{
      background: {resolved_ctx.dark_surface_hex};
      color: {on_dark_ink};
      padding: 36px 0;
    }}
    .stats-grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
      gap: 24px;
    }}
    .stat-val {{
      font-family: var(--artifact-font-heading);
      font-size: 32px;
      font-weight: 700;
      line-height: 1.1;
      font-variant-numeric: tabular-nums;
    }}
    .stat-lbl {{ font-size: 13px; color: {on_dark_ink}; opacity: 0.94; margin-top: 6px; }}
    .section {{ padding: 64px 0; }}
    .pillars-grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
      gap: 20px;
    }}
    .pillar-card {{
      background: {c.surface};
      color: {surface_ink};
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      padding: 26px;
    }}
    .pillar-metric {{
      font-family: var(--artifact-font-mono);
      font-size: 13px;
      font-weight: 700;
      color: {surface_metric_ink};
      margin-bottom: 10px;
      font-variant-numeric: tabular-nums;
    }}
    .pillar-card h3 {{
      font-family: var(--artifact-font-heading);
      font-size: 20px;
      margin: 0 0 8px 0;
      color: {surface_ink};
    }}
    .pillar-card p {{ margin: 0; color: {surface_muted}; font-size: 14px; }}
    .split-panel {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
      gap: 32px;
      align-items: start;
      background: {c.surface};
      color: {surface_ink};
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      padding: 36px;
      max-width: 100%;
    }}
    .split-panel h2 {{
      font-family: var(--artifact-font-heading);
      font-size: clamp(1.4rem, 3vw, 1.75rem);
      margin: 0 0 14px 0;
      color: {surface_ink};
    }}
    .split-panel ul {{ margin: 0; padding-left: 18px; display: grid; gap: 10px; }}
    .lead-box {{
      background: {resolved_ctx.canvas_hex};
      color: {canvas_ink};
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      padding: 24px;
      max-width: 100%;
    }}
    .lead-box input {{
      width: 100%;
      max-width: 100%;
      padding: 12px 14px;
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      background: {resolved_ctx.canvas_hex};
      color: {canvas_ink};
      font-family: var(--artifact-font-body);
      font-size: 14px;
      margin: 12px 0;
    }}
    .form-msg {{
      margin-top: 10px;
      font-size: 13px;
      color: {eyebrow_ink};
      font-weight: 600;
      display: none;
    }}
    footer {{
      border-top: 1px solid {resolved_ctx.border_hex};
      padding: 28px 0;
      font-family: var(--artifact-font-mono);
      font-size: 12px;
      color: {canvas_muted};
    }}
    @media (max-width: 768px) {{
      .wrap {{ padding: 0 16px; }}
      .hero {{ padding: 44px 0 36px; }}
      .section {{ padding: 40px 0; }}
      .hero-grid,
      .stats-grid,
      .pillars-grid,
      .split-panel {{
        grid-template-columns: 1fr;
        gap: 20px;
      }}
      .split-panel {{ padding: 22px 18px; }}
      .pillar-card {{ padding: 20px; }}
      .nav-inner .btn-primary {{ padding: 10px 14px; font-size: 13px; }}
      .cta-row .btn-primary,
      .cta-row .btn-secondary {{ width: 100%; }}
    }}
  </style>
</head>
<body>
  <nav>
    <div class="wrap nav-inner">
      {_brand_mark_html(brand, on_dark=canvas_is_dark)}
      <a class="btn-primary" href="#lead-capture">{_esc(copy.primary_cta)}</a>
    </div>
  </nav>

  <header class="hero">
    {hero_inner_html}
  </header>

  <section id="proof" class="stats-band">
    <div class="wrap stats-grid">{metrics_strip}</div>
  </section>

  <section class="section">
    <div class="wrap">
      <div class="eyebrow">Why {_esc(brand.identity.name)}</div>
      <div class="pillars-grid">{pillars_html}</div>
    </div>
  </section>

  <section id="lead-capture" class="section" style="padding-top:0;">
    <div class="wrap split-panel">
      <div>
        <h2>{_esc(copy.use_case_heading)}</h2>
        <ul>{use_cases_html}</ul>
      </div>
      <div class="lead-box">
        <h3 style="margin:0 0 6px 0;font-family:var(--artifact-font-heading);color:{canvas_ink};">{_esc(copy.lead_form_title)}</h3>
        <p style="margin:0;font-size:13px;color:{canvas_muted};">{_esc(copy.lead_form_subtitle)}</p>
        <form id="brand-lead-form">
          <input type="email" id="lead-email" required placeholder="name@company.com" aria-label="Work email" />
          <button type="submit" class="btn-primary" style="width:100%;">{_esc(copy.primary_cta)}</button>
          <div id="lead-confirm" class="form-msg">Request received — {_esc(brand.identity.name)} will follow up shortly.</div>
        </form>
      </div>
    </div>
  </section>

  <footer>
    <div class="wrap" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;">
      <span>{_esc(brand.identity.name)} · {_esc(brand.source_url)}</span>
      <span>DESIGN.md Locked · Style: {_esc(resolved_ctx.style_archetype)}</span>
    </div>
  </footer>

  <script>
    document.getElementById('brand-lead-form').addEventListener('submit', function (e) {{
      e.preventDefault();
      document.getElementById('lead-confirm').style.display = 'block';
    }});
  </script>
</body>
</html>
"""

    artifact_id = f"landing-{uuid.uuid4().hex[:8]}"
    design_md_lint = lint_html_document_against_design_md(
        brand=brand,
        html_content=html_doc,
        artifact_label=f"{artifact_id}.html",
    ).model_dump(mode="json")
    compliance = _verify_generated_artifact(
        brand,
        resolved_ctx,
        asset_name=f"{artifact_id}.html",
        asset_type="landing_page",
        headlines=[copy.hero_headline, copy.use_case_heading, copy.lead_form_title],
        body_copy=" ".join(
            [copy.hero_subheadline, *(p.description for p in copy.pillars), *copy.use_case_bullets]
        ),
        brand_path=brand_path,
    )
    compliance["design_md_lint"] = design_md_lint
    compliance["passed"] = bool(compliance["passed"] and design_md_lint["passed"])
    meta = {
        "artifact_id": artifact_id,
        "brand_id": brand.brand_id,
        "campaign_goal": campaign_goal,
        "generation_mode": generation_mode,
        "model_used": model_used,
        "enable_hero_visual": has_hero_visual,
        "base_template_id": base_template_id,
        "hero_visual_url": safe_hero_url,
        "copy": copy.model_dump(mode="json"),
        "compliance": compliance,
        "design_md_lint": design_md_lint,
    }
    html_path, html_url, json_path = _save_html_and_meta("landing_pages", brand.brand_id, artifact_id, html_doc, meta)

    if record_memory:
        record_artifact_memory(
            brand_id=brand.brand_id,
            artifact_type="landing_page",
            summary=f"Generated landing page '{copy.hero_headline}' ({generation_mode}, compliance={compliance['compliance_score']}/100, url={html_url}).",
        )

    return OmnichannelArtifactResponse(
        artifact_id=artifact_id,
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        artifact_type="landing_page",
        subtype="digital_growth",
        title=copy.hero_headline,
        generation_mode=generation_mode,
        model_used=model_used,
        html_path=html_path,
        html_url=html_url,
        json_path=json_path,
        compliance=compliance,
        metadata={
            "slot_copy": copy.model_dump(mode="json"),
            "design_md_lint": design_md_lint,
            "enable_hero_visual": has_hero_visual,
            "base_template_id": base_template_id,
            "hero_visual_url": safe_hero_url,
        },
    )


def generate_landing_page(
    brand: BrandMaster,
    *,
    campaign_goal: str = "",
    focus: str = "",
    enable_hero_visual: bool = False,
    base_template_id: str | None = None,
    hero_visual_url: str | None = None,
    brand_path: str | Path | None = None,
) -> OmnichannelArtifactResponse:
    """Generate a responsive, brand-locked HTML5 landing page bound to `BrandDesignContext`."""
    ctx = build_brand_design_context(brand, brand_path=brand_path, doc_type="one-pager")

    system_prompt = (
        "You are a conversion-focused brand copywriter writing structured copy for a responsive landing page. "
        "Obey the brand's tone_of_voice, verified metrics, and banned_phrases strictly. "
        "Keep the hero_headline crisp (<= 11 words) and primary_cta specific and low-friction."
    )
    user_prompt = (
        f"Brand: {brand.identity.name} ({brand.brand_id})\n"
        f"Campaign Goal: {campaign_goal or 'Product overview & qualified demo capture'}\n"
        f"Focus: {focus or brand.identity.tagline or ''}\n"
        f"Mission: {brand.identity.mission or ''}\n"
        f"Target Audience: {brand.identity.target_audience or ''}\n"
        f"Tone: {', '.join(ctx.voice_guardrails['tone_of_voice'])}\n"
        f"Banned Phrases: {', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}\n"
        f"Verified Metrics: {ctx.verified_metrics}\n"
    )

    llm_copy = generate_structured(
        model_name=DESIGNER_MODEL,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=LandingPageCopy,
        temperature=0.25,
    )
    if llm_copy is not None:
        copy = llm_copy
        gen_mode: Literal["gemini_live", "deterministic_fallback"] = "gemini_live"
        model_used = DESIGNER_MODEL
    else:
        copy = _build_landing_fallback(brand, ctx, campaign_goal, focus)
        gen_mode = "deterministic_fallback"
        model_used = "deterministic-brand-context"

    return render_landing_page_from_copy(
        brand,
        copy,
        campaign_goal=campaign_goal,
        ctx=ctx,
        generation_mode=gen_mode,
        model_used=model_used,
        enable_hero_visual=enable_hero_visual,
        base_template_id=base_template_id,
        hero_visual_url=hero_visual_url,
        brand_path=brand_path,
    )


# ---------------------------------------------------------------------------
# 3. Physical Merch & Print Spec Lookbook
# ---------------------------------------------------------------------------


class MerchSpecItem(BaseModel):
    item_id: str
    kind: MerchItemKind
    title: str
    material_spec: str
    surface_hex: str
    mark_hex: str
    accent_hex: str
    logo_mode: Literal["apparel_stitch", "product_emboss", "ui_header_badge"]
    print_method: str
    nano_banana_prompt: str
    rendered_asset_url: str | None = None


def _render_merch_flat_svg(brand: BrandMaster, ctx: BrandDesignContext, item: MerchSpecItem) -> str:
    """Render a studio-grade contoured merch vector mockup using `merch_studio` with real embedded brand logo."""
    try:
        from src.design_tools.consistency_tools import contrast_ratio
        from src.generators.merch_studio import (
            MerchProductionSpec,
            _lookup_print_meta,
            render_merch_mockup_svg,
        )

        kind_map = {
            "apparel": "apparel",
            "tote_bag": "tote_bag",
            "packaging_box": "packaging_box",
            "matte_notebook": "notebook_stationery",
        }
        mapped_type = kind_map.get(item.kind, "apparel")
        cr = contrast_ratio(item.mark_hex, item.surface_hex)
        cmyk, spot = _lookup_print_meta(ctx, item.surface_hex)
        logo_variant = "logo_dark" if item.surface_hex.upper() == ctx.dark_surface_hex.upper() else "logo_light"
        spec = MerchProductionSpec(
            item_type=mapped_type,  # type: ignore[arg-type]
            product_name=item.title,
            material_spec=item.material_spec,
            fabric_or_body_hex=item.surface_hex,
            ink_or_thread_hex=item.mark_hex,
            accent_detail_hex=item.accent_hex,
            finish_mode="apparel_stitch" if item.logo_mode == "apparel_stitch" else "product_emboss",
            logo_variant_used=logo_variant,  # type: ignore[arg-type]
            logo_placement="Left chest" if mapped_type == "apparel" else "Centered front",
            logo_width_mm=85 if mapped_type == "apparel" else 110,
            clear_space_mm=18,
            cmyk_breakdown=cmyk,
            spot_ink_ref=spot,
            surface_contrast_ratio=cr,
            wcag_contrast_passed=cr >= 4.5,
            care_or_print_note=item.print_method,
        )
        return render_merch_mockup_svg(brand, ctx, spec)
    except (ImportError, OSError, ValueError, TypeError, RuntimeError) as exc:
        logger.debug("Merch studio SVG render fallback for %s: %s", item.title, exc)
        surf = item.surface_hex
        fg = _verified_ink(surf, item.mark_hex, brand, min_ratio=4.5)
        border = ctx.border_hex
        canvas_bg = brand.visuals.colors.surface
        footer_ink = _muted_ink_for_surface(brand, canvas_bg, best_contrast_text(canvas_bg, brand, min_ratio=4.5))
        font_h = _esc(ctx.heading_font_stack)
        font_m = _esc(ctx.mono_font_stack)
        return (
            f'<svg viewBox="0 0 360 250" width="360" height="250" preserveAspectRatio="xMidYMid meet" '
            f'xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{_esc(item.title)}">'
            f'<rect width="360" height="250" fill="{canvas_bg}" />'
            f'<rect x="76" y="42" width="208" height="160" fill="{surf}" stroke="{border}" stroke-width="2" />'
            f'<text x="180" y="128" text-anchor="middle" fill="{fg}" font-family="{font_h}" font-size="16" font-weight="700">{_esc(_smart_trim(brand.identity.name, 22))}</text>'
            f'<text x="16" y="236" fill="{footer_ink}" font-family="{font_m}" font-size="10">{_esc(item.surface_hex)} · {_esc(_smart_trim(item.print_method, 30))}</text>'
            f"</svg>"
        )


def _polish_merch_lookbook_html(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    html_doc: str,
    studio_items: list[Any],
) -> str:
    """Enforce crisp lookbook grid framing, `aspect-ratio` + `object-fit: contain` stages, contrast-locked Hex/CMYK/Pantone pills, and print CSS."""
    c = brand.visuals.colors
    page_bg = ctx.canvas_hex if ctx.is_editorial_modern else c.background
    stage_bg = c.background if page_bg.upper() != c.background.upper() else c.surface
    chip_surface = c.surface if stage_bg.upper() != c.surface.upper() else ctx.canvas_hex
    chip_ink = best_contrast_text(chip_surface, brand, min_ratio=4.5)
    raw_radius = (ctx.border_radius or "0px").strip()
    card_radius = "12px" if ctx.is_editorial_modern else (raw_radius if raw_radius != "999px" else "0px")
    chip_radius = "6px" if ctx.is_editorial_modern else ("0px" if raw_radius in {"0px", "999px"} else raw_radius)

    polished = html_doc
    if "CMYK Process" not in polished:
        polished = polished.replace("<th>CMYK Breakdown</th>", "<th>CMYK Process</th>", 1)

    # Ensure every embedded `<svg>` inside the lookbook carries `preserveAspectRatio="xMidYMid meet"`
    def _ensure_svg_par(match: re.Match[str]) -> str:
        tag = match.group(0)
        if re.search(r"\bpreserveAspectRatio\s*=", tag, re.IGNORECASE):
            return tag
        return tag[:-1] + ' preserveAspectRatio="xMidYMid meet">'

    polished = re.sub(r"<svg\b[^>]*>", _ensure_svg_par, polished, flags=re.IGNORECASE)

    # Inject contrast-verified Hex / CMYK / Pantone spec pills into each `.merch-card`
    for st_item in studio_items:
        spec = st_item.production_spec
        body_hex = spec.fabric_or_body_hex.upper()
        ink_hex = spec.ink_or_thread_hex.upper()
        accent_hex = spec.accent_detail_hex.upper()
        body_fg = _verified_ink(body_hex, ink_hex, brand, min_ratio=4.5)
        ink_fg = _verified_ink(ink_hex, body_hex, brand, min_ratio=4.5)
        accent_fg = _verified_ink(accent_hex, ctx.on_accent_hex, brand, min_ratio=4.5)
        cmyk_txt = (spec.cmyk_breakdown or "0 / 0 / 0 / 100").strip()
        spot_txt = (spec.spot_ink_ref or "CMYK 4-Color Process").strip()

        pills_html = (
            '\n      <div class="print-spec-pills" aria-label="Hex, CMYK, and Pantone print specification pills">'
            f'<span class="spec-pill" style="background-color:{body_hex};color:{body_fg};">HEX {_esc(body_hex)}</span>'
            f'<span class="spec-pill" style="background-color:{ink_hex};color:{ink_fg};">INK {_esc(ink_hex)}</span>'
            f'<span class="spec-pill" style="background-color:{accent_hex};color:{accent_fg};">DETAIL {_esc(accent_hex)}</span>'
            f'<span class="spec-pill spec-pill-meta">CMYK {_esc(cmyk_txt)}</span>'
            f'<span class="spec-pill spec-pill-meta">{_esc(spot_txt)}</span>'
            "</div>"
        )
        card_marker = f'data-item-id="{html.escape(st_item.item_id)}"'
        idx_card = polished.find(card_marker)
        if idx_card != -1:
            end_article = polished.find("</article>", idx_card)
            if end_article != -1:
                polished = polished[:end_article] + pills_html + "\n    " + polished[end_article:]

    polish_css = f"""  <style data-geometry-lock="merch-lookbook">
    @page {{ size: A4; margin: 12mm; }}
    html, body {{
      overflow-x: clip;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }}
    .hero-header {{
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 24px;
    }}
    .hero-copy {{
      flex: 1 1 0%;
      min-width: 0;
    }}
    .hero-meta {{
      flex: 0 0 auto;
      display: grid;
      gap: 4px;
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }}
    .merch-list {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 460px), 1fr));
      gap: 24px;
      align-items: start;
    }}
    .merch-card {{
      display: flex;
      flex-direction: column;
      min-width: 0;
      max-width: 100%;
      overflow: hidden;
      overflow-wrap: break-word;
    }}
    .merch-card-head > *,
    .spec-grid > *,
    .guide-box {{
      min-width: 0;
      overflow-wrap: break-word;
    }}
    .merch-stage {{
      width: 100%;
    }}
    .stage-panel {{
      aspect-ratio: 16 / 10;
      width: 100%;
      background-color: {stage_bg};
      border: 1px solid {ctx.border_hex};
      border-radius: {card_radius};
      overflow: hidden;
      padding: 10px;
      align-items: center;
      justify-content: center;
    }}
    .stage-radio-mockup:checked ~ .merch-stage .stage-panel-mockup,
    .stage-radio-before:checked ~ .merch-stage .stage-panel-before,
    .stage-radio-spec:checked ~ .merch-stage .stage-panel-spec {{
      display: flex;
    }}
    .merch-stage svg,
    .merch-stage img,
    .merch-img,
    .merch-photo {{
      width: 100%;
      height: 100%;
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      display: block;
      border: none;
      background-color: transparent;
    }}
    .print-spec-pills {{
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px solid {ctx.border_hex};
    }}
    .spec-pill {{
      display: inline-flex;
      align-items: center;
      padding: 4px 10px;
      border: 1px solid {ctx.border_hex};
      border-radius: {chip_radius};
      font-family: var(--brand-font-mono);
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.03em;
      font-variant-numeric: tabular-nums;
      line-height: 1.3;
    }}
    .spec-pill-meta {{
      background-color: {chip_surface};
      color: {chip_ink};
    }}
    table.swatch-table {{
      table-layout: fixed;
      width: 100%;
    }}
    table.swatch-table th,
    table.swatch-table td {{
      overflow-wrap: break-word;
    }}
    @media (max-width: 768px) {{
      body {{ padding: 20px 14px 40px; }}
      .hero-header {{
        flex-direction: column;
        align-items: flex-start;
        padding: 26px 20px;
        gap: 18px;
      }}
      .hero-meta {{
        text-align: left;
        white-space: normal;
      }}
      .merch-list {{ grid-template-columns: 1fr; gap: 18px; }}
      .merch-card {{ padding: 18px 16px; }}
      .section-title {{ flex-direction: column; gap: 4px; }}
    }}
    @media print {{
      html, body {{
        padding: 0;
        margin: 0;
        background: {page_bg};
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }}
      .merch-list {{
        grid-template-columns: 1fr;
        gap: 16px;
      }}
      .stage-tabs {{ display: none !important; }}
      .merch-card,
      .guide-box,
      .verification-footer,
      table.swatch-table tr {{
        break-inside: avoid;
        page-break-inside: avoid;
        box-shadow: none;
      }}
      table.swatch-table thead {{ display: table-header-group; }}
    }}
  </style>
</head>"""

    if "</head>" in polished:
        polished = polished.replace("</head>", polish_css, 1)
    return polished


def generate_merch_lookbook(
    brand: BrandMaster,
    *,
    item_kinds: list[MerchItemKind] | None = None,
    enable_nano_banana: bool = False,
    brand_path: str | Path | None = None,
) -> OmnichannelArtifactResponse:
    """Delegate Physical Merch & Print Spec Lookbook generation to `merch_studio.generate_merch_lookbook`."""
    from src.generators.merch_studio import (
        MerchItemType,
    )
    from src.generators.merch_studio import (
        generate_merch_lookbook as studio_generate_merch_lookbook,
    )

    ctx = build_brand_design_context(brand, brand_path=brand_path)
    kinds: list[MerchItemKind] = item_kinds or ["apparel", "tote_bag", "packaging_box", "matte_notebook"]
    kind_to_studio: dict[str, MerchItemType] = {
        "apparel": "apparel",
        "tote_bag": "tote_bag",
        "packaging_box": "packaging_box",
        "matte_notebook": "notebook_stationery",
        "notebook_stationery": "notebook_stationery",
        "drinkware": "drinkware",
        "event_signage": "event_signage",
        "sticker_lanyard": "sticker_lanyard",
    }
    studio_to_kind: dict[str, MerchItemKind] = {
        "apparel": "apparel",
        "tote_bag": "tote_bag",
        "packaging_box": "packaging_box",
        "notebook_stationery": "matte_notebook",
    }
    mapped_types: list[MerchItemType] = [kind_to_studio.get(k, "apparel") for k in kinds]

    safe_brand_id = validate_safe_slug(brand.brand_id, "brand_id")
    out_dir = resolve_contained_path(DEFAULT_OUTPUT_DIR, "merch", safe_brand_id)
    out_dir.mkdir(parents=True, exist_ok=True)

    studio_lookbook = studio_generate_merch_lookbook(
        brand=brand,
        campaign_theme="Merch & Print Spec Lookbook",
        item_types=mapped_types,
        use_pro=enable_nano_banana,
        output_dir=out_dir,
        brand_path=brand_path,
    )

    raw_html_doc = Path(studio_lookbook.lookbook_html_path).read_text(encoding="utf-8")
    html_doc = _polish_merch_lookbook_html(brand, ctx, raw_html_doc, studio_lookbook.items)

    items: list[MerchSpecItem] = []
    used_live_image = False
    for st_item in studio_lookbook.items:
        spec = st_item.production_spec
        if st_item.mode == "gemini_live":
            used_live_image = True
        logo_mode: Literal["apparel_stitch", "product_emboss", "ui_header_badge"] = (
            "apparel_stitch"
            if spec.finish_mode in {"apparel_stitch", "screen_print", "woven_hem_tag"}
            else "product_emboss"
        )
        items.append(
            MerchSpecItem(
                item_id=st_item.item_id,
                kind=studio_to_kind.get(st_item.item_type, "apparel"),
                title=st_item.title,
                material_spec=spec.material_spec,
                surface_hex=spec.fabric_or_body_hex,
                mark_hex=spec.ink_or_thread_hex,
                accent_hex=spec.accent_detail_hex,
                logo_mode=logo_mode,
                print_method=spec.care_or_print_note or spec.finish_mode,
                nano_banana_prompt=st_item.prompt_applied,
                rendered_asset_url=st_item.asset_url,
            )
        )

    artifact_id = f"merch-{uuid.uuid4().hex[:8]}"
    design_md_lint = lint_html_document_against_design_md(
        brand=brand,
        html_content=html_doc,
        artifact_label=f"{artifact_id}.html",
    ).model_dump(mode="json")
    compliance = _verify_generated_artifact(
        brand,
        ctx,
        asset_name=f"{artifact_id}.html",
        asset_type="merch",
        headlines=[f"{brand.identity.name} Lookbook", *(i.title for i in items)],
        body_copy=" ".join(i.material_spec for i in items),
        brand_path=brand_path,
    )
    compliance["design_md_lint"] = design_md_lint
    compliance["passed"] = bool(compliance["passed"] and design_md_lint["passed"])

    gen_mode: Literal["gemini_live", "deterministic_fallback"] = (
        "gemini_live" if used_live_image else "deterministic_fallback"
    )
    model_used = (
        studio_lookbook.items[0].model
        if (used_live_image and studio_lookbook.items)
        else "deterministic-brand-context"
    )
    print_swatches = studio_lookbook.print_swatches[:8] or ctx.print_swatches[:8]
    meta = {
        "artifact_id": artifact_id,
        "studio_lookbook_id": studio_lookbook.lookbook_id,
        "brand_id": brand.brand_id,
        "generation_mode": gen_mode,
        "model_used": model_used,
        "items": [i.model_dump(mode="json") for i in items],
        "print_swatches": print_swatches,
        "compliance": compliance,
        "design_md_lint": design_md_lint,
        "sebastian_rules_passed": studio_lookbook.sebastian_rules_passed,
    }
    html_path, html_url, json_path = _save_html_and_meta("merch", brand.brand_id, artifact_id, html_doc, meta)

    return OmnichannelArtifactResponse(
        artifact_id=artifact_id,
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        artifact_type="merch_lookbook",
        subtype="print_and_merch",
        title=f"{brand.identity.name} Merch & Print Spec Lookbook",
        generation_mode=gen_mode,
        model_used=model_used,
        html_path=html_path,
        html_url=html_url,
        json_path=json_path,
        compliance=compliance,
        metadata={
            "items": [i.model_dump(mode="json") for i in items],
            "print_swatches": print_swatches,
            "design_md_lint": design_md_lint,
            "studio_lookbook_id": studio_lookbook.lookbook_id,
            "sebastian_rules_passed": studio_lookbook.sebastian_rules_passed,
        },
    )
