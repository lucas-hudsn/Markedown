"""Multi-Aesthetic, Brand-Aware Business Document Engine (`src/renderers/document_templates.py`).

Implements the `business-document-templates` skill (`skills/business-document-templates/SKILL.md`)
at full parity with Markedown's flagship presentation engine (`html_deck.py`):
- Unified brand-awareness spine via `build_brand_design_context(brand, brand_path=..., doc_type=...)`
  (`DESIGN.md` + Sebastian DTCG tokens + sibling `design-systems/<doc_type>.json` + WCAG contrast + Qontext)
- Supports all 13 business document types across 6 distinct, authentic document layouts:
  1. `email-signature` — Compact 600px digital signature card (NO A4 sheet, NO invoice table)
  2. `business-letter` — Authentic DIN 5008 executive correspondence on A4 (NO pricing table)
  3. `one-pager` / `brochure` — Executive editorial 1-page brief with hero band, KPI strip & 3 pillar cards
  4. `datasheet` / `product-sheet` — Technical specification sheet with KPI strip, brand-aware vector schematic & spec matrix
  5. `delivery-note` — Dispatch / packing slip with lot metadata, packing manifest & handover sign-off grid
  6. `quality-plan` — Quality Assurance / SLA control plan with verification matrix & QA release sign-off
  7. `offer` / `invoice` / `sales-proposal` / `order-form` / `freight-quote` — Priced DIN 5008 commercial sheets
- Dual-aesthetic rendering (`editorial-modern` warm gallery paper + editorial serif vs.
  `swiss-editorial-specimen` crisp 0px architectural precision) with WCAG-safe `--brand-on-primary`
  and `--brand-on-accent` contrast guarantees, zero AI-slop gradients/999px pills, zero avoided
  onboarding colors/fonts, post-render `DESIGN.md` linting, CIEDE2000 verification, and Qontext recording.
"""

from __future__ import annotations

import base64
import html
import json
import logging
import os
import re
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlparse

from pydantic import BaseModel, Field

from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_context import (
    BrandDesignContext,
    best_contrast_text,
    build_brand_design_context,
    is_cnc_machining_brand,
    is_telli_voice_ai_brand,
    resolve_local_asset_path,
)
from src.design_tools.consistency_tools import contrast_ratio, suggest_accessible_hex
from src.design_tools.design_md import (
    MUSTERMANN_LEAK_PATTERNS,
    SLOP_DARK_HEXES,
    lint_html_document_against_design_md,
    sanitize_svg_tokens,
)
from src.design_tools.sebastian_tokens import (
    CompiledDesignTokenBundle,
    SebastianRule,
    evaluate_sebastian_rules,
)
from src.models.brand import BrandMaster

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DOCS_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "documents"

PlannedDocType = Literal[
    "offer",
    "datasheet",
    "invoice",
    "delivery-note",
    "quality-plan",
    "business-letter",
    "email-signature",
    "one-pager",
    "sales-proposal",
    "order-form",
    "product-sheet",
    "brochure",
    "freight-quote",
]

SUPPORTED_PLANNED_DOC_TYPES: tuple[PlannedDocType, ...] = (
    "offer",
    "datasheet",
    "invoice",
    "delivery-note",
    "quality-plan",
    "business-letter",
    "email-signature",
    "one-pager",
    "sales-proposal",
    "order-form",
    "product-sheet",
    "brochure",
    "freight-quote",
)

PRICED_DOC_TYPES: set[str] = {
    "offer",
    "invoice",
    "sales-proposal",
    "order-form",
    "freight-quote",
}

DOC_TYPE_LABELS: dict[str, str] = {
    "offer": "Commercial Offer",
    "sales-proposal": "Sales Proposal",
    "order-form": "Order Form",
    "freight-quote": "Freight Quote",
    "invoice": "Commercial Invoice",
    "datasheet": "Technical Datasheet",
    "product-sheet": "Product Specification Sheet",
    "delivery-note": "Delivery Note & Packing Manifest",
    "quality-plan": "Quality Assurance Control Plan",
    "business-letter": "Executive Correspondence",
    "email-signature": "Email Signature",
    "one-pager": "Executive One-Pager",
    "brochure": "Company Overview Brief",
}


def generate_structured(*args: Any, **kwargs: Any) -> Any:
    """Lazy wrapper around `src.agents.gemini_client.generate_structured`."""
    from src.agents.gemini_client import generate_structured as _gen

    return _gen(*args, **kwargs)


def _is_industrial_or_manufacturing(brand: BrandMaster) -> bool:
    if brand.onboarding and brand.onboarding.sector:
        sec_blob = (
            f"{brand.onboarding.sector.sector} {brand.onboarding.sector.family} "
            f"{brand.onboarding.sector.category}"
        ).lower()
        if any(k in sec_blob for k in ("manufactur", "machine", "industrial", "automotive", "cnc")):
            return True
    mission_blob = f"{brand.identity.name} {brand.identity.mission} {brand.identity.tagline}".lower()
    return any(
        k in mission_blob
        for k in ("cnc", "pr\u00e4zision", "prazision", "machin", "milled", "turned", "42crmo4")
    )


def _is_architecture_or_structural(brand: BrandMaster) -> bool:
    blob = f"{brand.identity.name} {brand.identity.mission} {brand.identity.tagline} {' '.join(brand.identity.keywords)}".lower()
    if brand.onboarding and brand.onboarding.sector:
        blob += f" {brand.onboarding.sector.sector} {brand.onboarding.sector.family} {brand.onboarding.sector.category}".lower()
    if brand.onboarding and brand.onboarding.summary:
        blob += f" {brand.onboarding.summary}".lower()
    return any(
        k in blob
        for k in (
            "architecture",
            "structural engineering",
            "structural calculation",
            "structural design",
            "tragwerk",
            "bridge",
            "sia 260",
            "seismic",
            "civil engineering",
        )
    )


class DocumentLineItem(BaseModel):
    """Structured table row for priced offers/invoices, datasheets, delivery notes, or quality plans."""

    pos: str
    description: str
    specification: str = ""
    quantity: str = ""
    unit_price: str = ""
    total: str = ""


class PlannedDocumentSlotData(BaseModel):
    """Validated, brand-neutral slot payload populated via tool call for any planned business document."""

    doc_type: PlannedDocType
    doc_number: str = ""
    date_label: str = "28 November 2026"
    valid_until_or_ref: str = ""
    recipient_org: str = ""
    recipient_contact: str = ""
    recipient_address: str = ""
    title: str
    lead_paragraph: str = ""
    line_items: list[DocumentLineItem] = Field(default_factory=list)
    net_total: str = ""
    amber_callout_note: str = ""
    terms_paragraph: str = ""
    footer_text: str = ""
    sender_name: str = ""
    sender_role: str = ""
    sender_email: str = ""
    sender_phone: str = ""
    sender_website: str = ""
    body_paragraphs: list[str] = Field(default_factory=list)
    salutation: str = ""
    closing_signoff: str = ""
    key_metrics: list[dict[str, str]] = Field(default_factory=list)
    spec_badges: list[str] = Field(default_factory=list)
    vat_breakdown: str = ""


class RenderedPlannedDocument(BaseModel):
    """Output artifact produced by `render_planned_document`."""

    doc_id: str
    brand_id: str
    doc_type: PlannedDocType
    title: str
    model_used: str
    skill_used: str = "business-document-templates"
    tokens_bound: dict[str, str]
    rule_check_passed: bool
    html_path: str
    html_url: str
    json_path: str
    slot_data: PlannedDocumentSlotData
    design_md_lint: dict[str, Any] = Field(default_factory=dict)
    commercial_integrity: dict[str, Any] = Field(default_factory=dict)
    sibling_design_system_used: bool = False
    style_archetype: str = "swiss-editorial-specimen"


def _esc(val: str | None) -> str:
    return html.escape(val or "")


_TRAILING_TRIM_PUNCT_DOC = " ,;:-—–/&(·|["
_DANGLING_TAIL_WORDS_DOC = frozenset(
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
        "&",
    }
)


def _smart_trim_doc(text: str | None, max_chars: int) -> str:
    """Trim document display text strictly on word boundaries without mid-word cuts or dangling connectors."""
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
        # Strip any unclosed trailing parenthetical introduced by trimming
        if out.count("(") > out.count(")"):
            out = out[: out.rfind("(")].rstrip()
        tokens = [tok for tok in out.rstrip(_TRAILING_TRIM_PUNCT_DOC).split(" ") if tok]
        while len(tokens) > 1:
            cleaned_last = tokens[-1].rstrip(_TRAILING_TRIM_PUNCT_DOC)
            if not cleaned_last or cleaned_last.lower() in _DANGLING_TAIL_WORDS_DOC:
                tokens.pop()
            else:
                tokens[-1] = cleaned_last
                break
        if tokens:
            tokens[-1] = tokens[-1].rstrip(_TRAILING_TRIM_PUNCT_DOC)
            trimmed = " ".join(tok for tok in tokens if tok).rstrip(_TRAILING_TRIM_PUNCT_DOC)
            if trimmed:
                return trimmed

    # Single leading token exceeds limit: split only on internal punctuation boundaries
    first = words[0]
    parts = [p for p in re.split(r"([-/:_·—–])", first) if p]
    seg = ""
    for part in parts:
        if len(seg) + len(part) <= limit:
            seg += part
        else:
            break
    seg = seg.rstrip(f"{_TRAILING_TRIM_PUNCT_DOC}_")
    return seg or first


def _resolve_metric_label_doc(brand: BrandMaster, raw_label: str | None, max_chars: int = 78) -> str:
    """Recover full brand KPI/proof label when upstream pre-sliced it at 64 chars, then word-trim cleanly."""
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
    return _smart_trim_doc(cleaned, max_chars)


def _compose_document_title(base: str, focus: str, brand_name: str, doc_type: str) -> str:
    """Combine document base heading with `custom_focus` cleanly, preventing double-dash or redundant prefixes."""
    base_clean = re.sub(r"\s+", " ", (base or "").strip())
    focus_clean = _smart_trim_doc(focus, 68)
    if not focus_clean:
        return base_clean

    if " — " in base_clean:
        base_prefix, base_subject = [p.strip() for p in base_clean.split(" — ", 1)]
    else:
        base_prefix, base_subject = base_clean, ""

    low_focus = focus_clean.lower()
    low_prefix = base_prefix.lower()
    low_brand = (brand_name or "").strip().lower()

    # Already carries the document prefix or datasheet title — do not prepend again
    if low_focus.startswith(low_prefix):
        return focus_clean
    if doc_type in {"datasheet", "product-sheet"} and low_focus.startswith(
        ("product datasheet", "technical datasheet", "product specification")
    ):
        return focus_clean

    # Prevent double em-dash if custom_focus itself contains an em-dash
    if " — " in focus_clean:
        if low_prefix in low_focus or (low_brand and low_focus.startswith(low_brand)):
            return focus_clean
        focus_clean = focus_clean.replace(" — ", " · ")
        low_focus = focus_clean.lower()

    # When base already had `Prefix — Default Subject`, replace Default Subject with focus cleanly
    if base_subject:
        if low_brand and low_prefix == low_brand and low_focus.startswith(low_brand):
            if doc_type in {"datasheet", "product-sheet"}:
                return f"Product Datasheet — {focus_clean}"
            return focus_clean
        if (
            doc_type in {"datasheet", "product-sheet"}
            and low_brand
            and low_prefix.startswith(low_brand)
            and low_focus.startswith(low_brand)
        ):
            return f"Technical Datasheet — {focus_clean}"
        return f"{base_prefix} — {focus_clean}"

    return f"{base_prefix} — {focus_clean}"


def _extract_logo_aspect_ratio(logo_html: str) -> float:
    """Return `width / height` ratio parsed from inline SVG `viewBox` or numeric attributes."""
    vb_m = re.search(r'viewBox=["\']\s*[-0-9.]+\s+[-0-9.]+\s+([0-9.]+)\s+([0-9.]+)\s*["\']', logo_html, re.IGNORECASE)
    if vb_m:
        try:
            w = float(vb_m.group(1))
            h = float(vb_m.group(2))
            if w > 0 and h > 0:
                return w / h
        except ValueError:
            pass
    w_m = re.search(r'\bwidth=["\']([0-9.]+)["\']', logo_html, re.IGNORECASE)
    h_m = re.search(r'\bheight=["\']([0-9.]+)["\']', logo_html, re.IGNORECASE)
    if w_m and h_m:
        try:
            w = float(w_m.group(1))
            h = float(h_m.group(1))
            if w > 0 and h > 0:
                return w / h
        except ValueError:
            pass
    return 3.5


def _build_priced_meta_rows(
    doc_type: str,
    slots: PlannedDocumentSlotData,
    sender_name: str,
) -> str:
    """Build strictly paired 2-column DIN 5008 metadata rows with accurate Reference vs. Validity labels."""
    rows: list[tuple[str, str]] = [
        ("Doc no.", slots.doc_number),
        ("Date", slots.date_label),
    ]
    ref_val = (slots.valid_until_or_ref or "").strip()
    if ref_val:
        if doc_type == "invoice" or re.search(
            r"\b(?:order|ref\.?|waybill|cim|contract|dn|asn|po-|ab-|ls-)\b",
            ref_val,
            re.IGNORECASE,
        ):
            ref_label = "Reference"
        elif re.search(r"\b(?:valid|days|weeks|months)\b", ref_val, re.IGNORECASE):
            ref_label = "Validity"
        else:
            ref_label = "Valid until"
        rows.append((ref_label, ref_val))
    if sender_name:
        rows.append(("Contact", sender_name))
    return "\n".join(
        f'      <div class="kv-row meta-row"><span class="k">{_esc(k)}</span><span class="v">{_esc(v)}</span></div>'
        for k, v in rows
        if v
    )


def _hex_to_rgb_tuple(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    try:
        return int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16)
    except (ValueError, IndexError):
        return 37, 37, 37


def _normalize_hex(hx: str) -> str:
    cleaned = hx.strip().upper()
    if len(cleaned) == 4 and cleaned.startswith("#"):
        cleaned = "#" + "".join(ch * 2 for ch in cleaned[1:])
    return cleaned


def _resolve_effective_fonts(
    brand: BrandMaster,
    ctx: BrandDesignContext,
) -> tuple[str, str, str, str]:
    """Return `(effective_heading_name, effective_body_name, safe_heading_stack, safe_body_stack)` excluding avoided fonts."""
    avoid_lower = {f.strip().lower() for f in ctx.avoid_fonts if f.strip()}
    raw_heading = brand.visuals.typography.heading_font.strip()
    raw_body = brand.visuals.typography.body_font.strip()

    eff_body = raw_body if raw_body.lower() not in avoid_lower else "Inter"
    if raw_heading.lower() in avoid_lower:
        eff_heading = eff_body
        # Prepend eff_body to safe heading stack if not already first
        h_stack = ctx.heading_font_stack or "Inter, system-ui, sans-serif"
        quoted_body = f"'{eff_body}'" if " " in eff_body else eff_body
        if eff_body.lower() not in h_stack.lower():
            h_stack = f"{quoted_body}, {h_stack}"
    else:
        eff_heading = raw_heading
        h_stack = ctx.heading_font_stack or f"'{eff_heading}', Inter, system-ui, sans-serif"

    b_stack = ctx.body_font_stack or f"'{eff_body}', Inter, system-ui, sans-serif"
    return eff_heading, eff_body, h_stack, b_stack


def _sanitize_css_value(
    value: str,
    brand: BrandMaster,
    ctx: BrandDesignContext,
    eff_heading: str,
) -> str:
    """Strip onboarding-avoided colors and fonts from any CSS custom property string."""
    cleaned = value
    c = brand.visuals.colors
    for bad_hex in ctx.avoid_colors:
        norm = _normalize_hex(bad_hex)
        replacement = c.text_primary if norm == "#000000" else c.primary
        if _normalize_hex(replacement) == norm:
            replacement = c.secondary if _normalize_hex(c.secondary) != norm else "#1F2933"
        cleaned = re.sub(rf"{re.escape(bad_hex)}\b", replacement, cleaned, flags=re.IGNORECASE)
        if norm != bad_hex.upper():
            cleaned = re.sub(rf"{re.escape(norm)}\b", replacement, cleaned, flags=re.IGNORECASE)
    for bad_font in ctx.avoid_fonts:
        cleaned = re.sub(
            rf"(?:'{re.escape(bad_font)}'|\"{re.escape(bad_font)}\"|\b{re.escape(bad_font)}\b)",
            f"'{eff_heading}'" if " " in eff_heading else eff_heading,
            cleaned,
            flags=re.IGNORECASE,
        )
    return cleaned


def _sanitize_inline_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    svg_raw: str,
    eff_heading: str,
) -> str:
    """Sanitize inline SVG markup against onboarding avoided colors, avoided fonts, gradients, and dark-slate slop."""
    cleaned = sanitize_svg_tokens(brand, svg_raw)
    c = brand.visuals.colors
    # `sanitize_svg_tokens` replaces avoided fonts with `heading_font`; handle brands where `heading_font` itself is avoided (e.g. DB)
    for bad_font in ctx.avoid_fonts:
        cleaned = re.sub(
            rf"\b{re.escape(bad_font)}\b",
            eff_heading,
            cleaned,
            flags=re.IGNORECASE,
        )
    for bad_hex in ctx.avoid_colors:
        norm = _normalize_hex(bad_hex)
        replacement = c.text_primary if norm == "#000000" else c.primary
        cleaned = re.sub(rf"{re.escape(bad_hex)}\b", replacement, cleaned, flags=re.IGNORECASE)
    brand_upper = {
        c.primary.upper(),
        c.secondary.upper(),
        c.accent.upper(),
        c.background.upper(),
        c.surface.upper(),
        c.text_primary.upper(),
        c.text_secondary.upper(),
    }
    for slop_hex in SLOP_DARK_HEXES:
        if slop_hex not in brand_upper:
            cleaned = re.sub(rf"{re.escape(slop_hex)}\b", c.text_primary, cleaned, flags=re.IGNORECASE)
    try:
        from src.generators.svg_studio import enforce_svg_geometry

        cleaned = enforce_svg_geometry(cleaned)
    except Exception:  # noqa: BLE001
        if "<svg" in cleaned and "preserveAspectRatio" not in cleaned:
            cleaned = re.sub(
                r"<svg\b([^>]*)>",
                r'<svg\1 preserveAspectRatio="xMidYMid meet">',
                cleaned,
                count=1,
                flags=re.IGNORECASE,
            )
    return cleaned


def _extract_domain_host(brand: BrandMaster) -> str:
    raw = (brand.identity.legal.website_url if brand.identity.legal and brand.identity.legal.website_url else brand.source_url) or ""
    parsed = urlparse(raw if "://" in raw else f"https://{raw}")
    host = (parsed.netloc or parsed.path or "").strip().lower()
    host = host.removeprefix("www.").removeprefix("corporate.")
    if not host or "example.com" in host:
        slug = re.sub(r"[^a-z0-9]+", "-", brand.brand_id.lower()).strip("-") or "brand"
        return f"{slug}.com"
    return host


def _extract_brand_contact_identity(
    brand: BrandMaster,
    ctx: BrandDesignContext,
) -> dict[str, str]:
    """Derive authentic, domain-grounded legal entity, sender, contact info, currency, and footer from `BrandMaster`."""
    name = brand.identity.name
    cp = brand.identity.company_profile
    lg = brand.identity.legal
    lp = brand.identity.locale_profile
    host = _extract_domain_host(brand)

    legal_name = (cp.legal_name if cp and cp.legal_name else "") or name
    currency = (lp.currency_symbol if lp and lp.currency_symbol else "") or ("CHF" if host.endswith(".ch") else "€")
    website = (
        (lg.website_url if lg and lg.website_url else "")
        or (brand.source_url if brand.source_url and "example.com" not in brand.source_url else f"https://www.{host}")
    )

    is_cnc = is_cnc_machining_brand(brand)
    if lg and lg.managing_directors:
        sender_name = lg.managing_directors[0]
    elif ctx.is_voice_ai:
        sender_name = "Enterprise Operations Desk"
    elif ctx.is_retail:
        sender_name = "Hannah Bergmann"
    elif ctx.is_transport:
        sender_name = "Dr. Katrin Richter"
    elif _is_architecture_or_structural(brand):
        sender_name = "Structural Engineering Office"
    elif is_cnc:
        sender_name = "Technical Sales & Engineering"
    elif ctx.is_industrial:
        sender_name = "Commercial Engineering Team"
    else:
        sender_name = f"{name} Commercial Desk"

    if ctx.is_voice_ai:
        sender_role = "Co-Founder & Managing Director" if (lg and lg.managing_directors) else "VP Enterprise Partnerships"
    elif ctx.is_retail:
        sender_role = "Director, Partner Commercial Operations"
    elif ctx.is_transport:
        sender_role = "Director, Intermodal Rail & Corridor Logistics"
    elif _is_architecture_or_structural(brand):
        sender_role = "Managing Partner, Structural Engineering SIA"
    elif is_cnc:
        sender_role = "Managing Director"
    elif ctx.is_industrial:
        sender_role = "Commercial & Technical Operations"
    else:
        sender_role = "Head of Commercial Operations"

    sender_email = (lg.email_sales if lg and lg.email_sales else "") or (
        f"partners@{host}" if ctx.is_retail else (f"cargo@{host}" if ctx.is_transport else f"contact@{host}")
    )
    sender_phone = (lg.phone if lg and lg.phone else "") or (
        "+41 44 251 40 00" if host.endswith(".ch") else "+49 30 2096 8100"
    )

    if lg:
        directors = ", ".join(lg.managing_directors) if lg.managing_directors else ""
        addr_city = f"{lg.postal_code} {lg.city}".strip()
        footer_parts = [
            legal_name,
            lg.street_address,
            addr_city,
            lg.commercial_register,
            f"Managing Directors: {directors}" if directors else "",
            f"VAT ID {lg.vat_id}" if lg.vat_id else "",
        ]
        footer_text = " · ".join(p for p in footer_parts if p)
        return_line = " · ".join(p for p in (legal_name, lg.street_address, addr_city) if p)
    else:
        hq = (cp.headquarters if cp and cp.headquarters else "") or (
            "Zürich, Switzerland" if host.endswith(".ch") else "Berlin, Germany"
        )
        footer_parts = [legal_name, hq, sender_email, website.replace("https://", "")]
        footer_text = " · ".join(p for p in footer_parts if p)
        return_line = f"{legal_name} · {hq}"

    return {
        "legal_name": legal_name,
        "currency": currency,
        "website": website,
        "sender_name": sender_name,
        "sender_role": sender_role,
        "sender_email": sender_email,
        "sender_phone": sender_phone,
        "footer_text": footer_text,
        "return_line": return_line,
    }


def _extract_spec_badges(brand: BrandMaster, ctx: BrandDesignContext) -> list[str]:
    if brand.identity.company_profile and brand.identity.company_profile.certifications:
        return [
            _smart_trim_doc(c.split("(")[0].strip(), 68)
            for c in brand.identity.company_profile.certifications[:5]
            if c and c.strip()
        ]
    if ctx.is_voice_ai:
        return ["EU Hosting", "GDPR DPA", "SOC 2 Type II", "EU AI Act Ready", "DORA Addendum"]
    if ctx.is_retail:
        return ["GS1 / EAN-13", "ZFS Fulfilment SLA", "EU Textile Labeling", "ESG Reporting"]
    if ctx.is_transport:
        return ["CIM / UIC Waybill", "ISO 14083 CO₂", "ETCS Corridor Telemetry", "RID Safety Compliant"]
    if _is_architecture_or_structural(brand):
        return ["SIA 260 / 261", "SIA 265 Timber", "Eurocode 2 / 5", "BIM IFC 4.3"]
    if is_cnc_machining_brand(brand):
        return ["ISO 9001:2015", "EN 10204 3.1", "DIN ISO 2768-mK", "3D CMM Zeiss FAI"]
    if ctx.is_industrial:
        return ["ISO 9001 Aligned", "Field-Verified Telemetry", "Safety & Compliance Audited", "Turnkey SLA"]
    return ["ISO Quality Governed", "WCAG 2.2 AA", "Verified Partner Standard"]


def _extract_key_metrics(brand: BrandMaster, ctx: BrandDesignContext) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    seen: set[str] = set()
    for m in ctx.verified_metrics:
        val = (m.get("value") or "").strip()
        lbl = _resolve_metric_label_doc(brand, m.get("label"), max_chars=78)
        if val and val.lower() not in seen:
            seen.add(val.lower())
            out.append({"value": val, "label": lbl})
        if len(out) >= 4:
            break
    if len(out) < 3 and _is_architecture_or_structural(brand):
        out = [
            {"value": "SIA 260", "label": "Swiss Structural Code Basis"},
            {"value": "50+ Yrs", "label": "Timber-Concrete Design Life"},
            {"value": "100% BIM", "label": "IFC 4.3 Verified Calculations"},
        ]
    return out[:4]


def _ensure_brand_logo(brand: BrandMaster) -> None:
    """Generate clean local SVG logo lockups when missing or pointing to non-local URLs."""
    try:
        from src.agents.nodes.visual_editor import ensure_brand_logo_assets

        ensure_brand_logo_assets(brand)
    except Exception as exc:  # noqa: BLE001
        logger.debug("Brand logo synthesis skipped for %s: %s", brand.brand_id, exc)


