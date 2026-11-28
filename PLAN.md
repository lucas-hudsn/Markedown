# Implementation Plan — Agentic Presentation Generator, Shared Memory & Gemini Suite

> **Owner:** Lucas (Agentic Generation, Shared Memory & Multimodal Gemini Integrations)  
> **Teammates:**
>
> - **Sebastian:** Onboarding & Brand Extraction (`Website URL -> master_brand.json`)
> - **Ivan:** Interactive Dashboard, Artifact Canvas & Brand Controls  
>   **Branch:** `mvp/agentic-presentation-generator`  
>   **Goal:** Build the LangGraph + Qontext + Gemini agentic engine that transforms Sebastian's `master_brand.json` and a user prompt into an on-brand, customizable presentation for Ivan's dashboard, with optional **Nano Banana 2 / Pro** visual product edits, multi-product subgraphs (merch, web, docs), and a **Gemini 4 Argon** Brand Advisor agent.

---

## Architectural Strategy: `DESIGN.md` Philosophy + LangGraph + Qontext + Next-Gen Gemini Suite

1. **The `DESIGN.md` Philosophy (Executable Brand Design System for Agents):**
   - **Markedown** is built around the **`DESIGN.md`** specification philosophy (inspired by Google Stitch / `@google/design.md`): AI agents generate cohesive, zero-drift artifacts only when given a **hybrid machine/human-readable design system** that pairs **exact atomic tokens** with **explicit design intent**.
   - **Dual-Layer Anatomy of `DESIGN.md`:**
     - **YAML Frontmatter (The *"What"* — Machine Precision):** Deterministic tokens at the top of the file (`brand_id`, `name`, `colors`, `typography`, `spacing`, `radius`, `elevation`, plus Sebastian's onboarding `field_status` provenance and `avoid` negative token constraints).
     - **Markdown Body (The *"Why"* — Human & Agent Intent):** Structured prose below the frontmatter defining:
       1. *Brand & Aesthetic Philosophy (Creative North Star)*
       2. *Color Hierarchy & Semantic Application* (why each token exists and where it must/must not be used, e.g., `accent` reserved strictly for primary CTAs and KPI callouts, never large container fills)
       3. *Typography & Scale Hierarchy* (supporting both web `rem` and MuPDF-measured print `pt`)
       4. *Layout, Spacing & Surface Elevation Rules*
       5. *Component & Slide Archetype Anatomy*
       6. *Explicit Do's and Don'ts* (guardrails + onboarding-rejected `avoid` colors/fonts and good/bad exemplars).
   - **Bidirectional Compilation (`master_brand.json` ↔ `DESIGN.md` ↔ Downstream Targets):**
     - **Sebastian's** onboarding pipeline (`URL / PDFs -> master_brand.json`) and **Ivan's** interactive brand controls update `master_brand.json`.
     - Our compiler deterministically synthesizes `DESIGN.md` (`outputs/brand_kits/<brand_id>/DESIGN.md` + synced into Qontext memory) and exports downstream targets (`brand-tokens.css`, `tailwind.brand.config.js`, and W3C DTCG `design-tokens.w3c.json`).
2. **Qontext as the Living Brand Brain (Shared Memory Layer):**
   - Whenever `master_brand.json` or `DESIGN.md` is created or updated, our `QontextSyncService` pushes `DESIGN.md` and modular brand markdown documents into the brand's Qontext workspace (`DESIGN.md`, `brand-identity.md`, `visual-tokens.md`, `voice-guidelines.md`, `artifact-history.md`).
   - `master_brand.json` + `DESIGN.md` YAML frontmatter provide deterministic CSS/theme tokens for instant UI rendering on Ivan's dashboard, while **Qontext** + `DESIGN.md` prose store semantic context, historical user feedback (*"Don't use stock photos, keep headlines under 6 words"*), cross-artifact consistency rules, and multi-agent memory.
3. **First-Class `DESIGN.md` Linting & Diffing in the Workflow:**
   - Every LangGraph run and brand sync executes a multi-stage **Design System Linting Pipeline**:
     - **Spec Linting (`lint_design_md`):** Validates `DESIGN.md` YAML frontmatter schema, required Markdown sections, broken token references, onboarding `avoid` token isolation, and **WCAG 2.1 AA/AAA contrast ratios**.
     - **Artifact Linting (`lint_artifact_against_design_md`):** Audits generated `SlideDeck` ASTs, Nano Banana 2 visual prompts, and rendered HTML/CSS against `DESIGN.md` guardrails (catching off-brand hardcoded hexes, rejected onboarding fonts/colors, >4 bullet density violations, headline verbosity, and theme/layout repetition) before and during the `brand_critic` loop.
     - **Design System Diffing (`diff_design_md`):** Tracks token-level shifts, WCAG accessibility score deltas, and rule additions whenever `master_brand.json` or `DESIGN.md` is patched.
4. **Next-Gen Google Gemini Model Routing inside LangGraph:**
   - **Gemini 4 Argon (`gemini-4-argon`):** Frontier agentic reasoning model optimized for narrative planning, reading `DESIGN.md` aesthetic intent, brand strategy auditing, and resolving multi-artifact brand consistency with high efficiency.
   - **Gemini 3.1 Flash (`gemini-3.1-flash`):** High-speed structured slide generation (`SlideDeck` Pydantic schema) grounded in `DESIGN.md` component rules and multimodal vision critique.
   - **Gemini 3.1 Flash-Lite (`gemini-3.1-flash-lite`):** Instant sub-second inline text rewrites on Ivan's dashboard constrained by `DESIGN.md` voice guardrails.
   - **Nano Banana 2 (`gemini-3.1-flash-image`) & Nano Banana Pro (`gemini-3-pro-image`):** Optional native image/product editing nodes for restyling scraped product photos to match `DESIGN.md` color hierarchy, making conversational minor edits to visuals, and generating realistic studio merch mockups with accurate text rendering.

---

## Phase 1: MVP — Agentic Presentation Generator (Hackathon Priority #1)

### Step 1.1: Lock the `master_brand.json` Schema & Mock Fixture (30 mins)

- [x] Create `src/models/brand.py` with Pydantic models (`BrandMaster`, `BrandIdentity`, `BrandVisuals`, `ColorPalette`, `Typography`).
- [x] Create `data/sample_master_brand.json` with a realistic company profile so Lucas and Ivan are 100% unblocked while Sebastian builds the scraper.
- [x] Export `data/master_brand.schema.json` from Pydantic and share with Sebastian and Ivan.

### Step 1.2: Qontext Memory Adapter + Local Fallback (45 mins)

- [x] Build `src/context/qontext_client.py`:
  - `sync_brand_to_qontext(brand: BrandMaster)`: Converts the JSON sections into structured Markdown context blocks and uploads/updates them in Qontext.
  - `query_brand_context(brand_id: str, query: str)`: Queries Qontext for relevant brand guidelines, tone rules, and past user feedback during generation.
  - **Hackathon Resilience:** Include a seamless local file-backed fallback if offline or if an API key hits rate limits during the live demo.

### Step 1.3: Presentation Data Model & Slide Archetypes (30 mins)

Instead of letting the LLM hallucinate broken HTML/CSS, constrain **Gemini 3.1 Flash** to output a **Structured Slide AST (`SlideDeck`)** that maps cleanly to brand tokens and Ivan's interactive UI components:

- [x] Define `src/models/presentation.py`:
  - **Slide Layout Archetypes:**
    1. `hero_title` (Cover slide with logo, headline, subtitle, primary/dark background)
    2. `problem_statement` (Big stat or bold statement + 3 pain-point cards)
    3. `split_feature` (Left text + Right visual/mockup placeholder or Nano Banana 2 edited asset)
    4. `three_column_grid` (3 pillars / features / metrics with accent icons)
    5. `quote_spotlight` (Customer testimonial or mission statement)
    6. `comparison_table` (Us vs. Status Quo branded table)
    7. `closing_cta` (Call to action + contact/website footer)
  - Each `Slide` contains: `slide_id`, `layout_type`, `theme_variant` (`light` | `dark` | `accent`), `headline`, `subheadline`, `body_blocks`, `visual_prompt`, `image_url`, `speaker_notes`, and `brand_rationale` (why this slide matches the brand).

### Step 1.4: LangGraph Presentation Workflow with `DESIGN.md` Linting, Gemini 4 Argon & 3.1 Flash (1.5 hours)

```mermaid
stateDiagram-v2
    [*] --> LoadBrandContext
    LoadBrandContext --> BuildAndLintDesignMD: BrandMaster + Qontext Rules
    BuildAndLintDesignMD --> NarrativePlanner: Validated DESIGN.md + WCAG Audit
    NarrativePlanner --> SlideDesigner: Approved Slide Outline (Gemini 4 Argon)
    SlideDesigner --> OptionalNanoBanana: Draft SlideDeck AST (Gemini 3.1 Flash)
    OptionalNanoBanana --> BrandCriticAndLinter: Styled Visuals (Nano Banana 2)
    BrandCriticAndLinter --> SlideDesigner: DESIGN.md Lint / Critic Violations (Max 2 Retries)
    BrandCriticAndLinter --> RenderArtifacts: Score >= 85/100 & 0 Lint Errors
    RenderArtifacts --> SyncMemoryToQontext: Save Deck Summary, Lint Receipt & DESIGN.md
    SyncMemoryToQontext --> [*]
```

- [x] **Node 1 — `load_brand_context`:** Reads Sebastian's `master_brand.json` and queries Qontext for any learned preferences or product context.
- [x] **Node 1b — `build_brand_design_tools` (`DESIGN.md` Compiler & Spec Linter):**
  - Compiles `master_brand.json` + onboarding provenance + Qontext rules into canonical `DESIGN.md` (YAML frontmatter + Markdown philosophy, token hierarchy, component anatomy, and Do's/Don'ts), `brand-tokens.css`, `tailwind.brand.config.js`, W3C `design-tokens.w3c.json`, and `component-library.html`.
  - Runs **`lint_design_md`** to validate frontmatter tokens, required Markdown sections, onboarding `avoid` token isolation, and **WCAG 2.1 AA/AAA contrast ratios** before any generation node runs.
- [x] **Node 2 — `narrative_planner` (`gemini-4-argon`):** Takes the user's presentation prompt (e.g., _"Create an 8-slide enterprise sales deck"_) + `DESIGN.md` aesthetic philosophy and brand identity, and produces a structured slide-by-slide outline choosing the best layout archetype per slide.
- [x] **Node 3 — `slide_designer` (`gemini-3.1-flash`):** Populates copy, metrics, callouts, and theme token bindings (`primary`, `secondary`, `accent`) for each slide using structured output (`SlideDeck`) governed by `DESIGN.md` component & hierarchy rules.
- [x] **Node 4 (Optional Toggle) — `visual_editor` (`gemini-3.1-flash-image` / Nano Banana 2):** Generates or edits hero visuals / scraped product screenshots so their background, lighting, and accent colors match `DESIGN.md` and `master_brand.json`.
- [x] **Node 5 — `brand_critic` (`gemini-3.1-flash` + Deterministic `DESIGN.md` Artifact Linter):** Evaluates the draft deck against `DESIGN.md` and `master_brand.json`:
  - **Deterministic `DESIGN.md` Artifact Linter (`lint_artifact_against_design_md`):**
    - Checks for token drift (flags hardcoded off-brand hex codes or unapproved fonts in slide copy, visual prompts, or styles).
    - Enforces negative constraints (`onboarding.avoid.colors`, `onboarding.avoid.fonts`, and `DESIGN.md` *Don'ts*).
    - Enforces copy & layout density rules (headlines ≤12 words, ≤4 bullets per slide, ≤22 words per bullet, dark primary cover slide, no consecutive duplicate layout archetypes).
    - Verifies WCAG 2.1 contrast compliance across slide surfaces (`light`, `dark`, `accent`).
  - **LLM Semantic Critique (`gemini-3.1-flash`):** Evaluates whether copy matches `tone_of_voice` and `DESIGN.md` Creative North Star.
  - If lint errors or critic violations are found, routes back to `slide_designer` with targeted revision instructions.
- [x] **Node 6 — `render_artifacts`:** Compiles the `SlideDeck` AST into:
  1. **JSON payload** for Ivan's React/web frontend dashboard.
  2. **Self-contained HTML/Reveal.js presentation** styled dynamically with CSS custom properties (`--brand-primary`, `--brand-heading-font`, etc.) and post-render linted for token purity.

### Step 1.5: FastAPI Endpoints for Sebastian & Ivan (45 mins)

- [x] `POST /api/brand/sync` — Accepts Sebastian's newly scraped `master_brand.json` (or partial token updates from Ivan's dashboard), validates it, writes to disk, compiles & lints `DESIGN.md`, computes a `DESIGN.md` token/rule diff, and syncs to Qontext.
- [x] `GET /api/brand/design-md` & `POST /api/brand/lint` — Returns the compiled per-brand `DESIGN.md` specification and runs the `DESIGN.md` spec linter + artifact/copy/WCAG linter + diff check on demand.
- [x] `POST /api/generate/presentation` — Runs the LangGraph workflow (supports SSE streaming so Ivan's UI can show _"Loading brand context..." -> "Compiling & linting DESIGN.md..." -> "Planning narrative with Gemini 4 Argon..." -> "Designing slides with Gemini 3.1 Flash..." -> "Editing visuals with Nano Banana 2..." -> "Linting & critiquing against DESIGN.md..."_).
- [x] `POST /api/generate/presentation/slide/{slide_id}/regenerate` — Regenerates a single slide given user feedback (e.g., _"Make this slide punchier and switch to a dark background"_) and re-lints against `DESIGN.md`.
- [x] `POST /api/edit/visual` — Dedicated **Nano Banana 2 / Pro** endpoint for Ivan's dashboard so users can click any image/product mockup and ask for minor edits (_"Change the hoodie color to our secondary blue and make the logo smaller"_), enforced by `DESIGN.md` visual guardrails.

---

## Step 1.6: `DESIGN.md` Specification, Linting & Workflow Quality Gates

To ensure **Markedown** strictly embodies the **`DESIGN.md` philosophy** end-to-end across onboarding, agentic generation, dashboard editing, and CI:

### 1. Canonical Per-Brand `DESIGN.md` Generator (`src/design_tools/design_md.py`)
- [x] **YAML Frontmatter (Machine-Readable Tokens):**
  - `schema: "design.md/v1"`, `brand_id`, `name`, `archetype`, `density`
  - `colors`: `primary`, `secondary`, `accent`, `background`, `surface`, `text_primary`, `text_secondary`
  - `typography`: `heading`, `body`, `mono`, and `scale` (`h1`, `h2`, `body`)
  - `spacing` & `radius`: `border_radius` and 4px/8px spatial grid tokens
  - `provenance`: Sebastian's `onboarding.field_status` (`confirmed`, `measured`, `not_found`) and `avoid` (`colors`, `fonts`)
- [x] **Markdown Body (Human & Agent Intent):**
  1. `## 1. Brand & Aesthetic Philosophy` — Creative North Star, mission, target audience, and voice adjectives.
  2. `## 2. Color Hierarchy & Semantic Application` — Explicit intent for every color token (e.g., *Primary reserved for dark hero surfaces and primary text; Accent strictly for primary CTAs and metric callouts; never use Accent as a full-bleed background*).
  3. `## 3. Typography & Hierarchy` — Font pairings, weight constraints, and print (`pt`) vs. web (`rem`) scale rules.
  4. `## 4. Layout, Spacing & Elevation` — Density rules, border radius usage, and surface elevation rules.
  5. `## 5. Component & Slide Archetype Rules` — Structural contracts for all 7 slide archetypes, cards, badges, and buttons.
  6. `## 6. Do's and Don'ts (Guardrails & Negative Constraints)` — Explicit *DO* and *DON'T* rules synthesized from `learned_preferences`, WCAG contrast audits, and Sebastian's onboarding A/B exemplars & rejected `avoid` tokens.

### 2. Multi-Layer Linting in the Agent & Engineering Workflow
- [x] **`DESIGN.md` Spec Linter (`lint_design_md`):**
  - Verifies YAML frontmatter completeness and valid hex/dimension formats.
  - Verifies all 6 canonical Markdown sections and *DO / DON'T* guardrails exist.
  - Verifies zero overlap between active brand tokens and `onboarding.avoid` rejected tokens.
  - Evaluates WCAG 2.1 AA contrast ratios (≥4.5:1 normal text, ≥3.0:1 large text/accents) and attaches hue-preserving remediation tokens.
- [x] **Artifact & HTML/CSS Linter (`lint_artifact_against_design_md`):**
  - Runs automatically inside `brand_critic` on every LangGraph iteration and on rendered HTML/JSON decks.
  - Flags off-brand hex literals not in `DESIGN.md`, rejected `avoid` fonts/colors, slide bullet overcrowding (>4 bullets or >22 words/bullet), headline length (>12 words), missing `var(--brand-*)` CSS variable bindings, and consecutive layout repetition.
- [x] **`DESIGN.md` Diffing (`diff_design_md`):**
  - Compares previous vs. updated `DESIGN.md` on `/api/brand/sync` to log token changes, WCAG score impact, and newly added guardrails in Qontext `artifact-history.md`.
- [x] **Codebase & CI Workflow Linting:**
  - Python static analysis & formatting: `ruff check src/ tests/`, `ruff format --check src/ tests/`, and `pytest` (including dedicated `DESIGN.md` spec, linter, diff, and LangGraph critic gate tests).
  - Onboarding TypeScript checks: `npm --prefix onboarding run typecheck` and `npm --prefix onboarding run check:color`.

---

## Phase 2: Optional Gemini Editions & Multimodal Enhancements

These modular additions plug directly into the existing LangGraph + FastAPI setup using the same `GEMINI_API_KEY` and route across the **Gemini 4 Suite** (`gemini-4-neon`, `gemini-4-hydrogen`, `gemini-4-carbon`, `gemini-4-argon`), **Gemini 3.5 Flash-Lite** (`gemini-3.5-flash-lite`), **Nano Banana Image Suite** (`gemini-nano-banana-2.1`, `gemini-3-pro-image`, `gemini-3.1-flash-lite-image`), **Gemini Omni 1.2 Flash** (`gemini-omni-1.2-flash`), and **Genie 4 / Veo 3** (`genie-4`, `veo-3.0-generate-001`):

### Edition A: Nano Banana 2.1 (`gemini-nano-banana-2.1`), Nano Banana Pro (`gemini-3-pro-image`) & Lite (`gemini-3.1-flash-lite-image`) for Product & Visual Edits

- [x] **Use Case 1 — Scraped Asset Harmonization (`POST /api/edit/visual/harmonize`):** Websites often have inconsistent product screenshots or clashing background colors. Nano Banana 2.1 takes an image URL from `master_brand.json["visuals"]["assets"]["hero_images"]` plus a prompt injected with the brand's hex palette to restyle the background/frame without altering the core product.
- [x] **Use Case 2 — Creative Logo Application & Compositing (`POST /api/edit/visual/logo-composite`):** When appropriate, Nano Banana 2.1 / Pro creatively integrates the brand's extracted logo (`logo_light` / `logo_dark`) into imagery and product visuals (`logo_mode`: `auto`, `product_emboss`, `apparel_stitch`, `ui_header_badge`, `subtle_watermark`) with realistic perspective, material lighting, and contrast.
- [x] **Use Case 3 — Conversational Micro-Edits in Ivan's Dashboard (`POST /api/edit/visual/micro-edit`):** Users select any slide visual or merch preview and type a minor tweak (_"Add a coffee cup next to the laptop"_, _"Switch background to a minimalist concrete studio"_, _"Apply our `#FFB000` accent color to the button highlight"_). Nano Banana 2.1 / Lite / Pro edits the image in-place while preserving character/object consistency and crisp typography, and we append the rule to Qontext's `visual_edit_rules`.

### Edition B: Multimodal Vision Critic (`gemini-4-neon` & `gemini-4-carbon` Vision — `POST /api/critic/vision`)

- [x] Render a slide to an image/SVG snapshot (or take a snapshot from Ivan's canvas) and pass it to **Gemini 4 Neon / Carbon Vision** alongside `master_brand.json` with configurable thinking levels (`low`, `medium`, `high`, `xhigh`).
- [x] Catches visual bugs that text-only critics miss: low contrast text over images, overflowing headlines, awkward logo placement, or rejected onboarding `avoid` colors.

### Edition C: Ultra-Fast Inline Copy Tweaks (`gemini-3.5-flash-lite` & `gemini-4-hydrogen` — `POST /api/edit/copy-inline`)

- [x] Powers instant hover actions in Ivan's dashboard (_"Shorten"_, _"More Formal"_, _"Add Metric Callout"_, _"Punchier"_, _"Executive Bullets"_) with <300ms response times while reading tone rules and domain tolerances from Qontext.

### Edition D: Motion, World & Voice Stretch Goals (`Veo 3`, `Genie 4` & `Gemini Omni 1.2 Flash`)

- [x] **Veo 3 (`veo-3.0-generate-001`) & Genie 4 (`genie-4`) (`POST /api/generate/motion`):** Animate the title slide background, simulate an interactive 3D brand showroom stage with Genie 4, or turn a Nano Banana merch mockup into a 5-second rotating product reel.
- [x] **Gemini Omni 1.2 Flash / Native Audio Live API (`gemini-omni-1.2-flash` / `gemini-3.1-flash-native-audio` — `POST /api/live/voice-turn`):** Let users speak directly to the Brand Advisor agent while reviewing slides on the dashboard, returning spoken transcripts, WAV audio, and actionable tool calls.

---

## Phase 3: Interactive Dashboard Sync & Multi-Product Generators

Because our LangGraph state and Qontext memory decouple **Brand Context** from **Artifact Schema**, adding new product outputs for Ivan's dashboard is plug-and-play:

```mermaid
flowchart TD
    SharedContext["Shared Brand Context\n(master_brand.json + Qontext)"] --> Router["Artifact Router Node"]
    Router --> PresGen["Presentation Subgraph\n(MVP - Gemini 4 Argon / 3.1 Flash)"]
    Router --> MerchGen["Merch & Swag Subgraph\n(Nano Banana Pro Logo/Product Mockups)"]
    Router --> WebGen["Landing Page Subgraph\n(Hero, Features, Pricing Tailwind HTML)"]
    Router --> DocGen["Document Template Subgraph\n(One-Pager, Proposal, Case Study)"]
    PresGen & MerchGen & WebGen & DocGen --> UnifiedCritic["Universal Brand Consistency Critic"]
```

- [x] **CSS Variable & Sebastian DTCG Token Injection (`src/design_tools/sebastian_tokens.py` & `color_math.py`):** Every generated artifact references deterministic DTCG tokens (`var(--token-color-primary)`, `var(--brand-primary)`, `var(--token-font-heading)`) compiled from Sebastian's `markedown.onboarding/v0.1` measurements, OKLCH companion derivations, and CIEDE2000 (`ΔE00 <= 2.0`) `check_spec` rules.
- [x] **Skill-Driven & Tool-Driven Generation (Zero AI Coding — `skills/*/SKILL.md` & `src/agents/tool_use_engine.py`):** Layout blueprints, token slot bindings, parametric CAD/system diagrams, and A4 document templates are governed by deterministic skills (`sebastian-design-tokens`, `slide-archetype-system`, `business-document-templates`) invoked via Gemini 4 tool calls (`gemini-4-argon`, `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.5-flash-lite`).
- [x] **Merch & Swag Generator (Powered by Nano Banana 2.1 & Pro):** Passes the brand's logo + primary/accent hex codes into `gemini-nano-banana-2.1` / `gemini-3-pro-image` to generate studio-grade mockups of branded hoodies, tote bags, lanyards, and packaging, allowing minor conversational edits afterward.
- [ ] **Merch & Omnichannel Lookbook Polish (Parked for Later):**
  - Replace placeholder polygon SVG clipart in `outputs/merch/<brand_id>/lookbook.html` with either real studio product mockups (via Nano Banana 2.1 / Pro image generation) or a restrained, paper-first Swiss production specification layout modeled on `onboarding/data/examples/example-document.html`.
  - Fix CSS badge collisions (`.finish-badge` overlapping card headlines and duplicate top-left SVG badges) and remove mid-word character slicing (`[:48]`, `[:32]`).
  - Strictly enforce Mustermann's onboarding brand rules in the lookbook and portal UI: reserve Signal Blue (`#0050D8`) for headings, logo mark, and table headers (no heavy banner/card fills), and ration Amber (`#FFB000`) to a single focal callout per page rather than repeated pills/borders.
- [x] **Planned Business Document Generators (`POST /api/generate/document` — `src/renderers/document_templates.py`):** Renders Sebastian's `document_plan` touchpoints (`offer`, `datasheet`, `invoice`, `delivery-note` / Lieferschein, `quality-plan`, `business-letter`, `email-signature`) using measured print tokens (`30pt` H1, `10.5pt` body, `#0050D8` Signal Blue, `#FFB000` Amber, `#1F2933` Graphite).

---

## Phase 4: Brand Advisor Agent

- [ ] Build `src/agents/advisor/brand_advisor.py` powered by **Gemini 4 Argon (`gemini-4-argon`)** and connected to the Qontext MCP/retrieval layer.
- [ ] **Capabilities:**
  1. **Brand Audit:** Analyzes Sebastian's extracted `master_brand.json` and scores color accessibility (WCAG contrast ratios), typography pairing harmony, and tagline clarity.
  2. **Proactive Suggestions:** Suggests concrete improvements (e.g., _"Your accent color `#F59E0B` has low contrast on white surfaces; I recommend `#D97706` for call-to-action buttons"_).
  3. **Actionable Tool Calls:** Can directly propose patches to `master_brand.json` + Qontext or trigger a **Nano Banana 2** visual restyle when the user approves a recommendation in chat.

---

## Hackathon Timeline & Demo Checklist

- [x] **Milestone 1 (Hour 1–2):** `master_brand.json` schema locked with Sebastian & Ivan; mock brand file ready; Qontext sync wrapper tested.
- [x] **Milestone 2 (Hour 2–4):** LangGraph + Gemini Presentation Generator (`Planner [Argon] -> Designer [3.1 Flash] -> Critic -> HTML/JSON Renderer`) working via CLI & FastAPI.
- [x] **Milestone 3 (Hour 4–6):** Connected to Sebastian's onboarding scraper (`URL -> master_brand.json -> Presentation`) and rendered inside Ivan's web dashboard.
- [x] **Milestone 4 (Hour 6–7):** Add **Nano Banana 2 / Pro** (`POST /api/edit/visual`) for live minor product/image edits and instant merch mockups.
- [ ] **Milestone 5 (Hour 7–8):** Brand Advisor chat endpoint + live brand token adjustments updating Qontext memory across artifacts.
