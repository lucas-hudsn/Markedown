"""Deterministic A4 Print & Digital Document Templates for Sebastian's `document_plan` (`src/renderers/document_templates.py`).

Implements the `business-document-templates` skill (`skills/business-document-templates/SKILL.md`):
- Renders any document type from Sebastian's onboarding `document_plan` (`offer`, `datasheet`,
  `invoice`, `delivery-note`, `quality-plan`, `business-letter`, `email-signature`)
- Uses pre-engineered, tokenized A4 print/screen templates modeled directly on Sebastian's
  `onboarding/data/examples/example-document.html`, binding confirmed DTCG tokens
  (`color.primary` `#0050D8`, `color.accent` `#FFB000`, `color.text` `#1F2933`,
  `font.heading` `Helvetica Neue`, `font.body` `Georgia`, `scale.h1` `30pt`, `scale.body` `10.5pt`).
- Zero AI HTML/CSS coding: models only pass structured slot data to `render_planned_document(...)`.
"""

from __future__ import annotations

import html
import json
import os
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.design_tools.sebastian_tokens import (
    CompiledDesignTokenBundle,
    compile_sebastian_design_tokens,
    evaluate_sebastian_rules,
)
from src.models.brand import BrandMaster


def generate_structured(*args: Any, **kwargs: Any) -> Any:
    from src.agents.gemini_client import generate_structured as _gen

    return _gen(*args, **kwargs)


def _is_industrial_or_manufacturing(brand: BrandMaster) -> bool:
    if brand.onboarding and brand.onboarding.sector:
        sec_blob = (
            f"{brand.onboarding.sector.sector} {brand.onboarding.sector.family} "
            f"{brand.onboarding.sector.category}"
        ).lower()
        if any(k in sec_blob for k in ("manufactur", "machine", "industrial", "automotive")):
            return True
    mission_blob = f"{brand.identity.name} {brand.identity.mission} {brand.identity.tagline}".lower()
    return any(
        k in mission_blob
        for k in ("cnc", "pr\u00e4zision", "prazision", "machin", "milled", "turned", "tolerance")
    )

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
]

SUPPORTED_PLANNED_DOC_TYPES: tuple[PlannedDocType, ...] = (
    "offer",
    "datasheet",
    "invoice",
    "delivery-note",
    "quality-plan",
    "business-letter",
    "email-signature",
)


class DocumentLineItem(BaseModel):
    """Structured table row for offers, invoices, delivery notes, datasheets, or quality plans."""

    pos: str
    description: str
    specification: str = ""
    quantity: str = "250"
    unit_price: str = "€ 38.40"
    total: str = "€ 9,600.00"


class PlannedDocumentSlotData(BaseModel):
    """Validated slot payload populated via tool call for a planned business document."""

    doc_type: PlannedDocType
    doc_number: str
    date_label: str = "28 November 2026"
    valid_until_or_ref: str = "28 December 2026"
    recipient_org: str = "Beispiel Antriebstechnik AG"
    recipient_contact: str = "Purchasing, Ms Erika Beispiel"
    recipient_address: str = "Beispielweg 12 · 54321 Beispielstadt"
    title: str
    lead_paragraph: str
    line_items: list[DocumentLineItem] = Field(default_factory=list)
    net_total: str = "€ 23,105.00"
    amber_callout_note: str = "Delivery: 6 weeks after order. Prices are net, plus 19 % VAT."
    terms_paragraph: str = "Payment within 30 days net. Delivery EXW Musterstadt. Includes 3D CMM first-article inspection protocol."
    footer_text: str = ""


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


def _esc(val: str | None) -> str:
    return html.escape(val or "")