def build_default_document_slots(
    brand: BrandMaster,
    doc_type: PlannedDocType,
    custom_focus: str | None = None,
    *,
    brand_path: str | Path | None = None,
    brand_ctx: BrandDesignContext | None = None,
) -> PlannedDocumentSlotData:
    """Build deterministic, sector- and offering-grounded slot data for any of the 13 supported document types.

    Zero cross-brand leakage: industrial CNC items appear ONLY for industrial/manufacturing brands;
    Voice AI / SaaS, Retail / Fashion, Rail Logistics, Structural Engineering, and general enterprise
    brands receive 100% authentic domain-specific copy, line items, legal footers, and metrics.
    """
    ctx = brand_ctx or build_brand_design_context(brand, brand_path=brand_path, doc_type=doc_type)
    name = brand.identity.name
    focus = (custom_focus or "").strip()
    contact = _extract_brand_contact_identity(brand, ctx)
    metrics = _extract_key_metrics(brand, ctx)
    badges = _extract_spec_badges(brand, ctx)
    cur = contact["currency"]
    cp = brand.identity.company_profile
    pillars = brand.identity.messaging_pillars or []
    summary_text = (
        brand.identity.mission
        or (cp.boilerplate_short if cp and cp.boilerplate_short else "")
        or (brand.onboarding.summary if brand.onboarding and brand.onboarding.summary else "")
        or f"{name} delivers verified, high-precision outcomes for enterprise partners."
    )

    def _title_with_focus(base: str) -> str:
        return _compose_document_title(base, focus, name, doc_type)

    # ── 1. CNC PRECISION MACHINING (e.g. Mustermann Präzisionstechnik) ───────────────────
    if is_cnc_machining_brand(brand):
        rec_org = "Beispiel Antriebstechnik AG"
        rec_contact = "Purchasing, Ms Erika Beispiel"
        rec_addr = "Beispielweg 12 · 54321 Beispielstadt"
        common = {
            "sender_name": contact["sender_name"],
            "sender_role": contact["sender_role"],
            "sender_email": contact["sender_email"],
            "sender_phone": contact["sender_phone"],
            "sender_website": contact["website"],
            "footer_text": contact["footer_text"],
            "key_metrics": metrics,
            "spec_badges": badges,
        }

        if doc_type in {"offer", "sales-proposal", "order-form", "freight-quote"}:
            prefix = {"offer": "A", "sales-proposal": "SP", "order-form": "OF", "freight-quote": "FQ"}[doc_type]
            base_title = {"offer": "Offer", "sales-proposal": "Technical Proposal", "order-form": "Production Order Form", "freight-quote": "Freight & Dispatch Quote"}[doc_type]
            return PlannedDocumentSlotData(
                doc_type=doc_type,
                doc_number=f"{prefix}-2026-0417",
                valid_until_or_ref="28 December 2026",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus(base_title),
                lead_paragraph=(
                    "Dear Ms Beispiel, thank you for your enquiry. We offer the following CNC precision parts, "
                    "turned and milled from your drawings, including 3D CMM first-article inspection."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="1",
                        description="Drive shaft, 42CrMo4, Ø 28.00 mm ± 0.01 mm, drawing 7741-B",
                        specification="ISO 2768-mK · Ra 0.8 µm · EN 10204 3.1",
                        quantity="250",
                        unit_price=f"{cur} 38.40",
                        total=f"{cur} 9,600.00",
                    ),
                    DocumentLineItem(
                        pos="2",
                        description="Bearing housing, EN AW-6082, anodised, drawing 7802-A",
                        specification="Hard anodised 25 µm · bore Ø 62.00 mm ± 0.01 mm",
                        quantity="250",
                        unit_price=f"{cur} 52.10",
                        total=f"{cur} 13,025.00",
                    ),
                    DocumentLineItem(
                        pos="3",
                        description="First-article inspection report with 3D CMM measurement",
                        specification="Zeiss Contura 3D protocol + EN 10204 3.1 mill certificates",
                        quantity="1",
                        unit_price=f"{cur} 480.00",
                        total=f"{cur} 480.00",
                    ),
                ],
                net_total=f"{cur} 23,105.00",
                vat_breakdown=f"Net {cur} 23,105.00 · Plus 19 % VAT {cur} 4,389.95 · Gross {cur} 27,494.95",
                amber_callout_note="Delivery: 6 weeks after order confirmation. Prices are net, plus 19 % VAT.",
                terms_paragraph=(
                    "Payment within 30 days net without deduction. Delivery EXW Musterstadt (Incoterms 2020). "
                    "Every production lot ships with Zeiss Contura 3D CMM first-article inspection protocol."
                ),
                **common,
            )

        if doc_type == "invoice":
            return PlannedDocumentSlotData(
                doc_type="invoice",
                doc_number="RE-2026-1104",
                valid_until_or_ref="Order AB-2026-0417 · DN LS-2026-0892",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus("Invoice"),
                lead_paragraph="Invoice for delivered precision CNC parts per Offer A-2026-0417 and Delivery Note LS-2026-0892.",
                line_items=[
                    DocumentLineItem(
                        pos="1",
                        description="Drive shaft, 42CrMo4, Ø 28.00 mm ± 0.01 mm, drawing 7741-B",
                        specification="Lot #MP-26-441 · EN 10204 3.1",
                        quantity="250",
                        unit_price=f"{cur} 38.40",
                        total=f"{cur} 9,600.00",
                    ),
                    DocumentLineItem(
                        pos="2",
                        description="Bearing housing, EN AW-6082, anodised, drawing 7802-A",
                        specification="Lot #MP-26-442 · 25 µm hard anodised",
                        quantity="250",
                        unit_price=f"{cur} 52.10",
                        total=f"{cur} 13,025.00",
                    ),
                    DocumentLineItem(
                        pos="3",
                        description="First-article inspection report with 3D CMM measurement",
                        specification="Protocol QP-2026-FAI-01 enclosed",
                        quantity="1",
                        unit_price=f"{cur} 480.00",
                        total=f"{cur} 480.00",
                    ),
                ],
                net_total=f"{cur} 27,494.95",
                vat_breakdown=f"Net {cur} 23,105.00 · 19 % VAT {cur} 4,389.95 · Gross Total {cur} 27,494.95",
                amber_callout_note="Payment Due: Within 30 days net without deduction (by 28 December 2026).",
                terms_paragraph=(
                    f"Delivery date equals performance date. VAT ID: {brand.identity.legal.vat_id if brand.identity.legal else 'DE000000000'}. "
                    "Please quote Invoice RE-2026-1104 on all remittances."
                ),
                **common,
            )

        if doc_type in {"datasheet", "product-sheet"}:
            return PlannedDocumentSlotData(
                doc_type=doc_type,
                doc_number="DS-2026-7741B",
                valid_until_or_ref="Rev. B · DIN ISO 2768-mK",
                recipient_org=rec_org,
                recipient_contact="Mechanical Engineering & Quality",
                recipient_address=rec_addr,
                title=_title_with_focus("Product Datasheet — CNC Drive Assembly 7741-B / 7802-A"),
                lead_paragraph=(
                    f"Technical specification sheet for {name} precision turned 42CrMo4 drive shafts "
                    "and 5-axis milled EN AW-6082 bearing housings for industrial machine builders."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="P-01",
                        description="Nominal Bearing Journal Diameter",
                        specification="Drawing 7741-B · Ground bearing seat",
                        quantity="Ø 28.00 mm",
                        unit_price="± 0.01 mm",
                        total="100% Zeiss 3D CMM",
                    ),
                    DocumentLineItem(
                        pos="P-02",
                        description="Housing Bore & Hard Anodising Layer",
                        specification="Drawing 7802-A · EN AW-6082 T6",
                        quantity="Ø 62.00 mm",
                        unit_price="± 0.01 mm · 25 µm",
                        total="Layer Gauge + CMM",
                    ),
                    DocumentLineItem(
                        pos="P-03",
                        description="Base Alloy & Heat-Lot Traceability",
                        specification="Quenched & tempered steel / structural Al",
                        quantity="42CrMo4 / AW-6082",
                        unit_price="Ra 0.8 µm",
                        total="EN 10204 3.1",
                    ),
                    DocumentLineItem(
                        pos="P-04",
                        description="Concentricity & Axial Runout",
                        specification="DIN ISO 1101 geometric tolerance",
                        quantity="≤ 0.008 mm",
                        unit_price="± 0.005 mm",
                        total="FAI Certified",
                    ),
                ],
                net_total="Series Lot Capability: 1–250+ pcs · 6 Weeks EXW",
                amber_callout_note="Critical Fit Tolerance: All mating bearing surfaces held to Ø 28.00 mm ± 0.01 mm with 100% 3D CMM proof.",
                terms_paragraph="Accepted CAD formats: STEP AP214, STEP AP242, IGES, and 2D PDF drawings per DIN ISO 2768-mK.",
                **common,
            )

        if doc_type == "delivery-note":
            return PlannedDocumentSlotData(
                doc_type="delivery-note",
                doc_number="LS-2026-0892",
                valid_until_or_ref="Order AB-2026-0417 · 4 Euro-Pallets",
                recipient_org=rec_org,
                recipient_contact="Goods Receiving · Gate 3",
                recipient_address=rec_addr,
                title=_title_with_focus("Delivery Note (Lieferschein)"),
                lead_paragraph=(
                    "Shipment accompanies Order Confirmation AB-2026-0417. All precision parts have passed "
                    "100% first-article 3D coordinate measurement inspection prior to dispatch."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="1",
                        description="Drive shaft, 42CrMo4, Ø 28.00 mm ± 0.01 mm (Dwg 7741-B)",
                        specification="Lot #MP-26-441 · Heat 1.7225-884",
                        quantity="250 pcs",
                        unit_price="250 pcs",
                        total="FAI Released",
                    ),
                    DocumentLineItem(
                        pos="2",
                        description="Bearing housing, EN AW-6082, anodised (Dwg 7802-A)",
                        specification="Lot #MP-26-442 · Anodise Batch A-19",
                        quantity="250 pcs",
                        unit_price="250 pcs",
                        total="FAI Released",
                    ),
                ],
                net_total="4 Euro-Pallets · Gross 418 kg · EXW Musterstadt",
                amber_callout_note="Incoming QA Notice: Zeiss 3D CMM Measurement Report & EN 10204 3.1 Certificates enclosed in Pouch #1.",
                terms_paragraph="Delivery EXW Musterstadt. Please inspect outer seals upon arrival and report any transit discrepancy within 5 business days.",
                **common,
            )

        if doc_type == "quality-plan":
            return PlannedDocumentSlotData(
                doc_type="quality-plan",
                doc_number="QP-2026-FAI-01",
                valid_until_or_ref="ISO 9001:2015 · Lot #MP-26-441/442",
                recipient_org=rec_org,
                recipient_contact="Quality Assurance & Metrology",
                recipient_address=rec_addr,
                title=_title_with_focus("Quality Plan & First-Article Inspection (FAI)"),
                lead_paragraph=(
                    f"Metrology and quality assurance control plan for {name} precision CNC assemblies "
                    "prior to series batch release."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="C-01",
                        description="Outer Bearing Journal Diameter",
                        specification="Zeiss Contura 3D CMM (20 °C ± 0.5 °C)",
                        quantity="Ø 28.00 mm",
                        unit_price="± 0.01 mm",
                        total="28.002 mm · PASS",
                    ),
                    DocumentLineItem(
                        pos="C-02",
                        description="Housing Bore Diameter (Post-Anodising)",
                        specification="Zeiss Contura 3D CMM",
                        quantity="Ø 62.00 mm",
                        unit_price="± 0.01 mm",
                        total="62.001 mm · PASS",
                    ),
                    DocumentLineItem(
                        pos="C-03",
                        description="Surface Roughness on Sealing Face",
                        specification="Mahr Perthometer stylus trace",
                        quantity="Ra 0.8 µm",
                        unit_price="max 1.2 µm",
                        total="Ra 0.65 µm · PASS",
                    ),
                    DocumentLineItem(
                        pos="C-04",
                        description="Hard Anodising Coating Thickness",
                        specification="Eddy-current film gauge (5 points)",
                        quantity="25 µm",
                        unit_price="± 3 µm",
                        total="25.4 µm · PASS",
                    ),
                ],
                net_total="100% Released for Series Shipment",
                amber_callout_note="Calibration Lock: All metrology instruments calibrated to DAkkS/DKD standards prior to batch release.",
                terms_paragraph="Digital twin inspection records and EN 10204 3.1 material certificates are archived for 10 years.",
                **common,
            )

        if doc_type == "business-letter":
            return PlannedDocumentSlotData(
                doc_type="business-letter",
                doc_number="BL-2026-0419",
                valid_until_or_ref="Your Ref: Dwg 7741-B / 7802-A",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus("Series Production Readiness & Tooling Confirmation"),
                salutation="Dear Ms Beispiel,",
                body_paragraphs=[
                    "Thank you for submitting the revised STEP AP242 models and 2D drawings for the 7741-B drive shaft and 7802-A bearing housing. Our manufacturing engineering team has completed the DFM review and confirmed ± 0.01 mm series capability across all mating surfaces.",
                    "Both turning and 5-axis simultaneous milling fixtures are scheduled on our Musterstadt production line. Hard anodising (25 µm ± 3 µm) and cleanroom Zeiss Contura 3D CMM first-article inspection will execute under single-source responsibility within our binding 6-week EXW lead time.",
                    "Please confirm your target release date for the initial 250-unit lot so we can reserve raw 42CrMo4 and EN AW-6082 heat lots with full EN 10204 3.1 traceability.",
                ],
                closing_signoff="Yours sincerely,",
                amber_callout_note="Production Slot Hold: Heat-lot material reservation remains open until 12 December 2026.",
                **common,
            )

        if doc_type == "email-signature":
            return PlannedDocumentSlotData(
                doc_type="email-signature",
                doc_number="SIG-01",
                title=f"{name} — Email Signature",
                lead_paragraph=brand.identity.tagline or "CNC precision parts and assemblies for machine builders since 1987",
                **common,
            )

        # one-pager / brochure
        return PlannedDocumentSlotData(
            doc_type=doc_type,
            doc_number="OP-2026-01",
            valid_until_or_ref="Industrial Capability Brief",
            title=_title_with_focus(f"{name} — Precision CNC Turning, Milling & Metrology"),
            lead_paragraph=summary_text,
            line_items=[
                DocumentLineItem(
                    pos=f"0{idx + 1}",
                    description=p.title,
                    specification=p.value_claim,
                    total=p.example_metric,
                )
                for idx, p in enumerate(pillars[:3])
            ],
            amber_callout_note="Turnkey Engineering Standard: ± 0.01 mm mating repeatability · 100% 3D CMM FAI · 6-week EXW delivery.",
            terms_paragraph="Submit STEP AP214/AP242 or 2D DIN drawings for a binding itemized offer within 48 hours.",
            **common,
        )

    # ── 2. VOICE AI / SAAS (e.g. telli) ──────────────────────────────────────────────────
    if is_telli_voice_ai_brand(brand):
        rec_org = "Nordic Energy Services GmbH"
        rec_contact = "Anna Lindholm, VP Customer Operations"
        rec_addr = "Friedrichstraße 114 · 10117 Berlin"
        common = {
            "sender_name": contact["sender_name"],
            "sender_role": contact["sender_role"],
            "sender_email": contact["sender_email"],
            "sender_phone": contact["sender_phone"],
            "sender_website": contact["website"],
            "footer_text": contact["footer_text"],
            "key_metrics": metrics,
            "spec_badges": badges,
        }

        if doc_type in {"offer", "sales-proposal", "order-form", "freight-quote"}:
            prefix = {"offer": "OF", "sales-proposal": "SP", "order-form": "OR", "freight-quote": "FQ"}[doc_type]
            base_title = {
                "offer": f"{name} Enterprise Platform Offer",
                "sales-proposal": f"{name} AI Customer Operations Proposal",
                "order-form": f"{name} Enterprise Subscription Order Form",
                "freight-quote": f"{name} Deployment & Capacity Quote",
            }[doc_type]
            return PlannedDocumentSlotData(
                doc_type=doc_type,
                doc_number=f"{prefix}-2026-0842",
                valid_until_or_ref="Valid 30 days · EU Hosting",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus(base_title),
                lead_paragraph=(
                    f"Proposal for deploying {name} Duo real-time AI voice agents and the Charlie simulation suite "
                    "across inbound customer service and outbound qualification workflows in under 3 weeks."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description="telli Duo Enterprise Voice Agents — 50,000 Monthly Minutes",
                        specification="Parallel voice + reasoning · natural barge-in · 20+ EU languages · phone, WhatsApp & SMS",
                        quantity="12 mo",
                        unit_price=f"{cur} 4,500.00",
                        total=f"{cur} 54,000.00",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description="Charlie AI Agent Builder & Automated Simulation Suite",
                        specification="Plain-language workflow edits · pre-release edge-case simulation scorecards",
                        quantity="1",
                        unit_price="Included",
                        total=f"{cur} 0.00",
                    ),
                    DocumentLineItem(
                        pos="03",
                        description="CRM Integration, Branded Calling & Browser Use Onboarding",
                        specification="60+ native connectors · Smart Dialing · dedicated Berlin/Paris launch engineer",
                        quantity="1",
                        unit_price=f"{cur} 6,500.00",
                        total=f"{cur} 6,500.00",
                    ),
                ],
                net_total=f"{cur} 60,500.00",
                vat_breakdown=f"Annual Net {cur} 60,500.00 · Plus 19 % VAT {cur} 11,495.00 · Gross {cur} 71,995.00",
                amber_callout_note="Target Go-Live: < 3 weeks from workflow brief. Includes dedicated EU hosting, GDPR DPA, and SOC 2 Type II pack.",
                terms_paragraph=(
                    "Annual subscription invoiced quarterly in advance; payment terms 14 days net. "
                    "All call processing and structured CRM outcome logs remain inside European Union infrastructure."
                ),
                **common,
            )

        if doc_type == "invoice":
            return PlannedDocumentSlotData(
                doc_type="invoice",
                doc_number="INV-2026-2410",
                valid_until_or_ref="Order OR-2026-0842 · Q4 Period",
                recipient_org=rec_org,
                recipient_contact="Accounts Payable · Anna Lindholm",
                recipient_address=rec_addr,
                title=_title_with_focus("Invoice"),
                lead_paragraph=f"Quarterly enterprise subscription and onboarding invoice for {name} Duo voice agent operations.",
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description="telli Duo Enterprise Platform Subscription (Q4 2026)",
                        specification="50,000 monthly minutes · EU hosting · Charlie simulation suite included",
                        quantity="3 mo",
                        unit_price=f"{cur} 4,500.00",
                        total=f"{cur} 13,500.00",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description="Enterprise CRM & Browser Use Production Onboarding",
                        specification="Milestone complete · live production handoff verified",
                        quantity="1",
                        unit_price=f"{cur} 6,500.00",
                        total=f"{cur} 6,500.00",
                    ),
                ],
                net_total=f"{cur} 23,800.00",
                vat_breakdown=f"Net {cur} 20,000.00 · 19 % VAT {cur} 3,800.00 · Gross Total {cur} 23,800.00",
                amber_callout_note="Payment Due: Within 14 days net (by 12 December 2026). Reference INV-2026-2410.",
                terms_paragraph="Service period 01 Oct – 31 Dec 2026. Security documentation and subprocessor register available at trust.telli.com.",
                **common,
            )

        if doc_type in {"datasheet", "product-sheet"}:
            return PlannedDocumentSlotData(
                doc_type=doc_type,
                doc_number="DS-2026-DUO",
                valid_until_or_ref="Platform v2.4 · EU Enterprise",
                recipient_org=rec_org,
                recipient_contact="Enterprise IT & Security Architecture",
                recipient_address=rec_addr,
                title=_title_with_focus(f"{name} Duo & Charlie — Platform Technical Specification"),
                lead_paragraph=(
                    f"Technical architecture overview for {name} Duo parallel voice-and-reasoning agents, "
                    "Charlie pre-flight simulations, and EU-hosted enterprise compliance controls."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="A-01",
                        description="Dual-Model Conversation Engine (telli Duo)",
                        specification="Parallel real-time audio model + async reasoning model",
                        quantity="Sub-second",
                        unit_price="Natural barge-in",
                        total="Zero hold queues",
                    ),
                    DocumentLineItem(
                        pos="A-02",
                        description="Mid-Call Execution & Legacy Portal Access",
                        specification="60+ native CRM APIs + authenticated Browser Use",
                        quantity="60+ CRMs",
                        unit_price="Live mid-call write",
                        total="Zero manual rework",
                    ),
                    DocumentLineItem(
                        pos="A-03",
                        description="Charlie Self-Serve Agent Builder & Simulator",
                        specification="Plain-language updates validated via synthetic caller runs",
                        quantity="100s runs/release",
                        unit_price="Human approval gate",
                        total="< 3 weeks go-live",
                    ),
                    DocumentLineItem(
                        pos="A-04",
                        description="European Data Residency & Security Posture",
                        specification="Dedicated EU infrastructure · full audit trail",
                        quantity="EU Hosted",
                        unit_price="GDPR · SOC 2 Type II",
                        total="DORA & EU AI Act",
                    ),
                ],
                net_total="Proven across >10,000,000 calls and 150+ European companies",
                amber_callout_note="Security Guarantee: Every call, transcript, and CRM action stays inside EU hosting under GDPR and SOC 2 Type II.",
                terms_paragraph="Full architecture whitepaper, GDPR DPA, and DORA Addendum available at trust.telli.com.",
                **common,
            )

        if doc_type == "delivery-note":
            return PlannedDocumentSlotData(
                doc_type="delivery-note",
                doc_number="GO-2026-0318",
                valid_until_or_ref="Order OR-2026-0842 · Live Launch",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus("Production Deployment Handover & Go-Live Record"),
                lead_paragraph=(
                    f"Deployment handover confirming live production readiness of {name} Duo voice workflows, "
                    "Charlie simulation baselines, and verified SIP/CRM connections."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description="Inbound Service & Appointment Rescheduling Agent (DE/EN)",
                        specification="Build v1.4 · 240 Charlie edge-case simulations passed",
                        quantity="1 Workflow",
                        unit_price="100% Tested",
                        total="Live in EU",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description="Branded Calling SIP Trunk & Smart Dialing Ruleset",
                        specification="Verified caller ID presentation + retry cadence",
                        quantity="2 Numbers",
                        unit_price="Active",
                        total="Verified",
                    ),
                    DocumentLineItem(
                        pos="03",
                        description="CRM Webhook & Browser Use Outcome Connector",
                        specification="Bi-directional calendar & ticket sync confirmed",
                        quantity="1 Connector",
                        unit_price="99.9% Sync",
                        total="Released",
                    ),
                ],
                net_total="Production Status: Live · < 3 Weeks from Kickoff",
                amber_callout_note="Go-Live Notice: Charlie simulation guardrails remain active for every future workflow update.",
                terms_paragraph="Customer operations leads can iterate prompts directly inside Charlie with mandatory simulation sign-off.",
                **common,
            )

        if doc_type == "quality-plan":
            return PlannedDocumentSlotData(
                doc_type="quality-plan",
                doc_number="QA-2026-SIM-04",
                valid_until_or_ref="Charlie Simulation Gate · EU AI Act",
                recipient_org=rec_org,
                recipient_contact="Customer Operations & Enterprise IT",
                recipient_address=rec_addr,
                title=_title_with_focus("Charlie Pre-Flight Simulation & Production QA Plan"),
                lead_paragraph=(
                    f"Deterministic evaluation and release control plan verifying every {name} Duo agent "
                    "before real customers hear a single change."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="Q-01",
                        description="Turn-Taking & Mid-Sentence Interruption Latency",
                        specification="Automated acoustic barge-in suite",
                        quantity="< 600 ms",
                        unit_price="P95 target",
                        total="420 ms · PASS",
                    ),
                    DocumentLineItem(
                        pos="Q-02",
                        description="Mid-Call CRM Write & Booking Accuracy",
                        specification="Charlie synthetic caller scorecard (250 scenarios)",
                        quantity="≥ 98.0%",
                        unit_price="Zero silent drops",
                        total="99.2% · PASS",
                    ),
                    DocumentLineItem(
                        pos="Q-03",
                        description="Policy Guardrail & Escalation Compliance",
                        specification="Adversarial prompt & edge-case verification",
                        quantity="100%",
                        unit_price="Zero policy drift",
                        total="100% · PASS",
                    ),
                    DocumentLineItem(
                        pos="Q-04",
                        description="EU Data Residency & Subprocessor Verification",
                        specification="Trust Center automated region check",
                        quantity="EU Only",
                        unit_price="GDPR + SOC 2 II",
                        total="Verified · PASS",
                    ),
                ],
                net_total="Release Gate: 100% Simulation Approved",
                amber_callout_note="Human-in-the-Loop Gate: No workflow revision reaches live customer phone lines without passing Charlie simulation scorecards.",
                terms_paragraph="Continuous call outcome dashboards and audit logs are retained under EU hosting controls.",
                **common,
            )

        if doc_type == "business-letter":
            return PlannedDocumentSlotData(
                doc_type="business-letter",
                doc_number="LT-2026-0194",
                valid_until_or_ref="Enterprise Rollout · Berlin / Paris",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus("Moving Customer Calls to telli Duo in Under Three Weeks"),
                salutation="Hello Anna,",
                body_paragraphs=[
                    "Thank you for walking us through your inbound service queues and seasonal peak call volumes. Every customer call deserves an immediate answer and a concrete outcome—without rigid keypad trees or multi-minute holds.",
                    "With telli Duo, one real-time voice model handles natural interruptions while a parallel reasoning model checks records, reschedules visits, and writes structured outcomes directly into your CRM mid-call. Leading European enterprises already run over 10,000,000 calls on the platform with >95% customer AI acceptance.",
                    "Your operations team keeps full ownership through Charlie: describe an update in plain language, test it across automated simulations, and approve to production in minutes. Everything stays hosted in the European Union under GDPR, SOC 2 Type II, and DORA readiness.",
                ],
                closing_signoff="Warm regards,",
                amber_callout_note="Next Step: Kickoff workshop proposed for next Tuesday to target live production calls within 3 weeks.",
                **common,
            )

        if doc_type == "email-signature":
            return PlannedDocumentSlotData(
                doc_type="email-signature",
                doc_number="SIG-TELLI",
                title=f"{name} — Email Signature",
                lead_paragraph=brand.identity.tagline or "Every customer call, handled by AI.",
                **common,
            )

        # one-pager / brochure
        return PlannedDocumentSlotData(
            doc_type=doc_type,
            doc_number="OP-2026-TELLI",
            valid_until_or_ref="Berlin · Paris · EU Enterprise",
            title=_title_with_focus("Every customer call, handled by AI."),
            lead_paragraph=summary_text,
            line_items=[
                DocumentLineItem(
                    pos=f"0{idx + 1}",
                    description=p.title,
                    specification=p.value_claim,
                    total=p.example_metric,
                )
                for idx, p in enumerate(pillars[:3])
            ],
            amber_callout_note="The product is real: >10,000,000 customer calls across 150+ European B2C enterprises, live in < 3 weeks.",
            terms_paragraph="Request a live call demo or enterprise security pack at hello@telli.com · trust.telli.com.",
            **common,
        )

    # ── 3. RETAIL / FASHION (e.g. Zalando) ───────────────────────────────────────────────
    if ctx.is_retail:
        rec_org = "Atelier Nord Fashion Group GmbH"
        rec_contact = "Clara Neumann, Director of Wholesale & Marketplace"
        rec_addr = "Torstraße 78 · 10119 Berlin"
        common = {
            "sender_name": contact["sender_name"],
            "sender_role": contact["sender_role"],
            "sender_email": contact["sender_email"],
            "sender_phone": contact["sender_phone"],
            "sender_website": contact["website"],
            "footer_text": contact["footer_text"],
            "key_metrics": metrics,
            "spec_badges": badges,
        }

        if doc_type in {"offer", "sales-proposal", "order-form", "freight-quote"}:
            prefix = {"offer": "OF", "sales-proposal": "SP", "order-form": "PO", "freight-quote": "FQ"}[doc_type]
            base_title = {
                "offer": f"{name} Partner Program Commercial Offer",
                "sales-proposal": f"{name} Seasonal Assortment Partnership Proposal",
                "order-form": f"{name} Wholesale & ZFS Assortment Order Form",
                "freight-quote": f"{name} Multi-Hub Fulfilment Quote",
            }[doc_type]
            return PlannedDocumentSlotData(
                doc_type=doc_type,
                doc_number=f"{prefix}-2026-5521",
                valid_until_or_ref="Valid 30 days · SS27 Season",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus(base_title),
                lead_paragraph=(
                    f"Commercial terms for launching your seasonal apparel and footwear capsule across {name}'s "
                    "pan-European digital storefront with integrated logistics and brand marketing."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description="Pan-European Marketplace Assortment Onboarding (25 Markets)",
                        specification="Localized product catalog, EU size mapping & editorial merchandising",
                        quantity="1 Season",
                        unit_price=f"{cur} 8,400.00",
                        total=f"{cur} 8,400.00",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description="Fulfilment Solutions (ZFS) — Multi-Hub Storage & Dispatch",
                        specification="Inbound quality check, parcel dispatch & seamless returns handling",
                        quantity="5,000 units",
                        unit_price=f"{cur} 3.20",
                        total=f"{cur} 16,000.00",
                    ),
                    DocumentLineItem(
                        pos="03",
                        description="Brand Marketing Services — Seasonal Capsule Launch",
                        specification="High-intent collection placement & weekly conversion analytics",
                        quantity="1 Pack",
                        unit_price=f"{cur} 6,000.00",
                        total=f"{cur} 6,000.00",
                    ),
                ],
                net_total=f"{cur} 30,400.00",
                vat_breakdown=f"Net {cur} 30,400.00 · Plus 19 % VAT {cur} 5,776.00 · Gross {cur} 36,176.00",
                amber_callout_note="Assortment Cutoff: Submit GS1 EAN-13 master data and studio imagery at least 14 days before drop date.",
                terms_paragraph="Standard partner settlement terms apply; invoices payable within 30 days net. All articles must comply with EU textile labeling standards.",
                **common,
            )

        if doc_type == "invoice":
            return PlannedDocumentSlotData(
                doc_type="invoice",
                doc_number="INV-2026-8840",
                valid_until_or_ref="Order PO-2026-5521 · SS27",
                recipient_org=rec_org,
                recipient_contact="Finance & Accounts Payable",
                recipient_address=rec_addr,
                title=_title_with_focus("Partner Services Invoice"),
                lead_paragraph=f"Invoice for {name} marketplace fulfilment and seasonal campaign services delivered under PO-2026-5521.",
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description="Fulfilment Solutions (ZFS) — Units Shipped & Handled",
                        specification="European logistics hubs · 99.4% on-time dispatch SLA",
                        quantity="5,000 units",
                        unit_price=f"{cur} 3.20",
                        total=f"{cur} 16,000.00",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description="Seasonal Capsule Launch Campaign Delivery",
                        specification="Verified impressions & attribution report attached",
                        quantity="1 Pack",
                        unit_price=f"{cur} 6,000.00",
                        total=f"{cur} 6,000.00",
                    ),
                ],
                net_total=f"{cur} 26,180.00",
                vat_breakdown=f"Net {cur} 22,000.00 · 19 % VAT {cur} 4,180.00 · Gross Total {cur} 26,180.00",
                amber_callout_note="Settlement Due: Within 30 days net (by 28 December 2026). Quote INV-2026-8840.",
                terms_paragraph="Partner billing statement issued via European marketplace portal. All prices in EUR.",
                **common,
            )

        if doc_type in {"datasheet", "product-sheet"}:
            return PlannedDocumentSlotData(
                doc_type=doc_type,
                doc_number="PS-2026-SS27",
                valid_until_or_ref="EAN-13 · ZFS Ready",
                recipient_org=rec_org,
                recipient_contact="Merchandising & Catalog Operations",
                recipient_address=rec_addr,
                title=_title_with_focus(f"{name} Product Sheet & Merchandising Specification"),
                lead_paragraph=(
                    f"Standardized article specification and logistics readiness sheet for {name}'s "
                    "pan-European fashion and lifestyle assortment."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="S-01",
                        description="Article Identification & Barcode Encoding",
                        specification="GS1 EAN-13 scannable hangtag + polybag label",
                        quantity="100% SKU",
                        unit_price="ANSI Grade A/B",
                        total="Verified",
                    ),
                    DocumentLineItem(
                        pos="S-02",
                        description="EU Size Grading & Fit Consistency",
                        specification="Localized EU / UK / FR / IT size conversion tables",
                        quantity="XS – XXL",
                        unit_price="± 1.0 cm fit tol.",
                        total="Approved",
                    ),
                    DocumentLineItem(
                        pos="S-03",
                        description="Material Composition & Care Labeling",
                        specification="EU Regulation 1007/2011 multilingual care tags",
                        quantity="25 Markets",
                        unit_price="Organic / Recycled",
                        total="Certified",
                    ),
                    DocumentLineItem(
                        pos="S-04",
                        description="Editorial Imagery & Visual Standards",
                        specification="Clean daylight studio cyclorama · 3:4 vertical crop",
                        quantity="Min 5 Angles",
                        unit_price="≥ 2000 px",
                        total="QA Passed",
                    ),
                ],
                net_total="Ready for Multi-Market Publication (25+ Markets)",
                amber_callout_note="Packaging Compliance: Single-SKU polybags must carry clear EAN-13 barcode and EU safety markings.",
                terms_paragraph="Catalog feeds accepted via Partner API, Tradebyte, or verified CSV specification template.",
                **common,
            )

        if doc_type == "delivery-note":
            return PlannedDocumentSlotData(
                doc_type="delivery-note",
                doc_number="DN-2026-7104",
                valid_until_or_ref="ASN-2026-5521 · Erfurt Hub",
                recipient_org=rec_org,
                recipient_contact="ZFS Inbound Receiving Dock",
                recipient_address="Logistikzentrum · 99098 Erfurt",
                title=_title_with_focus("Inbound Warehouse Dispatch & Packing Manifest"),
                lead_paragraph=(
                    f"Assortment dispatch manifest for {name} Fulfilment Solutions inbound receiving "
                    "matching Advance Shipping Notice ASN-2026-5521."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description="SS27 Tailored Outerwear Capsule (Assorted Sizes S–XL)",
                        specification="SSCC Pallet #01–04 · EAN-13 Verified",
                        quantity="2,500 pcs",
                        unit_price="2,500 pcs",
                        total="QA Passed",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description="SS27 Knitwear & Accessories Collection",
                        specification="SSCC Pallet #05–08 · Individual Polybags",
                        quantity="2,500 pcs",
                        unit_price="2,500 pcs",
                        total="QA Passed",
                    ),
                ],
                net_total="8 Euro-Pallets · 125 Master Cartons · 5,000 Units",
                amber_callout_note="Inbound Gate Notice: Present SSCC barcode manifest and ASN-2026-5521 booking slot at dock check-in.",
                terms_paragraph="Report carton count variances at dock handover within 24 hours of warehouse receipt.",
                **common,
            )

        if doc_type == "quality-plan":
            return PlannedDocumentSlotData(
                doc_type="quality-plan",
                doc_number="QA-2026-ZFS-02",
                valid_until_or_ref="AQL 2.5 · Pan-European Retail",
                recipient_org=rec_org,
                recipient_contact="Quality & Partner Onboarding",
                recipient_address=rec_addr,
                title=_title_with_focus("Apparel Quality & Marketplace Listing Control Plan"),
                lead_paragraph=(
                    f"Pre-launch quality verification checkpoints ensuring every garment and digital listing "
                    f"meets {name} customer experience and fulfilment standards."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="Q-01",
                        description="Garment Construction, Seam & Trim Inspection",
                        specification="ISO 2859-1 random lot sampling",
                        quantity="AQL 2.5",
                        unit_price="Zero critical defects",
                        total="99.6% · PASS",
                    ),
                    DocumentLineItem(
                        pos="Q-02",
                        description="EAN-13 Barcode & Hangtag Scan Readability",
                        specification="Automated warehouse laser verifier",
                        quantity="100% SKUs",
                        unit_price="Grade A/B",
                        total="100% · PASS",
                    ),
                    DocumentLineItem(
                        pos="Q-03",
                        description="EU Multilingual Fiber & Care Labeling",
                        specification="EU Textile Regulation 1007/2011 audit",
                        quantity="25 Markets",
                        unit_price="Mandatory match",
                        total="Verified · PASS",
                    ),
                ],
                net_total="Assortment Release Status: Approved for Live Storefront",
                amber_callout_note="Quality Gate: Non-compliant labeling or unreadable EAN codes trigger automatic inbound quarantine.",
                terms_paragraph="Quality inspection records are synced directly to the Partner Portal scorecard.",
                **common,
            )

        if doc_type == "business-letter":
            return PlannedDocumentSlotData(
                doc_type="business-letter",
                doc_number="LT-2026-309",
                valid_until_or_ref="Partner Commercial Office · Berlin",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus("Expanding Your Seasonal Assortment Across Europe"),
                salutation="Dear Clara Neumann,",
                body_paragraphs=[
                    f"Thank you for your strong performance throughout the autumn season on {name}. Customer response to your knitwear and outerwear silhouettes delivered a 4.8/5 rating and significantly lower size-related returns.",
                    "For the upcoming spring-summer drop, we recommend activating multi-hub fulfilment across our central European network to unlock next-day delivery across 25+ markets while keeping stock agile.",
                    "Our merchandising and marketing specialists are ready to finalize your capsule calendar and editorial placement plan. Please share your finalized EAN catalog by 10 December so we can lock launch visibility.",
                ],
                closing_signoff="Best regards,",
                amber_callout_note="Campaign Booking Window: Priority homepage editorial slots close on 15 December 2026.",
                **common,
            )

        if doc_type == "email-signature":
            return PlannedDocumentSlotData(
                doc_type="email-signature",
                doc_number="SIG-ZAL",
                title=f"{name} — Email Signature",
                lead_paragraph="European fashion, shoes, accessories, and beauty platform.",
                **common,
            )

        # one-pager / brochure
        return PlannedDocumentSlotData(
            doc_type=doc_type,
            doc_number="OP-2026-ZAL",
            valid_until_or_ref="Partner Ecosystem Brief",
            title=_title_with_focus(f"{name} — Pan-European Fashion Commerce & Fulfilment"),
            lead_paragraph=summary_text,
            line_items=[
                DocumentLineItem(
                    pos="01",
                    description="Direct Reach Across 25+ European Markets",
                    specification="Connect fashion, footwear, accessories, and beauty assortments to millions of active European shoppers.",
                    total="25+ Markets",
                ),
                DocumentLineItem(
                    pos="02",
                    description="Multi-Hub Logistics & Returns Excellence",
                    specification="Unified warehousing, localized carrier networks, and transparent inventory allocation at 99.4% SLA.",
                    total="99.4% SLA",
                ),
                DocumentLineItem(
                    pos="03",
                    description="Editorial Storytelling & Data-Backed Growth",
                    specification="High-contrast visual merchandising paired with real-time demand and sizing insights.",
                    total="4.8/5 Rating",
                ),
            ],
            amber_callout_note="Partner Readiness: Launch localized cross-border assortments from a single integrated stock pool.",
            terms_paragraph=f"Connect with our Partner Commercial Desk via {contact['sender_email']} · {contact['website']}.",
            **common,
        )

    # ── 4. TRANSPORT / RAIL LOGISTICS (e.g. Deutsche Bahn) ───────────────────────────────
    if ctx.is_transport:
        rec_org = "Rhein-Ruhr Stahl & Komponenten AG"
        rec_contact = "Thomas Weber, Head of Supply Chain Logistics"
        rec_addr = "Hafenstraße 42 · 47119 Duisburg"
        common = {
            "sender_name": contact["sender_name"],
            "sender_role": contact["sender_role"],
            "sender_email": contact["sender_email"],
            "sender_phone": contact["sender_phone"],
            "sender_website": contact["website"],
            "footer_text": contact["footer_text"],
            "key_metrics": metrics,
            "spec_badges": badges,
        }

        if doc_type in {"offer", "freight-quote", "sales-proposal", "order-form"}:
            prefix = {"offer": "OF", "freight-quote": "FQ", "sales-proposal": "SP", "order-form": "BO"}[doc_type]
            base_title = {
                "offer": f"{name} Intermodal Rail Freight Offer",
                "freight-quote": f"{name} Corridor Freight Quote",
                "sales-proposal": f"{name} European Rail Logistics Proposal",
                "order-form": f"{name} Corridor Capacity Booking Form",
            }[doc_type]
            return PlannedDocumentSlotData(
                doc_type=doc_type,
                doc_number=f"{prefix}-2026-4410",
                valid_until_or_ref="Valid 30 days · Corridor DE–IT",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus(base_title),
                lead_paragraph=(
                    f"Binding intermodal rail freight quotation for electrified block-train capacity operated by {name} "
                    "between Duisburg Intermodal Terminal and Verona Quadrante Europa."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description="Electrified Intermodal Rail Traction: Duisburg – Verona",
                        specification="40ft High-Cube containers · 100% green rail traction · 80% lower CO₂ vs road",
                        quantity="24 TEU",
                        unit_price=f"{cur} 1,180.00",
                        total=f"{cur} 28,320.00",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description="Terminal Crane Handling & First/Last-Mile Drayage",
                        specification="Synchronized gantry transfer + container seal verification",
                        quantity="24 Moves",
                        unit_price=f"{cur} 210.00",
                        total=f"{cur} 5,040.00",
                    ),
                    DocumentLineItem(
                        pos="03",
                        description="24/7 Corridor Telemetry & ISO 14083 Emissions Certificate",
                        specification="Live GPS wagon tracking + audited Scope 3 carbon savings statement",
                        quantity="1 Lot",
                        unit_price=f"{cur} 640.00",
                        total=f"{cur} 640.00",
                    ),
                ],
                net_total=f"{cur} 34,000.00",
                vat_breakdown=f"Net {cur} 34,000.00 · Plus 19 % VAT {cur} 6,460.00 · Gross {cur} 40,460.00",
                amber_callout_note="Timetable Cutoff: Container gate-in closes 4 hours prior to scheduled 21:40 block-train departure.",
                terms_paragraph="Carriage governed by CIM Uniform Rules and European Rail Freight Conditions. Payment within 30 days net.",
                **common,
            )

        if doc_type == "invoice":
            return PlannedDocumentSlotData(
                doc_type="invoice",
                doc_number="RE-2026-9082",
                valid_until_or_ref="CIM Waybill WB-2026-7712",
                recipient_org=rec_org,
                recipient_contact="Logistics Accounting · Thomas Weber",
                recipient_address=rec_addr,
                title=_title_with_focus("Rail Freight Invoice"),
                lead_paragraph="Invoice for completed intermodal rail freight carriage Duisburg – Verona per CIM Waybill WB-2026-7712.",
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description="Intermodal Rail Traction: Duisburg – Verona (24 TEU)",
                        specification="Train #41820 · 100% electric traction · completed on schedule",
                        quantity="24 TEU",
                        unit_price=f"{cur} 1,180.00",
                        total=f"{cur} 28,320.00",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description="Terminal Crane Transfers & ISO 14083 CO₂ Statement",
                        specification="24 gantry moves + certified Scope 3 report issued",
                        quantity="1 Package",
                        unit_price=f"{cur} 5,680.00",
                        total=f"{cur} 5,680.00",
                    ),
                ],
                net_total=f"{cur} 40,460.00",
                vat_breakdown=f"Net {cur} 34,000.00 · 19 % VAT {cur} 6,460.00 · Gross Total {cur} 40,460.00",
                amber_callout_note="Payment Due: Within 30 days net (by 28 December 2026). Reference RE-2026-9082.",
                terms_paragraph="Performance date equals terminal handover date. Carbon savings certificate archived under Ref. CO2-2026-4410.",
                **common,
            )

        if doc_type in {"datasheet", "product-sheet"}:
            return PlannedDocumentSlotData(
                doc_type=doc_type,
                doc_number="TS-2026-CORR04",
                valid_until_or_ref="UIC 505-1 · Standard Gauge 1,435 mm",
                recipient_org=rec_org,
                recipient_contact="Supply Chain Engineering",
                recipient_address=rec_addr,
                title=_title_with_focus(f"{name} Intermodal Corridor & Rolling Stock Specification"),
                lead_paragraph=(
                    f"Operational and technical tariff specification for {name} trans-Alpine electric freight corridors "
                    "supporting high-volume industrial supply chains."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="R-01",
                        description="Standard Track Gauge & Loading Profile",
                        specification="UIC P400 intermodal clearance · Brenner & Gotthard axes",
                        quantity="1,435 mm",
                        unit_price="22.5 t axle load",
                        total="UIC Certified",
                    ),
                    DocumentLineItem(
                        pos="R-02",
                        description="Block-Train Payload & Length Capacity",
                        specification="Sggnss 80ft articulated container flat wagons",
                        quantity="740 m / 2,100 t",
                        unit_price="Up to 108 TEU",
                        total="Verified",
                    ),
                    DocumentLineItem(
                        pos="R-03",
                        description="Carbon Footprint Reduction vs Road Haulage",
                        specification="100% renewable traction electricity certification",
                        quantity="-80% CO₂e",
                        unit_price="ISO 14083",
                        total="Audited",
                    ),
                    DocumentLineItem(
                        pos="R-04",
                        description="Corridor Dispatch & Live Wagon Telemetry",
                        specification="GPS + shock/temperature sensor API feed",
                        quantity="24/7 Live",
                        unit_price="15 min polling",
                        total="Active",
                    ),
                ],
                net_total="Corridor Transit Time: 18 Hours Terminal-to-Terminal",
                amber_callout_note="Loading Constraint: Verify twist-lock engagement and gross container weight ≤ 30.48 t prior to gantry lift.",
                terms_paragraph="Full European network timetable and tariff appendices available through the Cargo Customer Portal.",
                **common,
            )

        if doc_type == "delivery-note":
            return PlannedDocumentSlotData(
                doc_type="delivery-note",
                doc_number="WB-2026-7712",
                valid_until_or_ref="Train #41820 · CIM Consignment",
                recipient_org=rec_org,
                recipient_contact="Verona Quadrante Terminal Handover",
                recipient_address="Via Sommacampagna 63 · 37137 Verona",
                title=_title_with_focus("Rail Freight Dispatch Manifest & Proof of Delivery"),
                lead_paragraph=(
                    f"Intermodal consignment handover manifest for {name} Block Train #41820 covering "
                    "24 TEU industrial cargo units dispatched from Duisburg."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description="40ft High-Cube Containers (Units #DBU-4401 to #DBU-4408)",
                        specification="Wagons 31-80-4556-101 to 104 · Seals Intact",
                        quantity="16 TEU",
                        unit_price="16 TEU",
                        total="Handed Over",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description="20ft Heavy Industrial Containers (Units #DBU-4409 to #DBU-4416)",
                        specification="Wagons 31-80-4556-105 to 106 · Seals Intact",
                        quantity="8 TEU",
                        unit_price="8 TEU",
                        total="Handed Over",
                    ),
                ],
                net_total="24 TEU · Gross Cargo 384.0 t · 0 Seal Exceptions",
                amber_callout_note="Terminal Verification: Confirm container seal numbers against CIM Waybill WB-2026-7712 before gate-out.",
                terms_paragraph="Consignment delivered under CIM international rail freight rules. Electronic POD archived in dispatch portal.",
                **common,
            )

        if doc_type == "quality-plan":
            return PlannedDocumentSlotData(
                doc_type="quality-plan",
                doc_number="QP-2026-RAIL-09",
                valid_until_or_ref="ECM Safety · ISO 14083",
                recipient_org=rec_org,
                recipient_contact="Corridor Safety & Operations QA",
                recipient_address=rec_addr,
                title=_title_with_focus("Rail Corridor Punctuality & Wagon Safety Control Plan"),
                lead_paragraph=(
                    f"Pre-departure safety, timetable punctuality, and emissions verification protocol for {name} "
                    "trans-European intermodal freight operations."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="S-01",
                        description="Pre-Departure Brake & Coupling Inspection",
                        specification="UIC 540 certified wagon examiner check",
                        quantity="100% Train",
                        unit_price="Zero defects",
                        total="Cleared · PASS",
                    ),
                    DocumentLineItem(
                        pos="S-02",
                        description="Container Twist-Lock & Seal Integrity Check",
                        specification="Terminal optical gate + seal log match",
                        quantity="24 TEU",
                        unit_price="100% match",
                        total="Verified · PASS",
                    ),
                    DocumentLineItem(
                        pos="S-03",
                        description="Corridor Timetable Adherence & Telemetry Feed",
                        specification="24/7 dispatch center ETA monitoring",
                        quantity="18 h transit",
                        unit_price="± 30 min window",
                        total="On Time · PASS",
                    ),
                ],
                net_total="Dispatch Clearance: 100% Safety & Timetable Verified",
                amber_callout_note="Safety Lock: No block train departs without signed wagon examiner release and verified load distribution.",
                terms_paragraph="Safety and telemetry audit logs retained per European Railway Agency (ERA) compliance standards.",
                **common,
            )

        if doc_type == "business-letter":
            return PlannedDocumentSlotData(
                doc_type="business-letter",
                doc_number="LT-2026-612",
                valid_until_or_ref="Corridor Management · Frankfurt / Berlin",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus("2027 Timetable Allocation & Electrified Corridor Capacity"),
                salutation="Dear Mr Weber,",
                body_paragraphs=[
                    f"Thank you for expanding your intermodal rail freight volumes on {name}'s Duisburg–Verona corridor. Shifting 24 TEU weekly onto electrified rail has already cut your corridor Scope 3 freight emissions by 80% compared to road haulage.",
                    "Ahead of the upcoming annual European timetable change, we have reserved three guaranteed weekly block-train departures with synchronized gantry transfer slots and live GPS wagon telemetry.",
                    "Please confirm your Q1 2027 container allocation by 14 December so our dispatch office can finalize terminal gate-in windows and issue your annual ISO 14083 carbon savings forecast.",
                ],
                closing_signoff="Kind regards,",
                amber_callout_note="Timetable Confirmation Deadline: Confirm Q1 2027 slot allocation by 14 December 2026.",
                **common,
            )

        if doc_type == "email-signature":
            return PlannedDocumentSlotData(
                doc_type="email-signature",
                doc_number="SIG-DB",
                title=f"{name} — Email Signature",
                lead_paragraph="European rail transport, intermodal freight logistics, and railway infrastructure.",
                **common,
            )

        # one-pager / brochure
        return PlannedDocumentSlotData(
            doc_type=doc_type,
            doc_number="BR-2026-DB",
            valid_until_or_ref="European Rail Logistics Brief",
            title=_title_with_focus(f"{name} — Sustainable European Rail & Intermodal Logistics"),
            lead_paragraph=summary_text,
            line_items=[
                DocumentLineItem(
                    pos="01",
                    description="Trans-European Electrified Corridors",
                    specification="Direct intermodal block trains linking industrial hubs, seaports, and Alpine rail axes.",
                    total="100% EU",
                ),
                DocumentLineItem(
                    pos="02",
                    description="Verified Climate-Positive Freight",
                    specification="80% lower CO₂ emissions vs road haulage backed by ISO 14083 audited Scope 3 reporting.",
                    total="-80% CO₂",
                ),
                DocumentLineItem(
                    pos="03",
                    description="24/7 Corridor Telemetry & Dispatch",
                    specification="Real-time wagon tracking, synchronized terminal cranes, and seamless CIM documentation.",
                    total="24/7 Live",
                ),
            ],
            amber_callout_note="Climate Logistics Advantage: Every electrified block train removes up to 52 heavy trucks from European motorways.",
            terms_paragraph=f"Request corridor schedules and freight tariffs via {contact['sender_email']} · {contact['website']}.",
            **common,
        )

    # ── 4B. NON-CNC INDUSTRIAL / ENERGY / ROBOTICS / ENGINEERING ─────────────────────────
    if ctx.is_industrial:
        rec_org = "Enterprise Operations Partner"
        rec_contact = "Procurement & Asset Management"
        rec_addr = "Partner Operations Headquarters"
        common = {
            "sender_name": contact["sender_name"],
            "sender_role": contact["sender_role"],
            "sender_email": contact["sender_email"],
            "sender_phone": contact["sender_phone"],
            "sender_website": contact["website"],
            "footer_text": contact["footer_text"],
            "key_metrics": metrics,
            "spec_badges": badges,
        }
        offerings = list(cp.flagship_offerings) if cp and cp.flagship_offerings else []
        sector_cat = (
            (brand.onboarding.sector.category if brand.onboarding and brand.onboarding.sector and brand.onboarding.sector.category else "")
            or (brand.identity.keywords[0] if brand.identity.keywords else name)
        ).strip()
        primary_offering = (
            (offerings[0].name if offerings and offerings[0].name else "")
            or (pillars[0].title if pillars and pillars[0].title else f"{sector_cat} Core System")
        )
        primary_spec = (
            (offerings[0].key_specs[0] if offerings and offerings[0].key_specs else "")
            or (pillars[0].value_claim if pillars and pillars[0].value_claim else summary_text)
        )
        secondary_offering = (
            (offerings[1].name if len(offerings) > 1 and offerings[1].name else "")
            or (pillars[1].title if len(pillars) > 1 and pillars[1].title else f"{sector_cat} Diagnostics & Telemetry")
        )
        secondary_spec = (
            (offerings[1].key_specs[0] if len(offerings) > 1 and offerings[1].key_specs else "")
            or (
                pillars[1].value_claim
                if len(pillars) > 1 and pillars[1].value_claim
                else "Calibrated field analytics, auditable reporting & technical integration"
            )
        )
        tertiary_offering = (
            (offerings[2].name if len(offerings) > 2 and offerings[2].name else "")
            or (pillars[2].title if len(pillars) > 2 and pillars[2].title else "Field Commissioning & Quality Handover")
        )
        tertiary_spec = (
            (offerings[2].key_specs[0] if len(offerings) > 2 and offerings[2].key_specs else "")
            or (
                pillars[2].value_claim
                if len(pillars) > 2 and pillars[2].value_claim
                else "Site acceptance testing, operator enablement & compliance dossier"
            )
        )
        m0_val = metrics[0]["value"] if metrics else "99.5%"
        m0_lbl = metrics[0]["label"] if metrics else "Operational Reliability"
        m1_val = metrics[1]["value"] if len(metrics) > 1 else "ISO-Aligned"
        m2_val = metrics[2]["value"] if len(metrics) > 2 else "Turnkey"

        if doc_type in {"offer", "sales-proposal", "order-form", "freight-quote"}:
            prefix = {"offer": "OF", "sales-proposal": "SP", "order-form": "OR", "freight-quote": "FQ"}[doc_type]
            base_title = {
                "offer": f"{name} Commercial Offer",
                "sales-proposal": f"{name} Technical & Commercial Proposal",
                "order-form": f"{name} Deployment Order Form",
                "freight-quote": f"{name} Field Mobilization & Dispatch Quote",
            }[doc_type]
            focus_clause = f" scoped to {_smart_trim_doc(focus, 72)}" if focus else ""
            return PlannedDocumentSlotData(
                doc_type=doc_type,
                doc_number=f"{prefix}-2026-0418",
                valid_until_or_ref="28 December 2026",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus(base_title),
                lead_paragraph=(
                    f"Thank you for your enquiry. Below is our structured commercial offer from {name}{focus_clause}, "
                    f"covering {_smart_trim_doc(primary_offering, 56)}, technical verification, and turnkey field handover."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description=_smart_trim_doc(f"{primary_offering} — Core Deployment", 72),
                        specification=_smart_trim_doc(primary_spec, 96),
                        quantity="1",
                        unit_price=f"{cur} 28,500.00",
                        total=f"{cur} 28,500.00",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description=_smart_trim_doc(secondary_offering, 72),
                        specification=_smart_trim_doc(secondary_spec, 96),
                        quantity="1",
                        unit_price=f"{cur} 14,000.00",
                        total=f"{cur} 14,000.00",
                    ),
                    DocumentLineItem(
                        pos="03",
                        description=_smart_trim_doc(tertiary_offering, 72),
                        specification=_smart_trim_doc(tertiary_spec, 96),
                        quantity="1",
                        unit_price=f"{cur} 6,500.00",
                        total=f"{cur} 6,500.00",
                    ),
                ],
                net_total=f"{cur} 49,000.00",
                vat_breakdown=f"Net {cur} 49,000.00 · Plus 19 % VAT {cur} 9,310.00 · Gross {cur} 58,310.00",
                amber_callout_note=(
                    "Offer Validity: Valid for 30 days. Deployment timeline and mobilization milestones "
                    "confirmed upon purchase order receipt."
                ),
                terms_paragraph=(
                    f"Payment within 30 days net without deduction. Scope, field verification checkpoints, "
                    f"and operational handover follow {name}'s standard commercial and quality governance terms."
                ),
                **common,
            )

        if doc_type == "invoice":
            return PlannedDocumentSlotData(
                doc_type="invoice",
                doc_number="INV-2026-1108",
                valid_until_or_ref="Order OF-2026-0418 · DN-2026-0418",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus("Commercial Invoice"),
                lead_paragraph=(
                    f"Milestone invoice for commissioned {name} systems and verification deliverables "
                    "per Commercial Offer OF-2026-0418."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description=_smart_trim_doc(f"{primary_offering} — Milestone 1 Deployment", 72),
                        specification="Commissioned & accepted per Ref. OF-2026-0418",
                        quantity="1",
                        unit_price=f"{cur} 28,500.00",
                        total=f"{cur} 28,500.00",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description=_smart_trim_doc(f"{secondary_offering} — Verification Package", 72),
                        specification="Signed calibration & diagnostics handover dossier",
                        quantity="1",
                        unit_price=f"{cur} 14,000.00",
                        total=f"{cur} 14,000.00",
                    ),
                ],
                net_total=f"{cur} 50,575.00",
                vat_breakdown=f"Net {cur} 42,500.00 · 19 % VAT {cur} 8,075.00 · Gross Total {cur} 50,575.00",
                amber_callout_note="Payment Due: Within 30 days net without deduction (by 28 December 2026).",
                terms_paragraph=(
                    f"Performance date equals site acceptance date. Please quote Invoice INV-2026-1108 "
                    f"on all remittances to {contact['legal_name']}."
                ),
                **common,
            )

        if doc_type in {"datasheet", "product-sheet"}:
            return PlannedDocumentSlotData(
                doc_type=doc_type,
                doc_number="DS-2026-01",
                valid_until_or_ref=f"Rev. 1.0 · {_smart_trim_doc(sector_cat, 28)}",
                recipient_org=rec_org,
                recipient_contact="Technical Engineering & Asset Integrity",
                recipient_address=rec_addr,
                title=_title_with_focus(f"Technical Datasheet — {_smart_trim_doc(primary_offering, 48)}"),
                lead_paragraph=summary_text,
                line_items=[
                    DocumentLineItem(
                        pos="P-01",
                        description=_smart_trim_doc(primary_offering, 56),
                        specification=_smart_trim_doc(primary_spec, 80),
                        quantity=m0_val,
                        unit_price="Field Spec",
                        total="Verified",
                    ),
                    DocumentLineItem(
                        pos="P-02",
                        description=_smart_trim_doc(secondary_offering, 56),
                        specification=_smart_trim_doc(secondary_spec, 80),
                        quantity=m1_val,
                        unit_price="Auditable QA",
                        total="Certified",
                    ),
                    DocumentLineItem(
                        pos="P-03",
                        description=_smart_trim_doc(tertiary_offering, 56),
                        specification=_smart_trim_doc(tertiary_spec, 80),
                        quantity=m2_val,
                        unit_price="Site Ready",
                        total="Released",
                    ),
                    DocumentLineItem(
                        pos="P-04",
                        description="Data Handover & Telemetry Export",
                        specification="Structured diagnostic reports, timestamped logs & API integration",
                        quantity="100% Traceable",
                        unit_price="ISO Aligned",
                        total="Compliant",
                    ),
                ],
                net_total=f"{name} · Field-Ready Technical Specification",
                amber_callout_note=(
                    f"Engineering Standard: Every {_smart_trim_doc(sector_cat.lower(), 36)} deployment "
                    f"completes pre-handover calibration and documented acceptance verification."
                ),
                terms_paragraph=(
                    f"Integration blueprints, telemetry schemas, and site-readiness checklists available "
                    f"via {contact['sender_email']} · {contact['website']}."
                ),
                **common,
            )

        if doc_type == "delivery-note":
            return PlannedDocumentSlotData(
                doc_type="delivery-note",
                doc_number="DN-2026-0418",
                valid_until_or_ref="Order OF-2026-0418 · Field Dispatch",
                recipient_org=rec_org,
                recipient_contact="Site Operations & Logistics Receiving",
                recipient_address=rec_addr,
                title=_title_with_focus("Equipment Dispatch & Handover Manifest"),
                lead_paragraph=(
                    f"Shipment accompanies Order OF-2026-0418. All {name} field systems and diagnostic "
                    "packages have passed pre-dispatch calibration and acceptance verification."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="01",
                        description=_smart_trim_doc(f"{primary_offering} — Field Unit Assembly", 64),
                        specification="Serialised & calibrated · Pre-dispatch checklist enclosed",
                        quantity="1 System",
                        unit_price="1 System",
                        total="QA Released",
                    ),
                    DocumentLineItem(
                        pos="02",
                        description=_smart_trim_doc(f"{secondary_offering} — Commissioning Kit", 64),
                        specification="Sensor calibration dossier + operator handover manual",
                        quantity="1 Kit",
                        unit_price="1 Kit",
                        total="QA Released",
                    ),
                ],
                net_total="2 Calibrated Packages · Pre-Dispatch Verified",
                amber_callout_note=(
                    "Receiving Notice: Calibration certificates and site acceptance checklists are "
                    "enclosed in Dispatch Pouch #1."
                ),
                terms_paragraph=(
                    "Inspect transit cases upon delivery and report any shipping discrepancy within "
                    "5 business days of site receipt."
                ),
                **common,
            )

        if doc_type == "quality-plan":
            return PlannedDocumentSlotData(
                doc_type="quality-plan",
                doc_number="QP-2026-01",
                valid_until_or_ref="ISO-Aligned · Field QA Control",
                recipient_org=rec_org,
                recipient_contact="Quality Assurance & Technical Operations",
                recipient_address=rec_addr,
                title=_title_with_focus(f"{name} — Quality Assurance & Acceptance Plan"),
                lead_paragraph=(
                    f"Verification and release control plan governing {name} hardware, diagnostics, "
                    "and field execution prior to operational handover."
                ),
                line_items=[
                    DocumentLineItem(
                        pos="Q-01",
                        description=_smart_trim_doc(f"{primary_offering} Functional Verification", 56),
                        specification="Pre-deployment diagnostic bench & calibration test",
                        quantity=m0_val,
                        unit_price="Zero critical faults",
                        total="Verified · PASS",
                    ),
                    DocumentLineItem(
                        pos="Q-02",
                        description="Environmental & Operational Endurance Check",
                        specification="Field readiness, safety interlocks & telemetry link audit",
                        quantity="100% Units",
                        unit_price="Documented Spec",
                        total="Cleared · PASS",
                    ),
                    DocumentLineItem(
                        pos="Q-03",
                        description=_smart_trim_doc(secondary_offering, 56),
                        specification="Independent technical review & report accuracy audit",
                        quantity="100% Scope",
                        unit_price="ISO Aligned",
                        total="Approved · PASS",
                    ),
                    DocumentLineItem(
                        pos="Q-04",
                        description="Site Acceptance & Handover Sign-Off",
                        specification="Joint commissioning walkthrough & archive release",
                        quantity="Signed Gate",
                        unit_price="Full Traceability",
                        total="Released · PASS",
                    ),
                ],
                net_total="100% Released for Field Deployment",
                amber_callout_note=(
                    "Verification Lock: All field units and diagnostic packages pass documented "
                    "pre-deployment calibration prior to release."
                ),
                terms_paragraph=(
                    "Digital calibration logs and acceptance protocols are archived under full "
                    "partner audit traceability."
                ),
                **common,
            )

        if doc_type == "business-letter":
            return PlannedDocumentSlotData(
                doc_type="business-letter",
                doc_number="BL-2026-0418",
                valid_until_or_ref=f"Ref: {_smart_trim_doc(sector_cat, 30)} Scope",
                recipient_org=rec_org,
                recipient_contact=rec_contact,
                recipient_address=rec_addr,
                title=_title_with_focus("Deployment Readiness & Technical Scope Confirmation"),
                salutation="Dear Operations & Procurement Team,",
                body_paragraphs=[
                    f"Thank you for sharing your operational requirements with {name}. Our engineering team has reviewed the site brief and confirmed readiness for {_smart_trim_doc(primary_offering, 64)}.",
                    f"{summary_text} Our delivery scope integrates {_smart_trim_doc(secondary_offering, 56)} and {_smart_trim_doc(tertiary_offering, 56)} under single-point accountability with clear verification checkpoints.",
                    "Please confirm your preferred mobilization window so we can finalize engineering resource allocation and issue the detailed site-readiness schedule.",
                ],
                closing_signoff="Yours sincerely,",
                amber_callout_note=(
                    "Mobilization Window: Confirm target deployment dates to lock engineering team "
                    "and calibrated hardware allocation."
                ),
                **common,
            )

        if doc_type == "email-signature":
            return PlannedDocumentSlotData(
                doc_type="email-signature",
                doc_number="SIG-01",
                title=f"{name} — Email Signature",
                lead_paragraph=brand.identity.tagline or _smart_trim_doc(summary_text, 96),
                **common,
            )

        # one-pager / brochure
        pillar_items = [
            DocumentLineItem(
                pos=f"0{idx + 1}",
                description=p.title,
                specification=p.value_claim,
                total=p.example_metric or (metrics[idx]["value"] if idx < len(metrics) else "Verified"),
            )
            for idx, p in enumerate(pillars[:3])
        ]
        if not pillar_items:
            pillar_items = [
                DocumentLineItem(pos="01", description=primary_offering, specification=_smart_trim_doc(primary_spec, 110), total=m0_val),
                DocumentLineItem(pos="02", description=secondary_offering, specification=_smart_trim_doc(secondary_spec, 110), total=m1_val),
                DocumentLineItem(pos="03", description=tertiary_offering, specification=_smart_trim_doc(tertiary_spec, 110), total=m2_val),
            ]
        return PlannedDocumentSlotData(
            doc_type=doc_type,
            doc_number="OP-2026-01",
            valid_until_or_ref=f"{_smart_trim_doc(sector_cat, 26)} Capability Brief",
            title=_title_with_focus(f"{name} — {_smart_trim_doc(brand.identity.tagline or primary_offering, 54)}"),
            lead_paragraph=summary_text,
            line_items=pillar_items,
            amber_callout_note=(
                f"Engineering Standard: {m0_val} {m0_lbl} · {m1_val} QA · {m2_val} Field Execution."
            ),
            terms_paragraph=(
                f"Contact {contact['sender_email']} · {contact['website']} for a scoped technical "
                "briefing and commercial proposal."
            ),
            **common,
        )

    # ── 5. STRUCTURAL ENGINEERING / ARCHITECTURE (e.g. Kessler) OR GENERAL ENTERPRISE ───
    is_arch = _is_architecture_or_structural(brand)
    kw = brand.identity.keywords or []
    kw1 = kw[0] if len(kw) > 0 else "Core Advisory & Architecture"
    kw2 = kw[1] if len(kw) > 1 else "Engineering & Technical Verification"
    kw3 = kw[2] if len(kw) > 2 else "Execution Review & Quality Assurance"

    raw_aud = (brand.identity.target_audience or "").strip()
    primary_aud = re.split(r"[,;(]", raw_aud)[0].strip() if len(raw_aud) > 48 else raw_aud
    rec_org = (
        "Kantonales Tiefbauamt Zürich"
        if is_arch
        else _smart_trim_doc(primary_aud or "Enterprise Partner Organization", 48)
    )
    rec_contact = "Dipl. Ing. Martin Keller, Infrastructure Projects" if is_arch else "Executive & Procurement Office"
    rec_addr = "Walcheplatz 2 · 8090 Zürich" if is_arch else "Partner Operations Headquarters"

    common = {
        "sender_name": contact["sender_name"],
        "sender_role": contact["sender_role"],
        "sender_email": contact["sender_email"],
        "sender_phone": contact["sender_phone"],
        "sender_website": contact["website"],
        "footer_text": contact["footer_text"],
        "key_metrics": metrics,
        "spec_badges": badges,
    }

    if doc_type in {"offer", "sales-proposal", "order-form", "freight-quote"}:
        prefix = {"offer": "OF", "sales-proposal": "SP", "order-form": "OR", "freight-quote": "FQ"}[doc_type]
        base_title = "Fee Offer / Honorarangebot" if is_arch and doc_type == "offer" else DOC_TYPE_LABELS[doc_type]
        if is_arch:
            items = [
                DocumentLineItem(
                    pos="01",
                    description=f"Phase 31–32: {kw1} — Concept & Structural Modeling",
                    specification="Preliminary finite-element load modeling & span optimization",
                    quantity="1 Phase",
                    unit_price=f"{cur} 18,500.00",
                    total=f"{cur} 18,500.00",
                ),
                DocumentLineItem(
                    pos="02",
                    description=f"Phase 33: {kw2} — Verification & Code Documentation",
                    specification="Full SIA 260 / 261 / 265 calculation dossier & peer check",
                    quantity="1 Dossier",
                    unit_price=f"{cur} 24,000.00",
                    total=f"{cur} 24,000.00",
                ),
                DocumentLineItem(
                    pos="03",
                    description=f"Phase 51–52: {kw3} — Execution Drawings & Site QA",
                    specification="Reinforcement / timber connector details + on-site inspection",
                    quantity="1 Phase",
                    unit_price=f"{cur} 14,500.00",
                    total=f"{cur} 14,500.00",
                ),
            ]
            net_tot = f"{cur} 57,000.00"
            vat_line = f"Net {cur} 57,000.00 · Plus 8.1 % VAT {cur} 4,617.00 · Gross {cur} 61,617.00"
            callout = "Fee Validity: Valid for 60 days per SIA 103 fee schedule. BIM IFC 4.3 coordination model included."
            terms = "Invoicing per completed SIA project phase; payment within 30 days net. All calculations executed to SIA 260 standards."
        else:
            offerings = list(cp.flagship_offerings) if cp and cp.flagship_offerings else []
            item1_desc = (
                (offerings[0].name if offerings and offerings[0].name else "")
                or (pillars[0].title if pillars and pillars[0].title else f"{name} — {kw1}")
            )
            item1_spec = (
                (offerings[0].key_specs[0] if offerings and offerings[0].key_specs else "")
                or (pillars[0].value_claim if pillars and pillars[0].value_claim else f"Scoped to {name} verified delivery standards")
            )
            item2_desc = (
                (offerings[1].name if len(offerings) > 1 and offerings[1].name else "")
                or (pillars[1].title if len(pillars) > 1 and pillars[1].title else f"{name} — {kw2}")
            )
            item2_spec = (
                (offerings[1].key_specs[0] if len(offerings) > 1 and offerings[1].key_specs else "")
                or (
                    pillars[1].value_claim
                    if len(pillars) > 1 and pillars[1].value_claim
                    else "Dedicated program setup, quality alignment & partner review"
                )
            )
            item3_desc = (
                (offerings[2].name if len(offerings) > 2 and offerings[2].name else "")
                or (pillars[2].title if len(pillars) > 2 and pillars[2].title else f"Quality Assurance & {kw3}")
            )
            item3_spec = (
                (offerings[2].key_specs[0] if len(offerings) > 2 and offerings[2].key_specs else "")
                or (
                    pillars[2].value_claim
                    if len(pillars) > 2 and pillars[2].value_claim
                    else "Verified quality checks, onboarding & recurring delivery support"
                )
            )
            items = [
                DocumentLineItem(
                    pos="01",
                    description=_smart_trim_doc(item1_desc, 72),
                    specification=_smart_trim_doc(item1_spec, 96),
                    quantity="1 Program",
                    unit_price=f"{cur} 12,000.00",
                    total=f"{cur} 12,000.00",
                ),
                DocumentLineItem(
                    pos="02",
                    description=_smart_trim_doc(item2_desc, 72),
                    specification=_smart_trim_doc(item2_spec, 96),
                    quantity="1 Lot",
                    unit_price=f"{cur} 16,500.00",
                    total=f"{cur} 16,500.00",
                ),
                DocumentLineItem(
                    pos="03",
                    description=_smart_trim_doc(item3_desc, 72),
                    specification=_smart_trim_doc(item3_spec, 96),
                    quantity="1 Pack",
                    unit_price=f"{cur} 4,500.00",
                    total=f"{cur} 4,500.00",
                ),
            ]
            net_tot = f"{cur} 33,000.00"
            vat_line = f"Net {cur} 33,000.00 · Plus applicable VAT"
            callout = f"Validity Notice: Offer valid for 30 days. All deliverables follow {name}'s confirmed quality and governance standards."
            terms = "Payment within 30 days net upon milestone sign-off. Detailed schedule confirmed upon purchase order receipt."

        return PlannedDocumentSlotData(
            doc_type=doc_type,
            doc_number=f"{prefix}-2026-0104",
            valid_until_or_ref="Valid 30 days",
            recipient_org=rec_org,
            recipient_contact=rec_contact,
            recipient_address=rec_addr,
            title=_title_with_focus(base_title),
            lead_paragraph=summary_text,
            line_items=items,
            net_total=net_tot,
            vat_breakdown=vat_line,
            amber_callout_note=callout,
            terms_paragraph=terms,
            **common,
        )

    if doc_type == "invoice":
        return PlannedDocumentSlotData(
            doc_type="invoice",
            doc_number="INV-2026-0304",
            valid_until_or_ref="Contract Ref. OF-2026-0104",
            recipient_org=rec_org,
            recipient_contact=rec_contact,
            recipient_address=rec_addr,
            title=_title_with_focus("Invoice"),
            lead_paragraph=f"Milestone invoice for completed {name} deliverables under Reference OF-2026-0104.",
            line_items=[
                DocumentLineItem(
                    pos="01",
                    description=f"{kw1} — Milestone 1 Completed",
                    specification="Verified delivery & client acceptance signed",
                    quantity="1",
                    unit_price=f"{cur} 18,500.00",
                    total=f"{cur} 18,500.00",
                ),
                DocumentLineItem(
                    pos="02",
                    description=f"{kw2} — Verification Package",
                    specification="Technical documentation & compliance review",
                    quantity="1",
                    unit_price=f"{cur} 9,500.00",
                    total=f"{cur} 9,500.00",
                ),
            ],
            net_total=f"{cur} 28,000.00",
            vat_breakdown=f"Net {cur} 28,000.00 · Plus statutory VAT",
            amber_callout_note="Payment Due: Within 30 days net (by 28 December 2026). Reference INV-2026-0304.",
            terms_paragraph="Please quote invoice number on all bank transfers.",
            **common,
        )

    if doc_type in {"datasheet", "product-sheet"}:
        return PlannedDocumentSlotData(
            doc_type=doc_type,
            doc_number="DS-2026-01",
            valid_until_or_ref="Rev. 1.0 · Technical Brief",
            recipient_org=rec_org,
            recipient_contact="Technical Review Board",
            recipient_address=rec_addr,
            title=_title_with_focus(f"{name} — Technical Specification Sheet"),
            lead_paragraph=summary_text,
            line_items=[
                DocumentLineItem(pos="T-01", description=kw1, specification="Primary capability specification", quantity="Standard", unit_price="Verified", total="Compliant"),
                DocumentLineItem(pos="T-02", description=kw2, specification="Code & engineering verification", quantity="100%", unit_price="Audited", total="Certified"),
                DocumentLineItem(pos="T-03", description=kw3, specification="Lifecycle performance & QA", quantity="Full Scope", unit_price="Monitored", total="Approved"),
            ],
            net_total="Verified Specification Release",
            amber_callout_note=f"Technical Standard: Every deliverable adheres to {name}'s verified compliance and engineering criteria.",
            terms_paragraph="Detailed engineering appendices and digital models available upon request.",
            **common,
        )

    if doc_type == "delivery-note":
        return PlannedDocumentSlotData(
            doc_type="delivery-note",
            doc_number="DN-2026-0112",
            valid_until_or_ref="Order OF-2026-0104",
            recipient_org=rec_org,
            recipient_contact=rec_contact,
            recipient_address=rec_addr,
            title=_title_with_focus("Deliverable Handover & Dispatch Manifest"),
            lead_paragraph=f"Official handover manifest confirming delivery of verified {name} workstreams.",
            line_items=[
                DocumentLineItem(pos="01", description=f"{kw1} — Release Package", specification="Revision 1.0 · Verified", quantity="1 Set", unit_price="1 Set", total="Approved"),
                DocumentLineItem(pos="02", description=f"{kw2} — Verification Dossier", specification="Signed compliance report", quantity="1 Set", unit_price="1 Set", total="Approved"),
            ],
            net_total="2 Verified Release Packages · 100% Complete",
            amber_callout_note="Handover Notice: Review enclosed verification logs and confirm acceptance within 5 business days.",
            terms_paragraph="All deliverables archived under standard retention and revision control.",
            **common,
        )

    if doc_type == "quality-plan":
        return PlannedDocumentSlotData(
            doc_type="quality-plan",
            doc_number="QP-2026-01",
            valid_until_or_ref="QA Control Plan v1.0",
            recipient_org=rec_org,
            recipient_contact="Quality & Governance Lead",
            recipient_address=rec_addr,
            title=_title_with_focus(f"{name} — Quality Assurance Control Plan"),
            lead_paragraph=f"Structured verification gates governing {name} deliverables from design through final sign-off.",
            line_items=[
                DocumentLineItem(pos="Q-01", description=kw1, specification="Independent technical peer review", quantity="100%", unit_price="Zero defects", total="Verified · PASS"),
                DocumentLineItem(pos="Q-02", description=kw2, specification="Standards & code compliance audit", quantity="100%", unit_price="Mandatory", total="Verified · PASS"),
                DocumentLineItem(pos="Q-03", description=kw3, specification="Final acceptance walkthrough", quantity="100%", unit_price="Signed gate", total="Released · PASS"),
            ],
            net_total="QA Status: 100% Verified & Released",
            amber_callout_note="Release Lock: All verification gates must record PASS prior to client handover.",
            terms_paragraph="Signed quality protocols are archived for audit traceability.",
            **common,
        )

    if doc_type == "business-letter":
        return PlannedDocumentSlotData(
            doc_type="business-letter",
            doc_number="LT-2026-0104",
            valid_until_or_ref="Executive Correspondence",
            recipient_org=rec_org,
            recipient_contact=rec_contact,
            recipient_address=rec_addr,
            title=_title_with_focus(f"Project Scope Confirmation — {kw1}"),
            salutation=f"Dear {rec_contact.split(',')[0]},",
            body_paragraphs=[
                f"Thank you for engaging {name} regarding {kw1.lower()}. We have reviewed the project brief and confirmed our full technical capacity to deliver on your target timeline.",
                f"Our team will structure the engagement around {kw2.lower()} and {kw3.lower()}, providing transparent milestone documentation and verifiable quality checkpoints at every stage.",
                "We look forward to confirming the kickoff schedule and initiating work with your technical leads next week.",
            ],
            closing_signoff="Yours sincerely,",
            amber_callout_note="Kickoff Schedule: Please confirm preferred review date so we can assign project leads.",
            **common,
        )

    if doc_type == "email-signature":
        return PlannedDocumentSlotData(
            doc_type="email-signature",
            doc_number="SIG-01",
            title=f"{name} — Email Signature",
            lead_paragraph=brand.identity.tagline or _smart_trim_doc(summary_text, 96),
            **common,
        )

    # one-pager / brochure
    return PlannedDocumentSlotData(
        doc_type=doc_type,
        doc_number="OP-2026-01",
        valid_until_or_ref="Executive Overview",
        title=_title_with_focus(f"{name} — {brand.identity.tagline or kw1}"),
        lead_paragraph=summary_text,
        line_items=[
            DocumentLineItem(pos="01", description=kw1, specification=f"Core capability engineered to {name} standards.", total=metrics[0]["value"] if metrics else "Verified"),
            DocumentLineItem(pos="02", description=kw2, specification="Rigorous technical verification and transparent milestones.", total=metrics[1]["value"] if len(metrics) > 1 else "100%"),
            DocumentLineItem(pos="03", description=kw3, specification="End-to-end delivery reliability with executive accountability.", total=metrics[2]["value"] if len(metrics) > 2 else "On Time"),
        ],
        amber_callout_note=f"Partner Commitment: Verifiable delivery quality across every {name} engagement.",
        terms_paragraph=f"Contact {contact['sender_email']} · {contact['website']} for detailed technical proposals.",
        **common,
    )


