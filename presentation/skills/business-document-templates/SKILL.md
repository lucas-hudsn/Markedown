---
name: business-document-templates
description: Multi-aesthetic, brand-aware print and digital business document templates for Sebastian's onboarding `document_plan` (`offer`, `datasheet`, `invoice`, `delivery-note`, `quality-plan`, `business-letter`, `email-signature`, `one-pager`, `sales-proposal`, `order-form`, `product-sheet`, `brochure`, `freight-quote`), bound to `DESIGN.md`, Sebastian DTCG tokens, and sibling `design-systems/<doc_type>.json`.
---

# Business Document Templates Skill (`document_plan` Execution)

## Core Principle: Deterministic, Multi-Aesthetic Document Rendering From Brand Context

Every business touchpoint in Sebastian's `document_plan` is compiled via `build_brand_design_context(brand, brand_path=..., doc_type=...)` and rendered through **pre-engineered, archetype-specific HTML/print templates** — never via freeform AI HTML/CSS coding. Models populate only structured `PlannedDocumentSlotData` slots grounded in the active `BrandMaster` (offerings, messaging pillars, legal imprint, locale, and verified metrics).

---

## 1. Dual-Aesthetic Parity & Sibling `design-systems/<doc_type>.json` Binding

- **`editorial-modern` (e.g. telli, AI/software & gallery-paper brands):**
  - Warm gallery-paper canvas (`--brand-canvas` / `--brand-background`), pure elevated cards (`--brand-surface`), print-calibrated rounded corners (`--doc-card-radius`), editorial serif titles (`--brand-font-editorial`, e.g. `Tiempos Text` → `Newsreader`), and Brand Black ink (`#252525`, never `#000000` when avoided).
- **`swiss-editorial-specimen` (e.g. Mustermann, Zalando, Deutsche Bahn, Kessler):**
  - Paper-first DIN 5008 / ISO A4 sheets with sharp `0px` architectural corners, crisp hairline borders (`--brand-border`), subtle DIN fold/punch marks (`105mm` / `148.5mm` / `210mm`), and tabular monospace metadata (`font-variant-numeric: tabular-nums`).
- **Sibling `design-systems/<doc_type>.json` Binding:**
  - Automatically loads Sebastian's per-document JSON beside `master_brand.json` (or under `onboarding/local-examples/<brand_id>/output/design-systems/`) to apply exact page margins (`margins.top/right/bottom/left`), document type scales (`--doc-size-*`), computed contrast pairs, format guidance, and `rules.brand`.
- **Commercial-to-Google Font Fallbacks:**
  - Embeds `ctx.google_fonts_link` so commercial brand fonts (`ABC Diatype`, `Tiempos Text`, `Zalando Sans`, `DB Neo Sans`) render with open web siblings (`Inter`, `Newsreader`, `Plus Jakarta Sans`, `Space Grotesk`) while never requesting system fonts (`Helvetica Neue`, `Georgia`) from Google and stripping any `onboarding.avoid.fonts`.

---

## 2. WCAG Contrast & Anti-Slop Guarantees

- **Contrast-Safe Fills:**
  - Table headers bind `background: var(--brand-primary); color: var(--brand-on-primary);` (computed via `best_contrast_text`, ensuring `#000000` on Zalando `#FF6900`, `#FFFFFF` on Mustermann `#0050D8` & telli `#004FE1`, and WCAG-safe contrast on DB `#ED1C24`).
  - Focal accent callouts (`.note`, strictly at most ONE per page) bind `background: var(--brand-accent); color: var(--brand-on-accent);` (e.g., Graphite on Amber, Brand Black on telli Orange, White on DB Red).
  - Headings bind `--doc-heading-ink`: uses `--brand-primary` when contrast against the sheet reaches ≥ 4.5:1, automatically switching to `--brand-text-primary` on bright-primary brands (e.g. Zalando Orange `#FF6900` on white).
- **Zero AI-Slop Policy:**
  - Zero CSS/SVG gradients (`linear-gradient`, `radial-gradient`), zero `border-radius: 999px` pill badges, zero hardcoded slate fallbacks (`#0F172A`, `#0B1120`, `#E2E8F0`), zero `onboarding.avoid` colors/fonts, and real inline sanitized SVG logos via `ensure_brand_logo_assets(brand)`.
- **Post-Render Verification & Memory:**
  - Every render runs `lint_html_document_against_design_md(...)`, `evaluate_sebastian_rules(...)` (CIEDE2000 `ΔE00 ≤ 2.0`), and records artifact metadata to Qontext via `record_artifact_memory(...)`.

---

## 3. Supported Document Archetypes (13 Touchpoints · 6 Distinct Layouts)

1. **`email-signature` (600px Digital Card):** Compact 600px card with inline brand SVG logo, vertical `--brand-primary` accent bar, sender name/role, direct email/phone/website links, tagline, and compact legal line (NO A4 sheet, NO pricing table).
2. **`business-letter` (DIN 5008 A4 Correspondence):** DIN return micro-line, address window, right-aligned reference block, authoritative subject (`h1`), multi-paragraph executive prose, optional single `.note`, closing signature block, and legal footer (NO pricing table).
3. **`one-pager` & `brochure` (Executive Brief):** Dark brand hero band (`--brand-dark-surface` / `--brand-on-dark-surface`) with inverted SVG logo, verified KPI metric strip, 3 value pillar cards, compliance badges, single accent callout, and contact CTA footer (NO invoice table).
4. **`datasheet` & `product-sheet` (Technical Specification Sheet):** Header with revision metadata, technical KPI strip, embedded brand-aware inline vector schematic (via `svg_studio` with zero-slop domain fallback), structured parameters matrix, compliance badges, and engineering notes.
5. **`delivery-note` (Dispatch / Packing Slip):** Consignee & shipment metadata grid, packing manifest table (Pos., Item, Lot/Spec, Ordered, Delivered/QA Status), single incoming QA `.note`, and dual dispatch/recipient sign-off boxes.
6. **`quality-plan` (QA & SLA Control Plan):** Standards badge strip, 6-column control characteristic table (ID, Control Point, Method/Tool, Target Spec, Tolerance/SLA, Release Status), calibration lock `.note`, and QA approval sign-off boxes.
7. **`offer`, `invoice`, `sales-proposal`, `order-form`, `freight-quote` (Commercial Priced Documents):** DIN 5008 recipient & validity block, itemized pricing table with tabular numeric alignment, Net/VAT/Gross summary underscored by `--brand-primary`, single focal `.note`, commercial terms, and full legal footer.
