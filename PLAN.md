# Implementation Plan — Agentic Presentation Generator, Shared Memory & Gemini Suite

> **Owner:** Lucas (Agentic Generation, Shared Memory & Multimodal Gemini Integrations)  
> **Teammates:**
>
> - **Sebastian:** Onboarding & Brand Extraction (`Website URL -> master_brand.json`)
> - **Ivan:** Interactive Dashboard, Artifact Canvas & Brand Controls  
>   **Branch:** `mvp/agentic-presentation-generator`  
>   **Goal:** Build the LangGraph + Qontext + Gemini agentic engine that transforms Sebastian's `master_brand.json` and a user prompt into an on-brand, customizable presentation for Ivan's dashboard, with optional **Nano Banana 2 / Pro** visual product edits, multi-product subgraphs (merch, web, docs), and a **Gemini 4 Argon** Brand Advisor agent.

---

## Architectural Strategy: LangGraph + Qontext + Next-Gen Gemini Suite

1. **Local Master JSON (`master_brand.json`) as the Ingestion & UI Binding Layer:**
   - **Sebastian's** onboarding pipeline scrapes a website and writes `master_brand.json`.
   - **Ivan's** frontend dashboard reads/writes token adjustments directly to `master_brand.json` (or via our FastAPI sync endpoint).
2. **Qontext as the Living Brand Brain (Shared Memory Layer):**
   - Whenever `master_brand.json` is created or updated, our `QontextSyncService` pushes structured brand markdown documents into the brand's Qontext workspace (`brand-identity.md`, `visual-tokens.md`, `voice-guidelines.md`, `artifact-history.md`).
   - `master_brand.json` gives deterministic CSS/theme tokens for instant UI rendering on Ivan's dashboard, while **Qontext** stores semantic context, historical user feedback (_"Don't use stock photos, keep headlines under 6 words"_), cross-artifact consistency rules, and multi-agent memory.
3. **Next-Gen Google Gemini Model Routing inside LangGraph:**
   - **Gemini 4 Argon (`gemini-4-argon`):** Frontier agentic reasoning model optimized for narrative planning, brand strategy auditing, and resolving multi-artifact brand consistency with high efficiency.
   - **Gemini 3.1 Flash (`gemini-3.1-flash`):** High-speed structured slide generation (`SlideDeck` Pydantic schema) and multimodal vision critique.
   - **Gemini 3.1 Flash-Lite (`gemini-3.1-flash-lite`):** Instant sub-second inline text rewrites on Ivan's dashboard.
   - **Nano Banana 2 (`gemini-3.1-flash-image`) & Nano Banana Pro (`gemini-3-pro-image`):** Optional native image/product editing nodes for restyling scraped product photos to match brand colors, making conversational minor edits to visuals, and generating realistic studio merch mockups with accurate text rendering.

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

### Step 1.4: LangGraph Presentation Workflow with Gemini 4 Argon & 3.1 Flash (1.5 hours)

```mermaid
stateDiagram-v2
    [*] --> LoadBrandContext
    LoadBrandContext --> NarrativePlanner: BrandMaster + Qontext Rules
    NarrativePlanner --> SlideDesigner: Approved Slide Outline (Gemini 4 Argon)
    SlideDesigner --> OptionalNanoBanana: Draft SlideDeck AST (Gemini 3.1 Flash)
    OptionalNanoBanana --> BrandCritic: Styled Product/Slide Visuals (Nano Banana 2)
    BrandCritic --> SlideDesigner: Violations Found (Max 2 Retries)
    BrandCritic --> RenderArtifacts: Score >= 85/100
    RenderArtifacts --> SyncMemoryToQontext: Save Deck Summary & Decisions
    SyncMemoryToQontext --> [*]
```

- [x] **Node 1 — `load_brand_context`:** Reads Sebastian's `master_brand.json` and queries Qontext for any learned preferences or product context.
- [x] **Node 2 — `narrative_planner` (`gemini-4-argon`):** Takes the user's presentation prompt (e.g., _"Create an 8-slide enterprise sales deck"_) + brand identity, and produces a structured slide-by-slide outline choosing the best layout archetype per slide.
- [x] **Node 3 — `slide_designer` (`gemini-3.1-flash`):** Populates copy, metrics, callouts, and theme token bindings (`primary`, `secondary`, `accent`) for each slide using structured output (`SlideDeck`).
- [x] **Node 4 (Optional Toggle) — `visual_editor` (`gemini-3.1-flash-image` / Nano Banana 2):** Generates or edits hero visuals / scraped product screenshots so their background, lighting, and accent colors match `master_brand.json`.
- [x] **Node 5 — `brand_critic` (`gemini-3.1-flash`):** Evaluates the draft deck against `master_brand.json`:
  - Does the copy match `tone_of_voice`?
  - Are slides overcrowded?
  - Is there visual variety across consecutive slides?
  - If issues are found, routes back to `slide_designer` with targeted revision instructions.