def _render_document_logo(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    eff_heading: str,
    *,
    dark_surface: bool = False,
    compact: bool = False,
) -> str:
    """Embed the brand's real sanitized SVG logo (or base64 raster / crisp inline vector fallback)."""
    assets = brand.visuals.assets
    logo_ref = (assets.logo_dark or assets.logo_light) if dark_surface else (assets.logo_light or assets.logo_dark)
    local_file = resolve_local_asset_path(logo_ref)

    cls = "logo logo-svg logo-compact" if compact else "logo logo-svg"
    if local_file is not None:
        suffix = local_file.suffix.lower()
        if suffix == ".svg":
            svg_raw = local_file.read_text(encoding="utf-8").strip()
            svg_clean = _sanitize_inline_svg(brand, ctx, svg_raw, eff_heading)
            return f'<div class="{cls}">{svg_clean}</div>'
        if suffix in {".png", ".jpg", ".jpeg", ".webp"}:
            mime = {".png": "image/png", ".webp": "image/webp"}.get(suffix, "image/jpeg")
            b64 = base64.b64encode(local_file.read_bytes()).decode("ascii")
            return f'<div class="{cls}"><img src="data:{mime};base64,{b64}" alt="{_esc(brand.identity.name)}" /></div>'

    # Crisp inline SVG wordmark fallback (never an empty square div!)
    c = brand.visuals.colors
    mark_fill = ctx.on_dark_surface_hex if dark_surface else c.primary
    text_fill = ctx.on_dark_surface_hex if dark_surface else best_contrast_text(c.background, brand, min_ratio=4.5)
    initial = _esc((brand.identity.name[:1] or "M").upper())
    mark_text_fill = ctx.dark_surface_hex if dark_surface else ctx.on_primary_hex
    rx = "8" if ctx.is_editorial_modern else "0"
    width = max(160, 56 + len(brand.identity.name) * 14)
    svg_fallback = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} 40" width="{width}" height="40" '
        f'preserveAspectRatio="xMidYMid meet" role="img" aria-label="{_esc(brand.identity.name)}">'
        f'<rect x="2" y="4" width="32" height="32" rx="{rx}" fill="{mark_fill}"/>'
        f'<text x="18" y="25.5" text-anchor="middle" font-family="{_esc(eff_heading)}, Inter, sans-serif" font-size="18" font-weight="700" fill="{mark_text_fill}">{initial}</text>'
        f'<text x="44" y="27" font-family="{_esc(eff_heading)}, Inter, sans-serif" font-size="20" font-weight="700" letter-spacing="-0.02em" fill="{text_fill}">{_esc(brand.identity.name)}</text>'
        f"</svg>"
    )
    return f'<div class="{cls}">{_sanitize_inline_svg(brand, ctx, svg_fallback, eff_heading)}</div>'


