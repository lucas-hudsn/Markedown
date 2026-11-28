---
name: sebastian-design-tokens
description: Canonical specification for Sebastian's onboarding DTCG design token system (`markedown.onboarding/v0.1`), CIEDE2000 (ΔE00) & OKLCH perceptual color math, candidate evidence scoring, and exact `check_spec` rule enforcement.
---

# Sebastian Design Tokens Skill (`markedown.onboarding/v0.1`)

## Core Principle: Code Measures & Tools Bind — Models Never Write Raw Colour or Font Values

In Markedown, **no AI model ever invents a hex code, font family, or raw CSS stylesheet**.
1. **Onboarding (Sebastian's Pipeline):** MuPDF measures every text run (`family`, `style`, `size` in `pt`, `color`, `chars`) and every filled vector shape (`color`, `area`, `thin`). Models only classify the company sector and label document pages (`brand-guideline`, `offer`, `datasheet`, etc.).
2. **Generation & Editing (Agentic Engine):** New Gemini 4 models (`gemini-4-argon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-4-carbon`, `gemini-3.5-flash-lite`) invoke **deterministic token and layout tools** to bind verified DTCG tokens into pre-engineered skill slots.

---

## 1. DTCG Token Schema & Provenance (`Token`)

Every brand token follows the W3C Design Tokens Community Group (DTCG) path convention enriched with onboarding provenance:

| DTCG Path | `$type` | Contract Mapping | Role & Context |
| :--- | :--- | :--- | :--- |
| `color.primary` | `color` | `visuals.colors.primary` | Primary brand colour (e.g. Signal Blue `#0050D8`) for headings, logo mark, dark cover surfaces, and table headers. |
| `color.accent` | `color` | `visuals.colors.accent` | High-salience focal colour (e.g. Amber `#FFB000`) for one callout per page: a deadline, warning, metric badge, or primary CTA. |
| `color.text` | `color` | `visuals.colors.text_primary` | Dominant neutral dark ink (`OKLCH L < 0.62`, `C < 0.035`, e.g. Graphite `#1F2933`) for running body text. |
| `color.text.secondary` | `color` | `visuals.colors.text_secondary` | Second neutral ink with `share >= 0.10` (e.g. `#5B6672`) for captions, metadata, and footers. |
| `color.background` | `color` | `visuals.colors.background` | Declared or measured page canvas (e.g. Paper `#FFFFFF`). |
| `color.secondary` | `color` | `visuals.colors.secondary` | Measured secondary chromatic family OR deterministically derived in OKLCH space (`L - 0.08`, preserving primary hue `h` while keeping `ΔE00 >= 10` from all `avoid.colors`). |
| `color.surface` | `color` | `visuals.colors.surface` | Deterministically derived elevated card surface in OKLCH space (`L = 0.97`, `C = 0.008`, tinted to primary hue `h`). |
| `font.heading` | `fontFamily` | `visuals.typography.heading_font` | Confirmed or measured heading typeface (`size >= body_size * 1.15`, e.g. `Helvetica Neue`). |
| `font.body` | `fontFamily` | `visuals.typography.body_font` | Confirmed or measured body typeface (`size < body_size * 1.15`, e.g. `Georgia`). |
| `font.mono` | `fontFamily` | `visuals.typography.mono_font` | Technical/tabular font for tolerances (`± 0.01 mm`), drawing numbers, and prices (`JetBrains Mono`). |
| `scale.h1` | `dimension` | `visuals.typography.scale.h1` | Largest measured heading size in print points (e.g. `30pt`) + deterministic 16:9 projection scale (`--brand-slide-h1`). |
| `scale.h2` | `dimension` | `visuals.typography.scale.h2` | Section heading size (`18pt` / `14pt` in print; `--brand-slide-h2` on screen). |
| `scale.body` | `dimension` | `visuals.typography.scale.body` | Modal character-weighted body size in print points (e.g. `10.5pt` on `1.5` line height). |

### Token Status Lifecycle (`FieldStatus` & `TokenStatus`)
- `confirmed`: Chosen by a human in an onboarding A/B decision (`confidence = 0.8+`).
- `derived` / `measured`: Measured deterministically from uploaded PDFs; no rival conflict triggered.
- `flexible`: Human answered `"both"` during onboarding A/B resolution.
- `conflict` / `open_question`: Rivals disagree (`share >= 0.25` each, or declared value != most-used value, or rival `share >= 0.10` across `< 3` files).
- `accident`: Unconfirmed stray value (`share < 0.05` from a single source, e.g. `#0000EE` default link blue); kept in `evidence` but **never** used as a brand token.

---

## 2. Perceptual Colour Math Rules (`color_math.py`)

All colour clustering, token derivation, and rule verification must use deterministic CIE Lab / CIEDE2000 and OKLCH math:
1. **Neutrality Test (`is_neutral`):** Convert sRGB → OKLCH. If chroma `C < 0.035`, the colour is neutral (grey, graphite, paper white, black) and never competes for chromatic roles (`primary`, `accent`, `secondary`).
2. **Cluster Merging (`ΔE00 < 2.0`):** Chromatic observations within `2.0 ΔE00` merge into a single cluster (preferring any `declared: true` hex as the cluster representative).
3. **Near-Variant Folding (`ΔE00 < 5.0`):** Inside a hue family (`hue_distance < 25°` and `ΔE00 < 40`), non-declared variants within `5.0 ΔE00` fold into the stronger neighbour.
4. **Evidence Scoring Formula:**
   $$\text{score}(c) = D \times \sum_{e \in c} A(e) \times P(e) \times W(\text{role}(e))$$
   - $D = 1.5$ if declared in writing, else $1.0$
   - $A = 0.9$ on a `brand-guideline` page, $0.4$ on any other document page
   - $W(\text{heading}) = 1.0$, $W(\text{fill}) = 0.8$, $W(\text{body}) = 0.6$, $W(\text{divider}) = 0.2$

---

## 3. Executable `check_spec` Rule Engine

Every confirmed onboarding decision produces a machine-executable `Rule` with `check_kind: "exact"`:
- **`color_equals`:**
  - `token`: e.g. `"color.primary"`
  - `expected`: e.g. `"#0050D8"`
  - `banned`: e.g. `["#2F6BFF"]`
  - `tolerance_de00`: `2.0`
  - **Verification:** Active token must have $\Delta E_{00}(\text{actual}, \text{expected}) \le 2.0$, and no colour in any generated artifact may fall within $\Delta E_{00} < 2.0$ of any `banned` colour or `accident` token (`#0000EE`).
- **`font_family`:**
  - `token`: e.g. `"font.heading"`
  - `expected`: e.g. `"Helvetica Neue"`
  - `banned`: e.g. `["Arial"]`
  - **Verification:** Headings and table headers must bind to `var(--brand-font-heading)` (`expected`) and never reference any `banned` font family.