def build_default_document_slots(
    brand: BrandMaster,
    doc_type: PlannedDocType,
    custom_focus: str | None = None,
) -> PlannedDocumentSlotData:
    """Build deterministic domain-grounded slot data for any document in Sebastian's `document_plan`.

    Adapts dynamically to the brand's sector, keywords, mission, and target audience so any new brand
    loaded from `master_brand.json` receives authentic, domain-appropriate specimen items.
    """
    name = brand.identity.name
    focus = (custom_focus or "").strip()
    industrial = _is_industrial_or_manufacturing(brand)
    audience = brand.identity.target_audience or "Commercial & enterprise partners"
    keywords = brand.identity.keywords or ["core specification", "quality assurance", "delivery"]

    if not industrial:
        kw1 = keywords[0] if len(keywords) > 0 else "Core Deliverable"
        kw2 = keywords[1] if len(keywords) > 1 else "Implementation & QA"
        kw3 = keywords[2] if len(keywords) > 2 else "Service Level Guarantee"
        footer_generic = (
            f"{name} · {brand.source_url if brand.source_url != 'https://example.com' else 'Official Brand Specimen'} · "
            f"DESIGN.md & Sebastian DTCG Token Verified"
        )
        return PlannedDocumentSlotData(
            doc_type=doc_type,
            doc_number=f"{doc_type[:2].upper()}-2026-0104",
            recipient_org=f"{audience} — Client Partner",
            recipient_contact="Executive & Procurement Team",
            recipient_address="Client Operations",
            title=f"{doc_type.replace('-', ' ').title()}" + (f" — {focus[:48]}" if focus else f" — {name}"),
            lead_paragraph=(
                brand.identity.mission
                or f"{name} provides {brand.identity.tagline or 'verified solutions'} tailored for {audience.lower()}."
            ),
            line_items=[
                DocumentLineItem(
                    pos="01",
                    description=f"{name} — {kw1.capitalize()}",
                    specification=f"Aligned with {name} quality & governance standards",
                    quantity="1",
                    unit_price="Included",
                    total="Verified",
                ),
                DocumentLineItem(
                    pos="02",
                    description=f"Dedicated {kw2.capitalize()} Workstream",
                    specification=f"Built for {audience}",
                    quantity="1",
                    unit_price="Standard",
                    total="Confirmed",
                ),
                DocumentLineItem(
                    pos="03",
                    description=f"Audit & {kw3.capitalize()}",
                    specification="100% token & specification compliance",
                    quantity="1",
                    unit_price="SLA",
                    total="100%",
                ),
            ],
            net_total="Confirmed Scope & Schedule",
            amber_callout_note=(
                f"Priority Notice: Valid for 30 days. All deliverables adhere to {name}'s confirmed brand and quality rules."
            ),
            terms_paragraph=(
                f"Headings and table headers use confirmed primary ({brand.visuals.colors.primary}) in "
                f"{brand.visuals.typography.heading_font}; running copy uses {brand.visuals.typography.body_font}."
            ),
            footer_text=footer_generic,
        )

    if brand.identity.legal:
        lg = brand.identity.legal
        legal_name = (
            brand.identity.company_profile.legal_name
            if (brand.identity.company_profile and brand.identity.company_profile.legal_name)
            else f"{name} GmbH"
        )
        directors = ", ".join(lg.managing_directors) if lg.managing_directors else ""
        footer_parts = [
            legal_name,
            lg.street_address,
            f"{lg.postal_code} {lg.city}".strip(),
            lg.commercial_register,
            f"Managing director: {directors}" if directors else "",
            f"VAT ID {lg.vat_id}" if lg.vat_id else "",
        ]
        footer = " · ".join(p for p in footer_parts if p)
    else:
        footer = (
            f"{name} GmbH · Musterstraße 1 · 12345 Musterstadt · "
            f"Amtsgericht Musterstadt HRB 00000 · DESIGN.md & Sebastian DTCG Token Verified"
        )

    if doc_type == "offer":
        return PlannedDocumentSlotData(
            doc_type="offer",
            doc_number="A-2026-0417",
            title="Offer" if not focus else f"Offer — {focus[:48]}",
            lead_paragraph=(
                "Dear Ms Beispiel, thank you for your enquiry. We offer the following CNC precision parts, "
                "turned and milled from your drawings, including 3D CMM first-article inspection."
            ),
            line_items=[
                DocumentLineItem(
                    pos="1",
                    description="Drive shaft, 42CrMo4, Ø 28.00 mm ± 0.01 mm, drawing 7741-B",
                    specification="ISO 2768-mK · Ra 0.8 µm",
                    quantity="250",
                    unit_price="€ 38.40",
                    total="€ 9,600.00",
                ),
                DocumentLineItem(
                    pos="2",
                    description="Bearing housing, EN AW-6082, anodised, drawing 7802-A",
                    specification="Hard anodised 25 µm · ± 0.01 mm",
                    quantity="250",
                    unit_price="€ 52.10",
                    total="€ 13,025.00",
                ),
                DocumentLineItem(
                    pos="3",
                    description="First-article inspection report with 3D CMM measurement",
                    specification="EN 10204 3.1 + Zeiss 3D protocol",
                    quantity="1",
                    unit_price="€ 480.00",
                    total="€ 480.00",
                ),
            ],
            net_total="€ 23,105.00",
            amber_callout_note="Delivery: 6 weeks after order. Prices are net, plus 19 % VAT.",
            terms_paragraph=(
                "Payment within 30 days net. Delivery EXW Musterstadt. All headings and table headers "
                "use confirmed Signal Blue (#0050D8) and Helvetica Neue Bold."
            ),
            footer_text=footer,
        )

    if doc_type == "datasheet":
        return PlannedDocumentSlotData(
            doc_type="datasheet",
            doc_number="DS-2026-7741B",
            title="Product Datasheet — CNC Drive Assembly 7741-B / 7802-A",
            lead_paragraph=(
                f"Technical specification sheet for {name} precision turned 42CrMo4 drive shafts "
                "and anodised EN AW-6082 bearing housings for industrial machine builders."
            ),
            line_items=[
                DocumentLineItem(
                    pos="01",
                    description="Nominal Shaft Diameter & Fit Tolerance",
                    specification="Drawing 7741-B · Bearing seat",
                    quantity="Ø 28.00 mm",
                    unit_price="± 0.01 mm",
                    total="100% 3D CMM",
                ),
                DocumentLineItem(
                    pos="02",
                    description="Base Alloy & Heat Treatment",
                    specification="EN 10204 3.1 Certificate",
                    quantity="42CrMo4 / EN AW-6082",
                    unit_price="Ra 0.8 µm",
                    total="Verified",
                ),
                DocumentLineItem(
                    pos="03",
                    description="Concentricity & Axial Runout",
                    specification="DIN ISO 1101",
                    quantity="≤ 0.008 mm",
                    unit_price="± 0.005 mm",
                    total="FAI Certified",
                ),
            ],
            net_total="Batch Size: 1–250+ pcs",
            amber_callout_note="Critical Tolerance Notice: All mating bearing surfaces held to Ø 28.00 mm ± 0.01 mm.",
            terms_paragraph="CAD formats accepted: STEP AP214, IGES, and PDF technical drawings to DIN ISO 2768-mK.",
            footer_text=footer,
        )

    if doc_type == "delivery-note":
        return PlannedDocumentSlotData(
            doc_type="delivery-note",
            doc_number="LS-2026-0892",
            title="Delivery Note (Lieferschein)",
            lead_paragraph=(
                "Shipment accompanies Order Confirmation AB-2026-0417. All parts have passed "
                "100% first-article 3D coordinate measurement inspection prior to dispatch."
            ),
            line_items=[
                DocumentLineItem(
                    pos="1",
                    description="Drive shaft, 42CrMo4, Ø 28.00 mm ± 0.01 mm (Dwg 7741-B)",
                    specification="Lot #MP-26-441",
                    quantity="250 pcs",
                    unit_price="250 pcs",
                    total="FAI Passed",
                ),
                DocumentLineItem(
                    pos="2",
                    description="Bearing housing, EN AW-6082, anodised (Dwg 7802-A)",
                    specification="Lot #MP-26-442",
                    quantity="250 pcs",
                    unit_price="250 pcs",
                    total="FAI Passed",
                ),
            ],
            net_total="Total Packages: 4 Euro-Pallets (EXW)",
            amber_callout_note="Incoming QA Notice: 3D CMM Measurement Report & EN 10204 3.1 Certificates enclosed in Pouch #1.",
            terms_paragraph="Delivery EXW Musterstadt. Please report any transit damage within 5 business days.",
            footer_text=footer,
        )

    if doc_type == "quality-plan":
        return PlannedDocumentSlotData(
            doc_type="quality-plan",
            doc_number="QP-2026-FAI-01",
            title="Quality Plan & First-Article Inspection (FAI)",
            lead_paragraph=(
                f"Metrology and quality assurance control plan for {name} precision CNC assemblies."
            ),
            line_items=[
                DocumentLineItem(
                    pos="C-01",
                    description="Outer Bearing Journal Diameter",
                    specification="Zeiss Contura 3D CMM",
                    quantity="Ø 28.00 mm",
                    unit_price="± 0.01 mm",
                    total="28.002 mm (OK)",
                ),
                DocumentLineItem(
                    pos="C-02",
                    description="Housing Bore Diameter (Anodised)",
                    specification="Zeiss Contura 3D CMM",
                    quantity="Ø 62.00 mm",
                    unit_price="± 0.01 mm",
                    total="62.001 mm (OK)",
                ),
                DocumentLineItem(
                    pos="C-03",
                    description="Surface Roughness on Sealing Face",
                    specification="Mahr Perthometer",
                    quantity="Ra 0.8 µm",
                    unit_price="max 1.2 µm",
                    total="Ra 0.65 µm (OK)",
                ),
            ],
            net_total="FAI Status: 100% Released",
            amber_callout_note="Calibration Lock: All gauges calibrated to DKD/DAkkS standards prior to batch release.",
            terms_paragraph="Retained digital twin measurement records archived for 10 years.",
            footer_text=footer,
        )

    if doc_type == "invoice":
        return PlannedDocumentSlotData(
            doc_type="invoice",
            doc_number="RE-2026-1104",
            title="Invoice",
            lead_paragraph="Invoice for delivered precision CNC parts per Offer A-2026-0417 and Delivery Note LS-2026-0892.",
            line_items=[
                DocumentLineItem(
                    pos="1",
                    description="Drive shaft, 42CrMo4, Ø 28.00 mm ± 0.01 mm, drawing 7741-B",
                    quantity="250",
                    unit_price="€ 38.40",
                    total="€ 9,600.00",
                ),
                DocumentLineItem(
                    pos="2",
                    description="Bearing housing, EN AW-6082, anodised, drawing 7802-A",
                    quantity="250",
                    unit_price="€ 52.10",
                    total="€ 13,025.00",
                ),
                DocumentLineItem(
                    pos="3",
                    description="First-article inspection report with 3D measurement",
                    quantity="1",
                    unit_price="€ 480.00",
                    total="€ 480.00",
                ),
            ],
            net_total="€ 23,105.00 (Net) · € 27,494.95 (incl. 19 % VAT)",
            amber_callout_note="Payment Due: Within 30 days net without deduction (by 28 December 2026).",
            terms_paragraph="VAT ID: DE000000000 · Delivery date equals performance date.",
            footer_text=footer,
        )

    # `business-letter` or `email-signature`
    return PlannedDocumentSlotData(
        doc_type=doc_type,
        doc_number="BL-2026-09",
        title=f"{name} — Executive Technical Correspondence",
        lead_paragraph=(
            f"Thank you for partnering with {name}. Our engineering team has reviewed your drawings "
            "and confirmed ± 0.01 mm series capability across all specified positions."
        ),
        line_items=[
            DocumentLineItem(
                pos="1",
                description="Series Readiness & Tooling Fixture Review",
                quantity="Confirmed",
                unit_price="± 0.01 mm",
                total="6 Wks EXW",
            )
        ],
        net_total="Confirmed Per Drawing",
        amber_callout_note="Direct Engineering Hotline: Max Mustermann · Tel. +49 (0) 1234 5678-0",
        terms_paragraph="Best regards, Max Mustermann — Managing Director",
        footer_text=footer,
    )