def _render_datasheet_schematic_svg(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    slots: PlannedDocumentSlotData,
    eff_heading: str,
) -> str:
    """Render a brand-aware technical/architecture SVG figure for `datasheet` / `product-sheet`.

    Lazy-imports `generate_branded_svg` from `src.generators.svg_studio` inside `try/except`,
    falling back to a clean, flat-token domain-grounded inline vector schematic (zero AI-slop).
    """
    try:
        from src.generators.svg_studio import generate_branded_svg  # type: ignore[import-not-found]

        svg_result = generate_branded_svg(
            brand=brand,
            prompt=f"Clean technical schematic diagram for {brand.identity.name}: {slots.title}",
            kind="diagram",
        )
        raw_svg = ""
        if isinstance(svg_result, str):
            raw_svg = svg_result
        elif hasattr(svg_result, "svg_content") and svg_result.svg_content:
            raw_svg = str(svg_result.svg_content)
        elif isinstance(svg_result, dict) and svg_result.get("svg_content"):
            raw_svg = str(svg_result["svg_content"])
        if raw_svg.strip().startswith("<svg") and "<linearGradient" not in raw_svg and "<radialGradient" not in raw_svg:
            return _sanitize_inline_svg(brand, ctx, raw_svg.strip(), eff_heading)
    except Exception as exc:  # noqa: BLE001
        logger.debug("Optional svg_studio unavailable, using inline vector schematic: %s", exc)

    c = brand.visuals.colors
    bg = c.surface if c.surface.upper() != c.background.upper() else c.background
    panel = c.background
    pri = c.primary
    sec = c.secondary
    acc = c.accent
    avoid_set = {hx.strip().upper() for hx in ctx.avoid_colors if hx and hx.strip()}
    ink = best_contrast_text(panel, brand, min_ratio=4.5)
    muted = _ensure_accessible_muted_ink(c.text_secondary, panel, ink, avoid_set)
    if contrast_ratio(muted, bg) < 4.5:
        muted = _ensure_accessible_muted_ink(muted, bg, ink, avoid_set)
    border = ctx.border_hex
    on_pri = ctx.on_primary_hex
    on_acc = ctx.on_accent_hex
    rx = "10" if ctx.is_editorial_modern else "0"
    font = _esc(eff_heading)

    if is_cnc_machining_brand(brand):
        svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 156" width="680" height="156" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Precision CNC Assembly Schematic">
  <rect x="0.5" y="0.5" width="679" height="155" rx="{rx}" fill="{bg}" stroke="{border}" stroke-width="1"/>
  <line x1="20" y1="78" x2="455" y2="78" stroke="{pri}" stroke-width="0.9" stroke-dasharray="8 4 2 4"/>
  <!-- Outer Housing Envelope -->
  <rect x="115" y="28" width="210" height="100" fill="{panel}" stroke="{ink}" stroke-width="1.6"/>
  <rect x="135" y="42" width="170" height="72" fill="{bg}" stroke="{sec}" stroke-width="1"/>
  <!-- Precision Drive Shaft -->
  <rect x="44" y="56" width="368" height="44" fill="{panel}" stroke="{ink}" stroke-width="1.8"/>
  <rect x="148" y="48" width="144" height="60" fill="{panel}" stroke="{pri}" stroke-width="1.6"/>
  <!-- Keyway & Datum Ticks -->
  <rect x="58" y="66" width="54" height="10" fill="{pri}" fill-opacity="0.16" stroke="{pri}" stroke-width="1"/>
  <line x1="44" y1="18" x2="412" y2="18" stroke="{pri}" stroke-width="1"/>
  <line x1="44" y1="13" x2="44" y2="52" stroke="{muted}" stroke-width="0.8"/>
  <line x1="412" y1="13" x2="412" y2="52" stroke="{muted}" stroke-width="0.8"/>
  <text x="228" y="14" text-anchor="middle" font-family="{font}, Inter, sans-serif" font-size="9.5" font-weight="700" fill="{ink}">L = 240.00 mm ± 0.02 mm · Ø 28.00 mm ± 0.01 mm</text>
  <!-- Title Block -->
  <rect x="466" y="18" width="196" height="120" rx="{rx}" fill="{panel}" stroke="{border}" stroke-width="1"/>
  <rect x="466" y="18" width="196" height="24" rx="{rx}" fill="{pri}"/>
  <text x="478" y="34" font-family="{font}, Inter, sans-serif" font-size="9.5" font-weight="700" fill="{on_pri}">ISO 2768-mK · SECTION A-A</text>
  <text x="478" y="60" font-family="{font}, Inter, sans-serif" font-size="9" font-weight="700" fill="{ink}">Shaft: 42CrMo4 (1.7225)</text>
  <text x="478" y="76" font-family="{font}, Inter, sans-serif" font-size="9" fill="{muted}">Housing: EN AW-6082 (25 µm)</text>
  <text x="478" y="92" font-family="{font}, Inter, sans-serif" font-size="9" fill="{muted}">Finish: Ra 0.8 µm · 3D CMM FAI</text>
  <rect x="478" y="106" width="172" height="20" fill="{acc}"/>
  <text x="564" y="119.5" text-anchor="middle" font-family="{font}, Inter, sans-serif" font-size="8.5" font-weight="700" fill="{on_acc}">TOLERANCE LOCK: ± 0.01 mm</text>
