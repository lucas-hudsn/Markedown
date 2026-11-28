---
name: business-document-templates
description: Deterministic A4 print and digital document templates for Sebastian's onboarding `document_plan` (`offer`, `datasheet`, `invoice`, `delivery-note`, `business-letter`, `technical-drawing`, `quality-plan`), styled strictly via Sebastian's measured DTCG tokens.
---

# Business Document Templates Skill (`document_plan` Execution)

## Core Principle: Deterministic Specimen & Document Generation From Measured Tokens

Sebastian's onboarding pipeline classifies the company into the ChatGPT Business Hub taxonomy and builds a `document_plan` of business touchpoints (`offer`, `invoice`, `business-letter`, `presentation`, `email-signature`, `datasheet`, `order-confirmation`, `delivery-note`, `product-catalogue`, `technical-drawing`, `quality-plan`).

Every document type is rendered via **deterministic, tokenized HTML/print templates** governed by Sebastian's measured tokens (`color.primary`, `color.accent`, `color.text`, `color.background`, `font.heading`, `font.body`, `scale.h1: 30pt`, `scale.body: 10.5pt`) — **never** by freeform AI HTML coding.

---

## 1. Canonical A4 Print & Digital Layout Rules (Derived from `example-document.html`)

- **Page Geometry:** ISO A4 (`210mm × 297mm`), padding `22mm 22mm 20mm`, bottom footer pinned at `11mm` with `0.3mm solid` neutral border and `7.5pt` secondary text (`color.text.secondary`).
- **Brand Header Lockup:**
  - Square geometric mark (`11mm × 11mm`) filled with `var(--brand-primary)` (`#0050D8` Signal Blue, never `#2F6BFF`).
  - Company name set in `var(--brand-font-heading)` (`Helvetica Neue Bold`, `15pt`, `-0.01em` tracking) with subtitle in `8pt` `var(--brand-text-secondary)`.
- **Typography Rules:**
  - **Document Title (`h1`):** `var(--brand-font-heading)` Bold, `var(--brand-scale-h1)` (`30pt` on guideline/cover, `22pt` on commercial documents), colour `var(--brand-primary)`.
  - **Section Heading (`h2`):** `var(--brand-font-heading)` Bold, `14pt`, colour `var(--brand-text-primary)` or `var(--brand-primary)`.
  - **Running Body Copy:** `var(--brand-font-body)` (`Georgia Regular`), `var(--brand-scale-body)` (`10.5pt`), `1.5` line-height, colour `var(--brand-text-primary)` (`#1F2933` Graphite).
- **Table & Callout Rules:**
  - **Table Header (`th`):** `var(--brand-font-heading)` Bold, `#FFFFFF` text on `var(--brand-primary)` (`#0050D8`) background (correcting the drifted `#2F6BFF` and `Arial` from page 2 of the specimen!).
  - **Numeric Columns (`.n`):** Right-aligned, `white-space: nowrap`, tabular figures (`font-variant-numeric: tabular-nums`), explicit units and tolerances (`Ø 28.00 mm ± 0.01 mm`).
  - **Single Amber Callout (`.note`):** Background `var(--brand-accent)` (`#FFB000`), `color: var(--brand-text-primary)` (`#1F2933`), padding `3mm 4mm`, used **at most once per page** for a delivery deadline, warning, or price validity notice.

---

## 2. Supported `document_plan` Blueprints

1. **`offer` (Offer / Quote):** Recipient & offer metadata block (`Offer no.`, `Date`, `Valid until`, `Contact`), itemized pricing table with drawing numbers and tolerances, net/VAT total row with `0.5mm solid var(--brand-primary)` top rule, single `--brand-accent` delivery notice box, and EXW commercial terms.
2. **`datasheet` (Product Datasheet):** Technical specification table (Dimensions, Material Alloy, Tolerance Class, Surface Finish, QA Protocol), parametric CAD blueprint SVG slot, and ISO compliance badges.
3. **`invoice` (Invoice):** Legal commercial invoice layout with invoice number, delivery reference, line items, net total, VAT breakdown, and IBAN/HRB footer.
4. **`delivery-note` (Delivery note / Lieferschein):** Shipment packing table (Pos., Part No., Drawing Rev., Ordered Qty, Delivered Qty, Batch/Lot ID, 3D CMM FAI Certificate status) and single `--brand-accent` incoming inspection notice.
5. **`quality-plan` (Quality Plan & FAI Report):** First-Article Inspection (FAI) control plan listing characteristic, nominal dimension, tolerance (`± 0.01 mm`), measurement equipment (`3D CMM Zeiss`), and pass status.
6. **`business-letter` & `email-signature`:** Executive DIN 5008 letterhead and compact HTML email signature bound to `--brand-primary`, `--brand-font-heading`, and `--brand-font-body`.