def render_planned_document_html(
    brand: BrandMaster,
    slots: PlannedDocumentSlotData,
    token_bundle: CompiledDesignTokenBundle | None = None,
) -> str:
    """Compile `PlannedDocumentSlotData` + Sebastian's DTCG tokens into a self-contained A4 HTML document.

    Notice how every color, font, and size references CSS custom properties (`var(--token-*)` / `var(--brand-*)`)
    derived from Sebastian's `onboarding` measurements.
    """
    bundle = token_bundle or compile_sebastian_design_tokens(brand)
    css_vars_block = "\n    ".join(f"{k}: {v};" for k, v in bundle.css_variables.items())

    col_headers = ("Pos.", "Description / Specification", "Qty / Nominal", "Unit / Tol.", "Total / Status")
    if slots.doc_type in {"offer", "invoice"}:
        col_headers = ("Pos.", "Description", "Qty", "Unit price", "Total")

    rows_html = "\n".join(
        f"""
        <tr>
          <td>{_esc(item.pos)}</td>
          <td>
            <strong>{_esc(item.description)}</strong>
            {f'<div class="spec-sub">{_esc(item.specification)}</div>' if item.specification else ''}
          </td>
          <td class="n">{_esc(item.quantity)}</td>
          <td class="n">{_esc(item.unit_price)}</td>
          <td class="n">{_esc(item.total)}</td>
        </tr>
        """.strip()
        for item in slots.line_items
    )

    subtitle = brand.identity.tagline or "CNC parts and assemblies since 1987"
    logo_block = f"""<div class="logo">
    <div class="mark"></div>
    <div class="name">{_esc(brand.identity.name)}<small>{_esc(subtitle)}</small></div>
  </div>"""
    logo_ref = (brand.visuals.assets.logo_light or "").strip()
    if logo_ref.startswith("/outputs/"):
        logo_file = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / logo_ref[len("/outputs/") :]
        if logo_file.exists() and logo_file.suffix.lower() == ".svg":
            logo_block = f'<div class="logo logo-svg">{logo_file.read_text(encoding="utf-8").strip()}</div>'
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{_esc(brand.identity.name)} – {_esc(slots.title)} ({_esc(slots.doc_number)})</title>
<style>
  :root {{
    {css_vars_block}
  }}
  @page {{ size: A4; margin: 0; }}
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; background: #E2E8F0; }}
  body {{
    font-family: var(--token-font-body);
    font-size: var(--token-scale-body-print, 10.5pt);
    line-height: 1.5;
    color: var(--token-color-text);
    padding: 24px 0;
  }}
  .page {{
    width: 210mm;
    min-height: 297mm;
    margin: 0 auto;
    background: var(--token-color-background);
    padding: 22mm 22mm 20mm;
    position: relative;
    box-shadow: 0 16px 40px rgba(15, 23, 42, 0.18);
  }}
  .specimen {{
    position: absolute;
    top: 9mm;
    right: 22mm;
    font-family: var(--token-font-heading);
    font-size: 7pt;
    letter-spacing: .12em;
    text-transform: uppercase;
    color: var(--token-color-text-secondary);
  }}
  .logo {{
    display: flex;
    align-items: center;
    gap: 4mm;
  }}
  .logo.logo-svg svg {{
    height: 13mm;
    width: auto;
    display: block;
  }}
  .logo .mark {{
    width: 11mm;
    height: 11mm;
    background: var(--token-color-primary);
  }}
  .logo .name {{
    font-family: var(--token-font-heading);
    font-weight: 700;
    font-size: 15pt;
    letter-spacing: -.01em;
    color: var(--token-color-text);
  }}
  .logo .name small {{
    display: block;
    font-weight: 400;
    font-size: 8pt;
    color: var(--token-color-text-secondary);
    letter-spacing: .02em;
  }}
  .meta {{
    display: grid;
    grid-template-columns: 1fr 68mm;
    gap: 10mm;
    margin-top: 12mm;
  }}
  .meta .right {{
    font-size: 9pt;
    color: var(--token-color-text-secondary);
    font-family: var(--token-font-mono);
  }}
  h1 {{
    font-family: var(--token-font-heading);
    font-weight: 700;
    font-size: 22pt;
    line-height: 1.15;
    margin: 14mm 0 2mm;
    color: var(--token-color-primary);
  }}
  h2 {{
    font-family: var(--token-font-heading);
    font-weight: 700;
    font-size: 12.5pt;
    margin: 8mm 0 2.5mm;
    color: var(--token-color-primary);
  }}
  table {{
    width: 100%;
    border-collapse: collapse;
    margin-top: 2mm;
    font-size: 9.5pt;
  }}
  th {{
    font-family: var(--token-font-heading);
    font-weight: 700;
    text-align: left;
    color: var(--token-color-background);
    background: var(--token-color-primary);
    padding: 2.4mm 2.8mm;
  }}
  td {{
    padding: 2.4mm 2.8mm;
    border-bottom: .2mm solid var(--token-color-border);
    vertical-align: top;
  }}
  td.n, th.n {{
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }}
  .spec-sub {{
    font-size: 8pt;
    color: var(--token-color-text-secondary);
    font-family: var(--token-font-mono);
    margin-top: 1mm;
  }}
  tr.total td {{
    font-family: var(--token-font-heading);
    font-weight: 700;
    border-bottom: none;
    border-top: .5mm solid var(--token-color-primary);
  }}
  /* Sebastian's Rule #2: Amber marks exactly one thing per page: a deadline, a warning or a price change */
  .note {{
    background: var(--token-color-accent);
    color: var(--token-color-text);
    padding: 3.2mm 4.2mm;
    margin-top: 7mm;
    font-size: 9.5pt;
    font-weight: 600;
    border-radius: 2px;
  }}
  footer {{
    position: absolute;
    left: 22mm;
    right: 22mm;
    bottom: 11mm;
    font-size: 7.5pt;
    color: var(--token-color-text-secondary);
    border-top: .3mm solid var(--token-color-border);
    padding-top: 2.5mm;
    display: flex;
    justify-content: space-between;
  }}