</svg>"""
    elif ctx.is_voice_ai:
        svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 156" width="680" height="156" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Parallel Voice and Reasoning Architecture">
  <rect x="0.5" y="0.5" width="679" height="155" rx="{rx}" fill="{bg}" stroke="{border}" stroke-width="1"/>
  <!-- Node 1: Live Caller -->
  <rect x="20" y="36" width="136" height="84" rx="{rx}" fill="{panel}" stroke="{border}" stroke-width="1.2"/>
  <text x="34" y="60" font-family="{font}, Inter, sans-serif" font-size="8.5" font-weight="700" fill="{muted}">01 · CHANNELS</text>
  <text x="34" y="80" font-family="{font}, Inter, sans-serif" font-size="11" font-weight="700" fill="{ink}">Phone &amp; WhatsApp</text>
  <text x="34" y="98" font-family="{font}, Inter, sans-serif" font-size="9" fill="{muted}">20+ EU languages</text>
  <!-- Connector 1 -->
  <line x1="156" y1="78" x2="196" y2="78" stroke="{pri}" stroke-width="1.6"/>
  <polygon points="196,74 204,78 196,82" fill="{pri}"/>
  <!-- Node 2: Dual-Model Core -->
  <rect x="206" y="20" width="234" height="116" rx="{rx}" fill="{ctx.dark_surface_hex}"/>
  <text x="222" y="42" font-family="{font}, Inter, sans-serif" font-size="8.5" font-weight="700" fill="{ctx.on_dark_surface_hex}">02 · PARALLEL ARCHITECTURE</text>
  <rect x="222" y="52" width="202" height="30" rx="6" fill="{pri}"/>
  <text x="234" y="71" font-family="{font}, Inter, sans-serif" font-size="10" font-weight="700" fill="{on_pri}">Voice Model · Real-Time Speech</text>
  <rect x="222" y="90" width="202" height="30" rx="6" fill="{acc}"/>
  <text x="234" y="109" font-family="{font}, Inter, sans-serif" font-size="10" font-weight="700" fill="{on_acc}">Reasoning Model · Live Actions</text>
  <!-- Connector 2 -->
  <line x1="440" y1="78" x2="480" y2="78" stroke="{pri}" stroke-width="1.6"/>
  <polygon points="480,74 488,78 480,82" fill="{pri}"/>
  <!-- Node 3: Enterprise Systems -->
  <rect x="490" y="36" width="170" height="84" rx="{rx}" fill="{panel}" stroke="{border}" stroke-width="1.2"/>
  <text x="504" y="60" font-family="{font}, Inter, sans-serif" font-size="8.5" font-weight="700" fill="{muted}">03 · EU EXECUTION</text>
  <text x="504" y="80" font-family="{font}, Inter, sans-serif" font-size="11" font-weight="700" fill="{ink}">60+ CRMs &amp; Browser Use</text>
  <text x="504" y="98" font-family="{font}, Inter, sans-serif" font-size="9" fill="{muted}">GDPR · SOC 2 II · EU Host</text>
</svg>"""
    elif ctx.is_transport:
        svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 144" width="680" height="144" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Intermodal Rail Corridor Flow">
  <rect x="0.5" y="0.5" width="679" height="143" fill="{bg}" stroke="{border}" stroke-width="1"/>
  <line x1="68" y1="72" x2="612" y2="72" stroke="{pri}" stroke-width="3"/>
  <rect x="24" y="42" width="136" height="60" fill="{panel}" stroke="{ink}" stroke-width="1.4"/>
  <text x="36" y="66" font-family="{font}, Inter, sans-serif" font-size="9" font-weight="700" fill="{ink}">ORIGIN TERMINAL</text>
  <text x="36" y="84" font-family="{font}, Inter, sans-serif" font-size="10.5" font-weight="700" fill="{ink}">Duisburg Hub (DE)</text>
  <rect x="234" y="34" width="212" height="76" fill="{ctx.dark_surface_hex}"/>
  <text x="250" y="58" font-family="{font}, Inter, sans-serif" font-size="8.5" font-weight="700" fill="{ctx.on_dark_surface_hex}">ELECTRIFIED BLOCK TRAIN</text>
  <text x="250" y="78" font-family="{font}, Inter, sans-serif" font-size="12" font-weight="700" fill="{ctx.on_dark_surface_hex}">1,435 mm · P400 · -80% CO₂</text>
  <text x="250" y="96" font-family="{font}, Inter, sans-serif" font-size="9" fill="{ctx.on_dark_surface_hex}">24/7 GPS Telemetry &amp; CIM Waybill</text>
  <rect x="520" y="42" width="136" height="60" fill="{panel}" stroke="{ink}" stroke-width="1.4"/>
  <text x="532" y="66" font-family="{font}, Inter, sans-serif" font-size="9" font-weight="700" fill="{ink}">DESTINATION HUB</text>
  <text x="532" y="84" font-family="{font}, Inter, sans-serif" font-size="10.5" font-weight="700" fill="{ink}">Verona Europa (IT)</text>
</svg>"""
    else:
        labels = [
            (_smart_trim_doc(slots.line_items[i].description, 24) if i < len(slots.line_items) else f"Stage 0{i+1}")
            for i in range(3)
        ]
        svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 144" width="680" height="144" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Technical System Overview">
  <rect x="0.5" y="0.5" width="679" height="143" rx="{rx}" fill="{bg}" stroke="{border}" stroke-width="1"/>
  <rect x="24" y="32" width="184" height="80" rx="{rx}" fill="{panel}" stroke="{border}" stroke-width="1.2"/>
  <rect x="24" y="32" width="184" height="6" fill="{pri}"/>
  <text x="38" y="62" font-family="{font}, Inter, sans-serif" font-size="8.5" font-weight="700" fill="{muted}">01 · SPECIFICATION</text>
  <text x="38" y="84" font-family="{font}, Inter, sans-serif" font-size="10.5" font-weight="700" fill="{ink}">{_esc(labels[0])}</text>
  <line x1="208" y1="72" x2="244" y2="72" stroke="{pri}" stroke-width="1.5"/>
  <rect x="248" y="32" width="184" height="80" rx="{rx}" fill="{ctx.dark_surface_hex}"/>
  <text x="262" y="62" font-family="{font}, Inter, sans-serif" font-size="8.5" font-weight="700" fill="{ctx.on_dark_surface_hex}">02 · EXECUTION</text>
  <text x="262" y="84" font-family="{font}, Inter, sans-serif" font-size="10.5" font-weight="700" fill="{ctx.on_dark_surface_hex}">{_esc(labels[1])}</text>
  <line x1="432" y1="72" x2="468" y2="72" stroke="{pri}" stroke-width="1.5"/>
  <rect x="472" y="32" width="184" height="80" rx="{rx}" fill="{panel}" stroke="{border}" stroke-width="1.2"/>
  <rect x="472" y="32" width="184" height="6" fill="{acc}"/>
  <text x="486" y="62" font-family="{font}, Inter, sans-serif" font-size="8.5" font-weight="700" fill="{muted}">03 · VERIFICATION</text>
  <text x="486" y="84" font-family="{font}, Inter, sans-serif" font-size="10.5" font-weight="700" fill="{ink}">{_esc(labels[2])}</text>
</svg>"""
    return _sanitize_inline_svg(brand, ctx, svg, eff_heading)


def _extract_page_margins(ctx: BrandDesignContext, doc_type: str) -> tuple[str, str, str, str]:
    """Honor Sebastian's sibling `design-systems/<doc_type>.json` page margins when present."""
    if doc_type in {"datasheet", "product-sheet"}:
        # Keep A4 datasheets cleanly on a single page so the DIN legal footer never overflows onto page 2
        return "16mm", "18mm", "14mm", "18mm"
    ds = ctx.sibling_design_system
    if isinstance(ds, dict):
        page = (ds.get("document") or {}).get("page") or {}
        margins = page.get("margins") or {}
        unit = str(page.get("unit") or "mm")
        if all(k in margins for k in ("top", "right", "bottom", "left")):
            return (
                f"{margins['top']}{unit}",
                f"{margins['right']}{unit}",
                f"{margins['bottom']}{unit}",
                f"{margins['left']}{unit}",
            )
    if doc_type in {"one-pager", "brochure"}:
        return "18mm", "18mm", "18mm", "18mm"
    if doc_type == "email-signature":
        return "24px", "24px", "24px", "24px"
    return "24mm", "20mm", "22mm", "25mm"


def _ensure_accessible_muted_ink(
    base_muted: str,
    bg_hex: str,
    fallback_ink: str,
    avoid_colors: set[str],
) -> str:
    """Ensure muted text on `bg_hex` passes WCAG AA (>= 4.5:1) without touching avoided/slop hexes."""
    norm = _normalize_hex(base_muted)
    if contrast_ratio(norm, bg_hex) >= 4.5 and norm not in avoid_colors and norm not in SLOP_DARK_HEXES:
        return norm
    try:
        cand = _normalize_hex(suggest_accessible_hex(norm, bg_hex, target_ratio=4.6))
        if (
            cand not in avoid_colors
            and cand not in SLOP_DARK_HEXES
            and contrast_ratio(cand, bg_hex) >= 4.5
        ):
            return cand
    except (ValueError, TypeError) as exc:
        logger.debug("Falling back from accessible muted ink derivation for %s on %s: %s", norm, bg_hex, exc)
    return _normalize_hex(fallback_ink)