- [x] **Node 6 — `render_artifacts`:** Compiles the `SlideDeck` AST into:
  1. **JSON payload** for Ivan's React/web frontend dashboard.
  2. **Self-contained HTML/Reveal.js presentation** styled dynamically with CSS custom properties (`--brand-primary`, `--brand-heading-font`, etc.) so it looks immediately polished in an iframe or browser tab.

### Step 1.5: FastAPI Endpoints for Sebastian & Ivan (45 mins)

- [x] `POST /api/brand/sync` — Accepts Sebastian's newly scraped `master_brand.json` (or partial token updates from Ivan's dashboard), validates it, writes to disk, and syncs to Qontext.
- [x] `POST /api/generate/presentation` — Runs the LangGraph workflow (supports SSE streaming so Ivan's UI can show _"Planning narrative with Gemini 4 Argon..." -> "Designing slides with Gemini 3.1 Flash..." -> "Editing visuals with Nano Banana 2..." -> "Checking brand consistency..."_).
- [x] `POST /api/generate/presentation/slide/{slide_id}/regenerate` — Regenerates a single slide given user feedback (e.g., _"Make this slide punchier and switch to a dark background"_).
- [x] `POST /api/edit/visual` — Dedicated **Nano Banana 2 / Pro** endpoint for Ivan's dashboard so users can click any image/product mockup and ask for minor edits (_"Change the hoodie color to our secondary blue and make the logo smaller"_).

---

## Phase 2: Optional Gemini Editions & Multimodal Enhancements

These modular additions plug directly into the existing LangGraph + FastAPI setup using the same `GEMINI_API_KEY`:

### Edition A: Nano Banana 2 (`gemini-3.1-flash-image`) & Nano Banana Pro (`gemini-3-pro-image`) for Product & Visual Edits

- **Use Case 1 — Scraped Asset Harmonization:** Websites often have inconsistent product screenshots or clashing background colors. Nano Banana 2 takes an image URL from `master_brand.json["visuals"]["assets"]["hero_images"]` plus a prompt injected with the brand's hex palette to restyle the background/frame without altering the core product.
- **Use Case 2 — Creative Logo Application & Compositing:** When appropriate, Nano Banana 2 / Pro creatively integrates the brand's extracted logo (`logo_light` / `logo_dark`) into imagery and product visuals (`logo_mode`: `auto`, `product_emboss`, `apparel_stitch`, `ui_header_badge`, `subtle_watermark`) with realistic perspective, material lighting, and contrast.
- **Use Case 3 — Conversational Micro-Edits in Ivan's Dashboard:** Users select any slide visual or merch preview and type a minor tweak (_"Add a coffee cup next to the laptop"_, _"Switch background to a minimalist concrete studio"_, _"Apply our `#F59E0B` accent color to the button highlight"_). Nano Banana 2 / Pro edits the image in-place while preserving character/object consistency and crisp typography, and we append the rule to Qontext's `visual_edit_rules`.

### Edition B: Multimodal Vision Critic (`gemini-3.1-flash` Vision)

- Render a slide to an image (or take a snapshot from Ivan's canvas) and pass it to Gemini 3.1 Flash Vision alongside `master_brand.json`.
- Catches visual bugs that text-only critics miss: low contrast text over images, overflowing headlines, or awkward logo placement.

### Edition C: Ultra-Fast Inline Copy Tweaks (`gemini-3.1-flash-lite`)

- Powers instant hover actions in Ivan's dashboard (_"Shorten"_, _"More Formal"_, _"Add Metric Callout"_) with <300ms response times while still reading tone rules from Qontext.

### Edition D: Motion & Voice Stretch Goals (`Veo 3` & `Gemini 3.1 Live`)

- **Veo 3 (`veo-3.0-generate-001`):** Animate the title slide background or turn a Nano Banana 2 merch mockup into a 5-second rotating product reel.
- **Gemini 3.1 Native Audio / Live API (`gemini-3.1-flash-native-audio`):** Let users speak directly to the Brand Advisor agent while reviewing slides on the dashboard.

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

- [ ] **CSS Variable Token Injection:** Every generated artifact references semantic tokens (`var(--brand-primary)`, `var(--brand-font-heading)`). When a user drags a color picker in Ivan's dashboard, `master_brand.json` updates and all artifacts update instantaneously.
- [ ] **Merch & Swag Generator (Powered by Nano Banana Pro):** Passes the brand's logo + primary/accent hex codes into `gemini-3-pro-image` to generate studio-grade mockups of branded hoodies, tote bags, lanyards, and packaging, allowing minor conversational edits afterward.
- [ ] **One-Pager / Document & Landing Page Generators:** Reuse the exact same Qontext brand memory + Critic to output print-ready HTML/PDF briefs and responsive landing page sections.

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
