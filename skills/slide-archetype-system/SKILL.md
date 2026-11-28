---
name: slide-archetype-system
description: Deterministic 7-archetype presentation design system with explicit DTCG token bindings, typography scale projections, parametric SVG diagram blueprints, and slot density guardrails. Prevents AI from writing raw HTML/CSS/SVG code.
---

# Slide Archetype Design System Skill

## Core Principle: Zero AI Coding — Slot & Token Assembly Only

Models **must never** generate raw HTML, CSS rules, or freehand SVG markup. Instead, models invoke deterministic tools (`plan_slide_blueprint_via_tool`, `populate_slide_slot_via_tool`, `compose_tokenized_diagram_via_tool`) that populate validated data slots and bind Sebastian's DTCG tokens.

---

## 1. The 7 Canonical Slide Archetypes & Token Slot Contracts

| Archetype ID | Required Theme | Surface Token | Heading Token | Accent Usage | Required Structural Slots |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `hero_title` | `dark` (Slide 1 mandatory) | `color.primary` (`--brand-primary`) | `#FFFFFF` in `font.heading` (`--brand-slide-h1`) | Sector pill badge + primary CTA button (`color.accent`) | `headline` (≤10 words), `subheadline`, `body_blocks` (3 proof points), `cta_label`, `diagram_blueprint` |
| `problem_statement` | `light` | `color.background` (`--brand-background`) | `color.primary` in `font.heading` (`--brand-slide-h2`) | Card top-border + metric callout | `headline` (≤12 words), `subheadline`, `cards` (exactly 3 pain-point cards with `metric` in `font.mono`, `title`, `body`) |
| `split_feature` | `dark` or `light` | `color.primary` or `color.background` | `#FFFFFF` or `color.primary` in `font.heading` | Datum callouts & bullet markers (`color.accent`) | `headline`, `subheadline`, `body_blocks` (3–4 technical specs), `diagram_blueprint` (`cad_shaft_housing_blueprint` or `system_token_architecture`) |
| `three_column_grid` | `light` | `color.background` (`--brand-background`) | `color.primary` in `font.heading` | Metric badge (`color.primary` on light, `color.accent` top border) | `headline`, `subheadline`, `cards` (3 capability pillars with verifiable metrics in `font.mono`) |
| `comparison_table` | `accent` or `light` | `color.primary` → `color.secondary` gradient | `color.primary` table header with `#FFFFFF` text | Checkmark badge (`color.accent` fill with `color.text` icon) | `headline`, `subheadline`, `comparison_rows` (3–4 rows: `dimension`, `brand_value`, `status_quo_value`) |
| `quote_spotlight` | `light` or `dark` | `color.surface` card with `color.primary` left border | `color.text` in `font.body` (`1.75rem`) | Quotation mark glyph | `headline` (clean quote without duplicate quotes), `quote_author`, `quote_role`, `body_blocks` (≤2 proof points) |
| `closing_cta` | `dark` | `color.primary` (`--brand-primary`) | `#FFFFFF` in `font.heading` (`--brand-slide-h1`) | Primary action button (`color.accent` fill with `color.text` label) | `headline`, `subheadline`, `body_blocks` (2–3 concrete next steps), `cta_label`, `cta_url` |

---

## 2. Print-to-Projection Typographic Mapping

Because Sebastian's MuPDF pipeline measures print documents in points (`pt`, e.g., `30pt` H1 and `10.5pt` body on A4), the Slide Archetype System deterministically projects print tokens onto the 1280×720 (`16:9`) canvas:
- `--brand-scale-h1`: Raw measured token (`30pt`) for A4 print artifacts.
- `--brand-slide-h1`: `clamp(2.6rem, (pts / 10.5) * 1.12rem, 3.5rem)` (`3.2rem` for `30pt`).
- `--brand-slide-h2`: `clamp(1.9rem, (pts / 10.5) * 1.05rem, 2.5rem)` (`1.9rem` for `18pt`).
- `--brand-slide-body`: `clamp(1.12rem, (pts / 10.5) * 1.12rem, 1.3rem)` (`1.12rem` for `10.5pt`).

---

## 3. Hard Layout & Copy Guardrails

1. **Zero Consecutive Archetype Repetition:** Slide $i$ and Slide $i+1$ must never share the same `layout_type`.
2. **Density Caps:** Maximum 4 `body_blocks` per slide, ≤12 words per `headline`, ≤22 words per bullet.
3. **Domain Grounding:** For industrial/manufacturing brands (`Manufacturing, wholesale and industrial` → `Machine shop`), all metrics and examples must use real engineering units and tolerances (`Ø 28.00 mm ± 0.01 mm`, `42CrMo4`, `EN AW-6082`, `3D CMM first-article inspection`, `EXW`).
4. **Strict `avoid` Isolation:** Never reference any colour in `onboarding.avoid.colors` (`#2F6BFF`), any accident colour (`#0000EE`), or any font in `onboarding.avoid.fonts` (`Arial`).