</style>
</head>
<body>
<section class="page" data-doc-type="{_esc(slots.doc_type)}" data-brand-id="{_esc(brand.brand_id)}">
  <div class="specimen">Token-Verified · {_esc(slots.doc_type)} · Rule Set v{brand.onboarding.rule_set_version if brand.onboarding else 2}</div>
  {logo_block}

  <div class="meta">
    <div>
      <strong>{_esc(slots.recipient_org)}</strong><br>
      {_esc(slots.recipient_contact)}<br>
      {_esc(slots.recipient_address)}
    </div>
    <div class="right">
      Doc no.: {_esc(slots.doc_number)}<br>
      Date: {_esc(slots.date_label)}<br>
      Ref / Valid: {_esc(slots.valid_until_or_ref)}<br>
      Tokens: {bundle.tokens_by_path['color.primary']['value']} · {bundle.tokens_by_path['font.heading']['value']}
    </div>
  </div>

  <h1>{_esc(slots.title)}</h1>
  <p>{_esc(slots.lead_paragraph)}</p>

  <h2>Items &amp; Specifications</h2>
  <table>
    <thead>
      <tr>
        <th>{_esc(col_headers[0])}</th>
        <th>{_esc(col_headers[1])}</th>
        <th class="n">{_esc(col_headers[2])}</th>
        <th class="n">{_esc(col_headers[3])}</th>
        <th class="n">{_esc(col_headers[4])}</th>
      </tr>
    </thead>
    <tbody>
      {rows_html}
      <tr class="total">
        <td></td>
        <td>Summary / Total</td>
        <td></td>
        <td></td>
        <td class="n">{_esc(slots.net_total)}</td>
      </tr>
    </tbody>
  </table>

  <div class="note">{_esc(slots.amber_callout_note)}</div>

  <h2>Terms &amp; Quality Assurance</h2>
  <p>{_esc(slots.terms_paragraph)}</p>

  <footer>
    <span>{_esc(slots.footer_text)}</span>
    <span>DTCG: color.primary={_esc(brand.visuals.colors.primary)} · font.heading={_esc(brand.visuals.typography.heading_font)}</span>
  </footer>