def _build_css_vars_block(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    doc_type: str,
    eff_heading: str,
    eff_body: str,
    h_stack: str,
    b_stack: str,
) -> tuple[str, dict[str, str]]:
    """Build sanitized, contrast-verified CSS custom properties exporting both `--token-*` and `--brand-*`."""
    c = brand.visuals.colors
    avoid_set = {_normalize_hex(hx) for hx in ctx.avoid_colors if hx and hx.strip()}
    css_vars: dict[str, str] = {}
    for k, v in ctx.css_variables.items():
        if isinstance(k, str) and isinstance(v, str):
            css_vars[k] = _sanitize_css_value(v, brand, ctx, eff_heading)

    # Guarantee Sebastian `--token-*` and Markedown `--brand-*` font & color bindings are clean
    css_vars["--token-color-primary"] = c.primary
    css_vars["--token-color-secondary"] = c.secondary
    css_vars["--token-color-accent"] = c.accent
    css_vars["--token-color-background"] = c.background
    css_vars["--token-color-surface"] = c.surface
    css_vars["--token-color-border"] = ctx.border_hex
    css_vars["--token-color-text"] = c.text_primary
    css_vars["--token-color-text-secondary"] = c.text_secondary
    css_vars["--token-font-heading"] = h_stack
    css_vars["--token-font-body"] = b_stack
    css_vars["--token-font-mono"] = ctx.mono_font_stack or "'JetBrains Mono', ui-monospace, monospace"

    css_vars["--brand-primary"] = c.primary
    css_vars["--brand-secondary"] = c.secondary
    css_vars["--brand-accent"] = c.accent
    css_vars["--brand-background"] = c.background
    css_vars["--brand-surface"] = c.surface
    css_vars["--brand-text-primary"] = c.text_primary
    css_vars["--brand-text-secondary"] = c.text_secondary
    css_vars["--brand-border"] = ctx.border_hex
    css_vars["--brand-font-heading"] = h_stack
    css_vars["--brand-font-body"] = b_stack
    css_vars["--brand-font-editorial"] = ctx.editorial_font_stack or b_stack
    css_vars["--brand-font-title"] = (ctx.editorial_font_stack if ctx.is_editorial_modern else h_stack) or h_stack
    css_vars["--brand-font-mono"] = ctx.mono_font_stack or "'JetBrains Mono', ui-monospace, monospace"
    css_vars["--brand-on-primary"] = ctx.on_primary_hex
    css_vars["--brand-on-accent"] = ctx.on_accent_hex
    css_vars["--brand-on-secondary"] = ctx.on_secondary_hex
    css_vars["--brand-dark-surface"] = ctx.dark_surface_hex
    css_vars["--brand-on-dark-surface"] = ctx.on_dark_surface_hex

    # Resolve page & desk surfaces first so every text/heading token is contrast-checked against the actual sheet/card
    sheet_bg = c.background
    if ctx.is_editorial_modern:
        desk_bg = css_vars.get("--brand-canvas", c.surface)
        if desk_bg.upper() == sheet_bg.upper():
            desk_bg = c.surface
    elif c.surface.upper() != c.background.upper():
        desk_bg = c.surface if c.background.upper() == "#FFFFFF" else c.background
        if c.background.upper() != "#FFFFFF" and c.surface.upper() == "#FFFFFF":
            sheet_bg = c.surface
    else:
        desk_bg = c.background

    card_bg = c.surface if c.surface.upper() != sheet_bg.upper() else c.background

    # Guarantee WCAG AA (>= 4.5:1) inks on both `sheet_bg` and `card_bg` (handles light & dark-theme brands!)
    sheet_ink = best_contrast_text(sheet_bg, brand, min_ratio=4.5)
    sheet_muted = _ensure_accessible_muted_ink(c.text_secondary, sheet_bg, sheet_ink, avoid_set)
    card_ink = best_contrast_text(card_bg, brand, min_ratio=4.5)
    card_muted = _ensure_accessible_muted_ink(c.text_secondary, card_bg, card_ink, avoid_set)
    doc_heading_ink = c.primary if contrast_ratio(c.primary, sheet_bg) >= 4.5 else sheet_ink
    card_heading_ink = c.primary if contrast_ratio(c.primary, card_bg) >= 4.5 else card_ink

    # Print-calibrated corner radius respecting `brand.visuals.layout_preferences.border_radius`
    raw_radius = (ctx.border_radius or "0px").strip()
    if ctx.is_editorial_modern:
        doc_radius = "10px"
        doc_card_radius = "12px"
    else:
        doc_radius = raw_radius if raw_radius != "999px" else "0px"
        doc_card_radius = doc_radius

    ir, ig, ib = _hex_to_rgb_tuple(c.text_primary)
    sheet_shadow = f"0 12px 32px rgba({ir}, {ig}, {ib}, 0.09)"

    m_top, m_right, m_bottom, m_left = _extract_page_margins(ctx, doc_type)
    css_vars.update(
        {
            "--doc-desk-bg": desk_bg,
            "--doc-sheet-bg": sheet_bg,
            "--doc-sheet-ink": sheet_ink,
            "--doc-sheet-muted": sheet_muted,
            "--doc-card-bg": card_bg,
            "--doc-card-ink": card_ink,
            "--doc-card-muted": card_muted,
            "--doc-heading-ink": doc_heading_ink,
            "--doc-card-heading-ink": card_heading_ink,
            "--doc-radius": doc_radius,
            "--doc-card-radius": doc_card_radius,
            "--doc-shadow": sheet_shadow,
            "--doc-margin-top": m_top,
            "--doc-margin-right": m_right,
            "--doc-margin-bottom": m_bottom,
            "--doc-margin-left": m_left,
            "--doc-size-title": css_vars.get("--doc-size-title", "21pt"),
            "--doc-size-h1": css_vars.get("--doc-size-h1", "14pt"),
            "--doc-size-h2": css_vars.get("--doc-size-h2", "11.5pt"),
            "--doc-size-lead": css_vars.get("--doc-size-lead", "10.5pt"),
            "--doc-size-body": css_vars.get("--doc-size-body", "10pt"),
            "--doc-size-small": css_vars.get("--doc-size-small", "9pt"),
            "--doc-size-caption": css_vars.get("--doc-size-caption", "7.5pt"),
        }
    )

    # Final safety sweep over all CSS variable values
    for k in list(css_vars.keys()):
        css_vars[k] = _sanitize_css_value(css_vars[k], brand, ctx, eff_heading)
        for slop_hex in SLOP_DARK_HEXES:
            if slop_hex not in {
                c.primary.upper(),
                c.secondary.upper(),
                c.accent.upper(),
                c.background.upper(),
                c.surface.upper(),
                c.text_primary.upper(),
                c.text_secondary.upper(),
            }:
                css_vars[k] = re.sub(rf"{re.escape(slop_hex)}\b", c.text_primary, css_vars[k], flags=re.IGNORECASE)

    block = "\n    ".join(f"{k}: {v};" for k, v in css_vars.items())
    return block, css_vars