</section>
</body>
</html>
"""


def render_planned_document(
    brand: BrandMaster,
    doc_type: PlannedDocType = "offer",
    custom_focus: str | None = None,
    slot_override: PlannedDocumentSlotData | None = None,
    model_used: str = "gemini-4-hydrogen",
    output_dir: str | Path | None = None,
) -> RenderedPlannedDocument:
    """Compile, verify against Sebastian's `check_spec` rules, and save a planned business document."""
    base_dir = Path(output_dir) if output_dir else DEFAULT_DOCS_DIR
    if not base_dir.is_absolute():
        base_dir = PROJECT_ROOT / base_dir
    doc_dir = base_dir / brand.brand_id
    doc_dir.mkdir(parents=True, exist_ok=True)

    bundle = compile_sebastian_design_tokens(brand)
    slots = slot_override
    if slots is None:
        # Try Gemini 4 Hydrogen structured tool slot generation first (zero HTML/CSS coding)
        slots = generate_structured(
            model_name=model_used,
            system_prompt=(
                f"You populate structured slot data (`PlannedDocumentSlotData`) for the `business-document-templates` skill "
                f"using {model_used}. Never write HTML or CSS. Ground every line item and specification in "
                f"{brand.identity.name}'s actual domain, sector, and rules."
            ),
            user_prompt=(
                f"Document Type: {doc_type}\n"
                f"Custom Focus: {custom_focus or 'Standard commercial/technical specimen'}\n"
                f"BrandMaster:\n{brand.model_dump_json(indent=2)}"
            ),
            schema=PlannedDocumentSlotData,
            temperature=0.2,
        )
    if slots is None:
        slots = build_default_document_slots(brand, doc_type, custom_focus)
    html_text = render_planned_document_html(brand, slots, token_bundle=bundle)

    # Verify the rendered document against Sebastian's exact `check_spec` rules
    rule_eval = evaluate_sebastian_rules(
        brand=brand,
        tokens_by_path=bundle.tokens_by_path,
        rules=bundle.rules,
        candidate_colors=[
            brand.visuals.colors.primary,
            brand.visuals.colors.accent,
            brand.visuals.colors.text_primary,
        ],
        candidate_fonts=[
            brand.visuals.typography.heading_font,
            brand.visuals.typography.body_font,
        ],
        accident_colors=bundle.accident_tokens_isolated,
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
        "font.heading": brand.visuals.typography.heading_font,
        "font.body": brand.visuals.typography.body_font,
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
    )
    json_path.write_text(
        json.dumps(result.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )
    return result