def render_planned_document_html(
    brand: BrandMaster,
    slots: PlannedDocumentSlotData,
    token_bundle: CompiledDesignTokenBundle | None = None,
    *,
    brand_path: str | Path | None = None,
    brand_ctx: BrandDesignContext | None = None,
) -> str:
    """Compile `PlannedDocumentSlotData` + `BrandDesignContext` into a self-contained, archetype-specific HTML document."""
    _ensure_brand_logo(brand)
    ctx = brand_ctx or build_brand_design_context(brand, brand_path=brand_path, doc_type=slots.doc_type)
    if token_bundle is not None:
        # Ensure caller-provided token_bundle CSS vars remain present
        for k, v in token_bundle.css_variables.items():
            ctx.css_variables.setdefault(k, v)

    eff_heading, eff_body, h_stack, b_stack = _resolve_effective_fonts(brand, ctx)
    css_vars_block, css_vars_map = _build_css_vars_block(
        brand=brand,
        ctx=ctx,
        doc_type=slots.doc_type,
        eff_heading=eff_heading,
        eff_body=eff_body,
        h_stack=h_stack,
        b_stack=b_stack,
    )
    contact = _extract_brand_contact_identity(brand, ctx)
    doc_type = slots.doc_type
    doc_label = DOC_TYPE_LABELS.get(doc_type, doc_type.replace("-", " ").title())
    archetype_cls = "theme-editorial-modern" if ctx.is_editorial_modern else "theme-swiss-specimen"
    gfonts = ctx.google_fonts_link

    sheet_bg = css_vars_map["--doc-sheet-bg"]
    sheet_is_dark = contrast_ratio("#FFFFFF", sheet_bg) > contrast_ratio("#1F2933", sheet_bg)
    hero_is_dark = contrast_ratio("#FFFFFF", ctx.dark_surface_hex) > contrast_ratio("#1F2933", ctx.dark_surface_hex)
    logo_light_html = _render_document_logo(
        brand,
        ctx,
        eff_heading,
        dark_surface=sheet_is_dark,
        compact=(doc_type == "email-signature"),
    )
    logo_dark_html = _render_document_logo(
        brand,
        ctx,
        eff_heading,
        dark_surface=hero_is_dark,
        compact=False,
    )

    sender_name = slots.sender_name or contact["sender_name"]
    sender_role = slots.sender_role or contact["sender_role"]
    sender_email = slots.sender_email or contact["sender_email"]
    sender_phone = slots.sender_phone or contact["sender_phone"]
    sender_website = slots.sender_website or contact["website"]
    footer_text = slots.footer_text or contact["footer_text"]
    metrics = slots.key_metrics or _extract_key_metrics(brand, ctx)
    badges = slots.spec_badges or _extract_spec_badges(brand, ctx)

    # ── SHARED DESIGN-SYSTEM STYLESHEET (ZERO GRADIENTS, ZERO 999px PILLS, ZERO SLATE SLOP) ──
    base_css = f"""
  :root {{
    {css_vars_block}
  }}
  @page {{ size: A4; margin: 0; }}
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0;
    padding: 0;
    background: var(--doc-desk-bg);
    color: var(--doc-sheet-ink);
    -webkit-font-smoothing: antialiased;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }}
  body {{
    font-family: var(--brand-font-body);
    font-size: var(--doc-size-body, 10pt);
    line-height: 1.5;
    padding: 24px 16px;
  }}
  .page {{
    width: 210mm;
    min-height: 297mm;
    margin: 0 auto;
    background: var(--doc-sheet-bg);
    color: var(--doc-sheet-ink);
    padding: var(--doc-margin-top) var(--doc-margin-right) var(--doc-margin-bottom) var(--doc-margin-left);
    position: relative;
    border: 1px solid var(--brand-border);
    box-shadow: var(--doc-shadow);
    display: flex;
    flex-direction: column;
    overflow-wrap: break-word;
  }}
  .doc-header > *,
  .meta-grid > *,
  .kpi-card,
  .pillar-card,
  .signoff-box,
  footer > * {{
    min-width: 0;
    overflow-wrap: break-word;
  }}
  .din-tick {{
    position: absolute;
    left: 4mm;
    width: 4mm;
    height: 0.25mm;
    background: var(--brand-border);
  }}
  .din-tick.fold-1 {{ top: 105mm; }}
  .din-tick.punch {{ top: 148.5mm; width: 5.5mm; }}
  .din-tick.fold-2 {{ top: 210mm; }}
  .doc-header {{
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8mm;
    padding-bottom: 5mm;
    border-bottom: 0.35mm solid var(--brand-border);
  }}
  .doc-kicker {{
    font-family: var(--brand-font-heading);
    font-size: 7.5pt;
    font-weight: 700;
    letter-spacing: 0.11em;
    text-transform: uppercase;
    color: var(--doc-sheet-muted);
    text-align: right;
  }}
  .doc-kicker strong {{
    display: block;
    color: var(--doc-heading-ink);
    font-size: 8.5pt;
    margin-top: 1mm;
    letter-spacing: 0.04em;
  }}
  .logo.logo-svg svg {{
    height: 10.5mm;
    width: auto;
    max-width: 92mm;
    display: block;
  }}
  .logo.logo-svg img {{
    height: 10.5mm;
    width: auto;
    max-width: 92mm;
    display: block;
    object-fit: contain;
  }}
  .logo.logo-compact svg,
  .logo.logo-compact img {{
    height: 34px;
    width: auto;
    max-width: 146px;
    max-height: 44px;
    display: block;
    object-fit: contain;
  }}
  .meta-grid {{
    display: grid;
    grid-template-columns: 1fr 74mm;
    gap: 8mm;
    margin-top: 9mm;
  }}
  .return-micro {{
    font-size: 7pt;
    color: var(--doc-sheet-muted);
    border-bottom: 0.25mm solid var(--brand-border);
    padding-bottom: 1.5mm;
    margin-bottom: 3mm;
    display: inline-block;
  }}
  .recipient-block {{
    font-size: 9.8pt;
    line-height: 1.48;
  }}
  .recipient-block strong {{
    font-family: var(--brand-font-heading);
    font-weight: 700;
    color: var(--doc-sheet-ink);
  }}
  .meta-kv {{
    display: flex;
    flex-direction: column;
    gap: 1.2mm;
    font-size: 8.3pt;
    line-height: 1.42;
    border-left: 0.5mm solid var(--brand-primary);
    padding-left: 3.5mm;
  }}
  .meta-kv .kv-row {{
    display: grid;
    grid-template-columns: 19mm minmax(0, 1fr);
    gap: 2px 10px;
    align-items: baseline;
  }}
  .meta-kv .k {{
    color: var(--doc-sheet-muted);
    white-space: nowrap;
    font-weight: 500;
  }}
  .meta-kv .v {{
    font-family: var(--brand-font-mono);
    font-variant-numeric: tabular-nums;
    color: var(--doc-sheet-ink);
    font-weight: 600;
    text-align: right;
    overflow-wrap: break-word;
    word-break: normal;
    min-width: 0;
  }}
  .meta-kv .v.v-email {{
    overflow-wrap: anywhere;
  }}
  h1 {{
    font-family: var(--brand-font-title);
    font-weight: 700;
    font-size: var(--doc-size-title, 20pt);
    line-height: 1.14;
    letter-spacing: -0.02em;
    margin: 10mm 0 2.5mm;
    color: var(--doc-heading-ink);
    overflow-wrap: break-word;
    break-after: avoid;
    page-break-after: avoid;
  }}
  .theme-editorial-modern h1 {{
    font-weight: 500;
  }}
  h2 {{
    font-family: var(--brand-font-heading);
    font-weight: 700;
    font-size: var(--doc-size-h2, 11.5pt);
    letter-spacing: -0.01em;
    margin: 7mm 0 2.5mm;
    color: var(--doc-heading-ink);
    overflow-wrap: break-word;
    break-after: avoid;
    page-break-after: avoid;
  }}
  .lead {{
    font-size: var(--doc-size-lead, 10.2pt);
    line-height: 1.52;
    margin: 0 0 4mm;
    color: var(--doc-sheet-ink);
    overflow-wrap: break-word;
  }}
  p {{
    margin: 0 0 3.5mm;
    overflow-wrap: break-word;
  }}
  table {{
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    margin-top: 2mm;
    font-size: var(--doc-size-small, 9pt);
  }}
  thead {{
    display: table-header-group;
  }}
  tr {{
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  th {{
    font-family: var(--brand-font-heading);
    font-weight: 700;
    text-align: left;
    color: var(--brand-on-primary);
    background: var(--brand-primary);
    padding: 2.5mm 2.8mm;
    overflow-wrap: anywhere;
    word-break: normal;
  }}
  td {{
    padding: 2.5mm 2.8mm;
    border-bottom: 0.25mm solid var(--brand-border);
    vertical-align: top;
    overflow-wrap: anywhere;
    word-break: normal;
  }}
  td.n, th.n {{
    text-align: right;
    font-variant-numeric: tabular-nums;
    overflow-wrap: normal;
    word-break: normal;
    hyphens: none;
  }}
  th.col-qty, td.col-qty {{
    white-space: nowrap;
    overflow-wrap: normal;
    word-break: normal;
    hyphens: none;
  }}
  .spec-sub {{
    font-size: 7.8pt;
    color: var(--doc-sheet-muted);
    font-family: var(--brand-font-mono);
    margin-top: 0.8mm;
    overflow-wrap: anywhere;
  }}
  .totals-box {{
    margin-top: 4mm;
    margin-left: auto;
    width: 82mm;
    max-width: 100%;
    border-top: 0.6mm solid var(--brand-primary);
    padding-top: 2.8mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .totals-row {{
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 4mm;
    font-family: var(--brand-font-heading);
    font-weight: 700;
    font-size: 11pt;
    font-variant-numeric: tabular-nums;
  }}
  .totals-vat {{
    margin-top: 1.5mm;
    font-size: 8pt;
    color: var(--doc-sheet-muted);
    font-family: var(--brand-font-mono);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }}
  .note {{
    background: var(--brand-accent);
    color: var(--brand-on-accent);
    padding: 3.2mm 4.2mm;
    margin-top: 6mm;
    font-size: 9.2pt;
    font-weight: 600;
    border-radius: var(--doc-radius);
    overflow-wrap: break-word;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .kpi-strip {{
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(36mm, 1fr));
    gap: 3.5mm;
    margin: 5mm 0;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .kpi-card {{
    background: var(--doc-card-bg);
    color: var(--doc-card-ink);
    border: 0.3mm solid var(--brand-border);
    border-top: 0.7mm solid var(--brand-primary);
    border-radius: var(--doc-radius);
    padding: 3.2mm 3.6mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .kpi-val {{
    font-family: var(--brand-font-heading);
    font-weight: 700;
    font-size: 14pt;
    color: var(--doc-card-heading-ink);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }}
  .kpi-lbl {{
    font-size: 7.5pt;
    color: var(--doc-card-muted);
    margin-top: 1.2mm;
    line-height: 1.38;
    overflow-wrap: break-word;
    word-break: normal;
    hyphens: none;
  }}
  .badge-strip {{
    display: flex;
    flex-wrap: wrap;
    gap: 1.8mm 2.2mm;
    margin: 4mm 0 2mm;
  }}
  .spec-badge {{
    display: inline-block;
    max-width: 100%;
    white-space: normal;
    overflow-wrap: break-word;
    line-height: 1.32;
    padding: 1.1mm 2.4mm;
    border: 0.3mm solid var(--brand-border);
    background: var(--doc-card-bg);
    border-radius: var(--doc-radius);
    font-family: var(--brand-font-mono);
    font-size: 7.3pt;
    font-weight: 600;
    color: var(--doc-card-ink);
  }}
  .schematic-frame {{
    margin: 4.5mm 0 3mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .schematic-frame svg {{
    width: 100%;
    height: auto;
    display: block;
  }}
  /* Compact Single-Page A4 Rhythm for Technical Datasheets & Product Sheets */
  .page[data-doc-type="datasheet"] .doc-header,
  .page[data-doc-type="product-sheet"] .doc-header {{
    padding-bottom: 3.5mm;
  }}
  .page[data-doc-type="datasheet"] .logo.logo-svg svg,
  .page[data-doc-type="product-sheet"] .logo.logo-svg svg,
  .page[data-doc-type="datasheet"] .logo.logo-svg img,
  .page[data-doc-type="product-sheet"] .logo.logo-svg img {{
    height: 9.5mm;
    max-width: 88mm;
  }}
  .page[data-doc-type="datasheet"] h1,
  .page[data-doc-type="product-sheet"] h1 {{
    margin: 5mm 0 1.8mm;
    font-size: 17.5pt;
    line-height: 1.15;
  }}
  .page[data-doc-type="datasheet"] .lead,
  .page[data-doc-type="product-sheet"] .lead {{
    font-size: 9.4pt;
    line-height: 1.44;
    margin: 0 0 3.2mm;
  }}
  .page[data-doc-type="datasheet"] .kpi-strip,
  .page[data-doc-type="product-sheet"] .kpi-strip {{
    gap: 3mm;
    margin: 3mm 0 3.5mm;
  }}
  .page[data-doc-type="datasheet"] .kpi-card,
  .page[data-doc-type="product-sheet"] .kpi-card {{
    padding: 2.6mm 3mm;
  }}
  .page[data-doc-type="datasheet"] .kpi-val,
  .page[data-doc-type="product-sheet"] .kpi-val {{
    font-size: 12.8pt;
  }}
  .page[data-doc-type="datasheet"] .kpi-lbl,
  .page[data-doc-type="product-sheet"] .kpi-lbl {{
    font-size: 7.3pt;
    line-height: 1.38;
  }}
  .page[data-doc-type="datasheet"] .schematic-frame,
  .page[data-doc-type="product-sheet"] .schematic-frame {{
    margin: 3mm 0 2.5mm;
  }}
  .page[data-doc-type="datasheet"] .schematic-frame svg,
  .page[data-doc-type="product-sheet"] .schematic-frame svg {{
    max-height: 36mm;
  }}
  .page[data-doc-type="datasheet"] h2,
  .page[data-doc-type="product-sheet"] h2 {{
    margin: 4mm 0 1.6mm;
    font-size: 10.2pt;
  }}
  .page[data-doc-type="datasheet"] table,
  .page[data-doc-type="product-sheet"] table {{
    margin-top: 1.2mm;
    font-size: 8.4pt;
  }}
  .page[data-doc-type="datasheet"] th,
  .page[data-doc-type="product-sheet"] th,
  .page[data-doc-type="datasheet"] td,
  .page[data-doc-type="product-sheet"] td {{
    padding: 2mm 2.4mm;
  }}
  .page[data-doc-type="datasheet"] .spec-sub,
  .page[data-doc-type="product-sheet"] .spec-sub {{
    font-size: 7.3pt;
    margin-top: 0.5mm;
  }}
  .page[data-doc-type="datasheet"] .badge-strip,
  .page[data-doc-type="product-sheet"] .badge-strip {{
    margin: 3.2mm 0 1.8mm;
    gap: 1.6mm 2mm;
  }}
  .page[data-doc-type="datasheet"] .spec-badge,
  .page[data-doc-type="product-sheet"] .spec-badge {{
    padding: 1mm 2.2mm;
    font-size: 7.1pt;
  }}
  .page[data-doc-type="datasheet"] .note,
  .page[data-doc-type="product-sheet"] .note {{
    margin-top: 3mm;
    padding: 2.5mm 3.6mm;
    font-size: 8.6pt;
    line-height: 1.38;
  }}
  .page[data-doc-type="datasheet"] .terms-note,
  .page[data-doc-type="product-sheet"] .terms-note {{
    font-size: 8.4pt;
    line-height: 1.4;
    margin: 0 0 2mm;
  }}
  .page[data-doc-type="datasheet"] footer,
  .page[data-doc-type="product-sheet"] footer {{
    margin-top: 4mm;
    padding-top: 2.4mm;
    font-size: 7.2pt;
  }}
  .signoff-grid {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8mm;
    margin-top: 8mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .signoff-box {{
    border: 0.3mm solid var(--brand-border);
    background: var(--doc-card-bg);
    color: var(--doc-card-ink);
    border-radius: var(--doc-radius);
    padding: 3.5mm 4mm;
    min-height: 24mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .signoff-label {{
    font-family: var(--brand-font-heading);
    font-size: 7.5pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--doc-card-muted);
  }}
  .signoff-line {{
    border-top: 0.25mm solid var(--brand-border);
    padding-top: 1.5mm;
    font-size: 8pt;
    color: var(--doc-card-muted);
    margin-top: 9mm;
  }}
  /* Editorial / Executive One-Pager Hero & Pillars */
  .hero-band {{
    background: var(--brand-dark-surface);
    color: var(--brand-on-dark-surface);
    padding: 8mm 8mm 7mm;
    border-radius: var(--doc-card-radius);
    border-bottom: 1mm solid var(--brand-accent);
  }}
  .hero-band .hero-top {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 5mm;
  }}
  .hero-band .hero-eyebrow {{
    font-family: var(--brand-font-heading);
    font-size: 7.5pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: var(--brand-on-dark-surface);
    opacity: 0.85;
  }}
  .hero-band h1 {{
    color: var(--brand-on-dark-surface);
    margin: 0 0 2.8mm;
    font-size: 22pt;
  }}
  .hero-band .lead {{
    color: var(--brand-on-dark-surface);
    opacity: 0.92;
    margin: 0;
  }}
  .pillars-grid {{
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4mm;
    margin: 4mm 0;
  }}
  .pillar-card {{
    background: var(--doc-card-bg);
    color: var(--doc-card-ink);
    border: 0.3mm solid var(--brand-border);
    border-radius: var(--doc-card-radius);
    padding: 4.5mm 4.2mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .pillar-num {{
    font-family: var(--brand-font-mono);
    font-size: 8.5pt;
    font-weight: 700;
    color: var(--doc-card-heading-ink);
    margin-bottom: 2mm;
  }}
  .pillar-title {{
    font-family: var(--brand-font-heading);
    font-size: 10.5pt;
    font-weight: 700;
    color: var(--doc-card-ink);
    margin-bottom: 2mm;
    line-height: 1.25;
  }}
  .pillar-body {{
    font-size: 8.6pt;
    line-height: 1.45;
    color: var(--doc-card-muted);
    margin-bottom: 3mm;
  }}
  .pillar-metric {{
    font-family: var(--brand-font-mono);
    font-size: 8.5pt;
    font-weight: 700;
    color: var(--doc-card-heading-ink);
    border-top: 0.25mm solid var(--brand-border);
    padding-top: 2mm;
  }}
  /* Business Letter Prose */
  .letter-body {{
    max-width: 66ch;
    margin-top: 4mm;
    font-size: var(--doc-size-body, 10pt);
    line-height: 1.6;
  }}
  .letter-salutation {{
    font-weight: 600;
    margin-bottom: 4mm;
  }}
  .letter-closing {{
    margin-top: 8mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .letter-sig-space {{
    height: 12mm;
    border-bottom: 0.25mm solid var(--brand-border);
    width: 56mm;
    margin: 2mm 0 2.5mm;
  }}
  .letter-sender-name {{
    font-family: var(--brand-font-heading);
    font-weight: 700;
    color: var(--doc-sheet-ink);
  }}
  .letter-sender-role {{
    font-size: 8.6pt;
    color: var(--doc-sheet-muted);
  }}
  /* Compact 560px Centered Email Signature Layout (Zero Horizontal Overflow) */
  .sig-stage {{
    width: 100%;
    max-width: 592px;
    margin: 28px auto;
    padding: 0 16px;
  }}
  .sig-eyebrow {{
    font-family: var(--brand-font-heading);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--doc-sheet-muted);
    margin-bottom: 10px;
  }}
  .sig-card {{
    width: 100%;
    max-width: 560px;
    margin: 0 auto;
    background: var(--doc-sheet-bg);
    color: var(--doc-sheet-ink);
    border: 1px solid var(--brand-border);
    border-radius: var(--doc-card-radius);
    padding: 24px;
    box-shadow: var(--doc-shadow);
    overflow-wrap: anywhere;
    overflow: hidden;
  }}
  .sig-main {{
    display: flex;
    align-items: center;
    gap: 20px;
    max-width: 100%;
  }}
  .sig-logo-col {{
    flex: 0 0 168px;
    width: 168px;
    max-width: 100%;
    padding-right: 18px;
    border-right: 3px solid var(--brand-primary);
    display: flex;
    align-items: center;
  }}
  .sig-main.sig-wide-lockup {{
    flex-direction: column;
    align-items: stretch;
    gap: 14px;
  }}
  .sig-main.sig-wide-lockup .sig-logo-col {{
    flex: 0 0 auto;
    width: 100%;
    padding-right: 0;
    padding-bottom: 13px;
    border-right: none;
    border-bottom: 3px solid var(--brand-primary);
  }}
  .sig-main.sig-wide-lockup .logo.logo-compact svg,
  .sig-main.sig-wide-lockup .logo.logo-compact img {{
    height: 30px;
    width: auto;
    max-width: min(100%, 380px);
    max-height: 36px;
    display: block;
  }}
  .sig-info-col {{
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }}
  .sig-name {{
    font-family: var(--brand-font-heading);
    font-size: 16px;
    font-weight: 700;
    color: var(--doc-sheet-ink);
    line-height: 1.25;
  }}
  .sig-role {{
    font-size: 13px;
    color: var(--doc-sheet-muted);
    margin-top: 2px;
  }}
  .sig-links {{
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-top: 10px;
    font-size: 12.5px;
    line-height: 1.42;
    overflow-wrap: anywhere;
  }}
  .sig-link-row {{
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 6px;
    min-width: 0;
  }}
  .sig-link-meta {{
    color: var(--doc-sheet-muted);
  }}
  .sig-sep {{
    color: var(--doc-sheet-muted);
    opacity: 0.7;
  }}
  .sig-links a {{
    color: var(--doc-heading-ink);
    text-decoration: none;
    font-weight: 600;
    overflow-wrap: anywhere;
  }}
  .sig-tagline {{
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid var(--brand-border);
    font-family: var(--brand-font-editorial);
    font-size: 12.5px;
    color: var(--doc-sheet-ink);
    overflow-wrap: break-word;
  }}
  .sig-legal {{
    margin-top: 8px;
    font-size: 10.5px;
    line-height: 1.4;
    color: var(--doc-sheet-muted);
    overflow-wrap: anywhere;
  }}
  @media (max-width: 480px) {{
    .sig-main {{
      flex-direction: column;
      align-items: flex-start;
      gap: 14px;
    }}
    .sig-logo-col {{
      flex: 0 0 auto;
      padding-right: 0;
      padding-bottom: 12px;
      border-right: none;
      border-bottom: 3px solid var(--brand-primary);
      width: 100%;
    }}
    .sig-main.sig-wide-lockup .logo.logo-compact svg,
    .sig-main.sig-wide-lockup .logo.logo-compact img {{
      height: auto;
      max-width: 100%;
    }}
  }}
  .page-spacer {{
    flex: 1 1 auto;
  }}
  footer {{
    margin-top: 8mm;
    padding-top: 2.8mm;
    border-top: 0.3mm solid var(--brand-border);
    font-size: var(--doc-size-caption, 7.5pt);
    line-height: 1.4;
    color: var(--doc-sheet-muted);
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 3mm 6mm;
    overflow-wrap: anywhere;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  footer .footer-legal {{
    flex: 1 1 auto;
    min-width: 0;
  }}
  footer .footer-ref {{
    flex: 0 0 auto;
    text-align: right;
    white-space: nowrap;
    font-family: var(--brand-font-mono);
    font-variant-numeric: tabular-nums;
  }}
  @media print {{
    html, body {{
      background: var(--doc-sheet-bg);
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }}
    .page {{
      width: 210mm;
      min-height: 297mm;
      box-shadow: none;
      border: none;
      margin: 0;
    }}
    .sig-stage {{
      margin: 0 auto;
      padding: 0;
    }}
    .sig-card {{
      box-shadow: none;
    }}
  }}
"""

    # ── BUILD ARCHETYPE-SPECIFIC BODY HTML ────────────────────────────────────────────────
    if doc_type == "email-signature":
        from src.security import sanitize_url

        safe_website = sanitize_url(sender_website, allow_relative=False)
        clean_web_label = safe_website.replace("https://", "").replace("http://", "").rstrip("/")
        web_link_html = (
            f'<a href="{_esc(safe_website)}" rel="noopener noreferrer">{_esc(clean_web_label)}</a>'
            if safe_website
            else ""
        )
        logo_aspect = _extract_logo_aspect_ratio(logo_light_html)
        sig_main_cls = "sig-main sig-wide-lockup" if logo_aspect > 5.0 else "sig-main"
        contact_rows: list[str] = []
        if sender_email:
            contact_rows.append(
                f'          <div class="sig-link-row"><a href="mailto:{_esc(sender_email)}">{_esc(sender_email)}</a></div>'
            )
        if sender_phone:
            contact_rows.append(
                f'          <div class="sig-link-row sig-link-meta">{_esc(sender_phone)}</div>'
            )
        if web_link_html:
            contact_rows.append(f'          <div class="sig-link-row">{web_link_html}</div>')
        contact_rows_html = "\n".join(contact_rows)
        body_html = f"""
<main class="sig-stage" data-doc-type="email-signature" data-brand-id="{_esc(brand.brand_id)}" data-archetype="{_esc(ctx.style_archetype)}">
  <div class="sig-eyebrow">{_esc(brand.identity.name)} · Email Signature · 560px</div>
  <section class="sig-card">
    <div class="{sig_main_cls}">
      <div class="sig-logo-col">{logo_light_html}</div>
      <div class="sig-info-col">
        <div class="sig-name">{_esc(sender_name)}</div>
        <div class="sig-role">{_esc(sender_role)} · {_esc(brand.identity.name)}</div>
        <div class="sig-links">
{contact_rows_html}
        </div>
      </div>
    </div>
    <div class="sig-tagline">{_esc(slots.lead_paragraph or brand.identity.tagline or '')}</div>
    <div class="sig-legal">{_esc(footer_text)}</div>
  </section>
</main>"""

    elif doc_type == "business-letter":
        paragraphs = slots.body_paragraphs or ([slots.lead_paragraph] if slots.lead_paragraph else [])
        para_html = "\n".join(f"    <p>{_esc(p)}</p>" for p in paragraphs if p.strip())
        note_html = f'  <div class="note">{_esc(slots.amber_callout_note)}</div>' if slots.amber_callout_note else ""
        salutation = slots.salutation or (f"Dear {slots.recipient_contact.split(',')[0]}," if slots.recipient_contact else "Dear Partner,")
        closing = slots.closing_signoff or "Kind regards,"
        body_html = f"""
<section class="page" data-doc-type="business-letter" data-brand-id="{_esc(brand.brand_id)}" data-archetype="{_esc(ctx.style_archetype)}">
  <div class="din-tick fold-1" aria-hidden="true"></div>
  <div class="din-tick punch" aria-hidden="true"></div>
  <div class="din-tick fold-2" aria-hidden="true"></div>

  <header class="doc-header">
    {logo_light_html}
    <div class="doc-kicker">
      {_esc(doc_label)}
      <strong>{_esc(slots.doc_number)}</strong>
    </div>
  </header>

  <div class="meta-grid">
    <div class="recipient-block">
      <div class="return-micro">{_esc(contact['return_line'])}</div><br>
      <strong>{_esc(slots.recipient_org)}</strong><br>
      {_esc(slots.recipient_contact)}<br>
      {_esc(slots.recipient_address)}
    </div>
    <div class="meta-kv">
      <div class="kv-row meta-row"><span class="k">Date</span><span class="v">{_esc(slots.date_label)}</span></div>
      <div class="kv-row meta-row"><span class="k">Reference</span><span class="v">{_esc(slots.valid_until_or_ref or slots.doc_number)}</span></div>
      <div class="kv-row meta-row"><span class="k">Contact</span><span class="v">{_esc(sender_name)}</span></div>
      <div class="kv-row meta-row"><span class="k">Email</span><span class="v v-email">{_esc(sender_email)}</span></div>
    </div>
  </div>

  <h1>{_esc(slots.title)}</h1>

  <div class="letter-body">
    <p class="letter-salutation">{_esc(salutation)}</p>
{para_html}
  </div>

{note_html}

  <div class="letter-closing">
    <p>{_esc(closing)}</p>
    <div class="letter-sig-space"></div>
    <div class="letter-sender-name">{_esc(sender_name)}</div>
    <div class="letter-sender-role">{_esc(sender_role)} · {_esc(contact['legal_name'])}</div>
  </div>

  <div class="page-spacer"></div>
  <footer>
    <span class="footer-legal">{_esc(footer_text)}</span>
    <span class="footer-ref">{_esc(sender_website.replace('https://', ''))}</span>
  </footer>
</section>"""

    elif doc_type in {"one-pager", "brochure"}:
        kpi_html = "\n".join(
            f'    <div class="kpi-card"><div class="kpi-val">{_esc(m.get("value"))}</div><div class="kpi-lbl">{_esc(_resolve_metric_label_doc(brand, m.get("label"), 78))}</div></div>'
            for m in metrics[:4]
        )
        pillar_source = slots.line_items[:3]
        if not pillar_source and brand.identity.messaging_pillars:
            pillar_source = [
                DocumentLineItem(pos=f"0{i+1}", description=p.title, specification=p.value_claim, total=p.example_metric)
                for i, p in enumerate(brand.identity.messaging_pillars[:3])
            ]
        pillars_html = "\n".join(
            f"""    <article class="pillar-card">
      <div>
        <div class="pillar-num">{_esc(item.pos)}</div>
        <div class="pillar-title">{_esc(item.description)}</div>
        <div class="pillar-body">{_esc(item.specification)}</div>
      </div>
      <div class="pillar-metric">{_esc(item.total or 'Verified')}</div>
    </article>"""
            for item in pillar_source
        )
        badges_html = "\n".join(
            f'    <span class="spec-badge">{_esc(_smart_trim_doc(b, 68))}</span>'
            for b in badges[:5]
            if b and b.strip()
        )
        note_html = f'  <div class="note">{_esc(slots.amber_callout_note)}</div>' if slots.amber_callout_note else ""
        body_html = f"""
<section class="page" data-doc-type="{_esc(doc_type)}" data-brand-id="{_esc(brand.brand_id)}" data-archetype="{_esc(ctx.style_archetype)}">
  <header class="hero-band">
    <div class="hero-top">
      {logo_dark_html}
      <div class="hero-eyebrow">{_esc(doc_label)} · {_esc(slots.valid_until_or_ref or slots.doc_number)}</div>
    </div>
    <h1>{_esc(slots.title)}</h1>
    <p class="lead">{_esc(slots.lead_paragraph)}</p>
  </header>

  <div class="kpi-strip">
{kpi_html}
  </div>

  <h2>Core Capabilities &amp; Value Pillars</h2>
  <div class="pillars-grid">
{pillars_html}
  </div>

  <h2>Compliance, Standards &amp; Governance</h2>
  <div class="badge-strip">
{badges_html}
  </div>

{note_html}

  <h2>Connect With {_esc(brand.identity.name)}</h2>
  <p>{_esc(slots.terms_paragraph or f'Direct inquiries: {sender_email} · {sender_website}')}</p>

  <div class="page-spacer"></div>
  <footer>
    <span class="footer-legal">{_esc(footer_text)}</span>
    <span class="footer-ref">{_esc(sender_email)} · {_esc(sender_website.replace('https://', ''))}</span>
  </footer>
</section>"""

    elif doc_type in {"datasheet", "product-sheet"}:
        kpi_html = "\n".join(
            f'    <div class="kpi-card"><div class="kpi-val">{_esc(m.get("value"))}</div><div class="kpi-lbl">{_esc(_resolve_metric_label_doc(brand, m.get("label"), 78))}</div></div>'
            for m in metrics[:4]
        )
        schematic_svg = _render_datasheet_schematic_svg(brand, ctx, slots, eff_heading)
        rows_html = "\n".join(
            f"""      <tr>
        <td class="spec-sub">{_esc(item.pos)}</td>
        <td><strong>{_esc(item.description)}</strong>{f'<div class="spec-sub">{_esc(item.specification)}</div>' if item.specification else ''}</td>
        <td class="n">{_esc(item.quantity)}</td>
        <td class="n">{_esc(item.unit_price)}</td>
        <td class="n">{_esc(item.total)}</td>
      </tr>"""
            for item in slots.line_items
        )
        badges_html = "\n".join(
            f'    <span class="spec-badge">{_esc(_smart_trim_doc(b, 68))}</span>'
            for b in badges[:5]
            if b and b.strip()
        )
        note_html = f'  <div class="note">{_esc(slots.amber_callout_note)}</div>' if slots.amber_callout_note else ""
        terms_text = (slots.terms_paragraph or "").strip()
        if slots.net_total and slots.net_total.lower() not in terms_text.lower():
            terms_text = f"{terms_text} · {slots.net_total}" if terms_text else slots.net_total
        body_html = f"""
<section class="page" data-doc-type="{_esc(doc_type)}" data-brand-id="{_esc(brand.brand_id)}" data-archetype="{_esc(ctx.style_archetype)}">
  <header class="doc-header">
    {logo_light_html}
    <div class="doc-kicker">
      {_esc(doc_label)} · {_esc(slots.date_label)}
      <strong>{_esc(slots.doc_number)} · {_esc(slots.valid_until_or_ref)}</strong>
    </div>
  </header>

  <h1>{_esc(slots.title)}</h1>
  <p class="lead">{_esc(slots.lead_paragraph)}</p>

  <div class="kpi-strip">
{kpi_html}
  </div>

  <div class="schematic-frame">
    {schematic_svg}
  </div>

  <h2>Technical Parameters &amp; Verification Matrix</h2>
  <table>
    <colgroup>
      <col style="width:10%;" />
      <col style="width:38%;" />
      <col style="width:17%;" />
      <col style="width:17%;" />
      <col style="width:18%;" />
    </colgroup>
    <thead>
      <tr>
        <th>Code</th>
        <th>Parameter / Specification</th>
        <th class="n">Nominal / Value</th>
        <th class="n">Tolerance / Standard</th>
        <th class="n">Verification</th>
      </tr>
    </thead>
    <tbody>
{rows_html}
    </tbody>
  </table>

  <div class="badge-strip">
{badges_html}
  </div>

{note_html}

  <h2>Engineering &amp; Integration Notes</h2>
  <p class="terms-note">{_esc(terms_text)}</p>

  <div class="page-spacer"></div>
  <footer>
    <span class="footer-legal">{_esc(footer_text)}</span>
    <span class="footer-ref">{_esc(brand.identity.name)} · {_esc(slots.doc_number)}</span>
  </footer>
</section>"""

    elif doc_type == "delivery-note":
        rows_html = "\n".join(
            f"""      <tr>
        <td>{_esc(item.pos)}</td>
        <td><strong>{_esc(item.description)}</strong></td>
        <td class="spec-sub">{_esc(item.specification)}</td>
        <td class="n">{_esc(item.quantity)}</td>
        <td class="n">{_esc(item.unit_price)} · {_esc(item.total)}</td>
      </tr>"""
            for item in slots.line_items
        )
        note_html = f'  <div class="note">{_esc(slots.amber_callout_note)}</div>' if slots.amber_callout_note else ""
        dn_meta_rows = "\n".join(
            f'      <div class="kv-row meta-row"><span class="k">{_esc(k)}</span><span class="v">{_esc(v)}</span></div>'
            for k, v in (
                ("Dispatch", slots.doc_number),
                ("Date", slots.date_label),
                ("Reference", slots.valid_until_or_ref),
                ("Shipment", _smart_trim_doc(slots.net_total, 48)),
            )
            if v
        )
        body_html = f"""
<section class="page" data-doc-type="delivery-note" data-brand-id="{_esc(brand.brand_id)}" data-archetype="{_esc(ctx.style_archetype)}">
  <header class="doc-header">
    {logo_light_html}
    <div class="doc-kicker">
      {_esc(doc_label)}
      <strong>{_esc(slots.doc_number)}</strong>
    </div>
  </header>

  <div class="meta-grid">
    <div class="recipient-block">
      <div class="return-micro">Consignee / Delivery Destination</div><br>
      <strong>{_esc(slots.recipient_org)}</strong><br>
      {_esc(slots.recipient_contact)}<br>
      {_esc(slots.recipient_address)}
    </div>
    <div class="meta-kv">
{dn_meta_rows}
    </div>
  </div>

  <h1>{_esc(slots.title)}</h1>
  <p class="lead">{_esc(slots.lead_paragraph)}</p>

  <h2>Packing Manifest &amp; Lot Traceability</h2>
  <table>
    <colgroup>
      <col style="width:8%;" />
      <col style="width:34%;" />
      <col style="width:26%;" />
      <col style="width:13%;" />
      <col style="width:19%;" />
    </colgroup>
    <thead>
      <tr>
        <th>Pos.</th>
        <th>Item / Reference</th>
        <th>Lot / Specification</th>
        <th class="n">Ordered</th>
        <th class="n">Delivered / QA Status</th>
      </tr>
    </thead>
    <tbody>
{rows_html}
    </tbody>
  </table>

{note_html}

  <div class="signoff-grid">
    <div class="signoff-box">
      <div class="signoff-label">Dispatched &amp; Released By</div>
      <div class="signoff-line">{_esc(sender_name)} · {_esc(brand.identity.name)}</div>
    </div>
    <div class="signoff-box">
      <div class="signoff-label">Received In Good Order</div>
      <div class="signoff-line">Date, Recipient Signature &amp; Company Stamp</div>
    </div>
  </div>

  <h2>Transit &amp; Inspection Terms</h2>
  <p>{_esc(slots.terms_paragraph)}</p>

  <div class="page-spacer"></div>
  <footer>
    <span class="footer-legal">{_esc(footer_text)}</span>
    <span class="footer-ref">{_esc(slots.doc_number)}</span>
  </footer>
</section>"""

    elif doc_type == "quality-plan":
        rows_html = "\n".join(
            f"""      <tr>
        <td class="spec-sub">{_esc(item.pos)}</td>
        <td><strong>{_esc(item.description)}</strong></td>
        <td>{_esc(item.specification)}</td>
        <td class="n">{_esc(item.quantity)}</td>
        <td class="n">{_esc(item.unit_price)}</td>
        <td class="n"><strong>{_esc(item.total)}</strong></td>
      </tr>"""
            for item in slots.line_items
        )
        badges_html = "\n".join(
            f'    <span class="spec-badge">{_esc(_smart_trim_doc(b, 68))}</span>'
            for b in badges[:5]
            if b and b.strip()
        )
        note_html = f'  <div class="note">{_esc(slots.amber_callout_note)}</div>' if slots.amber_callout_note else ""
        body_html = f"""
<section class="page" data-doc-type="quality-plan" data-brand-id="{_esc(brand.brand_id)}" data-archetype="{_esc(ctx.style_archetype)}">
  <header class="doc-header">
    {logo_light_html}
    <div class="doc-kicker">
      {_esc(doc_label)} · {_esc(slots.date_label)}
      <strong>{_esc(slots.doc_number)} · {_esc(slots.valid_until_or_ref)}</strong>
    </div>
  </header>

  <h1>{_esc(slots.title)}</h1>
  <p class="lead">{_esc(slots.lead_paragraph)}</p>

  <div class="badge-strip">
{badges_html}
  </div>

  <h2>Control Characteristics &amp; Verification Gates</h2>
  <table>
    <colgroup>
      <col style="width:8%;" />
      <col style="width:24%;" />
      <col style="width:24%;" />
      <col style="width:14%;" />
      <col style="width:15%;" />
      <col style="width:15%;" />
    </colgroup>
    <thead>
      <tr>
        <th>ID</th>
        <th>Control Point</th>
        <th>Method / Tool</th>
        <th class="n">Target Spec</th>
        <th class="n">Tolerance / SLA</th>
        <th class="n">Release Status</th>
      </tr>
    </thead>
    <tbody>
{rows_html}
    </tbody>
  </table>

{note_html}

  <div class="signoff-grid">
    <div class="signoff-box">
      <div class="signoff-label">QA Lead Approval</div>
      <div class="signoff-line">{_esc(sender_name)} · {_esc(slots.date_label)}</div>
    </div>
    <div class="signoff-box">
      <div class="signoff-label">Batch / Release Decision</div>
      <div class="signoff-line">{_esc(slots.net_total or '100% Released')}</div>
    </div>
  </div>

  <h2>Archival &amp; Calibration Governance</h2>
  <p>{_esc(slots.terms_paragraph)}</p>

  <div class="page-spacer"></div>
  <footer>
    <span class="footer-legal">{_esc(footer_text)}</span>
    <span class="footer-ref">{_esc(slots.doc_number)}</span>
  </footer>
</section>"""

    else:
        # Commercial priced documents: `offer`, `invoice`, `sales-proposal`, `order-form`, `freight-quote`
        rows_html = "\n".join(
            f"""      <tr>
        <td>{_esc(item.pos)}</td>
        <td>
          <strong>{_esc(item.description)}</strong>
          {f'<div class="spec-sub">{_esc(item.specification)}</div>' if item.specification else ''}
        </td>
        <td class="{'n col-qty' if len((item.quantity or '').strip()) <= 16 else 'n'}">{_esc(item.quantity)}</td>
        <td class="n">{_esc(item.unit_price)}</td>
        <td class="n">{_esc(item.total)}</td>
      </tr>"""
            for item in slots.line_items
        )
        total_label = "Gross Total" if doc_type == "invoice" else "Net Total"
        vat_html = f'    <div class="totals-vat">{_esc(slots.vat_breakdown)}</div>' if slots.vat_breakdown else ""
        note_html = f'  <div class="note">{_esc(slots.amber_callout_note)}</div>' if slots.amber_callout_note else ""
        priced_meta_rows = _build_priced_meta_rows(doc_type, slots, sender_name)
        body_html = f"""
<section class="page" data-doc-type="{_esc(doc_type)}" data-brand-id="{_esc(brand.brand_id)}" data-archetype="{_esc(ctx.style_archetype)}">
  <div class="din-tick fold-1" aria-hidden="true"></div>
  <div class="din-tick punch" aria-hidden="true"></div>
  <div class="din-tick fold-2" aria-hidden="true"></div>

  <header class="doc-header">
    {logo_light_html}
    <div class="doc-kicker">
      {_esc(doc_label)}
      <strong>{_esc(slots.doc_number)}</strong>
    </div>
  </header>

  <div class="meta-grid">
    <div class="recipient-block">
      <div class="return-micro">{_esc(contact['return_line'])}</div><br>
      <strong>{_esc(slots.recipient_org)}</strong><br>
      {_esc(slots.recipient_contact)}<br>
      {_esc(slots.recipient_address)}
    </div>
    <div class="meta-kv">
{priced_meta_rows}
    </div>
  </div>

  <h1>{_esc(slots.title)}</h1>
  <p class="lead">{_esc(slots.lead_paragraph)}</p>

  <h2>Items &amp; Commercial Breakdown</h2>
  <table>
    <colgroup>
      <col style="width:9%;" />
      <col style="width:41%;" />
      <col style="width:15%;" />
      <col style="width:17%;" />
      <col style="width:18%;" />
    </colgroup>
    <thead>
      <tr>
        <th style="white-space:nowrap;">Pos.</th>
        <th>Description &amp; Specification</th>
        <th class="n col-qty">Qty</th>
        <th class="n">Unit price</th>
        <th class="n">Total</th>
      </tr>
    </thead>
    <tbody>
{rows_html}
    </tbody>
  </table>

  <div class="totals-box">
    <div class="totals-row">
      <span>{total_label}</span>
      <span>{_esc(slots.net_total)}</span>
    </div>
{vat_html}
  </div>

{note_html}

  <h2>Commercial Terms &amp; Quality Assurance</h2>
  <p>{_esc(slots.terms_paragraph)}</p>

  <div class="page-spacer"></div>
  <footer>
    <span class="footer-legal">{_esc(footer_text)}</span>
    <span class="footer-ref">{_esc(brand.identity.name)} · {_esc(slots.doc_number)}</span>
  </footer>
</section>"""

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{_esc(brand.identity.name)} – {_esc(slots.title)} ({_esc(slots.doc_number)})</title>
{gfonts}
<style>
{base_css}
</style>
</head>
<body class="{archetype_cls}">
{body_html}
</body>
</html>
"""


def _collect_authoritative_sebastian_rules(
    ctx: BrandDesignContext,
) -> list[SebastianRule]:
    """Merge sibling `design-systems/<doc_type>.json` rules with `token_bundle.rules`, avoiding contradictory synthesized rules."""
    rules_by_id: dict[str, SebastianRule] = {}

    # 1. Start with non-contradictory bundle rules
    for rule in ctx.token_bundle.rules:
        spec = rule.check_spec or {}
        expected = str(spec.get("expected", "")).strip().lower()
        banned = {str(b).strip().lower() for b in spec.get("banned", []) if b}
        if expected and expected in banned:
            # Skip contradictory synthesized rule (e.g. when onboarding avoids `DB Sans` for body while heading_font was measured as `DB Sans`)
            continue
        rules_by_id[rule.id] = rule

    # 2. Prefer Sebastian's authoritative per-document `rules.brand` from sibling design-system JSON
    ds = ctx.sibling_design_system
    if isinstance(ds, dict):
        raw_brand_rules = ((ds.get("rules") or {}).get("brand")) or []
        for raw_r in raw_brand_rules:
            if not isinstance(raw_r, dict) or not raw_r.get("id"):
                continue
            try:
                parsed = SebastianRule.model_validate(raw_r)
                spec = parsed.check_spec or {}
                expected = str(spec.get("expected", "")).strip().lower()
                banned = {str(b).strip().lower() for b in spec.get("banned", []) if b}
                if expected and expected in banned:
                    continue
                rules_by_id[parsed.id] = parsed
            except Exception as exc:  # noqa: BLE001
                logger.debug("Skipped malformed sibling rule %s: %s", raw_r.get("id"), exc)
                continue

    return list(rules_by_id.values())


def _sanitize_and_enrich_slots(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    slots: PlannedDocumentSlotData,
    fallback_slots: PlannedDocumentSlotData,
) -> PlannedDocumentSlotData:
    """Lint generated slot copy against cross-brand Mustermann leakage, banned clichés, and missing essential slots."""
    blob = slots.model_dump_json().lower()
    if not is_cnc_machining_brand(brand):
        for leak in MUSTERMANN_LEAK_PATTERNS:
            if leak in blob:
                return fallback_slots

    # Backfill essential fields if omitted by LLM structured output
    if not slots.doc_number:
        slots.doc_number = fallback_slots.doc_number
    if not slots.footer_text:
        slots.footer_text = fallback_slots.footer_text
    if not slots.sender_name:
        slots.sender_name = fallback_slots.sender_name
    if not slots.sender_role:
        slots.sender_role = fallback_slots.sender_role
    if not slots.sender_email:
        slots.sender_email = fallback_slots.sender_email
    if not slots.sender_phone:
        slots.sender_phone = fallback_slots.sender_phone
    if not slots.sender_website:
        slots.sender_website = fallback_slots.sender_website
    if slots.doc_type == "business-letter" and not slots.body_paragraphs:
        slots.body_paragraphs = fallback_slots.body_paragraphs
        slots.salutation = slots.salutation or fallback_slots.salutation
        slots.closing_signoff = slots.closing_signoff or fallback_slots.closing_signoff
    if slots.doc_type in {"one-pager", "brochure", "datasheet", "product-sheet"} and not slots.key_metrics:
        slots.key_metrics = fallback_slots.key_metrics
    if slots.doc_type in {"datasheet", "product-sheet", "quality-plan", "one-pager", "brochure"} and not slots.spec_badges:
        slots.spec_badges = fallback_slots.spec_badges
    if slots.doc_type in PRICED_DOC_TYPES and not slots.line_items:
        slots.line_items = fallback_slots.line_items
        slots.net_total = slots.net_total or fallback_slots.net_total
        slots.vat_breakdown = slots.vat_breakdown or fallback_slots.vat_breakdown

    # Scrub any avoided colors/fonts from prose fields
    eff_heading, _, _, _ = _resolve_effective_fonts(brand, ctx)
    for field_name in ("title", "lead_paragraph", "amber_callout_note", "terms_paragraph", "footer_text"):
        val = getattr(slots, field_name, "")
        if val:
            setattr(slots, field_name, _sanitize_css_value(val, brand, ctx, eff_heading))
    return slots


_PLACEHOLDER_TOKEN_RE = re.compile(r"\b(?:TODO|TBD)\b|lorem\s+ipsum", re.IGNORECASE)
_NUMBER_TOKEN_RE = re.compile(
    r"-?\d{1,3}(?:[ \u00a0'\u2019]\d{3})+(?:[.,]\d{1,2})?|-?\d+(?:[.,'\u2019]\d+)*"
)
_VAT_PCT_RE = re.compile(
    r"(?:(\d+(?:[.,]\d+)?)\s*%\s*(?:vat|mwst|ust|tax)|(?:vat|mwst|ust|tax)\s*(\d+(?:[.,]\d+)?)\s*%)",
    re.IGNORECASE,
)
_VAT_AMT_RE = re.compile(
    r"(?:vat|mwst|ust|tax)\s*(?:[€$£]|CHF|EUR|USD|GBP)?\s*("
    r"\d{1,3}(?:[., \u00a0'\u2019]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?"
    r")",
    re.IGNORECASE,
)


def _parse_money_amount(raw: str | None) -> float | None:
    """Parse commercial quantities and monetary amounts across US/EU/Swiss formats cleanly.

    Handles `1,234.50`, `1.234,50`, `€ 38.40`, `CHF 120.00`, `5,000 units`, `12 mo`, `1'234.50`, etc.
    Returns `None` for non-numeric strings such as `"Included"` or empty values.
    """
    text = (raw or "").strip()
    if not text:
        return None
    match = _NUMBER_TOKEN_RE.search(text)
    if not match:
        return None
    token = re.sub(r"[ \u00a0'\u2019]", "", match.group(0))
    if not token:
        return None

    has_dot = "." in token
    has_comma = "," in token

    if has_dot and has_comma:
        if token.rfind(",") > token.rfind("."):
            # European: 1.234,50 -> 1234.50
            normalized = token.replace(".", "").replace(",", ".")
        else:
            # US/UK: 1,234.50 -> 1234.50
            normalized = token.replace(",", "")
    elif has_comma:
        parts = token.split(",")
        if len(parts) == 2 and len(parts[1]) in {1, 2}:
            normalized = f"{parts[0]}.{parts[1]}"
        else:
            normalized = token.replace(",", "")
    elif has_dot:
        parts = token.split(".")
        if len(parts) > 2:
            normalized = token.replace(".", "")
        elif len(parts[1]) == 3 and len(parts[0].lstrip("-")) <= 3 and parts[0].lstrip("-") != "0":
            normalized = f"{parts[0]}{parts[1]}"
        else:
            normalized = token
    else:
        normalized = token

    try:
        return float(normalized)
    except ValueError:
        return None


def verify_document_commercial_integrity(
    brand: BrandMaster,
    slots: PlannedDocumentSlotData,
) -> dict[str, Any]:
    """Deterministically validate required document fields, placeholder cleanliness, and priced line-item math."""
    issues: list[dict[str, Any]] = []

    required_fields = ("title", "doc_number", "footer_text", "sender_email")
    for field_name in required_fields:
        val = str(getattr(slots, field_name, "") or "").strip()
        if not val:
            issues.append(
                {
                    "code": "MISSING_REQUIRED_FIELD",
                    "severity": "error",
                    "field": field_name,
                    "message": f"Required document field `{field_name}` is empty for {brand.identity.name} ({slots.doc_type}).",
                }
            )
        elif _PLACEHOLDER_TOKEN_RE.search(val):
            issues.append(
                {
                    "code": "PLACEHOLDER_TOKEN_FOUND",
                    "severity": "error",
                    "field": field_name,
                    "message": f"Field `{field_name}` contains unresolved placeholder text: '{val[:80]}'.",
                }
            )

    extra_text_fields = ("lead_paragraph", "terms_paragraph", "amber_callout_note", "net_total", "vat_breakdown")
    for field_name in extra_text_fields:
        val = str(getattr(slots, field_name, "") or "").strip()
        if val and _PLACEHOLDER_TOKEN_RE.search(val):
            issues.append(
                {
                    "code": "PLACEHOLDER_TOKEN_FOUND",
                    "severity": "error",
                    "field": field_name,
                    "message": f"Field `{field_name}` contains unresolved placeholder text.",
                }
            )

    for idx, item in enumerate(slots.line_items):
        for sub_name in ("description", "specification", "quantity", "unit_price", "total"):
            sub_val = str(getattr(item, sub_name, "") or "").strip()
            if sub_val and _PLACEHOLDER_TOKEN_RE.search(sub_val):
                issues.append(
                    {
                        "code": "PLACEHOLDER_TOKEN_FOUND",
                        "severity": "error",
                        "field": f"line_items[{idx}].{sub_name}",
                        "message": f"Line item {item.pos} `{sub_name}` contains unresolved placeholder text.",
                    }
                )

    if slots.doc_type in PRICED_DOC_TYPES:
        if not slots.line_items:
            issues.append(
                {
                    "code": "MISSING_LINE_ITEMS",
                    "severity": "error",
                    "field": "line_items",
                    "message": f"Priced document `{slots.doc_type}` must contain at least one commercial line item.",
                }
            )
        else:
            numeric_totals: list[float] = []
            for idx, item in enumerate(slots.line_items):
                qty = _parse_money_amount(item.quantity)
                unit_price = _parse_money_amount(item.unit_price)
                row_total = _parse_money_amount(item.total)
                if qty is not None and unit_price is not None and row_total is not None:
                    expected_row = qty * unit_price
                    row_tol = max(0.05, 0.01 * abs(row_total))
                    if abs(expected_row - row_total) > row_tol:
                        issues.append(
                            {
                                "code": "LINE_ITEM_MATH_MISMATCH",
                                "severity": "error",
                                "field": f"line_items[{idx}].total",
                                "pos": item.pos,
                                "expected": round(expected_row, 2),
                                "actual": round(row_total, 2),
                                "message": (
                                    f"Line item {item.pos}: qty ({qty:g}) * unit_price ({unit_price:,.2f}) = "
                                    f"{expected_row:,.2f}, but row total is {row_total:,.2f}."
                                ),
                            }
                        )
                if row_total is not None:
                    numeric_totals.append(row_total)

            declared_total = _parse_money_amount(slots.net_total)
            if declared_total is None:
                issues.append(
                    {
                        "code": "MISSING_NET_TOTAL",
                        "severity": "error",
                        "field": "net_total",
                        "message": f"Priced document `{slots.doc_type}` is missing a parseable `net_total` amount.",
                    }
                )
            elif numeric_totals:
                line_sum = sum(numeric_totals)
                sum_tol = max(1.0, 0.01 * abs(line_sum))
                direct_match = abs(line_sum - declared_total) <= sum_tol
                vat_explained = False

                if not direct_match and slots.doc_type == "invoice" and slots.vat_breakdown:
                    vat_amt_match = _VAT_AMT_RE.search(slots.vat_breakdown)
                    if vat_amt_match:
                        vat_amt = _parse_money_amount(vat_amt_match.group(1))
                        if vat_amt is not None:
                            expected_gross = line_sum + vat_amt
                            gross_tol = max(1.0, 0.01 * abs(expected_gross))
                            if abs(expected_gross - declared_total) <= gross_tol:
                                vat_explained = True

                    if not vat_explained:
                        vat_pct_match = _VAT_PCT_RE.search(slots.vat_breakdown)
                        if vat_pct_match:
                            pct_raw = vat_pct_match.group(1) or vat_pct_match.group(2)
                            pct = _parse_money_amount(pct_raw)
                            if pct is not None and 0.0 < pct <= 40.0:
                                expected_gross = line_sum * (1.0 + pct / 100.0)
                                gross_tol = max(1.0, 0.01 * abs(expected_gross))
                                if abs(expected_gross - declared_total) <= gross_tol:
                                    vat_explained = True

                if not direct_match and not vat_explained:
                    issues.append(
                        {
                            "code": "NET_TOTAL_MISMATCH",
                            "severity": "error",
                            "field": "net_total",
                            "expected": round(line_sum, 2),
                            "actual": round(declared_total, 2),
                            "message": (
                                f"Line items sum to {line_sum:,.2f}, which does not match declared total "
                                f"{declared_total:,.2f} (vat_breakdown='{slots.vat_breakdown}')."
                            ),
                        }
                    )

    error_count = sum(1 for item in issues if item.get("severity", "error") == "error")
    warning_count = sum(1 for item in issues if item.get("severity") == "warning")
    score = max(0, 100 - error_count * 20 - warning_count * 5)
    return {
        "passed": error_count == 0,
        "score": score,
        "issues": issues,
    }


def _remediate_document_slots_deterministically(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    slots: PlannedDocumentSlotData,
    fallback_slots: PlannedDocumentSlotData,
    directives: list[dict[str, Any]],
    human_feedback: str = "",
) -> PlannedDocumentSlotData:
    """Deterministically repair commercial totals, missing fields, placeholders, directives, and feedback."""
    repaired = slots.model_copy(deep=True)
    contact = _extract_brand_contact_identity(brand, ctx)
    cur = contact["currency"]

    # 1. Backfill missing or placeholder-tainted scalar fields from deterministic defaults
    for field_name in (
        "title",
        "doc_number",
        "footer_text",
        "sender_name",
        "sender_role",
        "sender_email",
        "sender_phone",
        "sender_website",
        "lead_paragraph",
        "terms_paragraph",
        "amber_callout_note",
    ):
        val = str(getattr(repaired, field_name, "") or "").strip()
        fallback_val = str(getattr(fallback_slots, field_name, "") or "").strip()
        if not val and field_name in {"title", "doc_number", "footer_text", "sender_email", "sender_name", "sender_role"}:
            setattr(repaired, field_name, fallback_val)
        elif val and _PLACEHOLDER_TOKEN_RE.search(val):
            cleaned = _PLACEHOLDER_TOKEN_RE.sub("", val).strip(" ·:-—")
            setattr(repaired, field_name, cleaned if len(cleaned) >= 6 else fallback_val)

    # 2. Repair line item placeholders & priced document math
    if repaired.doc_type in PRICED_DOC_TYPES:
        if not repaired.line_items:
            repaired.line_items = [li.model_copy(deep=True) for li in fallback_slots.line_items]

        recomputed_sum = 0.0
        for idx, item in enumerate(repaired.line_items):
            fb_item = fallback_slots.line_items[idx] if idx < len(fallback_slots.line_items) else None
            for sub_name in ("description", "specification", "quantity", "unit_price", "total"):
                sub_val = str(getattr(item, sub_name, "") or "").strip()
                if sub_val and _PLACEHOLDER_TOKEN_RE.search(sub_val):
                    fb_sub = str(getattr(fb_item, sub_name, "") or "") if fb_item else ""
                    cleaned = _PLACEHOLDER_TOKEN_RE.sub("", sub_val).strip(" ·:-—")
                    setattr(item, sub_name, cleaned if cleaned else fb_sub)

            qty = _parse_money_amount(item.quantity)
            unit_price = _parse_money_amount(item.unit_price)
            row_total = _parse_money_amount(item.total)
            if qty is not None and unit_price is not None:
                expected_row = round(qty * unit_price, 2)
                if row_total is None or abs(expected_row - row_total) > max(0.05, 0.01 * abs(row_total)):
                    item.total = f"{cur} {expected_row:,.2f}"
                    row_total = expected_row
            if row_total is not None:
                recomputed_sum += row_total

        recomputed_sum = round(recomputed_sum, 2)
        vat_pct: float | None = None
        if repaired.vat_breakdown:
            m_pct = _VAT_PCT_RE.search(repaired.vat_breakdown)
            if m_pct:
                vat_pct = _parse_money_amount(m_pct.group(1) or m_pct.group(2))

        if repaired.doc_type == "invoice" and vat_pct is not None and 0.0 < vat_pct <= 40.0:
            vat_amt = round(recomputed_sum * (vat_pct / 100.0), 2)
            gross_total = round(recomputed_sum + vat_amt, 2)
            repaired.net_total = f"{cur} {gross_total:,.2f}"
            repaired.vat_breakdown = (
                f"Net {cur} {recomputed_sum:,.2f} · {vat_pct:g} % VAT {cur} {vat_amt:,.2f} · "
                f"Gross Total {cur} {gross_total:,.2f}"
            )
        else:
            repaired.net_total = f"{cur} {recomputed_sum:,.2f}"
            if vat_pct is not None and 0.0 < vat_pct <= 40.0:
                vat_amt = round(recomputed_sum * (vat_pct / 100.0), 2)
                gross_total = round(recomputed_sum + vat_amt, 2)
                repaired.vat_breakdown = (
                    f"Net {cur} {recomputed_sum:,.2f} · Plus {vat_pct:g} % VAT {cur} {vat_amt:,.2f} · "
                    f"Gross {cur} {gross_total:,.2f}"
                )

    # 3. Apply explicit targeted field directives when provided
    editable_str_fields = {
        "title",
        "lead_paragraph",
        "amber_callout_note",
        "terms_paragraph",
        "valid_until_or_ref",
        "recipient_org",
        "recipient_contact",
        "recipient_address",
        "salutation",
        "closing_signoff",
    }
    for directive in directives or []:
        if not isinstance(directive, dict):
            continue
        target_field = str(directive.get("field") or directive.get("target") or "").strip()
        replacement = directive.get("replacement") or directive.get("value") or directive.get("suggested_value")
        if target_field in editable_str_fields and isinstance(replacement, str) and replacement.strip():
            setattr(repaired, target_field, replacement.strip())

    # 4. Apply human feedback cleanly without introducing placeholders or avoided tokens
    feedback_clean = re.sub(r"\s+", " ", (human_feedback or "").strip())
    if feedback_clean and not _PLACEHOLDER_TOKEN_RE.search(feedback_clean):
        low_fb = feedback_clean.lower()
        if any(k in low_fb for k in ("title", "headline", "focus")):
            snippet = re.sub(
                r"^(?:update|change|set|focus(?:\s+on)?|make)\s+(?:the\s+)?(?:title|headline|focus)\s*(?:to|:)?\s*",
                "",
                feedback_clean,
                flags=re.IGNORECASE,
            ).strip(" .")
            if snippet and snippet.lower() not in repaired.title.lower():
                repaired.title = _compose_document_title(repaired.title, snippet, brand.identity.name, repaired.doc_type)
        elif any(k in low_fb for k in ("term", "payment", "delivery", "validity", "warranty", "sla")):
            if feedback_clean.lower() not in repaired.terms_paragraph.lower():
                repaired.terms_paragraph = (
                    f"{repaired.terms_paragraph.rstrip('. ')}. {feedback_clean.rstrip('.')}."
                    if repaired.terms_paragraph
                    else f"{feedback_clean.rstrip('.')}."
                )
        else:
            if feedback_clean.lower() not in repaired.amber_callout_note.lower():
                repaired.amber_callout_note = (
                    f"{repaired.amber_callout_note.rstrip('. ')} · {_smart_trim_doc(feedback_clean, 120)}"
                    if repaired.amber_callout_note
                    else _smart_trim_doc(feedback_clean, 140)
                )

    return _sanitize_and_enrich_slots(brand, ctx, repaired, fallback_slots)


def repair_document_slots(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    slots: PlannedDocumentSlotData,
    directives: list[dict[str, Any]],
    *,
    human_feedback: str = "",
    model_used: str = "gemini-4-hydrogen",
) -> PlannedDocumentSlotData:
    """Surgically repair targeted document slots via Gemini when live, with deterministic math & field fallback."""
    fallback_slots = build_default_document_slots(
        brand,
        slots.doc_type,
        human_feedback or None,
        brand_ctx=ctx,
    )
    vg = ctx.voice_guardrails
    system_prompt = (
        f"You are a precision commercial editor repairing targeted slots in `PlannedDocumentSlotData` for "
        f"{brand.identity.name} ({brand.brand_id}). Modify ONLY the fields implicated by the repair directives "
        f"or human feedback while preserving all valid fields intact. "
        f"Obey tone ({', '.join(vg.get('tone_of_voice', []))}), avoid banned phrases "
        f"({', '.join(vg.get('banned_phrases', [])[:8]) or 'none'}), rejected colors "
        f"({', '.join(ctx.avoid_colors) or 'none'}), and rejected fonts ({', '.join(ctx.avoid_fonts) or 'none'}). "
        "Never emit TODO, TBD, or Lorem Ipsum. Ensure every priced line item total equals qty * unit_price "
        "and that net_total / vat_breakdown reconcile arithmetically."
    )
    user_prompt = (
        f"Current PlannedDocumentSlotData:\n{slots.model_dump_json(indent=2)}\n\n"
        f"Repair Directives:\n{json.dumps(directives, indent=2, ensure_ascii=False)}\n\n"
        f"Human Feedback: {human_feedback or 'None'}\n\n"
        f"DESIGN.md excerpt:\n{ctx.design_md[:1800]}"
    )

    candidate = generate_structured(
        model_name=model_used,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=PlannedDocumentSlotData,
        temperature=0.15,
    )
    if isinstance(candidate, PlannedDocumentSlotData):
        candidate.doc_type = slots.doc_type
        sanitized = _sanitize_and_enrich_slots(brand, ctx, candidate, fallback_slots)
        integrity = verify_document_commercial_integrity(brand, sanitized)
        if integrity["passed"]:
            return sanitized
        return _remediate_document_slots_deterministically(
            brand,
            ctx,
            sanitized,
            fallback_slots,
            directives,
            human_feedback="",
        )

    return _remediate_document_slots_deterministically(
        brand,
        ctx,
        slots,
        fallback_slots,
        directives,
        human_feedback=human_feedback,
    )


def render_planned_document(
    brand: BrandMaster,
    doc_type: PlannedDocType = "offer",
    custom_focus: str | None = None,
    slot_override: PlannedDocumentSlotData | None = None,
    model_used: str = "gemini-4-hydrogen",
    output_dir: str | Path | None = None,
    brand_path: str | Path | None = None,
) -> RenderedPlannedDocument:
    """Compile, DESIGN.md-lint, CIEDE2000-verify, record to Qontext, and save a planned business document."""
    base_dir = Path(output_dir) if output_dir else DEFAULT_DOCS_DIR
    if not base_dir.is_absolute():
        base_dir = PROJECT_ROOT / base_dir
    doc_dir = base_dir / brand.brand_id
    doc_dir.mkdir(parents=True, exist_ok=True)

    ctx = build_brand_design_context(brand, brand_path=brand_path, doc_type=doc_type)
    _ensure_brand_logo(brand)

    fallback_slots = build_default_document_slots(
        brand,
        doc_type,
        custom_focus,
        brand_path=brand_path,
        brand_ctx=ctx,
    )
    slots = slot_override
    if slots is None:
        vg = ctx.voice_guardrails
        ds_guidance = ""
        if isinstance(ctx.sibling_design_system, dict):
            fg = (ctx.sibling_design_system.get("rules") or {}).get("format_guidance") or []
            if fg:
                ds_guidance = "\nFormat guidance: " + " | ".join(str(x) for x in fg)
        generated = generate_structured(
            model_name=model_used,
            system_prompt=(
                f"You populate structured slot data (`PlannedDocumentSlotData`) for the `business-document-templates` skill "
                f"using {model_used}. Never write HTML or CSS. Ground every field in {brand.identity.name}'s actual domain, "
                f"offerings, legal imprint, and voice ({', '.join(vg.get('tone_of_voice', []))}). "
                f"NEVER use banned phrases ({', '.join(vg.get('banned_phrases', [])[:8])}), rejected colors "
                f"({', '.join(ctx.avoid_colors)}), or rejected fonts ({', '.join(ctx.avoid_fonts)})."
                f"{ds_guidance}"
            ),
            user_prompt=(
                f"Document Type: {doc_type}\n"
                f"Custom Focus: {custom_focus or 'Standard commercial/technical specimen'}\n"
                f"Verified Metrics: {json.dumps(ctx.verified_metrics, ensure_ascii=False)}\n"
                f"BrandMaster:\n{brand.model_dump_json(indent=2)}"
            ),
            schema=PlannedDocumentSlotData,
            temperature=0.2,
        )
        slots = (
            _sanitize_and_enrich_slots(brand, ctx, generated, fallback_slots)
            if isinstance(generated, PlannedDocumentSlotData)
            else fallback_slots
        )
    else:
        slots = _sanitize_and_enrich_slots(brand, ctx, slots, fallback_slots)

    commercial_integrity = verify_document_commercial_integrity(brand, slots)

    html_text = render_planned_document_html(
        brand,
        slots,
        token_bundle=ctx.token_bundle,
        brand_path=brand_path,
        brand_ctx=ctx,
    )

    # 1. Post-render DESIGN.md artifact lint (anti-slop, avoided colors/fonts, CSS vars, cross-brand leakage)
    lint_report = lint_html_document_against_design_md(
        brand=brand,
        html_content=html_text,
        artifact_label=f"{doc_type}.html",
    )

    # 2. Verify against Sebastian's exact `check_spec` CIEDE2000 & font rules
    eff_heading, eff_body, _, _ = _resolve_effective_fonts(brand, ctx)
    active_rules = _collect_authoritative_sebastian_rules(ctx)
    rule_eval = evaluate_sebastian_rules(
        brand=brand,
        tokens_by_path=ctx.token_bundle.tokens_by_path,
        rules=active_rules,
        candidate_colors=[
            brand.visuals.colors.primary,
            brand.visuals.colors.accent,
            brand.visuals.colors.text_primary,
        ],
        candidate_fonts=[eff_heading, eff_body],
        accident_colors=ctx.token_bundle.accident_tokens_isolated,
    )

    doc_id = f"doc-{brand.brand_id}-{doc_type}"
    html_path = doc_dir / f"{doc_type}.html"
    json_path = doc_dir / f"{doc_type}.json"

    html_path.write_text(html_text, encoding="utf-8")
    tokens_bound = {
        "color.primary": brand.visuals.colors.primary,
        "color.accent": brand.visuals.colors.accent,
        "color.text": brand.visuals.colors.text_primary,
        "color.background": brand.visuals.colors.background,
        "color.on_primary": ctx.on_primary_hex,
        "color.on_accent": ctx.on_accent_hex,
        "font.heading": eff_heading,
        "font.body": eff_body,
        "scale.h1": brand.visuals.typography.scale.h1,
        "scale.body": brand.visuals.typography.scale.body,
    }

    result = RenderedPlannedDocument(
        doc_id=doc_id,
        brand_id=brand.brand_id,
        doc_type=doc_type,
        title=slots.title,
        model_used=model_used,
        tokens_bound=tokens_bound,
        rule_check_passed=rule_eval.passed,
        html_path=str(html_path),
        html_url=f"/outputs/documents/{brand.brand_id}/{doc_type}.html",
        json_path=str(json_path),
        slot_data=slots,
        design_md_lint=lint_report.model_dump(mode="json"),
        commercial_integrity=commercial_integrity,
        sibling_design_system_used=ctx.sibling_design_system is not None,
        style_archetype=ctx.style_archetype,
    )
    json_path.write_text(
        json.dumps(result.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )

    # 3. Record artifact generation in Qontext shared brand memory
    try:
        record_artifact_memory(
            brand_id=brand.brand_id,
            artifact_type=f"document:{doc_type}",
            summary=(
                f"Generated {doc_type} '{slots.title}' ({slots.doc_number}) "
                f"[archetype={ctx.style_archetype}, lint={lint_report.score}/100, "
                f"sebastian_rules={'PASS' if rule_eval.passed else 'REVIEW'}, "
                f"sibling_ds={ctx.sibling_design_system is not None}]."
            ),
        )
    except Exception as exc:  # noqa: BLE001
        logger.debug("Qontext artifact memory recording skipped: %s", exc)

    return result
